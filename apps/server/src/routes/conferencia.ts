import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { execFile } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Client, ContentPost, Office } from '@office/shared';
import { requireMember, requireWorker } from '../auth.ts';
import { all, logActivity, one } from '../db.ts';
import { clientPaths, layoutMap } from '../clients/layout.ts';
import { assignPiece, postedDirIn, postedName, retargetPosts, squadName } from '../clients/month.ts';
import { redate } from '../clients/order.ts';
import { moveHashes } from '../feed/hash.ts';
import { squadKey } from '../clients/squads.ts';
import { AUTO_MOVE_DISTANCE, type ClientReport, calendarText, squadReport } from '../feed/core.ts';
import { cleanHandle } from '../feed/instagram.ts';
import { THUMBS_DIR, cachedFeed, machineName, readFeed } from '../feed/reader.ts';
import { readSquads, scanClient, squadsFile, type SquadClient, type SquadInfo } from '../feed/scan.ts';
import { clientDriveFolder } from '../clients/drive.ts';
import { addDays, firstFreeWorkday, lastDayOfMonth, monthsIn, nextMonth } from '../feed/workdays.ts';
import { parseFeedName } from '../feed/names.ts';
import { plannedOf, reportOf } from '../feed/report.ts';

/**
 * Conferência de Feed: estoque do Drive × feed real do Instagram, por squad e período. Tudo por script, sem IA.
 * Mover arquivo só com prévia e confirmação, sempre pelo `organizar.py mover` (registro em
 * AGENCIA\_SISTEMA\REGISTRO DE MOVIMENTACOES.csv, com desfazer). Nada é apagado; nada é publicado no Instagram.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const todayBr = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
/** Quantos dias para trás a leitura do feed vai (pedido do dono, 16/12/2026). */
const FEED_DAYS = 60;
const base = (p: string) => squadKey(p.split(/[\\/]/).filter(Boolean).pop() ?? '');
/** `after`: o que o Office acerta depois que o organizar.py moveu (data e caminhos do post). */
const plans = new Map<string, { officeId: string; base: string; file: string; pairs: [string, string][]; label: string; clientName: string; createdAt: number; after?: (by: string) => void }>();

