/**
 * Mock MCP Server with Auth0 Client Credentials Authentication
 *
 * This server simulates an MCP (Model Context Protocol) server with:
 * - Auth0 client credentials authentication
 * - Token generation and validation
 * - Tool call endpoints for testing
 * - Request logging for monitoring
 */

import http from 'http';
import url from 'url';
import crypto from 'crypto';

interface TokenData {
  access_token: string;
  token_type: string;
  expires_in: number;
  issued_at: number;
}

interface MockServerConfig {
  port: number;
  host: string;
  clientId: string;
  clientSecret: string;
}

interface RequestStats {
  timestamp: string;
  method: string;
  path: string;
  statusCode: number;
  processingTimeMs: number;
  token?: string;
}

class MockMCPServer {
  private server: http.Server | null = null;
  private config: MockServerConfig;
  private tokens: Map<string, TokenData> = new Map();
  private requestStats: RequestStats[] = [];
  private resourceIds: Set<string> = new Set();

  constructor(config: MockServerConfig) {
    this.config = config;
  }

  /**
   * Generate a mock access token
   */
  private generateToken(clientId: string): TokenData {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenData: TokenData = {
      access_token: token,
      token_type: 'Bearer',
      expires_in: 3600,
      issued_at: Date.now(),
    };

    this.tokens.set(token, tokenData);
    return tokenData;
  }

  /**
   * Validate access token
   */
  private validateToken(token: string): boolean {
    const tokenData = this.tokens.get(token);
    if (!tokenData) return false;

    const now = Date.now();
    const expirationTime = tokenData.issued_at + tokenData.expires_in * 1000;
    return now < expirationTime;
  }

