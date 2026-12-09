import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Clapperboard, Loader2, Minus, Play, Plus, Send, Sparkles, Square, Upload } from 'lucide-react';
import { useStore } from '../lib/store';
import { api, getToken } from '../lib/api';
import type { MotionProject } from './MotionStudio';
import { MotionLibrary, useCatalog } from './MotionLibrary';
import { ImagemPanel } from './MotionImage';

/**
 * Escolha de take por frase e estilo de legenda, ao lado da prévia do HyperFrames. O funcionário decupa (takes.json) e
 * o Office monta: cada escolha aqui reescreve o projeto, e a prévia ao lado atualiza sozinha.
 */

interface Word { p: string; ini: number; fim: number }
interface Take { id: string; arquivo: string; inicio: number; fim: number; fala?: string; nota?: string; palavras?: Word[] }
type CamTipo = 'nenhum' | 'zoom-lento' | 'punch' | 'afastar' | 'tremida';
interface Frase { id: string; texto: string; takes: Take[]; recomendado?: string; escolhido?: string; ajuste?: { ini: number; fim: number }; camera?: { tipo: CamTipo; forca?: number } }
export interface Imagem { preset?: string; intensidade?: number; ajuste?: Record<string, number>; acabamento?: Record<string, number>; grading?: { adjust?: Record<string, number>; details?: Record<string, number> } }
interface Estilo { slug: string; nome: string; descricao?: string; css: string; status?: string; erro?: string; animacao?: string }
export interface TakesState {
  takes: { frases: Frase[]; estilo?: string | null; imagem?: Imagem | null } | null;
  slots?: { id: string; ini: number; fim: number; take: string }[];
  total?: number;
  estilos: Estilo[];
}

const sec = (n: number) => `${n.toFixed(1).replace('.', ',')} s`;

