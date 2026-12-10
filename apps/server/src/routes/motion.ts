import type { FastifyInstance, FastifyRequest } from 'fastify';
import path from 'node:path';
import { z } from 'zod';
import type { Client, Office } from '@office/shared';
import { membership, requireMember, requireWorker } from '../auth.ts';
import { all, one } from '../db.ts';
import { existsSync, mkdirSync, createWriteStream, writeFileSync, unlinkSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ARCHIVE_MARK, HF_VERSION, cancelExport, clearProjectCache, ensureGrading, exportOf, startExport, findProjects, hfAdd, hfAnalyze, hfGrading, hfCaptionCache, hfCaptionInstall, hfCatalog, hfInstalled, installHf, keyOf, livePreviews, openPreview, stopPreview, warmProject } from '../motion/hyperframes.ts';
import { HF_CAPTIONS_AUTO, applyTakes, listStyles, readTakes, slotsOf, slugOf, stylesDir, writeTakes } from '../motion/takes.ts';
import { sendMedia } from './api.ts';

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

  // exportar MP4 pelo Office (render rápido, ver startExport): começa, acompanha e cancela
  app.post(`${base}/exportar`, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const b = z.object({ dir: z.string().min(3).max(1000), cancelar: z.boolean().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Projeto inválido.' });
    const dir = path.resolve(b.data.dir);
    if (!(await known(req, dir))) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    if (b.data.cancelar) { cancelExport(dir); return exportOf(dir); }
    try { return startExport(dir); } catch (e) { return reply.code(500).send({ error: (e as Error).message }); }
  });
  app.get(`${base}/exportar`, async (req, reply) => {
    if (!requireMember(req, reply)) return;
    const dir = String((req.query as { dir?: string }).dir ?? '');
    if (!dir) return reply.code(400).send({ error: 'Projeto inválido.' });
    return { job: exportOf(path.resolve(dir)) };
  });

  // arquivar/desarquivar no Estúdio: só a marca na pasta do projeto, nada é movido nem apagado
  app.post(`${base}/arquivar`, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const b = z.object({ dir: z.string().min(3).max(1000), arquivado: z.boolean() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Projeto inválido.' });
    const dir = path.resolve(b.data.dir);
    if (!(await known(req, dir))) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    const mark = path.join(dir, ARCHIVE_MARK);
    try {
      if (b.data.arquivado) writeFileSync(mark, `arquivado no Estúdio do Office em ${new Date().toISOString()}\n`);
      else if (existsSync(mark)) unlinkSync(mark);
    } catch (e) { return reply.code(500).send({ error: (e as Error).message }); }
    clearProjectCache(ctx(req).officeId);
    return { ok: true };
  });

  // "Recarregar prévia": baixa do Drive o que faltar e a tela recarrega o editor
  app.post(`${base}/aquecer`, async (req, reply) => {
    if (!requireMember(req, reply)) return;
    const b = z.object({ dir: z.string().min(3).max(1000) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Projeto inválido.' });
    const dir = path.resolve(b.data.dir);
    if (!(await known(req, dir))) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    return { mb: await warmProject(dir, 120_000) };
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

  // ------------------------------------------------------------ biblioteca do HyperFrames

  app.get(`${base}/catalogo`, async (req, reply) => {
    if (!requireMember(req, reply)) return;
    if (!hfInstalled()) return reply.code(409).send({ error: 'HyperFrames não instalado.' });
    hfCaptionCache(HF_CAPTIONS_AUTO).catch(() => {});
    try { return { items: (await hfCatalog()).map((i) => ({ ...i, auto: HF_CAPTIONS_AUTO.includes(i.name) })) }; } catch (e) { return reply.code(502).send({ error: (e as Error).message }); }
  });

  /** Instala um item do catálogo no projeto; o pedido para encaixar vai pela conversa do cliente (feito pela tela). */
  app.post(`${base}/catalogo/usar`, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const b = z.object({ dir: z.string(), nome: z.string().max(90) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    const dir = await project(req, reply, b.data.dir);
    if (!dir) return;
    try {
      const r = await hfAdd(dir, b.data.nome);
      return { arquivos: r.files.map((f) => path.relative(dir, f).split(path.sep).join('/')), snippet: r.snippet };
    } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });

  // ------------------------------------------------------------ takes por frase

  /** Projeto conhecido a partir do `dir` do pedido (query ou corpo), ou responde o erro. */
  const project = async (req: FastifyRequest, reply: any, raw: unknown) => {
    const dir = typeof raw === 'string' && raw.length >= 3 && raw.length <= 1000 ? path.resolve(raw) : null;
    if (!dir || !(await known(req, dir))) { reply.code(404).send({ error: 'Projeto não encontrado.' }); return null; }
    return dir;
  };
  const state = (dir: string, rootPath: string) => {
    const doc = readTakes(dir);
    if (!doc) return { takes: null, estilos: listStyles(rootPath) };
    const { slots, total } = slotsOf(doc);
    return { takes: doc, slots: slots.map((s) => ({ id: s.id, ini: s.ini, fim: s.fim, take: s.take.id })), total, estilos: listStyles(rootPath) };
  };
  /** Muda o takes.json, remonta o projeto (a prévia do HyperFrames atualiza sozinha) e devolve o estado novo. */
  const change = async (req: FastifyRequest, reply: any, mutate: (doc: NonNullable<ReturnType<typeof readTakes>>) => string | void) => {
    if (!requireWorker(req, reply)) return;
    const b = (req.body ?? {}) as { dir?: string };
    const dir = await project(req, reply, b.dir);
    if (!dir) return;
    const { office } = ctx(req);
    try {
      const doc = readTakes(dir);
      if (!doc) return reply.code(404).send({ error: 'Este projeto não tem takes.json.' });
      const err = mutate(doc);
      if (err) return reply.code(400).send({ error: err });
      writeTakes(dir, doc);
      const r = applyTakes(dir, { rootPath: office.rootPath });
      return { ...state(dir, office.rootPath), aplicado: r };
    } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
  };

  app.get(`${base}/takes`, async (req, reply) => {
    if (!requireMember(req, reply)) return;
    const dir = await project(req, reply, (req.query as { dir?: string }).dir);
    if (!dir) return;
    try { return state(dir, ctx(req).office.rootPath); } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
  });

  // arquivo de um take, para o mini player do painel (só dentro do projeto)
  app.get(`${base}/takes/arquivo`, async (req, reply) => {
    if (!requireMember(req, reply)) return;
    const q = req.query as { dir?: string; rel?: string };
    const dir = await project(req, reply, q.dir);
    if (!dir) return;
    const file = path.resolve(dir, String(q.rel ?? ''));
    if (!file.toLowerCase().startsWith(dir.toLowerCase() + path.sep) || !existsSync(file)) return reply.code(404).send({ error: 'Take não encontrado.' });
    reply.header('Cache-Control', 'private, max-age=300');
    return sendMedia(req, reply, file);
  });

  app.post(`${base}/takes/escolher`, (req, reply) => change(req, reply, (doc) => {
    const b = z.object({ frase: z.string(), take: z.string() }).safeParse(req.body);
    if (!b.success) return 'Pedido inválido.';
    const f = doc.frases.find((x) => x.id === b.data.frase);
    if (!f || !f.takes.some((t) => t.id === b.data.take)) return 'Frase ou take não encontrado.';
    f.escolhido = b.data.take;
    delete f.ajuste; // corte fino era do take anterior
  }));

  app.post(`${base}/takes/ajuste`, (req, reply) => change(req, reply, (doc) => {
    const b = z.object({ frase: z.string(), ini: z.number().min(-3).max(3), fim: z.number().min(-3).max(3) }).safeParse(req.body);
    if (!b.success) return 'Pedido inválido.';
    const f = doc.frases.find((x) => x.id === b.data.frase);
    if (!f) return 'Frase não encontrada.';
    f.ajuste = { ini: Math.round(b.data.ini * 100) / 100, fim: Math.round(b.data.fim * 100) / 100 };
  }));

  app.post(`${base}/takes/estilo`, async (req, reply) => {
    const b = z.object({ dir: z.string(), estilo: z.string().max(120).nullable() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    const estilo = b.data.estilo;
    // estilo pronto do HyperFrames: instala no projeto (uma vez) e o Office preenche com as palavras dos takes
    if (estilo?.startsWith('hf:')) {
      if (!requireWorker(req, reply)) return;
      const name = estilo.slice(3);
      if (!HF_CAPTIONS_AUTO.includes(name)) return reply.code(400).send({ error: 'Este estilo do HyperFrames não aceita o texto automático.' });
      const dir = await project(req, reply, b.data.dir);
      if (!dir) return;
      if (!readTakes(dir)) return reply.code(404).send({ error: 'Este projeto não tem takes.json.' });
      try { await hfCaptionInstall(dir, name, HF_CAPTIONS_AUTO); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    }
    return change(req, reply, (doc) => { doc.estilo = estilo; });
  });

  app.post(`${base}/takes/aplicar`, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const dir = await project(req, reply, (req.body as { dir?: string } | null)?.dir);
    if (!dir) return;
    await ensureGrading(dir).catch(() => {});
    return change(req, reply, () => {});
  });

  // ------------------------------------------------------------ imagem (cor) e câmera

  const num = z.number().min(-2).max(2);
  /** Cor do vídeo: preset do HyperFrames + ajustes. O HyperFrames calcula o formato completo; vale para todos os takes. */
  app.post(`${base}/takes/imagem`, async (req, reply) => {
    const b = z.object({
      dir: z.string(),
      preset: z.string().regex(/^[a-z0-9-]{1,60}$/).nullable().optional(),
      intensidade: z.number().min(0).max(1).optional(),
      ajuste: z.record(z.string().regex(/^[a-z]{2,30}$/i), num).optional(),
      acabamento: z.record(z.string().regex(/^[a-z]{2,30}$/i), z.number().min(0).max(1)).optional(),
    }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    const { preset, intensidade, ajuste, acabamento } = b.data;
    const empty = !preset && !Object.values(ajuste ?? {}).some(Boolean) && !Object.values(acabamento ?? {}).some(Boolean);
    let imagem: Record<string, unknown> | null = null;
    if (!empty) {
      const patch: Record<string, unknown> = {};
      if (preset) { patch.preset = preset; patch.intensity = intensidade ?? 1; }
      if (ajuste && Object.keys(ajuste).length) patch.adjust = ajuste;
      if (acabamento && Object.keys(acabamento).length) patch.details = acabamento;
      try { imagem = { preset: preset ?? undefined, intensidade, ajuste, acabamento, grading: await hfGrading(patch) }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    }
    return change(req, reply, (doc) => { doc.imagem = imagem as typeof doc.imagem; });
  });

  /** Correção sugerida pelo HyperFrames a partir do primeiro take (só sugere: quem aplica é a tela). */
  app.post(`${base}/takes/imagem/sugerir`, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const dir = await project(req, reply, (req.body as { dir?: string } | null)?.dir);
    if (!dir) return;
    try { return await hfAnalyze(dir); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });

  app.post(`${base}/takes/camera`, (req, reply) => change(req, reply, (doc) => {
    const b = z.object({ frase: z.string(), tipo: z.enum(['nenhum', 'zoom-lento', 'punch', 'afastar', 'tremida']), forca: z.number().min(0.2).max(3).optional() }).safeParse(req.body);
    if (!b.success) return 'Pedido inválido.';
    const f = doc.frases.find((x) => x.id === b.data.frase);
    if (!f) return 'Frase não encontrada.';
    if (b.data.tipo === 'nenhum') delete f.camera; else f.camera = { tipo: b.data.tipo, forca: b.data.forca };
  }));

  // ------------------------------------------------------------ estilos de legenda

  app.get(`${base}/estilos`, async (req, reply) => {
    if (!requireMember(req, reply)) return;
    return { pasta: stylesDir(ctx(req).office.rootPath), estilos: listStyles(ctx(req).office.rootPath) };
  });

  // estilo novo: cria a pasta com o estilo.json "aguardando"; as referências sobem depois, uma por pedido
  app.post(`${base}/estilos`, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const b = z.object({ nome: z.string().trim().min(2).max(80), descricao: z.string().max(600).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Dê um nome ao estilo.' });
    const root = stylesDir(ctx(req).office.rootPath);
    let slug = slugOf(b.data.nome);
    for (let n = 2; existsSync(path.join(root, slug)); n++) slug = `${slugOf(b.data.nome)} ${n}`;
    const dir = path.join(root, slug);
    mkdirSync(path.join(dir, 'referencias'), { recursive: true });
    mkdirSync(path.join(dir, 'fontes'), { recursive: true });
    writeFileSync(path.join(dir, 'estilo.json'), `${JSON.stringify({ nome: b.data.nome, descricao: b.data.descricao ?? '', css: '', status: 'aguardando', referencias: [] }, null, 2)}\n`, 'utf8');
    return { slug, pasta: dir };
  });

  // o corpo chega como stream: o leitor de application/octet-stream é registrado em api.ts, no mesmo escopo
  app.post(`${base}/estilos/:slug/referencia`, { bodyLimit: 200 * 1024 * 1024 }, async (req, reply) => {
    if (!requireWorker(req, reply)) return;
    const { slug } = req.params as { slug: string };
    const root = stylesDir(ctx(req).office.rootPath);
    const dir = path.join(root, slug, 'referencias');
    if (!/^[^\\/:*?"<>|.][^\\/:*?"<>|]*$/.test(slug) || !existsSync(dir)) return reply.code(404).send({ error: 'Estilo não encontrado.' });
    const nome = String((req.query as { nome?: string }).nome ?? 'referencia').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'referencia';
    if (!/\.(png|jpe?g|webp|gif|mp4|mov|m4v|webm)$/i.test(nome)) return reply.code(400).send({ error: 'Envie imagem (png, jpg, webp) ou vídeo (mp4, mov).' });
    let file = path.join(dir, nome);
    for (let n = 2; existsSync(file); n++) file = path.join(dir, nome.replace(/(\.[^.]+)$/, ` ${n}$1`));
    await pipeline(req.body as Readable, createWriteStream(file));
    return { arquivo: file };
  });
}
