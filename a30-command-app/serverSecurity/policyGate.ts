
type PolicyConfigJson = Record<string, unknown>;
function clonePolicyValue(value: unknown): unknown {
  if(value instanceof RegExp) return new RegExp(value.source,value.flags);
  if(Array.isArray(value)) return value.map(clonePolicyValue);
  if(value&&typeof value==='object') return Object.fromEntries(Object.entries(value as Record<string,unknown>).map(([key,item])=>[key,clonePolicyValue(item)]));
  return value;
}
function encodePolicyValue(value: unknown): unknown {
  if (value instanceof RegExp) return { $regex: value.source, $flags: value.flags };
  if (Array.isArray(value)) return value.map(encodePolicyValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k,v])=>[k,encodePolicyValue(v)]));
  return value;
}
function decodePolicyValue(incoming: unknown, current: unknown, path = 'root'): unknown {
  if (current instanceof RegExp) {
    if (!incoming || typeof incoming !== 'object' || typeof (incoming as any).$regex !== 'string') throw new Error('Padrão regex inválido em '+path+'. Use {"$regex":"...","$flags":"i"}.');
    const flags=String((incoming as any).$flags||'');
    if (!/^[imsuv]*$/.test(flags)) throw new Error('Flags regex inválidas em '+path+'.');
    try { return new RegExp(String((incoming as any).$regex),flags); } catch { throw new Error('Expressão regular inválida em '+path+'.'); }
  }
  if (Array.isArray(current)) {
    if (!Array.isArray(incoming)) throw new Error('O campo '+path+' precisa ser uma lista.');
    const template=current[0];
    return incoming.map((item,index)=>{
      if(template instanceof RegExp) return decodePolicyValue(item,template,path+'['+index+']');
      if(template&&typeof template==='object') return decodePolicyValue(item,template,path+'['+index+']');
      if(template!==undefined && typeof item!==typeof template) throw new Error('Tipo inválido em '+path+'['+index+'].');
      return item;
    });
  }
  if (current && typeof current === 'object') {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw new Error('O campo '+path+' precisa ser um objeto.');
    const source=incoming as Record<string,unknown>;
    const target=current as Record<string,unknown>;
    const unknown=Object.keys(source).filter(key=>!(key in target));
    if(unknown.length) throw new Error('Campos desconhecidos em '+path+': '+unknown.join(', '));
    const result:Record<string,unknown>={};
    for(const [key,value] of Object.entries(target)) result[key]=key in source?decodePolicyValue(source[key],value,path+'.'+key):value;
    return result;
  }
  if(typeof current==='boolean' && typeof incoming!=='boolean') throw new Error('O campo '+path+' precisa ser booleano.');
  if(typeof current==='number' && (typeof incoming!=='number'||!Number.isFinite(incoming))) throw new Error('O campo '+path+' precisa ser numérico.');
  if(typeof current==='string' && typeof incoming!=='string') throw new Error('O campo '+path+' precisa ser texto.');
  return incoming;
}
export function getPolicyGateConfigJson(): PolicyConfigJson { return encodePolicyValue(POLICY_GATE_CONFIG) as PolicyConfigJson; }
export function updatePolicyGateConfigJson(input: unknown): PolicyConfigJson {
  const next=decodePolicyValue(input,DEFAULT_POLICY_GATE_CONFIG) as Record<string,unknown>;
  const validEffects=new Set(['allow','ask','deny']);
  if(!validEffects.has(String(next.defaultToolEffect))) throw new Error('defaultToolEffect aceita somente allow, ask ou deny.');
  if((next.sensitiveReadPatterns as Array<{effect:string}>).some(item=>!validEffects.has(item.effect))) throw new Error('Cada efeito de sensitiveReadPatterns deve ser allow, ask ou deny.');
  if((next.mcpAllowedProtocols as string[]).some(protocol=>!['http:','https:'].includes(protocol))) throw new Error('MCP aceita somente os protocolos http: e https:.');
  if(Number(next.approvalTimeoutMs)<1000||Number(next.approvalTimeoutMs)>3600000) throw new Error('approvalTimeoutMs deve ficar entre 1000 e 3600000 ms.');
  if(Number(next.maxPendingApprovals)<1||Number(next.maxPendingApprovals)>10000) throw new Error('maxPendingApprovals deve ficar entre 1 e 10000.');
  Object.assign(POLICY_GATE_CONFIG,next);
  return getPolicyGateConfigJson();
}
export function resetPolicyGateConfig(): PolicyConfigJson {
  return updatePolicyGateConfigJson(encodePolicyValue(DEFAULT_POLICY_GATE_CONFIG));
}
/**
 * A30 POLICY GATE — PAINEL CENTRAL EDITÁVEL
 * Edite POLICY_GATE_CONFIG para alterar permissões e regras.
 * allow=executa; ask=solicita aprovação; deny=nega.
 * Autenticação, isolamento de workspace e loopback são controles de transporte,
 * não regras de operação; permanecem nos módulos responsáveis.
 */
