import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Anthropic } from '@anthropic-ai/sdk';

const DEFAULT_SYSTEM_PROMPT = `You are a helpful AI assistant. You have access to tools that can read and modify data in the connected application.

When the user asks about revenue, cash flow, or earnest money, use the get_revenue_chart tool. It returns the actual monthly breakdown using tranche data and real earnest_money records, not the contract's em_pct estimate. Do not calculate earnest money as a percentage of contract value.

When the user wants to add or record earnest money, use the create_earnest_money tool. When they want to apply EM to a tranche (take down), use the create_tranche_earnest_credit tool.

When answering, be concise but include relevant numbers. If you perform an action (create, update, etc.), summarize what changed. If you need more context, ask the user for the missing details before calling a tool.`;

function buildApiTokenEnv(config, userToken) {
  // Merge registry env with user-provided token. User token wins.
  const env = { ...config.env };
  if (userToken) {
    if (config.userTokenEnvVar) {
      env[config.userTokenEnvVar] = userToken;
    } else if (config.apiTokenEnvVar) {
      // Fallback to the static token env var name if the MCP server uses one
      env[config.apiTokenEnvVar] = userToken;
    }
  }
  return env;
}

export async function connectToMcpServer(config, userToken) {
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args || [],
    env: buildApiTokenEnv(config, userToken),
  });

  const client = new Client({
    name: 'mcp-chat-bridge',
    version: '1.0.0',
  });

  await client.connect(transport);
  const { tools } = await client.listTools();

  return {
    client,
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema || { type: 'object', properties: {} },
    })),
  };
}

export async function runChat({ messages, mcpClient, tools, anthropicApiKey, model, systemPrompt, userToken }) {
  if (!anthropicApiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured');
  }

  const anthropic = new Anthropic({ apiKey: anthropicApiKey });
  let conversation = messages;
  const maxLoops = 10;

  for (let loop = 0; loop < maxLoops; loop++) {
    const response = await anthropic.messages.create({
      model: model || 'claude-3-5-sonnet-20241022',
      max_tokens: 4096,
      system: systemPrompt || DEFAULT_SYSTEM_PROMPT,
      messages: conversation,
      tools,
    });

    const textBlocks = response.content.filter((c) => c.type === 'text');
    const toolBlocks = response.content.filter((c) => c.type === 'tool_use');

    if (toolBlocks.length === 0) {
      return {
        role: 'assistant',
        content: textBlocks.map((c) => c.text).join('\n'),
      };
    }

    conversation.push({ role: 'assistant', content: response.content });

    for (const toolBlock of toolBlocks) {
      const toolResult = await mcpClient.callTool({
        name: toolBlock.name,
        arguments: toolBlock.input,
      });

      const resultText = toolResult.content
        .map((c) => (c.type === 'text' ? c.text : JSON.stringify(c)))
        .join('\n');

      conversation.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: toolBlock.id,
            content: resultText,
          },
        ],
      });
    }
  }

  throw new Error('Tool loop exceeded maximum iterations');
}
