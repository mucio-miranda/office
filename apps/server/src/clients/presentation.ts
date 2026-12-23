import path from 'node:path';
import type { ContentPost } from '@office/shared';
import { type DriveFile, type Piece, groupFiles, isVideoFormat } from '../feed/core.ts';
import { parseFeedName, themeKey } from '../feed/names.ts';

/**
 * Apresentação do conteúdo do mês para o cliente: uma página para celular com o feed, cada post (lâminas, reels, legenda) e
 * os stories, com "Aprovar" ou "Pedir ajuste" em cada um. A fonte é a pasta do mês: o dia, o formato e o tema vêm do nome do
 * arquivo, como no calendário do Conteúdo do mês. O registro do Office entra com a legenda e a aprovação interna.
 *
 * Tudo aqui é puro (sem disco nem rede): quem chama entrega os arquivos já listados e diz como cada um vira endereço.
 */

export interface PresentedPost {
  /** Formato e tema: não muda quando a data ou o nome do arquivo mudam, então a resposta do cliente continua no post certo. */
  id: string;
  /** Post do calendário do Office, quando há. */
  rowId: string | null;
  /** Muda quando a arte, a legenda ou o dia mudam: resposta dada a outra versão não vale para esta. */
  version: string;
  /** Os arquivos originais, na ordem de postar (o botão Baixar). */
  originals: string[];
  date: string | null;
  format: 'estatico' | 'carrossel' | 'reels' | 'story';
  theme: string;
  caption: string;
  files: string[];
  /** Capa do reels. */
  cover: string | null;
  /** Aprovado aqui dentro: só estes vão para o cliente. */
  approved: boolean;
  /** O que falta antes de enviar (só a equipe vê). */
  warnings: string[];
}

/**
 * `drive` sozinho não é aprovação: arrastar uma peça da pasta para um dia também deixa o post assim. Conta o que passou pela
 * Mesa (tem entrega) ou foi aprovado na janela da apresentação.
 */
const isApproved = (r: Row) => ['aprovado', 'programado', 'postado'].includes(r.status) || !!r.approvedAt || (r.status === 'drive' && !!r.deliveries?.length);
const isVideo = (f: string) => /\.(mp4|mov|m4v|webm)$/i.test(f);
type Row = Pick<ContentPost, 'id' | 'files' | 'date' | 'theme' | 'caption' | 'status'> & { deliveries?: { to: string }[]; approvedAt?: string | null };

/** Uma lâmina por número: havendo versões da mesma lâmina, fica a primeira e a equipe é avisada. */
function slidesOf(piece: Piece, warnings: string[]) {
  const by = new Map<string, string[]>();
  const [year, month] = piece.month.split('-').map(Number);
  for (const f of piece.files.filter((x) => !isVideo(x) || piece.format === 'carrossel')) {
    const k = parseFeedName(f, { year, month })?.slide ?? path.basename(f).match(/[–-]\s*(\d{1,2})\.[^.]+$/)?.[1] ?? '1';
    (by.get(k) ?? by.set(k, []).get(k)!).push(f);
  }
  if ([...by.values()].some((v) => v.length > 1)) warnings.push('há mais de uma versão da mesma lâmina na pasta');
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-BR', { numeric: true })).map(([, v]) => v[0]);
}

