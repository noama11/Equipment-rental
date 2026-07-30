# Vegeta-Based Load Test for Mock MCP Server with Auth0

This is a production-grade load test suite using **Vegeta** as the sole load generator. It tests a mock MCP (Model Context Protocol) server with Auth0 client credentials authentication.

## ✨ Key Features

- **Vegeta as the only load generator** - No Bash loops, `curl`, `sleep`, or custom schedulers
- **Pre-generated request targets** - All HTTP requests are created before the test starts
- **Configurable tool call order** - Specify exact sequence of API calls via `.env`
- **Auth0 client credentials flow** - Production-like authentication
- **Rate verification** - Validates that Vegeta issues requests at exactly the configured rate (within 1% tolerance)
- **Clear configuration** - Environment variables and structured config files
- **Load-generator capacity validation** - Fails explicitly if rate cannot be maintained

## 📋 Directory Structure

```
load-test/
├── .env                          # Environment configuration (DO NOT COMMIT)
├── .env.example                  # Template for environment variables
├── load-test.ts                  # Main load test orchestrator
├── mock-server.ts                # Mock MCP server with Auth0 auth
├── targets-generator.ts          # Vegeta targets pre-generator
├── tool-calls-config.ts          # Tool call definitions and order
├── package.json                  # Dependencies
├── tsconfig.json                 # TypeScript configuration
└── README.md                     # This file
```

## 🚀 Quick Start

### 1. Install Dependencies

```bash
cd load-test
npm install
```

### 2. Install Vegeta

Vegeta must be installed on your system:

```bash
# macOS
brew install vegeta

# Ubuntu/Debian
sudo apt-get install vegeta

# Or build from source
go install github.com/tsenart/vegeta@latest
```

Verify installation:
```bash
vegeta -version
```

### 3. Configure Environment

Copy the example configuration:
```bash
cp .env.example .env
```

Edit `.env` with your settings (see Configuration section below).

### 4. Run the Load Test

```bash
npm run load-test
```

Or build and run separately:
```bash
npm run build
npm start
```

For development with live reloading:
```bash
npm run dev
```

## ⚙️ Configuration

### Environment Variables (`.env`)

The `.env` file controls all aspects of the load test:

```env
# Auth0 Client Credentials
AUTH0_CLIENT_ID=your_client_id
AUTH0_CLIENT_SECRET=your_client_secret
AUTH0_TENANT_URL=http://127.0.0.1:8000

# Load Test Parameters
RATE=50                          # Requests per second
DURATION=30s                     # Duration: 30s, 1m, 2m30s, etc.

# Server Configuration
MOCK_SERVER_PORT=8000
MOCK_SERVER_HOST=127.0.0.1

# Tool Call Execution Order
TOOL_CALLS_ORDER=auth,get_resources,create_resource,update_resource

# Tool Call Distribution (weights)
TOOL_CALLS_DISTRIBUTION=auth:1,get_resources:3,create_resource:1,update_resource:1
```

### TOOL_CALLS_ORDER

Specifies the **exact sequence** in which tool calls are executed:

```env
# Example 1: Simple sequence
TOOL_CALLS_ORDER=auth,get_resources

# Example 2: Longer sequence with repeats
TOOL_CALLS_ORDER=auth,get_resources,create_resource,update_resource,delete_resource

# Example 3: Custom order for specific workflow
TOOL_CALLS_ORDER=auth,create_resource,get_resources,update_resource
```

**Important:** The order determines the execution sequence. For example, with:
```
TOOL_CALLS_ORDER=auth,get_resources,create_resource
```

The load test will execute:
1. First request: `auth` (get token)
2. Second request: `get_resources` (list resources)
3. Third request: `create_resource` (create new resource)
4. Repeat cycle...

### TOOL_CALLS_DISTRIBUTION

Specifies how many times each tool is called per cycle using **weight values**:

```env
# Each tool called once per cycle
TOOL_CALLS_DISTRIBUTION=auth:1,get_resources:1,create_resource:1

# Get resources called 3x more often than auth
TOOL_CALLS_DISTRIBUTION=auth:1,get_resources:3,create_resource:1

# Complex distribution
TOOL_CALLS_DISTRIBUTION=auth:1,get_resources:5,create_resource:2,update_resource:1
```

