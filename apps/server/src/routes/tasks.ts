import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DEMAND_COLUMNS, PROCESSES, type AgentJob, type Client, type Task, type Worker } from '@office/shared';
import { requireMember, requireWorker } from '../auth.ts';
import { all, db, insert, logActivity, now, one, update } from '../db.ts';
import { invalidate } from '../realtime.ts';
import { clientMessage, closeSession, newSession } from '../agents/pipeline.ts';
import { archiveWorker } from '../agents/workers.ts';
import { cancelJob } from '../agents/runtime.ts';

/**
 * Página Tasks: o quadro manual da equipe. Só entra o que uma pessoa cria, e só uma pessoa move; a exceção é Em produção,
 * que recebe a task quando a IA começa. Nada aqui apaga: arquivar esconde a task e guarda a conversa.
 */
type Row = Task & { sentText: string | null };

const uid = () => randomBytes(8).toString('hex');
const ACTIVE = "status IN ('fila','rodando','aguardando')";
const activeJobs = (workerId: string | null) => (workerId ? all<AgentJob>(`SELECT * FROM jobs WHERE worker_id = ? AND ${ACTIVE}`, workerId) : []);
/** Pedido na triagem (~1 s): a IA já foi chamada, mas o trabalho ainda não existe. O limite de tempo cobre uma triagem que falhou. */
const TRIAGE = `d.stage IS NULL AND d.status = 'a_fazer' AND d.created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 seconds') AND NOT EXISTS (SELECT 1 FROM jobs x WHERE x.demand_id = d.id)`;
const inTriage = (workerId: string | null) => (workerId ? all<{ id: string }>(`SELECT d.id FROM demands d WHERE d.worker_id = ? AND ${TRIAGE}`, workerId) : []);
const LIST = `SELECT t.*, CASE WHEN EXISTS (SELECT 1 FROM demands d WHERE d.worker_id = t.worker_id AND ${TRIAGE}) THEN 'fila'
  ELSE (SELECT j.status FROM jobs j WHERE j.worker_id = t.worker_id ORDER BY j.created_at DESC LIMIT 1) END AS ai_status FROM tasks t`;

function patch(t: Pick<Task, 'id' | 'officeId'>, p: Partial<Row>) {
  update('tasks', t.id, { ...p, updatedAt: now() } as never);
  invalidate(t.officeId, 'tasks');
}

/** O pedido como a IA recebe. Um comando (`/start-conteudo`) precisa continuar na primeira linha para valer. */
export const taskText = (t: Pick<Task, 'title' | 'description'>) => {
  const d = t.description.trim();
  return !d ? t.title : d.startsWith('/') ? d : `${t.title}\n\n${d}`;
};

/** Play: a primeira vez abre uma conversa nova no cliente; depois de pausar, continua a mesma. */
export function startTask(t: Row, by: string): string | null {
  if (t.archivedAt) return 'Esta task está arquivada. Restaure antes de iniciar.';
  if (!t.clientId) return 'Escolha o cliente da task para iniciar com a IA.';
  if (activeJobs(t.workerId).length || inTriage(t.workerId).length) return 'A IA já está nesta task. Abra o chat para falar com ela.';
  const text = taskText(t);
  const session = t.workerId ? one<Worker>('SELECT * FROM workers WHERE id = ? AND client_id = ? AND archived_at IS NULL', t.workerId, t.clientId) : undefined;
  const request = { title: t.title, dueDate: t.dueDate, priority: t.priority, process: t.process, kind: t.kind };
  let workerId = session?.id, err: string | null;
  if (session && !one('SELECT id FROM jobs WHERE worker_id = ? LIMIT 1', session.id)) {
    // pausada antes de a IA começar: a conversa está vazia, vai o pedido inteiro
    err = clientMessage(t.officeId, t.clientId, text, by, request, false, false, session.id);
  } else if (session) {
    const say = text === t.sentText ? 'Continue de onde parou.' : `Continue de onde parou. O briefing da task mudou, vale este:\n\n${text}`;
    err = clientMessage(t.officeId, t.clientId, say, by, false, false, false, session.id);
  } else {
    // a conversa antiga foi arquivada: a nova começa lendo o resumo dela
    const r = newSession(t.officeId, t.clientId, by, t.title, !!t.workerId);
    if (r.error || !r.worker) return r.error ?? 'Não consegui abrir a conversa.';
    workerId = r.worker.id;
    err = clientMessage(t.officeId, t.clientId, text, by, request, false, false, workerId);
    if (err) archiveWorker(workerId);
  }
  if (err) return err;
  patch(t, { workerId, sentText: text, status: 'em_producao', pausedAt: null });
  return null;
}

