import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import type { CheckState, Client, ClientMonth, ContentPost, MonthAuto, MonthCheck, MonthPiece, MonthStep, Office, PostFormat, RenamePlan } from '@office/shared';
import { CHECK_STATES, MONTH_STEPS } from '@office/shared';
import { all, insert, now, one, update } from '../db.ts';
import { clientDir } from './folder.ts';
import { clientDriveFolder } from './drive.ts';
import { clientPaths, layoutMap } from './layout.ts';
import { safeName } from './deliver.ts';
import { findMonthDirSync } from '../feed/scan.ts';

/**
 * Gestão mensal do squad: a checklist de cada cliente no mês e as peças da pasta do mês ligadas às datas do calendário.
 *
 * A pasta do mês segue o padrão do squad (12/12/2026: ordem primeiro, sem data no nome):
 *   `NN - LL Formato – Tema.ext`  (o que ainda vai ao ar; NN é a ordem de postagem, LL a lâmina, só no carrossel)
 *   `POSTADOS/NN_postado - LL Formato – Tema.ext`
 * Os nomes antigos (`NN AAAA-MM-DD Formato – Tema – LL`, `NN_postado AAAA-MM-DD …`) continuam sendo lidos.
 *   `RESERVAS/`, `DESCARTADAS/`, `ENSAIOS – Mês/` e `VÍDEOS – Mês/` (com `Reels – … .mp4` e a `… – capa.jpg`).
 * A entrega automática da Mesa grava no padrão novo; a de antes de 12/12/2026 (`AAAA-MM-DD Formato – Tema – NN.ext`) também é lida.
 * Trocar nomes ("Aplicar na pasta") só renomeia dentro da própria pasta, nunca sobrescreve e fica registrado para desfazer.
 */

const uid = () => randomBytes(8).toString('hex');
const MONTH = /^\d{4}-\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MEDIA = /\.(png|jpe?g|webp|heic|heif|mp4|mov)$/i;
const IMAGE = /\.(png|jpe?g|webp|heic|arw|cr2|cr3|nef|dng)$/i;

export const FORMAT_NAME: Record<PostFormat, string> = { estatico: 'Estático', carrossel: 'Carrossel', reels: 'Reels', 'capa-reels': 'Capa de reels', story: 'Story' };
const FORMAT_OF: Record<string, PostFormat> = {
  estatico: 'estatico', estático: 'estatico', carrossel: 'carrossel', reels: 'reels', reel: 'reels', 'capa de reels': 'capa-reels', story: 'story', stories: 'story',
};
const formatOf = (s: string) => FORMAT_OF[s.trim().toLowerCase()] ?? null;
const FORMATS = 'Estático|Estatico|Carrossel|Reels|Reel|Story|Stories|Capa de reels';

