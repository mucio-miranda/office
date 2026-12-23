import { DriveApiCard } from './DriveApiCard';
import { useEffect, useState } from 'react';
import { Copy, Palette, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { MAX_CUSTOM_ROOMS, ROLE_LABEL, isRetiredAgent, WALL_TYPES, type SkillsState, type AgentProfile, type Member, type WallType } from '@office/shared';
import { AvatarEditor } from './AvatarEditor';
import { DESKS, findDeskSpot } from '../office/layout';
import { WALL_LABEL, applyWall, wallsOfRoom } from '../office/decor/walls';
import { useStore } from '../lib/store';
import { THEMES, useTheme } from '../lib/theme';
import { api } from '../lib/api';
import { PathField, PathList } from '../lib/PathPicker';
import { desktop } from '../lib/desktop';
import { FolderOpen } from 'lucide-react';
import { HUMAN_DESKS, ROOMS } from '../office/layout';
import { ToolsCard } from './Tools';
import { EmojiPicker } from '../lib/EmojiPicker';
import { furnishPersonalRoom } from '../office/personalRoom';

/** "mesa na Redação" (ou "sem mesa"). */
function deskLabel(desk: string | null) {
  const d = HUMAN_DESKS.find((h) => h.id === desk);
  return d ? `mesa: ${ROOMS.find((r) => r.id === d.room)?.label}` : 'sem mesa';
}

/** Tema: cada pessoa escolhe o seu, neste aparelho. */
function ThemeCard() {
  const { theme, set } = useTheme();
  return (
    <section className="card stack">
      <h3>Aparência</h3>
      <div className="theme-grid" role="radiogroup" aria-label="Tema">
        {THEMES.map((t) => (
          <button key={t.id} role="radio" aria-checked={theme === t.id} className={theme === t.id ? 'on' : ''} onClick={() => set(t.id)}>
            <span className={`theme-swatch ${t.id}`} /><span className="col"><b>{t.label}</b><small className="muted">{t.hint}</small></span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Team() {
  const { office, members, presences, agents, user, notify, enterOffice, logout } = useStore();
  const isOwner = office!.role === 'dono';
  const online = new Set([user!.id, ...Object.keys(presences)]);
  const [urls, setUrls] = useState<{ lan: string[]; vpn: string[]; web?: string[] }>({ lan: [], vpn: [], web: [] });
  const [autoStart, setAutoStart] = useState(false);
  const [resetCode, setResetCode] = useState<{ name: string; code: string } | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);
  const [editingAgent, setEditingAgent] = useState<AgentProfile | 'novo' | null>(null);
  useEffect(() => {
    desktop?.info().then((i) => setAutoStart(i.autoStart));
    api(`/api/offices/${office!.id}/enderecos`).then(setUrls).catch(() => { /* só deixa os endereços de fora */ });
  }, [office]);
  const act = (fn: () => Promise<unknown>) => async () => { try { await fn(); } catch (e) { notify((e as Error).message); } };
  const [root, setRoot] = useState(office!.rootPath);
  const [extra, setExtra] = useState<string[]>(office!.extraDirs);
  const [drive, setDrive] = useState(office!.driveRoot ?? '');
  const [backup, setBackup] = useState(office!.backupDir ?? '');
  const dirty = root !== office!.rootPath || JSON.stringify(extra) !== JSON.stringify(office!.extraDirs) || drive !== (office!.driveRoot ?? '') || backup !== (office!.backupDir ?? '');

  return (
    <div className="stack ajustes">
      <ThemeCard />
      <section className="card stack">
        <div>
          <h3>{isOwner ? 'Convide a equipe' : 'Endereços do escritório'}</h3>
          <p className="muted" style={{ margin: '4px 0 0' }}>O Office precisa estar aberto no computador do escritório. A pessoa abre um destes endereços no navegador:</p>
        </div>
        <div className="stack" style={{ gap: 4 }}>
          {urls.lan.map((u) => <span key={u} className="small">Na mesma rede: <code>{u}</code></span>)}
          {urls.web?.map((u) => <span key={u} className="small">De qualquer lugar, com o login da agência: <code>{u}</code></span>)}
          {urls.vpn.map((u) => <span key={u} className="small">De outro lugar, pela VPN: <code>{u}</code></span>)}
        </div>
        {isOwner && (
          <>
            <div className="row gap wrap">
              <div className="invite-code">{office!.inviteCode}</div>
              <button className="icon" title="Copiar" onClick={() => { navigator.clipboard?.writeText(office!.inviteCode); notify('Código copiado'); }}><Copy size={15} /></button>
              <button className="small" title="O código antigo para de funcionar; quem já entrou continua" onClick={act(async () => {
                await api(`/api/offices/${office!.id}/convite`, { body: {} });
                await enterOffice(office!.id);
                notify('Código de convite trocado');
              })}><RefreshCw size={13} /> Trocar código</button>
            </div>
            <p className="muted small" style={{ margin: 0 }}>Convide só quem é de confiança: membros pedem tarefas aos funcionários de IA, que rodam neste computador.</p>
            {urls.vpn.length === 0 && !urls.web?.length && (
              <div className="stack" style={{ gap: 4 }}>
                <b className="small">Para quem está em outro lugar</b>
                <ol className="small muted" style={{ margin: 0, paddingLeft: 18 }}>
                  <li>Crie uma conta grátis no NetBird (netbird.io) e instale o programa neste computador.</li>
                  <li>Cada pessoa instala o NetBird e entra na mesma rede, com o convite que você manda por lá.</li>
                  <li>Quando a VPN conectar, o endereço de fora aparece aqui.</li>
                </ol>
                <p className="small muted" style={{ margin: 0 }}>Nunca libere a porta do Office no roteador. Sem VPN, o único caminho seguro é o Cloudflare Tunnel com o Access (login Google) na frente, configurado em acesso-externo.json (veja o README).</p>
              </div>
            )}
          </>
        )}
      </section>

      <AccountCard onLogout={logout} />

      {desktop && (
        <section className="card stack">
          <h3>Aplicativo</h3>
          <label className="check"><input type="checkbox" checked={autoStart} onChange={(e) => { setAutoStart(e.target.checked); desktop?.setAutoStart(e.target.checked); }} /> Iniciar o Office com o Windows (fica na bandeja)</label>
          <p className="muted small" style={{ margin: 0 }}>Atalho global: <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>O</kbd> abre ou esconde o Office. <kbd>F11</kbd> alterna a tela cheia.</p>
        </section>
      )}

      {isOwner && <section className="card stack">
        <div className="row between">
          <h3>Pastas do escritório</h3>
          {desktop && <button className="small" onClick={() => desktop?.openPath(office!.rootPath)}><FolderOpen size={13} /> Abrir no Explorer</button>}
        </div>
        <label>Pasta raiz <span className="muted">(onde os funcionários de IA trabalham)</span><PathField value={root} onChange={setRoot} title="Pasta raiz do escritório" /></label>
        <label>Pastas extras liberadas<PathList values={extra} onChange={setExtra} /></label>
        <label>Pasta do Drive <span className="muted">(a pasta da agência no Google Drive para computador; recebe o trabalho aprovado)</span><PathField value={drive} onChange={setDrive} title="Pasta do Drive" placeholder="G:\Meu Drive\AGENCIA" /></label>
        <label>Segunda cópia do backup <span className="muted">(opcional; use uma pasta só sua, porque o banco tem o financeiro)</span><PathField value={backup} onChange={setBackup} title="Pasta da segunda cópia do backup" /></label>
        <div className="row end">
          <button className="primary" disabled={!dirty} onClick={async () => {
            await api(`/api/offices/${office!.id}`, { method: 'PATCH', body: { rootPath: root, extraDirs: extra, driveRoot: drive.trim() || null, backupDir: backup.trim() || null } });
            await enterOffice(office!.id);
            notify('Pastas atualizadas');
          }}>Salvar pastas</button>
        </div>
      </section>}

      {isOwner && <ModelCard />}
      {isOwner && <DailyCard />}
      {isOwner && <SkillsCard />}
      {isOwner && <BackupCard />}
      {isOwner && <DriveApiCard />}

      <ToolsCard />

      <section>
        <div className="section-label" style={{ padding: 0, marginBottom: 4 }}>Pessoas</div>
        {members.map((m) => (
          <div key={m.id} className="member">
            <span className="avatar" style={{ background: m.color }}>{m.name[0]}</span>
            <b>{m.name}</b>
            {isOwner && m.role !== 'dono' ? (
              <select className="small" value={m.role} aria-label={`Papel de ${m.name}`} title="ADM vê o financeiro; membro pede trabalho à IA; convidado só acompanha"
                onChange={(e) => { const role = e.target.value; act(async () => {
                  await api(`/api/offices/${office!.id}/members/${m.id}/papel`, { method: 'PUT', body: { role } });
                  await useStore.getState().reload('members');
                })(); }}>
                <option value="adm">ADM (CEO, comercial)</option><option value="membro">membro</option><option value="convidado">convidado</option>
              </select>
            ) : <span className="badge">{ROLE_LABEL[m.role] ?? m.role}</span>}
            <span className="muted small">{deskLabel(m.desk)}</span>
            <span className={`row gap small ${online.has(m.id) ? 'st-concluido' : 'st-livre'}`}><span className="status-dot" />{online.has(m.id) ? 'online' : 'offline'}</span>
            {(isOwner || m.id === user!.id) && <button className="icon" title="Mudar nome e aparência" onClick={() => setEditing(m)}><Palette size={14} /></button>}
            {isOwner && m.id !== user!.id && (
              <span className="row gap" style={{ marginLeft: 'auto' }}>
                <button className="small" onClick={act(async () => {
                  const r = await api(`/api/offices/${office!.id}/members/${m.id}/redefinir`, { body: {} });
                  setResetCode({ name: m.name, code: r.code });
                })}>Redefinir senha</button>
                {m.role !== 'dono' && <button className="small" onClick={act(async () => {
                  if (!window.confirm(`Remover ${m.name} do escritório? O acesso acaba na hora.`)) return;
                  await api(`/api/offices/${office!.id}/members/${m.id}`, { method: 'DELETE' });
                  await useStore.getState().reload('members');
                  notify(`${m.name} saiu do escritório`);
                })}>Remover</button>}
              </span>
            )}
          </div>
        ))}
        {resetCode && (
          <p className="small" role="status">Passe para {resetCode.name}, vale uma vez por 24 horas: <code>{resetCode.code}</code>. Em "Esqueci a senha", a pessoa usa esse código e escolhe a senha nova.</p>
        )}
      </section>

      <RoomsCard />
      {isOwner && <SquadsCard />}

      <section>
        <div className="row between" style={{ marginBottom: 4 }}>
          <div className="section-label" style={{ padding: 0 }}>Funcionários de IA</div>
          {isOwner && <button className="ghost small" onClick={() => setEditingAgent('novo')}><Plus size={13} /> Novo funcionário</button>}
        </div>
        {agents.filter((a) => !isRetiredAgent(a)).map((a) => (
          <div key={a.id} className="member">
            <span className="avatar" style={{ background: a.color }}>{a.name[0]}</span>
            <b>{a.name}</b>
            <span className="muted small">{a.role}</span>
            <span className={`row gap small st-${a.status}`}><span className="status-dot" />{a.status}</span>
            {isOwner && <button className="icon" title="Mudar nome, sala e aparência" onClick={() => setEditingAgent(a)}><Pencil size={14} /></button>}
          </div>
        ))}
      </section>
      {editing && (
        <AvatarEditor title={editing.id === user!.id ? 'Meu avatar' : `Avatar de ${editing.name}`} seed={`user:${editing.id}`} initial={editing}
          note="O nome também é o que a pessoa usa para entrar." onClose={() => setEditing(null)}
          onSave={async (v) => {
            await api(editing.id === user!.id ? '/api/me' : `/api/offices/${office!.id}/members/${editing.id}`, { method: 'PATCH', body: v });
            if (editing.id === user!.id) useStore.setState({ user: { ...user!, ...v } });
            await useStore.getState().reload('members');
            notify('Avatar atualizado');
          }} />
      )}
      {editingAgent && <AgentEditor agent={editingAgent === 'novo' ? null : editingAgent} onClose={() => setEditingAgent(null)} />}
    </div>
  );
}

/** Modelos para contratar: o rótulo usa o nome atual de quem tem aquela função (os funcionários podem ser renomeados). */
// trabalho de cliente não tem mais função (roda na sessão do cliente): só se contratam funções da agência
const BASES: [string, string][] = [['gerente', 'Gerência'], ['prospeccao', 'Prospecção (leads)']];

/** Funcionário novo ou existente: nome, cargo, sala, aparência e, nos novos, o modelo de que herda o trabalho. */
function AgentEditor({ agent, onClose }: { agent: AgentProfile | null; onClose: () => void }) {
  const { office, agents, rooms, notify } = useStore();
  const [role, setRole] = useState(agent?.role ?? '');
  const [room, setRoom] = useState(agent?.room ?? 'design');
  const [base, setBase] = useState('prospeccao');
  useStore((s) => s.mapRev);
  const url = `/api/offices/${office!.id}/agents`;
  /** A mesa padrão da sala, se estiver livre; senão, um espaço livre nela. */
  const seatFor = (target: string) => {
    if (agent && target === agent.room) return agent.seat ?? null;
    const defaultFree = DESKS[target] && !agents.some((a) => a.id !== agent?.id && a.room === target && !a.seat);
    if (defaultFree) return null;
    const spot = findDeskSpot(target);
    if (!spot) throw new Error('Não há espaço para mais uma mesa nessa sala. Tire algo da decoração ou escolha outra.');
    return spot;
  };
  return (
    <AvatarEditor title={agent ? `Editar ${agent.name}` : 'Novo funcionário de IA'} seed={agent ? `agent:${agent.id}` : `novo:${agents.length}`} saveLabel={agent ? 'Salvar' : 'Contratar'}
      initial={agent ?? { name: '', color: '#7c5cff' }} onClose={onClose}
      onSave={async (v) => {
        const seat = seatFor(room);
        if (agent) await api(`${url}/${agent.id}`, { method: 'PATCH', body: { ...v, role, room, seat } });
        else await api(url, { body: { ...v, role, room, seat, base } });
        await useStore.getState().reload('agents');
        notify(agent ? `${v.name} atualizado` : `${v.name} começou no escritório`);
      }}>
      <label>Cargo<input value={role} maxLength={80} placeholder={agent ? '' : 'Vem do modelo, se ficar em branco'} onChange={(e) => setRole(e.target.value)} /></label>
      {!agent && (
        <label>Trabalha como <span className="muted">(herda as skills e as permissões, e pega os mesmos processos)</span>
          <select value={base} onChange={(e) => setBase(e.target.value)}>{BASES.map(([id, label]) => { const who = agents.find((x) => x.slug === id); return <option key={id} value={id}>{who ? `${label} (como ${who.name})` : label}</option>; })}</select>
        </label>
      )}
      <label>Sala
        <select value={room} onChange={(e) => setRoom(e.target.value)}>
          {ROOMS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          {rooms.length === 0 && null}
        </select>
      </label>
      {agent?.base && (
        <button type="button" className="ghost small danger self-start" onClick={async () => {
          if (!confirm(`Desligar ${agent.name}? O histórico de conversas dele sai junto; os arquivos que ele fez ficam nas pastas.`)) return;
          try { await api(`${url}/${agent.id}`, { method: 'DELETE' }); await useStore.getState().reload('agents'); onClose(); } catch (e) { notify((e as Error).message); }
        }}><Trash2 size={13} /> Desligar</button>
      )}
    </AvatarEditor>
  );
}

const FLOORS = ['#e8e4dc', '#f4f4f2', '#1f2023', '#9aa0a6', '#e3e9f2', '#e4f3ee', '#f3e4e4', '#efe6f6'];

/** Salas novas: anexos a leste do prédio, com porta para o vizinho e duas mesas para pessoas. */
/** Modelo dos funcionários: o Sonnet gasta bem menos do limite da assinatura (bom num plano Pro). */
function ModelCard() {
  const { office, notify, enterOffice } = useStore();
  const cur = office?.defaultModel ?? '';
  return (
    <section className="card stack">
      <div>
        <h3>Modelo dos funcionários</h3>
        <p className="muted small" style={{ margin: '4px 0 0' }}>Vale para todos os pedidos. O Sonnet gasta bem menos do limite da assinatura e dá conta da maior parte do trabalho; o Opus é para quando precisar do máximo. O daily report usa um modelo mais leve, para gastar pouco.</p>
      </div>
      <select value={cur} onChange={async (e) => {
        try { await api(`/api/offices/${office!.id}`, { method: 'PATCH', body: { defaultModel: e.target.value || null } }); await enterOffice(office!.id); notify('Modelo atualizado: vale a partir do próximo pedido'); }
        catch (x) { notify((x as Error).message); }
      }}>
        <option value="">Padrão do Claude Code</option>
        <option value="sonnet">Sonnet (gasta menos)</option>
        <option value="opus">Opus (o mais capaz)</option>
      </select>
    </section>
  );
}

/** Horário do daily report: sai sozinho todo dia a partir dessa hora, para quem trabalhou; dá para desligar. */
function DailyCard() {
  const { office, agents, notify, enterOffice } = useStore();
  const cur = office?.dailyHour ?? 19;
  const who = agents.find((a) => a.slug === 'gerente')?.name ?? 'O gerente';
  return (
    <section className="card stack">
      <div>
        <h3>Daily report</h3>
        <p className="muted small" style={{ margin: '4px 0 0' }}>{who} escreve sozinho, todo dia a partir deste horário, o resumo do que cada um fez. Desligado, ele só sai pelo botão no painel do {who}.</p>
      </div>
      <select aria-label="Horário do daily report" value={String(cur)} onChange={async (e) => {
        const v = Number(e.target.value);
        try { await api(`/api/offices/${office!.id}`, { method: 'PATCH', body: { dailyHour: v } }); await enterOffice(office!.id); notify(v < 0 ? 'Daily automático desligado' : `Daily automático a partir das ${v}h`); }
        catch (x) { notify((x as Error).message); }
      }}>
        {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>A partir das {h}h{h === 19 ? ' (padrão)' : ''}</option>)}
        <option value={-1}>Desligado (só pelo botão)</option>
      </select>
    </section>
  );
}

/** Squads: cada um com nome, social media e designer/produção. Grava no squads.json, que as skills e o Office leem. */
function SquadsCard() {
  const { office, clients, notify } = useStore();
  const [data, setData] = useState<{ squads: { id: string; nome: string; socialMedia: string | null; designProducao: string | null }[]; byClient: Record<string, string | null> } | null>(null);
  const [nome, setNome] = useState(''); const [sm, setSm] = useState(''); const [dp, setDp] = useState('');
  const url = `/api/offices/${office!.id}/squads`;
  const load = () => api(url).then(setData).catch(() => setData({ squads: [], byClient: {} }));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (s: { id: string; nome: string; socialMedia: string | null; designProducao: string | null }, patch: Partial<typeof s>) => {
    const next = { ...s, ...patch };
    if (next.nome.trim().length < 2 || JSON.stringify(next) === JSON.stringify(s)) return;
    try { await api(`${url}/${s.id}`, { method: 'PUT', body: { nome: next.nome, socialMedia: next.socialMedia || null, designProducao: next.designProducao || null } }); load(); }
    catch (x) { notify((x as Error).message); }
  };
  const count = (id: string) => clients.filter((c) => data?.byClient[c.id] === id && c.status === 'ativo').length;
  return (
    <section className="card stack">
      <div>
        <h3>Squads</h3>
        <p className="muted small" style={{ margin: '4px 0 0' }}>Quem atende cada grupo de clientes. Para mudar um cliente de squad, use a engrenagem do cliente. Fica no <code>squads.json</code> das skills (com histórico).</p>
      </div>
      {data?.squads.map((s) => (
        <div key={s.id} className="row gap squad-row">
          <input aria-label="Nome do squad" defaultValue={s.nome} maxLength={60} onBlur={(e) => save(s, { nome: e.target.value.trim() })} />
          <input aria-label="Social media" placeholder="Social media" defaultValue={s.socialMedia ?? ''} maxLength={60} onBlur={(e) => save(s, { socialMedia: e.target.value.trim() || null })} />
          <input aria-label="Designer e produção" placeholder="Design e produção" defaultValue={s.designProducao ?? ''} maxLength={60} onBlur={(e) => save(s, { designProducao: e.target.value.trim() || null })} />
          <span className="muted small" title="Clientes ativos neste squad">{count(s.id)} cliente(s)</span>
          <button className="icon" title="Remover o squad" onClick={async () => {
            const n = count(s.id);
            if (!confirm(n ? `Remover ${s.nome}? ${n} cliente(s) ficam sem squad.` : `Remover ${s.nome}?`)) return;
            try { await api(`${url}/${s.id}${n ? '?force=1' : ''}`, { method: 'DELETE' }); load(); } catch (x) { notify((x as Error).message); }
          }}><Trash2 size={14} /></button>
        </div>
      ))}
      <form className="row gap squad-row" onSubmit={async (e) => {
        e.preventDefault();
        try { await api(url, { body: { nome: nome.trim(), socialMedia: sm.trim() || null, designProducao: dp.trim() || null } }); setNome(''); setSm(''); setDp(''); load(); notify('Squad criado'); }
        catch (x) { notify((x as Error).message); }
      }}>
        <input value={nome} minLength={2} maxLength={60} placeholder="Novo squad (ex.: Bia & Léo)" onChange={(e) => setNome(e.target.value)} />
        <input value={sm} maxLength={60} placeholder="Social media" onChange={(e) => setSm(e.target.value)} />
        <input value={dp} maxLength={60} placeholder="Design e produção" onChange={(e) => setDp(e.target.value)} />
        <button className="primary small" disabled={nome.trim().length < 2}><Plus size={13} /> Criar</button>
      </form>
    </section>
  );
}

function RoomsCard() {
  const { office, rooms, notify, layout, members, user } = useStore();
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('');
  const isOwner = office?.role === 'dono';
  /** Dá a sala para uma pessoa (ou tira, com null) e mobilia para os funcionários dela, se ainda estiver vazia. */
  const setRoomOwner = async (roomId: string, ownerId: string | null) => {
    try {
      await api(`${url}/${roomId}`, { method: 'PATCH', body: { ownerId } });
      await reload();
      await useStore.getState().reload('members');
      if (!ownerId) return notify('A sala ficou sem dono.');
      const seats = furnishPersonalRoom(roomId);
      const who = ownerId === user?.id ? 'sua' : `de ${members.find((m) => m.id === ownerId)?.name ?? 'quem você escolheu'}`;
      notify(`A sala agora é ${who}${seats ? `, com ${seats} lugares para os funcionários` : ''}.`);
    } catch (x) { notify((x as Error).message); }
  };
  const [emoji, setEmoji] = useState('🚪');
  const [floor, setFloor] = useState(FLOORS[0]);
  const [wall, setWall] = useState<WallType>('alvenaria');
  const url = `/api/offices/${office!.id}/rooms`;
  const reload = () => useStore.getState().reload('rooms');
  return (
    <section className="card stack">
      <div>
        <h3>Salas</h3>
        <p className="muted small" style={{ margin: '4px 0 0' }}>Salas novas entram a leste do prédio, com porta para a área vizinha, ou onde você desenhar na Planta do modo Decorar (<kbd>X</kbd>). A sala de uma pessoa ganha a mesa dela e bancadas: os funcionários que ela estiver usando trabalham ali.</p>
      </div>
      {rooms.map((r) => (
        <div key={r.id} className="member">
          {!isOwner && <span className="row gap" style={{ flex: 1 }}>{r.emoji} {r.name}</span>}
          {isOwner && <EmojiPicker value={r.emoji} label={`Ícone de ${r.name}`} onChange={async (v) => {
            if (v === r.emoji) return;
            try { await api(`${url}/${r.id}`, { method: 'PATCH', body: { emoji: v } }); await reload(); } catch (x) { notify((x as Error).message); }
          }} />}
          {isOwner && <input aria-label="Nome da sala" defaultValue={r.name} maxLength={40} onBlur={async (e) => {
            const v = e.target.value.trim();
            if (v.length < 2 || v === r.name) return;
            try { await api(`${url}/${r.id}`, { method: 'PATCH', body: { name: v } }); await reload(); } catch (x) { notify((x as Error).message); }
          }} />}
          {isOwner ? (
            <select aria-label={`De quem é ${r.name}`} title="De quem é a sala" value={r.ownerId ?? ''} onChange={(e) => setRoomOwner(r.id, e.target.value || null)}>
              <option value="">Sala de todos</option>
              {members.map((m) => <option key={m.id} value={m.id}>Sala de {m.name}</option>)}
            </select>
          ) : r.ownerId === user?.id ? (
            <button className="small" onClick={() => setRoomOwner(r.id, null)}>Devolver</button>
          ) : !r.ownerId ? (
            <button className="small" onClick={() => setRoomOwner(r.id, user!.id)}>Ficar com esta sala</button>
          ) : <span className="muted small">de {members.find((m) => m.id === r.ownerId)?.name ?? '—'}</span>}
          {isOwner && <button className="icon" title="Remover a sala" onClick={async () => {
            const room = ROOMS.find((x) => x.id === r.id);
            if (!confirm(`Remover ${r.name}? A decoração de dentro sai junto.`)) return;
            try {
              await api(`${url}/${r.id}`, { method: 'DELETE' });
              if (room && layout?.length) await api(`/api/offices/${office!.id}/layout`, { method: 'PUT', body: { items: layout.filter((i) => !(i.x >= room.x0 && i.x < room.x1 && i.z >= room.z0 && i.z < room.z1)) } });
              await reload();
            } catch (x) { notify((x as Error).message); }
          }}><Trash2 size={14} /></button>}
        </div>
      ))}
      {isOwner && rooms.length < MAX_CUSTOM_ROOMS && (
        <form className="stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await api(url, { body: { name, emoji, floor, ownerId: owner || null } });
            await reload();
            if (wall !== 'alvenaria') await applyWall(wallsOfRoom(r.id), wall);
            let seats = 0;
            if (owner) { await useStore.getState().reload('members'); seats = furnishPersonalRoom(r.id); }
            setName('');
            setOwner('');
            notify(`${r.name} pronta${seats ? `, com ${seats} lugares para os funcionários` : ''}`);
          } catch (x) { notify((x as Error).message); }
        }}>
          <div className="row gap">
            <label>Ícone<EmojiPicker value={emoji} onChange={setEmoji} /></label>
            <label style={{ flex: 1 }}>Nova sala<input value={name} minLength={2} maxLength={40} placeholder="Estúdio de podcast" onChange={(e) => setName(e.target.value)} /></label>
            <label>De quem<select value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Todos</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <label>Paredes<select value={wall} onChange={(e) => setWall(e.target.value as WallType)}>{WALL_TYPES.map((t) => <option key={t} value={t}>{WALL_LABEL[t]}</option>)}</select></label>
          </div>
          <div className="row between">
            <div className="av-swatches">{FLOORS.map((c) => <button type="button" key={c} className={floor === c ? 'on' : ''} style={{ background: c }} title="Cor do piso" onClick={() => setFloor(c)} />)}</div>
            <button className="primary small" disabled={name.trim().length < 2}><Plus size={13} /> Criar sala</button>
          </div>
        </form>
      )}
    </section>
  );
}

function AccountCard({ onLogout }: { onLogout(): void }) {
  const notify = useStore((s) => s.notify);
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  return (
    <section className="card stack">
      <h3>Minha conta</h3>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api('/api/auth/senha', { body: { current, pin } });
          setCurrent('');
          setPin('');
          notify('Senha trocada. Os outros aparelhos saíram da conta.');
        } catch (x) { notify((x as Error).message); }
      }}>
        <div className="row gap">
          <label style={{ flex: 1 }}>Senha atual<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
          <label style={{ flex: 1 }}>Senha nova<input type="password" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value)} /></label>
        </div>
        <div className="row between">
          <button type="button" className="small" onClick={async () => {
            try {
              await api('/api/auth/sair-de-todos', { body: {} });
            } finally {
              onLogout();
            }
          }}>Sair de todos os aparelhos</button>
          <button className="primary" disabled={!current || pin.length < 8}>Trocar senha</button>
        </div>
      </form>
    </section>
  );
}

