import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import http from 'node:http';
import { createServer } from 'node:net';
import path from 'node:path';
import { readTakes, writeTakes } from './takes.ts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Client, Office } from '@office/shared';
import { toolsDir } from '../agents/tools.ts';
import { clientDir } from '../clients/folder.ts';
import { clientPaths, layoutMap } from '../clients/layout.ts';

/**
 * Estúdio de motion: projetos do HyperFrames (vídeo feito de HTML) nas pastas de trabalho dos clientes.
 *
 * - Qualquer sessão edita (sem funcionário fixo de vídeo) e várias ao mesmo tempo. O projeto mora na pasta do trabalho
 *   (`ARQUIVOS – CLIENTE\TRABALHOS\<data> <nome>\...`) e se reconhece pelo `hyperframes.json`.
 * - A prévia do HyperFrames (o editor deles) roda neste computador, em 127.0.0.1, e recusa ser mostrada dentro de
 *   outro site. O Office a serve pelo próprio endereço (`/hf/<chave>/`): assim ela abre dentro do Estúdio e também para
 *   quem entra pela rede ou pelo túnel. A prévia chama tudo com caminho absoluto (`/api/...`, `/assets/...`), então os
 *   pedidos que vêm de dentro dela são reconhecidos pela página que os fez (Referer) ou, sem ela, pela marca `hf_key`
 *   do último projeto aberto, e repassados ao projeto certo.
 * - Telemetria desligada na instalação. Nada de nuvem do HeyGen: exportar é local, pelo botão Export do próprio editor.
 */
export const HF_VERSION = '0.10.15';
const HF_DIR = path.join(toolsDir, 'hyperframes');
const CLI = path.join(HF_DIR, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs');
const PORTS = [4760, 4799] as const;

export const hfInstalled = () => existsSync(CLI);

interface CliResult { ok: boolean; result?: any; error?: { message?: string } }

function run(args: string[], timeoutMs = 120_000): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HYPERFRAMES_SKIP_SKILLS: '1', CI: '1' },
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: String(e) }); });
  });
}

// ---------------------------------------------------------------- exportar (render rápido)

/**
 * Exportar pelo Office: o mesmo render do HyperFrames, mas pela linha de comando com os quadros capturados em paralelo
 * e o MP4 montado pela placa de vídeo quando há NVIDIA. Medido num vídeo de 27 s: 2 min 46 s, contra 9 a 15 min do
 * botão Export do editor deles (que captura num processo só e codifica no processador). Roda no servidor: trocar de
 * aba ou fechar a prévia não perde o export.
 */
