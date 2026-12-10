import { useEffect, useRef, useState } from 'react';
import { Loader2, Send, X } from 'lucide-react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import type { MotionProject } from './MotionStudio';
import type { Worker } from '@office/shared';

/**
 * Pedido direto ao funcionário a partir do Estúdio: vai para a conversa do cliente já com o projeto. Também pega o que
 * o editor do HyperFrames copia no "Copy to Agent" (erros da prévia) e oferece mandar ao funcionário em vez de colar.
 */
export function MotionAsk({ p, frame }: { p: MotionProject; frame: React.RefObject<HTMLIFrameElement | null> }) {
  const office = useStore((s) => s.office)!;
  const notify = useStore((s) => s.notify);
  const [text, setText] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // para qual sessão do cliente o pedido vai: a que trabalha neste projeto (achada pela pasta nas mensagens);
  // sem nenhuma, uma sessão nova com o nome do projeto. A pessoa vê e pode trocar antes de enviar
  const workers = useStore((s) => s.workers);
  const reload = useStore((s) => s.reload);
  const sessions = workers.filter((w) => w.clientId === p.clientId && w.role === 'titular' && !w.archivedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const [dest, setDest] = useState<string>('nova');
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    if (!p.clientId) return;
    let alive = true;
    const q = new URLSearchParams({ dir: p.dir, nome: p.name });
    api<{ workerId: string | null }>(`/api/offices/${office.id}/clients/${p.clientId}/sessao-do-projeto?${q}`)
      .then((r) => { if (!alive) return; setFound(r.workerId); setDest(r.workerId ?? 'nova'); })
      .catch(() => {});
    return () => { alive = false; };
  }, [office.id, p.clientId, p.dir, p.name]);
  const label = (w: Worker) => w.title || w.name;

  // editor em outro endereço (ver isolated em MotionStudio): o que ele copia chega por mensagem
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const t = (e.data as { officeHfCopy?: unknown } | null)?.officeHfCopy;
      if (typeof t === 'string') setCopied(t.slice(0, 8000));
    };
    addEventListener('message', on);
    return () => removeEventListener('message', on);
  }, [frame]);

  // editor no mesmo endereço (rede e túnel): dá para ouvir o que ele copia direto
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const hook = () => {
      try {
        const w = el.contentWindow as (Window & { __officeHooked?: boolean }) | null;
        if (!w || w.__officeHooked || !w.navigator.clipboard) return;
        w.__officeHooked = true;
        const orig = w.navigator.clipboard.writeText.bind(w.navigator.clipboard);
        w.navigator.clipboard.writeText = (t: string) => { setCopied(String(t).slice(0, 8000)); return orig(t).catch(() => {}); };
      } catch { /* prévia de outra origem: sem captura */ }
    };
    hook();
    el.addEventListener('load', hook);
    return () => el.removeEventListener('load', hook);
  }, [frame]);

  const send = async (extra?: string) => {
    const body = [text.trim(), extra].filter(Boolean).join('\n\n');
    if (!body || !p.clientId) return;
    setBusy(true);
    try {
      let workerId = dest === 'nova' ? null : dest;
      if (!workerId) {
        const w = await api<Worker>(`/api/offices/${office.id}/clients/${p.clientId}/conversa/nova`, { body: { title: `Vídeo: ${p.name}`.slice(0, 60) } });
        workerId = w.id; setDest(w.id); setFound(w.id); reload('workers');
      }
      await api(`/api/offices/${office.id}/clients/${p.clientId}/conversa`, {
        body: { workerId, text: `[Pedido feito no Estúdio, projeto "${p.name}" em ${p.dir}]\n${body}\n\nEdite este projeto do HyperFrames; a prévia aberta no Estúdio atualiza sozinha quando você salvar. Me diga em uma linha o que mudou.` },
      });
      setText(''); setCopied(null);
      const w = workers.find((x) => x.id === workerId);
      notify(`Pedido enviado para a sessão ${w ? label(w) : `Vídeo: ${p.name}`}.`);
    } catch (e) { notify((e as Error).message); }
    setBusy(false);
  };

  if (!p.clientId) return <div className="motion-ask muted small">Projeto sem cliente: peça as mudanças numa conversa.</div>;

  return (
    <div className="motion-ask">
      {copied && (
        <div className="ask-copied">
          <span className="small"><b>A prévia copiou um aviso para o funcionário.</b> <span className="muted">{copied.split('\n')[0].slice(0, 120)}</span></span>
          <button className="small" disabled={busy} onClick={() => send(`Aviso copiado da prévia (Copy to Agent):\n${copied}`)}>Mandar para o funcionário</button>
          <button className="icon" aria-label="Dispensar" onClick={() => setCopied(null)}><X size={13} /></button>
        </div>
      )}
      <label className="ask-dest small muted">
        Vai para
        <select value={dest} onChange={(e) => setDest(e.target.value)} aria-label="Sessão que recebe o pedido">
          {sessions.map((w) => <option key={w.id} value={w.id}>{label(w)}{w.id === found ? ' (trabalha neste projeto)' : ''}</option>)}
          <option value="nova">Sessão nova: Vídeo: {p.name}</option>
        </select>
      </label>
      <div className="ask-row">
        <textarea
          ref={box} rows={1} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000}
          placeholder="Pedir uma mudança neste vídeo: aumenta o zoom na frase 3, troca a música, legenda maior…"
          aria-label="Pedido ao funcionário"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
        />
        <button className="primary" disabled={busy || !text.trim()} onClick={() => send()} aria-label="Enviar pedido">
          {busy ? <Loader2 className="spin" size={14} /> : <Send size={14} />}
        </button>
      </div>
    </div>
  );
}
