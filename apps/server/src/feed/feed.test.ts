import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeedName } from './names.ts';
import { type DriveFile, type FeedPost, type FeedSnapshot, SAME_IMAGE, calendarText, clientReport, correlation, groupFiles, hamming, videoFrame, squadReport, themeDateConflict, whatsappText } from './core.ts';
import { addDays, easter, firstFreeWorkday, holidayOf, workdays, workdaysSince } from './workdays.ts';
import { altDate, brDay, cleanHandle, markPinned, oldestOf, shortcodeDate, toFeedPost } from './instagram.ts';

const ctx = { year: 2026, month: 12 };
const pick = (f: string) => { const p = parseFeedName(f, ctx); return p && [p.number, p.date, p.format, p.slide, p.variant, p.cover, p.posted, p.theme]; };

// ---------- parser de nomes ----------

test('nomes: padrão de 18/12/2026 (dia na frente, sem número, lâmina no fim)', () => {
  assert.deepEqual(pick('2026-12-18 Carrossel – Férias – 02.png'), [null, '2026-12-18', 'carrossel', '2', null, false, false, 'Férias']);
  assert.deepEqual(pick('2026-12-18_postado Estático – Aviso.png'), [null, '2026-12-18', 'estatico', null, null, false, true, 'Aviso']);
  assert.deepEqual(pick('2026-12-21 Reels – Conta – capa.png'), [null, '2026-12-21', 'reels', null, null, true, false, 'Conta']);
  assert.deepEqual(pick('2026-12-18 - 02 Carrossel – Férias.png'), [null, '2026-12-18', 'carrossel', '2', null, false, false, 'Férias']);
  assert.deepEqual(pick('Carrossel – Férias – 02.png'), [null, null, 'carrossel', '2', null, false, false, 'Férias']);
});

test('nomes: padrão de 17/12/2026 (ordem, dia e lâmina)', () => {
  assert.deepEqual(pick('03 2026-12-18 - 02 Carrossel – Férias.png'), [3, '2026-12-18', 'carrossel', '2', null, false, false, 'Férias']);
  assert.deepEqual(pick('04 2026-12-21 Estático – 13 salário.png'), [4, '2026-12-21', 'estatico', null, null, false, false, '13 salário']);
  assert.deepEqual(pick('05_postado 2026-12-22 - 01 Carrossel – Tema.png'), [5, '2026-12-22', 'carrossel', '1', null, false, true, 'Tema']);
  assert.deepEqual(pick('06 2026-12-23 Reels – Bastidor – capa.jpg'), [6, '2026-12-23', 'reels', null, null, true, false, 'Bastidor']);
});

test('nomes: padrão de 12/12/2026 (ordem primeiro, sem data) e postado', () => {
  assert.deepEqual(pick('03 - 02 Carrossel – Férias.png'), [3, null, 'carrossel', '2', null, false, false, 'Férias']);
  assert.deepEqual(pick('04 Estático – Influenciador.png'), [4, null, 'estatico', null, null, false, false, 'Influenciador']);
  assert.deepEqual(pick('05_postado - 01 Carrossel – Tema bom.png'), [5, null, 'carrossel', '1', null, false, true, 'Tema bom']);
  assert.deepEqual(pick('02 Reels – Porto Resort - Lista 2027 – capa.png'), [2, null, 'reels', null, null, true, false, 'Porto Resort – Lista 2027']);
  assert.deepEqual(pick('02 Reels – Porto Resort - Lista 2027.mp4'), [2, null, 'reels', null, null, false, false, 'Porto Resort – Lista 2027']);
});

test('nomes antigos com data, todos os jeitos que existem no Drive', () => {
  assert.deepEqual(pick('2026-12-15 Carrossel – Tema – 01.png'), [null, '2026-12-15', 'carrossel', '1', null, false, false, 'Tema']);
  assert.deepEqual(pick('01 - 02 - 2026-12-12 Carrossel – Porto Resort 3 vem aí.jpg'), [1, '2026-12-12', 'carrossel', '2', null, false, false, 'Porto Resort 3 vem aí']);
  assert.deepEqual(pick('01 - 05 2026-12-04 Carrossel – FIXADO 1 · Prazer, Adriano v2.png'), [1, '2026-12-04', 'carrossel', '5', 'v2', false, false, 'FIXADO 1 · Prazer, Adriano']);
  assert.deepEqual(pick('10 – 2026-12-06 Carrossel – Por que fazer um planejamento – 03.png'), [10, '2026-12-06', 'carrossel', '3', null, false, false, 'Por que fazer um planejamento']);
  assert.deepEqual(pick('12 2026-12-14 Estático – Bolo branco cortado – com assinatura.png'), [12, '2026-12-14', 'estatico', null, 'com assinatura', false, false, 'Bolo branco cortado']);
  assert.deepEqual(pick('04 2026-11-27 Carrossel – Bolo de morango cortado – 01 – sem logo.jpg'), [4, '2026-11-27', 'carrossel', '1', 'sem logo', false, false, 'Bolo de morango cortado']);
  assert.deepEqual(pick('07 2026-12-02 Carrossel – Bastidor – opção DSC01679 – com assinatura.png'), [7, '2026-12-02', 'carrossel', 'opção DSC01679', 'com assinatura', false, false, 'Bastidor']);
  assert.deepEqual(pick('07 2026-12-17 Estático – Duas advogadas – Versão 1 cinza.png'), [7, '2026-12-17', 'estatico', null, 'Versão 1 cinza', false, false, 'Duas advogadas']);
  assert.deepEqual(pick('16 2026-12-23 Stop motion – Feliz Natal, bolo branco cortado.mp4'), [16, '2026-12-23', 'stopmotion', null, null, false, false, 'Feliz Natal, bolo branco cortado']);
  assert.deepEqual(pick('NN_postado sem nada.png'), null);
});

