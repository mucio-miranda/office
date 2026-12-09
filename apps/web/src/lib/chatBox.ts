/**
 * Caixa de mensagem de uma conversa aberta na tela (cliente, funcionário, pessoa, GPT): as que têm `data-chat`.
 * Com uma delas visível, as letras não são atalho de navegação: quem digita fora da caixa quer escrever na conversa.
 */
export const visibleChatBox = (): HTMLTextAreaElement | null =>
  [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-chat]')].find((t) => t.offsetParent !== null && !t.closest('[inert]')) ?? null;
