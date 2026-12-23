import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import type { CheckState, Client, ClientMonth, ContentPost, MonthAuto, MonthCheck, MonthPiece, MonthRow, MonthStep, Office, PostFormat, RenamePlan } from '@office/shared';
import { CHECK_STATES, MONTH_STEPS } from '@office/shared';
import { all, db, insert, now, one, update } from '../db.ts';
import { clientDir } from './folder.ts';
import { clientDriveFolder } from './drive.ts';
import { clientPaths, layoutMap } from './layout.ts';
import { postFileName, safeName } from './deliver.ts';
import { findMonthDirSync } from '../feed/scan.ts';
import { moveHashes } from '../feed/hash.ts';
import { parseFeedName, themeKey } from '../feed/names.ts';

/**
 * Gestão mensal do squad: a checklist de cada cliente no mês e as peças da pasta do mês ligadas às datas do calendário.
 *
 * A pasta do mês segue o padrão do squad (18/12/2026: o dia marcado no calendário primeiro, sem número de ordem):
 *   `AAAA-MM-DD Formato – Tema[ – LL].ext`  (LL é a lâmina, no carrossel; peça sem dia fica `Formato – Tema`)
 *   `AAAA-MM-DD Reels – Tema.mp4` + `AAAA-MM-DD Reels – Tema – capa.png`
 *   `POSTADOS/AAAA-MM-DD_postado Formato – Tema.ext`
 * Os nomes com número na frente (`NN AAAA-MM-DD - LL Formato – Tema`, `NN - LL Formato – Tema`, `NN_postado …`) continuam
 * sendo lidos; "Organizar nomes" os passa para o padrão novo.
 *   `RESERVAS/`, `DESCARTADAS/`, `ENSAIOS – Mês/` e `VÍDEOS – Mês/` (com `Reels – … .mp4` e a `… – capa.jpg`).
 * A entrega automática da Mesa grava no padrão novo; a de antes de 12/12/2026 (`AAAA-MM-DD Formato – Tema – NN.ext`) também é lida.
 * Trocar nomes (order.ts e reorder.ts) só renomeia dentro da própria pasta, nunca sobrescreve e fica registrado para desfazer.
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
// NN[_postado] AAAA-MM-DD[ - LL] Formato – Tema[ – capa] (padrão desde 17/12/2026; sem LL nem capa, o SQUAD lê igual)
const DIA = new RegExp(`^(\\d{1,3})(_postado)?\\s+(\\d{4}-\\d{2}-\\d{2})(?:\\s+-\\s+(\\d{1,2}))?\\s+(${FORMATS})\\s+[–-]\\s+(.+?)(\\s+[–-]\\s+capa)?(?:\\s*\\(\\d+\\))?$`, 'i');
// NN - LL - AAAA-MM-DD Formato – Tema (transição usada em dezembro de 2026)
const HIBRIDO = new RegExp(`^(\\d{1,3})\\s+-\\s+(\\d{1,2})\\s+-\\s+(\\d{4}-\\d{2}-\\d{2})\\s+(${FORMATS})\\s+[–-]\\s+(.+?)(?:\\s*\\(\\d+\\))?$`, 'i');
// NN[_postado] [AAAA-MM-DD|sem data] Formato – Tema[ – LL]
const SQUAD = new RegExp(`^(\\d{1,3})(_postado)?\\s+(?:(\\d{4}-\\d{2}-\\d{2})|sem data)?\\s*(${FORMATS})\\s+[–-]\\s+(.+?)(?:\\s+[–-]\\s+(\\d{1,2}))?(?:\\s*\\(\\d+\\))?$`, 'i');
// AAAA-MM-DD[_postado][ - LL] Formato – Tema[ – LL][ – capa] (padrão desde 18/12/2026 e entrega da Mesa)
const DATA = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})(_postado)?(?:\\s+-\\s+(\\d{1,2}))?\\s+(${FORMATS})\\s+[–-]\\s+(.+?)(?:\\s+[–-]\\s+(\\d{1,2}))?(\\s+[–-]\\s+capa)?(?:\\s*\\(\\d+\\))?$`, 'i');
// Formato – Tema[ – LL][ – capa] (peça ainda sem dia)
const SEM = new RegExp(`^(${FORMATS})\\s+[–-]\\s+(.+?)(?:\\s+[–-]\\s+(\\d{1,2}))?(\\s+[–-]\\s+capa)?(?:\\s*\\(\\d+\\))?$`, 'i');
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
  m = stem.match(DIA);
  if (m && (m[4] || m[7])) return { number: Number(m[1]), posted: !!m[2], date: m[3], format: formatOf(m[5]), theme: m[6].trim(), slide: m[7] ? 0 : Number(m[4]) };
  m = stem.match(HIBRIDO);
  if (m) return { number: Number(m[1]), posted: false, date: m[3], format: formatOf(m[4]), theme: m[5].trim(), slide: Number(m[2]) };
  m = stem.match(SQUAD);
  if (m) return { number: Number(m[1]), posted: !!m[2], date: m[3] ?? null, format: formatOf(m[4]), theme: m[5].trim(), slide: m[6] ? Number(m[6]) : null };
  m = stem.match(DATA);
  if (m) return { number: null, posted: !!m[2], date: m[1], format: formatOf(m[4]), theme: m[5].trim(), slide: m[7] ? 0 : m[3] ? Number(m[3]) : m[6] ? Number(m[6]) : null };
  m = stem.match(REELS);
  if (m) return { number: null, posted: !!m[1], date: m[1] ?? null, format: 'reels', theme: m[2].trim(), slide: m[3] ? 0 : null };
  m = stem.match(SEM);
  if (m) return { number: null, posted: false, date: null, format: formatOf(m[1]), theme: m[2].trim(), slide: m[4] ? 0 : m[3] ? Number(m[3]) : null };
  return null;
}

/**
 * Nome padrão do squad para o arquivo `i` de `total` da peça: `AAAA-MM-DD Formato – Tema[ – LL]` (ver `postFileName`). A
 * data é o dia marcado no calendário do Office (pedido do dono, 17 e 18/12/2026: a social media vê o dia no nome e a pasta
 * fica na ordem de postagem). O LL entra no carrossel (mesmo com uma lâmina só, enquanto as outras não chegam).
 */
