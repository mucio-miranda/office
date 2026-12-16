import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, FolderOpen, GalleryHorizontal, Play, RotateCcw, Wand2, X } from 'lucide-react';
import {
  CHECK_STATE_LABEL, MONTH_STEPS, MONTH_STEP_LABEL, POST_FORMAT_LABEL, canWork,
  type CheckState, type ContentPost, type MonthPiece, type MonthRow, type MonthStep, type RenamePlan,
} from '@office/shared';
import { usePage } from '../lib/page';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { usePersisted } from '../lib/persisted';
import { desktop } from '../lib/desktop';
import { usePad } from '../lib/gamepad';
import { openPadPicker } from '../lib/PadPicker';

/**
 * Gestão mensal do squad: cada cliente com as quatro etapas do mês (ensaio, conteúdo feito, aprovado, programado) e,
 * ao abrir um cliente, as peças da pasta do mês para arrastar até os dias do calendário. "Aplicar na pasta" renomeia os
 * arquivos no padrão `NN - LL Formato – Tema` (ordem de postagem primeiro, sem data) (com prévia e desfazer).
 */

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ym = (d: Date) => ymd(d).slice(0, 7);
const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const NEXT: Record<CheckState, CheckState> = { pendente: 'andamento', andamento: 'ok', ok: 'na', na: 'pendente' };
const COLOR: Record<CheckState, string> = { pendente: 'var(--muted-foreground)', andamento: 'var(--waiting)', ok: 'var(--done)', na: 'var(--border)' };
const base = (f: string) => f.split(/[\\/]/).pop() ?? f;
const thumbUrl = (officeId: string, file: string, w = 240) => `/api/offices/${officeId}/thumb?w=${w}&path=${encodeURIComponent(file)}`;

/** O que o número automático diz sobre a etapa, para mostrar ao lado do estado marcado à mão. */
export function autoText(step: MonthStep, r: MonthRow) {
  const a = r.auto;
  if (step === 'ensaio') return a.fotosEnsaio ? `${a.fotosEnsaio} fotos` : '';
  if (step === 'feito') return a.posts ? `${a.feitos}/${a.posts} posts` : a.pecas ? `${a.pecas} peças na pasta` : '';
  if (step === 'aprovado') return a.posts ? `${a.aprovados}/${a.posts}` : '';
  return a.posts ? `${a.programados}/${a.posts}${a.postados ? ` · ${a.postados} no ar` : ''}` : '';
}
/** Sugestão quando ninguém marcou ainda: tudo do mês feito/aprovado/programado vira "ok" sugerido. */
export function suggested(step: MonthStep, r: MonthRow): CheckState | null {
  const a = r.auto;
  if (step === 'ensaio') return a.fotosEnsaio ? 'ok' : null;
  if (!a.posts) return null;
  const n = step === 'feito' ? a.feitos : step === 'aprovado' ? a.aprovados : a.programados;
  return n >= a.posts ? 'ok' : n > 0 ? 'andamento' : null;
}

/** Pílula de uma etapa do mês: clique avança o estado (pendente → em andamento → ok → não se aplica). */
export function StepPill({ r, step, mes, can, notify, showAuto = true }: { r: MonthRow; step: MonthStep; mes: string; can: boolean; notify: (t: string) => void; showAuto?: boolean }) {
  const { office } = useStore();
  const c = r.month.checks[step];
  const sug = !c ? suggested(step, r) : null;
  const st: CheckState = c?.state ?? sug ?? 'pendente';
  const set = async (state: CheckState) => {
    if (!office || !can) return;
    try { await api(`/api/offices/${office.id}/clients/${r.client.id}/mes/${mes}`, { method: 'PUT', body: { step, state } }); }
    catch (e) { notify((e as Error).message); }
  };
  return (
    <span className="step-pill-wrap">
      <button
        className={`check-pill ${c ? '' : 'sug'}`} style={{ '--c': COLOR[st] } as React.CSSProperties} disabled={!can}
        title={c ? `${CHECK_STATE_LABEL[st]}${c.note ? ` · ${c.note}` : ''}. Clique para avançar.` : sug ? 'Sugestão automática: clique para confirmar' : 'Clique para avançar (pendente → em andamento → ok → não se aplica)'}
        onClick={(e) => { e.stopPropagation(); set(c ? NEXT[st] : (sug ?? 'andamento')); }}
      ><i />{CHECK_STATE_LABEL[st]}</button>
      {showAuto && <small className="muted">{autoText(step, r)}{c?.note ? ` · ${c.note}` : ''}</small>}
    </span>
  );
}

