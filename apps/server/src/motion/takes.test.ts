import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyTakes, captionGroups, readTakes, slotsOf, stylesDir, writeTakes, type TakesDoc } from './takes.ts';

const doc = (): TakesDoc => ({
  frases: [
    { id: 'f01', texto: 'E aí, o ano está acabando.', recomendado: 't1', destaques: ['acabando'], takes: [
      { id: 't1', arquivo: 'assets/takes/f01-t1.mp4', inicio: 0.3, fim: 2.1, nota: 'completa', palavras: [
        { p: 'E', ini: 0.3, fim: 0.4 }, { p: 'aí,', ini: 0.4, fim: 0.7 }, { p: 'o', ini: 0.8, fim: 0.9 }, { p: 'ano', ini: 0.9, fim: 1.2 },
        { p: 'está', ini: 1.2, fim: 1.5 }, { p: 'acabando.', ini: 1.5, fim: 2.1 }] },
      { id: 't2', arquivo: 'assets/takes/f01-t2.mp4', inicio: 0.5, fim: 3.5, nota: 'tropeçou', palavras: [{ p: 'E', ini: 0.5, fim: 0.6 }] },
    ] },
    { id: 'f02', texto: 'Vem comigo.', takes: [{ id: 't1', arquivo: 'assets/takes/f02-t1.mp4', inicio: 0.2, fim: 1.2, palavras: [{ p: 'Vem', ini: 0.2, fim: 0.5 }, { p: 'comigo.', ini: 0.5, fim: 1.2 }] }] },
  ],
  estilo: 'Verde',
});

const INDEX = `<div id="main" data-composition-id="main" data-start="0" data-duration="9" data-takes-total>
  <div id="cam">
    <!-- takes:inicio -->
    <!-- takes:fim -->
  </div>
  <div id="legendas" data-composition-id="legendas" data-composition-src="compositions/legendas.html" data-start="0" data-duration="9" data-takes-total></div>
  <audio id="pop" class="clip" src="assets/pop.wav" data-start="5" data-frase="f02" data-offset="0.3"></audio>
  <audio id="fim" class="clip" src="assets/ding.wav" data-frase="f02" data-offset="-0.2"></audio>
</div>
<!-- tempos:inicio -->
<!-- tempos:fim -->`;

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'takes-'));
  const dir = path.join(root, 'projeto');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'index.html'), INDEX);
  writeTakes(dir, doc());
  const st = path.join(stylesDir(root), 'Verde');
  mkdirSync(path.join(st, 'fontes'), { recursive: true });
  writeFileSync(path.join(st, 'fontes', 'Fraunces.ttf'), 'fonte');
  writeFileSync(path.join(st, 'estilo.json'), JSON.stringify({ nome: 'Verde serifado', css: '.dest { color: #7BC47F; }', palavrasPorGrupo: 3, animacao: 'pop', fontes: [{ familia: 'Fraunces', arquivo: 'fontes/Fraunces.ttf' }] }));
  return { root, dir };
}

test('takes: as frases entram em sequência com o take escolhido e o corte fino', () => {
  const d = doc();
  let { slots, total } = slotsOf(d);
  assert.deepEqual(slots.map((s) => [s.id, s.ini, s.fim, s.take.id]), [['f01', 0, 1.8, 't1'], ['f02', 1.8, 2.8, 't1']]);
  assert.equal(total, 2.8);
  d.frases[0].escolhido = 't2';
  d.frases[0].ajuste = { ini: 0.2, fim: -0.5 };
  ({ slots, total } = slotsOf(d));
  assert.equal(slots[0].mediaIn, 0.7);
  assert.equal(slots[0].fim, 2.3);
  assert.equal(slots[1].ini, 2.3);
});

test('takes: legenda em grupos curtos, quebrando na pontuação, com destaque', () => {
  const d = doc();
  const groups = captionGroups(d, slotsOf(d).slots, 3);
  assert.deepEqual(groups.map((g) => g.words.map((w) => w.p).join(' ')), ['E aí,', 'o ano está', 'acabando.', 'Vem comigo.']);
  assert.equal(groups[2].words[0].dest, true);
  assert.equal(groups[0].ini, 0);
  assert.equal(groups[3].ini, 1.8);
  assert.ok(groups.every((g) => g.fim > g.ini));
});

