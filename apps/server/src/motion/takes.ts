import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/**
 * Escolha de take por frase, ao vivo no Estúdio.
 *
 * O funcionário decupa: para cada frase do roteiro, corta cada tentativa num arquivo pequeno (`assets/takes/`, com folga
 * antes e depois) e descreve tudo em `takes.json` na raiz do projeto do HyperFrames. A montagem é do Office: ele escreve
 * as falas em sequência no `index.html` (entre os marcadores `<!-- takes:inicio -->` e `<!-- takes:fim -->`), acerta a
 * duração total, recalcula o tempo de tudo o que estiver preso a uma frase (`data-frase="f03" data-offset="0.4"`), põe os
 * tempos em `window.TAKES` (entre `<!-- tempos:inicio -->` e `<!-- tempos:fim -->`, para o zoom e o que mais o
 * funcionário animar) e gera a legenda no estilo escolhido. Trocar o take é só reescrever: a prévia do HyperFrames vê o
 * arquivo mudar e atualiza sozinha.
 */

const word = z.object({ p: z.string(), ini: z.number(), fim: z.number() });
const take = z.object({
  id: z.string().min(1).max(40),
  /** arquivo do take, relativo ao projeto (ex.: assets/takes/f01-t2.mp4) */
  arquivo: z.string().min(1).max(400),
  /** onde a fala começa e termina dentro do arquivo (s) */
  inicio: z.number().min(0),
  fim: z.number().positive(),
  /** o que foi dito neste take */
  fala: z.string().max(2000).optional(),
  /** observação do funcionário: frase completa, tropeço, boca parada, energia */
  nota: z.string().max(600).optional(),
  /** palavras com tempo dentro do arquivo (para a legenda) */
  palavras: z.array(word).max(400).optional(),
}).passthrough();
const frase = z.object({
  id: z.string().min(1).max(40).regex(/^[\w-]+$/),
  texto: z.string().max(2000),
  takes: z.array(take).min(1).max(30),
  recomendado: z.string().optional(),
  escolhido: z.string().optional(),
  /** corte fino escolhido no Estúdio (s): ini > 0 começa depois, fim > 0 termina depois */
  ajuste: z.object({ ini: z.number(), fim: z.number() }).optional(),
  /** palavras que a legenda destaca nesta frase */
  destaques: z.array(z.string().max(60)).max(20).optional(),
  /** movimento de câmera nesta frase (o Office anima no tempo da frase) */
  camera: z.object({ tipo: z.enum(['nenhum', 'zoom-lento', 'punch', 'afastar', 'tremida']), forca: z.number().min(0.2).max(3).optional() }).optional(),
}).passthrough();
export const takesSchema = z.object({
  versao: z.literal(1).optional(),
  titulo: z.string().max(200).optional(),
  frases: z.array(frase).min(1).max(120),
  /** pasta do estilo de legenda na biblioteca; vazio = a legenda é do funcionário (o Office não mexe) */
  estilo: z.string().max(120).nullable().optional(),
  largura: z.number().int().optional(),
  altura: z.number().int().optional(),
  /**
   * cor do vídeo (vale para todos os takes): preset do HyperFrames + ajustes; `grading` é o formato completo que vai no
   * atributo data-color-grading de cada fala (o Office calcula ao mudar no Estúdio)
   */
  imagem: z.object({
    preset: z.string().max(60).optional(),
    intensidade: z.number().min(0).max(1).optional(),
    ajuste: z.record(z.string(), z.number()).optional(),
    acabamento: z.record(z.string(), z.number()).optional(),
    grading: z.record(z.string(), z.unknown()).optional(),
  }).passthrough().nullable().optional(),
}).passthrough();
export type TakesDoc = z.infer<typeof takesSchema>;
export type Frase = TakesDoc['frases'][number];
export type Take = Frase['takes'][number];

export const takesFile = (dir: string) => path.join(dir, 'takes.json');

