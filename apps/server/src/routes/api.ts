import { codexExecutable } from '../agents/codex.ts';
import { registerCodex } from './codex.ts';
import { registerCerebro } from './cerebro.ts';
import { registerConferencia } from './conferencia.ts';
import { registerApresentacao } from './apresentacao.ts';
import { registerTasks, taskResumedInChat } from './tasks.ts';
import { applyTakes } from '../motion/takes.ts';
import { ensureGrading } from '../motion/hyperframes.ts';
import { registerMotion } from './motion.ts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { homedir, networkInterfaces, tmpdir } from 'node:os';
import { APPROVAL_MARKER, POST_FORMATS, POST_STATUSES, MONTH_STEPS, CHECK_STATES, MONTH_STEP_LABEL,
  BRIEFING_FIELDS, DEMAND_COLUMNS, MAX_CUSTOM_ROOMS, NETWORKS, annexRect, basePlanProblem, buildingOf, planProblem, roomRect, type BaseRoomRect, type Rect, PROCESSES, WALL_TYPES, processById, uid,
  type AgentJob, type AgentProfile, type Worker, type DirectMessage, type HelperRequest, type CalendarEvent, type Client, type ContentPost, type CustomRoom, type Demand, type JobMessage, type Learning, type Member, type Office, type Transaction, type User,
} from '@office/shared';
import { all, db, insert, logActivity, now, one, update } from '../db.ts';
import {
  MIN_PIN, externalAccess, viaTunnel, attemptKeys, blocked, checkPin, checkResetCode, clearFails, createResetCode, createSession, hashPin, isLocal, membership, noteFail,
  requireFinance, requireMember, requireWorker, seesFinance, requireOwner, requireUser, revokeSession, revokeSessions, sessionCookie, setPin,
} from '../auth.ts';
import { disconnectUser, invalidate, onlineUsers, refreshPresence, sendToUsers } from '../realtime.ts';
import { backupDir, lastBackupError, listBackups, runBackup } from '../backup.ts';
import { config } from '../config.ts';
import { loadTemplates } from '../agents/templates.ts';
import { authorName, cancelJob, enqueueJob, followUpJob, jobForToken, jobLiveOf, releaseBrowser, releaseRender, replyToJob, takeBrowser, takeRender } from '../agents/runtime.ts';
import { backgroundOf, backgroundOfJob, backgroundTask, describeTask, startBackground, stopBackground } from '../agents/background.ts';
import { approveAndDeliver, deliverApproved, postPieces, postsOf, progress, refreshLinks, savePosts, type PostInput } from '../agents/calendar.ts';
import { applySkillChange, proposeSkillChange, rejectSkillChange, skillChanges } from '../agents/curator.ts';
import { commitAll, importSkills, pushSkills, setRemote, skillsDirOf, skillsState, startHistory } from '../agents/skillsRepo.ts';
import { detectDirs, mergeDirs, rootProblem } from '../agents/officeSetup.ts';
import { driveDirs, existingDriveFolders, linkedDriveFolder } from '../clients/drive.ts';
import { discoverClients } from '../clients/discover.ts';
import { removeSquad, saveSquad, setClientSquad, squadOfClient, squadsOf } from '../clients/squads.ts';
import { listSkills } from '../agents/skills.ts';
import { SESSION_ID, listSessions, sessionFile, sessionTail } from '../agents/sessions.ts';
import { startTurnover, closeSession, newSession, resumeAsSession, adoptFiles, approveDemand, clientMessage, tellConversation, decideLearning, defaultPipeline, grantDirs, deskInfo, driveDraft, jobCwd, manualEdits, markPublished, pausePipeline, processPipeline, publishDraft, requestChanges, schedulePublish, sendDemandToDrive, startBriefing, startPipeline } from '../agents/pipeline.ts';
import { marksText } from '../agents/outputs.ts';
import { clientBoard, moodboardList, nicheBoard } from '../clients/moodboard.ts';
import { requestCommand } from '../agents/commands.ts';
import { runGit } from '../agents/gitLocal.ts';
import { disconnectDriveApi, driveApiStatus, driveCopyStatus, driveLoginUrl, finishDriveLogin, getDriveCopy, makeShortcut, redirectUri, setDriveApiClient, startDriveCopy, waitDriveCopy } from '../clients/googleDrive.ts';
import { addClientRef, addNicheRef, fetchImage, removeClientRef, removeNicheRef, setNicheFont } from '../clients/references.ts';
import { clientDir, ensureStructure, folderName, indexClient, insideDir } from '../clients/folder.ts';
import { autoOf, clientReply, isMonth, monthOf, piecesOf, saveCheck, undoRenames } from '../clients/month.ts';
import { changeDates, followSave, joinCarousel, movePieces, organizeNames } from '../clients/reorder.ts';
import { thumbOf } from '../clients/thumb.ts';
import { RAW, rawPreview } from '../clients/raw.ts';
import { HEIC, heicJpeg } from '../clients/heic.ts';
import { clientBase, deleteEntries, linkOf, listFolder, shortcuts } from '../clients/browse.ts';
import { agendaOf, conferencePrompt, schedule, type ScheduleInput } from '../agents/agenda.ts';
import { localPaths, saveAttachment } from '../agents/attachments.ts';
import type { Readable } from 'node:stream';
import { decideHelper, requestHelper, requestSkills } from '../agents/helpers.ts';
import { driveFileId, driveFolderLink, driveIdFromLink, driveLink as driveFileLink, drivePathOf, inDrive } from '../clients/driveId.ts';
import { installTool, listTools } from '../agents/tools.ts';
import { closeLive, focusLive, getLive, listLive, watchFrame } from '../agents/live.ts';
import { localDay, startDaily } from '../agents/daily.ts';
import { latestUsage } from '../agents/usage.ts';
import { copyStatus, getCopy, moveSafe, startCopy, waitCopy } from '../agents/files.ts';
import { addPreviews, mediaInDirs, mediaPaths, previewFileOf, previewsOf, videoJobs } from '../agents/previews.ts';
import { captionRow, exportRow, previewFile, previewTimeline, renderTimeline } from '../video/service.ts';
import { EXPORT_FORMATS, probe, transcribe } from '@office/video-engine';

const COLORS = ['#ff5c8a', '#7c5cff', '#22c3a6', '#ffb020', '#3fa7ff', '#ff7a45', '#9be15d', '#e056fd'];
const pick = () => COLORS[Math.floor(Math.random() * COLORS.length)];
const newInvite = () => randomBytes(6).toString('hex').toUpperCase();
const TOO_MANY = 'Muitas tentativas erradas. Espere 15 minutos.';
const SHORT_PIN = `A senha precisa de pelo menos ${MIN_PIN} caracteres.`;
const pinField = z.string().max(128);

/** Valida o corpo com zod e responde 400 com mensagem legível. */
const members = (officeId: string) =>
  all<Member>('SELECT u.id, u.name, u.color, u.look, u.created_at, m.role, m.desk FROM office_members m JOIN users u ON u.id = m.user_id WHERE m.office_id = ?', officeId);

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i);
const lookSchema = z.object({
  skin: hexColor.optional(), hair: hexColor.optional(), hairStyle: z.enum(['curto', 'topete', 'longo', 'coque', 'careca', 'black']).optional(),
  beard: z.boolean().optional(), glasses: z.boolean().optional(), outfit: z.enum(['camiseta', 'blazer', 'jaleco']).optional(), pants: hexColor.optional(), shoes: hexColor.optional(),
});
const personSchema = z.object({ name: z.string().trim().min(2).max(40).optional(), color: hexColor.optional(), look: lookSchema.nullable().optional() });
const BASE_ROOMS = ['recepcao', 'reuniao', 'video', 'design', 'copy', 'gerencia', 'copa'];
/** Grava posts do calendário; se o dia de uma peça pronta mudou, os arquivos dela na pasta do mês acompanham. */
const savePostsNamed = async (officeId: string, clientId: string, demandId: string | null, items: PostInput[], by: string) => {
  const saved = await followSave(one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!, one<Client>('SELECT * FROM clients WHERE id = ?', clientId)!, items, by, () => savePosts(officeId, clientId, demandId, items, by));
  invalidate(officeId, 'posts');
  return saved;
};
const validRoom = (officeId: string, room: string) => BASE_ROOMS.includes(room) || !!one('SELECT id FROM office_rooms WHERE id = ? AND office_id = ?', room, officeId);

/** Nome e aparência de uma pessoa: o nome também é o do login, então não pode repetir. */
function updatePerson(userId: string, b: z.infer<typeof personSchema>, reply: FastifyReply) {
  if (b.name && one('SELECT id FROM users WHERE name = ? AND id != ?', b.name, userId)) {
    reply.code(409).send({ error: 'Já existe uma conta com esse nome.' });
    return null;
  }
  update('users', userId, b);
  const user = one<User>('SELECT id, name, color, look, created_at FROM users WHERE id = ?', userId)!;
  refreshPresence(user);
  for (const m of all<{ officeId: string }>('SELECT office_id FROM office_members WHERE user_id = ?', userId)) invalidate(m.officeId, 'members');
  return user;
}

