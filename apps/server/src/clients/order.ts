import { existsSync } from 'node:fs';
import path from 'node:path';
import type { PostFormat, RenamePlan } from '@office/shared';
import type { FolderKind } from '../feed/core.ts';
import { parseFeedName, themeKey } from '../feed/names.ts';
import { parseName, squadName } from './month.ts';

/**
 * O dia do calendário no nome dos arquivos: `AAAA-MM-DD Formato – Tema[ – LL]` (skills fluxo-trabalho e organizar-pasta,
 * padrão de 18/12/2026). A data na frente já põe a pasta na ordem de postagem; o número de ordem que vinha antes dela
 * (`NN AAAA-MM-DD …`) sai, porque feed e reels tinham contagens separadas e o que já foi ao ar não mudava de número, e a
 * pasta ficava fora da ordem. O dia só entra no nome se estiver marcado no calendário. Só monta o plano: quem renomeia é
 * `runRenames`.
 */

const VIDEO = /\.(mp4|mov|m4v|webm)$/i;
const isVideoPiece = (p: Pick<OrderPiece, 'format' | 'files'>) => p.format === 'reels' || p.files.some((f) => VIDEO.test(f));

export interface OrderPiece {
  /** Pasta do mês (AAAA-MM). */
  month: string;
  kind: FolderKind;
  number: number | null;
  format: PostFormat;
  /** Vai para o nome como está: `Stop motion` não existe entre os formatos do Office. */
  keepName?: boolean;
  theme: string;
  files: string[];
  /** Dia em que a peça aparece no calendário (escolhido ou sugerido). */
  date: string | null;
  /** O dia foi escolhido por alguém (não é só sugestão). */
  chosen: boolean;
  /** O dia escolhido é o que aparece no calendário (dia escolhido que já passou volta a ser só sugestão). */
  fixed?: boolean;
  /** Já foi ao ar: o nome só perde o número da frente (e ganha o dia em que saiu, se não tinha). */
  live: boolean;
  /** Dia em que saiu no feed. */
  aired?: string | null;
}

/** O tema sem o que só distingue versões: "(so foto)", "– capa". */
const versionless = (t: string) => themeKey(t.replace(/\([^)]*\)/g, ' ')).replace(/ capa$/, '');
/** O dia escrito no nome do primeiro arquivo da peça. */
const nameDate = (p: { files: string[] }) => (p.files[0] ? parseFeedName(p.files[0])?.date ?? null : null);
/** Versões do mesmo post: com número (nome antigo), basta um tema começar pelo outro; sem número, o dia do nome e o tema têm de ser os mesmos. */
const sameUnit = (u: OrderPiece, p: OrderPiece) => {
  if (u.number !== p.number || (u.chosen && p.chosen && u.date !== p.date)) return false;
  const a = versionless(u.theme), b = versionless(p.theme);
  return p.number == null ? a === b && nameDate(u) === nameDate(p) : b.startsWith(a);
};

/** `p` é uma versão ("so foto") da peça `main`: anda com ela e não é outro post. */
export const isVersionOf = (main: { number: number | null; theme: string; date?: string | null }, p: { number: number | null; theme: string; date?: string | null }) =>
  (p.number != null ? p.number === main.number : main.number == null && !!p.date && p.date === main.date)
  && p.theme.length > main.theme.length && versionless(p.theme).startsWith(versionless(main.theme));

const NUM = /^(\d{1,3})(_postado)?(?=[\s–_-])/i;
const DAY = /^\s*[–-]?\s*(\d{4}-\d{2}-\d{2})(_postado)?(?=[\s–-]|$)/i;
const LL = /^\s*-\s*(\d{1,2})(?=\s)/;

/**
 * Tira o número de ordem da frente do nome e põe o dia (versões "sem logo", "so foto" e nomes fora do padrão: o resto do
 * nome diz o que é o arquivo). `date`: o dia novo, `null` tira o dia, `undefined` deixa o que está. A lâmina que vinha na
 * frente (`- 02 Carrossel – Tema`) vai para o fim (`Carrossel – Tema – 02`), antes da versão.
 */