/** Mensagem escrita direto no chat de uma task pausada ou ainda não começada: a IA voltou, então ela vai para Em produção. */
export function taskResumedInChat(workerId: string) {
  const t = one<Row>("SELECT * FROM tasks WHERE worker_id = ? AND archived_at IS NULL AND (paused_at IS NOT NULL OR status IN ('backlog','a_fazer'))", workerId);
  if (t) patch(t, { status: 'em_producao', pausedAt: null });
}

/** Os pedidos internos desta conversa param de pedir aprovação na Mesa, menos os que têm peça do calendário por entregar. */
function settleRequests(t: Row) {
  if (!t.workerId) return;
  const r = db.prepare(`UPDATE demands SET status = 'entregue', auto = 0, updated_at = ? WHERE worker_id = ? AND status != 'entregue'
    AND id NOT IN (SELECT demand_id FROM content_posts WHERE demand_id IS NOT NULL AND status NOT IN ('cancelado','drive','programado','postado'))`).run(now(), t.workerId);
  if (r.changes) invalidate(t.officeId, 'demands');
}

export function registerTasks(r: FastifyInstance) {
  const base = '/api/offices/:officeId/tasks';
  const fields = z.object({
    title: z.string().trim().min(1).max(120), description: z.string().max(20000), clientId: z.string().max(40).nullable(),
    kind: z.enum(['video', 'design', 'copy', 'estrategia', 'foto', 'outro']), process: z.enum(PROCESSES.map((p) => p.id) as [string, ...string[]]).nullable(),
    status: z.enum(DEMAND_COLUMNS), priority: z.enum(['baixa', 'media', 'alta', 'urgente']), assignee: z.string().max(60).nullable(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), position: z.number().finite(),
  });
  const parse = <T extends z.ZodTypeAny>(schema: T, req: FastifyRequest, reply: FastifyReply): z.infer<T> | null => {
    const p = schema.safeParse(req.body ?? {});
    if (p.success) return p.data;
    reply.code(400).send({ error: p.error.issues[0]?.path[0] === 'title' ? 'Dê um título para a task.' : 'Dados inválidos.' });
    return null;
  };
  /** Cliente e responsável precisam ser deste escritório. */
  const wrong = (officeId: string, b: { clientId?: string | null; assignee?: string | null }) => {
    if (b.clientId && !one<Client>('SELECT id FROM clients WHERE id = ? AND office_id = ?', b.clientId, officeId)) return 'Cliente não encontrado.';
    if (b.assignee && !one('SELECT user_id FROM office_members WHERE office_id = ? AND user_id = ?', officeId, b.assignee.replace(/^user:/, ''))) return 'Responsável não encontrado.';
    return null;
  };
  const find = (req: FastifyRequest, reply: FastifyReply) => {
    if (!requireWorker(req, reply)) return null;
    const { officeId, id } = req.params as { officeId: string; id: string };
    const t = one<Row>('SELECT * FROM tasks WHERE id = ? AND office_id = ?', id, officeId);
    if (!t) reply.code(404).send({ error: 'Task não encontrada.' });
    return t ?? null;
  };
  const view = (id: string) => one<Task>(`${LIST} WHERE t.id = ?`, id);
  const topOf = (officeId: string, status: string) => (one<{ p: number | null }>('SELECT MIN(position) AS p FROM tasks WHERE office_id = ? AND status = ?', officeId, status)?.p ?? 1) - 1;

  r.get(base, async (req, reply) => {
    if (!requireMember(req, reply)) return;
    return all<Row>(`${LIST} WHERE t.office_id = ? ORDER BY t.position, t.created_at`, (req.params as { officeId: string }).officeId).map(({ sentText, ...t }) => t);
  });

  r.post(base, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const b = parse(fields.partial().required({ title: true }).extend({ iniciar: z.boolean().default(false) }), req, reply);
    if (!b) return;
    const { officeId } = req.params as { officeId: string };
    const { iniciar, ...f } = b;
    const bad = wrong(officeId, f) ?? (iniciar && !f.clientId ? 'Escolha o cliente da task para iniciar com a IA.' : null);
    if (bad) return reply.code(400).send({ error: bad });
    const by = `user:${req.user.id}`, status = f.status ?? 'a_fazer', id = uid();
    insert('tasks', { clientId: null, description: '', kind: 'outro', process: null, priority: 'media', assignee: null, dueDate: null, position: topOf(officeId, status),
      ...f, id, officeId, status, createdBy: by, createdAt: now(), updatedAt: now() } as never);
    invalidate(officeId, 'tasks');
    logActivity(officeId, by, 'criou a task', f.title);
    // a task fica salva mesmo que a IA não consiga começar: o aviso volta junto
    const aviso = iniciar ? startTask(one<Row>('SELECT * FROM tasks WHERE id = ?', id)!, by) : null;
    return { ...view(id), aviso };
  });

  r.patch(`${base}/:id`, async (req, reply) => {
    const t = find(req, reply);
    if (!t) return;
    const b = parse(fields.partial(), req, reply);
    if (!b) return;
    const bad = wrong(t.officeId, b);
    if (bad) return reply.code(400).send({ error: bad });
    if (b.clientId !== undefined && b.clientId !== t.clientId && t.workerId) return reply.code(409).send({ error: 'A conversa desta task já é de um cliente. Crie outra task para o outro cliente.' });
    const moved = b.status && b.status !== t.status;
    if (moved && b.position === undefined) b.position = topOf(t.officeId, b.status!);
    patch(t, { ...b, ...(moved ? { pausedAt: null } : {}) });
    return view(t.id);
  });

  r.post(`${base}/:id/iniciar`, async (req, reply) => {
    const t = find(req, reply);
    if (!t) return;
    const by = `user:${req.user.id}`, err = startTask(t, by);
    if (err) return reply.code(409).send({ error: err });
    logActivity(t.officeId, by, 'iniciou a task com IA', t.title);
    return view(t.id);
  });

  /** Ações que tiram a IA da task: com trabalho em andamento, só com a confirmação de quem clicou. */
  const stopping = (name: string, did: string, run: (t: Row, by: string) => string | null) =>
    r.post(`${base}/:id/${name}`, async (req, reply) => {
      const t = find(req, reply);
      if (!t) return;
      const b = parse(z.object({ parar: z.boolean().default(false) }), req, reply);
      if (!b) return;
      const active = activeJobs(t.workerId), waiting = inTriage(t.workerId);
      if ((active.length || waiting.length) && !b.parar) return reply.code(409).send({ error: waiting.length || active.some((j) => j.status !== 'aguardando') ? 'A IA está trabalhando nesta task.' : 'A IA está esperando uma resposta sua nesta task.' });
      for (const j of active) cancelJob(j.id);
      for (const d of waiting) update('demands', d.id, { status: 'backlog', auto: false, updatedAt: now() } as never);
      if (waiting.length) invalidate(t.officeId, 'demands');
      const by = `user:${req.user.id}`, err = run(t, by);
      if (err) return reply.code(409).send({ error: err });
      logActivity(t.officeId, by, did, t.title);
      return view(t.id);
    });
  stopping('pausar', 'pausou a task', (t) => { patch(t, { status: 'backlog', position: topOf(t.officeId, 'backlog'), pausedAt: now() }); return null; });
  stopping('concluir', 'concluiu a task', (t) => { settleRequests(t); patch(t, { status: 'entregue', position: topOf(t.officeId, 'entregue'), pausedAt: null }); return null; });
  stopping('arquivar', 'arquivou a task', (t, by) => {
    settleRequests(t);
    // a conversa grava a memória do cliente e o resumo antes de sair da lista, como ao arquivar pelo cliente
    if (t.workerId && one('SELECT id FROM workers WHERE id = ? AND archived_at IS NULL', t.workerId)) {
      const e = closeSession(t.officeId, t.workerId, by).error;
      if (e) return e;
    }
    patch(t, { archivedAt: now(), pausedAt: null });
    return null;
  });

  r.post(`${base}/:id/restaurar`, async (req, reply) => {
    const t = find(req, reply);
    if (!t) return;
    if (activeJobs(t.workerId).length) return reply.code(409).send({ error: 'A conversa ainda está sendo guardada. Tente de novo em um minuto.' });
    if (t.workerId) { update('workers', t.workerId, { archivedAt: null }); invalidate(t.officeId, 'workers'); }
    patch(t, { archivedAt: null });
    logActivity(t.officeId, `user:${req.user.id}`, 'restaurou a task', t.title);
    return view(t.id);
  });
}
