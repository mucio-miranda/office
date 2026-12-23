import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { config } from '../config.ts';
import { brDay, cleanHandle } from './instagram.ts';
import { browserPath } from './reader.ts';

/**
 * Perfil do cliente no Instagram (foto, bio, seguidores e número de posts), da página pública, sem login e sem abrir
 * janela. É lido de novo a cada apresentação gerada; o histórico (`data/feed/perfil/<arroba>.json`) guarda os números da
 * primeira geração de cada mês, e é com eles que o mês seguinte se compara.
 */
export interface ProfileCount { month: string; day: string; followers: number; posts: number | null }
export interface Profile { handle: string; name: string; bio: string; readAt: string; followers: number; posts: number | null; history: ProfileCount[] }
export interface RawProfile { desc: string; title: string; exact: string; img: string }

/** "646", "1.234", "12,3 mil", "1,234" e "12.3K". `exact: false` quando o Instagram arredondou. */
export function parseCount(text: string, english = false): { n: number; exact: boolean } | null {
  const m = text.trim().match(/^([\d.,]+)\s*(mil|mi|k|m)?$/i);
  if (!m) return null;
  const unit = { mil: 1e3, k: 1e3, mi: 1e6, m: 1e6 }[(m[2] ?? '').toLowerCase()];
  const n = Number(unit ? (english ? m[1].replace(/,/g, '') : m[1].replace(/\./g, '').replace(',', '.')) : m[1].replace(/[.,]/g, ''));
  return Number.isFinite(n) ? { n: Math.round(n * (unit ?? 1)), exact: !unit } : null;
}

