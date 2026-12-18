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
    } else {
      const order = (x: { slide: string | null }) => slideNo(x.slide) ?? (x.slide ? 50 : 1);
      const sorted = [...meta].sort((a, b) => order(a) - order(b) || (a.slide ?? '').localeCompare(b.slide ?? '', 'pt-BR', { numeric: true }) || VARIANT_RANK(a.variant) - VARIANT_RANK(b.variant));
      const first = sorted[0]?.slide ?? null;
      g.probe = sorted.filter((x) => x.slide === first).slice(0, 2).map((x) => x.file);
    }
    g.files.sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'pt-BR', { numeric: true }));
    return g;
  });
}

// ---------- cruzar com o feed ----------

export const MATCH_DISTANCE = 12;
/** Mover sozinho para POSTADOS pede mais certeza que mostrar "no ar" (nos testes reais: postado 0–7, não postado 14+). */
export const AUTO_MOVE_DISTANCE = 8;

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

export interface Crossed { piece: Piece; state: PieceState; feed: FeedPost | null; distance: number | null }

/** `frames`: segunda opinião por enquadramento (frame.ts), arquivo → código do post → distância equivalente. */
export function cross(pieces: Piece[], feed: FeedSnapshot | null, frames?: Record<string, Record<string, number>>) {
  const pairs: { p: number; f: number; d: number }[] = [];
  const posts = feed?.posts ?? [];
  pieces.forEach((piece, p) => {
    posts.forEach((post, f) => {
      if (!post.hash) return;
      let best: number | null = null;
      for (const h of piece.hashes ?? []) if (h) { const d = hamming(h, post.hash); if (best == null || d < best) best = d; }
      for (const f of piece.probe) { const d = frames?.[f]?.[post.code]; if (d != null && (best == null || d < best)) best = d; }
      if (best == null) return;
      // vídeo com post de foto (ou o contrário) é raro: pesa contra, sem proibir
      const d = best + (isVideoFormat(piece.format) !== (post.format === 'reels') ? 4 : 0);
      if (d <= MATCH_DISTANCE) pairs.push({ p, f, d });
    });
  });
  // a menor distância primeiro (só o conteúdo decide; a data do nome não entra)
  pairs.sort((a, b) => a.d - b.d);
  const usedP = new Map<number, { f: number; d: number }>(), usedF = new Set<number>();
  for (const x of pairs) {
    if (usedP.has(x.p) || usedF.has(x.f)) continue;
    usedP.set(x.p, { f: x.f, d: x.d });
    usedF.add(x.f);
  }
  const crossed: Crossed[] = pieces.map((piece, i) => {
    const m = usedP.get(i);
    if (m) return { piece, state: 'publicado', feed: posts[m.f], distance: m.d };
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
  /** Data planejada no Office (arrastada no calendário), por caminho de arquivo em minúsculas. */
  planned?: Record<string, string>;
  /** Mesma foto com outro enquadramento (frame.ts), para o que a impressão não achou. */
  frames?: Record<string, Record<string, number>>;
}

export interface Cell { state: 'publicado' | 'sugerido'; letter: Letter | null; theme: string; number: number | null; file: string | null; feed: FeedPost | null; pieceKey: string | null; approx?: boolean; /** Data escolhida à mão no calendário (não é só sugestão). */ planned?: boolean }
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
  const pieces = groupFiles(input.files).map((p) => ({ ...p, hashes: p.probe.map((f) => input.hashes?.[f] ?? null) }));
  const { crossed, orphans } = cross(pieces, input.feed, input.frames);
  const month = today.slice(0, 7);
  const cells: Record<string, Cell[]> = {};
  const put = (d: string, c: Cell) => { (cells[d] ??= []).push(c); };
  const fileOf = (p: Piece) => p.probe[0] ?? p.files[0] ?? null;
  const feedRead = !!input.feed?.posts.length;

  // 1. o que está no feed ocupa o dia em que foi ao ar (com ou sem peça no Drive)
  for (const post of input.feed?.posts ?? []) {
    if (post.pinned && post.date < period.from) continue;
    const c = crossed.find((x) => x.feed?.code === post.code);
    put(post.date, {
      state: 'publicado', letter: LETTER[post.format], theme: c ? c.piece.theme : `Fora do Drive (${post.format === 'reels' ? 'Reels' : post.format === 'carrossel' ? 'carrossel' : 'post'})`,
      number: c?.piece.number ?? null, file: c ? fileOf(c.piece) : null, feed: post, pieceKey: c?.piece.key ?? null, approx: post.approx,
    });
  }
  // 2. o estoque (pronto e fora do feed) ocupa os dias úteis vazios de hoje até a meta, pela ordem NN da pasta (sugestão, com asterisco)
  //    a peça com data escolhida no calendário fica nela; as outras preenchem os dias livres que sobram
  const occupied = (d: string) => (cells[d] ?? []).length > 0;
  const start = today > period.from ? today : period.from;
  const future = start <= period.to ? workdays(start, period.to) : [];
  const plannedOf = (c: Crossed) => { for (const f of c.piece.files) { const d = input.planned?.[f.toLowerCase()]; if (d) return d; } return null; };
  const allStock = crossed.filter((c) => c.state === 'estoque')
    .sort((a, b) => a.piece.month.localeCompare(b.piece.month) || (a.piece.number ?? 999) - (b.piece.number ?? 999) || a.piece.theme.localeCompare(b.piece.theme, 'pt-BR'));
  const suggested = new Map<string, string>();
  for (const c of allStock) {
    const d = plannedOf(c);
    if (!d || d < start || d > period.to) continue;
    suggested.set(c.piece.key, d);
    put(d, { state: 'sugerido', letter: c.piece.format ? LETTER[c.piece.format] : null, theme: c.piece.theme, number: c.piece.number, file: fileOf(c.piece), feed: null, pieceKey: c.piece.key, planned: true });
  }
  const free = future.filter((d) => !occupied(d));
  // planejada para depois da meta: não puxa para antes. Peça na pasta de postados que o feed não mostra não é sugerida
  // de novo: a equipe já a deu por postada, então vira só o alerta "está em POSTADO e não aparece no feed" (Bolo de Mãe,
  // 16/12/2026: a Colherada já no ar aparecia para postar no dia)
  const stock = allStock.filter((c) => !suggested.has(c.piece.key) && !((plannedOf(c) ?? '') > period.to) && c.piece.kind !== 'postado');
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
  const orphansInPeriod = orphans.filter((o) => !o.pinned && o.date >= `${month}-01`);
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
