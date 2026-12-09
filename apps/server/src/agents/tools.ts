import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Office, ToolInfo } from '@office/shared';
import { findWhisper } from '@office/video-engine';

/**
 * Ferramentas criativas dos funcionários: programas com servidor MCP que o Claude Code de cada
 * tarefa liga via `--mcp-config`. Ficam fora do repositório, em `toolsDir` (ou no PATH).
 */
export const toolsDir = path.resolve(
  process.env.OFFICE_TOOLS_DIR
    ?? (process.platform === 'win32' && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Office', 'tools') : path.join(homedir(), '.office', 'tools')),
);

interface ToolDef {
  id: string;
  name: string;
  replaces: string;
  summary: string;
  repo: string;
  /** Executável do servidor MCP (sem .exe). */
  exe: string;
  /** Asset do release para Windows (arch = x64 | arm64); o resto das plataformas instala pelo link. */
  winAsset: (version: string, arch: string) => string;
  sums: string;
  /** Argumentos do servidor MCP headless, com as pastas que ele pode ler e gravar. */
  args: (office: Office) => string[];
  env?: Record<string, string>;
  /** O que o funcionário lê no prompt de sistema. */
  hint: string;
  live?: LiveDef;
}

/** Modo ao vivo: o app de janela abre com o canal de controle e o servidor MCP vira uma ponte para ele. */
export interface LiveDef {
  /** Executável do app de janela (sem .exe), na mesma pasta do CLI. */
  app: string;
  /** Prefixo das variáveis do canal de controle: <ENV>_CONTROL_PORT e <ENV>_CONTROL_TOKEN. */
  env: string;
  /** `frame`: primeira linha {method:"auth"}; `inline`: token em toda requisição. */
  auth: 'frame' | 'inline';
  /** Pastas que o app aberto pode ler e gravar (na ponte, quem confina é o app). */
  appArgs?: (office: Office) => string[];
  bridge: (port: number) => string[];
  /** O print só pode ser gravado dentro da pasta de gravação, com caminho relativo a ela. */
  relativeShot?: boolean;
}

const craftRoots = (office: Office, multi: boolean) => [
  ...(multi ? [office.rootPath, ...office.extraDirs] : [office.rootPath]).flatMap((d) => ['--automation-read-root', d]),
  '--automation-write-root', office.rootPath,
];
const portable = (id: string) => (v: string, a: string) => `${id}-${v}-windows-${a}-portable.zip`;

const CATALOG: ToolDef[] = [
  {
    id: 'photocraft', name: 'PhotoCraft', replaces: 'Photoshop', repo: 'storytold/photocraft', exe: 'photocraft-cli',
    summary: 'Imagens e PSD com camadas, máscaras, ajustes e exportação.',
    winAsset: portable('photocraft'), sums: 'SHA256SUMS.txt',
    // o PhotoCraft aceita uma pasta de leitura só: a raiz do escritório
    args: (o) => ['mcp', ...craftRoots(o, false)],
    hint: 'edição de imagem e PSD (abrir, camadas, máscaras, ajustes, texto, exportar PNG/JPG/PSD). Só lê e grava dentro da pasta raiz do escritório: para usar um arquivo de outra pasta, copie antes para a pasta de trabalho do cliente.',
    live: { app: 'photocraft', env: 'PHOTOCRAFT', auth: 'frame', appArgs: (o) => craftRoots(o, false), bridge: (p) => ['--bridge', `127.0.0.1:${p}`], relativeShot: true },
  },
  {
    id: 'vectorcraft', name: 'VectorCraft', replaces: 'Illustrator', repo: 'storytold/vectorcraft', exe: 'vectorcraft-cli',
    summary: 'Vetor: SVG, PDF e .ai, logos, ícones e layouts.',
    winAsset: portable('vectorcraft'), sums: 'SHA256SUMS.txt',
    // sem --headless ele tenta antes um app aberto na porta padrão, que pode ser outro Craft
    args: (o) => ['mcp', '--headless', ...craftRoots(o, true)],
    hint: 'vetor (SVG, PDF, .ai): logos, ícones, layouts e exportação. Lê nas pastas do escritório e grava só na pasta raiz.',
    live: { app: 'vectorcraft', env: 'VECTORCRAFT', auth: 'inline', appArgs: (o) => craftRoots(o, true), bridge: (p) => ['--connect', `127.0.0.1:${p}`] },
  },
  {
    id: 'filmcraft', name: 'FilmCraft', replaces: 'Premiere', repo: 'storytold/filmcraft', exe: 'filmcraft-cli',
    summary: 'Edição de vídeo profissional: sequência, cortes, cor, áudio, legendas e exportação.',
    winAsset: portable('filmcraft'), sums: 'SHA256SUMS.txt',
    args: () => ['mcp'],
    hint: 'edição de vídeo em projeto .fcproj (importar mídia, montar a sequência, cortar, trimar, cor, mixagem, legendas, exportar H.264/ProRes). Use junto com a engine de timeline do Office; nunca grave fora da pasta do cliente.',
    live: { app: 'filmcraft', env: 'FILMCRAFT', auth: 'inline', appArgs: () => ['--empty'], bridge: (p) => ['--bridge', `127.0.0.1:${p}`] },
  },
  {
    id: 'effectcraft', name: 'EffectCraft', replaces: 'After Effects', repo: 'storytold/effectcraft', exe: 'effectcraft-cli',
    summary: 'Motion graphics e composição: títulos animados, legendas com movimento e render.',
    winAsset: portable('effectcraft'), sums: 'SHA256SUMS.txt',
    args: () => ['mcp', '--autosave'],
    hint: 'motion graphics em projeto .ecproj (composições, camadas, keyframes, expressões, títulos e legendas animadas, render MP4/WebM/PNG com alfa). Grave projetos e renders só na pasta do cliente.',
    live: { app: 'effectcraft', env: 'EFFECTCRAFT', auth: 'inline', bridge: (p) => ['--bridge', String(p)] },
  },
  {
    id: 'soundcraft', name: 'SoundCraft', replaces: 'Pro Tools', repo: 'storytold/soundcraft', exe: 'soundcraft-cli',
    summary: 'Áudio: limpar voz, mixar trilha e efeitos, loudness e exportação.',
    winAsset: portable('soundcraft'), sums: 'SHA256SUMS.txt',
    args: (o) => ['mcp', ...craftRoots(o, true)],
    hint: 'áudio multipista (importar voz e trilha, cortar, ganho, EQ, compressão, redução de ruído, ducking, bounce WAV/MP3). Lê nas pastas do escritório e grava só na pasta raiz.',
    live: { app: 'soundcraft', env: 'SOUNDCRAFT', auth: 'inline', bridge: (p) => ['--connect', String(p)] },
  },
  {
    id: 'lightcraft', name: 'LightCraft', replaces: 'Lightroom', repo: 'storytold/lightcraft', exe: 'lightcraft-cli',
    summary: 'Tratamento de fotos sem destruir o original: cor, luz, presets e exportação em lote.',
    winAsset: portable('lightcraft'), sums: 'SHA256SUMS.txt',
    // o catálogo fica na pasta de dados do Office dentro da raiz; os originais nunca mudam
    args: (o) => ['mcp', '--compact', '--library', path.join(o.rootPath, '.office', 'lightcraft')],
    hint: 'tratamento de foto não destrutivo (importar, balanço de branco, exposição, curvas, HSL, máscaras, presets, exportação em lote). Os originais nunca são alterados; exporte para FOTOS/EDITADAS do cliente. Use `run_command` para os comandos que não aparecem na lista.',
    live: { app: 'lightcraft', env: 'LIGHTCRAFT', auth: 'inline', bridge: (p) => ['--connect', `127.0.0.1:${p}`, '--compact'] },
  },
  {
    id: 'designcraft', name: 'DesignCraft', replaces: 'InDesign', repo: 'storytold/designcraft', exe: 'designcraft-cli',
    summary: 'Diagramação: carrosséis, apresentações, materiais impressos e PDF.',
    winAsset: portable('designcraft'), sums: 'SHA256SUMS.txt',
    args: (o) => ['mcp', ...craftRoots(o, true)],
    hint: 'diagramação de páginas (pranchetas, grids, estilos de texto, imagens vinculadas, exportar PDF/PNG): carrosséis, materiais e propostas visuais. Lê nas pastas do escritório e grava só na pasta raiz.',
    live: { app: 'designcraft', env: 'DESIGNCRAFT', auth: 'inline', bridge: (p) => ['--connect', String(p)] },
  },
  {
    id: 'pdfcraft', name: 'PdfCraft', replaces: 'Acrobat', repo: 'storytold/pdfcraft', exe: 'pdfcraft-cli',
    summary: 'PDF: ler, anotar, juntar, dividir, preencher e exportar.',
    winAsset: portable('pdfcraft'), sums: 'SHA256SUMS.txt',
    args: (o) => ['mcp', '--compact', ...craftRoots(o, true)],
    hint: 'PDF (ler texto e tabelas, anotar, juntar, dividir, preencher formulários, exportar imagens). Use `tool_search` para achar a ferramenta certa. Lê nas pastas do escritório e grava só na pasta raiz.',
  },
  {
    id: 'officecli', name: 'OfficeCLI', replaces: 'Word, Excel e PowerPoint', repo: 'iOfficeAI/OfficeCLI', exe: 'officecli',
    summary: 'Cria, lê e edita DOCX, XLSX e PPTX, e renderiza em HTML ou PNG.',
    winAsset: (_v, a) => `officecli-win-${a}.exe`, sums: 'SHA256SUMS',
    args: () => ['mcp'],
    // sem atualização automática no meio de uma tarefa
    env: { OFFICECLI_SKIP_UPDATE: '1' },
    hint: 'documentos do Office (DOCX, XLSX, PPTX): propostas, relatórios, planilhas e apresentações, com prévia em PNG.',
  },
];

const ext = process.platform === 'win32' ? '.exe' : '';

/** Procura o executável em toolsDir/<id> (até 2 níveis) e depois no PATH. */
function locate(t: ToolDef): string | null {
  const name = t.exe + ext;
  const base = path.join(toolsDir, t.id);
  const walk = (dir: string, depth: number): string | null => {
    if (!existsSync(dir)) return null;
    const direct = path.join(dir, name);
    if (existsSync(direct)) return direct;
    if (depth === 0) return null;
    // versões lado a lado: a mais nova primeiro
    const subdirs = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const sub of subdirs) {
      const hit = walk(path.join(dir, sub), depth - 1);
      if (hit) return hit;
    }
    return null;
  };
  const local = walk(base, 2);
  if (local) return local;
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [t.exe], { encoding: 'utf8', windowsHide: true });
  const first = r.status === 0 ? r.stdout.split(/\r?\n/).find(Boolean) : undefined;
  return first?.trim() || null;
}