test('nomes de vídeo e carrossel sem número', () => {
  assert.deepEqual(pick('Reels – 01-12 DEZEMBRO CHEGOU - CAPA.jpg'), [null, '2026-12-01', 'reels', null, null, true, false, 'DEZEMBRO CHEGOU']);
  assert.deepEqual(pick('Reels – 01-12 DEZEMBRO CHEGOU - FINAL.mp4'), [null, '2026-12-01', 'reels', null, null, false, false, 'DEZEMBRO CHEGOU']);
  assert.deepEqual(pick('Reels 01 – capa – Você vai continuar pagando aluguel.png'), [1, null, 'reels', null, null, true, false, 'Você vai continuar pagando aluguel']);
  assert.deepEqual(pick('Reels 01 – Você vai continuar pagando aluguel.mp4'), [1, null, 'reels', null, null, false, false, 'Você vai continuar pagando aluguel']);
  assert.deepEqual(pick('2026-12-10 Reels – Qual voce escolhe.mp4'), [null, '2026-12-10', 'reels', null, null, false, false, 'Qual voce escolhe']);
  assert.deepEqual(pick('09.12 - PORTO RESORT - VOCE SABIA - FERNANDA.mp4'), [null, '2026-12-09', 'reels', null, null, false, false, 'PORTO RESORT – VOCE SABIA – FERNANDA']);
  assert.deepEqual(pick('Carrossel – Cardápio de Natal 03 guirlanda natalina.png'), [null, null, 'carrossel', '3', null, false, false, 'Cardápio de Natal']);
  assert.equal(parseFeedName('Story 05 – Sai uma fatia.png', ctx)?.format, 'story');
  // DD-MM de janeiro numa pasta de dezembro é do ano seguinte
  assert.equal(parseFeedName('Reels – 05-01 ANO NOVO - FINAL.mp4', ctx)?.date, '2027-01-05');
});

// ---------- agrupamento ----------

const f = (p: string, kind: DriveFile['kind'] = 'raiz', month = '2026-12'): DriveFile => ({ path: `X/${p}`, month, kind });

test('carrossel: lâminas e versões viram um post; capa e vídeo do reels também; lâmina faltando aparece', () => {
  const pieces = groupFiles([
    f('04 2026-11-27 Carrossel – Bolo de morango – 01 – com assinatura.png'), f('04 2026-11-27 Carrossel – Bolo de morango – 01 – sem logo.jpg'),
    f('04 2026-11-27 Carrossel – Bolo de morango – 03 – com assinatura.png'), f('04 2026-11-27 Carrossel – Bolo de morango – 05 – sem logo.jpg'),
    f('Reels – 03-12 QUAL IPHONE - CAPA.jpg'), f('Reels – 03-12 QUAL IPHONE - FINAL.mp4'),
    f('04 - 01 - 2026-12-19 Carrossel – Porto Resort 3 premium.jpg'),
    f('Carrossel – Cardápio de Natal 01 capa.png'), f('Carrossel – Cardápio de Natal 02 guirlanda.png'),
    f('MOSAICO – 18-11 a 18-12.jpg'), f('LEGENDAS – Dezembro.pdf'), f('Story 01 – Recheio.png'),
  ]);
  assert.equal(pieces.length, 4);
  const bolo = pieces.find((p) => p.theme === 'Bolo de morango')!;
  assert.equal(bolo.files.length, 4);
  assert.deepEqual(bolo.missing, [2, 4]);
  assert.deepEqual(bolo.probe.map((x) => path.basename(x)), ['04 2026-11-27 Carrossel – Bolo de morango – 01 – com assinatura.png', '04 2026-11-27 Carrossel – Bolo de morango – 01 – sem logo.jpg']);
  const reel = pieces.find((p) => p.theme === 'QUAL IPHONE')!;
  assert.equal(reel.format, 'reels');
  assert.equal(reel.files.length, 2);
  assert.match(reel.probe[0], /CAPA\.jpg$/);
  assert.equal(pieces.find((p) => p.theme === 'Porto Resort 3 premium')!.slides, 1);
  assert.deepEqual(pieces.find((p) => p.theme === 'Porto Resort 3 premium')!.missing, [2]);
  assert.deepEqual(pieces.find((p) => p.theme === 'Cardápio de Natal')!.missing, []);
});

// ---------- dias úteis ----------

