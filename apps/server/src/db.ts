import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';

mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(path.join(config.dataDir, 'office.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

const MIGRATIONS: string[] = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, color TEXT NOT NULL,
     pin_hash TEXT, created_at TEXT NOT NULL);
   CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL);
   CREATE TABLE offices (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL, extra_dirs TEXT NOT NULL DEFAULT '[]',
     theme TEXT NOT NULL, invite_code TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
   CREATE TABLE office_members (
     office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL, PRIMARY KEY (office_id, user_id));
   CREATE TABLE clients (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     name TEXT NOT NULL, folder TEXT, monthly_fee REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ativo', color TEXT NOT NULL);
   CREATE TABLE demands (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     client_id TEXT REFERENCES clients(id) ON DELETE SET NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
     kind TEXT NOT NULL, status TEXT NOT NULL, priority TEXT NOT NULL, assignee TEXT, due_date TEXT,
     tracked_seconds INTEGER NOT NULL DEFAULT 0, timer_started_at TEXT, position REAL NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE TABLE events (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     title TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, kind TEXT NOT NULL,
     client_id TEXT REFERENCES clients(id) ON DELETE SET NULL, demand_id TEXT REFERENCES demands(id) ON DELETE SET NULL, room TEXT);
   CREATE TABLE transactions (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     client_id TEXT REFERENCES clients(id) ON DELETE SET NULL, kind TEXT NOT NULL, category TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '', amount REAL NOT NULL, date TEXT NOT NULL, paid INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE agents (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     slug TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, room TEXT NOT NULL, color TEXT NOT NULL,
     skills TEXT NOT NULL, tools TEXT NOT NULL, persona TEXT NOT NULL, allowed_tools TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'livre', UNIQUE (office_id, slug));
   CREATE TABLE jobs (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, demand_id TEXT REFERENCES demands(id) ON DELETE SET NULL,
     prompt TEXT NOT NULL, status TEXT NOT NULL, session_id TEXT, cost_usd REAL NOT NULL DEFAULT 0,
     created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE TABLE job_messages (
     id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
     role TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL);
   CREATE TABLE timelines (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     demand_id TEXT REFERENCES demands(id) ON DELETE SET NULL, name TEXT NOT NULL, json TEXT NOT NULL,
     base_dir TEXT NOT NULL, output TEXT, render_status TEXT, updated_at TEXT NOT NULL);
   CREATE TABLE activity (
     id INTEGER PRIMARY KEY AUTOINCREMENT, office_id TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
   CREATE INDEX demands_office ON demands(office_id, status);
   CREATE INDEX jobs_office ON jobs(office_id, status);
   CREATE INDEX job_messages_job ON job_messages(job_id, created_at);`,
  // v0.2.5: mesa própria por pessoa (uma mesa tem um dono só por escritório)
  `ALTER TABLE office_members ADD COLUMN desk TEXT;
   CREATE UNIQUE INDEX office_members_desk ON office_members(office_id, desk) WHERE desk IS NOT NULL;`,
  // v0.3.0: ferramentas criativas (servidores MCP) por funcionário
  `ALTER TABLE agents ADD COLUMN mcp TEXT NOT NULL DEFAULT '[]';`,
  // v0.3.1: ferramentas que o funcionário usa ao vivo (o app abre na tela)
  `ALTER TABLE agents ADD COLUMN live TEXT NOT NULL DEFAULT '[]';
   UPDATE agents SET live = '["photocraft"]' WHERE slug = 'designer';
   UPDATE agents SET live = '["filmcraft"]' WHERE slug = 'editor-de-video';`,
  // v0.3.4: decoração do mapa editável (sem linha = decoração padrão)
  `CREATE TABLE office_layout (
     office_id TEXT PRIMARY KEY REFERENCES offices(id) ON DELETE CASCADE,
     json TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL);`,
  // v0.4: briefing do cliente, modo de aprovação e a esteira das demandas
  `ALTER TABLE clients ADD COLUMN briefing TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE clients ADD COLUMN approval_mode TEXT NOT NULL DEFAULT 'humano';
   ALTER TABLE demands ADD COLUMN pipeline TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE demands ADD COLUMN stage TEXT;
   ALTER TABLE demands ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE demands ADD COLUMN stage_log TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE demands ADD COLUMN review_rounds INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE jobs ADD COLUMN stage TEXT;`,
  // v0.4.3: planta 1,5× maior e aberta (plan 2); as decorações salvas na planta antiga são convertidas abaixo
  `ALTER TABLE office_layout ADD COLUMN plan INTEGER NOT NULL DEFAULT 1;`,
  // v0.5: publicação agendada das demandas prontas
  `ALTER TABLE demands ADD COLUMN publish TEXT;`,
  // v0.5.4: envio do trabalho aprovado para o Drive
  `ALTER TABLE offices ADD COLUMN drive_root TEXT;
   ALTER TABLE clients ADD COLUMN drive_folder TEXT;`,
  // v0.6: login seguro (sessões com validade e só o hash no banco, todo mundo entra de novo) e backup
  `ALTER TABLE users ADD COLUMN must_change_pin INTEGER NOT NULL DEFAULT 0;
   DELETE FROM sessions;
   ALTER TABLE sessions ADD COLUMN expires_at TEXT NOT NULL DEFAULT '';
   CREATE TABLE pin_resets (
     user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL);
   UPDATE offices SET invite_code = hex(randomblob(6));
   ALTER TABLE offices ADD COLUMN backup_dir TEXT;`,
  // v0.7: processos da casa, funcionário dentro da pasta do cliente e sessão contínua por peça
  `ALTER TABLE demands ADD COLUMN process TEXT;
   ALTER TABLE jobs ADD COLUMN cwd TEXT;
   ALTER TABLE jobs ADD COLUMN turn_started_at TEXT;`,
  // v0.8: nicho do cliente, para o moodboard e a biblioteca de referências
  `ALTER TABLE clients ADD COLUMN niche TEXT;`,
  // v0.9: salas novas, funcionários novos e aparência dos avatares
  `CREATE TABLE office_rooms (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     name TEXT NOT NULL, emoji TEXT NOT NULL, floor TEXT NOT NULL, slot INTEGER NOT NULL, UNIQUE (office_id, slot));
   ALTER TABLE users ADD COLUMN look TEXT;
   ALTER TABLE agents ADD COLUMN look TEXT;
   ALTER TABLE agents ADD COLUMN seat TEXT;
   ALTER TABLE agents ADD COLUMN base TEXT;
   ALTER TABLE offices ADD COLUMN walls TEXT NOT NULL DEFAULT '{}';`,
  // v0.10: conversa contínua por cliente e aprendizados para aprovar
  `ALTER TABLE clients ADD COLUMN session_id TEXT;
   ALTER TABLE clients ADD COLUMN session_dirs TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE clients ADD COLUMN session_cost REAL NOT NULL DEFAULT 0;
   ALTER TABLE jobs ADD COLUMN client_id TEXT;
   ALTER TABLE jobs ADD COLUMN session_cost REAL NOT NULL DEFAULT 0;
   UPDATE jobs SET client_id = (SELECT client_id FROM demands WHERE demands.id = jobs.demand_id) WHERE stage IS NOT NULL;
   CREATE TABLE learnings (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE, client_id TEXT, demand_id TEXT,
     agent_id TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pendente', created_at TEXT NOT NULL);`,
  // v0.11: quem escreveu cada mensagem da conversa (o escritório é de mais de uma pessoa)
  `ALTER TABLE job_messages ADD COLUMN author TEXT;
   CREATE TABLE content_posts (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, demand_id TEXT REFERENCES demands(id) ON DELETE SET NULL,
     date TEXT NOT NULL, format TEXT NOT NULL, theme TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
     number INTEGER, status TEXT NOT NULL DEFAULT 'planejado', tunning TEXT, files TEXT NOT NULL DEFAULT '[]',
     updated_at TEXT NOT NULL, updated_by TEXT);
   CREATE INDEX content_posts_client ON content_posts(office_id, client_id, date);
   CREATE TABLE skill_changes (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE, learning_ids TEXT NOT NULL,
     status TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', edits TEXT NOT NULL DEFAULT '[]', error TEXT, commit_ref TEXT,
     created_at TEXT NOT NULL, decided_by TEXT);`,
  // v0.13: entrega da peça — pasta de trabalho, arquivos finais e histórico de entregas no Drive
  `ALTER TABLE content_posts ADD COLUMN work_dir TEXT;
   ALTER TABLE content_posts ADD COLUMN finals TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE content_posts ADD COLUMN deliveries TEXT NOT NULL DEFAULT '[]';`,
  // v0.14: gestão mensal do squad — checklist por cliente e mês, dias de post do cliente e trocas de nome desfazíveis
  `CREATE TABLE client_months (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, month TEXT NOT NULL,
     checks TEXT NOT NULL DEFAULT '{}', note TEXT NOT NULL DEFAULT '', updated_at TEXT, updated_by TEXT,
     UNIQUE (office_id, client_id, month));
   CREATE TABLE folder_renames (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE, client_id TEXT NOT NULL,
     month TEXT NOT NULL, renames TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT, undone_at TEXT);
   ALTER TABLE clients ADD COLUMN post_days TEXT NOT NULL DEFAULT '[1,3,5]';`,
  // v0.15: agenda da social media — dia e hora em que o post foi agendado
  `ALTER TABLE content_posts ADD COLUMN scheduled_at TEXT;`,
  // v0.16: funcionário de IA = uma sessão, sempre de um cliente ou projeto
  `CREATE TABLE workers (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, name TEXT NOT NULL, color TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'titular', parent_id TEXT, state TEXT NOT NULL DEFAULT 'copa', room TEXT NOT NULL DEFAULT 'copa',
     created_at TEXT NOT NULL, created_by TEXT, archived_at TEXT, handoff TEXT);
   CREATE INDEX workers_client ON workers(office_id, client_id, archived_at);
   ALTER TABLE jobs ADD COLUMN worker_id TEXT;
   ALTER TABLE clients ADD COLUMN kind TEXT NOT NULL DEFAULT 'cliente';`,
  // v0.16: conversa direta entre as pessoas da equipe
  `CREATE TABLE direct_messages (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     from_user TEXT NOT NULL, to_user TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT);
   CREATE INDEX direct_messages_pair ON direct_messages(office_id, from_user, to_user, created_at);`,
  // v0.16: pedidos de ajudante (outra sessão para uma tarefa em paralelo, só com aprovação)
  `CREATE TABLE helper_requests (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, worker_id TEXT NOT NULL, job_id TEXT NOT NULL,
     task TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pendente', helper_id TEXT,
     created_at TEXT NOT NULL, decided_by TEXT);`,
  // sessões arquivadas: só saem da lista; o arquivo da sessão continua onde está
  `CREATE TABLE archived_sessions (
     client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, session_id TEXT NOT NULL,
     archived_at TEXT NOT NULL, archived_by TEXT, PRIMARY KEY (client_id, session_id));`,
  // medidor de consumo: tamanho da conversa (tokens) no último passo
  `ALTER TABLE jobs ADD COLUMN context_tokens INTEGER;`,
  // modelo próprio da tarefa (o daily report roda no Sonnet); vazio = o padrão do Claude Code
  `ALTER TABLE jobs ADD COLUMN model TEXT;`,
  // limite da assinatura do Claude (janela de 5 h e semana), como o Claude Code informa a cada rodada
  `CREATE TABLE usage_snapshots (at TEXT NOT NULL, five_hour REAL, seven_day REAL, five_hour_resets TEXT, seven_day_resets TEXT);
   CREATE INDEX usage_snapshots_at ON usage_snapshots(at);`,
  // planta: posição e tamanho próprios de cada sala nova (vazio = a posição do slot)
  `ALTER TABLE office_rooms ADD COLUMN x0 REAL;
   ALTER TABLE office_rooms ADD COLUMN z0 REAL;
   ALTER TABLE office_rooms ADD COLUMN x1 REAL;
   ALTER TABLE office_rooms ADD COLUMN z1 REAL;`,
  // planta: posição e tamanho das salas originais (sem linha = a planta de sempre)
  `CREATE TABLE base_rooms (office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE, room_id TEXT NOT NULL,
     x0 REAL NOT NULL, z0 REAL NOT NULL, x1 REAL NOT NULL, z1 REAL NOT NULL, PRIMARY KEY (office_id, room_id));`,
  // modelo dos funcionários (sonnet para gastar menos do limite de um plano Pro)
  `ALTER TABLE offices ADD COLUMN default_model TEXT;`,
  // modelo escolhido na conversa de cada cliente
  `ALTER TABLE clients ADD COLUMN model TEXT;`,
  // tarefa arquivada no painel do funcionário: sai da lista, nada é apagado
  `ALTER TABLE jobs ADD COLUMN archived_at TEXT;`,
  // sessões do cliente (23/11/2026): cada titular é uma sessão com a sua conversa do Claude Code, e um cliente pode ter
  // várias abertas; a demanda lembra em que sessão nasceu. A sessão atual de cada cliente passa para o titular mais novo.
  `ALTER TABLE workers ADD COLUMN session_id TEXT;
   ALTER TABLE workers ADD COLUMN session_cost REAL NOT NULL DEFAULT 0;
   ALTER TABLE workers ADD COLUMN title TEXT;
   ALTER TABLE demands ADD COLUMN worker_id TEXT;
   UPDATE workers SET session_id = (SELECT c.session_id FROM clients c WHERE c.id = workers.client_id),
     session_cost = COALESCE((SELECT c.session_cost FROM clients c WHERE c.id = workers.client_id), 0)
   WHERE role = 'titular' AND archived_at IS NULL
     AND id = (SELECT w2.id FROM workers w2 WHERE w2.client_id = workers.client_id AND w2.role = 'titular' AND w2.archived_at IS NULL ORDER BY w2.created_at DESC LIMIT 1);`,
  `CREATE TABLE codex_sessions (
     id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
     title TEXT NOT NULL, thread TEXT, context_digest TEXT);
   CREATE INDEX codex_sessions_client ON codex_sessions(client_id);
   CREATE TABLE codex_turns (
     seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES codex_sessions(id) ON DELETE CASCADE,
     prompt TEXT NOT NULL, answer TEXT NOT NULL);
   CREATE INDEX codex_turns_session ON codex_turns(session_id,seq);`,
  `ALTER TABLE workers ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude' CHECK(provider IN ('claude','codex'));`,
  // pedido de comando (git push, gh repo create): o funcionário pede, uma pessoa aprova e o Office executa
  `ALTER TABLE helper_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'ajudante';
   ALTER TABLE helper_requests ADD COLUMN command TEXT;`,
  // cérebros: pastas de notas (cofres do Obsidian) ligadas ao escritório; as notas continuam na pasta do usuário
  `CREATE TABLE cerebros (id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     name TEXT NOT NULL, path TEXT NOT NULL, created_at TEXT NOT NULL);`,
  // horário do daily report escolhido pelo dono (vazio = 19h; -1 = desligado)
  `ALTER TABLE offices ADD COLUMN daily_hour INTEGER;`,
  // v0.15.79: sala de uma pessoa (os funcionários que ela usa trabalham ali)
  `ALTER TABLE office_rooms ADD COLUMN owner_id TEXT;`,
  // v0.15.102: desfazer a troca de nomes devolve também o que mudou nos posts (data, número, carrossel juntado)
  `ALTER TABLE folder_renames ADD COLUMN posts TEXT NOT NULL DEFAULT '[]';`,
  // apresentação do mês enviada ao cliente por link: o que foi no envio, e a resposta de cada post
  `ALTER TABLE content_posts ADD COLUMN approved_at TEXT;
   CREATE TABLE presentations (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, month TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
     posts TEXT NOT NULL DEFAULT '[]', answers TEXT NOT NULL DEFAULT '[]', sent_at TEXT, sent_by TEXT, answered_at TEXT,
     UNIQUE (office_id, client_id, month));`,
  // página Tasks: o quadro manual da equipe. `demands` segue sendo o registro interno dos pedidos feitos à IA
  `CREATE TABLE tasks (
     id TEXT PRIMARY KEY, office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
     client_id TEXT REFERENCES clients(id) ON DELETE SET NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
     kind TEXT NOT NULL DEFAULT 'outro', process TEXT, status TEXT NOT NULL DEFAULT 'a_fazer', priority TEXT NOT NULL DEFAULT 'media',
     assignee TEXT, due_date TEXT, position REAL NOT NULL DEFAULT 0, paused_at TEXT, archived_at TEXT,
     worker_id TEXT, sent_text TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE INDEX tasks_office ON tasks(office_id, archived_at, status);`,
];

db.exec('CREATE TABLE IF NOT EXISTS _migrations (n INTEGER PRIMARY KEY)');
const done = (db.prepare('SELECT COALESCE(MAX(n), 0) AS n FROM _migrations').get() as { n: number }).n;
MIGRATIONS.slice(done).forEach((sql, i) => {
  db.exec('BEGIN');
  try {
    db.exec(sql);
    db.prepare('INSERT INTO _migrations (n) VALUES (?)').run(done + i + 1);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
});

/**
 * Leva uma decoração da planta antiga (36 × 24 m, x de -18 a 18 e z de -12 a 12) para a atual (54 × 36 m).
 * Tudo cresce 1,5×, menos a distância até a linha de parede mais próxima: o que estava encostado
 * numa parede continua encostado nela.
 */
function toPlan2(items: { x: number; z: number; wall?: string }[]) {
  const snap = (v: number, lines: number[]) => {
    const l = lines.reduce((a, b) => (Math.abs(v - b) < Math.abs(v - a) ? b : a));
    return Math.round((Math.abs(v - l) < 1.3 ? l * 1.5 + (v - l) : v * 1.5) * 100) / 100;
  };
  return items.map((it) => {
    if (it.wall === 'fundo') return { ...it, x: snap(it.x, [-18, -6, 6, 18]), z: -18 + 0.08 };
    if (it.wall === 'esquerda') return { ...it, x: -27 + 0.08, z: snap(it.z, [-12, -2, 5, 12]) };
    return { ...it, x: snap(it.x, [-18, -6, 6, 18]), z: snap(it.z, [-12, -2, 5, 12]) };
  });
}
for (const row of db.prepare('SELECT office_id, json FROM office_layout WHERE plan = 1').all() as { office_id: string; json: string }[])
  db.prepare('UPDATE office_layout SET json = ?, plan = 2 WHERE office_id = ?').run(JSON.stringify(toPlan2(JSON.parse(row.json))), row.office_id);

export const now = () => new Date().toISOString();

type Row = Record<string, unknown>;
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Colunas guardadas como JSON e booleanos guardados como 0/1. */
const JSON_COLS = new Set(['extra_dirs', 'theme', 'skills', 'tools', 'allowed_tools', 'mcp', 'live', 'json', 'briefing', 'pipeline', 'stage_log', 'publish', 'look', 'seat', 'walls', 'session_dirs', 'files', 'learning_ids', 'edits', 'finals', 'deliveries', 'checks', 'post_days', 'renames', 'posts', 'answers']);
const BOOL_COLS = new Set(['paid', 'auto', 'must_change_pin']);

export function fromRow<T>(row: Row | undefined): T | undefined {
  if (!row) return undefined;
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    out[camel(k)] = JSON_COLS.has(k) && typeof v === 'string' ? JSON.parse(v) : BOOL_COLS.has(k) ? !!v : v;
  }
  return out as T;
}

function toCols(obj: Row) {
  const cols: string[] = [];
  const vals: (string | number | null)[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    const c = snake(k);
    cols.push(c === 'end' ? '"end"' : c);
    vals.push(JSON_COLS.has(c) ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : (v as string | number | null));
  }
  return { cols, vals };
}

export function insert(table: string, obj: Row) {
  const { cols, vals } = toCols(obj);
  db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
}

export function update(table: string, id: string, patch: Row) {
  const { cols, vals } = toCols(patch);
  if (!cols.length) return;
  db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...vals, id);
}

export function all<T>(sql: string, ...params: (string | number | null)[]): T[] {
  return (db.prepare(sql).all(...params) as Row[]).map((r) => fromRow<T>(r)!);
}

export function one<T>(sql: string, ...params: (string | number | null)[]): T | undefined {
  return fromRow<T>(db.prepare(sql).get(...params) as Row | undefined);
}

export function logActivity(officeId: string, actor: string, action: string, detail = '') {
  db.prepare('INSERT INTO activity (office_id, actor, action, detail, at) VALUES (?, ?, ?, ?, ?)').run(officeId, actor, action, detail, now());
}
