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
import { ConferenciaPanel } from './ConferenciaPanel';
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
  conferencia: 'Conferência de feed',
  financeiro: 'Financeiro',
  video: 'Estúdio de vídeo',
  agente: 'Funcionário',
  equipe: 'Equipe',
  atividade: 'Atividade',
  arquivo: 'Arquivo dos clientes',
  cerebro: 'Cérebro',
} as const;

const FLUSH = new Set<PanelId>(['conferencia', 'pessoa', 'agente', 'video', 'arquivo', 'moodboard', 'cerebro']);
/**
 * Telas pesadas que não ficam montadas por trás (recarregam ao voltar). O Estúdio de vídeo ficava aqui, mas voltava ao
 * início a cada troca de aba e perdia o acompanhamento do Export: agora fica vivo e pausa o que toca ao sair da aba.
 */
const HEAVY = new Set<PanelId>([]);
/** Telas que ficam vivas por trás mesmo além de KEEP_ALIVE. */
const PINNED = new Set<PanelId>(['video']);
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
    case 'conferencia': return <ConferenciaPanel />;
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
    // o Estúdio nunca sai da memória por excesso de abas: perderia o projeto aberto e o Export em andamento
    for (const t of tabs) if (t.panel && PINNED.has(t.panel)) alive.add(t.id);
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
