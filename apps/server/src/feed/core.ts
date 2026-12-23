import path from 'node:path';
import { type FeedFormat, notAPost, parseFeedName, themeKey } from './names.ts';
import { addDays, calendarDays, workdays, workdaysSince } from './workdays.ts';

/**
 * Conferência de Feed: estoque do Drive × calendário × feed real do Instagram, calculada só por script.
 *
 * Regra da casa (14/12/2026): a prova de que uma peça foi ao ar é o CONTEÚDO dela aparecer no perfil (comparação das
 * imagens), nunca a data do nome do arquivo nem a pasta POSTADO. Estoque = peça pronta que não está no feed. Sem a leitura
 * do feed, o que está em POSTADO conta como postado "pela pasta", marcado como não conferido.
 *
 * Tudo aqui é puro (sem disco nem rede): a varredura do Drive (scan.ts), a leitura do perfil (reader.ts) e as impressões
 * das imagens (hash.ts) entram prontas.
 */

export type FolderKind = 'raiz' | 'postado' | 'agendado';
export interface DriveFile { path: string; /** Mês da pasta (AAAA-MM). */ month: string; kind: FolderKind; /** Data marcada no calendário do Office. */ calendarDate?: string | null }

export type Letter = 'E' | 'C' | 'R';
export const LETTER: Record<Exclude<FeedFormat, 'story'>, Letter> = { estatico: 'E', carrossel: 'C', reels: 'R', stopmotion: 'R' };
export const isVideoFormat = (f: FeedFormat | null) => f === 'reels' || f === 'stopmotion';

export interface Piece {
  key: string;
  month: string;
  kind: FolderKind;
  number: number | null;
  date: string | null;
  format: Exclude<FeedFormat, 'story'> | null;
  theme: string;
  files: string[];
  /** Arquivos para comparar com o feed: a 1ª lâmina (com as versões dela) ou a capa do reels; o vídeo, se não houver capa. */
  probe: string[];
  /** Lâminas do carrossel que faltam na sequência (só a 01 = carrossel incompleto). */
  missing: number[];
  slides: number;
  /** Impressões (dHash) dos arquivos de `probe`, quando já calculadas. */
  hashes?: (string | null)[];
  /** Impressões finas (hash.ts, `fineFile`) na mesma ordem de `hashes`; vídeo fica sem (null). */
  fines?: (string | null)[];
  /**
   * Carrossel: um arquivo de cada uma das outras lâminas (ou opções). A equipe às vezes posta as lâminas como posts
   * separados, em dias diferentes (Bolo de Mãe, dezembro de 2026); cada uma acha o seu post pelo conteúdo. Até duas
   * versões por lâmina (com e sem assinatura), como na 1ª.
   */
  slideProbe?: string[][];
  slideHashes?: (string | null)[][];
  slideFines?: (string | null)[][];
  /**
   * Vídeo sem capa: outros quadros (segundos 0, 2 e 3; o `probe` já é o do segundo 1). A capa no Instagram costuma ser
   * outro momento do vídeo (Bolo de Mãe, 18/12/2026: "Bolo de morango" a 13 bits no segundo 1 e a 1 bit no segundo 2).
   */
  videoFrames?: string[];
}

export interface FeedPost {
  code: string;
  url: string;
  format: Exclude<FeedFormat, 'story'>;
  /** Dia (AAAA-MM-DD, horário de Brasília). */
  date: string;
  /** Data do código do post (reels): é a de criação ou agendamento, não necessariamente a de publicação. */
  approx: boolean;
  pinned: boolean;
  thumb: string | null;
  alt: string;
  hash?: string | null;
}

export interface FeedSnapshot {
  handle: string;
  readAt: string;
  posts: FeedPost[];
  /** Post mais antigo lido (fora os fixados): antes dele, o feed não foi conferido. */
  oldest: string | null;
  error?: string | null;
  needsLogin?: boolean;
}

// ---------- agrupar arquivos em peças ----------

const VARIANT_RANK = (v: string | null) => (v == null ? 1 : /com (assinatura|logo)/i.test(v) ? 0 : /sem logo|sem assinatura/i.test(v) ? 2 : 3);
const isVideo = (f: string) => /\.(mp4|mov|m4v|webm)$/i.test(f);
const VIDEO_SECONDS = [0, 2, 3];
/** Um quadro do vídeo em outro segundo: `arquivo|t=2` (o `|` não existe em nome de arquivo do Windows); hash.ts entende. */
export const videoFrame = (file: string, t: number) => `${file}|t=${t}`;

