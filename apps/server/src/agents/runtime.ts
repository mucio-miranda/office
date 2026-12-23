import { startCodexJob } from './codex-production.ts';
import { continuationPrompt } from './continuation.ts';
import { changedSkillFiles, skillsFingerprint } from './curator.ts';
import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { APPROVAL_MARKER, APPROVED_MARKER, uid, type AgentJob, type AgentProfile, type Client, type Demand, type JobLive, type JobMessage, type LiveStep, type Office, type Stage, type Worker } from '@office/shared';
import { config } from '../config.ts';
import { all, insert, now, one, update, logActivity } from '../db.ts';
import { broadcast, invalidate } from '../realtime.ts';
import { houseRules } from './templates.ts';
import { mcpConfig } from './tools.ts';
import { onDemandFor, userServers } from './ondemand.ts';
import { openLiveForJob, releaseLiveForJob } from './live.ts';
import { latestUsage, pct, recordUsage } from './usage.ts';
import { MAX_LIMIT_RETRIES, clockText, hitFiveHourLimit, retryAt } from './limit.ts';
import { onJobCheckpoint, onJobFinished } from './pipeline.ts';
import { availableDirs, deniedTools, mentionedDirs, recordWorkerSkills, takeSkillsUnlock } from './permissions.ts';
import { startHistory } from './skillsRepo.ts';
import { anexosDir, isOwner } from './attachments.ts';
import { pickRunnable, queueRank, turnCost, waitReason, type QueueEntry } from './queue.ts';
import { ensureTitular, syncWorker } from './workers.ts';
import { addPreviews, mediaPaths } from './previews.ts';
import { rendersInBackground, stopBackgroundOfJob, wireBackground } from './background.ts';

/**
 * Cada funcionário de IA é uma sessão do Claude Code em modo headless (`claude -p`). Ela roda dentro da pasta do
 * cliente, como quando alguém abre o Claude Code lá: vale a memória dessa pasta e, das pastas acima, o CLAUDE.md
 * e as skills do escritório. Sem cliente, roda na pasta raiz. A saída `stream-json` vira mensagens no chat do
 * funcionário e muda o estado do avatar no mundo 3D.
 *
 * Cada cliente tem uma conversa só: toda tarefa dele retoma a mesma sessão, e o funcionário é só um rótulo do tipo de
 * trabalho. A exceção é a aprovação pela IA, que lê as peças em sessão própria, sem o histórico de quem as fez.
 */

const running = new Map<string, ChildProcess | null>();
const queue: { jobId: string; input: string; resume: boolean }[] = [];
/** Mensagem que interrompeu o trabalho: entra assim que o processo fechar. */
const interrupts = new Map<string, string>();
/** Mensagens que chegaram com o funcionário trabalhando: ele termina o que está fazendo e recebe todas juntas. */
const followups = new Map<string, string>();
/**
 * Entrada aberta de quem está trabalhando: a mensagem enviada no meio do trabalho entra no próximo passo do funcionário,
 * como no terminal (Warp, Claude Code), sem esperar a tarefa acabar. Fecha quando ele termina a rodada.
 */
const liveInput = new Map<string, ChildProcess>();
const userLine = (text: string) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: '' })}\n`;

/** Entrega a mensagem para o funcionário que está trabalhando. Devolve false se a entrada já fechou (vai depois, como continuação). */
function injectLive(jobId: string, text: string) {
  const child = liveInput.get(jobId);
  if (!child?.stdin || child.stdin.destroyed || child.stdin.writableEnded) return false;
  try { child.stdin.write(userLine(text)); return true; } catch { return false; }
}
function closeLiveInput(jobId: string) {
  const child = liveInput.get(jobId);
  liveInput.delete(jobId);
  try { child?.stdin?.end(); } catch { /* já fechou */ }
}
/** Novidade que chegou com o funcionário esperando você (ex.: o ajudante terminou): entra junto com a sua resposta. */
const notes = new Map<string, string>();
/** Recado para a próxima vez que esta conversa andar (ex.: aprovado na Mesa), sem acordar o funcionário agora. */
export function noteForNextTurn(jobId: string, text: string) {
  notes.set(jobId, notes.has(jobId) ? `${notes.get(jobId)}

