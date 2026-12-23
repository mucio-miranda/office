import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';

/**
 * O site das apresentações na Netlify (um só, com uma pasta por cliente e mês). O token é do dono e fica só nesta máquina.
 * Cada publicação manda a lista inteira de arquivos com o SHA1; a Netlify pede só os que ainda não tem. As respostas chegam
 * por um formulário da própria Netlify, então não há servidor nosso na internet.
 */
interface Saved { token?: string; siteId?: string; /** O site foi criado pelo Office (só nele se publica). */ created?: boolean; url?: string; account?: string }
const FILE = () => path.join(config.dataDir, 'netlify.json');
const API = () => process.env.NETLIFY_API || 'https://api.netlify.com/api/v1';
const load = (): Saved => { try { return existsSync(FILE()) ? JSON.parse(readFileSync(FILE(), 'utf8')) : {}; } catch { return {}; } };
const save = (s: Saved) => writeFileSync(FILE(), JSON.stringify(s, null, 1), { encoding: 'utf8', mode: 0o600 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const netlifyStatus = () => { const s = load(); return { conectado: !!(s.token && s.siteId && s.created), url: s.url ?? null, conta: s.account ?? null }; };

async function call<T>(method: string, url: string, body?: unknown, token = load().token): Promise<T> {
  if (!token) throw new Error('A Netlify ainda não está conectada. O dono conecta na janela da apresentação.');
  const raw = Buffer.isBuffer(body);
  const r = await fetch(`${API()}${url}`, {
    method, signal: AbortSignal.timeout(raw ? 180_000 : 30_000),
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'Office', ...(body ? { 'content-type': raw ? 'application/octet-stream' : 'application/json' } : {}) },
    body: body ? (raw ? new Uint8Array(body) : JSON.stringify(body)) : undefined,
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({})) as { message?: string; errors?: unknown };
    // token vencido ou apagado: volta a pedir a conexão (o site e os links continuam os mesmos)
    if (r.status === 401 && token === load().token) save({ ...load(), token: undefined });
    if (r.status === 401) throw new Error('A Netlify recusou o token. Gere outro e conecte de novo.');
    throw Object.assign(new Error(`Netlify: ${j.message ?? (j.errors ? JSON.stringify(j.errors) : `erro ${r.status}`)}`), { status: r.status });
  }
  return await r.json().catch(() => ({})) as T;
}

/**
 * Confere o token e cria o site das apresentações. A conta tem outros projetos e publicar troca o site inteiro, então o
 * Office só usa o site que ele mesmo criou (`created`); um site que já existia é recusado, mesmo sendo da mesma conta.
 */
export async function connectNetlify(token: string, name: string) {
  const user = await call<{ email?: string }>('GET', '/user', undefined, token);
  const old = load();
  type Site = { id: string; name: string; ssl_url?: string };
  let site: Site | undefined;
  if (old.created && old.siteId) {
    // trocar o token volta ao mesmo site: os links enviados continuam valendo
    try { site = await call<Site>('GET', `/sites/${old.siteId}`, undefined, token); }
    catch (e) { throw (e as { status?: number }).status === 404 ? new Error('Este token não alcança o site das apresentações. Use um token da mesma conta da Netlify.') : e; }
  } else {
    try { site = await call<Site>('POST', '/sites', { name, processing_settings: { ignore_html_forms: false } }, token); }
    catch (e) { throw (e as { status?: number }).status === 422 ? new Error(`O endereço ${name}.netlify.app já existe (seu ou de outra pessoa). O Office só publica em um site criado por ele: escolha outro nome.`) : e; }
  }
  if (!site?.id) throw new Error('A Netlify não devolveu o site. Tente de novo.');
  save({ token, siteId: site.id, created: true, url: site.ssl_url || `https://${site.name}.netlify.app`, account: user.email });
  return netlifyStatus();
}

/** Publica `files` (caminho no site → arquivo no disco ou texto) e espera ficar no ar. */
export async function deployNetlify(files: Record<string, { file: string } | { text: string }>) {
  if (!netlifyStatus().conectado) throw new Error('A Netlify não está conectada a um site criado pelo Office.');
  const read = (f: { file: string } | { text: string }) => ('file' in f ? readFileSync(f.file) : Buffer.from(f.text));
  const digest: Record<string, string> = {}, bySha = new Map<string, string>();
  for (const [p, f] of Object.entries(files)) { const sha = createHash('sha1').update(read(f)).digest('hex'); digest[p] = sha; if (!bySha.has(sha)) bySha.set(sha, p); }
  const d = await call<{ id: string; required?: string[] }>('POST', `/sites/${load().siteId}/deploys`, { files: digest });
  for (const sha of new Set(d.required ?? [])) {
    const p = bySha.get(sha);
    if (!p) continue;
    for (let i = 0; ; i++) {
      try { await call('PUT', `/deploys/${d.id}/files/${p.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`, read(files[p])); break; }
      catch (e) { if (i >= 2) throw e; await sleep(1500 * (i + 1)); }
    }
  }
  for (let i = 0; i < 90; i++) {
    const s = await call<{ state: string; error_message?: string }>('GET', `/deploys/${d.id}`);
    if (s.state === 'ready') return;
    if (s.state === 'error') throw new Error(`A Netlify não publicou: ${s.error_message ?? 'erro no processamento'}`);
    await sleep(2000);
  }
  throw new Error('A Netlify está demorando para publicar. Confira o link em alguns minutos.');
}

export interface FormAnswer { at: string; page: string; answers: string }
/** Respostas do formulário (também as que o filtro de spam segurou). `null`: a Netlify não detectou o formulário. */
export async function netlifyAnswers(): Promise<FormAnswer[] | null> {
  const forms = await call<{ id: string; name: string }[]>('GET', `/sites/${load().siteId}/forms`);
  const form = forms.find((f) => f.name === 'respostas');
  if (!form) return null;
  const lists = await Promise.all(['', '&state=spam'].map((s) => call<{ created_at: string; data: Record<string, string> }[]>('GET', `/forms/${form.id}/submissions?per_page=100${s}`)));
  return lists.flat().map((x) => ({ at: x.created_at, page: String(x.data?.pagina ?? ''), answers: String(x.data?.respostas ?? '') })).sort((a, b) => a.at.localeCompare(b.at));
}
