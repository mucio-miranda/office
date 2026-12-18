import path from 'node:path';

/**
 * Leitor dos nomes de arquivo da pasta do mês para a Conferência de Feed. Entende o padrão de 18/12/2026 (dia primeiro, sem
 * número: `AAAA-MM-DD Formato – Tema – LL`, `AAAA-MM-DD_postado …`, `Formato – Tema – LL` sem dia), o de 17/12/2026 (ordem,
 * dia e lâmina: `NN AAAA-MM-DD - LL Formato – Tema`, `NN AAAA-MM-DD Formato – Tema`), o de 12/12/2026 (`NN - LL Formato – Tema`,
 * `NN Formato – Tema`, `NN_postado - …`) e todos os nomes antigos que ainda existem no Drive:
 *   `NN AAAA-MM-DD Formato – Tema – LL – com assinatura`   (data no meio, lâmina e versão no fim)
 *   `NN – AAAA-MM-DD Formato – Tema – LL`                  (travessão depois do número)
 *   `NN - LL AAAA-MM-DD Formato – Tema v2` / `NN - LL - AAAA-MM-DD Formato – Tema`
 *   `AAAA-MM-DD Formato – Tema – LL`                       (entrega da Mesa)
 *   `Formato – Tema 01 capa`                               (carrossel sem número nem data)
 *   `Reels – DD-MM TEMA - CAPA|FINAL`, `Reels NN – [capa – ]Tema`, `NN Reels – Tema – capa`, `DD.MM - TEMA - CLIENTE.mp4`
 *   `Story NN – Tema`, mosaicos (ignorados).
 * Função pura: não lê o disco.
 */

export type FeedFormat = 'estatico' | 'carrossel' | 'reels' | 'stopmotion' | 'story';

export interface FeedName {
  number: number | null;
  /** Data marcada no nome (AAAA-MM-DD), quando houver. */
  date: string | null;
  format: FeedFormat | null;
  theme: string;
  /** Lâmina do carrossel (número) ou nome da opção (`opção DSC01679`); null = peça de um arquivo só. */
  slide: string | null;
  /** Versão do mesmo arquivo: `com assinatura`, `sem logo`, `v2`, `Versão 1 cinza`… */
  variant: string | null;
  /** Capa de reels (imagem que acompanha o vídeo). */
  cover: boolean;
  posted: boolean;
}

const FORMAT_WORDS: [RegExp, FeedFormat][] = [
  [/^est[aá]tico$/i, 'estatico'], [/^carrossel$/i, 'carrossel'], [/^reels?$/i, 'reels'],
  [/^stop[\s-]?motion$/i, 'stopmotion'], [/^stor(y|ies)$/i, 'story'], [/^capa de reels$/i, 'reels'],
];
const FORMAT_RE = /^(Est[aá]tico|Carrossel|Reels?|Stop[\s-]?motion|Stor(?:y|ies)|Capa de reels)(?:\s+(\d{1,3}))?\s*(?:[–-]\s*|$)/i;
const VARIANT_RE = /^(com assinatura|sem assinatura|sem logo|com logo|vers[aã]o\b.*|v\d+|final|op[cç][aã]o final)$/i;
const SEP = /\s+[–-]\s+/;
const VIDEO = /\.(mp4|mov|m4v|webm)$/i;

export const formatWord = (w: string): FeedFormat | null => FORMAT_WORDS.find(([re]) => re.test(w.trim()))?.[1] ?? null;

