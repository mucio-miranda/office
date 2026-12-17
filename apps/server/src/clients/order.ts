import { existsSync } from 'node:fs';
import path from 'node:path';
import type { PostFormat, RenamePlan } from '@office/shared';
import type { FolderKind } from '../feed/core.ts';
import { parseFeedName, themeKey } from '../feed/names.ts';
import { parseName, squadName } from './month.ts';

/**
 * A ordem e o dia do calendário nos nomes dos arquivos: `NN AAAA-MM-DD - LL Formato – Tema` (skills fluxo-trabalho e
 * organizar-pasta), com `NN` = ordem de postagem. O dia só entra no nome se estiver marcado no calendário.
 * O que ainda não foi ao ar é numerado pela data em que aparece no calendário, sempre depois do último número já
 * postado, reaproveitando os números que a pasta já usa. O que já foi ao ar não muda. Feed e reels têm numerações
 * separadas, e cada pasta do mês tem a sua. Só monta o plano: quem renomeia é `runRenames`.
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
  /** Já foi ao ar: o número não muda. */
  live: boolean;
}

/** O tema sem o que só distingue versões: "(so foto)", "– capa". */
const versionless = (t: string) => themeKey(t.replace(/\([^)]*\)/g, ' ')).replace(/ capa$/, '');
/** Versões do mesmo post: com número, basta um tema começar pelo outro; sem número, o tema tem de ser o mesmo. */
const sameUnit = (u: OrderPiece, p: OrderPiece) => {
  if (u.number !== p.number || (u.chosen && p.chosen && u.date !== p.date)) return false;
  const a = versionless(u.theme), b = versionless(p.theme);
  return p.number == null ? a === b : b.startsWith(a);
};

/** `p` é uma versão ("so foto") da peça `main`: anda com ela e não é outro post. */
export const isVersionOf = (main: { number: number | null; theme: string }, p: { number: number | null; theme: string }) =>
  p.number != null && p.number === main.number && p.theme.length > main.theme.length && versionless(p.theme).startsWith(versionless(main.theme));

const nn = (n: number) => String(n).padStart(2, '0');

/**
 * Troca só o número e o dia do começo do nome (versões "sem logo", "so foto": o resto do nome diz o que é o arquivo).
 * `date`: o dia novo, `null` tira o dia, `undefined` deixa o que está.
 */
export function renumber(file: string, number: number, date?: string | null) {
  const ext = path.extname(file);
  const stem = path.basename(file, ext);
  // `01 – 2027-01-04 Carrossel`: o travessão separava número e data, e não sobra nada para separar
  const rest = stem.replace(/^\d{1,3}(?=[\s–_-])/, '').replace(/^\s*[–-]\s*(?=\d{4}-\d{2}-\d{2}\s)/, ' ').replace(/^(Reels?)\s+\d{1,3}(?=\s*[–-])/i, '$1');
  const clean = date === undefined ? rest : rest
    .replace(/^(\s*-\s*\d{1,2})\s*-\s*\d{4}-\d{2}-\d{2}(?=\s)/, '$1')
    // o traço da lâmina (`2027-01-04 - 02 Carrossel`) fica; o que só separava a data sai
    .replace(/^\s*\d{4}-\d{2}-\d{2}(?:(?=\s+-\s+\d{1,2}\s)|\s+(?:[–-]\s+)?)/, (m) => (/\s$/.test(m) ? ' ' : ''));
  return `${nn(number)}${date ? ` ${date}` : ''}${/^\s/.test(clean) ? '' : ' '}${clean}${ext}`;
}

