import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { hostname } from 'node:os';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { User } from '@office/shared';
import { db, one, now } from './db.ts';
import { config } from './config.ts';

export const MIN_PIN = 8;
const SESSION_DAYS = 30;
const RESET_HOURS = 24;

export function hashPin(pin: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pin, salt, 32).toString('hex')}`;
}

export function checkPin(pin: string, stored: string) {
  const [salt, hash] = stored.split(':');
  const a = Buffer.from(hash, 'hex');
  const b = scryptSync(pin, salt, 32);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** O banco guarda só o hash: quem ler uma cópia dele não consegue usar as sessões. */
const digest = (s: string) => createHash('sha256').update(s).digest('hex');

export function createSession(userId: string) {
  const token = randomBytes(24).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(digest(token), userId, now(), expires);
  return token;
}

export function userFromToken(token: string | undefined) {
  if (!token) return undefined;
  return one<User>(
    'SELECT u.id, u.name, u.color, u.look, u.must_change_pin, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?',
    digest(token), now(),
  );
}

export const revokeSession = (token: string) => db.prepare('DELETE FROM sessions WHERE token = ?').run(digest(token));

/** Encerra as sessões da pessoa; `except` mantém a do aparelho que pediu. */
export function revokeSessions(userId: string, except?: string) {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(userId, except ? digest(except) : '');
}

export const purgeSessions = () => db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());

// ---------------- redefinição de senha ----------------

/** Código de uso único que o dono passa para a pessoa; vale 24 h e o banco guarda só o hash. */
export function createResetCode(userId: string) {
  const code = randomBytes(6).toString('hex').toUpperCase();
  const expires = new Date(Date.now() + RESET_HOURS * 3_600_000).toISOString();
  db.prepare('INSERT INTO pin_resets (user_id, code_hash, expires_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at')
    .run(userId, digest(code), expires);
  return code;
}

export function checkResetCode(userId: string, code: string) {
  return !!one('SELECT user_id FROM pin_resets WHERE user_id = ? AND code_hash = ? AND expires_at > ?', userId, digest(code.trim().toUpperCase()), now());
}

export function setPin(userId: string, pin: string) {
  db.prepare('UPDATE users SET pin_hash = ?, must_change_pin = 0 WHERE id = ?').run(hashPin(pin), userId);
  db.prepare('DELETE FROM pin_resets WHERE user_id = ?').run(userId);
}

// ---------------- tentativas erradas ----------------

const WINDOW_MS = 15 * 60_000;
const fails = new Map<string, { n: number; until: number }>();
const limitOf = (key: string) => (key.startsWith('ip:') ? 30 : 5);

/** Chaves de contagem: o endereço e a combinação nome + endereço (assim um estranho não trava a conta de alguém). */
export const attemptKeys = (req: FastifyRequest, name?: string) => {
  const ip = clientIp(req);
  return [`ip:${ip}`, ...(name ? [`nome:${name.toLowerCase()}@${ip}`] : [])];
};

export function blocked(keys: string[]) {
  const t = Date.now();
  return keys.some((k) => {
    const f = fails.get(k);
    if (f && f.until <= t) fails.delete(k);
    return !!f && f.until > t && f.n >= limitOf(k);
  });
}

export function noteFail(keys: string[]) {
  const t = Date.now();
  for (const k of keys) {
    const f = fails.get(k);
    fails.set(k, { n: f && f.until > t ? f.n + 1 : 1, until: t + WINDOW_MS });
  }
}

/** O contador do endereço só zera sozinho: entrar na própria conta não libera mais tentativas nas outras. */
export const clearFails = (keys: string[]) => { for (const k of keys) if (!k.startsWith('ip:')) fails.delete(k); };

export const resetAttempts = () => fails.clear();

// ---------------- origem da requisição ----------------

const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

/**
 * Acesso externo pelo túnel (Cloudflare Tunnel): os endereços públicos do Office e se o Cloudflare Access (login Google)
 * é obrigatório. Vem de `OFFICE_HOSTS` e de `<dados>/acesso-externo.json` ({ "hosts": ["office.exemplo.com"], "exigirAccess": true }).
 */
let cached: { at: number; value: { hosts: string[]; requireAccess: boolean } } | null = null;
export function externalAccess(): { hosts: string[]; requireAccess: boolean } {
  // lido a cada poucos segundos: muda sem reiniciar o Office e não pesa em cada requisição
  if (cached && Date.now() - cached.at < 5000) return cached.value;
  let file: { hosts?: unknown; exigirAccess?: unknown } = {};
  try {
    file = JSON.parse(readFileSync(path.join(config.dataDir, 'acesso-externo.json'), 'utf8'));
  } catch { /* sem arquivo: sem túnel */ }
  const hosts = [
    ...(process.env.OFFICE_HOSTS ?? '').split(','),
    ...(Array.isArray(file.hosts) ? file.hosts.filter((h): h is string => typeof h === 'string') : []),
  ].map((s) => s.trim().toLowerCase()).filter(Boolean);
  cached = { at: Date.now(), value: { hosts: [...new Set(hosts)], requireAccess: file.exigirAccess !== false } };
  return cached.value;
}
export const resetExternalAccess = () => { cached = null; };

const hostOf = (header: string | undefined) => (header ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();

/**
 * Chegou pelo túnel? O Cloudflare sempre põe `cf-ray` e `cf-connecting-ip`, e quem está de fora não consegue tirá-los.
 * Pelo túnel a conexão vem do `cloudflared`, em 127.0.0.1: sem essa conferência, todo acesso de fora pareceria local.
 */
export const viaTunnel = (req: FastifyRequest) =>
  !!(req.headers['cf-ray'] || req.headers['cf-connecting-ip'] || req.headers['cdn-loop']) || externalAccess().hosts.includes(hostOf(req.headers.host));

export function clientIp(req: FastifyRequest) {
  const socketIp = req.socket.remoteAddress ?? '';
  if (!LOOPBACK.includes(socketIp)) return socketIp;
  // pelo túnel: o endereço que o Cloudflare viu (ele sobrescreve esse cabeçalho, ninguém de fora o falsifica)
  const cf = String(req.headers['cf-connecting-ip'] ?? '').trim();
  if (cf) return cf;
  // atrás do proxy do Vite (dev): vale o último endereço da lista, o que o proxy acrescentou; os anteriores vêm do cliente
  const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean).pop();
  return fwd || socketIp;
}

/** Quem está no próprio computador que roda o Office. Pelo túnel, nunca. */
export const isLocal = (req: FastifyRequest) => !viaTunnel(req) && LOOPBACK.includes(clientIp(req));

/**
 * Só atende por endereço IP, pelo nome desta máquina ou por nomes da VPN. Sem isso, um site malicioso aberto
 * neste computador poderia apontar o próprio domínio para 127.0.0.1 (DNS rebinding) e falar com o Office como se fosse local.
 */
export function hostAllowed(header: string | undefined) {
  if (!header) return false;
  const h = hostOf(header);
  const me = hostname().toLowerCase();
  return isIP(h) !== 0 || h === 'localhost' || h === me || h === `${me}.local` || h.endsWith('.netbird.cloud') || externalAccess().hosts.includes(h);
}

export async function guardHost(req: FastifyRequest, reply: FastifyReply) {
  if (!hostAllowed(req.headers.host)) return reply.code(403).send({ error: 'Endereço não permitido.' });
  // pelo túnel, só depois do login do Cloudflare Access (Google), além do login do próprio Office
  if (viaTunnel(req)) {
    if (!externalAccess().hosts.includes(hostOf(req.headers.host))) return reply.code(403).send({ error: 'Endereço não permitido.' });
    if (externalAccess().requireAccess && !req.headers['cf-access-jwt-assertion']) return reply.code(403).send({ error: 'Entre pelo login da agência (Cloudflare Access).' });
    reply.header('Strict-Transport-Security', 'max-age=31536000');
  }
  reply.header('X-Frame-Options', 'DENY');
  reply.header('X-Content-Type-Options', 'nosniff');
}

// ---------------- sessão e papéis ----------------

export function membership(officeId: string, userId: string) {
  return one<{ role: string }>('SELECT role FROM office_members WHERE office_id = ? AND user_id = ?', officeId, userId);
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User;
    token: string;
  }
}

export const SESSION_COOKIE = 'office_session';

export function sessionCookie(token: string, secure = false) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict;${secure ? ' Secure;' : ''} Max-Age=${60 * 60 * 24 * SESSION_DAYS}`;
}

