import { createContext, useContext } from 'react';
import { useStore, type PanelId } from './store';

/**
 * Cada aba monta a sua tela com o próprio panel/arg: várias telas ficam vivas por trás (rolagem, texto, pasta aberta),
 * e só a da aba ativa responde ao teclado. Fora de uma aba (ou sem provider) vale a tela ativa do store.
 */
export interface PageInfo { panel: PanelId; panelArg: string | null; active: boolean }
export const PageCtx = createContext<PageInfo | null>(null);

export function usePage(): PageInfo {
  const ctx = useContext(PageCtx);
  const panel = useStore((s) => s.panel);
  const panelArg = useStore((s) => s.panelArg);
  return ctx ?? { panel, panelArg, active: true };
}