export function readTakes(dir: string): TakesDoc | null {
  const f = takesFile(dir);
  if (!existsSync(f)) return null;
  const parsed = takesSchema.safeParse(JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')));
  if (!parsed.success) throw new Error(`takes.json fora do formato: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return parsed.data;
}

export const writeTakes = (dir: string, doc: TakesDoc) => writeFileSync(takesFile(dir), `${JSON.stringify(doc, null, 2)}\n`, 'utf8');

export const chosenOf = (f: Frase): Take => f.takes.find((t) => t.id === f.escolhido) ?? f.takes.find((t) => t.id === f.recomendado) ?? f.takes[0];

export interface Slot { id: string; ini: number; fim: number; take: Take; mediaIn: number; mediaOut: number }

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Onde cada frase cai no vídeo, com o take escolhido e o corte fino. */
export function slotsOf(doc: TakesDoc): { slots: Slot[]; total: number } {
  let t = 0;
  const slots = doc.frases.map((f) => {
    const tk = chosenOf(f);
    const mediaIn = Math.max(0, tk.inicio + (f.ajuste?.ini ?? 0));
    const mediaOut = Math.max(mediaIn + 0.2, tk.fim + (f.ajuste?.fim ?? 0));
    const s: Slot = { id: f.id, ini: r2(t), fim: r2(t + mediaOut - mediaIn), take: tk, mediaIn: r2(mediaIn), mediaOut: r2(mediaOut) };
    t = s.fim;
    return s;
  });
  return { slots, total: r2(t) };
}

// ---------------------------------------------------------------- estilos de legenda

const fonte = z.object({ familia: z.string().max(80), arquivo: z.string().max(200), estilo: z.string().max(20).optional(), peso: z.string().max(20).optional() });
export const styleSchema = z.object({
  nome: z.string().min(1).max(80),
  descricao: z.string().max(600).optional(),
  /** CSS das classes .linha (o grupo de palavras na tela) e .dest (palavra destacada); .pal é cada palavra */
  css: z.string().max(20000),
  fontes: z.array(fonte).max(8).optional(),
  palavrasPorGrupo: z.number().int().min(1).max(8).optional(),
  /** altura do centro da legenda, em px do quadro (1920 de altura) */
  posicaoY: z.number().optional(),
  animacao: z.enum(['pop', 'subir', 'palavra', 'nenhuma']).optional(),
  maiusculas: z.boolean().optional(),
  referencias: z.array(z.string().max(300)).max(20).optional(),
  /** enquanto o funcionário monta o estilo a partir das referências */
  status: z.enum(['pronto', 'aguardando']).optional(),
});
export type CaptionStyle = z.infer<typeof styleSchema>;

/** Biblioteca de estilos: na pasta da agência quando existe, senão na raiz do escritório. */
export function stylesDir(rootPath: string) {
  const agency = path.join(rootPath, 'AGENCIA');
  return existsSync(agency) ? path.join(agency, 'BIBLIOTECA', 'ESTILOS DE LEGENDA') : path.join(rootPath, 'ESTILOS DE LEGENDA');
}

export function listStyles(rootPath: string): (CaptionStyle & { slug: string; erro?: string })[] {
  const dir = stylesDir(rootPath);
  if (!existsSync(dir)) return [];
  const out: (CaptionStyle & { slug: string; erro?: string })[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const f = path.join(dir, e.name, 'estilo.json');
    if (!existsSync(f)) continue;
    try {
      const s = styleSchema.safeParse(JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')));
      out.push(s.success ? { ...s.data, slug: e.name } : { nome: e.name, css: '', slug: e.name, erro: s.error.issues[0]?.message });
    } catch (err) { out.push({ nome: e.name, css: '', slug: e.name, erro: (err as Error).message }); }
  }
  return out.sort((a, b) => a.nome.localeCompare(b.nome));
}

export function readStyle(rootPath: string, slug: string): CaptionStyle | null {
  if (!/^[^\\/:*?"<>|]+$/.test(slug) || slug.startsWith('.')) return null;
  const f = path.join(stylesDir(rootPath), slug, 'estilo.json');
  if (!existsSync(f)) return null;
  const s = styleSchema.safeParse(JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')));
  return s.success ? s.data : null;
}

export const slugOf = (name: string) => name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w -]/g, '').trim().replace(/\s+/g, ' ').slice(0, 60) || 'estilo';

// ---------------------------------------------------------------- montagem

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\w]/g, '');

interface Group { ini: number; fim: number; words: { p: string; ini: number; fim: number; dest: boolean }[] }

/** Palavras do take escolhido no tempo do vídeo, em grupos curtos (quebra também na pontuação). */
export function captionGroups(doc: TakesDoc, slots: Slot[], perGroup: number): Group[] {
  const groups: Group[] = [];
  for (const s of slots) {
    const f = doc.frases.find((x) => x.id === s.id)!;
    const dest = new Set((f.destaques ?? []).map(norm));
    const words = (s.take.palavras ?? []).filter((w) => w.fim > s.mediaIn + 0.02 && w.ini < s.mediaOut - 0.02)
      .map((w) => ({ p: w.p, ini: r2(s.ini + Math.max(0, w.ini - s.mediaIn)), fim: r2(s.ini + Math.min(w.fim, s.mediaOut) - s.mediaIn), dest: dest.has(norm(w.p)) }));
    let cur: Group | null = null;
    for (const w of words) {
      if (!cur) cur = { ini: w.ini, fim: s.fim, words: [] };
      cur.words.push(w);
      if (cur.words.length >= perGroup || /[.,!?;:]$/.test(w.p)) { groups.push(cur); cur = null; }
    }
    if (cur) groups.push(cur);
  }
  // cada grupo fica até o próximo começar (ou até o fim da sua frase)
  for (let i = 0; i < groups.length; i++) {
    const next = groups[i + 1];
    const slotEnd = slots.find((s) => groups[i].ini >= s.ini && groups[i].ini < s.fim)?.fim ?? groups[i].fim;
    groups[i].fim = r2(Math.max(groups[i].ini + 0.15, Math.min(slotEnd, next ? next.ini : slotEnd)));
  }
  return groups;
}

// ------------------------------------------------------------ legendas prontas do HyperFrames

/** Estilos de legenda do catálogo que trazem as palavras numa lista com tempo (o Office troca pelas do vídeo). */
export const HF_CAPTIONS_AUTO = ['caption-clip-wipe', 'caption-gradient-fill', 'caption-highlight', 'caption-kinetic-slam',
  'caption-matrix-decode', 'caption-neon-glow', 'caption-particle-burst', 'caption-texture'];
const HF_PER_GROUP = 3;

/**
 * Adapta um estilo de legenda do HyperFrames (feito em 1920x1080 com um texto de exemplo) ao vídeo: troca as palavras,
 * os grupos e as palavras de destaque pelas dos takes, ajusta o tamanho do quadro e a altura da legenda e passa a ser a
 * composição "legendas" (a mesma que o index.html já chama).
 */
export function hfCaptionHtml(src: string, groups: Group[], w: number, h: number, total: number) {
  const words = groups.flatMap((g) => g.words.map((x) => ({ text: x.p, start: x.ini, end: Math.max(x.fim, r2(x.ini + 0.08)) })));
  const spans: { wordStart: number; wordEnd: number; start: number; end: number }[] = [];
  let n = 0;
  for (const g of groups) { if (!g.words.length) continue; spans.push({ wordStart: n, wordEnd: n + g.words.length - 1, start: g.ini, end: g.fim }); n += g.words.length; }
  const kw = groups.flatMap((g) => g.words).flatMap((x, i) => (x.dest ? [i] : []));
  const wordsRe = /var WORDS = \[[\s\S]*?\n\s*\];/;
  const orig = src.match(wordsRe)?.[0];
  if (!orig || !/start:/.test(orig)) throw new Error('Este estilo do HyperFrames não aceita o texto automático; peça ao funcionário para adaptar.');
  let s = src.replace(wordsRe, `var WORDS = ${JSON.stringify(words)};`);
  s = s.replace(/var GROUPS = \[[\s\S]*?\n\s*\];/, `var GROUPS = ${JSON.stringify(spans)};`);
  s = s.replace(/var RAW_GROUPS = \[[\s\S]*?\n\s*\];/, `var RAW_GROUPS = ${JSON.stringify(spans.map((g) => [g.wordStart, g.wordEnd]))};`);
  s = s.replace(/var KEYWORDS = new Set\(\[[^\]]*\]\);/, `var KEYWORDS = new Set(${JSON.stringify(kw)});`);
  // quadro do vídeo no lugar de 1920x1080
  s = s.replace(/width=1920, height=1080/g, `width=${w}, height=${h}`)
    .replace(/\b1920px\b/g, '@@W@@').replace(/\b1080px\b/g, `${h}px`).replace(/@@W@@/g, `${w}px`)
    .replace(/data-width="1920"/g, `data-width="${w}"`).replace(/data-height="1080"/g, `data-height="${h}"`);
  const portrait = h > w;
  const maxW = portrait ? Math.min(900, w - 120) : w - 200;
  s = s.replace(/(fitFontSize\([^;]*?,\s*)1[5-8]\d\d\)/g, `$1${maxW})`);
  // vertical: legenda a uns 640 px do pé (fora da boca e da interface do Instagram)
  if (portrait) s = s.replace(/bottom: (\d{2,3})px;/g, (m, v: string) => (Number(v) >= 80 && Number(v) <= 220 ? `bottom: ${Number(v) + Math.round(h * 0.33) - 120}px;` : m));
  // passa a ser a composição "legendas"
  const comp = s.match(/data-composition-id="([^"]+)"/)?.[1];
  const rootId = s.match(/\sid="([^"]+)"\s+data-composition-id=/)?.[1];
  if (comp) s = s.split(`data-composition-id="${comp}"`).join('data-composition-id="legendas"').split(`__timelines["${comp}"]`).join('__timelines["legendas"]');
  if (rootId && rootId !== 'legendas') s = s.split(`id="${rootId}"`).join('id="legendas"').replace(new RegExp(`#${rootId}(?![\\w-])`, 'g'), '#legendas').split(`getElementById("${rootId}")`).join('getElementById("legendas")');
  s = s.replace(/(data-composition-id="legendas"[\s\S]*?)data-duration="[\d.]+"/, `$1data-duration="${total}"`);
  return `<!-- gerado pelo Office: estilo ${comp ?? ''} do HyperFrames com as palavras do takes.json. Troque o estilo ou o take no Estúdio, não aqui -->\n${s}`;
}

// ------------------------------------------------------------ câmera por frase

/** Linhas de gsap (sobre `el` e `tl`) com o movimento de cada frase; null quando nenhuma frase tem câmera. */
export function cameraMoves(doc: TakesDoc, slots: Slot[], total: number): string | null {
  if (!doc.frases.some((f) => f.camera && f.camera.tipo !== 'nenhum')) return null;
  const out: string[] = [];
  for (const s of slots) {
    const cam = doc.frases.find((f) => f.id === s.id)?.camera;
    const f = cam?.forca ?? 1, d = r2(s.fim - s.ini);
    out.push(`          tl.set(el, { scale: 1, x: 0, y: 0 }, ${s.ini});`);
    if (!cam || cam.tipo === 'nenhum') continue;
    if (cam.tipo === 'zoom-lento') out.push(`          tl.fromTo(el, { scale: 1 }, { scale: ${r2(1 + 0.08 * f)}, duration: ${d}, ease: "none" }, ${s.ini});`);
    if (cam.tipo === 'punch') out.push(`          tl.set(el, { scale: ${r2(1 + 0.15 * f)} }, ${s.ini});`);
    if (cam.tipo === 'afastar') out.push(`          tl.fromTo(el, { scale: ${r2(1 + 0.12 * f)} }, { scale: 1, duration: ${d}, ease: "power2.out" }, ${s.ini});`);
    if (cam.tipo === 'tremida') {
      out.push(`          tl.set(el, { scale: ${r2(1 + 0.04 * f)} }, ${s.ini});`);
      // passos determinísticos (o render tem de dar sempre o mesmo quadro)
      let seed = s.ini * 1000 + 7;
      const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280 - 0.5; };
      for (let t = s.ini; t < s.fim - 0.05; t = r2(t + 0.12)) out.push(`          tl.to(el, { x: ${r2(rnd() * 16 * f)}, y: ${r2(rnd() * 12 * f)}, duration: 0.12, ease: "sine.inOut" }, ${t});`);
    }
  }
  out.push(`          tl.set(el, { scale: 1, x: 0, y: 0 }, ${total});`);
  return out.join('\n');
}

