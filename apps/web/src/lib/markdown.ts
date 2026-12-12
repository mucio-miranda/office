import { Marked } from 'marked';
import DOMPurify from 'dompurify';

/** Parece um caminho de arquivo/pasta: C:\..., \\servidor\..., ou relativo com barra invertida (espaços valem). */
const PATH_RE = /^([a-z]:[\\/]|\\\\|[^`<>|\n]*[^\s`<>|\n]\\)/i;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    // código inline que é um caminho ganha data-path: a UI transforma em "abrir no Explorer"
    codespan({ text }) {
      const raw = text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      return PATH_RE.test(raw) ? `<code class="path" data-path="${escape(raw)}" title="Abrir no Explorer">${text}</code>` : `<code>${text}</code>`;
    },
    link({ href, text }) {
      return `<a href="${escape(href)}" target="_blank" rel="noreferrer">${text}</a>`;
    },
  },
});

/**
 * Cache do HTML pronto: a conversa redesenha a cada tecla e a cada evento do servidor, e refazia o markdown e o
 * DOMPurify de todas as mensagens (centenas) toda vez; era isso que atrasava a digitação (12/12/2026).
 */
const cache = new Map<string, string>();
const CACHE_MAX = 4000;

/** Markdown do agente → HTML seguro (tabelas, listas, títulos, código, citações, links). */
export function renderMarkdown(src: string) {
  const hit = cache.get(src);
  if (hit !== undefined) return hit;
  const html = DOMPurify.sanitize(md.parse(src, { async: false }) as string, { ADD_ATTR: ['target', 'data-path'] });
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(src, html);
  return html;
}