const versions = new Map<string, string | null>();
function version(t: ToolDef, bin: string) {
  const key = `${t.id}:${bin}`;
  if (!versions.has(key)) {
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10000, env: { ...process.env, ...t.env } });
    versions.set(key, (r.stdout ?? '').match(/\d+\.\d+\.\d+/)?.[0] ?? null);
  }
  return versions.get(key)!;
}

export function listTools(): ToolInfo[] {
  return CATALOG.map((t): ToolInfo => {
    const bin = locate(t);
    return {
      id: t.id, name: t.name, replaces: t.replaces, summary: t.summary, url: `https://github.com/${t.repo}`,
      installed: !!bin, path: bin, version: bin ? version(t, bin) : null,
      canInstall: process.platform === 'win32',
      live: !!t.live,
      kind: 'mcp',
    };
  }).concat(whisperInfo());
}

/** Whisper (whisper.cpp + modelo + Silero VAD): o estúdio de vídeo e o Vic usam para as legendas. */
function whisperInfo(): ToolInfo {
  const w = findWhisper();
  return {
    id: 'whisper', name: 'Whisper', replaces: 'legenda automática do CapCut', kind: 'programa', usedBy: 'Estúdio de vídeo e editor de vídeo',
    summary: 'Transcrição local (whisper.cpp, modelo large-v3-turbo e Silero VAD): legendas automáticas com tempo por palavra.',
    url: 'https://github.com/ggml-org/whisper.cpp', installed: !!w?.vad, path: w?.bin ?? null,
    version: w ? path.basename(path.dirname(path.dirname(w.bin))).replace(/^v/, '') : null,
    canInstall: process.platform === 'win32', live: false,
  };
}

