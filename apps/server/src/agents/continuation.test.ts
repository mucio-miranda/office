import { test } from 'node:test';
import assert from 'node:assert/strict';
import { continuationPrompt } from './continuation.ts';

const demanda = `## Demanda: /start-conteudo dezembro
Cliente: Web Tech · Pasta: H:\\x
Processo: Conteúdo do mês · Prioridade: media · Prazo: —

# start-conteudo
(texto inteiro da skill, que não deve voltar)

## Briefing registrado no Office
- **Nicho**: tecnologia

## Como trabalhar
- Quando precisar de uma decisão, pare com a linha X.`;

test('conversa nova da mesma demanda: só cabeçalho, aviso de continuação e regras de trabalho', () => {
  const p = continuationPrompt(demanda);
  assert.ok(p.startsWith('## Demanda: /start-conteudo dezembro\nCliente: Web Tech'), 'cabeçalho fica');
  assert.ok(!p.includes('texto inteiro da skill') && !p.includes('Briefing registrado'), 'descrição e briefing saem');
  assert.match(p, /Não recomece o processo/);
  assert.ok(p.endsWith('pare com a linha X.'), 'regras de trabalho ficam');
});

test('pedido que não é de demanda passa inteiro', () => {
  assert.equal(continuationPrompt('# Daily report\nalgo'), '# Daily report\nalgo');
});