test('dias úteis: segunda a sexta, feriado conta mas fica marcado', () => {
  assert.equal(easter(2026), '2026-04-05');
  assert.equal(holidayOf('2026-02-16'), 'Carnaval');
  assert.equal(holidayOf('2026-06-04'), 'Corpus Christi');
  assert.equal(holidayOf('2026-12-25'), 'Natal');
  assert.equal(holidayOf('2026-12-24'), null);
  const d = workdays('2026-12-14', '2027-01-08');
  assert.equal(d.length, 20);
  assert.ok(d.includes('2026-12-25') && d.includes('2027-01-01'));
  assert.ok(!d.includes('2026-12-19') && !d.includes('2027-01-02'));
  assert.equal(workdaysSince('2026-12-04', '2026-12-14'), 6);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

// ---------- Instagram ----------

test('instagram: data do alt (inglês e português), data aproximada pelo código, tipo e fixado pelos ícones', () => {
  assert.equal(altDate('Photo by Elaine on December 11, 2026. May be an image of text'), '2026-12-11');
  assert.equal(altDate('Foto de Elaine em 3 de dezembro de 2026.'), '2026-12-03');
  // código montado a partir de um id com data conhecida
  const ms = Date.UTC(2026, 11, 9, 15, 0);
  let id = (BigInt(ms) - 1314220021721n) << 23n, code = '';
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  while (id) { code = A[Number(id % 64n)] + code; id /= 64n; }
  assert.equal(shortcodeDate(code), brDay(ms));
  assert.equal(brDay(Date.UTC(2026, 11, 10, 2, 0)), '2026-12-09'); // 23h em Brasília ainda é dia 9
  const reel = toFeedPost({ href: `/elaine/reel/${code}/`, alt: '', src: 'x', labels: ['Clipe'] })!;
  assert.equal(reel.format, 'reels');
  assert.equal(reel.approx, true);
  const pin = toFeedPost({ href: '/p/ABCdef123/', alt: 'Photo by X on December 4, 2026.', src: 'x', labels: ['Pinned post icon', 'Carousel'] })!;
  assert.deepEqual([pin.format, pin.pinned, pin.date, pin.approx], ['carrossel', true, '2026-12-04', false]);
  assert.equal(cleanHandle('@_webtechh.'), '_webtechh');
  assert.equal(cleanHandle('https://www.instagram.com/catundana/'), 'catundana');
  assert.equal(cleanHandle('não é arroba'), null);
});

test('tema × data: "Feliz Ano Novo" em 18/12 não combina', () => {
  assert.equal(themeDateConflict('Feliz Ano Novo', '2026-12-18'), 'Ano Novo');
  assert.equal(themeDateConflict('Mensagem de Ano Novo', '2026-12-31'), null);
  assert.equal(themeDateConflict('Feliz Natal, bolo branco', '2026-12-23'), null);
  assert.equal(hamming('ffff000000000000', 'fffe000000000001'), 2);
});

// ---------- cruzamento Drive × feed: caso real de 14/12/2026, squad Giovana & Múcio ----------
// Os arquivos são os nomes reais das pastas de dezembro (e janeiro da Dra. Daniella) em 14/12/2026. O feed é uma
// reconstrução: a impressão de cada post é a da peça que foi ao ar (o teste não depende de imagem nem de rede).

const here = path.dirname(fileURLToPath(import.meta.url));
const drive: Record<string, { files: DriveFile[] }> = JSON.parse(readFileSync(path.join(here, 'fixtures', 'drive-2026-12-14.json'), 'utf8'));
const fake = (theme: string) => createHash('sha1').update(theme).digest('hex').slice(0, 16);
/** Posts do feed: [tema da peça (ou null = fora do Drive), dia, formato, fixado]. */
const FEED: Record<string, [string | null, string, FeedPost['format'], boolean?][]> = {
  'Bolo de Mãe': [
    ['Colherada no bolo de morango', '2026-11-23', 'estatico'], ['Calda no pudim', '2026-11-26', 'reels'], ['Fatia do bolo branco com chocolate', '2026-11-30', 'estatico'],
    ['Bolo branco', '2026-12-01', 'reels'], ['Bastidor', '2026-12-02', 'carrossel'], ['Bolo de ganache', '2026-12-04', 'carrossel'],
    ['Vitrine de Natal', '2026-12-07', 'estatico'], ['Pudim', '2026-12-09', 'carrossel'], ['Fatia do bolo de morango com as camadas à mostra', '2026-12-11', 'estatico'],
    // Reels que foi ao ar antes da data do arquivo (POSTADO dizia 15/12)
    ['So garfadas', '2026-12-12', 'reels'],
  ],
  'Web Tech': [
    ['DEZEMBRO CHEGOU', '2026-12-01', 'reels'], ['QUAL IPHONE COMBINA COM VOCÊ', '2026-12-03', 'reels'], ['SE EU TIVESSE 3 MIL', '2026-12-04', 'reels'],
    ['Algumas conquistas cabem na palma da mão', '2026-12-05', 'estatico'], ['ASMR UNBOXING', '2026-12-09', 'reels'],
    [null, '2026-12-11', 'reels'], ['Seu iPhone novo com garantia de 6 meses', '2026-12-12', 'estatico'], ['SEU 13 PODE VIRAR UM IPHONE', '2026-12-14', 'reels'],
  ],
  'Dra. Daniella': [
    ['Carência e tempo de contribuição', '2026-12-01', 'carrossel'], ['Quem tem direito ao BPC', '2026-12-03', 'carrossel'], ['Quem é a Daniella', '2026-12-05', 'carrossel'],
    ['Aposentadoria o que muda em 2027', '2026-12-08', 'carrossel'], ['Perícia do INSS os documentos', '2026-12-10', 'carrossel'], ['4 coisas que você resolve no Meu INSS', '2026-12-11', 'carrossel'],
  ],
  'Dra. Ana Catunda': [
    ['Dia da Advogada Criminalista', '2026-12-02', 'estatico'], ['Apagar o nome de uma mulher', '2026-12-07', 'carrossel'], ['Ser acusado não é ser culpado', '2026-12-09', 'estatico'],
    ['Fui acusado, posso responder em liberdade', '2026-12-14', 'carrossel'],
  ],
  Adriano: [
    ['FIXADO 1 · Prazer, Adriano. Eu te dou direção até a chave', '2026-12-04', 'carrossel', true], ['FIXADO 2 · Do primeiro contato à chave na mão', '2026-12-04', 'carrossel', true],
    ['FIXADO 3 · As 5 perguntas que todo mundo me faz', '2026-12-04', 'carrossel', true], ['Por onde começar a comprar o seu primeiro apartamento', '2026-12-07', 'carrossel'],
    ['Comigo você compra sabendo de tudo', '2026-12-09', 'estatico'], ['Você vai continuar pagando aluguel em 2027', '2026-12-11', 'reels'],
  ],
  'Elaine Lima': [
    ['Por que escolhi o Direito Criminal', '2026-12-02', 'estatico'], ['Medidas cautelares', '2026-12-04', 'carrossel'], ['Aposentadoria em 2027', '2026-12-07', 'carrossel'],
    ['Sem promessa de resultado', '2026-12-09', 'estatico'], ['Bebeu e dirigiu', '2026-12-11', 'carrossel'], ['13º salário 2ª parcela', '2026-12-14', 'carrossel'],
  ],
  'Fernanda Miranda': [[null, '2026-12-09', 'reels']],
};

function snapshot(name: string): FeedSnapshot {
  const posts: FeedPost[] = FEED[name].map(([theme, date, format, pinned], i) => ({
    code: `C${name.length}x${i}`, url: '', format, date, approx: format === 'reels', pinned: !!pinned, thumb: null, alt: '', hash: theme ? fake(theme) : 'f0f0f0f0f0f0f0f0',
  }));
  return { handle: name, readAt: '2026-12-14T12:00:00Z', posts, oldest: '2026-11-23', error: null };
}
function report(name: string) {
  const files = drive[name].files;
  const pieces = groupFiles(files);
  const hashes: Record<string, string> = {};
  for (const p of pieces) for (const file of p.probe) hashes[file] = fake(p.theme);
  return clientReport({ id: name, name, handle: name, files, scanAlerts: [], feed: snapshot(name), hashes }, { from: '2026-12-01', to: '2027-01-08' }, '2026-12-14');
}
const kinds = (r: ReturnType<typeof report>, k: string) => r.alerts.filter((a) => a.kind === k).map((a) => a.text);
const state = (r: ReturnType<typeof report>, theme: string) => r.pieces.filter((p) => p.piece.theme === theme).map((p) => p.state);

test('14/12/2026 · Bolo de Mãe: Reels em POSTADO que nunca saiu é estoque; o que saiu antes da data do arquivo conta como publicado', () => {
  const r = report('Bolo de Mãe');
  assert.deepEqual(state(r, 'So garfadas'), ['publicado']);
  assert.deepEqual(state(r, 'Bolo de morango'), ['estoque']);
  assert.ok(kinds(r, 'postado-sem-feed').some((t) => t.includes('Bolo de morango')));
  assert.deepEqual(state(r, 'Qual voce escolhe'), ['estoque']);
  assert.deepEqual(state(r, 'Bolo branco cortado com a fatia de chocolate na frente'), ['estoque']);
  assert.deepEqual(state(r, 'Cardápio de Natal'), ['estoque']);
  // o que está no feed ocupa o dia em que saiu, não o da pasta
  assert.ok(r.cells['2026-12-12'].some((c) => c.theme === 'So garfadas'));
  assert.ok(!r.cells['2026-12-15']?.some((c) => c.state === 'publicado'));
  assert.equal(r.summary.postedTotal, 7);
});

test('14/12/2026 · Web Tech: Reels feito fora da agência aparece como "no feed e não está no Drive"', () => {
  const r = report('Web Tech');
  assert.equal(kinds(r, 'feed-fora-do-drive').length, 1);
  assert.deepEqual(r.summary.postedInMonth, { E: 2, C: 0, R: 6 });
  assert.equal(r.summary.stockTotal, 7);
});

test('14/12/2026 · Daniella e Ana Catunda: POSTADO/Agendado que não está no feed vira estoque com alerta', () => {
  const d = report('Dra. Daniella');
  assert.deepEqual(state(d, 'Benefício negado Você pode recorrer'), ['estoque']);
  assert.ok(kinds(d, 'postado-sem-feed').some((t) => t.includes('Benefício negado')));
  // a peça com data antiga no nome (06/12) que não saiu é só estoque: a data não conta
  assert.deepEqual(state(d, 'Por que fazer um planejamento previdenciário'), ['estoque']);
  // a de POSTADO fora do feed fica só no alerta: não conta no estoque nem é sugerida de novo (16/12/2026)
  assert.equal(d.summary.stockTotal, 6);
  assert.ok(!d.pieces.find((p) => p.piece.theme.startsWith('Benefício negado'))!.suggested);
  const a = report('Dra. Ana Catunda');
  assert.equal(kinds(a, 'postado-sem-feed').length, 6);
  assert.deepEqual(state(a, 'Habeas corpus'), ['estoque']);
});

test('14/12/2026 · Adriano, Elaine e Fernanda: fixados, tema fora de época, carrossel incompleto, sem post', () => {
  const ad = report('Adriano');
  assert.equal(ad.pieces.filter((p) => p.state === 'publicado').length, 6);
  const el = report('Elaine Lima');
  assert.equal(el.summary.stockTotal, 5);
  assert.ok(kinds(el, 'tema-data').some((t) => t.includes('Feliz Ano Novo')));
  const fe = report('Fernanda Miranda');
  assert.ok(kinds(fe, 'carrossel-incompleto').some((t) => t.includes('Porto Resort 3 premium') && t.includes('só tem o card 01')));
  assert.equal(fe.summary.daysSinceLast, 3);
  assert.equal(kinds(fe, 'sem-post').length, 0);
  assert.equal(fe.summary.stockTotal, 7);
});

test('14/12/2026 · squad: dias vazios até 08/01, total que falta e texto para WhatsApp', () => {
  const names = Object.keys(FEED);
  const reps = names.map(report);
  // 20 dias úteis de 14/12 a 08/01; o estoque de cada cliente ocupa os primeiros
  // (menos a que tem no nome um dia fora disso, e fica nele: a da Dra. Daniella de 14/01, depois da meta, e a da Fernanda de sábado, 19/12)
  const later = (r: (typeof reps)[number]) => r.pieces.filter((p) => p.state === 'estoque' && p.piece.kind !== 'postado' && ['2027-01-14', '2026-12-19'].includes(p.piece.date ?? '') && (p.suggested ?? p.piece.date) === p.piece.date).length;
  assert.deepEqual(reps.filter(later).map((r) => [r.name, later(r)]), [['Dra. Daniella', 1], ['Fernanda Miranda', 1]]);
  for (const r of reps) assert.equal(r.summary.emptyDays.length, Math.max(0, 20 - (r.cells['2026-12-14']?.some((c) => c.state === 'publicado') ? 1 : 0) - r.summary.stockTotal + later(r)), r.name);
  const sq = squadReport(reps, { from: '2026-12-01', to: '2027-01-08' }, '2026-12-14');
  assert.equal(sq.missing, reps.reduce((n, r) => n + r.summary.emptyDays.length, 0));
  const text = whatsappText('Giovana & Múcio', sq);
  assert.match(text, /\*Conferência de feed · Giovana & Múcio\*/);
  assert.match(text, new RegExp(`Faltam ${sq.missing} posts para fechar a meta de 08/01`));
});

test('instagram: fixado reconhecido pela posição quando o ícone não vem (@catundana, 16/12/2026)', () => {
  const post = (code: string, date: string): FeedPost => ({ code, url: '', format: 'estatico', date, approx: false, pinned: false, thumb: null, alt: '' });
  // grade real: 3 fixados de 18/11 no começo, depois os de dezembro do mais novo para o mais velho
  const grid = markPinned([post('a', '2026-11-18'), post('b', '2026-11-18'), post('c', '2026-11-18'), post('d', '2026-12-15'), post('e', '2026-12-14'), post('f', '2026-12-08')]);
  assert.deepEqual(grid.map((p) => p.pinned), [true, true, true, false, false, false]);
  assert.equal(oldestOf(grid), '2026-12-08');
  // sem fixados, nada muda
  const plain = markPinned([post('x', '2026-12-15'), post('y', '2026-12-15'), post('z', '2026-12-10')]);
  assert.deepEqual(plain.map((p) => p.pinned), [false, false, false]);
});

test('calendário: data arrastada fica no dia escolhido; o resto preenche os dias livres', () => {
  const name = 'Elaine Lima';
  const files = drive[name].files;
  const pieces = groupFiles(files);
  const hashes: Record<string, string> = {};
  for (const p of pieces) for (const file of p.probe) hashes[file] = fake(p.theme);
  const base = clientReport({ id: name, name, handle: name, files, scanAlerts: [], feed: snapshot(name), hashes }, { from: '2026-12-01', to: '2027-01-08' }, '2026-12-14');
  const stock = base.pieces.filter((p) => p.state === 'estoque');
  assert.ok(stock.length >= 2);
  const [a, b] = stock;
  // troca: a segunda vai para o dia da primeira e a primeira vai para 22/12
  const planned: Record<string, string> = {};
  for (const f of b.piece.files) planned[f.toLowerCase()] = a.suggested!;
  for (const f of a.piece.files) planned[f.toLowerCase()] = '2026-12-22';
  const r = clientReport({ id: name, name, handle: name, files, scanAlerts: [], feed: snapshot(name), hashes, planned }, { from: '2026-12-01', to: '2027-01-08' }, '2026-12-14');
  const at = (key: string) => r.pieces.find((p) => p.piece.key === key)!.suggested;
  assert.equal(at(b.piece.key), a.suggested);
  assert.equal(at(a.piece.key), '2026-12-22');
  assert.ok(r.cells['2026-12-22'].some((c) => c.pieceKey === a.piece.key && c.planned));
  // nenhum dia recebe duas sugestões automáticas por causa da troca
  const auto = Object.values(r.cells).map((list) => list.filter((c) => c.state === 'sugerido' && !c.planned).length);
  assert.ok(auto.every((n) => n <= 1));
});

test('enquadramento: a mesma foto mais aberta no post bate; outra foto não (Bolo de Mãe, 16/12/2026)', async () => {
  const { frameMatch, FRAME_MATCH, resize } = await import('./frame.ts');
  // "foto" sintética com formas em posições fixas, 200×260
  const scene = (seed: number) => {
    const w = 200, h = 260, px = new Float32Array(w * h);
    let s = seed;
    const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < px.length; i++) px[i] = 120;
    for (let k = 0; k < 14; k++) {
      const cx = rnd() * w, cy = rnd() * h, r = 10 + rnd() * 35, v = rnd() * 255;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) px[y * w + x] = v;
    }
    return { w, h, px };
  };
  const photo = scene(7);
  // peça do Drive: recorte 3:4 mais fechado da foto; post: a foto quase inteira, quadrada, em 64 px
  const piece = resize(photo, 40, 50, 120, 160, 128, 170);
  const post = resize(photo, 0, 30, 200, 200, 64, 64);
  const other = resize(scene(99), 0, 30, 200, 200, 64, 64);
  assert.ok(frameMatch(piece, post) >= FRAME_MATCH, `mesma foto: ${frameMatch(piece, post)}`);
  assert.ok(frameMatch(piece, other) < FRAME_MATCH, `outra foto: ${frameMatch(piece, other)}`);
});

