/**
 * Pedido de uma demanda que já rodou numa conversa anterior (conversa nova automática ou "Nova conversa"): vai só o
 * cabeçalho e as regras de trabalho, sem a descrição inteira (o /start-conteudo expandido, briefing, pendências).
 * Com a demanda inteira, a conversa nova recomeçava o processo do zero e refazia o levantamento (12/12/2026: 141
 * recomeços em 14 dias, ~16% do gasto do Office). O ponto em que parou vem do resumo da passagem de bastão.
 */
export function continuationPrompt(prompt: string) {
  if (!prompt.startsWith('## Demanda:')) return prompt;
  const head = prompt.split(/\r?\n\r?\n/)[0];
  const how = prompt.match(/\r?\n## Como trabalhar\r?\n[\s\S]*$/)?.[0] ?? '';
  return [
    head,
    '',
    '## Conversa nova, mesma demanda',
    'Esta demanda já estava em andamento numa conversa anterior. O ponto em que parou está na passagem de bastão (resumo) e na memória do cliente: leia antes e siga dali com o pedido abaixo. Não recomece o processo nem refaça levantamento, pesquisa ou peças que já existem; confira só o que o próximo passo precisar.',
  ].join('\n') + how;
}
