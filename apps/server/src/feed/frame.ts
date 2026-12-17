import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';

/**
 * Segunda opinião para a peça que a impressão (hash.ts) não achou no feed: a mesma foto com outro enquadramento.
 * Caso real (Bolo de Mãe, 16/12/2026): a arte do Drive em 3:4 fechada e o post com a foto mais aberta deram 23 bits de
 * distância, e a peça já postada aparecia "para postar". A impressão de 64 bits compara a imagem inteira; aqui a peça é
 * procurada dentro do post (e o post dentro da peça) em várias escalas e posições, por correlação de pixels em cinza.
 * Calibrado no feed do Bolo de Mãe: a mesma foto dá 0,957–0,987; foto vizinha do mesmo ensaio, até 0,935.
 * Só roda no que sobrou sem par (peça fora do feed × post sem peça), e o pareamento é um para um.
 */
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
/** A partir daqui é a mesma foto. */
export const FRAME_MATCH = 0.95;
/** Com essa certeza a peça pode ir sozinha para POSTADOS. */
export const FRAME_AUTO_MOVE = 0.98;

interface Gray { w: number; h: number; px: Float32Array }

function decode(args: string[], w: number, input?: Buffer): Promise<Gray | null> {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(FFMPEG, args, { windowsHide: true }); } catch { resolve(null); return; }
    const out: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const b = Buffer.concat(out);
      const h = Math.floor(b.length / w);
      if (code !== 0 || h < 8) { resolve(null); return; }
      const px = new Float32Array(w * h);
      for (let i = 0; i < px.length; i++) px[i] = b[i];
      resolve({ w, h, px });
    });
    if (input) { child.stdin.on('error', () => {}); child.stdin.end(input); } else child.stdin.end();
  });
}

const grayArgs = (w: number, video: boolean, input: string) =>
  ['-v', 'error', ...(video ? ['-ss', '1'] : []), '-i', input, '-frames:v', '1', '-vf', `scale=${w}:-2:flags=area,format=gray`, '-f', 'rawvideo', '-'];

/** Reamostra por média de área (cada pixel de saída é a média ponderada do que cobre na entrada). */
export function resize(g: Gray, x0: number, y0: number, sw: number, sh: number, dw: number, dh: number): Gray {
  const out = new Float32Array(dw * dh);
  const fx = sw / dw, fy = sh / dh;
  for (let oy = 0; oy < dh; oy++) {
    const ya = y0 + oy * fy, yb = ya + fy;
    for (let ox = 0; ox < dw; ox++) {
      const xa = x0 + ox * fx, xb = xa + fx;
      let sum = 0, area = 0;
      for (let y = Math.floor(ya); y < Math.ceil(yb) && y < g.h; y++) {
        const wy = Math.min(yb, y + 1) - Math.max(ya, y);
        if (wy <= 0) continue;
        for (let x = Math.floor(xa); x < Math.ceil(xb) && x < g.w; x++) {
          const wx = Math.min(xb, x + 1) - Math.max(xa, x);
          if (wx <= 0) continue;
          sum += g.px[y * g.w + x] * wx * wy; area += wx * wy;
        }
      }
      out[oy * dw + ox] = area ? sum / area : 0;
    }
  }
  return { w: dw, h: dh, px: out };
}

/** Quadrado central com 80% do lado menor, reduzido para `side`. */
function core(g: Gray, side: number) {
  const s = Math.min(g.w, g.h) * 0.8;
  return resize(g, (g.w - s) / 2, (g.h - s) / 2, s, s, side, side);
}

/** Correlação normalizada máxima do molde dentro da imagem (o TM_CCOEFF_NORMED do OpenCV). */
export function bestCorrelation(big: Gray, t: Gray) {
  if (t.w > big.w || t.h > big.h) return -1;
  const n = t.w * t.h;
  let tm = 0;
  for (let i = 0; i < n; i++) tm += t.px[i];
  tm /= n;
  const tz = new Float32Array(n);
  let tn = 0;
  for (let i = 0; i < n; i++) { tz[i] = t.px[i] - tm; tn += tz[i] * tz[i]; }
  if (tn < 1e-6) return -1;
  // somas acumuladas para a média e a variância de cada janela
  const W = big.w + 1;
  const S = new Float64Array(W * (big.h + 1)), S2 = new Float64Array(W * (big.h + 1));
  for (let y = 0; y < big.h; y++) for (let x = 0; x < big.w; x++) {
    const v = big.px[y * big.w + x], i = (y + 1) * W + x + 1;
    S[i] = v + S[i - 1] + S[i - W] - S[i - W - 1];
    S2[i] = v * v + S2[i - 1] + S2[i - W] - S2[i - W - 1];
  }
  let best = -1;
  for (let y = 0; y + t.h <= big.h; y++) for (let x = 0; x + t.w <= big.w; x++) {
    const a = y * W + x, b = a + t.w, c = a + t.h * W, d = c + t.w;
    const sum = S[d] - S[b] - S[c] + S[a], sum2 = S2[d] - S2[b] - S2[c] + S2[a];
    const varI = sum2 - (sum * sum) / n;
    if (varI < 1e-6) continue;
    let dot = 0;
    for (let ty = 0; ty < t.h; ty++) {
      const row = (y + ty) * big.w + x, trow = ty * t.w;
      for (let tx = 0; tx < t.w; tx++) dot += tz[trow + tx] * big.px[row + tx];
    }
    const r = dot / Math.sqrt(tn * varI);
    if (r > best) best = r;
  }
  return best;
}