/** Ano certo para uma data DD-MM sem ano: a mais perto do mês da pasta (dezembro + "02-01" = janeiro do ano seguinte). */
export function dayMonthDate(d: number, m: number, ctx: { year: number; month: number }) {
  if (d < 1 || d > 31 || m < 1 || m > 12) return null;
  let y = ctx.year;
  if (m - ctx.month > 6) y -= 1;
  else if (ctx.month - m > 6) y += 1;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Arquivo que não é post: legenda, roteiro, mosaico, atalho do Drive. */
export function notAPost(file: string) {
  const b = path.basename(file);
  if (!/\.(png|jpe?g|webp|heic|heif|mp4|mov|m4v|webm)$/i.test(b)) return true;
  return /mosaico/i.test(b) || b.startsWith('.') || /^desktop\.ini$/i.test(b);
}

export function parseFeedName(file: string, ctx: { year: number; month: number } = { year: new Date().getFullYear(), month: new Date().getMonth() + 1 }): FeedName | null {
  const ext = path.extname(file);
  let s = path.basename(file, ext).replace(/\s*\(\d+\)$/, '').replace(/\s+/g, ' ').trim();
  const out: FeedName = { number: null, date: null, format: null, theme: '', slide: null, variant: null, cover: false, posted: false };

  // Story NN – Tema
  let m = s.match(/^Stor(?:y|ies)\s+(\d{1,3})\s*[–-]\s*(.+)$/i);
  if (m) return { ...out, number: Number(m[1]), format: 'story', theme: m[2].trim() };

  // NN[_postado][ - LL]  (o LL só vale se vier logo depois e for seguido de espaço)
  m = s.match(/^(\d{1,3})(_postado)?(?:\s*[-–]\s*(\d{1,2})(?=\s))?(?=[\s–-])/i);
  if (m && !/^\d{1,2}[.-]\d{2}\b/.test(s)) {
    out.number = Number(m[1]);
    out.posted = !!m[2];
    if (m[3]) out.slide = String(Number(m[3]));
    s = s.slice(m[0].length).replace(/^\s*[-–]?\s*/, '');
  }
  // AAAA-MM-DD ou "sem data"
  m = s.match(/^(\d{4}-\d{2}-\d{2})(_postado)?\s*(?:[-–]\s*)?/i);
  if (m) {
    out.date = m[1];
    if (m[2]) out.posted = true;
    s = s.slice(m[0].length);
    // [NN ]AAAA-MM-DD - LL Formato
    const ll = out.slide == null ? s.match(/^(\d{1,2})\s+/) : null;
    if (ll && FORMAT_RE.test(s.slice(ll[0].length))) { out.slide = String(Number(ll[1])); s = s.slice(ll[0].length); }
  }
  else if ((m = s.match(/^sem data\s+/i))) s = s.slice(m[0].length);
  // DD.MM - TEMA (vídeo solto)
  if (!out.date && out.number == null && (m = s.match(/^(\d{1,2})[.](\d{1,2})\s*[-–]\s*/))) {
    out.date = dayMonthDate(Number(m[1]), Number(m[2]), ctx);
    s = s.slice(m[0].length);
  }
  // Formato (com o número do reels: "Reels 01 – Tema")
  m = s.match(FORMAT_RE);
  if (m) {
    out.format = formatWord(m[1]);
    if (/^capa de reels$/i.test(m[1])) out.cover = true;
    if (m[2] && out.number == null) out.number = Number(m[2]);
    s = s.slice(m[0].length).trim();
  }
  if (out.number == null && out.date == null && out.format == null) {
    // nada reconhecível: só vídeo solto conta (como reels sem data)
    if (!VIDEO.test(ext)) return null;
    out.format = 'reels';
  }

  // Tema: tira do fim capa/final, versão, lâmina e opção
  let parts = s.split(SEP).map((p) => p.trim()).filter(Boolean);
  // "Reels – 01-12 TEMA": a data DD-MM no começo do tema
  if (parts.length && !out.date && (m = parts[0].match(/^(\d{1,2})-(\d{1,2})\s+(.+)$/))) {
    out.date = dayMonthDate(Number(m[1]), Number(m[2]), ctx);
    parts[0] = m[3];
  }
  // "capa" no começo do tema: "Reels 01 – capa – Tema"
  if (parts.length > 1 && /^capa$/i.test(parts[0])) { out.cover = true; parts = parts.slice(1); }
  for (let guard = 0; parts.length > 1 && guard < 4; guard++) {
    const last = parts[parts.length - 1];
    if (/^capa$/i.test(last)) { out.cover = true; parts.pop(); continue; }
    if (/^final$/i.test(last) && VIDEO.test(ext)) { parts.pop(); continue; }
    if (VARIANT_RE.test(last)) { out.variant = out.variant ? `${last} ${out.variant}` : last; parts.pop(); continue; }
    // "Carrossel - Tema - 2 - Título da lâmina"
    if (out.format === 'carrossel' && out.slide == null && parts.length > 2 && /^\d{1,2}$/.test(parts[parts.length - 2]) && !/^\d{1,2}$/.test(last)) { out.slide = String(Number(parts[parts.length - 2])); parts.splice(-2); continue; }
    if ((m = last.match(/^(?:slide|l[aâ]mina|card)[\s-]*(\d{1,2})$/i)) && out.slide == null) { out.slide = String(Number(m[1])); parts.pop(); continue; }
    if (/^\d{1,2}$/.test(last) && out.slide == null) { out.slide = String(Number(last)); parts.pop(); continue; }
    if ((m = last.match(/^op[cç][aã]o\s+(.+)$/i)) && out.slide == null) { out.slide = `opção ${m[1]}`; parts.pop(); continue; }
    break;
  }
  // "Fui intimado – Fui intimado": o tema repetido pela pasta e pelo arquivo
  let theme = parts.filter((x, i) => !i || themeKey(x) !== themeKey(parts[i - 1])).join(' – ');
  // "Tema v2" no fim
  if ((m = theme.match(/^(.+?)\s+(v\d+)$/i))) { theme = m[1]; out.variant = out.variant ?? m[2]; }
  // carrossel sem número: "Cardápio de Natal 01 capa"
  if (out.slide == null && out.format === 'carrossel' && out.number == null && out.date == null && (m = theme.match(/^(.+?)\s+(\d{2})(?:\s+(.+))?$/))) {
    theme = m[1];
    out.slide = String(Number(m[2]));
  }
  if (!out.format && VIDEO.test(ext)) out.format = 'reels';
  // imagem ao lado de vídeo de reels = capa
  if ((out.format === 'reels' || out.format === 'stopmotion') && !VIDEO.test(ext)) out.cover = true;
  out.theme = theme.trim() || 'Sem tema';
  return out;
}

/** Tema normalizado para agrupar e comparar (sem acento, minúsculas, espaços simples). */
export const themeKey = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
