import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Office } from '@office/shared';
import { commitAll, pushSkills, skillsDirOf, skillsState } from './skillsRepo.ts';

/** Nunca liberado, mesmo que um modelo de funcionário peça. */
export const ALWAYS_DENIED = [
  'Bash(rm:*)', 'Bash(rmdir:*)', 'Bash(del:*)', 'Bash(rd:*)', 'Bash(format:*)', 'Bash(git push:*)',
  'Bash(mv:*)', 'Bash(move:*)', 'Bash(ren:*)',
  'PowerShell(Remove-Item:*)', 'PowerShell(Move-Item:*)', 'PowerShell(Rename-Item:*)', 'PowerShell(Clear-Content:*)',
  'mcp__claude_ai_Google_Drive__trash_file', 'mcp__claude_ai_Google_Drive__share_file',
  'mcp__claude_ai_Notion__notion-delete-pages', 'mcp__claude_ai_Notion__notion-delete-databases',
];

/**
 * Comando que o Office roda por fora do Claude Code (segundo plano) passa pelas mesmas travas do Bash: cada trecho
 * (separado por ;, &&, ||, |, quebra de linha ou subcomando) não pode começar por um comando bloqueado, e cmdlets de
 * apagar ou mover do PowerShell não valem em lugar nenhum. Devolve o que bloqueou, ou null.
 */
export function blockedCommand(command: string) {
  const prefixes = ALWAYS_DENIED.map((r) => r.match(/^Bash\((.+):\*\)$/)?.[1]).filter((p): p is string => !!p);
  const cmdlets = ALWAYS_DENIED.map((r) => r.match(/^PowerShell\((.+):\*\)$/)?.[1]).filter((p): p is string => !!p);
  for (const c of cmdlets) if (command.toLowerCase().includes(c.toLowerCase())) return c;
  for (const raw of command.split(/&&|\|\||[;|\n`]|\$\(|\(/)) {
    // tira prefixos que não mudam o comando (sudo, env, VAR=x) e o caminho do executável
    const seg = raw.trim().replace(/^(?:sudo\s+|env\s+|\w+=\S*\s+)+/, '').replace(/^["']?(?:[\w.:-]*[\\/])+/, '');
    for (const p of prefixes) if (seg === p || seg.toLowerCase().startsWith(`${p.toLowerCase()} `) || seg.toLowerCase().startsWith(`${p.toLowerCase()}.exe`)) return p;
  }
  return null;
}

/** Caminho absoluto no formato das regras de permissão do Claude Code: C:\Pasta vira //c/Pasta. */
export function ruleRoot(dir: string) {
  const abs = path.resolve(dir).replaceAll('\\', '/');
  const drive = abs.match(/^([A-Za-z]):\/(.*)$/);
  return drive ? `//${drive[1].toLowerCase()}/${drive[2]}` : `/${abs}`;
}

/**
 * As skills ficam na raiz do escritório, que o funcionário precisa enxergar, e valem para todos os clientes na hora.
 * Ele lê e usa, mas não altera: o que aprendeu vai no resumo da tarefa, e quem decide é o diretor de arte.
 */
export function deniedTools(rootPath: string, skillsOpen = false) {
  if (skillsOpen) return [...ALWAYS_DENIED];
  const skills = `${ruleRoot(rootPath)}/.claude/skills/**`;
  return [...ALWAYS_DENIED, `Edit(${skills})`, `Write(${skills})`, `NotebookEdit(${skills})`];
}

/**
 * Permissão explícita para mexer nas skills, como no terminal: o funcionário pede (`pedir_skills`), o dono permite na
 * conversa e a próxima parte da tarefa roda com as skills liberadas. Vale para um processo só; o que mudar o Office
 * registra no git das skills ao fim dele.
 */
export interface SkillsUnlock { by: string; byName: string; reason: string }
const skillsUnlocks = new Map<string, SkillsUnlock>();
export const unlockSkills = (jobId: string, u: SkillsUnlock) => { skillsUnlocks.set(jobId, u); };
export function takeSkillsUnlock(jobId: string) {
  const u = skillsUnlocks.get(jobId) ?? null;
  skillsUnlocks.delete(jobId);
  return u;
}

/** Grava no histórico das skills (e envia, com cópia remota) o que o funcionário mudou com permissão; devolve o aviso. */
export function recordWorkerSkills(office: Pick<Office, 'rootPath'>, worker: string, u: SkillsUnlock, files: string[], git = { commitAll, pushSkills, skillsState }) {
  const dir = skillsDirOf(office);
  const rel = files.map((f) => f.replace(/^"(.*)"$/, '$1'));
  let ref: string | null = null;
  let note = '';
  try {
    ref = git.commitAll(dir, `Office: ${worker} (permitido por ${u.byName}) - ${u.reason}`.slice(0, 200), rel);
  } catch (e) { note = ` Não consegui registrar no histórico: ${(e as Error).message.split('\n')[0].slice(0, 160)}.`; }
  if (ref) {
    if (git.skillsState(office).remote) {
      try { git.pushSkills(office); note = ` Registrado no histórico das skills (${ref}) e enviado.`; }
      catch { note = ` Registrado no histórico das skills (${ref}); o envio falhou e fica em Ajustes > Skills > Enviar agora.`; }
    } else note = ` Registrado no histórico das skills (${ref}).`;
  }
  return `${worker} alterou as skills com permissão de ${u.byName}: ${rel.slice(0, 8).join(', ')}${rel.length > 8 ? ` e mais ${rel.length - 8}` : ''}.${note}`;
}

/**
 * Pastas citadas num pedido, como o cartão de memória de onde chegam os brutos. Pasta com espaço pode vir sem aspas:
   * tenta do trecho mais longo para o mais curto até achar algo que exista. Raiz de disco nunca conta.
 */
export function mentionedDirs(text: string) {
  const found = new Set<string>();
  for (const m of text.replaceAll('`', '').matchAll(/[A-Za-z]:[\\/][^\r\n"<>|?*]*/g)) {
    const words = m[0].split(' ');
    for (let n = words.length; n > 0; n--) {
      const p = path.normalize(words.slice(0, n).join(' ').replace(/[,;.)]+$/, ''));
      if (!existsSync(p)) continue;
      const dir = statSync(p).isDirectory() ? p : path.dirname(p);
      if (path.parse(dir).root !== path.resolve(dir)) found.add(dir.replace(/[\\/]+$/, ''));
      break;
    }
  }
  return [...found];
}

/** Pastas extras que existem agora. Um HD desconectado não pode impedir o funcionário de começar. */
export function availableDirs(dirs: string[], exists: (p: string) => boolean = existsSync) {
  const ok = dirs.filter((d) => exists(d));
  return { ok, missing: dirs.filter((d) => !ok.includes(d)) };
}
