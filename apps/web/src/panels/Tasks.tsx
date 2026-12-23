import { useEffect, useMemo, useState } from 'react';
import { Archive, Bot, Check, MessageSquare, Pause, Play, Plus, RotateCcw, X } from 'lucide-react';
import { DEMAND_COLUMNS, DEMAND_COLUMN_LABEL, PROCESSES, canWork, processById, type DemandKind, type DemandStatus, type JobStatus, type Priority, type Task } from '@office/shared';
import { usePage } from '../lib/page';
import { usePersisted } from '../lib/persisted';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { DemandRecord } from './Demands';

export const KIND_LABEL: Record<DemandKind, string> = { video: 'Vídeo', design: 'Design', copy: 'Copy', estrategia: 'Estratégia', foto: 'Foto', outro: 'Outro' };
const PRIORITIES: Record<Priority, string> = { baixa: 'Baixa', media: 'Média', alta: 'Alta', urgente: 'Urgente' };
const AI_LABEL: Record<JobStatus, string> = { fila: 'na fila', rodando: 'IA trabalhando', aguardando: 'esperando você', concluido: 'IA terminou', erro: 'IA parou com erro', cancelado: 'IA parada' };
const BUSY: (JobStatus | null | undefined)[] = ['fila', 'rodando', 'aguardando'];
type Action = 'iniciar' | 'pausar' | 'concluir' | 'arquivar' | 'restaurar';
const DONE_TEXT: Record<Action, string> = { iniciar: 'A IA começou', pausar: 'Task pausada, no Backlog', concluir: 'Task concluída', arquivar: 'Task arquivada. Está em Arquivadas.', restaurar: 'Task de volta ao quadro' };
const STOP_TEXT: Partial<Record<Action, string>> = { pausar: 'Parar e pausar', concluir: 'Parar e concluir', arquivar: 'Parar e arquivar' };

/** Situação da IA agora: o que chega ao vivo vale mais que o que veio com a lista. */
function useAi() {
  const jobs = useStore((s) => s.jobs);
  return useMemo(() => {
    const last = new Map<string, { at: string; status: JobStatus }>();
    for (const j of jobs) if (j.workerId && (last.get(j.workerId)?.at ?? '') < j.createdAt) last.set(j.workerId, { at: j.createdAt, status: j.status });
    return (t: Task) => (t.workerId ? last.get(t.workerId)?.status ?? t.aiStatus ?? null : null);
  }, [jobs]);
}

/** Ações da task. Com a IA no meio de um trabalho, pergunta antes de parar. */
function useActions() {
  const { office, notify } = useStore();
  const ai = useAi();
  const [ask, setAsk] = useState<{ t: Task; action: Action; then?: () => void } | null>(null);
  const run = async (t: Task, action: Action, parar = false, then?: () => void) => {
    try {
      await api(`/api/offices/${office!.id}/tasks/${t.id}/${action}`, { body: parar ? { parar } : {} });
      notify(DONE_TEXT[action]);
      then?.();
    } catch (e) { notify((e as Error).message); }
  };
  const act = (t: Task, action: Action, then?: () => void) => {
    if (STOP_TEXT[action] && BUSY.includes(ai(t))) setAsk({ t, action, then });
    else run(t, action, false, then);
  };
  const dialog = ask && (
    <div className="modal-bg top" onClick={() => setAsk(null)}>
      <div className="modal small-modal" role="alertdialog" aria-label="Parar a IA?" onClick={(e) => e.stopPropagation()}>
        <div className="modal-body">
          <h3>{ai(ask.t) === 'aguardando' ? 'A IA espera uma resposta sua' : 'A IA está trabalhando nesta task'}</h3>
          <p className="muted">{ask.action === 'arquivar' ? 'Ela para agora, grava a memória do cliente e a conversa vai para os arquivados.' : 'Ela para agora. A conversa fica guardada e pode continuar depois.'}</p>
        </div>
        <footer className="modal-foot"><button className="ghost" onClick={() => setAsk(null)}>Voltar</button><button className="primary" autoFocus onClick={() => { const a = ask; setAsk(null); run(a.t, a.action, true, a.then); }}>{STOP_TEXT[ask.action]}</button></footer>
      </div>
    </div>
  );
  return { act, dialog, ai };
}