export interface ExportJob {
  dir: string; out: string; startedAt: number; endedAt?: number;
  status: 'rodando' | 'pronto' | 'falhou' | 'cancelado'; progress: number; stage: string; error?: string;
}
const exportJobs = new Map<string, ExportJob & { child?: ChildProcess }>();
let nvidia: boolean | null = null;
function hasNvidia() {
  if (nvidia === null) {
    try { nvidia = spawnSync('nvidia-smi', ['-L'], { windowsHide: true, timeout: 5000 }).status === 0; } catch { nvidia = false; }
  }
  return nvidia;
}
const stamp = () => { const d = new Date(), z = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}h${z(d.getMinutes())}`; };
const pub = (j: ExportJob & { child?: ChildProcess }): ExportJob => { const { child: _c, ...rest } = j; return rest; };

export function exportOf(dir: string): ExportJob | null {
  const j = exportJobs.get(keyOf(dir));
  return j ? pub(j) : null;
}

export function startExport(dir: string): ExportJob {
  const key = keyOf(dir);
  const cur = exportJobs.get(key);
  if (cur?.status === 'rodando') return pub(cur);
  const rendersDir = path.join(dir, 'renders');
  mkdirSync(rendersDir, { recursive: true });
  const out = path.join(rendersDir, `${path.basename(dir)} - ${stamp()}.mp4`);
  const args = [CLI, 'render', dir, '-o', out, '-q', 'standard', ...(hasNvidia() ? ['--gpu'] : [])];
  const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1', HYPERFRAMES_SKIP_SKILLS: '1' };
  delete env.CI; // com CI o CLI não mostra o andamento (é dele que sai a porcentagem)
  const child = spawn(process.execPath, args, { windowsHide: true, cwd: dir, env });
  const job: ExportJob & { child?: ChildProcess } = { dir, out, startedAt: Date.now(), status: 'rodando', progress: 0, stage: 'Preparando', child };
  exportJobs.set(key, job);
  let tail = '';
  const onData = (d: Buffer) => {
    const text = String(d);
    tail = (tail + text).slice(-4000);
    for (const line of text.split(/[\r\n]+/)) {
      const m = line.match(/(\d{1,3})%\s+(.+?)\s*$/);
      if (m) { job.progress = Math.min(100, Number(m[1])); job.stage = m[2].slice(0, 80); }
    }
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);
  child.on('close', (code) => {
    job.endedAt = Date.now(); delete job.child;
    if (job.status === 'cancelado') return;
    if (code === 0 && existsSync(out)) { job.status = 'pronto'; job.progress = 100; job.stage = 'Pronto'; }
    else {
      job.status = 'falhou';
      const err = tail.split(/[\r\n]+/).map((l) => l.trim()).filter((l) => /error|erro|failed|✗/i.test(l)).pop();
      job.error = (err ?? `O render parou (código ${code}).`).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 300);
    }
  });
  child.on('error', (e) => { job.status = 'falhou'; job.error = String(e).slice(0, 300); job.endedAt = Date.now(); delete job.child; });
  return pub(job);
}

export function cancelExport(dir: string) {
  const j = exportJobs.get(keyOf(dir));
  if (!j || j.status !== 'rodando') return;
  j.status = 'cancelado'; j.stage = 'Cancelado';
  // no Windows o render abre Chrome e ffmpeg por baixo: encerra a árvore inteira do processo
  if (j.child?.pid) spawn('taskkill', ['/PID', String(j.child.pid), '/T', '/F'], { windowsHide: true });
}

/** Última linha JSON da saída (o CLI pode escrever avisos antes). */
function lastJson(out: string): CliResult | null {
  for (const line of out.trim().split(/\r?\n/).reverse()) {
    const l = line.trim();
    if (!l.startsWith('{')) continue;
    try { return JSON.parse(l); } catch { /* segue */ }
  }
  return null;
}

// ------------------------------------------------------------ biblioteca (catálogo de blocos e componentes)

export interface CatalogItem {
  name: string; type: 'block' | 'component'; title: string; description: string; tags: string[];
  dimensions?: { width: number; height: number }; duration?: number; preview?: { video?: string; poster?: string };
}
let catalogCache: { at: number; items: CatalogItem[] } | null = null;
let catalogLoading: Promise<CatalogItem[]> | null = null;
/** Catálogo do HyperFrames (448 itens na 0.10.15), guardado em memória por 12 h. Itens Pro não vêm aqui. */
export function hfCatalog(): Promise<CatalogItem[]> {
  if (catalogCache && Date.now() - catalogCache.at < 12 * 3600_000) return Promise.resolve(catalogCache.items);
  catalogLoading ??= run(['catalog', '--json'], 90_000).then(({ out, err }) => {
    const start = out.indexOf('[');
    let items: CatalogItem[];
    try { items = JSON.parse(out.slice(start)); } catch { throw new Error(`Não consegui ler o catálogo do HyperFrames. ${err.slice(-300)}`); }
    items = items.filter((i) => i && typeof i.name === 'string').map((i) => ({
      name: i.name, type: i.type, title: i.title ?? i.name, description: i.description ?? '', tags: i.tags ?? [],
      dimensions: i.dimensions, duration: i.duration,
      // só prévia servida pelo próprio HyperFrames (endereço https)
      preview: i.preview && /^https:\/\//.test(i.preview.video ?? i.preview.poster ?? '') ? { video: i.preview.video, poster: i.preview.poster } : undefined,
    }));
    catalogCache = { at: Date.now(), items };
    return items;
  }).finally(() => { catalogLoading = null; });
  return catalogLoading;
}

/** Instala um bloco/componente no projeto (arquivos em compositions/ ou components/) e devolve o trecho para encaixar. */
export async function hfAdd(dir: string, name: string): Promise<{ files: string[]; snippet: string | null; out: string }> {
  if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(name)) throw new Error('Nome de item inválido.');
  const items = await hfCatalog();
  if (!items.some((i) => i.name === name)) throw new Error('Item não está no catálogo.');
  const { code, out, err } = await run(['add', name, '--dir', dir, '--no-clipboard', '--json'], 120_000);
  const j = lastJson(out) as any;
  if (j?.ok === false) throw new Error(String(j.error?.message ?? 'Falha ao instalar o item.').slice(0, 300));
  if (code !== 0 || !j) throw new Error((err || out).trim().slice(-400) || 'Falha ao instalar o item.');
  const r = j?.result ?? j ?? {};
  const files: string[] = (r.written ?? []).map((f: any) => (typeof f === 'string' ? f : f?.path)).filter(Boolean);
  return { files, snippet: typeof r.snippet === 'string' ? r.snippet : null, out: out.slice(-2000) };
}

/**
 * Estilos de legenda prontos guardados na pasta de ferramentas: o primeiro "add" baixa do registro (leva uns 20 s),
 * depois aplicar no projeto é só copiar o arquivo. Baixa todos de uma vez na primeira vez que alguém pede.
 */
const CAPTION_CACHE = path.join(HF_DIR, 'legendas');
let captionsLoading: Promise<void> | null = null;
export function hfCaptionCache(names: string[]): Promise<void> {
  const missing = names.filter((n) => !existsSync(path.join(CAPTION_CACHE, 'compositions', 'components', `${n}.html`)));
  if (!missing.length) return Promise.resolve();
  captionsLoading ??= (async () => {
    mkdirSync(CAPTION_CACHE, { recursive: true });
    if (!existsSync(path.join(CAPTION_CACHE, 'index.html'))) writeFileSync(path.join(CAPTION_CACHE, 'index.html'), '<!doctype html><html><body></body></html>');
    const { code, out, err } = await run(['add', ...missing, '--dir', CAPTION_CACHE, '--no-clipboard', '--json'], 180_000);
    if (code !== 0 && !missing.some((n) => existsSync(path.join(CAPTION_CACHE, 'compositions', 'components', `${n}.html`)))) throw new Error((err || out).trim().slice(-300) || 'Falha ao baixar os estilos de legenda.');
  })().finally(() => { captionsLoading = null; });
  return captionsLoading;
}
/** Copia um estilo de legenda pronto para o projeto (compositions/components/<nome>.html). */
export async function hfCaptionInstall(dir: string, name: string, all: string[]) {
  const dst = path.join(dir, 'compositions', 'components', `${name}.html`);
  if (existsSync(dst)) return;
  await hfCaptionCache(all);
  const src = path.join(CAPTION_CACHE, 'compositions', 'components', `${name}.html`);
  if (!existsSync(src)) { await hfAdd(dir, name); return; }
  mkdirSync(path.dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}

// ------------------------------------------------------------ cor (tratamento de imagem do HyperFrames)

/** JSON impresso pelo CLI em várias linhas (pode vir aviso antes). */
function jsonOut(out: string): any {
  const i = out.indexOf('{');
  if (i < 0) return null;
  try { return JSON.parse(out.slice(i)); } catch { return lastJson(out); }
}

/**
 * Normaliza uma correção de cor ({preset, intensity, adjust, details}) no formato completo que a prévia e o render
 * entendem (o atributo data-color-grading). Roda num arquivo à parte, sem nenhuma cor anterior para não misturar.
 */
export async function hfGrading(patch: object): Promise<Record<string, unknown>> {
  const dir = path.join(HF_DIR, 'cor');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body><video class="take" src="take.mp4"></video></body></html>\n');
  const { out, err } = await run(['media-treatment', '--project', dir, '--selector', '.take', '--grading', JSON.stringify(patch), '--dry-run', '--json'], 60_000);
  const j = jsonOut(out);
  if (!j?.ok) throw new Error(String(j?.error?.message ?? err.slice(-300) ?? 'Correção de cor inválida.').slice(0, 300));
  return JSON.parse(j.value);
}

/** Cor pedida no takes.json (preset/ajustes) sem o formato completo: calcula e grava antes de montar o projeto. */
export async function ensureGrading(dir: string) {
  const doc = readTakes(dir);
  const im = doc?.imagem;
  if (!doc || !im || im.grading) return;
  const patch: Record<string, unknown> = {};
  if (im.preset) { patch.preset = im.preset; patch.intensity = im.intensidade ?? 1; }
  if (im.ajuste && Object.keys(im.ajuste).length) patch.adjust = im.ajuste;
  if (im.acabamento && Object.keys(im.acabamento).length) patch.details = im.acabamento;
  if (!Object.keys(patch).length) return;
  im.grading = await hfGrading(patch);
  writeTakes(dir, doc);
}

/** Mede o primeiro take do projeto e devolve a correção sugerida pelo HyperFrames ({adjust: {...}}). */
export async function hfAnalyze(dir: string): Promise<{ adjust?: Record<string, number>; diagnosis?: string[] }> {
  const { out, err } = await run(['media-treatment', '--project', dir, '--selector', '.take', '--selector-index', '0', '--analyze', '--json'], 120_000);
  const j = jsonOut(out);
  if (!j?.ok) throw new Error(String(j?.error?.message ?? err.slice(-300) ?? 'Não consegui medir o vídeo.').slice(0, 300));
  return { adjust: j.suggestedPatch?.adjust, diagnosis: j.diagnosis };
}

let installing: Promise<void> | null = null;
/** Instala a versão fixada na pasta de ferramentas do Office e desliga a telemetria. Precisa do npm no computador. */
export function installHf() {
  installing ??= (async () => {
    mkdirSync(HF_DIR, { recursive: true });
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    await new Promise<void>((resolve, reject) => {
      // argumentos fixos (sem nada vindo do usuário): o shell só existe porque o npm no Windows é um .cmd
      const child = spawn(npm, ['install', `hyperframes@${HF_VERSION}`, '--prefix', `"${HF_DIR}"`, '--no-audit', '--no-fund', '--loglevel=error'],
        { windowsHide: true, shell: process.platform === 'win32' });
      let err = '';
      child.stderr?.on('data', (d) => { err += d; });
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || `npm saiu com ${code}`))));
      child.on('error', () => reject(new Error('npm não encontrado. Instale o Node.js (nodejs.org) neste computador e tente de novo.')));
    });
    await run(['telemetry', 'disable'], 60_000);
  })().finally(() => { installing = null; });
  return installing;
}

// ---------------------------------------------------------------- projetos

export interface MotionProject {
  key: string; name: string; dir: string; clientId: string | null; clientName: string | null;
  mtime: number; live: boolean; port: number | null;
  /** Arquivado no Estúdio: some da lista principal (os arquivos continuam onde estão). */
  archived?: boolean;
}

/** Marca de arquivado: um arquivo vazio na pasta do projeto, para valer em todo computador que vê o Drive. */
export const ARCHIVE_MARK = '.office-arquivado';
export const clearProjectCache = (officeId: string) => cache.delete(officeId);

export const keyOf = (dir: string) => createHash('sha1').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 12);

const SKIP = /^(node_modules|assets|compositions|renders|\.git|\.hyperframes|_trabalho|BRUTOS|entrada)$/i;

/** Procura `hyperframes.json` até 3 níveis dentro de TRABALHOS (data do trabalho > saida > projeto). */
async function scan(dir: string, depth: number, found: { dir: string; mtime: number }[]) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  if (entries.some((e) => e.isFile() && e.name === 'hyperframes.json')) {
    // a mudança mais nova entre os arquivos do projeto: o index.html do modelo do init chega com a data antiga
    const times = await Promise.all(['', 'hyperframes.json', 'index.html', 'takes.json', 'meta.json', 'compositions', 'assets']
      .map((f) => stat(path.join(dir, f)).then((x) => x.mtimeMs, () => 0)));
    found.push({ dir, mtime: Math.max(...times) });
    return;
  }
  if (depth <= 0) return;
  await Promise.all(entries.filter((e) => e.isDirectory() && !SKIP.test(e.name) && !e.name.startsWith('.')).map((e) => scan(path.join(dir, e.name), depth - 1, found)));
}

const cache = new Map<string, { at: number; list: Omit<MotionProject, 'live' | 'port'>[] }>();

/** Projetos de todos os clientes ativos, do mais recente para o mais antigo. Cache de 1 min (o Drive é lento). */
export async function findProjects(office: Office, clients: Client[], fresh = false) {
  const c = cache.get(office.id);
  if (!fresh && c && Date.now() - c.at < 60_000) return c.list;
  const map = layoutMap(office.rootPath);
  const list: Omit<MotionProject, 'live' | 'port'>[] = [];
  await Promise.all(clients.filter((cl) => cl.status === 'ativo').map(async (cl) => {
    const dir = clientDir(office, cl);
    if (!dir || !existsSync(dir)) return;
    const trab = clientPaths(dir, map).abs('trabalhos');
    const found: { dir: string; mtime: number }[] = [];
    await scan(trab, 3, found);
    for (const f of found) list.push({ key: keyOf(f.dir), name: path.basename(f.dir), dir: f.dir, clientId: cl.id, clientName: cl.name, mtime: f.mtime, archived: existsSync(path.join(f.dir, ARCHIVE_MARK)) });
  }));
  list.sort((a, b) => b.mtime - a.mtime);
  cache.set(office.id, { at: Date.now(), list });
  return list;
}

// ---------------------------------------------------------------- prévias

interface Preview { key: string; dir: string; name: string; port: number; officeId: string | null }
/** Prévias conhecidas (abertas pelo Office ou por uma sessão), por chave e pelo nome do projeto na API deles. */
const previews = new Map<string, Preview>();
const byName = new Map<string, string>();

function remember(p: Preview) {
  previews.set(p.key, p);
  byName.set(p.name, p.key);
}

/**
 * Prévias rodando neste computador, inclusive as que uma sessão abriu sozinha pelo `npx hyperframes preview`.
 * Lê o registro que o próprio HyperFrames mantém (`%LOCALAPPDATA%\hyperframes\previews\*.json`) e confere se o processo
 * ainda existe: chamar o `preview --list` custava 1,3 s a cada atualização da tela.
 */
const REGISTRY = path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), '.cache'), 'hyperframes', 'previews');
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };

export async function livePreviews(): Promise<Preview[]> {
  let files: string[];
  try { files = (await readdir(REGISTRY)).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out: Preview[] = [];
  for (const f of files) {
    try {
      const r = JSON.parse(await readFile(path.join(REGISTRY, f), 'utf8')) as { pid?: number; port?: number; projectDir?: string };
      if (!r.pid || !r.port || !r.projectDir || !alive(r.pid)) continue;
      const key = keyOf(r.projectDir);
      const p: Preview = { key, dir: r.projectDir, name: path.basename(r.projectDir), port: r.port, officeId: previews.get(key)?.officeId ?? null };
      remember(p);
      out.push(p);
    } catch { /* arquivo pela metade: a próxima leitura pega */ }
  }
  return out;
}

const free = (port: number) => new Promise<boolean>((resolve) => {
  const s = createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
  s.listen(port, '127.0.0.1');
});

/**
 * Lê uma vez todos os arquivos do projeto (takes, sons, fontes, composições), para o Google Drive em modo streaming
 * baixar antes da prévia precisar: sem isso a prévia estourava o tempo ("did not reload", "timeline not found after 90s")
 * e ficava presa na versão anterior. Devolve quantos MB leu; para no limite de tempo.
 */
export async function warmProject(dir: string, maxMs = 120_000) {
  const t0 = Date.now();
  const files: string[] = [];
  const walk = async (d: string, depth: number) => {
    let entries;
    try { entries = await readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || /^(node_modules|renders)$/i.test(e.name)) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (depth > 0) await walk(f, depth - 1); } else if (!/\.ini$/i.test(e.name)) files.push(f);
    }
  };
  await walk(dir, 4);
  let bytes = 0;
  const read = (f: string) => new Promise<void>((ok) => {
    const s = createReadStream(f, { highWaterMark: 1 << 20 });
    s.on('data', (c) => { bytes += c.length; if (Date.now() - t0 > maxMs) s.destroy(); });
    s.on('close', () => ok()); s.on('error', () => ok());
  });
  // três por vez: o Drive baixa em paralelo sem travar o disco
  const queue = [...files];
  await Promise.all([0, 1, 2].map(async () => { for (let f = queue.shift(); f && Date.now() - t0 < maxMs; f = queue.shift()) await read(f); }));
  return Math.round(bytes / 1e6);
}

/**
 * Prévias que este Office abriu sem as "versões leves" (--no-proxy). Com elas o player do HyperFrames pede uma cópia
 * reduzida de cada take, ela fica em "202 ainda gerando" para sempre (o cache dela fica na pasta do projeto, no Drive)
 * e o vídeo trava ou fica preto. Os takes já são H.264, que o navegador toca direto.
 */
const lean = new Set<string>();

/** Liga (ou reaproveita) a prévia de um projeto e devolve o caminho do editor dentro do Office. */
export async function openPreview(dir: string, officeId: string) {
  if (!hfInstalled()) throw new Error('O HyperFrames ainda não está instalado.');
  const key = keyOf(dir);
  const live = (await livePreviews()).find((p) => p.key === key);
  if (live && lean.has(key)) { remember({ ...live, officeId }); warmProject(dir).catch(() => {}); return editorPath(live); }
  // aberta por uma sessão (npx) ou antes desta versão: reabre sem as versões leves
  if (live) await run(['preview', dir, '--stop', '--json'], 60_000).catch(() => null);
  await warmProject(dir, 90_000).catch(() => 0);
  let port = 0;
  for (let p = PORTS[0]; p <= PORTS[1] && !port; p++) if (await free(p)) port = p;
  if (!port) throw new Error('Muitas prévias abertas. Feche alguma e tente de novo.');
  const r = lastJson((await run(['preview', dir, '--background', '--no-open', '--no-proxy', '--port', String(port), '--json'], 180_000)).out);
  if (!r?.ok || !r.result?.port) throw new Error(r?.error?.message ?? 'A prévia não abriu. Veja se a pasta é um projeto do HyperFrames.');
  lean.add(key);
  const p: Preview = { key, dir, name: r.result.projectName, port: r.result.port, officeId };
  remember(p);
  return editorPath(p);
}

export async function stopPreview(dir: string) {
  if (!hfInstalled()) return;
  await run(['preview', dir, '--stop', '--json'], 60_000);
  const key = keyOf(dir);
  const p = previews.get(key);
  previews.delete(key);
  if (p && byName.get(p.name) === key) byName.delete(p.name);
}

const editorPath = (p: Preview) => ({ key: p.key, url: `/hf/${p.key}/#project/${encodeURIComponent(p.name)}` });