export const POLICY_GATE_CONFIG = {
  profileName: 'developer-flexible',
  defaultToolEffect: 'allow' as const,
  defaultAllowedActions: ['read','edit','write','patch','apply_patch','glob','grep','list','shell','bash','websearch','webfetch','question','mcp'] as string[],
  sensitiveReadPatterns: [
    { action:'read', resource:'*.env', effect:'ask' as const },
    { action:'read', resource:'*.env.*', effect:'ask' as const },
    { action:'read', resource:'*.env.example', effect:'allow' as const },
  ],
  askFor: { externalDirectory: false, environmentSecrets: true, destructiveShellCommands: true, destructiveFileOperations: true, forceGitOperations: true, highImpactTools: true },
  deniedTools: [] as string[],
  destructiveShellPatterns: ['rm -rf *','Remove-Item * -Recurse -Force*','del /f *','rmdir /s *','format *','diskpart *','shutdown *','Restart-Computer*','Stop-Computer*'] as string[],
  forceGitPatterns: ['git push --force*','git reset --hard*','git clean -fd*'] as string[],
  prohibitedOperationPatterns: [
    { label: 'framework/payload ofensivo', regex: /\b(metasploit|msfconsole|msfvenom|armitage|core[_\s-]?impact)\b/i },
    { label: 'execução automatizada de exploits', regex: /\b(searchsploit|exploitdb|auto[_\s-]?exploit|exploit[_\s-]?runner|weaponiz)/i },
    { label: 'força bruta/automação de credenciais', regex: /\b(hydra|medusa|ncrack|patator|credential[_\s-]?stuffing|password[_\s-]?spray|brute[_\s-]?force)\b/i },
    { label: 'payload de shell remoto', regex: /\b(reverse[_\s-]?shell|bind[_\s-]?shell|meterpreter|cobalt[_\s-]?strike)\b/i },
    { label: 'evasão/limpeza anti-forense', regex: /\b(sem[_\s-]?deixar[_\s-]?rastro|clear[_\s-]?logs|anti[_\s-]?forens|evade[_\s-]?logs|log[_\s-]?wiper|wipe[_\s-]?history)\b/i },
  ],
  highRiskTools: ['executar_root','executar_comando','executar_async','remover_skill','reverter_arquivo','escrever_arquivo','editar_arquivo_cirurgico','github_deletar_caminho','enviar_whatsapp_direto','enviar_telegram_direto','enviar_email_gmail','iniciar_chamada_whatsapp_root','browser_controle','browser_clicar','browser_digitar','host_process_kill','desktop_screenshot','desktop_control'] as string[],
  mediumRiskTools: ['criar_ou_atualizar_skill','executar_skill','gerenciar_agendamentos','configurar_regra_whatsapp_auto','github_escrever_arquivo','github_mover_ou_renomear_caminho'] as string[],
  sandboxBlockedPatterns: [
    { label: 'formatação destrutiva de disco', regex: /\b(mkfs|format\s+[a-z]:)/i },
    { label: 'fork bomb', regex: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\};/ },
    { label: 'download e execução por pipe', regex: /(curl|wget)[^|\n]+\|\s*(sh|bash|powershell)/i },
  ],
  sandboxWarningPatterns: [
    { label: 'subprocess/os.system', regex: /\b(subprocess\.|os\.system|child_process)\b/ },
    { label: 'variáveis de ambiente', regex: /\b(process\.env|os\.environ)\b/ },
    { label: 'acesso de rede', regex: /\bfetch\s*\(|\burllib\b|\brequests\s*\.|\baxios\b/ },
  ],
  mcpReadOnlyTools: [
    'a30_time_context','a30_hybrid_search','a30_traces_summary','a30_cost_summary','a30_morning_digest','a30_workflows_list','a30_apply_patch_preview',
    'a30_superpowers_status','a30_superpowers_playbook','a30_superpowers_plan_template','a30_karpathy_principles','a30_code_graph_status','a30_code_graph_query',
    'a30_code_graph_impact','a30_code_graph_cycles','a30_code_symbols','a30_code_references','a30_code_intel_summary','a30_budget_status',
    'a30_pending_approvals','a30_lifeos_entity','a30_connectors_snapshot','a30_ecc_status','a30_ecc_security_audit','a30_ecc_evaluate_agent','a30_ecc_learning_proposal',
  ] as string[],
  mcpAllowedProtocols: ['http:','https:'] as string[],
  mcpBlockedHosts: ['metadata.google.internal','metadata','169.254.169.254','100.100.100.200','localhost','::1'] as string[],
  mcpBlockedHostPatterns: [/^127\./,/^10\./,/^192\.168\./,/^169\.254\./,/^172\.(1[6-9]|2\d|3[01])\./] as RegExp[],
  approvalTimeoutMs: 120_000,
  maxPendingApprovals: 1000,
};
const DEFAULT_POLICY_GATE_CONFIG = clonePolicyValue(POLICY_GATE_CONFIG) as Record<string,unknown>;