/** Os posts do mês, na ordem do calendário (sem dia por último). */
export function presentedPosts(files: DriveFile[], rows: Row[], month: string, version: (files: string[]) => string = () => ''): PresentedPost[] {
  const lower = (f: string) => f.toLowerCase();
  const rowOf = (fs: string[], theme: string, date: string | null) => {
    const set = new Set(fs.map(lower));
    const byFile = rows.find((r) => r.status !== 'cancelado' && [...r.files, ...(r.deliveries ?? []).map((d) => d.to)].some((f) => set.has(lower(f))));
    // a arte foi para a pasta do mês com outro nome de arquivo: o post do calendário é o do mesmo dia e tema
    return byFile ?? rows.find((r) => r.status !== 'cancelado' && r.date === date && themeKey(r.theme) === themeKey(theme)) ?? null;
  };
  const used = new Map<string, number>();
  const make = (format: PresentedPost['format'], theme: string, nameDate: string | null, all: string[], shown: string[], cover: string | null, warnings: string[]): PresentedPost => {
    const row = rowOf(all, theme, nameDate);
    const key = `${format}|${themeKey(theme)}`, nth = (used.get(key) ?? 0) + 1;
    used.set(key, nth);
    const id = nth > 1 ? `${key}|${nth}` : key;
    const date = row?.date || nameDate;
    const caption = row?.caption.trim() ?? '';
    const approved = !!row && isApproved(row);
    if (!date) warnings.push('sem dia no nome do arquivo');
    if (!caption && format !== 'story') warnings.push('sem legenda');
    if (!approved) warnings.push('falta a aprovação interna');
    const originals = cover ? [...shown, cover] : shown;
    return { id, rowId: row?.id ?? null, version: version([date ?? '', caption, ...originals]), originals, date, format, theme, caption, files: shown, cover, approved, warnings };
  };
  const own = files.filter((f) => f.month === month);
  const out = groupFiles(own).map((p) => {
    const warnings: string[] = [];
    if (p.missing.length) warnings.push(`falta a lâmina ${p.missing.join(', ')}`);
    if (isVideoFormat(p.format)) {
      const video = p.files.filter(isVideo);
      if (!video.length) warnings.push('falta o vídeo');
      return make('reels', p.theme, p.date, p.files, video.slice(0, 1), p.files.find((f) => !isVideo(f)) ?? null, warnings);
    }
    return make(p.format === 'carrossel' ? 'carrossel' : 'estatico', p.theme, p.date, p.files, slidesOf(p, warnings), null, warnings);
  });
  const [year, m] = month.split('-').map(Number);
  for (const { path: f } of own) {
    const p = parseFeedName(f, { year, month: m });
    if (!/\.(png|jpe?g|webp|mp4|mov|m4v|webm)$/i.test(f)) continue;
    if (p?.format === 'story' || /[\\/]stor(y|ies)[^\\/]*[\\/]/i.test(f)) out.push(make('story', p?.theme ?? path.basename(f, path.extname(f)), p?.date ?? null, [f], [f], null, []));
  }
  return out.sort((a, b) => (a.date ?? '9').localeCompare(b.date ?? '9') || a.theme.localeCompare(b.theme, 'pt-BR', { numeric: true }));
}

export interface Brand { name: string; signature?: string; handle?: string; logoSvg?: string; colors: { dark: string; soft: string; accent: string; ink: string }; fonts?: { title: string; text: string } }

/** Marca a partir do `marca.json` do cliente; o que faltar cai num neutro. Cor que não for #hex é ignorada (vai para o CSS). */
export function brandOf(name: string, raw: any, logoSvg?: string): Brand {
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
  const font = (v: unknown) => (typeof v === 'string' && /^[\w ]{2,40}$/.test(v) ? v : null);
  const title = font(raw?.fontes?.titulo), text = font(raw?.fontes?.apoio);
  const c = raw?.cores ?? {};
  return {
    name: typeof raw?.nome === 'string' ? raw.nome : name, signature: typeof raw?.assinatura === 'string' ? raw.assinatura : undefined,
    handle: typeof raw?.handle === 'string' ? raw.handle.replace(/^@/, '') : undefined, logoSvg,
    colors: { dark: hex(c.escuro, '#1f2328'), soft: hex(c.acento2, '#eef0f2'), accent: hex(c.neutro, '#c9ced4'), ink: hex(c.texto_escuro, '#1f2328') },
    ...(title && text ? { fonts: { title, text } } : {}),
  };
}

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const FORMATO = { estatico: 'Post', carrossel: 'Carrossel', reels: 'Reels', story: 'Story' } as const;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Perfil do Instagram acima do feed, com o que mudou desde a apresentação anterior. */
export interface ShownProfile { handle: string; name: string; bio: string; avatar: string | null; readAt: string; followers: number; posts: number | null; delta: { since: string; followers: number; posts: number | null } | null }