// NN[_postado][ - LL] Formato – Tema (padrão desde 12/12/2026)
const ORDEM = new RegExp(`^(\\d{1,3})(_postado)?(?:\\s+-\\s+(\\d{1,2}))?\\s+(${FORMATS})\\s+[–-]\\s+(.+?)(\\s+[–-]\\s+capa)?(?:\\s*\\(\\d+\\))?$`, 'i');
// NN - LL - AAAA-MM-DD Formato – Tema (transição usada em dezembro de 2026)
const HIBRIDO = new RegExp(`^(\\d{1,3})\\s+-\\s+(\\d{1,2})\\s+-\\s+(\\d{4}-\\d{2}-\\d{2})\\s+(${FORMATS})\\s+[–-]\\s+(.+?)(?:\\s*\\(\\d+\\))?$`, 'i');
// NN[_postado] [AAAA-MM-DD|sem data] Formato – Tema[ – LL]
const SQUAD = new RegExp(`^(\\d{1,3})(_postado)?\\s+(?:(\\d{4}-\\d{2}-\\d{2})|sem data)?\\s*(${FORMATS})\\s+[–-]\\s+(.+?)(?:\\s+[–-]\\s+(\\d{1,2}))?(?:\\s*\\(\\d+\\))?$`, 'i');
// AAAA-MM-DD Formato – Tema[ – NN] (entrega da Mesa)
const MESA = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})\\s+(${FORMATS})\\s+[–-]\\s+(.+?)(?:\\s+[–-]\\s+(\\d{1,2}))?(?:\\s*\\(\\d+\\))?$`, 'i');
// Reels – [postado AAAA-MM-DD – ]Tema[ – capa]  (pasta de vídeos)
const REELS = /^Reels\s+[–-]\s+(?:postado\s+(\d{4}-\d{2}-\d{2})\s+[–-]\s+)?(.+?)(\s+[–-]\s+capa)?$/i;

export interface ParsedName {
  number: number | null;
  date: string | null;
  format: PostFormat | null;
  theme: string;
  /** Número da lâmina (carrossel) ou 0 para a capa do reels. */
  slide: number | null;
  posted: boolean;
}

/** Lê o nome de um arquivo da pasta do mês; `null` quando não segue nenhum padrão. */
export function parseName(file: string): ParsedName | null {
  const stem = path.basename(file, path.extname(file)).trim();
  let m = stem.match(ORDEM);
  if (m) return { number: Number(m[1]), posted: !!m[2], date: null, format: formatOf(m[4]), theme: m[5].trim(), slide: m[6] ? 0 : m[3] ? Number(m[3]) : null };
  m = stem.match(HIBRIDO);
  if (m) return { number: Number(m[1]), posted: false, date: m[3], format: formatOf(m[4]), theme: m[5].trim(), slide: Number(m[2]) };
  m = stem.match(SQUAD);
  if (m) return { number: Number(m[1]), posted: !!m[2], date: m[3] ?? null, format: formatOf(m[4]), theme: m[5].trim(), slide: m[6] ? Number(m[6]) : null };
  m = stem.match(MESA);
  if (m) return { number: null, posted: false, date: m[1], format: formatOf(m[2]), theme: m[3].trim(), slide: m[4] ? Number(m[4]) : null };
  m = stem.match(REELS);
  if (m) return { number: null, posted: !!m[1], date: m[1] ?? null, format: 'reels', theme: m[2].trim(), slide: m[3] ? 0 : null };
  return null;
}

/**
 * Nome padrão do squad para o arquivo `i` de `total` da peça: `NN[_postado][ - LL] Formato – Tema`, sem data. O LL entra
 * no carrossel (mesmo com uma lâmina só, enquanto as outras não chegam) e em peça de vários arquivos; no reels, a imagem
 * é a capa: `NN Reels – Tema – capa`.
 */
export function squadName(p: { number: number; format: PostFormat; theme: string }, i: number, total: number, ext: string, posted = false) {
  const nn = String(p.number).padStart(2, '0') + (posted ? '_postado' : '');
  const theme = safeName(p.theme).slice(0, 80) || 'Sem tema';
  if (p.format === 'reels') return `${nn} ${FORMAT_NAME.reels} – ${theme}${/\.(mp4|mov)$/i.test(ext) ? '' : ' – capa'}${ext.toLowerCase()}`;
  const ll = total > 1 || p.format === 'carrossel' ? ` - ${String(i + 1).padStart(2, '0')}` : '';
  return `${nn}${ll} ${FORMAT_NAME[p.format]} – ${theme}${ext.toLowerCase()}`;
}

const dirsIn = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
const filesIn = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => path.join(dir, e.name)); } catch { return []; } };
const byName = (a: string, b: string) => path.basename(a).localeCompare(path.basename(b), 'pt-BR', { numeric: true });

/** A pasta do mês do cliente no Drive (ou na pasta local, se o Drive não estiver configurado). */
export function monthDir(office: Office, client: Client, month: string) {
  const viaDrive = office.driveRoot ? path.join(office.driveRoot, clientDriveFolder(office.driveRoot, client)) : null;
  // sem a pasta do Drive no cadastro e com nome diferente da pasta ("Advogada Elaine Lima" × ELAINE LIMA ADVOCACIA): a pasta do cliente
  const base = viaDrive && existsSync(viaDrive) ? viaDrive : clientDir(office, client);
  if (!base || !existsSync(base)) return null;
  const want = clientPaths(base, layoutMap(office.rootPath)).abs('mes', { mes: month });
  if (existsSync(want)) return want;
  // pasta do mês com outro nome (`DEZEMBRO`, `2026-12 Dezembro` sem o cliente): a mesma que a Conferência lê
  return findMonthDirSync(path.dirname(want), month)?.dir ?? want;
}

/** Pasta de postados: o padrão é POSTADOS, mas a equipe também usa Postado/POSTADO. */
export const POSTED_DIR = /^POSTAD[OA]S?$/i;
/** A pasta de postados que já existe dentro de `dir` (para não criar uma segunda ao lado); se não há, POSTADOS. */
export function postedDirIn(dir: string) {
  // se houver mais de uma (Postado e POSTADOS), a que já tem arquivos
  const count = (d: string) => { try { return readdirSync(path.join(dir, d)).filter((f) => f !== 'desktop.ini').length; } catch { return 0; } };
  const found = dirsIn(dir).filter((d) => POSTED_DIR.test(d)).sort((a, b) => count(b) - count(a));
  return path.join(dir, found[0] ?? 'POSTADOS');
}

/** Os arquivos de mídia que contam como peças: raiz do mês, POSTADOS e a pasta de vídeos (com o POSTADOS dela). */
export function monthFiles(dir: string) {
  const out: string[] = [];
  const take = (d: string) => out.push(...filesIn(d).filter((f) => MEDIA.test(f) && !/^0+\s*mosaico/i.test(path.basename(f))));
  take(dir);
  for (const sub of dirsIn(dir)) {
    const full = path.join(dir, sub);
    if (POSTED_DIR.test(sub)) take(full);
    else if (/^V[ÍI]DEOS\b/i.test(sub)) { take(full); for (const s2 of dirsIn(full)) if (POSTED_DIR.test(s2)) take(path.join(full, s2)); }
  }
  return out.sort(byName);
}

const inPosted = (f: string) => /[\\/]POSTAD[OA]S?[\\/][^\\/]+$/i.test(f);
/** Peça solta: lâminas "Tema – 01", "Tema - 2", "Tema-03" ficam juntas. */
const looseStem = (f: string) => path.basename(f, path.extname(f)).replace(/\s*[–-]\s*\d{1,2}$/, '').replace(/\s*\(\d+\)$/, '').trim();

/** Agrupa os arquivos em peças e liga cada uma ao post do calendário que já tem esses arquivos. */
export function groupPieces(files: string[], posts: (Pick<ContentPost, 'id' | 'files' | 'date' | 'format' | 'theme' | 'number' | 'status'> & { deliveries?: ContentPost['deliveries'] })[] = []): MonthPiece[] {
  const groups = new Map<string, MonthPiece & { slides: Map<string, number> }>();
  for (const f of files) {
    const p = parseName(f);
    const posted = inPosted(f) || !!p?.posted;
    const key = p
      ? `${path.dirname(f).toLowerCase()}|${p.number ?? ''}|${p.date ?? ''}|${p.format ?? ''}|${p.theme.toLowerCase()}`
      : `${path.dirname(f).toLowerCase()}|solta|${looseStem(f).toLowerCase()}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, number: p?.number ?? null, date: p?.date ?? null, format: p?.format ?? null, theme: p?.theme ?? looseStem(f), files: [], posted, postId: null, loose: !p, slides: new Map() };
      groups.set(key, g);
    }
    g.files.push(f);
    g.slides.set(f, p?.slide ?? 1);
  }
  const lower = (s: string) => s.toLowerCase();
  const pieces = [...groups.values()].map(({ slides, ...g }) => {
    // capa do reels (slide 0) vem depois do vídeo; lâminas na ordem
    g.files.sort((a, b) => (slides.get(a) || 99) - (slides.get(b) || 99) || byName(a, b));
    // o post que tem esses arquivos, ou que os entregou pela Mesa (o nome não tem mais a data)
    const linked = posts.filter((x) => [...x.files, ...(x.deliveries ?? []).map((d) => d.to)].some((pf) => g.files.some((f) => lower(f) === lower(pf))));
    const post = linked.find((x) => x.status !== 'cancelado') ?? linked[0];
    if (post?.status === 'cancelado') {
      // tirada do calendário: fica em "Sem data" até ser arrastada de novo
      g.date = null;
    } else if (post) {
      g.postId = post.id;
      if (g.number == null) g.number = post.number;
      if (g.loose && post.theme) g.theme = post.theme;
      // a data do calendário vale mais que a do nome: arrastar para outro dia move a peça antes do "Aplicar na pasta"
      g.date = post.date;
      if (!g.format) g.format = post.format;
      if (post.status === 'postado') g.posted = true;
    }
    if (!g.format && g.files.length > 1 && g.files.every((f) => /\.(png|jpe?g|webp)$/i.test(f))) g.format = 'carrossel';
    if (!g.format && g.files.some((f) => /\.(mp4|mov)$/i.test(f))) g.format = 'reels';
    return g;
  });
  return pieces.sort((a, b) => Number(b.posted) - Number(a.posted) || (a.date ?? '9').localeCompare(b.date ?? '9') || (a.number ?? 999) - (b.number ?? 999) || a.theme.localeCompare(b.theme));
}

