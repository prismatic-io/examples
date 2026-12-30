# OpenAI Agent Integration for Prismatic

A reference implementation for building OpenAI agents on Prismatic's Code-Native Integration platform. This example demonstrates best practices for creating conversational AI integrations with tool usage and agent routing patterns.

## Quick Start

```bash
# Clone and install
git clone https://github.com/prismatic-io/examples.git
cd examples/integrations/code-native/data-enrichment-with-ai/openai-agent
npm install

# Set your OpenAI API key (the chat scripts read it from your shell, not from .env)
export OPENAI_API_KEY=sk-proj-...

# Test locally with interactive chat
npm run chat

# Deploy to Prismatic
npm run import
```

## Overview

This integration deploys six flows that showcase different OpenAI Agents SDK patterns:

1. **Basic Chat** - Simple conversational agent
2. **API Agent** - Wraps your API endpoints as AI tools
3. **Agent Routing** - Dynamic routing to specialized agents
4. **Integrations as Tools** - Use deployed Prismatic integrations as tools
5. **Agent as Tools** - Compose specialized agents as reusable tools
6. **Hosted Tools** - OpenAI's built-in web search and code interpreter

The `src/flows/` directory has two more flows. They aren't exported from `src/flows/index.ts`, so they aren't deployed with the integration:

- **Approval Flow** (`agentWithApprovals.ts`) - Asks a person to approve tool calls that write data. Try it locally with `npm run chat:approvals`.
- **Structured Output** (`agentStructuredOutput.ts`) - Returns a response that conforms to a Zod schema.

To deploy either one, add it to the array in `src/flows/index.ts`.

## Interactive Testing

This example includes interactive chat scripts for testing each flow locally or against deployed Prismatic instances.

### Local Testing

Test flows locally without deployment:

```bash
# Basic conversational AI
npm run chat

# API tools demonstration
npm run chat:api

# Agent routing demonstration
npm run chat:routing

# Test other available scripts
npm run chat:tools        # Agent composition
npm run chat:hosted       # OpenAI hosted tools
npm run chat:approvals    # Human approval for tool calls
npm run chat:integrations # Prismatic integrations as tools
```

### Prismatic Testing

Test against deployed system instances:

```bash
# Set Prismatic credentials
export PRISMATIC_REFRESH_TOKEN=your-token

# Import and deploy
npm run import

# Test against deployed instance
npm run chat  # Automatically detects Prismatic mode
```

## Flows

### 1. Basic Chat (`basicChat`)

Simple conversational AI without tools.

**Use cases**: Q&A, chatbots, content generation

**Test it**:

```bash
npm run chat
```

### 2. API Agent (`apiAgent`)

Demonstrates wrapping REST APIs as AI tools for data access and manipulation.

**Available tools**:

- `get_current_user_info` - Fetch user details
- `get_users_posts` - List user posts
- `get_post` - Get specific post
- `get_post_comments` - Fetch comments

**Use cases**: API orchestration, data access, read operations

**Test it**:

```bash
npm run chat:api
# Try: "Show me the latest posts"
```

### 3. Agent Routing (`agentRouting`)

Intelligent routing to specialized agents using handoff patterns.

**Specialized agents**:

- **Triage Agent** - Routes based on intent
- **Order Lookup Agent** - Handles order queries
- **Support Agent** - Creates support tickets

**Use cases**: Multi-system workflows, intent-based routing, specialized handling

**Test it**:

```bash
npm run chat:routing
# Try: "Where is my order ORD-12345?"
```

### 4. Integrations as Tools (`integrationsAsTools`)

Uses deployed Prismatic integrations as AI tools. Dynamically loads available integrations for a customer.

**Setup**:

```bash
export CUSTOMER_EXTERNAL_ID=your-customer-id
npm run chat:integrations
```

**Use cases**: Customer-specific tools, multi-tenant scenarios, dynamic tool loading

### 5. Agent as Tools (`agentAsTools`)

Demonstrates composing specialized agents as reusable tools.

**Available agents**:

- **Summarizer** - Text summarization specialist

**Use cases**: Multi-agent systems, task delegation, modular AI

**Test it**:

```bash
npm run chat:tools
# Try: "Summarize this text: [paste long text]"
```

### 6. Hosted Tools (`hostedTools`)

Leverages OpenAI's built-in hosted tools.

**Available tools**:

- Web search - Real-time web information
- Code interpreter - Runs code in OpenAI's sandbox

**Use cases**: Current events, web research, real-time data

