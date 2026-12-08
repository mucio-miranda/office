// Gancho do Claude Code para os recursos que a máquina tem um só: o Chrome e o render de vídeo.
// - Chrome (PreToolUse nas ferramentas do navegador): pede a vez ao Office antes de cada uso.
// - Prévia (PostToolUse no Bash e no Read): o vídeo ou a imagem que saiu ou foi aberto aparece no estúdio na hora.
// - Render (PreToolUse no Bash): só quando o comando renderiza ou transcreve (ffmpeg, Whisper, motor de vídeo);
//   devolve a vez no PostToolUse do mesmo comando. Roteiro, decupagem e leitura de arquivos seguem em paralelo.
// Enquanto outro cliente usa, espera. Se o Office não responder, libera o uso: sem o gancho o trabalho segue como
// antes, só sem a fila. JavaScript puro, sem dependências, para rodar igual no repositório e no app instalado.

const API = process.env.OFFICE_API;
const TOKEN = process.env.OFFICE_JOB_TOKEN;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Comandos que disputam a máquina inteira (CPU/GPU): render e transcrição. */
export const RENDER_RE = /\b(ffmpeg|whisper|faster[-_]whisper|remotion|hyperframes|video-engine|render\w*|editar[-_ ]?video|story[-_ ]?(reuniao|broll))\b/i;

/** Vídeo ou imagem citado no comando, na saída dele ou no arquivo aberto: vai para a prévia ao vivo do estúdio. */
export const MEDIA_RE = /\.(mp4|mov|m4v|webm|png|jpe?g|webp)(?![a-z])/i;

/**
 * Espera e segundo plano dentro da sessão seguram a conversa: o funcionário responde, mas o processo fica aberto até o
 * comando acabar, e as mensagens da pessoa esperam junto (07/12/2026: 2h47 sem resposta). Comando demorado vai para o
 * Office (segundo_plano_iniciar), que mostra o progresso e acorda o funcionário no fim. Devolve o motivo, ou null.
 */
export function blockReason(tool, input = {}) {
  const how = 'Rode pelo Office com a ferramenta segundo_plano_iniciar (comando, pasta, título), diga à pessoa o que está rodando e encerre a sua parte: o progresso aparece na conversa e o resultado chega aqui quando terminar.';
  if (tool === 'Monitor') return `Monitor não é usado aqui: ele segura a conversa. ${how}`;
  if (tool !== 'Bash') return null;
  if (input.run_in_background === true) return `Comando em segundo plano dentro da conversa trava as mensagens da pessoa. ${how}`;
  const command = String(input.command ?? '');
  if (/\b(until|while)\b[\s\S]*\bsleep\b/.test(command)) return `Espera em laço (until/while com sleep) deixa a pessoa sem notícia. ${how} Para ver um que já roda: segundo_plano_ver.`;
  const long = [...command.matchAll(/\bsleep\s+(\d+)/g)].some((m) => Number(m[1]) > 120);
  if (long) return `Espera longa com sleep deixa a pessoa sem notícia. ${how}`;
  return null;
}

async function call(tool, body = {}) {
  const res = await fetch(`${API}/api/agente/${tool}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) return true;
  return (await res.json()).ok === true;
}

async function wait(tool) {
  for (;;) {
    let ok = true;
    try { ok = await call(tool); } catch { ok = true; }
    if (ok) return;
    await sleep(3000);
  }
}

async function readEvent() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  try { return JSON.parse(raw); } catch { return {}; }
}

// nos testes o arquivo só é importado (para conferir o RENDER_RE), sem ler o stdin
if (!process.env.OFFICE_HOOK_TEST) {
  const ev = await readEvent();
  const why = ev.hook_event_name === 'PostToolUse' ? null : blockReason(String(ev.tool_name ?? ''), ev.tool_input ?? {});
  if (why) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
    process.exit(0);
  }
  if (API && TOKEN) {
    const tool = String(ev.tool_name ?? '');
    const post = ev.hook_event_name === 'PostToolUse';
    if (tool.startsWith('mcp__claude-in-chrome')) { if (!post) await wait('navegador_pegar'); }
    else if (tool === 'Bash') {
      const command = String(ev.tool_input?.command ?? '');
      if (RENDER_RE.test(command)) {
        if (post) { try { await call('render_liberar'); } catch { /* o fim da tarefa libera */ } }
        else await wait('render_pegar');
      }
      if (post) {
        const r = ev.tool_response;
        const out = typeof r === 'string' ? r : [r?.stdout, r?.stderr].filter(Boolean).join(' ');
        const texto = `${command} ${String(out ?? '').slice(-20000)}`;
        if (MEDIA_RE.test(texto) || RENDER_RE.test(command)) { try { await call('previa', { texto, cwd: ev.cwd }); } catch { /* prévia é extra */ } }
      }
    } else if (tool === 'Read' && post) {
      const file = String(ev.tool_input?.file_path ?? '');
      if (MEDIA_RE.test(file)) { try { await call('previa', { texto: `"${file}"`, cwd: ev.cwd }); } catch { /* prévia é extra */ } }
    }
  }
  process.exit(0);
}