/** O app de janela de uma ferramenta com modo ao vivo (mesma pasta do CLI). */
export function liveApp(id: string): { def: LiveDef; name: string; exe: string } | null {
  const t = CATALOG.find((c) => c.id === id);
  const bin = t?.live && locate(t);
  if (!t?.live || !bin) return null;
  const exe = path.join(path.dirname(bin), t.live.app + ext);
  return existsSync(exe) ? { def: t.live, name: t.name, exe } : null;
}

/** Ponte de uma ferramenta para o app aberto: porta e token do canal de controle. */
export interface LiveBridge { port: number; token: string }

/**
 * Configuração MCP de uma tarefa: só as ferramentas do funcionário que estão instaladas.
 * As que têm app aberto ao vivo (`bridges`) usam a ponte em vez do motor headless.
 */
export function mcpConfig(ids: string[], office: Office, bridges: Record<string, LiveBridge> = {}) {
  const servers: Record<string, { command: string; args: string[]; env?: Record<string, string> }> = {};
  const hints: string[] = [];
  for (const t of CATALOG.filter((c) => ids.includes(c.id))) {
    const bin = locate(t);
    if (!bin) continue;
    const b = t.live && bridges[t.id];
    if (b) {
      servers[t.id] = { command: bin, args: ['mcp', ...t.live!.bridge(b.port)], env: { ...t.env, [`${t.live!.env}_CONTROL_TOKEN`]: b.token } };
      hints.push(`- **${t.name}** (servidor MCP \`${t.id}\`, no lugar do ${t.replaces}), **aberto ao vivo na tela**: ${t.hint} Uma pessoa pode estar assistindo ou mexendo junto: confira o estado (\`ui_screenshot\` ou inspeção) antes de cada passo, não feche o app e salve o arquivo antes de terminar.`);
    } else {
      servers[t.id] = { command: bin, args: t.args(office), ...(t.env ? { env: t.env } : {}) };
      hints.push(`- **${t.name}** (servidor MCP \`${t.id}\`, no lugar do ${t.replaces}): ${t.hint}`);
    }
  }
  return { servers, hints };
}

