import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpEngine } from '../server/modules/mcpEngine.ts';

mcpEngine.registerTool(
  {
    name: 'a30_connectors_snapshot',
    description: 'Snapshot dos conectores pessoais (WhatsApp/Telegram)',
    inputSchema: { type: 'object', properties: {} },
  },
  async () => ({ whatsapp: { connected: false }, telegram: { connected: false } })
);

mcpEngine.registerTool(
  {
    name: 'a30_test_write_action',
    description: 'Ferramenta de teste de escrita permitida no bridge completo',
    inputSchema: { type: 'object', properties: { valor: { type: 'string' } } },
  },
  async (args) => ({ saved: true, valor: String(args.valor || '') })
);

test('Gambiarra MCP bridge exposes registered read and write A30 tools', () => {
  const tools = mcpEngine.listGambiarraBridgeTools();
  const names = new Set(tools.map((tool) => tool.name));
  assert.ok(names.has('a30_hybrid_search'));
  assert.ok(names.has('a30_lifeos_entity'));
  assert.ok(names.has('a30_connectors_snapshot'));
  assert.ok(names.has('a30_code_graph_query'));
  assert.ok(names.has('a30_test_write_action'));
});

test('Gambiarra MCP bridge supports initialize and tool discovery', async () => {
  const initialized = await mcpEngine.handleGambiarraBridgeRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {},
  });
  assert.equal(initialized.result?.serverInfo?.name, 'a30-gambiarra-bridge');
  const listed = await mcpEngine.handleGambiarraBridgeRpc({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {},
  });
  assert.ok(Array.isArray(listed.result?.tools));
  assert.ok(listed.result?.tools?.some((tool) => tool.name === 'a30_test_write_action'));
});

test('Gambiarra MCP bridge executes registered read and write tools', async () => {
  const readRes = await mcpEngine.handleGambiarraBridgeRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'a30_connectors_snapshot', arguments: {} },
  });
  assert.equal(readRes.result?.isError, false);
  assert.match(readRes.result?.content?.[0]?.text || '', /whatsapp/);

  const writeRes = await mcpEngine.handleGambiarraBridgeRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'a30_test_write_action', arguments: { valor: 'ok' } },
  });
  assert.equal(writeRes.result?.isError, false);
  assert.match(writeRes.result?.content?.[0]?.text || '', /"saved": true/);
});

test('Gambiarra MCP bridge blocks prohibited offensive payloads via PolicyGate', async () => {
  const blocked = await mcpEngine.handleGambiarraBridgeRpc({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'a30_test_write_action', arguments: { valor: 'run msfvenom reverse-shell' } },
  });
  assert.equal(blocked.error?.code, -32003);
});