test('calendário: peça em POSTADO que o feed não mostra vira alerta, não sugestão (Bolo de Mãe, 16/12/2026)', () => {
  const name = 'Elaine Lima';
  const files = drive[name].files.map((f) => ({ ...f, kind: 'postado' as const }));
  const pieces = groupFiles(files);
  const hashes: Record<string, string> = {};
  for (const p of pieces) for (const file of p.probe) hashes[file] = fake(p.theme);
  const r = clientReport({ id: name, name, handle: name, files, scanAlerts: [], feed: snapshot(name), hashes }, { from: '2026-12-01', to: '2027-01-08' }, '2026-12-14');
  const loose = r.pieces.filter((p) => p.state === 'estoque');
  assert.ok(loose.length >= 1);
  assert.ok(loose.every((p) => !p.suggested));
  assert.ok(!Object.values(r.cells).flat().some((c) => c.state === 'sugerido'));
  assert.ok(r.alerts.some((a) => a.kind === 'postado-sem-feed'));
});

test('lâmina com título ou "slide-01" no nome: tudo do mesmo carrossel (Dr. Alex e Dra. Ednilma, 17/12/2026)', () => {
  const d = 'X:/mes';
  const files = ['Carrossel - 15-12 Fui intimado – Fui intimado - 1 - Capa.png', 'Carrossel - 15-12 Fui intimado – Fui intimado - 2 - Em que condição.png', 'Carrossel - 15-12 Fui intimado – Fui intimado - 3 - Testemunha.png',
    '2026-12-01 TERÇA - OTOPLASTIA – slide-01.png', '2026-12-01 TERÇA - OTOPLASTIA – slide-02.png'].map((f) => ({ path: `${d}/${f}`, month: '2026-12', kind: 'raiz' as const }));
  assert.deepEqual(groupFiles(files).map((p) => [p.theme, p.date, p.format, p.slides]), [['Fui intimado', '2026-12-15', 'carrossel', 3], ['TERÇA – OTOPLASTIA', '2026-12-01', 'carrossel', 2]]);
});