export function cookieToken(req: FastifyRequest) {
  const m = req.headers.cookie?.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return m?.[1];
}

/** O que continua liberado para quem ainda precisa trocar a senha. */
const WHILE_CHANGING_PIN = ['/api/me', '/api/auth/senha', '/api/auth/sair'];

/**
 * preHandler: exige sessão válida. Aceita `Authorization: Bearer <token>` (chamadas da UI)
 * ou o cookie de sessão (necessário para <video>/<img>, que não mandam cabeçalho).
 */
export async function requireUser(req: FastifyRequest, reply: FastifyReply) {
  const h = req.headers.authorization;
  const token = h?.startsWith('Bearer ') ? h.slice(7) : cookieToken(req);
  const user = userFromToken(token);
  if (!user) return reply.code(401).send({ error: 'Faça login de novo.' });
  if (user.mustChangePin && !WHILE_CHANGING_PIN.includes(req.url.split('?')[0])) return reply.code(403).send({ error: 'Troque sua senha para continuar.' });
  req.user = user;
  req.token = token!;
}

/** Garante que o usuário é membro do escritório da rota (:officeId). */
export function requireMember(req: FastifyRequest, reply: FastifyReply) {
  const { officeId } = req.params as { officeId?: string };
  if (!officeId || !membership(officeId, req.user.id)) {
    reply.code(403).send({ error: 'Você não faz parte deste escritório.' });
    return false;
  }
  return true;
}

