import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Code2,
  Database,
  Globe,
  History,
  LayoutDashboard,
  Plug,
  Search,
  Server,
  Users,
  Video,
  Wrench,
  X,
} from 'lucide-react';
import type {
  A30Skill,
  ScheduledTaskRecord,
  UnifiedMemorySnapshot,
  WorkspaceTab,
} from '../types/a30';

export type MemoryModalSectionTab =
  | 'project'
  | 'facts'
  | 'errors'
  | 'contacts'
  | 'scheduler'
  | 'backups'
  | 'server';

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onOpenMemorySection: (section: MemoryModalSectionTab) => void;
  onDispatchSkill?: (skill: A30Skill) => void;
  skills: A30Skill[];
  unifiedMemory: UnifiedMemorySnapshot | null;
  scheduledTasks: ScheduledTaskRecord[];
}

interface PaletteItem {
  id: string;
  section: string;
  title: string;
  subtitle: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  onClose,
  onNavigateTab,
  onOpenMemorySection,
  onDispatchSkill,
  skills,
  unifiedMemory,
  scheduledTasks,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const navItems: PaletteItem[] = [
      {
        id: 'nav-dashboard',
        section: 'Navegação',
        title: 'Painel & Agente IA',
        subtitle: 'Chat autônomo, ferramentas diretas e telemetria Galaxy A30',
        keywords: 'painel dashboard chat agente ia',
        icon: LayoutDashboard,
        onSelect: () => onNavigateTab('dashboard'),
      },
      {
        id: 'nav-videocall',
        section: 'Navegação',
        title: 'Estúdio YouTube IA',
        subtitle: 'Tendências ao vivo, persona fixa, storyboard, TikTok/Reels/Kwai e monetização',
        keywords: 'youtube shorts tiktok reels kwai video studio influencer monetizacao roteiro',
        icon: Video,
        onSelect: () => onNavigateTab('videocall'),
      },
      {
        id: 'nav-browser',
        section: 'Navegação',
        title: 'Navegador IA & Tor',
        subtitle: 'Playwright ao vivo, Modo Estudo e navegação anônima',
        keywords: 'navegador browser tor site web estudo',
        icon: Globe,
        onSelect: () => onNavigateTab('browser'),
      },
      {
        id: 'nav-code',
        section: 'Navegação',
        title: 'Estúdio de Código',
        subtitle: 'Editor remoto, execução no Termux e autocorreção',
        keywords: 'codigo code editor python node bash terminal',
        icon: Code2,
        onSelect: () => onNavigateTab('code'),
      },
      {
        id: 'nav-skills',
        section: 'Navegação',
        title: 'Skills & Ferramentas',
        subtitle: 'Scripts persistentes do agente no Termux e Arquiteto IA',
        keywords: 'skills scripts ferramentas root automacao',
        icon: Wrench,
        onSelect: () => onNavigateTab('skills'),
      },
      {
        id: 'nav-connectors',
        section: 'Navegação',
        title: 'Conectores (WhatsApp, Telegram, Gmail)',
        subtitle: 'Mensagens ao vivo, grupos, chamadas root e fluxos externos',
        keywords: 'conectores whatsapp telegram gmail email mensagens',
        icon: Plug,
        onSelect: () => onNavigateTab('connectors'),
      },
      {
        id: 'nav-host',
        section: 'Navegação',
        title: 'Hospedeiro Galaxy A30',
        subtitle: 'Pareamento, Signal 9 Guard, processos, root e deploy ZIP',
        keywords: 'host hospedeiro termux signal9 processos deploy zip',
        icon: Server,
        onSelect: () => onNavigateTab('host'),
      },
    ];