export function MonthPanel() {
  const { office, monthsRev, notify } = useStore();
  const { panelArg } = usePage();
  const [cursor, setCursor] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const [data, setData] = useState<{ squads: { id: string; nome: string }[]; rows: MonthRow[] } | null>(null);
  const [squad, setSquad] = usePersisted<string>('office.mes.squad', '');
  const [openId, setOpenId] = useState<string | null>(panelArg);
  const mes = ym(cursor);
  const can = !!office && canWork(office.role);

  useEffect(() => {
    if (!office) return;
    let off = false;
    api(`/api/offices/${office.id}/mes/${mes}`).then((d) => !off && setData(d)).catch((e) => notify((e as Error).message));
    return () => { off = true; };
  }, [office?.id, mes, monthsRev]);

  const rows = useMemo(() => (data?.rows ?? []).filter((r) => !squad || (squad === '-' ? !r.squad : r.squad === squad)), [data, squad]);
  const shift = (n: number) => { const d = new Date(cursor); d.setMonth(d.getMonth() + n); setCursor(d); };
  const label = cursor.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

  const setCheck = async (r: MonthRow, step: MonthStep, state: CheckState, note?: string) => {
    if (!office || !can) return;
    try { await api(`/api/offices/${office.id}/clients/${r.client.id}/mes/${mes}`, { method: 'PUT', body: { step, state, ...(note !== undefined ? { note } : {}) } }); }
    catch (e) { notify((e as Error).message); }
  };

  const openRow = rows.find((r) => r.client.id === openId) ?? data?.rows.find((r) => r.client.id === openId);
  if (openRow && office) return <MonthOrganizer row={openRow} mes={mes} label={label} onBack={() => setOpenId(null)} onShift={shift} />;

  const done = (r: MonthRow) => MONTH_STEPS.filter((s) => (r.month.checks[s]?.state ?? suggested(s, r)) === 'ok' || r.month.checks[s]?.state === 'na').length;

  return (
    <div className="month">
      <div className="row between month-top">
        <div className="row gap">
          <button className="icon" onClick={() => shift(-1)} aria-label="Mês anterior"><ChevronLeft size={16} /></button>
          <h3 className="cap">{label}</h3>
          <button className="icon" onClick={() => shift(1)} aria-label="Próximo mês"><ChevronRight size={16} /></button>
        </div>
        <select className="small" value={squad} onChange={(e) => setSquad(e.target.value)} aria-label="Squad">
          <option value="">Todos os squads</option>
          {data?.squads.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
          <option value="-">Sem squad</option>
        </select>
      </div>
      <p className="muted small-print">Clique no estado para avançar (pendente → em andamento → ok → não se aplica). Os números ao lado vêm do calendário e da pasta do mês.</p>
      <div className="month-grid" role="table">
        <div className="mg-row mg-head" role="row">
          <span role="columnheader">Cliente</span>
          {MONTH_STEPS.map((s) => <span key={s} role="columnheader">{MONTH_STEP_LABEL[s]}</span>)}
          <span role="columnheader">Mês</span>
        </div>
        {!data && <p className="muted">Carregando…</p>}
        {data && !rows.length && <p className="muted">Nenhum cliente ativo neste filtro.</p>}
        {rows.map((r) => (
          <div className="mg-row" role="row" key={r.client.id}>
            <button className="mg-client" onClick={() => setOpenId(r.client.id)} title="Abrir as peças do mês">
              <i style={{ background: r.client.color }} />
              <span>{r.client.name}</span>
              {!r.auto.pasta && <small className="muted">sem pasta do mês</small>}
            </button>
            {MONTH_STEPS.map((s) => {
              const c = r.month.checks[s];
              const sug = !c ? suggested(s, r) : null;
              const st: CheckState = c?.state ?? sug ?? 'pendente';
              return (
                <div className="mg-cell" key={s} role="cell">
                  <button
                    className={`check-pill ${c ? '' : 'sug'}`} style={{ '--c': COLOR[st] } as React.CSSProperties} disabled={!can}
                    title={c ? `${CHECK_STATE_LABEL[st]}${c.note ? ` · ${c.note}` : ''} (${c.by?.startsWith('user:') ? 'marcado' : 'auto'} ${c.at ? new Date(c.at).toLocaleDateString('pt-BR') : ''})` : sug ? 'Sugestão automática: clique para confirmar' : 'pendente'}
                    onClick={() => setCheck(r, s, c ? NEXT[st] : (sug ?? 'andamento'))}
                    onContextMenu={(e) => { e.preventDefault(); const note = prompt(`Nota para ${MONTH_STEP_LABEL[s]} (${r.client.name})`, c?.note ?? ''); if (note !== null) setCheck(r, s, st, note); }}
                  >
                    <i />{CHECK_STATE_LABEL[st]}
                  </button>
                  <small className="muted">{autoText(s, r)}{c?.note ? ` · ${c.note}` : ''}</small>
                </div>
              );
            })}
            <div className="mg-cell" role="cell"><span className="badge">{done(r)}/4</span></div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface PiecesData { dir: string | null; exists: boolean; pieces: MonthPiece[]; posts: ContentPost[]; postDays: number[]; plan: { plan: RenamePlan[]; skipped: string[] } }

export function MonthOrganizer({ row, mes, label, onBack, onShift }: { row: MonthRow; mes: string; label: string; onBack: () => void; onShift: (n: number) => void }) {
  const { office, monthsRev, notify } = useStore();
  const [d, setD] = useState<PiecesData | null>(null);
  const [drag, setDrag] = useState<MonthPiece | null>(null);
  const [preview, setPreview] = useState(false);
  const [lastUndo, setLastUndo] = useState<string | null>(null);
  // "Juntar como carrossel": peças marcadas, na ordem em que foram marcadas (vira a ordem das lâminas)
  const [sel, setSel] = useState<string[]>([]);
  const [carTheme, setCarTheme] = useState('');
  const [merging, setMerging] = useState(false);
  const can = !!office && canWork(office.role);
  const url = `/api/offices/${office!.id}/clients/${row.client.id}/mes/${mes}`;

  useEffect(() => {
    let off = false;
    setD(null);
    api<PiecesData>(`${url}/pecas`).then((x) => !off && setD(x)).catch((e) => notify((e as Error).message));
    return () => { off = true; };
  }, [url, monthsRev]);

  const first = new Date(`${mes}-01T12:00:00`);
  const start = new Date(first); start.setDate(1 - first.getDay());
  const days = Array.from({ length: 42 }, (_, i) => { const x = new Date(start); x.setDate(start.getDate() + i); return x; });
  const today = ymd(new Date());
  const postDays = d?.postDays ?? [1, 3, 5];

  const assign = async (p: MonthPiece, date: string | null) => {
    if (!can) return;
    try {
      await api(`${url}/atribuir`, { body: { files: p.files, date, format: p.format, theme: p.theme, posted: p.posted } });
    } catch (e) { notify((e as Error).message); }
  };
  /** o arrastar do controle: escolher o dia do mês (ou tirar do calendário) numa lista */
  const movePiece = (p: MonthPiece) => {
    const inMonth = days.filter((x) => ym(x) === mes).map(ymd);
    const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    openPadPicker({
      title: `Mover ${p.theme || 'peça'} para`,
      current: p.date ?? null,
      items: [
        ...(p.date ? [{ label: 'Tirar do calendário', value: '' }] : []),
        ...inMonth.map((v) => { const x = new Date(`${v}T12:00`); return { label: `${WD[x.getDay()]} ${v.slice(8)}/${v.slice(5, 7)}`, value: v, hint: postDays.includes(x.getDay()) ? 'dia de post' : undefined }; }),
      ],
      onPick: (v) => { if ((v || null) !== (p.date ?? null)) assign(p, v || null); },
    });
  };
  const apply = async () => {
    try {
      const r = await api<{ id: string | null; renamed: RenamePlan[]; skipped: string[] }>(`${url}/aplicar`, { body: {} });
      setPreview(false);
      setLastUndo(r.id);
      notify(r.renamed.length ? `${r.renamed.length} arquivos renomeados na pasta do mês.` : 'A pasta já estava no padrão.');
    } catch (e) { notify((e as Error).message); }
  };
  /** tema sugerido: o da primeira peça, sem o nome do arquivo da câmera (`Torta de abacaxi – _SJR0061` → `Torta de abacaxi`) */
  const themeOf = (p: MonthPiece) => p.theme.replace(/\s+[–-]\s+(?:_?[A-Z]{2,4}_?\d{3,6}|DSC\w*|IMG\w*)(?:\s+[–-]\s+.*)?$/i, '').trim() || p.theme;
  const toggle = (p: MonthPiece) => {
    if (!sel.length) setCarTheme(themeOf(p));
    setSel(sel.includes(p.key) ? sel.filter((k) => k !== p.key) : [...sel, p.key]);
  };
  const merge = async () => {
    const chosen = sel.map((k) => d?.pieces.find((p) => p.key === k)).filter(Boolean) as MonthPiece[];
    const files = chosen.flatMap((p) => p.files);
    if (files.length < 2 || !carTheme.trim()) return;
    setMerging(true);
    try {
      const r = await api<{ id: string | null; renamed: RenamePlan[]; number: number }>(`${url}/carrossel`, { body: { files, theme: carTheme.trim() } });
      setSel([]);
      if (r.id) setLastUndo(r.id);
      notify(`Carrossel ${String(r.number).padStart(2, '0')} criado com ${files.length} lâminas.`);
    } catch (e) { notify((e as Error).message); }
    finally { setMerging(false); }
  };
  const undo = async () => {
    if (!lastUndo) return;
    try { const r = await api<{ undone: number }>(`/api/offices/${office!.id}/renomeacoes/${lastUndo}/desfazer`, { body: {} }); setLastUndo(null); notify(`${r.undone} nomes voltaram ao que eram.`); }
    catch (e) { notify((e as Error).message); }
  };

  const pieces = d?.pieces ?? [];
  const onDay = (date: string) => pieces.filter((p) => p.date === date && (p.postId || !p.loose));
  const placed = (p: MonthPiece) => !!p.date && (!!p.postId || !p.loose);
  const undated = pieces.filter((p) => !placed(p) && !p.posted);
  // POSTADOS fica sempre à vista (com ou sem data), para anexar ou corrigir o dia
  const postedList = pieces.filter((p) => p.posted);
  const outside = pieces.filter((p) => placed(p) && p.date!.slice(0, 7) !== mes && !p.posted);

  const Piece = ({ p, small }: { p: MonthPiece; small?: boolean }) => {
    const img = p.files.find((f) => /\.(png|jpe?g|webp|heic|heif)$/i.test(f)) ?? p.files[0];
    return (
      <div
        className={`piece ${small ? 'sm' : ''} ${p.posted ? 'posted' : ''} ${p.loose && !p.postId ? 'loose' : ''}`} draggable={can}
        onDragStart={(e) => { setDrag(p); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDrag(null)}
        // controle de videogame não arrasta: A na peça abre "mover para o dia"
        tabIndex={can ? 0 : undefined}
        onClick={() => { if (can && usePad.getState().active) movePiece(p); }}
        title={`${p.files.map(base).join('\n')}${p.posted ? '\n(postado)' : ''}`}
      >
        {!small && can && !p.files.some((f) => /\.(mp4|mov)$/i.test(f)) && (
          <input type="checkbox" className="pick" checked={sel.includes(p.key)} onChange={() => toggle(p)}
            aria-label={`Marcar ${p.theme} para juntar num carrossel`} title={sel.includes(p.key) ? `Lâmina ${sel.indexOf(p.key) + 1} do carrossel` : 'Marcar para juntar num carrossel'}
            onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} />
        )}
        <div className="thumb">
          {img && <img src={thumbUrl(office!.id, img, small ? 120 : 240)} alt="" loading="lazy" />}
          {p.files.some((f) => /\.(mp4|mov)$/i.test(f)) && <Play size={14} className="play" />}
          {p.files.length > 1 && <span className="count">{p.files.length}</span>}
          {sel.includes(p.key) && <span className="order" aria-hidden>{sel.indexOf(p.key) + 1}</span>}
          {p.posted && <CheckCircle2 size={14} className="posted-mark" aria-label="postado" />}
          {small && can && (
            <button className="unassign" title="Tirar do calendário" aria-label={`Tirar ${p.theme} do calendário`}
              onClick={(e) => { e.stopPropagation(); assign(p, null); }} onMouseDown={(e) => e.stopPropagation()}>
              <X size={12} />
            </button>
          )}
        </div>
        {!small && (
          <div className="meta">
            <b>{p.number ? `${String(p.number).padStart(2, '0')} ` : ''}{p.theme}</b>
            <small className="muted">{p.format ? POST_FORMAT_LABEL[p.format] : 'formato ?'}{p.posted ? ' · postado' : ''}{p.date ? ` · ${p.date.slice(8)}/${p.date.slice(5, 7)}` : ''}</small>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="month organizer">
      <div className="row between month-top">
        <div className="row gap">
          <button className="icon" onClick={onBack} aria-label="Voltar"><ArrowLeft size={16} /></button>
          <i className="dot" style={{ background: row.client.color }} />
          <h3>{row.client.name}</h3>
          <button className="icon" onClick={() => onShift(-1)} aria-label="Mês anterior"><ChevronLeft size={16} /></button>
          <span className="cap">{label}</span>
          <button className="icon" onClick={() => onShift(1)} aria-label="Próximo mês"><ChevronRight size={16} /></button>
        </div>
        <div className="row gap">
          {d?.dir && desktop && <button className="small" onClick={() => desktop!.openPath(d.dir!)}><FolderOpen size={14} /> Abrir pasta</button>}
          {lastUndo && <button className="small" onClick={undo}><RotateCcw size={14} /> Desfazer nomes</button>}
          {can && <button className="small primary" disabled={!d?.plan.plan.length} onClick={() => setPreview(true)} title="Renomeia os arquivos no padrão do squad"><Wand2 size={14} /> Aplicar na pasta{d?.plan.plan.length ? ` (${d.plan.plan.length})` : ''}</button>}
        </div>
      </div>
      {d && !d.exists && <p className="muted">A pasta do mês ainda não existe: {d.dir ?? 'Drive não configurado'}.</p>}

      {preview && d && (
        <div className="card rename-preview">
          <div className="card-head"><h4>Prévia dos nomes ({d.plan.plan.length})</h4><button className="small" onClick={() => setPreview(false)}>Cancelar</button></div>
          <ul>{d.plan.plan.map((r) => <li key={r.from}><s className="muted">{base(r.from)}</s> → {base(r.to)}</li>)}</ul>
          {!!d.plan.skipped.length && <p className="muted">Ficam como estão: {d.plan.skipped.join(' · ')}</p>}
          <p className="muted">Nada é apagado nem muda de pasta. Depois dá para desfazer.</p>
          <button className="primary" onClick={apply}>Renomear {d.plan.plan.length} arquivos</button>
        </div>
      )}

      <div className="org-body">
        <aside
          className={`org-pieces ${drag ? 'drop' : ''}`}
          onDragOver={(e) => drag && e.preventDefault()} onDrop={() => { if (drag?.date) assign(drag, null); setDrag(null); }}
        >
          <h4><CalendarDays size={14} /> Sem data ({undated.length})</h4>
          <p className="muted small-print">Arraste a peça para o dia do post. Para tirar do calendário, use o × na peça ou arraste de volta para cá. Para um carrossel, marque as fotos na ordem das lâminas.</p>
          {!!sel.length && (
            <div className="carousel-bar">
              <b><GalleryHorizontal size={14} /> {sel.length} marcada{sel.length > 1 ? 's' : ''}</b>
              <label>Tema do carrossel<input value={carTheme} maxLength={80} onChange={(e) => setCarTheme(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && merge()} /></label>
              <div className="row gap">
                <button className="small primary" disabled={merging || !carTheme.trim() || d!.pieces.filter((p) => sel.includes(p.key)).flatMap((p) => p.files).length < 2} onClick={merge}>Juntar como carrossel</button>
                <button className="small" onClick={() => setSel([])}>Limpar</button>
              </div>
              <small className="muted">A ordem em que você marcou é a ordem das lâminas. Os arquivos são renomeados na pasta; dá para desfazer.</small>
            </div>
          )}
          {!d && <p className="muted">Lendo a pasta…</p>}
          {undated.map((p) => <Piece key={p.key} p={p} />)}
          {!!postedList.length && <><h4><CheckCircle2 size={14} /> POSTADOS ({postedList.length})</h4>{postedList.map((p) => <Piece key={p.key} p={p} />)}</>}
          {!!outside.length && <><h4>Datas de outro mês</h4>{outside.map((p) => <Piece key={p.key} p={p} />)}</>}
        </aside>
        <div className="org-cal">
          <div className="cal-week">{WEEK.map((w, i) => <span key={w} className={postDays.includes(i) ? 'postday' : ''}>{w}</span>)}</div>
          <div className="cal-grid">
            {days.map((x) => {
              const date = ymd(x);
              const inMonth = date.slice(0, 7) === mes;
              const list = onDay(date);
              return (
                <div
                  key={date} className={`cal-day ${inMonth ? '' : 'out'} ${date === today ? 'today' : ''} ${postDays.includes(x.getDay()) && inMonth ? 'postday' : ''} ${drag ? 'droppable' : ''}`}
                  onDragOver={(e) => drag && e.preventDefault()} onDrop={() => { if (drag && drag.date !== date) assign(drag, date); setDrag(null); }}
                >
                  <span className="num">{x.getDate()}</span>
                  {list.map((p) => <Piece key={p.key} p={p} small />)}
                  {!list.length && postDays.includes(x.getDay()) && inMonth && date >= today && <small className="muted free">livre</small>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
