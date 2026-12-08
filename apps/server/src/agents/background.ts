import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { uid, type AgentJob, type BgTask } from '@office/shared';
import { config } from '../config.ts';
import { now, logActivity } from '../db.ts';
import { broadcast } from '../realtime.ts';
import { blockedCommand } from './permissions.ts';
import { addPreviews, mediaInDirs, mediaPaths } from './previews.ts';

/**
 * Comandos longos (render, transcrição de lote, fila de bases) rodam no Office, fora da sessão do funcionário.
 *
 * Antes eles iam para o segundo plano do próprio Claude Code: a sessão respondia, mas o processo ficava aberto esperando o
 * render, e as mensagens da pessoa esperavam junto (07/12/2026: 2h47 sem resposta; o render morria quando a conversa era
 * trocada). Aqui o funcionário responde na hora, a conversa mostra o progresso, e quando o comando termina o resultado
 * chega na conversa dele como uma novidade, acordando-o para seguir.
 */

/** O que o Office precisa da esteira, injetado por quem liga o módulo (evita importação circular com o runtime). */
export interface BgHooks {
  takeRender: (job: AgentJob) => boolean;
  releaseRender: (jobId: string) => void;
  deliver: (jobId: string, text: string, display: string) => void;
}
let hooks: BgHooks | null = null;
export const wireBackground = (h: BgHooks) => { hooks = h; };

const RENDER_RE = /\b(ffmpeg|whisper|faster[-_]whisper|remotion|hyperframes|video-engine|render\w*|editar[-_ ]?video|story[-_ ]?(reuniao|broll)|cine|fila)\b/i;
const MAX_TAIL = 40;
const KEEP_MS = 24 * 3_600_000;

interface Entry { task: BgTask; officeId: string; child: ChildProcess | null; render: boolean; lastSent: number; timer?: NodeJS.Timeout; job: AgentJob }
const tasks = new Map<string, Entry>();

/** Lê o progresso de uma linha de saída: percentual, "N/M", "N de M", "frame=N" do ffmpeg com o total conhecido. */
export function readProgress(line: string): { progress: number | null; text: string } | null {
  const pct = line.match(/(\d{1,3}(?:[.,]\d+)?)\s?%/);
  if (pct) {
    const v = Number(pct[1].replace(',', '.'));
    if (v >= 0 && v <= 100) return { progress: v / 100, text: line.trim().slice(-80) };
  }
  const frac = line.match(/\b(\d+)\s*(?:\/|de|of)\s*(\d+)\b/i);
  if (frac) {
    const [a, b] = [Number(frac[1]), Number(frac[2])];
    if (b > 0 && a <= b) return { progress: a / b, text: line.trim().slice(-80) };
  }
  if (/\bframe=\s*\d+|\b\d+\s+quadros\b|time=\d+:\d+/i.test(line)) return { progress: null, text: line.trim().slice(-80) };
  return null;
}

/** Bash do Git no Windows (o mesmo que o Claude Code usa), para o comando valer igual ao que ele rodaria. */
function shell(command: string): [string, string[]] {
  if (process.platform !== 'win32') return ['/bin/bash', ['-c', command]];
  const bash = [process.env.CLAUDE_CODE_GIT_BASH_PATH, 'C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'].find((p) => p && existsSync(p));
  return bash ? [bash, ['-c', command]] : ['cmd.exe', ['/d', '/s', '/c', command]];
}

function send(e: Entry, force = false) {
  const t = Date.now();
  if (!force && t - e.lastSent < 1500) {
    if (!e.timer) e.timer = setTimeout(() => { e.timer = undefined; send(e, true); }, 1500);
    return;
  }
  if (e.timer) { clearTimeout(e.timer); e.timer = undefined; }
  e.lastSent = t;
  broadcast(e.officeId, { t: 'bgTask', task: { ...e.task, tail: e.task.tail.slice(-12) } });
}

const minutes = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

