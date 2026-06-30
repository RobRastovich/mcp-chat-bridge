import { DynamoDBClient, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { connectToMcpServer, runChat } from './chat-engine.js';
import { getMcpServer, reloadRegistry } from './mcp-registry.js';

const dynamo = new DynamoDBClient({ region: process.env.AWS_REGION || 'us-west-2' });
const JOBS_TABLE = process.env.JOBS_TABLE;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL;
const SYSTEM_PROMPT = process.env.SYSTEM_PROMPT;

reloadRegistry();

async function writeJob(jobId, status, result, error) {
  const ttl = Math.floor(Date.now() / 1000) + 3600; // 1 hour TTL
  const values = {
    ':s': { S: status },
    ':t': { N: String(ttl) },
    ':u': { S: new Date().toISOString() },
  };
  const names = { '#status': 'status', '#ttl': 'ttl' };
  let updateExpr = 'SET #status = :s, #ttl = :t, updatedAt = :u';

  if (result !== undefined) {
    values[':r'] = { S: JSON.stringify(result) };
    names['#result'] = 'result';
    updateExpr += ', #result = :r';
  }
  if (error !== undefined) {
    values[':e'] = { S: String(error) };
    updateExpr += ', errorMessage = :e';
  }

  await dynamo.send(new UpdateItemCommand({
    TableName: JOBS_TABLE,
    Key: { jobId: { S: jobId } },
    UpdateExpression: updateExpr,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  }));
}

export async function handler(event) {
  const { jobId, mcpServerId, userToken, messages, systemPrompt } = event;

  await writeJob(jobId, 'running');

  let mcpClient;
  try {
    const mcpConfig = getMcpServer(mcpServerId);
    if (!mcpConfig) throw new Error(`MCP server '${mcpServerId}' not found`);

    const { client: mcpClientInner, tools } = await connectToMcpServer(mcpConfig, userToken);
    mcpClient = mcpClientInner;

    const reply = await runChat({
      messages,
      mcpClient,
      tools,
      anthropicApiKey: ANTHROPIC_API_KEY,
      model: ANTHROPIC_MODEL,
      systemPrompt: systemPrompt || SYSTEM_PROMPT,
      userToken,
    });

    await writeJob(jobId, 'done', reply);
  } catch (err) {
    console.error('Worker error:', err);
    await writeJob(jobId, 'error', undefined, err.message || 'Chat request failed');
  } finally {
    try { if (mcpClient) await mcpClient.close(); } catch {}
  }
}
