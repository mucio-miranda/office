import { useState } from 'react';
import { Bot, Check, Eye, Pause, Play, RotateCcw, Workflow, X } from 'lucide-react';
import { isRetiredAgent, DEMAND_COLUMNS, DEMAND_COLUMN_LABEL, PROCESSES, STAGE_AGENT, STAGE_LABEL, processById, type Demand, type DemandKind, type Stage } from '@office/shared';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { DriveBox, PublishBox, ReviewDesk, versionsOf } from './ReviewDesk';

const KIND_LABEL: Record<DemandKind, string> = { video: 'Vídeo', design: 'Design', copy: 'Copy', estrategia: 'Estratégia', foto: 'Foto', outro: 'Outro' };

/** Situação de cada etapa da esteira: feita, atual, com erro ou por fazer. */
function stageState(d: Demand, s: Stage): 'feita' | 'atual' | 'erro' | 'falta' {
  const log = (d.stageLog ?? []).filter((e) => e.stage === s);
  const last = log.at(-1);
  if (d.stage === s) {
    if (last?.result === 'erro') return 'erro';
    if (s === 'agendado' || (d.status === 'entregue' && last)) return 'feita';
    return 'atual';
  }
  const i = d.pipeline.indexOf(s), cur = d.stage ? d.pipeline.indexOf(d.stage) : -1;
  return i < cur || (last && last.result !== 'erro') ? 'feita' : 'falta';
}

/** Trilha das etapas (pauta → copy → arte → aprovação → pronto). */
export function StageTrack({ d, compact = false }: { d: Demand; compact?: boolean }) {
  if (!d.pipeline?.length) return null;
  return (
    <span className={`stage-track ${compact ? 'compact' : ''}`}>
      {d.pipeline.map((s) => (
        <span key={s} className={`stage ${stageState(d, s)}`} title={STAGE_LABEL[s]}>{compact ? '' : STAGE_LABEL[s]}</span>
      ))}
    </span>
  );
}

