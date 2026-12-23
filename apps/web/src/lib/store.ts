import { canSeeFinance, type ClaudeLimit, type ContentPost, type DirectMessage, type HelperRequest, type Worker } from '@office/shared';
import { create } from 'zustand';
import type {
  AgentJob, AgentProfile, BgTask, CalendarEvent, Client, ClientMsg, CustomRoom, DecorItem, Demand, JobLive, JobMessage, LiveSession, Member, Office, Presence, RoomId, ServerMsg, Task, ToolInfo, Transaction, User, Vec2, WallType,
} from '@office/shared';
import { api, getToken, setToken } from './api';
import { desktop } from './desktop';
import { setAgentDesks, setBaseRooms, setCustomRooms, setWallStyles } from '../office/layout';

export type PanelId = 'pessoa' | 'posts' | 'mes' | 'conferencia' | 'mesa' | 'moodboard' | 'clientes' | 'demandas' | 'calendario' | 'financeiro' | 'video' | 'agente' | 'equipe' | 'atividade' | 'arquivo' | 'cerebro' | null;

export interface Tab { id: string; panel: PanelId; arg: string | null }
export const MAX_TABS = 12;
const newTabId = () => Math.random().toString(36).slice(2, 10);
const FIRST_TAB: Tab = { id: 'inicio', panel: null, arg: null };
const tabsKey = (officeId: string) => `office.tabs.${officeId}`;

/** Abas que ficaram abertas da última vez neste escritório (o financeiro só volta para quem pode ver). */
function savedTabs(office: Office & { role?: string }): Pick<State, 'tabs' | 'activeTab' | 'tabRecent' | 'panel' | 'panelArg'> {
  try {
    const raw = JSON.parse(localStorage.getItem(tabsKey(office.id)) ?? 'null') as { tabs: Tab[]; activeTab: string } | null;
    const tabs = (raw?.tabs ?? []).filter((t) => t && typeof t.id === 'string' && (t.panel !== 'financeiro' || canSeeFinance(office.role as never))).slice(0, MAX_TABS);
    if (tabs.length) {
      const active = tabs.find((t) => t.id === raw!.activeTab) ?? tabs[0];
      return { tabs, activeTab: active.id, tabRecent: [active.id, ...tabs.filter((t) => t !== active).map((t) => t.id)], panel: active.panel, panelArg: active.arg };
    }
  } catch { /* abas salvas estragadas: começa do zero */ }
  return { tabs: [FIRST_TAB], activeTab: FIRST_TAB.id, tabRecent: [FIRST_TAB.id], panel: null, panelArg: null };
}

export interface ChatLine { from: string; name: string; text: string; at: string; room: RoomId | null }
export interface RenderState { progress: number; status: 'rodando' | 'concluido' | 'erro'; output?: string; error?: string }
export type OfficeWithRole = Office & { role: string; inviteCode: string };
/** Aviso no canto da tela; `go` mostra o botão "Ir até" (funcionário ou pessoa). */
export interface Toast { text: string; go?: { agentId?: string; userId?: string; demandId?: string } }

interface State {
  user: User | null;
  offices: OfficeWithRole[];
  office: OfficeWithRole | null;
  members: Member[];

  demands: Demand[];
  /** Página Tasks: o quadro manual da equipe. */
  tasks: Task[];
  /** Conversa pedida por outra tela (o chat de uma task): a página do cliente abre nela. */
  chatOf: { clientId: string; workerId: string } | null;
  openChat(clientId: string, workerId: string): void;
  events: CalendarEvent[];
  transactions: Transaction[];
  /** Calendário de conteúdo de todos os clientes. */
  posts: ContentPost[];
  clients: Client[];
  agents: AgentProfile[];
  /** Funcionários de IA (uma sessão cada, sempre de um cliente ou projeto): os ativos e os arquivados recentes. */
  workers: Worker[];
  /** Pedidos de ajudante (os que esperam aprovação e os decididos há pouco). */
  helpers: HelperRequest[];
  jobs: AgentJob[];
  messages: Record<string, JobMessage[]>;
  timelines: any[];
  /** Ferramentas criativas (MCP) desta máquina. */
  tools: ToolInfo[];
  /** Apps criativos abertos ao vivo na máquina do servidor. */
  live: LiveSession[];
  renders: Record<string, RenderState>;
  /** Prévias rápidas por timeline (não mexem no status do render final). */
  previews: Record<string, RenderState>;
  /** O que cada funcionário está fazendo agora (passo atual e saída dos últimos), por tarefa. */
  jobLive: Record<string, JobLive>;
  /** Comandos longos que o Office roda fora das conversas (render, fila de bases), por id. */
  bgTasks: Record<string, BgTask>;
  /** Decoração do mapa salva no servidor (null = a padrão). */
  layout: DecorItem[] | null;
  /** Salas criadas neste escritório. */
  rooms: CustomRoom[];
  /** Tipo de cada trecho de parede que saiu do padrão. */
  walls: Record<string, WallType>;
  /** limite da assinatura do Claude (semana e janela de 5 h) */
  limite: ClaudeLimit;
  /** planta das salas originais (vazio = a de sempre) */
  baseRooms: { roomId: string; x0: number; z0: number; x1: number; z1: number }[];
  /** Muda quando a planta muda: o mapa remonta. */
  mapRev: number;
  /** Muda quando a checklist do mês ou as peças mudam: o painel Mês busca de novo. */
  monthsRev: number;

