import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'office-perfil-'));
process.env.OFFICE_DATA = dir;
const { avatarOf, cachedProfile, growth, parseCount, parseProfile, saveProfile } = await import('./profile.ts');
const { renderPresentation, brandOf } = await import('../clients/presentation.ts');
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('perfil: lê a descrição pública em português e inglês, com o número exato do contador', () => {
  assert.deepEqual(parseProfile({ desc: '1,2 mil seguidores, 663 seguindo, 6 posts — Ana | Vet (@ana) no Instagram: "Vet 📚\nCRMV "1""', title: 'Ana | Vet (@ana) • Fotos', exact: '1.234', img: '' }),
    { name: 'Ana | Vet', bio: 'Vet 📚\nCRMV "1"', followers: 1234, posts: 6 });
  const en = parseProfile({ desc: '12.3K Followers, 10 Following, 1,050 Posts - Ana (@ana) on Instagram: "Hi"', title: 'Ana (@ana) • x', exact: '', img: '' })!;
  assert.deepEqual([en.followers, en.posts, en.bio], [12300, 1050, 'Hi']);
  assert.equal(parseProfile({ desc: 'Entre no Instagram', title: 'Instagram', exact: '', img: '' }), null);
  assert.deepEqual(parseCount('3 mi'), { n: 3_000_000, exact: false });
});

test('perfil: compara com a primeira geração do mês anterior; atualizar o mesmo mês não zera a comparação', () => {
  const got = (followers: number, posts: number) => ({ name: 'Ana', bio: 'b', followers, posts });
  const jan = saveProfile('ana', got(646, 6), Buffer.from([0xff, 0xd8]), '2027-01', new Date('2026-12-23T12:00:00Z'));
  assert.equal(growth(jan, '2027-01'), null);
  saveProfile('ana', got(650, 7), null, '2027-01', new Date('2026-12-28T12:00:00Z'));
  saveProfile('ana', got(640, 18), null, '2027-02', new Date('2027-01-18T12:00:00Z'));
  const feb = saveProfile('ana', got(630, 20), null, '2027-02', new Date('2027-01-25T12:00:00Z'));
  assert.deepEqual(growth(feb, '2027-02'), { since: '2026-12-23', followers: -16, posts: 14 });
  assert.equal(growth(saveProfile('ana', got(641, 20), null, null), '2027-03')!.followers, 1); // rascunho não entra no histórico
  assert.equal(cachedProfile('@ana')!.history.length, 2);
  assert.ok(avatarOf(feb)!.startsWith('data:image/jpeg;base64,'));
});

test('perfil: aparece acima do feed, com seta e texto para leitor de tela, e sem HTML do Instagram', () => {
  const post = { id: 'x', rowId: null, version: 'v', originals: ['a.png'], date: '2027-02-01', format: 'estatico' as const, theme: 't', caption: '', files: ['a.png'], cover: null, approved: true, warnings: [] };
  const html = renderPresentation({ month: '2027-02', brand: brandOf('Ana', null), posts: [post], url: (f) => f, original: (f) => f, draft: false,
    profile: { handle: 'ana', name: 'Ana', bio: '<script>x</script>', avatar: null, readAt: '2027-01-19T01:00:00Z', followers: 1240, posts: 20, delta: { since: '2026-12-23', followers: -16, posts: 14 } } });
  assert.ok(html.includes('1.240') && html.includes('↓ 16') && html.includes('↑ 14') && html.includes('16 a menos'));
  assert.ok(html.includes('Números de 18/01, comparados com 23/12') && !html.includes('<script>x'));
});
