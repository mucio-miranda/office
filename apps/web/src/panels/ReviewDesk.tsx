import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, Check, ChevronLeft, ChevronRight, Clock, CloudUpload, Copy, CornerLeftUp, ExternalLink, FileText, FolderOpen, Maximize2, Megaphone, RotateCcw, Send, Trash2, X } from 'lucide-react';
import { NETWORKS, NETWORK_LABEL, STAGE_LABEL, type Demand, type Network, type ReviewMark, type StageLogEntry } from '@office/shared';
import { useStore } from '../lib/store';
import { api, getToken, mediaUrl } from '../lib/api';
import { renderMarkdown } from '../lib/markdown';
import { desktop } from '../lib/desktop';
import { PostCards } from './PostCards';
import { MediaViewer } from '../lib/MediaViewer';
import { IMG } from '../lib/media';

/**
 * Mesa do diretor de arte: as peças de cada etapa e versão lado a lado com o histórico, prévia de imagem, vídeo e
 * texto, e o pedido de ajuste com áreas marcadas direto na imagem (arraste para marcar e diga o que mudar ali).
 */

const VID = /\.(mp4|mov|webm)$/i;
const TXT = /\.(md|txt)$/i;
const base = (f: string) => f.split(/[\\/]/).pop() ?? f;

/** Entradas da esteira que produziram peças (cada uma é uma versão daquela etapa). */
export const versionsOf = (d: Demand) => (d.stageLog ?? []).filter((e) => (e.result === 'feito' || e.result === 'parcial') && e.files?.length);

export const openFile = (p: string) => {
  if (!desktop) return useStore.getState().notify(`Arquivo: ${p}`);
  desktop.openPath(p).then((err) => { if (err) useStore.getState().notify(`Não consegui abrir ${base(p)}`); });
};

export function TextPreview({ officeId, file }: { officeId: string; file: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const token = getToken();
    fetch(mediaUrl(officeId, file), { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => alive && setText(t))
      .catch(() => alive && setText('(não consegui abrir o arquivo)'));
    return () => { alive = false; };
  }, [officeId, file]);
  return text === null ? <p className="muted small">Carregando…</p> : <div className="review-text md" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}

/** Imagem com as áreas marcadas; quando `onMark` existe, arrastar desenha uma área nova. */
function MarkableImage({ src, marks, onMark, onOpen, offset = 0 }: { src: string; marks: ReviewMark[]; onMark?: (r: Omit<ReviewMark, 'file' | 'note'>) => void; onOpen?: () => void; offset?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const at = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const rect = (d: NonNullable<typeof draft>) => ({ x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) });
  return (
    <div ref={box} className={`review-img ${onMark ? 'markable' : onOpen ? 'openable' : ''}`}
      onClick={() => { if (!onMark) onOpen?.(); }}
      onPointerDown={(e) => { if (!onMark || e.button !== 0) return; e.preventDefault(); (e.target as Element).setPointerCapture(e.pointerId); const p = at(e); setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }}
      onPointerMove={(e) => { if (draft) { const p = at(e); setDraft({ ...draft, x1: p.x, y1: p.y }); } }}
      onPointerUp={() => { if (!draft) return; const r = rect(draft); setDraft(null); if (r.w > 0.02 && r.h > 0.02) onMark?.(r); else if (r.w < 0.005 && r.h < 0.005) onOpen?.(); }}>
      <img src={src} alt="" draggable={false} />
      {marks.map((m, i) => (
        <span key={i} className="review-mark" style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }}><b>{i + 1 + offset}</b></span>
      ))}
      {draft && (() => { const r = rect(draft); return <span className="review-mark draft" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} />; })()}
    </div>
  );
}

/** A prancha (referência | composição | tunada) vem primeiro; a comparação do tunning, depois das peças. */
const fileRank = (f: string) => (/_PRANCHA/i.test(f) ? 0 : /comparacao\.jpg$/i.test(f) ? 2 : IMG.test(f) || VID.test(f) ? 1 : 3);
const ordered = (files: string[]) => [...files].sort((a, b) => fileRank(a) - fileRank(b) || a.localeCompare(b));
/** Arquivos de apoio da revisão (prancha, comparação do tunning, textos): não vão para a pasta do cliente. */
const AUX = /_PRANCHA|comparacao|\.(md|txt|srt|json|csv)$/i;

