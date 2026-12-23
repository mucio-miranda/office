import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { ContentPost, PostFormat } from '@office/shared';
import { themeKey } from '../feed/names.ts';
import { clientPaths, type LayoutMap } from './layout.ts';
import type { PresentedPost } from './presentation.ts';

/** Post da agenda do mês que ainda não tem arte na pasta. `inOffice: false` = só está no planejamento do Drive. */
export interface PlannedPost { date: string; format: PostFormat; theme: string; inOffice: boolean }

const formatOf = (s: unknown): PostFormat | null => {
  const k = themeKey(String(s ?? ''));
  return k.startsWith('carrossel') ? 'carrossel' : k.startsWith('reel') ? 'reels' : k.startsWith('estatico') || k === 'post' ? 'estatico' : k.startsWith('stor') ? 'story' : null;
};

/** `PROJETOS/FEED AAAA-MM .../planejamento/calendario.json`, onde a conversa do cliente monta o calendário do mês. */
export function planningOf(base: string, month: string, map: LayoutMap): PlannedPost[] {
  try {
    const projects = clientPaths(base, map).abs('projetos');
    const dir = readdirSync(projects).find((n) => n.toUpperCase().startsWith(`FEED ${month}`));
    if (!dir) return [];
    const raw = JSON.parse(readFileSync(path.join(projects, dir, 'planejamento', 'calendario.json'), 'utf8').replace(/^\uFEFF/, ''));
    return (Array.isArray(raw?.posts) ? raw.posts : []).slice(0, 60).flatMap((x: any): PlannedPost[] => {
      const format = formatOf(x?.formato), theme = String(x?.tema ?? '').trim().slice(0, 200);
      return format && theme && /^\d{4}-\d{2}-\d{2}$/.test(x?.data) && x.data.startsWith(month) ? [{ date: x.data, format, theme, inOffice: false }] : [];
    });
  } catch { return []; }
}

/** A agenda do mês menos o que já tem arte: posts do Office e, do planejamento, os que o Office ainda não tem. */
export function withoutArt(posts: Pick<PresentedPost, 'rowId' | 'date' | 'theme'>[], rows: Pick<ContentPost, 'id' | 'date' | 'format' | 'theme' | 'status'>[], planning: PlannedPost[], month: string): PlannedPost[] {
  const shown = new Set(posts.map((p) => p.rowId)), art = new Set(posts.map((p) => themeKey(p.theme)));
  const mine = rows.filter((r) => r.date.startsWith(month));
  const office = mine.filter((r) => r.status !== 'cancelado' && r.status !== 'postado' && r.format !== 'capa-reels' && !shown.has(r.id) && !art.has(themeKey(r.theme)));
  // cancelado no Office também conta como conhecido: não volta pela agenda
  const known = new Set(rows.map((r) => themeKey(r.theme)));
  return [...office.map((r) => ({ date: r.date, format: r.format, theme: r.theme, inOffice: true })), ...planning.filter((p) => !known.has(themeKey(p.theme)) && !art.has(themeKey(p.theme)))]
    .sort((a, b) => a.date.localeCompare(b.date));
}
