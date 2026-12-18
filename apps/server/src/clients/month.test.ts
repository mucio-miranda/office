import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// month.ts usa o banco: aponta a pasta de dados para um lugar descartável antes de importar
process.env.OFFICE_DATA = mkdtempSync(path.join(tmpdir(), 'office-mes-db-'));
const { carouselPlan, groupPieces, monthFiles, parseName, runRenames, squadName } = await import('./month.ts');

test('lê os nomes do padrão do squad, da entrega da Mesa e da pasta de vídeos', () => {
  assert.deepEqual(parseName('06 2026-11-16 Carrossel – Clareamento mitos e verdades – 02.png'),
    { number: 6, posted: false, date: '2026-11-16', format: 'carrossel', theme: 'Clareamento mitos e verdades', slide: 2 });
  assert.deepEqual(parseName('01_postado 2026-11-02 Carrossel – Sorriso Gengival – 05.png'),
    { number: 1, posted: true, date: '2026-11-02', format: 'carrossel', theme: 'Sorriso Gengival', slide: 5 });
  assert.equal(parseName('08 Estático – Por que um dentista faz harmonizacao.png')?.date, null);
  assert.equal(parseName('99 sem data Carrossel – Como funciona a consulta – 01.png')?.theme, 'Como funciona a consulta');
  assert.deepEqual(parseName('2026-12-02 Carrossel – Prisão preventiva – 03.png'),
    { number: null, posted: false, date: '2026-12-02', format: 'carrossel', theme: 'Prisão preventiva', slide: 3 });
  assert.deepEqual(parseName('Reels – postado 2026-11-12 – VIDEO 03 - Familiar preso – capa.jpg'),
    { number: null, posted: true, date: '2026-11-12', format: 'reels', theme: 'VIDEO 03 - Familiar preso', slide: 0 });
  assert.deepEqual(parseName('03 - 02 Carrossel – Mitos e verdades.png'),
    { number: 3, posted: false, date: null, format: 'carrossel', theme: 'Mitos e verdades', slide: 2 });
  assert.deepEqual(parseName('03_postado - 10 Carrossel – Mitos.png'),
    { number: 3, posted: true, date: null, format: 'carrossel', theme: 'Mitos', slide: 10 });
  assert.equal(parseName('04 Estático – Gengiva.png')?.slide, null);
  assert.equal(parseName('10 v2.png'), null);
  assert.equal(parseName('IMG_7151.png'), null);
});

test('agrupa as lâminas em peças, marca as postadas e liga ao post do calendário', () => {
  const d = 'X:/mes';
  const files = [
    `${d}/06 2026-11-16 Carrossel – Mitos – 01.png`, `${d}/06 2026-11-16 Carrossel – Mitos – 02.png`,
    `${d}/POSTADOS/01_postado 2026-11-02 Estático – Gengiva.png`,
    `${d}/4- Como funciona a consulta – 1.png`, `${d}/4- Como funciona a consulta – 2.png`,
    `${d}/VÍDEOS – Novembro/Reels – VIDEO 01 - Juri.mp4`, `${d}/VÍDEOS – Novembro/Reels – VIDEO 01 - Juri – capa.jpg`,
  ];
  const posts = [{ id: 'p9', files: [`${d}/4- Como funciona a consulta – 2.png`], date: '2026-11-27', format: 'carrossel' as const, theme: 'Consulta', number: null, status: 'drive' as const }];
  const pieces = groupPieces(files, posts);
  assert.equal(pieces.length, 4);
  const mitos = pieces.find((p) => p.theme === 'Mitos')!;
  assert.equal(mitos.files.length, 2);
  assert.equal(pieces[0].posted, true, 'postadas vêm primeiro');
  const solta = pieces.find((p) => p.loose)!;
  assert.equal(solta.postId, 'p9');
  assert.equal(solta.date, '2026-11-27', 'a data vem do post ligado');
  // peça com data no nome arrastada para outro dia: vale a data do calendário
  const movida = groupPieces([`${d}/06 2026-11-16 Carrossel – Mitos – 01.png`], [{ id: 'p2', files: [`${d}/06 2026-11-16 Carrossel – Mitos – 01.png`], date: '2026-11-18', format: 'carrossel', theme: 'Mitos', number: 6, status: 'drive' }]);
  assert.equal(movida[0].date, '2026-11-18');
  // tirada do calendário (post cancelado): fica sem data mesmo com data no nome
  const tirada = groupPieces([`${d}/06 2026-11-16 Carrossel – Mitos – 01.png`], [{ id: 'p3', files: [`${d}/06 2026-11-16 Carrossel – Mitos – 01.png`], date: '2026-11-16', format: 'carrossel', theme: 'Mitos', number: 6, status: 'cancelado' }]);
  assert.equal(tirada[0].date, null);
  assert.equal(tirada[0].postId, null);
  const reels = pieces.find((p) => p.format === 'reels')!;
  assert.match(reels.files[0], /\.mp4$/, 'o vídeo vem antes da capa');
});

