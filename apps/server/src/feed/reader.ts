import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer, { type Browser } from 'puppeteer-core';
import { config } from '../config.ts';
import type { FeedPost, FeedSnapshot } from './core.ts';
import { hashBuffer } from './hash.ts';
import { cleanHandle, markPinned, oldestOf, toFeedPost, type RawGridItem } from './instagram.ts';

/**
 * Leitura do feed real: o Chrome deste computador abre a página pública do perfil, rola a grade e lê o DOM (data no `alt`
 * das fotos, ícones de fixado, carrossel e clipe). Nada de API interna do Instagram, nada de curtir, seguir ou publicar.
 * Usa um perfil próprio do Chrome (`data/instagram-chrome`): se o Instagram pedir login, a janela fica aberta para a
 * pessoa entrar uma vez; as próximas leituras já saem logadas. Um perfil por vez, com pausa entre eles.
 * A leitura fica em cache (`data/feed/<arroba>.json`) com a hora; "Ler feed de novo" refaz.
 */

const FEED_DIR = () => path.join(config.dataDir, 'feed');
export const THUMBS_DIR = () => path.join(FEED_DIR(), 'thumbs');
const snapFile = (handle: string) => path.join(FEED_DIR(), `${handle.toLowerCase()}.json`);

export function cachedFeed(handle: string | null): FeedSnapshot | null {
  const h = cleanHandle(handle);
  if (!h) return null;
  try { return JSON.parse(readFileSync(snapFile(h), 'utf8')); } catch { return null; }
}