/** Financeiro, mensalidades e métricas de dinheiro: só o dono e o ADM. */
export function requireFinance(req: FastifyRequest, reply: FastifyReply) {
  const { officeId } = req.params as { officeId?: string };
  const role = officeId ? membership(officeId, req.user.id)?.role : undefined;
  if (role !== 'dono' && role !== 'adm') {
    reply.code(403).send({ error: role ? 'O financeiro é só do dono e do ADM.' : 'Você não faz parte deste escritório.' });
    return false;
  }
  return true;
}

/** O que muda algo ou aciona um funcionário de IA: qualquer membro, menos o convidado, que só acompanha. */
export function requireWorker(req: FastifyRequest, reply: FastifyReply) {
  const { officeId } = req.params as { officeId?: string };
  const role = officeId ? membership(officeId, req.user.id)?.role : undefined;
  if (!role || role === 'convidado') {
    reply.code(403).send({ error: role ? 'Convidados só acompanham: peça a um membro do escritório.' : 'Você não faz parte deste escritório.' });
    return false;
  }
  return true;
}

export const seesFinance = (officeId: string, userId: string) => ['dono', 'adm'].includes(membership(officeId, userId)?.role ?? '');

/** Para o que mexe em pastas, permissões e contas: só o dono do escritório da rota. */
export function requireOwner(req: FastifyRequest, reply: FastifyReply) {
  const { officeId } = req.params as { officeId?: string };
  if (!officeId || membership(officeId, req.user.id)?.role !== 'dono') {
    reply.code(403).send({ error: 'Só o dono do escritório pode fazer isso.' });
    return false;
  }
  return true;
}
