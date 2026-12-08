import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.OFFICE_DATA = mkdtempSync(path.join(tmpdir(), 'office-daily-'));
const { dailyHourOf } = await import('./daily.ts');

test('daily: vale o horário escolhido pelo dono; sem escolha, 19h; -1 desliga', () => {
  const env = process.env.OFFICE_DAILY_HOUR;
  delete process.env.OFFICE_DAILY_HOUR;
  assert.equal(dailyHourOf({ dailyHour: 8 }), 8);
  assert.equal(dailyHourOf({ dailyHour: 0 }), 0, 'meia-noite é um horário, não vazio');
  assert.equal(dailyHourOf({ dailyHour: null }), 19);
  assert.equal(dailyHourOf({}), 19);
  assert.equal(dailyHourOf({ dailyHour: -1 }), -1);
  process.env.OFFICE_DAILY_HOUR = '21';
  assert.equal(dailyHourOf({ dailyHour: null }), 21, 'sem escolha na tela, vale a variável do servidor');
  assert.equal(dailyHourOf({ dailyHour: 7 }), 7, 'a escolha na tela vence a variável');
  if (env === undefined) delete process.env.OFFICE_DAILY_HOUR; else process.env.OFFICE_DAILY_HOUR = env;
});
