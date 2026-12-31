import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Code2, FileJson, Loader2, Plus, RefreshCw, Save, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import { api } from '../lib/api';

type PolicyConfig = Record<string, unknown>;
type PathPart = string | number;
const GROUPS = [
  { title: 'Permissões gerais', description: 'Perfil, ferramentas liberadas por padrão e regras de acesso.', keys: ['profileName','defaultToolEffect','defaultAllowedActions','sensitiveReadPatterns','askFor','deniedTools'] },
  { title: 'Comandos e operações', description: 'Comandos destrutivos, Git e operações configuráveis.', keys: ['destructiveShellPatterns','forceGitPatterns','prohibitedOperationPatterns'] },
  { title: 'Risco e agentes', description: 'Classificação de ferramentas e aprovações humanas.', keys: ['highRiskTools','mediumRiskTools','approvalTimeoutMs','maxPendingApprovals'] },
  { title: 'Sandbox', description: 'Padrões que bloqueiam código e padrões que geram alertas.', keys: ['sandboxBlockedPatterns','sandboxWarningPatterns'] },
  { title: 'MCP e rede', description: 'Ferramentas somente-leitura, protocolos e destinos bloqueados.', keys: ['mcpReadOnlyTools','mcpAllowedProtocols','mcpBlockedHosts','mcpBlockedHostPatterns'] },
];
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const isRegex = (value: unknown): value is { $regex: string; $flags?: string } => isRecord(value) && typeof value.$regex === 'string';

function setAtPath(source: PolicyConfig, path: PathPart[], value: unknown): PolicyConfig {
  const next = clone(source);
  let cursor: any = next;
  for (const part of path.slice(0, -1)) cursor = cursor[part];
  cursor[path[path.length - 1]] = value;
  return next;
}
function getAtPath(source: unknown, path: PathPart[]): unknown {
  return path.reduce<any>((value, part) => value?.[part], source);
}
function defaultArrayItem(value: unknown): unknown {
  if (value !== undefined) return clone(value);
  return '';
}