test('nome no padrão do squad', () => {
  // padrão de 18/12/2026: o dia na frente, sem número; a lâmina no fim
  assert.equal(squadName({ date: '2026-12-20', format: 'estatico', theme: 'A/B: teste?' }, 0, 1, '.PNG', true), '2026-12-20_postado Estático – A B teste.png');
  assert.equal(squadName({ format: 'carrossel', theme: 'Mitos' }, 1, 5, '.png'), 'Carrossel – Mitos – 02.png');
  const full = squadName({ date: '2026-12-18', format: 'carrossel', theme: 'Mitos' }, 1, 5, '.png');
  assert.equal(full, '2026-12-18 Carrossel – Mitos – 02.png');
  assert.deepEqual(parseName(full), { number: null, posted: false, date: '2026-12-18', format: 'carrossel', theme: 'Mitos', slide: 2 });
  assert.deepEqual(parseName('Carrossel – Mitos – 02.png'), { number: null, posted: false, date: null, format: 'carrossel', theme: 'Mitos', slide: 2 });
  assert.deepEqual(parseName('2026-12-20_postado Estático – Mitos.png'), { number: null, posted: true, date: '2026-12-20', format: 'estatico', theme: 'Mitos', slide: null });
  assert.deepEqual(parseName(squadName({ date: '2026-12-20', format: 'reels', theme: 'Bastidor' }, 0, 1, '.jpg')), { number: null, posted: false, date: '2026-12-20', format: 'reels', theme: 'Bastidor', slide: 0 });
  // os nomes com número na frente continuam sendo lidos
  assert.deepEqual(parseName('05_postado 2026-12-20 - 01 Carrossel – Mitos.png'), { number: 5, posted: true, date: '2026-12-20', format: 'carrossel', theme: 'Mitos', slide: 1 });
  assert.deepEqual(parseName('05 2026-12-20 Reels – Bastidor – capa.jpg'), { number: 5, posted: false, date: '2026-12-20', format: 'reels', theme: 'Bastidor', slide: 0 });
});

test('transição NN - LL - data (dezembro de 2026) e reels soltos se ligam ao calendário', () => {
  const d = 'X:/mes', v = `${d}/VÍDEOS – Dezembro`;
  assert.deepEqual(parseName('01 - 03 - 2026-12-12 Carrossel – Porto Resort 3 vem aí.jpg'),
    { number: 1, posted: false, date: '2026-12-12', format: 'carrossel', theme: 'Porto Resort 3 vem aí', slide: 3 });
  assert.equal(parseName('02 Reels – Lista 2027 – capa.png')?.slide, 0);
  const pieces = groupPieces([
    `${d}/01 - 01 - 2026-12-12 Carrossel – Porto vem aí.jpg`, `${d}/01 - 02 - 2026-12-12 Carrossel – Porto vem aí.jpg`,
    `${d}/04 - 01 - 2026-12-19 Carrossel – Premium.jpg`,
    `${v}/09.12 - PORTO RESORT - VOCE SABIA - FERNANDA.mp4`,
  ], [
    { id: 'c1', files: [], deliveries: [{ to: `${d}/01 - 01 - 2026-12-12 Carrossel – Porto vem aí.jpg` } as never], date: '2026-12-12', format: 'carrossel', theme: 'Porto vem aí', number: 1, status: 'drive' },
    { id: 'r1', files: [`${v}/09.12 - PORTO RESORT - VOCE SABIA - FERNANDA.mp4`], date: '2026-12-09', format: 'reels', theme: 'Porto Resort - Você sabia?', number: 1, status: 'drive' },
  ]);
  assert.equal(pieces.find((p) => p.postId === 'c1')?.files.length, 2, 'ligado pela entrega da Mesa');
});