export function piecesOf(office: Office, client: Client, month: string) {
  const dir = monthDir(office, client, month);
  // os cancelados entram: são as peças que alguém tirou do calendário (ficam sem data mesmo com data no nome)
  const posts = all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', office.id, client.id);
  if (!dir || !existsSync(dir)) return { dir, pieces: [] as MonthPiece[] };
  return { dir, pieces: groupPieces(monthFiles(dir), posts) };
}

/**
 * Os nomes no padrão do squad para as peças com data. O número que a peça já tem (no nome ou no post do calendário)
 * nunca muda (a equipe decide quando renumerar); quem não tem número ganha o próximo livre, pela ordem das datas. Feed e
 * reels têm numerações separadas. As postadas ganham `_postado`. Nada muda de pasta.
 */
export function renamePlan(pieces: MonthPiece[]): { plan: RenamePlan[]; skipped: string[] } {
  // reels (vídeo e capa) ficam na pasta de vídeos, com numeração própria, separada da do feed
  const video = (p: MonthPiece) => p.files.some((f) => /\.(mp4|mov)$/i.test(f));
  const ok4 = (p: MonthPiece) => p.date && p.format && (!p.loose || p.postId);
  const byDate = (a: MonthPiece, b: MonthPiece) => a.date!.localeCompare(b.date!) || (a.number ?? 999) - (b.number ?? 999);
  const feed = pieces.filter((p) => ok4(p) && !video(p)).sort(byDate);
  const reels = pieces.filter((p) => ok4(p) && video(p)).sort(byDate);
  const plan: RenamePlan[] = [];
  const skipped: string[] = [];
  let n = Math.max(0, ...pieces.filter((p) => !video(p)).map((p) => p.number ?? 0));
  for (const p of feed) push(p, p.number ?? ++n, p.posted);
  let r = Math.max(0, ...pieces.filter(video).map((p) => p.number ?? 0));
  for (const p of reels) push({ ...p, format: 'reels' }, p.number ?? ++r, p.posted);
  function push(p: MonthPiece, number: number, isPosted: boolean) {
    p.files.forEach((f, i) => {
      const to = path.join(path.dirname(f), squadName({ number, format: p.format!, theme: p.theme }, i, p.files.length, path.extname(f), isPosted));
      if (path.resolve(to) !== path.resolve(f)) plan.push({ from: f, to });
    });
  }
  // dois arquivos para o mesmo nome, ou nome ocupado por arquivo que não vai sair do lugar
  const froms = new Set(plan.map((r) => r.from.toLowerCase()));
  const seen = new Set<string>();
  const ok = plan.filter((r) => {
    const t = r.to.toLowerCase();
    if (seen.has(t) || (existsSync(r.to) && !froms.has(t))) { skipped.push(`${path.basename(r.from)}: ${path.basename(r.to)} já existe`); return false; }
    seen.add(t);
    return true;
  });
  return { plan: ok, skipped };
}

