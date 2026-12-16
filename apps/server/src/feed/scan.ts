import { readFileSync, readdirSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Alert, DriveFile, FolderKind } from './core.ts';
import { nextMonth } from './workdays.ts';
import { cleanHandle } from './instagram.ts';

/**
 * Varredura do Drive para a Conferência de Feed. Clientes vêm do squads.json (só `squads[].clientes`, sem `ex_clientes`,
 * sem `pasta: null`; a mesma pasta repetida é um cliente só). Pasta do mês: `REDES SOCIAIS\AAAA-MM Mês – Cliente`, ou a
 * antiga `REDES SOCIAIS\DEZEMBRO` (aceita, com aviso de pasta fora do padrão). Tudo assíncrono: o Drive é em streaming.
 */

export interface SquadClient { nome: string; pasta: string; instagram: string | null; status: string | null }
export interface SquadInfo { id: string; nome: string; socialMedia: string | null; design: string | null; clientes: SquadClient[] }

export const squadsFile = (rootPath: string) => path.join(rootPath, '.claude', 'skills', '_global', 'squads.json');

export function readSquads(rootPath: string): SquadInfo[] {
  let raw: any;
  try { raw = JSON.parse(readFileSync(squadsFile(rootPath), 'utf8').replace(/^﻿/, '')); } catch { return []; }
  return (Array.isArray(raw?.squads) ? raw.squads : []).map((s: any) => {
    const seen = new Set<string>();
    const clientes: SquadClient[] = [];
    for (const c of Array.isArray(s.clientes) ? s.clientes : []) {
      if (typeof c?.pasta !== 'string' || !c.pasta.trim()) continue;
      const k = c.pasta.replace(/\\/g, '/').toUpperCase();
      const prev = clientes.find((x) => x.pasta.replace(/\\/g, '/').toUpperCase() === k);
      if (prev) { prev.instagram ??= cleanHandle(c.instagram); continue; }
      if (seen.has(k)) continue;
      seen.add(k);
      clientes.push({ nome: String(c.nome ?? path.basename(c.pasta)), pasta: c.pasta, instagram: cleanHandle(c.instagram), status: typeof c.status === 'string' ? c.status : null });
    }
    return { id: String(s.id), nome: String(s.nome ?? s.id), socialMedia: s.social_media ?? null, design: s.design_producao ?? null, clientes };
  });
}

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

async function entries(dir: string) {
  try { return await readdir(dir, { withFileTypes: true }); } catch { return []; }
}

/** A pasta do mês: padrão (`AAAA-MM …`) ou antiga (nome do mês). */
export async function findMonthDir(redes: string, month: string) {
  return pickMonthDir(redes, (await entries(redes)).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name), month);
}
/** O mesmo, sem esperar (para quem lê a pasta do mês no meio de outra conta: agenda, Gestão do mês). */
export function findMonthDirSync(redes: string, month: string) {
  let list: string[] = [];
  try { list = readdirSync(redes, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name); } catch { return null; }
  return pickMonthDir(redes, list, month);
}
function pickMonthDir(redes: string, list: string[], month: string) {
  const std = list.find((n) => n.startsWith(`${month} `) || n === month);
  if (std) return { dir: path.join(redes, std), standard: true };
  const name = MESES[Number(month.slice(5, 7)) - 1];
  const old = list.find((n) => norm(n) === name || norm(n) === `${name} ${month.slice(0, 4)}`);
  if (old) return { dir: path.join(redes, old), standard: false };
  return null;
}

const IGNORE = /^(ENSAIOS?|DESCARTAD[AO]S?|RESERVAS?|VERS(Õ|O)ES ANTIGAS|_ANTIGOS|TUNNING|STOR(Y|IES)|LEGENDAS?|DOCS\b|ROTEIROS?|TR[ÁA]FEGO)/i;
const POSTED = /^POSTAD[OA]S?$/i;
const SCHEDULED = /^AGENDAD[OA]S?$/i;
const VIDEOS = /^V[ÍI]DEOS\s*[–-]/i;

/** Arquivos do mês que podem ser post, com a pasta de onde vieram (raiz, POSTADO, Agendado; a de vídeos conta como raiz). */
export async function scanMonth(dir: string, month: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  const take = async (d: string, kind: FolderKind, depth: number) => {
    for (const e of await entries(d)) {
      const full = path.join(d, e.name);
      if (e.isFile()) { out.push({ path: full, month, kind }); continue; }
      if (!e.isDirectory() || depth <= 0 || IGNORE.test(e.name)) continue;
      if (POSTED.test(e.name)) await take(full, 'postado', 0);
      else if (SCHEDULED.test(e.name)) await take(full, 'agendado', 0);
      else if (kind === 'raiz' && VIDEOS.test(e.name)) await take(full, 'raiz', 1);
    }
  };
  await take(dir, 'raiz', 2);
  return out;
}

export interface ScannedClient { info: SquadClient; dir: string | null; files: DriveFile[]; alerts: Alert[]; monthDirs: Record<string, string | null> }

/** Varre os meses pedidos de um cliente e o mês seguinte ao último (só para saber se a pasta existe). */
export async function scanClient(driveRoot: string, c: SquadClient, months: string[], redesName = 'REDES SOCIAIS'): Promise<ScannedClient> {
  const dir = path.join(driveRoot, ...c.pasta.split(/[\\/]/));
  const alerts: Alert[] = [];
  const monthDirs: Record<string, string | null> = {};
  try { await stat(dir); } catch {
    return { info: c, dir: null, files: [], alerts: [{ kind: 'sem-pasta', text: `Pasta do cliente não encontrada no Drive: ${dir}`, severity: 'alta' }], monthDirs };
  }
  const redes = path.join(dir, redesName);
  const files: DriveFile[] = [];
  for (const m of months) {
    const found = await findMonthDir(redes, m);
    monthDirs[m] = found?.dir ?? null;
    if (!found) continue;
    if (!found.standard) alerts.push({ kind: 'fora-do-padrao', text: `Pasta do mês fora do padrão: ${found.dir} (o padrão é "${m} Mês – Cliente").`, file: found.dir, severity: 'baixa' });
    files.push(...await scanMonth(found.dir, m));
  }
  const today = new Date().toISOString().slice(0, 7);
  const next = nextMonth(today);
  if (!(next in monthDirs)) monthDirs[next] = (await findMonthDir(redes, next))?.dir ?? null;
  if (!monthDirs[next]) alerts.push({ kind: 'mes-seguinte', text: `Ainda não existe a pasta do mês seguinte (${next}).`, severity: 'media' });
  return { info: c, dir, files, alerts, monthDirs };
}
