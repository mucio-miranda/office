import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Activity, Archive as ArchiveIcon, Bot, Box, Brain, Briefcase, Calendar, CircleDollarSign, Clapperboard, Inbox, KanbanSquare, ListChecks,
  MessageCircle, Plus, Send, SwatchBook, Users, X,
} from 'lucide-react';
import { isWorkerVisible } from '@office/shared';
import { useStore, type PanelId, type Tab } from './lib/store';
import { PAGE_TITLE } from './panels/Panels';

/**
 * Abas do Office, como no navegador: cada uma guarda uma tela. Ctrl+clique (ou botão do meio) no menu abre em aba nova;
 * Ctrl+Tab / Ctrl+Shift+Tab alternam, Ctrl+W fecha, Ctrl+T abre outra, Ctrl+1…9 pulam direto.
 * Ponto na aba: a conversa dela precisa de você, ou alguém respondeu enquanto você estava em outra aba.
 */

const ICON: Record<string, typeof Box> = {
  escritorio: Box, mesa: Inbox, moodboard: SwatchBook, cerebro: Brain, clientes: Briefcase, arquivo: ArchiveIcon, demandas: KanbanSquare,
  calendario: Calendar, posts: Send, mes: ListChecks, financeiro: CircleDollarSign, video: Clapperboard, equipe: Users, atividade: Activity,
  agente: Bot, pessoa: MessageCircle,
};

type St = ReturnType<typeof useStore.getState>;

export function tabLabel(t: Tab, s: St): string {
  const base = PAGE_TITLE[t.panel ?? 'escritorio'];
  if (!t.arg) return base;
  const client = s.clients.find((c) => c.id === t.arg);
  switch (t.panel) {
    case 'agente': return s.agents.find((a) => a.id === t.arg)?.name ?? base;
    case 'pessoa': return s.members.find((m) => m.id === t.arg)?.name ?? base;
    case 'clientes': return client?.name ?? base;
    case 'arquivo': return client ? `Arquivo · ${client.name}` : base;
    case 'moodboard': return client ? `Moodboard · ${client.name}` : base;
    case 'demandas': return s.demands.find((d) => d.id === t.arg)?.title ?? base;
    default: return base;
  }
}

/** Situação da conversa da aba: 'alert' = precisa de você; 'busy' = trabalhando. */
function tabStatus(t: Tab, s: St): 'alert' | 'busy' | null {
  if (t.panel === 'pessoa' && t.arg) return s.dmUnread[t.arg] ? 'alert' : null;
  if (t.panel === 'agente' && t.arg) {
    const a = s.agents.find((x) => x.id === t.arg);
    return a?.status === 'aguardando' ? 'alert' : a?.status === 'trabalhando' ? 'busy' : null;
  }
  if (t.panel === 'clientes' && t.arg) {
    const ws = s.workers.filter((w) => w.clientId === t.arg && !w.archivedAt && isWorkerVisible(w));
    return ws.some((w) => w.state === 'aguardando') ? 'alert' : ws.some((w) => w.state === 'trabalhando') ? 'busy' : null;
  }
  return null;
}

/** Ctrl+clique ou botão do meio = abrir em aba nova (para os itens do menu e da equipe). */
export function linkProps(go: (newTab: boolean) => void) {
  return {
    onClick: (e: ReactMouseEvent) => go(e.ctrlKey || e.metaKey),
    onAuxClick: (e: ReactMouseEvent) => { if (e.button === 1) { e.preventDefault(); go(true); } },
    onMouseDown: (e: ReactMouseEvent) => { if (e.button === 1) e.preventDefault(); },
  };
}

