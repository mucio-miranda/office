import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { RenamePlan } from '@office/shared';
import { api } from '../lib/api';

interface Preview { id: string | null; renamed: RenamePlan[]; skipped: string[]; dated: number; undated: number }
const base = (f: string) => f.split(/[\\/]/).pop() ?? f;
const files = (n: number) => `${n} arquivo${n === 1 ? '' : 's'}`;

/** "Organizar nomes": mostra como ficam os arquivos da pasta do mês na ordem do calendário e renomeia ao confirmar. */
export function OrderNamesDialog({ officeId, clientId, clientName, mes, until, onClose, onDone }: {
  officeId: string; clientId: string; clientName: string; mes: string; until?: string; onClose: () => void; onDone: (id: string | null, text: string) => void;
}) {
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const work = !!pv && (!!pv.renamed.length || !!pv.dated);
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
        {pv && !work && <p>Os nomes já estão na ordem do calendário.</p>}
        {pv && work && <>
          <p className="small muted">Prévia: nada mudou ainda. O que já foi postado fica com o número que tem; o resto ganha a ordem, o dia do calendário e a lâmina: "03 2026-12-18 - 02 Carrossel – Tema". Nada é apagado nem muda de pasta, e dá para desfazer.</p>
          {!!pv.renamed.length && <ul className="order-list">{pv.renamed.map((r) => <li key={r.from}><s className="muted">{base(r.from)}</s><span>{base(r.to)}</span></li>)}</ul>}
          {pv.dated > 0 && <p className="small">{pv.dated === 1 ? '1 peça ainda não tinha dia marcado: ela fica marcada' : `${pv.dated} peças ainda não tinham dia marcado: elas ficam marcadas`} no dia que aparece no calendário (sai o *).</p>}
        </>}
        {pv && pv.undated > 0 && <p className="small muted">{pv.undated === 1 ? '1 peça está' : `${pv.undated} peças estão`} sem dia no calendário: {pv.undated === 1 ? 'fica' : 'ficam'} só com a ordem no nome.</p>}
        {pv && !!pv.skipped.length && <details className="small"><summary>Ficam como estão ({pv.skipped.length})</summary><ul>{pv.skipped.map((s) => <li key={s}>{s}</li>)}</ul></details>}
        <div className="conf-dialog-actions">
          <button onClick={onClose}>{pv && !work ? 'Fechar' : 'Cancelar'}</button>
          {pv && work && <button className="primary" disabled={busy} onClick={apply}>{busy ? 'Renomeando…' : pv.renamed.length ? `Renomear ${files(pv.renamed.length)}` : 'Marcar os dias'}</button>}
        </div>
      </div>
    </div>
  );
}
