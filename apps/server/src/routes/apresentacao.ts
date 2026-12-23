import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Client, ContentPost, Office } from '@office/shared';
import { requireMember, requireOwner, requireWorker } from '../auth.ts';
import { all, insert, logActivity, now, one, update } from '../db.ts';
import { config } from '../config.ts';
import { broadcast, invalidate } from '../realtime.ts';
import { assignPiece, isMonth, monthDir } from '../clients/month.ts';
import { connectNetlify, deployNetlify, netlifyAnswers, netlifyStatus } from '../clients/netlify.ts';
import { setSuggestions, suggestionsOf, writeCaptions, writingOf } from '../clients/captions.ts';
import { type PresentedPost, type ShownProfile, renderPresentation } from '../clients/presentation.ts';
import { loadPresentation } from '../clients/presentationLoad.ts';
import { layoutMap } from '../clients/layout.ts';
import { planningOf, withoutArt } from '../clients/planned.ts';
import { savePosts } from '../agents/calendar.ts';
import { squadKey } from '../clients/squads.ts';
import { thumbOf } from '../clients/thumb.ts';
import { cleanHandle } from '../feed/instagram.ts';
import { type Profile, avatarOf, cachedProfile, growth, isReading, profileForMonth, refreshDraft } from '../feed/profile.ts';
import { readSquads } from '../feed/scan.ts';

/**
 * Apresentação do conteúdo do mês: rascunho sempre atual (montado da pasta), aprovação interna, envio por link (a versão
 * enviada fica congelada até alguém clicar em Atualizar) e as respostas do cliente por post.
 */
interface Sent { id: string; version: string; theme: string; date: string | null }
interface Answer { id: string; r: 'ok' | 'fix'; t: string; at: string; /** Resposta dada antes de a peça mudar. */ old?: boolean }
interface Row { id: string; officeId: string; clientId: string; month: string; slug: string; posts: Sent[]; answers: Answer[]; sentAt: string | null; answeredAt: string | null }

const ROOT = () => path.join(config.dataDir, 'apresentacoes');
const slugOf = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const HOME = '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Conteúdo do mês</title><p>Abra o link que você recebeu.</p><form name="respostas" method="post" data-netlify="true" hidden><input name="pagina"><textarea name="respostas"></textarea></form></html>';

/** Guarda as respostas novas de cada apresentação; só o que está na página enviada conta. */
export function mergeAnswers(row: Pick<Row, 'posts' | 'answers' | 'answeredAt'>, subs: { at: string; answers: string }[]) {
  let { answers, answeredAt } = row;
  for (const s of subs) {
    if (answeredAt && s.at <= answeredAt) continue;
    let list: unknown;
    try { list = JSON.parse(s.answers); } catch { continue; }
    if (!Array.isArray(list)) continue;
    const got = list.flatMap((x): Answer[] => {
      const p = row.posts.find((q) => q.id === x?.id);
      return p && (x.r === 'ok' || x.r === 'fix') ? [{ id: p.id, r: x.r, t: String(x.t ?? '').slice(0, 1000), at: s.at, ...(x.v === p.version ? {} : { old: true }) }] : [];
    });
    if (!got.length) continue;
    answers = [...answers.filter((a) => !got.some((g) => g.id === a.id)), ...got];
    answeredAt = s.at;
  }
  return { answers, answeredAt };
}

let checking: Promise<boolean> | null = null;
/** Busca as respostas na Netlify. `false`: o formulário não foi detectado. */
export function checkAnswers() {
  return checking ??= (async () => {
    const rows = all<Row>('SELECT * FROM presentations WHERE sent_at IS NOT NULL');
    if (!netlifyStatus().conectado || !rows.length) return true;
    const subs = await netlifyAnswers();
    if (!subs) return false;
    for (const row of rows) {
      const m = mergeAnswers(row, subs.filter((s) => s.page === row.slug));
      if (m.answeredAt === row.answeredAt) continue;
      update('presentations', row.id, m as never);
      const c = one<Client>('SELECT * FROM clients WHERE id = ?', row.clientId), fix = m.answers.filter((a) => a.r === 'fix').length;
      broadcast(row.officeId, { t: 'notice', text: `${c?.name ?? 'Cliente'} respondeu o conteúdo do mês: ${m.answers.length - fix} aprovado(s)${fix ? `, ${fix} com ajuste` : ''}.` });
      logActivity(row.officeId, 'sistema', 'recebeu a resposta do cliente', `${c?.name ?? ''} ${row.month}`);
      invalidate(row.officeId, 'posts'); invalidate(row.officeId, 'months');
    }
    return true;
  })().finally(() => { checking = null; });
}