export function redate(file: string, date?: string | null) {
  const ext = path.extname(file);
  let s = path.basename(file, ext).trim();
  let posted = false, had: string | null = null, ll: string | null = null, m: RegExpMatchArray | null;
  if ((m = s.match(NUM))) { posted = !!m[2]; s = s.slice(m[0].length); }
  for (let guard = 0; guard < 4; guard++) {
    if ((m = s.match(DAY))) { had = m[1]; posted ||= !!m[2]; s = s.slice(m[0].length); continue; }
    if (ll == null && (m = s.match(LL))) { ll = m[1].padStart(2, '0'); s = s.slice(m[0].length); continue; }
    break;
  }
  s = s.replace(/^[\s–-]+/, '').replace(/^(Reels?)\s+\d{1,3}(?=\s*[–-])/i, '$1');
  if (ll) {
    const v = parseFeedName(s + ext)?.variant;
    const at = v ? s.toLowerCase().lastIndexOf(v.toLowerCase()) : -1;
    const cut = at > 0 ? s.slice(0, at).search(/\s+[–-]\s+$/) : -1;
    s = cut > 0 ? `${s.slice(0, cut)} – ${ll}${s.slice(cut)}` : `${s} – ${ll}`;
  }
  const day = date === undefined ? had : date;
  return `${day ? `${day}${posted ? '_postado' : ''} ` : ''}${s}${ext}`;
}

/** "01 2026-12-14 Carrossel – Tema" dentro do tema (sobra de um nome antigo renomeado por cima): fica só o tema. */
const cleanTheme = (t: string) => {
  let out = t;
  for (let i = 0; i < 3; i++) out = out.replace(/^\d{1,3}\s+(?:\d{4}-\d{2}-\d{2}\s+)?(?:Est[aá]tico|Carrossel|Reels?)\s+[–-]\s+/i, '');
  return out.trim() || t;
};

/** Os nomes novos dos arquivos de uma peça com o dia `date` (como em `redate`), na ordem de `p.files`. */
function namesOf(p: OrderPiece, date: string | null | undefined) {
  const metas = p.files.map((f) => ({ f, p: parseFeedName(f), std: parseName(f) }));
  const prefix = () => metas.map((m) => redate(m.f, date));
  // a data que só existe no nome (ninguém pôs no calendário) não pode sumir
  if (p.keepName || metas.some((m) => m.p?.variant || (m.p?.date && date === undefined))) return prefix();
  // o tema como está escrito no nome, se ele já segue o padrão (o leitor da conferência troca "-" por "–")
  const written = metas[0].std?.theme;
  const theme = cleanTheme(written && themeKey(written) === themeKey(p.theme) ? written : p.theme);
  if (p.format === 'reels') {
    const names = metas.map((m) => squadName({ date, format: 'reels', theme }, 0, 1, path.extname(m.f)));
    return new Set(names.map((n) => n.toLowerCase())).size === names.length ? names : prefix();
  }
  // a lâmina continua com o número dela (se falta a 03, a 04 não vira 03)
  const slide = metas.map((m) => Number(m.p?.slide ?? m.std?.slide ?? NaN));
  const own = slide.every((n) => n >= 1) && new Set(slide).size === slide.length;
  const total = p.format === 'carrossel' ? Math.max(2, p.files.length) : p.files.length;
  return metas.map((m, i) => squadName({ date, format: p.format, theme }, own ? slide[i] - 1 : i, total, path.extname(m.f)));
}

/**
 * Plano de nomes. `all` (o botão "Organizar nomes"): todas as peças do calendário ficam com o dia na frente e o nome no
 * padrão; o que já foi ao ar só perde o número da frente; a peça sem dia fica como está. Sem `all` (mudou a data de uma peça): só muda o nome da peça
 * mexida (`moved`) e o de quem tem no nome um dia que não é mais o do calendário.
 * Com `all`, o dia do nome é o que aparece no calendário, e `fix` traz as peças em que ele ainda era só sugestão: quem
 * aplica marca esse dia no calendário, senão a sugestão anda e o nome fica mentindo.
 */
