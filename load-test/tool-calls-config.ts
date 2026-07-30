/**
 * Tool Calls Configuration
 *
 * This file defines all available tool calls for the load test.
 * Each tool call includes:
 * - name: Identifier for the tool call (must match TOOL_CALLS_ORDER in .env)
 * - method: HTTP method (GET, POST, PUT, DELETE, etc.)
 * - endpoint: API endpoint path (relative to base URL)
 * - requestBody: Optional request body (function that returns dynamic data)
 * - requiresAuth: Whether this call requires authentication token
 *
 * IMPORTANT: The order in TOOL_CALLS_ORDER in .env determines the sequence
 * of execution. For example, with TOOL_CALLS_ORDER=auth,get_resources,create_resource,
 * the load test will:
 * 1. Call auth endpoint first
 * 2. Call get_resources endpoint second
 * 3. Call create_resource endpoint third
 * 4. Repeat this cycle based on weights defined in TOOL_CALLS_DISTRIBUTION
 */

import crypto from 'crypto';

export interface ToolCall {
  name: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  endpoint: string;
  requestBody?: (token?: string) => Record<string, unknown>;
  requiresAuth: boolean;
  description: string;
}

const generateResourceId = (): string => {
  return crypto.randomBytes(8).toString('hex');
};

const generateTimestamp = (): string => {
  return new Date().toISOString();
};

/**
 * Tool Calls Definition
 * These are the endpoints that will be called during the load test
 * They are executed according to the order and weights specified in .env
 */
export const toolCalls: Record<string, ToolCall> = {
  // STEP 1: Authentication (must be first to obtain token)
  // Authenticates with Auth0 client credentials and obtains access token
  auth: {
    name: 'auth',
    method: 'POST',
    endpoint: '/oauth/token',
    requestBody: () => ({
      client_id: process.env.AUTH0_CLIENT_ID || '',
      client_secret: process.env.AUTH0_CLIENT_SECRET || '',
      audience: 'https://api.example.com',
      grant_type: 'client_credentials',
    }),
    requiresAuth: false,
    description: 'Authenticate and obtain access token from Auth0',
  },

  // STEP 2: Get Resources (read operation)
  // Retrieves a list of resources from the API
  get_resources: {
    name: 'get_resources',
    method: 'GET',
    endpoint: '/api/resources',
    requiresAuth: true,
    description: 'Retrieve list of resources',
  },

  // STEP 3: Create Resource (write operation)
  // Creates a new resource in the system
  create_resource: {
    name: 'create_resource',
    method: 'POST',
    endpoint: '/api/resources',
    requestBody: () => ({
      name: `resource-${generateResourceId()}`,
      description: 'Load test resource',
      type: 'test',
      created_at: generateTimestamp(),
      metadata: {
        test_id: generateResourceId(),
        batch_size: 100,
      },
    }),
    requiresAuth: true,
    description: 'Create a new resource',
  },

  // STEP 4: Update Resource (write operation)
  // Updates an existing resource
  update_resource: {
    name: 'update_resource',
    method: 'PUT',
    endpoint: `/api/resources/${generateResourceId()}`,
    requestBody: () => ({
      status: 'updated',
      updated_at: generateTimestamp(),
      version: 2,
      data: {
        field1: 'value1',
        field2: 'value2',
      },
    }),
    requiresAuth: true,
    description: 'Update an existing resource',
  },

  // STEP 5: Delete Resource (write operation)
  // Deletes a resource
  delete_resource: {
    name: 'delete_resource',
    method: 'DELETE',
    endpoint: `/api/resources/${generateResourceId()}`,
    requiresAuth: true,
    description: 'Delete a resource',
  },
};

/**
 * Parse tool calls order from environment variable
 *
 * Format: "auth,get_resources,create_resource,update_resource,delete_resource"
 * This defines the sequence in which tool calls will be executed
 */
export const parseToolCallsOrder = (orderString: string): string[] => {
  return orderString
    .split(',')
    .map((call) => call.trim())
    .filter((call) => call.length > 0);
};

/**
 * Parse tool calls distribution weights from environment variable
 *
 * Format: "auth:1,get_resources:3,create_resource:1,update_resource:1"
 * Higher weight = called more frequently in the load test
 */
export const parseToolCallsDistribution = (
  distributionString: string,
): Record<string, number> => {
  const distribution: Record<string, number> = {};
  const parts = distributionString.split(',');

  for (const part of parts) {
    const [name, weight] = part.trim().split(':');
    if (name && weight) {
      distribution[name] = parseInt(weight, 10);
    }
  }

  return distribution;
};

/**
 * Validate that all tool calls in order exist and are configured
 */
export const validateToolCallsConfig = (order: string[]): boolean => {
  for (const callName of order) {
    if (!toolCalls[callName]) {
      console.error(`❌ Tool call '${callName}' not found in toolCalls config`);
      return false;
    }
  }
  return true;
};