export function TakesPanel({ p }: { p: MotionProject }) {
  const office = useStore((s) => s.office)!;
  const notify = useStore((s) => s.notify);
  const base = `/api/offices/${office.id}/motion`;
  const [st, setSt] = useState<TakesState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<'takes' | 'legenda' | 'imagem' | 'biblioteca'>('takes');
  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const stopAt = useRef<number>(0);

  const load = useCallback(async () => {
    try { setSt(await api(`${base}/takes?dir=${encodeURIComponent(p.dir)}`)); setErr(null); } catch (e) { setErr((e as Error).message); }
  }, [base, p.dir]);
  useEffect(() => { load(); }, [load]);

  const post = async (what: string, body: object, key: string) => {
    setBusy(key);
    let ok = true;
    try { setSt(await api(`${base}/takes/${what}`, { body: { dir: p.dir, ...body } })); } catch (e) { notify((e as Error).message); ok = false; }
    setBusy(null);
    return ok;
  };
  const applyCaption = st?.takes ? async (name: string) => {
    const ok = await post('estilo', { estilo: `hf:${name}` }, `est:hf:${name}`);
    if (ok) notify('Legenda aplicada. A prévia atualiza em instantes.');
    return ok;
  } : undefined;

  /** Toca só o trecho do take (um player para o painel inteiro). */
  const switching = useRef(false);
  const [stageHost, setStageHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const find = () => setStageHost(document.getElementById('take-stage'));
    find();
    const t = setInterval(find, 1000);
    return () => clearInterval(t);
  }, []);
  const play = (f: Frase, t: Take) => {
    const v = player.current;
    if (!v) return;
    const key = `${f.id}:${t.id}`;
    if (playing === key) { v.pause(); setPlaying(null); return; }
    const aj = f.escolhido === t.id || (!f.escolhido && f.recomendado === t.id) ? f.ajuste : undefined;
    const src = `${base}/takes/arquivo?dir=${encodeURIComponent(p.dir)}&rel=${encodeURIComponent(t.arquivo)}`;
    const start = Math.max(0, t.inicio + (aj?.ini ?? 0));
    stopAt.current = t.fim + (aj?.fim ?? 0);
    // trocar o arquivo dispara um "pause" atrasado do take anterior: sem esta trava ele escondia o vídeo e ficava só o áudio
    const go = () => { v.currentTime = start; v.play().catch(() => { switching.current = false; }); };
    switching.current = true;
    if (v.dataset.src !== src) { v.dataset.src = src; v.src = src; v.onloadedmetadata = go; } else go();
    setPlaying(key);
  };
  const onTime = () => {
    const v = player.current;
    if (v && playing && v.currentTime >= stopAt.current) { v.pause(); setPlaying(null); }
  };

  /** Fecha o vídeo: o funcionário recebe as escolhas (e o que diferiu da recomendação dele), renderiza e segue. */
  const finish = async () => {
    if (!st?.takes || !p.clientId) return;
    const lines = st.takes.frases.map((f) => {
      const chosen = f.escolhido ?? f.recomendado ?? f.takes[0].id;
      const diff = f.recomendado && chosen !== f.recomendado ? ` (você tinha recomendado ${f.recomendado})` : '';
      const aj = f.ajuste && (f.ajuste.ini || f.ajuste.fim) ? `, corte fino início ${f.ajuste.ini >= 0 ? '+' : ''}${f.ajuste.ini} s / fim ${f.ajuste.fim >= 0 ? '+' : ''}${f.ajuste.fim} s` : '';
      return `- ${f.id} "${f.texto.slice(0, 60)}": ${chosen}${diff}${aj}`;
    });
    const trocas = st.takes.frases.filter((f) => f.recomendado && (f.escolhido ?? f.recomendado) !== f.recomendado).length;
    const text = `Fechei os takes do vídeo "${p.name}" no Estúdio (${p.dir}).\n${lines.join('\n')}\n\n${trocas ? `Troquei ${trocas} take${trocas > 1 ? 's' : ''} que você recomendou: veja o que esses takes têm de diferente e registre o padrão na skill de edição para errar menos. ` : ''}Renderize este vídeo pelo segundo plano e, quando terminar, siga para o próximo vídeo da lista.`;
    setBusy('fim');
    try {
      await api(`/api/offices/${office.id}/clients/${p.clientId}/conversa`, { body: { text } });
      notify('Escolhas enviadas para a conversa do cliente. O funcionário renderiza e segue para o próximo.');
    } catch (e) { notify((e as Error).message); }
    setBusy(null);
  };

  if (err) return <aside className="takes-panel"><span className="error">{err}</span></aside>;
  if (!st) return <aside className="takes-panel"><Loader2 className="spin" size={16} /></aside>;

  return (
    <aside className="takes-panel">
      <div className="takes-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'takes'} className={tab === 'takes' ? 'active' : ''} onClick={() => setTab('takes')}>Takes</button>
        <button role="tab" aria-selected={tab === 'legenda'} className={tab === 'legenda' ? 'active' : ''} onClick={() => setTab('legenda')}>Legenda</button>
        <button role="tab" aria-selected={tab === 'imagem'} className={tab === 'imagem' ? 'active' : ''} onClick={() => setTab('imagem')}>Imagem</button>
        <button role="tab" aria-selected={tab === 'biblioteca'} className={tab === 'biblioteca' ? 'active' : ''} onClick={() => setTab('biblioteca')}>Biblioteca</button>
      </div>
      {(() => {
        const [fid, tid] = playing?.split(':') ?? [];
        const f = st.takes?.frases.find((x) => x.id === fid);
        const t = f?.takes.find((x) => x.id === tid);
        const video = <video ref={player} className="takes-player" onTimeUpdate={onTime} onPlaying={() => { switching.current = false; }} onPause={() => { if (!switching.current) setPlaying(null); }} playsInline controls={!!playing} />;
        const box = (
          <div className="take-stage" hidden={!playing}>
            <div className="take-stage-head">
              <b>{f ? `${f.id} · ${t?.id}` : ''}</b>
              <span className="truncate">{t?.fala ?? f?.texto ?? ''}</span>
              <button className="icon" title="Fechar o take" onClick={() => { player.current?.pause(); setPlaying(null); }}><Square size={13} /></button>
            </div>
            {video}
          </div>
        );
        // grande, por cima da prévia; sem o editor aberto, no topo do painel
        return stageHost ? createPortal(box, stageHost) : box;
      })()}
      {tab === 'biblioteca' ? <MotionLibrary p={p} applyCaption={applyCaption} /> : tab === 'imagem' ? <ImagemPanel st={st} p={p} onState={setSt} /> : tab === 'takes' ? (
        !st.takes ? (
          <div className="takes-empty">
            <Clapperboard size={20} />
            <b>Sem escolha de takes neste projeto</b>
            <span className="muted small">Peça na conversa do cliente: "monta este vídeo com os takes para eu escolher no Estúdio". O funcionário decupa cada frase e o painel aparece aqui.</span>
          </div>
        ) : (
          <>
            <div className="takes-head">
              <span className="muted small">{st.takes.frases.length} frases · {sec(st.total ?? 0)}. Clique num take para ouvir; "Usar" coloca no vídeo.</span>
            </div>
            <ol className="takes-list">
              {st.takes.frases.map((f) => {
                const slot = st.slots?.find((s) => s.id === f.id);
                const chosen = slot?.take ?? f.escolhido ?? f.recomendado ?? f.takes[0].id;
                return (
                  <li key={f.id} className="takes-frase">
                    <div className="takes-frase-head">
                      <span className="mono small muted">{slot ? `${sec(slot.ini)}` : f.id}</span>
                      <b>{f.texto}</b>
                    </div>
                    {f.takes.map((t, i) => {
                      const on = t.id === chosen;
                      const key = `${f.id}:${t.id}`;
                      return (
                        <div key={t.id} className={`take-row ${on ? 'on' : ''}`}>
                          <button type="button" className="icon take-play" aria-label={`Ouvir o take ${i + 1}`} onClick={() => play(f, t)}>
                            {playing === key ? <Square size={12} /> : <Play size={12} />}
                          </button>
                          <div className="take-info">
                            <span className="take-name">
                              Take {i + 1} <span className="muted small">{sec(t.fim - t.inicio)}</span>
                              {f.recomendado === t.id && <span className="take-badge" title="O funcionário recomendou este">IA</span>}
                            </span>
                            {t.fala && t.fala !== f.texto && <span className="small take-fala">"{t.fala}"</span>}
                            {t.nota && <span className="small muted">{t.nota}</span>}
                          </div>
                          {on ? <span className="take-in"><Check size={13} /> No vídeo</span>
                            : <button type="button" className="small" disabled={!!busy} onClick={() => post('escolher', { frase: f.id, take: t.id }, key)}>
                              {busy === key ? <Loader2 className="spin" size={12} /> : 'Usar'}
                            </button>}
                        </div>
                      );
                    })}
                    <Ajuste f={f} busy={busy === `aj:${f.id}`} onChange={(ini, fim) => post('ajuste', { frase: f.id, ini, fim }, `aj:${f.id}`)} />
                    <Camera f={f} busy={busy === `cam:${f.id}`} onChange={(tipo, forca) => post('camera', { frase: f.id, tipo, forca }, `cam:${f.id}`)} />
                  </li>
                );
              })}
            </ol>
            <button className="primary takes-finish" disabled={!!busy || !p.clientId} onClick={finish} title={p.clientId ? 'Manda as escolhas para o funcionário, que renderiza e segue para o próximo vídeo' : 'Projeto sem cliente'}>
              {busy === 'fim' ? <Loader2 className="spin" size={14} /> : <Send size={14} />} Pronto: renderizar e seguir
            </button>
          </>
        )
      ) : (
        <Legendas st={st} p={p} busy={busy} onPick={(slug) => post('estilo', { estilo: slug }, `est:${slug}`)} onCreated={load} />
      )}
    </aside>
  );
}

