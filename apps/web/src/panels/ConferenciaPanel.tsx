import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, Check, ChevronLeft, ChevronRight, ClipboardCopy, Clock, ExternalLink, FolderOpen, Instagram, ListOrdered, ListTodo, RefreshCw, X } from 'lucide-react';
import { MONTH_STEPS, MONTH_STEP_LABEL, canWork, type MonthRow } from '@office/shared';
import { MonthOrganizer, StepPill } from './MonthPanel';
import { PostsPanel } from './PostsPanel';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { usePersisted } from '../lib/persisted';
import { desktop } from '../lib/desktop';

/**
 * Conteúdo do mês (antes: Gestão do mês, Posts e Conferência de feed, três páginas com o mesmo objetivo). Segue o
 * processo da casa (skill start-conteudo): etapas do mês por cliente, o que está pronto no Drive, o que falta agendar e o
 * que já saiu no feed real do Instagram, dia útil por dia útil, por squad. Só o conteúdo decide (a arte aparece ou não no perfil); a data do nome do arquivo e a pasta POSTADO não contam.
 * Calculado pelo servidor, sem IA. Mover arquivo sempre com prévia (organizar.py) e confirmação.
 */

type Letter = 'E' | 'C' | 'R';
interface FeedPost { code: string; url: string; format: string; date: string; approx: boolean; pinned: boolean; alt: string }
interface Piece { key: string; month: string; kind: 'raiz' | 'postado' | 'agendado'; number: number | null; format: string | null; theme: string; files: string[]; probe: string[]; missing: number[]; slides: number }
interface Crossed { piece: Piece; state: 'publicado' | 'estoque' | 'nao-conferido' | 'fora-do-alcance'; feed: FeedPost | null; distance: number | null; suggested: string | null }
interface Cell { state: 'publicado' | 'sugerido'; letter: Letter | null; theme: string; number: number | null; file: string | null; feed: FeedPost | null; pieceKey: string | null; approx?: boolean }
interface Alert { kind: string; text: string; file?: string | null; severity: 'alta' | 'media' | 'baixa' }
interface ClientRep {
  id: string; pasta: string; name: string; handle: string | null; officeClientId: string | null; dir: string | null; monthDirs: Record<string, string | null>;
  feedReadAt: string | null; feedError: string | null; needsLogin: boolean;
  cells: Record<string, Cell[]>; pieces: Crossed[]; orphans: FeedPost[]; alerts: Alert[];
  summary: { postedInMonth: Record<Letter, number>; postedTotal: number; stock: Record<Letter, number>; stockTotal: number; emptyDays: string[]; pastEmpty: string[]; lastPost: string | null; daysSinceLast: number | null };
}
interface Report {
  period: { from: string; to: string }; today: string; missing: number; ms: number; machine: string; whatsapp: string;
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

export function ConferenciaPanel({ initialTab }: { initialTab?: string } = {}) {
  const { office, notify, open, monthsRev } = useStore();
  const postsVersion = useStore((s) => s.posts.map((p) => p.updatedAt).sort().at(-1));
  const can = !!office && canWork(office.role);
  const today = todayStr();
  const [squad, setSquad] = usePersisted<string>('office.conf.squad', '');
  const [mes, setMes] = useState(today.slice(0, 7));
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
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [plan, setPlan] = useState<(Plan & { client: string }) | null>(null);
  const [drag, setDrag] = useState<{ client: string; pieceKey: string } | null>(null);
  const [fit, setFit] = useState<{ client: ClientRep; piece: Piece; day: string; n: number } | null>(null);
  const [savedTab, setTab] = usePersisted<string>('office.conf.aba', 'geral');
  const tab = savedTab === 'clientes' ? 'geral' : savedTab;
  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = async () => {
    if (!office) return;
    setLoading(true); setErr(null);
    try { setData(await api<Report>(`/api/offices/${office.id}/conferencia?squad=${encodeURIComponent(squad)}&de=${from}&ate=${to}`)); }
    catch (e) { setErr((e as Error).message); }
    setLoading(false);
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

  /** NN da ordem: quantos dias com post o mês do cliente tem até esse dia (incluindo ele). */
  const orderFor = (c: ClientRep, day: string) => {
    const month = day.slice(0, 7);
    const used = Object.keys(c.cells).filter((d) => d.startsWith(month) && d < day && c.cells[d].length).length;
    return used + 1;
  };
  const dropOn = (c: ClientRep, day: string) => {
    if (!drag || drag.client !== c.id) return;
    const piece = c.pieces.find((p) => p.piece.key === drag.pieceKey)?.piece;
    setDrag(null);
    if (!piece) return;
    setFit({ client: c, piece, day, n: orderFor(c, day) });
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

  const copyWhats = async () => { if (!data) return; await navigator.clipboard.writeText(data.whatsapp); notify('Resumo copiado. Cole no grupo do squad.'); };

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
            </div>
          </div>
          <label className="conf-ctl">
            <span>Squad</span>
            <select value={data?.squad.id ?? squad} onChange={(e) => setSquad(e.target.value)}>
              {(data?.squads ?? []).map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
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
            <button disabled={noneRead} onClick={copyWhats} title={noneRead ? 'Leia o Instagram antes' : 'Copia o resumo no formato do grupo do squad'}><ClipboardCopy size={14} /> Copiar resumo</button>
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
              <span><i className="sw st-vazio" /> Dia útil vazio: falta post</span>
              <span><i className="sw st-perdido" /> Passou sem post</span>
              <span className="muted">Arraste um item laranja para um dia vazio para fixar a ordem (com prévia).</span>
            </div>
            <div className="conf-grid-wrap">
              <table className="conf-grid">
                <thead><tr><th className="conf-day">Dia</th>{data.clients.map((c) => <th key={c.id} onClick={() => setDetail(c.id)} title="Abrir o cliente">{c.name}{!c.feedReadAt && <span className="conf-tag">não lido</span>}</th>)}</tr></thead>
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
                          <td key={c.id} className={`conf-cell ${cls}`} onDragOver={(e) => { if (drag?.client === c.id && empty && future) e.preventDefault(); }} onDrop={() => dropOn(c, d.date)}>
                            {items.map((it, i) => (
                              <div key={i} className={`conf-item st-${it.state}`} draggable={it.state === 'sugerido' && can} onDragStart={() => it.pieceKey && setDrag({ client: c.id, pieceKey: it.pieceKey })}
                                title={`${it.theme}${it.approx ? ' (data aproximada)' : ''}`}>
                                {it.feed ? <img src={`/api/offices/${office!.id}/conferencia/thumb/${it.feed.code}`} alt="" loading="lazy" onError={hideBroken} />
                                  : it.file ? <img src={`/api/offices/${office!.id}/thumb?w=96&path=${encodeURIComponent(it.file)}`} alt="" loading="lazy" onError={hideBroken} /> : <span className="conf-noimg" />}
                                <span className="conf-letter" title={it.letter === 'E' ? 'Estático' : it.letter === 'C' ? 'Carrossel' : it.letter === 'R' ? 'Reels' : ''}>{it.letter ?? '?'}</span>
                                <span className="conf-theme">{it.state === 'sugerido' ? '* ' : ''}{it.theme}</span>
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
        onOrganize={() => { setOrganize(current.id); setDetail(null); }}
        onClose={() => setDetail(null)} onRead={() => readFeed([current])} onSimulate={(b) => simulate(current, b)} onPautas={() => pautas(current)}
        onSaved={load} notify={notify} />}

      {fit && (
        <div className="conf-modal" onClick={() => setFit(null)}>
          <div className="conf-dialog" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h4>Encaixar em {br(fit.day)}</h4>
            <p className="small">{fit.client.name}: <b>{fit.piece.theme}</b>. Os arquivos ganham o número da ordem de postagem no nome.</p>
            <label className="conf-ctl">Número (NN) <input type="number" min={1} max={999} value={fit.n} onChange={(e) => setFit({ ...fit, n: Number(e.target.value) })} style={{ width: 70 }} /></label>
            <div className="conf-dialog-actions">
              <button onClick={() => setFit(null)}>Cancelar</button>
              <button className="primary" disabled={!Number.isInteger(fit.n) || fit.n < 1} onClick={() => { simulate(fit.client, { tipo: 'encaixar', files: fit.piece.files, number: fit.n }); setFit(null); }}>Ver prévia</button>
            </div>
          </div>
        </div>
      )}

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

function PathLink({ p }: { p: string }) {
  return (
    <a className="conf-path" href="#" title="Clique abre; Ctrl+clique mostra na pasta"
      onClick={(e) => { e.preventDefault(); if (!desktop) return; if (e.ctrlKey) desktop.showInFolder(p); else desktop.openPath(p); }}>{p}</a>
  );
}

function ClientDetail({ c, officeId, can, reading, today, mes, monthRow, onOrganize, onClose, onRead, onSimulate, onPautas, onSaved, notify }: {
  c: ClientRep; officeId: string; can: boolean; reading: string | null; today: string; mes: string; monthRow: MonthRow | null; onOrganize: () => void;
  onClose: () => void; onRead: () => void; onSimulate: (b: Record<string, unknown>) => void; onPautas: () => void; onSaved: () => void; notify: (t: string) => void;
}) {
  const [handle, setHandle] = useState(c.handle ?? '');
  useEffect(() => setHandle(c.handle ?? ''), [c.handle]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const saveHandle = async () => {
    try { await api(`/api/offices/${officeId}/conferencia/instagram`, { method: 'PUT', body: { pasta: c.pasta, instagram: handle } }); notify('Arroba salva no squads.json.'); onSaved(); }
    catch (e) { notify((e as Error).message); }
  };
  const order: Crossed['state'][] = ['estoque', 'nao-conferido', 'fora-do-alcance', 'publicado'];
  const pieces = useMemo(() => [...c.pieces].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || (a.piece.number ?? 999) - (b.piece.number ?? 999)), [c.pieces]);
  const month = today.slice(0, 7);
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
          {can && <button className="small" disabled={!c.feedReadAt} title={c.feedReadAt ? '' : 'Leia o feed antes'} onClick={() => onSimulate({ tipo: 'virada', mes: month })}><ArrowRightLeft size={13} /> Virada do mês</button>}
          {can && c.summary.emptyDays.length > 0 && <button className="small" onClick={onPautas}><ListTodo size={13} /> Gerar pautas para os vazios</button>}
        </div>
        {c.feedError && <div className="conf-error"><AlertTriangle size={14} /> {c.feedError}</div>}
        {c.dir && <p className="small">Pasta: <PathLink p={c.dir} /></p>}

        {monthRow && <>
          <h5>Etapas do mês</h5>
          <div className="conf-steps">
            {MONTH_STEPS.map((st) => <div key={st}><span className="muted small">{MONTH_STEP_LABEL[st]}</span><StepPill r={monthRow} step={st} mes={mes} can={can} notify={notify} /></div>)}
          </div>
          {can && <button className="small" onClick={onOrganize}><ListOrdered size={13} /> Ordenar a pasta do mês (arrastar para os dias e renomear NN)</button>}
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
