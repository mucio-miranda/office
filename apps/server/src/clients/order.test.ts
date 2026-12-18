import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Client, ContentPost, Office } from '@office/shared';

process.env.OFFICE_DATA = mkdtempSync(path.join(tmpdir(), 'office-ordem-db-'));
const { orderPlan, redate } = await import('./order.ts');
const { followSave, joinCarousel, movePieces, organizeNames } = await import('./reorder.ts');
const { undoRenames } = await import('./month.ts');
const { all, db, insert, one, update } = await import('../db.ts');

const d = 'X:/mes';
type P = Parameters<typeof orderPlan>[0][number];
const piece = (files: string[], over: Partial<P> = {}): P => ({
  month: '2027-03', kind: 'raiz', number: null, format: 'estatico', theme: 'Tema', files: files.map((f) => `${d}/${f}`), date: null, chosen: false, live: false, ...over,
});
const names = (r: ReturnType<typeof orderPlan>) => r.plan.map((x) => [path.basename(x.from), path.basename(x.to)]);
const none = () => false;

test('nome com o dia na frente e sem número (18/12/2026): arrastar só mexe na peça arrastada', () => {
  const pieces = [
    piece(['05 Estático – A.png'], { number: 5, theme: 'A', date: '2027-03-20', chosen: true, fixed: true }),
    piece(['06 - 01 Carrossel – B.png', '06 - 02 Carrossel – B.png'], { number: 6, format: 'carrossel', theme: 'B', date: '2027-03-12' }),
    piece(['08 Carrossel – C – 01.png'], { number: 8, format: 'carrossel', theme: 'C', date: '2027-03-25' }),
    piece(['POSTADOS/04_postado Estático – Z.png'], { number: 4, theme: 'Z', kind: 'postado', live: true, aired: '2027-03-02' }),
    piece(['POSTADOS/03_postado 2027-03-01 Estático – Y.png'], { number: 3, theme: 'Y', kind: 'postado', live: true }),
    piece(['Reels – V.mp4', 'Reels – V – capa.jpg'], { format: 'reels', theme: 'V', date: '2027-03-11' }),
  ];
  assert.deepEqual(names(orderPlan(pieces, { all: false, moved: [`${d}/05 Estático – A.png`], exists: none })), [['05 Estático – A.png', '2027-03-20 Estático – A.png']]);
  // o botão: tudo com o dia na frente, lâmina no fim; o postado só perde o número (ganha o dia em que saiu, se não tinha)
  assert.deepEqual(names(orderPlan(pieces, { all: true, exists: none })), [
    ['04_postado Estático – Z.png', '2027-03-02_postado Estático – Z.png'],
    ['03_postado 2027-03-01 Estático – Y.png', '2027-03-01_postado Estático – Y.png'],
    ['05 Estático – A.png', '2027-03-20 Estático – A.png'],
    ['06 - 01 Carrossel – B.png', '2027-03-12 Carrossel – B – 01.png'], ['06 - 02 Carrossel – B.png', '2027-03-12 Carrossel – B – 02.png'],
    ['08 Carrossel – C – 01.png', '2027-03-25 Carrossel – C – 01.png'],
    ['Reels – V.mp4', '2027-03-11 Reels – V.mp4'], ['Reels – V – capa.jpg', '2027-03-11 Reels – V – capa.jpg'],
  ]);
});

