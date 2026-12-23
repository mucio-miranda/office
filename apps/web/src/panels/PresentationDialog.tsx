import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ClipboardCopy, ExternalLink, RefreshCw, Send, Sparkles, X } from 'lucide-react';
import { canWork } from '@office/shared';
import { useStore } from '../lib/store';
import { api } from '../lib/api';

interface Post { id: string; date: string | null; format: string; theme: string; caption: string; approved: boolean; warnings: string[]; /** Legenda da IA esperando revisão. */ suggestion: string | null; writing: boolean }
interface State {
  posts: Post[]; netlify: { conectado: boolean; url: string | null }; formOk: boolean; writeError: string | null;
  /** Na agenda do mês, ainda sem arte na pasta. */
  planned: { date: string; format: string; theme: string; inOffice: boolean }[];
  profile: { handle: string | null; readAt: string | null; reading: boolean };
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
  // enquanto a IA escreve ou o perfil é lido, acompanha sem recarregar a página do cliente a cada volta
  const waiting = !!st && (st.profile.reading || st.posts.some((p) => p.writing));
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => { api<State>(`${base}/estado?rapido=1`).then((s) => { setSt(s); if (!s.profile.reading && !s.posts.some((p) => p.writing)) setTurn((n) => n + 1); }).catch(() => {}); }, 4000);
    return () => clearInterval(t);
  }, [waiting, base]);
  const run = async (what: string, fn: () => Promise<State | void>) => {
    setBusy(what);
    try { const s = await fn(); if (s) { setSt(s); setTurn((n) => n + 1); } } catch (e) { notify((e as Error).message); }
    setBusy('');
  };
  const textOf = (p: Post) => captions[p.id] ?? p.suggestion ?? p.caption;
  const write = (id?: string) => { if (id) setCaptions(({ [id]: _, ...rest }) => rest); return run('ia', () => api<State>(`${base}/legendas`, { body: id ? { id } : {} })); };
  const outside = st?.planned.filter((p) => !p.inOffice).length ?? 0;
  const missing = st?.posts.filter((p) => !p.caption && !p.suggestion && !p.writing && p.format !== 'story').length ?? 0;
  const writing = !!st?.posts.some((p) => p.writing);
  const save = (p: Post, approve?: boolean) => run(p.id, () => api<State>(`${base}/post`, { method: 'PUT', body: { id: p.id, ...(textOf(p) !== p.caption ? { caption: textOf(p) } : {}), ...(approve === undefined ? {} : { approve }) } }));
  const approved = st?.posts.filter((p) => p.approved) ?? [];
  const noCaption = approved.filter((p) => p.warnings.includes('sem legenda')).length;
  const send = () => run('enviar', () => api<State>(`${base}/enviar`, { body: {} }));
  const message = () => `Oi! O conteúdo de ${monthLabel} está pronto. Veja os posts, aprove ou peça ajustes por aqui: ${st!.sent!.url}`;
  const copy = async () => { await navigator.clipboard.writeText(message()); notify('Mensagem com o link copiada. Cole no WhatsApp do cliente.'); };
  const connect = () => run('netlify', async () => { await api(`/api/offices/${office!.id}/netlify`, { method: 'PUT', body: { token, nome: site } }); setToken(''); return api<State>(`${base}/estado`); });

  // no body: dentro do painel, o mapa pequeno ficava por cima do canto da janela
  return createPortal(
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
              {can && (missing > 0 || writing) && <button className="small" disabled={writing || !!busy} onClick={() => write()}><Sparkles size={13} /> {writing ? 'Escrevendo legendas…' : missing === 1 ? 'Gerar a legenda que falta' : `Gerar as ${missing} legendas que faltam`}</button>}
              {st.writeError && !writing && <p className="conf-error small" role="alert">{st.writeError}</p>}
              {st.posts.map((p) => <details key={p.id} className="conf-ap">
                <summary><span className="muted">{br(p.date)}</span> {p.theme} <span className={`conf-tag ${p.approved ? '' : 'bad'}`}>{p.approved ? 'aprovado' : 'falta aprovar'}</span>{(p.writing || p.suggestion) && <span className="conf-tag"><Sparkles size={11} /> {p.writing ? 'escrevendo' : 'revisar legenda'}</span>}</summary>
                {p.warnings.length > 0 && <p className="muted small">{p.warnings.join(' · ')}</p>}
                <div className="conf-cap"><label className="small" htmlFor={`cap-${p.id}`}>Legenda</label>
                  {can && !p.caption && <button className="icon" disabled={writing || !!busy} onClick={() => write(p.id)} aria-label={p.suggestion ? 'Gerar outra legenda com IA' : 'Gerar legenda com IA'} title={p.suggestion ? 'Gerar outra legenda com IA' : 'Gerar legenda com IA'}><Sparkles size={15} /></button>}</div>
                <textarea id={`cap-${p.id}`} rows={p.suggestion ? 10 : 5} disabled={!can || p.writing} placeholder={p.writing ? 'A IA está escrevendo…' : ''} value={textOf(p)} onChange={(e) => setCaptions({ ...captions, [p.id]: e.target.value })} />
                {p.suggestion && <p className="small">Sugestão da IA. Revise: ela só entra quando você salvar ou aprovar.</p>}
                {can && <div className="row" style={{ gap: 6 }}>
                  {textOf(p) !== p.caption && <button className="small" disabled={!!busy} onClick={() => save(p)}>Salvar legenda</button>}
                  {!p.approved && <button className="small primary" disabled={!!busy || p.writing} onClick={() => save(p, true)}><Check size={13} /> {p.suggestion ? 'Aprovar com esta legenda' : 'Aprovar'}</button>}
                </div>}
              </details>)}
            </section>
            {st.planned.length > 0 && <section>
              <h5>Na agenda, ainda sem arte: {st.planned.length}</h5>
              <ul className="conf-plan">{st.planned.map((p) => <li key={`${p.date}${p.theme}`}><span className="muted">{br(p.date)}</span> {p.theme} <span className="muted small">{p.format === 'estatico' ? 'estático' : p.format}</span></li>)}</ul>
              {outside > 0 && <p className="small">{outside === st.planned.length ? 'Esta agenda está' : `${outside} destes estão`} só no planejamento do Drive.</p>}
              {can && outside > 0 && <button className="small" disabled={!!busy} onClick={() => run('agenda', () => api<State>(`${base}/agenda`, { body: {} }))}>{outside === 1 ? 'Cadastrar no calendário do Office' : `Cadastrar os ${outside} no calendário do Office`}</button>}
              <p className="muted small">Entram na apresentação quando a arte chega na pasta do mês.</p>
            </section>}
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
                <p className="muted small">{st.profile.handle ? `O perfil @${st.profile.handle} (foto, bio e números) é lido de novo a cada link gerado ou atualizado.` : 'Sem @ do Instagram cadastrado: o perfil não aparece na página.'}</p>
                <p className="muted small">Publica só os aprovados. Nada é enviado ao cliente sozinho: você copia a mensagem.</p>
              </section>}
          </div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