export const PolicyGateView: React.FC = () => {
  const [config,setConfig]=useState<PolicyConfig|null>(null);
  const [editor,setEditor]=useState('');
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [resetting,setResetting]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [activeGroup,setActiveGroup]=useState(GROUPS[0].title);
  const [showEditor,setShowEditor]=useState(true);

  const load=useCallback(async()=>{
    setLoading(true);setError('');
    try{const result=await api.getPolicyGateConfig();setConfig(result.config);setEditor(JSON.stringify(result.config,null,2));}
    catch(err){setError(err instanceof Error?err.message:'Não foi possível carregar o PolicyGate.');}
    finally{setLoading(false);}
  },[]);
  useEffect(()=>{void load();},[load]);

  const parsed=useMemo(()=>{try{return JSON.parse(editor) as PolicyConfig;}catch{return null;}},[editor]);
  const changed=Boolean(config&&editor!==JSON.stringify(config,null,2));
  const updateValue=(path:PathPart[],value:unknown)=>{
    if(!parsed)return;
    const next=setAtPath(parsed,path,value);
    setEditor(JSON.stringify(next,null,2));
    setError('');setNotice('');
  };
  const save=async()=>{
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)){setError('JSON inválido. Corrija a estrutura antes de salvar.');return;}
    setSaving(true);setError('');setNotice('');
    try{const result=await api.savePolicyGateConfig(parsed);setConfig(result.config);setEditor(JSON.stringify(result.config,null,2));setNotice('Configuração salva e aplicada imediatamente no servidor.');}
    catch(err){setError(err instanceof Error?err.message:'Falha ao salvar a configuração.');}
    finally{setSaving(false);}
  };
  const reset=async()=>{
    if(!window.confirm('Restaurar todas as opções originais do PolicyGate? Esta ação substitui a configuração salva.'))return;
    setResetting(true);setError('');setNotice('');
    try{const result=await api.resetPolicyGateConfig();setConfig(result.config);setEditor(JSON.stringify(result.config,null,2));setNotice('Configuração padrão restaurada e aplicada.');}
    catch(err){setError(err instanceof Error?err.message:'Falha ao restaurar os padrões.');}
    finally{setResetting(false);}
  };
  const format=()=>{try{setEditor(JSON.stringify(JSON.parse(editor),null,2));setError('');}catch{setError('Não é possível formatar: JSON contém erro de sintaxe.');}};

  const renderField=(key:string,value:unknown,path:PathPart[]):React.ReactNode=>{
    const label=key.replace(/([A-Z])/g,' $1').replace(/[_-]/g,' ').replace(/^./,s=>s.toUpperCase());
    const inputClass='w-full rounded-md border border-slate-700 bg-[#03070C] px-3 py-2 text-sm text-slate-100 outline-none focus:border-emerald-500/70';
    if(typeof value==='boolean') return <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-3"><span className="text-sm text-slate-200">{label}</span><input type="checkbox" checked={value} onChange={e=>updateValue(path,e.target.checked)} className="h-5 w-5 accent-emerald-500"/></label>;
    if(typeof value==='number') return <label className="block space-y-1"><span className="text-xs text-slate-400">{label}</span><input className={inputClass} type="number" value={value} onChange={e=>updateValue(path,e.target.value===''?0:Number(e.target.value))}/></label>;
    if(typeof value==='string') {
      const options=key==='effect'||key==='defaultToolEffect'?['allow','ask','deny']:key==='mcpAllowedProtocols'?['http:','https:']:null;
      return <label className="block space-y-1"><span className="text-xs text-slate-400">{label}</span>{options?<select className={inputClass} value={value} onChange={e=>updateValue(path,e.target.value)}>{options.map(option=><option key={option} value={option}>{option}</option>)}</select>:<input className={inputClass} type="text" value={value} onChange={e=>updateValue(path,e.target.value)}/>}</label>;
    }
    if(isRegex(value)) return <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_100px] gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3"><label className="block min-w-0 space-y-1"><span className="text-xs text-slate-400">{label} · Expressão regular</span><input className={inputClass+' font-mono'} value={value.$regex} onChange={e=>updateValue([...path,'$regex'],e.target.value)}/></label><label className="block space-y-1"><span className="text-xs text-slate-400">Flags</span><input className={inputClass+' font-mono'} value={String(value.$flags||'')} onChange={e=>updateValue([...path,'$flags'],e.target.value)}/></label></div>;
    if(Array.isArray(value)) return <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 space-y-2"><div className="flex items-center justify-between gap-2"><span className="font-mono text-xs text-cyan-200">{label} <span className="text-slate-500">({value.length})</span></span><button type="button" onClick={()=>updateValue(path,[...value,defaultArrayItem(value[0])])} className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/10"><Plus className="h-3.5 w-3.5"/> Adicionar</button></div>{value.length===0&&<p className="text-xs text-slate-500">Lista vazia. Use Adicionar para inserir o primeiro item.</p>}{value.map((item,index)=><div key={index} className="flex items-start gap-2"><div className="min-w-0 flex-1">{renderField('Item '+(index+1),item,[...path,index])}</div><button type="button" title="Remover item" onClick={()=>updateValue(path,value.filter((_,i)=>i!==index))} className="mt-6 rounded-md border border-red-500/20 p-2 text-red-300 hover:bg-red-500/10"><Trash2 className="h-4 w-4"/></button></div>)}</div>;
    if(isRecord(value)) return <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 space-y-3"><div className="font-mono text-xs text-cyan-200">{label}</div><div className="grid grid-cols-1 md:grid-cols-2 gap-3">{Object.entries(value).map(([childKey,childValue])=><div key={childKey} className="min-w-0">{renderField(childKey,childValue,[...path,childKey])}</div>)}</div></div>;
    return <div className="text-xs text-slate-500">Tipo de valor não editável nesta visualização.</div>;
  };

  const group=GROUPS.find(item=>item.title===activeGroup)||GROUPS[0];
  return <div className="min-h-full w-full p-3 sm:p-5 lg:p-7 space-y-5 bg-[#05080D] text-slate-100">
    <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4"><div><div className="flex items-center gap-2 text-emerald-300 text-xs font-mono uppercase tracking-[0.2em]"><ShieldCheck className="w-4 h-4"/> Centro de controle</div><h1 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight">PolicyGate</h1><p className="mt-1 max-w-3xl text-sm text-slate-400">Central de configuração das permissões, riscos, regras de execução, sandbox e integrações MCP. As alterações salvas passam a valer no servidor sem recompilação.</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={()=>void load()} disabled={loading||saving} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:border-emerald-500/50"><RefreshCw className="w-4 h-4"/> Atualizar</button><button type="button" onClick={()=>void reset()} disabled={loading||resetting||saving} className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 px-3 py-2 text-sm text-amber-200 hover:bg-amber-500/10">{resetting?<Loader2 className="w-4 h-4 animate-spin"/>:<RefreshCw className="w-4 h-4"/>} Restaurar padrões</button><button type="button" onClick={()=>void save()} disabled={loading||saving||!changed||!parsed} className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-[#04110c] hover:bg-emerald-400 disabled:opacity-40">{saving?<Loader2 className="w-4 h-4 animate-spin"/>:<Save className="w-4 h-4"/>} Salvar e aplicar</button></div></div>
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3"><div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4"><div className="text-xs text-slate-400">Perfil ativo</div><div className="mt-1 font-semibold text-emerald-200">{String(parsed?.profileName||config?.profileName||'—')}</div></div><div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4"><div className="text-xs text-slate-400">Categorias</div><div className="mt-1 text-xl font-semibold tabular-nums">{GROUPS.length}</div></div><div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4"><div className="text-xs text-slate-400">Campos principais</div><div className="mt-1 text-xl font-semibold tabular-nums">{config?Object.keys(config).length:0}</div></div><div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4"><div className="text-xs text-slate-400">Estado</div><div className={'mt-1 font-semibold '+(changed?'text-amber-300':'text-emerald-300')}>{changed?'Alterações pendentes':'Sincronizado'}</div></div></div>
    {error&&<div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0"/>{error}</div>}{notice&&<div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200"><Check className="w-4 h-4 mt-0.5 shrink-0"/>{notice}</div>}
    <div className="grid grid-cols-1 xl:grid-cols-[280px_minmax(0,1fr)] gap-4"><aside className="rounded-xl border border-slate-800 bg-[#080D14] p-3 h-fit"><div className="flex items-center gap-2 px-2 py-2 text-xs font-semibold uppercase tracking-wider text-slate-500"><SlidersHorizontal className="w-4 h-4"/> Categorias</div><div className="space-y-1">{GROUPS.map(item=><button type="button" key={item.title} onClick={()=>setActiveGroup(item.title)} className={'w-full rounded-lg px-3 py-3 text-left transition-colors '+(activeGroup===item.title?'bg-emerald-500/10 border border-emerald-500/30 text-emerald-100':'border border-transparent text-slate-400 hover:bg-slate-800/60 hover:text-slate-200')}><div className="text-sm font-medium">{item.title}</div><div className="mt-1 text-[11px] text-slate-500">{item.keys.length} grupos de opções</div></button>)}</div><div className="mt-4 border-t border-slate-800 pt-3 text-[11px] leading-relaxed text-slate-500">Os campos abaixo são editáveis. Alterações ficam pendentes até clicar em Salvar e aplicar.</div></aside>
      <section className="min-w-0 rounded-xl border border-slate-800 bg-[#080D14] overflow-hidden"><div className="border-b border-slate-800 p-4 flex items-center justify-between gap-3"><div><h2 className="font-semibold text-slate-100">{group.title}</h2><p className="mt-1 text-xs text-slate-400">{group.description}</p></div><span className="rounded-md border border-emerald-500/20 bg-emerald-500/5 px-2 py-1 text-[10px] font-mono text-emerald-300">LIVE CONFIG</span></div><div className="p-4 space-y-3">{loading?<div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin"/> Carregando configurações…</div>:group.keys.map(key=><div key={key}>{renderField(key,parsed?.[key]??config?.[key]??null,[key])}</div>)}</div></section></div>
    <section className="rounded-xl border border-slate-800 bg-[#080D14] overflow-hidden"><button type="button" onClick={()=>setShowEditor(value=>!value)} className="w-full flex items-center justify-between gap-3 p-4 text-left hover:bg-slate-900/60"><span className="flex items-center gap-2"><FileJson className="w-5 h-5 text-emerald-300"/><span><span className="block font-semibold">Editor avançado — JSON completo</span><span className="block mt-0.5 text-xs text-slate-500">Configuração integral para edição manual.</span></span></span><ChevronDown className={'w-4 h-4 text-slate-400 transition-transform '+(showEditor?'rotate-180':'')}/></button>{showEditor&&<div className="border-t border-slate-800 p-3 sm:p-4 space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 text-xs text-slate-400"><Code2 className="w-4 h-4"/> JSON com suporte a expressões regulares</div><button type="button" onClick={format} className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-emerald-500/40">Formatar JSON</button></div><textarea value={editor} onChange={event=>setEditor(event.target.value)} spellCheck={false} aria-label="Configuração completa do PolicyGate em JSON" className="min-h-[420px] w-full resize-y rounded-lg border border-slate-700 bg-[#03070C] p-4 font-mono text-xs leading-relaxed text-emerald-100 outline-none focus:border-emerald-500/70"/><div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500"><span>Regex: {'{ "$regex": "padrão", "$flags": "i" }'}. O servidor valida os tipos e rejeita propriedades desconhecidas.</span><span className={parsed?'text-emerald-300':'text-red-300'}>{parsed?'JSON válido':'JSON inválido'}</span></div></div>}</section>
  </div>;
};
