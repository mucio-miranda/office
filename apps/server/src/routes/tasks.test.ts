import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';

// Claude de mentira: responde na hora; com "DEVAGAR" no pedido, fica trabalhando até ser parado
const dataDir = mkdtempSync(path.join(tmpdir(), 'office-tasks-'));
const fake = path.join(dataDir, 'fake-claude.mjs');
writeFileSync(fake, `const id = '11111111-2222-4333-8444-555555555555';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let seen = '';
out({ type: 'system', subtype: 'init', session_id: id });
const end = () => { out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Feito.' }] } }); out({ type: 'result', result: 'Feito.', total_cost_usd: 0, session_id: id }); process.exit(0); };
process.stdin.on('data', (d) => { seen += d; });
setTimeout(() => { if (!(seen + process.argv.join(' ')).includes('DEVAGAR')) end(); }, 300);
setTimeout(end, 20000);`);
process.env.OFFICE_DATA = dataDir;
process.env.CLAUDE_BIN = fake;
process.env.CLAUDE_PROJECTS_DIR = path.join(dataDir, 'projects');
const { api } = await import('./api.ts');
const { taskText } = await import('./tasks.ts');
const { db } = await import('../db.ts');

let app: FastifyInstance, token = '', O = '', client = '', other = '', me = '';
const call = async (method: string, url: string, body?: unknown) => {
  const res = await app.inject({ method: method as 'GET', url, remoteAddress: '127.0.0.1', headers: { host: 'localhost', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { payload: body as object } : {}) });
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : {} };
};
const wait = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok(), 'passou do tempo'); };
const get = async (id: string) => (await call('GET', `${O}/tasks`)).json.find((t: any) => t.id === id);
const jobs = (w: string) => db.prepare('SELECT status, prompt FROM jobs WHERE worker_id = ? ORDER BY created_at').all(w) as { status: string; prompt: string }[];
const worker = (w: string) => db.prepare('SELECT * FROM workers WHERE id = ?').get(w) as any;

