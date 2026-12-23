import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';

const dataDir = mkdtempSync(path.join(tmpdir(), 'office-apres-'));
process.env.OFFICE_DATA = dataDir;
process.env.OFFICE_NO_PROFILE = '1'; // nada de Instagram no teste
// Claude de mentira: responde pelo que veio no pedido e guarda os argumentos
process.env.CLAUDE_BIN = path.join(dataDir, 'claude.mjs');
writeFileSync(process.env.CLAUDE_BIN, `import { writeFileSync } from 'node:fs'; let s = ''; for await (const d of process.stdin) s += d;
writeFileSync(new URL('./pedido.json', import.meta.url), JSON.stringify({ args: process.argv.slice(2), s, cwd: process.cwd() }));
const n = s.match(/^Post \\d+:/gm).length; console.log(JSON.stringify({ result: 'Aqui: ' + JSON.stringify(Array.from({ length: n }, (_, i) => ({ post: i + 1, legenda: 'IA ' + (i + 1) }))) }));`);
// Netlify de mentira: guarda os arquivos por SHA1 e pede só os que faltam
const have = new Map<string, Buffer>();
let files: Record<string, string> = {}, uploads = 0, deploys = 0, subs: object[] = [];
const net: Server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c)).on('end', () => {
    const raw = Buffer.concat(chunks), u = req.url!, send = (j: unknown) => res.setHeader('content-type', 'application/json').end(JSON.stringify(j));
    if (req.headers.authorization !== `Bearer ${'t'.repeat(30)}`) return res.writeHead(401).end('{}');
    if (u === '/user') return send({ email: 'dono@exemplo.com' });
    if (u === '/sites/s1') return send({ id: 's1', name: 'teste', ssl_url: 'https://teste.netlify.app' });
    if (u === '/sites' && JSON.parse(raw.toString()).name === 'projeto-antigo') return res.writeHead(422).end('{}');
    if (u === '/sites') return send({ id: 's1', name: JSON.parse(raw.toString()).name, ssl_url: 'https://teste.netlify.app' });
    if (u === '/sites/s1/deploys') { deploys++; files = JSON.parse(raw.toString()).files; return send({ id: 'd1', required: Object.values(files).filter((s) => !have.has(s)) }); }
    if (u.startsWith('/deploys/d1/files/')) { uploads++; have.set(createHash('sha1').update(raw).digest('hex'), raw); return send({}); }
    if (u === '/deploys/d1') return send({ state: Object.values(files).every((s) => have.has(s)) ? 'ready' : 'error' });
    if (u === '/sites/s1/forms') return send([{ id: 'f1', name: 'respostas' }]);
    if (u.startsWith('/forms/f1/submissions')) return send(u.includes('spam') ? [] : subs);
    res.writeHead(404).end('{}');
  });
});
await new Promise<void>((r) => net.listen(0, '127.0.0.1', r));
process.env.NETLIFY_API = `http://127.0.0.1:${(net.address() as { port: number }).port}`;
const { api } = await import('./api.ts');
const { deployNetlify } = await import('../clients/netlify.ts');
const { db } = await import('../db.ts');

let app: FastifyInstance, token = '', O = '', B = '', month = '';
const call = async (method: string, url: string, body?: unknown) => {
  const res = await app.inject({ method: method as 'GET', url, remoteAddress: '127.0.0.1', headers: { host: 'localhost', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { payload: body as object } : {}) });
  return { status: res.statusCode, json: res.headers['content-type']?.toString().includes('json') ? JSON.parse(res.body) : {}, text: res.body };
};
before(async () => {
  const root = path.join(dataDir, 'raiz');
  month = path.join(root, 'CLIENTES', 'ANA', 'REDES SOCIAIS', '2027-01 Janeiro – Ana');
  mkdirSync(month, { recursive: true });
  mkdirSync(path.join(root, 'CLIENTES', 'ANA', 'ARQUIVOS – ANA'));
  for (const n of ['01', '02']) writeFileSync(path.join(month, `2027-01-04 Carrossel – Tema bom – ${n}.png`), `arte ${n}`);
  writeFileSync(path.join(month, '2027-01-06 Estático – Outro.png'), 'arte outro');
  app = Fastify();
  await app.register(api);
  token = (await call('POST', '/api/auth/enter', { name: 'Dona', pin: 'senha-forte-1' })).json.token;
  O = `/api/offices/${(await call('POST', '/api/offices', { name: 'REZZU', rootPath: root })).json.id}`;
  const c = (await call('POST', `${O}/clients`, { name: 'Ana', folder: path.join(root, 'CLIENTES', 'ANA') })).json.client;
  B = `${O}/clients/${c.id}/mes/2027-01/apresentacao`;
});
after(async () => { await app.close(); net.close(); db.close(); rmSync(dataDir, { recursive: true, force: true }); });