test('versões, lâmina que falta, data só no nome, foto solta e tema com sobra de nome antigo', () => {
  const r = orderPlan([
    piece(['03 Carrossel – Natal – 01.png', '03 Carrossel – Natal – 03.png'], { number: 3, format: 'carrossel', theme: 'Natal', date: '2027-03-30', chosen: true, fixed: true }),
    piece(['03 Carrossel – Natal – so foto.png'], { number: 3, format: 'carrossel', theme: 'Natal – so foto' }),
    piece(['04 2027-03-21 Estático – Bolo – sem logo.jpg'], { number: 4, theme: 'Bolo', date: '2027-03-10' }),
    piece(['Torta – _SJR0061.jpg'], { theme: 'Torta – _SJR0061', date: '2027-03-11' }),
    piece(['05 2026-12-18 - 01 Carrossel – 01 2026-12-14 Carrossel – Casa.png'], { number: 5, format: 'carrossel', theme: '01 2026-12-14 Carrossel – Casa', date: '2027-03-18', chosen: true, fixed: true }),
    piece(['2027-03-05 Estático – N.png'], { theme: 'N', date: '2027-03-05', chosen: true, fixed: true }),
    piece(['2027-03-05 Estático – N (so foto).png'], { theme: 'N (so foto)', date: '2027-03-07' }),
  ], { all: true, exists: none });
  assert.deepEqual(names(r), [
    ['04 2027-03-21 Estático – Bolo – sem logo.jpg', '2027-03-10 Estático – Bolo – sem logo.jpg'],
    ['03 Carrossel – Natal – 01.png', '2027-03-30 Carrossel – Natal – 01.png'],
    ['03 Carrossel – Natal – 03.png', '2027-03-30 Carrossel – Natal – 03.png'],
    ['03 Carrossel – Natal – so foto.png', '2027-03-30 Carrossel – Natal – so foto.png'],
    ['05 2026-12-18 - 01 Carrossel – 01 2026-12-14 Carrossel – Casa.png', '2027-03-18 Carrossel – Casa – 01.png'],
  ]);
  assert.equal(r.skipped.length, 1, 'a foto solta fica');
  assert.equal(redate('01 – 2027-01-04 Carrossel – X – 01 – sem logo.png', null), 'Carrossel – X – 01 – sem logo.png');
  assert.equal(redate('Reels 02 – Tema.mp4', null), 'Reels – Tema.mp4');
  assert.equal(redate('03 2027-03-02 - 02 Carrossel – X.png', '2027-03-09'), '2027-03-09 Carrossel – X – 02.png');
  assert.equal(redate('03 2027-03-02 - 02 Carrossel – X – sem logo.png'), '2027-03-02 Carrossel – X – 02 – sem logo.png');
  assert.equal(redate('03 - 02 - 2027-03-02 Carrossel – X.png', '2027-03-09'), '2027-03-09 Carrossel – X – 02.png');
  assert.equal(redate('14_postado 2026-12-18 Estático – Aviso – com assinatura.png'), '2026-12-18_postado Estático – Aviso – com assinatura.png');
});

test('nome ocupado: a peça inteira fica como está', () => {
  const r = orderPlan([
    piece(['02 Estático – A.png'], { number: 2, theme: 'A', date: '2027-03-01' }),
    piece(['01 Estático – B.png'], { number: 1, theme: 'B', date: '2027-03-02' }),
  ], { all: true, exists: (f) => path.basename(f) === '2027-03-01 Estático – A.png' });
  assert.deepEqual(names(r), [['01 Estático – B.png', '2027-03-02 Estático – B.png']]);
  assert.equal(r.skipped.length, 1);
});

// ---------- na pasta, com banco ----------

const MES = '2027-03';
function setup(files: string[]) {
  const root = mkdtempSync(path.join(tmpdir(), 'office-ordem-'));
  const id = path.basename(root);
  const dir = path.join(root, 'CLIENTES', 'MARIA', 'REDES SOCIAIS', `${MES} Março – Maria`);
  mkdirSync(path.join(dir, 'POSTADOS'), { recursive: true });
  for (const f of files) writeFileSync(path.join(dir, f), f);
  insert('offices', { id, name: 'Teste', rootPath: root, driveRoot: root, inviteCode: id, theme: {}, createdAt: '2026-01-01' } as never);
  insert('clients', { id: `c-${id}`, officeId: id, name: 'Maria', folder: 'CLIENTES/MARIA', driveFolder: 'CLIENTES/MARIA', monthlyFee: 0, status: 'ativo', color: '#000', briefing: {} } as never);
  const office = one<Office>('SELECT * FROM offices WHERE id = ?', id)!;
  const client = one<Client>('SELECT * FROM clients WHERE id = ?', `c-${id}`)!;
  const ls = () => readdirSync(dir).filter((f) => f !== 'POSTADOS').sort();
  const posts = () => all<ContentPost>('SELECT * FROM content_posts WHERE client_id = ? ORDER BY date', client.id);
  return { office, client, ls, posts, at: (f: string) => path.join(dir, f) };
}