${text}` : text);
}

/** Token de cada tarefa rodando: o servidor MCP `office` só alcança o cliente dela. Vive na memória e some ao fim. */
const jobTokens = new Map<string, string>();
export function issueJobToken(jobId: string) {
  const token = randomBytes(24).toString('hex');
  jobTokens.set(jobId, token);
  return token;
}
export const jobForToken = (token: string | undefined) => {
  if (!token) return undefined;
  for (const [jobId, t] of jobTokens) if (t === token) return one<AgentJob>('SELECT * FROM jobs WHERE id = ?', jobId);
  return undefined;
};

/**
 * Vez do navegador: o Chrome e a pasta Downloads são um só para todos os clientes. O gancho de cada tarefa pede a vez
 * antes de usar o Chrome; ela fica com a tarefa enquanto o uso continua e volta ao fim da tarefa, com
 * `navegador_liberar` ou depois de 10 minutos sem uso.
 */
const BROWSER_LEASE = 10 * 60_000;
let browser: { jobId: string; until: number } | null = null;
const browserWaiting = new Set<string>();
const clientNameOf = (jobId: string) => one<{ name: string }>('SELECT c.name FROM jobs j JOIN clients c ON c.id = j.client_id WHERE j.id = ?', jobId)?.name;

/**
 * Teto de contexto dos funcionários, em tokens: o padrão do Claude Code. Ao passar disso a conversa é resumida e segue,
 * como no terminal; nunca para o trabalho (a trava de "resumo em loop" da v0.15.37 parava no meio e foi tirada em 24/11).
 */
export const COMPACT_WINDOW = 200_000;
/** Limite semanal da assinatura a partir do qual a conversa avisa (uma vez por semana e por faixa). */
export const LIMIT_ALERTS = [0.8, 0.95];
const limitAlerted = new Set<string>();
/** pedidos parados pelo limite de 5 h: quantas vezes já voltaram sozinhos */
const limitRetries = new Map<string, number>();

// a vez do render: o gancho pede só quando o comando renderiza ou transcreve, e devolve quando ele termina
const RENDER_LEASE = 3 * 3_600_000;
let render: { jobId: string; until: number } | null = null;
const renderWaiting = new Set<string>();

export function takeRender(job: AgentJob) {
  const t = Date.now();
  // quem renderiza em segundo plano segura a vez mesmo depois que a parte dele acabou
  if (render && render.jobId !== job.id && (jobTokens.has(render.jobId) || rendersInBackground(render.jobId)) && render.until > t) {
    if (!renderWaiting.has(job.id)) {
      renderWaiting.add(job.id);
      const who = clientNameOf(render.jobId);
      addMessage(job.id, job.officeId, 'sistema', `Esperando a vez de renderizar${who ? `: o vídeo de ${who} está renderizando` : ''}. Vídeo renderiza um por vez; sigo assim que ele terminar.`);
    }
    return false;
  }
  render = { jobId: job.id, until: t + RENDER_LEASE };
  if (renderWaiting.delete(job.id)) addMessage(job.id, job.officeId, 'sistema', 'Peguei a vez de renderizar. Seguindo.');
  return true;
}

export function releaseRender(jobId: string) {
  renderWaiting.delete(jobId);
  if (render?.jobId === jobId && !rendersInBackground(jobId)) render = null;
}

export function takeBrowser(job: AgentJob) {
  const t = Date.now();
  // o token só existe enquanto a tarefa roda: tarefa encerrada não segura o navegador
  if (browser && browser.jobId !== job.id && jobTokens.has(browser.jobId) && browser.until > t) {
    if (!browserWaiting.has(job.id)) {
      browserWaiting.add(job.id);
      const who = clientNameOf(browser.jobId);
      addMessage(job.id, job.officeId, 'sistema', `Esperando a vez do navegador${who ? `: ${who} está usando o Chrome` : ''}. Sigo assim que ele liberar.`);
    }
    return false;
  }
  browser = { jobId: job.id, until: t + BROWSER_LEASE };
  if (browserWaiting.delete(job.id)) addMessage(job.id, job.officeId, 'sistema', 'Peguei a vez do navegador. Seguindo.');
  return true;
}

export function releaseBrowser(jobId: string) {
  browserWaiting.delete(jobId);
  if (browser?.jobId === jobId) browser = null;
}

/**
 * O que cada funcionário está fazendo agora, como no terminal: o passo atual com o relógio correndo e o fim da saída dos
 * últimos comandos. Fica só na memória (a conversa guarda a linha resumida de cada passo).
 */
const liveState = new Map<string, JobLive>();
const stepIds = new Map<string, Map<string, { step: LiveStep; tool: string }>>();
export const jobLiveOf = (jobId: string): JobLive => liveState.get(jobId) ?? { current: null, recent: [], answeredAt: null };
function liveOf(jobId: string) {
  let l = liveState.get(jobId);
  if (!l) { l = { current: null, recent: [], answeredAt: null }; liveState.set(jobId, l); }
  return l;
}
const sendLive = (officeId: string, jobId: string) => broadcast(officeId, { t: 'jobLive', jobId, live: liveOf(jobId) });
/** Saída que vale mostrar: a de comandos e ferramentas externas (a de Read é o próprio arquivo). */
const SHOW_OUTPUT = /^(Bash|PowerShell|mcp__|WebSearch|WebFetch|Skill)/;
function stepStarted(officeId: string, jobId: string, toolId: string, tool: string, text: string) {
  const l = liveOf(jobId);
  const step: LiveStep = { text, startedAt: now() };
  if (!stepIds.has(jobId)) stepIds.set(jobId, new Map());
  stepIds.get(jobId)!.set(toolId, { step, tool });
  l.current = step;
  l.answeredAt = null;
  sendLive(officeId, jobId);
}
export function outputTail(content: unknown, lines = 12, max = 1500) {
  const text = typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text: unknown }).text) : '')).join('\n') : '';
  const tail = text.replace(/\r/g, '').trimEnd().split('\n').slice(-lines).join('\n');
  return tail.length > max ? `…${tail.slice(-max)}` : tail;
}
function stepEnded(officeId: string, jobId: string, toolId: string, content: unknown, isError: boolean) {
  const ids = stepIds.get(jobId);
  const hit = ids?.get(toolId);
  if (!ids || !hit) return;
  ids.delete(toolId);
  const { step, tool } = hit;
  step.ms = Date.now() - Date.parse(step.startedAt);
  step.ok = !isError;
  if (SHOW_OUTPUT.test(tool) || isError) step.output = outputTail(content);
  const l = liveOf(jobId);
  l.recent = [...l.recent, step].slice(-6);
  if (l.current === step) l.current = [...ids.values()].at(-1)?.step ?? null;
  sendLive(officeId, jobId);
}
function liveClosed(officeId: string, jobId: string) {
  stepIds.delete(jobId);
  const l = liveOf(jobId);
  l.current = null;
  l.answeredAt = null;
  sendLive(officeId, jobId);
}

/**
 * Quando a parte respondeu (evento `result`) mas o processo não fechou: algo que ele deixou aberto (um comando em segundo
 * plano do Claude Code) segura a sessão, e as mensagens da pessoa ficavam esperando por horas (07/12/2026). Passado um
 * minuto, mensagem nova encerra o que ficou aberto e segue com ela.
 */
const answeredAt = new Map<string, number>();
const LINGER_MS = 60_000;
function flushIfLingering(jobId: string) {
  const at = answeredAt.get(jobId);
  const child = running.get(jobId);
  if (!at || !child || !followups.has(jobId) || Date.now() - at < LINGER_MS) return;
  answeredAt.delete(jobId);
  const job = one<AgentJob>('SELECT office_id FROM jobs WHERE id = ?', jobId);
  if (job) addMessage(jobId, job.officeId, 'sistema', 'O funcionário já tinha respondido, mas um comando que ele deixou aberto segurava a conversa. Encerrei esse comando para seguir com a sua mensagem.');
  killTree(child);
}

/** Quem já foi avisado do motivo da espera na fila (o aviso sai uma vez por espera). */
const queueNoticed = new Set<string>();

const RENDER_CMD = config.renderCmd;

function systemPrompt(agent: AgentProfile, office: Office, toolHints: string[]) {
  const fill = (s: string) =>
    s
      .replaceAll('{{OFFICE_NAME}}', office.name)
      .replaceAll('{{OFFICE_ROOT}}', office.rootPath)
      .replaceAll('{{OFFICE_RENDER}}', RENDER_CMD)
      .replaceAll('{{APPROVAL_MARKER}}', APPROVAL_MARKER)
      .replaceAll('{{TODAY}}', new Date().toLocaleDateString('pt-BR'));
  const tools = toolHints.length
    ? `\n\n## Suas ferramentas criativas (MCP)\n${toolHints.join('\n')}\nCada servidor lista os próprios comandos (\`command_list\` ou equivalente): consulte antes de usar.`
    : '';
  // o funcionário pode ter sido renomeado: a persona ainda pode trazer o nome do modelo
  const named = agent.persona.includes(agent.name) ? '' : `Neste escritório, você se chama **${agent.name}** (${agent.role}). Se o texto abaixo usar outro nome, vale este.\n\n`;
  return `${named}${fill(agent.persona)}\n\n${fill(houseRules())}\n\nSua função é só um rótulo do tipo de trabalho: todas as skills de \`.claude/skills\` são suas, e você combina as que o pedido precisar.${tools}`;
}

/** `user:<id>` vira o nome da pessoa; funcionário e sistema ficam sem nome. */
export function authorName(by: string | undefined) {
  const id = by?.replace(/^user:/, '');
  if (!id || id.startsWith('agent:')) return null;
  return one<{ name: string }>('SELECT name FROM users WHERE id = ?', id)?.name ?? null;
}

export function addMessage(jobId: string, officeId: string, role: JobMessage['role'], text: string, author: string | null = null) {
  const message: JobMessage = { id: uid(), jobId, role, text, author, createdAt: now() };
  insert('job_messages', message as never);
  broadcast(officeId, { t: 'jobMessage', message });
}

