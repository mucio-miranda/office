import { useMemo } from 'react';
import { useStore, type PanelId, type Tab } from '../lib/store';
import { PageCtx } from '../lib/page';
import { Demands } from './Demands';
import { Mesa } from './Mesa';
import { Moodboard } from './Moodboard';
import { Clients } from './Clients';
import { CalendarPanel } from './CalendarPanel';
import { PostsPanel } from './PostsPanel';
import { PersonChat } from './PersonChat';
import { MonthPanel } from './MonthPanel';
import { Finance } from './Finance';
import { AgentPanel } from './AgentPanel';
import { VideoStudio } from './VideoStudio';
import { Team, Activity } from './Team';
import { Archive } from './Archive';
import { Cerebro } from './Cerebro';

export const PAGE_TITLE = {
  escritorio: 'Escritório',
  mesa: 'Mesa de trabalho',
  moodboard: 'Moodboards',
  clientes: 'Clientes',
  demandas: 'Demandas',
  calendario: 'Calendário',
  posts: 'Posts',
  pessoa: 'Conversa',
  mes: 'Gestão do mês',
  financeiro: 'Financeiro',
  video: 'Estúdio de vídeo',
  agente: 'Funcionário',
  equipe: 'Equipe',
  atividade: 'Atividade',
  arquivo: 'Arquivo dos clientes',
  cerebro: 'Cérebro',
} as const;

const FLUSH = new Set<PanelId>(['pessoa', 'agente', 'video', 'arquivo', 'moodboard', 'cerebro']);
/** Telas pesadas (estúdio de vídeo com players e editor): não ficam montadas por trás; recarregam ao voltar. */
const HEAVY = new Set<PanelId>(['video']);
/** Quantas abas de fora da ativa continuam montadas (as mais recentes). */
const KEEP_ALIVE = 5;

function Page({ panel }: { panel: PanelId }) {
  switch (panel) {
    case 'mesa': return <Mesa />;
    case 'moodboard': return <Moodboard />;
    case 'clientes': return <Clients />;
    case 'demandas': return <Demands />;
    case 'calendario': return <CalendarPanel />;
    case 'posts': return <PostsPanel />;
    case 'pessoa': return <PersonChat />;
    case 'mes': return <MonthPanel />;
    case 'financeiro': return <Finance />;
    case 'agente': return <AgentPanel />;
    case 'video': return <VideoStudio />;
    case 'equipe': return <Team />;
    case 'atividade': return <Activity />;
    case 'arquivo': return <Archive />;
    case 'cerebro': return <Cerebro />;
    default: return null;
  }
}

/**
 * Páginas que aparecem no lugar do mundo 3D (o mundo continua montado, pausado, por trás). Cada aba tem a sua;
 * as de fora ficam escondidas mas vivas (rolagem e estado guardados), até KEEP_ALIVE abas recentes.
 */
export function Pages() {
  const tabs = useStore((s) => s.tabs);
  const activeTab = useStore((s) => s.activeTab);
  const recent = useStore((s) => s.tabRecent);
  const mounted = useMemo(() => {
    const alive = new Set(recent.filter((id) => {
      const t = tabs.find((x) => x.id === id);
      return t && t.panel !== null && id !== activeTab && !HEAVY.has(t.panel);
    }).slice(0, KEEP_ALIVE));
    alive.add(activeTab);
    return tabs.filter((t) => alive.has(t.id) && t.panel !== null);
  }, [tabs, activeTab, recent]);
  return <>{mounted.map((t) => <TabPage key={t.id} tab={t} active={t.id === activeTab} />)}</>;
}

function TabPage({ tab, active }: { tab: Tab; active: boolean }) {
  const info = useMemo(() => ({ panel: tab.panel, panelArg: tab.arg, active }), [tab.panel, tab.arg, active]);
  return (
    <div className={`page-body ${FLUSH.has(tab.panel) ? 'flush' : ''} ${active ? '' : 'tab-hidden'}`} style={{ position: 'absolute', inset: 0 }} inert={!active} aria-hidden={!active || undefined}>
      <PageCtx.Provider value={info}><Page panel={tab.panel} /></PageCtx.Provider>
    </div>
  );
}
