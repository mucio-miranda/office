import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';

/**
 * Foto HEIC/HEIF (a do iPhone) não abre no navegador. O ffmpeg (7.1 ou mais novo) lê a foto, junta os blocos em que
 * o iPhone a divide e já desvira pela orientação; o Office guarda um JPEG em cache em data/thumbs/heic. O original nunca
 * é alterado. Sem ffmpeg capaz, null.
 */
export const HEIC = /\.(heic|heif)$/i;
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const pending = new Map<string, Promise<string | null>>();

export function heicJpeg(file: string): Promise<string | null> {
  let st;
  try { st = statSync(file); } catch { return Promise.resolve(null); }
  const key = createHash('sha1').update(`heic|${path.resolve(file).toLowerCase()}|${st.size}|${st.mtimeMs}`).digest('hex');
  const dir = path.join(config.dataDir, 'thumbs', 'heic');
  const out = path.join(dir, `${key}.jpg`);
  if (existsSync(out)) return Promise.resolve(out);
  const running = pending.get(out);
  if (running) return running;
  const job = new Promise<string | null>((resolve) => {
    try { mkdirSync(dir, { recursive: true }); } catch { resolve(null); return; }
    execFile(FFMPEG, ['-v', 'error', '-y', '-i', file, '-frames:v', '1', '-q:v', '2', out], { timeout: 60_000, windowsHide: true },
      (err) => resolve(!err && existsSync(out) ? out : null));
  }).finally(() => pending.delete(out));
  pending.set(out, job);
  return job;
}