/** Executa as trocas em duas fases (nome temporário e depois o final), para que uma cadeia A→B, B→C não colida. */
export function runRenames(plan: RenamePlan[]) {
  const done: RenamePlan[] = [];
  const tmp = plan.map((r) => ({ ...r, tmp: path.join(path.dirname(r.from), `.office-${uid()}${path.extname(r.from)}`) }));
  try {
    for (const r of tmp) { if (!existsSync(r.from)) throw new Error(`${path.basename(r.from)} não está mais na pasta.`); renameSync(r.from, r.tmp); }
    for (const r of tmp) {
      if (existsSync(r.to)) throw new Error(`${path.basename(r.to)} apareceu na pasta durante a troca.`);
      renameSync(r.tmp, r.to);
      done.push({ from: r.from, to: r.to });
    }
  } catch (e) {
    // volta o que já tinha mudado: finais para o nome original, temporários também
    for (const r of tmp) {
      if (existsSync(r.to) && done.some((d) => d.to === r.to) && !existsSync(r.from)) renameSync(r.to, r.from);
      else if (existsSync(r.tmp) && !existsSync(r.from)) renameSync(r.tmp, r.from);
    }
    throw e;
  }
  return done;
}

/** Troca os caminhos dos posts do calendário depois de renomear os arquivos. */
export function retargetPosts(officeId: string, clientId: string, renames: RenamePlan[]) {
  const map = new Map(renames.map((r) => [r.from.toLowerCase(), r.to]));
  const posts = all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', officeId, clientId);
  for (const p of posts) {
    const fix = (l: string[]) => l.map((f) => map.get(f.toLowerCase()) ?? f);
    const files = fix(p.files), finals = fix(p.finals);
    const deliveries = p.deliveries.map((d) => (map.has(d.to.toLowerCase()) ? { ...d, to: map.get(d.to.toLowerCase())! } : d));
    if (JSON.stringify([files, finals, deliveries]) !== JSON.stringify([p.files, p.finals, p.deliveries])) update('content_posts', p.id, { files, finals, deliveries });
  }
}