test('apresentação: aprova, publica só o aprovado, recebe a resposta e avisa quando muda', async () => {
  let s = (await call('GET', `${B}/estado`)).json;
  const reply = async () => (await call('GET', `${O}/mes/2027-01`)).json.rows[0].cliente;
  assert.equal(await reply(), null);
  assert.equal(s.posts.length, 2);
  assert.ok(s.posts.every((p: any) => !p.approved));
  assert.equal((await call('POST', `${B}/enviar`, {})).status, 409);
  assert.equal((await call('PUT', `${O}/netlify`, { token: 'x'.repeat(30), nome: 'teste' })).status, 400);
  // projeto que já existe na conta: recusa e não guarda nada
  const taken = await call('PUT', `${O}/netlify`, { token: 't'.repeat(30), nome: 'projeto-antigo' });
  assert.equal(taken.status, 400);
  assert.match(taken.json.error, /só publica em um site criado por ele/);
  assert.equal(existsSync(path.join(dataDir, 'netlify.json')), false);
  // configuração apontando para um site que o Office não criou também não publica
  writeFileSync(path.join(dataDir, 'netlify.json'), JSON.stringify({ token: 't'.repeat(30), siteId: 'outro' }));
  assert.equal((await call('GET', `${B}/estado`)).json.netlify.conectado, false);
  await assert.rejects(deployNetlify({ '/index.html': { text: 'x' } }), /criado pelo Office/);
  assert.equal(deploys, 0);
  assert.equal((await call('PUT', `${O}/netlify`, { token: 't'.repeat(30), nome: 'teste' })).json.conectado, true);
  assert.match((await call('POST', `${B}/enviar`, {})).json.error, /Nenhum post aprovado/);

  const id = s.posts[0].id;
  s = (await call('PUT', `${B}/post`, { id, caption: 'Legenda boa', approve: true })).json;
  assert.deepEqual(s.posts.map((p: any) => [p.approved, p.caption]), [[true, 'Legenda boa'], [false, '']]);

  s = (await call('POST', `${B}/enviar`, {})).json;
  assert.match(s.sent.url, /^https:\/\/teste\.netlify\.app\/ana-janeiro-[0-9a-f]{12}\/$/);
  assert.equal(s.sent.changed, false);
  const slug = s.sent.url.split('/').at(-2), page = have.get(files[`/${slug}/index.html`])!.toString();
  assert.ok(page.includes('Tema bom') && page.includes('Legenda boa') && !page.includes('Outro') && !page.includes('raiz'));
  assert.ok(have.get(files['/index.html'])!.toString().includes('data-netlify="true"') && !have.get(files['/index.html'])!.toString().includes(slug));

  const v = page.match(/class="answer" data-id="[^"]+" data-v="([^"]+)"/)![1];
  subs = [{ created_at: '2027-01-01T10:00:00Z', data: { pagina: slug, respostas: JSON.stringify([{ id, v, r: 'fix', t: 'Trocar a foto' }, { id: 'inventado', r: 'ok' }]) } }, { created_at: '2027-01-01T11:00:00Z', data: { pagina: 'outra', respostas: '[]' } }];
  s = (await call('GET', `${B}/estado`)).json;
  assert.deepEqual(s.sent.answers.map((a: any) => [a.id, a.r, a.t, a.old]), [[id, 'fix', 'Trocar a foto', undefined]]);
  assert.deepEqual(await reply(), { enviados: 1, aprovados: 0, ajustes: 1 }); // Visão geral

  // corrigiu a arte: o link continua igual até atualizar; depois, só sobe o que mudou e a resposta antiga sai
  writeFileSync(path.join(month, '2027-01-04 Carrossel – Tema bom – 02.png'), 'arte 02 corrigida');
  s = (await call('GET', `${B}/estado`)).json;
  assert.equal(s.sent.changed, true);
  const before = uploads;
  s = (await call('POST', `${B}/enviar`, {})).json;
  assert.equal(s.sent.url.split('/').at(-2), slug);
  assert.equal(s.sent.changed, false);
  assert.equal(s.sent.answers.length, 0);
  assert.deepEqual(await reply(), { enviados: 1, aprovados: 0, ajustes: 0 });
  assert.ok(uploads - before <= 3);
  assert.equal(deploys, 2);

  // token vencido: a janela volta a pedir a conexão, sem perder o link
  const cfg = path.join(dataDir, 'netlify.json');
  writeFileSync(cfg, JSON.stringify({ ...JSON.parse(readFileSync(cfg, 'utf8')), token: 'vencido' }));
  s = (await call('GET', `${B}/estado`)).json;
  assert.equal(s.netlify.conectado, false);
  assert.ok(s.sent.url.includes(slug));
  // reconectar volta ao mesmo site, mesmo digitando outro nome
  assert.equal((await call('PUT', `${O}/netlify`, { token: 't'.repeat(30), nome: 'outro-nome' })).json.url, 'https://teste.netlify.app');
});

test('apresentação: legendas por IA ficam como sugestão até alguém aprovar; a agenda do planejamento entra no Office', async () => {
  const wait = async () => { for (let i = 0; i < 100; i++) { const s = (await call('GET', `${B}/estado?rapido=1`)).json; if (!s.posts.some((p: any) => p.writing)) return s; await new Promise((r) => setTimeout(r, 100)); } throw new Error('não terminou'); };
  let s = (await call('POST', `${B}/legendas`, {})).json;
  assert.deepEqual(s.posts.map((p: any) => p.writing), [false, true]); // o que já tem legenda não é refeito
  assert.equal((await call('POST', `${B}/legendas`, {})).status, 409);
  s = await wait();
  assert.equal(s.writeError, null);
  assert.deepEqual(s.posts.map((p: any) => [p.caption, p.suggestion, p.approved]), [['Legenda boa', null, true], ['', 'IA 1', false]]);
  const ask = JSON.parse(readFileSync(path.join(dataDir, 'pedido.json'), 'utf8'));
  assert.ok(ask.cwd.endsWith('ANA') && ask.s.includes('Outro') && !ask.s.includes('Tema bom'));
  assert.equal(ask.args[ask.args.indexOf('--tools') + 1], 'Read,Glob,Grep');
  assert.ok(!(await call('GET', B)).text.includes('IA 1')); // sugestão não aparece na página
  s = (await call('PUT', `${B}/post`, { id: s.posts[1].id, caption: 'IA 1 revisada', approve: true })).json;
  assert.deepEqual([s.posts[1].caption, s.posts[1].suggestion, s.posts[1].approved], ['IA 1 revisada', null, true]);

  const plan = path.join(path.dirname(path.dirname(month)), 'ARQUIVOS – ANA', 'PROJETOS', 'FEED 2027-01 Janeiro', 'planejamento');
  mkdirSync(plan, { recursive: true });
  writeFileSync(path.join(plan, 'calendario.json'), JSON.stringify({ posts: [
    { data: '2027-01-04', formato: 'Carrossel', tema: 'Tema bom!' }, { data: '2027-01-08', formato: 'Reels', tema: 'Bastidor', legenda: 'rascunho' }, { data: '2027-02-01', formato: 'Reels', tema: 'Fevereiro' }] }));
  s = (await call('GET', `${B}/estado`)).json;
  assert.deepEqual(s.planned, [{ date: '2027-01-08', format: 'reels', theme: 'Bastidor', inOffice: false }]);
  s = (await call('POST', `${B}/agenda`, {})).json;
  assert.deepEqual(s.planned.map((p: any) => [p.theme, p.inOffice]), [['Bastidor', true]]);
  assert.equal((await call('POST', `${B}/agenda`, {})).status, 409);
});
