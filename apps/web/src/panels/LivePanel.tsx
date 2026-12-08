import { useEffect, useState } from 'react';
import { Check, CircleAlert, Square } from 'lucide-react';
import type { AgentJob, BgTask, JobLive } from '@office/shared';
import { useStore } from '../lib/store';
import { api } from '../lib/api';

/** Passo parado há mais que isso: a conversa avisa e oferece perguntar o que ele está fazendo. */
const STALE_MS = 10 * 60_000;

export const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m}:${ss}`;
};

/** Quanto falta, pela velocidade até aqui. Só depois de um pedaço, para não chutar no começo. */
export function eta(task: Pick<BgTask, 'progress' | 'startedAt'>, at = Date.now()) {
  const p = task.progress ?? 0;
  if (p < 0.03 || p >= 1) return null;
  return ((at - Date.parse(task.startedAt)) * (1 - p)) / p;
}

interface Props {
  /** As tarefas desta conversa (os comandos em segundo plano de qualquer uma delas aparecem). */
  jobIds: string[];
  active: AgentJob | undefined;
  name: string;
  base: string;
  onAsk: () => void;
  canAct: boolean;
}

/**
 * O que o funcionário está fazendo agora, como no terminal: o comando atual com o relógio correndo, a saída dos últimos
 * passos e cada comando longo que o Office roda em segundo plano, com barra de progresso, tempo restante e Parar.
 */
export function LivePanel({ jobIds, active, name, base, onAsk, canAct }: Props) {
  const jobLive = useStore((s) => s.jobLive);
  const bg = useStore((s) => s.bgTasks);
  const notify = useStore((s) => s.notify);
  const [, setTick] = useState(0);
  const [confirm, setConfirm] = useState<string | null>(null);
  const running = active?.status === 'rodando' || active?.status === 'fila';
  const live: JobLive | undefined = active ? jobLive[active.id] : undefined;
  const tasks = Object.values(bg).filter((t) => jobIds.includes(t.jobId) && (t.status === 'rodando' || t.status === 'esperando'));

  // o que já estava acontecendo antes de abrir a tela
  useEffect(() => {
    api<BgTask[]>(`${base}/segundo-plano`).then((list) => useStore.setState((st) => ({ bgTasks: { ...Object.fromEntries(list.map((t) => [t.id, t])), ...st.bgTasks } }))).catch(() => {});
  }, [base]);
  useEffect(() => {
    if (!active || !running) return;
    api<JobLive>(`${base}/jobs/${active.id}/ao-vivo`).then((l) => useStore.setState((st) => ({ jobLive: st.jobLive[active.id] ? st.jobLive : { ...st.jobLive, [active.id]: l } }))).catch(() => {});
  }, [active?.id, running]); // eslint-disable-line react-hooks/exhaustive-deps
  // relógio: um segundo por vez enquanto algo roda
  useEffect(() => {
    if (!running && !tasks.length) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running, tasks.length]);

  if (!running && !tasks.length) return null;
  const at = Date.now();
  const current = live?.current;
  const stepMs = current ? at - Date.parse(current.startedAt) : 0;
  const stale = running && active?.status === 'rodando' && !!current && stepMs > STALE_MS;
  const turnMs = active?.turnStartedAt ? at - Date.parse(active.turnStartedAt) : 0;

  const stop = async (t: BgTask) => {
    if (confirm !== t.id) { setConfirm(t.id); setTimeout(() => setConfirm((c) => (c === t.id ? null : c)), 4000); return; }
    setConfirm(null);
    try { await api(`${base}/segundo-plano/${t.id}/parar`, { body: {} }); } catch (x) { notify((x as Error).message); }
  };

  return (
    <div className="live-panel">
      {running && (
        <div className="live-head st-trabalhando">
          <span className="status-dot" />
          <span>{name} {active?.status === 'fila' ? 'está na fila' : live?.answeredAt ? 'respondeu e está fechando o que deixou aberto' : 'está trabalhando'}</span>
          {active?.status === 'rodando' && turnMs > 0 && <span className="mono muted" title="Tempo desta parte do trabalho">{clock(turnMs)}</span>}
        </div>
      )}
      {running && current && (
        <div className={`live-step ${stale ? 'stale' : ''}`} title={current.text}>
          <span className="mono truncate">{current.text}</span>
          <span className="mono">{clock(stepMs)}</span>
        </div>
      )}
      {stale && (
        <div className="live-stale small">
          <CircleAlert size={13} /> Sem novidade há {Math.floor(stepMs / 60_000)} min neste passo.
          {canAct && <button type="button" className="ghost small" onClick={onAsk}>Perguntar o que está fazendo</button>}
        </div>
      )}
      {running && !!live?.recent.length && (
        <details className="live-recent">
          <summary className="small">Últimos passos e a saída deles ({live.recent.length})</summary>
          {[...live.recent].reverse().map((s, i) => (
            <div key={`${s.startedAt}-${i}`} className="live-done">
              <div className="live-done-line">
                {s.ok === false ? <CircleAlert size={12} className="err" /> : <Check size={12} />}
                <span className="mono truncate" title={s.text}>{s.text}</span>
                {s.ms != null && <span className="mono muted">{clock(s.ms)}</span>}
              </div>
              {s.output && <pre>{s.output}</pre>}
            </div>
          ))}
        </details>
      )}
      {tasks.map((t) => {
        const ms = at - Date.parse(t.startedAt);
        const left = t.status === 'rodando' ? eta(t, at) : null;
        const pct = t.progress != null ? Math.round(t.progress * 100) : null;
        return (
          <div key={t.id} className="bg-task">
            <div className="bg-task-head">
              <b className="truncate" title={t.command}>{t.title}</b>
              <span className="muted small mono">
                {t.status === 'esperando' ? 'esperando a vez do render' : `${pct != null ? `${pct}% · ` : ''}${clock(ms)}${left != null ? ` · faltam ~${clock(left)}` : ''}`}
              </span>
              {canAct && (
                <button type="button" className="ghost small" onClick={() => stop(t)} title="Para o comando e o que ele abriu">
                  <Square size={11} /> {confirm === t.id ? 'Parar mesmo?' : 'Parar'}
                </button>
              )}
            </div>
            <div className={`bg-bar ${pct == null ? 'indeterminate' : ''}`} role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={t.title}>
              <i style={pct != null ? { width: `${pct}%` } : undefined} />
            </div>
            <details className="bg-out">
              <summary className="mono small truncate">{t.progressText ?? t.tail.at(-1) ?? 'começando…'}</summary>
              <pre>{t.tail.join('\n') || '(sem saída ainda)'}</pre>
              <div className="muted small mono truncate" title={t.log}>saída completa: {t.log}</div>
            </details>
          </div>
        );
      })}
    </div>
  );
}