export function applyRenames(office: Office, client: Client, month: string, by: string) {
  // o nome novo não tem data: a peça com data só no nome antigo é ligada ao calendário antes, para não perder o dia.
  // Se o calendário já tem esse post (mesmo dia e tema, ainda sem arquivos), os arquivos vão para ele; senão nasce um.
  const key = (t: string) => safeName(t).toLowerCase().replace(/\s+/g, ' ');
  const { pieces: before } = piecesOf(office, client, month);
  for (const p of before) {
    if (!p.date || !p.format || p.postId || p.loose) continue;
    const posts = all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ? AND date = ?', office.id, client.id, p.date);
    const same = posts.find((x) => x.status !== 'cancelado' && !x.files.length && !x.deliveries.length && key(x.theme) === key(p.theme));
    if (same) {
      update('content_posts', same.id, { files: p.files, ...(same.number == null && p.number != null ? { number: p.number } : {}), updatedAt: now(), updatedBy: by });
      continue;
    }
    const row = assignPiece(office.id, client.id, { files: p.files, date: p.date, format: p.format, theme: p.theme, posted: p.posted }, by);
    if (row && typeof row !== 'string' && p.number != null) update('content_posts', row.id, { number: p.number });
  }
  const { pieces } = piecesOf(office, client, month);
  const { plan, skipped } = renamePlan(pieces);
  if (!plan.length) return { id: null, renamed: [] as RenamePlan[], skipped };
  const renamed = runRenames(plan);
  const id = uid();
  insert('folder_renames', { id, officeId: office.id, clientId: client.id, month, renames: renamed, createdAt: now(), createdBy: by, undoneAt: null } as never);
  retargetPosts(office.id, client.id, renamed);
  return { id, renamed, skipped };
}

/**
 * "Juntar como carrossel": as peças escolhidas viram um carrossel só, `NN - LL Carrossel – Tema`, na ordem em que vieram.
 * O número é o menor que as peças já têm; sem número, o próximo livre do feed. Só renomeia dentro da pasta de cada arquivo,
 * nunca sobrescreve e fica registrado para desfazer (mesmo registro do "Aplicar na pasta"). Se uma das peças já está no
 * calendário, o post dela passa a ser o carrossel.
 */