export const squadName = postFileName;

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
      // a data do calendário vale mais que a do nome: arrastar para outro dia move a peça mesmo antes de o nome acompanhar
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

/** Executa as trocas em duas fases (nome temporário e depois o final), para que uma cadeia A→B, B→C não colida. */
export function runRenames(plan: RenamePlan[]) {
  const done: RenamePlan[] = [];
  const tmp = plan.map((r) => ({ ...r, tmp: path.join(path.dirname(r.from), `.office-${uid()}${path.extname(r.from)}`) }));
  try {
    for (const r of tmp) {
      if (!existsSync(r.from)) throw new Error(`${path.basename(r.from)} não está mais na pasta.`);
      // nome livre: vai direto (no Drive cada troca custa); ocupado por outro da lista, espera no nome temporário
      if (existsSync(r.to)) renameSync(r.from, r.tmp);
      else { renameSync(r.from, r.to); done.push({ from: r.from, to: r.to }); }
    }
    for (const r of tmp) {
      if (!existsSync(r.tmp)) continue;
      if (existsSync(r.to)) throw new Error(`${path.basename(r.to)} apareceu na pasta durante a troca.`);
      renameSync(r.tmp, r.to);
      done.push({ from: r.from, to: r.to });
    }
  } catch (e) {
    // volta o que já tinha mudado: finais para o nome original, temporários também
    // (em dois passos: numa troca, o nome original de um é o final do outro)
    for (const r of tmp) if (done.some((d) => d.from === r.from) && existsSync(r.to) && !existsSync(r.tmp)) renameSync(r.to, r.tmp);
    for (const r of tmp) if (existsSync(r.tmp) && !existsSync(r.from)) renameSync(r.tmp, r.from);
    throw e;
  }
  moveHashes(done);
  return done;
}

/** Troca os caminhos (e o número, que está no nome) dos posts do calendário depois de renomear os arquivos. */
export function retargetPosts(officeId: string, clientId: string, renames: RenamePlan[]) {
  const map = new Map(renames.map((r) => [r.from.toLowerCase(), r.to]));
  const posts = all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', officeId, clientId);
  for (const p of posts) {
    const fix = (l: string[]) => l.map((f) => map.get(f.toLowerCase()) ?? f);
    const files = fix(p.files), finals = fix(p.finals);
    const deliveries = p.deliveries.map((d) => (map.has(d.to.toLowerCase()) ? { ...d, to: map.get(d.to.toLowerCase())! } : d));
    if (JSON.stringify([files, finals, deliveries]) === JSON.stringify([p.files, p.finals, p.deliveries])) continue;
    const hit = [...p.files, ...p.deliveries.map((d) => d.to)].map((f) => map.get(f.toLowerCase())).find(Boolean);
    update('content_posts', p.id, { files, finals, deliveries, number: (hit && parseFeedName(hit)?.number) || p.number });
  }
}