test('takes: monta o index.html, os tempos, o que é preso à frase e a legenda do estilo', () => {
  const { root, dir } = setup();
  try {
    const r = applyTakes(dir, { rootPath: root });
    assert.deepEqual(r, { total: 2.8, frases: 2, legenda: 'Verde serifado' });
    const html = readFileSync(path.join(dir, 'index.html'), 'utf8');
    assert.match(html, /<video id="take-f01" class="clip take" src="assets\/takes\/f01-t1.mp4" data-start="0" data-duration="1.8" data-media-start="0.3"/);
    assert.match(html, /<video id="take-f02"[^>]*data-start="1.8"/);
    assert.equal((html.match(/data-duration="2.8"/g) ?? []).length, 2);
    assert.match(html, /id="pop"[^>]*data-start="2.1"/);
    assert.match(html, /id="fim"[^>]*data-start="2.6"/);
    assert.match(html, /window.TAKES = \{"total":2.8/);
    const leg = readFileSync(path.join(dir, 'compositions', 'legendas.html'), 'utf8');
    assert.match(leg, /<div id="legendas" data-composition-id="legendas"/);
    assert.match(leg, /class="pal dest"[^>]*>acabando\.</);
    assert.match(leg, /window.__timelines\["legendas"\]/);
    assert.equal(readFileSync(path.join(dir, 'assets', 'fonts', 'Fraunces.ttf'), 'utf8'), 'fonte');
    // trocar o take e aplicar de novo: o bloco é reescrito, não duplicado
    const d = readTakes(dir)!;
    d.frases[0].escolhido = 't2';
    writeTakes(dir, d);
    applyTakes(dir, { rootPath: root });
    const again = readFileSync(path.join(dir, 'index.html'), 'utf8');
    assert.equal((again.match(/id="take-f01"/g) ?? []).length, 1);
    assert.match(again, /f01-t2.mp4/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('takes: sem marcadores no index.html, avisa em vez de estragar o projeto', () => {
  const { root, dir } = setup();
  try {
    writeFileSync(path.join(dir, 'index.html'), '<div id="main"></div>');
    assert.throws(() => applyTakes(dir, { rootPath: root }), /marcadores/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('takes: o que o funcionário acrescentou ao takes.json fica', () => {
  const { root, dir } = setup();
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, 'takes.json'), 'utf8'));
    raw.frases[0].takes[0].boca = 0.04;
    raw.observacao = 'gravado no escritório';
    writeFileSync(path.join(dir, 'takes.json'), JSON.stringify(raw));
    writeTakes(dir, readTakes(dir)!);
    const back = JSON.parse(readFileSync(path.join(dir, 'takes.json'), 'utf8'));
    assert.equal(back.frases[0].takes[0].boca, 0.04);
    assert.equal(back.observacao, 'gravado no escritório');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('estilo de legenda do HyperFrames recebe as palavras, os grupos e o quadro do vídeo', async () => {
  const { hfCaptionHtml } = await import('./takes.ts');
  const src = `<!doctype html><html><head><meta name="viewport" content="width=1920, height=1080" /><style>
html, body { width: 1920px; height: 1080px; } #matrix-decode { width: 1920px; height: 1080px; } .sc-group { bottom: 120px; }
</style></head><body>
<div
      id="matrix-decode"
      data-composition-id="caption-matrix-decode"
      data-start="0"
      data-duration="8"
      data-width="1920"
      data-height="1080"
    ><div id="sc-container"></div></div>
<script>
        var WORDS = [
          { text: "Every", start: 0.0, end: 0.3 },
          { text: "great", start: 0.3, end: 0.55 },
        ];
        var KEYWORDS = new Set([8, 12]); // exemplo
        var GROUPS = [
          { wordStart: 0, wordEnd: 1, start: 0.0, end: 1.35 },
        ];
        var size = fitFontSize(groupText, 96, "700", "'Space Grotesk', sans-serif", 1760);
        window.__timelines["caption-matrix-decode"] = tl;
</script></body></html>`;
  const groups = [
    { ini: 0.3, fim: 1.2, words: [{ p: 'O', ini: 0.3, fim: 0.4, dest: false }, { p: 'ano', ini: 0.4, fim: 0.7, dest: true }] },
    { ini: 1.2, fim: 2, words: [{ p: 'acabou.', ini: 1.2, fim: 1.8, dest: false }] },
  ];
  const out = hfCaptionHtml(src, groups, 1080, 1920, 2);
  assert.match(out, /var WORDS = \[\{"text":"O","start":0.3,"end":0.4\},\{"text":"ano"/);
  assert.match(out, /var GROUPS = \[\{"wordStart":0,"wordEnd":1,"start":0.3,"end":1.2\},\{"wordStart":2,"wordEnd":2/);
  assert.match(out, /var KEYWORDS = new Set\(\[1\]\);/);
  assert.match(out, /data-composition-id="legendas"/);
  assert.match(out, /id="legendas"/);
  assert.match(out, /#legendas \{ width: 1080px; height: 1920px; \}/);
  assert.match(out, /window.__timelines\["legendas"\]/);
  assert.match(out, /data-duration="2"/);
  assert.match(out, /data-width="1080"[\s\S]*data-height="1920"/);
  assert.match(out, /sans-serif", 900\)/);
  assert.match(out, /bottom: 634px;/);
  assert.doesNotMatch(out, /width: 1920px|caption-matrix-decode"/);
  assert.throws(() => hfCaptionHtml(src.replace(/start: [\d.]+, end: [\d.]+ /g, ''), groups, 1080, 1920, 2), /não aceita/);
});