export function carouselPlan(pieces: MonthPiece[], files: string[], theme: string): { plan: RenamePlan[]; number: number; posted: boolean; postId: string | null } | string {
  const lower = (s: string) => s.toLowerCase();
  const want = files.map(lower);
  const chosen = pieces.filter((p) => p.files.some((f) => want.includes(lower(f))));
  if (!chosen.length) return 'Essas peças não estão mais na pasta do mês.';
  const ordered = [...new Set(files.flatMap((f) => chosen.find((p) => p.files.some((x) => lower(x) === lower(f)))?.files ?? []))];
  if (ordered.length < 2) return 'Escolha pelo menos duas imagens para o carrossel.';
  if (ordered.some((f) => !/\.(png|jpe?g|webp|heic|heif)$/i.test(f))) return 'Carrossel é só de imagens: tire o vídeo da seleção.';
  if (ordered.length > 20) return 'O Instagram aceita até 20 lâminas por carrossel.';
  const posted = chosen.every((p) => p.posted);
  if (!posted && chosen.some((p) => p.posted)) return 'Não dá para juntar peça postada com peça que ainda não foi ao ar.';
  const posts = [...new Set(chosen.map((p) => p.postId).filter(Boolean))] as string[];
  if (posts.length > 1) return 'Mais de uma dessas peças já está no calendário: tire as outras do calendário antes de juntar.';
  const name = safeName(theme).trim();
  if (!name) return 'Dê um tema ao carrossel.';
  const video = (p: MonthPiece) => p.files.some((f) => /\.(mp4|mov)$/i.test(f));
  const own = chosen.map((p) => p.number).filter((n): n is number => n != null);
  const number = own.length ? Math.min(...own) : Math.max(0, ...pieces.filter((p) => !video(p)).map((p) => p.number ?? 0)) + 1;
  const plan = ordered.map((f, i) => ({ from: f, to: path.join(path.dirname(f), squadName({ number, format: 'carrossel', theme: name }, i, ordered.length, path.extname(f), posted)) }))
    .filter((r) => path.resolve(r.to) !== path.resolve(r.from));
  const froms = new Set(plan.map((r) => lower(r.from)));
  const taken = plan.find((r) => existsSync(r.to) && !froms.has(lower(r.to)));
  if (taken) return `${path.basename(taken.to)} já existe na pasta: troque o tema.`;
  return { plan, number, posted, postId: posts[0] ?? null };
}

export function mergeCarousel(office: Office, client: Client, month: string, files: string[], theme: string, by: string) {
  const { pieces } = piecesOf(office, client, month);
  const res = carouselPlan(pieces, files, theme);
  if (typeof res === 'string') return res;
  const renamed = res.plan.length ? runRenames(res.plan) : [];
  const id = renamed.length ? uid() : null;
  if (id) insert('folder_renames', { id, officeId: office.id, clientId: client.id, month, renames: renamed, createdAt: now(), createdBy: by, undoneAt: null } as never);
  retargetPosts(office.id, client.id, renamed);
  if (res.postId) {
    const map = new Map(renamed.map((r) => [r.from.toLowerCase(), r.to]));
    const all2 = res.plan.length ? res.plan.map((r) => map.get(r.from.toLowerCase()) ?? r.from) : files;
    update('content_posts', res.postId, { files: all2, format: 'carrossel', theme: safeName(theme).trim().slice(0, 200), number: res.number, updatedAt: now(), updatedBy: by });
  }
  return { id, renamed, number: res.number };
}

export function undoRenames(officeId: string, id: string) {
  const row = one<{ id: string; clientId: string; renames: RenamePlan[]; undoneAt: string | null }>('SELECT * FROM folder_renames WHERE id = ? AND office_id = ?', id, officeId);
  if (!row) return 'Registro não encontrado.';
  if (row.undoneAt) return 'Essas trocas já foram desfeitas.';
  const back = row.renames.map((r) => ({ from: r.to, to: r.from }));
  const blocked = back.find((r) => !existsSync(r.from) || existsSync(r.to));
  if (blocked) return `Não dá para desfazer: ${path.basename(blocked.from)} mudou de lugar ou ${path.basename(blocked.to)} já existe.`;
  runRenames(back);
  retargetPosts(officeId, row.clientId, back);
  update('folder_renames', id, { undoneAt: now() });
  return { undone: back.length };
}

