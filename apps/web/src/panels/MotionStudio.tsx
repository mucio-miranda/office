import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, ArrowLeft, Clapperboard, Download, Film, X, FolderOpen, ListVideo, Loader2, Maximize2, Minimize2, Radio, RefreshCw, Square } from 'lucide-react';
import { usePersisted } from '../lib/persisted';
import { TakesPanel } from './TakesPanel';
import { MotionAsk } from './MotionAsk';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { desktop } from '../lib/desktop';
import { usePage } from '../lib/page';

/**
 * Projetos de vídeo do HyperFrames (vídeo feito de HTML) nas pastas de trabalho dos clientes. Qualquer sessão edita,
 * várias ao mesmo tempo; aqui aparecem os que estão com a prévia aberta (ao vivo) e os mais recentes. Clicar abre o
 * editor do HyperFrames dentro do Estúdio, servido pelo próprio Office (funciona também pela rede e pelo túnel).
 */
export interface MotionProject {
  key: string; name: string; dir: string; clientId: string | null; clientName: string | null;
  mtime: number; live: boolean; port: number | null;
  archived?: boolean;
}
interface MotionState { installed: boolean; version: string; projects: MotionProject[] }

const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 3600) return `há ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86_400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86_400)} d`;
};

/** Lista de projetos (atualiza a cada 15 s para mostrar quem acabou de abrir uma prévia). */
export function useMotion() {
  const officeId = useStore((s) => s.office?.id);
  const [state, setState] = useState<MotionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (fresh = false) => {
    if (!officeId) return;
    try { setState(await api(`/api/offices/${officeId}/motion${fresh ? '?fresh=1' : ''}`)); setError(null); } catch (e) { setError((e as Error).message); }
  }, [officeId]);
  useEffect(() => {
    load();
    const t = setInterval(() => load(), 15_000);
    return () => clearInterval(t);
  }, [load]);
  return { state, error, reload: load };
}

/** Itens da barra lateral do Estúdio: ao vivo e os recentes (os 6 mais novos). */
export function MotionSideList({ motion, active, onOpen, onHome }: {
  motion: ReturnType<typeof useMotion>; active: string | null; onOpen: (p: MotionProject) => void; onHome: () => void;
}) {
  const [cliente] = usePersisted<string>('office.motion.cliente', '');
  const all = motion.state?.projects ?? [];
  const projects = all.filter((p) => p.live || (!p.archived && (!cliente || p.clientId === cliente)));
  const live = projects.filter((p) => p.live);
  const recent = projects.filter((p) => !p.live).slice(0, 6);
  return (
    <>
      <button className={`tl-item ${active === 'home' ? 'active' : ''}`} onClick={onHome} style={{ marginTop: 8 }}>
        <b className="row gap"><Clapperboard size={13} /> Projetos de vídeo</b>
        <small>{!motion.state ? 'procurando…' : !motion.state.installed ? 'HyperFrames não instalado' : `${live.length} ao vivo · ${projects.length} no total`}</small>
      </button>
      {live.map((p) => (
        <button key={p.key} className={`tl-item ${active === p.key ? 'active' : ''}`} onClick={() => onOpen(p)}>
          <b className="row gap"><Radio size={13} /> {p.name}</b>
          <small className="st-rodando"><span className="status-dot" />{p.clientName ?? 'sem cliente'} · ao vivo</small>
        </button>
      ))}
      {recent.map((p) => (
        <button key={p.key} className={`tl-item ${active === p.key ? 'active' : ''}`} onClick={() => onOpen(p)}>
          <b>{p.name}</b>
          <small>{p.clientName ?? 'sem cliente'} · {ago(p.mtime)}</small>
        </button>
      ))}
    </>
  );
}