export function orderPlan(pieces: OrderPiece[], opts: { all: boolean; moved?: string[]; exists?: (f: string) => boolean }): { plan: RenamePlan[]; skipped: string[]; fix: OrderPiece[]; undated: number } {
  const exists = opts.exists ?? existsSync;
  const moved = new Set((opts.moved ?? []).map((f) => f.toLowerCase()));
  const skipped: string[] = [];
  const fix: OrderPiece[] = [];
  let undated = 0;
  const entries: (RenamePlan & { unit: number })[] = [];
  let unitId = 0;
  const add = (from: string, name: string, unit: number) => {
    const to = path.join(path.dirname(from), name);
    if (path.resolve(to) !== path.resolve(from)) entries.push({ from, to, unit });
  };

  // versões da mesma peça ("Carrossel – Natal" e "Carrossel – Natal (so foto)") andam juntas
  const units: OrderPiece[][] = [];
  for (const p of [...pieces].sort((a, b) => a.theme.length - b.theme.length)) {
    if (p.live) {
      // já foi ao ar: só tira o número da frente, com o dia em que saiu se o nome não tem dia (sem dia nenhum, fica como está)
      const day = (f: string) => parseFeedName(f)?.date ?? p.aired;
      if (opts.all && p.files.some((f) => parseFeedName(f)?.number != null) && p.files.every(day)) {
        const id = unitId++;
        for (const f of p.files) add(f, redate(f, parseFeedName(f)?.date ? undefined : p.aired ?? undefined), id);
      }
      continue;
    }
    const same = units.find(([u]) => sameUnit(u, p));
    if (same) { same.push(p); continue; }
    // sem dia escolhido e fora do padrão: só o botão mexe, e só no que já tem nome de post (foto solta da câmera não é post)
    if (p.number == null && !p.chosen && !(opts.all && p.files.every((f) => parseName(f)))) {
      if (opts.all) skipped.push(`${path.basename(p.files[0])}: ainda não é um post; ponha num dia do calendário para ganhar o nome`);
      continue;
    }
    units.push([p]);
  }

  for (const unit of units) {
    const set = unit.find((p) => p.fixed && p.date);
    const shown = set ?? unit.find((p) => p.date);
    const date = opts.all && shown ? shown.date : set ? set.date : unit.some((p) => p.chosen) ? null : undefined;
    if (opts.all && !set && shown) fix.push({ ...unit[0], date: shown.date });
    // sem dia no calendário: o nome fica como está (o número antigo é a única pista da ordem) até a peça ganhar um dia
    if (opts.all && !shown) { undated++; continue; }
    // o dia do nome não é mais o do calendário (mudou por outra tela)
    const stale = !!set && unit[0].files.some((f) => { const d = parseFeedName(f)?.date; return !!d && d !== set.date; });
    const touched = opts.all || stale || unit.some((p) => p.files.some((f) => moved.has(f.toLowerCase())));
    if (!touched) continue;
    const id = unitId++;
    // a versão ("so foto") mantém o nome dela, só muda o dia
    for (const [v, p] of unit.entries()) namesOf({ ...p, keepName: p.keepName || v > 0 }, date).forEach((name, j) => add(p.files[j], name, id));
  }

  // nome ocupado: a peça inteira fica como está, e o nome que ela não liberou pode travar outra
  let live = entries;
  for (;;) {
    const froms = new Set(live.map((r) => r.from.toLowerCase()));
    const count = new Map<string, number>();
    for (const r of live) count.set(r.to.toLowerCase(), (count.get(r.to.toLowerCase()) ?? 0) + 1);
    const bad = live.filter((r) => count.get(r.to.toLowerCase())! > 1 || (exists(r.to) && !froms.has(r.to.toLowerCase())));
    if (!bad.length) break;
    const units = new Set(bad.map((r) => r.unit));
    for (const u of units) { const r = bad.find((x) => x.unit === u)!; skipped.push(`${path.basename(r.from)}: ${path.basename(r.to)} já existe`); }
    live = live.filter((r) => !units.has(r.unit));
  }
  return { plan: live.map(({ from, to }) => ({ from, to })), skipped, fix, undated };
}
