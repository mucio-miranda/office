import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';

// Claude de mentira: com o arquivo "aprovado" na pasta, termina dizendo que a pessoa aprovou na conversa
const dataDir = mkdtempSync(path.join(tmpdir(), 'office-aprov-'));
const fake = path.join(dataDir, 'fake-claude.mjs');
const flag = path.join(dataDir, 'aprovado');
writeFileSync(fake, `import { existsSync } from 'node:fs';
const id = '22222222-2222-4333-8444-555555555555';
const text = existsSync(${JSON.stringify(flag)}) ? 'Entregue.\\n[[APROVADO_NA_CONVERSA]]' : 'Feito.';
process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: id }) + '\\n');
process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }) + '\\n');
process.stdout.write(JSON.stringify({ type: 'result', result: text, total_cost_usd: 0.01, session_id: id }) + '\\n');`);
process.env.OFFICE_DATA = dataDir;
process.env.CLAUDE_BIN = fake;
process.env.CLAUDE_PROJECTS_DIR = path.join(dataDir, 'projects');
const { api } = await import('./api.ts');
const { db } = await import('../db.ts');

let app: FastifyInstance;
let token = '';
let O = '';
const call = async (method: string, url: string, body?: unknown) => {
  const res = await app.inject({ method: method as 'GET', url, remoteAddress: '127.0.0.1', headers: { host: 'localhost', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { payload: body as object } : {}) });
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : {} };
};
const wait = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); };
const idle = () => !db.prepare("SELECT id FROM jobs WHERE status IN ('fila','rodando')").all().length;
const demandOf = (clientId: string) => db.prepare('SELECT * FROM demands WHERE client_id = ? ORDER BY created_at DESC LIMIT 1').get(clientId) as any;

before(async () => {
  const root = path.join(dataDir, 'raiz');
  mkdirSync(path.join(root, 'CLIENTES', 'ANA'), { recursive: true });
  mkdirSync(path.join(root, 'CLIENTES', 'BIA'), { recursive: true });
  app = Fastify();
  await app.register(api);
  token = (await call('POST', '/api/auth/enter', { name: 'Dona', pin: 'senha-forte-1' })).json.token;
  O = `/api/offices/${(await call('POST', '/api/offices', { name: 'REZZU', rootPath: root })).json.id}`;
});
after(async () => { await app.close(); db.close(); rmSync(dataDir, { recursive: true, force: true }); });

test('aprovado na conversa: a Mesa registra e não pede aprovação de novo', async () => {
  writeFileSync(flag, '1');
  const c = (await call('POST', `${O}/clients`, { name: 'Ana', folder: 'CLIENTES/ANA' })).json.client;
  const r = await call('POST', `${O}/clients/${c.id}/conversa`, { text: 'faça a arte do post 01', demand: { process: 'arte-feed' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await wait(() => idle() && demandOf(c.id)?.stage !== null);
  const d = demandOf(c.id);
  assert.notEqual(d.stage, 'aprovacao', 'não volta para a Mesa');
  const log = JSON.parse(d.stage_log);
  assert.ok(log.some((e: any) => e.result === 'aprovado' && e.text === 'Aprovado na conversa.' && e.by.startsWith('user:')));
  const msgs = db.prepare("SELECT text FROM job_messages WHERE role = 'agente'").all() as { text: string }[];
  assert.ok(msgs.every((m) => !m.text.includes('APROVADO_NA_CONVERSA')), 'a linha de aviso não aparece na conversa');
});

test('aprovado na Mesa: a conversa da demanda mostra', async () => {
  rmSync(flag, { force: true });
  const c = (await call('POST', `${O}/clients`, { name: 'Bia', folder: 'CLIENTES/BIA' })).json.client;
  await call('POST', `${O}/clients/${c.id}/conversa`, { text: 'faça a arte do post 02', demand: { process: 'arte-feed' } });
  await wait(() => idle() && demandOf(c.id)?.stage === 'aprovacao');
  const d = demandOf(c.id);
  assert.equal(d.stage, 'aprovacao');
  const res = await call('POST', `${O}/demands/${d.id}/aprovar`, {});
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const job = db.prepare('SELECT id FROM jobs WHERE demand_id = ? ORDER BY created_at DESC LIMIT 1').get(d.id) as { id: string };
  const sys = db.prepare("SELECT text FROM job_messages WHERE job_id = ? AND role = 'sistema'").all(job.id) as { text: string }[];
  assert.ok(sys.some((m) => /Aprovado na Mesa por Dona/.test(m.text)), JSON.stringify(sys));
});