export function browserPath() {
  const bases = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean) as string[];
  const candidates = [process.env.OFFICE_CHROME_BIN, ...bases.flatMap((d) => ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'].map((p) => path.join(d, p)))];
  const exe = candidates.find((p) => p && existsSync(p));
  if (!exe) throw new Error('Chrome não encontrado neste computador.');
  return exe;
}

let browser: Browser | null = null;
let closeTimer: NodeJS.Timeout | null = null;
async function getBrowser() {
  if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
  if (browser?.connected) return browser;
  const userDataDir = path.join(config.dataDir, 'instagram-chrome');
  mkdirSync(userDataDir, { recursive: true });
  browser = await puppeteer.launch({
    executablePath: browserPath(), headless: false, userDataDir, defaultViewport: null,
    args: ['--no-first-run', '--no-default-browser-check', '--window-size=1100,950', '--lang=pt-BR'],
  });
  browser.on('disconnected', () => { browser = null; });
  return browser;
}
/** Fecha o Chrome da leitura depois de 3 min parado (fica aberto se estiver esperando o login). */
function closeLater(keep = false) {
  if (keep || !browser) return;
  closeTimer = setTimeout(() => { browser?.close().catch(() => {}); browser = null; }, 180_000);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let chain: Promise<unknown> = Promise.resolve();
let lastRun = 0;
export const machineName = () => os.hostname();

/** Lê um perfil (em fila: um por vez, com 6 s de pausa entre perfis). `since` = até onde rolar (AAAA-MM-DD). */
export function readFeed(handleRaw: string, since: string): Promise<FeedSnapshot> {
  const run = chain.then(async () => {
    const wait = lastRun + 6000 - Date.now();
    if (wait > 0) await sleep(wait);
    try { return await readNow(handleRaw, since); } finally { lastRun = Date.now(); }
  });
  chain = run.catch(() => {});
  return run;
}

async function readNow(handleRaw: string, since: string): Promise<FeedSnapshot> {
  const handle = cleanHandle(handleRaw);
  if (!handle) throw new Error('Arroba do Instagram inválida.');
  const readAt = new Date().toISOString();
  const prev = cachedFeed(handle);
  const b = await getBrowser();
  const page = await b.newPage();
  let keepOpen = false;
  try {
    await page.goto(`https://www.instagram.com/${handle}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForSelector('a[href*="/p/"], a[href*="/reel/"], input[name="username"]', { timeout: 25_000 }).catch(() => {});
    await sleep(1500);
    const items = new Map<string, RawGridItem>();
    let stale = 0;
    for (let round = 0; round < 25 && stale < 3; round++) {
      const batch: RawGridItem[] = await page.evaluate(() => [...document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')].map((a) => {
        const img = a.querySelector('img');
        const labels = [...a.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label') ?? '')
          .concat([...a.querySelectorAll('svg title')].map((t) => t.textContent ?? ''));
        return { href: a.getAttribute('href') ?? '', alt: img?.getAttribute('alt') ?? '', src: img?.currentSrc || img?.getAttribute('src') || '', labels };
      }));
      const before = items.size;
      for (const it of batch) { const code = it.href.match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/)?.[1]; if (code && !items.has(code)) items.set(code, it); }
      stale = items.size === before ? stale + 1 : 0;
      const posts = markPinned([...items.values()].map(toFeedPost).filter((p): p is FeedPost => !!p));
      const oldest = oldestOf(posts);
      if (oldest && oldest < since) break;
      // sem login, o Instagram corta a grade com uma janela de entrar
      const wall = await page.evaluate(() => !!document.querySelector('input[name="username"]') || location.pathname.startsWith('/accounts/login'));
      if (wall && items.size < 13) { keepOpen = true; break; }
      await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.9)));
      await sleep(1600);
    }
    const posts = markPinned([...items.values()].map(toFeedPost).filter((p): p is FeedPost => !!p));
    if (!posts.length) {
      const missing = await page.evaluate(() => /isn't available|não está disponível|Página não encontrada|Sorry, this page/i.test(document.body.innerText));
      const snap: FeedSnapshot = { handle, readAt, posts: prev?.posts ?? [], oldest: prev?.oldest ?? null, needsLogin: keepOpen,
        error: missing ? 'Perfil não encontrado (confira a arroba).' : keepOpen ? 'O Instagram pediu login: entre na janela do Chrome que abriu e clique em "Ler feed de novo".' : 'Nenhum post lido (perfil privado ou página não carregou).' };
      mkdirSync(FEED_DIR(), { recursive: true });
      writeFileSync(snapFile(handle), JSON.stringify(snap, null, 1));
      return snap;
    }
    // miniaturas: baixadas uma vez (para a grade do Office e para comparar com o Drive pelo conteúdo)
    mkdirSync(THUMBS_DIR(), { recursive: true });
    const old = new Map((prev?.posts ?? []).map((p) => [p.code, p]));
    for (const p of posts) {
      const had = old.get(p.code);
      const local = path.join(THUMBS_DIR(), `${p.code}.jpg`);
      if (had?.hash && existsSync(local)) { p.hash = had.hash; p.thumb = local; continue; }
      p.hash = null;
      if (!p.thumb) continue;
      try {
        const res = await fetch(p.thumb, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(String(res.status));
        const buf = Buffer.from(await res.arrayBuffer());
        writeFileSync(local, buf);
        p.thumb = local;
        p.hash = await hashBuffer(buf);
      } catch { p.thumb = null; }
    }
    // sem login o Instagram para em 12 posts e não carrega mais (às vezes sem mostrar o formulário de entrar)
    const reached = (oldestOf(posts) ?? '9999') <= since;
    if (!reached && !keepOpen) {
      const loginLink = await page.evaluate(() => !!document.querySelector('a[href*="/accounts/login"]')).catch(() => false);
      if (loginLink || posts.length <= 12) keepOpen = true;
    }
    const snap: FeedSnapshot = { handle, readAt, posts: posts.sort((a, b) => b.date.localeCompare(a.date)), oldest: oldestOf(posts), needsLogin: keepOpen, error: null };
    if (keepOpen) snap.error = `Leitura parcial: sem login o Instagram só mostra os ${posts.length} posts mais recentes (até ${oldestOf(posts) ?? '?'}). Entre com a conta da agência na janela do Chrome que ficou aberta (só uma vez; a sessão fica guardada) e leia de novo para conferir os últimos 60 dias.`;
    mkdirSync(FEED_DIR(), { recursive: true });
    writeFileSync(snapFile(handle), JSON.stringify(snap, null, 1));
    return snap;
  } finally {
    if (!keepOpen) await page.close().catch(() => {});
    else await page.bringToFront().catch(() => {});
    closeLater(keepOpen);
  }
}