/** O que uma mudança no mês pode alterar num post; é o que o desfazer devolve. */
const TRACKED = ['date', 'format', 'theme', 'number', 'status', 'files', 'finals', 'deliveries', 'scheduledAt'] as const;
type TrackedKey = (typeof TRACKED)[number];
type Tracked = Partial<Pick<ContentPost, TrackedKey>>;
interface PostChange { id: string; created?: boolean; before: Tracked; after: Tracked }

export const postSnapshot = (officeId: string, clientId: string) =>
  new Map(all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', officeId, clientId).map((p) => [p.id, p]));

/** Registra nomes e posts que mudaram desde `before`, para desfazer tudo junto. Sem mudança, não registra nada. */
export function saveRenames(officeId: string, clientId: string, month: string, renames: RenamePlan[], before: Map<string, ContentPost>, by: string) {
  const posts: PostChange[] = [];
  for (const [id, cur] of postSnapshot(officeId, clientId)) {
    const old = before.get(id);
    const keys = TRACKED.filter((k) => !old || JSON.stringify(old[k]) !== JSON.stringify(cur[k]));
    if (!keys.length) continue;
    const pick = (p: ContentPost) => Object.fromEntries(keys.map((k) => [k, p[k]])) as Tracked;
    posts.push({ id, ...(old ? {} : { created: true }), before: old ? pick(old) : {}, after: pick(cur) });
  }
  if (!renames.length && !posts.length) return null;
  const id = uid();
  insert('folder_renames', { id, officeId, clientId, month, renames, posts, createdAt: now(), createdBy: by, undoneAt: null } as never);
  return id;
}

/**
 * Liga ao calendário a peça que só tinha a data no nome do arquivo. Se o calendário já tem esse post (mesmo dia e tema,
 * ainda sem arquivos), os arquivos vão para ele; senão nasce um.
 */
export function linkPiece(officeId: string, clientId: string, p: { files: string[]; date: string; format: PostFormat; theme: string; number: number | null }, by: string) {
  const key = (t: string) => safeName(t).toLowerCase().replace(/\s+/g, ' ');
  const posts = all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ? AND date = ?', officeId, clientId, p.date);
  const same = posts.find((x) => x.status !== 'cancelado' && !x.files.length && !x.deliveries.length && key(x.theme) === key(p.theme));
  if (same) {
    update('content_posts', same.id, { files: p.files, ...(same.number == null && p.number != null ? { number: p.number } : {}), updatedAt: now(), updatedBy: by });
    return;
  }
  const row = assignPiece(officeId, clientId, { files: p.files, date: p.date, format: p.format, theme: p.theme }, by);
  if (row && typeof row !== 'string' && p.number != null) update('content_posts', row.id, { number: p.number });
}

/**
 * "Juntar como carrossel": as peças escolhidas viram um carrossel só, `[AAAA-MM-DD ]Carrossel – Tema – LL`, na ordem em que
 * vieram. Com `primary`, a primeira peça manda: o dia é o dela, e as outras podem estar no calendário (saem de lá). Só
 * renomeia dentro da pasta de cada arquivo e nunca sobrescreve.
 */
export function carouselPlan(pieces: MonthPiece[], files: string[], theme: string, primary = false): { plan: RenamePlan[]; files: string[]; postId: string | null; absorbed: string[] } | string {
  const lower = (s: string) => s.toLowerCase();
  const pieceOf = (f: string) => pieces.find((p) => p.files.some((x) => lower(x) === lower(f)));
  if (files.some((f) => !pieceOf(f))) return 'Uma dessas peças não está mais na pasta do mês. Atualize a página e tente de novo.';
  const chosen = [...new Set(files.map((f) => pieceOf(f)!))];
  const ordered = [...new Set(files.flatMap((f) => pieceOf(f)!.files))];
  if (ordered.length < 2) return 'Escolha pelo menos duas imagens para o carrossel.';
  if (ordered.some((f) => !/\.(png|jpe?g|webp|heic|heif)$/i.test(f))) return 'Carrossel é só de imagens: tire o vídeo da seleção.';
  if (ordered.length > 20) return 'O Instagram aceita até 20 lâminas por carrossel.';
  if (new Set(ordered.map((f) => lower(path.dirname(f)))).size > 1) return 'As peças do carrossel precisam estar na mesma pasta.';
  const posted = chosen.every((p) => p.posted);
  if (!posted && chosen.some((p) => p.posted)) return 'Não dá para juntar peça postada com peça que ainda não foi ao ar.';
  // "com assinatura" e "sem logo" da mesma lâmina virariam duas lâminas repetidas
  const seen = new Set<string>();
  for (const f of ordered) {
    const p = parseFeedName(f);
    if (!p) continue;
    const k = `${p.number}|${themeKey(p.theme)}|${p.slide ?? ''}`;
    if (p.variant && seen.has(k)) return `${path.basename(f)} é outra versão de uma lâmina que já está no carrossel: deixe só uma versão na pasta antes de juntar.`;
    seen.add(k);
  }
  const posts = [...new Set(chosen.map((p) => p.postId).filter(Boolean))] as string[];
  if (posts.length > 1 && !primary) return 'Mais de uma dessas peças já está no calendário: tire as outras do calendário antes de juntar.';
  const postId = primary ? chosen[0].postId : posts[0] ?? null;
  const name = safeName(theme).trim();
  if (!name) return 'Dê um tema ao carrossel.';
  const date = (postId ? chosen.find((p) => p.postId === postId) : chosen[0])?.date ?? null;
  const targets = ordered.map((f, i) => path.join(path.dirname(f), squadName({ date, format: 'carrossel', theme: name }, i, ordered.length, path.extname(f), posted)));
  const plan = ordered.map((from, i) => ({ from, to: targets[i] })).filter((r) => path.resolve(r.to) !== path.resolve(r.from));
  const froms = new Set(plan.map((r) => lower(r.from)));
  const taken = plan.find((r) => existsSync(r.to) && !froms.has(lower(r.to)));
  if (taken) return `${path.basename(taken.to)} já existe na pasta: troque o tema.`;
  return { plan, files: targets, postId, absorbed: posts.filter((id) => id !== postId) };
}

/** Junta de verdade: renomeia e acerta os posts. Quem chama grava o registro para desfazer (`saveRenames`). */
export function mergeCarousel(office: Office, client: Client, month: string, files: string[], theme: string, primary: boolean, by: string) {
  const { pieces } = piecesOf(office, client, month);
  const res = carouselPlan(pieces, files, theme, primary);
  if (typeof res === 'string') return res;
  for (const id of res.absorbed) {
    const p = one<ContentPost>('SELECT * FROM content_posts WHERE id = ?', id);
    if (p?.status === 'programado') return `"${p.theme}" já está agendado: desmarque o agendamento dele antes de juntar.`;
  }
  const renamed = res.plan.length ? runRenames(res.plan) : [];
  retargetPosts(office.id, client.id, renamed);
  const at = { updatedAt: now(), updatedBy: by };
  // a peça absorvida virou lâmina: o post dela sai do calendário sem levar os arquivos
  for (const id of res.absorbed) update('content_posts', id, { status: 'cancelado', files: [], deliveries: [], ...at });
  if (res.postId) update('content_posts', res.postId, { files: res.files, format: 'carrossel', theme: safeName(theme).trim().slice(0, 200), ...at });
  return { renamed, files: res.files };
}

export function undoRenames(officeId: string, id: string) {
  const row = one<{ id: string; clientId: string; renames: RenamePlan[]; posts: PostChange[]; undoneAt: string | null }>('SELECT * FROM folder_renames WHERE id = ? AND office_id = ?', id, officeId);
  if (!row) return 'Registro não encontrado.';
  if (row.undoneAt) return 'Essas trocas já foram desfeitas.';
  const back = row.renames.map((r) => ({ from: r.to, to: r.from }));
  const froms = new Set(back.map((r) => r.from.toLowerCase()));
  // numa troca (03 vira 04 e 04 vira 03) o nome antigo está ocupado por um arquivo que também volta
  const blocked = back.find((r) => !existsSync(r.from) || (existsSync(r.to) && !froms.has(r.to.toLowerCase())));
  if (blocked) return `Não dá para desfazer: ${path.basename(blocked.from)} mudou de lugar ou ${path.basename(blocked.to)} já existe.`;
  // o post volta ao que era campo por campo, e só no que ninguém mexeu depois
  const cur = postSnapshot(officeId, row.clientId);
  const same = (p: ContentPost, c: PostChange, k: TrackedKey) => JSON.stringify(p[k]) === JSON.stringify(c.after[k]);
  const changes = row.posts.flatMap((c) => { const p = cur.get(c.id); return p ? [{ c, p }] : []; });
  const restore = changes.filter(({ c }) => !c.created)
    .map(({ c, p }) => ({ id: c.id, patch: Object.fromEntries((Object.keys(c.before) as TrackedKey[]).filter((k) => same(p, c, k)).map((k) => [k, c.before[k]])) }));
  const gone = changes.filter(({ c, p }) => c.created && !p.caption && TRACKED.every((k) => same(p, c, k))).map(({ c }) => c.id);
  if (back.length) runRenames(back);
  retargetPosts(officeId, row.clientId, back);
  for (const r of restore) update('content_posts', r.id, { ...r.patch, updatedAt: now() });
  // o post que a própria ação criou (a peça não tinha dia) some do banco, e a peça volta a ficar sem dia
  for (const pid of gone) db.prepare('DELETE FROM content_posts WHERE id = ? AND office_id = ?').run(pid, officeId);
  update('folder_renames', id, { undoneAt: now() });
  return { undone: back.length };
}

/** Liga uma peça da pasta a uma data do calendário: cria ou atualiza o post. `date: null` tira a peça do calendário. */
export function assignPiece(officeId: string, clientId: string, input: { files: string[]; date: string | null; format?: PostFormat | null; theme: string; posted?: boolean }, by: string) {
  const lower = (s: string) => s.toLowerCase();
  const posts = all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', officeId, clientId);
  const has = (list: string[]) => list.some((pf) => input.files.some((f) => lower(f) === lower(pf)));
  // o post vivo vale mais que o cancelado; peça entregue pela Mesa é achada pelo caminho da entrega
  const linked = posts.filter((p) => has(p.files) || has(p.deliveries.map((d) => d.to)));
  const cur = linked.find((p) => p.status !== 'cancelado') ?? linked[0];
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
    update('content_posts', cur.id, { date: input.date, ...(has(cur.files) ? { files: input.files } : {}), format, status, updatedAt: now(), updatedBy: by });
    return one<ContentPost>('SELECT * FROM content_posts WHERE id = ?', cur.id)!;
  }
  // a peça já está na pasta do mês: está pronta (tunning feito); postada se veio de POSTADOS
  const row: ContentPost = {
    id: uid(), officeId, clientId, demandId: null, date: input.date, format, theme: input.theme.slice(0, 200) || 'Sem tema',
    caption: '', notes: '', number: parseFeedName(input.files[0])?.number ?? null, status: input.posted ? 'postado' : 'drive', tunning: 'feito', files: input.files,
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

/** O que o cliente respondeu na apresentação do mês. Resposta a uma versão antiga da peça não conta. */
export function clientReply(officeId: string, clientId: string, month: string): MonthRow['cliente'] {
  const row = one<{ posts: { id: string }[]; answers: { id: string; r: 'ok' | 'fix'; old?: boolean }[] }>('SELECT posts, answers FROM presentations WHERE office_id = ? AND client_id = ? AND month = ? AND sent_at IS NOT NULL', officeId, clientId, month);
  if (!row) return null;
  const valid = row.answers.filter((a) => !a.old && row.posts.some((p) => p.id === a.id));
  return { enviados: row.posts.length, aprovados: valid.filter((a) => a.r === 'ok').length, ajustes: valid.filter((a) => a.r === 'fix').length };
}

export const isMonth = (m: unknown): m is string => typeof m === 'string' && MONTH.test(m);
export const fileSize = (f: string) => { try { return statSync(f).size; } catch { return 0; } };

// ---------- postado: arquivos vão para POSTADOS ----------

/**
 * O nome do arquivo depois de postado, dentro de `POSTADOS/` da mesma pasta (raiz do mês ou pasta de vídeos):
 * `AAAA-MM-DD …` vira `AAAA-MM-DD_postado …`, `NN … ` vira `NN_postado …` (a data que o nome já tem fica), `Reels – Tema`
 * vira `Reels – postado AAAA-MM-DD – Tema`, e o resto mantém o nome.
 */
export function postedName(file: string, date: string) {
  const ext = path.extname(file);
  const stem = path.basename(file, ext);
  const p = parseName(file);
  if (p?.posted) return path.basename(file);
  let m = stem.match(/^(\d{4}-\d{2}-\d{2})\s+(.*)$/);
  if (m && p) return `${m[1]}_postado ${m[2]}${ext}`;
  m = stem.match(/^(\d{1,3})\s+(?:sem data\s+)?(.*)$/i);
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