**How it works:**
- Sum of weights = cycle size
- If `auth:1, get_resources:3, create_resource:1` → cycle size is 5
- In each 5-request cycle:
  - `auth` is called 1 time
  - `get_resources` is called 3 times
  - `create_resource` is called 1 time

**Example with RATE=100 RPS and weights above:**
- Cycle size = 5
- Full cycles per second = 100 / 5 = 20 cycles/sec
- Actual rate per tool:
  - `auth` = 20 RPS
  - `get_resources` = 60 RPS
  - `create_resource` = 20 RPS

## 📝 Defining Tool Calls

Tool calls are defined in `tool-calls-config.ts`. Each tool includes:

```typescript
export const toolCalls: Record<string, ToolCall> = {
  my_tool: {
    name: 'my_tool',
    method: 'POST',                    // GET, POST, PUT, DELETE, PATCH
    endpoint: '/api/my-endpoint',
    requestBody: () => ({              // Optional dynamic request body
      field1: 'value',
      timestamp: new Date().toISOString(),
    }),
    requiresAuth: true,                // Requires Bearer token
    description: 'Description of tool call',
  },
};
```

### Adding New Tool Calls

1. Add entry to `toolCalls` object in `tool-calls-config.ts`:

```typescript
custom_operation: {
  name: 'custom_operation',
  method: 'POST',
  endpoint: '/api/custom',
  requestBody: () => ({
    id: crypto.randomUUID(),
    data: 'test',
  }),
  requiresAuth: true,
  description: 'Custom operation for testing',
}
```

2. Add to `TOOL_CALLS_ORDER` in `.env`:

```env
TOOL_CALLS_ORDER=auth,get_resources,custom_operation
```

3. Add to `TOOL_CALLS_DISTRIBUTION` in `.env`:

```env
TOOL_CALLS_DISTRIBUTION=auth:1,get_resources:3,custom_operation:1
```

## 🔥 How the Load Test Works

### Phase 1: Configuration & Validation
1. Load environment variables from `.env`
2. Validate tool call configuration
3. Log all settings

### Phase 2: Server Startup
1. Start mock MCP server on configured host/port
2. Server handles Auth0 authentication and tool calls

### Phase 3: Target Pre-Generation
1. Calculate total requests: `RATE × DURATION` (e.g., 50 RPS × 30s = 1500 requests)
2. Parse tool call order and weights
3. Build request cycle based on weights
4. Generate all HTTP targets in Vegeta's line-delimited JSON format
5. **No requests are issued yet** - only target creation

### Phase 4: Vegeta Attack
Vegeta executes the load test:
- Reads pre-generated targets from stdin
- Issues requests at exactly `RATE` requests per second
- Continues for the full `DURATION`
- Collects response codes and timing data

### Phase 5: Results Validation
1. Parse Vegeta's JSON output
2. Count total requests issued
3. Calculate actual issued rate: `total_requests / duration_seconds`
4. **Fail if issued rate differs from configured rate by more than 1%**
5. Report detailed statistics

## 📊 Output and Results

### Load Test Start

```
═══════════════════════════════════════════════════════════
🚀 VEGETA LOAD TEST CONFIGURATION
═══════════════════════════════════════════════════════════
Auth0 Client ID: test_client_id_12345
Mock Server: http://127.0.0.1:8000
Rate: 50 RPS
Duration: 30s
Tool Calls Order: auth,get_resources,create_resource,update_resource
Tool Calls Distribution: auth:1,get_resources:3,create_resource:1,update_resource:1
═══════════════════════════════════════════════════════════
```

### During Test

```
📊 Load Test Configuration:
   Rate: 50 RPS
   Duration: 30s
   Total Requests: 1500
   Tool Calls Order: auth,get_resources,create_resource,update_resource
   Request Cycle Size: 6
   Full Cycles: 250
   Remaining Requests: 0

✅ Generated 1500 targets for Vegeta load test
✅ Configuration validation passed
📋 Starting mock MCP server...
✅ Mock MCP Server running at http://127.0.0.1:8000
📝 Generating load test targets...
🔥 Starting Vegeta load test...
   Issuing 50 requests/sec for 30s (1500 total requests)
```

### Results

#### Success
```
═══════════════════════════════════════════════════════════
📊 LOAD TEST RESULTS
═══════════════════════════════════════════════════════════
Configured Rate: 50 RPS
Issued Rate: 50.1 RPS
Rate Difference: 0.1 RPS (0.20%)
Total Requests Issued: 1503
Expected Requests: 1500
Status Codes:
  200: 780
  201: 300
  401: 120
  204: 300

✅ LOAD TEST PASSED

═══════════════════════════════════════════════════════════
✅ Load test completed successfully
   Issued Rate: 50.1 RPS (within 1% of 50 RPS)
═══════════════════════════════════════════════════════════
```