/** Uma publicação de cada vez: cada uma manda a lista inteira do site. */
let publishing: Promise<unknown> = Promise.resolve();

export function registerApresentacao(r: FastifyInstance) {
  const base = '/api/offices/:officeId/clients/:id/mes/:mes/apresentacao';
  const ctx = (req: FastifyRequest, reply: FastifyReply, worker = false) => {
    if (!(worker ? requireWorker(req, reply) : requireMember(req, reply))) return null;
    const { officeId, id, mes } = req.params as { officeId: string; id: string; mes: string };
    const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
    const client = one<Client>('SELECT * FROM clients WHERE id = ? AND office_id = ?', id, officeId);
    if (!client || !isMonth(mes)) { reply.code(404).send({ error: 'Cliente ou mês não encontrado.' }); return null; }
    const dir = monthDir(office, client, mes);
    if (!dir || !existsSync(dir)) { reply.code(404).send({ error: `${client.name} ainda não tem a pasta deste mês no Drive.` }); return null; }
    return { officeId, office, client, mes, dir };
  };
  type Ctx = NonNullable<ReturnType<typeof ctx>>;
  const rowsOf = (c: Ctx) => all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', c.officeId, c.client.id);
  const baseOf = (c: Ctx) => path.dirname(path.dirname(c.dir));
  const read = (c: Ctx) => loadPresentation(c.office, c.client, baseOf(c), c.dir, c.mes, rowsOf(c));
  /** O que está na agenda do mês e ainda não tem arte na pasta. */
  const planned = (c: Ctx, posts: PresentedPost[]) => withoutArt(posts, rowsOf(c), planningOf(baseOf(c), c.mes, layoutMap(c.office.rootPath)), c.mes);
  const rowOf = (c: Ctx) => one<Row>('SELECT * FROM presentations WHERE office_id = ? AND client_id = ? AND month = ?', c.officeId, c.client.id, c.mes);
  const sentOf = (posts: PresentedPost[]): Sent[] => posts.filter((p) => p.approved).map((p) => ({ id: p.id, version: p.version, theme: p.theme, date: p.date }));
  /** @ do cliente: o cadastrado no Conteúdo do mês ou, sem ele, o do marca.json. */
  const handleOf = (c: Ctx, brandHandle?: string) => {
    let known: string | null | undefined;
    try { known = readSquads(c.office.rootPath).flatMap((s) => s.clientes).find((x) => squadKey(x.nome) === squadKey(c.client.name) || (!!c.client.folder && squadKey(path.basename(x.pasta)) === squadKey(path.basename(c.client.folder))))?.instagram; } catch { /* sem squads.json */ }
    return cleanHandle(known || brandHandle || null);
  };
  const shown = (p: Profile | null, mes: string): ShownProfile | null => p && { handle: p.handle, name: p.name, bio: p.bio, avatar: avatarOf(p), readAt: p.readAt, followers: p.followers, posts: p.posts, delta: growth(p, mes) };
  const state = async (c: Ctx, formOk = true) => {
    const { posts, brand } = await read(c);
    const handle = handleOf(c, brand.handle), sug = suggestionsOf(c.client.id, c.mes), writing = writingOf(c.client.id, c.mes);
    const row = rowOf(c), net = netlifyStatus();
    return {
      posts: posts.map((p) => ({ id: p.id, date: p.date, format: p.format, theme: p.theme, caption: p.caption, approved: p.approved, warnings: p.warnings, suggestion: p.caption ? null : sug[p.id] ?? null, writing: writing.ids.includes(p.id), thumb: p.cover ?? p.files[0] ?? null })),
      netlify: net, formOk, writeError: writing.error,
      planned: planned(c, posts),
      profile: { handle, readAt: cachedProfile(handle)?.readAt ?? null, reading: isReading(handle) },
      sent: row?.sentAt ? { url: `${net.url}/${row.slug}/`, at: row.sentAt, count: row.posts.length, answeredAt: row.answeredAt, changed: JSON.stringify(sentOf(posts)) !== JSON.stringify(row.posts), answers: row.answers.map((a) => ({ ...a, theme: row.posts.find((p) => p.id === a.id)?.theme ?? '' })) } : null,
    };
  };

  r.get(base, async (req, reply) => {
    const c = ctx(req, reply);
    if (!c) return;
    const { posts, brand } = await read(c);
    const url = (f: string, video: boolean) => `/api/offices/${c.officeId}/${video ? 'media?' : 'thumb?w=1080&'}path=${encodeURIComponent(f)}`;
    // aberta numa janela dentro do próprio Office (as outras páginas continuam sem poder ir em iframe)
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    reply.header('Cache-Control', 'no-store');
    return reply.type('text/html; charset=utf-8').send(renderPresentation({ month: c.mes, brand, posts, profile: shown(cachedProfile(handleOf(c, brand.handle)), c.mes), url, original: (f) => url(f, true), draft: true }));
  });

  r.get(`${base}/estado`, async (req, reply) => {
    const c = ctx(req, reply);
    if (!c) return;
    let ok = true;
    // sem internet a janela abre do mesmo jeito, com o que já tinha chegado
    // `rapido`: a janela só está acompanhando a IA ou a leitura do perfil
    const quick = !!(req.query as { rapido?: string }).rapido;
    if (!quick) refreshDraft(handleOf(c, (await read(c)).brand.handle));
    if (!quick && rowOf(c)?.sentAt) ok = await checkAnswers().catch(() => true);
    return state(c, ok);
  });

  // legenda e aprovação interna de um post
  r.put(`${base}/post`, async (req, reply) => {
    const c = ctx(req, reply, true);
    if (!c) return;
    const b = z.object({ id: z.string().max(400), caption: z.string().max(5000).optional(), approve: z.boolean().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    const p = (await read(c)).posts.find((x) => x.id === b.data.id);
    if (!p) return reply.code(404).send({ error: 'Este post não está mais na pasta do mês. Atualize a janela.' });
    const by = `user:${req.user.id}`;
    let rowId = p.rowId;
    if (!rowId) {
      if (!p.date) return reply.code(400).send({ error: 'Marque o dia deste post no calendário antes.' });
      const row = assignPiece(c.officeId, c.client.id, { files: p.originals, date: p.date, format: p.format, theme: p.theme }, by);
      if (!row || typeof row === 'string') return reply.code(409).send({ error: row ?? 'Não consegui registrar o post.' });
      rowId = row.id;
    }
    update('content_posts', rowId, { caption: b.data.caption, ...(b.data.approve === undefined ? {} : { approvedAt: b.data.approve ? now() : null }), updatedAt: now(), updatedBy: by } as never);
    if (b.data.caption !== undefined) setSuggestions(c.client.id, c.mes, { [p.id]: null });
    if (b.data.approve) logActivity(c.officeId, by, 'aprovou para o cliente', `${c.client.name}: ${p.theme}`);
    invalidate(c.officeId, 'posts');
    return state(c);
  });

  // a agenda que só está no planejamento do Drive entra no calendário do Office (sem a legenda do rascunho)
  r.post(`${base}/agenda`, async (req, reply) => {
    const c = ctx(req, reply, true);
    if (!c) return;
    const list = planned(c, (await read(c)).posts).filter((p) => !p.inOffice);
    if (!list.length) return reply.code(409).send({ error: 'A agenda deste mês já está no Office.' });
    const by = `user:${req.user.id}`;
    savePosts(c.officeId, c.client.id, null, list.map(({ date, format, theme }) => ({ date, format, theme })), by);
    logActivity(c.officeId, by, 'trouxe a agenda do planejamento', `${c.client.name} ${c.mes}: ${list.length} posts`);
    return state(c);
  });

  // legenda por IA: de um post ou de todos os que estão sem
  r.post(`${base}/legendas`, async (req, reply) => {
    const c = ctx(req, reply, true);
    if (!c) return;
    const b = z.object({ id: z.string().max(400).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    const sug = suggestionsOf(c.client.id, c.mes);
    const posts = (await read(c)).posts.filter((p) => !p.caption && (b.data.id ? p.id === b.data.id : p.format !== 'story' && !sug[p.id])).slice(0, 40);
    if (!posts.length) return reply.code(409).send({ error: 'Nenhum post sem legenda.' });
    const err = writeCaptions(c.office, c.client, c.mes, posts, () => invalidate(c.officeId, 'posts'));
    if (err) return reply.code(409).send({ error: err });
    logActivity(c.officeId, `user:${req.user.id}`, 'pediu legendas à IA', `${c.client.name}: ${posts.length}`);
    return state(c);
  });

  r.post(`${base}/enviar`, async (req, reply) => {
    const c = ctx(req, reply, true);
    if (!c) return;
    if (!netlifyStatus().conectado) return reply.code(409).send({ error: 'Conecte a Netlify antes de enviar.' });
    const run = publishing.then(async () => {
      const { posts, brand } = await read(c);
      const ok = posts.filter((p) => p.approved);
      if (!ok.length) throw new Error('Nenhum post aprovado ainda: aprove aqui na janela antes de enviar.');
      // foto, bio e números do dia em que a apresentação é gerada
      const profile = shown(await profileForMonth(handleOf(c, brand.handle), c.mes), c.mes);
      const old = rowOf(c);
      const slug = old?.slug ?? `${slugOf(c.client.name)}-${MESES[Number(c.mes.slice(5)) - 1]}-${randomBytes(6).toString('hex')}`;
      const dir = path.join(ROOT(), slug);
      mkdirSync(dir, { recursive: true });
      // cópia dos arquivos no estado de agora: mexer no Drive depois não muda o que o cliente vê
      const put = (src: string, tag: string) => {
        const name = `${tag}-${createHash('sha1').update(readFileSync(src)).digest('hex').slice(0, 16)}${path.extname(src).toLowerCase()}`;
        if (!existsSync(path.join(dir, name))) copyFileSync(src, path.join(dir, name));
        return name;
      };
      const names = new Map<string, string>(), light = new Map<string, string>();
      for (const f of new Set(ok.flatMap((p) => p.originals))) {
        names.set(f, put(f, 'o'));
        if (!/\.(mp4|mov|m4v|webm)$/i.test(f)) { const t = await thumbOf(f, 1080); light.set(f, t ? put(t, 'v') : names.get(f)!); }
      }
      const html = renderPresentation({ month: c.mes, brand, posts: ok, profile, url: (f, video) => (video ? names : light).get(f)!, original: (f) => names.get(f)!, draft: false, endpoint: '/', page: slug });
      writeFileSync(path.join(dir, 'index.html'), html);
      // o que entra no ar deste cliente é só o que a página usa
      writeFileSync(path.join(dir, 'arquivos.json'), JSON.stringify([...new Set(['index.html', ...names.values(), ...light.values()])]));
      const site: Parameters<typeof deployNetlify>[0] = { '/index.html': { text: HOME }, '/_headers': { text: '/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n' } };
      const live = new Set([...all<{ slug: string }>('SELECT slug FROM presentations WHERE sent_at IS NOT NULL').map((x) => x.slug), slug]);
      for (const s of existsSync(ROOT()) ? readdirSync(ROOT()) : []) {
        const list = path.join(ROOT(), s, 'arquivos.json');
        if (live.has(s) && existsSync(list)) for (const f of JSON.parse(readFileSync(list, 'utf8')) as string[]) site[`/${s}/${f}`] = { file: path.join(ROOT(), s, f) };
      }
      await deployNetlify(site);
      const sent = sentOf(posts), at = now(), by = `user:${req.user.id}`;
      // a peça que mudou perde a resposta: o cliente responde de novo
      const answers = (old?.answers ?? []).filter((a) => sent.some((p) => p.id === a.id && old!.posts.some((q) => q.id === p.id && q.version === p.version)));
      if (old) update('presentations', old.id, { posts: sent, answers, sentAt: at, sentBy: by } as never);
      else insert('presentations', { id: randomBytes(8).toString('hex'), officeId: c.officeId, clientId: c.client.id, month: c.mes, slug, posts: sent, answers: [], sentAt: at, sentBy: by, answeredAt: null } as never);
      invalidate(c.officeId, 'months');
      logActivity(c.officeId, by, old ? 'atualizou a apresentação do cliente' : 'publicou a apresentação do cliente', `${c.client.name} ${c.mes}: ${sent.length} posts`);
    });
    publishing = run.catch(() => {});
    try { await run; } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    return state(c, await checkAnswers().catch(() => true));
  });

  r.put('/api/offices/:officeId/netlify', async (req, reply) => {
    if (!requireOwner(req, reply)) return;
    const b = z.object({ token: z.string().trim().min(20).max(200), nome: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{2,60}$/) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Confira o token e o nome (só letras minúsculas, números e hífen).' });
    try { return await connectNetlify(b.data.token, b.data.nome); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
}
