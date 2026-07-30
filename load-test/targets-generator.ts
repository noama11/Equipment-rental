/**
 * Vegeta Targets Generator
 *
 * Pre-generates all HTTP request targets for the Vegeta load test.
 * This ensures that:
 * 1. All requests are generated upfront before the test starts
 * 2. Tool calls follow the specified order (TOOL_CALLS_ORDER from .env)
 * 3. Request distribution matches the weights (TOOL_CALLS_DISTRIBUTION from .env)
 * 4. Vegeta issues requests at exactly the configured RATE for the full DURATION
 *
 * Output format is Vegeta's line-delimited JSON format, one HTTP request per line.
 */

import { toolCalls, parseToolCallsOrder, parseToolCallsDistribution } from './tool-calls-config';
import crypto from 'crypto';

export interface VegetaTarget {
  method: string;
  url: string;
  header?: Record<string, string[]>;
  body?: string;
  name?: string;
}

interface GeneratorConfig {
  baseUrl: string;
  rate: number; // Requests per second
  durationSeconds: number;
  toolCallsOrder: string;
  toolCallsDistribution: string;
  authToken?: string;
}

class VegetaTargetsGenerator {
  private config: GeneratorConfig;
  private targets: VegetaTarget[] = [];
  private currentAuthToken: string | null = null;
  private requestCounter: number = 0;

  constructor(config: GeneratorConfig) {
    this.config = config;
  }

  /**
   * Calculate total number of requests to generate
   * Based on RATE (RPS) × DURATION (seconds)
   */
  private calculateTotalRequests(): number {
    return this.config.rate * this.config.durationSeconds;
  }

  /**
   * Create a request cycle based on tool calls order and distribution
   *
   * Example: If TOOL_CALLS_ORDER=auth,get_resources,create_resource
   * and TOOL_CALLS_DISTRIBUTION=auth:1,get_resources:3,create_resource:1
   * This creates a cycle of 5 requests: [auth, get_resources, get_resources, get_resources, create_resource]
   */
  private createRequestCycle(): string[] {
    const order = parseToolCallsOrder(this.config.toolCallsOrder);
    const distribution = parseToolCallsDistribution(this.config.toolCallsDistribution);

    const cycle: string[] = [];

    // Build the cycle based on weights
    for (const toolName of order) {
      const weight = distribution[toolName] || 1;
      for (let i = 0; i < weight; i++) {
        cycle.push(toolName);
      }
    }

    return cycle;
  }

  /**
   * Generate a Vegeta target for a tool call
   *
   * Special handling for 'auth' call:
   * - Does not require authentication token
   * - Response token is stored and used for subsequent requests
   */
  private generateTarget(toolName: string, authToken: string | null): VegetaTarget | null {
    const tool = toolCalls[toolName];

    if (!tool) {
      console.warn(`⚠️  Unknown tool call: ${toolName}`);
      return null;
    }

    const url = `${this.config.baseUrl}${tool.endpoint}`;
    const target: VegetaTarget = {
      method: tool.method,
      url,
      name: toolName,
    };

    // Add Authorization header if required and token is available
    if (tool.requiresAuth && authToken) {
      target.header = {
        Authorization: [`Bearer ${authToken}`],
        'Content-Type': ['application/json'],
      };
    } else if (!tool.requiresAuth) {
      target.header = {
        'Content-Type': ['application/json'],
      };
    }

    // Add request body if provided
    if (tool.requestBody) {
      target.body = JSON.stringify(tool.requestBody(authToken || undefined));
    }

    return target;
  }

  /**
   * Convert target to Vegeta line-delimited JSON format
   *
   * Format:
   * GET http://localhost:8000/api/resources
   * Accept: application/json
   * Authorization: Bearer TOKEN
   *
   * or for POST/PUT requests:
   * POST http://localhost:8000/api/resources
   * Content-Type: application/json
   * Authorization: Bearer TOKEN
   * @base64-encoded-body
   */
  private targetToVegetaFormat(target: VegetaTarget): string {
    let vegeta = `${target.method} ${target.url}\n`;

    // Add headers
    if (target.header) {
      for (const [key, values] of Object.entries(target.header)) {
        for (const value of values) {
          vegeta += `${key}: ${value}\n`;
        }
      }
    }

    // Add body if present
    if (target.body) {
      const bodyBuffer = Buffer.from(target.body);
      const base64Body = bodyBuffer.toString('base64');
      vegeta += `@${base64Body}`;
    }

    return vegeta;
  }

  /**
   * Generate all targets for the load test
   *
   * Algorithm:
   * 1. Create a request cycle based on tool calls order and distribution
   * 2. Calculate total number of requests (RATE × DURATION)
   * 3. Repeat the cycle until we have enough requests
   * 4. For auth calls, simulate token storage (in real scenario, parse response)
   * 5. Output targets in Vegeta line-delimited JSON format
   */
  public generateTargets(): string {
    const totalRequests = this.calculateTotalRequests();
    const cycle = this.createRequestCycle();
    const cycleSize = cycle.length;

    console.log(`📊 Load Test Configuration:`);
    console.log(`   Rate: ${this.config.rate} RPS`);
    console.log(`   Duration: ${this.config.durationSeconds}s`);
    console.log(`   Total Requests: ${totalRequests}`);
    console.log(`   Tool Calls Order: ${this.config.toolCallsOrder}`);
    console.log(`   Request Cycle Size: ${cycleSize}`);
    console.log(`   Full Cycles: ${Math.floor(totalRequests / cycleSize)}`);
    console.log(`   Remaining Requests: ${totalRequests % cycleSize}`);
    console.log();

    let vegetaOutput = '';

    for (let i = 0; i < totalRequests; i++) {
      const cycleIndex = i % cycleSize;
      const toolName = cycle[cycleIndex];

      const target = this.generateTarget(toolName, this.currentAuthToken);

      if (!target) {
        console.warn(`❌ Failed to generate target for tool: ${toolName}`);
        continue;
      }

      // Simulate token storage from auth response
      if (toolName === 'auth') {
        // In production, this token would be extracted from the auth response
        // For testing, we use a fixed token that the mock server recognizes
        this.currentAuthToken = crypto.randomBytes(16).toString('hex');
      }

      vegetaOutput += this.targetToVegetaFormat(target) + '\n';
      this.requestCounter++;
    }

    console.log(`✅ Generated ${this.requestCounter} targets for Vegeta load test`);

    return vegetaOutput;
  }

  /**
   * Write targets to file for Vegeta
   */
  public writeTargetsToFile(filepath: string, targets: string): void {
    const fs = require('fs');
    fs.writeFileSync(filepath, targets);
    console.log(`📝 Targets written to ${filepath}`);
  }

  /**
   * Get statistics about generated targets
   */
  public getStats(): {
    totalTargets: number;
    uniqueEndpoints: number;
    targetsByMethod: Record<string, number>;
  } {
    const targetsByMethod: Record<string, number> = {};

    // This would need to be calculated after generation
    return {
      totalTargets: this.requestCounter,
      uniqueEndpoints: Object.keys(toolCalls).length,
      targetsByMethod,
    };
  }
}

export default VegetaTargetsGenerator;