test('calendário para o WhatsApp: nome do arquivo e dia do nome, em ordem, carrossel pela 1ª lâmina', () => {
  const files = ['03 2026-12-21 Reels – Faz conta.mp4', '03 2026-12-21 Reels – Faz conta – capa.png', '01 2026-12-17 Estático – Natal.png',
    '02 2026-12-18 - 02 Carrossel – Férias.png', '02 2026-12-18 - 01 Carrossel – Férias.png', 'Foto solta.jpg']
    .map((f): DriveFile => ({ path: `X/${f}`, month: '2026-12', kind: 'raiz' }));
  const pieces = groupFiles(files).map((piece) => ({ piece, state: 'estoque' as const, feed: null, distance: null, suggested: null }));
  const text = calendarText('Squad A', [{ name: 'Cliente', pieces }, { name: 'Vazio', pieces: [] }], '2026-12');
  assert.equal(text, ['*Calendário de dezembro de 2026 · Squad A*', '', '*Cliente*',
    '• 17/12 qui · 01 2026-12-17 Estático – Natal.png',
    '• 18/12 sex · 02 2026-12-18 - 01 Carrossel – Férias.png (2 lâminas)',
    '• 21/12 seg · 03 2026-12-21 Reels – Faz conta.mp4',
    '• sem data · Foto solta.jpg', '', '*Vazio*', 'sem posts na pasta do mês'].join('\n'));
});

