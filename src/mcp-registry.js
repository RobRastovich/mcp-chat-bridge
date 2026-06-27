// Generic MCP server registry.
// In production, store this in AWS Secrets Manager or SSM Parameter Store.
// For local dev / single-tenant, use environment variables.

function parseEnvRegistry() {
  const servers = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('MCP_SERVER_')) {
      const id = key.replace('MCP_SERVER_', '').toLowerCase();
      try {
        servers[id] = JSON.parse(value);
      } catch (err) {
        console.error(`Failed to parse MCP server config for ${id}:`, err.message);
      }
    }
  }

  return servers;
}

let registry = parseEnvRegistry();

export function getRegistry() {
  return registry;
}

export function getMcpServer(id) {
  return registry[id] || null;
}

export function registerMcpServer(id, config) {
  registry[id] = config;
}

export function listMcpServers() {
  return Object.entries(registry).map(([id, config]) => ({
    id,
    name: config.name || id,
    description: config.description || '',
  }));
}

export function reloadRegistry() {
  registry = parseEnvRegistry();
  return registry;
}