test('o dia no nome: sugestão vira dia marcado no botão, versão anda junto, dia trocado em outra tela se acerta', () => {
  const r = orderPlan([
    piece(['01 - 01 Carrossel – A.png', '01 - 02 Carrossel – A.png'], { number: 1, format: 'carrossel', theme: 'A', date: '2027-03-02' }),
    piece(['01 Carrossel – A – so foto.png'], { number: 1, format: 'carrossel', theme: 'A – so foto', date: '2027-03-09' }),
    piece(['2027-03-01 Estático – B.png'], { theme: 'B', date: '2027-03-04', chosen: true, fixed: true }),
    piece(['03 Estático – C.png'], { number: 3, theme: 'C' }),
  ], { all: true, exists: none });
  assert.deepEqual(names(r), [
    ['01 - 01 Carrossel – A.png', '2027-03-02 Carrossel – A – 01.png'], ['01 - 02 Carrossel – A.png', '2027-03-02 Carrossel – A – 02.png'],
    ['01 Carrossel – A – so foto.png', '2027-03-02 Carrossel – A – so foto.png'],
    ['2027-03-01 Estático – B.png', '2027-03-04 Estático – B.png'],
  ]);
  assert.deepEqual(r.fix.map((p) => [p.theme, p.date]), [['A', '2027-03-02']], 'só a sugestão precisa ser marcada');
  assert.equal(r.undated, 1);
  // sem o botão: a sugestão dos outros não entra no nome
  const f = orderPlan([
    piece(['01 Estático – A.png'], { number: 1, theme: 'A', date: '2027-03-09', chosen: true, fixed: true }),
    piece(['02 Estático – B.png'], { number: 2, theme: 'B', date: '2027-03-04' }),
  ], { all: false, moved: [`${d}/01 Estático – A.png`], exists: none });
  assert.deepEqual(names(f), [['01 Estático – A.png', '2027-03-09 Estático – A.png']]);
});

test('arrastar no calendário: troca os dias, renomeia e o desfazer devolve nomes e datas', async () => {
  const s = setup(['01 Estático – A.png', '02 Estático – B.png', '03 Estático – C.png']);
  for (const [f, date] of [['01 Estático – A.png', '2027-03-01'], ['02 Estático – B.png', '2027-03-03'], ['03 Estático – C.png', '2027-03-05']])
    await movePieces(s.office, s.client, MES, null, [{ files: [s.at(f)], date, format: 'estatico', theme: f.slice(14, 15) }], 'user:1');
  const before = ['2027-03-01 Estático – A.png', '2027-03-03 Estático – B.png', '2027-03-05 Estático – C.png'];
  assert.deepEqual(s.ls(), before, 'o dia escolhido entra no nome');
  const r = await movePieces(s.office, s.client, MES, null, [
    { files: [s.at(before[0])], date: '2027-03-05', format: 'estatico', theme: 'A' },
    { files: [s.at(before[2])], date: '2027-03-01', format: 'estatico', theme: 'C' },
  ], 'user:1');
  assert.ok(typeof r !== 'string' && !r.nameError);
  const after = ['2027-03-01 Estático – C.png', '2027-03-03 Estático – B.png', '2027-03-05 Estático – A.png'];
  assert.deepEqual(s.ls(), after);
  assert.deepEqual(s.posts().map((p) => [p.theme, path.basename(p.files[0])]), [['C', after[0]], ['B', after[1]], ['A', after[2]]]);
  assert.deepEqual(undoRenames(s.office.id, r.id!), { undone: 2 });
  assert.deepEqual(s.ls(), before);
  assert.deepEqual(s.posts().map((p) => [p.theme, p.date]), [['A', '2027-03-01'], ['B', '2027-03-03'], ['C', '2027-03-05']]);
});

