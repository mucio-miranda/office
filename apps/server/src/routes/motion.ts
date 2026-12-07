import type { FastifyInstance, FastifyRequest } from 'fastify';
import path from 'node:path';
import { z } from 'zod';
import type { Client, Office } from '@office/shared';
import { membership, requireMember, requireWorker } from '../auth.ts';
import { all, one } from '../db.ts';
import { HF_VERSION, findProjects, hfInstalled, installHf, keyOf, livePreviews, openPreview, stopPreview } from '../motion/hyperframes.ts';

/**
 * Estúdio de motion (HyperFrames): lista os projetos dos clientes (ao vivo e recentes), instala o HyperFrames e
 * abre a prévia de um projeto dentro do Office. O intermediário da prévia fica em index.ts (antes de ler o corpo).
 */
export function registerMotion(app: FastifyInstance) {
  const base = '/api/offices/:officeId/motion';
  const ctx = (req: FastifyRequest) => {
    const { officeId } = req.params as { officeId: string };
    const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
    const clients = all<Client>('SELECT * FROM clients WHERE office_id = ?', officeId);
    return { officeId, office, clients };
  };

  app.get(base, async (req, reply) => {
    if (!requireMember(req, reply)) return;
    const { office, clients } = ctx(req);
    const fresh = (req.query as { fresh?: string }).fresh === '1';
    if (!hfInstalled()) return { installed: false, version: HF_VERSION, projects: [] };
    const [found, live] = await Promise.all([findProjects(office, clients, fresh), livePreviews()]);
    const liveBy = new Map(live.map((p) => [p.key, p]));
    const projects = found.map((p) => ({ ...p, live: liveBy.has(p.key), port: liveBy.get(p.key)?.port ?? null }));
    // prévia aberta por uma sessão fora das pastas de trabalho (ex.: pasta temporária): aparece também, como ao vivo
    for (const l of live) {
      if (projects.some((p) => p.key === l.key)) continue;
      projects.unshift({ key: l.key, name: l.name, dir: l.dir, clientId: null, clientName: null, mtime: Date.now(), live: true, port: l.port });
    }
    return { installed: true, version: HF_VERSION, projects };
  });

  app.post(`${base}/install`, async (req, reply) => {
    const { officeId } = req.params as { officeId: string };
    const role = membership(officeId, req.user.id)?.role;
    if (role !== 'dono' && role !== 'adm') return reply.code(403).send({ error: 'Só o dono ou o ADM instalam ferramentas.' });
    try { await installHf(); } catch (e) { return reply.code(500).send({ error: (e as Error).message }); }
    return { installed: hfInstalled() };
  });

  /** Só abre pasta que já é um projeto conhecido (achado nas pastas dos clientes ou com prévia rodando). */
  const known = async (req: FastifyRequest, dir: string) => {
    const { office, clients } = ctx(req);
    const key = keyOf(dir);
    const [found, live] = await Promise.all([findProjects(office, clients), livePreviews()]);
    return found.some((p) => p.key === key) || live.some((p) => p.key === key);
  };

  app.post(`${base}/open`, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const b = z.object({ dir: z.string().min(3).max(1000) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Projeto inválido.' });
    const dir = path.resolve(b.data.dir);
    if (!(await known(req, dir))) return reply.code(404).send({ error: 'Projeto não encontrado nas pastas de trabalho dos clientes.' });
    try { return await openPreview(dir, ctx(req).officeId); } catch (e) { return reply.code(500).send({ error: (e as Error).message }); }
  });

  app.post(`${base}/stop`, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const b = z.object({ dir: z.string().min(3).max(1000) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Projeto inválido.' });
    const dir = path.resolve(b.data.dir);
    if (!(await known(req, dir))) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    await stopPreview(dir);
    return { ok: true };
  });
}