function body<T extends z.ZodTypeAny>(schema: T, req: FastifyRequest, reply: FastifyReply): z.infer<T> | undefined {
  const r = schema.safeParse(req.body ?? {});
  if (!r.success) {
    reply.code(400).send({ error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return undefined;
  }
  return r.data;
}

/**
 * Funcionários já criados guardam uma cópia das permissões. Ao iniciar, somamos as ferramentas
 * novas dos modelos (ex.: office-render no app de desktop) sem apagar personalizações.
 */
export function syncAgentTools() {
  const templates = new Map(loadTemplates().map((t) => [t.slug, t]));
  for (const a of all<AgentProfile>('SELECT * FROM agents')) {
    // funcionários criados no escritório seguem as permissões do modelo de que vieram
    const t = templates.get(a.base ?? a.slug);
    if (!t) continue;
    // versões antigas salvaram as permissões com aspas ("Bash(python:*)"), e assim elas não valiam
    const unquote = (s: string) => s.replace(/^"|"$/g, '');
    const merged = [...new Set([...a.allowedTools.map(unquote), ...t.allowedTools])];
    if (merged.join('|') !== a.allowedTools.join('|')) update('agents', a.id, { allowedTools: merged });
    const skills = [...new Set([...a.skills, ...t.skills])];
    if (skills.length !== a.skills.length) update('agents', a.id, { skills });
    // ferramentas MCP novas do modelo entram uma vez; as que a pessoa desligou ficam como `!id` e não voltam
    const labels = [...t.tools, ...a.tools.map(unquote).filter((x) => !t.tools.includes(x))];
    if (labels.join('|') !== a.tools.join('|')) update('agents', a.id, { tools: labels });
    const missing = t.mcp.filter((id) => !a.mcp.includes(id) && !a.mcp.includes(`!${id}`));
    if (missing.length) update('agents', a.id, { mcp: [...a.mcp, ...missing] });
  }
}

/** Modelos que todo escritório precisa ter, mesmo os criados antes deles existirem (o "Sessão" roda o trabalho de cliente). */
export function ensureRequiredAgents(slugs = ['sessao']) {
  const templates = loadTemplates().filter((t) => slugs.includes(t.slug));
  for (const o of all<{ id: string }>('SELECT id FROM offices')) {
    for (const t of templates) {
      if (one('SELECT id FROM agents WHERE office_id = ? AND slug = ?', o.id, t.slug)) continue;
      insert('agents', { id: uid(), officeId: o.id, ...t, status: 'livre' });
    }
  }
}

export function seedAgents(officeId: string) {
  for (const t of loadTemplates()) {
    if (one('SELECT id FROM agents WHERE office_id = ? AND slug = ?', officeId, t.slug)) continue;
    insert('agents', { id: uid(), officeId, ...t, status: 'livre' });
  }
}

export function createOffice(name: string, rootPath: string, extraDirs: string[], ownerId: string, driveRoot: string | null = null) {
  const office: Office & { inviteCode: string } = {
    id: uid(), name, rootPath, extraDirs, driveRoot, backupDir: null,
    theme: { primary: '#ff5c8a', floor: '#e9e4dc', wall: '#f6f3ee' },
    inviteCode: newInvite(),
    createdAt: now(),
  };
  insert('offices', office as never);
  db.prepare('INSERT INTO office_members (office_id, user_id, role) VALUES (?, ?, ?)').run(office.id, ownerId, 'dono');
  seedAgents(office.id);
  return office;
}

/** Nome para entrar sem diferença de maiúsculas e acentos ("mucio" acha "Múcio"); o nome exato vem antes. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
function findUser<T>(name: string): T | undefined {
  const exact = one<T>('SELECT * FROM users WHERE name = ?', name);
  if (exact) return exact;
  const ids = all<{ id: string; name: string }>('SELECT id, name FROM users').filter((u) => fold(u.name) === fold(name));
  // dois nomes que só mudam no acento: não adivinha qual é
  return ids.length === 1 ? one<T>('SELECT * FROM users WHERE id = ?', ids[0].id) : undefined;
}

export async function api(app: FastifyInstance) {
  // ---------------- autenticação ----------------
  // o servidor MCP `office` de uma tarefa: só daqui desta máquina e só o cliente da tarefa
  // retorno do login do Google (API do Drive): só nesta máquina, e o `state` amarra ao pedido feito pelo dono
  app.get('/api/google-drive/retorno', async (req, reply) => {
    if (!isLocal(req)) return reply.code(403).send({ error: 'Só nesta máquina.' });
    const q = req.query as { code?: string; state?: string; error?: string };
    const page = (t: string) => reply.type('text/html; charset=utf-8').send(`<!doctype html><meta charset="utf-8"><title>Office</title><body style="font:16px system-ui;padding:40px;max-width:520px">${t}</body>`);
    if (q.error || !q.code || !q.state) return page(`<h2>Não conectou</h2><p>${q.error === 'access_denied' ? 'A permissão foi negada.' : 'O Google não devolveu a autorização.'} Volte ao Office e tente de novo.</p>`);
    try {
      const email = await finishDriveLogin(q.code, q.state);
      return page(`<h2>Pronto</h2><p>O Office está ligado ao Google Drive${email ? ` da conta <b>${email.replace(/[<>&"]/g, '')}</b>` : ''}. Pode fechar esta aba.</p>`);
    } catch (e) { return page(`<h2>Não conectou</h2><p>${(e as Error).message.replace(/[<>&"]/g, '')}</p>`); }
  });

  app.post('/api/agente/:tool', async (req, reply) => {
    if (!isLocal(req)) return reply.code(403).send({ error: 'Só nesta máquina.' });
    const h = req.headers.authorization;
    const job = jobForToken(h?.startsWith('Bearer ') ? h.slice(7) : undefined);
    const tool = (req.params as { tool: string }).tool;
    // a vez do navegador vale para qualquer tarefa que usa o Chrome, com ou sem cliente
    if (job && tool === 'navegador_pegar') return { ok: takeBrowser(job) };
    if (job && tool === 'navegador_liberar') { releaseBrowser(job.id); return { ok: true, texto: 'Navegador liberado para os outros clientes.' }; }
    if (job && tool === 'render_pegar') return { ok: takeRender(job) };
    if (job && tool === 'render_liberar') { releaseRender(job.id); return { ok: true }; }
    // arquivos pelo Office: copiar do Drive para o disco (sem o limite de tempo de um comando) e mover com trava
    if (job && tool === 'drive_caminho') {
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', job.officeId)!;
      const r = drivePathOf(String((req.body as { link?: string } | undefined)?.link ?? ''), office.driveRoot);
      if (!r) return reply.code(400).send({ error: 'Isso não parece um link do Drive. Mande o link completo (drive.google.com/...).' });
      return r;
    }
    // git local na pasta do repositório (o funcionário não troca de pasta); enviar continua só por pedir_comando
    if (job && tool === 'git_local') {
      try {
        const r = await runGit((req.body ?? {}) as never);
        logActivity(job.officeId, `agent:${job.agentId}`, 'git', `${String((req.body as any)?.comando)} em ${String((req.body as any)?.pasta)}`.slice(0, 200));
        return r;
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    }
    // API do Google Drive: atalho no Meu Drive e cópia de Drive para Drive (nunca apaga, move nem compartilha)
    if (job && (tool === 'drive_atalho' || tool === 'drive_copiar' || tool === 'drive_copia_status')) {
      const q = (req.body ?? {}) as { link?: string; pasta?: string; para?: string; id?: string };
      try {
        if (tool === 'drive_copia_status') {
          const c = getDriveCopy(String(q.id ?? ''), job.id);
          if (!c) return reply.code(404).send({ error: 'Cópia não encontrada nesta tarefa. Repita drive_copiar (o que já existe é pulado).' });
          return c.done ? driveCopyStatus(c) : await waitDriveCopy(c);
        }
        const office = one<Office>('SELECT * FROM offices WHERE id = ?', job.officeId)!;
        const src = driveIdFromLink(String(q.link ?? ''));
        if (!src) return reply.code(400).send({ error: 'Mande `link` com o link do Drive (drive.google.com/...).' });
        const destPath = String((tool === 'drive_atalho' ? q.pasta : q.para) ?? '');
        const dest = driveIdFromLink(destPath) ?? (path.isAbsolute(destPath) && existsSync(destPath) && inDrive(destPath, office.driveRoot) ? driveFileId(destPath, undefined, true) : null);
        if (!dest) return reply.code(400).send({ error: `Não achei a pasta de destino no Drive: ${destPath || '(vazio)'}. Mande o caminho completo de uma pasta que já existe no H: (ou o link dela).` });
        if (tool === 'drive_atalho') {
          const r = await makeShortcut(src, dest);
          logActivity(job.officeId, `agent:${job.agentId}`, 'criou atalho no Drive', `${r.nome} em ${destPath}`);
          return { ok: true, ...r, texto: `${r.criado ? 'Atalho criado' : 'O atalho já existia'}: "${r.nome}" em ${destPath}. No H: aparece em alguns segundos; confira com drive_caminho.` };
        }
        const c = startDriveCopy(job.id, src, dest);
        logActivity(job.officeId, `agent:${job.agentId}`, 'copiou no Drive', `${String(q.link).slice(0, 80)} para ${destPath}`);
        return await waitDriveCopy(c);
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    }
    if (job && (tool === 'copiar_para_local' || tool === 'copia_status' || tool === 'mover')) {
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', job.officeId)!;
      const roots = [office.rootPath, ...(office.driveRoot ? [office.driveRoot] : []), ...office.extraDirs];
      const q = (req.body ?? {}) as { de?: string | string[]; para?: string; id?: string; motivo?: string };
      try {
        if (tool === 'copiar_para_local') {
          const c = startCopy(job.id, (Array.isArray(q.de) ? q.de : [q.de ?? '']).filter(Boolean).map(String), String(q.para ?? ''), roots);
          logActivity(job.officeId, `agent:${job.agentId}`, 'copiou do Drive para o disco', `${c.items.length} item(ns) para ${c.dest}`);
          return await waitCopy(c);
        }
        if (tool === 'copia_status') {
          const c = getCopy(String(q.id ?? ''), job.id);
          if (!c) return reply.code(404).send({ error: 'Cópia não encontrada nesta tarefa. Comece de novo com copiar_para_local (o que já foi copiado não é refeito).' });
          return c.done ? copyStatus(c) : await waitCopy(c);
        }
        const r = moveSafe(String(q.de ?? ''), String(q.para ?? ''), roots, path.join(config.dataDir, 'movimentos.log'), `agent:${job.agentId}`);
        logActivity(job.officeId, `agent:${job.agentId}`, 'moveu', `${r.de} > ${r.para}${q.motivo ? ` (${String(q.motivo).slice(0, 120)})` : ''}`);
        return { ok: true, ...r };
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    }
    // prévia ao vivo: o que o comando gerou (só arquivo mexido nesta rodada, para não puxar o bruto) ou o que ele abriu
    if (job && tool === 'previa') {
      const q = (req.body ?? {}) as { texto?: string; cwd?: string };
      const texto = String(q.texto ?? '').slice(0, 30000);
      const opened = /^"[^"]+"$/.test(texto);
      const since = opened ? 0 : Date.parse(job.turnStartedAt ?? job.createdAt) - 60_000;
      const cwd = q.cwd || job.cwd || undefined;
      const files = [...mediaPaths(texto, cwd), ...(opened ? [] : mediaInDirs(texto, cwd, since))];
      return { ok: true, n: addPreviews(job.id, files, since) };
    }
    // comando demorado pelo Office: roda fora da sessão, mostra o progresso na conversa e acorda o funcionário no fim
    if (job && tool === 'segundo_plano_iniciar') {
      try {
        const t = startBackground(job, (req.body ?? {}) as never);
        return { ok: true, id: t.id, saida: t.log, texto: `Rodando em segundo plano (${t.status === 'esperando' ? 'esperando a vez do render' : 'começou'}): ${t.title}. A pessoa vê o progresso na conversa e o resultado chega aqui quando terminar. Diga a ela o que está rodando e encerre a sua parte agora, sem esperar.` };
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    }
    if (job && tool === 'segundo_plano_ver') {
      const id = String((req.body as { id?: string } | undefined)?.id ?? '');
      const list = id ? [backgroundTask(id)].filter((t) => t?.jobId === job.id) : backgroundOfJob(job.id);
      return { comandos: list.map((t) => describeTask(t!)) };
    }
    if (job && tool === 'segundo_plano_parar') {
      const id = String((req.body as { id?: string } | undefined)?.id ?? '');
      return stopBackground(id, job.id) ? { ok: true, texto: 'Parado.' } : reply.code(404).send({ error: 'Comando não encontrado nesta conversa, ou já terminou.' });
    }
    // projeto de vídeo com escolha de take: o Office monta a partir do takes.json (motion/takes.ts)
    if (job && tool === 'video_takes_aplicar') {
      const pasta = path.resolve(String((req.body as { pasta?: string } | undefined)?.pasta ?? ''));
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', job.officeId)!;
      if (!existsSync(path.join(pasta, 'takes.json'))) return reply.code(404).send({ error: `Não achei ${path.join(pasta, 'takes.json')}.` });
      try {
        await ensureGrading(pasta);
        const r = applyTakes(pasta, { rootPath: office.rootPath });
        return { ok: true, ...r, texto: `Projeto montado: ${r.frases} frases, ${r.total} s${r.legenda ? `, legenda no estilo "${r.legenda}"` : ''}. A pessoa escolhe os takes e o estilo no Estúdio de vídeo (o projeto aparece lá), e cada troca já remonta o projeto.` };
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    }
    if (!job?.clientId) return reply.code(401).send({ error: 'Tarefa encerrada ou sem cliente.' });
    if (tool === 'pedir_comando') {
      try {
        const r = requestCommand(job, (req.body ?? {}) as never);
        return { ok: true, pedido: r.id, comando: r.task, texto: 'Pedido enviado. Uma pessoa precisa aprovar na tela; a saída do comando chega nesta conversa. Não tente rodar de outro jeito enquanto isso.' };
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    }
    if (tool === 'pedir_skills') {
      const q = (req.body ?? {}) as { o_que?: string; motivo?: string };
      try {
        const r = requestSkills(job, String(q.o_que ?? ''), String(q.motivo ?? ''));
        return { ok: true, pedido: r.id, texto: `Pedido enviado. O dono precisa permitir na conversa. Termine esta parte agora: diga em poucas linhas o que vai mudar e encerre com a linha ${APPROVAL_MARKER}. Quando ele permitir, você recebe o aviso e faz a mudança.` };
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    }
    if (tool === 'pedir_ajudante') {
      const q = (req.body ?? {}) as { tarefa?: string; motivo?: string };
      try {
        const r = requestHelper(job, String(q.tarefa ?? ''), String(q.motivo ?? ''));
        return { ok: true, pedido: r.id, texto: 'Pedido enviado. Uma pessoa precisa aprovar; siga com o resto enquanto isso. O resultado do ajudante chega nesta conversa.' };
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    }
    // conferência de postados: as peças do mês deste cliente e a marcação do que já foi ao ar
    if (tool === 'posts_do_mes' || tool === 'posts_marcar_postado') {
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', job.officeId)!;
      const q = (req.body ?? {}) as { mes?: string; itens?: { chave?: string; data?: string }[] };
      const mes = typeof q.mes === 'string' && /^\d{4}-\d{2}$/.test(q.mes) ? q.mes : now().slice(0, 7);
      if (tool === 'posts_do_mes') {
        return { mes, pecas: agendaOf(office, mes, job.clientId).filter((i) => i.state !== 'producao')
          .map((i) => ({ chave: i.key, numero: i.number, tema: i.theme, formato: i.format, dia: i.date, situacao: i.state, arquivos: i.files })) };
      }
      if (!Array.isArray(q.itens) || !q.itens.length) return reply.code(400).send({ error: 'Mande `itens`: [{ chave, data }].' });
      const results = [];
      for (const it of q.itens.slice(0, 60)) {
        const mesItem = typeof it.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.data) ? it.data.slice(0, 7) : mes;
        const item = agendaOf(office, mesItem, job.clientId).find((x) => x.key === it.chave) ?? agendaOf(office, mes, job.clientId).find((x) => x.key === it.chave);
        if (!item) { results.push({ chave: it.chave, ok: false, erro: 'Peça não encontrada (use a chave de posts_do_mes).' }); continue; }
        if (item.state === 'postado') { results.push({ chave: it.chave, ok: true, ja: true, diaNoOffice: item.date }); continue; }
        try {
          const r = schedule(job.officeId, job.clientId, { postId: item.postId, files: item.files, theme: item.theme, format: item.format, date: it.data ?? item.date ?? now().slice(0, 10), time: item.time, state: 'postado' }, `agent:${job.agentId}`);
          results.push({ chave: it.chave, ok: true, movidos: r.moved, avisos: r.skipped });
        } catch (e) { results.push({ chave: it.chave, ok: false, erro: (e as Error).message }); }
      }
      return { resultados: results };
    }
    const b = (req.body ?? {}) as { mes?: string; posts?: PostInput[] };
    try {
      if (tool === 'calendario_listar') {
        const mes = typeof b.mes === 'string' && /^\d{4}-\d{2}$/.test(b.mes) ? b.mes : undefined;
        const posts = postsOf(job.officeId, job.clientId, mes);
        return { posts: posts.map(({ officeId, clientId, ...p }) => p), andamento: progress(posts.filter((p) => p.status !== 'cancelado')) };
      }
      if (tool === 'calendario_salvar') {
        if (!Array.isArray(b.posts) || !b.posts.length) return reply.code(400).send({ error: 'Mande a lista `posts`.' });
        // dispensar o tunning é decisão de uma pessoa, pela tela; o funcionário só registra o tunning que fez
        if (b.posts.some((p) => p?.tunning === 'dispensado')) return reply.code(409).send({ error: 'Só uma pessoa pode dispensar o tunning, pelo calendário do Office. Faça o tunning e marque "feito", ou pergunte se a peça fica sem.' });
        const saved = await savePostsNamed(job.officeId, job.clientId, job.demandId, b.posts, `agent:${job.agentId}`);
        return { salvos: saved.map((p) => ({ id: p.id, date: p.date, theme: p.theme, status: p.status, tunning: p.tunning })) };
      }
      return reply.code(404).send({ error: `Ferramenta desconhecida: ${tool}` });
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message });
    }
  });

  // no computador do Office: quais contas existem (só nomes), para o dono não ficar preso sem saber com que nome entrou
  app.get('/api/auth/local', async (req) => {
    if (!isLocal(req)) return { local: false, first: false, accounts: [] };
    const users = all<{ id: string; name: string; pinHash: string | null }>('SELECT id, name, pin_hash FROM users ORDER BY created_at');
    const offices = all<{ userId: string; name: string; role: string }>('SELECT m.user_id, o.name, m.role FROM office_members m JOIN offices o ON o.id = m.office_id ORDER BY o.created_at');
    return {
      local: true, first: !users.length,
      accounts: users.map((u) => ({ name: u.name, hasPassword: !!u.pinHash, offices: offices.filter((o) => o.userId === u.id).map(({ name, role }) => ({ name, role })) })),
    };
  });

  app.post('/api/auth/enter', async (req, reply) => {
    const b = body(z.object({ name: z.string().trim().min(2).max(40), pin: pinField.optional(), invite: z.string().trim().toUpperCase().max(32).optional(), create: z.boolean().optional() }), req, reply);
    if (!b) return;
    const keys = attemptKeys(req, b.name);
    if (blocked(keys)) return reply.code(429).send({ error: TOO_MANY });
    const deny = (error: string) => { noteFail(keys); return reply.code(401).send({ error }); };
    const invited = b.invite ? one<Office>('SELECT * FROM offices WHERE invite_code = ?', b.invite) : undefined;
    if (b.invite && !invited) return deny('Código de convite inválido.');

    let user = findUser<User & { pinHash: string | null }>(b.name);
    if (user) {
      if (user.pinHash) {
        if (!b.pin || !checkPin(b.pin, user.pinHash)) return deny('Nome ou senha incorretos.');
        // PIN curto da versão antiga: entra, mas precisa escolher uma senha antes de continuar
        if (b.pin.length < MIN_PIN && !user.mustChangePin) { update('users', user.id, { mustChangePin: true }); user.mustChangePin = true; }
      } else if (isLocal(req)) {
        // conta antiga sem senha: só no computador do Office, e já cai na troca
        if (!user.mustChangePin) { update('users', user.id, { mustChangePin: true }); user.mustChangePin = true; }
      } else {
        return deny('Esta conta ainda não tem senha. Peça ao dono do escritório um código de redefinição.');
      }
    } else {
      // conta nova só com convite; a exceção é quem está no computador do Office ou a primeira conta do servidor
      const first = !one('SELECT id FROM users LIMIT 1');
      if (!invited && !first && !isLocal(req)) return deny('Nome ou senha incorretos. Se é sua primeira vez, use o convite.');
      // no computador do Office, um nome digitado diferente criava outra conta, vazia, sem escritório
      if (!invited && !first && !b.create) return reply.code(404).send({ error: `Não existe conta com o nome "${b.name}". Escolha uma das contas da lista ou use "Criar conta nova".` });
      if (!b.pin || b.pin.length < MIN_PIN) return reply.code(400).send({ error: SHORT_PIN });
      user = { id: uid(), name: b.name, color: pick(), createdAt: now(), pinHash: hashPin(b.pin) };
      insert('users', user as never);
    }
    clearFails(keys);
    if (invited && !membership(invited.id, user.id)) {
      db.prepare('INSERT INTO office_members (office_id, user_id, role) VALUES (?, ?, ?)').run(invited.id, user.id, 'membro');
      logActivity(invited.id, `user:${user.id}`, 'entrou no escritório');
      invalidate(invited.id, 'members');
    }
    const { pinHash: _, ...pub } = user;
    const token = createSession(user.id);
    reply.header('Set-Cookie', sessionCookie(token, viaTunnel(req)));
    return { token, user: pub, officeId: invited?.id ?? null };
  });

  // com o código que o dono gerou; no próprio computador do Office o código é dispensado (é a saída de quem é dono e esqueceu)
  app.post('/api/auth/redefinir', async (req, reply) => {
    const b = body(z.object({ name: z.string().trim().min(2).max(40), code: z.string().max(32).optional(), pin: pinField }), req, reply);
    if (!b) return;
    const keys = attemptKeys(req, b.name);
    if (blocked(keys)) return reply.code(429).send({ error: TOO_MANY });
    if (b.pin.length < MIN_PIN) return reply.code(400).send({ error: SHORT_PIN });
    const user = findUser<User>(b.name);
    if (!user || !(b.code ? checkResetCode(user.id, b.code) : isLocal(req))) {
      noteFail(keys);
      return reply.code(401).send({ error: 'Nome ou código incorretos.' });
    }
    setPin(user.id, b.pin);
    revokeSessions(user.id);
    disconnectUser(user.id);
    clearFails(keys);
    return { ok: true };
  });

  app.register(async (r) => {
    r.addHook('preHandler', requireUser);
    registerCodex(r);
    registerMotion(r);
    registerCerebro(r);

    r.get('/api/me', async (req, reply) => {
      // renova o cookie de sessão (usado por <video>/<img>) a partir do token da UI
      const h = req.headers.authorization;
      if (h?.startsWith('Bearer ')) reply.header('Set-Cookie', sessionCookie(h.slice(7), viaTunnel(req)));
      return {
        user: req.user,
        offices: all<Office & { role: string; inviteCode: string }>(
          'SELECT o.*, m.role FROM offices o JOIN office_members m ON m.office_id = o.id WHERE m.user_id = ? ORDER BY o.created_at',
          req.user.id,
        ).map((o) => (o.role === 'dono' ? o : { ...o, inviteCode: '' })),
      };
    });

    // nome e aparência do próprio avatar; o nome novo vale também para entrar
    r.patch('/api/me', async (req, reply) => {
      const b = body(personSchema, req, reply);
      if (!b) return;
      return updatePerson(req.user.id, b, reply) ?? undefined;
    });

    r.post('/api/auth/sair', async (req, reply) => {
      revokeSession(req.token);
      reply.header('Set-Cookie', sessionCookie('').replace(/Max-Age=\d+/, 'Max-Age=0'));
      return { ok: true };
    });

    r.post('/api/auth/sair-de-todos', async (req) => {
      revokeSessions(req.user.id);
      disconnectUser(req.user.id, req.token);
      return { ok: true };
    });

    r.post('/api/auth/senha', async (req, reply) => {
      const b = body(z.object({ current: pinField.optional(), pin: pinField }), req, reply);
      if (!b) return;
      if (b.pin.length < MIN_PIN) return reply.code(400).send({ error: SHORT_PIN });
      const keys = attemptKeys(req, req.user.name);
      if (blocked(keys)) return reply.code(429).send({ error: TOO_MANY });
      const stored = one<{ pinHash: string | null }>('SELECT pin_hash FROM users WHERE id = ?', req.user.id)!.pinHash;
      // na troca obrigatória a pessoa acabou de provar quem é ao entrar
      if (!req.user.mustChangePin && stored && (!b.current || !checkPin(b.current, stored))) {
        noteFail(keys);
        return reply.code(401).send({ error: 'A senha atual está errada.' });
      }
      setPin(req.user.id, b.pin);
      revokeSessions(req.user.id, req.token);
      disconnectUser(req.user.id, req.token);
      return { ok: true };
    });

    // ---------------- navegador de pastas da máquina ----------------
    // Só para quem está no próprio computador do servidor: na LAN isso exporia o disco inteiro.
    r.get('/api/system/browse', async (req, reply) => {
      if (!isLocal(req))
        return reply.code(403).send({ error: 'Por segurança, só dá para navegar pelas pastas no computador que roda o Office.' });
      const q = (req.query as { path?: string }).path;
      const places = [
        { name: 'Início', path: homedir() },
        { name: 'Documentos', path: path.join(homedir(), 'Documents') },
        { name: 'Área de trabalho', path: path.join(homedir(), 'Desktop') },
        ...(process.platform === 'win32'
          ? 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `${l}:\\`).filter((d) => existsSync(d)).map((d) => ({ name: `Disco ${d.slice(0, 2)}`, path: d }))
          : [{ name: 'Raiz', path: '/' }]),
      ].filter((p) => existsSync(p.path));
      const dir = path.resolve(q || homedir());
      let entries: { name: string; path: string; dir: boolean }[] = [];
      try {
        entries = readdirSync(dir, { withFileTypes: true })
          .filter((e) => !e.name.startsWith('.') && !e.name.startsWith('$') && e.isDirectory())
          .map((e) => ({ name: e.name, path: path.join(dir, e.name), dir: true }))
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      } catch (e) {
        return reply.code(400).send({ error: `Não consegui abrir ${dir}: ${(e as Error).message}` });
      }
      const parent = path.dirname(dir);
      return { path: dir, parent: parent !== dir ? parent : null, places, entries };
    });

    // ---------------- escritórios ----------------
    r.post('/api/offices', async (req, reply) => {
      const b = body(z.object({
        name: z.string().trim().min(2), rootPath: z.string().min(2), extraDirs: z.array(z.string()).default([]),
        // de onde vêm as skills deste escritório; o histórico é sempre ligado
        skills: z.object({ from: z.string().max(400).nullable().optional(), remote: z.string().max(400).nullable().optional() }).optional(),
      }), req, reply);
      if (!b) return;
      // a pasta raiz é onde a IA trabalha nesta máquina: quem é só membro não abre escritório novo
      const canCreate = isLocal(req) || !one('SELECT id FROM offices LIMIT 1') || !!one("SELECT user_id FROM office_members WHERE user_id = ? AND role = 'dono' LIMIT 1", req.user.id);
      if (!canCreate) return reply.code(403).send({ error: 'Só o dono de um escritório abre outro neste servidor.' });
      if (!existsSync(b.rootPath) || !statSync(b.rootPath).isDirectory()) return reply.code(400).send({ error: `A pasta ${b.rootPath} não existe.` });
      const wrong = rootProblem(b.rootPath);
      if (wrong) return reply.code(400).send({ error: wrong });
      // o material que mora no Drive (atalhos da raiz) e as pastas do settings.json entram sozinhos
      const found = detectDirs(b.rootPath);
      const office = createOffice(b.name, path.resolve(b.rootPath), mergeDirs(b.extraDirs, found.extraDirs), req.user.id, found.driveRoot);
      const setup: { imported?: string[]; error?: string } = {};
      try {
        if (b.skills?.from) setup.imported = importSkills(office, b.skills.from).copied;
        else startHistory(office);
        if (b.skills?.remote) setRemote(office, b.skills.remote);
      } catch (e) {
        // o escritório já existe: o problema das skills aparece e se resolve na Equipe
        setup.error = (e as Error).message.split('\n')[0];
      }
      return { ...office, skillsSetup: setup, detected: found };
    });

    r.post('/api/offices/join', async (req, reply) => {
      const b = body(z.object({ code: z.string().trim().toUpperCase() }), req, reply);
      if (!b) return;
      const keys = attemptKeys(req);
      if (blocked(keys)) return reply.code(429).send({ error: TOO_MANY });
      const office = one<Office>('SELECT * FROM offices WHERE invite_code = ?', b.code);
      if (!office) {
        noteFail(keys);
        return reply.code(404).send({ error: 'Código de convite inválido.' });
      }
      if (!membership(office.id, req.user.id))
        db.prepare('INSERT INTO office_members (office_id, user_id, role) VALUES (?, ?, ?)').run(office.id, req.user.id, 'membro');
      logActivity(office.id, `user:${req.user.id}`, 'entrou no escritório');
      invalidate(office.id, 'members');
      return { ...office, inviteCode: '' };
    });

    r.get('/api/offices/:officeId', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as { officeId: string };
      return {
        office: { ...one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!, inviteCode: '' },
        members: members(officeId),
        online: onlineUsers(officeId).map((p) => p.userId),
      };
    });

    // conversa direta entre duas pessoas do escritório: só as duas leem e recebem
    const dmPeer = (req: FastifyRequest, reply: FastifyReply) => {
      if (!requireMember(req, reply)) return null;
      const { officeId, userId } = req.params as { officeId: string; userId: string };
      if (userId === req.user.id) { reply.code(400).send({ error: 'Essa conversa é com você mesmo.' }); return null; }
      if (!one('SELECT user_id FROM office_members WHERE office_id = ? AND user_id = ?', officeId, userId)) { reply.code(404).send({ error: 'Essa pessoa não é deste escritório.' }); return null; }
      return { officeId, userId };
    };
    r.get('/api/offices/:officeId/dm/:userId', async (req, reply) => {
      const p = dmPeer(req, reply);
      if (!p) return;
      const rows = all<DirectMessage>(
        `SELECT * FROM direct_messages WHERE office_id = ? AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))
         ORDER BY created_at DESC LIMIT 300`, p.officeId, req.user.id, p.userId, p.userId, req.user.id);
      return rows.reverse();
    });
    r.post('/api/offices/:officeId/dm/:userId', async (req, reply) => {
      const p = dmPeer(req, reply);
      if (!p) return;
      const b = body(z.object({ text: z.string().trim().min(1).max(4000) }), req, reply);
      if (!b) return;
      const message: DirectMessage = { id: uid(), officeId: p.officeId, fromUser: req.user.id, toUser: p.userId, text: b.text, createdAt: now(), readAt: null };
      insert('direct_messages', message as never);
      sendToUsers(p.officeId, [req.user.id, p.userId], { t: 'dm', message });
      return message;
    });
    r.post('/api/offices/:officeId/dm/:userId/lida', async (req, reply) => {
      const p = dmPeer(req, reply);
      if (!p) return;
      db.prepare('UPDATE direct_messages SET read_at = ? WHERE office_id = ? AND from_user = ? AND to_user = ? AND read_at IS NULL').run(now(), p.officeId, p.userId, req.user.id);
      return { ok: true };
    });
    // não lidas por pessoa, para o contador da lista Equipe
    r.get('/api/offices/:officeId/dm', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const rows = all<{ fromUser: string; n: number }>('SELECT from_user, COUNT(*) AS n FROM direct_messages WHERE office_id = ? AND to_user = ? AND read_at IS NULL GROUP BY from_user', (req.params as any).officeId, req.user.id);
      return Object.fromEntries(rows.map((r) => [r.fromUser, r.n]));
    });

    r.get('/api/offices/:officeId/members', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return members((req.params as { officeId: string }).officeId);
    });

    // ---------------- acesso: convite, pessoas, endereços e backup ----------------
    r.post('/api/offices/:officeId/convite', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId } = req.params as { officeId: string };
      const inviteCode = newInvite();
      update('offices', officeId, { inviteCode });
      logActivity(officeId, `user:${req.user.id}`, 'trocou o código de convite');
      return { inviteCode };
    });

    r.patch('/api/offices/:officeId/members/:userId', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId, userId } = req.params as { officeId: string; userId: string };
      if (!membership(officeId, userId)) return reply.code(404).send({ error: 'Essa pessoa não está no escritório.' });
      const b = body(personSchema, req, reply);
      if (!b) return;
      return updatePerson(userId, b, reply) ?? undefined;
    });

    r.put('/api/offices/:officeId/members/:userId/papel', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId, userId } = req.params as { officeId: string; userId: string };
      const m = membership(officeId, userId);
      if (!m) return reply.code(404).send({ error: 'Essa pessoa não está no escritório.' });
      if (m.role === 'dono') return reply.code(409).send({ error: 'O papel do dono não muda.' });
      const b = body(z.object({ role: z.enum(['adm', 'membro', 'convidado']) }), req, reply);
      if (!b) return;
      db.prepare('UPDATE office_members SET role = ? WHERE office_id = ? AND user_id = ?').run(b.role, officeId, userId);
      logActivity(officeId, `user:${req.user.id}`, 'mudou o papel de uma pessoa', `${userId}: ${b.role}`);
      invalidate(officeId, 'members');
      return { ok: true };
    });

    // paredes: tipo de cada trecho (quem decora o mapa também mexe nelas)
    r.get('/api/offices/:officeId/walls', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return one<{ walls: Record<string, string> }>('SELECT walls FROM offices WHERE id = ?', (req.params as any).officeId)?.walls ?? {};
    });
    r.put('/api/offices/:officeId/walls', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as { officeId: string };
      if (membership(officeId, req.user.id)?.role === 'convidado') return reply.code(403).send({ error: 'Convidados não mudam as paredes.' });
      const b = body(z.record(z.string().regex(/^([hv]:-?[\d.]+:-?[\d.]+|-?[\d.]+:-?[\d.]+|padrao|divisorias|aberto)$/).max(24), z.enum(WALL_TYPES)).refine((m) => Object.keys(m).length <= 6000, 'Paredes demais.'), req, reply);
      if (!b) return;
      db.prepare('UPDATE offices SET walls = ? WHERE id = ?').run(JSON.stringify(b), officeId);
      invalidate(officeId, 'walls');
      return { ok: true };
    });

    // salas novas: anexos a leste do prédio
    r.get('/api/offices/:officeId/rooms', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return all<CustomRoom>('SELECT * FROM office_rooms WHERE office_id = ? ORDER BY slot', (req.params as any).officeId);
    });
    const roomSchema = z.object({ name: z.string().trim().min(2).max(40), emoji: z.string().trim().min(1).max(8).default('🚪'), floor: hexColor.default('#e8e4dc'), ownerId: z.string().max(64).nullable().optional() });
    /**
     * Sala de uma pessoa: uma sala por pessoa (sai da que tinha antes) e a mesa dela passa para a primeira mesa da sala,
     * se estiver livre. Devolve o problema, ou null.
     */
    const setRoomOwner = (officeId: string, roomId: string, ownerId: string | null) => {
      if (ownerId && !one('SELECT user_id FROM office_members WHERE office_id = ? AND user_id = ?', officeId, ownerId)) return 'Essa pessoa não é do escritório.';
      if (ownerId) {
        db.prepare('UPDATE office_rooms SET owner_id = NULL WHERE office_id = ? AND owner_id = ? AND id != ?').run(officeId, ownerId, roomId);
        const desk = `${roomId}-1`;
        if (!one('SELECT user_id FROM office_members WHERE office_id = ? AND desk = ? AND user_id != ?', officeId, desk, ownerId))
          db.prepare('UPDATE office_members SET desk = ? WHERE office_id = ? AND user_id = ?').run(desk, officeId, ownerId);
        invalidate(officeId, 'members');
      }
      update('office_rooms', roomId, { ownerId });
      return null;
    };
    const rectSchema = z.object({ x0: z.number(), z0: z.number(), x1: z.number(), z1: z.number() });
    /** A planta das salas novas com uma mudada (ou uma a mais): o problema, ou null se pode salvar. */
    /** O prédio de agora: o contorno original, aumentado pelas salas originais que passaram dele. */
    const buildingNow = (officeId: string) => buildingOf(all<Rect>('SELECT x0, z0, x1, z1 FROM base_rooms WHERE office_id = ?', officeId));
    const planWith = (officeId: string, change: { id: string; name: string; rect: Rect }) => {
      const rooms = all<CustomRoom>('SELECT * FROM office_rooms WHERE office_id = ?', officeId)
        .filter((r) => r.id !== change.id).map((r) => ({ id: r.id, name: r.name, rect: roomRect(r) }));
      return planProblem([...rooms, change], buildingNow(officeId));
    };
    r.post('/api/offices/:officeId/rooms', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId } = req.params as { officeId: string };
      const b = body(roomSchema.extend({ rect: rectSchema.optional() }), req, reply);
      if (!b) return;
      const { rect: asked, ...fields } = b;
      const used = new Set(all<{ slot: number }>('SELECT slot FROM office_rooms WHERE office_id = ?', officeId).map((x) => x.slot));
      const slot = Array.from({ length: MAX_CUSTOM_ROOMS }, (_, i) => i).find((i) => !used.has(i));
      if (slot === undefined) return reply.code(409).send({ error: `O limite é de ${MAX_CUSTOM_ROOMS} salas novas.` });
      const id = `sala-${randomBytes(4).toString('hex')}`;
      // desenhada na Planta: vale o retângulo (se couber); senão, o primeiro espaço de anexo livre que encoste em algo
      let rect = asked ?? null;
      if (rect) {
        const problem = planWith(officeId, { id, name: fields.name, rect });
        if (problem) return reply.code(400).send({ error: problem });
      } else {
        rect = Array.from({ length: MAX_CUSTOM_ROOMS * 2 }, (_, i) => annexRect(i)).find((r) => !planWith(officeId, { id, name: fields.name, rect: r })) ?? null;
        if (!rect) return reply.code(409).send({ error: 'Não achei espaço livre para a sala nova. Abra espaço na Planta (Decorar).' });
      }
      const { ownerId, ...rest } = fields;
      const room: CustomRoom = { id, officeId, ...rest, slot, ...rect, ownerId: null };
      insert('office_rooms', room as never);
      if (ownerId) {
        const e = setRoomOwner(officeId, id, ownerId);
        if (e) return reply.code(400).send({ error: e });
        room.ownerId = ownerId;
      }
      logActivity(officeId, `user:${req.user.id}`, 'criou a sala', room.name);
      invalidate(officeId, 'rooms');
      return room;
    });
    // salas originais na Planta: só o retângulo de cada uma muda (a planta de sempre é a do código)
    const BASE_IDS = ['recepcao', 'gerencia', 'video', 'design', 'copy', 'reuniao', 'copa'];
    r.get('/api/offices/:officeId/baseRooms', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return all<BaseRoomRect>('SELECT room_id, x0, z0, x1, z1 FROM base_rooms WHERE office_id = ?', (req.params as any).officeId);
    });
    r.put('/api/offices/:officeId/baseRooms', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const b = body(z.object({ rooms: z.array(z.object({ roomId: z.enum(BASE_IDS as [string, ...string[]]), name: z.string().max(60), x0: z.number(), z0: z.number(), x1: z.number(), z1: z.number() })).max(BASE_IDS.length) }), req, reply);
      if (!b) return;
      const { officeId } = req.params as any;
      // vazio = volta à planta original
      if (b.rooms.length) {
        if (b.rooms.length !== BASE_IDS.length || new Set(b.rooms.map((x) => x.roomId)).size !== BASE_IDS.length) return reply.code(400).send({ error: 'Mande as sete salas originais.' });
        const annexes = all<CustomRoom>('SELECT * FROM office_rooms WHERE office_id = ?', officeId).map((r) => ({ name: r.name, rect: roomRect(r) }));
        const problem = basePlanProblem(b.rooms.map((x) => ({ id: x.roomId, name: x.name || x.roomId, rect: x })), annexes);
        if (problem) return reply.code(400).send({ error: problem });
      }
      db.prepare('DELETE FROM base_rooms WHERE office_id = ?').run(officeId);
      const ins = db.prepare('INSERT INTO base_rooms (office_id, room_id, x0, z0, x1, z1) VALUES (?, ?, ?, ?, ?, ?)');
      for (const x of b.rooms) ins.run(officeId, x.roomId, x.x0, x.z0, x.x1, x.z1);
      logActivity(officeId, `user:${req.user.id}`, b.rooms.length ? 'mudou a planta das salas' : 'voltou a planta original', '');
      invalidate(officeId, 'baseRooms');
      return { ok: true };
    });

    r.patch('/api/offices/:officeId/rooms/:id', async (req, reply) => {
      const { officeId, id } = req.params as { officeId: string; id: string };
      const peek = (req.body ?? {}) as Record<string, unknown>;
      const room0 = one<CustomRoom>('SELECT * FROM office_rooms WHERE id = ? AND office_id = ?', id, officeId);
      // quem não é dono do escritório só pega para si uma sala sem dono, ou devolve a sua
      const selfClaim = Object.keys(peek).length === 1 && 'ownerId' in peek && room0
        && ((peek.ownerId === req.user?.id && !room0.ownerId) || (peek.ownerId === null && room0.ownerId === req.user?.id));
      if (selfClaim ? !requireMember(req, reply) : !requireOwner(req, reply)) return;
      if (!room0) return reply.code(404).send({ error: 'Sala não encontrada' });
      const b = body(roomSchema.partial().extend({ rect: rectSchema.optional() }), req, reply);
      if (!b) return;
      const { rect, ownerId, ...fields } = b;
      if (ownerId !== undefined) {
        const e = setRoomOwner(officeId, id, ownerId);
        if (e) return reply.code(400).send({ error: e });
      }
      if (rect) {
        const cur = one<CustomRoom>('SELECT * FROM office_rooms WHERE id = ?', id)!;
        const problem = planWith(officeId, { id, name: fields.name ?? cur.name, rect });
        if (problem) return reply.code(400).send({ error: problem });
      }
      if (Object.keys(fields).length || rect) update('office_rooms', id, { ...fields, ...(rect ?? {}) });
      invalidate(officeId, 'rooms');
      return { ok: true };
    });
    r.delete('/api/offices/:officeId/rooms/:id', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId, id } = req.params as { officeId: string; id: string };
      const room = one<CustomRoom>('SELECT * FROM office_rooms WHERE id = ? AND office_id = ?', id, officeId);
      if (!room) return { ok: true };
      const inside = all<{ name: string }>('SELECT name FROM agents WHERE office_id = ? AND room = ?', officeId, id);
      if (inside.length) return reply.code(409).send({ error: `Mude ${inside.map((a) => a.name).join(' e ')} de sala antes.` });
      db.prepare("UPDATE office_members SET desk = NULL WHERE office_id = ? AND desk LIKE ?").run(officeId, `${id}-%`);
      db.prepare('DELETE FROM office_rooms WHERE id = ?').run(id);
      logActivity(officeId, `user:${req.user.id}`, 'removeu a sala', room.name);
      invalidate(officeId, 'rooms');
      invalidate(officeId, 'members');
      return { ok: true };
    });

    r.post('/api/offices/:officeId/members/:userId/redefinir', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId, userId } = req.params as { officeId: string; userId: string };
      if (!membership(officeId, userId)) return reply.code(404).send({ error: 'Essa pessoa não está no escritório.' });
      if (userId === req.user.id) return reply.code(409).send({ error: 'Para a sua própria senha, use "Minha conta".' });
      const code = createResetCode(userId);
      revokeSessions(userId);
      disconnectUser(userId);
      logActivity(officeId, `user:${req.user.id}`, 'gerou um código de redefinição de senha', userId);
      return { code };
    });

    r.delete('/api/offices/:officeId/members/:userId', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId, userId } = req.params as { officeId: string; userId: string };
      const m = membership(officeId, userId);
      if (!m) return { ok: true };
      if (m.role === 'dono') return reply.code(409).send({ error: 'O dono não pode ser removido.' });
      db.prepare('DELETE FROM office_members WHERE office_id = ? AND user_id = ?').run(officeId, userId);
      revokeSessions(userId);
      disconnectUser(userId);
      logActivity(officeId, `user:${req.user.id}`, 'removeu uma pessoa do escritório', userId);
      invalidate(officeId, 'members');
      return { ok: true };
    });

    // endereços desta máquina; 100.64.0.0/10 é a faixa usada pela VPN privada
    r.get('/api/offices/:officeId/enderecos', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      // as placas virtuais do WSL e do Docker só existem dentro desta máquina
      const ips = Object.entries(networkInterfaces()).filter(([name]) => !/vEthernet|WSL|docker/i.test(name)).flatMap(([, list]) => list ?? [])
        .filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address);
      const isVpn = (ip: string) => { const [a, b] = ip.split('.').map(Number); return a === 100 && b >= 64 && b <= 127; };
      const url = (ip: string) => `http://${ip}:${config.port}`;
      return { lan: ips.filter((ip) => !isVpn(ip)).map(url), vpn: ips.filter(isVpn).map(url), web: externalAccess().hosts.map((h) => `https://${h}`) };
    });

    r.get('/api/offices/:officeId/backups', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      return { dir: backupDir(), items: listBackups().map(({ name, size, at }) => ({ name, size, at })), error: lastBackupError() };
    });

    r.post('/api/offices/:officeId/backups', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      try {
        const res = runBackup();
        logActivity((req.params as any).officeId, `user:${req.user.id}`, 'fez um backup do banco');
        return res;
      } catch (e) {
        return reply.code(500).send({ error: `O backup falhou: ${(e as Error).message}` });
      }
    });

    // escolher (ou liberar, com null) a própria mesa
    r.put('/api/offices/:officeId/desk', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as { officeId: string };
      const b = body(z.object({ desk: z.string().regex(/^[a-z0-9-]{1,32}$/).nullable() }), req, reply);
      if (!b) return;
      if (b.desk) {
        const owner = one<{ id: string; name: string }>(
          'SELECT u.id, u.name FROM office_members m JOIN users u ON u.id = m.user_id WHERE m.office_id = ? AND m.desk = ?', officeId, b.desk);
        if (owner && owner.id !== req.user.id) return reply.code(409).send({ error: `Essa mesa já é de ${owner.name}.` });
      }
      db.prepare('UPDATE office_members SET desk = ? WHERE office_id = ? AND user_id = ?').run(b.desk, officeId, req.user.id);
      invalidate(officeId, 'members');
      return { ok: true };
    });

    // decoração do mapa: null = a decoração padrão do Office
    r.get('/api/offices/:officeId/layout', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      // a coluna json já sai convertida pelo fromRow
      const row = one<{ json: unknown[] }>('SELECT json FROM office_layout WHERE office_id = ?', (req.params as any).officeId);
      return row?.json ?? null;
    });
    r.put('/api/offices/:officeId/layout', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId } = req.params as { officeId: string };
      if (membership(officeId, req.user.id)?.role === 'convidado') return reply.code(403).send({ error: 'Convidados não mudam a decoração.' });
      const item = z.object({
        id: z.string().min(1).max(64), kind: z.string().regex(/^[a-z0-9-]{1,40}$/),
        // a Planta aumenta o prédio (salas novas passam de x = 49): o limite acompanha, sem aceitar lixo
        x: z.number().min(-200).max(200), z: z.number().min(-200).max(200), rot: z.number().int().min(0).max(3),
        color: z.string().regex(/^(#[0-9a-f]{6}|multi)$/i).optional(), wall: z.enum(['fundo', 'esquerda']).optional(),
        as: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
      });
      const b = body(z.object({ items: z.array(item).max(800).nullable() }), req, reply);
      if (!b) return;
      if (b.items === null) db.prepare('DELETE FROM office_layout WHERE office_id = ?').run(officeId);
      else db.prepare(`INSERT INTO office_layout (office_id, json, updated_by, updated_at, plan) VALUES (?, ?, ?, ?, 2)
        ON CONFLICT(office_id) DO UPDATE SET json = excluded.json, updated_by = excluded.updated_by, updated_at = excluded.updated_at, plan = 2`)
        .run(officeId, JSON.stringify(b.items), req.user.id, now());
      invalidate(officeId, 'layout');
      return { ok: true };
    });

    r.patch('/api/offices/:officeId', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const b = body(z.object({ name: z.string().min(2).optional(), rootPath: z.string().optional(), extraDirs: z.array(z.string()).optional(), driveRoot: z.string().nullable().optional(), backupDir: z.string().nullable().optional(), defaultModel: z.enum(['sonnet', 'opus']).nullable().optional(), dailyHour: z.number().int().min(-1).max(23).nullable().optional(), theme: z.any().optional() }), req, reply);
      if (!b) return;
      for (const dir of [b.rootPath, ...(b.extraDirs ?? []), b.driveRoot, b.backupDir].filter(Boolean) as string[])
        if (!existsSync(dir) || !statSync(dir).isDirectory()) return reply.code(400).send({ error: `A pasta ${dir} não existe.` });
      const wrong = b.rootPath ? rootProblem(b.rootPath) : null;
      if (wrong) return reply.code(400).send({ error: wrong });
      update('offices', (req.params as any).officeId, b);
      return { ok: true };
    });

    // CRUD genérico das coleções do escritório
    const collection = <T extends { id: string }>(
      name: string, table: string, schema: z.ZodObject<z.ZodRawShape>, order: string,
      what: 'demands' | 'events' | 'transactions' | 'clients', defaults: (b: any) => Partial<T> = () => ({}), withPost = true,
    ) => {
      const guard = table === 'transactions' ? requireFinance : requireWorker;
      r.get(`/api/offices/:officeId/${name}`, async (req, reply) => {
        if (!(table === 'transactions' ? requireFinance : requireMember)(req, reply)) return;
        const officeId = (req.params as any).officeId;
        const rows = all<T>(`SELECT * FROM ${table} WHERE office_id = ? ORDER BY ${order}`, officeId);
        return table === 'clients' && !seesFinance(officeId, req.user.id) ? rows.map((c) => ({ ...c, monthlyFee: 0 })) : rows;
      });
      if (withPost) r.post(`/api/offices/:officeId/${name}`, async (req, reply) => {
        if (!guard(req, reply)) return;
        const b = body(schema, req, reply);
        if (!b) return;
        const officeId = (req.params as any).officeId;
        const row = { id: uid(), officeId, ...defaults(b), ...b };
        insert(table, row);
        logActivity(officeId, `user:${req.user.id}`, `criou ${name}`, String((b as any).title ?? (b as any).name ?? (b as any).description ?? ''));
        invalidate(officeId, what);
        return row;
      });
      r.patch(`/api/offices/:officeId/${name}/:id`, async (req, reply) => {
        if (!guard(req, reply)) return;
        const b = body(schema.partial(), req, reply);
        if (!b) return;
        const { officeId, id } = req.params as any;
        if (table === 'clients' && !seesFinance(officeId, req.user.id)) delete (b as any).monthlyFee;
        if (!one(`SELECT id FROM ${table} WHERE id = ? AND office_id = ?`, id, officeId)) return reply.code(404).send({ error: 'Não encontrado' });
        // trocar o processo antes de começar troca também as etapas
        const proc = table === 'demands' && (b as any).process !== undefined && !one<{ stage: string | null }>('SELECT stage FROM demands WHERE id = ?', id)?.stage
          ? { pipeline: (b as any).process ? processPipeline(processById((b as any).process)!) : defaultPipeline((b as any).kind ?? 'outro') } : {};
        update(table, id, table === 'demands' ? { ...b, ...proc, updatedAt: now() } : b);
        invalidate(officeId, what);
        return one<T>(`SELECT * FROM ${table} WHERE id = ?`, id);
      });
      r.delete(`/api/offices/:officeId/${name}/:id`, async (req, reply) => {
        if (!guard(req, reply)) return;
        const { officeId, id } = req.params as any;
        db.prepare(`DELETE FROM ${table} WHERE id = ? AND office_id = ?`).run(id, officeId);
        logActivity(officeId, `user:${req.user.id}`, `removeu ${name}`, id);
        invalidate(officeId, what);
        return { ok: true };
      });
    };

    const briefingSchema = z.object(Object.fromEntries(BRIEFING_FIELDS.map((f) => [f.key, z.string().max(4000).optional()]))).extend({ feitoEm: z.string().optional() });
    const clientSchema = z.object({
      name: z.string().min(1), folder: z.string().nullable().optional(), monthlyFee: z.number().min(0).default(0),
      status: z.enum(['ativo', 'pausado', 'encerrado']).default('ativo'), color: z.string().optional(),
      postDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
      approvalMode: z.enum(['humano', 'ia']).default('humano'), briefing: briefingSchema.optional(),
      model: z.enum(['haiku', 'sonnet', 'opus']).nullable().optional(),
      niche: z.string().regex(/^[a-z0-9-]{1,60}$/).nullable().optional(),
      kind: z.enum(['cliente', 'projeto']).optional(),
    });
    collection<Client>('clients', 'clients', clientSchema, 'name', 'clients', undefined, false);

    // cliente novo: cria a pasta no padrão da casa (só pastas que faltam) e, se pedido, abre a entrevista de briefing
    r.post('/api/offices/:officeId/clients', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(clientSchema.extend({ createFolder: z.boolean().default(false), interview: z.boolean().default(false) }), req, reply);
      if (!b) return;
      const { officeId } = req.params as { officeId: string };
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const { createFolder, interview, ...data } = b;
      if (!seesFinance(officeId, req.user.id)) data.monthlyFee = 0;
      const folder = data.folder || (createFolder ? path.join('CLIENTES', folderName(data.name)) : null);
      const row = { id: uid(), officeId, ...data, folder, driveFolder: null, color: data.color ?? pick(), briefing: data.briefing ?? {} } as Client;
      let created: string[] = [];
      if (createFolder && folder) {
        try { created = ensureStructure(clientDir(office, row)!); } catch (e) { return reply.code(400).send({ error: `Não consegui criar a pasta: ${(e as Error).message}` }); }
      }
      insert('clients', row as never);
      logActivity(officeId, `user:${req.user.id}`, 'criou o cliente', row.name);
      invalidate(officeId, 'clients');
      const briefing = interview ? startBriefing(row, `user:${req.user.id}`) : null;
      return { client: row, createdDirs: created, briefing };
    });

    // squads da agência (.claude/skills/_global/squads.json) e o squad de cada cliente
    r.get('/api/offices/:officeId/squads', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as any;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const squads = squadsOf(office.rootPath);
      const clients = all<Client>('SELECT * FROM clients WHERE office_id = ?', officeId);
      return {
        squads: squads.map(({ match: _m, ...s }) => s),
        byClient: Object.fromEntries(clients.map((c) => [c.id, squadOfClient(squads, c)])),
      };
    });

    /** Registra a mudança do squads.json no histórico das skills (e envia, se houver cópia remota). */
    const commitSquads = (office: Office, file: string, message: string) => {
      try {
        const dir = skillsDirOf(office);
        commitAll(dir, `Office: ${message}`, [path.relative(dir, file)]);
        if (skillsState(office).remote) { try { pushSkills(office); } catch { /* fica para "Enviar agora" */ } }
      } catch { /* sem histórico git: o arquivo já mudou */ }
    };
    registerConferencia(r, { commitSquads });
    registerApresentacao(r);
    registerTasks(r);
    const squadBody = z.object({ nome: z.string().trim().min(2).max(60), socialMedia: z.string().trim().max(60).nullable().optional(), designProducao: z.string().trim().max(60).nullable().optional() });
    // squads: criar, mudar nome e pessoas, remover (o squads.json é o mesmo que as skills leem)
    r.post('/api/offices/:officeId/squads', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const b = body(squadBody, req, reply);
      if (!b) return;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', (req.params as any).officeId)!;
      try {
        const r = saveSquad(office.rootPath, null, { nome: b.nome, socialMedia: b.socialMedia ?? null, designProducao: b.designProducao ?? null });
        commitSquads(office, r.file, `squad novo ${b.nome}`);
        invalidate(office.id, 'clients');
        return { ok: true, id: r.id };
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    });
    r.put('/api/offices/:officeId/squads/:squadId', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const b = body(squadBody, req, reply);
      if (!b) return;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', (req.params as any).officeId)!;
      try {
        const r = saveSquad(office.rootPath, (req.params as any).squadId, { nome: b.nome, socialMedia: b.socialMedia ?? null, designProducao: b.designProducao ?? null });
        commitSquads(office, r.file, `squad ${b.nome} atualizado`);
        invalidate(office.id, 'clients');
        return { ok: true };
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    });
    r.delete('/api/offices/:officeId/squads/:squadId', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', (req.params as any).officeId)!;
      try {
        const file = removeSquad(office.rootPath, (req.params as any).squadId, (req.query as any).force === '1');
        commitSquads(office, file, `squad ${(req.params as any).squadId} removido`);
        invalidate(office.id, 'clients');
        return { ok: true };
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });

    // trocar o squad do cliente: grava no squads.json das skills, com registro no histórico (e envio, se houver cópia remota)
    r.put('/api/offices/:officeId/clients/:id/squad', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ squad: z.string().min(1).nullable() }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      if (!c) return reply.code(404).send({ error: 'Cliente não encontrado' });
      try {
        const file = setClientSquad(office, { name: c.name, folder: c.folder, dir: clientDir(office, c) }, b.squad);
        const nome = b.squad ? squadsOf(office.rootPath).find((s) => s.id === b.squad)?.nome ?? b.squad : 'sem squad';
        try {
          const dir = skillsDirOf(office);
          commitAll(dir, `Office: ${c.name} agora em ${nome}`, [path.relative(dir, file)]);
          if (skillsState(office).remote) { try { pushSkills(office); } catch { /* fica para "Enviar agora" */ } }
        } catch { /* sem histórico git: o arquivo já mudou */ }
        logActivity(officeId, `user:${req.user.id}`, 'mudou o squad de', `${c.name} → ${nome}`);
        invalidate(officeId, 'clients');
        return { ok: true, squad: b.squad };
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    });

    // pastas de CLIENTES que ainda não são clientes no Office
    r.get('/api/offices/:officeId/clients/importar', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as any;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      return { root: path.join(office.rootPath, 'CLIENTES'), found: discoverClients(office, all<Client>('SELECT * FROM clients WHERE office_id = ?', officeId)) };
    });

    // só cadastra: a pasta fica como está. Com rascunho, o gerente lê cada pasta na fila dos funcionários
    r.post('/api/offices/:officeId/clients/importar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ items: z.array(z.object({ dir: z.string().min(1), name: z.string().trim().min(1).max(120) })).min(1).max(200), rascunho: z.boolean().default(false) }), req, reply);
      if (!b) return;
      const { officeId } = req.params as any;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const found = new Set(discoverClients(office, all<Client>('SELECT * FROM clients WHERE office_id = ?', officeId)).map((f) => f.dir));
      const driveFolder = (() => {
        if (!office.driveRoot) return () => null;
        try { return existingDriveFolders(office.driveRoot); } catch { return () => null; }
      })();
      const created: Client[] = [];
      const skipped: string[] = [];
      const errors: string[] = [];
      for (const { dir, name } of b.items) {
        if (!found.delete(dir)) { skipped.push(dir); continue; }
        const row = { id: uid(), officeId, name, folder: path.join('CLIENTES', dir), driveFolder: (office.driveRoot && linkedDriveFolder(office.driveRoot, path.join(office.rootPath, 'CLIENTES', dir))) || driveFolder(dir, name), monthlyFee: 0, status: 'ativo', color: pick(), briefing: {}, approvalMode: 'humano', niche: null } as Client;
        insert('clients', row as never);
        created.push(row);
        if (b.rascunho) {
          const err = startBriefing(row, `user:${req.user.id}`, true).error;
          if (err) errors.push(`${name}: ${err}`);
        }
      }
      if (created.length) {
        logActivity(officeId, `user:${req.user.id}`, `importou ${created.length} cliente(s) da pasta`, created.map((c) => c.name).join(', ').slice(0, 200));
        invalidate(officeId, 'clients');
      }
      return { created, skipped, errors };
    });

    // a conversa do cliente: corrige, responde ou pede. Os comandos são as skills do escritório
    r.get('/api/offices/:officeId/skills', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return listSkills(one<Office>('SELECT root_path FROM offices WHERE id = ?', (req.params as any).officeId)!.rootPath);
    });
    r.post('/api/offices/:officeId/clients/:id/conversa', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({
        text: z.string().trim().min(1).max(20000), newRequest: z.boolean().default(false), interrupt: z.boolean().default(false),
        // a sessão do cliente em que o pedido entra (várias podem estar abertas); sem ela, a mais nova
        workerId: z.string().max(40).nullable().optional(),
        // demanda aberta pelo mapa: já sai com quem faz, processo, prazo e prioridade
        demand: z.object({
          title: z.string().trim().max(80).optional(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
          priority: z.enum(['baixa', 'media', 'alta', 'urgente']).optional(), process: z.string().max(40).nullable().optional(), agentId: z.string().max(40).nullable().optional(),
        }).optional(),
      }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM clients WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const err = clientMessage(officeId, id, b.text, `user:${req.user.id}`, b.demand ?? b.newRequest, b.interrupt, false, b.workerId);
      if (err) return reply.code(409).send({ error: err });
      if (b.workerId) taskResumedInChat(b.workerId);
      return { ok: true };
    });
    // a sessão que trabalha num projeto de vídeo: a que citou a pasta (ou o nome) do projeto por último, sem contar os
    // próprios pedidos do Estúdio (um pedido mandado para a sessão errada não pode puxar os próximos). Sem nenhuma,
    // o Estúdio oferece abrir uma sessão nova para o projeto (antes caía na sessão principal, mesmo fazendo outra demanda)
    r.get('/api/offices/:officeId/clients/:id/sessao-do-projeto', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      const q = req.query as { dir?: string; nome?: string };
      if (!one('SELECT id FROM clients WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const dir = String(q.dir ?? '').slice(0, 500), nome = String(q.nome ?? '').slice(0, 120);
      if (!dir && !nome) return { workerId: null };
      const pats = new Set<string>();
      if (dir) { pats.add(dir); pats.add(dir.replace(/\\/g, '/')); pats.add(dir.replace(/\//g, '\\')); }
      if (nome && nome.length >= 6) pats.add(nome);
      const conds = [...pats].map(() => "instr(m.text, ?) > 0").join(' OR ');
      const hit = one<{ workerId: string }>(
        `SELECT j.worker_id AS workerId FROM job_messages m JOIN jobs j ON j.id = m.job_id
           JOIN workers w ON w.id = j.worker_id AND w.client_id = ? AND w.role = 'titular' AND w.archived_at IS NULL
         WHERE j.office_id = ? AND (${conds}) AND m.text NOT LIKE '[Pedido feito no Estúdio%' ORDER BY m.created_at DESC LIMIT 1`, id, officeId, ...pats);
      return { workerId: hit?.workerId ?? null };
    });
    // sessão nova do cliente (uma por demanda): as outras continuam abertas
    r.post('/api/offices/:officeId/clients/:id/conversa/nova', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ title: z.string().trim().max(60).nullable().optional(), levarResumo: z.boolean().default(false), provider: z.enum(['claude', 'codex']).default('claude') }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM clients WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Cliente não encontrado' });
      if (b.provider === 'codex' && !codexExecutable()) return reply.code(409).send({ error: 'Codex CLI indisponível na máquina do Office.' });
      const r = newSession(officeId, id, `user:${req.user.id}`, b.title, b.levarResumo, b.provider);
      if (r.error) return reply.code(409).send({ error: r.error });
      return r.worker;
    });

    // calendário de conteúdo: posts de cada cliente, ligados à demanda que os produz
    const postSchema = z.object({
      id: z.string().max(40).optional(), date: z.string().optional(), format: z.enum(POST_FORMATS).optional(), theme: z.string().max(200).optional(),
      caption: z.string().max(2200).optional(), notes: z.string().max(2000).optional(), number: z.number().nullable().optional(),
      status: z.enum(POST_STATUSES).optional(), tunning: z.enum(['feito', 'dispensado']).nullable().optional(), files: z.array(z.string().max(500)).max(40).optional(),
      workDir: z.string().max(500).nullable().optional(), finals: z.array(z.string().max(500)).max(20).optional(),
      demandId: z.string().max(40).nullable().optional(),
    });
    r.get('/api/offices/:officeId/posts', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as any;
      const q = req.query as { cliente?: string; mes?: string };
      return postsOf(officeId, q.cliente, q.mes && /^\d{4}-\d{2}$/.test(q.mes) ? q.mes : undefined);
    });
    r.post('/api/offices/:officeId/clients/:id/posts', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ posts: z.array(postSchema).min(1).max(60) }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM clients WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const demandId = b.posts.find((p) => p.demandId)?.demandId ?? null;
      if (demandId && !one('SELECT id FROM demands WHERE id = ? AND office_id = ? AND client_id = ?', demandId, officeId, id)) return reply.code(400).send({ error: 'Essa demanda não é deste cliente.' });
      try { return await savePostsNamed(officeId, id, demandId, b.posts as PostInput[], `user:${req.user.id}`); } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });
    // entrega da peça: aprovar e entregar na pasta do mês, reentregar depois de corrigir, completar o link do Drive
    for (const [name, again] of [['aprovar', false], ['reentregar', true]] as const) {
      r.post(`/api/offices/:officeId/posts/:id/${name}`, async (req, reply) => {
        if (!requireWorker(req, reply)) return;
        const { officeId, id } = req.params as any;
        const res = await approveAndDeliver(officeId, id, `user:${req.user.id}`, again);
        if (typeof res === 'string') return reply.code(409).send({ error: res });
        // aprovada na Mesa: a conversa da demanda mostra, para ninguém aprovar de novo lá
        if (!again && res.post.demandId) tellConversation(res.post.demandId, `${res.post.theme}: aprovada na Mesa por ${req.user.name} e entregue na pasta do mês. Não precisa aprovar de novo aqui.`);
        return res;
      });
    }
    // agenda da social media: o que está pronto na pasta do mês, em produção, agendado e postado
    r.get('/api/offices/:officeId/agenda', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as any;
      const q = req.query as { mes?: string; cliente?: string };
      if (!q.mes || !/^\d{4}-\d{2}$/.test(q.mes)) return reply.code(400).send({ error: 'Mês inválido (use AAAA-MM).' });
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      return agendaOf(office, q.mes, q.cliente || null);
    });
    r.post('/api/offices/:officeId/agenda', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId } = req.params as any;
      const b = (req.body ?? {}) as ScheduleInput & { clientId?: string };
      if (!b.clientId || !one('SELECT id FROM clients WHERE id = ? AND office_id = ?', b.clientId, officeId)) return reply.code(400).send({ error: 'Cliente inválido.' });
      if (!['pronto', 'agendado', 'postado'].includes(b.state)) return reply.code(400).send({ error: 'Estado inválido.' });
      const files = Array.isArray(b.files) ? b.files.map(String).slice(0, 40) : [];
      if (files.some((f) => !inside(officeId, f))) return reply.code(403).send({ error: 'Arquivo fora das pastas do escritório.' });
      const by = `user:${req.user.id}`;
      const input = { ...b, files, theme: String(b.theme ?? '').slice(0, 200) };
      try {
        const old = b.postId ? one<ContentPost>('SELECT * FROM content_posts WHERE id = ? AND office_id = ?', b.postId, officeId) : null;
        // postado vai para POSTADOS com o número que tem; mudar o dia do que ainda vai ao ar acerta a ordem nos nomes
        if (b.state === 'postado' || old?.status === 'postado' || old?.date === b.date || !files.length) return schedule(officeId, b.clientId, input, by);
        const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
        const client = one<Client>('SELECT * FROM clients WHERE id = ?', b.clientId)!;
        let saved: ReturnType<typeof schedule> | undefined;
        const res = await changeDates(office, client, String(b.date).slice(0, 7), null, files, by, () => { saved = schedule(officeId, client.id, input, by); return null; });
        if (typeof res === 'string') return reply.code(409).send({ error: res });
        invalidate(officeId, 'posts');
        invalidate(officeId, 'months');
        return { ...saved, ...one<ContentPost>('SELECT * FROM content_posts WHERE id = ?', saved!.id), renamed: res.renamed.length, renameId: res.id, nameError: res.nameError };
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });
    // conferência no Instagram: um funcionário com o Chrome compara o perfil de cada cliente com as peças do mês
    r.post('/api/offices/:officeId/agenda/conferir', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId } = req.params as any;
      const b = (req.body ?? {}) as { mes?: string; clientIds?: string[] };
      if (!b.mes || !/^\d{4}-\d{2}$/.test(b.mes)) return reply.code(400).send({ error: 'Mês inválido (use AAAA-MM).' });
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const agent = all<AgentProfile>('SELECT * FROM agents WHERE office_id = ?', officeId)
        .filter((a) => a.allowedTools.includes('mcp__claude-in-chrome'))
        .sort((a, c) => Number(c.slug === 'designer') - Number(a.slug === 'designer'))[0];
      if (!agent) return reply.code(409).send({ error: 'Nenhum funcionário tem o Chrome liberado para conferir o Instagram.' });
      const ids = (b.clientIds ?? []).filter((id) => one('SELECT id FROM clients WHERE id = ? AND office_id = ?', id, officeId)).slice(0, 40);
      if (!ids.length) return reply.code(400).send({ error: 'Escolha os clientes.' });
      const jobs = ids.map((id) => {
        const client = one<Client>('SELECT * FROM clients WHERE id = ?', id)!;
        return enqueueJob({ officeId, agentId: agent.id, demandId: null, clientId: id, stage: 'agendado', cwd: jobCwd(office, client),
          prompt: conferencePrompt(client, b.mes!), display: `Conferir no Instagram o que já foi postado (${b.mes})`, createdBy: `user:${req.user.id}` }).id;
      });
      logActivity(officeId, `user:${req.user.id}`, 'pediu a conferência de postados', `${ids.length} cliente(s), ${b.mes}`);
      return { jobs, agent: agent.name };
    });
    // link do Drive de qualquer arquivo ou pasta do escritório (o Drive para computador precisa já ter sincronizado)
    r.get('/api/offices/:officeId/link', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as any;
      const file = path.resolve(String((req.query as any).path ?? ''));
      if (!inside(officeId, file) || !existsSync(file)) return reply.code(404).send({ error: 'Arquivo não encontrado' });
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      // fora do Drive (C:\REZZU-TEMP, disco local) não existe link: dizer isso, e não "pode estar subindo"
      if (!inDrive(file, office.driveRoot)) return { link: null, motivo: `Este arquivo está só neste computador (${path.dirname(file)}), fora do Drive, então não tem link. Se a equipe precisa dele, peça para salvar na pasta do trabalho no Drive.` };
      const link = statSync(file).isDirectory() ? driveFolderLink(file) : driveFileLink(file);
      return { link, motivo: link ? null : 'O Drive ainda não deu o link deste arquivo: ele pode estar subindo. Tente de novo em alguns minutos.' };
    });

    // as peças do post para ver no calendário, com a pasta do mês e o link do Drive
    r.get('/api/offices/:officeId/posts/:id/pecas', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      return postPieces(officeId, id) ?? reply.code(404).send({ error: 'Peça não encontrada' });
    });
    r.post('/api/offices/:officeId/posts/:id/link', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      return refreshLinks(officeId, id) ?? reply.code(404).send({ error: 'Peça não encontrada' });
    });
    r.get('/api/offices/:officeId/demands/:id/progresso', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      return progress(all('SELECT status FROM content_posts WHERE office_id = ? AND demand_id = ? AND status != \'cancelado\'', officeId, id));
    });

    // gestão mensal do squad: checklist por cliente e mês + peças da pasta do mês ligadas às datas
    const monthCtx = (req: FastifyRequest, reply: FastifyReply, worker = false) => {
      if (!(worker ? requireWorker(req, reply) : requireMember(req, reply))) return null;
      const { officeId, id, mes } = req.params as any;
      if (!isMonth(mes)) { reply.code(400).send({ error: 'Mês inválido (use AAAA-MM).' }); return null; }
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const client = id ? one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId) : null;
      if (id && !client) { reply.code(404).send({ error: 'Cliente não encontrado' }); return null; }
      return { officeId: officeId as string, office, client: client!, mes: mes as string };
    };
    r.get('/api/offices/:officeId/mes/:mes', async (req, reply) => {
      const c = monthCtx(req, reply);
      if (!c) return;
      const squads = squadsOf(c.office.rootPath);
      const clients = all<Client>("SELECT * FROM clients WHERE office_id = ? AND status = 'ativo' ORDER BY name", c.officeId);
      return {
        squads: squads.map(({ match: _m, ...s }) => s),
        rows: clients.map((client) => ({ client, squad: squadOfClient(squads, client), month: monthOf(c.officeId, client.id, c.mes), auto: autoOf(c.office, client, c.mes), cliente: clientReply(c.officeId, client.id, c.mes) })),
      };
    });
    r.put('/api/offices/:officeId/clients/:id/mes/:mes', async (req, reply) => {
      const c = monthCtx(req, reply, true);
      if (!c) return;
      const b = body(z.object({ step: z.enum(MONTH_STEPS).optional(), state: z.enum(CHECK_STATES).optional(), note: z.string().max(300).optional(), monthNote: z.string().max(1000).optional() }), req, reply);
      if (!b) return;
      const month = saveCheck(c.officeId, c.client.id, c.mes, b, `user:${req.user.id}`);
      if (b.step) logActivity(c.officeId, `user:${req.user.id}`, 'atualizou o mês', `${c.client.name} ${c.mes}: ${MONTH_STEP_LABEL[b.step]} → ${b.state ?? ''}`);
      invalidate(c.officeId, 'months');
      return month;
    });
    r.get('/api/offices/:officeId/clients/:id/mes/:mes/pecas', async (req, reply) => {
      const c = monthCtx(req, reply);
      if (!c) return;
      const { dir, pieces } = piecesOf(c.office, c.client, c.mes);
      const posts = postsOf(c.officeId, c.client.id, c.mes).filter((p) => p.status !== 'cancelado');
      return { dir, exists: !!dir && existsSync(dir), pieces, posts, postDays: c.client.postDays ?? [1, 3, 5] };
    });
    const until = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
    const monthChanged = (officeId: string) => { invalidate(officeId, 'posts'); invalidate(officeId, 'months'); };
    // mudar o dia (duas peças quando trocam de lugar): salva no calendário e o NN dos arquivos acompanha
    r.post('/api/offices/:officeId/clients/:id/mes/:mes/mover', async (req, reply) => {
      const c = monthCtx(req, reply, true);
      if (!c) return;
      const item = z.object({ files: z.array(z.string().max(600)).min(1).max(40), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), format: z.enum(POST_FORMATS).nullable().optional(), theme: z.string().max(200), posted: z.boolean().optional() });
      const b = body(z.object({ itens: z.array(item).min(1).max(2), ate: until }), req, reply);
      if (!b) return;
      if (!b.itens.every((i) => i.files.every((f) => inside(c.officeId, f) && existsSync(f)))) return reply.code(400).send({ error: 'Arquivo fora das pastas do escritório ou que não existe mais. Atualize a página.' });
      const res = await movePieces(c.office, c.client, c.mes, b.ate ?? null, b.itens, `user:${req.user.id}`);
      if (typeof res === 'string') return reply.code(409).send({ error: res });
      if (res.renamed.length) logActivity(c.officeId, `user:${req.user.id}`, 'mudou a ordem do mês', `${c.client.name} ${c.mes}: ${res.renamed.length} arquivos renomeados`);
      monthChanged(c.officeId);
      return res;
    });
    // "Organizar nomes": a pasta do mês na ordem do calendário (com `previa`, só mostra o que mudaria)
    r.post('/api/offices/:officeId/clients/:id/mes/:mes/ordenar', async (req, reply) => {
      const c = monthCtx(req, reply, true);
      if (!c) return;
      const b = body(z.object({ previa: z.boolean().default(false), ate: until }), req, reply);
      if (!b) return;
      try {
        const res = await organizeNames(c.office, c.client, c.mes, b.ate ?? null, `user:${req.user.id}`, b.previa);
        if (typeof res === 'string') return reply.code(409).send({ error: res });
        if (!b.previa && res.id) {
          logActivity(c.officeId, `user:${req.user.id}`, 'organizou a pasta do mês', `${c.client.name} ${c.mes}: ${res.renamed.length} arquivos renomeados`);
          monthChanged(c.officeId);
        }
        return res;
      } catch (e) { return reply.code(409).send({ error: `Nada mudou: ${(e as Error).message}` }); }
    });
    r.post('/api/offices/:officeId/clients/:id/mes/:mes/carrossel', async (req, reply) => {
      const c = monthCtx(req, reply, true);
      if (!c) return;
      // `principal`: o primeiro arquivo é do post clicado no calendário, que fica com o dia dele
      const b = body(z.object({ files: z.array(z.string().max(600)).min(2).max(40), theme: z.string().min(1).max(200), principal: z.boolean().default(false), ate: until }), req, reply);
      if (!b) return;
      if (!b.files.every((f) => inside(c.officeId, f) && existsSync(f))) return reply.code(400).send({ error: 'Arquivo fora das pastas do escritório ou que não existe mais. Atualize a página.' });
      try {
        const res = await joinCarousel(c.office, c.client, c.mes, b.ate ?? null, b.files, b.theme, b.principal, `user:${req.user.id}`);
        if (typeof res === 'string') return reply.code(409).send({ error: res });
        logActivity(c.officeId, `user:${req.user.id}`, 'juntou um carrossel', `${c.client.name} ${c.mes}: ${b.theme} (${res.files.length} lâminas)`);
        monthChanged(c.officeId);
        return res;
      } catch (e) { return reply.code(409).send({ error: `Nada mudou: ${(e as Error).message}` }); }
    });
    r.post('/api/offices/:officeId/renomeacoes/:rid/desfazer', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, rid } = req.params as any;
      const res = undoRenames(officeId, rid);
      if (typeof res === 'string') return reply.code(409).send({ error: res });
      logActivity(officeId, `user:${req.user.id}`, 'desfez a organização da pasta', `${res.undone} arquivos`);
      invalidate(officeId, 'posts');
      invalidate(officeId, 'months');
      return res;
    });
    // miniatura (JPEG pequeno, em cache) para as grades de peças: a imagem original pode ter dezenas de MB
    r.get('/api/offices/:officeId/thumb', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const file = path.resolve((req.query as any).path ?? '');
      const w = Math.max(80, Math.min(1080, Number((req.query as any).w) || 320));
      if (!inside((req.params as any).officeId, file) || !existsSync(file)) return reply.code(404).send({ error: 'Arquivo não encontrado' });
      // foto RAW da câmera: a miniatura sai da prévia JPEG que vem dentro dela
      const src = RAW.test(file) ? await rawPreview(file) : HEIC.test(file) ? await heicJpeg(file) : file;
      if (!src) return reply.code(415).send({ error: HEIC.test(file) ? 'Não consegui abrir esta foto HEIC.' : 'Este RAW não traz prévia para mostrar.' });
      const thumb = await thumbOf(src, w);
      if (!thumb) return sendMedia(req, reply, src);
      reply.header('Cache-Control', 'private, max-age=86400');
      return sendMedia(req, reply, thumb);
    });

    // sessões do cliente: as do Office e as abertas no terminal na mesma pasta
    const clientCwd = (officeId: string, id: string) => {
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      return c ? { c, cwd: jobCwd(one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!, c) } : null;
    };
    // trocar a pasta de um cliente que já existe (pasta renomeada ou separada no Drive): só aponta, não move nada
    r.post('/api/offices/:officeId/clients/:id/trocar-pasta', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      if (!c) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const dir = path.resolve(String((req.body as { folder?: string } | undefined)?.folder ?? ''));
      if (!existsSync(dir) || !statSync(dir).isDirectory()) return reply.code(400).send({ error: 'Essa pasta não existe.' });
      if (!inside(officeId, dir)) return reply.code(403).send({ error: 'A pasta precisa estar dentro das pastas do escritório.' });
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const drive = office.driveRoot ? path.resolve(office.driveRoot) : null;
      const driveFolder = drive && dir.toLowerCase().startsWith(drive.toLowerCase() + path.sep) ? dir.slice(drive.length + 1).split(path.sep).join('/') : null;
      update('clients', id, { folder: dir, driveFolder });
      logActivity(officeId, `user:${req.user.id}`, 'trocou a pasta do cliente', `${c.name}: ${c.folder ?? '—'} → ${dir}`);
      invalidate(officeId, 'clients');
      return { folder: dir, driveFolder };
    });
    // pasta onde as conversas deste cliente rodam (o botão do terminal abre o claude --resume nela)
    r.get('/api/offices/:officeId/clients/:id/pasta-conversa', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      const found = clientCwd(officeId, id);
      return found ? { cwd: found.cwd } : reply.code(404).send({ error: 'Cliente não encontrado' });
    });
    r.get('/api/offices/:officeId/clients/:id/sessoes', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      const found = clientCwd(officeId, id);
      if (!found) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const mine = all<{ sessionId: string; cost: number; people: string | null }>(
        `SELECT j.session_id, SUM(j.cost_usd) AS cost,
                (SELECT GROUP_CONCAT(DISTINCT m.author) FROM job_messages m JOIN jobs j2 ON j2.id = m.job_id WHERE j2.session_id = j.session_id AND m.author IS NOT NULL) AS people
         FROM jobs j WHERE j.client_id = ? AND j.session_id IS NOT NULL GROUP BY j.session_id`, id);
      const byId = new Map(mine.map((s) => [s.sessionId, s]));
      const archived = new Map(all<{ sessionId: string; archivedAt: string }>('SELECT session_id, archived_at FROM archived_sessions WHERE client_id = ?', id).map((a) => [a.sessionId, a.archivedAt]));
      const gpt = all<{id: string; title: string; startedAt: string; updatedAt: string}>(`SELECT j.session_id AS id, COALESCE(w.title,w.name) AS title,
        MIN(j.created_at) AS started_at, MAX(j.updated_at) AS updated_at FROM jobs j JOIN workers w ON w.id=j.worker_id
        WHERE w.provider='codex' AND j.client_id=? AND j.stage IS NOT 'aprovacao' AND j.session_id IS NOT NULL GROUP BY j.session_id`, id);
      return [...listSessions(found.cwd), ...gpt.map(s => ({ ...s, sizeMb: 0 }))].sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)).map((s) => ({
        ...s, origin: byId.has(s.id) ? 'office' : 'terminal', current: s.id === found.c.sessionId,
        costUsd: byId.get(s.id)?.cost ?? 0, people: byId.get(s.id)?.people?.split(',') ?? [],
        archivedAt: s.id === found.c.sessionId ? null : archived.get(s.id) ?? null,
      }));
    });
    // caminho citado na conversa (absoluto ou relativo à pasta em que o funcionário trabalha): onde está de verdade
    r.get('/api/offices/:officeId/clients/:id/caminho', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      if (!c) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const raw = String((req.query as any).path ?? '').trim().replace(/^["'`]|["'`]$/g, '').replace(/[\\/]+$/, '');
      if (!raw) return reply.code(400).send({ error: 'Caminho vazio' });
      const bases = path.isAbsolute(raw) ? [''] : [
        ...all<{ cwd: string }>("SELECT DISTINCT cwd FROM jobs WHERE client_id = ? AND cwd IS NOT NULL ORDER BY created_at DESC LIMIT 5", id).map((j) => j.cwd),
        clientDir(office, c), office.rootPath,
      ].filter(Boolean) as string[];
      for (const b of bases) {
        const abs = b ? path.resolve(b, raw) : path.resolve(raw);
        if (!existsSync(abs)) continue;
        if (!inside(officeId, abs) && !bases.some((x) => x && abs.toLowerCase().startsWith(path.resolve(x).toLowerCase() + path.sep))) {
          return reply.code(403).send({ error: 'Fora das pastas do escritório' });
        }
        return { abs, dir: statSync(abs).isDirectory() };
      }
      return reply.code(404).send({ error: `Não achei ${raw}` });
    });

    r.post('/api/offices/:officeId/clients/:id/sessoes/:sid/arquivar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ archived: z.boolean() }), req, reply);
      if (!b) return;
      const { officeId, id, sid } = req.params as any;
      const found = clientCwd(officeId, id);
      if (!found || !SESSION_ID.test(sid)) return reply.code(404).send({ error: 'Sessão não encontrada' });
      if (b.archived && one("SELECT id FROM workers WHERE client_id = ? AND session_id = ? AND role = 'titular' AND archived_at IS NULL", id, sid)) {
        return reply.code(409).send({ error: 'Esta conversa está aberta como sessão do cliente. Arquive a sessão na lista.' });
      }
      if (b.archived) db.prepare('INSERT OR REPLACE INTO archived_sessions (client_id, session_id, archived_at, archived_by) VALUES (?, ?, ?, ?)').run(id, sid, new Date().toISOString(), req.user.name);
      else db.prepare('DELETE FROM archived_sessions WHERE client_id = ? AND session_id = ?').run(id, sid);
      logActivity(officeId, `user:${req.user.id}`, b.archived ? 'arquivou uma sessão' : 'desarquivou uma sessão', `${found.c.name}: ${sid}`);
      return { ok: true };
    });
    r.get('/api/offices/:officeId/clients/:id/sessoes/:sid', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id, sid } = req.params as any;
      const found = clientCwd(officeId, id);
      const file = found && SESSION_ID.test(sid) ? sessionFile(found.cwd, sid) : null;
      if (!file) return reply.code(404).send({ error: 'Sessão não encontrada' });
      return sessionTail(file);
    });
    r.post('/api/offices/:officeId/clients/:id/sessoes/:sid/retomar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id, sid } = req.params as any;
      const found = clientCwd(officeId, id);
      const previous = found && SESSION_ID.test(sid) ? one<Worker>(`SELECT w.* FROM workers w JOIN jobs j ON j.worker_id=w.id
        WHERE w.office_id=? AND w.client_id=? AND w.provider='codex' AND j.session_id=? AND j.stage IS NOT 'aprovacao' LIMIT 1`, officeId,id,sid) : null;
      if (!found || !SESSION_ID.test(sid) || (!previous && !sessionFile(found.cwd, sid))) return reply.code(404).send({ error: 'Sessão não encontrada' });
      // a conversa antiga (do terminal ou do Office) vira uma sessão aberta do cliente
      const r = resumeAsSession(officeId, id, sid, `user:${req.user.id}`, previous?.title ?? listSessions(found.cwd).find((x) => x.id === sid)?.title?.slice(0, 60), previous?.provider);
      db.prepare('DELETE FROM archived_sessions WHERE client_id = ? AND session_id = ?').run(id, sid); // continuar nela desarquiva
      logActivity(officeId, `user:${req.user.id}`, 'retomou uma sessão', `${found.c.name}: ${sid}`);
      invalidate(officeId, 'workers');
      return r.worker;
    });

    // o que os funcionários sugerem guardar: vale para todos só depois que o dono aprova
    r.get('/api/offices/:officeId/aprendizados', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return all<Learning>("SELECT * FROM learnings WHERE office_id = ? AND status = 'pendente' ORDER BY created_at DESC", (req.params as any).officeId);
    });
    r.post('/api/offices/:officeId/aprendizados/:id', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const b = body(z.object({ approve: z.boolean() }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      const l = one<Learning>("SELECT * FROM learnings WHERE id = ? AND office_id = ? AND status = 'pendente'", id, officeId);
      if (!l) return reply.code(404).send({ error: 'Aprendizado não encontrado' });
      try { decideLearning(l, b.approve, `user:${req.user.id}`); } catch (e) { return reply.code(500).send({ error: (e as Error).message }); }
      return { ok: true };
    });

    // pasta de skills do escritório: estado, histórico, importação e cópia remota (só o dono mexe)
    const officeOf = (req: FastifyRequest) => one<Office>('SELECT * FROM offices WHERE id = ?', (req.params as any).officeId)!;
    r.get('/api/offices/:officeId/skills/estado', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return skillsState(officeOf(req));
    });
    const skillsAction = (name: string, schema: z.ZodTypeAny, fn: (o: Office, b: any) => unknown, method: 'post' | 'put' = 'post') =>
      r[method](`/api/offices/:officeId/skills/${name}`, async (req, reply) => {
        if (!requireOwner(req, reply)) return;
        const b = body(schema, req, reply);
        if (!b) return;
        try {
          const out = fn(officeOf(req), b);
          logActivity((req.params as any).officeId, `user:${req.user.id}`, `skills: ${name}`);
          return { result: out ?? null, state: skillsState(officeOf(req)) };
        } catch (e) { return reply.code(409).send({ error: (e as Error).message.split('\n')[0] }); }
      });
    skillsAction('historico', z.object({}), (o) => startHistory(o));
    skillsAction('importar', z.object({ from: z.string().min(2).max(400) }), (o, b) => importSkills(o, b.from));
    skillsAction('remoto', z.object({ url: z.string().max(400).nullable() }), (o, b) => setRemote(o, b.url), 'put');
    skillsAction('enviar', z.object({}), (o) => pushSkills(o));

    // o caminho único para mudar as skills: aprovado > proposta do curador > o dono aplica
    r.get('/api/offices/:officeId/aprendizados/aprovados', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return all<Learning>("SELECT * FROM learnings WHERE office_id = ? AND status = 'aprovado' ORDER BY created_at DESC LIMIT 60", (req.params as any).officeId);
    });
    r.get('/api/offices/:officeId/skills/mudancas', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return skillChanges((req.params as any).officeId);
    });
    r.post('/api/offices/:officeId/skills/mudancas', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const b = body(z.object({ learningIds: z.array(z.string().max(40)).min(1).max(20) }), req, reply);
      if (!b) return;
      const res = proposeSkillChange(one<Office>('SELECT * FROM offices WHERE id = ?', (req.params as any).officeId)!, b.learningIds, `user:${req.user.id}`);
      return typeof res === 'string' ? reply.code(409).send({ error: res }) : res;
    });
    r.post('/api/offices/:officeId/skills/mudancas/:id/:acao', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId, id, acao } = req.params as any;
      const err = acao === 'aplicar' ? applySkillChange(one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!, id, `user:${req.user.id}`)
        : acao === 'recusar' ? rejectSkillChange(officeId, id, `user:${req.user.id}`) : 'Ação desconhecida.';
      if (err) return reply.code(409).send({ error: err });
      return { ok: true };
    });

    r.post('/api/offices/:officeId/clients/:id/folder', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      if (!c) return reply.code(404).send({ error: 'Cliente não encontrado' });
      if (!c.folder) {
        c.folder = path.join('CLIENTES', folderName(c.name));
        update('clients', c.id, { folder: c.folder });
        invalidate(officeId, 'clients');
      }
      try { return { createdDirs: ensureStructure(clientDir(office, c)!), folder: clientDir(office, c) }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    });

    r.get('/api/offices/:officeId/clients/:id/files', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      if (!c) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const dir = clientDir(office, c);
      return dir ? indexClient(dir) : { root: null, exists: false, total: 0, truncated: false, groups: [], scannedAt: now() };
    });

    // as pastas do cliente como estão no Drive, uma por vez, com atalhos e o link do Drive
    const browseCtx = (req: FastifyRequest, reply: FastifyReply) => {
      if (!requireMember(req, reply)) return null;
      const { officeId, id } = req.params as any;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      if (!c) { reply.code(404).send({ error: 'Cliente não encontrado' }); return null; }
      const base = clientBase(office, c);
      if (!base) { reply.code(404).send({ error: 'Este cliente ainda não tem pasta.' }); return null; }
      return { office, base, rel: String((req.query as any).rel ?? '') };
    };
    r.get('/api/offices/:officeId/clients/:id/pasta', async (req, reply) => {
      const ctx = browseCtx(req, reply);
      if (!ctx) return;
      const list = listFolder(ctx.base, ctx.rel);
      if (!list) return reply.code(403).send({ error: 'Fora da pasta do cliente' });
      return { ...list, shortcuts: list.rel ? [] : shortcuts(ctx.office, ctx.base) };
    });
    // apagar arquivos e pastas do cliente: no Drive vai para a lixeira do Google Drive (30 dias); convidado não apaga
    r.post('/api/offices/:officeId/clients/:id/pasta/apagar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const ctx = browseCtx(req, reply);
      if (!ctx) return;
      const { rels } = z.object({ rels: z.array(z.string().min(1).max(1000)).min(1).max(200) }).parse(req.body);
      const c = one<Client>('SELECT * FROM clients WHERE id = ?', (req.params as any).id)!;
      const out = deleteEntries(ctx.base, rels, {
        driveRoot: ctx.office.driveRoot ?? null, trashDir: path.join(config.dataDir, 'lixeira'),
        logFile: path.join(config.dataDir, 'apagados.jsonl'), by: req.user.name, client: c.name,
      });
      if (out.deleted.length) logActivity(ctx.office.id, `user:${req.user.id}`, `apagou ${out.deleted.length === 1 ? out.deleted[0].split('/').pop() : `${out.deleted.length} itens`} de`, c.name);
      return out;
    });
    r.get('/api/offices/:officeId/clients/:id/pasta/link', async (req, reply) => {
      const ctx = browseCtx(req, reply);
      if (!ctx) return;
      return { link: linkOf(ctx.base, ctx.rel) };
    });

    // miniaturas do índice: só imagens que o navegador abre, de dentro da pasta do cliente
    r.get('/api/offices/:officeId/clients/:id/file', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      const rel = String((req.query as any).rel ?? '');
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      const dir = c && clientDir(office, c);
      const abs = dir && rel ? insideDir(dir, rel) : null;
      const types: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };
      if (abs && HEIC.test(abs) && existsSync(abs)) {
        const jpg = await heicJpeg(abs);
        if (!jpg) return reply.code(415).send({ error: 'Não consegui abrir esta foto HEIC.' });
        reply.header('Cache-Control', 'private, max-age=300');
        return sendMedia(req, reply, jpg);
      }
      const type = abs ? types[path.extname(abs).toLowerCase()] : undefined;
      if (!abs || !type || !existsSync(abs)) return reply.code(404).send({ error: 'Arquivo não encontrado' });
      const st = statSync(abs);
      if (st.size > 25 * 1024 * 1024) return reply.code(413).send({ error: 'Arquivo grande demais para a miniatura' });
      reply.headers({ 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'private, max-age=300' });
      return reply.send(createReadStream(abs));
    });

    // moodboards do estúdio de design: por nicho (biblioteca da agência) e por cliente (pastas de referência dele)
    r.get('/api/offices/:officeId/moodboards', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as any;
      return await moodboardList(one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!, all<Client>('SELECT * FROM clients WHERE office_id = ? ORDER BY name', officeId));
    });
    r.get('/api/offices/:officeId/moodboards/nicho/:niche', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, niche } = req.params as any;
      return (await nicheBoard(one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!, niche)) ?? reply.code(404).send({ error: 'Nicho sem referências' });
    });
    r.get('/api/offices/:officeId/clients/:id/moodboard', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      if (!c) return reply.code(404).send({ error: 'Cliente não encontrado' });
      return await clientBoard(one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!, c);
    });

    // referências: adicionar (arquivo ou link) e remover (vai para _apagados, fora das pastas que as skills leem)
    const refInput = z.object({ name: z.string().max(200).optional(), data: z.string().max(36_000_000).optional(), url: z.string().max(2000).optional(), obs: z.string().max(500).optional() })
      .refine((b) => !!b.url || (!!b.data && !!b.name), 'Mande o arquivo ou o link.');
    const imageOf = async (b: z.infer<typeof refInput>) => (b.url ? fetchImage(b.url) : { data: Buffer.from(b.data!, 'base64'), name: b.name! });
    const refRoute = (fn: (req: FastifyRequest, office: Office) => Promise<unknown> | unknown) => async (req: FastifyRequest, reply: FastifyReply) => {
      if (!requireWorker(req, reply)) return;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', (req.params as any).officeId)!;
      try {
        const out = await fn(req, office);
        return out;
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    };
    const clientOf = (req: FastifyRequest) => {
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', (req.params as any).id, (req.params as any).officeId);
      if (!c) throw new Error('Cliente não encontrado');
      return c;
    };
    r.post('/api/offices/:officeId/moodboards/nicho/:niche/referencias', { bodyLimit: 40 * 1024 * 1024 }, refRoute(async (req, office) => {
      const b = refInput.parse(req.body);
      const img = await imageOf(b);
      const out = await addNicheRef(office, (req.params as any).niche, { ...img, origem: b.url || `Office (${req.user.name})`, obs: b.obs });
      logActivity(office.id, `user:${req.user.id}`, `adicionou uma referência ao nicho ${(req.params as any).niche}`);
      return out;
    }));
    r.post('/api/offices/:officeId/moodboards/nicho/:niche/referencias/:refId/remover', refRoute((req, office) => {
      const out = removeNicheRef(office, (req.params as any).niche, (req.params as any).refId, req.user.name);
      logActivity(office.id, `user:${req.user.id}`, `removeu uma referência do nicho ${(req.params as any).niche}`);
      return out;
    }));
    r.put('/api/offices/:officeId/moodboards/nicho/:niche/fonte', refRoute((req, office) => {
      const b = z.object({ titulo: z.string().max(40).nullable(), texto: z.string().max(40).nullable() }).parse(req.body);
      setNicheFont(office, (req.params as any).niche, b);
      return { ok: true };
    }));
    r.post('/api/offices/:officeId/clients/:id/referencias', { bodyLimit: 40 * 1024 * 1024 }, refRoute(async (req, office) => {
      const c = clientOf(req);
      const out = addClientRef(office, c, await imageOf(refInput.parse(req.body)));
      logActivity(office.id, `user:${req.user.id}`, 'adicionou uma referência de', c.name);
      return out;
    }));
    r.post('/api/offices/:officeId/clients/:id/referencias/remover', refRoute((req, office) => {
      const c = clientOf(req);
      const { file } = z.object({ file: z.string().min(3).max(1000) }).parse(req.body);
      const out = removeClientRef(office, c, file, req.user.name);
      logActivity(office.id, `user:${req.user.id}`, 'removeu uma referência de', c.name);
      return out;
    }));

    r.post('/api/offices/:officeId/clients/:id/briefing', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      const c = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
      if (!c) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const res = startBriefing(c, `user:${req.user.id}`);
      if (res.error) return reply.code(400).send({ error: res.error });
      return res;
    });

    collection<Demand>('demands', 'demands', z.object({
      title: z.string().min(1), description: z.string().default(''), clientId: z.string().nullable().optional(),
      kind: z.enum(['video', 'design', 'copy', 'estrategia', 'foto', 'outro']).default('outro'),
      status: z.enum(DEMAND_COLUMNS).default('backlog'), priority: z.enum(['baixa', 'media', 'alta', 'urgente']).default('media'),
      assignee: z.string().nullable().optional(), dueDate: z.string().nullable().optional(), position: z.number().optional(),
      pipeline: z.array(z.enum(['briefing', 'pauta', 'copy', 'arte', 'video', 'aprovacao', 'agendado'])).optional(),
      process: z.enum(PROCESSES.map((p) => p.id) as [string, ...string[]]).nullable().optional(),
    }), 'status, position, created_at', 'demands', (b) => ({
      createdAt: now(), updatedAt: now(), position: Date.now(), pipeline: processById(b.process) ? processPipeline(processById(b.process)!) : defaultPipeline(b.kind ?? 'outro'), stage: null, auto: false, stageLog: [], reviewRounds: 0, publish: null,
    }));

    // esteira da demanda: ligar, pausar, aprovar, pedir ajustes
    const pipelineAction = (name: string, run: (id: string, req: FastifyRequest) => string | null | void, schema?: z.ZodTypeAny) =>
      r.post(`/api/offices/:officeId/demands/:id/${name}`, async (req, reply) => {
        if (!requireWorker(req, reply)) return;
        const { officeId, id } = req.params as any;
        if (!one('SELECT id FROM demands WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Demanda não encontrada' });
        if (schema && !body(schema, req, reply)) return;
        const err = run(id, req);
        if (err) return reply.code(409).send({ error: err });
        return { ok: true };
      });
    pipelineAction('esteira', (id, req) => startPipeline(id, `user:${req.user.id}`));
    pipelineAction('pausar', (id) => pausePipeline(id));
    // aprovar a demanda também entrega as peças do calendário dela que já estavam aprovadas
    r.post('/api/offices/:officeId/demands/:id/aprovar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM demands WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Demanda não encontrada' });
      const by = `user:${req.user.id}`;
      const err = approveDemand(id, by);
      if (err) return reply.code(409).send({ error: err });
      const sent = await deliverApproved(officeId, id, by);
      const n = sent.total - sent.errors.length;
      tellConversation(id, `Aprovado na Mesa por ${req.user.name}${n ? `: ${n} peça(s) entregue(s) na pasta do mês` : ''}. Não precisa aprovar de novo aqui.`);
      return { ok: true, entregues: n, erros: sent.errors };
    });
    const mark = z.object({ file: z.string().min(1), x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1), h: z.number().min(0).max(1), note: z.string().trim().min(1).max(500) });
    pipelineAction('ajustes', (id, req) => requestChanges(id, String((req.body as any).text), `user:${req.user.id}`, (req.body as any).marks ?? []),
      z.object({ text: z.string().trim().min(3).max(4000), marks: z.array(mark).max(20).optional() }));
    pipelineAction('agendar', (id, req) => schedulePublish(id, req.body as any, `user:${req.user.id}`), z.object({
      at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/), networks: z.array(z.enum(NETWORKS)).min(1), caption: z.string().max(2200), files: z.array(z.string()).max(40).optional(),
    }));
    pipelineAction('publicado', (id, req) => markPublished(id, `user:${req.user.id}`));
    // rascunho do pacote de publicação: as peças finais e a legenda tirada da copy
    r.get('/api/offices/:officeId/demands/:id/pacote', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM demands WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Demanda não encontrada' });
      return publishDraft(id);
    });

    // mesa: a pasta real, o que falta nela e o que mudou depois da entrega; a edição à mão pode virar a versão atual
    r.get('/api/offices/:officeId/demands/:id/mesa', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM demands WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Demanda não encontrada' });
      return deskInfo(id);
    });
    pipelineAction('adotar', (id, req) => adoptFiles(id, (req.body as any).files, `user:${req.user.id}`), z.object({ files: z.array(z.string().min(1)).min(1).max(60) }));

    // envio do trabalho aprovado para o Drive: as peças com as subpastas sugeridas, as pastas de lá e o envio em si
    r.get('/api/offices/:officeId/demands/:id/drive', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM demands WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Demanda não encontrada' });
      return driveDraft(id);
    });
    r.get('/api/offices/:officeId/drive/pastas', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const root = one<Office>('SELECT * FROM offices WHERE id = ?', (req.params as any).officeId)!.driveRoot;
      const dirs = root && existsSync(root) ? driveDirs(root, String((req.query as any).rel ?? '')) : null;
      return dirs ?? reply.code(400).send({ error: 'Pasta fora do Drive' });
    });
    r.post('/api/offices/:officeId/demands/:id/drive', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM demands WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Demanda não encontrada' });
      const b = body(z.object({ folder: z.string().trim().min(1).max(400), items: z.array(z.object({ file: z.string().min(1), sub: z.string().max(300) })).min(1).max(80) }), req, reply);
      if (!b) return;
      const res = await sendDemandToDrive(id, b, `user:${req.user.id}`);
      return typeof res === 'string' ? reply.code(409).send({ error: res }) : res;
    });

    collection<CalendarEvent>('events', 'events', z.object({
      title: z.string().min(1), start: z.string(), end: z.string(),
      kind: z.enum(['reuniao', 'gravacao', 'entrega', 'publicacao', 'pessoal', 'outro']).default('reuniao'),
      clientId: z.string().nullable().optional(), demandId: z.string().nullable().optional(), room: z.string().nullable().optional(),
    }), 'start', 'events');

    collection<Transaction>('transactions', 'transactions', z.object({
      kind: z.enum(['receita', 'despesa']), category: z.string().min(1), description: z.string().default(''),
      amount: z.number().positive(), date: z.string(), paid: z.boolean().default(false), clientId: z.string().nullable().optional(),
    }), 'date DESC', 'transactions');

    // cronômetro da demanda
    r.post('/api/offices/:officeId/demands/:id/timer', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      const d = one<Demand>('SELECT * FROM demands WHERE id = ? AND office_id = ?', id, officeId);
      if (!d) return reply.code(404).send({ error: 'Demanda não encontrada' });
      if (d.timerStartedAt) {
        const add = Math.round((Date.now() - Date.parse(d.timerStartedAt)) / 1000);
        update('demands', id, { trackedSeconds: d.trackedSeconds + add, timerStartedAt: null, updatedAt: now() });
      } else {
        update('demands', id, { timerStartedAt: now(), updatedAt: now() });
      }
      invalidate(officeId, 'demands');
      return one<Demand>('SELECT * FROM demands WHERE id = ?', id);
    });

    // ---------------- métricas e financeiro (o "contador") ----------------
    r.get('/api/offices/:officeId/metrics', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as any;
      const month = new Date().toISOString().slice(0, 7);
      const today = new Date().toISOString().slice(0, 10);
      const sum = (sql: string, ...p: string[]) => (db.prepare(sql).get(officeId, ...p) as { v: number | null }).v ?? 0;
      const byStatus = Object.fromEntries(DEMAND_COLUMNS.map((s) => [s, 0]));
      for (const row of db.prepare('SELECT status, COUNT(*) AS n FROM demands WHERE office_id = ? GROUP BY status').all(officeId) as any[]) byStatus[row.status] = row.n;
      const receita = sum("SELECT SUM(amount) v FROM transactions WHERE office_id = ? AND kind = 'receita' AND substr(date,1,7) = ?", month);
      const despesa = sum("SELECT SUM(amount) v FROM transactions WHERE office_id = ? AND kind = 'despesa' AND substr(date,1,7) = ?", month);
      const money = seesFinance(officeId, req.user.id);
      const metrics = {
        month,
        demandsByStatus: byStatus,
        overdue: sum("SELECT COUNT(*) v FROM tasks WHERE office_id = ? AND archived_at IS NULL AND status != 'entregue' AND due_date IS NOT NULL AND due_date < ?", today),
        deliveredThisMonth: sum("SELECT COUNT(*) v FROM demands WHERE office_id = ? AND status = 'entregue' AND substr(updated_at,1,7) = ?", month),
        mrr: sum("SELECT SUM(monthly_fee) v FROM clients WHERE office_id = ? AND status = 'ativo'"),
        activeClients: sum("SELECT COUNT(*) v FROM clients WHERE office_id = ? AND status = 'ativo'"),
        revenueMonth: receita,
        expenseMonth: despesa,
        profitMonth: receita - despesa,
        receivablePending: sum("SELECT SUM(amount) v FROM transactions WHERE office_id = ? AND kind = 'receita' AND paid = 0"),
        aiCostMonth: sum("SELECT SUM(cost_usd) v FROM jobs WHERE office_id = ? AND substr(created_at,1,7) = ?", month),
        hoursByClient: db.prepare(
          `SELECT COALESCE(c.name, 'Sem cliente') AS client, ROUND(SUM(d.tracked_seconds) / 3600.0, 1) AS hours
           FROM demands d LEFT JOIN clients c ON c.id = d.client_id WHERE d.office_id = ? GROUP BY client ORDER BY hours DESC`,
        ).all(officeId),
        cashflow: db.prepare(
          `SELECT substr(date,1,7) AS month,
                  SUM(CASE WHEN kind='receita' THEN amount ELSE 0 END) AS receita,
                  SUM(CASE WHEN kind='despesa' THEN amount ELSE 0 END) AS despesa
           FROM transactions WHERE office_id = ? GROUP BY month ORDER BY month DESC LIMIT 6`,
        ).all(officeId),
      };
      if (money) return metrics;
      const { mrr, revenueMonth, expenseMonth, profitMonth, receivablePending, aiCostMonth, cashflow, ...rest } = metrics;
      return { ...rest, mrr: 0, revenueMonth: 0, expenseMonth: 0, profitMonth: 0, receivablePending: 0, aiCostMonth: 0, cashflow: [] };
    });

    r.get('/api/offices/:officeId/activity', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const officeId = (req.params as any).officeId;
      const hide = seesFinance(officeId, req.user.id) ? '' : " AND action NOT LIKE '% transactions'";
      return db.prepare(`SELECT * FROM activity WHERE office_id = ?${hide} ORDER BY id DESC LIMIT 60`).all(officeId);
    });

    // ---------------- funcionários de IA ----------------
    const seatSchema = z.object({ x: z.number().min(-200).max(200), z: z.number().min(-200).max(200) });
    // pedidos de ajudante: os que esperam e os decididos nos últimos 7 dias; qualquer pessoa da equipe decide
    r.get('/api/offices/:officeId/helpers', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
      return all<HelperRequest>("SELECT * FROM helper_requests WHERE office_id = ? AND (status = 'pendente' OR created_at > ?) ORDER BY created_at DESC", (req.params as any).officeId, since);
    });
    r.post('/api/offices/:officeId/helpers/:id', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ approve: z.boolean() }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      try { return { helper: decideHelper(officeId, id, b.approve, `user:${req.user.id}`) }; } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });

    // funcionários de IA: os ativos e os arquivados dos últimos 90 dias (histórico da equipe de cada cliente)
    // anexos do chat: arquivo arrastado ou colado. Caminho que existe neste PC (e é do dono) vai como texto; o resto sobe
    r.post('/api/offices/:officeId/anexos/caminhos', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { paths } = z.object({ paths: z.array(z.string().max(1000)).max(200) }).parse(req.body);
      return { local: localPaths((req.params as any).officeId, `user:${req.user.id}`, paths) };
    });
    r.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));
    // microfone do chat: o áudio gravado vira texto no próprio computador (whisper.cpp), e o texto volta para a caixa
    r.post('/api/offices/:officeId/transcrever', { bodyLimit: 30 * 1024 * 1024 }, async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const chunks: Buffer[] = [];
      for await (const c of req.body as Readable) chunks.push(Buffer.from(c));
      const audio = Buffer.concat(chunks);
      if (audio.length < 1000) return reply.code(400).send({ error: 'Áudio vazio: segure um pouco mais antes de parar.' });
      const dir = mkdtempSync(path.join(tmpdir(), 'office-voz-'));
      const file = path.join(dir, 'fala.webm');
      try {
        writeFileSync(file, audio);
        const words = await transcribe(file, { language: 'pt' });
        return { texto: words.map((w) => w.text).join(' ').replace(/\s+([,.!?;:])/g, '$1').replace(/\s+/g, ' ').trim() };
      } catch (e) {
        return reply.code(500).send({ error: (e as Error).message });
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    r.post('/api/offices/:officeId/anexos', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const name = String((req.query as any).nome ?? '').slice(0, 300);
      try {
        const sessao = (req.query as { sessao?: string }).sessao;
        if (sessao && !one("SELECT id FROM workers WHERE id = ? AND office_id = ? AND provider = 'codex' AND archived_at IS NULL", sessao, (req.params as any).officeId)) return reply.code(404).send({ error: 'Sessão GPT indisponível.' });
        return await saveAttachment(req.body as Readable, name, sessao);
      } catch (e) { return reply.code(413).send({ error: (e as Error).message }); }
    });
    r.get('/api/offices/:officeId/workers', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
      return all<Worker>(
        `SELECT w.*, (SELECT MAX(j.updated_at) FROM jobs j WHERE j.worker_id = w.id) AS last_job_at,
           (SELECT j.created_by FROM jobs j WHERE j.worker_id = w.id AND j.created_by LIKE 'user:%' ORDER BY j.created_at DESC LIMIT 1) AS owner_by
         FROM workers w WHERE w.office_id = ? AND (w.archived_at IS NULL OR w.archived_at > ?) ORDER BY w.created_at`,
        (req.params as any).officeId, since);
    });
    // virar agora: o titular escreve a passagem de bastão e outro funcionário assume
    r.post('/api/offices/:officeId/clients/:id/virada', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM clients WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Cliente não encontrado' });
      const e = startTurnover(officeId, id, `user:${req.user.id}`, now().slice(0, 7));
      return e ? reply.code(409).send({ error: e }) : { ok: true };
    });
    // nome do funcionário de um cliente (titular ou ajudante): a IA passa a se apresentar com ele
    r.patch('/api/offices/:officeId/workers/:id', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ name: z.string().trim().min(2).max(30).optional(), title: z.string().trim().max(60).nullable().optional() }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      const w = one<Worker>('SELECT * FROM workers WHERE id = ? AND office_id = ?', id, officeId);
      if (!w) return reply.code(404).send({ error: 'Funcionário não encontrado' });
      // nome da sessão (a demanda): livre, pode repetir entre clientes
      if (b.title !== undefined) {
        update('workers', id, { title: b.title || null });
        invalidate(officeId, 'workers');
        if (!b.name) return { ok: true };
      }
      const name = b.name;
      if (!name) return reply.code(400).send({ error: 'Nada para mudar.' });
      const twin = all<{ id: string; name: string }>('SELECT id, name FROM workers WHERE office_id = ? AND archived_at IS NULL AND id != ?', officeId, id)
        .find((x) => x.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'));
      if (twin) return reply.code(409).send({ error: `Já existe um funcionário chamado ${twin.name}.` });
      update('workers', id, { name: b.name });
      logActivity(officeId, `user:${req.user.id}`, 'renomeou o funcionário', `${w.name} → ${b.name}`);
      invalidate(officeId, 'workers');
      return { ok: true };
    });
    r.post('/api/offices/:officeId/workers/:id/arquivar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      const w = one<Worker>('SELECT * FROM workers WHERE id = ? AND office_id = ?', id, officeId);
      if (!w) return reply.code(404).send({ error: 'Funcionário não encontrado' });
      // sessão com conversa: antes de sair da lista, grava a memória do cliente e o resumo (as outras sessões só sabem
      // o que fica em arquivo); sem conversa, sai na hora. As outras sessões do cliente continuam como estão
      const r = closeSession(officeId, id, `user:${req.user.id}`);
      if (r.error) return reply.code(409).send({ error: r.error });
      return { ok: true, closing: !!r.closing };
    });

    r.get('/api/offices/:officeId/agents', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return all<AgentProfile>('SELECT * FROM agents WHERE office_id = ? ORDER BY name', (req.params as any).officeId);
    });

    r.patch('/api/offices/:officeId/agents/:id', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const b = body(z.object({ name: z.string().optional(), role: z.string().optional(), persona: z.string().optional(), color: z.string().optional(), allowedTools: z.array(z.string()).optional(), skills: z.array(z.string()).optional(), mcp: z.array(z.string().regex(/^!?[a-z0-9-]+$/)).optional(), live: z.array(z.string().regex(/^[a-z0-9-]+$/)).optional(), look: lookSchema.nullable().optional(), room: z.string().min(1).max(40).optional(), seat: seatSchema.nullable().optional() }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM agents WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Funcionário não encontrado' });
      if (b.room && !validRoom(officeId, b.room)) return reply.code(400).send({ error: 'Essa sala não existe.' });
      update('agents', id, b);
      invalidate(officeId, 'agents');
      return { ok: true };
    });

    // funcionário novo: herda permissões, skills e jeito de trabalhar de um dos modelos
    r.post('/api/offices/:officeId/agents', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId } = req.params as any;
      const b = body(z.object({
        base: z.string().min(1), name: z.string().trim().min(2).max(40), role: z.string().trim().max(80).default(''), room: z.string().min(1).max(40), seat: seatSchema.nullable().default(null),
        color: hexColor.default('#7c5cff'), look: lookSchema.nullable().default(null),
      }), req, reply);
      if (!b) return;
      const t = loadTemplates().find((x) => x.slug === b.base);
      if (!t) return reply.code(400).send({ error: 'Esse modelo de funcionário não existe.' });
      if (!validRoom(officeId, b.room)) return reply.code(400).send({ error: 'Essa sala não existe.' });
      const agent = {
        id: uid(), officeId, slug: `${t.slug}-${randomBytes(3).toString('hex')}`, base: t.slug, name: b.name, role: b.role || t.role, room: b.room, seat: b.seat, color: b.color, look: b.look,
        skills: t.skills, tools: t.tools, persona: t.persona.replaceAll(t.name, b.name), allowedTools: t.allowedTools, mcp: t.mcp, live: [], status: 'livre',
      };
      insert('agents', agent as never);
      logActivity(officeId, `user:${req.user.id}`, 'contratou', `${agent.name} (${agent.role})`);
      invalidate(officeId, 'agents');
      return agent;
    });

    r.delete('/api/offices/:officeId/agents/:id', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const { officeId, id } = req.params as any;
      const a = one<AgentProfile>('SELECT * FROM agents WHERE id = ? AND office_id = ?', id, officeId);
      if (!a) return { ok: true };
      if (!a.base) return reply.code(409).send({ error: 'Os funcionários originais não saem: a esteira conta com eles. Dá para mudar o nome e a aparência.' });
      if (one("SELECT id FROM jobs WHERE agent_id = ? AND status IN ('fila','rodando','aguardando')", id)) return reply.code(409).send({ error: `${a.name} está com uma tarefa em andamento.` });
      db.prepare('DELETE FROM agents WHERE id = ?').run(id);
      logActivity(officeId, `user:${req.user.id}`, 'desligou', a.name);
      invalidate(officeId, 'agents');
      return { ok: true };
    });

    // ---------------- ferramentas criativas (MCP) ----------------
    r.get('/api/offices/:officeId/tools', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return listTools();
    });

    // baixa o release oficial e confere o SHA256; só o dono do escritório instala programas nesta máquina
    // API do Google Drive: o dono cola a credencial OAuth dele e conecta a conta da agência
    r.get('/api/offices/:officeId/google-drive', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      return { ...driveApiStatus(), retorno: redirectUri() };
    });
    r.put('/api/offices/:officeId/google-drive', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      const b = body(z.object({ clientId: z.string().max(300), clientSecret: z.string().max(300) }), req, reply);
      if (!b) return;
      try { setDriveApiClient(b.clientId, b.clientSecret); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
      logActivity((req.params as any).officeId, `user:${req.user.id}`, 'configurou a API do Drive', '');
      return driveApiStatus();
    });
    r.post('/api/offices/:officeId/google-drive/conectar', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      try { return { url: driveLoginUrl() }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    });
    r.post('/api/offices/:officeId/google-drive/desconectar', async (req, reply) => {
      if (!requireOwner(req, reply)) return;
      disconnectDriveApi();
      return driveApiStatus();
    });

    r.post('/api/offices/:officeId/tools/:id/install', async (req, reply) => {
      const { officeId, id } = req.params as any;
      if (membership(officeId, req.user.id)?.role !== 'dono') return reply.code(403).send({ error: 'Só o dono do escritório instala ferramentas.' });
      try {
        const tool = await installTool(id);
        logActivity(officeId, `user:${req.user.id}`, 'instalou', `${tool.name} ${tool.version ?? ''}`.trim());
        return tool;
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

    // ---------------- apps ao vivo ----------------
    r.get('/api/offices/:officeId/live', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return listLive((req.params as any).officeId);
    });

    // último print da janela; `?big=1` acelera os prints enquanto alguém assiste em tela grande
    r.get('/api/offices/:officeId/live/:id/frame', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (getLive(id)?.officeId !== officeId) return reply.code(404).send({ error: 'App fechado' });
      const f = watchFrame(id, (req.query as any).big === '1');
      if (!f) return reply.code(204).send();
      reply.headers({ 'Content-Type': 'image/png', 'Content-Length': f.size, 'Cache-Control': 'no-store' });
      return reply.send(createReadStream(f.file));
    });

    r.post('/api/offices/:officeId/live/:id/focus', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (getLive(id)?.officeId !== officeId) return reply.code(404).send({ error: 'Esse app já foi fechado.' });
      try {
        await focusLive(id);
        return { ok: true };
      } catch (e) {
        return reply.code(409).send({ error: (e as Error).message });
      }
    });

    r.post('/api/offices/:officeId/live/:id/close', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      const s = getLive(id);
      if (!s || s.officeId !== officeId) return { ok: true };
      if (s.status === 'ativa') return reply.code(409).send({ error: 'O funcionário ainda está usando este app. Cancele a tarefa ou espere ele parar.' });
      await closeLive(id);
      logActivity(officeId, `user:${req.user.id}`, 'fechou', s.toolName);
      return { ok: true };
    });

    r.get('/api/offices/:officeId/jobs', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return all<AgentJob>('SELECT * FROM jobs WHERE office_id = ? ORDER BY created_at DESC LIMIT 100', (req.params as any).officeId);
    });

    r.get('/api/offices/:officeId/jobs/:id/messages', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM jobs WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Tarefa não encontrada' });
      return all<JobMessage>('SELECT * FROM job_messages WHERE job_id = ? ORDER BY created_at, rowid', id);
    });

    r.post('/api/offices/:officeId/jobs', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ agentId: z.string(), prompt: z.string().min(1), demandId: z.string().nullable().optional(), clientId: z.string().nullable().optional() }), req, reply);
      if (!b) return;
      const { officeId } = req.params as any;
      const agent = one<AgentProfile>('SELECT * FROM agents WHERE id = ? AND office_id = ?', b.agentId, officeId);
      if (!agent) return reply.code(404).send({ error: 'Funcionário não encontrado' });
      let prompt = b.prompt;
      if (b.demandId) {
        const d = one<Demand>('SELECT * FROM demands WHERE id = ? AND office_id = ?', b.demandId, officeId);
        const c = d?.clientId ? one<Client>('SELECT * FROM clients WHERE id = ?', d.clientId) : undefined;
        if (d) {
          prompt = `## Demanda: ${d.title}\nCliente: ${c?.name ?? '—'}${c?.folder ? ` (pasta: ${c.folder})` : ''}\nTipo: ${d.kind} · Prioridade: ${d.priority} · Prazo: ${d.dueDate ?? '—'}\n\n${d.description}\n\n## Pedido\n${b.prompt}`;
          update('demands', d.id, { status: 'em_producao', assignee: `agent:${agent.id}`, updatedAt: now() });
          invalidate(officeId, 'demands');
        }
      }
      if (agent.slug === 'gerente') {
        // o gerente recebe o retrato do escritório para trabalhar com números reais
        const snapshot = {
          clientes: all(`SELECT id, name, ${seesFinance(officeId, req.user.id) ? 'monthly_fee, ' : ''}status FROM clients WHERE office_id = ?`, officeId),
          demandas: all('SELECT id, title, client_id, kind, status, priority, assignee, due_date, tracked_seconds FROM demands WHERE office_id = ?', officeId),
          financeiro_90d: !seesFinance(officeId, req.user.id) ? 'sem acesso' : all("SELECT kind, category, amount, date, paid, client_id FROM transactions WHERE office_id = ? AND date >= date('now','-90 day')", officeId),
          funcionarios: all('SELECT id, name, role, status FROM agents WHERE office_id = ?', officeId),
          agenda_14d: all("SELECT title, start, kind FROM events WHERE office_id = ? AND start BETWEEN date('now') AND date('now','+14 day')", officeId),
        };
        prompt += `\n\n## Dados do escritório (JSON)\n\`\`\`json\n${JSON.stringify(snapshot)}\n\`\`\``;
      }
      const demand = b.demandId ? one<Demand>('SELECT client_id FROM demands WHERE id = ? AND office_id = ?', b.demandId, officeId) : undefined;
      // com cliente ou projeto, a tarefa entra na conversa dele (a do titular)
      const clientId = demand?.clientId ?? b.clientId ?? null;
      const client = clientId ? one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', clientId, officeId) : undefined;
      return enqueueJob({ officeId, agentId: agent.id, demandId: b.demandId ?? null, clientId: b.clientId && client ? client.id : null, prompt, createdBy: req.user.id, cwd: jobCwd(one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!, client) });
    });

    r.post('/api/offices/:officeId/jobs/:id/reply', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ text: z.string().min(1), marks: z.array(mark).max(20).optional() }), req, reply);
      if (!b) return;
      if (!one('SELECT id FROM jobs WHERE id = ? AND office_id = ?', (req.params as any).id, (req.params as any).officeId)) return reply.code(404).send({ error: 'Tarefa não encontrada' });
      try {
        const job = one<AgentJob>('SELECT demand_id FROM jobs WHERE id = ?', (req.params as any).id);
        const demand = job?.demandId ? one<Demand>('SELECT * FROM demands WHERE id = ?', job.demandId) : undefined;
        const manual = demand ? manualEdits(demand) : [];
        if (demand?.clientId) grantDirs(demand.officeId, demand.clientId, `user:${req.user.id}`, b.text);
        replyToJob((req.params as any).id, [b.text, marksText(b.marks ?? []), manual.length ? `O diretor de arte editou estes arquivos à mão; trabalhe em cima deles:\n${manual.map((f) => `- ${f}`).join('\n')}` : ''].filter(Boolean).join('\n\n'), b.text, `user:${req.user.id}`);
        return { ok: true };
      } catch (e) {
        return reply.code(409).send({ error: (e as Error).message });
      }
    });

    // limite da assinatura do Claude (semana e janela de 5 h), como o Claude Code informou na última rodada
    r.get('/api/offices/:officeId/limite', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return latestUsage() ?? {};
    });

    // daily report: o que a equipe fez com os funcionários no dia (Office e terminal desta máquina)
    r.post('/api/offices/:officeId/daily', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req, reply);
      if (!b) return;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', (req.params as any).officeId)!;
      try { return await startDaily(office, b.dia ?? localDay(), `user:${req.user.id}`); }
      catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });

    // prévia ao vivo do estúdio: o que a tarefa gerou ou abriu, do mais novo para o mais velho
    r.get('/api/offices/:officeId/jobs/:id/previas', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM jobs WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Tarefa não encontrada' });
      return previewsOf(id);
    });
    r.get('/api/offices/:officeId/jobs/:id/previas/arquivo', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM jobs WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Tarefa não encontrada' });
      const file = previewFileOf(id, String((req.query as any).path ?? ''));
      if (!file) return reply.code(404).send({ error: 'Arquivo não encontrado' });
      return sendMedia(req, reply, file);
    });
    // tarefas com vídeo novo: o Estúdio mostra como "editando agora", mesmo fora da etapa de vídeo
    r.get('/api/offices/:officeId/previas-video', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const officeId = (req.params as any).officeId;
      return videoJobs().filter((v) => one('SELECT id FROM jobs WHERE id = ? AND office_id = ?', v.jobId, officeId)).slice(0, 12);
    });
    // ao vivo: o passo atual do funcionário e os comandos em segundo plano do escritório
    r.get('/api/offices/:officeId/jobs/:id/ao-vivo', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      if (!one('SELECT id FROM jobs WHERE id = ? AND office_id = ?', id, officeId)) return reply.code(404).send({ error: 'Tarefa não encontrada' });
      return jobLiveOf(id);
    });
    r.get('/api/offices/:officeId/segundo-plano', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return backgroundOf((req.params as any).officeId).map((t) => ({ ...t, tail: t.tail.slice(-12) }));
    });
    r.post('/api/offices/:officeId/segundo-plano/:id/parar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      const t = backgroundTask(id);
      if (!t || !one('SELECT id FROM jobs WHERE id = ? AND office_id = ?', t.jobId, officeId)) return reply.code(404).send({ error: 'Comando não encontrado' });
      if (!stopBackground(id)) return reply.code(409).send({ error: 'Esse comando já terminou.' });
      logActivity(officeId, `user:${req.user.id}`, 'parou comando em segundo plano', t.title);
      return { ok: true };
    });
    // comentário de quem assiste: entra no próximo passo do funcionário, sem parar o que ele está fazendo
    r.post('/api/offices/:officeId/jobs/:id/comentar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ text: z.string().min(1).max(4000) }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      const job = one<AgentJob>('SELECT * FROM jobs WHERE id = ? AND office_id = ?', id, officeId);
      if (!job) return reply.code(404).send({ error: 'Tarefa não encontrada' });
      try {
        if (job.status === 'aguardando') replyToJob(id, b.text, b.text, `user:${req.user.id}`);
        else if (['rodando', 'fila'].includes(job.status)) followUpJob(id, b.text, b.text, `user:${req.user.id}`);
        else return reply.code(409).send({ error: 'Essa tarefa já terminou. Fale pela conversa do cliente.' });
        return { ok: true };
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });

    // arquivar no painel do funcionário: a tarefa sai da lista (nada é apagado); em andamento ou esperando você, não
    r.post('/api/offices/:officeId/jobs/:id/arquivar', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ archived: z.boolean() }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      const job = one<AgentJob>('SELECT * FROM jobs WHERE id = ? AND office_id = ?', id, officeId);
      if (!job) return reply.code(404).send({ error: 'Tarefa não encontrada' });
      if (b.archived && ['fila', 'rodando', 'aguardando'].includes(job.status)) return reply.code(409).send({ error: 'Esta tarefa ainda está em andamento. Pare ou encerre antes de arquivar.' });
      update('jobs', id, { archivedAt: b.archived ? now() : null });
      invalidate(officeId, 'jobs');
      return { ok: true };
    });
    r.post('/api/offices/:officeId/agents/:id/arquivar-concluidas', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      const res = db.prepare("UPDATE jobs SET archived_at = ? WHERE office_id = ? AND agent_id = ? AND archived_at IS NULL AND status IN ('concluido','cancelado','erro')").run(now(), officeId, id);
      invalidate(officeId, 'jobs');
      return { archived: Number(res.changes) };
    });

    r.post('/api/offices/:officeId/jobs/:id/cancel', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      if (!one('SELECT id FROM jobs WHERE id = ? AND office_id = ?', (req.params as any).id, (req.params as any).officeId)) return reply.code(404).send({ error: 'Tarefa não encontrada' });
      cancelJob((req.params as any).id);
      return { ok: true };
    });

    // ---------------- engine de vídeo ----------------
    r.get('/api/offices/:officeId/timelines', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return all('SELECT id, name, demand_id, base_dir, output, render_status, updated_at FROM timelines WHERE office_id = ? ORDER BY updated_at DESC', (req.params as any).officeId);
    });

    r.get('/api/offices/:officeId/timelines/:id', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      return one('SELECT * FROM timelines WHERE id = ? AND office_id = ?', (req.params as any).id, (req.params as any).officeId) ?? reply.code(404).send({ error: 'Timeline não encontrada' });
    });

    r.post('/api/offices/:officeId/timelines', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ name: z.string().min(1), baseDir: z.string(), json: z.any(), demandId: z.string().nullable().optional() }), req, reply);
      if (!b) return;
      const { officeId } = req.params as any;
      const row = { id: uid(), officeId, name: b.name, baseDir: b.baseDir, json: b.json ?? { video: [] }, demandId: b.demandId ?? null, updatedAt: now() };
      insert('timelines', row);
      invalidate(officeId, 'timelines');
      return row;
    });

    r.put('/api/offices/:officeId/timelines/:id', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ name: z.string().optional(), json: z.any(), baseDir: z.string().optional() }), req, reply);
      if (!b) return;
      if (!one('SELECT id FROM timelines WHERE id = ? AND office_id = ?', (req.params as any).id, (req.params as any).officeId)) return reply.code(404).send({ error: 'Timeline não encontrada' });
      update('timelines', (req.params as any).id, { ...b, updatedAt: now() });
      invalidate((req.params as any).officeId, 'timelines');
      return { ok: true };
    });

    // importa um timeline.json escrito por um funcionário de IA (ou pelo editor) para editar na UI
    r.post('/api/offices/:officeId/timelines/import', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ path: z.string() }), req, reply);
      if (!b) return;
      const { officeId } = req.params as any;
      if (!inside(officeId, b.path) || !existsSync(b.path)) return reply.code(404).send({ error: 'Arquivo não encontrado nas pastas do escritório' });
      let json: any;
      try { json = JSON.parse(readFileSync(b.path, 'utf8')); } catch { return reply.code(400).send({ error: 'JSON inválido' }); }
      const row = { id: uid(), officeId, name: json.name ?? path.basename(b.path, '.json'), baseDir: path.dirname(b.path), json, demandId: null, updatedAt: now() };
      insert('timelines', row);
      invalidate(officeId, 'timelines');
      return row;
    });

    r.get('/api/offices/:officeId/probe', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const file = path.resolve((req.query as any).path ?? '');
      if (!inside((req.params as any).officeId, file)) return reply.code(403).send({ error: 'Fora das pastas do escritório' });
      try { return await probe(file); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    });

    r.post('/api/offices/:officeId/timelines/:id/render', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      try {
        return renderTimeline(officeId, id);
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

    r.post('/api/offices/:officeId/timelines/:id/preview', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      try {
        return previewTimeline(officeId, id);
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

    r.get('/api/offices/:officeId/timelines/:id/preview', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId, id } = req.params as any;
      const file = previewFile(id);
      if (!one('SELECT id FROM timelines WHERE id = ? AND office_id = ?', id, officeId) || !existsSync(file)) return reply.code(404).send({ error: 'Sem prévia' });
      return sendMedia(req, reply, file);
    });

    // legendas com o Whisper: em CPU leva por volta de duas vezes a duração da fala
    r.post('/api/offices/:officeId/timelines/:id/captions', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const { officeId, id } = req.params as any;
      try {
        return await captionRow(officeId, id);
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

    r.post('/api/offices/:officeId/timelines/:id/export', async (req, reply) => {
      if (!requireWorker(req, reply)) return;
      const b = body(z.object({ format: z.enum(EXPORT_FORMATS) }), req, reply);
      if (!b) return;
      const { officeId, id } = req.params as any;
      try {
        return await exportRow(officeId, id, b.format);
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

    // ---------------- arquivos (só dentro das pastas do escritório) ----------------
    const allowedRoots = (officeId: string) => {
      const o = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      return [o.rootPath, ...(o.driveRoot ? [o.driveRoot] : []), ...o.extraDirs].map((p) => path.resolve(p).toLowerCase());
    };
    const inside = (officeId: string, p: string) => {
      const abs = path.resolve(p).toLowerCase();
      return allowedRoots(officeId).some((root) => abs === root || abs.startsWith(root + path.sep));
    };

    r.get('/api/offices/:officeId/fs', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const { officeId } = req.params as any;
      const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
      const dir = path.resolve((req.query as any).path || office.rootPath);
      if (!inside(officeId, dir)) return reply.code(403).send({ error: 'Fora das pastas do escritório' });
      const entries = readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.name.startsWith('.'))
        .map((e) => ({ name: e.name, dir: e.isDirectory(), path: path.join(dir, e.name) }))
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
      return { path: dir, parent: inside(officeId, path.dirname(dir)) ? path.dirname(dir) : null, roots: [office.rootPath, ...office.extraDirs], entries };
    });

    r.get('/api/offices/:officeId/media', async (req, reply) => {
      if (!requireMember(req, reply)) return;
      const file = path.resolve((req.query as any).path ?? '');
      if (!inside((req.params as any).officeId, file) || !existsSync(file)) return reply.code(404).send({ error: 'Arquivo não encontrado' });
      if (RAW.test(file)) {
        const prev = await rawPreview(file);
        if (!prev) return reply.code(415).send({ error: 'Este RAW não traz prévia para mostrar.' });
        reply.header('Cache-Control', 'private, max-age=86400');
        return sendMedia(req, reply, prev);
      }
      if (HEIC.test(file)) {
        const jpg = await heicJpeg(file);
        if (!jpg) return reply.code(415).send({ error: 'Não consegui abrir esta foto HEIC.' });
        reply.header('Cache-Control', 'private, max-age=86400');
        return sendMedia(req, reply, jpg);
      }
      return sendMedia(req, reply, file);
    });
  });
}

/** Envia um arquivo de mídia com suporte a Range, para o <video> conseguir pular no tempo. */
export function sendMedia(req: FastifyRequest, reply: FastifyReply, file: string) {
  const size = statSync(file).size;
  const ext = path.extname(file).toLowerCase();
  const text = 'text/plain; charset=utf-8';
  // SVG e HTML ficam de fora (abririam scripts na origem do Office); o resto que não está aqui vai como download
  const type = ({
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.aac': 'audio/aac', '.flac': 'audio/flac',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
    '.pdf': 'application/pdf', '.md': text, '.txt': text, '.csv': text, '.json': text,
  } as Record<string, string>)[ext] ?? 'application/octet-stream';
  reply.header('X-Content-Type-Options', 'nosniff');
  if (type === 'application/octet-stream') reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`);
  // suporte a Range para o <video> conseguir pular no tempo
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    reply.code(206).headers({ 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': type });
    return reply.send(createReadStream(file, { start, end }));
  }
  reply.headers({ 'Content-Length': size, 'Content-Type': type, 'Accept-Ranges': 'bytes' });
  return reply.send(createReadStream(file));
}