/** Esteira da demanda: etapas, o que cada funcionário fez e as ações (ligar, pausar, aprovar, pedir ajustes). */
function Pipeline({ d }: { d: Demand }) {
  const { office, agents, members, jobs, notify, open } = useStore();
  const [changes, setChanges] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [desk, setDesk] = useState(false);
  const versions = versionsOf(d);
  const base = `/api/offices/${office!.id}/demands/${d.id}`;
  const act = async (name: string, body: object = {}) => {
    setBusy(true);
    try { await api(`${base}/${name}`, { body }); } catch (e) { notify((e as Error).message); }
    setBusy(false);
  };
  const who = (by: string) => {
    const [k, id] = by.split(':');
    return k === 'agent' ? agents.find((a) => a.id === id)?.name : k === 'user' ? members.find((m) => m.id === id)?.name : 'Office';
  };
  const active = jobs.find((j) => j.demandId === d.id && ['fila', 'rodando', 'aguardando'].includes(j.status));
  const waitingHuman = d.stage === 'aprovacao' && d.status === 'aprovacao' && !active;
  const finished = d.status === 'entregue' && (d.stage === 'agendado' || d.pipeline?.[0] === 'briefing');
  const next = (d.stage ? d.pipeline[d.pipeline.indexOf(d.stage)] : d.pipeline?.[0]) as Stage | undefined;
  const proc = processById(d.process);
  const nextAgent = proc ? agents.find((a) => a.slug === proc.agent) : next && STAGE_AGENT[next] ? agents.find((a) => a.slug === STAGE_AGENT[next]) : undefined;
  if (!d.pipeline?.length) return null;
  return (
    <div className="pipeline">
      <div className="row between">
        <b className="row gap"><Workflow size={14} /> {proc ? proc.label : 'Esteira'}</b>
        <div className="row gap">
          {active && <button type="button" className="ghost small" onClick={() => open('agente', active.agentId)}><Bot size={13} /> {agents.find((a) => a.id === active.agentId)?.name} {active.status === 'aguardando' ? 'precisa de você' : 'trabalhando'}</button>}
          {!finished && !active && !waitingHuman && (
            <button type="button" className="primary small" disabled={busy} onClick={() => act('esteira')} title={nextAgent ? (proc ? `${nextAgent.name} começa pela skill ${proc.skill}, na pasta do cliente` : `${nextAgent.name} começa a etapa ${STAGE_LABEL[next!]}`) : undefined}>
              <Play size={13} /> {d.stage ? 'Continuar' : 'Começar'}
            </button>
          )}
          {d.auto && !finished && <button type="button" className="ghost small" disabled={busy} onClick={() => act('pausar')} title="Termina a etapa atual e não começa a próxima"><Pause size={13} /> Pausar</button>}
        </div>
      </div>
      <StageTrack d={d} />
      {active?.status === 'aguardando' && <button type="button" className="primary small self-start" onClick={() => setDesk(true)}><Eye size={13} /> Responder na mesa</button>}
      {versions.length > 0 && !waitingHuman && active?.status !== 'aguardando' && (
        <button type="button" className="ghost small self-start" onClick={() => setDesk(true)}><Eye size={13} /> Ver peças ({versions.length} {versions.length === 1 ? 'versão' : 'versões'})</button>
      )}
      {waitingHuman && (
        <div className="approval">
          <span>Esperando a sua aprovação.</span>
          {changes === null ? (
            <div className="row gap">
              {versions.length > 0 && <button type="button" className="primary small" onClick={() => setDesk(true)}><Eye size={13} /> Revisar peças</button>}
              <button type="button" className="ghost small" onClick={() => setChanges('')}><RotateCcw size={13} /> Pedir ajustes</button>
              <button type="button" className={versions.length ? 'ghost small' : 'primary small'} disabled={busy} onClick={() => act('aprovar')}><Check size={13} /> Aprovar</button>
            </div>
          ) : (
            <div className="col gap-s">
              <textarea autoFocus rows={3} placeholder="O que precisa mudar?" value={changes} onChange={(e) => setChanges(e.target.value)} />
              <div className="row gap end">
                <button type="button" className="ghost small" onClick={() => setChanges(null)}>Cancelar</button>
                <button type="button" className="primary small" disabled={busy || changes.trim().length < 3} onClick={async () => { await act('ajustes', { text: changes }); setChanges(null); }}>Mandar ajustes</button>
              </div>
            </div>
          )}
        </div>
      )}
      {finished && d.stage === 'agendado' && <PublishBox d={d} />}
      {finished && d.stage === 'agendado' && <DriveBox d={d} />}
      {desk && <ReviewDesk d={d} onClose={() => setDesk(false)} />}
      {(d.stageLog ?? []).length > 0 && (
        <ol className="stage-log">
          {[...d.stageLog].reverse().map((e, i) => (
            <li key={i} className={`r-${e.result}`}>
              <div className="row between"><b>{STAGE_LABEL[e.stage]} · {who(e.by) ?? '—'}</b><span className="muted small">{new Date(e.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span></div>
              <p>{e.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * Registro de um pedido feito à IA (a antiga página Demandas): não aparece no quadro Tasks. Abre pelos avisos e pelo
 * calendário, para seguir a esteira, agendar a publicação e mandar ao Drive.
 */
export function DemandRecord({ d, onClose }: { d: Demand; onClose: () => void }) {
  const { clients, members, agents, office, demands } = useStore();
  const [f, setF] = useState<Partial<Demand>>(d);
  const set = (k: keyof Demand) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value || null });
  const base = `/api/offices/${office!.id}/demands`;
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={async (e) => {
        e.preventDefault();
        const body = { title: f.title, description: f.description ?? '', clientId: f.clientId ?? null, kind: f.kind, status: f.status, priority: f.priority, assignee: f.assignee ?? null, dueDate: f.dueDate ?? null, process: f.process ?? null };
        if (f.id) await api(`${base}/${f.id}`, { method: 'PATCH', body }); else await api(base, { body });
        onClose();
      }}>
        <header className="modal-head"><h3>Registro do pedido</h3><button type="button" className="icon" onClick={onClose}><X size={16} /></button></header>
        <div className="modal-body">
          {f.id && <Pipeline d={demands.find((x) => x.id === f.id) ?? (f as Demand)} />}
          <label>Título<input autoFocus required value={f.title ?? ''} onChange={set('title')} /></label>
          <label>Briefing<textarea rows={4} value={f.description ?? ''} onChange={set('description')} /></label>
          {!f.stage && (
            <label>Processo <span className="muted">(o método validado que o funcionário segue, na pasta do cliente)</span>
              <select value={f.process ?? ''} onChange={(e) => { const p = processById(e.target.value); setF({ ...f, process: p?.id ?? null, kind: p?.kind ?? f.kind }); }}>
                <option value="">Pedido livre (o funcionário escolhe as skills)</option>
                {PROCESSES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          )}
          <div className="grid3">
            <label>Cliente<select value={f.clientId ?? ''} onChange={set('clientId')}><option value="">—</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Tipo<select value={f.kind} onChange={set('kind')}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Prioridade<select value={f.priority} onChange={set('priority')}>{['baixa', 'media', 'alta', 'urgente'].map((k) => <option key={k}>{k}</option>)}</select></label>
            <label>Coluna<select value={f.status} onChange={set('status')}>{DEMAND_COLUMNS.map((k) => <option key={k} value={k}>{DEMAND_COLUMN_LABEL[k]}</option>)}</select></label>
            <label>Prazo<input type="date" value={f.dueDate ?? ''} onChange={set('dueDate')} /></label>
            <label>Responsável<select value={f.assignee ?? ''} onChange={set('assignee')}>
              <option value="">—</option>
              <optgroup label="Pessoas">{members.map((m) => <option key={m.id} value={`user:${m.id}`}>{m.name}</option>)}</optgroup>
              <optgroup label="Funcionários de IA">{agents.filter((a) => !isRetiredAgent(a)).map((a) => <option key={a.id} value={`agent:${a.id}`}>{a.name} · {a.role}</option>)}</optgroup>
            </select></label>
          </div>
        </div>
        <footer className="modal-foot">
          {f.id ? <button type="button" className="ghost danger" onClick={async () => { if (confirm('Remover este registro?')) { await api(`${base}/${f.id}`, { method: 'DELETE' }); onClose(); } }}>Remover</button> : <span />}
          <div className="row gap"><button type="button" className="ghost" onClick={onClose}>Cancelar</button><button className="primary">Salvar</button></div>
        </footer>
      </form>
    </div>
  );
}
