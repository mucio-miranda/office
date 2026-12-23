import { useEffect, useState } from 'react';
import { Check, ClipboardCopy, ExternalLink, RefreshCw, Send, X } from 'lucide-react';
import { canWork } from '@office/shared';
import { useStore } from '../lib/store';
import { api } from '../lib/api';

interface Post { id: string; date: string | null; format: string; theme: string; caption: string; approved: boolean; warnings: string[] }
interface State {
  posts: Post[]; netlify: { conectado: boolean; url: string | null }; formOk: boolean;
  sent: { url: string; at: string; count: number; answeredAt: string | null; changed: boolean; answers: { id: string; theme: string; r: 'ok' | 'fix'; t: string; old?: boolean }[] } | null;
}
const br = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : 'sem dia');

/** Apresentação do mês: à esquerda, o que o cliente vê; à direita, aprovação interna, envio e respostas. */
export function PresentationDialog({ clientId, name, mes, monthLabel, onClose }: { clientId: string; name: string; mes: string; monthLabel: string; onClose: () => void }) {
  const { office, notify } = useStore();
  const base = `/api/offices/${office!.id}/clients/${clientId}/mes/${mes}/apresentacao`;
  const can = canWork(office!.role), owner = office!.role === 'dono';
  const [st, setSt] = useState<State | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [turn, setTurn] = useState(0);
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const [token, setToken] = useState('');
  const [site, setSite] = useState('conteudodomes');
  const load = () => api<State>(`${base}/estado`).then((s) => { setSt(s); setErr(''); }).catch((e) => setErr((e as Error).message));
  useEffect(() => { load(); }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (what: string, fn: () => Promise<State | void>) => {
    setBusy(what);
    try { const s = await fn(); if (s) { setSt(s); setTurn((n) => n + 1); } } catch (e) { notify((e as Error).message); }
    setBusy('');
  };
  const save = (p: Post, approve?: boolean) => run(p.id, () => api<State>(`${base}/post`, { method: 'PUT', body: { id: p.id, ...(captions[p.id] !== undefined ? { caption: captions[p.id] } : {}), ...(approve === undefined ? {} : { approve }) } }));
  const approved = st?.posts.filter((p) => p.approved) ?? [];
  const noCaption = approved.filter((p) => p.warnings.includes('sem legenda')).length;
  const send = () => run('enviar', () => api<State>(`${base}/enviar`, { body: {} }));
  const message = () => `Oi! O conteúdo de ${monthLabel} está pronto. Veja os posts, aprove ou peça ajustes por aqui: ${st!.sent!.url}`;
  const copy = async () => { await navigator.clipboard.writeText(message()); notify('Mensagem com o link copiada. Cole no WhatsApp do cliente.'); };
  const connect = () => run('netlify', async () => { await api(`/api/offices/${office!.id}/netlify`, { method: 'PUT', body: { token, nome: site } }); setToken(''); return api<State>(`${base}/estado`); });

  return (
    <div className="conf-modal conf-show" onClick={onClose}>
      <div className="conf-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Apresentação de ${name}`}>
        <div className="row between"><h4>{name}: <span className="cap">{monthLabel}</span></h4>
          <div className="row" style={{ gap: 6 }}><button className="icon" onClick={() => { load(); setTurn((n) => n + 1); }} aria-label="Atualizar"><RefreshCw size={15} /></button><button className="icon" onClick={onClose} aria-label="Fechar"><X size={16} /></button></div></div>
        {err && <div className="conf-error" role="alert">{err}</div>}
        <div className="conf-show-cols">
          {!err && <iframe key={turn} title={`Apresentação de ${name}`} src={base} allow="clipboard-write; web-share" />}
          {st && <div className="conf-show-side">
            {st.sent && <section>
              <h5>Link do cliente</h5>
              <p className="small">Publicado em {new Date(st.sent.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}, com {st.sent.count} post{st.sent.count === 1 ? '' : 's'}.{st.sent.changed && <b> Há mudanças que o cliente ainda não vê.</b>}</p>
              {!st.formOk && <p className="conf-error small">A Netlify não detectou o formulário de respostas. Em Forms, clique em "Enable form detection" e depois em Atualizar link.</p>}
              <div className="row" style={{ gap: 6 }}><button className="small" onClick={copy}><ClipboardCopy size={13} /> Copiar mensagem</button><button className="small" onClick={() => window.open(st.sent!.url, '_blank', 'noopener')}><ExternalLink size={13} /> Abrir</button></div>
              <h5>Respostas</h5>
              {!st.sent.answers.length && <p className="muted small">O cliente ainda não respondeu.</p>}
              <ul className="conf-answers">{st.sent.answers.map((a) => <li key={a.id}><span className={`conf-tag ${a.r === 'fix' ? 'bad' : ''}`}>{a.r === 'ok' ? 'aprovado' : 'ajuste'}</span> <b>{a.theme}</b>{a.t && <p>{a.t}</p>}{a.old && <p className="muted small">Respondeu a uma versão anterior.</p>}</li>)}</ul>
            </section>}
            <section>
              <h5>Posts aprovados pela equipe: {approved.length} de {st.posts.length}</h5>
              {st.posts.map((p) => <details key={p.id} className="conf-ap">
                <summary><span className="muted">{br(p.date)}</span> {p.theme} <span className={`conf-tag ${p.approved ? '' : 'bad'}`}>{p.approved ? 'aprovado' : 'falta aprovar'}</span></summary>
                {p.warnings.length > 0 && <p className="muted small">{p.warnings.join(' · ')}</p>}
                <label className="small">Legenda<textarea rows={5} disabled={!can} value={captions[p.id] ?? p.caption} onChange={(e) => setCaptions({ ...captions, [p.id]: e.target.value })} /></label>
                {can && <div className="row" style={{ gap: 6 }}>
                  {captions[p.id] !== undefined && captions[p.id] !== p.caption && <button className="small" disabled={!!busy} onClick={() => save(p)}>Salvar legenda</button>}
                  {!p.approved && <button className="small primary" disabled={!!busy} onClick={() => save(p, true)}><Check size={13} /> Aprovar</button>}
                </div>}
              </details>)}
            </section>
            {!st.netlify.conectado ? (owner ? <section>
              <h5>Conectar a Netlify</h5>
              <p className="small muted">Na Netlify, crie um Personal access token e cole aqui. Ele dá acesso à conta toda e fica só neste computador. O Office cria um site próprio e não publica nos seus outros projetos.</p>
              {st.netlify.url ? <p className="small">Site: {st.netlify.url}</p> : <label className="small">Nome do site novo<input value={site} onChange={(e) => setSite(e.target.value.toLowerCase())} /></label>}
              <label className="small">Token<input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" /></label>
              <button className="small primary" disabled={!token || !!busy} onClick={connect}>{busy === 'netlify' ? 'Conectando…' : 'Conectar'}</button>
            </section> : <p className="muted small">O dono do escritório precisa conectar a Netlify para enviar.</p>)
              : can && <section>
                {noCaption > 0 && <p className="small"><b>{noCaption} aprovado{noCaption === 1 ? '' : 's'} sem legenda.</b></p>}
                <button className="primary" disabled={!!busy || !approved.length || (!!st.sent && !st.sent.changed)} onClick={send}><Send size={14} /> {busy === 'enviar' ? 'Publicando…' : st.sent ? 'Atualizar link' : `Gerar link com ${approved.length} post${approved.length === 1 ? '' : 's'}`}</button>
                <p className="muted small">Publica só os aprovados. Nada é enviado ao cliente sozinho: você copia a mensagem.</p>
              </section>}
          </div>}
        </div>
      </div>
    </div>
  );
}