test('dia mudado pelo Calendário do Office: o nome na pasta acompanha', async () => {
  const s = setup(['01 Estático – A.png', '02 Estático – B.png']);
  await movePieces(s.office, s.client, MES, null, [{ files: [s.at('01 Estático – A.png')], date: '2027-03-01', format: 'estatico', theme: 'A' }, { files: [s.at('02 Estático – B.png')], date: '2027-03-02', format: 'estatico', theme: 'B' }], 'user:1');
  const a = s.posts()[0];
  const out = await followSave(s.office, s.client, [{ id: a.id, date: '2027-03-10' }], 'user:1', () => { update('content_posts', a.id, { date: '2027-03-10' }); return 'ok'; });
  assert.equal(out, 'ok');
  assert.deepEqual(s.ls(), ['2027-03-02 Estático – B.png', '2027-03-10 Estático – A.png']);
  await assert.rejects(followSave(s.office, s.client, [{ id: a.id, date: '2027-03-11' }], 'user:1', () => { throw new Error('recusado'); }), /recusado/);
});

test('dois arrastes seguidos: o segundo espera o primeiro terminar de renomear', async () => {
  const s = setup(['01 Estático – A.png', '02 Estático – B.png', '03 Estático – C.png']);
  const go = (f: string, date: string) => movePieces(s.office, s.client, MES, null, [{ files: [s.at(f)], date, format: 'estatico', theme: 'x' }], 'user:1');
  const rs = await Promise.all([go('02 Estático – B.png', '2027-03-20'), go('03 Estático – C.png', '2027-03-02')]);
  assert.ok(rs.every((r) => typeof r !== 'string' && !r.nameError), JSON.stringify(rs));
  assert.equal(s.ls().length, 3);
});

test('Organizar nomes: prévia não muda nada; aplica, guarda no calendário a data que saiu do nome e desfaz', async () => {
  const files = ['04 2027-03-20 Carrossel – Natal – 01.png', '04 2027-03-20 Carrossel – Natal – 02.png', '05 2027-03-08 Estático – Bolo.png', 'IMG_1.jpg'];
  const s = setup(files);
  const pv = await organizeNames(s.office, s.client, MES, null, 'user:1', true);
  assert.ok(typeof pv !== 'string');
  assert.equal(pv.renamed.length, 3);
  assert.deepEqual(s.ls(), [...files].sort());
  assert.equal(s.posts().length, 0);
  const r = await organizeNames(s.office, s.client, MES, null, 'user:1', false);
  assert.ok(typeof r !== 'string');
  assert.deepEqual(s.ls(), ['2027-03-08 Estático – Bolo.png', '2027-03-20 Carrossel – Natal – 01.png', '2027-03-20 Carrossel – Natal – 02.png', 'IMG_1.jpg']);
  const again = await organizeNames(s.office, s.client, MES, null, 'user:1', true);
  assert.ok(typeof again !== 'string' && !again.renamed.length && !again.dated, 'organizar de novo não muda nada');
  assert.deepEqual(s.posts().map((p) => [p.date, p.files.length]), [['2027-03-08', 1], ['2027-03-20', 2]]);
  undoRenames(s.office.id, r.id!);
  assert.deepEqual(s.ls(), [...files].sort());
  assert.equal(s.posts().length, 0, 'os posts que a ação criou saem');
});

