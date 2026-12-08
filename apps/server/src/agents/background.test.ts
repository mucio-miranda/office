import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(tmpdir(), 'office-bg-'));
process.env.OFFICE_DATA = dataDir;
process.env.OFFICE_HOOK_TEST = '1';
const { readProgress, startBackground, stopBackground, wireBackground, backgroundOfJob } = await import('./background.ts');
const { blockedCommand } = await import('./permissions.ts');
const { blockReason } = (await import('./office-hook.mjs' as string)) as { blockReason: (tool: string, input?: Record<string, unknown>) => string | null };

const wait = async (ok: () => boolean, ms = 15000) => { for (let i = 0; i < ms / 50 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); };

test('progresso: percentual, N/M e quadros do render', () => {
  assert.equal(readProgress('Renderizando 45%')?.progress, 0.45);
  assert.equal(readProgress('base R4: 180/285 quadros')?.progress, 180 / 285);
  assert.equal(readProgress('frame 3 de 4')?.progress, 0.75);
  assert.equal(readProgress('frame=  240 fps=30 time=00:00:08.00')?.progress, null, 'ffmpeg sem total: mostra o texto, sem barra');
  assert.ok(readProgress('frame=  240 fps=30'));
  assert.equal(readProgress('Carregando o modelo'), null);
  assert.equal(readProgress('20 de 10'), null, 'fração impossível não vira progresso');
});

test('segundo plano tem as mesmas travas do Bash', () => {
  assert.equal(blockedCommand('python render.py && rm -rf saida'), 'rm');
  assert.equal(blockedCommand('cd x; /usr/bin/mv a b'), 'mv');
  assert.equal(blockedCommand('powershell -c "Remove-Item x"'), 'Remove-Item');
  assert.equal(blockedCommand('git push origin main'), 'git push');
  assert.equal(blockedCommand('python "C:/fila_bases.py" --de R4 --ate R6'), null);
  assert.equal(blockedCommand('ffmpeg -i in.mp4 -vf format=yuv420p out.mp4'), null);
  assert.equal(blockedCommand('python -c "print(1)" | tee render.log'), null);
});

test('gancho: segundo plano, Monitor e espera em laço dentro da conversa são recusados', () => {
  assert.match(blockReason('Bash', { command: 'python fila.py', run_in_background: true }) ?? '', /segundo_plano_iniciar/);
  assert.match(blockReason('Monitor', {}) ?? '', /segundo_plano_iniciar/);
  assert.ok(blockReason('Bash', { command: 'until grep -q FIM render.log; do sleep 30; done' }));
  assert.ok(blockReason('Bash', { command: 'sleep 600 && tail render.log' }));
  assert.equal(blockReason('Bash', { command: 'sleep 5 && ls' }), null);
  assert.equal(blockReason('Bash', { command: 'python cine.py --preview' }), null);
  assert.equal(blockReason('Read', { file_path: 'x' }), null);
});

test('comando roda fora da conversa, mostra o progresso e entrega o resultado na conversa', async () => {
  const delivered: { jobId: string; text: string; display: string }[] = [];
  let renderTaken = 0;
  wireBackground({ takeRender: () => { renderTaken++; return true; }, releaseRender: () => {}, deliver: (jobId, text, display) => delivered.push({ jobId, text, display }) });
  const job = { id: 'job-bg-1', officeId: 'of-1', cwd: dataDir } as never;
  const cmd = `"${process.execPath.replaceAll('\\', '/')}" -e "for (let i = 1; i <= 4; i++) console.log('render ' + i + '/4'); console.log('pronto')"`;
  const t = startBackground(job, { comando: cmd, titulo: 'Render de teste' });
  assert.equal(renderTaken, 1, 'render pede a vez');
  await wait(() => delivered.length > 0);
  assert.equal(delivered.length, 1);
  assert.match(delivered[0].display, /Terminou em segundo plano: Render de teste/);
  assert.match(delivered[0].text, /pronto/);
  const done = backgroundOfJob('job-bg-1')[0];
  assert.equal(done.status, 'concluido');
  assert.equal(done.progress, 1);
  assert.match(done.progressText ?? '', /4\/4/);
  assert.match(readFileSync(t.log, 'utf8'), /render 2\/4/);

  assert.throws(() => startBackground(job, { comando: 'rm -rf /', titulo: 'x' }), /bloqueado/);
  assert.throws(() => startBackground(job, { comando: 'ls', pasta: path.join(dataDir, 'nao-existe') }), /Pasta não encontrada/);
});

test('parar um comando não acorda o funcionário', async () => {
  const delivered: string[] = [];
  wireBackground({ takeRender: () => true, releaseRender: () => {}, deliver: (_j, _t, d) => delivered.push(d) });
  const job = { id: 'job-bg-2', officeId: 'of-1', cwd: dataDir } as never;
  const t = startBackground(job, { comando: `"${process.execPath.replaceAll('\\', '/')}" -e "setTimeout(() => {}, 60000)"`, titulo: 'Longo' });
  await wait(() => backgroundOfJob('job-bg-2')[0]?.status === 'rodando');
  assert.ok(stopBackground(t.id, 'job-bg-2'));
  await wait(() => backgroundOfJob('job-bg-2')[0]?.status === 'parado' && !!backgroundOfJob('job-bg-2')[0]?.endedAt);
  assert.equal(backgroundOfJob('job-bg-2')[0].status, 'parado');
  assert.deepEqual(delivered, []);
});

test('vídeo que o render gerou entra na prévia (toca na conversa e aparece no Estúdio)', async () => {
  const { previewsOf, videoJobs } = await import('./previews.ts');
  const delivered: string[] = [];
  wireBackground({ takeRender: () => true, releaseRender: () => {}, deliver: (_j, _t, d) => delivered.push(d) });
  const job = { id: 'job-bg-3', officeId: 'of-1', cwd: dataDir } as never;
  const out = path.join(dataDir, 'final R4.mp4').replaceAll('\\', '/');
  const script = `require('fs').writeFileSync(${JSON.stringify(out)}, 'x'); console.log('pronto: ' + ${JSON.stringify(JSON.stringify(out))})`;
  startBackground(job, { comando: `"${process.execPath.replaceAll('\\', '/')}" -e ${JSON.stringify(script)}`, titulo: 'Render R4' });
  await wait(() => delivered.length > 0);
  assert.ok(previewsOf('job-bg-3').some((p) => p.kind === 'video' && /final R4\.mp4$/.test(p.path)));
  assert.equal(videoJobs()[0]?.jobId, 'job-bg-3');
});
