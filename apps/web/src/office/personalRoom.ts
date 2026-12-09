import { uid, type DecorItem } from '@office/shared';
import { DEF, skinOf } from './decor/catalog';
import { commit, fits, useDecor } from './decor/state';
import { ROOMS } from './layout';

/**
 * Sala de uma pessoa já pronta para os funcionários dela: bancadas coletivas (4 lugares cada) no meio da sala, longe
 * das mesas das pessoas, que ficam no fundo. Só mobilia se a sala ainda não tem lugar de trabalho. Devolve quantos
 * lugares ganhou.
 */
export function furnishPersonalRoom(roomId: string): number {
  const r = ROOMS.find((x) => x.id === roomId);
  if (!r || !DEF.bancada) return 0;
  const items = useDecor.getState().items;
  const inside = (it: DecorItem) => it.x >= r.x0 && it.x < r.x1 && it.z >= r.z0 && it.z < r.z1;
  if (items.some((it) => !it.wall && inside(it) && (skinOf(it)?.seats?.length ?? 0) > 0)) return 0;
  const w = r.x1 - r.x0;
  const add: DecorItem[] = [];
  // fileiras de bancadas, da frente da mesa da pessoa para a porta, quantas couberem (no máximo 2 fileiras de 3)
  for (const dz of [7, 11]) {
    const z = r.z0 + dz;
    if (z + 2 > r.z1) break;
    const n = Math.max(1, Math.min(3, Math.floor((w - 1.5) / 4.8)));
    for (let i = 0; i < n; i++) {
      const it: DecorItem = { id: uid(), kind: 'bancada', x: Math.round((r.x0 + (w * (i + 1)) / (n + 1)) * 10) / 10, z, rot: 0 };
      if (fits(it, [...items, ...add])) add.push(it);
    }
  }
  if (add.length) commit([...items, ...add]);
  return add.length * (DEF.bancada.seats?.length ?? 4);
}