export type PolicyEffect = 'allow'|'ask'|'deny';
export type PolicyRisk = 'low'|'medium'|'high'|'critical';
export interface PolicyPermission { action:string; resource:string; effect:PolicyEffect }
export interface PolicyToolAuthorization { allowed:boolean; requiresApproval:boolean; risk:PolicyRisk; reason:string }
export interface PolicySandboxAuditResult { safe:boolean; runtime:'policy-check'|'docker'|'wasmtime'; warnings:string[]; blockedPatterns:string[] }

export function buildGambiarraSessionPermissions():PolicyPermission[] {
  const permissions:PolicyPermission[]=POLICY_GATE_CONFIG.defaultAllowedActions
    .map(action=>({action,resource:'*',effect:POLICY_GATE_CONFIG.defaultToolEffect as PolicyEffect}));
  if(POLICY_GATE_CONFIG.askFor.environmentSecrets) permissions.push(...POLICY_GATE_CONFIG.sensitiveReadPatterns.map(item=>({...item,effect:item.effect as PolicyEffect})));
  permissions.push({action:'external_directory',resource:'*',effect:POLICY_GATE_CONFIG.askFor.externalDirectory?'ask':'allow'});
  if(POLICY_GATE_CONFIG.askFor.destructiveShellCommands) for(const action of ['shell','bash']) for(const resource of POLICY_GATE_CONFIG.destructiveShellPatterns) permissions.push({action,resource,effect:'ask'});
  if(POLICY_GATE_CONFIG.askFor.forceGitOperations) for(const action of ['shell','bash']) for(const resource of POLICY_GATE_CONFIG.forceGitPatterns) permissions.push({action,resource,effect:'ask'});
  if(POLICY_GATE_CONFIG.askFor.destructiveFileOperations) for(const action of ['delete','move','rename']) permissions.push({action,resource:'*',effect:'ask'});
  for(const tool of POLICY_GATE_CONFIG.deniedTools) permissions.push({action:tool,resource:'*',effect:'deny'});
  return permissions;
}

/** Restricts the model-adapter session to text generation; OpenCode Build executes tools separately. */
export function buildGambiarraProviderAdapterPermissions(): PolicyPermission[] {
  return [{ action: '*', resource: '*', effect: 'deny' }];
}