function launch(e: Entry) {
  if (!hooks) throw new Error('Segundo plano sem ligação com a esteira.');
  if (e.render && !hooks.takeRender(e.job)) {
    // outro cliente está renderizando: espera a vez sem segurar nada
    setTimeout(() => { if (e.task.status === 'esperando') launch(e); }, 3000).unref?.();
    return;
  }
  const [bin, args] = shell(e.task.command);
  const out = createWriteStream(e.task.log, { flags: 'a' });
  const child = spawn(bin, args, { cwd: e.task.cwd, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' } });
  e.child = child;
  e.task.status = 'rodando';
  e.task.startedAt = now();
  send(e, true);
  let partial = '';
  const onData = (d: Buffer) => {
    out.write(d);
    partial += d.toString('utf8');
    // \r: barras de progresso que reescrevem a mesma linha
    const lines = partial.split(/\r\n|\r|\n/);
    partial = lines.pop() ?? '';
    for (const l of lines) {
      if (!l.trim()) continue;
      const p = readProgress(l);
      if (p) { e.task.progressText = p.text; if (p.progress != null) e.task.progress = p.progress; }
      const last = e.task.tail.at(-1);
      // linha de progresso substitui a anterior, para o fim da saída não virar só porcentagem
      if (p && last && readProgress(last)) e.task.tail[e.task.tail.length - 1] = l.slice(0, 400);
      else e.task.tail.push(l.slice(0, 400));
      if (e.task.tail.length > MAX_TAIL) e.task.tail.splice(0, e.task.tail.length - MAX_TAIL);
    }
    send(e);
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);
  child.once('error', (err) => { e.task.tail.push(`Não consegui rodar: ${err.message}`); });
  child.on('close', (code) => {
    out.end();
    e.child = null;
    const stopped = e.task.status === 'parado';
    e.task.status = stopped ? 'parado' : code === 0 ? 'concluido' : 'erro';
    // depois de mudar a situação: enquanto ela é "rodando", a vez do render fica presa a esta tarefa
    if (e.render) hooks?.releaseRender(e.task.jobId);
    e.task.code = code;
    e.task.endedAt = now();
    if (e.task.status === 'concluido') e.task.progress = 1;
    send(e, true);
    // o que o render gerou entra na prévia: toca na conversa e aparece no Estúdio
    try {
      const since = Date.parse(e.task.startedAt) - 60_000;
      const said = [e.task.command, ...e.task.tail].join('\n');
      addPreviews(e.task.jobId, [...mediaPaths(said, e.task.cwd), ...mediaInDirs(said, e.task.cwd, since)], since);
    } catch { /* prévia é extra */ }
    const took = minutes(Date.now() - Date.parse(e.task.startedAt));
    const tail = e.task.tail.slice(-15).join('\n');
    const head = stopped ? `O comando em segundo plano "${e.task.title}" foi parado por uma pessoa depois de ${took}.`
      : code === 0 ? `O comando em segundo plano "${e.task.title}" terminou bem (${took}).`
        : `O comando em segundo plano "${e.task.title}" falhou (código ${code}, ${took}).`;
    const text = `${head}\nSaída completa: ${e.task.log}\nÚltimas linhas:\n${tail || '(sem saída)'}\n\n${stopped ? 'Não rode de novo sem a pessoa pedir.' : code === 0 ? 'Confira o resultado e siga com o trabalho.' : 'Veja o erro na saída, corrija e, se fizer sentido, rode de novo com segundo_plano_iniciar.'}`;
    const display = stopped ? `Parado: ${e.task.title} (${took}).` : code === 0 ? `Terminou em segundo plano: ${e.task.title} (${took}).` : `Falhou em segundo plano: ${e.task.title} (código ${code}, ${took}).`;
    if (!stopped) hooks?.deliver(e.task.jobId, text, display);
    logActivity(e.officeId, `job:${e.task.jobId}`, `segundo plano ${e.task.status}`, `${e.task.title} (${took})`.slice(0, 200));
  });
}

/** Começa um comando longo para a tarefa. Recusa o que o Bash do funcionário também não pode rodar. */
export function startBackground(job: AgentJob, q: { comando?: string; pasta?: string; titulo?: string }) {
  const command = String(q.comando ?? '').trim();
  if (!command) throw new Error('Mande `comando` com o comando completo.');
  if (command.length > 8000) throw new Error('Comando grande demais: ponha num script e rode o script.');
  const blocked = blockedCommand(command);
  if (blocked) throw new Error(`Esse comando usa "${blocked}", que é bloqueado aqui. Apagar, mover e enviar seguem pelas ferramentas do Office.`);
  const cwd = q.pasta && path.isAbsolute(q.pasta) ? q.pasta : job.cwd ?? '';
  if (!cwd || !existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error(`Pasta não encontrada: ${cwd || '(vazia)'}. Mande \`pasta\` com o caminho completo de uma pasta que existe.`);
  const mine = [...tasks.values()].filter((e) => e.task.jobId === job.id && ['esperando', 'rodando'].includes(e.task.status));
  if (mine.length >= 3) throw new Error('Já há 3 comandos em segundo plano nesta conversa. Espere um terminar (o aviso chega aqui) ou junte numa fila só.');
  const id = uid();
  const dir = path.join(config.dataDir, 'jobs', job.id, 'segundo-plano');
  mkdirSync(dir, { recursive: true });
  const task: BgTask = {
    id, jobId: job.id, title: String(q.titulo ?? '').trim().slice(0, 120) || command.slice(0, 80), command, cwd,
    log: path.join(dir, `${id}.log`), status: 'esperando', startedAt: now(), endedAt: null, code: null, progress: null, progressText: null, tail: [],
  };
  const e: Entry = { task, officeId: job.officeId, child: null, render: RENDER_RE.test(command), lastSent: 0, job };
  tasks.set(id, e);
  prune();
  logActivity(job.officeId, `job:${job.id}`, 'segundo plano', `${task.title}: ${command}`.slice(0, 200));
  launch(e);
  return task;
}

/** Para um comando (o processo e o que ele abriu). */
export function stopBackground(id: string, jobId?: string) {
  const e = tasks.get(id);
  if (!e || (jobId && e.task.jobId !== jobId)) return false;
  if (e.task.status === 'esperando') {
    e.task.status = 'parado';
    e.task.endedAt = now();
    send(e, true);
    return true;
  }
  if (e.task.status !== 'rodando' || !e.child) return false;
  e.task.status = 'parado';
  if (process.platform === 'win32' && e.child.pid) spawn('taskkill', ['/PID', String(e.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else e.child.kill();
  return true;
}

export const stopBackgroundOfJob = (jobId: string) => { for (const e of tasks.values()) if (e.task.jobId === jobId) stopBackground(e.task.id); };

export const backgroundOf = (officeId: string) => [...tasks.values()].filter((e) => e.officeId === officeId).map((e) => e.task);
export const backgroundOfJob = (jobId: string) => [...tasks.values()].filter((e) => e.task.jobId === jobId).map((e) => e.task);
export const backgroundTask = (id: string) => tasks.get(id)?.task;
/** Esta tarefa tem um render em segundo plano rodando (segura a vez do render mesmo depois que a parte dela acabou). */
export const rendersInBackground = (jobId: string) => [...tasks.values()].some((e) => e.task.jobId === jobId && e.render && e.task.status === 'rodando');

function prune() {
  const t = Date.now();
  for (const [id, e] of tasks) if (e.task.endedAt && t - Date.parse(e.task.endedAt) > KEEP_MS) tasks.delete(id);
}

/** Resumo para o funcionário (segundo_plano_ver). */
export function describeTask(t: BgTask) {
  const took = minutes((t.endedAt ? Date.parse(t.endedAt) : Date.now()) - Date.parse(t.startedAt));
  const pct = t.progress != null ? ` ${Math.round(t.progress * 100)}%` : '';
  return { id: t.id, titulo: t.title, situacao: t.status, tempo: took, progresso: `${pct.trim()}${t.progressText ? ` (${t.progressText})` : ''}`.trim() || null, codigo: t.code, saida: t.log, ultimas_linhas: t.tail.slice(-10) };
}
