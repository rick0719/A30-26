import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpEngine } from '../server/modules/mcpEngine.ts';

mcpEngine.registerTool(
  { name: 'a30_connectors_snapshot', description: 'Read-only connector snapshot', inputSchema: { type: 'object', properties: {} } },
  async () => ({ whatsapp: { connected: false }, telegram: { connected: false } })
);

test('Gambiarra MCP bridge exposes A30 context tools only', () => {
  const tools = mcpEngine.listGambiarraBridgeTools();
  const names = new Set(tools.map((tool) => tool.name));
  assert.ok(names.has('a30_hybrid_search'));
  assert.ok(names.has('a30_lifeos_entity'));
  assert.ok(names.has('a30_connectors_snapshot'));
  assert.ok(names.has('a30_code_graph_query'));
  assert.ok(names.has('a30_pending_approvals'));
  assert.equal(names.has('a30_send_whatsapp'), false);
  assert.equal(names.has('execute_shell_command'), false);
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
  assert.ok(listed.result?.tools?.some((tool) => tool.name === 'a30_lifeos_entity'));
});

test('Gambiarra MCP bridge can call the read-only connector snapshot', async () => {
  const result = await mcpEngine.handleGambiarraBridgeRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'a30_connectors_snapshot', arguments: {} },
  });
  assert.equal(result.result?.isError, false);
  assert.match(result.result?.content?.[0]?.text || '', /whatsapp/);
});

test('Gambiarra MCP bridge rejects tools outside its read-only allowlist', async () => {
  const result = await mcpEngine.handleGambiarraBridgeRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'arbitrary_write_tool', arguments: {} },
  });
  assert.equal(result.error?.code, -32001);
});