/** Carrossel da mesa: uma lâmina por vez, com setas, o contador e as miniaturas para pular direto. */
function Slides({ title, files, render, officeId }: { title?: string; files: string[]; render: (f: string) => ReactNode; officeId: string }) {
  const [i, setI] = useState(0);
  const n = files.length;
  useEffect(() => { if (i >= n) setI(0); }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = files[Math.min(i, n - 1)];
  if (!f) return null;
  return (
    <section className="review-slides">
      {(title || n > 1) && <div className="row gap"><b className="small truncate">{title}</b>{n > 1 && <span className="muted small mono">{i + 1}/{n}</span>}</div>}
      <div className="review-slide">
        {render(f)}
        {n > 1 && (
          <>
            <button type="button" className="icon post-nav prev" aria-label="Lâmina anterior" disabled={i === 0} onClick={() => setI(i - 1)}><ChevronLeft size={20} /></button>
            <button type="button" className="icon post-nav next" aria-label="Próxima lâmina" disabled={i >= n - 1} onClick={() => setI(i + 1)}><ChevronRight size={20} /></button>
          </>
        )}
      </div>
      {n > 1 && (
        <div className="post-strip review-slide-strip">
          {files.map((x, k) => (
            <button key={x} type="button" className={k === i ? 'on' : ''} title={base(x)} onClick={() => setI(k)}>
              <img src={`/api/offices/${officeId}/thumb?w=120&path=${encodeURIComponent(x)}`} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Vídeo com o botão que leva o tempo atual para o comentário ("Corte esse take dos 4-6s"). */
function VideoNote({ src, onTime }: { src: string; onTime?: (time: string) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <div className="col gap-s">
      <video ref={ref} src={src} controls preload="metadata" />
      {onTime && <button type="button" className="ghost small self-start" onClick={() => { ref.current?.pause(); onTime(clock(ref.current?.currentTime ?? 0)); }}><Clock size={13} /> Comentar neste tempo</button>}
    </div>
  );
}

interface DeskInfo { folder: string; base: { label: string; ok: boolean }[]; newer: string[] }

export function ReviewDesk({ d, onClose }: { d: Demand; onClose: () => void }) {
  const { office, agents, members, jobs, notify, messages, loadMessages } = useStore();
  const [info, setInfo] = useState<DeskInfo | null>(null);
  const versions = useMemo(() => versionsOf(d), [d]);
  const [sel, setSel] = useState(Math.max(0, versions.length - 1));
  const [marks, setMarks] = useState<ReviewMark[]>([]);
  const [pending, setPending] = useState<Omit<ReviewMark, 'note'> | null>(null);
  // arquivo aberto em tela grande; as setas passam pelas outras imagens e vídeos da mesma versão
  const [viewing, setViewing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSel(Math.max(0, versions.length - 1)); }, [versions.length]);

  const v: StageLogEntry | undefined = versions[sel];
  const allPosts = useStore((s) => s.posts);
  const posts = useMemo(() => allPosts.filter((p) => p.demandId === d.id && p.status !== 'cancelado'), [allPosts, d.id]);
  const hasPosts = posts.length > 0;
  // o que vai (ou já foi) para a pasta do mês de cada peça: é isso que a mesa mostra em destaque
  const [pieces, setPieces] = useState<Record<string, string[]>>({});
  const postsKey = posts.map((p) => `${p.id}:${p.updatedAt}`).join(',');
  useEffect(() => {
    let alive = true;
    for (const p of posts) api<{ files: string[] }>(`/api/offices/${office!.id}/posts/${p.id}/pecas`).then((r) => alive && setPieces((x) => ({ ...x, [p.id]: r.files }))).catch(() => {});
    return () => { alive = false; };
  }, [postsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const postFiles = Object.values(pieces).flat();
  const active = jobs.find((j) => j.demandId === d.id && ['fila', 'rodando', 'aguardando'].includes(j.status));
  const waiting = d.stage === 'aprovacao' && d.status === 'aprovacao' && !active;
  // o funcionário parou no meio para pedir uma decisão: a resposta continua a mesma conversa
  const asking = active?.status === 'aguardando' ? active : null;
  const canMark = (waiting || !!asking) && sel === versions.length - 1;
  const question = asking ? [...(messages[asking.id] ?? [])].reverse().find((m) => m.role === 'agente')?.text : null;
  useEffect(() => { if (asking) loadMessages(asking.id); }, [asking?.id, asking?.updatedAt]);
  useEffect(() => {
    let alive = true;
    api<DeskInfo>(`/api/offices/${office!.id}/demands/${d.id}/mesa`).then((r) => alive && setInfo(r)).catch(() => { /* a mesa funciona sem o resumo */ });
    return () => { alive = false; };
  }, [office, d.id, d.stageLog?.length, active?.status]);
  // ajustes pedidos antes, com as áreas que marcaram nesta versão
  const past = (d.stageLog ?? []).filter((e) => e.result === 'ajustes' || e.result === 'aprovado');
  const pastMarks = (file: string) => past.flatMap((e) => e.marks ?? []).filter((m) => m.file === file);
  const who = (by: string) => {
    const [k, id] = by.split(':');
    return k === 'agent' ? agents.find((a) => a.id === id)?.name : k === 'user' ? members.find((m) => m.id === id)?.name : 'Office';
  };

  const act = async (name: string, body: object = {}) => {
    setBusy(true);
    try { await api(`/api/offices/${office!.id}/demands/${d.id}/${name}`, { body }); return true; } catch (e) { notify((e as Error).message); return false; } finally { setBusy(false); }
  };
  const answer = async (reply: string) => {
    setBusy(true);
    try {
      await api(`/api/offices/${office!.id}/jobs/${asking!.id}/reply`, { body: { text: reply, marks } });
      setMarks([]);
      setText('');
      notify('Resposta enviada: o funcionário continua de onde parou');
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };
  const adopt = async () => {
    if (await act('adotar', { files: info!.newer })) notify('Sua edição virou a versão atual');
  };
  const sendChanges = async () => {
    const ok = await act('ajustes', { text: text.trim() || 'Ajustes nas áreas marcadas.', marks });
    if (ok) { setMarks([]); setText(''); notify('Ajustes enviados: a equipe vai fazer uma versão nova'); onClose(); }
  };

  const figure = (f: string) => (
    <figure key={f} className="review-file">
      {IMG.test(f) ? (
        <MarkableImage src={mediaUrl(office!.id, f)} offset={0} onOpen={() => setViewing(f)}
          marks={[...pastMarks(f), ...marks.filter((m) => m.file === f)]}
          onMark={canMark ? (r) => { setPending({ ...r, file: f }); setNote(''); } : undefined} />
      ) : VID.test(f) ? (
        <VideoNote src={mediaUrl(office!.id, f)} onTime={waiting || asking ? (t) => setText((x) => `${x}${x && !x.endsWith('\n') ? '\n' : ''}${base(f)} em ${t}: `) : undefined} />
      ) : TXT.test(f) ? (
        <TextPreview officeId={office!.id} file={f} />
      ) : (
        <div className="review-other"><FileText size={28} /><span>{base(f)}</span></div>
      )}
      <figcaption>
        <span className="truncate" title={f}>{info && f.toLowerCase().startsWith(info.folder.toLowerCase()) ? f.slice(info.folder.length + 1) : f}</span>
        {(IMG.test(f) || VID.test(f)) && <button type="button" className="icon" title="Ver em tela grande (passa as outras peças com as setas)" onClick={() => setViewing(f)}><Maximize2 size={13} /></button>}
        <button type="button" className="icon" title="Abrir arquivo" onClick={() => desktop ? openFile(f) : window.open(mediaUrl(office!.id, f), '_blank', 'noopener,noreferrer')}><ExternalLink size={13} /></button>
        <button type="button" className="icon" title="Copiar caminho" onClick={() => navigator.clipboard ? navigator.clipboard.writeText(f).then(() => notify('Caminho copiado'), () => notify(f)) : notify(f)}><Copy size={13} /></button>
        {desktop && <button type="button" className="icon" title="Mostrar na pasta" onClick={() => desktop?.showInFolder(f)}><FolderOpen size={13} /></button>}
      </figcaption>
    </figure>
  );

  return (
    <div className="modal-bg top" onClick={onClose}>
      <div className="modal review" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h3>Mesa do diretor de arte · {d.title}</h3>
          <button type="button" className="icon" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="review-body">
          <div className="review-stage">
            {versions.length > 0 && (
              <div className="review-tabs">
                {versions.map((e, i) => (
                  <button key={i} type="button" className={i === sel ? 'on' : ''} onClick={() => { setSel(i); setPending(null); }}>
                    {STAGE_LABEL[e.stage]} v{e.version ?? 1}{e.result === 'parcial' ? ' · prévia' : ''}
                  </button>
                ))}
              </div>
            )}
            <PostCards d={d} onAdjust={waiting ? (prefix) => setText((x) => `${x}${x && !x.endsWith('\n') ? '\n' : ''}${prefix}`) : undefined} />
            {!v && !hasPosts && <p className="muted">Nenhuma peça registrada ainda. Elas aparecem aqui quando um funcionário termina uma etapa.</p>}
            {posts.map((p) => (pieces[p.id]?.length ? <Slides key={p.id} officeId={office!.id} files={pieces[p.id]} render={figure}
              title={`${p.number != null ? `${String(p.number).padStart(2, '0')} · ` : ''}${p.theme}`} /> : null))}
            {v && (() => {
              const all = ordered(v.files!);
              // sem peças do calendário, o destaque são as imagens e os vídeos da versão; prancha, comparação e textos ficam recolhidos
              const finals = hasPosts ? [] : all.filter((f) => !AUX.test(f) && (IMG.test(f) || VID.test(f)));
              const rest = all.filter((f) => !finals.includes(f) && !postFiles.some((x) => x.toLowerCase() === f.toLowerCase()));
              return (
                <>
                  {finals.length > 0 && <Slides officeId={office!.id} files={finals} render={figure} />}
                  {rest.length > 0 && (
                    <details className="review-rest" open={!finals.length && !postFiles.length}>
                      <summary className="muted small">Arquivos de trabalho desta versão, que não vão para a pasta ({rest.length})</summary>
                      <div className="review-files">{rest.map(figure)}</div>
                    </details>
                  )}
                </>
              );
            })()}
          </div>
          <aside className="review-side">
            {info && <p className="muted small review-path" title={info.folder}>Pasta do cliente: <code>{info.folder}</code></p>}
            {info && info.base.some((n) => !n.ok) && !versions.length && (
              <div className="approval"><span>Não achei na pasta: {info.base.filter((n) => !n.ok).map((n) => n.label).join(', ')}. Sem isso, o funcionário deve parar e pedir.</span></div>
            )}
            {info && info.newer.length > 0 && !['fila', 'rodando'].includes(active?.status ?? '') && (
              <div className="approval">
                <span>Mudou depois da entrega: {info.newer.map(base).join(', ')}</span>
                <button type="button" className="primary small" disabled={busy} onClick={adopt}>Usar como versão atual</button>
              </div>
            )}
            {!asking && v && <p className="review-summary">{v.text}</p>}
            {asking && (
              <div className="col gap-s">
                <b>{agents.find((a) => a.id === asking.agentId)?.name ?? 'O funcionário'} pede uma decisão</b>
                {question && <div className="review-text md" dangerouslySetInnerHTML={{ __html: renderMarkdown(question) }} />}
                {canMark && versions.at(-1)?.files?.some((f) => IMG.test(f)) && <p className="muted small" style={{ margin: 0 }}>Arraste sobre a imagem para marcar uma área e diga o que mudar ali.</p>}
                {pending && (
                  <div className="review-pending">
                    <input autoFocus placeholder="O que mudar nesta área?" value={note} onChange={(e) => setNote(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); if (e.key === 'Enter' && note.trim()) { setMarks([...marks, { ...pending, note: note.trim() }]); setPending(null); } if (e.key === 'Escape') setPending(null); }} />
                    <button type="button" className="primary small" disabled={!note.trim()} onClick={() => { setMarks([...marks, { ...pending, note: note.trim() }]); setPending(null); }}>Marcar</button>
                  </div>
                )}
                {marks.length > 0 && <ol className="review-marks">{marks.map((m, i) => <li key={i}><span>{base(m.file)}: {m.note}</span><button type="button" className="icon" title="Tirar" onClick={() => setMarks(marks.filter((_, k) => k !== i))}><Trash2 size={12} /></button></li>)}</ol>}
                <textarea rows={3} placeholder="Sua resposta" value={text} onChange={(e) => setText(e.target.value)} />
                <div className="row gap end">
                  <button type="button" className="ghost small" disabled={busy || !!text.trim() || marks.length > 0} onClick={() => answer('Aprovado, pode seguir.')}><Check size={13} /> Pode seguir</button>
                  <button type="button" className="primary small" disabled={busy || (!text.trim() && !marks.length)} onClick={() => answer(text.trim() || 'Ajuste as áreas marcadas.')}><Send size={13} /> Responder</button>
                </div>
              </div>
            )}
            {asking ? null : waiting ? (
              <div className="col gap-s">
                <b>Sua revisão</b>
                {versions.some((e) => e.files!.some((f) => IMG.test(f))) && <p className="muted small" style={{ margin: 0 }}>Arraste sobre a imagem para marcar uma área e diga o que mudar ali.</p>}
                {pending && (
                  <div className="review-pending">
                    <input autoFocus placeholder="O que mudar nesta área?" value={note} onChange={(e) => setNote(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); if (e.key === 'Enter' && note.trim()) { setMarks([...marks, { ...pending, note: note.trim() }]); setPending(null); } if (e.key === 'Escape') setPending(null); }} />
                    <button type="button" className="primary small" disabled={!note.trim()} onClick={() => { setMarks([...marks, { ...pending, note: note.trim() }]); setPending(null); }}>Marcar</button>
                  </div>
                )}
                {marks.length > 0 && (
                  <ol className="review-marks">
                    {marks.map((m, i) => (
                      <li key={i}><span><b>{pastMarks(m.file).length + marks.filter((x, k) => x.file === m.file && k < i).length + 1}</b> {base(m.file)}: {m.note}</span>
                        <button type="button" className="icon" title="Tirar" onClick={() => setMarks(marks.filter((_, k) => k !== i))}><Trash2 size={12} /></button></li>
                    ))}
                  </ol>
                )}
                <textarea rows={3} placeholder="Comentário geral (opcional se marcou áreas)" value={text} onChange={(e) => setText(e.target.value)} />
                <div className="row gap end">
                  <button type="button" className="ghost small" disabled={busy || (!marks.length && text.trim().length < 3)} onClick={sendChanges}><RotateCcw size={13} /> Pedir ajustes</button>
                  <button type="button" className="primary small" disabled={busy || marks.length > 0} title={marks.length ? 'Há áreas marcadas: mande os ajustes ou tire as marcas' : undefined}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const r = await api<{ entregues?: number; erros?: string[] }>(`/api/offices/${office!.id}/demands/${d.id}/aprovar`, { body: {} });
                        notify(r.erros?.length ? `Aprovado, mas ${r.erros.length} peça(s) não foram entregues: ${r.erros[0]}` : r.entregues ? `Aprovado: ${r.entregues} peça(s) entregues na pasta do mês` : 'Aprovado');
                        onClose();
                      } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
                    }}><Check size={13} /> Aprovar</button>
                </div>
              </div>
            ) : (
              <p className="muted small">{active ? 'Um funcionário está trabalhando nesta demanda.' : d.stage === 'agendado' ? 'Aprovada. Agende a publicação na demanda.' : 'A revisão abre quando a demanda chegar na aprovação.'}</p>
            )}
            {past.length > 0 && (
              <ol className="stage-log">
                {[...past].reverse().map((e, i) => (
                  <li key={i} className={`r-${e.result}`}><b>{e.result === 'aprovado' ? 'Aprovado' : 'Ajustes'} · {who(e.by) ?? '—'}</b><p>{e.text}</p></li>
                ))}
              </ol>
            )}
          </aside>
        </div>
      </div>
      {viewing && (() => {
        const media = Object.values(pieces).find((l) => l.includes(viewing)) ?? (v ? ordered(v.files!).filter((f) => IMG.test(f) || VID.test(f)) : [viewing]);
        return <MediaViewer files={media} start={Math.max(0, media.indexOf(viewing))} title={d.title} onClose={() => setViewing(null)} />;
      })()}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (t: Date) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}`;

/** Agendamento da publicação de uma demanda aprovada, e o "publicado" depois de postar. */
export function PublishBox({ d }: { d: Demand }) {
  const { office, notify } = useStore();
  const [form, setForm] = useState<{ at: string; networks: Network[]; caption: string; files: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const p = d.publish;
  const url = `/api/offices/${office!.id}/demands/${d.id}`;

  const openForm = async () => {
    const draft = await api<{ files: string[]; caption: string }>(`${url}/pacote`).catch(() => ({ files: [], caption: '' }));
    const t = new Date(Date.now() + 24 * 3600_000);
    t.setHours(18, 0, 0, 0);
    setForm({
      at: p?.at ?? localInput(t), networks: p?.networks ?? [d.kind === 'video' ? 'instagram-reels' : 'instagram-feed'],
      caption: draft.caption, files: p?.files ?? draft.files,
    });
  };
  const act = async (name: string, body: object = {}) => {
    setBusy(true);
    try { await api(`${url}/${name}`, { body }); return true; } catch (e) { notify((e as Error).message); return false; } finally { setBusy(false); }
  };

  if (form) {
    return (
      <div className="publish col gap-s">
        <b className="row gap"><CalendarClock size={14} /> Agendar publicação</b>
        <label>Quando<input type="datetime-local" onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} /></label>
        <div className="publish-nets">
          {NETWORKS.map((n) => (
            <label key={n} className="check"><input type="checkbox" checked={form.networks.includes(n)}
              onChange={(e) => setForm({ ...form, networks: e.target.checked ? [...form.networks, n] : form.networks.filter((x) => x !== n) })} />{NETWORK_LABEL[n]}</label>
          ))}
        </div>
        <label>Legenda<textarea rows={5} value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} /></label>
        <div className="muted small">{form.files.length ? <>Peças: {form.files.map(base).join(', ')}</> : 'Nenhuma peça registrada: o pacote sai só com a legenda.'}</div>
        <div className="row gap end">
          <button type="button" className="ghost small" onClick={() => setForm(null)}>Cancelar</button>
          <button type="button" className="primary small" disabled={busy || !form.networks.length || !form.at}
            onClick={async () => { if (await act('agendar', form)) { setForm(null); notify('Publicação agendada no calendário'); } }}><CalendarClock size={13} /> Agendar</button>
        </div>
      </div>
    );
  }
  if (!p) {
    return (
      <div className="approval">
        <span>Aprovada. Falta agendar a publicação.</span>
        <button type="button" className="primary small" onClick={openForm}><CalendarClock size={13} /> Agendar publicação</button>
      </div>
    );
  }
  const when = new Date(p.at).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return (
    <div className={`approval ${p.status === 'publicado' ? 'done' : ''}`}>
      <span>
        {p.status === 'publicado'
          ? <>Publicado em {new Date(p.publishedAt!).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.</>
          : <>Agendada para {when} · {p.networks.map((n) => NETWORK_LABEL[n]).join(', ')}</>}
      </span>
      <div className="row gap">
        {p.folder && desktop && <button type="button" className="ghost small" title={p.folder} onClick={() => openFile(p.folder!)}><FolderOpen size={13} /> Pacote</button>}
        {p.status !== 'publicado' && <button type="button" className="ghost small" onClick={openForm}>Reagendar</button>}
        {p.status !== 'publicado' && <button type="button" className="primary small" disabled={busy} onClick={() => act('publicado')}><Megaphone size={13} /> Marcar como publicado</button>}
      </div>
    </div>
  );
}

const gb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

interface DriveDraft { ok: boolean; root: string | null; free: number; folder: string; files: { file: string; sub: string; size: number }[] }
interface DriveResult { sent: unknown[]; skipped: unknown[]; failed: { file: string; error: string }[] }

/** Botão que manda o trabalho aprovado para o Drive: a pessoa escolhe a pasta do cliente e as peças. Só copia. */
export function DriveBox({ d }: { d: Demand }) {
  const { office, notify } = useStore();
  const [draft, setDraft] = useState<DriveDraft | null>(null);
  const [folder, setFolder] = useState('');
  const [items, setItems] = useState<{ file: string; sub: string; size: number; on: boolean }[]>([]);
  const [dirs, setDirs] = useState<{ parent: string | null; dirs: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/offices/${office!.id}`;
  const last = [...(d.stageLog ?? [])].reverse().find((e) => e.drive);

  const open = async () => {
    try {
      const r = await api<DriveDraft>(`${url}/demands/${d.id}/drive`);
      setDraft(r);
      setFolder(r.folder);
      // PSD fica de fora por padrão: pesa e a equipe só precisa dele para editar
      setItems(r.files.map((f) => ({ ...f, on: !/\.psd$/i.test(f.file) })));
    } catch (e) { notify((e as Error).message); }
  };
  useEffect(() => {
    if (!draft?.ok) return;
    let alive = true;
    api<{ parent: string | null; dirs: string[] }>(`${url}/drive/pastas?rel=${encodeURIComponent(folder)}`).then((r) => alive && setDirs(r)).catch(() => alive && setDirs(null));
    return () => { alive = false; };
  }, [draft?.ok, folder, url]);

  const chosen = items.filter((i) => i.on);
  const size = chosen.reduce((n, i) => n + i.size, 0);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<DriveResult>(`${url}/demands/${d.id}/drive`, { body: { folder, items: chosen.map(({ file, sub }) => ({ file, sub })) } });
      notify(r.failed.length ? `${r.sent.length} enviado(s), ${r.failed.length} com erro: ${r.failed[0].error}` : r.sent.length ? `${r.sent.length} arquivo(s) no Drive` : 'Esses arquivos já estavam no Drive');
      if (!r.failed.length) setDraft(null);
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };

  if (!draft) {
    return (
      <div className={`approval ${last ? 'done' : ''}`}>
        <span>{last ? last.text : 'Envie as peças aprovadas para a equipe no Drive.'}</span>
        <button type="button" className={last ? 'ghost small' : 'primary small'} onClick={open}><CloudUpload size={13} /> Enviar ao Drive</button>
      </div>
    );
  }
  if (!draft.ok) {
    return (
      <div className="approval">
        <span>{draft.root ? `Não encontrei a pasta do Drive (${draft.root}). O Google Drive para computador está aberto?` : 'Defina a pasta do Drive em Ajustes > Pastas do escritório.'}</span>
        <button type="button" className="ghost small" onClick={() => setDraft(null)}>Fechar</button>
      </div>
    );
  }
  const go = (name: string) => setFolder(folder ? `${folder}/${name}` : name);
  return (
    <div className="publish col gap-s">
      <b className="row gap"><CloudUpload size={14} /> Enviar ao Drive</b>
      <label>Pasta do cliente no Drive<input className="mono" value={folder} spellCheck={false} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} onChange={(e) => setFolder(e.target.value)} /></label>
      {dirs && (dirs.parent !== null || dirs.dirs.length > 0) && (
        <div className="drive-dirs">
          {dirs.parent !== null && <button type="button" className="chip" onClick={() => setFolder(dirs.parent!)}><CornerLeftUp size={12} /> Voltar</button>}
          {dirs.dirs.map((n) => <button type="button" key={n} className="chip" onClick={() => go(n)}>{n}</button>)}
        </div>
      )}
      {dirs && !dirs.dirs.length && dirs.parent !== null && <p className="muted small" style={{ margin: 0 }}>Se esta pasta ainda não existir, ela é criada no envio.</p>}
      {items.length === 0 && <p className="muted small" style={{ margin: 0 }}>Nenhuma peça registrada nesta demanda.</p>}
      {items.map((it, i) => (
        <div key={it.file} className="drive-file">
          <label className="check"><input type="checkbox" checked={it.on} onChange={(e) => setItems(items.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))} /><span className="truncate" title={it.file}>{base(it.file)}</span></label>
          <input className="mono" aria-label={`Subpasta de ${base(it.file)}`} value={it.sub} spellCheck={false} disabled={!it.on} onChange={(e) => setItems(items.map((x, k) => (k === i ? { ...x, sub: e.target.value } : x)))} />
        </div>
      ))}
      <div className={`small ${size > draft.free ? 'st-erro' : 'muted'}`}>{gb(size)} no envio · {gb(draft.free)} livres no Drive. Nada é apagado nem sobrescrito lá.</div>
      <div className="row gap end">
        <button type="button" className="ghost small" onClick={() => setDraft(null)}>Cancelar</button>
        <button type="button" className="primary small" disabled={busy || !chosen.length || !folder.trim() || size > draft.free} onClick={send}><CloudUpload size={13} /> {busy ? 'Enviando…' : `Enviar ${chosen.length} arquivo(s)`}</button>
      </div>
    </div>
  );
}