  presences: Record<string, Presence>;
  chat: ChatLine[];
  /** Conversas diretas por pessoa (carregadas ao abrir) e quantas não lidas cada uma tem. */
  dms: Record<string, DirectMessage[]>;
  dmUnread: Record<string, number>;
  loadDm(userId: string): Promise<void>;
  sendDm(userId: string, text: string): Promise<boolean>;
  markDmRead(userId: string): void;
  emotes: Record<string, { emoji: string; at: number }>;

  panel: PanelId;
  panelArg: string | null;
  /** Abas, como no navegador: cada uma guarda uma tela (panel + arg). panel/panelArg são sempre os da aba ativa. */
  tabs: Tab[];
  activeTab: string;
  /** Abas da mais recente para a mais antiga (decide quais ficam montadas por trás). */
  tabRecent: string[];
  /** Abre numa aba nova (ou vai para a aba que já mostra a mesma coisa). */
  /** `fresh`: abre outra aba mesmo que já exista uma com a mesma tela (o + e o Ctrl+T). */
  openTab(panel: PanelId | null, arg?: string | null, opts?: { fresh?: boolean }): void;
  switchTab(id: string): void;
  closeTab(id: string): void;
  moveTab(id: string, to: number): void;
  /** Janela de task nova aberta por cima de qualquer tela. */
  newTask: Partial<Task> | null;
  askTask(v: Partial<Task> | null): void;
  /** Destino de teletransporte pedido pela UI (atalhos, minimapa, paleta). */
  teleport: Vec2 | null;
  myRoom: RoomId | null;
  toast: Toast | null;
  /** Espaço segurado: modo drone (arrastar a câmera). */
  drone: boolean;
  droneDragging: boolean;
  /** Câmera solta, longe do jogador (mostra "Voltar para mim"). */
  camDetached: boolean;
  /** Passo do tour guiado (null = fechado). */
  tour: number | null;

  boot(): Promise<void>;
  login(name: string, pin?: string, invite?: string, create?: boolean): Promise<void>;
  logout(): void;
  enterOffice(id: string): Promise<void>;
  leaveOffice(): void;
  reload(what: 'tasks' | 'helpers' | 'workers' | 'posts' | 'demands' | 'events' | 'transactions' | 'clients' | 'agents' | 'jobs' | 'timelines' | 'members' | 'live' | 'layout' | 'rooms' | 'walls' | 'limite' | 'baseRooms'): Promise<void>;
  loadTools(): Promise<void>;
  /** Liga ou desliga uma ferramenta de um funcionário. */
  toggleAgentTool(agentId: string, toolId: string, on: boolean): Promise<void>;
  /** Liga ou desliga o modo ao vivo (app aberto na tela) de uma ferramenta do funcionário. */
  toggleAgentLive(agentId: string, toolId: string, on: boolean): Promise<void>;
  /** Escolhe (ou libera, com null) a sua mesa. */
  claimDesk(desk: string | null): Promise<boolean>;
  loadMessages(jobId: string): Promise<void>;
  /** Navega na aba ativa; com `newTab`, abre numa aba nova (Ctrl+clique, botão do meio). */
  open(panel: PanelId, arg?: string | null, opts?: { newTab?: boolean }): void;
  send(msg: ClientMsg): void;
  notify(text: string, go?: Toast['go']): void;
}