/** Os nomes novos dos arquivos de uma peça com o número `number` e o dia `date` (como em `renumber`), na ordem de `p.files`. */
function namesOf(p: OrderPiece, number: number, date: string | null | undefined) {
  const metas = p.files.map((f) => ({ f, p: parseFeedName(f), std: parseName(f) }));
  const prefix = () => metas.map((m) => renumber(m.f, number, date));
  // a data que só existe no nome (ninguém pôs no calendário) não pode sumir
  if (p.keepName || metas.some((m) => m.p?.variant || (m.p?.date && date === undefined))) return prefix();
  // o tema como está escrito no nome, se ele já segue o padrão (o leitor da conferência troca "-" por "–")
  const written = metas[0].std?.theme;
  const theme = written && themeKey(written) === themeKey(p.theme) ? written : p.theme;
  if (p.format === 'reels') {
    const names = metas.map((m) => squadName({ number, date, format: 'reels', theme }, 0, 1, path.extname(m.f)));
    return new Set(names.map((n) => n.toLowerCase())).size === names.length ? names : prefix();
  }
  // a lâmina continua com o número dela (se falta a 03, a 04 não vira 03)
  const slide = metas.map((m) => Number(m.p?.slide ?? m.std?.slide ?? NaN));
  const own = slide.every((n) => n >= 1) && new Set(slide).size === slide.length;
  const total = p.format === 'carrossel' ? Math.max(2, p.files.length) : p.files.length;
  return metas.map((m, i) => squadName({ number, date, format: p.format, theme }, own ? slide[i] - 1 : i, total, path.extname(m.f)));
}

/**
 * Plano de nomes. `all` (o botão "Organizar nomes"): todas as peças do calendário ganham número e o nome no padrão. Sem
 * `all` (mudou a data de uma peça): só muda o nome da peça mexida (`moved`) e de quem trocou de número por causa dela.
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

  const groups = new Map<string, OrderPiece[]>();
  for (const p of pieces) {
    const k = `${p.month}|${isVideoPiece(p) ? 'video' : 'feed'}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  for (const list of groups.values()) {
    const last = Math.max(0, ...list.filter((p) => p.live).map((p) => p.number ?? 0));
    // versões da mesma peça ("07 Carrossel – Natal" e "07 Carrossel – Natal – so foto") andam juntas
    const units: OrderPiece[][] = [];
    for (const p of [...list].sort((a, b) => a.theme.length - b.theme.length)) {
      if (p.live) continue;
      const same = units.find(([u]) => sameUnit(u, p));
      if (same) { same.push(p); continue; }
      // sem número e sem dia escolhido: só o botão numera, e só o que já tem nome de post (foto solta da câmera não é post)
      if (p.number == null && !p.chosen && !(opts.all && p.files.every((f) => parseName(f)))) {
        if (opts.all) skipped.push(`${path.basename(p.files[0])}: sem número nem dia escolhido; ponha num dia do calendário para entrar na ordem`);
        continue;
      }
      units.push([p]);
    }
    const dateOf = (u: OrderPiece[]) => (u.find((p) => p.chosen && p.date) ?? u.find((p) => p.date))?.date ?? '9999';
    units.sort((a, b) => dateOf(a).localeCompare(dateOf(b)) || (a[0].number ?? 999) - (b[0].number ?? 999) || a[0].theme.localeCompare(b[0].theme, 'pt-BR'));
    const pool = [...new Set(units.map((u) => u[0].number).filter((n): n is number => n != null && n > last))].sort((a, b) => a - b);
    while (pool.length < units.length) pool.push((pool.at(-1) ?? last) + 1);

    units.forEach((unit, i) => {
      const number = pool[i];
      const set = unit.find((p) => p.fixed && p.date);
      const shown = set ?? unit.find((p) => p.date);
      const date = opts.all && shown ? shown.date : set ? set.date : unit.some((p) => p.chosen) ? null : undefined;
      if (opts.all && !set && shown) fix.push({ ...unit[0], date: shown.date });
      if (opts.all && !shown) undated++;
      // o dia do nome não é mais o do calendário (mudou por outra tela)
      const stale = !!set && unit[0].files.some((f) => { const d = parseFeedName(f)?.date; return !!d && d !== set.date; });
      const touched = opts.all || stale || unit[0].number !== number || unit.some((p) => p.files.some((f) => moved.has(f.toLowerCase())));
      if (!touched) return;
      const id = unitId++;
      // a versão ("so foto") mantém o nome dela, só muda o número
      for (const [v, p] of unit.entries()) namesOf({ ...p, keepName: p.keepName || v > 0 }, number, date).forEach((name, j) => {
        const to = path.join(path.dirname(p.files[j]), name);
        if (path.resolve(to) !== path.resolve(p.files[j])) entries.push({ from: p.files[j], to, unit: id });
      });
    });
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