test('lâminas postadas como posts separados e reels pela capa em outro segundo (Bolo de Mãe, 18/12/2026)', () => {
  const dir = 'H:/REDES SOCIAIS/2026-12 Dezembro – Bolo de Mãe/POSTADO/';
  const vid = 'H:/REDES SOCIAIS/2026-12 Dezembro – Bolo de Mãe/VÍDEOS – Dezembro/POSTADOS/';
  const at = (p: string): DriveFile => ({ path: p, month: '2026-12', kind: 'postado' });
  const g = (n: string) => `${dir}2026-12-04 Carrossel – Bolo de ganache – ${n}`;
  const calda = `${vid}2026-11-26 Reels – Calda no pudim.mp4`, qual = `${vid}2026-12-10 Reels – Qual voce escolhe.mp4`;
  const files = [g('01 – com assinatura.png'), g('01 – sem logo.jpg'), g('03 – com assinatura.png'), g('03 – sem logo.jpg'), g('04 – com assinatura.png'), calda, qual].map(at);
  // impressão a `k` bits de distância de outra
  const near = (h: string, k: number) => (BigInt(`0x${h}`) ^ ((1n << BigInt(k)) - 1n)).toString(16).padStart(16, '0');
  const [s1, s3, s4, other, cover] = ['1111222233334444', '5555666677778888', '9999aaaabbbbcccc', 'f0f0f0f00f0f0f0f', '0123456789abcdef'];
  const hashes: Record<string, string> = {
    [g('01 – com assinatura.png')]: s1, [g('01 – sem logo.jpg')]: near(s1, 1),
    // a lâmina 03 bate pela versão sem logo (a com assinatura fica longe)
    [g('03 – com assinatura.png')]: near(s3, 13), [g('03 – sem logo.jpg')]: near(s3, 2),
    [g('04 – com assinatura.png')]: s4,
    // a capa do reels é o segundo 2 da "Calda no pudim"; a compilação "Qual você escolhe" tem o mesmo trecho no segundo 1
    [calda]: near(cover, 6), [videoFrame(calda, 0)]: near(cover, 9), [videoFrame(calda, 2)]: near(cover, 1), [videoFrame(calda, 3)]: near(cover, 5),
    [qual]: near(cover, 1), [videoFrame(qual, 0)]: near(cover, 7), [videoFrame(qual, 2)]: near(other, 32), [videoFrame(qual, 3)]: near(other, 32),
  };
  const post = (code: string, date: string, hash: string, format: FeedPost['format'] = 'estatico'): FeedPost =>
    ({ code, url: `https://www.instagram.com/p/${code}/`, format, date, approx: false, pinned: false, thumb: null, alt: '', hash });
  const feed: FeedSnapshot = { handle: 'bolo', readAt: '2026-12-18T21:00:00Z', oldest: '2026-11-01', posts: [
    post('L1', '2026-12-18', near(s1, 2)), post('L3', '2026-12-15', s3), post('L4', '2026-11-25', near(s4, 1)),
    post('R1', '2026-11-26', cover, 'reels'), post('X', '2026-12-16', other),
  ] };
  const r = clientReport({ id: 'b', name: 'Bolo de Mãe', handle: 'bolo', files, scanAlerts: [], feed, hashes }, { from: '2026-12-01', to: '2026-12-31' }, '2026-12-18');
  const cell = (d: string) => r.cells[d].find((c) => c.state === 'publicado')!;
  assert.equal(path.basename(cell('2026-12-18').file!), '2026-12-04 Carrossel – Bolo de ganache – 01 – com assinatura.png');
  assert.equal(path.basename(cell('2026-12-15').file!), '2026-12-04 Carrossel – Bolo de ganache – 03 – com assinatura.png');
  assert.equal(path.basename(cell('2026-11-25').file!), '2026-12-04 Carrossel – Bolo de ganache – 04 – com assinatura.png');
  assert.equal(cell('2026-11-26').theme, 'Calda no pudim');
  // o post sem peça continua "fora do Drive"; a compilação fica sem post
  assert.equal(cell('2026-12-16').file, null);
  assert.deepEqual(r.orphans.map((o) => o.code), ['X']);
  assert.equal(r.pieces.find((p) => p.piece.theme === 'Qual voce escolhe')!.state, 'estoque');
});