/** Procura a peça dentro do post e o post dentro da peça, de 50% a 100% do tamanho. `n` é a largura de trabalho. */
export function frameScore(piece: Gray, post: Gray, n: number, step: number) {
  const postN = post.w === n ? post : resize(post, 0, 0, post.w, post.h, n, Math.round((post.h * n) / post.w));
  const pieceN = resize(piece, 0, 0, piece.w, piece.h, n, Math.round((piece.h * n) / piece.w));
  let best = -1;
  for (let k = 0.5; k <= 1.0001; k += step) {
    const side = Math.floor(Math.floor(n * k) * 0.8);
    if (side < 8) continue;
    best = Math.max(best, bestCorrelation(postN, core(piece, side)), bestCorrelation(pieceN, core(postN, side)));
  }
  return best;
}

/** Duas passadas: 32 px escolhe os candidatos, 64 px decide (só 32 px confunde foto vizinha com a mesma foto). */
export function frameMatch(piece: Gray, post: Gray) {
  const coarse = frameScore(piece, post, 32, 0.1);
  if (coarse < 0.85) return coarse;
  return frameScore(piece, post, 64, 0.05);
}

// ---------- cache em disco (por tamanho e data do arquivo, e post) ----------
// O caminho fica de fora: renomear ou mover para POSTADOS não muda a imagem, e refazer as contas custava até 50 s por cliente.

const CACHE_FILE = () => path.join(config.dataDir, 'feed', 'frames.json');
let cache: Record<string, number> | null = null;
let dirty = false;
const loadCache = () => {
  if (cache) return cache;
  let saved: Record<string, number> = {};
  try { saved = JSON.parse(readFileSync(CACHE_FILE(), 'utf8')); } catch { /* começa vazio */ }
  // as chaves antigas começavam pelo caminho do arquivo
  cache = Object.fromEntries(Object.entries(saved).map(([k, v]) => [k.split('|').slice(-3).join('|'), v]));
  return cache;
};
function saveCache() {
  if (!dirty || !cache) return;
  try { mkdirSync(path.dirname(CACHE_FILE()), { recursive: true }); writeFileSync(CACHE_FILE(), JSON.stringify(cache)); dirty = false; } catch { /* recalcula */ }
}
const fileKey = (file: string) => {
  try { const st = statSync(file); return `${st.size}|${Math.round(st.mtimeMs)}`; } catch { return null; }
};

const video = (f: string) => /\.(mp4|mov|m4v|webm)$/i.test(f);

/**
 * Notas de enquadramento para os pares que sobraram (arquivo da peça × post sem peça). Devolve só os pares que passam de
 * FRAME_MATCH, já como distância equivalente para o cruzamento: 6 (dá para mover sozinho) ou 11 (mostra no ar).
 */
export async function framePairs(files: string[], posts: { code: string; thumb: string | null }[]): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  const c = loadCache();
  const imgs = files.filter((f) => !video(f));
  const postGray = new Map<string, Gray | null>();
  for (const f of imgs) {
    const key = fileKey(f);
    if (!key) continue;
    let pieceGray: Gray | null | undefined;
    for (const p of posts) {
      if (!p.thumb) continue;
      const k = `${key}|${p.code}`;
      let score = c[k];
      if (score === undefined) {
        if (pieceGray === undefined) pieceGray = await decode(grayArgs(128, false, f), 128);
        if (!pieceGray) break;
        if (!postGray.has(p.code)) postGray.set(p.code, await decode(grayArgs(64, false, p.thumb), 64));
        const pg = postGray.get(p.code);
        if (!pg) continue;
        score = Math.round(frameMatch(pieceGray, pg) * 1000) / 1000;
        // a conta é pesada: deixa o servidor atender os outros pedidos entre um par e outro
        await new Promise((r) => setImmediate(r));
        c[k] = score; dirty = true;
      }
      if (score >= FRAME_MATCH) (out[f] ??= {})[p.code] = score >= FRAME_AUTO_MOVE ? 6 : 11;
    }
  }
  saveCache();
  return out;
}
