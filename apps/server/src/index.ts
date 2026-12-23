import { checkAnswers } from './routes/apresentacao.ts';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { config } from './config.ts';
import './db.ts';
import { api, ensureRequiredAgents, syncAgentTools } from './routes/api.ts';
import { handleSocket } from './realtime.ts';
import { recoverJobs } from './agents/runtime.ts';
import { migrateWorkers } from './agents/workers.ts';
import { dailyTick } from './agents/daily.ts';
import { publishReminders } from './agents/pipeline.ts';
import { closeAllLive } from './agents/live.ts';
import { cookieToken, guardHost, isLocal, membership, purgeSessions, userFromToken } from './auth.ts';
import { previewFor, previewOffice, proxy } from './motion/hyperframes.ts';
import { scheduleBackups } from './backup.ts';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'warn' }, bodyLimit: 10 * 1024 * 1024 });

app.addHook('onRequest', guardHost);
// editor do HyperFrames dentro do Estúdio: o pedido que vem de dentro dele vai para a prévia do projeto (motion/hyperframes.ts)
app.addHook('onRequest', async (req, reply) => {
  const t = previewFor(req);
  if (!t) return;
  const user = userFromToken(cookieToken(req));
  if (user) {
    const officeId = previewOffice(t.p.key);
    if (officeId && !membership(officeId, user.id)) return reply.code(403).send({ error: 'Você não faz parte deste escritório.' });
  } else if (!isLocal(req)) {
    // o editor deles omite o cookie quando o endereço é localhost; daí só passa quem está neste computador (fora do
    // túnel), que já alcança a prévia direto em 127.0.0.1. Pela rede e pelo túnel o cookie vai e é conferido acima.
    return reply.code(401).send({ error: 'Faça login de novo.' });
  }
  proxy(req, reply, t);
  return reply;
});
await app.register(websocket);
// o app de desktop usa isto para saber se já existe um Office nesta porta
app.get('/api/health', async () => ({ office: true, version: config.version }));
app.get('/ws', { websocket: true }, (socket) => handleSocket(socket));
await app.register(api);

if (existsSync(config.webDist)) {
  // produção: o próprio servidor entrega a UI (a equipe só precisa abrir http://<ip>:4747)
  await app.register(fastifyStatic, { root: config.webDist });
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith('/api') ? reply.code(404).send({ error: 'Rota não encontrada' }) : reply.sendFile('index.html'),
  );
}

// funcionário = sessão: as conversas que já existiam ganham o titular delas (uma vez)
migrateWorkers();
recoverJobs();
// sem virada de mês automática: trocar a conversa só porque o mês mudou gasta sem motivo; quem cuida disso é a troca
// por tamanho (conversa longa) e o botão de conversa nova, que leva o resumo mais recente
// daily report: confere a cada 5 minutos se já passou da hora e o do dia ainda não saiu
setInterval(() => { dailyTick().catch(() => {}); }, 300_000).unref();
// lembrete de "hora de publicar" das publicações agendadas
setInterval(publishReminders, 60_000).unref();
// respostas dos clientes nas apresentações do mês
setInterval(() => { checkAnswers().catch(() => {}); }, 300_000).unref();
purgeSessions();
setInterval(purgeSessions, 3_600_000).unref();
scheduleBackups();
ensureRequiredAgents();
syncAgentTools();
// os apps abertos ao vivo pertencem a este processo: fecham com ele
process.on('exit', closeAllLive);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => process.exit(0));
// o app de desktop pede para fechar antes de matar o processo (no Windows o kill não roda o 'exit')
(process as any).parentPort?.on('message', (e: { data?: { type?: string } }) => { if (e?.data?.type === 'shutdown') process.exit(0); });
await app.listen({ port: config.port, host: config.host });
// avisa o processo pai (app de desktop) que o servidor está pronto
process.send?.({ type: 'ready', port: config.port });
(process as any).parentPort?.postMessage({ type: 'ready', port: config.port });

const lan = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
console.log(`\n  🏢  Office rodando`);
console.log(`     nesta máquina:  http://localhost:${config.port}`);
if (config.host === '0.0.0.0') for (const ip of lan) console.log(`     na rede:        http://${ip}:${config.port}`);
console.log(`     dados:          ${config.dataDir}`);
console.log(`     claude:         ${config.claudeBin}\n`);
