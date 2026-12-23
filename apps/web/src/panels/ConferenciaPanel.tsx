import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, Check, ChevronLeft, ChevronRight, ClipboardCopy, Clock, ExternalLink, FolderOpen, Instagram, ListOrdered, ListTodo, Plus, RefreshCw, RotateCcw, Wand2, X, CalendarArrowUp } from 'lucide-react';
import { MONTH_STEPS, MONTH_STEP_LABEL, canWork, type MonthRow } from '@office/shared';
import { MonthOrganizer, StepPill, carouselTheme, renamedText, type MoveResult } from './MonthPanel';
import { OrderNamesDialog } from './OrderNames';
import { PostsPanel } from './PostsPanel';
import { PresentationDialog } from './PresentationDialog';
import { useStore } from '../lib/store';
import { api, mediaUrl } from '../lib/api';
import { usePersisted } from '../lib/persisted';
import { desktop } from '../lib/desktop';

/**
 * Conteúdo do mês (antes: Gestão do mês, Posts e Conferência de feed, três páginas com o mesmo objetivo). Segue o
 * processo da casa (skill start-conteudo): etapas do mês por cliente, o que está pronto no Drive, o que falta agendar e o
 * que já saiu no feed real do Instagram, dia útil por dia útil, por squad. Só o conteúdo decide (a arte aparece ou não no perfil); a data do nome do arquivo e a pasta POSTADO não contam.
 * Calculado pelo servidor, sem IA. Mover arquivo de pasta sempre com prévia (organizar.py) e confirmação. O nome acompanha
 * o calendário: mudar o dia ou juntar um carrossel renomeia na hora (com desfazer); "Organizar nomes" acerta a pasta toda.
 */

type Letter = 'E' | 'C' | 'R';
interface FeedPost { code: string; url: string; format: string; date: string; approx: boolean; pinned: boolean; alt: string }
interface Piece { key: string; month: string; kind: 'raiz' | 'postado' | 'agendado'; number: number | null; format: string | null; theme: string; files: string[]; probe: string[]; missing: number[]; slides: number }
interface Crossed { piece: Piece; state: 'publicado' | 'estoque' | 'nao-conferido' | 'fora-do-alcance'; feed: FeedPost | null; distance: number | null; suggested: string | null }
interface Cell { state: 'publicado' | 'sugerido' | 'na-pasta'; letter: Letter | null; theme: string; number: number | null; file: string | null; feed: FeedPost | null; pieceKey: string | null; approx?: boolean; planned?: boolean }
interface Alert { kind: string; text: string; file?: string | null; severity: 'alta' | 'media' | 'baixa' }
interface ClientRep {
  id: string; pasta: string; name: string; handle: string | null; officeClientId: string | null; dir: string | null; monthDirs: Record<string, string | null>;
  feedReadAt: string | null; feedError: string | null; needsLogin: boolean;
  cells: Record<string, Cell[]>; pieces: Crossed[]; orphans: FeedPost[]; alerts: Alert[];
  summary: { postedInMonth: Record<Letter, number>; postedTotal: number; stock: Record<Letter, number>; stockTotal: number; emptyDays: string[]; pastEmpty: string[]; lastPost: string | null; daysSinceLast: number | null };
}
interface Report {
  period: { from: string; to: string }; today: string; missing: number; ms: number; machine: string; calendario: string;
  days: { date: string; weekend: boolean; holiday: string | null; workday: boolean }[];
  clients: ClientRep[]; squad: { id: string; nome: string }; squads: { id: string; nome: string }[];
}
interface AgendaItem { key: string; clientId: string; date: string | null; time: string | null; theme: string; files: string[]; state: 'producao' | 'pronto' | 'agendado' | 'postado' }
interface Plan { id: string; label: string; ok: boolean; output: string; skipped: string[]; count: number }