export interface RenderOptions {
  month: string;
  brand: Brand;
  posts: PresentedPost[];
  profile?: ShownProfile | null;
  /** Endereço de um arquivo na página: a imagem leve, ou o vídeo quando `video`. */
  url: (file: string, video: boolean) => string;
  /** Endereço do arquivo original, para o cliente que posta por conta própria. */
  original: (file: string) => string;
  /** Rascunho da equipe: mostra também o que não foi aprovado e o que falta. Fora dele, só o aprovado entra. */
  draft: boolean;
  /** Para onde vai a resposta do cliente. Sem isso, a página avisa que a resposta não foi enviada. */
  endpoint?: string;
  /** Código da página, que volta com a resposta. */
  page?: string;
}

export function renderPresentation(o: RenderOptions) {
  const [y, m] = o.month.split('-').map(Number);
  const list = o.draft ? o.posts : o.posts.filter((p) => p.approved);
  const feed = list.filter((p) => p.format !== 'story');
  const stories = list.filter((p) => p.format === 'story');
  const n = (f: PresentedPost['format']) => feed.filter((p) => p.format === f).length;
  const summary = [
    n('carrossel') && count(n('carrossel'), 'carrossel', 'carrosséis'), n('estatico') && count(n('estatico'), 'post', 'posts'),
    n('reels') && count(n('reels'), 'reels', 'reels'), stories.length && count(stories.length, 'story', 'stories'),
  ].filter(Boolean).join(' · ');
  const id = new Map(list.map((p, i) => [p, `p${i + 1}`]));
  const when = (p: PresentedPost) => (p.date ? { day: String(Number(p.date.slice(8))), week: SEMANA[new Date(`${p.date}T12:00:00Z`).getUTCDay()], full: `${p.date.slice(8)}/${p.date.slice(5, 7)}` } : { day: '–', week: 'sem dia', full: 'sem dia' });
  const media = (f: string, alt: string, poster?: string | null) => (isVideo(f)
    ? `<video controls playsinline preload="${poster ? 'none' : 'metadata'}" src="${esc(o.url(f, true))}"${poster ? ` poster="${esc(o.url(poster, false))}"` : ''}></video>`
    : `<img src="${esc(o.url(f, false))}" alt="${esc(alt)}" loading="lazy" decoding="async">`);
  const thumb = (p: PresentedPost) => p.cover ?? p.files[0];
  const warn = (p: PresentedPost) => (o.draft && p.warnings.length ? `<p class="warn">Só a equipe vê: ${esc(p.warnings.join(' · '))}.</p>` : '');
  // nome simples, que abre em qualquer aparelho e fica na ordem de postar
  const clean = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const download = (p: PresentedPost) => {
    const name = `${p.date ?? ''} ${FORMATO[p.format]} ${clean(p.theme)}`.trim();
    const files = p.originals.map((f, i) => ({ u: o.original(f), n: `${name}${f === p.cover ? ' capa' : p.files.length > 1 ? ` ${String(i + 1).padStart(2, '0')}` : ''}${path.extname(f).toLowerCase()}` }));
    return files.length ? `<button type="button" class="dl" data-name="${esc(name)}" data-files="${esc(JSON.stringify(files))}">Baixar ${p.format === 'reels' ? 'reels' : p.format === 'story' ? 'story' : 'post'}</button>` : '';
  };
  const answer = (p: PresentedPost) => `<div class="answer" data-id="${esc(p.id)}" data-v="${esc(p.version)}" data-theme="${esc(p.theme)}">
      <div class="btns"><button type="button" class="ok" aria-pressed="false">Aprovar</button><button type="button" class="fix" aria-pressed="false">Pedir ajuste</button></div>
      <label class="note" hidden>O que você quer mudar?<textarea rows="3" maxlength="1000"></textarea></label></div>`;
  const slides = (p: PresentedPost) => (p.files.length > 1
    // nada sobre nem embaixo da arte: o contador e os controles ficam acima, e a lâmina seguinte aparece cortada na borda
    ? `<div class="car"><div class="bar"><span class="pos" aria-live="polite">1 de ${p.files.length}</span><button type="button" class="sheet" aria-expanded="false">Ver todas</button>${download(p)}
        <span class="nav"><button type="button" class="prev" aria-label="Lâmina anterior" disabled>←</button><button type="button" class="next" aria-label="Próxima lâmina">→</button></span></div>
        <div class="track" tabindex="0" role="group" aria-label="Lâminas de ${esc(p.theme)}">${p.files.map((f, i) => `<figure>${media(f, `${p.theme}, lâmina ${i + 1} de ${p.files.length}`)}</figure>`).join('')}</div></div>`
    : `<div class="bar solo">${download(p)}</div><div class="one">${p.files[0] ? media(p.files[0], p.theme, p.cover) : ''}</div>`);
  const post = (p: PresentedPost) => { const w = when(p); return `<article class="post" id="${id.get(p)}">
      <header><span class="day">${w.day}</span><div><p class="meta">${w.week} · ${FORMATO[p.format]}${p.format === 'carrossel' ? ` de ${count(p.files.length, 'lâmina', 'lâminas')}` : ''}</p><h3>${esc(p.theme)}</h3></div></header>
      ${warn(p)}${slides(p)}
      ${p.caption ? `<details class="cap"${p.caption.length < 280 ? ' open' : ''}><summary>Legenda</summary><p>${esc(p.caption)}</p><button type="button" class="copy">Copiar legenda</button></details>` : ''}
      ${answer(p)}</article>`; };
  const num = (x: number) => x.toLocaleString('pt-BR');
  const change = (d: number | null | undefined) => (d ? ` <span class="${d > 0 ? 'up' : 'down'}"><span aria-hidden="true">${d > 0 ? '↑' : '↓'} ${num(Math.abs(d))}</span><span class="sr">${num(Math.abs(d))} a ${d > 0 ? 'mais' : 'menos'}</span></span>` : '');
  const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const readDay = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10);
  const profile = (p: ShownProfile) => `<section class="prof" aria-label="Perfil no Instagram"><div class="who">${p.avatar ? `<img src="${esc(p.avatar)}" alt="" width="76" height="76">` : ''}
<div><p class="at">@${esc(p.handle)}</p><ul>${p.posts === null ? '' : `<li><b>${num(p.posts)}</b>${change(p.delta?.posts)} ${p.posts === 1 ? 'post' : 'posts'}</li>`}<li><b>${num(p.followers)}</b>${change(p.delta?.followers)} ${p.followers === 1 ? 'seguidor' : 'seguidores'}</li></ul></div></div>
<p class="bio">${p.name ? `<b>${esc(p.name)}</b>\n` : ''}${esc(p.bio)}</p><p class="read">Números de ${dm(readDay(p.readAt))}${p.delta && (p.delta.followers || p.delta.posts) ? `, comparados com ${dm(p.delta.since)}` : ''}</p></section>`;
  const f = o.brand.fonts;
  const fam = (x: string) => encodeURIComponent(x).replace(/%20/g, '+');
  const c = o.brand.colors;
  const title = `${MESES[m - 1]} de ${y}`;
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="${c.soft}">
<title>Conteúdo de ${title} · ${esc(o.brand.name)}</title>
${f ? `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${fam(f.title)}:wght@600;700&family=${fam(f.text)}:wght@400;600;700&display=swap">` : ''}
<style>
:root{--dark:${c.dark};--soft:${c.soft};--accent:${c.accent};--ink:${c.ink};--t:${f ? `'${f.title}',` : ''}system-ui,sans-serif;--b:${f ? `'${f.text}',` : ''}system-ui,sans-serif}
*{box-sizing:border-box}html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:var(--ink);font:400 17px/1.55 var(--b);padding-bottom:calc(92px + env(safe-area-inset-bottom))}
main{container-type:inline-size}main>div,.hero>div{max-width:560px;margin:0 auto;padding:0 20px}h1,h2,h3{font-family:var(--t);line-height:1.15;margin:0;text-wrap:balance}
.team{background:var(--ink);color:#fff;font-size:14px;padding:10px 20px;text-align:center}
.hero{background:var(--soft);padding:36px 0 40px}.logo svg{display:block;width:150px;height:auto}.brand{font:700 20px var(--t);margin:0}
h1{font-size:clamp(34px,10vw,48px);color:var(--dark);margin-top:32px}.sum{margin:10px 0 0;font-weight:600}.how{margin:16px 0 0;max-width:42ch}
h2{font-size:24px;color:var(--dark);margin:44px 0 16px}
.prof{margin:0 0 18px}.who{display:flex;gap:16px;align-items:center}.who img{flex:none;width:76px;height:76px;border-radius:50%;object-fit:cover;background:var(--soft)}.at{margin:0;font-weight:700}
.prof ul{list-style:none;margin:4px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:2px 18px}.prof b{font-weight:700}.up,.down{font-size:13px;font-weight:700;white-space:nowrap}.up{color:#1c7a45}.down{color:#a63d12}
.bio{margin:12px 0 0;font-size:16px;line-height:1.45;white-space:pre-line;overflow-wrap:anywhere}.read{margin:6px 0 0;font-size:13px}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;margin:0 -20px}.grid a{position:relative;display:block;aspect-ratio:4/5;background:var(--soft);overflow:hidden}
.grid img,.grid video{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}.grid span{position:absolute;left:6px;bottom:6px;background:#fff;color:var(--dark);font:700 13px/1 var(--b);padding:5px 7px;border-radius:6px}
.grid a.is-ok::after,.grid a.is-fix::after{position:absolute;right:6px;top:6px;font:700 12px/1 var(--b);padding:5px 7px;border-radius:6px;color:#fff}
.grid a.is-ok::after{content:'Aprovado';background:#1c7a45}.grid a.is-fix::after{content:'Ajuste';background:#a63d12}
.post{padding:32px 0;border-top:1px solid var(--soft);scroll-margin-top:8px}.post:first-of-type{border-top:0;padding-top:0}
.post header{display:flex;gap:14px;align-items:center;margin-bottom:16px}.day{flex:none;font:700 34px/1 var(--t);color:var(--dark);min-width:48px}.meta{margin:0 0 2px;font-size:15px}h3{font-size:19px}
.track{--off:max(20px,(100cqw - 520px)/2);--s:min(84cqw,400px,62vh);display:flex;overflow-x:auto;scroll-snap-type:x mandatory;margin:0 calc(var(--off)*-1);padding:0 calc(100cqw - var(--off) - var(--s)) 0 var(--off);scroll-padding-left:var(--off);scrollbar-width:none}.track::-webkit-scrollbar{display:none}
.track figure{flex:0 0 var(--s);margin:0;scroll-snap-align:start}.track img,.track video,.one img,.one video{width:100%;display:block;background:var(--soft)}.track img{aspect-ratio:4/5;object-fit:contain}.one{margin:0 -20px}.one video{max-height:80vh}
.open .track{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:0 20px 0 var(--off)}.open .pos{visibility:hidden}.nav{display:none;gap:8px}.open .nav{visibility:hidden}.nav button{width:48px;height:48px;border-radius:50%;border:2px solid var(--accent);background:#fff;font-size:20px;line-height:1}.nav button:disabled{opacity:.35;cursor:default}
.bar{display:flex;gap:16px;align-items:center;min-height:48px;margin-top:-8px}.sheet{margin-left:auto}.pos{font-weight:600;font-variant-numeric:tabular-nums}
button{font:700 16px var(--b);color:var(--dark);cursor:pointer;touch-action:manipulation}.sheet,.dl,.copy{background:none;border:0;padding:12px 0;text-decoration:underline;text-underline-offset:4px;white-space:nowrap}.dl:disabled{opacity:.6;cursor:progress}.solo .dl{margin-left:auto}
.cap{margin:10px 0 0}.cap summary{font-weight:700;cursor:pointer;padding:8px 0}.cap p{margin:0;white-space:pre-line;overflow-wrap:anywhere}
.btns{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px}.btns button{min-height:50px;border-radius:12px;border:2px solid var(--accent);background:#fff}
.ok[aria-pressed=true]{background:#1c7a45;border-color:#1c7a45;color:#fff}.fix[aria-pressed=true]{background:#a63d12;border-color:#a63d12;color:#fff}
.note{display:block;margin-top:14px;font-weight:600}.note[hidden]{display:none}textarea{display:block;width:100%;margin-top:6px;border:2px solid var(--accent);border-radius:12px;padding:12px;font:400 17px/1.4 var(--b);color:inherit;resize:vertical}
.warn{background:#fff3d6;color:#5b3d00;font-size:15px;padding:10px 12px;border-radius:10px;margin:0 0 14px}
.st{display:grid;grid-template-columns:1fr 1fr;gap:24px 12px}.st img,.st video{width:100%;aspect-ratio:9/16;object-fit:cover;border-radius:12px;background:var(--soft);display:block}.st .btns{grid-template-columns:1fr;gap:8px}.st .meta{margin:0 0 6px;font-weight:600}
.send{position:fixed;inset:auto 0 0;background:#fff;border-top:1px solid var(--accent);padding:12px 20px calc(12px + env(safe-area-inset-bottom))}.send>div{max-width:520px;margin:0 auto;display:flex;gap:12px;align-items:center;justify-content:space-between}
.send p{margin:0;font-size:15px;line-height:1.3}.send button{flex:none;min-height:50px;padding:0 20px;border-radius:12px;border:0;background:var(--dark);color:#fff}
${o.draft ? '' : `/* o plano grátis da Netlify põe um selo de 197x64 no canto inferior direito: o botão sobe e o selo fica com espaço próprio */
@media(max-width:920px){body{padding-bottom:calc(150px + env(safe-area-inset-bottom))}.send>div{flex-direction:column-reverse;align-items:stretch;gap:8px}.send button{width:100%}.send p{min-height:44px;margin-right:185px;display:flex;align-items:center}}
`}:focus-visible{outline:3px solid var(--dark);outline-offset:2px}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}@media(min-width:600px){.grid,.one{margin:0}}
@media(min-width:760px){.car .bar{margin-bottom:12px}.car .track{cursor:grab;scroll-snap-type:x proximity}.car .track.drag{cursor:grabbing;scroll-snap-type:none;user-select:none}.nav{display:flex}.car.open .track{grid-template-columns:repeat(3,minmax(0,400px));gap:12px;padding-right:40px;cursor:auto}}
</style></head><body>
${o.draft ? '<div class="team">Rascunho da equipe. O cliente só recebe os posts aprovados.</div>' : ''}
<div class="hero"><div>${o.brand.logoSvg ? `<div class="logo" role="img" aria-label="${esc(o.brand.name)}">${o.brand.logoSvg}</div>` : `<p class="brand">${esc(o.brand.name)}</p>`}
<h1>${title}</h1><p class="sum">${summary || 'Nenhum post aprovado ainda'}</p>${list.length ? '<p class="how">Veja cada post, aprove ou diga o que quer mudar. No fim, toque em Enviar respostas.</p>' : ''}</div></div>
<main><div>
${feed.length ? `<h2>Como fica no feed</h2>${o.profile ? profile(o.profile) : ''}<div class="grid">${[...feed].reverse().map((p) => `<a href="#${id.get(p)}" data-for="${esc(p.id)}" aria-label="${esc(`${when(p).full}, ${p.theme}`)}">${thumb(p) ? (isVideo(thumb(p)) ? `<video muted playsinline preload="metadata" src="${esc(o.url(thumb(p), true))}"></video>` : media(thumb(p), '')) : ''}<span>${when(p).full}</span></a>`).join('')}</div>
<h2>Post a post</h2>${feed.map(post).join('\n')}` : ''}
${stories.length ? `<h2>Stories</h2><div class="st">${stories.map((p) => `<div id="${id.get(p)}"><p class="meta">${when(p).full} · ${when(p).week}</p>${download(p)}${media(p.files[0], p.theme)}${warn(p)}${answer(p)}</div>`).join('')}</div>` : ''}
</div></main>
${list.length ? `<div class="send"><div><p id="status" role="status"></p><button type="button" id="all">Aprovar tudo</button></div></div>` : ''}
<script>
(function(){
var PAGE=${JSON.stringify(o.page ?? null)},END=${JSON.stringify(o.endpoint ?? null).replace(/</g, '\\u003c')},KEY='conteudo:'+location.pathname,st={},busy=false;
try{st=JSON.parse(localStorage.getItem(KEY)||'{}')||{}}catch(e){}
var all=[].slice.call(document.querySelectorAll('.answer')),status=document.getElementById('status'),btn=document.getElementById('all'),sent=false;
function save(){try{localStorage.setItem(KEY,JSON.stringify(st))}catch(e){}}
function draw(){var ok=0,fix=0;all.forEach(function(el){var a=st[el.dataset.id]||{},v=a.v;
el.querySelector('.ok').setAttribute('aria-pressed',v==='ok');el.querySelector('.fix').setAttribute('aria-pressed',v==='fix');
el.querySelector('.note').hidden=v!=='fix';if(v==='ok')ok++;if(v==='fix')fix++;
document.querySelectorAll('.grid a').forEach(function(g){if(g.dataset.for===el.dataset.id)g.className=v?'is-'+v:''})});
if(!btn)return;var left=all.length-ok-fix;
if(!sent)status.textContent=left?'Faltam '+left+' de '+all.length:ok+(ok===1?' aprovado':' aprovados')+(fix?', '+fix+' com ajuste':'');
btn.textContent=left?(ok+fix?'Aprovar o resto':'Aprovar tudo'):'Enviar respostas'}
all.forEach(function(el){var id=el.dataset.id;if(st[id]&&st[id].h!==el.dataset.v)delete st[id];var t=el.querySelector('textarea');t.value=(st[id]||{}).note||'';
function set(v){var a=st[id]||{};st[id]={v:a.v===v?null:v,note:t.value,h:el.dataset.v};sent=false;save();draw();if(st[id].v==='fix')t.focus()}
el.querySelector('.ok').onclick=function(){set('ok')};el.querySelector('.fix').onclick=function(){set('fix')};
t.oninput=function(){st[id]={v:'fix',note:t.value,h:el.dataset.v};sent=false;save()}});
if(btn)btn.onclick=function(){if(busy)return;var open=all.filter(function(el){return !(st[el.dataset.id]||{}).v});
if(open.length){open.forEach(function(el){st[el.dataset.id]={v:'ok',note:'',h:el.dataset.v}});sent=false;save();draw();return}
var empty=all.filter(function(el){var a=st[el.dataset.id];return a.v==='fix'&&!a.note.trim()})[0];
if(empty){sent=true;status.textContent='Conte o que mudar em "'+empty.dataset.theme+'"';empty.querySelector('textarea').focus();return}
if(!END){sent=true;status.textContent='Teste: a resposta ficou só neste aparelho';return}
busy=true;btn.disabled=true;status.textContent='Enviando…';
fetch(END,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({'form-name':'respostas',pagina:PAGE,respostas:JSON.stringify(all.map(function(el){var a=st[el.dataset.id];return{id:el.dataset.id,v:el.dataset.v,r:a.v,t:a.v==='fix'?a.note.trim():''}}))}).toString()})
.then(function(r){if(!r.ok)throw 0;sent=true;status.textContent='Respostas enviadas'}).catch(function(){sent=true;status.textContent='Não enviou. Confira a internet e tente de novo'}).then(function(){busy=false;btn.disabled=false})};
document.querySelectorAll('.car').forEach(function(c){var t=c.querySelector('.track'),p=c.querySelector('.pos'),b=c.querySelector('.sheet'),prev=c.querySelector('.prev'),next=c.querySelector('.next'),n=t.children.length;
var calm=matchMedia('(prefers-reduced-motion:reduce)').matches;
function w(){return t.children[0].getBoundingClientRect().width||1}
function pos(){if(c.classList.contains('open'))return;var a=Math.min(n,Math.round(t.scrollLeft/w())+1);p.textContent=a+' de '+n;prev.disabled=a<2;next.disabled=a>=n}
function go(d){t.scrollTo({left:(Math.round(t.scrollLeft/w())+d)*w(),behavior:calm?'auto':'smooth'})}
prev.onclick=function(){go(-1)};next.onclick=function(){go(1)};
t.addEventListener('keydown',function(e){if(e.target!==t||c.classList.contains('open'))return;if(e.key==='ArrowRight'){e.preventDefault();go(1)}if(e.key==='ArrowLeft'){e.preventDefault();go(-1)}});
t.addEventListener('scroll',pos,{passive:true});addEventListener('resize',pos);
t.addEventListener('dragstart',function(e){e.preventDefault()});
var x=null,from=0;
t.addEventListener('pointerdown',function(e){if(e.pointerType!=='mouse'||e.button||c.classList.contains('open')||e.target.tagName==='VIDEO')return;x=e.clientX;from=t.scrollLeft;t.setPointerCapture(e.pointerId);t.classList.add('drag')});
t.addEventListener('pointermove',function(e){if(x!==null)t.scrollLeft=from-(e.clientX-x)});
function drop(){if(x===null)return;x=null;t.classList.remove('drag')}t.addEventListener('pointerup',drop);t.addEventListener('pointercancel',drop);
b.onclick=function(){var o=c.classList.toggle('open');b.setAttribute('aria-expanded',o);b.textContent=o?'Ver em sequência':'Ver todas';if(!o){t.scrollLeft=0;pos()}};pos()});
// baixar: no celular abre a folha do sistema (Salvar imagens); no computador, um .zip com os originais e a legenda
var CRC=[];for(var ci=0;ci<256;ci++){for(var cv=ci,ck=0;ck<8;ck++)cv=cv&1?3988292384^(cv>>>1):cv>>>1;CRC[ci]=cv>>>0}
function crc(b){for(var c=4294967295,i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return(c^4294967295)>>>0}
function zip(items){var parts=[],dir=[],at=0,enc=new TextEncoder();items.forEach(function(it){var n=enc.encode(it.n),c=crc(it.b),h=function(sig,extra){var v=new DataView(new ArrayBuffer(extra?46:30)),o=0;
v.setUint32(0,sig,true);o=4;if(extra){v.setUint16(4,20,true);o=6}v.setUint16(o,20,true);v.setUint16(o+2,2048,true);v.setUint16(o+8,33,true);v.setUint32(o+10,c,true);v.setUint32(o+14,it.b.length,true);v.setUint32(o+18,it.b.length,true);v.setUint16(o+22,n.length,true);if(extra)v.setUint32(42,at,true);return new Uint8Array(v.buffer)};
parts.push(h(67324752),n,it.b);dir.push(h(33639248,true),n);at+=30+n.length+it.b.length});
var size=dir.reduce(function(s,x){return s+x.length},0),e=new DataView(new ArrayBuffer(22));e.setUint32(0,101010256,true);e.setUint16(8,items.length,true);e.setUint16(10,items.length,true);e.setUint32(12,size,true);e.setUint32(16,at,true);
return new Blob(parts.concat(dir,[new Uint8Array(e.buffer)]),{type:'application/zip'})}
function give(blob,name){var a=document.createElement('a'),u=URL.createObjectURL(blob);a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u)},60000)}
document.querySelectorAll('.dl').forEach(function(b){var label=b.textContent,ready=null,phone=matchMedia('(pointer:coarse)').matches;
function reset(t){b.disabled=false;b.textContent=t||label}
function save(){var files=ready.map(function(x){return new File([x.b],x.n,{type:x.t})});
if(phone&&navigator.canShare&&navigator.canShare({files:files}))return navigator.share({files:files}).then(function(){reset()},function(e){if(e.name==='AbortError')reset();else if(e.name==='NotAllowedError')reset('Salvar agora');else{each();reset()}});
if(phone||ready.length===1)each();else{var cap=b.closest('.post').querySelector('.cap p'),list=ready.slice();if(cap)list.push({n:'legenda.txt',b:new TextEncoder().encode(cap.textContent)});give(zip(list),b.dataset.name+'.zip')}
reset()}
function each(){ready.forEach(function(x,i){setTimeout(function(){give(new Blob([x.b],{type:x.t}),x.n)},i*400)})}
b.onclick=function(){if(ready)return save();b.disabled=true;b.textContent='Preparando…';
Promise.all(JSON.parse(b.dataset.files).map(function(f){return fetch(f.u).then(function(r){if(!r.ok)throw 0;return r.blob()}).then(function(bl){return bl.arrayBuffer().then(function(a){return{n:f.n,t:bl.type,b:new Uint8Array(a)}})})})).then(function(x){ready=x;return save()}).catch(function(){ready=null;reset('Tentar baixar de novo')})}});
document.querySelectorAll('.copy').forEach(function(b){b.onclick=function(){var t=b.previousElementSibling;navigator.clipboard.writeText(t.textContent).then(function(){b.textContent='Legenda copiada';setTimeout(function(){b.textContent='Copiar legenda'},2500)},function(){var r=document.createRange();r.selectNodeContents(t);var s=getSelection();s.removeAllRanges();s.addRange(r);b.textContent='Legenda selecionada: copie'})}});
draw()})();
</script></body></html>`;
}