const ENTRADA: Record<string, string> = {
  pop: '{opacity: 0, y: 18, scale: 0.92}, {opacity: 1, y: 0, scale: 1, duration: 0.14, ease: "back.out(2)"}',
  subir: '{opacity: 0, y: 40}, {opacity: 1, y: 0, duration: 0.22, ease: "power3.out"}',
};

export function captionsHtml(groups: Group[], style: CaptionStyle, w: number, h: number) {
  const y = style.posicaoY ?? Math.round(h * 0.58);
  const fonts = (style.fontes ?? []).map((f) => `    @font-face { font-family: "${f.familia}"; src: url("assets/fonts/${path.basename(f.arquivo)}");${f.estilo ? ` font-style: ${f.estilo};` : ''}${f.peso ? ` font-weight: ${f.peso};` : ''} }`).join('\n');
  const anim = style.animacao ?? 'pop';
  const lines: string[] = [];
  const tl: string[] = [];
  groups.forEach((g, i) => {
    const id = `g${String(i + 1).padStart(3, '0')}`;
    const words = g.words.map((wd, k) => `<span class="pal${wd.dest ? ' dest' : ''}" id="${id}-p${k}">${esc(style.maiusculas ? wd.p.toUpperCase() : wd.p)}</span>`).join(' ');
    lines.push(`    <div id="${id}" class="clip grupo" data-start="${g.ini}" data-duration="${r2(g.fim - g.ini)}"><div class="linha" id="${id}-in">${words}</div></div>`);
    if (anim === 'palavra') g.words.forEach((wd, k) => tl.push(`    tl.fromTo("#${id}-p${k}", {opacity: 0}, {opacity: 1, duration: 0.06}, ${wd.ini});`));
    else if (ENTRADA[anim]) tl.push(`    tl.fromTo("#${id}-in", ${ENTRADA[anim]}, ${g.ini});`);
    g.words.forEach((wd, k) => { if (wd.dest) tl.push(`    tl.fromTo("#${id}-p${k}", {scale: 1.3}, {scale: 1, duration: 0.22, ease: "power3.out"}, ${r2(wd.ini + 0.03)});`); });
  });
  return `<template>
  <!-- gerado pelo Office a partir do takes.json e do estilo "${esc(style.nome)}": troque o estilo ou o take no Estúdio, não aqui -->
  <style>
${fonts}
    #legendas { position: absolute; inset: 0; }
    .grupo { position: absolute; left: 0; top: ${y - 90}px; width: ${w}px; height: 180px; display: flex; align-items: center; justify-content: center; overflow: visible; }
    .linha { display: inline-block; text-align: center; white-space: nowrap; }
    .pal { display: inline-block; }
${style.css.split('\n').map((l) => `    ${l}`).join('\n')}
  </style>
  <div id="legendas" data-composition-id="legendas" data-width="${w}" data-height="${h}">
${lines.join('\n')}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
${tl.join('\n')}
    window.__timelines = window.__timelines || {};
    window.__timelines["legendas"] = tl;
  </script>
</template>
`;
}

