import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, CalendarRange, Check, ClipboardCopy, ExternalLink, FolderOpen, Instagram, ListTodo, RefreshCw, X } from 'lucide-react';
import { canWork } from '@office/shared';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { usePersisted } from '../lib/persisted';
import { desktop } from '../lib/desktop';

/**
 * Conferência de Feed: o que está pronto no Drive × o que já está no feed real do Instagram, dia útil por dia útil, por
 * squad. Só o conteúdo decide (a arte aparece ou não no perfil); a data do nome do arquivo e a pasta POSTADO não contam.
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
interface Plan { id: string; label: string; ok: boolean; output: string; skipped: string[]; count: number }

const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const weekdayOf = (d: string) => WEEK[new Date(`${d}T12:00:00Z`).getUTCDay()];
const todayStr = () => { const d = new Date(Date.now() - 3 * 3600_000); return d.toISOString().slice(0, 10); };
const lastDay = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0, 12)).toISOString().slice(0, 10); };
const nextYm = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const fmtCount = (r: Record<Letter, number>) => (['E', 'C', 'R'] as Letter[]).filter((l) => r[l]).map((l) => `${r[l]}${l}`).join(' ') || '0';
const STATE_LABEL: Record<Crossed['state'], string> = { publicado: 'No feed', estoque: 'Estoque (não está no feed)', 'nao-conferido': 'Não conferido (leia o feed)', 'fora-do-alcance': 'Antiga demais para a leitura do feed' };
const ago = (iso: string | null) => {
  if (!iso) return 'nunca';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return min < 1 ? 'agora' : min < 60 ? `há ${min} min` : min < 1440 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`;
};

export function ConferenciaPanel() {
  const { office, notify, open } = useStore();
  const can = !!office && canWork(office.role);
  const today = todayStr();
  const [squad, setSquad] = usePersisted<string>('office.conf.squad', '');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(lastDay(today.slice(0, 7)));
  const [untilDay, setUntilDay] = usePersisted<string>('office.conf.dia', '10');
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [plan, setPlan] = useState<(Plan & { client: string }) | null>(null);
  const [drag, setDrag] = useState<{ client: string; pieceKey: string } | null>(null);
  const [fit, setFit] = useState<{ client: ClientRep; piece: Piece; day: string; n: number } | null>(null);

  const load = async () => {
    if (!office) return;
    setLoading(true); setErr(null);
    try { setData(await api<Report>(`/api/offices/${office.id}/conferencia?squad=${encodeURIComponent(squad)}&de=${from}&ate=${to}`)); }
    catch (e) { setErr((e as Error).message); }
    setLoading(false);
  };
  useEffect(() => { load(); }, [office?.id, squad, from, to]);

  const readFeed = async (clients: ClientRep[]) => {
    if (!office) return;
    for (const c of clients) {
      if (!c.handle) continue;
      setReading(c.name);
      try {
        const r = await api<{ posts: number; error: string | null }>(`/api/offices/${office.id}/conferencia/feed`, { body: { pasta: c.pasta, de: from } });
        if (r.error) notify(`${c.name}: ${r.error}`);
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

  const copyWhats = async () => { if (!data) return; await navigator.clipboard.writeText(data.whatsapp); notify('Resumo copiado no formato do WhatsApp.'); };

  const days = data?.days.filter((d) => d.workday || data.clients.some((c) => c.cells[d.date]?.length)) ?? [];
  const current = data?.clients.find((c) => c.id === detail) ?? null;

  return (
    <div className="conf">
      <div className="conf-top">
        <h3><CalendarRange size={18} /> Conferência de feed</h3>
        <select value={data?.squad.id ?? squad} onChange={(e) => setSquad(e.target.value)} aria-label="Squad">
          {(data?.squads ?? []).map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
        </select>
        <label className="conf-field">de <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="conf-field">até <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <button className="small" onClick={() => setTo(lastDay(today.slice(0, 7)))}>Até o fim do mês</button>
        <span className="conf-field">
          <button className="small" onClick={() => setTo(`${nextYm(today.slice(0, 7))}-${String(Math.min(28, Math.max(1, Number(untilDay) || 10))).padStart(2, '0')}`)}>Até dia</button>
          <input type="number" min={1} max={28} value={untilDay} onChange={(e) => setUntilDay(e.target.value)} style={{ width: 52 }} aria-label="Dia do mês seguinte" /> do mês seguinte
        </span>
        <div className="grow" />
        <button className="small" disabled={loading} onClick={load}><RefreshCw size={13} /> Ler o Drive</button>
        {can && data && <button className="small" disabled={!!reading} onClick={() => readFeed(data.clients)}><Instagram size={13} /> {reading ? `Lendo ${reading}…` : 'Ler feed de todos'}</button>}
        {data && <button className="small" onClick={copyWhats}><ClipboardCopy size={13} /> Copiar para WhatsApp</button>}
      </div>
      {err && <div className="conf-error"><AlertTriangle size={14} /> {err}</div>}
      {!data && !err && <p className="muted">{loading ? 'Lendo o Drive…' : ''}</p>}
      {data && <>
        <p className="muted small conf-sub">
          Hoje {br(data.today)} · meta {br(data.period.to)} · Drive lido em {(data.ms / 1000).toFixed(1)} s · o feed é lido pelo Chrome deste computador ({data.machine}), só a página pública do perfil.
          Só o conteúdo decide: a peça do Drive aparece ou não no feed. Data do nome e pasta POSTADO não contam.
        </p>

        <table className="conf-sum">
          <thead><tr><th>Cliente</th><th>No ar no mês</th><th>Estoque pronto</th><th>Dias vazios até {br(data.period.to)}</th><th>Último post</th><th>Feed lido</th><th>Alertas</th></tr></thead>
          <tbody>
            {data.clients.map((c) => (
              <tr key={c.id} onClick={() => setDetail(c.id)}>
                <td><b>{c.name}</b>{c.handle && <span className="muted small"> @{c.handle}</span>}</td>
                <td>{c.feedReadAt ? `${c.summary.postedTotal} (${fmtCount(c.summary.postedInMonth)})` : '—'}</td>
                <td>{c.feedReadAt ? `${c.summary.stockTotal} (${fmtCount(c.summary.stock)})` : <span className="muted">leia o feed</span>}</td>
                <td className={c.summary.emptyDays.length ? 'conf-bad' : ''}>{c.feedReadAt ? c.summary.emptyDays.length : '?'}</td>
                <td>{c.summary.lastPost ? `${br(c.summary.lastPost)} (${c.summary.daysSinceLast} d. úteis)` : '—'}</td>
                <td className={c.feedError ? 'conf-bad' : 'muted'}>{c.handle ? ago(c.feedReadAt) : 'sem @'}</td>
                <td>{c.alerts.filter((a) => a.severity === 'alta').length ? <span className="conf-bad">{c.alerts.filter((a) => a.severity === 'alta').length} ⚠</span> : null} <span className="muted">{c.alerts.length}</span></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={7}><b>Faltam {data.missing} post{data.missing === 1 ? '' : 's'} para fechar a meta de {br(data.period.to)}</b>{data.clients.some((c) => !c.feedReadAt) && <span className="muted"> (sem contar quem ainda não teve o feed lido)</span>}</td></tr></tfoot>
        </table>

        <div className="conf-legend small">
          <span className="lg st-publicado">no feed</span><span className="lg st-sugerido">estoque encaixado *</span><span className="lg st-vazio">vazio</span><span className="lg st-perdido">passou sem post</span>
          <span className="muted">Arraste uma peça do estoque para um dia vazio para encaixar (renomeia com o NN da ordem, com prévia).</span>
        </div>

        <div className="conf-grid-wrap">
          <table className="conf-grid">
            <thead><tr><th className="conf-day">Dia</th>{data.clients.map((c) => <th key={c.id} onClick={() => setDetail(c.id)} title="Ver o detalhe">{c.name}</th>)}</tr></thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date} className={`${d.weekend ? 'conf-weekend' : ''} ${d.date === data.today ? 'conf-today' : ''}`}>
                  <td className="conf-day">{br(d.date)} <span className="muted">{weekdayOf(d.date)}</span>{d.holiday && <span className="conf-holiday" title={d.holiday}> {d.holiday}</span>}</td>
                  {data.clients.map((c) => {
                    const items = c.cells[d.date] ?? [];
                    const future = d.date >= data.today && d.date >= data.period.from;
                    const empty = !items.length && d.workday;
                    const cls = empty ? (!c.feedReadAt ? 'conf-unknown' : future ? 'st-vazio' : 'st-perdido') : '';
                    return (
                      <td key={c.id} className={`conf-cell ${cls}`} onDragOver={(e) => { if (drag?.client === c.id && empty && future) e.preventDefault(); }} onDrop={() => dropOn(c, d.date)}>
                        {items.map((it, i) => (
                          <div key={i} className={`conf-item st-${it.state}`} draggable={it.state === 'sugerido' && can} onDragStart={() => it.pieceKey && setDrag({ client: c.id, pieceKey: it.pieceKey })}
                            title={`${it.theme}${it.approx ? ' (data aproximada pelo código do post)' : ''}`}>
                            {it.feed ? <img src={`/api/offices/${office!.id}/conferencia/thumb/${it.feed.code}`} alt="" loading="lazy" />
                              : it.file ? <img src={`/api/offices/${office!.id}/thumb?w=96&path=${encodeURIComponent(it.file)}`} alt="" loading="lazy" /> : <span className="conf-noimg" />}
                            <span className="conf-letter">{it.letter ?? '?'}</span>
                            <span className="conf-theme">{it.state === 'sugerido' ? '* ' : ''}{it.theme}</span>
                          </div>
                        ))}
                        {empty && future && c.feedReadAt ? <span className="conf-empty">vazio</span> : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}

      {current && data && <ClientDetail c={current} officeId={office!.id} can={can} reading={reading} today={data.today}
        onClose={() => setDetail(null)} onRead={() => readFeed([current])} onSimulate={(b) => simulate(current, b)} onPautas={() => pautas(current)}
        onSaved={load} notify={notify} />}

      {fit && (
        <div className="conf-modal" onClick={() => setFit(null)}>
          <div className="conf-dialog" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <h4>Encaixar em {br(fit.day)}</h4>
            <p className="small">{fit.client.name}: <b>{fit.piece.theme}</b>. Os arquivos ganham o número da ordem de postagem no nome (padrão `NN - LL Formato – Tema`).</p>
            <label className="conf-field">Número (NN) <input type="number" min={1} max={999} value={fit.n} onChange={(e) => setFit({ ...fit, n: Number(e.target.value) })} style={{ width: 70 }} /></label>
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
              <button onClick={() => setFit(null)}>Cancelar</button>
              <button className="primary" disabled={!Number.isInteger(fit.n) || fit.n < 1} onClick={() => { simulate(fit.client, { tipo: 'encaixar', files: fit.piece.files, number: fit.n }); setFit(null); }}>Ver prévia</button>
            </div>
          </div>
        </div>
      )}

      {plan && (
        <div className="conf-modal" onClick={() => setPlan(null)}>
          <div className="conf-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="row between"><h4>{plan.client}: {plan.label}</h4><button className="icon" onClick={() => setPlan(null)}><X size={16} /></button></div>
            <p className="small muted">Prévia do organizar.py (nada foi movido ainda). Executar grava no registro de movimentações, que permite desfazer. Nada é apagado.</p>
            <pre className="conf-pre">{plan.output}</pre>
            {plan.skipped.length > 0 && <><p className="small"><b>Ficam onde estão:</b></p><pre className="conf-pre">{plan.skipped.join('\n')}</pre></>}
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setPlan(null)}>Cancelar</button>
              <button className="primary" disabled={!plan.ok} onClick={execute}>Mover {plan.count} arquivos</button>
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

function ClientDetail({ c, officeId, can, reading, today, onClose, onRead, onSimulate, onPautas, onSaved, notify }: {
  c: ClientRep; officeId: string; can: boolean; reading: string | null; today: string;
  onClose: () => void; onRead: () => void; onSimulate: (b: Record<string, unknown>) => void; onPautas: () => void; onSaved: () => void; notify: (t: string) => void;
}) {
  const [handle, setHandle] = useState(c.handle ?? '');
  useEffect(() => setHandle(c.handle ?? ''), [c.handle]);
  const saveHandle = async () => {
    try { await api(`/api/offices/${officeId}/conferencia/instagram`, { method: 'PUT', body: { pasta: c.pasta, instagram: handle } }); notify('Arroba salva no squads.json.'); onSaved(); }
    catch (e) { notify((e as Error).message); }
  };
  const order: Crossed['state'][] = ['estoque', 'nao-conferido', 'fora-do-alcance', 'publicado'];
  const pieces = useMemo(() => [...c.pieces].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || (a.piece.number ?? 999) - (b.piece.number ?? 999)), [c.pieces]);
  const month = today.slice(0, 7);
  return (
    <div className="conf-modal" onClick={onClose}>
      <div className="conf-dialog conf-detail" onClick={(e) => e.stopPropagation()}>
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

        {c.alerts.length > 0 && <>
          <h5>Alertas ({c.alerts.length})</h5>
          <ul className="conf-alerts">{c.alerts.map((a, i) => <li key={i} className={`sev-${a.severity}`}>{a.text}{a.file && <> <PathLink p={a.file} /></>}</li>)}</ul>
        </>}

        <h5>Peças ({pieces.length})</h5>
        <div className="conf-pieces">
          {pieces.map((x) => (
            <div key={x.piece.key} className={`conf-piece ps-${x.state}`}>
              <img src={`/api/offices/${officeId}/thumb?w=160&path=${encodeURIComponent(x.piece.probe[0] ?? x.piece.files[0])}`} alt="" loading="lazy" />
              <div className="conf-piece-body">
                <div><b>{x.piece.number != null ? `${String(x.piece.number).padStart(2, '0')} ` : ''}{x.piece.theme}</b> <span className="muted small">{x.piece.format} · {x.piece.files.length} arquivo{x.piece.files.length === 1 ? '' : 's'} · pasta {x.piece.kind}</span></div>
                <div className="small">{STATE_LABEL[x.state]}{x.feed && <> · no feed em {br(x.feed.date)}{x.feed.approx ? ' (aprox.)' : ''} <a href={x.feed.url} target="_blank" rel="noreferrer"><ExternalLink size={11} /></a></>}{x.suggested && <> · sugestão: {br(x.suggested)}</>}</div>
                <div className="small"><PathLink p={x.piece.files[0]} /></div>
                {can && <div className="row" style={{ gap: 6, marginTop: 4 }}>
                  {x.state === 'publicado' && x.piece.kind !== 'postado' && <button className="small" onClick={() => onSimulate({ tipo: 'postado', files: x.piece.files })}><FolderOpen size={12} /> Mover para POSTADOS</button>}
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
                <img src={`/api/offices/${officeId}/conferencia/thumb/${o.code}`} alt="" loading="lazy" />
                <div className="conf-piece-body"><div>{br(o.date)}{o.approx ? ' (aprox.)' : ''} · {o.format}</div><a className="small" href={o.url} target="_blank" rel="noreferrer">{o.url}</a></div>
              </div>
            ))}
          </div>
        </>}
      </div>
    </div>
  );
}