#### Failure (Rate Not Maintained)
```
❌ FAILED: Issued rate 48.5 RPS differs from configured 50 RPS by 3.00% (tolerance: 1%)
   This indicates a load-generator capacity failure. Vegeta cannot issue requests at the configured rate.
❌ LOAD TEST FAILED
```

## 🔍 Understanding the Rate Validation

The load test validates that Vegeta **actually issued** requests at the configured rate:

**Why this matters:**
- A load generator must maintain the configured rate under test conditions
- If it cannot, the results are invalid and the test fails
- This is a "load-generator capacity failure"

**Example Calculation:**
- Configured rate: 50 RPS
- Tolerance: 1% = 0.5 RPS
- Minimum acceptable issued rate: 49.5 RPS
- Maximum acceptable issued rate: 50.5 RPS

**If actual issued rate = 48.5 RPS:**
- Difference: 1.5 RPS = 3% above tolerance
- **Test FAILS** - Vegeta cannot issue at configured rate

## 🐛 Troubleshooting

### Vegeta command not found
```bash
# Install Vegeta
brew install vegeta  # macOS
sudo apt-get install vegeta  # Ubuntu
go install github.com/tsenart/vegeta@latest  # Source
```

### Port already in use
```bash
# Change MOCK_SERVER_PORT in .env
MOCK_SERVER_PORT=8001
```

### Rate validation fails
The load test failed to maintain the configured rate. This typically means:
1. **System is overloaded** - Reduce RATE or DURATION
2. **Network issues** - Check mock server connectivity
3. **Vegeta installation issue** - Ensure Vegeta is properly installed

To debug:
```bash
# Test Vegeta directly
echo "GET http://127.0.0.1:8000/api/resources" | vegeta attack -rate=10 -duration=5s | vegeta dump
```

### Authentication errors
Ensure `.env` has valid credentials:
```env
AUTH0_CLIENT_ID=test_client_id_12345
AUTH0_CLIENT_SECRET=test_client_secret_abcdef
```

## 📈 Performance Analysis

After a successful load test, analyze results:

1. **Request Rate** - Was the configured rate maintained?
2. **Response Times** - Check the `processingTimeMs` in mock server stats
3. **Error Rates** - Monitor 4xx and 5xx status codes
4. **Throughput** - How many requests per second succeeded?

## 🔗 Tool Calls Reference

### Built-in Tool Calls

#### `auth` - OAuth Token Exchange
- **Method:** POST
- **Endpoint:** `/oauth/token`
- **Requires Auth:** No
- **Purpose:** Obtain access token using client credentials
- **Body:** `{ client_id, client_secret, grant_type: "client_credentials" }`

#### `get_resources` - List Resources
- **Method:** GET
- **Endpoint:** `/api/resources`
- **Requires Auth:** Yes
- **Purpose:** Retrieve list of resources

#### `create_resource` - Create Resource
- **Method:** POST
- **Endpoint:** `/api/resources`
- **Requires Auth:** Yes
- **Purpose:** Create a new resource
- **Body:** `{ name, description, type, metadata }`

#### `update_resource` - Update Resource
- **Method:** PUT
- **Endpoint:** `/api/resources/:id`
- **Requires Auth:** Yes
- **Purpose:** Update an existing resource
- **Body:** `{ status, version, data }`

#### `delete_resource` - Delete Resource
- **Method:** DELETE
- **Endpoint:** `/api/resources/:id`
- **Requires Auth:** Yes
- **Purpose:** Delete a resource

## 📚 Additional Resources

- [Vegeta Documentation](https://github.com/tsenart/vegeta)
- [Load Testing Best Practices](https://en.wikipedia.org/wiki/Load_testing)
- [Auth0 Client Credentials Flow](https://auth0.com/docs/get-started/authentication-and-authorization-flow/client-credentials-flow)

## 📝 Notes

- The mock server is **only for testing** and not suitable for production
- Client credentials are stored in `.env` - **never commit this file**
- Load test results depend on system resources - run multiple tests for consistency
- Rate validation uses Vegeta's actual issued requests, not successful throughput
