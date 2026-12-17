import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { RenamePlan } from '@office/shared';
import { api } from '../lib/api';

interface Preview { id: string | null; renamed: RenamePlan[]; skipped: string[]; dated: number }
const base = (f: string) => f.split(/[\\/]/).pop() ?? f;
const files = (n: number) => `${n} arquivo${n === 1 ? '' : 's'}`;

/** "Organizar nomes": mostra como ficam os arquivos da pasta do mês na ordem do calendário e renomeia ao confirmar. */
export function OrderNamesDialog({ officeId, clientId, clientName, mes, until, onClose, onDone }: {
  officeId: string; clientId: string; clientName: string; mes: string; until?: string; onClose: () => void; onDone: (id: string | null, text: string) => void;
}) {
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (previa: boolean) => api<Preview>(`/api/offices/${officeId}/clients/${clientId}/mes/${mes}/ordenar`, { body: { previa, ...(until ? { ate: until } : {}) } });

  useEffect(() => {
    let off = false;
    run(true).then((r) => !off && setPv(r)).catch((e) => !off && setErr((e as Error).message));
    return () => { off = true; };
  }, [clientId, mes, until]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } }; window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true); }, [onClose]);

  const apply = async () => {
    setBusy(true);
    try {
      const r = await run(false);
      onDone(r.id, `${clientName}: ${files(r.renamed.length)} na ordem do calendário.`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <div className="conf-modal" onClick={onClose}>
      <div className="conf-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Organizar nomes">
        <div className="row between"><h4>{clientName}: organizar nomes pela ordem do calendário</h4><button className="icon" onClick={onClose} aria-label="Fechar"><X size={16} /></button></div>
        {err && <div className="conf-error" role="alert">{err}</div>}
        {!pv && !err && <p className="muted small">Lendo a pasta do mês…</p>}
        {pv && !pv.renamed.length && <p>Os nomes já estão na ordem do calendário.</p>}
        {pv && !!pv.renamed.length && <>
          <p className="small muted">Prévia: nada mudou ainda. O que já foi postado fica com o número que tem; o resto segue o calendário, no padrão "NN - LL Formato – Tema". Nada é apagado nem muda de pasta, e dá para desfazer.</p>
          <ul className="order-list">{pv.renamed.map((r) => <li key={r.from}><s className="muted">{base(r.from)}</s><span>{base(r.to)}</span></li>)}</ul>
          {pv.dated > 0 && <p className="small">{pv.dated === 1 ? '1 peça tinha' : `${pv.dated} peças tinham`} a data só no nome do arquivo: {pv.dated === 1 ? 'ela passa' : 'elas passam'} para esse dia no calendário.</p>}
        </>}
        {pv && !!pv.skipped.length && <details className="small"><summary>Ficam como estão ({pv.skipped.length})</summary><ul>{pv.skipped.map((s) => <li key={s}>{s}</li>)}</ul></details>}
        <div className="conf-dialog-actions">
          <button onClick={onClose}>{pv && !pv.renamed.length ? 'Fechar' : 'Cancelar'}</button>
          {pv && !!pv.renamed.length && <button className="primary" disabled={busy} onClick={apply}>{busy ? 'Renomeando…' : `Renomear ${files(pv.renamed.length)}`}</button>}
        </div>
      </div>
    </div>
  );
}