  /**
   * Extract bearer token from Authorization header
   */
  private extractBearerToken(authHeader: string | undefined): string | null {
    if (!authHeader) return null;
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      return parts[1];
    }
    return null;
  }

  /**
   * Handle OAuth token endpoint
   */
  private handleAuthToken(
    reqBody: string,
  ): {
    statusCode: number;
    body: Record<string, unknown>;
  } {
    try {
      const body = JSON.parse(reqBody);

      // Validate client credentials
      if (
        body.client_id !== this.config.clientId ||
        body.client_secret !== this.config.clientSecret
      ) {
        return {
          statusCode: 401,
          body: {
            error: 'unauthorized',
            error_description: 'Invalid client credentials',
          },
        };
      }

      // Validate grant type
      if (body.grant_type !== 'client_credentials') {
        return {
          statusCode: 400,
          body: {
            error: 'unsupported_grant_type',
            error_description: 'Only client_credentials grant type is supported',
          },
        };
      }

      const tokenData = this.generateToken(body.client_id);
      return {
        statusCode: 200,
        body: tokenData,
      };
    } catch (error) {
      return {
        statusCode: 400,
        body: {
          error: 'invalid_request',
          error_description: 'Failed to parse request body',
        },
      };
    }
  }

  /**
   * Handle GET /api/resources endpoint
   */
  private handleGetResources(token: string | null): {
    statusCode: number;
    body: Record<string, unknown>;
  } {
    if (!token || !this.validateToken(token)) {
      return {
        statusCode: 401,
        body: { error: 'Unauthorized' },
      };
    }

    return {
      statusCode: 200,
      body: {
        data: Array.from(this.resourceIds).slice(0, 10).map((id) => ({
          id,
          name: `Resource ${id.substring(0, 8)}`,
          created_at: new Date().toISOString(),
        })),
        total: this.resourceIds.size,
        limit: 10,
      },
    };
  }

  /**
   * Handle POST /api/resources endpoint (create)
   */
  private handleCreateResource(
    token: string | null,
    reqBody: string,
  ): {
    statusCode: number;
    body: Record<string, unknown>;
  } {
    if (!token || !this.validateToken(token)) {
      return {
        statusCode: 401,
        body: { error: 'Unauthorized' },
      };
    }

    try {
      const body = JSON.parse(reqBody);
      const resourceId = crypto.randomUUID();
      this.resourceIds.add(resourceId);

      return {
        statusCode: 201,
        body: {
          id: resourceId,
          name: body.name || `Resource ${resourceId.substring(0, 8)}`,
          description: body.description || '',
          type: body.type || 'default',
          created_at: new Date().toISOString(),
          status: 'created',
        },
      };
    } catch (error) {
      return {
        statusCode: 400,
        body: { error: 'Invalid request body' },
      };
    }
  }

  /**
   * Handle PUT /api/resources/:id endpoint (update)
   */
  private handleUpdateResource(
    token: string | null,
    resourceId: string,
    reqBody: string,
  ): {
    statusCode: number;
    body: Record<string, unknown>;
  } {
    if (!token || !this.validateToken(token)) {
      return {
        statusCode: 401,
        body: { error: 'Unauthorized' },
      };
    }

    try {
      const body = JSON.parse(reqBody);

      if (!this.resourceIds.has(resourceId)) {
        return {
          statusCode: 404,
          body: { error: 'Resource not found' },
        };
      }

      return {
        statusCode: 200,
        body: {
          id: resourceId,
          status: body.status || 'updated',
          updated_at: new Date().toISOString(),
          version: body.version || 2,
          ...body,
        },
      };
    } catch (error) {
      return {
        statusCode: 400,
        body: { error: 'Invalid request body' },
      };
    }
  }

  /**
   * Handle DELETE /api/resources/:id endpoint
   */
  private handleDeleteResource(
    token: string | null,
    resourceId: string,
  ): {
    statusCode: number;
    body: Record<string, unknown>;
  } {
    if (!token || !this.validateToken(token)) {
      return {
        statusCode: 401,
        body: { error: 'Unauthorized' },
      };
    }

    if (!this.resourceIds.has(resourceId)) {
      return {
        statusCode: 404,
        body: { error: 'Resource not found' },
      };
    }

    this.resourceIds.delete(resourceId);

    return {
      statusCode: 204,
      body: {},
    };
  }

  /**
   * Record request statistics
   */
  private recordStat(
    method: string,
    path: string,
    statusCode: number,
    processingTimeMs: number,
    token?: string,
  ): void {
    this.requestStats.push({
      timestamp: new Date().toISOString(),
      method,
      path,
      statusCode,
      processingTimeMs,
      token,
    });
  }

  /**
   * Create HTTP request handler
   */
  private createRequestHandler(): (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => void {
    return (req: http.IncomingMessage, res: http.ServerResponse) => {
      const startTime = Date.now();
      const parsedUrl = url.parse(req.url || '', true);
      const pathname = parsedUrl.pathname || '';
      const method = req.method || 'GET';
      const authHeader = req.headers.authorization as string | undefined;
      const token = this.extractBearerToken(authHeader);

      let statusCode = 404;
      let responseBody: Record<string, unknown> = { error: 'Not Found' };

      // Read request body
      let reqBody = '';
      req.on('data', (chunk) => {
        reqBody += chunk.toString();
      });

      req.on('end', () => {
        // Route requests
        if (pathname === '/oauth/token' && method === 'POST') {
          const result = this.handleAuthToken(reqBody);
          statusCode = result.statusCode;
          responseBody = result.body;
        } else if (pathname === '/api/resources' && method === 'GET') {
          const result = this.handleGetResources(token);
          statusCode = result.statusCode;
          responseBody = result.body;
        } else if (pathname === '/api/resources' && method === 'POST') {
          const result = this.handleCreateResource(token, reqBody);
          statusCode = result.statusCode;
          responseBody = result.body;
        } else if (pathname.startsWith('/api/resources/') && method === 'PUT') {
          const resourceId = pathname.split('/').pop() || '';
          const result = this.handleUpdateResource(token, resourceId, reqBody);
          statusCode = result.statusCode;
          responseBody = result.body;
        } else if (pathname.startsWith('/api/resources/') && method === 'DELETE') {
          const resourceId = pathname.split('/').pop() || '';
          const result = this.handleDeleteResource(token, resourceId);
          statusCode = result.statusCode;
          responseBody = result.body;
        }

        // Record statistics
        const processingTimeMs = Date.now() - startTime;
        this.recordStat(method, pathname, statusCode, processingTimeMs, token);

        // Send response
        res.writeHead(statusCode, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        });

        if (statusCode !== 204) {
          res.end(JSON.stringify(responseBody));
        } else {
          res.end();
        }
      });
    };
  }

  /**
   * Start the mock server
   */
  public start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = http.createServer(this.createRequestHandler());

      this.server.listen(this.config.port, this.config.host, () => {
        console.log(
          `✅ Mock MCP Server running at http://${this.config.host}:${this.config.port}`,
        );
        resolve();
      });
    });
  }

  /**
   * Stop the mock server
   */
  public stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => {
          console.log('✅ Mock MCP Server stopped');
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  /**
   * Get request statistics
   */
  public getStats(): {
    totalRequests: number;
    averageResponseTimeMs: number;
    requestsByStatusCode: Record<string, number>;
    requestsByEndpoint: Record<string, number>;
  } {
    const totalRequests = this.requestStats.length;
    const totalTime = this.requestStats.reduce(
      (sum, stat) => sum + stat.processingTimeMs,
      0,
    );
    const averageResponseTimeMs =
      totalRequests > 0 ? totalTime / totalRequests : 0;

    const requestsByStatusCode: Record<string, number> = {};
    const requestsByEndpoint: Record<string, number> = {};

    for (const stat of this.requestStats) {
      requestsByStatusCode[stat.statusCode] =
        (requestsByStatusCode[stat.statusCode] || 0) + 1;
      requestsByEndpoint[stat.path] = (requestsByEndpoint[stat.path] || 0) + 1;
    }

    return {
      totalRequests,
      averageResponseTimeMs,
      requestsByStatusCode,
      requestsByEndpoint,
    };
  }
}

export default MockMCPServer;