let ws: WebSocket | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useStore = create<State>((set, get) => ({
  user: null, offices: [], office: null, members: [],
  demands: [], tasks: [], chatOf: null, events: [], transactions: [], posts: [], clients: [], agents: [], workers: [], helpers: [], jobs: [], messages: {}, timelines: [], tools: [], live: [], renders: {}, previews: {}, jobLive: {}, bgTasks: {}, layout: null, rooms: [], walls: {}, limite: {}, baseRooms: [], mapRev: 0, monthsRev: 0,
  presences: {}, chat: [], emotes: {}, dms: {}, dmUnread: {},
  panel: null, panelArg: null, tabs: [FIRST_TAB], activeTab: FIRST_TAB.id, tabRecent: [FIRST_TAB.id], newTask: null, teleport: null, myRoom: 'recepcao', toast: null,
  drone: false, droneDragging: false, camDetached: false, tour: null,

  async boot() {
    if (!getToken()) return;
    try {
      const me = await api('/api/me');
      set({ user: me.user, offices: me.offices });
      if (me.user.mustChangePin) return;
      const last = (() => { try { return localStorage.getItem('office.last'); } catch { return null; } })();
      if (last && me.offices.some((o: Office) => o.id === last)) await get().enterOffice(last);
    } catch {
      setToken(null);
    }
  },

  async login(name, pin, invite, create) {
    const r = await api('/api/auth/enter', { body: { name, pin: pin || undefined, invite: invite || undefined, create: create || undefined } });
    setToken(r.token);
    // quem entrou por convite já cai direto no escritório
    if (r.officeId) try { localStorage.setItem('office.last', r.officeId); } catch { /* ok */ }
    await get().boot();
  },

  logout() {
    api('/api/auth/sair', { body: {} }).catch(() => { /* a sessão já tinha acabado */ });
    ws?.close();
    setToken(null);
    set({ user: null, office: null, offices: [] });
  },

  async enterOffice(id) {
    const info = await api(`/api/offices/${id}`);
    const me = await api('/api/me');
    const office = me.offices.find((o: OfficeWithRole) => o.id === id) ?? info.office;
    try { localStorage.setItem('office.last', id); } catch { /* ok */ }
    set({ office, offices: me.offices, members: info.members, presences: {}, chat: [], messages: {}, dms: {}, dmUnread: {}, ...savedTabs(office) });
    api<Record<string, number>>(`/api/offices/${office.id}/dm`).then((dmUnread) => set({ dmUnread })).catch(() => {});
    await Promise.all((['demands', 'tasks', 'events', 'transactions', 'posts', 'clients', 'agents', 'workers', 'helpers', 'jobs', 'timelines', 'live', 'layout', 'rooms', 'walls', 'limite', 'baseRooms'] as const).map((w) => get().reload(w)));
    connect(id);
  },

  leaveOffice() {
    ws?.close();
    ws = null;
    try { localStorage.removeItem('office.last'); } catch { /* ok */ }
    set({ office: null, panel: null, panelArg: null, tour: null, tabs: [FIRST_TAB], activeTab: FIRST_TAB.id, tabRecent: [FIRST_TAB.id] });
  },

  async loadDm(userId) {
    const o = get().office;
    if (!o) return;
    const list = await api<DirectMessage[]>(`/api/offices/${o.id}/dm/${userId}`);
    set((st) => ({ dms: { ...st.dms, [userId]: list } }));
  },

  async sendDm(userId, text) {
    const o = get().office;
    if (!o) return false;
    try { await api(`/api/offices/${o.id}/dm/${userId}`, { body: { text } }); return true; } catch (e) { get().notify((e as Error).message); return false; }
  },

  markDmRead(userId) {
    const o = get().office;
    if (!o || !get().dmUnread[userId]) return;
    set((st) => { const u = { ...st.dmUnread }; delete u[userId]; return { dmUnread: u }; });
    api(`/api/offices/${o.id}/dm/${userId}/lida`, { body: {} }).catch(() => {});
  },

  async reload(what) {
    const o = get().office;
    if (!o) return;
    if (what === 'transactions' && !canSeeFinance(o.role)) return set({ transactions: [] } as Partial<State>);
    const data = await api(`/api/offices/${o.id}/${what}`);
    if (what === 'rooms' && JSON.stringify(data) !== JSON.stringify(get().rooms)) {
      setCustomRooms(data);
      set((s) => ({ mapRev: s.mapRev + 1 }));
    }
    if (what === 'walls') setWallStyles(data);
    if (what === 'baseRooms' && JSON.stringify(data) !== JSON.stringify(get().baseRooms)) {
      setBaseRooms(data);
      set((s) => ({ mapRev: s.mapRev + 1 }));
    }
    if (what === 'agents') setAgentDesks(data);
    set({ [what]: data } as Partial<State>);
  },

  async loadTools() {
    const o = get().office;
    if (o) set({ tools: await api(`/api/offices/${o.id}/tools`) });
  },

  async toggleAgentTool(agentId, toolId, on) {
    const o = get().office;
    const a = get().agents.find((x) => x.id === agentId);
    if (!o || !a) return;
    const mcp = [...a.mcp.filter((x) => x !== toolId && x !== `!${toolId}`), on ? toolId : `!${toolId}`];
    try {
      await api(`/api/offices/${o.id}/agents/${agentId}`, { method: 'PATCH', body: { mcp } });
    } catch (e) {
      return get().notify((e as Error).message);
    }
    await get().reload('agents');
  },

  async toggleAgentLive(agentId, toolId, on) {
    const o = get().office;
    const a = get().agents.find((x) => x.id === agentId);
    if (!o || !a) return;
    const live = [...a.live.filter((x) => x !== toolId), ...(on ? [toolId] : [])];
    try {
      await api(`/api/offices/${o.id}/agents/${agentId}`, { method: 'PATCH', body: { live } });
    } catch (e) {
      return get().notify((e as Error).message);
    }
    await get().reload('agents');
  },

  async claimDesk(desk) {
    const o = get().office;
    if (!o) return false;
    try {
      await api(`/api/offices/${o.id}/desk`, { method: 'PUT', body: { desk } });
      await get().reload('members');
      return true;
    } catch (e) {
      get().notify((e as Error).message);
      return false;
    }
  },

  async loadMessages(jobId) {
    const o = get().office;
    if (!o) return;
    const msgs = await api(`/api/offices/${o.id}/jobs/${jobId}/messages`);
    set((s) => ({ messages: { ...s.messages, [jobId]: msgs } }));
  },

  openChat(clientId, workerId) {
    set({ chatOf: { clientId, workerId } });
    get().open('clientes', clientId);
  },

  askTask(v) {
    set({ newTask: v });
  },

  open(panel, arg = null, opts) {
    if (panel === 'financeiro' && !canSeeFinance(get().office?.role)) return get().notify('O financeiro é só do dono e do ADM.');
    if (opts?.newTab) return get().openTab(panel, arg);
    set({ panel, panelArg: arg });
  },

  openTab(panel, arg = null, opts) {
    if (panel === 'financeiro' && !canSeeFinance(get().office?.role)) return get().notify('O financeiro é só do dono e do ADM.');
    const { tabs } = get();
    const same = opts?.fresh ? undefined : tabs.find((t) => t.panel === panel && t.arg === arg);
    if (same) return get().switchTab(same.id);
    if (tabs.length >= MAX_TABS) return get().notify(`Até ${MAX_TABS} abas. Feche uma (Ctrl+W ou o X da aba) para abrir outra.`);
    const tab: Tab = { id: newTabId(), panel, arg };
    const at = tabs.findIndex((t) => t.id === get().activeTab) + 1;
    set((s) => ({ tabs: [...s.tabs.slice(0, at), tab, ...s.tabs.slice(at)], activeTab: tab.id, tabRecent: [tab.id, ...s.tabRecent], panel, panelArg: arg }));
  },

  switchTab(id) {
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab || id === get().activeTab) return;
    set((s) => ({ activeTab: id, tabRecent: [id, ...s.tabRecent.filter((r) => r !== id)], panel: tab.panel, panelArg: tab.arg }));
  },

  closeTab(id) {
    const { tabs, activeTab, tabRecent } = get();
    if (tabs.length === 1) { set({ panel: null, panelArg: null }); return; }
    const rest = tabs.filter((t) => t.id !== id);
    const recent = tabRecent.filter((r) => r !== id);
    if (id !== activeTab) { set({ tabs: rest, tabRecent: recent }); return; }
    // fechou a ativa: vai para a vizinha da direita (ou da esquerda, se era a última), como no navegador
    const i = tabs.findIndex((t) => t.id === id);
    const next = rest[Math.min(i, rest.length - 1)];
    set({ tabs: rest, tabRecent: [next.id, ...recent.filter((r) => r !== next.id)], activeTab: next.id, panel: next.panel, panelArg: next.arg });
  },

  moveTab(id, to) {
    const tabs = [...get().tabs];
    const from = tabs.findIndex((t) => t.id === id);
    if (from < 0) return;
    const [t] = tabs.splice(from, 1);
    tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, t);
    set({ tabs });
  },

  send(msg) {
    if (ws?.readyState === 1) ws.send(JSON.stringify(msg));
  },

  notify(text, go) {
    clearTimeout(toastTimer);
    set({ toast: { text, go } });
    // com ação o aviso fica mais tempo, para dar tempo de clicar
    toastTimer = setTimeout(() => set({ toast: null }), go ? 8000 : 3500);
  },
}));

