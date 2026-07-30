/**
 * Vegeta-Based Load Test Runner
 *
 * This is the main load test orchestrator that:
 * 1. Reads configuration from .env
 * 2. Starts the mock MCP server with Auth0 authentication
 * 3. Pre-generates all HTTP request targets for Vegeta
 * 4. Runs Vegeta at exactly the configured RATE for the full DURATION
 * 5. Collects and validates results
 * 6. Ensures issued rate matches configured rate within 1% tolerance
 *
 * Key requirements:
 * - Vegeta is the ONLY load generator (no Bash loops, curl, sleep, etc.)
 * - All requests are pre-generated before the test starts
 * - Tool calls follow the specified order from .env
 * - Rate is verified using Vegeta's actual issued requests
 * - Test FAILS if issued rate differs from configured by more than 1%
 */

import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { spawn, spawnSync } from 'child_process';
import MockMCPServer from './mock-server';
import VegetaTargetsGenerator from './targets-generator';
import { validateToolCallsConfig, parseToolCallsOrder } from './tool-calls-config';

// Load environment variables
dotenv.config({ path: path.join(__dirname, '.env') });

interface LoadTestConfig {
  auth0ClientId: string;
  auth0ClientSecret: string;
  auth0TenantUrl: string;
  rate: number;
  duration: string;
  serverPort: number;
  serverHost: string;
  toolCallsOrder: string;
  toolCallsDistribution: string;
}

interface LoadTestResult {
  success: boolean;
  configuredRate: number;
  issuedRate: number;
  rateDiffPercentage: number;
  totalRequests: number;
  duration: string;
  errors: string[];
}

class VegetaLoadTest {
  private config: LoadTestConfig;
  private mockServer: MockMCPServer;
  private results: LoadTestResult;

  constructor() {
    this.config = this.parseConfig();
    this.mockServer = new MockMCPServer({
      port: this.config.serverPort,
      host: this.config.serverHost,
      clientId: this.config.auth0ClientId,
      clientSecret: this.config.auth0ClientSecret,
    });

    this.results = {
      success: false,
      configuredRate: this.config.rate,
      issuedRate: 0,
      rateDiffPercentage: 0,
      totalRequests: 0,
      duration: this.config.duration,
      errors: [],
    };
  }

  /**
   * Parse configuration from environment variables
   */
  private parseConfig(): LoadTestConfig {
    const rate = parseInt(process.env.RATE || '50', 10);
    const duration = process.env.DURATION || '30s';
    const serverPort = parseInt(process.env.MOCK_SERVER_PORT || '8000', 10);
    const serverHost = process.env.MOCK_SERVER_HOST || '127.0.0.1';
    const toolCallsOrder = process.env.TOOL_CALLS_ORDER || 'auth,get_resources,create_resource';
    const toolCallsDistribution =
      process.env.TOOL_CALLS_DISTRIBUTION || 'auth:1,get_resources:3,create_resource:1';

    return {
      auth0ClientId: process.env.AUTH0_CLIENT_ID || 'test_client_id',
      auth0ClientSecret: process.env.AUTH0_CLIENT_SECRET || 'test_client_secret',
      auth0TenantUrl: process.env.AUTH0_TENANT_URL || 'http://127.0.0.1:8000',
      rate,
      duration,
      serverPort,
      serverHost,
      toolCallsOrder,
      toolCallsDistribution,
    };
  }

  /**
   * Log configuration
   */
  private logConfig(): void {
    console.log('');
    console.log('═══════════════════════════════════════════════════════════');
    console.log('🚀 VEGETA LOAD TEST CONFIGURATION');
    console.log('═══════════════════════════════════════════════════════════');
    console.log(`Auth0 Client ID: ${this.config.auth0ClientId}`);
    console.log(`Mock Server: http://${this.config.serverHost}:${this.config.serverPort}`);
    console.log(`Rate: ${this.config.rate} RPS`);
    console.log(`Duration: ${this.config.duration}`);
    console.log(`Tool Calls Order: ${this.config.toolCallsOrder}`);
    console.log(`Tool Calls Distribution: ${this.config.toolCallsDistribution}`);
    console.log('═══════════════════════════════════════════════════════════');
    console.log('');
  }

