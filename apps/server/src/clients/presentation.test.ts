import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandOf, presentedPosts, renderPresentation } from './presentation.ts';
import { safeSvg } from './presentationLoad.ts';
import type { DriveFile } from '../feed/core.ts';

const f = (name: string, month = '2027-01'): DriveFile => ({ path: `H:\\REDES SOCIAIS\\2027-01 Janeiro\\${name}`, month, kind: 'raiz' });
const files = [
  f('02 2027-01-06 - 02 Carrossel – Consulta em casa – o que muda.png'), f('02 2027-01-06 - 01 Carrossel – Consulta em casa – o que muda.png'),
  f('2027-01-04 Carrossel – Leishmaniose – 01.png'), f('2027-01-04 Carrossel – Leishmaniose – 03.png'),
  f('2027-01-08 Reels – Calor.mp4'), f('2027-01-08 Reels – Calor – capa.png'),
  f('STORIES\\Story 01 – Bom dia.png'), f('2026-12-20 Estático – Natal.png', '2026-12'),
];
const row = (file: DriveFile, x: object) => ({ id: 'a', files: [file.path], date: '2027-01-04', theme: 't', caption: '', status: 'conferencia' as const, ...x });

test('apresentação: dia, ordem e lâminas vêm do nome do arquivo; outro mês não entra', () => {
  const p = presentedPosts(files, [], '2027-01');
  assert.deepEqual(p.map((x) => [x.date, x.format, x.files.length]), [['2027-01-04', 'carrossel', 2], ['2027-01-06', 'carrossel', 2], ['2027-01-08', 'reels', 1], [null, 'story', 1]]);
  assert.match(p[1].files[0], /- 01 Carrossel/);
  assert.ok(p[2].cover!.endsWith('capa.png'));
  assert.ok(p[0].warnings.some((w) => w.includes('falta a lâmina 2')));
});

test('apresentação: o cliente só recebe o aprovado; o rascunho mostra tudo com o que falta', () => {
  const p = presentedPosts(files, [row(files[2], { status: 'aprovado', caption: '<b>Olá</b>' })], '2027-01');
  const o = { month: '2027-01', brand: brandOf('Cliente', null), posts: p, url: (x: string) => x, original: (x: string) => x, draft: false };
  const html = renderPresentation(o);
  assert.ok(html.includes('Leishmaniose') && !html.includes('Consulta em casa') && !html.includes('Só a equipe vê'));
  assert.ok(html.includes('&lt;b&gt;Olá&lt;/b&gt;') && !html.includes('<b>Olá'));
  const draft = renderPresentation({ ...o, draft: true });
  assert.ok(html.includes('margin-right:185px') && !draft.includes('margin-right:185px')); // espaço do selo da Netlify
  assert.ok(draft.includes('Consulta em casa') && draft.includes('falta a aprovação interna'));
});

test('apresentação: a data trocada no calendário vale mais que a do nome; cancelado não conta', () => {
  assert.equal(presentedPosts(files, [row(files[2], { date: '2027-01-11' })], '2027-01').find((x) => x.theme === 'Leishmaniose')!.date, '2027-01-11');
  assert.equal(presentedPosts(files, [row(files[2], { date: '2027-01-11', status: 'cancelado' })], '2027-01')[0].date, '2027-01-04');
});

test('apresentação: arrastar para um dia (drive sem entrega) não é aprovação; o clique em Aprovar é', () => {
  const ok = (x: object) => presentedPosts(files, [row(files[2], x)], '2027-01').find((p) => p.theme === 'Leishmaniose')!.approved;
  assert.equal(ok({ status: 'drive' }), false);
  assert.equal(ok({ status: 'drive', approvedAt: '2026-12-23' }), true);
  assert.equal(ok({ status: 'drive', deliveries: [{ to: 'x' }] }), true);
});

test('apresentação: cada post tem o botão de baixar com os originais, na ordem, e o id não depende da data', () => {
  const rows = [row(files[2], { status: 'aprovado' })];
  const p = presentedPosts(files, rows, '2027-01');
  assert.equal(p[2].originals.length, 2); // reels: vídeo e capa
  assert.equal(p[0].id, presentedPosts(files, [{ ...rows[0], date: '2027-01-20' }], '2027-01').find((x) => x.theme === 'Leishmaniose')!.id);
  const html = renderPresentation({ month: '2027-01', brand: brandOf('C', null), posts: p, url: (x) => x, original: (x) => `orig/${x.length}`, draft: true });
  assert.equal(html.match(/class="dl"/g)!.length, 4);
  assert.ok(html.includes('2027-01-04 Carrossel Leishmaniose 01.png'));
});

test('marca: cor inválida cai no neutro e SVG com script não entra', () => {
  assert.equal(brandOf('x', { cores: { escuro: 'red;}body{' } }).colors.dark, '#1f2328');
  assert.equal(safeSvg('<svg onload="x()"></svg>'), undefined);
  assert.ok(safeSvg('<svg viewBox="0 0 1 1"></svg>'));
});