test('"+" no post: a peça entra no fim do carrossel, o post dela sai do calendário e o desfazer devolve os dois', async () => {
  const s = setup(['02 - 01 Carrossel – Torta.png', '02 - 02 Carrossel – Torta.png', '03 Estático – Fatia.png', '04 Estático – Vela.png']);
  await movePieces(s.office, s.client, MES, null, [{ files: [s.at('02 - 01 Carrossel – Torta.png'), s.at('02 - 02 Carrossel – Torta.png')], date: '2027-03-02', format: 'carrossel', theme: 'Torta' }], 'user:1');
  await movePieces(s.office, s.client, MES, null, [{ files: [s.at('03 Estático – Fatia.png')], date: '2027-03-04', format: 'estatico', theme: 'Fatia' }], 'user:1');
  const r = await joinCarousel(s.office, s.client, MES, null, [s.at('2027-03-02 Carrossel – Torta – 01.png'), s.at('2027-03-02 Carrossel – Torta – 02.png'), s.at('2027-03-04 Estático – Fatia.png')], 'Torta', true, 'user:1');
  assert.ok(typeof r !== 'string', String(r));
  assert.deepEqual(s.ls(), ['04 Estático – Vela.png', ...[1, 2, 3].map((n) => `2027-03-02 Carrossel – Torta – 0${n}.png`)]);
  const live = s.posts().filter((p) => p.status !== 'cancelado');
  assert.deepEqual(live.map((p) => [p.theme, p.date, p.files.map((f) => path.basename(f)).length]), [['Torta', '2027-03-02', 3]]);
  undoRenames(s.office.id, r.id!);
  assert.ok(existsSync(s.at('2027-03-04 Estático – Fatia.png')));
  assert.deepEqual(s.posts().map((p) => [p.theme, p.status, p.files.length]), [['Torta', 'drive', 2], ['Fatia', 'drive', 1]]);

  // estático sozinho vira carrossel com o dia dele
  const one2 = await joinCarousel(s.office, s.client, MES, null, [s.at('2027-03-04 Estático – Fatia.png'), s.at('04 Estático – Vela.png')], 'Fatia', true, 'user:1');
  assert.ok(typeof one2 !== 'string', String(one2));
  assert.deepEqual(s.ls().slice(2), ['2027-03-04 Carrossel – Fatia – 01.png', '2027-03-04 Carrossel – Fatia – 02.png']);
});

test('peça entregue pela Mesa: mudar o dia mexe no post dela, sem criar outro nem trocar os arquivos de trabalho', async () => {
  const s = setup(['01 Estático – A.png', '02 Estático – B.png']);
  insert('content_posts', { id: `m-${s.office.id}`, officeId: s.office.id, clientId: s.client.id, demandId: null, date: '2027-03-02', format: 'estatico', theme: 'A', caption: 'oi', notes: '', number: 1, status: 'drive', tunning: 'feito', files: ['X:/trabalho/a.png'], workDir: null, finals: [], deliveries: [{ from: 'X:/trabalho/a.png', to: s.at('01 Estático – A.png') }], updatedAt: '2026-01-01', updatedBy: null } as never);
  const r = await movePieces(s.office, s.client, MES, null, [
    { files: [s.at('01 Estático – A.png')], date: '2027-03-30', format: 'estatico', theme: 'A' },
    { files: [s.at('02 Estático – B.png')], date: '2027-03-02', format: 'estatico', theme: 'B' },
  ], 'user:1');
  assert.ok(typeof r !== 'string');
  assert.deepEqual(s.ls(), ['2027-03-02 Estático – B.png', '2027-03-30 Estático – A.png']);
  const a = s.posts().find((p) => p.theme === 'A')!;
  assert.equal(s.posts().length, 2);
  assert.deepEqual([a.date, a.files[0], path.basename(a.deliveries[0].to)], ['2027-03-30', 'X:/trabalho/a.png', '2027-03-30 Estático – A.png']);
  assert.ok(db);
});
