import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Clapperboard, Download, FolderOpen, ListVideo, Loader2, Radio, RefreshCw, Square } from 'lucide-react';
import { usePersisted } from '../lib/persisted';
import { TakesPanel } from './TakesPanel';
import { MotionAsk } from './MotionAsk';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { desktop } from '../lib/desktop';

/**
 * Projetos de vídeo do HyperFrames (vídeo feito de HTML) nas pastas de trabalho dos clientes. Qualquer sessão edita,
 * várias ao mesmo tempo; aqui aparecem os que estão com a prévia aberta (ao vivo) e os mais recentes. Clicar abre o
 * editor do HyperFrames dentro do Estúdio, servido pelo próprio Office (funciona também pela rede e pelo túnel).
 */
export interface MotionProject {
  key: string; name: string; dir: string; clientId: string | null; clientName: string | null;
  mtime: number; live: boolean; port: number | null;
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
  const projects = motion.state?.projects ?? [];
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
  const live = s.projects.filter((p) => p.live);
  const recent = s.projects.filter((p) => !p.live);
  const card = (p: MotionProject) => (
    <button key={p.key} className="motion-card" onClick={() => onOpen(p)} title={p.dir}>
      <span className="motion-card-top">
        {p.live ? <span className="st-rodando row gap"><span className="status-dot" />ao vivo</span> : <span className="muted">{ago(p.mtime)}</span>}
      </span>
      <b>{p.name}</b>
      <small>{p.clientName ?? 'sem cliente'}</small>
    </button>
  );
  return (
    <div className="motion-home">
      <div className="row gap" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Projetos de vídeo</h2>
        <button className="ghost" onClick={() => motion.reload(true)} title="Procurar de novo nas pastas dos clientes"><RefreshCw size={14} /> Atualizar</button>
      </div>
      <p className="muted" style={{ margin: 0 }}>Qualquer conversa de cliente pode criar e editar um projeto (skill <code>hyperframes</code>), na pasta
        <code> TRABALHOS</code> do cliente. Os que estão com a prévia aberta aparecem ao vivo.</p>
      {live.length > 0 && <><div className="section-label">Ao vivo</div><div className="motion-grid">{live.map(card)}</div></>}
      <div className="section-label">Recentes</div>
      {recent.length ? <div className="motion-grid">{recent.map(card)}</div>
        : <span className="muted">Nenhum projeto ainda. Peça numa conversa de cliente: "faz uma vinheta/legenda animada com o HyperFrames".</span>}
    </div>
  );
}

/** O editor do HyperFrames dentro do Estúdio. */
export function MotionEditor({ p, onBack, onStopped }: { p: MotionProject; onBack: () => void; onStopped: () => void }) {
  const office = useStore((s) => s.office);
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // painel de takes e legenda ao lado da prévia (fica aberto ou fechado como a pessoa deixou)
  const [side, setSide] = usePersisted<boolean>('office.motion.takes', true);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let alive = true;
    setUrl(null); setErr(null);
    api(`/api/offices/${office!.id}/motion/open`, { body: { dir: p.dir } })
      .then((r: { url: string }) => { if (alive) setUrl(r.url); })
      .catch((e: Error) => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [p.dir, office]);
  return (
    <div className="motion-editor">
      <div className="editor-top">
        <button className="ghost" onClick={onBack}><ArrowLeft size={14} /> Projetos</button>
        <b>{p.name}</b>
        <span className="muted">{p.clientName ?? 'sem cliente'}</span>
        <span className="spacer" />
        <button className={`ghost ${side ? 'active' : ''}`} aria-pressed={side} onClick={() => setSide(!side)} title="Takes de cada frase, estilo da legenda e biblioteca do HyperFrames"><ListVideo size={14} /> Takes, legenda e biblioteca</button>
        {desktop && <button className="ghost" onClick={() => desktop!.openPath(p.dir)}><FolderOpen size={14} /> Pasta</button>}
        <button className="ghost" title="Fecha a prévia deste projeto (o projeto continua na pasta)" onClick={async () => {
          await api(`/api/offices/${office!.id}/motion/stop`, { body: { dir: p.dir } }).catch(() => {});
          onStopped();
        }}><Square size={14} /> Fechar prévia</button>
      </div>
      <div className="motion-body">
        <div className="motion-main">
          {err ? <div className="studio-empty"><span className="error">{err}</span></div>
            : url ? <iframe ref={frame} className="motion-frame" src={url} title={`Editor HyperFrames: ${p.name}`} />
            : <div className="studio-empty"><span className="row gap"><Loader2 className="spin" size={16} /> Abrindo a prévia…</span></div>}
          {url && <MotionAsk key={p.dir} p={p} frame={frame} />}
        </div>
        {side && <TakesPanel key={p.dir} p={p} />}
      </div>
    </div>
  );
}