interface BackupInfo { dir: string; items: { name: string; size: number; at: string }[]; error: string | null }

function BackupCard() {
  const office = useStore((s) => s.office)!;
  const notify = useStore((s) => s.notify);
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<BackupInfo>(`/api/offices/${office.id}/backups`).then(setInfo);
  useEffect(() => { load().catch(() => { /* o cartão fica sem a lista */ }); }, [office.id]);
  const last = info?.items[0];
  return (
    <section className="card stack">
      <div className="row between">
        <h3>Backup do banco</h3>
        <button className="small" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            const r = await api(`/api/offices/${office.id}/backups`, { body: {} });
            notify(r.errors.length ? 'Backup feito, mas a segunda cópia falhou' : 'Backup feito');
            await load();
          } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
        }}>{busy ? 'Fazendo…' : 'Fazer backup agora'}</button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Sai sozinho uma vez por dia com o Office aberto e guarda os últimos 14. Inclui demandas, clientes, financeiro e contas. Os arquivos dos clientes ficam nas pastas deles.
      </p>
      <p className="small" style={{ margin: 0 }}>{last ? `Último: ${new Date(last.at).toLocaleString('pt-BR')} · ${(last.size / 1048576).toFixed(1)} MB · ${info!.items.length} ${info!.items.length === 1 ? 'guardado' : 'guardados'}` : 'Nenhum backup ainda.'}</p>
      {info && <code className="small truncate">{info.dir}</code>}
      {info?.error && <p className="auth-error" role="alert">{info.error}</p>}
    </section>
  );
}

