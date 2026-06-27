import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { connectToMcpServer, runChat } from './chat-engine.js';
import { getMcpServer, listMcpServers, reloadRegistry } from './mcp-registry.js';

dotenv.config();

const PORT = process.env.PORT || 4001;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL;
const SYSTEM_PROMPT = process.env.SYSTEM_PROMPT;

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Load MCP registry from env on startup
reloadRegistry();

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    anthropic_configured: !!ANTHROPIC_API_KEY,
    mcp_servers: listMcpServers().map((s) => s.id),
  });
});

app.get('/api/mcp-servers', (req, res) => {
  res.json({ servers: listMcpServers() });
});

app.post('/api/chat', async (req, res) => {
  try {
    const { messages, mcpServerId, userToken, systemPrompt } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages array is required' });
    }
    if (!mcpServerId) {
      return res.status(400).json({ error: 'mcpServerId is required' });
    }

    const mcpConfig = getMcpServer(mcpServerId);
    if (!mcpConfig) {
      return res.status(404).json({ error: `MCP server '${mcpServerId}' not found in registry` });
    }

    const { client: mcpClient, tools } = await connectToMcpServer(mcpConfig, userToken);

    const reply = await runChat({
      messages,
      mcpClient,
      tools,
      anthropicApiKey: ANTHROPIC_API_KEY,
      model: ANTHROPIC_MODEL,
      systemPrompt: systemPrompt || SYSTEM_PROMPT,
      userToken,
    });

    // Clean up the stdio transport
    try {
      await mcpClient.close();
    } catch {
      // ignore cleanup errors
    }

    res.json(reply);
  } catch (error) {
    console.error('Chat error:', error);
    res.status(500).json({ error: error.message || 'Chat request failed' });
  }
});

app.listen(PORT, () => {
  console.error(`MCP Chat Bridge listening on http://localhost:${PORT}`);
  console.error(`Anthropic API key: ${ANTHROPIC_API_KEY ? 'configured' : 'NOT CONFIGURED'}`);
  console.error(`Registered MCP servers: ${listMcpServers().map((s) => s.id).join(', ') || 'none'}`);
});
