import serverlessHttp from 'serverless-http';
import express from 'express';
import cors from 'cors';
import { randomUUID } from 'crypto';
import { DynamoDBClient, PutItemCommand, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import { getMcpServer, listMcpServers, reloadRegistry } from './mcp-registry.js';

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const JOBS_TABLE = process.env.JOBS_TABLE;
const WORKER_FUNCTION_NAME = process.env.WORKER_FUNCTION_NAME;

const dynamo = new DynamoDBClient({ region: process.env.AWS_REGION || 'us-west-2' });
const lambda = new LambdaClient({ region: process.env.AWS_REGION || 'us-west-2' });

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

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

    const jobId = randomUUID();
    const ttl = Math.floor(Date.now() / 1000) + 3600;

    await dynamo.send(new PutItemCommand({
      TableName: JOBS_TABLE,
      Item: {
        jobId: { S: jobId },
        status: { S: 'pending' },
        ttl: { N: String(ttl) },
        createdAt: { S: new Date().toISOString() },
      },
    }));

    await lambda.send(new InvokeCommand({
      FunctionName: WORKER_FUNCTION_NAME,
      InvocationType: 'Event',
      Payload: JSON.stringify({ jobId, mcpServerId, userToken, messages, systemPrompt }),
    }));

    res.status(202).json({ jobId });
  } catch (error) {
    console.error('Chat submit error:', error);
    res.status(500).json({ error: error.message || 'Failed to submit chat request' });
  }
});

app.get('/api/chat/:jobId', async (req, res) => {
  try {
    const { jobId } = req.params;

    const result = await dynamo.send(new GetItemCommand({
      TableName: JOBS_TABLE,
      Key: { jobId: { S: jobId } },
    }));

    if (!result.Item) {
      return res.status(404).json({ error: 'Job not found' });
    }

    const jobStatus = result.Item.status?.S;
    const jobResult = result.Item.result?.S;
    const jobError = result.Item.errorMessage?.S;

    if (jobStatus === 'done') {
      return res.json({
        status: 'done',
        result: JSON.parse(jobResult || '{}'),
      });
    }

    if (jobStatus === 'error') {
      return res.status(500).json({
        status: 'error',
        error: jobError || 'Chat request failed',
      });
    }

    res.json({ status: jobStatus });
  } catch (error) {
    console.error('Chat poll error:', error);
    res.status(500).json({ error: error.message || 'Failed to poll job status' });
  }
});

export const handler = serverlessHttp(app);