/** Liga uma peça da pasta a uma data do calendário: cria ou atualiza o post. `date: null` tira a peça do calendário. */
export function assignPiece(officeId: string, clientId: string, input: { files: string[]; date: string | null; format?: PostFormat | null; theme: string; posted?: boolean }, by: string) {
  const lower = (s: string) => s.toLowerCase();
  const posts = all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', officeId, clientId);
  const cur = posts.find((p) => p.files.some((pf) => input.files.some((f) => lower(f) === lower(pf))));
  if (input.date === null) {
    if (!cur) {
      // peça com data só no nome do arquivo: um post cancelado guarda que ela saiu do calendário
      const fromName = input.files.map((f) => parseName(f)?.date).find(Boolean);
      insert('content_posts', {
        id: uid(), officeId, clientId, demandId: null, date: fromName ?? now().slice(0, 10), format: input.format ?? 'estatico',
        theme: input.theme.slice(0, 200) || 'Sem tema', caption: '', notes: 'tirada do calendário na Gestão do mês', number: null,
        status: 'cancelado', tunning: 'feito', files: input.files, workDir: null, finals: [], deliveries: [], updatedAt: now(), updatedBy: by,
      } as never);
      return null;
    }
    if (cur.demandId || cur.deliveries.length) return 'Esta peça veio da produção do Office: mude a data dela pela Mesa ou pelo Calendário.';
    update('content_posts', cur.id, { status: 'cancelado', updatedAt: now(), updatedBy: by });
    return null;
  }
  if (!DATE.test(input.date)) return 'Data inválida.';
  const format = input.format ?? cur?.format ?? 'estatico';
  if (cur) {
    const status = cur.status === 'cancelado' ? (input.posted ? 'postado' : 'drive') : cur.status;
    update('content_posts', cur.id, { date: input.date, files: input.files, format, status, updatedAt: now(), updatedBy: by });
    return one<ContentPost>('SELECT * FROM content_posts WHERE id = ?', cur.id)!;
  }
  // a peça já está na pasta do mês: está pronta (tunning feito); postada se veio de POSTADOS
  const row: ContentPost = {
    id: uid(), officeId, clientId, demandId: null, date: input.date, format, theme: input.theme.slice(0, 200) || 'Sem tema',
    caption: '', notes: '', number: null, status: input.posted ? 'postado' : 'drive', tunning: 'feito', files: input.files,
    workDir: null, finals: [], deliveries: [], updatedAt: now(), updatedBy: by,
  };
  insert('content_posts', row as never);
  return row;
}

// ---------- checklist ----------

export const emptyMonth = (clientId: string, month: string): ClientMonth => ({ clientId, month, checks: {}, note: '', updatedAt: null, updatedBy: null });

export function monthOf(officeId: string, clientId: string, month: string): ClientMonth {
  const row = one<ClientMonth & { id: string }>('SELECT * FROM client_months WHERE office_id = ? AND client_id = ? AND month = ?', officeId, clientId, month);
  return row ? { clientId, month, checks: row.checks ?? {}, note: row.note ?? '', updatedAt: row.updatedAt, updatedBy: row.updatedBy } : emptyMonth(clientId, month);
}

/** Marca uma etapa (ou a nota geral) do mês de um cliente. */
export function saveCheck(officeId: string, clientId: string, month: string, patch: { step?: MonthStep; state?: CheckState; note?: string; monthNote?: string }, by: string) {
  if (!MONTH.test(month)) throw new Error('Mês inválido (use AAAA-MM).');
  if (patch.step && !MONTH_STEPS.includes(patch.step)) throw new Error('Etapa inválida.');
  if (patch.state && !CHECK_STATES.includes(patch.state)) throw new Error('Estado inválido.');
  const cur = one<{ id: string; checks: ClientMonth['checks']; note: string }>('SELECT * FROM client_months WHERE office_id = ? AND client_id = ? AND month = ?', officeId, clientId, month);
  const checks = { ...(cur?.checks ?? {}) };
  if (patch.step) {
    const prev: MonthCheck = checks[patch.step] ?? { state: 'pendente', note: '', by: null, at: null };
    checks[patch.step] = { state: patch.state ?? prev.state, note: patch.note !== undefined ? patch.note.slice(0, 300) : prev.note, by, at: now() };
  }
  const note = patch.monthNote !== undefined ? patch.monthNote.slice(0, 1000) : cur?.note ?? '';
  if (cur) update('client_months', cur.id, { checks, note, updatedAt: now(), updatedBy: by });
  else insert('client_months', { id: uid(), officeId, clientId, month, checks, note, updatedAt: now(), updatedBy: by } as never);
  return monthOf(officeId, clientId, month);
}