export function Activity() {
  const office = useStore((s) => s.office);
  const jobs = useStore((s) => s.jobs);
  const demands = useStore((s) => s.demands);
  const { members, agents } = useStore();
  const [items, setItems] = useState<{ id: number; actor: string; action: string; detail: string; at: string }[]>([]);
  useEffect(() => { api(`/api/offices/${office!.id}/activity`).then(setItems); }, [office, jobs, demands]);
  const who = (actor: string) => {
    const [k, id] = actor.split(':');
    if (k === 'user') return members.find((m) => m.id === id)?.name ?? 'alguém';
    if (k === 'agent') return agents.find((a) => a.slug === id)?.name ?? id;
    return actor === 'engine' ? 'Engine de vídeo' : actor;
  };
  return (
    <div style={{ maxWidth: 760 }}>
      {items.length === 0 && <div className="empty">Ainda nada por aqui.</div>}
      {items.map((i) => (
        <div key={i.id} className="act">
          <small>{new Date(i.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</small>
          <span><b>{who(i.actor)}</b> {i.action} {i.detail && <em>{i.detail}</em>}</span>
        </div>
      ))}
    </div>
  );
}

/** As skills deste escritório: histórico sempre ligado, importação e a cópia remota da agência. */
function SkillsCard() {
  const office = useStore((s) => s.office)!;
  const notify = useStore((s) => s.notify);
  const base = `/api/offices/${office.id}/skills`;
  const [st, setSt] = useState<SkillsState | null>(null);
  const [from, setFrom] = useState('');
  const [remote, setRemote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<SkillsState>(`${base}/estado`).then((s) => { setSt(s); setRemote(s.remote ?? ''); }).catch(() => setSt(null)); }, [base]);
  const go = async (path: string, body: unknown, ok: string, method: 'POST' | 'PUT' = 'POST') => {
    setBusy(true);
    try { const r = await api<{ state: SkillsState }>(`${base}/${path}`, { method, body }); setSt(r.state); notify(ok); } catch (e) { notify((e as Error).message); }
    setBusy(false);
  };
  if (!st) return null;
  return (
    <section className="card stack">
      <h3>Skills do escritório</h3>
      <code className="small truncate">{st.dir}</code>
      <p className="small" style={{ margin: 0 }}>{st.skills.length} skill(s){st.last ? ` · último registro ${st.last.ref}: ${st.last.subject}` : ''}</p>
      {!st.history && <div className="row gap"><span className="auth-error small">Sem histórico: uma mudança não teria como ser desfeita.</span><button className="small" disabled={busy} onClick={() => go('historico', {}, 'Histórico ligado')}>Ligar o histórico</button></div>}
      {st.pending > 0 && <p className="muted small" style={{ margin: 0 }}>{st.pending} arquivo(s) mudados fora do Office, ainda sem registro.</p>}
      <div className="row gap"><PathField value={from} onChange={setFrom} placeholder="Pasta com skills para trazer" title="Importar skills" />
        <button className="small" disabled={busy || !from} onClick={() => go('importar', { from }, 'Skills importadas (as que já existiam ficaram como estão)')}>Importar</button></div>
      <div className="row gap"><input value={remote} onChange={(e) => setRemote(e.target.value)} placeholder="Repositório privado (https://… ou git@…)" />
        <button className="small" disabled={busy} onClick={() => go('remoto', { url: remote.trim() || null }, remote.trim() ? 'Cópia remota ligada' : 'Cópia remota desligada', 'PUT')}>Salvar</button>
        {st.remote && <button className="small" disabled={busy} onClick={() => go('enviar', {}, 'Skills enviadas')}>Enviar agora{st.unpushed ? ` (${st.unpushed})` : ''}</button>}</div>
      <p className="muted small" style={{ margin: 0 }}>O acesso ao repositório é o desta máquina (gerenciador de credenciais). Não coloque senha nem token no endereço.</p>
    </section>
  );
}