/** Corte fino do take escolhido: início e fim em passos de 0,1 s. */
function Ajuste({ f, busy, onChange }: { f: Frase; busy: boolean; onChange: (ini: number, fim: number) => void }) {
  const ini = f.ajuste?.ini ?? 0, fim = f.ajuste?.fim ?? 0;
  const step = (a: number, b: number) => onChange(Math.round((ini + a) * 10) / 10, Math.round((fim + b) * 10) / 10);
  const fmt = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1).replace('.', ',')}`;
  return (
    <div className="take-adjust">
      <span className="small muted">Início</span>
      <button type="button" className="icon" disabled={busy} aria-label="Começar 0,1 s antes" title="Começar 0,1 s antes" onClick={() => step(-0.1, 0)}><Minus size={11} /></button>
      <span className="mono small">{fmt(ini)}</span>
      <button type="button" className="icon" disabled={busy} aria-label="Começar 0,1 s depois" title="Começar 0,1 s depois" onClick={() => step(0.1, 0)}><Plus size={11} /></button>
      <span className="small muted" style={{ marginLeft: 8 }}>Fim</span>
      <button type="button" className="icon" disabled={busy} aria-label="Terminar 0,1 s antes" title="Terminar 0,1 s antes" onClick={() => step(0, -0.1)}><Minus size={11} /></button>
      <span className="mono small">{fmt(fim)}</span>
      <button type="button" className="icon" disabled={busy} aria-label="Terminar 0,1 s depois" title="Terminar 0,1 s depois" onClick={() => step(0, 0.1)}><Plus size={11} /></button>
      {busy && <Loader2 className="spin" size={12} />}
    </div>
  );
}

/** Amostra do estilo: o CSS dele aplicado a uma frase de exemplo, isolado da página. */
function Amostra({ css }: { css: string }) {
  const doc = `<!doctype html><html><head><style>html,body{margin:0;height:100%;background:linear-gradient(160deg,#3a3f47,#15171a);display:flex;align-items:center;justify-content:center;overflow:hidden}
.linha{display:inline-block;text-align:center;white-space:nowrap;font-family:Inter,system-ui,sans-serif;transform:scale(.16);transform-origin:center}.pal{display:inline-block}
${css.replace(/<\/style/gi, '')}</style></head><body><div class="linha"><span class="pal">o</span> <span class="pal dest">ano</span></div></body></html>`;
  return <iframe className="style-sample" sandbox="" srcDoc={doc} title="Amostra do estilo" />;
}

function Legendas({ st, p, busy, onPick, onCreated }: { st: TakesState; p: MotionProject; busy: string | null; onPick: (slug: string | null) => void; onCreated: () => void }) {
  const office = useStore((s) => s.office)!;
  const notify = useStore((s) => s.notify);
  const current = st.takes?.estilo ?? null;
  const [creating, setCreating] = useState(false);
  const [nome, setNome] = useState('');
  const [desc, setDesc] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const base = `/api/offices/${office.id}/motion`;

  const create = async () => {
    if (!nome.trim() || !files.length) return;
    setSending(true);
    try {
      const { slug, pasta } = await api<{ slug: string; pasta: string }>(`${base}/estilos`, { body: { nome: nome.trim(), descricao: desc.trim() || undefined } });
      for (const f of files) {
        const res = await fetch(`${base}/estilos/${encodeURIComponent(slug)}/referencia?nome=${encodeURIComponent(f.name)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) }, body: f,
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Falha ao enviar ${f.name}`);
      }
      if (p.clientId) {
        const text = `Monte o estilo de legenda "${nome.trim()}" a partir das referências que enviei em ${pasta}\\referencias${desc.trim() ? ` (o que quero: ${desc.trim()})` : ''}. Siga a regra da casa "Estilo de legenda": olhe cada referência (vídeo: assista com a skill assistir-video), escreva o estilo.json nessa pasta com status "pronto" e coloque as fontes em ${pasta}\\fontes. Quando terminar, me diga em poucas linhas como ficou.`;
        await api(`/api/offices/${office.id}/clients/${p.clientId}/conversa`, { body: { text } });
        notify('Referências enviadas. O funcionário monta o estilo e ele aparece aqui quando ficar pronto.');
      } else notify('Referências salvas na biblioteca. Peça numa conversa de cliente para montar o estilo.');
      setCreating(false); setNome(''); setDesc(''); setFiles([]);
      onCreated();
    } catch (e) { notify((e as Error).message); }
    setSending(false);
  };

  return (
    <div className="legend-panel">
      {!st.takes && <p className="muted small">Este projeto não tem takes.json: o estilo vale quando o projeto for montado com takes.</p>}
      <button type="button" className={`style-row ${current === null ? 'on' : ''}`} disabled={!st.takes || !!busy} onClick={() => onPick(null)}>
        <div className="style-info"><b>Legenda do funcionário</b><span className="small muted">O Office não mexe na legenda deste projeto.</span></div>
        {current === null && <Check size={14} />}
      </button>
      {st.estilos.map((e) => {
        const ready = !e.erro && e.status !== 'aguardando' && !!e.css;
        return (
          <button type="button" key={e.slug} className={`style-row ${current === e.slug ? 'on' : ''}`} disabled={!st.takes || !ready || !!busy} onClick={() => onPick(e.slug)}>
            {ready ? <Amostra css={e.css} /> : <span className="style-sample pending">{e.erro ? '!' : <Loader2 className="spin" size={14} />}</span>}
            <div className="style-info">
              <b>{e.nome}</b>
              <span className="small muted">{e.erro ? `estilo.json com problema: ${e.erro}` : e.status === 'aguardando' ? 'sendo montado a partir das referências' : e.descricao || e.animacao || ''}</span>
            </div>
            {busy === `est:${e.slug}` ? <Loader2 className="spin" size={14} /> : current === e.slug ? <Check size={14} /> : null}
          </button>
        );
      })}
      <HfCaptions current={current} disabled={!st.takes || !!busy} busy={busy} onPick={(name) => onPick(`hf:${name}`)} />
      {!creating ? (
        <button type="button" className="ghost" onClick={() => setCreating(true)}><Sparkles size={14} /> Novo estilo a partir de referências</button>
      ) : (
        <div className="style-new">
          <label className="small">Nome do estilo<input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Verde serifado do Adriano" maxLength={80} /></label>
          <label className="small">O que você quer dele (opcional)<textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} maxLength={600} placeholder="Ex.: igual ao do reel, mas com o verde da marca" /></label>
          <label className="small style-files">
            <Upload size={14} /> {files.length ? `${files.length} referência${files.length > 1 ? 's' : ''}: ${files.map((f) => f.name).join(', ').slice(0, 80)}` : 'Escolher prints ou vídeos de referência'}
            <input type="file" multiple accept="image/*,video/*" onChange={(e) => setFiles([...(e.target.files ?? [])])} hidden />
          </label>
          <div className="row gap">
            <button className="primary" disabled={sending || !nome.trim() || !files.length} onClick={create}>{sending ? <Loader2 className="spin" size={14} /> : <Send size={14} />} Enviar para montar</button>
            <button className="ghost" disabled={sending} onClick={() => setCreating(false)}>Cancelar</button>
          </div>
          {!p.clientId && <span className="small muted">Projeto sem cliente: as referências ficam na biblioteca e você pede o estilo numa conversa.</span>}
        </div>
      )}
    </div>
  );
}

/** Legendas prontas do HyperFrames que o Office preenche sozinho com as palavras dos takes (aplica na hora). */
function HfCaptions({ current, disabled, busy, onPick }: { current: string | null; disabled: boolean; busy: string | null; onPick: (name: string) => void }) {
  const office = useStore((s) => s.office)!;
  const { items } = useCatalog(office.id);
  const auto = (items ?? []).filter((i) => i.auto);
  if (!auto.length) return null;
  return (
    <>
      <span className="small muted legend-sep">Do HyperFrames · aplica na hora</span>
      {auto.map((i) => {
        const id = `hf:${i.name}`;
        return (
          <button type="button" key={i.name} className={`style-row ${current === id ? 'on' : ''}`} disabled={disabled} onClick={() => onPick(i.name)}>
            {i.preview?.poster ? <img className="style-sample" src={i.preview.poster} alt="" loading="lazy" style={{ objectFit: 'cover' }} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /> : <span className="style-sample pending">Aa</span>}
            <div className="style-info"><b>{i.title.replace(/^Caption\s*/i, '')}</b><span className="small muted">{i.description}</span></div>
            {busy === `est:${id}` ? <Loader2 className="spin" size={14} /> : current === id ? <Check size={14} /> : null}
          </button>
        );
      })}
    </>
  );
}

const CAMERAS: { id: CamTipo; label: string }[] = [
  { id: 'nenhum', label: 'Sem movimento' },
  { id: 'zoom-lento', label: 'Zoom lento' },
  { id: 'punch', label: 'Punch (corte de zoom)' },
  { id: 'afastar', label: 'Afastar' },
  { id: 'tremida', label: 'Câmera na mão' },
];
const FORCAS = [{ v: 0.6, label: 'leve' }, { v: 1, label: 'média' }, { v: 1.8, label: 'forte' }];

/** Movimento de câmera da frase: o Office anima no tempo dela e refaz quando o take muda de duração. */
function Camera({ f, busy, onChange }: { f: Frase; busy: boolean; onChange: (tipo: CamTipo, forca?: number) => void }) {
  const tipo = f.camera?.tipo ?? 'nenhum';
  const forca = f.camera?.forca ?? 1;
  return (
    <div className="take-adjust take-camera">
      <span className="small muted">Câmera</span>
      <select value={tipo} disabled={busy} aria-label="Movimento de câmera" onChange={(e) => onChange(e.target.value as CamTipo, forca)}>
        {CAMERAS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      {tipo !== 'nenhum' && (
        <select value={String(FORCAS.reduce((a, b) => (Math.abs(b.v - forca) < Math.abs(a.v - forca) ? b : a)).v)} disabled={busy} aria-label="Força do movimento" onChange={(e) => onChange(tipo, Number(e.target.value))}>
          {FORCAS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
        </select>
      )}
      {busy && <Loader2 className="spin" size={12} />}
    </div>
  );
}
