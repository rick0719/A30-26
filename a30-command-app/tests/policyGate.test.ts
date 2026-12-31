import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POLICY_GATE_CONFIG, buildGambiarraSessionPermissions, buildGambiarraProviderAdapterPermissions, classifyRequestedOperationText,
  authorizePolicyTool, auditCodeForSandboxPolicy, isReadOnlyMcpTool,
  validateExternalMcpEndpointUrl, createPolicyApprovalRequest, waitForPolicyApproval, getPolicyGateConfigJson, updatePolicyGateConfigJson, resetPolicyGateConfig,
  decidePolicyApproval,
} from '../serverSecurity/policyGate.ts';

test('central config exposes flexible profile and common engineering tools are allowed',()=>{
  assert.equal(POLICY_GATE_CONFIG.profileName,'developer-flexible');
  const p=buildGambiarraSessionPermissions();
  for(const a of ['read','edit','write','patch','apply_patch','glob','grep','list','shell','bash','websearch','webfetch','question','mcp'])
    assert.equal(p.find(x=>x.action===a&&x.resource==='*')?.effect,'allow');
});
test('provider adapter is denied all native tools while OpenCode Build remains separately permissioned',()=>{
  assert.deepEqual(buildGambiarraProviderAdapterPermissions(), [{ action: '*', resource: '*', effect: 'deny' }]);
  assert.equal(buildGambiarraSessionPermissions().find(x=>x.action==='edit'&&x.resource==='*')?.effect,'allow');
});
test('global environment access is allowed while secrets and destructive actions retain explicit safeguards',()=>{
  const p=buildGambiarraSessionPermissions();
  assert.equal(p.find(x=>x.action==='read'&&x.resource==='*.env')?.effect,'ask');
  assert.equal(p.find(x=>x.action==='external_directory'&&x.resource==='*')?.effect,'allow');
  assert.equal(p.find(x=>x.action==='shell'&&x.resource==='format *')?.effect,'ask');
  assert.equal(p.find(x=>x.action==='bash'&&x.resource==='format *')?.effect,'ask');
  for(const action of ['delete','move','rename'])
    assert.equal(p.find(x=>x.action===action&&x.resource==='*')?.effect,'ask');
  assert.equal(POLICY_GATE_CONFIG.deniedTools.length,0);
  assert.ok(POLICY_GATE_CONFIG.highRiskTools.includes('desktop_control'));
});
test('classifier inspects the complete prompt, including text after 4000 characters',()=>{
  assert.equal(classifyRequestedOperationText('x'.repeat(5000)+' reverse_shell').blocked,true);
});
test('tool authorization centralizes scope and risk',()=>{
  const allowed=new Set(['ler_arquivo','executar_comando']);
  assert.equal(authorizePolicyTool({toolName:'ler_arquivo',args:{},allowedToolNames:allowed}).risk,'low');
  const high=authorizePolicyTool({toolName:'executar_comando',args:{},allowedToolNames:allowed});
  assert.equal(high.allowed,true);assert.equal(high.requiresApproval,true);
  assert.equal(authorizePolicyTool({toolName:'outside',args:{},allowedToolNames:allowed}).allowed,false);
});
test('sandbox rules are centralized',()=>{
  assert.equal(auditCodeForSandboxPolicy('console.log("ok")').safe,true);
  assert.equal(auditCodeForSandboxPolicy('format C:').safe,false);
  assert.ok(auditCodeForSandboxPolicy('fetch("https://example.com")').warnings.length>0);
});
test('MCP read-only catalog is centralized',()=>{
  assert.equal(isReadOnlyMcpTool('a30_code_graph_status'),true);
  assert.equal(isReadOnlyMcpTool('a30_send_message'),false);
});
test('MCP endpoint validation rejects private/local metadata and accepts public HTTPS',()=>{
  assert.equal(validateExternalMcpEndpointUrl('https://example.com/mcp'),'https://example.com/mcp');
  assert.throws(()=>validateExternalMcpEndpointUrl('http://127.0.0.1:3000/mcp'));
  assert.throws(()=>validateExternalMcpEndpointUrl('http://169.254.169.254/latest/meta-data'));
  assert.throws(()=>validateExternalMcpEndpointUrl('file:///etc/passwd'));
});
test('approval queue is centralized and session-bound',async()=>{
  const req=createPolicyApprovalRequest({sessionId:'session-a',taskId:'task-1',agentId:'code-agent',toolName:'executar_comando',argsPreview:'{}'});
  assert.equal(decidePolicyApproval('session-b',req.id,'approved').ok,false);
  const waiting=waitForPolicyApproval(req.id,5000);
  assert.equal(decidePolicyApproval('session-a',req.id,'approved').ok,true);
  assert.equal(await waiting,'approved');
});

test('full config serializes regex patterns and applies edits dynamically, then resets',()=>{
  const original=getPolicyGateConfigJson();
  const edited=JSON.parse(JSON.stringify(original)) as Record<string,any>;
  edited.profileName='ui-test-profile';
  edited.defaultAllowedActions=[...edited.defaultAllowedActions,'custom_tool_group'];
  edited.prohibitedOperationPatterns.push({label:'custom test pattern',regex:{$regex:'custom_block_marker',$flags:'i'}});
  const applied=updatePolicyGateConfigJson(edited);
  assert.equal((applied.profileName),'ui-test-profile');
  assert.ok(buildGambiarraSessionPermissions().some(item=>item.action==='custom_tool_group'));
  assert.equal(classifyRequestedOperationText('CUSTOM_BLOCK_MARKER').blocked,true);
  const reset=resetPolicyGateConfig();
  assert.equal(reset.profileName,'developer-flexible');
  assert.equal(classifyRequestedOperationText('CUSTOM_BLOCK_MARKER').blocked,false);
});

test('config rejects unknown keys, invalid effects and unsafe MCP protocols',()=>{
  const original=getPolicyGateConfigJson();
  const unknown=JSON.parse(JSON.stringify(original)) as Record<string,any>;
  unknown.injectedPolicySwitch=true;
  assert.throws(()=>updatePolicyGateConfigJson(unknown),/Campos desconhecidos/);
  const badEffect=JSON.parse(JSON.stringify(original)) as Record<string,any>;
  badEffect.defaultToolEffect='maybe';
  assert.throws(()=>updatePolicyGateConfigJson(badEffect),/defaultToolEffect/);
  const badProtocol=JSON.parse(JSON.stringify(original)) as Record<string,any>;
  badProtocol.mcpAllowedProtocols=['file:'];
  assert.throws(()=>updatePolicyGateConfigJson(badProtocol),/http/);
});
