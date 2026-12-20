import { spawn } from 'node:child_process';
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';

/**
 * Impressão da imagem (dHash de 64 bits) para saber se a peça do Drive é o mesmo post do feed, pelo conteúdo.
 * O ffmpeg recorta o centro em 3:4 (a grade do Instagram corta assim), reduz para 9x8 em cinza e cada bit diz se um pixel
 * é mais claro que o vizinho. Arte com ou sem assinatura, ou recomprimida pelo Instagram, fica a poucos bits de distância.
 */
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const CROP = "crop='min(iw,ih*3/4)':'min(ih,iw*4/3)'";
const FILTER = `${CROP},scale=9:8:flags=area,format=gray`;
/**
 * Impressão fina: a imagem inteira em 24x32 cinza, no mesmo corte. Confirma o par que a de 64 bits achou: arte escura com
 * pessoa no meio e texto embaixo, ou arte clara só de texto, engana a de 64 bits (Ana Catunda, 20/12/2026: "Por que escolhi
 * a advocacia criminal" a 12 bits do carrossel da Franca Viola). Ver `SAME_IMAGE`, em core.ts.
 */
const FINE_W = 24, FINE_H = 32;
const FINE_FILTER = `${CROP},scale=${FINE_W}:${FINE_H}:flags=area,format=gray`;

function ffmpegGray(args: string[], input?: Buffer, size = 72): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(FFMPEG, args, { windowsHide: true }); } catch { resolve(null); return; }
    const out: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => { clearTimeout(timer); const b = Buffer.concat(out); resolve(code === 0 && b.length >= size ? b.subarray(0, size) : null); });
    if (input) { child.stdin.on('error', () => {}); child.stdin.end(input); } else child.stdin.end();
  });
}

export function dhash(px: Uint8Array) {
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
  return bits.toString(16).padStart(16, '0');
}

const video = (f: string) => /\.(mp4|mov|m4v|webm)$/i.test(f);
const CACHE_FILE = () => path.join(config.dataDir, 'feed', 'hashes.json');
let cache: Record<string, string | null> | null = null;
let dirty = false;
const loadCache = () => {
  if (cache) return cache;
  try { cache = JSON.parse(readFileSync(CACHE_FILE(), 'utf8')); } catch { cache = {}; }
  return cache!;
};
export function saveHashCache() {
  if (!dirty || !cache) return;
  try { mkdirSync(path.dirname(CACHE_FILE()), { recursive: true }); writeFileSync(CACHE_FILE(), JSON.stringify(cache)); dirty = false; } catch { /* sem disco: recalcula da próxima vez */ }
}

/** Impressão de um arquivo do Drive (em cache pelo caminho, tamanho e data). Vídeo: o quadro do segundo 1, ou o de `arquivo|t=N` (ver `videoFrame`, em core.ts). */
export async function hashFile(spec: string): Promise<string | null> {
  const [file, at] = spec.split('|t=');
  let st;
  try { st = statSync(file); } catch { return null; }
  const key = `${path.resolve(file).toLowerCase()}|${st.size}|${Math.round(st.mtimeMs)}${at != null ? `|t=${at}` : ''}`;
  const c = loadCache();
  if (key in c) return c[key];
  const px = await ffmpegGray(['-v', 'error', ...(video(file) ? ['-ss', at ?? '1'] : []), '-i', file, '-frames:v', '1', '-vf', FILTER, '-f', 'rawvideo', '-']);
  const h = px ? dhash(px) : null;
  c[key] = h;
  dirty = true;
  return h;
}

/** Impressão fina (ver FINE_FILTER) em base64, em cache como a de 64 bits. Mesma convenção `arquivo|t=N` para vídeo. */
export async function fineFile(spec: string): Promise<string | null> {
  const [file, at] = spec.split('|t=');
  let st;
  try { st = statSync(file); } catch { return null; }
  const key = `${path.resolve(file).toLowerCase()}|${st.size}|${Math.round(st.mtimeMs)}${at != null ? `|t=${at}` : ''}|fino`;
  const c = loadCache();
  if (key in c) return c[key];
  const px = await ffmpegGray(['-v', 'error', ...(video(file) ? ['-ss', at ?? '1'] : []), '-i', file, '-frames:v', '1', '-vf', FINE_FILTER, '-f', 'rawvideo', '-'], undefined, FINE_W * FINE_H);
  const f = px ? px.toString('base64') : null;
  c[key] = f;
  dirty = true;
  return f;
}

/** Arquivo só renomeado é a mesma imagem: leva a impressão junto, sem baixar tudo do Drive de novo. */
export function moveHashes(renames: { from: string; to: string }[]) {
  const c = loadCache();
  for (const r of renames) {
    let st;
    try { st = statSync(r.to); } catch { continue; }
    const key = (f: string) => `${path.resolve(f).toLowerCase()}|${st.size}|${Math.round(st.mtimeMs)}`;
    for (const sfx of ['', '|fino']) if (key(r.from) + sfx in c) { c[key(r.to) + sfx] = c[key(r.from) + sfx]; dirty = true; }
  }
  saveHashCache();
}

/** Impressão de uma imagem já baixada (miniatura do feed). */
export async function hashBuffer(buf: Buffer) {
  const px = await ffmpegGray(['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', FILTER, '-f', 'rawvideo', '-'], buf);
  return px ? dhash(px) : null;
}

/** Calcula as impressões de vários arquivos, poucos por vez (o Drive em streaming baixa cada um). */
export async function hashMany(files: string[], parallel = 4, fn: (f: string) => Promise<string | null> = hashFile) {
  const out: Record<string, string | null> = {};
  const queue = [...new Set(files)];
  await Promise.all(Array.from({ length: parallel }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) out[f] = await fn(f);
  }));
  saveHashCache();
  return out;
}

/** Impressões finas de vários arquivos (peças do Drive e miniaturas do feed). */
export const fineMany = (files: string[], parallel = 4) => hashMany(files, parallel, fineFile);