before(async () => {
  const root = path.join(dataDir, 'raiz');
  for (const c of ['ANA', 'BIA']) mkdirSync(path.join(root, 'CLIENTES', c), { recursive: true });
  app = Fastify();
  await app.register(api);
  const u = (await call('POST', '/api/auth/enter', { name: 'Dona', pin: 'senha-forte-1' })).json;
  token = u.token; me = `user:${u.user.id}`;
  O = `/api/offices/${(await call('POST', '/api/offices', { name: 'REZZU', rootPath: root })).json.id}`;
  client = (await call('POST', `${O}/clients`, { name: 'Ana', folder: 'CLIENTES/ANA' })).json.client.id;
  other = (await call('POST', `${O}/clients`, { name: 'Bia', folder: 'CLIENTES/BIA' })).json.client.id;
});
after(async () => { await app.close(); db.close(); rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('tasks: o quadro começa vazio, e pedido feito no chat não vira task', async () => {
  assert.equal((await call('POST', `${O}/clients/${other}/conversa`, { text: 'troque a legenda do post' })).status, 200);
  assert.ok((await call('GET', `${O}/demands`)).json.length > 0);
  assert.deepEqual((await call('GET', `${O}/tasks`)).json, []);
});

test('tasks: só salvar, editar e mover à mão', async () => {
  assert.equal((await call('POST', `${O}/tasks`, { title: '  ' })).status, 400);
  assert.equal((await call('POST', `${O}/tasks`, { title: 'X', clientId: 'nao-existe' })).status, 400);
  assert.equal((await call('POST', `${O}/tasks`, { title: 'X', assignee: 'user:nao-existe' })).status, 400);
  const t = (await call('POST', `${O}/tasks`, { title: 'Ligar para a gráfica', status: 'aprovacao', assignee: me, dueDate: '2027-01-10' })).json;
  assert.deepEqual([t.status, t.assignee, t.dueDate, t.workerId, t.aviso], ['aprovacao', me, '2027-01-10', null, null]);
  const m = (await call('PATCH', `${O}/tasks/${t.id}`, { status: 'em_producao', title: 'Ligar hoje' })).json;
  assert.deepEqual([m.status, m.title, m.workerId], ['em_producao', 'Ligar hoje', null]);
  assert.match((await call('POST', `${O}/tasks/${t.id}/iniciar`, {})).json.error, /Escolha o cliente/);
  assert.equal((await call('POST', `${O}/tasks/${t.id}/concluir`, {})).json.status, 'entregue');
});

test('tasks: o play abre conversa nova, vai para Em produção e não anda sozinha para Aprovação', async () => {
  const t = (await call('POST', `${O}/tasks`, { title: 'Capa do reels', description: 'três opções', clientId: client, kind: 'design', iniciar: true })).json;
  assert.deepEqual([t.status, t.aviso], ['em_producao', null]);
  assert.equal(worker(t.workerId).title, 'Capa do reels');
  await wait(() => jobs(t.workerId)[0]?.status === 'concluido');
  assert.match(jobs(t.workerId)[0].prompt, /Capa do reels[\s\S]*três opções/);
  const s = await get(t.id);
  assert.deepEqual([s.status, s.aiStatus], ['em_producao', 'concluido']);
  assert.equal((await call('PATCH', `${O}/tasks/${t.id}`, { clientId: other })).status, 409);
  // em Aprovação, um ajuste no chat não tira a task dali
  await call('PATCH', `${O}/tasks/${t.id}`, { status: 'aprovacao' });
  await call('POST', `${O}/clients/${client}/conversa`, { text: 'mude a cor', workerId: t.workerId });
  await wait(() => jobs(t.workerId).every((j) => j.status === 'concluido'));
  assert.equal((await get(t.id)).status, 'aprovacao');
  // concluir: Entregue, a conversa continua aberta e a Mesa para de pedir aprovação
  assert.equal((await call('POST', `${O}/tasks/${t.id}/concluir`, {})).json.status, 'entregue');
  assert.equal(worker(t.workerId).archived_at, null);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM demands WHERE worker_id = ? AND status != 'entregue'").get(t.workerId) as any).n, 0);
  // arquivar: a conversa grava a memória e sai da lista; restaurar traz as duas de volta
  assert.ok((await call('POST', `${O}/tasks/${t.id}/arquivar`, {})).json.archivedAt);
  await wait(() => !!worker(t.workerId).archived_at);
  assert.equal((await call('POST', `${O}/tasks/${t.id}/iniciar`, {})).status, 409);
  assert.equal((await call('POST', `${O}/tasks/${t.id}/restaurar`, {})).json.archivedAt, null);
  assert.equal(worker(t.workerId).archived_at, null);
});

test('tasks: pausar pede confirmação, para a IA e depois continua na mesma conversa', async () => {
  const t = (await call('POST', `${O}/tasks`, { title: 'Site', description: 'DEVAGAR', clientId: client, iniciar: true })).json;
  await wait(() => jobs(t.workerId)[0]?.status === 'rodando' && !!worker(t.workerId));
  assert.equal((await call('POST', `${O}/tasks/${t.id}/iniciar`, {})).status, 409);
  assert.match((await call('POST', `${O}/tasks/${t.id}/pausar`, {})).json.error, /está trabalhando/);
  assert.equal((await get(t.id)).status, 'em_producao');
  const p = (await call('POST', `${O}/tasks/${t.id}/pausar`, { parar: true })).json;
  assert.ok(p.pausedAt);
  assert.deepEqual([p.status, p.aiStatus], ['backlog', 'cancelado']);
  await call('PATCH', `${O}/tasks/${t.id}`, { description: 'agora rápido' });
  let r: any;
  for (let i = 0; i < 60; i++) { r = await call('POST', `${O}/tasks/${t.id}/iniciar`, {}); if (r.status === 200) break; await new Promise((x) => setTimeout(x, 100)); }
  assert.deepEqual([r.json.status, r.json.pausedAt, r.json.workerId], ['em_producao', null, t.workerId]);
  await call('POST', `${O}/tasks/${t.id}/arquivar`, { parar: true });
  await wait(() => !!worker(t.workerId).archived_at);
});

test('tasks: durante a triagem já aparece na fila, não inicia duas vezes e pausar cancela o início', async () => {
  const t = (await call('POST', `${O}/tasks`, { title: 'Resolver aquilo', description: 'como combinamos', clientId: client, iniciar: true })).json;
  assert.deepEqual([t.aviso, t.aiStatus, jobs(t.workerId).length], [null, 'fila', 0]);
  assert.equal((await call('POST', `${O}/tasks/${t.id}/iniciar`, {})).status, 409);
  assert.equal((await call('POST', `${O}/tasks/${t.id}/pausar`, {})).status, 409);
  const p = (await call('POST', `${O}/tasks/${t.id}/pausar`, { parar: true })).json;
  assert.deepEqual([p.status, !!p.pausedAt, p.aiStatus], ['backlog', true, null]);
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(jobs(t.workerId).length, 0);
  // continuar manda o pedido inteiro, na mesma conversa, porque ela estava vazia
  const again = (await call('POST', `${O}/tasks/${t.id}/iniciar`, {})).json;
  assert.equal(again.workerId, t.workerId);
  await wait(() => jobs(t.workerId)[0]?.status === 'concluido');
  assert.equal(jobs(t.workerId).length, 1);
  assert.match(jobs(t.workerId)[0].prompt, /Resolver aquilo[\s\S]*como combinamos/);
});

test('tasks: comando do escritório continua na primeira linha', () => {
  assert.equal(taskText({ title: 'Janeiro', description: '/start-conteudo janeiro' }), '/start-conteudo janeiro');
  assert.equal(taskText({ title: 'Janeiro', description: '' }), 'Janeiro');
});
