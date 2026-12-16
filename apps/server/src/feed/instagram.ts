import type { FeedPost } from './core.ts';

/**
 * O que se tira da página pública do perfil (só o DOM da grade; a API interna `/api/v1/...` não é usada: é acesso não
 * autorizado). Funções puras, testadas: a data do `alt` das fotos e a data aproximada pelo código do post.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const EPOCH = 1314220021721n;

/** Dia (horário de Brasília) em que o código do post foi criado: `id >> 23` + época do Instagram. É a criação ou o agendamento. */
export function shortcodeDate(code: string) {
  let id = 0n;
  for (const ch of code.slice(0, 11)) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) return null;
    id = id * 64n + BigInt(i);
  }
  const ms = Number((id >> 23n) + EPOCH);
  return brDay(ms);
}

/** Dia no horário de Brasília (UTC-3, sem horário de verão desde 2019). */
export const brDay = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);

const EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Data de publicação no `alt` da imagem: "Photo by X on December 11, 2026" ou "Foto de X em 11 de dezembro de 2026". */
export function altDate(alt: string) {
  let m = alt.match(/\bon (January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (\d{4})/i);
  if (m) return `${m[3]}-${pad(EN.indexOf(m[1].toLowerCase()) + 1)}-${pad(Number(m[2]))}`;
  m = alt.match(/\bem (\d{1,2}) de (janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro) de (\d{4})/i);
  if (m) return `${m[3]}-${pad(PT.indexOf(m[2].toLowerCase().replace('marco', 'março')) + 1)}-${pad(Number(m[1]))}`;
  return null;
}

/** Item cru lido do DOM pela página do perfil. */
export interface RawGridItem { href: string; alt: string; src: string; labels: string[] }

export function toFeedPost(raw: RawGridItem): FeedPost | null {
  const m = raw.href.match(/\/(p|reel|tv)\/([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const code = m[2];
  const labels = raw.labels.join(' | ');
  const reel = m[1] !== 'p' || /\b(clip|clipe|reel|v[ií]deo)\b/i.test(labels);
  const carousel = /\b(carousel|carrossel|álbum|album)\b/i.test(labels);
  const fromAlt = altDate(raw.alt);
  const fromCode = shortcodeDate(code);
  const date = fromAlt ?? fromCode;
  if (!date) return null;
  return {
    code, url: `https://www.instagram.com/${m[1] === 'p' ? 'p' : 'reel'}/${code}/`,
    format: reel ? 'reels' : carousel ? 'carrossel' : 'estatico',
    date, approx: !fromAlt, pinned: /\b(pinned|fixad[ao])\b/i.test(labels),
    thumb: raw.src || null, alt: raw.alt,
  };
}

/**
 * Fixados pela posição: o Instagram põe os fixados (até 3) no começo da grade, fora da ordem de data. Um dos 3 primeiros
 * que é mais antigo que algum post que vem depois dele na grade só pode ser fixado. O ícone nem sempre vem no DOM, e sem
 * isso a leitura achava que já tinha chegado aos posts antigos e parava de rolar cedo demais. `posts` na ordem da grade.
 */
export function markPinned(posts: FeedPost[]): FeedPost[] {
  posts.slice(0, 3).forEach((p, i) => {
    if (!p.pinned && posts.slice(i + 1).some((q) => q.date > p.date)) p.pinned = true;
  });
  return posts;
}

/** O mais antigo dos posts lidos, fora os fixados (antes dele, nada foi conferido). */
export const oldestOf = (posts: FeedPost[]) => posts.filter((p) => !p.pinned).map((p) => p.date).sort()[0] ?? null;

/** Arroba limpa: tira @, link e barra; null se não parece um usuário do Instagram. */
export function cleanHandle(s: string | null | undefined) {
  const h = (s ?? '').trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '').replace(/\.$/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(h) ? h : null;
}
