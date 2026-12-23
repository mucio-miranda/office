import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Client, ContentPost, Office } from '@office/shared';
import type { DriveFile } from '../feed/core.ts';
import { scanMonth } from '../feed/scan.ts';
import { clientPaths, layoutMap } from './layout.ts';
import { type Brand, brandOf, presentedPosts } from './presentation.ts';

/** SVG que entra dentro da página: só desenho, sem script nem conteúdo de fora. */
export const safeSvg = (s: string) => (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(s) && !/<script|<foreignObject|\son\w+\s*=|javascript:|<!ENTITY/i.test(s) ? s.replace(/^\s*<\?xml[^>]*>\s*/i, '') : undefined);

/** Tamanho e data do arquivo (o nome não entra: renomear não muda a peça) com o dia e a legenda. */
const versionOf = (parts: string[]) => createHash('sha1').update(parts.map((p) => { try { const s = statSync(p); return `${s.size}|${s.mtimeMs}`; } catch { return p; } }).join('\n')).digest('hex').slice(0, 12);

/** Lê a pasta do mês (com a de stories, que a Conferência ignora) e a marca do cliente. Só leitura. */
export async function loadPresentation(office: Pick<Office, 'rootPath'>, client: Pick<Client, 'name'>, base: string, dir: string, month: string, rows: ContentPost[]): Promise<{ posts: ReturnType<typeof presentedPosts>; brand: Brand }> {
  const files: DriveFile[] = await scanMonth(dir, month);
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && /^STOR(Y|IES)/i.test(e.name))
      for (const f of readdirSync(path.join(dir, e.name))) files.push({ path: path.join(dir, e.name, f), month, kind: 'raiz' });
  } catch { /* pasta do mês ainda não existe */ }
  let raw: any = null, logo: string | undefined;
  try { raw = JSON.parse(readFileSync(clientPaths(base, layoutMap(office.rootPath)).marca, 'utf8').replace(/^\uFEFF/, '')); } catch { /* sem marca.json: neutro */ }
  // `logo_svg` no marca.json: caminho do logo dentro da pasta do cliente
  if (typeof raw?.logo_svg === 'string') {
    const f = path.resolve(base, raw.logo_svg), rel = path.relative(base, f);
    if (!rel.startsWith('..') && !path.isAbsolute(rel) && existsSync(f)) logo = safeSvg(readFileSync(f, 'utf8'));
  }
  return { posts: presentedPosts(files, rows, month, versionOf), brand: brandOf(client.name, raw, logo) };
}
