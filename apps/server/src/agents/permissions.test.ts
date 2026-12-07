import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALWAYS_DENIED, availableDirs, deniedTools, recordWorkerSkills, ruleRoot, takeSkillsUnlock, unlockSkills } from './permissions.ts';

test('caminho do Windows vira o formato das regras de permissão', { skip: process.platform !== 'win32' }, () => {
  assert.equal(ruleRoot('C:\\Users\\ana\\Agencia'), '//c/Users/ana/Agencia');
  assert.equal(ruleRoot('E:\\Pasta Com Espaco\\'), '//e/Pasta Com Espaco');
});

test('funcionário não altera skill, e os bloqueios de sempre continuam', { skip: process.platform !== 'win32' }, () => {
  const denied = deniedTools('C:\\Users\\ana\\Agencia');
  for (const tool of ['Edit', 'Write', 'NotebookEdit']) assert.ok(denied.includes(`${tool}(//c/Users/ana/Agencia/.claude/skills/**)`), tool);
  for (const rule of ALWAYS_DENIED) assert.ok(denied.includes(rule), rule);
});

test('pasta extra que sumiu fica de fora e é avisada', () => {
  const r = availableDirs(['C:\\ok', 'E:\\hd-desconectado'], (p) => p === 'C:\\ok');
  assert.deepEqual(r, { ok: ['C:\\ok'], missing: ['E:\\hd-desconectado'] });
});

test('skills liberadas pelo dono: só os bloqueios de sempre, e por uma parte só', () => {
  const open = deniedTools('C:\Users\ana\Agencia', true);
  assert.deepEqual(open, ALWAYS_DENIED);
  unlockSkills('job1', { by: 'user:1', byName: 'Ana', reason: 'nova regra' });
  assert.equal(takeSkillsUnlock('job1')?.byName, 'Ana');
  assert.equal(takeSkillsUnlock('job1'), null);
});

test('mudança permitida vai para o histórico das skills e é enviada', () => {
  const calls: unknown[][] = [];
  const git = {
    commitAll: (_d: string, msg: string, files?: string[]) => { calls.push(['commit', msg, files]); return 'abc1234'; },
    pushSkills: () => { calls.push(['push']); },
    skillsState: () => ({ remote: 'git@x:y.git' }) as never,
  };
  const text = recordWorkerSkills({ rootPath: 'C:\A' }, 'Lia', { by: 'user:1', byName: 'Ana', reason: 'legenda curta' }, ['arte/SKILL.md', '"nova skill/"'], git);
  assert.deepEqual(calls[0][2], ['arte/SKILL.md', 'nova skill/']);
  assert.match(String(calls[0][1]), /Lia \(permitido por Ana\) - legenda curta/);
  assert.equal(calls[1][0], 'push');
  assert.match(text, /abc1234\) e enviado/);
});
