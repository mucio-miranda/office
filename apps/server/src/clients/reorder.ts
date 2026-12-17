import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Client, ContentPost, Office, PostFormat, RenamePlan } from '@office/shared';
import { all } from '../db.ts';
import type { ClientReport } from '../feed/core.ts';
import { parseFeedName } from '../feed/names.ts';
import { plannedOf, reportOf } from '../feed/report.ts';
import { readSquads, scanClient } from '../feed/scan.ts';
import { lastDayOfMonth, monthsIn } from '../feed/workdays.ts';
import { clientDriveFolder } from './drive.ts';
import { layoutMap } from './layout.ts';
import { assignPiece, linkPiece, mergeCarousel, postSnapshot, retargetPosts, runRenames, saveRenames } from './month.ts';
import { isVersionOf, orderPlan, type OrderPiece } from './order.ts';
import { squadKey } from './squads.ts';

/**
 * Conteúdo do mês → pasta do Drive: mudar o dia de uma peça, juntar um carrossel ou clicar em "Organizar nomes" deixa
 * o `NN` e o dia dos arquivos como as peças aparecem no calendário. Cada ação vira um registro só em
 * `folder_renames`, que desfaz nomes e datas juntos.
 */

const todayBr = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const base = (p: string) => squadKey(p.split(/[\\/]/).filter(Boolean).pop() ?? '');
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Uma mudança de cada vez por cliente: a segunda precisa ler a pasta já com os nomes da primeira. */
const queue = new Map<string, Promise<unknown>>();
function inTurn<T>(clientId: string, fn: () => Promise<T>): Promise<T> {
  const run = (queue.get(clientId) ?? Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  queue.set(clientId, tail);
  tail.then(() => { if (queue.get(clientId) === tail) queue.delete(clientId); });
  return run;
}

/** O calendário do cliente como a página mostra (mesma varredura e mesmas sugestões). */
async function calendarOf(office: Office, client: Client, mes: string, until: string | null, extra: Record<string, string> = {}) {
  if (!office.driveRoot || !existsSync(office.driveRoot)) return null;
  const list = readSquads(office.rootPath).flatMap((s) => s.clientes);
  const info = list.find((x) => client.folder && base(x.pasta) === base(client.folder)) ?? list.find((x) => squadKey(x.nome) === squadKey(client.name))
    ?? { nome: client.name, pasta: clientDriveFolder(office.driveRoot, client), instagram: null, status: null };
  const today = todayBr();
  const from = `${mes}-01`;
  const to = until && DATE.test(until) && until >= from ? until : lastDayOfMonth(mes);
  const scanned = await scanClient(office.driveRoot, info, monthsIn(from < today ? from : today, to));
  return reportOf(scanned, { from, to }, today, { ...plannedOf(office.id, client.id), ...extra });
}

const officeFormat = (f: string | null): PostFormat => (f === 'carrossel' ? 'carrossel' : f === 'reels' || f === 'stopmotion' ? 'reels' : 'estatico');
const postFiles = (p: ContentPost) => [...p.files, ...p.deliveries.map((d) => d.to)].map((f) => f.toLowerCase());
const postsOfClient = (office: Office, client: Client) => all<ContentPost>('SELECT * FROM content_posts WHERE office_id = ? AND client_id = ?', office.id, client.id);

function toOrder(rep: ClientReport, planned: Record<string, string>, posts: ContentPost[]): OrderPiece[] {
  const themes = new Map(posts.filter((p) => p.status !== 'cancelado').flatMap((p) => postFiles(p).map((f): [string, string] => [f, p.theme])));
  const booked = new Set(posts.filter((p) => p.status === 'programado').flatMap(postFiles));
  return rep.pieces.map(({ piece, state, suggested }) => {
    const day = piece.files.map((f) => planned[f.toLowerCase()]).find(Boolean) ?? null;
    // arquivo com nome solto (sem número nem formato): o tema bom é o do post do calendário
    const loose = piece.files.every((f) => parseFeedName(f)?.number == null && !/^\s*(\d{4}-\d{2}-\d{2}\s+)?(est[aá]tico|carrossel|reels?|stop)\b/i.test(path.basename(f)));
    const theme = (loose && piece.files.map((f) => themes.get(f.toLowerCase())).find(Boolean)) || piece.theme;
    // agendado com hora: o dia é o do agendamento, mesmo que já tenha passado e o feed ainda não mostre
    const date = day && piece.files.some((f) => booked.has(f.toLowerCase())) ? day : suggested ?? day;
    return {
      month: piece.month, kind: piece.kind, number: piece.number, format: officeFormat(piece.format), keepName: piece.format === 'stopmotion' || /^capa\b/i.test(piece.theme),
      theme, files: piece.files, date, chosen: !!day, fixed: !!day && day === date, live: state === 'publicado' || piece.kind === 'postado',
    };
  });
}

/** Renomeia o que mudou de número por causa das peças `files` (nas pastas dos meses delas). */
async function follow(office: Office, client: Client, mes: string, until: string | null, files: string[]) {
  const rep = await calendarOf(office, client, mes, until);
  if (!rep) return { renamed: [] as RenamePlan[], skipped: [] as string[] };
  const want = new Set(files.map((f) => f.toLowerCase()));
  const pieces = toOrder(rep, plannedOf(office.id, client.id), postsOfClient(office, client));
  const months = new Set(pieces.filter((p) => p.files.some((f) => want.has(f.toLowerCase()))).map((p) => p.month));
  const { plan, skipped } = orderPlan(pieces.filter((p) => months.has(p.month)), { all: false, moved: files });
  const renamed = plan.length ? runRenames(plan) : [];
  retargetPosts(office.id, client.id, renamed);
  return { renamed, skipped };
}

export interface OrderResult {
  id: string | null;
  renamed: RenamePlan[];
  skipped: string[];
  /** O dia mudou, mas os nomes não. */
  nameError?: string;
}

/** Roda uma mudança de data (`change`) e em seguida acerta os nomes; tudo num registro só para desfazer. */
export function changeDates(office: Office, client: Client, mes: string, until: string | null, files: string[], by: string, change: () => string | null): Promise<OrderResult | string> {
  return inTurn(client.id, async () => {
    const before = postSnapshot(office.id, client.id);
    const err = change();
    if (err) return err;
    let res: { renamed: RenamePlan[]; skipped: string[] } = { renamed: [], skipped: [] };
    let nameError: string | undefined;
    // o dia já está salvo: arquivo aberto ou Drive fora do ar não pode desfazer a escolha da pessoa
    try { res = await follow(office, client, mes, until, files); } catch (e) { nameError = (e as Error).message; }
    return { id: saveRenames(office.id, client.id, mes, res.renamed, before, by), ...res, ...(nameError ? { nameError } : {}) };
  });
}

/**
 * Mudou o dia pelo Calendário do Office (ou um funcionário mudou): se a peça já está na pasta do mês, o nome acompanha.
 * `save` grava os posts; sem peça pronta mudando de dia, é só isso.
 */
export async function followSave<T>(office: Office, client: Client, items: { id?: string; date?: string }[], by: string, save: () => T): Promise<T> {
  const posts = new Map(postsOfClient(office, client).map((p) => [p.id, p]));
  const moved = items.flatMap((i) => { const p = i.id ? posts.get(i.id) : undefined; return p && i.date && i.date !== p.date && p.status !== 'postado' && p.status !== 'cancelado' ? [{ p, date: i.date }] : []; });
  const files = moved.flatMap(({ p }) => [...p.files, ...p.deliveries.map((d) => d.to)]).filter((f) => existsSync(f));
  if (!files.length) return save();
  let out: T | undefined;
  await changeDates(office, client, moved.map((m) => m.date).sort()[0].slice(0, 7), moved.map((m) => lastDayOfMonth(m.date.slice(0, 7))).sort().at(-1)!, files, by, () => { out = save(); return null; });
  return out as T;
}

export interface MoveItem { files: string[]; date: string | null; format?: PostFormat | null; theme: string; posted?: boolean }

/** Põe cada peça no dia escolhido (duas quando trocam de lugar) e renomeia pela ordem nova. */
export const movePieces = (office: Office, client: Client, mes: string, until: string | null, items: MoveItem[], by: string) =>
  changeDates(office, client, mes, until, items.flatMap((i) => i.files), by, () => {
    for (const it of items) {
      const r = assignPiece(office.id, client.id, it, by);
      if (typeof r === 'string') return r;
    }
    return null;
  });

/** "Organizar nomes": a pasta do mês inteira na ordem do calendário. Com `preview`, só devolve o plano. */
export function organizeNames(office: Office, client: Client, mes: string, until: string | null, by: string, preview: boolean) {
  return inTurn(client.id, async () => {
    const posts = postsOfClient(office, client);
    const known = new Set(posts.flatMap(postFiles));
    const first = await calendarOf(office, client, mes, until);
    if (!first) return 'O Drive da agência não está montado. Abra o Google Drive para computador e tente de novo.';
    // a data que só existe no nome vale como dia marcado: passa para o calendário
    const loose = first.pieces.filter((x) => x.piece.month === mes && x.piece.date && x.state !== 'publicado' && x.piece.kind !== 'postado' && !/\bstor(y|ies)$/i.test(x.piece.theme) && !x.piece.files.some((f) => known.has(f.toLowerCase())));
    // a versão ("so foto") tem a data da peça principal no nome, mas não é outro post
    const dated = loose.filter((x) => !first.pieces.some((m) => m !== x && m.piece.month === mes && m.piece.kind !== 'postado' && isVersionOf(m.piece, x.piece)));
    const extra = Object.fromEntries(dated.flatMap((x) => x.piece.files.map((f) => [f.toLowerCase(), x.piece.date!])));
    const rep = dated.length ? (await calendarOf(office, client, mes, until, extra))! : first;
    const pieces = toOrder(rep, { ...plannedOf(office.id, client.id), ...extra }, posts).filter((p) => p.month === mes);
    const { plan, skipped, fix, undated } = orderPlan(pieces, { all: true });
    const marked = dated.length + fix.length;
    if (preview || (!plan.length && !marked)) return { id: null, renamed: plan, skipped, dated: marked, undated };
    const before = postSnapshot(office.id, client.id);
    // primeiro os nomes: se um arquivo estiver aberto, nada muda (nem o calendário)
    const renamed = plan.length ? runRenames(plan) : [];
    for (const { piece } of dated) linkPiece(office.id, client.id, { files: piece.files, date: piece.date!, format: officeFormat(piece.format), theme: piece.theme, number: piece.number }, by);
    for (const p of fix) linkPiece(office.id, client.id, { files: p.files, date: p.date!, format: p.format, theme: p.theme, number: p.number }, by);
    retargetPosts(office.id, client.id, renamed);
    return { id: saveRenames(office.id, client.id, mes, renamed, before, by), renamed, skipped, dated: marked, undated };
  });
}

/**
 * Junta peças num carrossel. Com `primary`, a primeira peça é o post clicado no calendário: fica com o dia, o número e o
 * tema dela, e os posts das outras saem do calendário.
 */
export function joinCarousel(office: Office, client: Client, mes: string, until: string | null, files: string[], theme: string, primary: boolean, by: string) {
  return inTurn(client.id, async () => {
    const before = postSnapshot(office.id, client.id);
    const res = mergeCarousel(office, client, mes, files, theme, primary, by);
    if (typeof res === 'string') return res;
    let { renamed, number, files: out } = res;
    // sem número antes, ganhou o próximo livre: se ela tem dia, vai para o lugar certo da ordem
    if (res.numbered) {
      try {
        const more = (await follow(office, client, mes, until, out)).renamed;
        const next = new Map(more.map((r) => [r.from.toLowerCase(), r.to]));
        const mine = new Set(renamed.map((r) => r.to.toLowerCase()));
        renamed = [...renamed.map((r) => ({ from: r.from, to: next.get(r.to.toLowerCase()) ?? r.to })), ...more.filter((r) => !mine.has(r.from.toLowerCase()))].filter((r) => r.from !== r.to);
        out = out.map((f) => next.get(f.toLowerCase()) ?? f);
        number = parseFeedName(out[0])?.number ?? number;
      } catch { /* o carrossel está feito; a ordem se acerta no "Organizar nomes" */ }
    }
    return { id: saveRenames(office.id, client.id, mes, renamed, before, by), renamed, number, files: out };
  });
}