function setJob(jobId: string, patch: Partial<AgentJob>) {
  update('jobs', jobId, { ...patch, updatedAt: now() });
  const job = one<AgentJob>('SELECT * FROM jobs WHERE id = ?', jobId)!;
  broadcast(job.officeId, { t: 'job', job });
  // o funcionário vai para a sala do trabalho, espera ali ou volta para a copa
  if (patch.status) syncWorker(job);
  return job;
}

function setAgentStatus(agentId: string, officeId: string, status: AgentProfile['status']) {
  update('agents', agentId, { status });
  invalidate(officeId, 'agents');
}

/** Resumo legível de uma chamada de ferramenta para o chat do funcionário. */
function describeTool(name: string, input: Record<string, unknown>) {
  const s = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').slice(0, 160);
  if (name === 'Bash' || name === 'PowerShell') return `${name}: ${s(input.command)}`;
  if (['Read', 'Write', 'Edit'].includes(name)) return `${name}: ${s(input.file_path)}`;
  if (name === 'Skill') return `Usando a skill ${s(input.skill)}`;
  if (name === 'Glob' || name === 'Grep') return `${name}: ${s(input.pattern)}`;
  if (name === 'WebSearch') return `Pesquisando: ${s(input.query)}`;
  // mcp__photocraft__command_run → "photocraft · command_run layer.new"
  const m = name.match(/^mcp__([^_]+(?:_[^_]+)*)__(.+)$/);
  if (m) {
    const detail = input.id ?? input.command ?? input.path ?? input.file ?? '';
    return `${m[1]} · ${m[2]}${detail ? ` ${s(detail)}` : ''}`;
  }
  return name;
}

/** Funções que não pegam mais trabalho de cliente: todas tinham as mesmas skills, e dividir por função espalhava o cliente em vários chats. */
export const CLIENT_FUNCTIONS = ['copywriter', 'designer', 'editor-de-video', 'gerente'];
export const SESSION_AGENT = 'sessao';

/** Trabalho de cliente roda sempre no perfil "Sessão" (todas as skills e ferramentas); Rafa e Nina ficam para a agência. */
export function clientAgentId(officeId: string, agentId: string, clientId?: string | null) {
  if (!clientId) return agentId;
  const a = one<{ slug: string; base: string | null }>('SELECT slug, base FROM agents WHERE id = ?', agentId);
  if (a && !CLIENT_FUNCTIONS.includes(a.base ?? a.slug)) return agentId;
  return one<{ id: string }>('SELECT id FROM agents WHERE office_id = ? AND slug = ?', officeId, SESSION_AGENT)?.id ?? agentId;
}

export function enqueueJob(params: { officeId: string; agentId: string; demandId: string | null; prompt: string; createdBy: string; stage?: Stage; cwd?: string | null; clientId?: string | null; display?: string; workerId?: string | null; model?: string | null }) {
  // a conversa do cliente é a do titular dele; a revisão pela IA é função do sistema, sem funcionário
  const workerId = params.workerId !== undefined ? params.workerId
    : params.clientId && params.stage !== 'aprovacao' ? ensureTitular(params.officeId, params.clientId, params.createdBy).id : null;
  const job: AgentJob & { createdBy: string } = {
    id: uid(), officeId: params.officeId, agentId: clientAgentId(params.officeId, params.agentId, params.clientId), demandId: params.demandId, stage: params.stage ?? null, clientId: params.clientId ?? null, workerId,
    prompt: params.prompt, status: 'fila', sessionId: null, costUsd: 0, cwd: params.cwd ?? null, model: params.model ?? null,
    createdBy: params.createdBy, createdAt: now(), updatedAt: now(),
  };
  insert('jobs', job as never);
  addMessage(job.id, job.officeId, 'usuario', params.display ?? params.prompt, authorName(params.createdBy));
  broadcast(job.officeId, { t: 'job', job });
  queue.push({ jobId: job.id, input: params.prompt, resume: false });
  pump();
  return job;
}

