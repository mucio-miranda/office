import { useState } from 'react';
import { BookOpen, Check, SquareTerminal, UserPlus, X } from 'lucide-react';
import type { HelperRequest } from '@office/shared';
import { useStore } from '../lib/store';
import { api } from '../lib/api';

/**
 * Pedidos de ajudante esperando aprovação: quem pediu, a tarefa e o motivo. Qualquer pessoa da equipe permite ou recusa.
 * `clientId` mostra só os de um cliente (na conversa dele); sem ele, todos (na Mesa).
 */
export function HelperRequests({ clientId }: { clientId?: string }) {
  const { helpers, workers, clients, office, notify, open } = useStore();
  const [busy, setBusy] = useState<string | null>(null);
  const owner = office?.role === 'dono';
  const pending = helpers.filter((h) => h.status === 'pendente' && (!clientId || h.clientId === clientId));
  if (!pending.length) return null;
  const decide = async (h: HelperRequest, approve: boolean) => {
    setBusy(h.id);
    try {
      const r = await api<{ helper: { name: string } | null }>(`/api/offices/${office!.id}/helpers/${h.id}`, { body: { approve } });
      notify(!approve ? 'Pedido recusado' : h.kind === 'skills' ? 'Skills liberadas para esta parte' : h.kind === 'comando' ? 'Comando aprovado; a saída chega na conversa' : `${r.helper?.name ?? 'O ajudante'} começou a tarefa`);
    } catch (e) { notify((e as Error).message); }
    setBusy(null);
  };
  return (
    <div className="helper-requests">
      {pending.map((h) => {
        const who = workers.find((w) => w.id === h.workerId);
        const c = clients.find((x) => x.id === h.clientId);
        return (
          <div key={h.id} className="helper-request">
            {h.kind === 'skills' ? <BookOpen size={16} /> : h.kind === 'comando' ? <SquareTerminal size={16} /> : <UserPlus size={16} />}
            <div className="helper-text">
              <b>{who?.name ?? 'O funcionário'} {h.kind === 'skills' ? 'pede para alterar as skills' : h.kind === 'comando' ? 'pede para rodar um comando' : 'pede um ajudante'}{!clientId && c ? <> · <button className="link" onClick={() => open('clientes', c.id)}>{c.name}</button></> : null}</b>
              {h.kind === 'comando' ? <code className="helper-cmd">{h.task}</code> : <span>{h.task}</span>}
              {h.reason && <small className="muted">Motivo: {h.reason}</small>}
              {h.kind === 'skills' && <small className="muted">{owner ? 'Vale para todos os clientes. Libera só a próxima parte; o Office registra a mudança no histórico das skills.' : 'Só o dono do escritório pode permitir.'}</small>}
            </div>
            <div className="row gap-s">
              <button className="ghost small" disabled={busy === h.id} onClick={() => decide(h, false)}><X size={13} /> Recusar</button>
              <button className="primary small" disabled={busy === h.id || (h.kind === 'skills' && !owner)} onClick={() => decide(h, true)}><Check size={13} /> Permitir</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
