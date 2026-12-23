import { useEffect, useState } from 'react';
import { Archive, ArrowUp, Check, ChevronDown, ClipboardList, Copy, Navigation, Plus, Square, Wrench } from 'lucide-react';
import type { AgentJob } from '@office/shared';
import { usePage } from '../lib/page';
import { useStore } from '../lib/store';
import { useDraft } from '../lib/draft';
import { api } from '../lib/api';
import { renderMarkdown } from '../lib/markdown';
import { desktop } from '../lib/desktop';
import { goToAgent } from '../office/World';
import { AgentTools, LiveMirror } from './Tools';
import { useAttach, withPaths } from '../lib/attach';
import { NewMessages, useStickyScroll } from '../lib/stickyScroll';

const STATUS_LABEL: Record<AgentJob['status'], string> = {
  fila: 'na fila', rodando: 'trabalhando', aguardando: 'esperando você', concluido: 'concluído', erro: 'erro', cancelado: 'cancelado',
};

export function AgentPanel() {
  const { agents, jobs, messages, office, demands, loadMessages, user, live } = useStore();
  const { panelArg } = usePage();
  const attach = useAttach(office!.id, (paths) => setText((t) => withPaths(t, paths)), (m) => useStore.getState().notify(m));
  const agent = agents.find((a) => a.id === panelArg) ?? agents[0];
  const allMine = jobs.filter((j) => j.agentId === agent?.id);
  // arquivadas saem da lista (nada é apagado) e ficam recolhidas no fim
  const myJobs = allMine.filter((j) => !j.archivedAt);
  const archivedJobs = allMine.filter((j) => j.archivedAt);
  const [showArchived, setShowArchived] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = allMine.find((j) => j.id === jobId) ?? null;
  const notify = (m: string) => useStore.getState().notify(m);
  const setArchived = (id: string, archived: boolean) =>
    api(`/api/offices/${office!.id}/jobs/${id}/arquivar`, { body: { archived } }).catch((x) => notify((x as Error).message));
  const [text, setText] = useDraft(`agente:${panelArg ?? ''}`);
  const [demandId, setDemandId] = useState('');
  const [err, setErr] = useState('');
  const [dailyBusy, setDailyBusy] = useState(false);
  // skills e ferramentas ficam recolhidas para a lista de conversas ter espaço; a escolha fica lembrada neste navegador
  const [details, setDetails] = useState(() => { try { return localStorage.getItem('office.agentDetails') === '1'; } catch { return false; } });
  const toggleDetails = () => setDetails((v) => { try { localStorage.setItem('office.agentDetails', v ? '0' : '1'); } catch { /* sem armazenamento */ } return !v; });
  const base = `/api/offices/${office!.id}`;

  useEffect(() => { setJobId(myJobs[0]?.id ?? null); }, [agent?.id]);
  useEffect(() => { if (jobId && !messages[jobId]) loadMessages(jobId); }, [jobId]);
  const msgs = jobId ? messages[jobId] ?? [] : [];
  const { ref: list, unseen, toBottom } = useStickyScroll(msgs.length, jobId);

  if (!agent) return <div className="empty">Nenhum funcionário neste escritório.</div>;

  const busy = job?.status === 'rodando' || job?.status === 'fila';
  // apps ao vivo da tarefa aberta (ou, sem tarefa, os que o funcionário ainda tem abertos)
  const mirrors = live.filter((s) => (job ? s.jobId === job.id : s.agentId === agent.id));

  // caminhos citados pelo agente: no app de Windows, clicar abre no Explorer (relativos à pasta do escritório)
  const openPath = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest('code[data-path]') as HTMLElement | null;
    if (!el || !desktop) return;
    const raw = el.dataset.path!.replace(/[\\/]+$/, '');
    const isAbsolute = /^[a-z]:[\\/]/i.test(raw) || raw.startsWith('\\\\');
    // shell.openPath devolve '' quando abriu, ou a mensagem de erro
    desktop.openPath(isAbsolute ? raw : `${office!.rootPath}\\${raw}`).then((err) => {
      if (err) useStore.getState().notify(`Não achei ${raw} a partir da pasta do escritório`);
    });
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || busy) return;
    setErr('');
    try {
      if (job) await api(`${base}/jobs/${job.id}/reply`, { body: { text } });
      else {
        const j = await api<AgentJob>(`${base}/jobs`, { body: { agentId: agent.id, prompt: text, demandId: demandId || null } });
        setJobId(j.id);
        await loadMessages(j.id);
      }
      setText('');
      toBottom();
    } catch (x) { setErr((x as Error).message); }
  };

  return (
    <div className="agent-page">
      <aside className="agent-side">
        <div className={`agent-profile ${details ? 'open' : ''}`}>
          <div className="agent-head">
            <span className={`avatar st-${agent.status}`} style={{ background: agent.color }}>{agent.name[0]}<span className="status-dot" /></span>
            <div className="agent-head-name">
              <h3>{agent.name}</h3>
              <div className="muted small">{agent.role}</div>
            </div>
            <button className="ghost icon" title={`Ir até a mesa de ${agent.name}`} aria-label={`Ir até a mesa de ${agent.name}`} onClick={() => goToAgent(agent)}><Navigation size={14} /></button>
          </div>
          <button type="button" className="agent-details-toggle" aria-expanded={details} onClick={toggleDetails}>
            <span>{details ? 'Esconder skills e ferramentas' : `Skills e ferramentas (${agent.tools.length})`}</span>
            <ChevronDown size={14} />
          </button>
          {details && (
            <div className="agent-details">
              <p className="muted small" style={{ margin: 0 }}>Tem todas as skills da casa. A função só indica o tipo de trabalho que costuma atender.</p>
              <div className="chips">{agent.tools.map((s) => <span key={s} className="badge outline">{s}</span>)}</div>
              <AgentTools agent={agent} />
            </div>
          )}
        </div>
        <div className="section-label job-list-label">Conversas ({myJobs.length})</div>
        <div className="job-list">
          <button className={`job-item ${job === null ? 'active' : ''}`} onClick={() => setJobId(null)}>
            <span className="row gap"><Plus size={14} /> Nova tarefa</span>
          </button>
          {agent.slug === 'gerente' && (
            <button className="job-item" disabled={dailyBusy} title={`Resumo em tópicos do que a equipe fez hoje com os funcionários, no Office e no terminal desta máquina. ${(useStore.getState().office?.dailyHour ?? 19) < 0 ? 'O envio automático está desligado (Ajustes > Daily report).' : `Sai sozinho todo dia a partir das ${useStore.getState().office?.dailyHour ?? 19}h (muda em Ajustes > Daily report).`}`}
              onClick={async () => {
                setDailyBusy(true);
                try { const j = await api<AgentJob>(`${base}/daily`, { body: {} }); setJobId(j.id); }
                catch (x) { useStore.getState().notify((x as Error).message); }
                setDailyBusy(false);
              }}>
              <span className="row gap"><ClipboardList size={14} /> {dailyBusy ? 'Levantando o dia…' : 'Daily de hoje'}</span>
            </button>
          )}
          {myJobs.some((j) => ['concluido', 'cancelado', 'erro'].includes(j.status)) && (
            <button type="button" className="ghost small job-archive-all" title="Tira da lista todas as conversas terminadas (nada é apagado)"
              onClick={() => api<{ archived: number }>(`/api/offices/${office!.id}/agents/${agent.id}/arquivar-concluidas`, { body: {} })
                .then((r) => notify(`${r.archived} conversa(s) arquivada(s)`)).catch((x) => notify((x as Error).message))}>
              <Archive size={13} /> Arquivar concluídas
            </button>
          )}
          {myJobs.map((j) => (
            <div key={j.id} className="job-row">
              <button className={`job-item ${j.id === jobId ? 'active' : ''}`} onClick={() => setJobId(j.id)}>
                <span>{j.prompt.replace(/^## Demanda: /, '').replace(/^# Daily report (\d{4})-(\d{2})-(\d{2})/, 'Daily report $3/$2').split('\n')[0]}</span>
                <small className={`st-${j.status}`}><span className="status-dot" />{STATUS_LABEL[j.status]}</small>
              </button>
              {!['fila', 'rodando', 'aguardando'].includes(j.status) && (
                <button type="button" className="icon tiny job-archive" title="Arquivar: sai da lista (nada é apagado)" aria-label="Arquivar conversa" onClick={() => setArchived(j.id, true)}>
                  <Archive size={12} />
                </button>
              )}
            </div>
          ))}
          {archivedJobs.length > 0 && (
            <button type="button" className="ghost small job-archived-toggle" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
              <ChevronDown size={12} className={showArchived ? 'open' : ''} /> Arquivadas ({archivedJobs.length})
            </button>
          )}
          {showArchived && archivedJobs.map((j) => (
            <div key={j.id} className="job-row archived">
              <button className={`job-item ${j.id === jobId ? 'active' : ''}`} onClick={() => setJobId(j.id)}>
                <span className="muted">{j.prompt.replace(/^## Demanda: /, '').split('\n')[0]}</span>
              </button>
              <button type="button" className="ghost small" onClick={() => setArchived(j.id, false)}>Desarquivar</button>
            </div>
          ))}
        </div>
      </aside>

      <section className="job-chat">
        {mirrors.length > 0 && <div className="live-strip">{mirrors.map((s) => <LiveMirror key={s.id} s={s} />)}</div>}
        {job ? (
          <div className="messages" ref={list}>
            {msgs.map((m) =>
              m.role === 'ferramenta' ? (
                <div key={m.id} className="msg ferramenta"><Wrench size={12} /><span>{m.text}</span></div>
              ) : m.role === 'usuario' ? (
                <div key={m.id} className="msg usuario"><div className="msg-text">{m.text}</div></div>
              ) : m.role === 'sistema' ? (
                <div key={m.id} className="msg sistema">{m.text}</div>
              ) : (
                <div key={m.id} className="msg">
                  <div className="who"><span className="avatar" style={{ background: agent.color, width: 18, height: 18, fontSize: 10 }}>{agent.name[0]}</span>{agent.name}</div>
                  <div className="msg-text md" onClick={openPath} dangerouslySetInnerHTML={{ __html: renderMarkdown(m.text) }} />
                  {/* daily report: a mensagem já vem no formato do WhatsApp */}
                  {job.prompt.startsWith('# Daily report') && (
                    <button className="small ghost msg-copy" onClick={() => navigator.clipboard.writeText(m.text).then(() => useStore.getState().notify('Copiado: é só colar no WhatsApp'), () => useStore.getState().notify('Não deu para copiar'))}>
                      <Copy size={13} /> Copiar para o WhatsApp
                    </button>
                  )}
                </div>
              ),
            )}
            {busy && <div className="typing st-trabalhando"><span className="status-dot" />{agent.name} está trabalhando…</div>}
            <NewMessages unseen={unseen} onClick={toBottom} />
          </div>
        ) : (
          <div className="new-job">
            <h2>Nova tarefa para {agent.name}</h2>
            <p className="muted" style={{ margin: 0 }}>
              {agent.name} trabalha com o Claude Code na pasta do escritório, usa as skills da casa e para quando precisar da sua aprovação.
            </p>
            <label>Ligar a uma demanda <span className="muted">(opcional)</span>
              <select value={demandId} onChange={(e) => setDemandId(e.target.value)}>
                <option value="">—</option>
                {demands.filter((d) => d.status !== 'entregue').map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
              </select>
            </label>
          </div>
        )}

        {job?.status === 'aguardando' && (
          <div className="approval">
            <span className="status-dot st-aguardando" />
            <b>{agent.name} precisa da sua decisão.</b>
            <span className="spacer" />
            <button className="ghost small" title="Encerra este pedido sem responder: a demanda vai para Paradas e não é apagada"
              onClick={() => api(`${base}/jobs/${job.id}/cancel`, { body: {} }).then(() => useStore.getState().notify('Pedido encerrado. A demanda ficou em Paradas, na Mesa.')).catch((x) => useStore.getState().notify((x as Error).message))}>
              <Square size={12} /> Encerrar
            </button>
            <button className="primary small" onClick={() => api(`${base}/jobs/${job.id}/reply`, { body: { text: 'Aprovado. Pode seguir.' } })}><Check size={14} /> Aprovar e seguir</button>
          </div>
        )}

        <form className={`composer ${attach.dragging ? 'drop-on' : ''}`} onSubmit={submit} {...attach.bind}>
          <textarea data-chat rows={2} value={text} disabled={busy}
            placeholder={busy ? 'Trabalhando…' : job ? `Responder a ${agent.name}…` : 'Descreva a tarefa…'}
            onChange={(e) => setText(e.target.value)} onPaste={attach.onPaste}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }} />
          <div className="row">
            <span className="muted small">{attach.sending ? `Anexando ${attach.sending} arquivo${attach.sending > 1 ? 's' : ''}…` : `${user?.name} · Enter envia, Shift+Enter quebra linha · arraste ou cole arquivos`}</span>
            <div className="row gap">
              {busy && job && <button type="button" className="small" onClick={() => api(`${base}/jobs/${job.id}/cancel`, { body: {} })}><Square size={12} /> Parar</button>}
              <button className="primary small" disabled={busy || !text.trim()}><ArrowUp size={14} /> {job ? 'Enviar' : 'Começar'}</button>
            </div>
          </div>
        </form>
        {err && <div className="error" style={{ margin: '0 24px 16px' }}>{err}</div>}
      </section>
    </div>
  );
}