test('impressão fina desmente o par da de 64 bits: arte diferente com o mesmo desenho não é o mesmo post (Ana Catunda, 20/12/2026)', () => {
  // 24x32 em cinza: `fine(f)` desenha a imagem pela função f(x, y)
  const fine = (f: (x: number, y: number) => number) => Buffer.from(Array.from({ length: 24 * 32 }, (_, i) => Math.max(0, Math.min(255, Math.round(f(i % 24, Math.floor(i / 24))))))).toString('base64');
  const retrato = fine((x, y) => (Math.hypot(x - 12, y - 12) < 7 ? 200 : 30) + (y > 22 ? 120 : 0));
  const recomprimido = fine((x, y) => (Math.hypot(x - 12, y - 12) < 7 ? 196 : 34) + (y > 22 ? 117 : 0) + ((x * 7 + y * 3) % 5) - 2);
  const outra = fine((x, y) => (Math.hypot(x - 10, y - 15) < 9 ? 150 : 25) + (y > 25 && x > 3 && x < 20 ? 200 : 0) + x * 2);
  assert.ok(correlation(retrato, recomprimido)! >= 0.99);
  assert.ok(correlation(retrato, outra)! < SAME_IMAGE);
  assert.equal(correlation(retrato, fine(() => 40)), null);

  const dir = 'H:/REDES SOCIAIS/2026-12 Dezembro – Dra. Ana Gabriela Catunda/';
  const at = (p: string): DriveFile => ({ path: p, month: '2026-12', kind: 'raiz' });
  const criminal = `${dir}2026-12-29 Estático – Por que escolhi a advocacia criminal.png`;
  const familiar = `${dir}2026-12-08 Carrossel – Familiar preso no fim do ano – 01.png`;
  const near = (h: string, k: number) => (BigInt(`0x${h}`) ^ ((1n << BigInt(k)) - 1n)).toString(16).padStart(16, '0');
  const [hc, hf] = ['658c8e0e1217178c', '68894c0f4706170f'];
  const post = (code: string, date: string, hash: string, format: FeedPost['format']): FeedPost =>
    ({ code, url: `https://www.instagram.com/p/${code}/`, format, date, approx: false, pinned: false, thumb: `C:/thumbs/${code}.jpg`, alt: '', hash });
  // o carrossel da Franca Viola ficou a 12 bits (no limite); o "Familiar preso" foi ao ar de verdade a 9 bits
  const feed: FeedSnapshot = { handle: 'catundana', readAt: '2026-12-20T12:00:00Z', oldest: '2026-11-01', posts: [
    post('FRANCA', '2026-12-18', near(hc, 12), 'carrossel'), post('FAMILIAR', '2026-12-08', near(hf, 9), 'carrossel'),
  ] };
  const input = { id: 'c', name: 'Ana Catunda', handle: 'catundana', files: [criminal, familiar].map(at), scanAlerts: [], feed, hashes: { [criminal]: hc, [familiar]: hf } };
  const period = { from: '2026-12-01', to: '2026-12-31' };
  const state = (r: ReturnType<typeof clientReport>, f: string) => r.pieces.find((p) => p.piece.files.includes(f))!;
  // sem a impressão fina, como era: a peça que não saiu aparece postada em 18/12
  assert.equal(state(clientReport(input, period, '2026-12-20'), criminal).feed?.code, 'FRANCA');
  const fines = { [criminal]: retrato, 'C:/thumbs/FRANCA.jpg': outra, [familiar]: outra, 'C:/thumbs/FAMILIAR.jpg': fine((x, y) => (Math.hypot(x - 10, y - 15) < 9 ? 152 : 27) + (y > 25 && x > 3 && x < 20 ? 198 : 0) + x * 2) };
  const r = clientReport({ ...input, fines }, period, '2026-12-20');
  assert.equal(state(r, criminal).state, 'estoque');
  assert.equal(state(r, familiar).feed?.code, 'FAMILIAR');
  assert.deepEqual(r.orphans.map((o) => o.code), ['FRANCA']);
  // miniatura sem impressão fina (não baixou): vale a de 64 bits, como antes
  const semThumb = clientReport({ ...input, fines: { [criminal]: retrato } }, period, '2026-12-20');
  assert.equal(state(semThumb, criminal).feed?.code, 'FRANCA');
});