const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const weekdayOf = (d: string) => WEEK[new Date(`${d}T12:00:00Z`).getUTCDay()];
const todayStr = () => { const d = new Date(Date.now() - 3 * 3600_000); return d.toISOString().slice(0, 10); };
const lastDay = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0, 12)).toISOString().slice(0, 10); };
const nextYm = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const hideBroken = (e: { currentTarget: HTMLImageElement }) => { e.currentTarget.style.visibility = 'hidden'; };
const fmtCount = (r: Record<Letter, number>) => (['E', 'C', 'R'] as Letter[]).filter((l) => r[l]).map((l) => `${r[l]}${l}`).join(' ') || '0';
const STATE_LABEL: Record<Crossed['state'], string> = { publicado: 'No feed', estoque: 'Estoque (não está no feed)', 'nao-conferido': 'Não conferido (leia o feed)', 'fora-do-alcance': 'Antiga demais para a leitura do feed' };
const ago = (iso: string | null) => {
  if (!iso) return 'nunca';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return min < 1 ? 'agora' : min < 60 ? `há ${min} min` : min < 1440 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`;
};

let chosenMonth: string | null = null;

/** Resposta do cliente à apresentação do mês, em poucas palavras. */
function replyText(r: NonNullable<MonthRow['cliente']>) {
  const wait = r.enviados - r.aprovados - r.ajustes;
  if (wait === r.enviados) return 'aguardando';
  return [r.aprovados && `${r.aprovados} aprovado${r.aprovados > 1 ? 's' : ''}`, r.ajustes && `${r.ajustes} com ajuste`, wait && `${wait} sem resposta`].filter(Boolean).join(', ');
}

export function ConferenciaPanel({ initialTab }: { initialTab?: string } = {}) {
  const { office, notify, open, monthsRev } = useStore();
  const postsVersion = useStore((s) => s.posts.map((p) => p.updatedAt).sort().at(-1));
  const can = !!office && canWork(office.role);
  const today = todayStr();
  const [squad, setSquad] = usePersisted<string>('office.conf.squad', '');
  // o mês escolhido vale enquanto a página do Office estiver aberta (sair e voltar não volta para o mês de hoje)
  const [mes, setMesState] = useState(() => chosenMonth ?? today.slice(0, 7));
  const setMes = (m: string) => { chosenMonth = m; setMesState(m); setData(null); setUndo(null); setView(null); };
  const from = `${mes}-01`;
  const [untilDay, setUntilDay] = usePersisted<string>('office.conf.dia', '10');
  const [metaKind, setMetaKind] = usePersisted<string>('office.conf.meta', 'fim');
  const [custom, setCustom] = useState('');
  const nextDayTo = `${nextYm(mes)}-${String(Math.min(28, Math.max(1, Number(untilDay) || 10))).padStart(2, '0')}`;
  const to = metaKind === 'dia' ? nextDayTo : metaKind === 'outra' && custom >= from ? custom : lastDay(mes);
  const [monthRows, setMonthRows] = useState<MonthRow[]>([]);
  const [agenda, setAgenda] = useState<AgendaItem[]>([]);
  const [organize, setOrganize] = useState<string | null>(null);
  const [data, setData] = useState<Report | null>(null);
  const [squads, setSquads] = useState<Report['squads']>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [plan, setPlan] = useState<(Plan & { client: string }) | null>(null);
  const [drag, setDrag] = useState<{ client: string; pieceKey: string; day: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [view, setView] = useState<{ c: ClientRep; it: Cell; day: string } | null>(null);
  // última mudança que mexeu em nomes ou datas, para desfazer; e o cliente que está sendo renomeado agora
  const [undo, setUndo] = useState<{ id: string; text: string } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [ordering, setOrdering] = useState<ClientRep | null>(null);
  const [show, setShow] = useState<ClientRep | null>(null);
  const [savedTab, setTab] = usePersisted<string>('office.conf.aba', 'geral');
  const tab = savedTab === 'clientes' ? 'geral' : savedTab;
  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const asked = useRef(0);
  const load = async () => {
    if (!office) return null;
    // trocar de mês depressa: a resposta do mês anterior chega depois e não pode ficar na tela
    const turn = ++asked.current;
    setLoading(true); setErr(null);
    let r: Report | null = null;
    try { r = await api<Report>(`/api/offices/${office.id}/conferencia?squad=${encodeURIComponent(squad)}&de=${from}&ate=${to}`); if (turn !== asked.current) return null; setData(r); setSquads(r.squads); }
    catch (e) { if (turn !== asked.current) return null; setErr((e as Error).message); }
    setLoading(false);
    return r;
  };
  useEffect(() => { load(); }, [office?.id, squad, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  // etapas do mês (ensaio, feito, aprovado) e a agenda da social media (pronto, agendado com hora, marcado postado)
  useEffect(() => {
    if (!office) return;
    let off = false;
    api<{ rows: MonthRow[] }>(`/api/offices/${office.id}/mes/${mes}`).then((d) => !off && setMonthRows(d.rows)).catch(() => {});
    return () => { off = true; };
  }, [office?.id, mes, monthsRev]);
  useEffect(() => {
    if (!office) return;
    let off = false;
    Promise.all([...new Set([mes, to.slice(0, 7)])].map((m) => api<AgendaItem[]>(`/api/offices/${office.id}/agenda?mes=${m}`)))
      .then((rs) => { if (off) return; const seen = new Set<string>(); setAgenda(rs.flat().filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true)))); })
      .catch(() => {});
    return () => { off = true; };
  }, [office?.id, mes, to.slice(0, 7), postsVersion]);
  const monthRowOf = (c: ClientRep) => monthRows.find((r) => r.client.id === c.officeClientId) ?? null;
  const agendaOf = (c: ClientRep) => (c.officeClientId ? agenda.filter((i) => i.clientId === c.officeClientId) : []);

  const readFeed = async (clients: ClientRep[]) => {
    if (!office) return;
    for (const c of clients) {
      if (!c.handle) continue;
      setReading(c.name);
      try {
        const r = await api<{ posts: number; error: string | null; moved?: { files: number; pieces: string[]; error?: string } }>(`/api/offices/${office.id}/conferencia/feed`, { body: { pasta: c.pasta, de: from } });
        if (r.error) notify(`${c.name}: ${r.error}`);
        if (r.moved?.files) notify(`${c.name}: ${r.moved.pieces.length} peça${r.moved.pieces.length === 1 ? '' : 's'} já no feed foi para POSTADOS (${r.moved.pieces.join(', ')}). Dá para desfazer pelo registro de movimentações.`);
        if (r.moved?.error) notify(`${c.name}: não movi para POSTADOS (${r.moved.error})`);
      } catch (e) { notify(`${c.name}: ${(e as Error).message}`); }
    }
    setReading(null);
    load();
  };

  const simulate = async (client: ClientRep, body: Record<string, unknown>) => {
    if (!office) return;
    try { setPlan({ ...(await api<Plan>(`/api/offices/${office.id}/conferencia/plano`, { body: { pasta: client.pasta, ...body } })), client: client.name }); }
    catch (e) { notify((e as Error).message); }
  };
  const execute = async () => {
    if (!office || !plan) return;
    try { await api(`/api/offices/${office.id}/conferencia/plano/${plan.id}/executar`, { body: {} }); notify(`${plan.client}: ${plan.label} feito (${plan.count} arquivos). Registro em AGENCIA\\_SISTEMA\\REGISTRO DE MOVIMENTACOES.csv.`); setPlan(null); load(); }
    catch (e) { notify((e as Error).message); }
  };

  /** Formato da peça no registro de posts do Office. */
  const postFormat = (f: string | null) => (f === 'carrossel' ? 'carrossel' : f === 'reels' || f === 'stopmotion' ? 'reels' : f === 'story' ? 'story' : 'estatico');
  const moveItem = (piece: Piece, date: string) => ({ files: piece.files, date, format: postFormat(piece.format), theme: piece.theme });
  /** Arrastar para outro dia: a peça fica com a data escolhida; se lá havia outra sugestão (uma só), as duas trocam de dia. A ordem e o dia no nome dos arquivos acompanham. */
  const dropOn = async (c: ClientRep, day: string) => {
    const dg = drag;
    setDrag(null); setOver(null);
    if (!office || !dg || saving || dg.client !== c.id || dg.day === day) return;
    if (!c.officeClientId) { notify(`${c.name} não tem cadastro no Office: não dá para guardar a data.`); return; }
    const piece = c.pieces.find((p) => p.piece.key === dg.pieceKey)?.piece;
    if (!piece) return;
    const others = (c.cells[day] ?? []).filter((it) => it.state === 'sugerido' && it.pieceKey && it.pieceKey !== piece.key);
    const other = others.length === 1 ? c.pieces.find((p) => p.piece.key === others[0].pieceKey)?.piece ?? null : null;
    setSaving(c.id);
    try {
      const r = await api<MoveResult>(`/api/offices/${office.id}/clients/${c.officeClientId}/mes/${mes}/mover`, { body: { ate: to, itens: [moveItem(piece, day), ...(other ? [moveItem(other, dg.day)] : [])] } });
      const text = `${c.name}: ${other ? `"${piece.theme}" foi para ${br(day)} e "${other.theme}" para ${br(dg.day)}.` : `"${piece.theme}" foi para ${br(day)}.`}${renamedText(r)}`;
      notify(text);
      setUndo(r.id ? { id: r.id, text } : null);
    } catch (e) { notify((e as Error).message); }
    await load();
    setSaving(null);
  };
  const undoLast = async () => {
    if (!office || !undo) return;
    try { await api(`/api/offices/${office.id}/renomeacoes/${undo.id}/desfazer`, { body: {} }); notify('Desfeito: nomes e datas voltaram ao que eram.'); setUndo(null); setView(null); }
    catch (e) { notify((e as Error).message); }
    load();
  };
  /** "+" no post aberto: a peça escolhida entra como as últimas lâminas, e o post fica com o dia e o número dele. */
  const addToCarousel = async (v: { c: ClientRep; it: Cell; day: string }, main: Piece, extra: Piece) => {
    if (!office) return;
    const { c } = v;
    try {
      const r = await api<{ id: string | null; files: string[] }>(`/api/offices/${office.id}/clients/${c.officeClientId}/mes/${main.month}/carrossel`,
        { body: { files: [...main.files, ...extra.files], theme: carouselTheme(main.theme), principal: true, ate: to } });
      const text = `${c.name}: "${extra.theme}" entrou no carrossel "${carouselTheme(main.theme)}", agora com ${r.files.length} lâminas.`;
      notify(text);
      setUndo(r.id ? { id: r.id, text } : null);
      const fresh = (await load())?.clients.find((x) => x.id === c.id);
      const now = fresh?.pieces.find((p) => p.piece.files.includes(r.files[0]));
      setView(fresh && now ? { c: fresh, day: now.suggested ?? v.day, it: { ...v.it, letter: 'C', theme: now.piece.theme, number: now.piece.number, file: now.piece.files[0], pieceKey: now.piece.key } } : null);
    } catch (e) { notify((e as Error).message); }
  };

  const pautas = async (c: ClientRep) => {
    if (!office || !c.officeClientId) { notify('Cliente sem cadastro no Office: abra a pauta pela conversa dele.'); return; }
    const s = c.summary;
    const faltaVideo = c.alerts.some((a) => a.kind === 'sem-video');
    const text = [
      `[Pedido da Conferência de Feed, ${br(today)}] Gerar pautas para os dias vazios até ${br(data!.period.to)}.`,
      `Dias vazios (${s.emptyDays.length}): ${s.emptyDays.map(br).join(', ')}.`,
      `No ar no mês: ${fmtCount(s.postedInMonth)} · estoque pronto: ${fmtCount(s.stock)}.${faltaVideo ? ' Falta vídeo no mês: inclua Reels.' : ''}`,
      'Siga o processo padrão da skill arte-referencia: verificar a base > pesquisa > proposta de pautas > aprovação. Só proponha; não produza antes de eu aprovar.',
    ].join('\n');
    if (!window.confirm(`Abrir uma sessão nova na conversa de ${c.name} pedindo ${s.emptyDays.length} pautas?\n\n${text}`)) return;
    try {
      const w = await api<{ id: string }>(`/api/offices/${office.id}/clients/${c.officeClientId}/conversa/nova`, { body: { title: `Pautas: ${s.emptyDays.length} dias vazios`.slice(0, 60) } });
      await api(`/api/offices/${office.id}/clients/${c.officeClientId}/conversa`, { body: { workerId: w.id, text } });
      notify(`Pedido de pautas enviado para ${c.name}.`);
      open('clientes', c.officeClientId);
    } catch (e) { notify((e as Error).message); }
  };

  const copyCalendar = async () => { if (!data) return; await navigator.clipboard.writeText(data.calendario); notify('Calendário copiado: os posts do mês de cada cliente, pelo nome do arquivo e o dia. Cole no WhatsApp.'); };

  const days = data?.days.filter((d) => d.workday || data.clients.some((c) => c.cells[d.date]?.length)) ?? [];
  const current = data?.clients.find((c) => c.id === detail) ?? null;
  const withHandle = data?.clients.filter((c) => c.handle) ?? [];
  const read = data?.clients.filter((c) => c.feedReadAt) ?? [];
  const noneRead = !!data && read.length === 0;
  const allAlerts = data?.clients.flatMap((c) => c.alerts.map((a) => ({ ...a, client: c }))) ?? [];
  const highAlerts = allAlerts.filter((a) => a.severity === 'alta').length;
  const oldestRead = read.map((c) => c.feedReadAt!).sort()[0] ?? null;
  const squadIds = (data?.clients.map((c) => c.officeClientId).filter(Boolean) ?? []) as string[];
  const squadAgenda = agenda.filter((i) => squadIds.includes(i.clientId));
  const toSchedule = squadAgenda.filter((i) => i.state === 'pronto').length;
  const scheduled = squadAgenda.filter((i) => i.state === 'agendado').length;
  const monthLabel = new Date(`${mes}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const shiftMes = (n: number) => { const [y, m] = mes.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 15)); setMes(d.toISOString().slice(0, 7)); };
  const rows = useMemo(() => [...(data?.clients ?? [])].sort((a, b) => Number(!!b.feedReadAt) - Number(!!a.feedReadAt) || b.summary.emptyDays.length - a.summary.emptyDays.length), [data]);

  const orgClient = data?.clients.find((c) => c.id === organize) ?? null;
  const orgRow = orgClient ? monthRowOf(orgClient) : null;
  if (orgRow) return <MonthOrganizer row={orgRow} mes={mes} label={monthLabel} onBack={() => { setOrganize(null); load(); }} onShift={shiftMes} />;

  return (
    <div className="conf">
      <header className="conf-head">
        <p className="conf-title muted small">Do ensaio ao feed: as etapas do mês de cada cliente, o que está pronto no Drive, o que falta agendar e o que já saiu no Instagram. "No ar" vem do feed real: a arte aparece ou não no perfil.</p>
        <div className="conf-controls">
          <div className="conf-ctl">
            <span>Mês</span>
            <div className="conf-month">
              <button className="icon" onClick={() => shiftMes(-1)} aria-label="Mês anterior"><ChevronLeft size={15} /></button>
              <b className="cap">{monthLabel}</b>
              <button className="icon" onClick={() => shiftMes(1)} aria-label="Próximo mês"><ChevronRight size={15} /></button>
              {mes !== today.slice(0, 7) && <button className="small" onClick={() => setMes(today.slice(0, 7))}>Mês atual</button>}
            </div>
          </div>
          <label className="conf-ctl">
            <span>Squad</span>
            <select value={data?.squad.id ?? squad} onChange={(e) => setSquad(e.target.value)}>
              {squads.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
          </label>
          <div className="conf-ctl">
            <span>Meta: cobrir até</span>
            <div className="conf-seg" role="group" aria-label="Meta">
              <button className={metaKind === 'fim' ? 'on' : ''} onClick={() => setMetaKind('fim')}>{br(lastDay(mes))} <small>fim do mês</small></button>
              <button className={metaKind === 'dia' ? 'on' : ''} onClick={() => setMetaKind('dia')}>
                dia <input type="number" min={1} max={28} value={untilDay} onClick={(e) => e.stopPropagation()} onChange={(e) => { setUntilDay(e.target.value); setMetaKind('dia'); }} aria-label="Dia do mês seguinte" /> <small>do mês seguinte</small>
              </button>
              <label className={`conf-seg-date ${metaKind === 'outra' ? 'on' : ''}`}>outra <input type="date" value={to} min={from} onChange={(e) => { if (e.target.value) { setCustom(e.target.value); setMetaKind('outra'); } }} aria-label="Outra data" /></label>
            </div>
          </div>
        </div>
      </header>

      {err && <div className="conf-error" role="alert"><AlertTriangle size={14} /> {err} <button className="small" onClick={load}>Tentar de novo</button></div>}
      {!data && !err && <div className="conf-skeleton" aria-busy="true"><div /><div /><div /></div>}

      {data && <>
        <section className="conf-answer">
          <div>
            {noneRead
              ? <h2>Leia o Instagram para saber o que falta até {br(data.period.to)}</h2>
              : <h2>{data.missing ? <>Faltam <b className="conf-num-bad">{data.missing} post{data.missing === 1 ? '' : 's'}</b> para cobrir até {br(data.period.to)}</> : <>Tudo coberto até {br(data.period.to)}</>}{read.length < data.clients.length && <span className="conf-partial"> nos {read.length} cliente{read.length === 1 ? '' : 's'} já lido{read.length === 1 ? '' : 's'}</span>}</h2>}
            <p className="muted small">
              {data.clients.length} clientes · hoje {br(data.today)} · {noneRead ? 'feed ainda não lido' : `feed lido ${ago(oldestRead)} em ${read.length} de ${data.clients.length}`}
              {withHandle.length < data.clients.length && <> · {data.clients.length - withHandle.length} sem @ do Instagram</>}
              {' · '}{toSchedule} para agendar · {scheduled} agendado{scheduled === 1 ? '' : 's'}
            </p>
          </div>
          <div className="conf-answer-actions">
            {can && <button className="primary" disabled={!!reading || !withHandle.length} onClick={() => readFeed(withHandle)}>
              {reading ? <><RefreshCw size={14} className="spin" /> Lendo {reading}…</> : <><Instagram size={14} /> {noneRead ? 'Ler o Instagram' : 'Ler o Instagram de novo'}</>}
            </button>}
            <button onClick={copyCalendar} title="Copia, para o WhatsApp, os posts do mês de todos os clientes do squad: nome do arquivo e o dia que está no nome, em ordem"><ClipboardCopy size={14} /> Copiar calendário</button>
            <button className="icon" disabled={loading} onClick={load} title="Ler as pastas do Drive de novo" aria-label="Ler o Drive de novo"><RefreshCw size={14} className={loading ? 'spin' : ''} /></button>
          </div>
        </section>

        <>
          <nav className="conf-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'geral'} className={tab === 'geral' ? 'on' : ''} onClick={() => setTab('geral')}>Visão geral</button>
            <button role="tab" aria-selected={tab === 'calendario'} className={tab === 'calendario' ? 'on' : ''} onClick={() => setTab('calendario')}>Calendário</button>
            <button role="tab" aria-selected={tab === 'postar'} className={tab === 'postar' ? 'on' : ''} onClick={() => setTab('postar')}>Para postar <span className="conf-count">{toSchedule}</span></button>
            <button role="tab" aria-selected={tab === 'alertas'} className={tab === 'alertas' ? 'on' : ''} onClick={() => setTab('alertas')}>Alertas <span className={`conf-count ${highAlerts ? 'bad' : ''}`}>{allAlerts.length}</span></button>
          </nav>

          {(undo || saving) && (
            <div className="conf-undo" role="status">
              <span>{saving ? 'Salvando o dia e acertando os nomes dos arquivos…' : undo!.text}</span>
              {undo && !saving && <><button className="small" onClick={undoLast}><RotateCcw size={13} /> Desfazer</button><button className="icon" onClick={() => setUndo(null)} aria-label="Dispensar"><X size={14} /></button></>}
            </div>
          )}

          {tab === 'geral' && <>
            {noneRead && (
          <section className="conf-onboard">
            <ol>
              <li><b>Ler o Instagram.</b> O Chrome deste computador ({data.machine}) abre o perfil público de cada cliente, um por vez, e volta sozinho. Leva uns 15 s por cliente.</li>
              <li><b>Se o Instagram pedir login</b>, entre uma vez com a conta da agência na janela que abriu e clique de novo em "Ler o Instagram".</li>
              <li><b>Pronto:</b> aqui aparecem os dias vazios de cada cliente, o estoque e os alertas.</li>
            </ol>
            {withHandle.length < data.clients.length && <p className="small">Sem @ cadastrado: {data.clients.filter((c) => !c.handle).map((c) => <button key={c.id} className="link" onClick={() => setDetail(c.id)}>{c.name}</button>)}. Clique para preencher.</p>}
          </section>
            )}
            <div className="conf-table-wrap">
            <table className="conf-sum">
              <thead><tr>
                <th>Cliente</th>
                {MONTH_STEPS.filter((st) => st !== 'programado').map((st) => <th key={st}>{st === 'ensaio' ? 'Ensaio' : st === 'feito' ? 'Produção' : 'Aprovação'}</th>)}
                <th>Cliente respondeu</th>
                <th className="num">Para agendar</th><th className="num">Agendados</th><th className="num">No ar</th><th className="num">Dias vazios</th><th>Alertas</th>
              </tr></thead>
              <tbody>
                {rows.map((c) => {
                  const s = c.summary;
                  const ok = !!c.feedReadAt;
                  const mr = monthRowOf(c);
                  const ag = agendaOf(c);
                  const marked = ag.filter((i) => i.state === 'postado').length;
                  const high = c.alerts.filter((a) => a.severity === 'alta').length;
                  return (
                    <tr key={c.id} onClick={() => setDetail(c.id)}>
                      <td><b>{c.name}</b> {c.handle ? <span className="muted small">@{c.handle}</span> : <span className="conf-tag">sem @</span>}</td>
                      {MONTH_STEPS.filter((st) => st !== 'programado').map((st) => (
                        <td key={st}>{mr ? <StepPill r={mr} step={st} mes={mes} can={can} notify={notify} /> : <span className="muted small" title="Cliente sem cadastro no Office">–</span>}</td>
                      ))}
                      <td>{mr?.cliente ? <button className="link small" title="Abre a apresentação com as respostas" onClick={(e) => { e.stopPropagation(); setShow(c); }}>{replyText(mr.cliente)}</button> : <span className="muted" title="Apresentação deste mês ainda não enviada">–</span>}</td>
                      <td className="num">{ag.filter((i) => i.state === 'pronto').length || <span className="muted">0</span>}</td>
                      <td className="num">{ag.filter((i) => i.state === 'agendado').length || <span className="muted">0</span>}</td>
                      <td className="num">{ok ? <>{s.postedTotal} <span className="muted small">{fmtCount(s.postedInMonth)}</span></> : marked ? <span title="Marcados à mão; leia o feed para conferir">{marked} <span className="muted small">marcados</span></span> : <span className="muted">não lido</span>}</td>
                      <td className="num">{ok ? (s.emptyDays.length ? <b className="conf-num-bad">{s.emptyDays.length}</b> : <span className="conf-num-ok"><Check size={13} /> 0</span>) : <span className="muted">–</span>}</td>
                      <td>{high > 0 && <span className="conf-tag bad"><AlertTriangle size={11} /> {high}</span>} <span className="muted small">{c.alerts.length || ''}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            <p className="muted small">Clique na etapa para avançar (pendente → em andamento → ok → não se aplica); o número embaixo vem da pasta do mês. Clique no cliente para ver as peças, ordenar a pasta e as ações.</p>
          </>}

          {tab === 'calendario' && <>
            <div className="conf-legend small" aria-label="Legenda">
              <span><i className="sw st-publicado" /> Já saiu no Instagram</span>
              <span><i className="sw st-agendado" /> Agendado (com hora)</span>
              <span><i className="sw st-sugerido" /> Pronto no Drive, encaixado aqui como sugestão (*)</span>
              <span><i className="sw st-na-pasta" /> Na pasta com este dia; o feed lido não confirma que saiu</span>
              <span><i className="sw st-vazio" /> Dia útil vazio: falta post</span>
              <span><i className="sw st-perdido" /> Passou sem post</span>
              <span className="muted">Clique num post para ver. Arraste um laranja para outro dia; se lá houver outro laranja, os dois trocam. Com * = sugestão automática; sem * = data escolhida. A ordem e o dia no nome do arquivo acompanham; o botão Organizar nomes acerta a pasta inteira.</span>
            </div>
            <div className="conf-grid-wrap">
              <table className="conf-grid" style={{ minWidth: 116 + data.clients.length * 152 }}>
                <thead><tr><th className="conf-day">Dia</th>{data.clients.map((c) => <th key={c.id} onClick={() => setDetail(c.id)} title="Abrir o cliente">{c.name}{!c.feedReadAt && <span className="conf-tag">não lido</span>}
                  {can && c.officeClientId && c.monthDirs[mes] && <button className="small conf-order" onClick={(e) => { e.stopPropagation(); setOrdering(c); }} title="Renomeia os arquivos da pasta do mês na ordem deste calendário (mostra a prévia antes)"><Wand2 size={12} /> Organizar nomes</button>}
                  {c.officeClientId && c.monthDirs[mes] && <button className="small conf-order" onClick={(e) => { e.stopPropagation(); setShow(c); }} title="Abre o rascunho do que o cliente vai receber, montado agora com os arquivos da pasta do mês"><ExternalLink size={12} /> Apresentação</button>}</th>)}</tr></thead>
                <tbody>
                  {days.map((d) => (
                    <tr key={d.date} className={`${d.weekend ? 'conf-weekend' : ''} ${d.date === data.today ? 'conf-today' : ''}`}>
                      <td className="conf-day">{br(d.date)} <span className="muted">{weekdayOf(d.date)}</span>{d.date === data.today && <span className="conf-tag">hoje</span>}{d.holiday && <span className="conf-holiday">{d.holiday}</span>}</td>
                      {data.clients.map((c) => {
                        const ag = agendaOf(c);
                        const agFiles = new Set(ag.filter((i) => i.state === 'agendado').flatMap((i) => i.files));
                        const items = (c.cells[d.date] ?? []).filter((it) => !(it.state === 'sugerido' && it.file && agFiles.has(it.file)));
                        const dayAg = ag.filter((i) => i.state === 'agendado' && i.date === d.date);
                        const future = d.date >= data.today && d.date >= data.period.from;
                        const empty = !items.length && !dayAg.length && d.workday && !!c.feedReadAt;
                        const cls = empty ? (future ? 'st-vazio' : 'st-perdido') : '';
                        return (
                          <td key={c.id} className={`conf-cell ${cls} ${over === `${c.id}|${d.date}` ? 'conf-drop' : ''}`}
                            onDragOver={(e) => { if (drag?.client === c.id && future && d.date !== drag.day) { e.preventDefault(); if (over !== `${c.id}|${d.date}`) setOver(`${c.id}|${d.date}`); } }}
                            onDragLeave={() => over === `${c.id}|${d.date}` && setOver(null)}
                            onDrop={(e) => { e.preventDefault(); dropOn(c, d.date); }}>
                            {items.map((it, i) => (
                              <div key={i} role="button" tabIndex={0} className={`conf-item st-${it.state} ${it.planned ? 'planned' : ''} ${drag?.pieceKey === it.pieceKey && drag?.client === c.id ? 'dragging' : ''}`}
                                draggable={it.state === 'sugerido' && can && !!it.pieceKey && !saving}
                                onDragStart={(e) => { if (!it.pieceKey) return; e.dataTransfer.effectAllowed = 'move'; setDrag({ client: c.id, pieceKey: it.pieceKey, day: d.date }); }}
                                onDragEnd={() => { setDrag(null); setOver(null); }}
                                onClick={() => setView({ c, it, day: d.date })} onKeyDown={(e) => { if (e.key === 'Enter') setView({ c, it, day: d.date }); }}
                                title={`${it.theme}${it.approx ? ' (data aproximada)' : ''}. Clique para ver${it.state === 'sugerido' && can ? '; arraste para outro dia' : ''}.`}>
                                {it.feed ? <img src={`/api/offices/${office!.id}/conferencia/thumb/${it.feed.code}`} alt="" loading="lazy" onError={hideBroken} />
                                  : it.file ? <img src={`/api/offices/${office!.id}/thumb?w=96&path=${encodeURIComponent(it.file)}`} alt="" loading="lazy" onError={hideBroken} /> : <span className="conf-noimg" />}
                                <span className="conf-letter" title={it.letter === 'E' ? 'Estático' : it.letter === 'C' ? 'Carrossel' : it.letter === 'R' ? 'Reels' : ''}>{it.letter ?? '?'}</span>
                                <span className="conf-theme">{it.state === 'sugerido' && !it.planned ? '* ' : ''}{it.theme}</span>
                              </div>
                            ))}
                            {dayAg.map((it) => (
                              <div key={it.key} className="conf-item st-agendado" title={`Agendado: ${it.theme}${it.time ? ` às ${it.time}` : ''}`}>
                                {it.files[0] ? <img src={`/api/offices/${office!.id}/thumb?w=96&path=${encodeURIComponent(it.files[0])}`} alt="" loading="lazy" onError={hideBroken} /> : <span className="conf-noimg" />}
                                <Clock size={12} className="conf-letter" aria-label="agendado" />
                                <span className="conf-theme">{it.time ? `${it.time} ` : ''}{it.theme}</span>
                              </div>
                            ))}
                            {empty && future && <span className="conf-empty">vazio</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>}

          {tab === 'postar' && <PostsPanel embedded month={mes} clientIds={squadIds} />}

          {tab === 'alertas' && (
            <div className="conf-alert-list">
              {data.clients.filter((c) => c.alerts.length).map((c) => (
                <section key={c.id}>
                  <h5><button className="link" onClick={() => setDetail(c.id)}>{c.name}</button></h5>
                  <ul className="conf-alerts">{c.alerts.map((a, i) => <li key={i} className={`sev-${a.severity}`}>{a.severity === 'alta' && <AlertTriangle size={12} />} {a.text}</li>)}</ul>
                </section>
              ))}
              {!allAlerts.length && <p className="muted">Nenhum alerta.</p>}
            </div>
          )}
        </>
      </>}

      {current && data && <ClientDetail c={current} officeId={office!.id} can={can} reading={reading} today={data.today} mes={mes} monthRow={monthRowOf(current)}
        onOrganize={() => { setOrganize(current.id); setDetail(null); }} onOrder={() => { setOrdering(current); setDetail(null); }}
        onClose={() => setDetail(null)} onRead={() => readFeed([current])} onSimulate={(b) => simulate(current, b)} onPautas={() => pautas(current)}
        onSaved={load} notify={notify} />}

      {view && office && <PostView officeId={office.id} view={view} canAdd={can && !!view.c.officeClientId} onAdd={(main, extra) => addToCarousel(view, main, extra)} onUndo={undo ? undoLast : null} onClose={() => setView(null)}
        onNextMonth={can ? (main) => { setView(null); simulate(view.c, { tipo: 'proximo-mes', files: main.files, mes }); } : null} />}
      {ordering?.officeClientId && office && <OrderNamesDialog officeId={office.id} clientId={ordering.officeClientId} clientName={ordering.name} mes={mes} until={to} onClose={() => setOrdering(null)}
        onDone={(id, text) => { setOrdering(null); setUndo(id ? { id, text } : null); notify(text); load(); }} />}

      {show?.officeClientId && <PresentationDialog clientId={show.officeClientId} name={show.name} mes={mes} monthLabel={monthLabel} onClose={() => { setShow(null); load(); }} />}

      {plan && (
        <div className="conf-modal" onClick={() => setPlan(null)}>
          <div className="conf-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="row between"><h4>{plan.client}: {plan.label}</h4><button className="icon" onClick={() => setPlan(null)} aria-label="Fechar"><X size={16} /></button></div>
            <p className="small muted">Prévia: nada foi movido ainda. Ao confirmar, fica no registro de movimentações e dá para desfazer. Nada é apagado.</p>
            <pre className="conf-pre">{plan.output}</pre>
            {plan.skipped.length > 0 && <><p className="small"><b>Ficam onde estão:</b></p><pre className="conf-pre">{plan.skipped.join('\n')}</pre></>}
            <div className="conf-dialog-actions">
              <button onClick={() => setPlan(null)}>Cancelar</button>
              <button className="primary" disabled={!plan.ok} onClick={execute}>Mover {plan.count} arquivo{plan.count === 1 ? '' : 's'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const VIDEO = /\.(mp4|mov|webm|m4v)$/i;
const folderOf = (f: string) => f.replace(/[\\/][^\\/]+$/, '').toLowerCase();
const onlyImages = (p: Piece) => p.files.every((f) => !VIDEO.test(f));
/** Visualização do post: as lâminas e o vídeo do Drive, ou a miniatura do feed com o link do Instagram. O cartão "+" à direita junta outra peça do mês. */
function PostView({ officeId, view, canAdd, onAdd, onUndo, onClose, onNextMonth }: { officeId: string; view: { c: ClientRep; it: Cell; day: string }; canAdd: boolean; onAdd: (main: Piece, extra: Piece) => Promise<void>; onUndo: (() => void) | null; onClose: () => void; onNextMonth: ((main: Piece) => void) | null }) {
  const { c, it, day } = view;
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } }; window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true); }, [onClose]);
  const piece = it.pieceKey ? c.pieces.find((p) => p.piece.key === it.pieceKey) ?? null : null;
  const files = piece ? [...piece.piece.files].sort((a, b) => Number(VIDEO.test(b)) - Number(VIDEO.test(a)) || a.localeCompare(b, 'pt-BR', { numeric: true })) : [];
  const main = piece?.piece ?? null;
  const addable = canAdd && !!main && piece!.state !== 'publicado' && main.kind === 'raiz' && onlyImages(main);
  // ainda não saiu e está na raiz do mês: pode ir para o mês seguinte (prévia antes de mover)
  const postpone = !!onNextMonth && !!main && piece!.state !== 'publicado' && main.kind === 'raiz';
  const options = addable ? c.pieces.filter((p) => p.piece.key !== main!.key && p.state !== 'publicado' && p.piece.kind === 'raiz' && onlyImages(p.piece) && folderOf(p.piece.files[0]) === folderOf(main!.files[0]))
    .sort((a, b) => (a.suggested ?? '9').localeCompare(b.suggested ?? '9') || (a.piece.number ?? 999) - (b.piece.number ?? 999)) : [];
  const add = async (extra: Piece) => { if (!main || adding) return; setAdding(extra.key); await onAdd(main, extra); setAdding(null); setPicking(false); };
  const stateText = it.state === 'publicado' ? `Saiu no Instagram em ${br(it.feed?.date ?? day)}${it.approx ? ' (data aproximada)' : ''}` : it.state === 'na-pasta' ? `Na pasta do mês com o dia ${br(day)}; o feed lido não confirma que saiu` : it.planned ? `Pronto no Drive, data escolhida: ${br(day)}` : `Pronto no Drive, sugerido para ${br(day)}`;
  return (
    <div className="conf-modal conf-view-back" onClick={onClose}>
      <div className="conf-view" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={it.theme}>
        <div className="row between">
          <div>
            <h4>{c.name} · {it.number != null ? `${String(it.number).padStart(2, '0')} ` : ''}{it.theme}</h4>
            <p className="muted small">{stateText}{piece ? ` · ${piece.piece.files.length} arquivo${piece.piece.files.length === 1 ? '' : 's'}` : ''}</p>
          </div>
          <div className="row" style={{ gap: 6 }}>
            {onUndo && <button className="small" onClick={onUndo}><RotateCcw size={13} /> Desfazer</button>}
            {postpone && <button className="small" onClick={() => onNextMonth!(main!)} title="Leva a peça para a pasta do mês seguinte, no 1º dia útil livre de lá. Mostra a prévia antes de mover."><CalendarArrowUp size={13} /> Próximo mês</button>}
            {it.feed && <button className="small" onClick={() => window.open(it.feed!.url, '_blank', 'noopener')}><Instagram size={13} /> Abrir no Instagram</button>}
            {piece && desktop && <button className="small" onClick={() => desktop!.showInFolder(piece.piece.files[0])}><FolderOpen size={13} /> Mostrar na pasta</button>}
            <button className="icon" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
          </div>
        </div>
        <div className={`conf-view-row ${picking ? 'picking' : ''}`}>
        <div className="conf-view-strip">
          {files.length ? files.map((f) => VIDEO.test(f)
            ? <video key={f} src={mediaUrl(officeId, f)} controls preload="metadata" />
            : <img key={f} src={`/api/offices/${officeId}/thumb?w=1080&path=${encodeURIComponent(f)}`} alt="" onError={hideBroken} />)
            : it.feed ? <img src={`/api/offices/${officeId}/conferencia/thumb/${it.feed.code}`} alt="" onError={hideBroken} />
            : <p className="muted">Sem imagem.</p>}
        </div>
          {addable && <button className="conf-add" aria-expanded={picking} onClick={() => setPicking(!picking)} title={files.length > 1 ? 'Adicionar outra lâmina a este carrossel' : 'Transformar em carrossel com outra peça do mês'}>
            <Plus size={26} /><span>{files.length > 1 ? 'Adicionar lâmina' : 'Virar carrossel'}</span>
          </button>}
        </div>
        {picking && (
          <section className="conf-pick" aria-label="Peças do mês para juntar">
            <p className="small"><b>Escolha a peça que entra no fim do carrossel.</b> <span className="muted">Os arquivos são renomeados na hora, e ela sai do dia em que estava. Dá para desfazer.</span></p>
            {!options.length && <p className="muted small">Não há outra peça de imagem disponível nesta pasta do mês.</p>}
            <div className="conf-pick-grid">
              {options.map((o) => (
                <button key={o.piece.key} disabled={!!adding} onClick={() => add(o.piece)} title={o.piece.theme}>
                  <img src={`/api/offices/${officeId}/thumb?w=240&path=${encodeURIComponent(o.piece.probe[0] ?? o.piece.files[0])}`} alt="" loading="lazy" onError={hideBroken} />
                  <span className="conf-theme">{adding === o.piece.key ? 'Juntando…' : `${o.piece.number != null ? `${String(o.piece.number).padStart(2, '0')} ` : ''}${o.piece.theme}`}</span>
                  <small className="muted">{[o.suggested ? br(o.suggested) : 'sem dia', o.piece.files.length > 1 ? `${o.piece.files.length} lâminas` : ''].filter(Boolean).join(' · ')}</small>
                </button>
              ))}
            </div>
          </section>
        )}
        {files.length > 1 && <p className="muted small">{files.length} arquivos: role para o lado para ver todos.</p>}
      </div>
    </div>
  );
}

function PathLink({ p }: { p: string }) {
  return (
    <a className="conf-path" href="#" title="Clique abre; Ctrl+clique mostra na pasta"
      onClick={(e) => { e.preventDefault(); if (!desktop) return; if (e.ctrlKey) desktop.showInFolder(p); else desktop.openPath(p); }}>{p}</a>
  );
}

function ClientDetail({ c, officeId, can, reading, today, mes, monthRow, onOrganize, onOrder, onClose, onRead, onSimulate, onPautas, onSaved, notify }: {
  c: ClientRep; officeId: string; can: boolean; reading: string | null; today: string; mes: string; monthRow: MonthRow | null; onOrganize: () => void; onOrder: () => void;
  onClose: () => void; onRead: () => void; onSimulate: (b: Record<string, unknown>) => void; onPautas: () => void; onSaved: () => void; notify: (t: string) => void;
}) {
  const [handle, setHandle] = useState(c.handle ?? '');
  useEffect(() => setHandle(c.handle ?? ''), [c.handle]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } }; window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true); }, [onClose]);
  const saveHandle = async () => {
    try { await api(`/api/offices/${officeId}/conferencia/instagram`, { method: 'PUT', body: { pasta: c.pasta, instagram: handle } }); notify('Arroba salva no squads.json.'); onSaved(); }
    catch (e) { notify((e as Error).message); }
  };
  const order: Crossed['state'][] = ['estoque', 'nao-conferido', 'fora-do-alcance', 'publicado'];
  const pieces = useMemo(() => [...c.pieces].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || (a.piece.number ?? 999) - (b.piece.number ?? 999)), [c.pieces]);
  return (
    <div className="conf-drawer-back" onClick={onClose}>
      <aside className="conf-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Detalhe de ${c.name}`}>
        <div className="row between">
          <h4>{c.name}</h4>
          <button className="icon" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </div>
        <div className="row conf-actions">
          <label className="conf-field">@ <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="perfil do Instagram" disabled={!can} /></label>
          {can && handle !== (c.handle ?? '') && <button className="small" onClick={saveHandle}><Check size={13} /> Salvar</button>}
          {can && c.handle && <button className="small" disabled={!!reading} onClick={onRead}><RefreshCw size={13} /> {reading === c.name ? 'Lendo…' : 'Ler feed de novo'}</button>}
          <span className="muted small">feed lido {ago(c.feedReadAt)}</span>
          <div className="grow" />
          {can && <button className="small" disabled={!c.feedReadAt || mes > today.slice(0, 7)} title={mes > today.slice(0, 7) ? 'Este mês ainda não começou' : c.feedReadAt ? '' : 'Leia o feed antes'} onClick={() => onSimulate({ tipo: 'virada', mes })}><ArrowRightLeft size={13} /> Virada do mês</button>}
          {can && c.summary.emptyDays.length > 0 && <button className="small" onClick={onPautas}><ListTodo size={13} /> Gerar pautas para os vazios</button>}
        </div>
        {c.feedError && <div className="conf-error"><AlertTriangle size={14} /> {c.feedError}</div>}
        {c.dir && <p className="small">Pasta: <PathLink p={c.dir} /></p>}

        {monthRow && <>
          <h5>Etapas do mês</h5>
          <div className="conf-steps">
            {MONTH_STEPS.map((st) => <div key={st}><span className="muted small">{MONTH_STEP_LABEL[st]}</span><StepPill r={monthRow} step={st} mes={mes} can={can} notify={notify} /></div>)}
          </div>
          {can && <div className="row" style={{ gap: 6 }}>
            <button className="small" onClick={onOrganize}><ListOrdered size={13} /> Ordenar a pasta do mês (arrastar para os dias)</button>
            <button className="small" onClick={onOrder}><Wand2 size={13} /> Organizar nomes</button>
          </div>}
        </>}

        {c.alerts.length > 0 && <>
          <h5>Alertas ({c.alerts.length})</h5>
          <ul className="conf-alerts">{c.alerts.map((a, i) => <li key={i} className={`sev-${a.severity}`}>{a.text}{a.file && <> <PathLink p={a.file} /></>}</li>)}</ul>
        </>}

        <h5>Peças ({pieces.length})</h5>
        <div className="conf-pieces">
          {pieces.map((x) => (
            <div key={x.piece.key} className={`conf-piece ps-${x.state}`}>
              <img src={`/api/offices/${officeId}/thumb?w=160&path=${encodeURIComponent(x.piece.probe[0] ?? x.piece.files[0])}`} alt="" loading="lazy" onError={hideBroken} />
              <div className="conf-piece-body">
                <div><b>{x.piece.number != null ? `${String(x.piece.number).padStart(2, '0')} ` : ''}{x.piece.theme}</b> <span className="muted small">{x.piece.format} · {x.piece.files.length} arquivo{x.piece.files.length === 1 ? '' : 's'} · pasta {x.piece.kind}</span></div>
                <div className="small">{STATE_LABEL[x.state]}{x.feed && <> · no feed em {br(x.feed.date)}{x.feed.approx ? ' (aprox.)' : ''} <a href={x.feed.url} target="_blank" rel="noreferrer"><ExternalLink size={11} /></a></>}{x.suggested && <> · sugestão: {br(x.suggested)}</>}</div>
                <div className="small"><PathLink p={x.piece.files[0]} /></div>
                {can && <div className="row" style={{ gap: 6, marginTop: 4 }}>
                  {x.state === 'publicado' && x.piece.kind === 'raiz' && <button className="small" onClick={() => onSimulate({ tipo: 'postado', files: x.piece.files })}><FolderOpen size={12} /> Mover para POSTADOS</button>}
                  {x.state === 'estoque' && x.piece.kind === 'raiz' && <button className="small ghost" title="Só se você confirmou que saiu e a leitura não achou" onClick={() => onSimulate({ tipo: 'postado', files: x.piece.files })}>Marcar como postado</button>}
                </div>}
              </div>
            </div>
          ))}
        </div>

        {c.orphans.length > 0 && <>
          <h5>No feed e fora do Drive ({c.orphans.length})</h5>
          <div className="conf-pieces">
            {c.orphans.map((o) => (
              <div key={o.code} className="conf-piece">
                <img src={`/api/offices/${officeId}/conferencia/thumb/${o.code}`} alt="" loading="lazy" onError={hideBroken} />
                <div className="conf-piece-body"><div>{br(o.date)}{o.approx ? ' (aprox.)' : ''} · {o.format}</div><a className="small" href={o.url} target="_blank" rel="noreferrer">{o.url}</a></div>
              </div>
            ))}
          </div>
        </>}
      </aside>
    </div>
  );
}