/** Tela inicial: cartões dos projetos ao vivo e de todos os recentes. */
export function MotionHome({ motion, onOpen }: { motion: ReturnType<typeof useMotion>; onOpen: (p: MotionProject) => void }) {
  const office = useStore((s) => s.office);
  const [installing, setInstalling] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cliente, setCliente] = usePersisted<string>('office.motion.cliente', '');
  const [verArquivados, setVerArquivados] = useState(false);
  const s = motion.state;
  if (!s) return <div className="studio-empty">{motion.error ? <span className="error">{motion.error}</span> : <Loader2 className="spin" size={20} />}</div>;
  if (!s.installed) {
    return (
      <div className="studio-empty">
        <div className="stack" style={{ alignItems: 'center', maxWidth: 460 }}>
          <Clapperboard size={28} />
          <b>Editor de vídeo HyperFrames</b>
          <span>Vídeo feito de HTML: legendas animadas, vinhetas, títulos e gráficos. Roda neste computador, sem conta e sem nuvem
            (telemetria desligada). Instala a versão {s.version} na pasta de ferramentas do Office.</span>
          {err && <span className="error">{err}</span>}
          <button className="primary" disabled={installing} onClick={async () => {
            setInstalling(true); setErr(null);
            try { await api(`/api/offices/${office!.id}/motion/install`, { body: {} }); await motion.reload(true); } catch (e) { setErr((e as Error).message); }
            setInstalling(false);
          }}>{installing ? <><Loader2 className="spin" size={14} /> Instalando (1 a 3 min)</> : <><Download size={14} /> Instalar HyperFrames</>}</button>
        </div>
      </div>
    );
  }
  const clientes = [...new Map(s.projects.filter((p) => p.clientId).map((p) => [p.clientId!, p.clientName ?? ''])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  const doCliente = (p: MotionProject) => !cliente || p.clientId === cliente;
  const shown = s.projects.filter((p) => doCliente(p) && (verArquivados ? p.archived : !p.archived || p.live));
  const live = verArquivados ? [] : shown.filter((p) => p.live);
  const recent = verArquivados ? shown : shown.filter((p) => !p.live);
  const nArq = s.projects.filter((p) => p.archived && doCliente(p)).length;
  const arquivar = async (p: MotionProject, arquivado: boolean) => {
    try { await api(`/api/offices/${office!.id}/motion/arquivar`, { body: { dir: p.dir, arquivado } }); await motion.reload(true); }
    catch (e) { setErr((e as Error).message); }
  };
  const card = (p: MotionProject) => (
    <div key={p.key} className="motion-card-wrap">
      <button className="motion-card" onClick={() => onOpen(p)} title={p.dir}>
        <span className="motion-card-top">
          {p.live ? <span className="st-rodando row gap"><span className="status-dot" />ao vivo</span> : <span className="muted">{ago(p.mtime)}</span>}
        </span>
        <b>{p.name}</b>
        <small>{p.clientName ?? 'sem cliente'}</small>
      </button>
      {p.clientId && (
        <button className="icon motion-card-arq" onClick={() => arquivar(p, !p.archived)}
          title={p.archived ? 'Desarquivar (volta para a lista)' : 'Arquivar (some da lista; os arquivos continuam na pasta)'}
          aria-label={p.archived ? `Desarquivar ${p.name}` : `Arquivar ${p.name}`}>
          {p.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
        </button>
      )}
    </div>
  );
  return (
    <div className="motion-home">
      <div className="row gap" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Projetos de vídeo</h2>
        <div className="row gap">
          <select className="motion-filter" value={cliente} onChange={(e) => setCliente(e.target.value)} aria-label="Filtrar por cliente">
            <option value="">Todos os clientes</option>
            {clientes.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
          <button className={verArquivados ? 'primary' : 'ghost'} onClick={() => setVerArquivados(!verArquivados)} aria-pressed={verArquivados}>
            <Archive size={14} /> Arquivados{nArq ? ` (${nArq})` : ''}
          </button>
          <button className="ghost" onClick={() => motion.reload(true)} title="Procurar de novo nas pastas dos clientes"><RefreshCw size={14} /> Atualizar</button>
        </div>
      </div>
      {err && <span className="error">{err}</span>}
      <p className="muted" style={{ margin: 0 }}>Qualquer conversa de cliente pode criar e editar um projeto (skill <code>hyperframes</code>), na pasta
        <code> TRABALHOS</code> do cliente. Os que estão com a prévia aberta aparecem ao vivo.</p>
      {live.length > 0 && <><div className="section-label">Ao vivo</div><div className="motion-grid">{live.map(card)}</div></>}
      <div className="section-label">{verArquivados ? 'Arquivados' : 'Recentes'}</div>
      {recent.length ? <div className="motion-grid">{recent.map(card)}</div>
        : verArquivados ? <span className="muted">Nenhum projeto arquivado{cliente ? ' deste cliente' : ''}.</span>
        : <span className="muted">Nenhum projeto ainda. Peça numa conversa de cliente: "faz uma vinheta/legenda animada com o HyperFrames".</span>}
    </div>
  );
}

/** O editor do HyperFrames dentro do Estúdio. */
/**
 * Endereço do editor do HyperFrames. No mesmo endereço do Office ele dividia a linha de execução com o Office (mapa,
 * conversas ao vivo) e o vídeo travava ou nem aparecia na prévia. Neste computador o Office responde por 127.0.0.1 e
 * por localhost, que o navegador trata como sites diferentes: o editor abre no outro e ganha um processo só dele.
 * Pela rede e pelo túnel não há outro nome: fica no mesmo endereço.
 */
function isolated(path: string) {
  const { protocol, hostname, port } = location;
  const other = hostname === '127.0.0.1' ? 'localhost' : hostname === 'localhost' ? '127.0.0.1' : null;
  return other ? `${protocol}//${other}${port ? `:${port}` : ''}${path}` : path;
}

interface ExportJob { out: string; status: 'rodando' | 'pronto' | 'falhou' | 'cancelado'; progress: number; stage: string; error?: string; startedAt: number; endedAt?: number }

/**
 * Exportar MP4 pelo Office: render rápido no servidor (quadros em paralelo e placa de vídeo), bem mais rápido que o
 * Export do editor. Continua se a pessoa trocar de aba; o arquivo sai na pasta renders do projeto.
 */
function ExportButton({ p }: { p: MotionProject }) {
  const office = useStore((s) => s.office)!;
  const notify = useStore((s) => s.notify);
  const [job, setJob] = useState<ExportJob | null>(null);
  const base = `/api/offices/${office.id}/motion/exportar`;
  const poll = useCallback(async () => {
    try { const r = await api<{ job: ExportJob | null }>(`${base}?${new URLSearchParams({ dir: p.dir })}`); setJob(r.job); } catch { /* segue */ }
  }, [base, p.dir]);
  useEffect(() => { poll(); }, [poll]);
  useEffect(() => {
    if (job?.status !== 'rodando') return;
    const t = setInterval(poll, 2000);
    return () => clearInterval(t);
  }, [job?.status, poll]);
  const start = async () => {
    try { setJob(await api<ExportJob>(base, { body: { dir: p.dir } })); } catch (e) { notify((e as Error).message); }
  };
  const mins = (j: ExportJob) => { const s = Math.round(((j.endedAt ?? Date.now()) - j.startedAt) / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
  if (job?.status === 'rodando') return (
    <span className="row gap export-run" title={job.stage}>
      <Loader2 className="spin" size={14} /> Exportando {job.progress}%
      <button className="icon" aria-label="Cancelar export" title="Cancelar export" onClick={async () => { try { setJob(await api<ExportJob>(base, { body: { dir: p.dir, cancelar: true } })); } catch { /* segue */ } }}><X size={13} /></button>
    </span>
  );
  return (
    <>
      {job?.status === 'pronto' && (
        <button className="ghost" title={`${job.out}\nExportado em ${mins(job)}`} onClick={() => desktop ? desktop.openPath(job.out) : notify(job.out)}>
          <Film size={14} /> Abrir MP4
        </button>
      )}
      {job?.status === 'falhou' && <span className="error small" title={job.error}>Export falhou</span>}
      <button className="ghost" onClick={start} title="Gera o MP4 final na pasta renders do projeto, bem mais rápido que o Export do editor. Continua se você trocar de aba.">
        <Download size={14} /> Exportar MP4
      </button>
    </>
  );
}

export function MotionEditor({ p, onBack, onStopped }: { p: MotionProject; onBack: () => void; onStopped: () => void }) {
  const office = useStore((s) => s.office);
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // painel de takes e legenda ao lado da prévia (fica aberto ou fechado como a pessoa deixou)
  const [side, setSide] = usePersisted<boolean>('office.motion.takes', true);
  const frame = useRef<HTMLIFrameElement>(null);
  // a aba do Estúdio fica viva por trás das outras (projeto aberto e Export em andamento continuam): ao sair dela, pausa
  // o que estiver tocando, aqui e dentro do editor (que fica em outro endereço e ouve o pedido pelo gancho do servidor)
  const { active } = usePage();
  useEffect(() => {
    if (active) return;
    setFull(false);
    document.querySelectorAll<HTMLMediaElement>('.motion-editor video, .motion-editor audio').forEach((m) => m.pause());
    try { frame.current?.contentWindow?.postMessage({ officePause: true }, '*'); } catch { /* editor fechado */ }
  }, [active]);
  // "Recarregar prévia": a prévia do HyperFrames ficava presa na versão de quando abriu (recarga estourava o tempo)
  const [nonce, setNonce] = useState(0);
  const [warming, setWarming] = useState(false);
  const reloadPreview = async () => {
    setWarming(true);
    try { await api(`/api/offices/${office!.id}/motion/aquecer`, { body: { dir: p.dir } }); } catch { /* recarrega mesmo assim */ }
    setWarming(false);
    setNonce((n) => n + 1);
  };
  // largura do painel lateral: arrasta a divisória (como entre a prévia e o Design do HyperFrames); lembrada aqui
  const [sideW, setSideW] = usePersisted<string>('office.motion.sideW', '360');
  const [resizing, setResizing] = useState(false);
  const width = Math.min(900, Math.max(280, Number(sideW) || 360));
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w0 = width;
    setResizing(true);
    const move = (ev: PointerEvent) => setSideW(String(Math.round(Math.min(900, Math.max(280, w0 + (x0 - ev.clientX))))));
    const up = () => { setResizing(false); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const nudge = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); setSideW(String(Math.min(900, width + 20))); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setSideW(String(Math.max(280, width - 20))); }
  };
  // tela cheia: o editor cobre a janela inteira (e a tela, quando o sistema deixa); Esc ou o botão voltam
  // o projeto já abre em tela cheia (o clique no card ainda vale como gesto para o sistema liberar a tela)
  const [full, setFull] = useState(true);
  useEffect(() => { document.documentElement.requestFullscreen?.().catch(() => { /* fica só cobrindo a janela */ }); }, []);
  const toggleFull = () => {
    if (full) { setFull(false); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); return; }
    setFull(true);
    document.documentElement.requestFullscreen?.().catch(() => { /* fica só cobrindo a janela */ });
  };
  useEffect(() => {
    if (!full) return;
    const onChange = () => { if (!document.fullscreenElement) setFull(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('fullscreenchange', onChange); window.removeEventListener('keydown', onKey); };
  }, [full]);
  useEffect(() => () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }, []);
  useEffect(() => {
    let alive = true;
    setUrl(null); setErr(null);
    api(`/api/offices/${office!.id}/motion/open`, { body: { dir: p.dir } })
      .then((r: { url: string }) => { if (alive) setUrl(isolated(r.url)); })
      .catch((e: Error) => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [p.dir, office]);
  return (
    <div className={`motion-editor ${full ? 'motion-full' : ''}`}>
      <div className="editor-top">
        <button className="ghost" onClick={onBack}><ArrowLeft size={14} /> Projetos</button>
        <b>{p.name}</b>
        <span className="muted">{p.clientName ?? 'sem cliente'}</span>
        <span className="spacer" />
        <button className={`ghost ${side ? 'active' : ''}`} aria-pressed={side} onClick={() => setSide(!side)} title="Takes de cada frase, estilo da legenda e biblioteca do HyperFrames"><ListVideo size={14} /> Takes, legenda e biblioteca</button>
        <button className="ghost" disabled={warming || !url} onClick={reloadPreview} title="Baixa do Drive o que faltar e recarrega a prévia com a versão atual do projeto">{warming ? <><Loader2 className="spin" size={14} /> Baixando do Drive…</> : <><RefreshCw size={14} /> Recarregar prévia</>}</button>
        <button className={`ghost ${full ? 'active' : ''}`} aria-pressed={full} onClick={toggleFull} title={full ? 'Sair da tela cheia (Esc)' : 'Estúdio em tela cheia'}>{full ? <><Minimize2 size={14} /> Sair da tela cheia</> : <><Maximize2 size={14} /> Tela cheia</>}</button>
        <ExportButton p={p} />
        {desktop && <button className="ghost" onClick={() => desktop!.openPath(p.dir)}><FolderOpen size={14} /> Pasta</button>}
        <button className="ghost" title="Fecha a prévia deste projeto (o projeto continua na pasta)" onClick={async () => {
          await api(`/api/offices/${office!.id}/motion/stop`, { body: { dir: p.dir } }).catch(() => {});
          onStopped();
        }}><Square size={14} /> Fechar prévia</button>
      </div>
      <div className={`motion-body ${resizing ? 'resizing' : ''}`}>
        <div className="motion-main">
          {err ? <div className="studio-empty"><span className="error">{err}</span></div>
            : url ? (
              <div className="motion-stage">
                <iframe key={nonce} ref={frame} className="motion-frame" src={url} allow="fullscreen; autoplay; clipboard-read; clipboard-write" allowFullScreen title={`Editor HyperFrames: ${p.name}`} />
                {/* o take que está tocando no painel de takes aparece aqui, grande, por cima da prévia */}
                <div id="take-stage" className="take-stage-host" />
              </div>
            )
            : <div className="studio-empty"><span className="row gap"><Loader2 className="spin" size={16} /> Abrindo a prévia…</span></div>}
          {url && <MotionAsk key={p.dir} p={p} frame={frame} />}
        </div>
        {side && (
          <>
            <div
              className="motion-split" role="separator" aria-orientation="vertical" aria-label="Largura do painel lateral"
              aria-valuenow={width} aria-valuemin={280} aria-valuemax={900} tabIndex={0}
              title="Arraste para mudar a largura (duplo clique volta ao padrão)"
              onPointerDown={startResize} onKeyDown={nudge} onDoubleClick={() => setSideW('360')}
            />
            <div className="takes-wrap" style={{ width }}><TakesPanel key={p.dir} p={p} /></div>
          </>
        )}
      </div>
    </div>
  );
}