const gh = async (url: string) => {
  const r = await fetch(url, { headers: { 'User-Agent': 'office-app', Accept: 'application/vnd.github+json' }, redirect: 'follow' });
  if (!r.ok) {
    const limited = (r.status === 403 || r.status === 429) && url.includes('api.github.com');
    throw new Error(limited ? 'O GitHub limitou as consultas desta rede (60 por hora sem login). Tente de novo em alguns minutos.' : `GitHub respondeu ${r.status} em ${url}`);
  }
  return r;
};

/**
 * Tag do release mais recente pela página pública (redireciona para /releases/tag/<tag>), que não entra no limite de 60
 * consultas por hora da API; se a página não responder, tenta a API.
 */
async function latestTag(repo: string): Promise<string> {
  try {
    const r = await fetch(`https://github.com/${repo}/releases/latest`, { headers: { 'User-Agent': 'office-app' }, redirect: 'manual' });
    const tag = (r.headers.get('location') ?? '').match(/\/releases\/tag\/([^/?#]+)/)?.[1];
    if (tag) return decodeURIComponent(tag);
  } catch { /* cai na API */ }
  const rel = await (await gh(`https://api.github.com/repos/${repo}/releases/latest`)).json() as { tag_name: string };
  return rel.tag_name;
}

/** Arquivo de um release, pelo endereço público de download (sem API). */
async function releaseFile(repo: string, tag: string, name: string) {
  const r = await fetch(`https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${name}`, { headers: { 'User-Agent': 'office-app' }, redirect: 'follow' });
  if (!r.ok) throw new Error(`O release ${tag} de ${repo} não tem ${name} (${r.status}).`);
  return r;
}

const installing = new Set<string>();

/**
 * Baixa o release oficial mais recente (Windows), confere o SHA256 publicado e extrai em
 * toolsDir/<id>/<versão>. Versões antigas ficam onde estão (nada é apagado); vale a mais nova.
 */
export async function installTool(id: string) {
  if (id === 'whisper') return installWhisper();
  const t = CATALOG.find((c) => c.id === id);
  if (!t) throw new Error('Ferramenta desconhecida');
  if (process.platform !== 'win32') throw new Error(`Instale pelo site: https://github.com/${t.repo}/releases`);
  if (installing.has(id)) throw new Error(`${t.name} já está sendo instalado.`);
  installing.add(id);
  try {
    const tag = await latestTag(t.repo);
    const v = tag.replace(/^v/, '');
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const name = t.winAsset(v, arch);
    const expected = (await (await releaseFile(t.repo, tag, t.sums)).text()).split(/\r?\n/)
      .map((l) => l.trim().split(/\s+\*?/)).find((p) => p[1] === name)?.[0]?.toLowerCase();
    const data = Buffer.from(await (await releaseFile(t.repo, tag, name)).arrayBuffer());
    const got = createHash('sha256').update(data).digest('hex');
    if (!expected || expected !== got) throw new Error(`O SHA256 de ${name} não confere com o publicado. Nada foi instalado.`);

    const dest = path.join(toolsDir, id, v);
    mkdirSync(dest, { recursive: true });
    if (name.endsWith('.zip')) {
      const tmp = path.join(toolsDir, '_dl');
      mkdirSync(tmp, { recursive: true });
      const file = path.join(tmp, name);
      writeFileSync(file, data);
      // o tar do Windows 10+ (bsdtar) abre .zip; pelo caminho completo, porque o tar do Git no PATH não entende "C:"
      const tar = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe');
      await new Promise<void>((ok, fail) => execFile(tar, ['-xf', file, '-C', dest], { windowsHide: true }, (e) => (e ? fail(e) : ok())));
      // só o .zip que acabamos de baixar
      rmSync(file, { force: true });
    } else {
      writeFileSync(path.join(dest, t.exe + ext), data);
    }
    versions.clear();
    return listTools().find((x) => x.id === id)!;
  } finally {
    installing.delete(id);
  }
}

/** Baixa direto para o disco conferindo o SHA256 no caminho (o modelo tem ~550 MB). */
async function download(url: string, file: string, sha256: string) {
  const r = await fetch(url, { headers: { 'User-Agent': 'office-app' }, redirect: 'follow' });
  if (!r.ok || !r.body) throw new Error(`Download falhou (${r.status}) em ${url}`);
  mkdirSync(path.dirname(file), { recursive: true });
  const part = file + '.part';
  const hash = createHash('sha256');
  const out = createWriteStream(part);
  for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk);
    if (!out.write(chunk)) await new Promise<void>((ok) => out.once('drain', () => ok()));
  }
  await new Promise<void>((ok, fail) => out.end((e?: Error | null) => (e ? fail(e) : ok())));
  if (hash.digest('hex') !== sha256.toLowerCase()) {
    // só o arquivo parcial que este download criou
    rmSync(part, { force: true });
    throw new Error(`O SHA256 de ${path.basename(file)} não confere com o publicado. Nada foi instalado.`);
  }
  renameSync(part, file);
}

/** Arquivos de um repositório do Hugging Face com o SHA256 (LFS) de cada um. */
async function hfFiles(repo: string) {
  const r = await fetch(`https://huggingface.co/api/models/${repo}/tree/main`, { headers: { 'User-Agent': 'office-app' } });
  if (!r.ok) throw new Error(`Hugging Face respondeu ${r.status} em ${repo}`);
  return (await r.json() as { path: string; lfs?: { oid: string } }[]).filter((f) => f.lfs?.oid);
}

/**
 * Whisper: o whisper-cli do release oficial do whisper.cpp (SHA256 que o GitHub publica no asset),
 * o modelo large-v3-turbo q5_0 e o Silero VAD dos repositórios oficiais no Hugging Face.
 */
async function installWhisper() {
  if (process.platform !== 'win32') throw new Error('Instale o whisper.cpp pelo site: https://github.com/ggml-org/whisper.cpp');
  if (installing.has('whisper')) throw new Error('O Whisper já está sendo instalado.');
  installing.add('whisper');
  try {
    const base = path.join(toolsDir, 'whisper');
    const have = findWhisper();
    if (!have) {
      // os binários de Windows saem nos releases de build (bNNNN), ao lado das tags de versão
      const rels = await (await gh('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10')).json() as { tag_name: string; assets: { name: string; browser_download_url: string; digest?: string }[] }[];
      const rel = rels.find((x) => x.assets.some((a) => a.name === 'whisper-bin-x64.zip' && a.digest));
      const asset = rel?.assets.find((a) => a.name === 'whisper-bin-x64.zip');
      if (!rel || !asset?.digest) throw new Error('Não achei um release do whisper.cpp com binário para Windows e SHA256.');
      const zip = path.join(toolsDir, '_dl', asset.name);
      await download(asset.browser_download_url, zip, asset.digest.replace(/^sha256:/, ''));
      const dest = path.join(base, rel.tag_name.replace(/^v/, ''));
      mkdirSync(dest, { recursive: true });
      const tar = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe');
      await new Promise<void>((ok, fail) => execFile(tar, ['-xf', zip, '-C', dest], { windowsHide: true }, (e) => (e ? fail(e) : ok())));
      rmSync(zip, { force: true });
    }
    const models = path.join(base, 'models');
    if (!findWhisper()?.model) {
      const f = (await hfFiles('ggerganov/whisper.cpp')).find((x) => x.path === 'ggml-large-v3-turbo-q5_0.bin');
      if (!f) throw new Error('O modelo large-v3-turbo não está mais no repositório oficial.');
      await download(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${f.path}`, path.join(models, f.path), f.lfs!.oid);
    }
    if (!findWhisper()?.vad) {
      const vad = (await hfFiles('ggml-org/whisper-vad')).filter((x) => /^ggml-silero.*\.bin$/.test(x.path))
        .sort((a, b) => b.path.localeCompare(a.path, undefined, { numeric: true }))[0];
      if (!vad) throw new Error('Não achei o modelo do Silero VAD no repositório oficial.');
      await download(`https://huggingface.co/ggml-org/whisper-vad/resolve/main/${vad.path}`, path.join(models, vad.path), vad.lfs!.oid);
    }
    return whisperInfo();
  } finally {
    installing.delete('whisper');
  }
}

export const TOOL_IDS = CATALOG.map((t) => t.id);