  /**
   * Validate tool calls configuration
   */
  private validateConfig(): boolean {
    const order = parseToolCallsOrder(this.config.toolCallsOrder);

    if (order.length === 0) {
      this.results.errors.push('❌ TOOL_CALLS_ORDER is empty');
      return false;
    }

    if (!validateToolCallsConfig(order)) {
      this.results.errors.push(
        '❌ Invalid tool calls in TOOL_CALLS_ORDER - check tool-calls-config.ts',
      );
      return false;
    }

    console.log('✅ Configuration validation passed');
    return true;
  }

  /**
   * Convert duration string to seconds
   * Format: "30s", "1m", "2m30s"
   */
  private durationToSeconds(duration: string): number {
    const regex = /^(\d+)([smh])(?:(\d+)([s]))?$/;
    const match = duration.match(regex);

    if (!match) {
      throw new Error(`Invalid duration format: ${duration}. Use: 30s, 1m, 2m30s`);
    }

    let seconds = 0;

    if (match[2] === 'h') {
      seconds += parseInt(match[1], 10) * 3600;
    } else if (match[2] === 'm') {
      seconds += parseInt(match[1], 10) * 60;
    } else if (match[2] === 's') {
      seconds += parseInt(match[1], 10);
    }

    // Handle combined format like "2m30s"
    if (match[3] && match[4] === 's') {
      seconds += parseInt(match[3], 10);
    }

    return seconds;
  }