/** Resposta humana a um checkpoint: continua a mesma sessão do Claude Code. */
export function replyToJob(jobId: string, text: string, display?: string, by?: string) {
  const job = one<AgentJob>('SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) throw new Error('Tarefa não encontrada');
  if (running.has(jobId)) throw new Error('O funcionário ainda está trabalhando nesta tarefa.');
  addMessage(jobId, job.officeId, 'usuario', display ?? text, authorName(by));
  const note = notes.get(jobId);
  notes.delete(jobId);
  setJob(jobId, { status: 'fila' });
  queue.push({ jobId, input: note ? `${note}\n\n${text}` : text, resume: !!job.sessionId });
  pump();
}

/**
 * Uma novidade para a conversa de um funcionário (o ajudante terminou, o pedido foi recusado), sem ser mensagem de
 * pessoa: na fila, junta com o que espera; trabalhando, entra quando ele terminar a parte atual; esperando você, vai junto
 * com a sua resposta; parado, a conversa continua com ela.
 */
export function deliverToJob(jobId: string, text: string, display: string, _by?: string, opts: { freshTurn?: boolean; wake?: boolean } = {}) {
  const job = one<AgentJob>('SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) return;
  addMessage(jobId, job.officeId, 'sistema', display);
  const waiting = queue.find((q) => q.jobId === jobId);
  if (waiting) { waiting.input += `\n\n${text}`; return; }
  if (running.has(jobId)) {
    // freshTurn: a novidade muda o que a próxima parte pode fazer (skills liberadas), então nunca entra na parte que já roda
    if (opts.freshTurn || !injectLive(jobId, text)) followups.set(jobId, followups.has(jobId) ? `${followups.get(jobId)}\n\n${text}` : text);
    flushIfLingering(jobId);
    return;
  }
  // wake: o render em segundo plano terminou; acorda o funcionário mesmo se ele esperava a pessoa, para mostrar o resultado
  if (job.status === 'aguardando' && !opts.freshTurn && !opts.wake) { notes.set(jobId, notes.has(jobId) ? `${notes.get(jobId)}\n\n${text}` : text); return; }
  if (opts.freshTurn) { const n = notes.get(jobId); notes.delete(jobId); if (n) text = `${n}\n\n${text}`; }
  setJob(jobId, { status: 'fila' });
  queue.push({ jobId, input: text, resume: !!job.sessionId });
  pump();
}

/** Encerra o funcionário e o que ele abriu, como um render ou um script: no Windows, `kill` só alcança o primeiro processo. */
function killTree(child: ChildProcess) {
  if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else child.kill();
}

/** Correção no meio do trabalho: para o que está rodando e continua a mesma conversa com a mensagem, como Esc no terminal. */
export function interruptJob(jobId: string, text: string, display?: string, by?: string) {
  const job = one<AgentJob>('SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) throw new Error('Tarefa não encontrada');
  const waiting = queue.find((q) => q.jobId === jobId);
  if (waiting) {
    addMessage(jobId, job.officeId, 'usuario', display ?? text, authorName(by));
    waiting.input += `\n\n${text}`;
    return;
  }
  if (!running.has(jobId)) return replyToJob(jobId, text, display, by);
  const child = running.get(jobId);
  if (!child) throw new Error('O funcionário ainda está abrindo as ferramentas. Tente de novo em alguns segundos.');
  addMessage(jobId, job.officeId, 'usuario', display ?? text, authorName(by));
  interrupts.set(jobId, interrupts.has(jobId) ? `${interrupts.get(jobId)}\n\n${text}` : text);
  killTree(child);
}

/**
 * Mensagem nova com o funcionário trabalhando: não interrompe. Ela fica guardada e, quando ele terminar esta parte,
 * continua a mesma conversa com todas as mensagens que chegaram, na ordem. Na fila, junta com o pedido que espera.
 */
export function followUpJob(jobId: string, text: string, display?: string, by?: string) {
  const job = one<AgentJob>('SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) throw new Error('Tarefa não encontrada');
  const waiting = queue.find((q) => q.jobId === jobId);
  if (waiting) {
    addMessage(jobId, job.officeId, 'usuario', display ?? text, authorName(by));
    waiting.input += `\n\n${text}`;
    return;
  }
  if (!running.has(jobId)) return replyToJob(jobId, text, display, by);
  addMessage(jobId, job.officeId, 'usuario', display ?? text, authorName(by));
  // como no terminal: entra no próximo passo dele, sem interromper o que está fazendo
  if (injectLive(jobId, text)) return;
  followups.set(jobId, followups.has(jobId) ? `${followups.get(jobId)}\n\n${text}` : text);
  flushIfLingering(jobId);
}

export function cancelJob(jobId: string) {
  const idx = queue.findIndex((q) => q.jobId === jobId);
  if (idx >= 0) queue.splice(idx, 1);
  const child = running.get(jobId);
  if (child) killTree(child);
  releaseLiveForJob(jobId);
  releaseBrowser(jobId);
  stopBackgroundOfJob(jobId);
  releaseRender(jobId);
  queueNoticed.delete(jobId);
  const job = setJob(jobId, { status: 'cancelado' });
  setAgentStatus(job.agentId, job.officeId, 'livre');
}

function queueEntry(jobId: string, isReply: boolean): QueueEntry {
  const job = one<AgentJob>('SELECT id, client_id, worker_id, demand_id, agent_id, stage FROM jobs WHERE id = ?', jobId)!;
  const d = job.demandId ? one<Pick<Demand, 'kind' | 'priority'>>('SELECT kind, priority FROM demands WHERE id = ?', job.demandId) : undefined;
  // vídeo não trava mais a tarefa inteira: só o comando de render pede a vez (gancho), o roteiro e a decupagem correm juntos
  // uma conversa roda um passo por vez: a trava é por sessão (várias sessões do mesmo cliente andam juntas), e o cliente
  // só vale para tarefas sem sessão (revisão pela IA)
  return { id: jobId, clientId: job.workerId ?? job.clientId ?? null, lane: null, rank: queueRank(d?.priority, isReply) };
}

function pump() {
  const entries = queue.map((q) => queueEntry(q.jobId, q.resume));
  const busy = [...running.keys()].map((j) => queueEntry(j, false));
  const picked = pickRunnable(entries, busy, config.maxConcurrentJobs);
  for (const id of picked) {
    queueNoticed.delete(id);
    const next = queue.splice(queue.findIndex((q) => q.jobId === id), 1)[0];
    void start(next.jobId, next.input, next.resume);
  }
  // quem ficou na fila sabe por quê
  const after = [...busy, ...entries.filter((e) => picked.includes(e.id))];
  for (const e of entries) {
    if (picked.includes(e.id) || queueNoticed.has(e.id)) continue;
    const why = waitReason(e, after, config.maxConcurrentJobs);
    if (!why) continue;
    queueNoticed.add(e.id);
    const job = one<{ officeId: string }>('SELECT office_id FROM jobs WHERE id = ?', e.id);
    if (job) addMessage(e.id, job.officeId, 'sistema', why);
  }
}

async function start(jobId: string, typed: string, resume: boolean) {
  const job = one<AgentJob>('SELECT * FROM jobs WHERE id = ?', jobId)!;
  const agent = one<AgentProfile>('SELECT * FROM agents WHERE id = ?', job.agentId)!;
  const office = one<Office>('SELECT * FROM offices WHERE id = ?', job.officeId)!;
  // reserva a vaga enquanto os apps ao vivo abrem
  running.set(jobId, null);
  const client = job.clientId ? one<Client>('SELECT * FROM clients WHERE id = ?', job.clientId) : undefined;
  const reviewer = job.stage === 'aprovacao';
  // o ajudante trabalha em sessão própria, fora da conversa do cliente (que é a do titular)
  const helper = job.workerId ? one<Pick<Worker, 'role' | 'name' | 'provider'>>('SELECT role, name, provider FROM workers WHERE id = ?', job.workerId) : undefined;
  const isHelper = helper?.role === 'ajudante';
  const conversation = client && !reviewer && !isHelper ? client : undefined;
  // cada titular é uma sessão do cliente, com a sua conversa: várias podem existir e rodar ao mesmo tempo
  const holder = conversation && job.workerId ? one<Worker>('SELECT * FROM workers WHERE id = ?', job.workerId) : undefined;
  // vale a conversa atual da sessão: depois de uma conversa nova (sessionId vazio), um pedido antigo que estava em aberto
  // continua na conversa nova, e não reabre a antiga (que era justamente a grande)
  const codex = !reviewer && helper?.provider === 'codex';
  const engine = codex ? 'GPT Codex' : 'Claude Code';
  const session = holder ? holder.sessionId ?? null : conversation ? conversation.sessionId ?? null : (resume ? job.sessionId : null);
  // sem sessão para retomar, a mensagem precisa levar o pedido junto: inteiro na primeira vez; se a tarefa já rodou numa
  // conversa anterior (conversa nova), só o cabeçalho e as regras, para não recomeçar o processo do zero
  const continuing = !session && !!job.sessionId && !codex;
  const input = !session && typed !== job.prompt ? `${continuing ? continuationPrompt(job.prompt) : job.prompt}\n\n${typed}` : typed;
  // quanto a sessão retomada já tinha custado, para somar só o que esta rodada gastou
  let sessionTotal = session ? (holder?.sessionId === session ? holder.sessionCost ?? 0 : conversation?.sessionId === session ? conversation.sessionCost ?? 0 : job.sessionCost ?? 0) : 0;
  // o cliente guarda a última conversa usada (telas e rotinas antigas); a sessão guarda a dela
  const saveSession = (id: string) => {
    if (holder) { update('workers', holder.id, { sessionId: id }); invalidate(office.id, 'workers'); }
    if (conversation && !codex) update('clients', conversation.id, { sessionId: id });
  };

  const dir = path.join(config.dataDir, 'jobs', jobId);
  mkdirSync(dir, { recursive: true });
  // trabalho de cliente roda só com as skills, como no terminal: sem app aberto na tela nem servidores extras
  // trabalho de cliente (conversa, ajudante, virada de mês) roda só com as skills: nenhum app abre na tela
  const isProcess = !!job.stage || isHelper || !!job.clientId;
  // modo ao vivo: o app abre na tela e o servidor MCP vira uma ponte para a janela
  const liveIds = isProcess ? [] : (agent.live ?? []).filter((id) => (agent.mcp ?? []).includes(id));
  let bridges = {};
  if (liveIds.length) {
    setJob(jobId, { status: 'rodando' });
    setAgentStatus(agent.id, office.id, 'trabalhando');
    const r = await openLiveForJob(job, office, liveIds);
    bridges = r.bridges;
    if (r.failed.length) {
      addMessage(jobId, office.id, 'sistema', `Não consegui abrir ao vivo: ${r.failed.join(', ')} (limite de ${config.maxLiveApps} apps abertos ou o app não respondeu). Essa ferramenta segue sem janela.`);
    }
    if (one<AgentJob>('SELECT status FROM jobs WHERE id = ?', jobId)?.status === 'cancelado') {
      running.delete(jobId);
      releaseLiveForJob(jobId);
      pump();
      return;
    }
  }
  // ferramentas criativas instaladas: um servidor MCP por ferramenta, com as pastas do escritório
  // daily report: só lê o levantamento e grava o relatório. Sem integrações nem servidores MCP, que somam centenas de
  // milhares de tokens de definição de ferramenta a cada passo
  const lean = job.prompt.startsWith('# Daily report');
  const mcp = mcpConfig(isProcess || lean ? [] : agent.mcp ?? [], office, bridges);
  // funcionário que assumiu na virada do mês: a primeira conversa começa pela passagem do anterior
  const handoff = !isHelper && !session && job.workerId ? one<{ handoff: string | null }>('SELECT handoff FROM workers WHERE id = ?', job.workerId)?.handoff : null;
  if (handoff && existsSync(handoff)) mcp.hints.push(`- **Passagem de bastão**: antes de começar, leia \`${handoff}\`, escrita pelo funcionário que cuidou deste cliente antes de você.`);
  const usesChrome = !reviewer && !lean && agent.allowedTools.includes('mcp__claude-in-chrome');
  const token = (job.clientId && !reviewer) || usesChrome ? issueJobToken(jobId) : null;
  // calendário de conteúdo: toda tarefa de cliente pode ler e atualizar o dele
  if (!codex && job.clientId && !reviewer && token && existsSync(config.officeMcp)) {
    mcp.servers.office = {
      command: process.execPath, args: [config.officeMcp],
      env: { ELECTRON_RUN_AS_NODE: '1', OFFICE_API: `http://127.0.0.1:${config.port}`, OFFICE_JOB_TOKEN: token },
    };
    mcp.hints.push('- **Office** (servidor MCP `office`): o calendário de conteúdo do cliente. Use `calendario_listar` antes de planejar ou produzir. Quando a pessoa aprovar o calendário do mês, registre todos os posts com `calendario_salvar` (data, formato, tema, número), sem repetir os que já estão lá: arquivo de planejamento no Drive não aparece no Office. Quando a pessoa aprovar uma legenda, grave o texto final em `caption` do post na mesma hora (pelo `id`; crie o post se faltar): é de lá que a apresentação do cliente lê, e legenda só em .md, PDF ou .json não aparece nela. Rascunho não vai para `caption`, e legenda que já está no post só muda a pedido da pessoa. Durante a produção, mova cada peça de etapa: referencia > composicao > tunning > conferencia > aprovado > drive > postado, com os caminhos das peças finais em `files`. O tunning é parte do design: arte só passa de conferência com `tunning: "feito"`. Só uma pessoa dispensa o tunning, pela tela: se alguém pedir sem tunning, avise que precisa ser marcado no calendário.');
    mcp.hints.push('- **Arquivos do Drive** (`drive_caminho`, `copiar_para_local`, `copia_status`, `mover`): link do Drive que a pessoa mandar vira caminho no H: com `drive_caminho` (não procure pelo nome nem leia o banco do Drive por script). vídeo bruto e arquivo grande no Drive (H:) primeiro vão para o disco com `copiar_para_local`, na pasta TMP do trabalho; ler direto do H: com ffmpeg/whisper corta no meio. Mover ou renomear só com `mover` e só quando a pessoa pedir (comandos de mover são bloqueados; não peça para ela "liberar permissão", isso não existe aqui).');
    mcp.hints.push('- **Drive fora do H: e git** (`drive_copiar`, `drive_atalho`, `git_local`, `pedir_comando`): link só compartilhado com a conta (fora do Meu Drive) se copia para a pasta da agência com `drive_copiar` (Drive para Drive, sem baixar) ou ganha atalho com `drive_atalho`; não peça para a pessoa criar atalho nem use o Chrome para isso. Git em outra pasta: `git_local`. Enviar ao GitHub e criar repositório: `pedir_comando`.');
    mcp.hints.push('- **Comando demorado** (`segundo_plano_iniciar`, `segundo_plano_ver`, `segundo_plano_parar`): render, transcrição de lote, fila de bases, tudo que passa de ~2 min roda pelo Office com `segundo_plano_iniciar` (comando, pasta, título). Diga à pessoa o que está rodando e encerre a sua parte: a conversa mostra o progresso e o resultado chega aqui quando terminar, acordando você para seguir. Bash em segundo plano, Monitor e espera com sleep/until são bloqueados: seguravam a conversa e a pessoa ficava sem resposta.');
    if (!isHelper) mcp.hints.push('- **Skills** (`pedir_skills`): para alterar ou criar uma skill (a pessoa pediu, ou confirmou que a correção vale para todos os clientes), peça com `pedir_skills` dizendo o que muda e pare com a linha de aprovação. As skills ficam travadas até o dono permitir; aí a próxima parte roda com elas liberadas.');
    if (!isHelper) mcp.hints.push('- **Ajudante** (`pedir_ajudante`): quando uma parte do trabalho pode andar em paralelo (ex.: tratar as fotos enquanto você monta os carrosséis), peça um ajudante com a tarefa e o motivo. Uma pessoa precisa aprovar; siga com o resto enquanto isso. O resultado dele chega nesta conversa.');
    if (usesChrome) mcp.hints.push('- **Navegador dividido**: o Chrome e a pasta Downloads servem a todos os clientes. Ao usar o Chrome você pega a vez dele sozinho (às vezes espera outro cliente terminar). Adiante antes o que não precisa do Chrome (base, composição, scripts); junte o uso do navegador (tunning, downloads) num trecho só e, quando os arquivos baixados já estiverem na pasta do trabalho, chame `navegador_liberar` para outro cliente usar.');
  }
  // REA e outros pesados: só no pedido que os cita
  if (!codex && !reviewer && !lean) for (const d of onDemandFor(input, userServers())) {
    mcp.servers[d.id] = d.server as never;
    mcp.hints.push(d.hint);
  }
  const mcpIds = Object.keys(mcp.servers);
  const sysFile = path.join(dir, 'system.md');
  // o funcionário do cliente tem nome próprio (titular ou ajudante): é com ele que a IA se apresenta
  const system = systemPrompt(helper?.name ? { ...agent, name: helper.name } : agent, office, mcp.hints);
  writeFileSync(sysFile, system, 'utf8');

  // skills liberadas por uma pessoa para esta parte (pedir_skills > Permitir): vale só para este processo
  const skillsOpen = codex || reviewer || lean ? null : takeSkillsUnlock(jobId);
  if (skillsOpen) { try { startHistory(office); } catch { /* sem git: a mudança fica sem registro e o aviso diz isso */ } }
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--append-system-prompt-file', sysFile,
    '--permission-mode', 'acceptEdits',
    '--allowedTools', ...(reviewer ? ['Read', 'Glob', 'Grep'] : agent.allowedTools), ...mcpIds.map((id) => `mcp__${id}`),
    '--disallowedTools', ...deniedTools(office.rootPath, !!skillsOpen),
  ];
  // o modelo da tarefa (o daily vai no Sonnet); senão o escolhido na conversa do cliente; senão o do escritório
  const model = job.model ?? client?.model ?? office.defaultModel ?? null;
  if (model) args.push('--model', model);
  // só os servidores MCP do Office (e o Chrome, que entra por --chrome): sem isso o funcionário herdava todos os da máquina
  // e da conta (Notion, Trello, Drive, rea...), ~14 mil tokens a mais no início e uma lista de ~17 mil reinjetada a cada
  // resumo, o que fazia a conversa encher de novo em 2-3 minutos (resumo em loop, 23/11/2026)
  args.push('--strict-mcp-config');
  // commits e PRs do funcionário saem sem o Claude como coautor (regra da casa)
  const settingsFile = path.join(dir, 'settings.json');
  writeFileSync(settingsFile, JSON.stringify({ includeCoAuthoredBy: false, attribution: { commit: '', pr: '' } }), 'utf8');
  args.push('--settings', settingsFile);
  if (lean) args.push('--tools', 'Read', 'Write');
  if (mcpIds.length) {
    const mcpFile = path.join(dir, 'mcp.json');
    writeFileSync(mcpFile, JSON.stringify({ mcpServers: mcp.servers }, null, 2), 'utf8');
    args.push('--mcp-config', mcpFile);
  }
  // o Drive entra porque o envio aprovado na conversa é feito pelo funcionário
  const dirs = availableDirs([...new Set([...office.extraDirs, ...(office.driveRoot && !reviewer ? [office.driveRoot] : []), ...(conversation?.sessionDirs ?? [])])]);
  for (const d of dirs.ok) args.push('--add-dir', d);
  if (dirs.missing.length) addMessage(jobId, office.id, 'sistema', `Pasta indisponível: ${dirs.missing.join(', ')}. Se o trabalho depende dela, conecte o disco antes de continuar.`);
  // anexos do chat (prints colados, arquivos de outro PC) e pastas que o dono citou ou arrastou nesta mensagem
  args.push('--add-dir', anexosDir());
  if (isOwner(office.id, (job as AgentJob & { createdBy?: string }).createdBy)) for (const d of mentionedDirs(typed)) if (!dirs.ok.includes(d)) args.push('--add-dir', d);
  // a sessão retomada precisa da mesma pasta; se ela sumiu, volta para a raiz
  const cwd = job.cwd && existsSync(job.cwd) ? job.cwd : office.rootPath;
  // as skills ficam na raiz, fora da pasta do cliente
  if (path.resolve(cwd) !== path.resolve(office.rootPath)) args.push('--add-dir', office.rootPath);
  // tunning no navegador: usa a extensão do Chrome, e a imagem gerada cai em Downloads
  if (usesChrome) args.push('--chrome', '--add-dir', path.join(homedir(), 'Downloads'));
  // vez do navegador e do render: o gancho pede ao Office antes de usar o Chrome ou de renderizar (Bash com ffmpeg,
  // Whisper, motor de vídeo) e espera se outro cliente estiver usando; o render devolve a vez quando o comando termina
  if (!codex && !reviewer && token && existsSync(config.officeHook)) {
    const settingsFile = path.join(dir, 'settings.json');
    const q = (p: string) => `"${p.replace(/\\/g, '/')}"`;
    const hook = { type: 'command', command: `${q(process.execPath)} ${q(config.officeHook)}`, timeout: 4 * 3600 };
    const pre = [{ matcher: 'Bash|Monitor', hooks: [hook] }, ...(usesChrome ? [{ matcher: 'mcp__claude-in-chrome__.*', hooks: [hook] }] : [])];
    writeFileSync(settingsFile, JSON.stringify({ hooks: { PreToolUse: pre, PostToolUse: [{ matcher: 'Bash|Read', hooks: [hook] }] } }, null, 2), 'utf8');
    args.push('--settings', settingsFile);
  }
  if (session) args.push('--resume', session);

  const skillsBefore = reviewer ? null : skillsFingerprint(office);
  const turnStart = Date.now();
  setJob(jobId, { status: 'rodando', turnStartedAt: now() });
  setAgentStatus(agent.id, office.id, 'trabalhando');
  logActivity(office.id, `agent:${agent.slug}`, resume ? 'retomou' : 'começou', job.prompt.slice(0, 120));

  let child: ChildProcess;
  try {
    // CLAUDE_BIN pode apontar para um script .mjs (um Claude de mentira, nos testes da esteira)
    const [bin, pre] = /\.m?js$/.test(config.claudeBin) ? [process.execPath, [config.claudeBin]] : [config.claudeBin, []];
    // o gancho do navegador roda com o mesmo executável do Office (no app instalado, Electron em modo Node)
    const hookEnv = token ? { ELECTRON_RUN_AS_NODE: '1', OFFICE_API: `http://127.0.0.1:${config.port}`, OFFICE_JOB_TOKEN: token } : {};
    // teto de contexto: ao passar disso a conversa é resumida e segue (sem o teto ela ia a ~1 milhão de tokens, relidos a cada passo)
    // MCP_TOOL_TIMEOUT: a cópia do Drive (copiar_para_local) espera até ~4 min dentro da ferramenta
    const compact = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: process.env.OFFICE_COMPACT_WINDOW ?? String(COMPACT_WINDOW), MCP_TOOL_TIMEOUT: process.env.MCP_TOOL_TIMEOUT ?? '600000' };
    if (codex && client && token) {
      const human = one<{ createdAt: string }>("SELECT created_at FROM job_messages WHERE job_id=? AND role='usuario' AND author IS NOT NULL ORDER BY created_at DESC LIMIT 1", jobId);
      child = startCodexJob(office, client, dir, session, system, input, token, human?.createdAt, job.workerId);
    } else child = spawn(bin, [...pre, ...args], { cwd, windowsHide: true, env: { ...process.env, ...compact, ...hookEnv, OFFICE_JOB_ID: jobId } });
  } catch (e) {
    addMessage(jobId, office.id, 'sistema', `Não consegui iniciar o ${engine}: ${(e as Error).message}`);
    const failed = setJob(jobId, { status: 'erro' });
    if (codex) onJobFinished(failed, (e as Error).message, false);
    setAgentStatus(agent.id, office.id, 'erro');
    jobTokens.delete(jobId);
    running.delete(jobId);
    releaseLiveForJob(jobId);
    pump();
    return;
  }
  running.set(jobId, child);
  // o prompt vai pelo stdin (sem limite de linha de comando nem problema de aspas no Windows), e a entrada fica aberta
  // para as mensagens que chegarem durante o trabalho
  child.stdin?.on('error', () => liveInput.delete(jobId));
  if (!codex) {
    child.stdin?.write(userLine(input));
    liveInput.set(jobId, child);
  }

  let buf = '';
  let lastCtx = 0;
  let finalText = '';
  let isError = false;
  let stderr = '';
  let codexComplete = false;
  child.once('error', e => { stderr = e.message; isError = true; });
  child.stdout?.setEncoding('utf8');

  child.stdout?.on('data', (chunk) => {
    buf += chunk.toString();
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev: any;
      try { ev = JSON.parse(line); } catch { continue; }
      if (codex) {
        if (ev.type === 'thread.started' && ev.thread_id) {
          setJob(jobId, { sessionId: ev.thread_id });
          saveSession(ev.thread_id);
        } else if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') {
          finalText = ev.item.text ?? '';
          const visible = finalText.replace(APPROVAL_MARKER, '').replace(APPROVED_MARKER, '').trim();
          if (visible) addMessage(jobId, office.id, 'agente', visible);
        } else if (ev.type === 'item.started' && ev.item?.type === 'mcp_tool_call') {
          addMessage(jobId, office.id, 'ferramenta', [ev.item.server, ev.item.tool].join(' · '));
        } else if (ev.type === 'turn.completed') codexComplete = true;
        else if (ev.type === 'turn.failed') { isError = true; stderr = ev.error?.message ?? 'A rodada do Codex falhou.'; }
        continue;
      }
      if (ev.type === 'system' && ev.subtype === 'init' && ev.session_id) {
        setJob(jobId, { sessionId: ev.session_id });
        saveSession(ev.session_id);
      } else if (ev.type === 'assistant') {
        const u = ev.message?.usage;
        const ctx = u ? (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) : 0;
        // só grava quando muda de verdade (o medidor não precisa de cada passo)
        if (ctx && Math.abs(ctx - lastCtx) >= 5_000) { lastCtx = ctx; setJob(jobId, { contextTokens: ctx }); }
        for (const block of ev.message?.content ?? []) {
          if (block.type === 'text' && block.text?.trim()) {
            addMessage(jobId, office.id, 'agente', block.text.replace(APPROVAL_MARKER, '').replace(APPROVED_MARKER, '').trim());
            // vídeo ou imagem que ele entregou nesta parte (feito agora, não o bruto citado): toca na conversa e aparece no Estúdio
            try { addPreviews(jobId, mediaPaths(block.text, cwd), turnStart - 60_000); } catch { /* prévia é extra */ }
          }
          if (block.type === 'tool_use') {
            const text = describeTool(block.name, block.input ?? {});
            addMessage(jobId, office.id, 'ferramenta', text);
            if (block.id) stepStarted(office.id, jobId, block.id, block.name, text);
          }
        }
      } else if (ev.type === 'user') {
        for (const block of Array.isArray(ev.message?.content) ? ev.message.content : []) {
          if (block?.type === 'tool_result' && block.tool_use_id) stepEnded(office.id, jobId, block.tool_use_id, block.content, !!block.is_error);
        }
      } else if (ev.type === 'rate_limit_event') {
        const u = recordUsage(ev.rate_limit_info);
        const hit = u?.sevenDay != null ? LIMIT_ALERTS.filter((a) => u.sevenDay! >= a).at(-1) : undefined;
        if (u && hit && !limitAlerted.has(`${u.sevenDayResets}:${hit}`)) {
          limitAlerted.add(`${u.sevenDayResets}:${hit}`);
          const renova = u.sevenDayResets ? new Date(u.sevenDayResets).toLocaleString('pt-BR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : 'em breve';
          addMessage(jobId, office.id, 'sistema', `O limite semanal da assinatura do Claude está em ${pct(u.sevenDay)} (renova ${renova}). Priorize o que é urgente; conversas longas e muitas imagens abertas gastam mais.`);
        }
        invalidate(office.id, 'limite');
      } else if (ev.type === 'result') {
        // rodada encerrada: fecha a entrada; o que chegar daqui em diante vai como continuação, quando ele sair
        closeLiveInput(jobId);
        answeredAt.set(jobId, Date.now());
        { const l = liveOf(jobId); l.current = null; l.answeredAt = now(); stepIds.delete(jobId); sendLive(office.id, jobId); }
        setTimeout(() => flushIfLingering(jobId), LINGER_MS + 1000).unref?.();
        finalText = String(ev.result ?? '');
        isError = !!ev.is_error;
        const prev = one<AgentJob>('SELECT cost_usd FROM jobs WHERE id = ?', jobId);
        const reported = Number(ev.total_cost_usd ?? 0);
        // sessão vinda do terminal (total anterior desconhecido, marcado como -1): a primeira rodada só vira a base
        const spent = sessionTotal < 0 ? 0 : turnCost(reported, sessionTotal);
        sessionTotal = reported;
        setJob(jobId, { costUsd: (prev?.costUsd ?? 0) + spent, sessionCost: reported, sessionId: ev.session_id ?? undefined });
        if (ev.session_id) saveSession(ev.session_id);
        if (conversation) update('clients', conversation.id, { sessionCost: reported });
        if (holder) update('workers', holder.id, { sessionCost: reported });
      }
    }
  });
  child.stderr?.on('data', (d) => { stderr = (stderr + d.toString()).slice(-4000); });

  child.on('close', (code) => {
    liveInput.delete(jobId);
    answeredAt.delete(jobId);
    liveClosed(office.id, jobId);
    running.delete(jobId);
    jobTokens.delete(jobId);
    releaseBrowser(jobId);
    releaseRender(jobId);
    const skillsAfter = skillsBefore ? skillsFingerprint(office) : null;
    const touched = skillsBefore && skillsAfter ? changedSkillFiles(skillsBefore, skillsAfter) : [];
    if (skillsOpen && touched.length) {
      const text = recordWorkerSkills(office, agent.name, skillsOpen, touched);
      addMessage(jobId, office.id, 'sistema', text);
      broadcast(office.id, { t: 'notice', text, agentId: agent.id });
      logActivity(office.id, `agent:${agent.slug}`, 'alterou skills com permissão', `${skillsOpen.byName}: ${touched.join(', ')}`.slice(0, 200));
    } else if (touched.length || (skillsBefore && skillsAfter && skillsBefore.split('\n')[0] !== skillsAfter.split('\n')[0])) {
      const text = `As skills mudaram enquanto ${agent.name} trabalhava${touched.length ? `: ${touched.slice(0, 6).join(', ')}` : ' (commit novo)'}. Se não foi alguém no terminal, confira: pelo Office, skill só muda com permissão na conversa ou por Mesa > Aprendizados.`;
      addMessage(jobId, office.id, 'sistema', text);
      broadcast(office.id, { t: 'notice', text, agentId: agent.id });
      logActivity(office.id, `agent:${agent.slug}`, 'skills mudaram durante a tarefa', touched.join(', ').slice(0, 200));
    }
    releaseLiveForJob(jobId);
    const current = one<AgentJob>('SELECT * FROM jobs WHERE id = ?', jobId)!;
    if (current.status === 'cancelado') { interrupts.delete(jobId); followups.delete(jobId); pump(); return; }
    const correction = interrupts.get(jobId);
    if (correction !== undefined) {
      interrupts.delete(jobId);
      // o que estava esperando a vez entra junto com a correção
      const pending = followups.get(jobId);
      followups.delete(jobId);
      queue.unshift({ jobId, input: pending ? `${pending}\n\n${correction}` : correction, resume: true });
      addMessage(jobId, office.id, 'sistema', 'Interrompi o trabalho para seguir com a sua mensagem.');
      setJob(jobId, { status: 'fila' });
      pump();
      return;
    }
    // mensagens que chegaram durante o trabalho: continua a mesma conversa com todas elas antes de fechar a etapa
    const pending = followups.get(jobId);
    if (pending !== undefined && !(session && /no conversation found/i.test(`${stderr} ${finalText}`))) {
      followups.delete(jobId);
      addMessage(jobId, office.id, 'sistema', 'Terminei esta parte. Sigo com as mensagens que chegaram enquanto eu trabalhava.');
      setJob(jobId, { status: 'fila' });
      queue.unshift({ jobId, input: pending, resume: true });
      pump();
      return;
    }
    // a sessão não existe mais (apagada, ou de outra pasta): segue numa nova e avisa, em vez de parar
    if (!codex && session && (code !== 0 || isError) && /no conversation found/i.test(`${stderr} ${finalText}`)) {
      if (conversation) update('clients', conversation.id, { sessionId: null, sessionCost: 0 });
      if (holder) update('workers', holder.id, { sessionId: null, sessionCost: 0 });
      setJob(jobId, { sessionId: null, status: 'fila' });
      addMessage(jobId, office.id, 'sistema', 'Não encontrei a conversa anterior deste cliente, então comecei uma nova. O agente não lembra do que foi dito antes.');
      followups.delete(jobId);
      queue.unshift({ jobId, input: pending ? `${typed}\n\n${pending}` : typed, resume: false });
      pump();
      return;
    }
    // limite de 5 h da assinatura: não é erro do trabalho; volta sozinho quando a janela renovar
    const tries = limitRetries.get(jobId) ?? 0;
    if (!codex && (isError || code !== 0) && hitFiveHourLimit(`${finalText} ${stderr}`) && tries < MAX_LIMIT_RETRIES) {
      limitRetries.set(jobId, tries + 1);
      const at = retryAt(`${finalText} ${stderr}`, latestUsage()?.fiveHourResets);
      const resumed = !!one<AgentJob>('SELECT session_id FROM jobs WHERE id = ?', jobId)?.sessionId;
      const input = resumed ? 'A janela de 5 h da assinatura renovou. Continue de onde parou, sem refazer o que já ficou pronto.' : typed;
      setJob(jobId, { status: 'fila' });
      setAgentStatus(agent.id, office.id, 'livre');
      addMessage(jobId, office.id, 'sistema', `Bateu o limite de 5 h da assinatura do Claude. Continuo sozinho às ${clockText(at)}, quando a janela renovar; se o Office estiver fechado, retomo ao abrir.`);
      setTimeout(() => {
        const cur = one<AgentJob>('SELECT status FROM jobs WHERE id = ?', jobId);
        if (cur?.status !== 'fila' || running.has(jobId) || queue.some((q) => q.jobId === jobId)) return;
        queue.push({ jobId, input, resume: resumed });
        pump();
      }, Math.max(0, at - Date.now())).unref?.();
      pump();
      return;
    }
    if ((codex && (!codexComplete || !finalText.trim() || isError || code !== 0)) || (code !== 0 && !finalText)) {
      addMessage(jobId, office.id, 'sistema', `O ${engine} saiu com erro (código ${code}). ${stderr.trim().slice(-800)}`);
      const failed = setJob(jobId, { status: 'erro' });
      setAgentStatus(agent.id, office.id, 'erro');
      onJobFinished(failed, '', false);
    } else if (finalText.includes(APPROVAL_MARKER)) {
      const waiting = setJob(jobId, { status: 'aguardando' });
      setAgentStatus(agent.id, office.id, 'aguardando');
      logActivity(office.id, `agent:${agent.slug}`, 'pediu aprovação', job.prompt.slice(0, 120));
      // o que já existe vai para a mesa junto com a pergunta
      try { onJobCheckpoint(waiting, finalText); } catch (e) { addMessage(jobId, office.id, 'sistema', `Não consegui mostrar as peças na mesa: ${(e as Error).message}`); }
    } else {
      const done = setJob(jobId, { status: isError ? 'erro' : 'concluido' });
      const stillBusy = all<AgentJob>("SELECT id FROM jobs WHERE agent_id = ? AND status IN ('rodando','aguardando')", agent.id).length > 0;
      setAgentStatus(agent.id, office.id, isError ? 'erro' : stillBusy ? 'aguardando' : 'livre');
      // esteira: a próxima etapa começa sozinha (ou o cartão vai para Aprovação, nas tarefas avulsas)
      invalidate(office.id, 'clients');
      try { onJobFinished(done, finalText, !isError); } catch (e) { addMessage(jobId, office.id, 'sistema', `A esteira não conseguiu seguir: ${(e as Error).message}`); }
    }
    pump();
  });
}

export const RESUMED_TEXT = 'O Office reiniciou no meio desta tarefa (atualização). Retomei sozinho de onde parou.';
const RESUME_PROMPT = 'O Office reiniciou no meio deste trabalho (atualização do app). Confira o que já ficou pronto nas pastas e continue de onde parou, sem refazer o que já está feito.';

/**
 * Ao iniciar o servidor, as tarefas que estavam rodando ou na fila voltam para a fila sozinhas, na mesma conversa: atualizar
 * o Office não perde trabalho. Mensagens que esperavam a vez entram junto. Se a tarefa já tinha sido retomada assim e
 * caiu de novo sem avançar, fica parada esperando alguém, para um erro não repetir em ciclo.
 */
export function recoverJobs() {
  for (const j of all<AgentJob>("SELECT * FROM jobs WHERE status IN ('rodando','fila') ORDER BY updated_at")) {
    const recent = all<JobMessage>('SELECT * FROM job_messages WHERE job_id = ? ORDER BY created_at DESC LIMIT 20', j.id);
    const last = recent.find((m) => m.role !== 'usuario');
    if (last?.role === 'sistema' && last.text === RESUMED_TEXT) {
      update('jobs', j.id, { status: 'erro', updatedAt: now() });
      insert('job_messages', { id: uid(), jobId: j.id, role: 'sistema', text: 'O Office reiniciou de novo antes de esta tarefa avançar. Responda para retomar.', createdAt: now() } as never);
      continue;
    }
    // o que a pessoa mandou e ainda não foi atendido (as últimas mensagens dela, depois da última resposta)
    const pending: string[] = [];
    for (const m of recent) { if (m.role !== 'usuario') break; pending.unshift(m.text); }
    const typed = j.status === 'fila' && pending.length ? pending.join('\n\n') : RESUME_PROMPT;
    update('jobs', j.id, { status: 'fila', updatedAt: now() });
    insert('job_messages', { id: uid(), jobId: j.id, role: 'sistema', text: RESUMED_TEXT, createdAt: now() } as never);
    queue.push({ jobId: j.id, input: typed, resume: !!j.sessionId });
  }
  for (const a of all<AgentProfile>("SELECT * FROM agents WHERE status = 'trabalhando'")) update('agents', a.id, { status: 'livre' });
  pump();
}

// o segundo plano usa a vez do render e entrega o resultado na conversa, como uma novidade que acorda o funcionário
wireBackground({ takeRender, releaseRender, deliver: (jobId, text, display) => deliverToJob(jobId, text, display, undefined, { wake: true }) });
