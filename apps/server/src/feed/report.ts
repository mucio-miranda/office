import type { ContentPost, Office } from '@office/shared';
import { all } from '../db.ts';
import { clientReport } from './core.ts';
import { framePairs } from './frame.ts';
import { hashMany } from './hash.ts';
import { cachedFeed } from './reader.ts';
import type { ScannedClient } from './scan.ts';

/** Datas escolhidas no calendário (posts do Office com arquivo, ainda não postados), por arquivo em minúsculas. */
export function plannedOf(officeId: string, clientId: string | null) {
  const out: Record<string, string> = {};
  if (!clientId) return out;
  for (const p of all<ContentPost>("SELECT * FROM content_posts WHERE office_id = ? AND client_id = ? AND status NOT IN ('cancelado', 'postado')", officeId, clientId))
    // o que a Mesa entregou está na pasta do mês com o caminho da entrega, não o do arquivo de trabalho
    for (const f of [...(p.files ?? []), ...(p.deliveries ?? []).map((d) => d.to)]) if (p.date) out[f.toLowerCase()] = p.date;
  return out;
}

/** Monta a conferência de um cliente: calcula as impressões das peças do Drive e cruza com o feed em cache. */
export async function reportOf(scanned: ScannedClient, period: { from: string; to: string }, today: string, planned?: Record<string, string>) {
  const feed = cachedFeed(scanned.info.instagram);
  const pre = clientReport({ id: scanned.info.pasta, name: scanned.info.nome, handle: scanned.info.instagram, files: scanned.files, scanAlerts: scanned.alerts, feed }, period, today);
  // as impressões só são necessárias se há feed para comparar
  const probes = feed?.posts.length ? pre.pieces.flatMap((p) => p.piece.probe) : [];
  const hashes = probes.length ? await hashMany(probes) : {};
  const input = { id: scanned.info.pasta, name: scanned.info.nome, handle: scanned.info.instagram, files: scanned.files, scanAlerts: scanned.alerts, feed, hashes, planned };
  const first = clientReport(input, period, today);
  // o que sobrou sem par (peça fora do feed × post sem peça) ainda pode ser a mesma foto com outro enquadramento
  const loose = first.pieces.filter((x) => x.state === 'estoque').map((x) => x.piece.probe[0]).filter((f): f is string => !!f);
  // todos os posts lidos sem peça (o `orphans` do relatório é só o do período)
  const taken = new Set(first.pieces.map((x) => x.feed?.code).filter(Boolean));
  const free = (feed?.posts ?? []).filter((p) => !taken.has(p.code));
  if (!loose.length || !free.length) return first;
  const frames = await framePairs(loose, free);
  return Object.keys(frames).length ? clientReport({ ...input, frames }, period, today) : first;
}