  /**
   * Start the mock MCP server
   */
  private async startServer(): Promise<void> {
    console.log('📋 Starting mock MCP server...');
    await this.mockServer.start();
    // Give server a moment to fully initialize
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  /**
   * Generate targets for Vegeta
   */
  private generateTargets(): string {
    console.log('📝 Generating load test targets...');

    const durationSeconds = this.durationToSeconds(this.config.duration);

    const generator = new VegetaTargetsGenerator({
      baseUrl: `http://${this.config.serverHost}:${this.config.serverPort}`,
      rate: this.config.rate,
      durationSeconds,
      toolCallsOrder: this.config.toolCallsOrder,
      toolCallsDistribution: this.config.toolCallsDistribution,
    });

    const targets = generator.generateTargets();
    const totalRequests = this.config.rate * durationSeconds;
    this.results.totalRequests = totalRequests;

    return targets;
  }

  /**
   * Run Vegeta load test
   *
   * This executes the actual load test using Vegeta's attack subcommand.
   * Vegeta will:
   * 1. Read pre-generated targets from stdin
   * 2. Issue requests at exactly the configured RATE
   * 3. Continue for the full DURATION
   * 4. Output results in Vegeta's JSON format
   */
  private runVegetaAttack(targets: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const durationSeconds = this.durationToSeconds(this.config.duration);

      console.log(`🔥 Starting Vegeta load test...`);
      console.log(
        `   Issuing ${this.config.rate} requests/sec for ${this.config.duration} (${this.results.totalRequests} total requests)`,
      );
      console.log('');

      // Execute: echo targets | vegeta attack -rate=RPS -duration=DURATION | vegeta dump
      const vegetaAttack = spawn('vegeta', [
        'attack',
        `-rate=${this.config.rate}`,
        `-duration=${this.config.duration}`,
      ]);

      let output = '';

      // Pipe targets to vegeta attack
      vegetaAttack.stdin.write(targets);
      vegetaAttack.stdin.end();

      // Capture attack output and pipe to vegeta dump
      vegetaAttack.stdout.on('data', (data) => {
        output += data.toString();
      });

      vegetaAttack.stderr.on('data', (data) => {
        console.error('❌ Vegeta attack error:', data.toString());
      });

      vegetaAttack.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`Vegeta attack failed with code ${code}`));
        } else {
          resolve(output);
        }
      });
    });
  }

  /**
   * Parse Vegeta output to extract metrics
   *
   * Vegeta outputs JSON-formatted results that we parse to:
   * 1. Count total requests issued
   * 2. Calculate actual request rate
   * 3. Verify rate matches configured rate within 1%
   */
  private parseVegetaResults(output: string): {
    issuedRequests: number;
    issuedRate: number;
    statusCodes: Record<string, number>;
  } {
    const lines = output.trim().split('\n');
    const results = {
      issuedRequests: 0,
      issuedRate: 0,
      statusCodes: {} as Record<string, number>,
    };

    for (const line of lines) {
      if (!line.trim()) continue;

      try {
        const json = JSON.parse(line);

        // Count successful requests
        if (json.code) {
          results.statusCodes[json.code] = (results.statusCodes[json.code] || 0) + 1;
        }

        results.issuedRequests++;
      } catch (error) {
        // Skip lines that aren't valid JSON
      }
    }

    const durationSeconds = this.durationToSeconds(this.config.duration);
    results.issuedRate = results.issuedRequests / durationSeconds;

    return results;
  }

  /**
   * Validate load test results
   *
   * Checks:
   * 1. Issued rate matches configured rate within 1% tolerance
   * 2. All requests were issued (approximately RATE × DURATION)
   * 3. No critical errors occurred
   */
  private validateResults(parseResults: {
    issuedRequests: number;
    issuedRate: number;
    statusCodes: Record<string, number>;
  }): boolean {
    console.log('');
    console.log('═══════════════════════════════════════════════════════════');
    console.log('📊 LOAD TEST RESULTS');
    console.log('═══════════════════════════════════════════════════════════');

    const configuredRate = this.config.rate;
    const issuedRate = Math.round(parseResults.issuedRate * 100) / 100;
    const rateDiff = Math.abs(issuedRate - configuredRate);
    const rateDiffPercentage = (rateDiff / configuredRate) * 100;

    this.results.issuedRate = issuedRate;
    this.results.rateDiffPercentage = rateDiffPercentage;

    console.log(`Configured Rate: ${configuredRate} RPS`);
    console.log(`Issued Rate: ${issuedRate} RPS`);
    console.log(`Rate Difference: ${rateDiff} RPS (${rateDiffPercentage.toFixed(2)}%)`);
    console.log(`Total Requests Issued: ${parseResults.issuedRequests}`);
    console.log(`Expected Requests: ${this.results.totalRequests}`);
    console.log(`Status Codes:`);

    for (const [code, count] of Object.entries(parseResults.statusCodes)) {
      console.log(`  ${code}: ${count}`);
    }

    console.log('');

    // Validate rate within 1% tolerance
    if (rateDiffPercentage > 1.0) {
      this.results.errors.push(
        `❌ FAILED: Issued rate ${issuedRate} RPS differs from configured ${configuredRate} RPS by ${rateDiffPercentage.toFixed(2)}% (tolerance: 1%)`,
      );
      this.results.errors.push(
        '   This indicates a load-generator capacity failure. Vegeta cannot issue requests at the configured rate.',
      );
      console.log('❌ LOAD TEST FAILED');
      return false;
    }

    console.log('✅ LOAD TEST PASSED');
    this.results.success = true;
    return true;
  }

  /**
   * Main load test orchestration
   */
  public async run(): Promise<LoadTestResult> {
    try {
      this.logConfig();

      // Validate configuration
      if (!this.validateConfig()) {
        return this.results;
      }

      // Start mock server
      await this.startServer();

      // Generate targets
      const targets = this.generateTargets();

      // Run Vegeta attack
      const vegetaOutput = await this.runVegetaAttack(targets);

      // Parse results
      const parseResults = this.parseVegetaResults(vegetaOutput);

      // Validate results
      this.validateResults(parseResults);

      return this.results;
    } catch (error) {
      this.results.errors.push(`❌ Load test error: ${(error as Error).message}`);
      console.error('❌ Load test failed:', error);
      return this.results;
    } finally {
      // Cleanup
      await this.mockServer.stop();
    }
  }
}

// Run the load test
async function main() {
  const loadTest = new VegetaLoadTest();
  const result = await loadTest.run();

  console.log('');
  console.log('═══════════════════════════════════════════════════════════');

  if (result.success) {
    console.log('✅ Load test completed successfully');
    console.log(`   Issued Rate: ${result.issuedRate} RPS (within 1% of ${result.configuredRate} RPS)`);
  } else {
    console.log('❌ Load test failed');
    for (const error of result.errors) {
      console.log(`   ${error}`);
    }
  }

  console.log('═══════════════════════════════════════════════════════════');
  console.log('');

  process.exit(result.success ? 0 : 1);
}

main().catch(console.error);