**Test it**:

```bash
npm run chat:hosted
# Try: "Search for the latest AI news"
```

## Architecture

### Flow Input/Output Types

Flows use simple request/response types:

```typescript
// Input
interface ChatRequest {
  message?: string | null;
  conversationId: string;
  lastResponseId?: string;
  interruptions?: Interruption[];
  state?: string;
}

// Output
interface ChatResponse {
  response?: string;
  conversationId: string;
  lastResponseId: string;
  interruptions?: Interruption[];
  state?: string;
}
```

### Chat Script Architecture

The interactive chat scripts use a shared functional library for consistency:

```typescript
// scripts/lib/chat-utils.ts
export async function runChatLoop(config: {
  flow: any;
  flowName: string;
  stableKey: string;
  description?: string;
  examplePrompts?: string[];
});

// Individual scripts are simple configurations
// scripts/chat.ts
runChatLoop({
  flow: basicChat,
  flowName: "Basic Chat",
  stableKey: "basic-chat",
  description: "Simple conversational AI",
});
```

### Flow Implementation Pattern

```typescript
export const myFlow = flow({
  name: "My Flow",
  stableKey: "my-flow",
  onExecution: async ({ configVars }, params) => {
    // 1. Set OpenAI key
    setDefaultOpenAIKey(configVars.OPENAI_API_KEY.fields.apiKey);

    // 2. Create agent directly
    const agent = new Agent({
      name: "Assistant",
      instructions: configVars.SYSTEM_PROMPT,
      tools: [
        /* your tools */
      ],
    });

    // 3. Get input
    const { message, conversationId, lastResponseId } = params.onTrigger.results.body
      .data as ChatRequest;

    // 4. Run agent
    const result = await run(agent, [user(message)], {
      previousResponseId: lastResponseId,
    });

    // 5. Return response
    return {
      data: {
        response: result.finalOutput,
        lastResponseId: result.lastResponseId,
        conversationId,
      },
    };
  },
});
```

## Project Structure

```
openai-agent/
├── assets/                       # Integration icon (copied to dist/ on build)
├── scripts/                      # Interactive chat scripts
│   ├── lib/
│   │   └── chat-utils.ts        # Shared chat utilities
│   ├── chat.ts                  # Basic chat
│   ├── chat-api.ts              # API tools chat
│   ├── chat-approvals.ts        # Human-in-the-loop approvals chat
│   ├── chat-routing.ts          # Agent routing chat
│   ├── chat-tools.ts            # Agent as tools chat
│   ├── chat-hosted.ts           # Hosted tools chat
│   └── chat-integrations.ts     # Integrations chat
├── src/
│   ├── index.ts                 # Integration definition
│   ├── configPages.ts           # Config wizard (OpenAI connection, system prompt)
│   ├── componentRegistry.ts     # Component manifests used by the integration
│   ├── flows/                   # Prismatic flows
│   │   ├── basicChat.ts
│   │   ├── apiAgent.ts
│   │   ├── agentRouting.ts
│   │   ├── agentWithApprovals.ts
│   │   ├── agentStructuredOutput.ts
│   │   ├── integrationsAsTools.ts
│   │   ├── agentAsTools.ts
│   │   └── hostedTools.ts
│   ├── agents/                  # Agent tools
│   │   └── tools/               # Tool definitions
│   │       ├── api.ts           # API tools
│   │       ├── agents.ts        # Agent tools
│   │       ├── hosted.ts        # Hosted tools
│   │       ├── openaiHostedTools.ts    # OpenAI hosted tools
│   │       └── prismaticHostedTools.ts # Prismatic integrations as tools
│   ├── prismatic/               # Prismatic API client
│   │   ├── api/                # API functions
│   │   ├── auth/               # Authentication
│   │   ├── client/             # Client setup
│   │   └── types.ts            # Type definitions
│   ├── types.ts                 # Core types (ChatRequest, ChatResponse)
│   └── test/                    # Vitest tests
├── .spectral/                   # Prismatic config
│   ├── index.ts                # Type augmentation for config pages / component registry
│   └── prism.json              # Integration ID (gitignored, written by `npm run import`)
├── biome.json                   # Biome lint/format config
├── tsdown.config.mts            # Build config (bundles to dist/index.js)
├── tsconfig.json
├── vitest.config.mts
├── package.json
└── README.md
```

## Configuration

### Environment Variables