const between = (html: string, a: string, b: string, inner: string) => {
  const i = html.indexOf(a), j = html.indexOf(b);
  if (i < 0 || j < i) return null;
  return `${html.slice(0, i + a.length)}\n${inner}\n${html.slice(j)}`;
};

/** Reescreve o projeto com os takes escolhidos. Devolve o que mudou, para a conversa e o Estúdio. */
export function applyTakes(dir: string, opts: { rootPath: string }) {
  const doc = readTakes(dir);
  if (!doc) throw new Error('Este projeto não tem takes.json.');
  const w = doc.largura ?? 1080, h = doc.altura ?? 1920;
  const { slots, total } = slotsOf(doc);
  const indexFile = path.join(dir, 'index.html');
  let html = readFileSync(indexFile, 'utf8');
  // o modelo do `hyperframes init` grava em window.__timelines sem criar o objeto: a prévia quebrava antes de tudo
  if (!/window\.__timelines\s*=\s*window\.__timelines/.test(html)) html = html.replace(/(\s*)window\.__timelines\[/, '$1window.__timelines = window.__timelines || {};$1window.__timelines[');

  const grading = doc.imagem?.grading ? ` data-color-grading="${esc(JSON.stringify(doc.imagem.grading))}"` : '';
  const moves = cameraMoves(doc, slots, total);
  let videos = slots.map((s) => `        <video id="take-${s.id}" class="clip take" src="${esc(s.take.arquivo.replaceAll('\\', '/'))}" data-start="${s.ini}" data-duration="${r2(s.fim - s.ini)}" data-media-start="${s.mediaIn}" data-track-index="1" data-has-audio="true" data-volume="1"${grading} playsinline></video>`).join('\n');
  // câmera: as falas ficam dentro de um quadro que o Office anima (zoom, punch, afastar, tremida) no tempo de cada frase
  if (moves) videos = `        <div id="camera" style="position: absolute; inset: 0; transform-origin: 50% 42%; overflow: hidden;">\n${videos.replace(/^/gm, '  ')}\n        </div>`;
  // sem marcadores (projeto que veio do `hyperframes init`): as falas entram logo no começo da composição principal
  if (!html.includes('<!-- takes:inicio -->')) {
    const open = html.match(/<[a-z]+[^>]*data-composition-id="[^"]+"[^>]*>/i);
    if (open) html = html.replace(open[0], `${open[0]}\n      <!-- takes:inicio -->\n      <!-- takes:fim -->`);
  }
  const withVideos = between(html, '<!-- takes:inicio -->', '<!-- takes:fim -->', videos);
  if (!withVideos) throw new Error('O index.html não tem os marcadores <!-- takes:inicio --> e <!-- takes:fim --> onde as falas entram.');
  html = withVideos;

  const tempos = Object.fromEntries(slots.map((s) => [s.id, { ini: s.ini, fim: s.fim }]));
  const comp = html.match(/data-composition-id="([^"]+)"/)?.[1] ?? 'main';
  html = between(html, '<!-- tempos:inicio -->', '<!-- tempos:fim -->', `    <script>window.TAKES = ${JSON.stringify({ total, frases: tempos })};</script>`) ?? html;
  // câmera: bloco no fim da página, depois do script que cria a linha do tempo principal (roda em seguida, sem esperar)
  const camBlock = moves ? `<!-- camera:inicio -->\n    <script>\n      (function () {\n        var tl = window.__timelines && window.__timelines[${JSON.stringify(comp)}];\n        var el = document.getElementById("camera");\n        if (!tl || !el) return;\n${moves}\n      })();\n    </script>\n    <!-- camera:fim -->` : '';
  const old = /\s*<!-- camera:inicio -->[\s\S]*?<!-- camera:fim -->/;
  html = html.replace(old, '');
  if (camBlock) html = html.replace(/<\/body>/i, `    ${camBlock}\n  </body>`);

  // duração total e tudo o que estiver preso a uma frase
  html = html.replace(/<[^>]*\bdata-takes-total\b[^>]*>/g, (tag) => tag.replace(/data-duration="[^"]*"/, `data-duration="${total}"`));
  html = html.replace(/<[^>]*\bdata-frase="([\w-]+)"[^>]*>/g, (tag, id: string) => {
    const s = slots.find((x) => x.id === id);
    if (!s) return tag;
    const off = Number(tag.match(/data-offset="(-?[\d.]+)"/)?.[1] ?? 0);
    const start = r2(off < 0 ? s.fim + off : s.ini + off);
    return /data-start="/.test(tag) ? tag.replace(/data-start="[^"]*"/, `data-start="${start}"`) : tag.replace(/>$/, ` data-start="${start}">`);
  });
  writeFileSync(indexFile, html, 'utf8');

  let legenda: string | null = null;
  if (doc.estilo?.startsWith('hf:')) {
    // estilo de legenda da biblioteca do HyperFrames, instalado no projeto e preenchido com as palavras dos takes
    const name = doc.estilo.slice(3);
    const src = path.join(dir, 'compositions', 'components', `${name}.html`);
    if (!existsSync(src)) throw new Error(`O estilo "${name}" do HyperFrames não está instalado neste projeto.`);
    const groups = captionGroups(doc, slots, HF_PER_GROUP);
    writeFileSync(path.join(dir, 'compositions', 'legendas.html'), hfCaptionHtml(readFileSync(src, 'utf8'), groups, w, h, total), 'utf8');
    legenda = name;
  } else if (doc.estilo) {
    const style = readStyle(opts.rootPath, doc.estilo);
    if (!style) throw new Error(`Estilo de legenda "${doc.estilo}" não encontrado na biblioteca.`);
    if (style.status === 'aguardando') throw new Error(`O estilo "${style.nome}" ainda está sendo montado.`);
    const fontsDir = path.join(dir, 'assets', 'fonts');
    for (const f of style.fontes ?? []) {
      const src = path.join(stylesDir(opts.rootPath), doc.estilo, f.arquivo);
      if (!existsSync(src)) continue;
      mkdirSync(fontsDir, { recursive: true });
      const dst = path.join(fontsDir, path.basename(f.arquivo));
      if (!existsSync(dst)) copyFileSync(src, dst);
    }
    const groups = captionGroups(doc, slots, style.palavrasPorGrupo ?? 3);
    mkdirSync(path.join(dir, 'compositions'), { recursive: true });
    writeFileSync(path.join(dir, 'compositions', 'legendas.html'), captionsHtml(groups, style, w, h), 'utf8');
    legenda = style.nome;
  }
  return { total, frases: slots.length, legenda };
}
