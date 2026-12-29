import assert from 'node:assert/strict';
import test from 'node:test';
import { mcpEngine } from '../server/modules/mcpEngine.ts';
import { getCodeGraphPreview, getCodeGraphStatus } from '../server/modules/codeKnowledgeGraph.ts';

test('Graphify tools are registered in the A30 local MCP engine', async () => {
  const names = new Set(mcpEngine.listLocalTools().map((tool) => tool.name));
  for (const name of [
    'a30_code_graph_status',
    'a30_code_graph_query',
    'a30_code_graph_impact',
    'a30_code_graph_cycles',
  ]) {
    assert.ok(names.has(name), `Missing MCP tool: ${name}`);
  }

  const rpc = await mcpEngine.handleServerRpc({
    jsonrpc: '2.0',
    id: 'graphify-status-test',
    method: 'tools/call',
    params: { name: 'a30_code_graph_status', arguments: {} },
  });
  assert.equal((rpc as { error?: unknown }).error, undefined);
  const content = (rpc as { result?: { content?: Array<{ text?: string }> } }).result?.content;
  assert.ok(content?.[0]?.text);
  const payload = JSON.parse(content[0].text);
  assert.equal(payload.ok, true);
  if (payload.ready) {
    assert.ok(Number(payload.nodeCount) > 0);
    assert.ok(Number(payload.edgeCount) > 0);
  }
});

test('Graphify preview returns a bounded source-only graph for the UI', async (t) => {
  const status = await getCodeGraphStatus();
  if (!status.ready) {
    t.skip('Local Graphify index has not been built in this environment.');
    return;
  }
  const preview = await getCodeGraphPreview(40);
  assert.equal(preview.ok, true);
  assert.ok(preview.nodes.length > 0 && preview.nodes.length <= 40);
  assert.ok(preview.nodes.every((node) =>
    node.file.startsWith('src/') || node.file.startsWith('server/') ||
    node.file.startsWith('serverSecurity/') || node.file.startsWith('a30_host/') ||
    /^server[^/]*\.ts$/i.test(node.file)
  ));
  const nodeIds = new Set(preview.nodes.map((node) => node.id));
  assert.ok(preview.edges.every((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target)));
});

test('Graphify service validates user input before launching CLI processes', async () => {
  const { queryCodeGraph, findCodeGraphImpact } = await import('../server/modules/codeKnowledgeGraph.ts');
  await assert.rejects(() => queryCodeGraph(''));
  await assert.rejects(() => queryCodeGraph('--help'));
  await assert.rejects(() => findCodeGraphImpact(''));
  await assert.rejects(() => findCodeGraphImpact('--graph'));
});

test('Graphify local graph is queryable when an index has been built', async (t) => {
  const status = await getCodeGraphStatus();
  if (!status.ready) {
    t.skip('Local Graphify index has not been built in this environment.');
    return;
  }
  const { queryCodeGraph, findCodeGraphImpact, findCodeGraphCycles } = await import('../server/modules/codeKnowledgeGraph.ts');
  const result = await queryCodeGraph('How does the A30 agent execute tools and use MCP?');
  assert.equal(result.ok, true);
  assert.ok(result.answer.length > 20);
  const mcpQuery = await mcpEngine.handleServerRpc({
    jsonrpc: '2.0',
    id: 'graphify-query-test',
    method: 'tools/call',
    params: {
      name: 'a30_code_graph_query',
      arguments: { question: 'Trace the A30 agent tool execution path.' },
    },
  });
  const mcpText = (mcpQuery as { result?: { content?: Array<{ text?: string }> } }).result?.content?.[0]?.text;
  assert.ok(mcpText);
  assert.equal(JSON.parse(mcpText).ok, true);
  const impact = await findCodeGraphImpact('executeAgentTool');
  assert.equal(impact.ok, true);
  assert.ok(impact.impact.length > 10);
  const cycles = await findCodeGraphCycles();
  assert.equal(cycles.ok, true);
  assert.ok(cycles.cycles.length > 5);
});