export function registerConferencia(app: FastifyInstance, hooks: { commitSquads: (office: Office, file: string, message: string) => void }) {
  const ctx = (req: FastifyRequest, reply: FastifyReply, worker = false) => {
    if (!(worker ? requireWorker(req, reply) : requireMember(req, reply))) return null;
    const { officeId } = req.params as { officeId: string };
    const office = one<Office>('SELECT * FROM offices WHERE id = ?', officeId)!;
    if (!office.driveRoot || !existsSync(office.driveRoot)) {
      reply.code(409).send({ error: `O Drive da agência não está montado${office.driveRoot ? ` (${office.driveRoot})` : ''}. Abra o Google Drive para computador e tente de novo.` });
      return null;
    }
    return { officeId, office, driveRoot: office.driveRoot };
  };

  /**
   * Os squads do squads.json e, no fim, "Fora dos squads": cliente ativo do Office com pasta no Drive que ninguém pôs num
   * squad ainda (cliente novo). Sem isso ele não aparecia no Conteúdo do mês.
   */
  const squadsWithRest = (office: Office): SquadInfo[] => {
    const squads = readSquads(office.rootPath);
    const known = squads.flatMap((s) => s.clientes);
    const rest = all<Client>("SELECT * FROM clients WHERE office_id = ? AND status = 'ativo' AND kind = 'cliente' ORDER BY name", office.id)
      .map((c) => ({ c, pasta: clientDriveFolder(office.driveRoot!, c) }))
      .filter(({ c, pasta }) => existsSync(path.join(office.driveRoot!, pasta)) && !known.some((k) => base(k.pasta) === base(pasta) || squadKey(k.nome) === squadKey(c.name)))
      .map(({ c, pasta }): SquadClient => ({ nome: c.name, pasta, instagram: null, status: null }));
    return rest.length ? [...squads, { id: 'fora-dos-squads', nome: 'Fora dos squads', socialMedia: null, design: null, clientes: rest }] : squads;
  };

  const periodOf = (q: any) => {
    const today = todayBr();
    const to = DATE.test(q?.ate ?? '') ? q.ate : lastDayOfMonth(today.slice(0, 7));
    const from = DATE.test(q?.de ?? '') ? q.de : `${today.slice(0, 7)}-01`;
    return { today, period: { from, to: to < from ? from : to } };
  };

  app.get('/api/offices/:officeId/conferencia', async (req, reply) => {
    const c = ctx(req, reply);
    if (!c) return;
    const q = req.query as { squad?: string; de?: string; ate?: string };
    const squads = squadsWithRest(c.office);
    const squad = squads.find((s) => s.id === q.squad) ?? squads[0];
    if (!squad) return reply.code(404).send({ error: 'Nenhum squad no squads.json.' });
    const { today, period } = periodOf(q);
    const months = monthsIn(period.from < today ? period.from : today, period.to);
    const officeClients = all<Client>('SELECT * FROM clients WHERE office_id = ?', c.officeId);
    const started = Date.now();
    const scanned = await Promise.all(squad.clientes.map((cl) => scanClient(c.driveRoot, cl, months)));
    const clients: (ClientReport & { pasta: string; officeClientId: string | null; dir: string | null; monthDirs: Record<string, string | null> })[] = [];
    for (const s of scanned) {
      const oc = officeClients.find((x) => x.folder && base(x.folder) === base(s.info.pasta)) ?? officeClients.find((x) => squadKey(x.name) === squadKey(s.info.nome));
      const r = await reportOf(s, period, today, plannedOf(c.officeId, oc?.id ?? null));
      clients.push({ ...r, pasta: s.info.pasta, officeClientId: oc?.id ?? null, dir: s.dir, monthDirs: s.monthDirs });
    }
    const rep = squadReport(clients, period, today);
    return {
      ...rep, clients,
      squad: { id: squad.id, nome: squad.nome, socialMedia: squad.socialMedia, design: squad.design },
      squads: squads.map((s) => ({ id: s.id, nome: s.nome })),
      calendario: calendarText(squad.nome, clients, period.from.slice(0, 7)), machine: machineName(), ms: Date.now() - started,
    };
  });

  // ler o feed de um cliente (o Chrome deste computador abre a página pública do perfil)
  app.post('/api/offices/:officeId/conferencia/feed', async (req, reply) => {
    const c = ctx(req, reply, true);
    if (!c) return;
    const b = z.object({ pasta: z.string().max(300), de: z.string().regex(DATE).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Cliente inválido.' });
    const cl = squadsWithRest(c.office).flatMap((s) => s.clientes).find((x) => x.pasta === b.data.pasta);
    if (!cl) return reply.code(404).send({ error: 'Cliente não está em nenhum squad.' });
    if (!cl.instagram) return reply.code(400).send({ error: `${cl.nome} não tem @ do Instagram cadastrado.` });
    const from = b.data.de ?? `${todayBr().slice(0, 7)}-01`;
    try {
      // lê por tempo, não por quantidade: até 60 dias atrás (ou o começo do mês pedido, se for antes)
      const since = [addDays(todayBr(), -FEED_DAYS), addDays(from, -5)].sort()[0];
      const snap = await readFeed(cl.instagram, since);
      // pedido do dono (16/12/2026): o que a leitura achou no feed sai da raiz da pasta do mês e vai para POSTADOS sozinho
      const moved = snap.posts.length ? await moveFound(c.office, c.officeId, c.driveRoot, cl, from, `user:${req.user.id}`).catch((e) => ({ files: 0, pieces: [] as string[], error: (e as Error).message })) : { files: 0, pieces: [] as string[] };
      return { handle: snap.handle, readAt: snap.readAt, posts: snap.posts.length, error: snap.error ?? null, needsLogin: !!snap.needsLogin, machine: machineName(), moved };
    } catch (e) {
      return reply.code(500).send({ error: `Não consegui ler o feed: ${(e as Error).message}` });
    }
  });

  app.get('/api/offices/:officeId/conferencia/thumb/:code', async (req, reply) => {
    if (!requireMember(req, reply)) return;
    const { code } = req.params as { code: string };
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) return reply.code(400).send();
    const f = path.join(THUMBS_DIR(), `${code}.jpg`);
    if (!existsSync(f)) return reply.code(404).send();
    reply.header('Cache-Control', 'max-age=86400');
    return reply.type('image/jpeg').send(createReadStream(f));
  });

  // @ do Instagram do cliente, no squads.json (campo `instagram`, o mesmo que as skills leem)
  app.put('/api/offices/:officeId/conferencia/instagram', async (req, reply) => {
    const c = ctx(req, reply, true);
    if (!c) return;
    const b = z.object({ pasta: z.string().max(300), instagram: z.string().max(80) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const handle = cleanHandle(b.data.instagram);
    if (b.data.instagram.trim() && !handle) return reply.code(400).send({ error: 'Arroba inválida.' });
    const file = squadsFile(c.office.rootPath);
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const raw = JSON.parse(text);
    let hit = 0;
    for (const s of raw.squads ?? []) for (const cl of s.clientes ?? []) if (cl?.pasta === b.data.pasta) { if (handle) cl.instagram = handle; else delete cl.instagram; hit++; }
    if (!hit) return reply.code(404).send({ error: 'Este cliente ainda não está em nenhum squad: ponha ele num squad para cadastrar o @.' });
    writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`);
    hooks.commitSquads(c.office, file, `Instagram de ${b.data.pasta.split('/').pop()}: ${handle ? `@${handle}` : 'removido'}`);
    return { instagram: handle };
  });

  // ---------- ações: sempre um plano simulado primeiro, depois "executar" ----------

  const organizar = (office: Office) => path.join(office.rootPath, '.claude', 'skills', 'organizar-pasta', 'organizar.py');
  const runOrganizar = (office: Office, plan: string, executar: boolean) => new Promise<{ ok: boolean; output: string }>((resolve) => {
    execFile('python', [organizar(office), 'mover', plan, ...(executar ? ['--executar'] : [])], { timeout: 300_000, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, maxBuffer: 8 << 20 },
      (err, stdout, stderr) => resolve({ ok: !err, output: `${stdout}${stderr}`.trim() }));
  });

  /**
   * Depois de ler o feed: peça da raiz da pasta do mês que aparece no feed (por conteúdo, com folga menor que a do
   * "publicado") vai para POSTADOS com `_postado`, pelo organizar.py (registro e desfazer). Pasta Agendado e o que já
   * está em POSTADOS ficam como estão. Nada é apagado.
   */
  const moveFound = async (office: Office, officeId: string, driveRoot: string, cl: SquadClient, from: string, by: string) => {
    const today = todayBr();
    const scanned = await scanClient(driveRoot, cl, monthsIn(from < today ? from : today, `${nextMonth(today.slice(0, 7))}-01`));
    const r = await reportOf(scanned, { from, to: today }, today);
    const found = r.pieces.filter((x) => x.state === 'publicado' && x.piece.kind === 'raiz' && x.feed && (x.distance ?? 99) <= AUTO_MOVE_DISTANCE);
    if (!found.length) return { files: 0, pieces: [] as string[] };
    const clientDir = path.join(driveRoot, ...cl.pasta.split(/[\\/]/));
    const redes = path.join(clientDir, layoutMap(office.rootPath).novo.redes);
    const pairs: [string, string][] = found.flatMap((x) => x.piece.files.filter(existsSync).map((f): [string, string] => [f, path.join(postedDirIn(path.dirname(f)), postedName(f, x.feed!.date))]));
    const rel = (f: string) => path.relative(redes, f).split(path.sep).join('/');
    if (!pairs.length || pairs.some(([f]) => rel(f).startsWith('..'))) return { files: 0, pieces: [] as string[] };
    const dir = path.join(process.env.REZZU_TEMP || 'C:\\REZZU-TEMP', 'conferencia');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `postados-${randomBytes(6).toString('hex')}.json`);
    writeFileSync(file, JSON.stringify({ base: redes, mover: pairs.map(([o, d]) => [rel(o), rel(d)]) }, null, 1));
    const sim = await runOrganizar(office, file, false);
    if (!sim.ok) throw new Error(`organizar.py recusou a simulação: ${sim.output.slice(-300)}`);
    const res = await runOrganizar(office, file, true);
    if (!res.ok) throw new Error(`organizar.py não moveu: ${res.output.slice(-300)}`);
    const pieces = found.map((x) => x.piece.theme);
    logActivity(officeId, by, 'moveu para POSTADOS (achados no feed)', `${cl.nome}: ${pieces.join(', ')} (${pairs.length} arquivos)`);
    return { files: pairs.length, pieces };
  };

  app.post('/api/offices/:officeId/conferencia/plano', async (req, reply) => {
    const c = ctx(req, reply, true);
    if (!c) return;
    const b = z.object({
      pasta: z.string().max(300),
      tipo: z.enum(['postado', 'virada', 'encaixar', 'proximo-mes']),
      files: z.array(z.string().max(600)).max(60).optional(),
      number: z.number().int().min(1).max(999).optional(),
      mes: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    const cl = squadsWithRest(c.office).flatMap((s) => s.clientes).find((x) => x.pasta === b.data.pasta);
    if (!cl) return reply.code(404).send({ error: 'Cliente não está em nenhum squad.' });
    const clientDir = path.join(c.driveRoot, ...cl.pasta.split(/[\\/]/));
    const redes = path.join(clientDir, layoutMap(c.office.rootPath).novo.redes);
    const insideRedes = (f: string) => { const rel = path.relative(redes, path.resolve(f)); return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel); };
    const pairs: [string, string][] = [];
    const skipped: string[] = [];
    let label = '';
    let after: ((by: string) => void) | undefined;
    const today = todayBr();

    if (b.data.tipo === 'postado' || b.data.tipo === 'encaixar') {
      const files = b.data.files ?? [];
      if (!files.length || !files.every((f) => insideRedes(f) && existsSync(f))) return reply.code(400).send({ error: 'Arquivo fora da pasta REDES SOCIAIS do cliente ou que não existe mais.' });
      if (b.data.tipo === 'postado') {
        label = 'Marcar como postado';
        for (const f of files) {
          if (/[\\/]POSTAD[OA]S?[\\/][^\\/]+$/i.test(f)) { skipped.push(`${path.basename(f)} já está em POSTADO`); continue; }
          pairs.push([f, path.join(postedDirIn(path.dirname(f)), postedName(f, today))]);
        }
      } else {
        if (!b.data.number) return reply.code(400).send({ error: 'Falta o número (NN) da ordem.' });
        label = `Encaixar como ${String(b.data.number).padStart(2, '0')}`;
        const p = parseFeedName(files[0]);
        const fmt = p?.format === 'stopmotion' || p?.format === 'reels' ? 'reels' : p?.format === 'carrossel' ? 'carrossel' : 'estatico';
        const imgs = files.filter((f) => !(fmt === 'reels' && /\.(mp4|mov)$/i.test(f)));
        files.forEach((f) => {
          const i = Math.max(0, imgs.indexOf(f));
          pairs.push([f, path.join(path.dirname(f), squadName({ date: p?.date, format: fmt, theme: p?.theme ?? path.basename(f, path.extname(f)) }, i, imgs.length, path.extname(f)))]);
        });
      }
    } else if (b.data.tipo === 'proximo-mes') {
      // uma peça que não vai sair neste mês: vai para a pasta do mês seguinte, no 1º dia útil livre de lá
      const files = b.data.files ?? [];
      if (!files.length || !files.every((f) => insideRedes(f) && existsSync(f))) return reply.code(400).send({ error: 'Arquivo fora da pasta REDES SOCIAIS do cliente ou que não existe mais.' });
      if (files.some((f) => /[\\/]POSTAD[OA]S?[\\/][^\\/]+$/i.test(f))) return reply.code(400).send({ error: 'Peça em POSTADO já foi ao ar: não vai para o próximo mês.' });
      const mes = b.data.mes ?? today.slice(0, 7);
      const next = nextMonth(mes);
      const scannedNext = await scanClient(c.driveRoot, cl, [mes, next]);
      // pasta do mês seguinte ainda não existe: o nome segue o da pasta deste mês (só o mês muda), como a equipe já usa
      const made = clientPaths(clientDir, layoutMap(c.office.rootPath)).abs('mes', { mes: next });
      const cur = scannedNext.monthDirs[mes];
      const rest = cur ? path.basename(cur).split(' – ').slice(1).join(' – ') : '';
      const nextDir = scannedNext.monthDirs[next] ?? (cur && rest ? path.join(path.dirname(cur), `${path.basename(made).split(' – ')[0]} – ${rest}`) : made);
      if (files.some((f) => path.dirname(path.resolve(f)).toLowerCase() === path.resolve(nextDir).toLowerCase())) return reply.code(400).send({ error: 'A peça já está na pasta do próximo mês.' });
      const oc = all<Client>('SELECT * FROM clients WHERE office_id = ?', c.officeId).find((x) => (x.folder && base(x.folder) === base(cl.pasta)) || squadKey(x.name) === squadKey(cl.nome));
      const own = new Set(files.map((f) => f.toLowerCase()));
      const posts = oc ? all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', c.officeId, oc.id) : [];
      // ocupado: post do Office com dia lá (menos o desta peça) e arquivo da pasta de lá com o dia no nome
      const taken = [
        ...posts.filter((p) => p.status !== 'cancelado' && p.date?.startsWith(next) && ![...p.files, ...p.deliveries.map((d) => d.to)].some((f) => own.has(f.toLowerCase()))).map((p) => p.date),
        ...scannedNext.files.filter((f) => f.month === next).map((f) => parseFeedName(f.path)?.date).filter((d): d is string => !!d?.startsWith(next)),
      ];
      const day = firstFreeWorkday(next, taken);
      const p = parseFeedName(files[0]);
      const theme = p?.theme ?? path.basename(files[0], path.extname(files[0]));
      const format = p?.format === 'stopmotion' || p?.format === 'reels' ? 'reels' : p?.format === 'carrossel' ? 'carrossel' : 'estatico';
      label = `Passar "${theme}" para ${day ? `${day.slice(8)}/${day.slice(5, 7)}` : `${next} (sem dia: o mês está cheio)`}`;
      for (const f of files) pairs.push([f, path.join(nextDir, redate(f, day))]);
      after = (by) => {
        const renames = pairs.map(([from, to]) => ({ from, to }));
        moveHashes(renames);
        if (!oc) return;
        retargetPosts(c.officeId, oc.id, renames);
        if (day) assignPiece(c.officeId, oc.id, { files: pairs.map(([, to]) => to), date: day, format, theme }, by);
      };
    } else {
      // virada do mês: publicado na raiz > POSTADOS do mês; estoque > raiz do mês seguinte. Precisa do feed lido.
      const mes = b.data.mes ?? today.slice(0, 7);
      const scanned = await scanClient(c.driveRoot, cl, [mes]);
      const r = await reportOf(scanned, { from: `${mes}-01`, to: addDays(`${nextMonth(mes)}-01`, -1) }, today);
      if (!cachedFeed(cl.instagram)?.posts.length) return reply.code(409).send({ error: 'Leia o feed do cliente antes da virada: só o feed diz o que já foi ao ar.' });
      const next = nextMonth(mes);
      const nextDir = scanned.monthDirs[next] ?? clientPaths(clientDir, layoutMap(c.office.rootPath)).abs('mes', { mes: next });
      label = `Virada de ${mes} para ${next}`;
      for (const x of r.pieces) {
        if (x.state === 'publicado') {
          for (const f of x.piece.files) if (x.piece.kind === 'raiz') pairs.push([f, path.join(postedDirIn(path.dirname(f)), postedName(f, x.feed!.date))]);
        } else if (x.state === 'estoque') {
          for (const f of x.piece.files) pairs.push([f, path.join(nextDir, path.basename(f))]);
        } else skipped.push(`${x.piece.theme}: ${x.state === 'fora-do-alcance' ? 'mais antiga do que a leitura do feed alcançou' : 'não conferida'}, fica onde está`);
      }
    }
    if (!pairs.length) return reply.code(400).send({ error: skipped.length ? skipped.join('\n') : 'Nada para mover.' });
    const id = randomBytes(6).toString('hex');
    const dir = path.join(process.env.REZZU_TEMP || 'C:\\REZZU-TEMP', 'conferencia');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `plano-${id}.json`);
    const rel = (f: string) => path.relative(redes, f).split(path.sep).join('/');
    writeFileSync(file, JSON.stringify({ base: redes, mover: pairs.map(([o, d]) => [rel(o), rel(d)]) }, null, 1));
    const sim = await runOrganizar(c.office, file, false);
    plans.set(id, { officeId: c.officeId, base: redes, file, pairs, label, clientName: cl.nome, createdAt: Date.now(), after });
    return { id, label, ok: sim.ok, output: sim.output, skipped, count: pairs.length };
  });

  app.post('/api/offices/:officeId/conferencia/plano/:id/executar', async (req, reply) => {
    const c = ctx(req, reply, true);
    if (!c) return;
    const { id } = req.params as { id: string };
    const p = plans.get(id);
    if (!p || p.officeId !== c.officeId) return reply.code(404).send({ error: 'Plano não encontrado (simule de novo).' });
    if (Date.now() - p.createdAt > 30 * 60_000) { plans.delete(id); return reply.code(409).send({ error: 'Plano antigo: simule de novo.' }); }
    const res = await runOrganizar(c.office, p.file, true);
    plans.delete(id);
    if (res.ok) {
      logActivity(c.officeId, `user:${req.user.id}`, 'moveu arquivos na conferência de feed', `${p.clientName}: ${p.label} (${p.pairs.length} arquivos)`);
      // os arquivos já foram: se o registro do post não acompanhar, a próxima leitura da pasta acerta pelo nome
      try { p.after?.(`user:${req.user.id}`); } catch (e) { req.log.error(e); }
    }
    return res.ok ? res : reply.code(409).send({ error: res.output || 'O organizar.py recusou o plano.' });
  });
}