/** O que dá para saber sozinho: posts do mês por etapa, peças na pasta e fotos do ensaio. */
export function autoOf(office: Office, client: Client, month: string): MonthAuto {
  const posts = all<Pick<ContentPost, 'status' | 'files'>>("SELECT status, files FROM content_posts WHERE office_id = ? AND client_id = ? AND substr(date,1,7) = ? AND status != 'cancelado'", office.id, client.id, month);
  const at = (...s: string[]) => posts.filter((p) => s.includes(p.status)).length;
  let pecas = 0, fotosEnsaio = 0, pasta: string | null = null;
  try {
    const dir = monthDir(office, client, month);
    if (dir && existsSync(dir)) {
      pasta = dir;
      pecas = groupPieces(monthFiles(dir)).length;
      const ensaio = dirsIn(dir).find((d) => /^ENSAIOS?\b/i.test(d));
      if (ensaio) {
        const count = (d: string, depth: number): number => filesIn(d).filter((f) => IMAGE.test(f)).length + (depth ? dirsIn(d).reduce((n, s) => n + count(path.join(d, s), depth - 1), 0) : 0);
        fotosEnsaio = count(path.join(dir, ensaio), 2);
      }
    }
  } catch { /* Drive fora do ar: fica só o que está no banco */ }
  return {
    posts: posts.length,
    feitos: posts.filter((p) => p.files.length || ['aprovado', 'drive', 'programado', 'postado'].includes(p.status)).length,
    aprovados: at('aprovado', 'drive', 'programado', 'postado'),
    programados: at('programado', 'postado'),
    postados: at('postado'),
    pecas, fotosEnsaio, pasta,
  };
}

export const isMonth = (m: unknown): m is string => typeof m === 'string' && MONTH.test(m);
export const fileSize = (f: string) => { try { return statSync(f).size; } catch { return 0; } };

// ---------- postado: arquivos vão para POSTADOS ----------

/**
 * O nome do arquivo depois de postado, dentro de `POSTADOS/` da mesma pasta (raiz do mês ou pasta de vídeos):
 * `NN - LL …` vira `NN_postado - LL …` (sem data: pedido de 12/12/2026; nome antigo com data mantém a dele), `Reels – Tema` vira
 * `Reels – postado AAAA-MM-DD – Tema`, e o resto mantém o nome.
 */
export function postedName(file: string, date: string) {
  const ext = path.extname(file);
  const stem = path.basename(file, ext);
  const p = parseName(file);
  if (p?.posted) return path.basename(file);
  let m = stem.match(/^(\d{1,3})\s+(?:sem data\s+)?(.*)$/i);
  if (m && p?.number != null) return `${m[1]}_postado ${m[2]}${ext}`;
  m = stem.match(/^(Reels\s+[–-]\s+)(.*)$/i);
  if (m) return `${m[1]}postado ${date} – ${m[2]}${ext}`;
  return path.basename(file);
}

export function postedPlan(files: string[], date: string) {
  const plan: RenamePlan[] = [];
  const skipped: string[] = [];
  for (const f of files) {
    if (inPosted(f) || !existsSync(f)) continue;
    const to = path.join(postedDirIn(path.dirname(f)), postedName(f, date));
    if (existsSync(to) || plan.some((r) => r.to.toLowerCase() === to.toLowerCase())) { skipped.push(`${path.basename(f)}: já existe ${path.basename(to)} em POSTADOS`); continue; }
    plan.push({ from: f, to });
  }
  return { plan, skipped };
}

/** Move os arquivos da peça para POSTADOS. Nunca sobrescreve; fica registrado para desfazer. */
export function movePosted(officeId: string, clientId: string, files: string[], date: string, by: string) {
  const { plan, skipped } = postedPlan(files, date);
  if (!plan.length) return { id: null as string | null, renamed: [] as RenamePlan[], skipped };
  for (const d of new Set(plan.map((r) => path.dirname(r.to)))) mkdirSync(d, { recursive: true });
  const renamed = runRenames(plan);
  const id = uid();
  insert('folder_renames', { id, officeId, clientId, month: date.slice(0, 7), renames: renamed, createdAt: now(), createdBy: by, undoneAt: null } as never);
  retargetPosts(officeId, clientId, renamed);
  return { id, renamed, skipped };
}

/** Volta para a pasta do mês os arquivos que o Office moveu para POSTADOS (quem moveu à mão fica como está). */
export function undoPosted(officeId: string, clientId: string, files: string[]) {
  const want = new Set(files.map((f) => f.toLowerCase()));
  const rows = all<{ id: string; renames: RenamePlan[]; undoneAt: string | null }>('SELECT * FROM folder_renames WHERE office_id = ? AND client_id = ? AND undone_at IS NULL ORDER BY created_at DESC', officeId, clientId);
  const row = rows.find((r) => r.renames.some((x) => want.has(x.to.toLowerCase()) && /[\\/]POSTADOS[\\/]/i.test(x.to)));
  return row ? undoRenames(officeId, row.id) : null;
}
