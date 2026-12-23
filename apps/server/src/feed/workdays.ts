/**
 * Dias úteis da agência: todo cliente posta de segunda a sexta (1 post de feed por dia útil). Feriado conta como dia de
 * post, mas aparece marcado. Datas sempre em texto AAAA-MM-DD, sem fuso (meio-dia em UTC para somar dias sem erro).
 */

const toDate = (d: string) => new Date(`${d}T12:00:00Z`);
const toText = (d: Date) => d.toISOString().slice(0, 10);

export const addDays = (d: string, n: number) => { const x = toDate(d); x.setUTCDate(x.getUTCDate() + n); return toText(x); };
/** 0 = domingo … 6 = sábado. */
export const weekday = (d: string) => toDate(d).getUTCDay();
export const isWeekend = (d: string) => { const w = weekday(d); return w === 0 || w === 6; };
export const daysBetween = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
export const lastDayOfMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return toText(new Date(Date.UTC(y, m, 0, 12))); };
export const nextMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
export const monthsIn = (from: string, to: string) => {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7) && out.length < 24; m = nextMonth(m)) out.push(m);
  return out;
};

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const cache = new Map<number, Map<string, string>>();
/** Feriados nacionais (e o Carnaval, ponto facultativo) do ano: data → nome. */
export function holidays(year: number) {
  let h = cache.get(year);
  if (h) return h;
  const e = easter(year);
  const fixed: [string, string][] = [
    ['01-01', 'Confraternização Universal'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'], ['09-07', 'Independência'],
    ['10-12', 'Nossa Senhora Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'], ['11-20', 'Consciência Negra'],
    ['12-25', 'Natal'],
  ];
  h = new Map<string, string>([
    ...fixed.map(([d, n]) => [`${year}-${d}`, n] as [string, string]),
    [addDays(e, -48), 'Carnaval'], [addDays(e, -47), 'Carnaval'], [addDays(e, -2), 'Sexta-feira Santa'], [addDays(e, 60), 'Corpus Christi'],
  ]);
  cache.set(year, h);
  return h;
}
export const holidayOf = (d: string) => holidays(Number(d.slice(0, 4))).get(d) ?? null;

/** Todos os dias de `from` a `to` (inclusive), com a marcação de fim de semana e feriado. */
export function calendarDays(from: string, to: string) {
  const out: { date: string; weekend: boolean; holiday: string | null; workday: boolean }[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) {
    const weekend = isWeekend(d);
    out.push({ date: d, weekend, holiday: holidayOf(d), workday: !weekend });
  }
  return out;
}

/** Dias úteis (segunda a sexta, feriados incluídos) de `from` a `to`. */
export const workdays = (from: string, to: string) => calendarDays(from, to).filter((d) => d.workday).map((d) => d.date);

/** Quantos dias úteis passaram depois de `from` até `to` (o próprio `from` não conta). */
export const workdaysSince = (from: string, to: string) => (from >= to ? 0 : workdays(addDays(from, 1), to).length);

/**
 * 1º dia útil livre do mês `ym` (AAAA-MM): segunda a sexta, sem feriado (1º de janeiro não é dia de post) e fora de `taken`.
 * Mês todo ocupado: `null` (a peça fica sem dia, como estoque).
 */
export const firstFreeWorkday = (ym: string, taken: Iterable<string>) => {
  const busy = new Set(taken);
  return calendarDays(`${ym}-01`, lastDayOfMonth(ym)).find((d) => d.workday && !d.holiday && !busy.has(d.date))?.date ?? null;
};