    const systemItems: PaletteItem[] = [
      {
        id: 'mem-server',
        section: 'Sistema & Memória',
        title: 'Diagnóstico Completo do Servidor',
        subtitle: 'Veredito global Node, Signal 9, Termux, Logs e Conectores',
        keywords: 'diagnostico servidor saude status logs signal9 contexto',
        icon: Server,
        onSelect: () => onOpenMemorySection('server'),
      },
      {
        id: 'mem-scheduler',
        section: 'Sistema & Memória',
        title: 'Agendamentos & Watchdog Autônomo',
        subtitle: `${scheduledTasks.filter((t) => t.enabled).length} rotinas ativas · alertas no painel e WhatsApp`,
        keywords: 'agendamento agendamentos cron watchdog rotina tarefa alerta',
        icon: Clock,
        onSelect: () => onOpenMemorySection('scheduler'),
      },
      {
        id: 'mem-backups',
        section: 'Sistema & Memória',
        title: 'Backups (.bak) & Reversão Instantânea',
        subtitle: 'Restaurar arquivos alterados pela IA ou editor no Termux',
        keywords: 'backup bak reverter desfazer restaurar arquivo historico',
        icon: History,
        onSelect: () => onOpenMemorySection('backups'),
      },
      {
        id: 'mem-facts',
        section: 'Sistema & Memória',
        title: 'Memória Unificada: Fatos & Erros Críticos',
        subtitle: `${unifiedMemory?.stats.totalFacts ?? 0} fatos · ${unifiedMemory?.stats.activeCriticalErrors ?? 0} lições críticas`,
        keywords: 'memoria fatos erros criticos licoes regras fts5 sqlite',
        icon: Database,
        onSelect: () => onOpenMemorySection('facts'),
      },
    ];

    const skillItems: PaletteItem[] = skills.slice(0, 12).map((sk) => ({
      id: `skill-${sk.id || sk.name}`,
      section: 'Skills Instaladas',
      title: sk.title || sk.name,
      subtitle: `${sk.name} · ${sk.language}${sk.requiresRoot ? ' · root' : ''}`,
      keywords: `skill ${sk.name} ${sk.title} ${sk.description || ''}`,
      icon: Wrench,
      onSelect: () => {
        if (onDispatchSkill) {
          onDispatchSkill(sk);
        } else {
          onNavigateTab('skills');
        }
      },
    }));

    const contactItems: PaletteItem[] = (unifiedMemory?.contacts || []).slice(0, 10).map((c) => ({
      id: `contact-${c.id}`,
      section: 'Dossiês de Contatos',
      title: c.displayName,
      subtitle: `${c.channel.toUpperCase()} · ${c.contactKey}${c.roleOrRelation ? ` · ${c.roleOrRelation}` : ''}`,
      keywords: `contato ${c.displayName} ${c.contactKey} ${c.channel} ${c.notes}`,
      icon: Users,
      onSelect: () => onOpenMemorySection('contacts'),
    }));

    return [...systemItems, ...navItems, ...skillItems, ...contactItems];
  }, [skills, unifiedMemory, scheduledTasks, onNavigateTab, onOpenMemorySection, onDispatchSkill]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 14);
    const tokens = q.split(/\s+/).filter(Boolean);
    return allItems
      .filter((item) => {
        const hay = `${item.title} ${item.subtitle} ${item.keywords} ${item.section}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      })
      .slice(0, 18);
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const handleExecute = (item: PaletteItem) => {
    onClose();
    item.onSelect();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filteredItems.length > 0 ? (prev + 1) % filteredItems.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        filteredItems.length > 0 ? (prev - 1 + filteredItems.length) % filteredItems.length : 0
      );
      return;
    }
    if (e.key === 'Enter' && filteredItems[selectedIndex]) {
      e.preventDefault();
      handleExecute(filteredItems[selectedIndex]);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Paleta de Comandos Rápidos"
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-start justify-center pt-[10vh] px-3 sm:px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="w-full max-w-2xl rounded-xl border border-emerald-500/30 bg-[#080D12] shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-4 py-3 border-b border-emerald-500/15 bg-[#05080C] flex items-center gap-3">
          <Search className="w-4 h-4 text-emerald-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ir para aba, diagnóstico, agendamentos, backup .bak, skill ou contato..."
            className="flex-1 min-w-0 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar paleta de comandos"
            className="p-1.5 rounded-md border border-emerald-500/20 text-slate-400 hover:text-slate-200 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto divide-y divide-emerald-500/10">
          {filteredItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Nenhum comando encontrado para &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const Icon = item.icon;
              const selected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => handleExecute(item)}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors ${
                    selected ? 'bg-emerald-500/12 text-slate-50' : 'hover:bg-emerald-500/5 text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${selected ? 'text-emerald-400' : 'text-slate-400'}`} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100 truncate">{item.title}</div>
                      <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0 whitespace-nowrap tabular-nums">
                    {item.section}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-emerald-500/15 bg-[#05080C] flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
          <span>↑↓ navegar · Enter executar · Esc fechar</span>
          <span>Ctrl+K / Cmd+K</span>
        </div>
      </div>
    </div>
  );
};