/** O que a página diz do perfil; null quando não dá para ler os seguidores (login, perfil que não existe). */
export function parseProfile(raw: RawProfile): Omit<Profile, 'handle' | 'readAt' | 'history'> | null {
  const english = /\bfollowers?\b/i.test(raw.desc);
  const num = '([\\d.,]+(?:\\s?(?:mil|mi|k|m)\\b)?)';
  const pick = (word: string) => { const m = raw.desc.match(new RegExp(`${num}\\s+(?:${word})\\b`, 'i')); return m ? parseCount(m[1], english) : null; };
  // o número exato fica no título do contador; o da descrição vem arredondado em perfil grande
  const followers = parseCount(raw.exact) ?? pick('seguidores|seguidor|followers|follower');
  if (!followers) return null;
  const posts = pick('posts|post|publicações|publicação');
  const bio = raw.desc.match(/\b(?:no|on) Instagram: "([\s\S]*)"\s*$/)?.[1] ?? '';
  return { name: raw.title.match(/^([\s\S]*?)\s*\(@/)?.[1]?.trim() ?? '', bio: bio.trim().slice(0, 400), followers: followers.n, posts: posts?.exact ? posts.n : null };
}

/** Quanto mudou desde a apresentação do mês anterior (a última que foi gerada). Na primeira, não há com o que comparar. */
export function growth(p: Pick<Profile, 'history' | 'followers' | 'posts'>, month: string): { since: string; followers: number; posts: number | null } | null {
  const old = p.history.filter((h) => h.month < month).sort((a, b) => a.month.localeCompare(b.month)).at(-1);
  return old ? { since: old.day, followers: p.followers - old.followers, posts: p.posts === null || old.posts === null ? null : p.posts - old.posts } : null;
}

const DIR = () => path.join(config.dataDir, 'feed', 'perfil');
const fileOf = (h: string, ext: string) => path.join(DIR(), `${h.toLowerCase()}.${ext}`);
export function cachedProfile(handleRaw: string | null | undefined): Profile | null {
  const h = cleanHandle(handleRaw ?? null);
  try { return h ? JSON.parse(readFileSync(fileOf(h, 'json'), 'utf8')) : null; } catch { return null; }
}
/** A foto entra na página já embutida: o endereço do Instagram vence em poucos dias. */
export function avatarOf(p: Profile): string | null {
  const f = fileOf(p.handle, 'jpg');
  return existsSync(f) ? `data:image/jpeg;base64,${readFileSync(f).toString('base64')}` : null;
}

export function saveProfile(handle: string, got: NonNullable<ReturnType<typeof parseProfile>>, avatar: Buffer | null, month: string | null, at = new Date()): Profile {
  const history = [...(cachedProfile(handle)?.history ?? [])];
  if (month && !history.some((h) => h.month === month)) history.push({ month, day: brDay(at.getTime()), followers: got.followers, posts: got.posts });
  const p: Profile = { handle, ...got, readAt: at.toISOString(), history };
  mkdirSync(DIR(), { recursive: true });
  if (avatar) writeFileSync(fileOf(handle, 'jpg'), avatar);
  writeFileSync(fileOf(handle, 'json'), JSON.stringify(p, null, 1));
  return p;
}

async function readNow(handle: string, month: string | null) {
  const b = await puppeteer.launch({ executablePath: browserPath(), headless: true, args: ['--lang=pt-BR'] });
  try {
    const page = await b.newPage();
    await page.goto(`https://www.instagram.com/${handle}/`, { waitUntil: 'domcontentloaded', timeout: 40_000 });
    await page.waitForSelector('header img', { timeout: 15_000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    // sem função com nome aqui dentro: o tsx/esbuild a embrulha num auxiliar que não existe na página
    const raw: RawProfile = await page.evaluate(() => ({
      desc: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
      title: document.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? '',
      exact: document.querySelector('header span[title]')?.getAttribute('title') ?? '',
      img: document.querySelector('header img')?.getAttribute('src') || document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '',
    }));
    const got = parseProfile(raw);
    if (!got) throw new Error('O Instagram não mostrou o perfil agora.');
    let avatar: Buffer | null = null;
    try {
      const r = await fetch(raw.img, { signal: AbortSignal.timeout(20_000) });
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && buf[0] === 0xff && buf[1] === 0xd8 && buf.length < 500_000) avatar = buf; // só JPEG
    } catch { /* fica a foto da leitura anterior */ }
    return saveProfile(handle, got, avatar, month);
  } finally { await b.close().catch(() => {}); }
}

let chain: Promise<unknown> = Promise.resolve();
/** Um perfil por vez, com pausa entre eles. `month`: a apresentação que está sendo gerada (entra no histórico). */
function readProfile(handle: string, month: string | null): Promise<Profile> {
  const run = chain.then(() => (process.env.OFFICE_NO_PROFILE ? Promise.reject(new Error('leitura desligada')) : readNow(handle, month)));
  chain = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, process.env.OFFICE_NO_PROFILE ? 0 : 3000)));
  return run;
}

/** Ao gerar a apresentação: lê agora. Se o Instagram não responder, vale a última leitura (ou nada). */
export async function profileForMonth(handleRaw: string | null | undefined, month: string): Promise<Profile | null> {
  const h = cleanHandle(handleRaw ?? null);
  return h ? readProfile(h, month).catch((e) => { console.warn(`[perfil] @${h}: ${(e as Error).message}`); return cachedProfile(h); }) : null;
}

const first = new Map<string, number>();
const busy = new Set<string>();
export const isReading = (handle: string | null) => !!handle && busy.has(handle);
/** Rascunho: lê em segundo plano quando ainda não há leitura ou ela tem mais de um dia (no máximo uma tentativa por hora). */
export function refreshDraft(handleRaw: string | null | undefined) {
  const h = cleanHandle(handleRaw ?? null), have = cachedProfile(h);
  if (!h || busy.has(h) || (have && Date.now() - Date.parse(have.readAt) < 86_400_000) || Date.now() - (first.get(h) ?? 0) < 3600_000) return;
  first.set(h, Date.now());
  busy.add(h);
  readProfile(h, null).catch((e) => console.warn(`[perfil] @${h}: ${(e as Error).message}`)).finally(() => busy.delete(h));
}