export function groupFiles(files: DriveFile[]): Piece[] {
  type G = Piece & { meta: { file: string; slide: string | null; variant: string | null; cover: boolean }[] };
  const groups = new Map<string, G>();
  for (const f of files) {
    if (notAPost(f.path)) continue;
    const [y, m] = f.month.split('-').map(Number);
    const p = parseFeedName(f.path, { year: y, month: m });
    if (p?.format === 'story') continue;
    if (/[\\/]stor(y|ies)[\\/]/i.test(f.path)) continue;
    const stem = path.basename(f.path, path.extname(f.path));
    const format = (p?.format ?? null) as Piece['format'];
    const theme = p?.theme ?? stem;
    // a capa sem formato no nome (`2026-12-24 - Tema – capa.jpg`) é do reels do mesmo tema
    const videoish = isVideoFormat(format) || (!p && isVideo(f.path)) || (!!p?.cover && !format);
    const key = p
      ? `${f.month}|${f.kind}|${p.number ?? ''}|${p.date ?? ''}|${videoish ? 'video' : format ?? ''}|${themeKey(theme)}`
      : `${f.month}|${f.kind}|solta|${themeKey(stem.replace(/\s*[–-]\s*\d{1,2}$/, ''))}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, month: f.month, kind: f.kind, number: p?.number ?? null, date: p?.date ?? null, format, theme: p ? theme : stem.replace(/\s*[–-]\s*\d{1,2}$/, ''), files: [], probe: [], missing: [], slides: 0, meta: [] };
      groups.set(key, g);
    }
    if (f.calendarDate && !g.date) g.date = f.calendarDate;
    if (!g.format && format) g.format = format;
    g.files.push(f.path);
    g.meta.push({ file: f.path, slide: p?.slide ?? (p ? null : stem.match(/\s*[–-]\s*(\d{1,2})$/)?.[1] ?? null), variant: p?.variant ?? null, cover: !!p?.cover });
  }
  return [...groups.values()].map(({ meta, ...g }) => {
    if (!g.format && meta.length > 1 && meta.every((x) => !isVideo(x.file))) g.format = 'carrossel';
    if (!g.format && meta.some((x) => isVideo(x.file))) g.format = 'reels';
    if (!g.format) g.format = 'estatico';
    const slideNo = (s: string | null) => (s && /^\d+$/.test(s) ? Number(s) : null);
    const distinct = [...new Set(meta.map((x) => x.slide ?? '1'))];
    g.slides = distinct.length;
    if (g.format === 'carrossel') {
      const nums = distinct.map(slideNo).filter((n): n is number => n != null);
      const max = Math.max(0, ...nums);
      if (nums.length === distinct.length && max >= 1) {
        for (let i = 1; i <= max; i++) if (!nums.includes(i)) g.missing.push(i);
        // carrossel com um card só (só o 01): faltam as outras lâminas
        if (max === 1) g.missing.push(2);
      }
    }
    if (isVideoFormat(g.format)) {
      const covers = meta.filter((x) => !isVideo(x.file)).sort((a, b) => VARIANT_RANK(a.variant) - VARIANT_RANK(b.variant));
      g.probe = covers.length ? covers.slice(0, 2).map((x) => x.file) : meta.filter((x) => isVideo(x.file)).slice(0, 1).map((x) => x.file);
      if (!covers.length && g.probe[0]) g.videoFrames = VIDEO_SECONDS.map((t) => videoFrame(g.probe[0], t));
    } else {
      const order = (x: { slide: string | null }) => slideNo(x.slide) ?? (x.slide ? 50 : 1);
      const sorted = [...meta].sort((a, b) => order(a) - order(b) || (a.slide ?? '').localeCompare(b.slide ?? '', 'pt-BR', { numeric: true }) || VARIANT_RANK(a.variant) - VARIANT_RANK(b.variant));
      const first = sorted[0]?.slide ?? null;
      g.probe = sorted.filter((x) => x.slide === first).slice(0, 2).map((x) => x.file);
      if (g.format === 'carrossel') {
        const bySlide = new Map<string | null, string[]>();
        for (const x of sorted) if (x.slide !== first && !isVideo(x.file)) (bySlide.get(x.slide) ?? bySlide.set(x.slide, []).get(x.slide)!).push(x.file);
        g.slideProbe = [...bySlide.values()].map((v) => v.slice(0, 2));
      }
    }
    g.files.sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'pt-BR', { numeric: true }));
    return g;
  });
}

// ---------- cruzar com o feed ----------

export const MATCH_DISTANCE = 12;
/** Mover sozinho para POSTADOS pede mais certeza que mostrar "no ar" (nos testes reais: postado 0–7, não postado 14+). */
export const AUTO_MOVE_DISTANCE = 8;

/**
 * Correlação mínima entre as impressões finas para o par valer. Calibrado em 20/12/2026 nos 140 pares do feed de 8 clientes:
 * a mesma arte (com ou sem assinatura, recomprimida pelo Instagram) dá 0,991 ou mais; as três artes diferentes que a impressão
 * de 64 bits juntava deram 0,583 (Ana Catunda, advocacia criminal × Franca Viola, 12 bits), 0,693 (Bolo de Mãe, pudim × bolo
 * de morango, 9 bits) e 0,548 (Fernanda, duas artes claras só de texto, 7 bits).
 */
export const SAME_IMAGE = 0.9;

/** Correlação de Pearson entre duas impressões finas (base64 de pixels em cinza do mesmo tamanho). */
export function correlation(a: string, b: string) {
  const x = Buffer.from(a, 'base64'), y = Buffer.from(b, 'base64');
  const n = Math.min(x.length, y.length);
  if (!n || x.length !== y.length) return null;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
  mx /= n; my /= n;
  let s = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { const u = x[i] - mx, v = y[i] - my; s += u * v; sx += u * u; sy += v * v; }
  // imagem lisa (uma cor só): a conta não diz nada
  if (sx < 1e-6 || sy < 1e-6) return null;
  return s / Math.sqrt(sx * sy);
}

/** A impressão fina desmente a de 64 bits? Sem uma das duas (vídeo, miniatura que não baixou), não desmente. */
const unlike = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return false;
  const r = correlation(a, b);
  return r != null && r < SAME_IMAGE;
};

export function hamming(a: string, b: string) {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`), n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/**
 * Estado pelo conteúdo, só: a peça aparece no feed ou não. Data no nome e pasta (POSTADO, Agendado) não decidem nada
 * (pedido do dono, 14/12/2026); a pasta só serve para avisar quando contradiz o feed.
 */
export type PieceState =
  | 'publicado'        // a arte/o vídeo aparece no perfil
  | 'estoque'          // pronta no Drive e não aparece no perfil
  | 'nao-conferido'    // feed ainda não lido: não dá para dizer
  | 'fora-do-alcance'; // a leitura do feed não chegou tão longe (perfil sem posts tão antigos lidos)

export interface Crossed {
  piece: Piece; state: PieceState; feed: FeedPost | null; distance: number | null;
  /** Outras lâminas do carrossel que foram ao ar como posts separados: o post e o arquivo da lâmina. */
  extra?: { feed: FeedPost; file: string; distance: number }[];
}

/**
 * `frames`: segunda opinião por enquadramento (frame.ts), arquivo → código do post → distância equivalente.
 * `postFines`: impressão fina da miniatura de cada post (código → base64); com ela, o par que a fina desmente não vale.
 */
export function cross(pieces: Piece[], feed: FeedSnapshot | null, frames?: Record<string, Record<string, number>>, postFines?: Record<string, string | null>) {
  const pairs: { p: number; f: number; d: number; d2: number }[] = [];
  const posts = feed?.posts ?? [];
  pieces.forEach((piece, p) => {
    posts.forEach((post, f) => {
      if (!post.hash) return;
      const all: number[] = [];
      (piece.hashes ?? []).forEach((h, i) => { if (h && !unlike(piece.fines?.[i], postFines?.[post.code])) all.push(hamming(h, post.hash!)); });
      for (const f of piece.probe) { const d = frames?.[f]?.[post.code]; if (d != null) all.push(d); }
      if (!all.length) return;
      all.sort((a, b) => a - b);
      // vídeo com post de foto (ou o contrário) é raro: pesa contra, sem proibir
      const d = all[0] + (isVideoFormat(piece.format) !== (post.format === 'reels') ? 4 : 0);
      // empate: o 2º quadro mais parecido desempata. Vídeo de compilação ("Qual você escolhe") tem um trecho igual ao reels
      // de um tema só ("Calda no pudim"), mas só nesse trecho (Bolo de Mãe, 18/12/2026)
      if (d <= MATCH_DISTANCE) pairs.push({ p, f, d, d2: all[1] ?? 64 });
    });
  });
  // a menor distância primeiro (só o conteúdo decide; a data do nome não entra)
  pairs.sort((a, b) => a.d - b.d || a.d2 - b.d2);
  const usedP = new Map<number, { f: number; d: number }>(), usedF = new Set<number>();
  for (const x of pairs) {
    if (usedP.has(x.p) || usedF.has(x.f)) continue;
    usedP.set(x.p, { f: x.f, d: x.d });
    usedF.add(x.f);
  }
  // 2ª volta: lâminas do carrossel postadas como posts únicos (foto do feed sem par × outra lâmina da peça)
  const extra = new Map<number, { f: number; file: string; d: number }[]>();
  const slidePairs: { p: number; f: number; file: string; d: number }[] = [];
  pieces.forEach((piece, p) => {
    (piece.slideProbe ?? []).forEach((versions, k) => {
      posts.forEach((post, f) => {
        if (usedF.has(f) || !post.hash || post.format !== 'estatico') return;
        let best = 64;
        versions.forEach((file, v) => {
          const h = unlike(piece.slideFines?.[k]?.[v], postFines?.[post.code]) ? null : piece.slideHashes?.[k]?.[v];
          // a mesma foto com outro enquadramento (frame.ts) também vale para a lâmina
          for (const d of [h ? hamming(h, post.hash!) : null, frames?.[file]?.[post.code] ?? null]) if (d != null && d < best) best = d;
        });
        if (best <= MATCH_DISTANCE) slidePairs.push({ p, f, file: versions[0], d: best });
      });
    });
  });
  slidePairs.sort((a, b) => a.d - b.d);
  const usedFile = new Set<string>();
  for (const x of slidePairs) {
    if (usedF.has(x.f) || usedFile.has(x.file)) continue;
    usedF.add(x.f);
    usedFile.add(x.file);
    // carrossel sem par na 1ª lâmina: a lâmina que achou post decide que a peça foi ao ar
    if (!usedP.has(x.p)) usedP.set(x.p, { f: x.f, d: x.d });
    else (extra.get(x.p) ?? extra.set(x.p, []).get(x.p)!).push(x);
  }
  const crossed: Crossed[] = pieces.map((piece, i) => {
    const m = usedP.get(i);
    const more = (extra.get(i) ?? []).map((x) => ({ feed: posts[x.f], file: x.file, distance: x.d }));
    if (m) return { piece, state: 'publicado', feed: posts[m.f], distance: m.d, ...(more.length ? { extra: more } : {}) };
    return { piece, state: stateWithoutMatch(piece, feed), feed: null, distance: null };
  });
  const orphans = posts.filter((_, i) => !usedF.has(i));
  return { crossed, orphans };
}

function stateWithoutMatch(_piece: Piece, feed: FeedSnapshot | null): PieceState {
  if (!feed || !feed.posts.length) return 'nao-conferido';
  // a leitura parou antes do começo do mês da peça: pode ter saído antes do que foi lido
  if (feed.oldest && feed.oldest > `${_piece.month}-01`) return 'fora-do-alcance';
  return 'estoque';
}

// ---------- alertas ----------

export type AlertKind =
  | 'postado-sem-feed' | 'feed-fora-do-drive' | 'carrossel-incompleto' | 'tema-data'
  | 'sem-video' | 'sem-post' | 'mes-seguinte' | 'fora-do-padrao' | 'publicado-na-raiz' | 'feed-nao-lido' | 'sem-instagram' | 'sem-pasta';
export interface Alert { kind: AlertKind; text: string; file?: string | null; severity: 'alta' | 'media' | 'baixa' }

/** Tema que só combina com certas datas (regra simples por palavra-chave). Intervalos em MM-DD; o que cruza o ano vale. */
const THEME_DATES: { re: RegExp; from: string; to: string; label: string }[] = [
  { re: /\b(feliz ano novo|ano novo|r[eé]veillon|feliz 20\d\d)\b/i, from: '12-26', to: '01-03', label: 'Ano Novo' },
  { re: /\b(feliz natal|mensagem de natal|natal chegou|noite feliz)\b/i, from: '12-18', to: '12-26', label: 'Natal' },
  { re: /\bblack friday\b/i, from: '11-10', to: '12-02', label: 'Black Friday' },
  { re: /\bdia das m[aã]es\b/i, from: '04-25', to: '05-15', label: 'Dia das Mães' },
  { re: /\bdia dos pais\b/i, from: '07-25', to: '08-15', label: 'Dia dos Pais' },
  { re: /\bcarnaval\b/i, from: '01-20', to: '03-10', label: 'Carnaval' },
];
export function themeDateConflict(theme: string, date: string) {
  const md = date.slice(5);
  for (const r of THEME_DATES) {
    if (!r.re.test(theme)) continue;
    const inside = r.from <= r.to ? md >= r.from && md <= r.to : md >= r.from || md <= r.to;
    if (!inside) return r.label;
  }
  return null;
}

const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const label = (p: Piece) => `${p.number != null ? `${String(p.number).padStart(2, '0')} ` : ''}${p.format ? FORMAT_LABEL[p.format] : 'Peça'} – ${p.theme}`;
export const FORMAT_LABEL: Record<Exclude<FeedFormat, 'story'>, string> = { estatico: 'Estático', carrossel: 'Carrossel', reels: 'Reels', stopmotion: 'Stop motion' };

export interface ClientInput {
  id: string;
  name: string;
  handle: string | null;
  files: DriveFile[];
  /** Avisos da varredura: pasta fora do padrão, mês seguinte sem pasta, cliente sem pasta. */
  scanAlerts: Alert[];
  feed: FeedSnapshot | null;
  /** Impressões já calculadas por arquivo. */
  hashes?: Record<string, string | null>;
  /** Impressões finas por arquivo do Drive e por miniatura do feed (`post.thumb`). */
  fines?: Record<string, string | null>;
  /** Data planejada no Office (arrastada no calendário), por caminho de arquivo em minúsculas. */
  planned?: Record<string, string>;
  /** Mesma foto com outro enquadramento (frame.ts), para o que a impressão não achou. */
  frames?: Record<string, Record<string, number>>;
}

/** `na-pasta`: tem o dia no nome do arquivo (ou no calendário), já passou e o feed lido não confirma que saiu. */
export interface Cell { state: 'publicado' | 'sugerido' | 'na-pasta'; letter: Letter | null; theme: string; number: number | null; file: string | null; feed: FeedPost | null; pieceKey: string | null; approx?: boolean; /** Data escolhida à mão no calendário (não é só sugestão). */ planned?: boolean }
export interface ClientReport {
  id: string; name: string; handle: string | null;
  feedReadAt: string | null; feedError: string | null; needsLogin: boolean;
  cells: Record<string, Cell[]>;
  pieces: (Crossed & { suggested: string | null })[];
  orphans: FeedPost[];
  alerts: Alert[];
  summary: {
    postedInMonth: Record<Letter, number>; postedTotal: number;
    stock: Record<Letter, number>; stockTotal: number;
    emptyDays: string[]; pastEmpty: string[];
    lastPost: string | null; daysSinceLast: number | null;
  };
}

const zero = (): Record<Letter, number> => ({ E: 0, C: 0, R: 0 });

export function clientReport(input: ClientInput, period: { from: string; to: string }, today: string): ClientReport {
  const of = (m: Record<string, string | null> | undefined) => (f: string) => m?.[f] ?? null;
  const pieces = groupFiles(input.files).map((p) => {
    const specs = [...p.probe, ...(p.videoFrames ?? [])];
    return {
      ...p, hashes: specs.map(of(input.hashes)), fines: specs.map(of(input.fines)),
      slideHashes: p.slideProbe?.map((v) => v.map(of(input.hashes))), slideFines: p.slideProbe?.map((v) => v.map(of(input.fines))),
    };
  });
  const postFines = input.fines ? Object.fromEntries((input.feed?.posts ?? []).map((p) => [p.code, p.thumb ? input.fines![p.thumb] ?? null : null])) : undefined;
  const { crossed, orphans } = cross(pieces, input.feed, input.frames, postFines);
  // o mês que a página está mostrando (antes era sempre o de hoje: janeiro aparecia com os números de dezembro)
  const month = period.from.slice(0, 7);
  const cells: Record<string, Cell[]> = {};
  const put = (d: string, c: Cell) => { (cells[d] ??= []).push(c); };
  const fileOf = (p: Piece) => p.probe[0] ?? p.files[0] ?? null;
  const feedRead = !!input.feed?.posts.length;

  // 1. o que está no feed ocupa o dia em que foi ao ar (com ou sem peça no Drive)
  for (const post of input.feed?.posts ?? []) {
    if (post.pinned && post.date < period.from) continue;
    const c = crossed.find((x) => x.feed?.code === post.code);
    const slide = c ? null : crossed.flatMap((x) => (x.extra ?? []).filter((e) => e.feed.code === post.code).map((e) => ({ x, file: e.file })))[0];
    const piece = c?.piece ?? slide?.x.piece;
    put(post.date, {
      state: 'publicado', letter: LETTER[post.format], theme: piece ? piece.theme : `Fora do Drive (${post.format === 'reels' ? 'Reels' : post.format === 'carrossel' ? 'carrossel' : 'post'})`,
      number: piece?.number ?? null, file: slide?.file ?? (c ? fileOf(c.piece) : null), feed: post, pieceKey: piece?.key ?? null, approx: post.approx,
    });
  }
  // 2. o estoque (pronto e fora do feed) ocupa os dias úteis vazios de hoje até a meta, pela ordem NN da pasta (sugestão, com asterisco)
  //    a peça com data escolhida no calendário fica nela; as outras preenchem os dias livres que sobram
  const occupied = (d: string) => (cells[d] ?? []).length > 0;
  const start = today > period.from ? today : period.from;
  const future = start <= period.to ? workdays(start, period.to) : [];
  // o dia do calendário; sem ele, o que está no nome do arquivo (AAAA-MM-DD …), que é o padrão da casa
  const plannedOf = (c: Crossed) => { for (const f of c.piece.files) { const d = input.planned?.[f.toLowerCase()]; if (d) return d; } return c.piece.date; };
  const allStock = crossed.filter((c) => c.state === 'estoque')
    .sort((a, b) => a.piece.month.localeCompare(b.piece.month) || (a.piece.number ?? 999) - (b.piece.number ?? 999) || a.piece.theme.localeCompare(b.piece.theme, 'pt-BR'));
  const suggested = new Map<string, string>();
  // sem o feed lido (cliente novo, mês que vem), a peça com dia marcado aparece no dia dela do mesmo jeito
  const dated = [...allStock, ...crossed.filter((c) => c.state !== 'estoque' && c.state !== 'publicado')].filter((c) => c.piece.kind !== 'postado');
  for (const c of dated) {
    const d = plannedOf(c);
    if (!d || d < start || d > period.to) continue;
    suggested.set(c.piece.key, d);
    put(d, { state: 'sugerido', letter: c.piece.format ? LETTER[c.piece.format] : null, theme: c.piece.theme, number: c.piece.number, file: fileOf(c.piece), feed: null, pieceKey: c.piece.key, planned: true });
  }
  // dias que já passaram: mês anterior inteiro, ou peça que o feed ainda não conferiu. Fica no dia do nome, sem dizer que saiu
  for (const c of crossed) {
    const d = c.state === 'publicado' ? null : plannedOf(c);
    if (!d || d < period.from || d > period.to || d >= today || (c.state === 'estoque' && period.to >= today)) continue;
    put(d, { state: 'na-pasta', letter: c.piece.format ? LETTER[c.piece.format] : null, theme: c.piece.theme, number: c.piece.number, file: fileOf(c.piece), feed: null, pieceKey: c.piece.key, planned: true });
  }
  const free = future.filter((d) => !occupied(d));
  // planejada para depois da meta: não puxa para antes. Peça na pasta de postados que o feed não mostra não é sugerida
  // de novo: a equipe já a deu por postada, então vira só o alerta "está em POSTADO e não aparece no feed" (Bolo de Mãe,
  // 16/12/2026: a Colherada já no ar aparecia para postar no dia)
  const stock = allStock.filter((c) => !suggested.has(c.piece.key) && !((plannedOf(c) ?? '') > period.to) && c.piece.kind !== 'postado'
    // sobra de um mês anterior não preenche o mês seguinte sozinha: vai para lá pelo botão Próximo mês
    && c.piece.month >= month);
  for (const c of stock) {
    const d = free.shift();
    if (!d) break;
    suggested.set(c.piece.key, d);
    put(d, { state: 'sugerido', letter: c.piece.format ? LETTER[c.piece.format] : null, theme: c.piece.theme, number: c.piece.number, file: fileOf(c.piece), feed: null, pieceKey: c.piece.key });
  }
  // sem o feed lido não dá para dizer o que falta: nenhum dia conta como vazio
  const emptyDays = feedRead ? future.filter((d) => !occupied(d)) : [];
  const pastEmpty = feedRead && period.from < start ? workdays(period.from, addDays(start, -1)).filter((d) => !occupied(d)) : [];

  // resumo
  const postedInMonth = zero();
  let postedTotal = 0;
  for (const p of input.feed?.posts ?? []) if (p.date.slice(0, 7) === month) { postedInMonth[LETTER[p.format]]++; postedTotal++; }
  const stockCount = zero();
  let stockTotal = 0;
  // estoque é o que dá para agendar: a peça em POSTADO fora do feed fica só no alerta
  for (const c of crossed) if (c.state === 'estoque' && c.piece.kind !== 'postado' && c.piece.format) { stockCount[LETTER[c.piece.format]]++; stockTotal++; }
  const lastPost = (input.feed?.posts ?? []).filter((p) => !p.pinned && p.date <= today).map((p) => p.date).sort().at(-1) ?? null;

  // alertas
  const alerts: Alert[] = [...input.scanAlerts];
  if (!input.handle) alerts.push({ kind: 'sem-instagram', text: 'Sem @ do Instagram cadastrado: o feed não pode ser conferido.', severity: 'alta' });
  else if (!input.feed) alerts.push({ kind: 'feed-nao-lido', text: 'Feed ainda não lido: sem ele não dá para saber o que já foi ao ar.', severity: 'media' });
  else if (input.feed.error) alerts.push({ kind: 'feed-nao-lido', text: input.feed.error, severity: 'media' });
  for (const c of crossed) {
    const p = c.piece;
    if (c.state === 'estoque' && p.kind !== 'raiz') alerts.push({ kind: 'postado-sem-feed', text: `${label(p)}: está em ${p.kind === 'agendado' ? 'Agendado' : 'POSTADO'} e não aparece no feed (se foi agendado no Meta, ainda não saiu).`, file: fileOf(p), severity: 'alta' });
    if (c.state === 'publicado' && p.kind === 'raiz') alerts.push({ kind: 'publicado-na-raiz', text: `${label(p)}: já foi ao ar (${br(c.feed!.date)}) e ainda está solta na raiz.`, file: fileOf(p), severity: 'media' });
    if (p.missing.length && p.format === 'carrossel' && c.state !== 'publicado') {
      alerts.push({ kind: 'carrossel-incompleto', text: `${label(p)}: ${p.slides === 1 ? 'só tem o card 01' : `faltam as lâminas ${p.missing.map((n) => String(n).padStart(2, '0')).join(', ')}`}.`, file: fileOf(p), severity: 'alta' });
    }
    const when = suggested.get(p.key);
    const clash = when ? themeDateConflict(p.theme, when) : null;
    if (clash) alerts.push({ kind: 'tema-data', text: `${label(p)}: tema de ${clash} e o encaixe sugerido cai em ${br(when!)}.`, file: fileOf(p), severity: 'media' });
  }
  const orphansInPeriod = orphans.filter((o) => !o.pinned && o.date >= `${month}-01` && o.date <= period.to);
  for (const o of orphansInPeriod) alerts.push({ kind: 'feed-fora-do-drive', text: `No feed em ${br(o.date)}${o.approx ? ' (data aproximada)' : ''} e não está no Drive: ${o.format === 'reels' ? 'Reels' : o.format === 'carrossel' ? 'Carrossel' : 'post'} ${o.alt ? `“${shortAlt(o.alt)}”` : o.url}.`, severity: 'media' });
  if (feedRead) {
    const videoInMonth = (input.feed?.posts ?? []).some((p) => p.format === 'reels' && p.date.slice(0, 7) === month) || crossed.some((c) => c.state === 'estoque' && isVideoFormat(c.piece.format));
    if (!videoInMonth) alerts.push({ kind: 'sem-video', text: 'Nenhum vídeo (Reels) no ar neste mês nem pronto no estoque.', severity: 'media' });
  }
  const since = lastPost ? workdaysSince(lastPost, today) : null;
  if (lastPost && since! > 5) alerts.push({ kind: 'sem-post', text: `Sem post há ${since} dias úteis (último em ${br(lastPost)}).`, severity: 'alta' });

  const order: Alert['severity'][] = ['alta', 'media', 'baixa'];
  alerts.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return {
    id: input.id, name: input.name, handle: input.handle,
    feedReadAt: input.feed?.readAt ?? null, feedError: input.feed?.error ?? null, needsLogin: !!input.feed?.needsLogin,
    cells, pieces: crossed.map((c) => ({ ...c, suggested: suggested.get(c.piece.key) ?? null })), orphans: orphansInPeriod, alerts,
    summary: { postedInMonth, postedTotal, stock: stockCount, stockTotal, emptyDays, pastEmpty, lastPost, daysSinceLast: since },
  };
}

const shortAlt = (alt: string) => {
  // "Photo by X on December 11, 2026. May be an image of text that says '…'" → o trecho do texto, se houver
  const said = alt.match(/(?:says|diz(?:endo)?)\s+['"“]?(.+?)['"”]?\.?$/i)?.[1];
  return (said ?? alt.replace(/^(Photo|Foto|Video|V[ií]deo)\b[^.]*\.\s*/i, '')).slice(0, 70) || 'post';
};

// ---------- squad: grade, totais e texto para WhatsApp ----------

export function squadReport(clients: ClientReport[], period: { from: string; to: string }, today: string) {
  const days = calendarDays(period.from, period.to);
  const missing = clients.reduce((n, c) => n + c.summary.emptyDays.length, 0);
  return { period, today, days, clients, missing };
}

export function whatsappText(squadName: string, rep: ReturnType<typeof squadReport>) {
  const fmt = (r: Record<Letter, number>) => (['E', 'C', 'R'] as Letter[]).filter((l) => r[l]).map((l) => `${r[l]}${l}`).join(' ') || '0';
  const lines = [`*Conferência de feed · ${squadName}*`, `Hoje ${br(rep.today)} · meta ${br(rep.period.to)}`, ''];
  for (const c of rep.clients) {
    const s = c.summary;
    const vazios = s.emptyDays.length ? `🚫 faltam ${s.emptyDays.length} (${s.emptyDays.slice(0, 6).map(br).join(', ')}${s.emptyDays.length > 6 ? '…' : ''})` : '✅ meta coberta';
    lines.push(`*${c.name}*: ${s.postedTotal} no ar no mês (${fmt(s.postedInMonth)}) · estoque ${s.stockTotal} (${fmt(s.stock)}) · ${vazios}`);
    const top = c.alerts.filter((a) => a.severity === 'alta').slice(0, 3);
    for (const a of top) lines.push(`   ⚠️ ${a.text}`);
  }
  lines.push('', `📌 Faltam ${rep.missing} post${rep.missing === 1 ? '' : 's'} para fechar a meta de ${br(rep.period.to)}.`);
  return lines.join('\n');
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/**
 * Calendário do mês para a social media (botão "Copiar calendário"): todos os posts da pasta do mês de cada cliente, pelo
 * nome do arquivo e pela data que está no nome, em ordem de dia. Carrossel aparece pela 1ª lâmina com o total; reels, pelo
 * vídeo. Peça sem data no nome vai para o fim, como "sem data".
 */
export function calendarText(squadName: string, clients: Pick<ClientReport, 'name' | 'pieces'>[], month: string) {
  const [y, m] = month.split('-').map(Number);
  const lines = [`*Calendário de ${MESES[m - 1]} de ${y} · ${squadName}*`];
  for (const c of clients) {
    const items = c.pieces.filter((x) => x.piece.month === month).map((x) => {
      const p = x.piece;
      const file = (isVideoFormat(p.format) ? p.files.find(isVideo) : null) ?? p.probe[0] ?? p.files[0];
      const name = path.basename(file);
      const date = parseFeedName(file, { year: y, month: m })?.date ?? null;
      const live = x.state === 'publicado' || p.kind === 'postado';
      return { date, number: p.number, name, extra: `${p.format === 'carrossel' && p.slides > 1 ? ` (${p.slides} lâminas)` : ''}${live ? ' ✅' : ''}` };
    }).sort((a, b) => (a.date ?? '9').localeCompare(b.date ?? '9') || (a.number ?? 99) - (b.number ?? 99) || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
    lines.push('', `*${c.name}*`);
    if (!items.length) { lines.push('sem posts na pasta do mês'); continue; }
    for (const it of items) {
      const day = it.date ? `${br(it.date)} ${SEMANA[new Date(`${it.date}T12:00:00Z`).getUTCDay()]}` : 'sem data';
      lines.push(`• ${day} · ${it.name}${it.extra}`);
    }
  }
  if (lines.some((l) => l.endsWith(' ✅'))) lines.push('', '✅ = já está no ar');
  return lines.join('\n');
}