// ---------------------------------------------------------------- intermediário

/** Último editor aberto por /hf/<chave>/ neste servidor. */
let lastEditor: string | null = null;
/** Arquivo já repassado -> chave (um script da prévia importa outro, e o Referer passa a ser o script). */
const servedBy = new Map<string, string>();

/** De qual prévia é este pedido? `null` = é do próprio Office. */
export function previewFor(req: FastifyRequest): { p: Preview; path: string } | null {
  const url = req.url;
  const direct = url.match(/^\/hf\/([0-9a-f]{12})(\/.*)?$/);
  if (direct) {
    const p = previews.get(direct[1]);
    return p ? { p, path: direct[2] || '/' } : null;
  }
  // o pedido diz o projeto no próprio endereço (/api/projects/<nome>/...): vale ele, antes do Referer e do cookie.
  // Com dois projetos abertos, o cookie (último aberto) mandava o editor de um para a prévia do outro: tela e timeline vazias
  const named = url.match(/^\/api\/projects\/([^/?#]+)/)?.[1];
  let key: string | undefined = named ? byName.get(decodeURIComponent(named)) : undefined;
  const ref = req.headers.referer;
  if (!key && ref) {
    let refPath = '';
    try { refPath = new URL(ref).pathname; } catch { /* sem página de origem */ }
    const viaPage = refPath.match(/^\/hf\/([0-9a-f]{12})\//)?.[1] ?? servedBy.get(refPath);
    const viaDoc = refPath.match(/^\/api\/projects\/([^/]+)\//)?.[1];
    key = viaPage ?? (viaDoc ? byName.get(decodeURIComponent(viaDoc)) : undefined);
  }
  // O editor troca o endereço da própria página e alguns pedidos saem sem dizer de onde vieram. Para as rotas da API
  // deles (nenhuma existe no Office), vale o último projeto aberto neste navegador, marcado ao servir /hf/<chave>/.
  if (!key && STUDIO_API.test(url)) key = req.headers.cookie?.match(/(?:^|;\s*)hf_key=([0-9a-f]{12})/)?.[1]
    // a prévia roda num iframe isolado (origem "null"): o navegador não manda o cookie. Vale o último editor aberto
    // (o /api/runtime.js é o mesmo em qualquer prévia)
    ?? (lastEditor && previews.has(lastEditor) ? lastEditor : undefined);
  const p = key ? previews.get(key) : undefined;
  return p ? { p, path: url } : null;
}

// `runtime.js` e o resto: o HyperFrames mais novo (o `npx` das sessões) busca o motor da prévia em /api/runtime.js; sem ele
// a prévia não roda e a timeline fica vazia
const STUDIO_API = /^\/api\/(projects|environment|events|fonts|open|open-in-desktop|registry|share|assets|media|render|runtime|runtime\.js|thumbnails?|catalog|preview|studio|lint|check|snapshot)(\/|\?|\.|$)/;

/** Repassa o pedido para a prévia (antes de o Fastify ler o corpo) e tira os cabeçalhos que proíbem mostrar dentro do Office. */
export function proxy(req: FastifyRequest, reply: FastifyReply, target: { p: Preview; path: string }) {
  const { p } = target;
  // guarda o caminho como o navegador o vê (o Referer do próximo pedido); nunca a raiz, que é a página do Office
  const seen = req.url.split('?')[0];
  if (seen !== '/') servedBy.set(seen, p.key);
  if (servedBy.size > 5000) servedBy.clear();
  const direct = req.url.startsWith(`/hf/${p.key}`);
  if (direct) lastEditor = p.key;
  const origin = `http://127.0.0.1:${p.port}`;
  const headers = { ...req.headers, host: `127.0.0.1:${p.port}` } as Record<string, any>;
  // origem "null" (a prévia roda num iframe isolado) fica como veio: trocada, a prévia respondia sem a permissão que o
  // navegador espera e as fontes eram barradas
  if (headers.origin && headers.origin !== 'null') headers.origin = origin;
  if (headers.referer) headers.referer = `${origin}/`;
  delete headers.cookie; // a sessão do Office não vai para a prévia
  if (direct) delete headers['accept-encoding']; // a página do editor recebe o aviso do Copy to Agent (abaixo)
  reply.hijack();
  const up = http.request({ host: '127.0.0.1', port: p.port, path: target.path, method: req.method, headers }, (r) => {
    const h = { ...r.headers };
    delete h['x-frame-options'];
    delete h['content-security-policy'];
    // o editor manda estatística de uso para fora (PostHog) mesmo com a telemetria do CLI desligada: só conversa com o Office
    h['content-security-policy'] = "connect-src 'self' blob: data:";
    if (direct) {
      const prev = h['set-cookie'] ?? [];
      h['set-cookie'] = [...(Array.isArray(prev) ? prev : [prev]), `hf_key=${p.key}; Path=/; HttpOnly; SameSite=Strict`];
    }
    if (direct && String(h['content-type'] ?? '').includes('text/html') && !h['content-encoding']) {
      // o editor abre em outro endereço (linha de execução própria, ver MotionStudio): o que ele copia para o
      // funcionário ("Copy to Agent") chega ao Office por mensagem, já que o Office não alcança mais dentro dele
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => {
        const html = Buffer.concat(chunks).toString('utf8').replace(/<head([^>]*)>/i, (m) => m + COPY_HOOK);
        delete h['content-length'];
        reply.raw.writeHead(r.statusCode ?? 502, h);
        reply.raw.end(html);
      });
      return;
    }
    reply.raw.writeHead(r.statusCode ?? 502, h);
    r.pipe(reply.raw);
  });
  up.on('error', () => {
    if (reply.raw.writableEnded) return;
    if (!reply.raw.headersSent) reply.raw.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    reply.raw.end('A prévia deste projeto fechou. Abra o projeto de novo pelo Estúdio.');
  });
  req.raw.pipe(up);
  // quem pediu desistiu (aba fechada, eventos ao vivo encerrados): solta a conexão com a prévia.
  // O 'close' do pedido não serve: num GET ele dispara assim que a entrada termina, antes da resposta.
  reply.raw.on('close', () => { if (!reply.raw.writableFinished) up.destroy(); });
}

const COPY_HOOK = `<script>(()=>{try{const c=navigator.clipboard;if(!c||parent===window)return;const o=c.writeText.bind(c);`
  + `c.writeText=(t)=>{try{parent.postMessage({officeHfCopy:String(t).slice(0,8000)},'*')}catch{}return o(t).catch(()=>{})}}catch{}})()</script>`
  // o Office pede pausa quando a pessoa troca de aba (o Estúdio fica vivo por trás): pausa os players e o que tocar,
  // inclusive dentro das prévias da mesma origem e das sombras dos componentes
  + `<script>addEventListener('message',(e)=>{if(e.source!==parent||!e.data||!e.data.officePause)return;`
  + `const walk=(root)=>{try{root.querySelectorAll('*').forEach((el)=>{try{if(el.tagName==='HYPERFRAMES-PLAYER'&&el.pause)el.pause();`
  + `else if(el instanceof HTMLMediaElement)el.pause();if(el.shadowRoot)walk(el.shadowRoot);`
  + `if(el.tagName==='IFRAME'&&el.contentDocument)walk(el.contentDocument)}catch{}})}catch{}};walk(document)})</script>`;

export const previewOffice = (key: string) => previews.get(key)?.officeId ?? null;