test('renomeia em duas fases (troca em cadeia) sem perder arquivo', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'office-mes-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'a.png'), 'A');
  writeFileSync(path.join(dir, 'b.png'), 'B');
  runRenames([{ from: path.join(dir, 'a.png'), to: path.join(dir, 'b.png') }, { from: path.join(dir, 'b.png'), to: path.join(dir, 'c.png') }]);
  assert.deepEqual(readdirSync(dir).sort(), ['b.png', 'c.png']);
  assert.throws(() => runRenames([{ from: path.join(dir, 'b.png'), to: path.join(dir, 'x.png') }, { from: path.join(dir, 'sumiu.png'), to: path.join(dir, 'y.png') }]));
  assert.ok(existsSync(path.join(dir, 'b.png')), 'falha no meio: o que já tinha mudado volta');
});

test('a pasta do mês: raiz, POSTADOS e vídeos; reservas, descartadas e mosaico ficam de fora', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'office-mes-'));
  for (const sub of ['POSTADOS', 'RESERVAS', 'DESCARTADAS', 'VÍDEOS – Novembro/POSTADOS', 'ENSAIOS – Novembro']) mkdirSync(path.join(dir, sub), { recursive: true });
  for (const f of ['01 2026-11-03 Estático – A.png', '00 Mosaico – Novembro.jpg', 'LEGENDAS – Novembro.pdf', 'POSTADOS/x.png', 'RESERVAS/r.png', 'DESCARTADAS/d.png',
    'VÍDEOS – Novembro/Reels – V.mp4', 'VÍDEOS – Novembro/POSTADOS/Reels – postado 2026-11-12 – W.mp4', 'ENSAIOS – Novembro/f.jpg']) writeFileSync(path.join(dir, f), '.');
  const got = monthFiles(dir).map((f) => path.relative(dir, f).replaceAll('\\', '/')).sort();
  assert.deepEqual(got, ['01 2026-11-03 Estático – A.png', 'POSTADOS/x.png', 'VÍDEOS – Novembro/POSTADOS/Reels – postado 2026-11-12 – W.mp4', 'VÍDEOS – Novembro/Reels – V.mp4']);
});

test('juntar como carrossel: ordem da seleção e travas', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'office-carrossel-'));
  const f = (n: string) => { const p = path.join(dir, n); writeFileSync(p, 'x'); return p; };
  const a = f('Torta de abacaxi – _SJR0061.jpg'), b = f('Torta de abacaxi – _SJR0069.jpg'), c = f('Torta de abacaxi – _SJR0071.jpg');
  f('16 Estático – Bolo branco.jpg');
  const v = f('Reels – Bastidor.mp4');
  const pieces = groupPieces(monthFiles(dir));
  const r = carouselPlan(pieces, [c, a, b], 'Torta de abacaxi');
  assert.ok(typeof r !== 'string');
  assert.deepEqual(r.plan.map((x) => [path.basename(x.from), path.basename(x.to)]), [
    ['Torta de abacaxi – _SJR0071.jpg', 'Carrossel – Torta de abacaxi – 01.jpg'],
    ['Torta de abacaxi – _SJR0061.jpg', 'Carrossel – Torta de abacaxi – 02.jpg'],
    ['Torta de abacaxi – _SJR0069.jpg', 'Carrossel – Torta de abacaxi – 03.jpg'],
  ]);
  // depois de renomear, a pasta lê como uma peça só
  runRenames(r.plan);
  const after = groupPieces(monthFiles(dir)).filter((p) => p.format === 'carrossel');
  assert.equal(after.length, 1);
  assert.equal(after[0].files.length, 3);
  assert.equal(carouselPlan(pieces, [a], 'X'), 'Escolha pelo menos duas imagens para o carrossel.');
  assert.match(carouselPlan(groupPieces(monthFiles(dir)), [after[0].files[0], v], 'X') as string, /só de imagens/);
});