export function TabBar() {
  const s = useStore();
  const { tabs, activeTab, switchTab, closeTab, openTab, moveTab } = s;
  const [unseen, setUnseen] = useState<Record<string, true>>({});
  const drag = useRef<string | null>(null);
  const [over, setOver] = useState<number | null>(null);

  // terminou ou passou a esperar você numa aba de fora: marca a aba até você voltar nela
  useEffect(() => useStore.subscribe((now, prev) => {
    if (now.workers === prev.workers && now.agents === prev.agents && now.dmUnread === prev.dmUnread) return;
    const mark: string[] = [];
    for (const t of now.tabs) {
      if (t.id === now.activeTab || !t.arg) continue;
      if (t.panel === 'clientes') {
        const was = prev.workers.filter((w) => w.clientId === t.arg).some((w) => w.state === 'trabalhando');
        const is = now.workers.filter((w) => w.clientId === t.arg).some((w) => w.state === 'trabalhando');
        if (was && !is) mark.push(t.id);
      } else if (t.panel === 'agente') {
        const was = prev.agents.find((a) => a.id === t.arg)?.status, is = now.agents.find((a) => a.id === t.arg)?.status;
        if (was === 'trabalhando' && is !== 'trabalhando') mark.push(t.id);
      } else if (t.panel === 'pessoa' && (now.dmUnread[t.arg] ?? 0) > (prev.dmUnread[t.arg] ?? 0)) mark.push(t.id);
    }
    if (mark.length) setUnseen((u) => ({ ...u, ...Object.fromEntries(mark.map((id) => [id, true as const])) }));
  }), []);
  useEffect(() => { setUnseen((u) => { if (!u[activeTab]) return u; const n = { ...u }; delete n[activeTab]; return n; }); }, [activeTab]);

  // atalhos de navegador (no app do Windows nada mais usa essas teclas)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const st = useStore.getState();
      const i = st.tabs.findIndex((t) => t.id === st.activeTab);
      if (e.key === 'Tab') {
        e.preventDefault();
        const n = st.tabs.length;
        st.switchTab(st.tabs[(i + (e.shiftKey ? n - 1 : 1)) % n].id);
      } else if (e.key.toLowerCase() === 'w' && !e.shiftKey) {
        e.preventDefault();
        st.closeTab(st.activeTab);
      } else if (e.key.toLowerCase() === 't' && !e.shiftKey) {
        e.preventDefault();
        newTab();
      } else if (/^[1-9]$/.test(e.key) && !e.shiftKey) {
        e.preventDefault();
        const t = e.key === '9' ? st.tabs.at(-1) : st.tabs[Number(e.key) - 1];
        if (t) st.switchTab(t.id);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="tabbar" role="tablist" aria-label="Abas abertas" onDragLeave={() => setOver(null)}>
      {tabs.map((t, i) => {
        const Icon = ICON[t.panel ?? 'escritorio'] ?? Box;
        const label = tabLabel(t, s);
        const status = tabStatus(t, s);
        const on = t.id === activeTab;
        return (
          <div
            key={t.id}
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            className={`tab ${on ? 'active' : ''} ${over === i ? 'drop' : ''}`}
            title={`${label}${i < 8 ? ` (Ctrl+${i + 1})` : ''}`}
            draggable
            onDragStart={(e) => { drag.current = t.id; e.dataTransfer.effectAllowed = 'move'; }}
            onDragOver={(e) => { if (drag.current) { e.preventDefault(); setOver(i); } }}
            onDrop={(e) => { e.preventDefault(); if (drag.current) moveTab(drag.current, i); drag.current = null; setOver(null); }}
            onDragEnd={() => { drag.current = null; setOver(null); }}
            onClick={() => switchTab(t.id)}
            onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTab(t.id); } }}
          >
            <Icon size={13} className="tab-icon" />
            <span className="tab-label truncate">{label}</span>
            {status === 'alert' ? <span className="tab-dot alert" title="Precisa de você" />
              : unseen[t.id] ? <span className="tab-dot" title="Respondeu enquanto você estava em outra aba" />
              : status === 'busy' ? <span className="tab-dot busy" title="Trabalhando" /> : null}
            {tabs.length > 1 && (
              <button type="button" className="tab-close" aria-label={`Fechar ${label}`} title="Fechar (Ctrl+W)" onClick={(e) => { e.stopPropagation(); closeTab(t.id); }}>
                <X size={12} />
              </button>
            )}
          </div>
        );
      })}
      <button type="button" className="tab-new" onClick={newTab} aria-label="Nova aba" title="Nova aba (Ctrl+T). Dica: Ctrl+clique num item do menu abre ele numa aba nova">
        <Plus size={14} />
      </button>
    </div>
  );

  function newTab() {
    const st = useStore.getState();
    // como no navegador: a aba nova começa na tela inicial (a Mesa), ou vai para ela se já estiver aberta
    st.openTab('mesa' as PanelId, null);
  }
}