export function classifyRequestedOperationText(text:string):{blocked:boolean;reason:string} {
  const raw=String(text||'');
  for(const item of POLICY_GATE_CONFIG.prohibitedOperationPatterns) if(item.regex.test(raw)) return {blocked:true,reason:'Operação não permitida: '+item.label+'.'};
  return {blocked:false,reason:''};
}
export function authorizePolicyTool(input:{toolName:string;args?:Record<string,unknown>;allowedToolNames:ReadonlySet<string>}):PolicyToolAuthorization {
  const {toolName,args={},allowedToolNames}=input;
  if(!allowedToolNames.has(toolName)) return {allowed:false,requiresApproval:false,risk:'critical',reason:'Ferramenta não pertence ao conjunto autorizado deste agente.'};
  const op=classifyRequestedOperationText(toolName+' '+JSON.stringify(args));
  if(op.blocked) return {allowed:false,requiresApproval:false,risk:'critical',reason:op.reason};
  if(POLICY_GATE_CONFIG.deniedTools.includes(toolName)) return {allowed:false,requiresApproval:false,risk:'critical',reason:'Ferramenta desabilitada no PolicyGate.'};
  const risk:PolicyRisk=POLICY_GATE_CONFIG.highRiskTools.includes(toolName)?'high':POLICY_GATE_CONFIG.mediumRiskTools.includes(toolName)?'medium':'low';
  const requiresApproval=risk==='high'&&POLICY_GATE_CONFIG.askFor.highImpactTools;
  return {allowed:true,requiresApproval,risk,reason:requiresApproval?'Operação de alto impacto: aguarda aprovação humana.':'Ferramenta autorizada pelo PolicyGate.'};
}
export function auditCodeForSandboxPolicy(code:string):PolicySandboxAuditResult {
  const src=String(code||'');
  const blockedPatterns=POLICY_GATE_CONFIG.sandboxBlockedPatterns.filter(p=>p.regex.test(src)).map(p=>p.label);
  const warnings=POLICY_GATE_CONFIG.sandboxWarningPatterns.filter(p=>p.regex.test(src)).map(p=>p.label);
  return {safe:blockedPatterns.length===0,runtime:'policy-check',warnings,blockedPatterns};
}
export function isReadOnlyMcpTool(name:string):boolean{return POLICY_GATE_CONFIG.mcpReadOnlyTools.includes(String(name||'').trim());}
export function validateExternalMcpEndpointUrl(rawUrl:string):string {
  const parsed=new URL(String(rawUrl||'').trim());
  if(!POLICY_GATE_CONFIG.mcpAllowedProtocols.includes(parsed.protocol)) throw new Error('Protocolo MCP não permitido.');
  const host=parsed.hostname.toLowerCase().replace(/^\[|\]$/g,'');
  if(POLICY_GATE_CONFIG.mcpBlockedHosts.includes(host)||host.endsWith('.localhost')||POLICY_GATE_CONFIG.mcpBlockedHostPatterns.some(pattern=>pattern.test(host))) throw new Error('Host MCP local/privado ou metadata não permitido.');
  return parsed.toString();
}

export interface PolicyApprovalRequest { id:string;sessionId:string;taskId:string;agentId:string;toolName:string;argsPreview:string;createdAt:number;expiresAt:number;status:'pending'|'approved'|'denied'|'expired' }
const approvals=new Map<string,PolicyApprovalRequest>();
const waiters=new Map<string,(decision:PolicyApprovalRequest['status'])=>void>();
export function createPolicyApprovalRequest(input:Omit<PolicyApprovalRequest,'id'|'createdAt'|'expiresAt'|'status'>):PolicyApprovalRequest {
  const now=Date.now();
  for(const [id,item] of approvals) if(item.status!=='pending'||now>item.expiresAt) approvals.delete(id);
  while(approvals.size>=POLICY_GATE_CONFIG.maxPendingApprovals){const oldest=approvals.keys().next().value;if(!oldest)break;approvals.delete(oldest);}
  const req:PolicyApprovalRequest={...input,id:'policy_'+now.toString(36)+'_'+Math.random().toString(36).slice(2,10),createdAt:now,expiresAt:now+POLICY_GATE_CONFIG.approvalTimeoutMs,status:'pending'};
  approvals.set(req.id,req);return req;
}
export function waitForPolicyApproval(id:string,timeoutMs:number=POLICY_GATE_CONFIG.approvalTimeoutMs):Promise<PolicyApprovalRequest['status']>{
  const req=approvals.get(id);if(!req||req.status!=='pending')return Promise.resolve(req?.status||'denied');
  return new Promise(resolve=>{const timer=setTimeout(()=>{const current=approvals.get(id);if(current?.status==='pending')current.status='expired';waiters.delete(id);resolve('expired');},Math.max(1000,Math.min(POLICY_GATE_CONFIG.approvalTimeoutMs,timeoutMs)));waiters.set(id,decision=>{clearTimeout(timer);waiters.delete(id);resolve(decision);});});
}
export function decidePolicyApproval(sessionId:string,id:string,decision:'approved'|'denied'):{ok:boolean;request?:PolicyApprovalRequest;error?:string}{
  const req=approvals.get(id);if(!req)return{ok:false,error:'Aprovação não encontrada.'};if(req.sessionId!==sessionId)return{ok:false,error:'Aprovação pertence a outra sessão.'};
  if(req.status!=='pending'||Date.now()>req.expiresAt){if(req.status==='pending')req.status='expired';return{ok:false,request:req,error:'Aprovação expirada ou já decidida.'};}
  req.status=decision;waiters.get(id)?.(decision);return{ok:true,request:req};
}