export function Tasks() {
  const { tasks, demands, clients, members, office, user, notify, openChat } = useStore();
  const { panelArg } = usePage();
  const { act, dialog, ai } = useActions();
  const can = canWork(office?.role);
  const [editing, setEditing] = useState<Partial<Task> | null>(null);
  const [client, setClient] = useState('');
  const [who, setWho] = usePersisted<string>('office.tasks.quem', '');
  const [col, setCol] = usePersisted<string>('office.tasks.coluna', 'em_producao');
  const [archived, setArchived] = useState(false);
  const [over, setOver] = useState<DemandStatus | null>(null);
  const [record, setRecord] = useState<string | null>(null);

  useEffect(() => {
    if (!panelArg) return;
    if (panelArg === 'nova') setEditing({});
    else if (panelArg.startsWith('ref:')) {
      // veio do moodboard: arte nova já com a referência escolhida
      const ref = JSON.parse(panelArg.slice(4)) as { clientId: string | null; file: string };
      setEditing({ kind: 'design', process: 'arte-feed', clientId: ref.clientId, description: `Referência escolhida no moodboard:\n${ref.file}\n\n` });
    } else {
      const s = useStore.getState(), t = s.tasks.find((x) => x.id === panelArg);
      if (t) setEditing(t);
      // aviso de um pedido feito no chat: o registro dele não está no quadro, mas continua aqui
      else if (s.demands.some((d) => d.id === panelArg)) setRecord(panelArg);
    }
  }, [panelArg]);

  const today = new Date().toLocaleDateString('sv-SE');
  const mine = `user:${user?.id}`;
  const visible = tasks.filter((t) => (!client || t.clientId === client) && (!who || t.assignee === (who === 'eu' ? mine : who)));
  const live = visible.filter((t) => !t.archivedAt);
  const gone = visible.filter((t) => t.archivedAt).sort((a, b) => b.archivedAt!.localeCompare(a.archivedAt!));
  const move = async (id: string, status: DemandStatus, before?: Task) => {
    const t = tasks.find((x) => x.id === id);
    if (!t || !can || before?.id === id) return;
    if (status === 'entregue' && t.status !== 'entregue') return act(t, 'concluir');
    if (status === t.status && !before) return;
    const list = tasks.filter((x) => x.status === status && !x.archivedAt && x.id !== id);
    const i = before ? list.findIndex((x) => x.id === before.id) : -1;
    const position = i < 0 ? undefined : i === 0 ? before!.position - 1 : (list[i - 1].position + before!.position) / 2;
    try { await api(`/api/offices/${office!.id}/tasks/${id}`, { method: 'PATCH', body: { status, ...(position !== undefined ? { position } : {}) } }); } catch (e) { notify((e as Error).message); }
  };

  const card = (t: Task) => {
    const c = clients.find((x) => x.id === t.clientId), m = members.find((x) => `user:${x.id}` === t.assignee), st = ai(t);
    const late = !!t.dueDate && t.dueDate < today && t.status !== 'entregue';
    const badge = t.archivedAt ? null : t.pausedAt ? 'Pausada' : t.status !== 'entregue' && st && st !== 'cancelado' ? AI_LABEL[st] : null;
    return (
      <article key={t.id} className="kcard" tabIndex={0} draggable={can && !t.archivedAt} onDragStart={(e) => e.dataTransfer.setData('id', t.id)}
        onDrop={(e) => { if (t.archivedAt) return; e.preventDefault(); e.stopPropagation(); setOver(null); move(e.dataTransfer.getData('id'), t.status, t); }}
        onClick={() => setEditing(t)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setEditing(t); }}>
        {c && <span className="kcard-client"><span className="dot" style={{ background: c.color }} /><span className="truncate">{c.name}</span></span>}
        <div className="kcard-title" title={t.title}>{t.title}</div>
        {(badge || t.dueDate || (t.priority !== 'media' && t.priority !== 'baixa')) && <div className="kcard-meta">
          {badge && <span className={`task-ai ${t.pausedAt ? 'pausada' : st}`}>{badge}</span>}
          {(t.priority === 'alta' || t.priority === 'urgente') && <span className={`task-prio ${t.priority}`}>{PRIORITIES[t.priority]}</span>}
          {t.dueDate && <span className={`task-due ${late ? 'late' : ''}`} title={late ? 'Atrasada' : 'Prazo'}>{t.dueDate.slice(8, 10)}/{t.dueDate.slice(5, 7)}</span>}
        </div>}
        <div className="kcard-foot" onClick={(e) => e.stopPropagation()}>
          <span className="who" title={m?.name}>{m ? <><span className="avatar" style={{ background: m.color }}>{m.name[0]}</span><span className="truncate">{m.name.split(' ')[0]}</span></> : null}</span>
          {t.workerId && t.clientId && !t.archivedAt && <button className="icon" title="Abrir o chat" aria-label="Abrir o chat" onClick={() => openChat(t.clientId!, t.workerId!)}><MessageSquare size={14} /></button>}
          {can && (t.archivedAt ? <button className="icon" title="Restaurar" aria-label="Restaurar" onClick={() => act(t, 'restaurar')}><RotateCcw size={14} /></button> : <>
            {t.status !== 'entregue' && (BUSY.includes(st)
              ? <button className="icon" title="Pausar" aria-label="Pausar" onClick={() => act(t, 'pausar')}><Pause size={14} /></button>
              : <button className="icon" title={t.workerId ? 'Continuar com a IA' : 'Iniciar com a IA'} aria-label={t.workerId ? 'Continuar com a IA' : 'Iniciar com a IA'} onClick={() => { if (t.clientId) act(t, 'iniciar'); else { notify('Escolha o cliente para iniciar com a IA.'); setEditing(t); } }}><Play size={14} /></button>)}
            {t.status !== 'entregue' && <button className="icon" title="Concluir" aria-label="Concluir" onClick={() => act(t, 'concluir')}><Check size={14} /></button>}
            <button className="icon" title="Arquivar" aria-label="Arquivar" onClick={() => act(t, 'arquivar')}><Archive size={14} /></button>
          </>)}
        </div>
      </article>
    );
  };

  return (
    <>
    <div className="tasks-page">
      <div className="toolbar tasks-bar">
        {can && <button className="primary" onClick={() => setEditing({ clientId: client || null })}><Plus size={14} /> Nova task</button>}
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Responsável">
          <option value="">Todo o time</option><option value="eu">Minhas tasks</option>
          {members.filter((m) => m.id !== user?.id).map((m) => <option key={m.id} value={`user:${m.id}`}>{m.name}</option>)}
        </select>
        <select value={client} onChange={(e) => setClient(e.target.value)} aria-label="Cliente">
          <option value="">Todos os clientes</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className={`ghost tasks-arch ${archived ? 'active' : ''}`} aria-pressed={archived} onClick={() => setArchived(!archived)}><Archive size={14} /> {archived ? 'Voltar ao quadro' : 'Arquivadas'}</button>
      </div>
      {archived ? (gone.length ? <div className="tasks-gone">{gone.map(card)}</div> : <p className="muted">Nenhuma task arquivada.</p>) : <>
        <div className="kanban-tabs" role="tablist" aria-label="Colunas">
          {DEMAND_COLUMNS.map((c) => <button key={c} role="tab" aria-selected={col === c} className={col === c ? 'on' : ''} onClick={() => setCol(c)}>{DEMAND_COLUMN_LABEL[c]} <span>{live.filter((t) => t.status === c).length}</span></button>)}
        </div>
        <div className="kanban">
          {DEMAND_COLUMNS.map((c) => {
            const cards = live.filter((t) => t.status === c);
            return (
              <section key={c} aria-label={DEMAND_COLUMN_LABEL[c]} className={`kcol ${over === c ? 'over' : ''} ${col === c ? 'current' : ''}`}
                onDragOver={(e) => { e.preventDefault(); if (over !== c) setOver(c); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
                onDrop={(e) => { e.preventDefault(); setOver(null); move(e.dataTransfer.getData('id'), c); }}>
                <div className={`kcol-head st-${c}`}><span className="status-dot" /><span>{DEMAND_COLUMN_LABEL[c]}</span><span>{cards.length}</span></div>
                {cards.map(card)}
                {can && <button className="kcol-add" onClick={() => setEditing({ status: c, clientId: client || null })}><Plus size={13} /> Adicionar</button>}
              </section>
            );
          })}
        </div>
      </>}
    </div>
      {editing && <TaskForm key={editing.id ?? 'nova'} t={editing} onClose={() => setEditing(null)} />}
      {record && demands.some((d) => d.id === record) && <DemandRecord d={demands.find((d) => d.id === record)!} onClose={() => setRecord(null)} />}
      {dialog}
    </>
  );
}

/** Criar ou abrir uma task. O que quase ninguém muda fica em "Mais opções". */
export function TaskForm({ t, onClose, onSaved }: { t: Partial<Task>; onClose: () => void; onSaved?: () => void }) {
  const { office, clients, members, tasks, notify, openChat } = useStore();
  const { act, dialog, ai } = useActions();
  const now = tasks.find((x) => x.id === t.id);
  const start = { title: t.title ?? '', description: t.description ?? '', clientId: t.clientId ?? '', status: t.status ?? 'a_fazer', assignee: t.assignee ?? '', dueDate: t.dueDate ?? '', priority: t.priority ?? 'media', kind: t.kind ?? 'outro', process: t.process ?? '' };
  const [first] = useState(start);
  const [f, setF] = useState(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const can = canWork(office?.role) && !now?.archivedAt;
  const dirty = JSON.stringify(f) !== JSON.stringify(first);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const st = now ? ai(now) : null, running = BUSY.includes(st);
  /** Só o que mudou: com o cartão aberto, outra pessoa pode tê-lo movido. */
  const body = (iniciar = false) => {
    const all = { ...f, clientId: f.clientId || null, assignee: f.assignee || null, dueDate: f.dueDate || null, process: f.process || null };
    return now ? Object.fromEntries(Object.entries(all).filter(([k]) => !(k === 'status' && finishing) && f[k as keyof typeof f] !== first[k as keyof typeof f])) : { ...all, iniciar };
  };
  /** Escolher Entregue no formulário é o mesmo que Concluir: pergunta antes de parar a IA. */
  const finishing = !!now && f.status === 'entregue' && first.status !== 'entregue';
  const save = async (iniciar = false) => {
    if (!f.title.trim()) { setErr('Dê um título para a task.'); return false; }
    if (iniciar && !f.clientId) { setErr('Escolha o cliente para iniciar com a IA.'); return false; }
    setBusy(true); setErr('');
    try {
      const url = `/api/offices/${office!.id}/tasks`;
      if (!now) {
        const r = await api<Task & { aviso: string | null }>(url, { body: body(iniciar) });
        notify(r.aviso ? `Task salva, mas a IA não começou: ${r.aviso}` : iniciar ? 'Task criada. A IA começou.' : 'Task criada');
        onSaved?.();
      } else if (dirty) await api(`${url}/${now.id}`, { method: 'PATCH', body: body() });
      return true;
    } catch (e) { setErr((e as Error).message); return false; } finally { setBusy(false); }
  };
  const doAction = async (a: Action) => { if (now && (a === 'restaurar' || await save(a === 'iniciar'))) act(now, a, onClose); };
  const close = () => { if (!dirty) onClose(); };
  return (
    <div className="modal-bg" onClick={close}>
      <form className="modal task-modal" onClick={(e) => e.stopPropagation()} onSubmit={async (e) => { e.preventDefault(); if (finishing) doAction('concluir'); else if (await save()) onClose(); }}>
        <header className="modal-head"><h3>{now ? 'Task' : 'Nova task'}{now?.pausedAt ? <span className="task-ai pausada">Pausada</span> : st && st !== 'cancelado' && <span className={`task-ai ${st}`}>{AI_LABEL[st]}</span>}</h3><button type="button" className="icon" onClick={onClose} aria-label="Fechar"><X size={16} /></button></header>
        <fieldset className="modal-body" disabled={!can}>
          <label>Título<input autoFocus={!now} maxLength={120} value={f.title} onChange={set('title')} placeholder="Ex.: Capa do reels de janeiro" /></label>
          <label>Cliente<select value={f.clientId} onChange={set('clientId')} disabled={!!now?.workerId} title={now?.workerId ? 'O chat desta task já é deste cliente' : undefined}><option value="">Sem cliente</option>{clients.filter((c) => c.status === 'ativo' || c.id === f.clientId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Briefing<textarea rows={6} maxLength={20000} value={f.description} onChange={set('description')} placeholder="O que precisa ser feito, referências, formato. Se iniciar com a IA, é isto que ela recebe." /></label>
          <div className="task-row">
            <label>Coluna<select value={f.status} onChange={set('status')}>{DEMAND_COLUMNS.map((c) => <option key={c} value={c}>{DEMAND_COLUMN_LABEL[c]}</option>)}</select></label>
            <label>Responsável<select value={f.assignee} onChange={set('assignee')}><option value="">Ninguém</option>{members.map((m) => <option key={m.id} value={`user:${m.id}`}>{m.name}</option>)}</select></label>
            <label>Prazo<input type="date" value={f.dueDate} onChange={set('dueDate')} /></label>
          </div>
          <details className="task-more">
            <summary>Mais opções</summary>
            <div className="task-row">
              <label>Prioridade<select value={f.priority} onChange={set('priority')}>{Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>Tipo<select value={f.kind} onChange={set('kind')}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>Processo<select value={f.process} onChange={(e) => { const p = processById(e.target.value); setF({ ...f, process: p?.id ?? '', kind: p?.kind ?? f.kind }); }}><option value="">A IA escolhe</option>{PROCESSES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
            </div>
          </details>
          {err && <div className="error" role="alert">{err}</div>}
          {now?.createdBy && <p className="muted small">Criada por {members.find((m) => `user:${m.id}` === now.createdBy)?.name ?? 'alguém que saiu'} em {new Date(now.createdAt).toLocaleDateString('pt-BR')}</p>}
        </fieldset>
        <footer className="modal-foot task-foot">
          <div className="row gap">
            {now?.workerId && now.clientId && !now.archivedAt && <button type="button" className="ghost" onClick={() => { onClose(); openChat(now.clientId!, now.workerId!); }}><MessageSquare size={14} /> Chat</button>}
            {can && now && now.status !== 'entregue' && !now.pausedAt && <button type="button" className="ghost" disabled={busy} onClick={() => doAction('pausar')}><Pause size={14} /> Pausar</button>}
            {can && now && now.status !== 'entregue' && <button type="button" className="ghost" disabled={busy} onClick={() => doAction('concluir')}><Check size={14} /> Concluir</button>}
            {can && now && <button type="button" className="ghost" disabled={busy} onClick={() => doAction('arquivar')}><Archive size={14} /> Arquivar</button>}
            {now?.archivedAt && canWork(office?.role) && <button type="button" className="primary" onClick={() => doAction('restaurar')}><RotateCcw size={14} /> Restaurar</button>}
          </div>
          {can && <div className="row gap task-save">
            <button className={now && !dirty ? 'ghost' : now ? 'primary' : 'ghost'} disabled={busy}>Salvar</button>
            {!running && <button type="button" className={now && dirty ? 'ghost' : 'primary'} disabled={busy} onClick={async () => { if (now) doAction('iniciar'); else if (await save(true)) onClose(); }}><Bot size={14} /> {now ? (now.workerId ? 'Continuar com a IA' : 'Iniciar com a IA') : 'Salvar e iniciar com a IA'}</button>}
          </div>}
        </footer>
      </form>
      <span onClick={(e) => e.stopPropagation()}>{dialog}</span>
    </div>
  );
}