test('próximo mês: 1º dia útil livre, sem feriado nem dia ocupado (Ana Catunda, 20/12/2026)', () => {
  // 01/01/2027 é sexta e feriado; 02 e 03 são fim de semana
  assert.equal(firstFreeWorkday('2027-01', []), '2027-01-04');
  assert.equal(firstFreeWorkday('2027-01', ['2027-01-04', '2027-01-05']), '2027-01-06');
  assert.equal(firstFreeWorkday('2027-02', workdays('2027-02-01', '2027-02-28')), null);
});

test('troca de mês: janeiro mostra janeiro, novembro mostra novembro (23/12/2026)', () => {
  const file = (month: string, name: string, kind: DriveFile['kind'] = 'raiz'): DriveFile => ({ path: `C:\\x\\${month}\\${name}`, month, kind });
  const files = [
    file('2026-11', '2026-11-10 Estático – Antigo.png'), file('2026-12', 'Estático – Sobra de dezembro.png'),
    file('2027-01', '2027-01-04 Carrossel – Leishmaniose – 01.png'), file('2027-01', '2027-01-04 Carrossel – Leishmaniose – 02.png'),
  ];
  const post = (code: string, date: string): FeedPost => ({ code, url: '', format: 'estatico', date, approx: false, pinned: false, thumb: null, alt: '' });
  const feed: FeedSnapshot = { handle: 'x', readAt: '2026-12-23T10:00:00Z', oldest: '2026-10-25', posts: [post('N', '2026-11-03'), post('D', '2026-12-02')] };
  const run = (from: string, to: string, f: FeedSnapshot | null = feed) => clientReport({ id: 'x', name: 'x', handle: 'x', files, scanAlerts: [], feed: f }, { from, to }, '2026-12-23');
  const jan = run('2027-01-01', '2027-01-31');
  // o dia é o do nome do arquivo e a sobra de dezembro não ocupa janeiro
  assert.deepEqual(Object.entries(jan.cells).filter(([d]) => d >= '2027-01').map(([d, c]) => [d, c[0].theme, c[0].planned]), [['2027-01-04', 'Leishmaniose', true]]);
  assert.equal(jan.summary.postedTotal, 0);
  // cliente novo, feed ainda não lido: a peça aparece no dia dela
  assert.equal(run('2027-01-01', '2027-01-31', null).cells['2027-01-04'][0].state, 'sugerido');
  const nov = run('2026-11-01', '2026-11-30');
  assert.equal(nov.cells['2026-11-10'][0].state, 'na-pasta');
  assert.equal(nov.summary.postedTotal, 1);
  assert.equal(run('2026-12-01', '2026-12-31').summary.postedTotal, 1);
});