The chat scripts read these variables from your shell. If you'd rather keep them in a file, copy `.env.example` to `.env`, fill in your values, and run `set -a; source .env; set +a` to load them into your shell.

```bash
# Required for all flows
OPENAI_API_KEY=sk-proj-...

# Optional: Enable Prismatic mode
PRISMATIC_REFRESH_TOKEN=your-refresh-token

# Optional: For integrationsAsTools flow
CUSTOMER_EXTERNAL_ID=customer-123

# Optional: Custom system prompt
SYSTEM_PROMPT="You are a helpful assistant"
```

### Prismatic Deployment

1. **Import the integration**:

```bash
npm run import
# Creates .spectral/prism.json with integration ID
```

2. **Deploy system instance**:

- Navigate to Prismatic UI
- Deploy a system instance
- Configure OpenAI API key

3. **Test with chat scripts**:

```bash
export PRISMATIC_REFRESH_TOKEN=your-token
npm run chat  # Automatically uses webhook mode
```

## Extending

### Adding a New Flow

1. Create flow in `src/flows/`:

```typescript
import { flow } from "@prismatic-io/spectral";
import { Agent, run, setDefaultOpenAIKey, user } from "@openai/agents";
import { ChatRequest } from "../types";

export const myFlow = flow({
  name: "My Flow",
  stableKey: "my-flow",
  onExecution: async ({ configVars }, params) => {
    // Set API key
    setDefaultOpenAIKey(configVars.OPENAI_API_KEY.fields.apiKey);

    // Create agent
    const agent = new Agent({
      name: "My Assistant",
      instructions: configVars.SYSTEM_PROMPT,
      tools: [
        /* your tools */
      ],
    });

    // Get input
    const { message, conversationId, lastResponseId } = params.onTrigger.results.body
      .data as ChatRequest;

    // Run agent
    const result = await run(agent, [user(message)], {
      previousResponseId: lastResponseId,
    });

    return {
      data: {
        response: result.finalOutput,
        lastResponseId: result.lastResponseId,
        conversationId,
      },
    };
  },
});
```

2. Add to `src/flows/index.ts`

3. Create chat script in `scripts/`:

```typescript
#!/usr/bin/env node
import { runChatLoop } from "./lib/chat-utils";
import { myFlow } from "../src/flows/myFlow";

runChatLoop({
  flow: myFlow,
  flowName: "My Flow",
  stableKey: "my-flow",
  description: "What my flow does",
});
```

### Creating Custom Tools

```typescript
import { tool } from "@openai/agents";
import { z } from "zod";

const myTool = tool({
  name: "my_tool",
  description: "What this tool does",
  parameters: z.object({
    input: z.string().describe("Tool input"),
  }),
  async execute({ input }) {
    // Implementation
    return `Result: ${input}`;
  },
});
```

### Wrapping Your API

```typescript
// src/agents/tools/myapi.ts
const API_BASE = "https://api.example.com";

const getResource = tool({
  name: "get_resource",
  description: "Fetch a resource",
  parameters: z.object({
    id: z.string(),
  }),
  async execute({ id }) {
    const response = await fetch(`${API_BASE}/resources/${id}`);
    return await response.json();
  },
});

export default { getResource };
```

## Testing

### Interactive Testing

```bash
# Test each flow interactively
npm run chat
npm run chat:api
npm run chat:routing
# ... etc
```

### Unit Tests

```bash
npm test             # vitest run
```

The flow tests in `src/test/` call the live OpenAI API. They read `OPENAI_API_KEY` from `.env` (or your shell) and are skipped when it is not set.

### Build, Typecheck and Lint

```bash
npm run build        # Bundle with tsdown into dist/
npm run typecheck    # tsc --noEmit
npm run lint         # biome lint .
npx biome format --write .   # Format code
```

`npm run build` inlines any `PRISMATIC_*` values found in `.env` (such as `PRISMATIC_REFRESH_TOKEN`) into the bundle. Leave them out of `.env` if you do not want them baked into the build.

### Webhook Testing

```bash
# Test deployed instance
curl -X POST https://your-webhook-url \
  -H "Content-Type: application/json" \
  -d '{
    "conversationId": "test-123",
    "message": "Hello, how are you?"
  }'
```

## Resources

- [OpenAI Agents SDK](https://github.com/openai/openai-agents-js)
- [Prismatic Documentation](https://prismatic.io/docs/)

## Contributing

This is reference architecture for Prismatic customers. Feel free to:

- Fork and adapt for your use case
- Submit issues for bugs or questions