function connect(officeId: string) {
  ws?.close();
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const sock = new WebSocket(`${proto}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => sock.send(JSON.stringify({ t: 'join', officeId, token: getToken() ?? '' } satisfies ClientMsg));
  sock.onmessage = (e) => handle(JSON.parse(e.data) as ServerMsg);
  sock.onclose = (e) => {
    if (ws !== sock) return;
    if (e.code === 4000) return useStore.getState().notify('O escritório foi aberto em outra aba.');
    // sessão encerrada (remoção, senha redefinida ou "sair de todos os aparelhos")
    if (e.code === 4001) { setToken(null); location.reload(); return; }
    // perdeu o acesso a este escritório: volta para a escolha em vez de insistir
    if (e.code === 4003) return useStore.getState().leaveOffice();
    setTimeout(() => useStore.getState().office?.id === officeId && connect(officeId), 1500);
  };
}

/** Mostra o emoji em cima do avatar e some sozinho depois de 4 s. */
export function showEmote(userId: string, emoji: string) {
  const at = Date.now();
  useStore.setState((st) => ({ emotes: { ...st.emotes, [userId]: { emoji, at } } }));
  setTimeout(() => useStore.setState((st) => {
    if (st.emotes[userId]?.at !== at) return st;
    const e = { ...st.emotes };
    delete e[userId];
    return { emotes: e };
  }), 4000);
}

function handle(m: ServerMsg) {
  const s = useStore.getState();
  switch (m.t) {
    case 'welcome':
      useStore.setState({ presences: Object.fromEntries(m.presences.filter((p) => p.userId !== m.you).map((p) => [p.userId, p])) });
      break;
    case 'presence':
      if (m.presence.userId === s.user?.id) return;
      if (!s.presences[m.presence.userId]) s.notify(`${m.presence.name} entrou no escritório`, { userId: m.presence.userId });
      useStore.setState((st) => ({ presences: { ...st.presences, [m.presence.userId]: m.presence } }));
      break;
    case 'leave':
      useStore.setState((st) => {
        const p = { ...st.presences };
        delete p[m.userId];
        return { presences: p };
      });
      break;
    case 'chat':
      useStore.setState((st) => ({ chat: [...st.chat.slice(-199), { from: m.from, name: m.name, text: m.text, at: m.at, room: m.room }] }));
      break;
    case 'emote':
      showEmote(m.from, m.emoji);
      break;
    case 'dm': {
      const me = s.user?.id;
      const peer = m.message.fromUser === me ? m.message.toUser : m.message.fromUser;
      useStore.setState((st) => (st.dms[peer] ? { dms: { ...st.dms, [peer]: [...st.dms[peer], m.message] } } : {}));
      if (m.message.fromUser !== me) {
        const viewing = s.panel === 'pessoa' && s.panelArg === peer;
        const name = s.members.find((x) => x.id === peer)?.name ?? 'Alguém';
        if (!viewing) {
          useStore.setState((st) => ({ dmUnread: { ...st.dmUnread, [peer]: (st.dmUnread[peer] ?? 0) + 1 } }));
          s.notify(`${name}: ${m.message.text.slice(0, 80)}`);
          desktop?.notify({ title: `${name} mandou uma mensagem`, body: m.message.text.slice(0, 140), panel: 'pessoa', arg: peer });
        }
      }
      break;
    }
    case 'invalidate':
      if (m.what === 'months') useStore.setState((st) => ({ monthsRev: st.monthsRev + 1 }));
      else s.reload(m.what);
      break;
    case 'notice':
      s.notify(m.text, m.demandId || m.agentId ? { demandId: m.demandId, agentId: m.demandId ? undefined : m.agentId } : undefined);
      desktop?.notify({ title: 'Esteira', body: m.text, panel: m.demandId ? 'demandas' : 'agente', arg: m.demandId ?? m.agentId });
      break;
    case 'job': {
      const prev = s.jobs.find((j) => j.id === m.job.id);
      useStore.setState((st) => ({ jobs: prev ? st.jobs.map((j) => (j.id === m.job.id ? m.job : j)) : [m.job, ...st.jobs] }));
      if (prev && prev.status !== m.job.status) {
        // o funcionário é a sessão do cliente: o aviso leva para a conversa daquele cliente
        const w = m.job.workerId ? s.workers.find((x) => x.id === m.job.workerId) : undefined;
        const a = s.agents.find((x) => x.id === m.job.agentId);
        const client = m.job.clientId ? s.clients.find((c) => c.id === m.job.clientId) : undefined;
        const name = w ? `${w.name}${client ? ` (${client.name})` : ''}` : m.job.stage === 'aprovacao' ? 'A revisão da IA' : a?.name ?? 'Um funcionário';
        const task = m.job.prompt.replace(/^## Demanda: /, '').split(/\r?\n/)[0].slice(0, 120);
        const go = m.job.clientId ? { panel: 'clientes', arg: m.job.clientId } : { panel: 'agente', arg: m.job.agentId };
        if (m.job.status === 'aguardando') {
          s.notify(`${name} precisa da sua aprovação`, w ? undefined : { agentId: m.job.agentId });
          desktop?.notify({ title: `${name} precisa de você`, body: task, ...go });
        } else if (m.job.status === 'concluido') {
          s.notify(`${name} terminou`, w ? undefined : { agentId: m.job.agentId });
          desktop?.notify({ title: `${name} terminou`, body: task, ...go });
        }
      }
      break;
    }
    case 'jobLive':
      useStore.setState((st) => ({ jobLive: { ...st.jobLive, [m.jobId]: m.live } }));
      break;
    case 'bgTask':
      useStore.setState((st) => ({ bgTasks: { ...st.bgTasks, [m.task.id]: m.task } }));
      break;
    case 'jobMessage':
      useStore.setState((st) => ({
        messages: st.messages[m.message.jobId] ? { ...st.messages, [m.message.jobId]: [...st.messages[m.message.jobId], m.message] } : st.messages,
      }));
      break;
    case 'render':
      if (m.preview) {
        useStore.setState((st) => ({ previews: { ...st.previews, [m.timelineId]: { progress: m.progress, status: m.status, output: m.output, error: m.error } } }));
        break;
      }
      useStore.setState((st) => ({ renders: { ...st.renders, [m.timelineId]: { progress: m.progress, status: m.status, output: m.output, error: m.error } } }));
      if (m.status === 'concluido') {
        s.notify('Vídeo renderizado');
        desktop?.notify({ title: 'Vídeo renderizado', body: m.output ?? '', panel: 'video' });
      }
      if (m.status === 'erro') s.notify('A renderização falhou');
      break;
  }
}

// a aba ativa segue toda navegação (menu, mapa, tour, avisos), venha de open() ou de setState direto
useStore.subscribe((s, prev) => {
  if (s.panel !== prev.panel || s.panelArg !== prev.panelArg) {
    const t = s.tabs.find((x) => x.id === s.activeTab);
    if (t && (t.panel !== s.panel || t.arg !== s.panelArg)) {
      useStore.setState({ tabs: s.tabs.map((x) => (x.id === s.activeTab ? { ...x, panel: s.panel, arg: s.panelArg } : x)) });
      return;
    }
  }
  if (s.office && (s.tabs !== prev.tabs || s.activeTab !== prev.activeTab)) {
    try { localStorage.setItem(tabsKey(s.office.id), JSON.stringify({ tabs: s.tabs, activeTab: s.activeTab })); } catch { /* sem espaço: só não lembra */ }
  }
});
