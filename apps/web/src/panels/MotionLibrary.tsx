import { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Search } from 'lucide-react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import type { MotionProject } from './MotionStudio';

/**
 * Biblioteca do HyperFrames (blocos = cenas prontas, componentes = efeitos e peças) dentro do Estúdio. "Usar neste
 * vídeo" instala o item no projeto aberto e pede ao funcionário, na conversa do cliente, para encaixar onde a pessoa disse.
 * As prévias vêm do servidor do HyperFrames; o material do cliente não sai da máquina.
 */

export interface CatalogItem {
  auto?: boolean;
  name: string; type: 'block' | 'component'; title: string; description: string; tags: string[];
  dimensions?: { width: number; height: number }; duration?: number; preview?: { video?: string; poster?: string };
}

const FILTERS: { id: string; label: string; test: (i: CatalogItem) => boolean }[] = [
  { id: 'tudo', label: 'Tudo', test: () => true },
  { id: 'legenda', label: 'Legendas', test: (i) => i.tags.includes('captions') },
  { id: 'transicao', label: 'Transições', test: (i) => i.tags.some((t) => t === 'transition' || t === 'transition-primitive') },
  { id: 'texto', label: 'Texto', test: (i) => i.tags.some((t) => t === 'typography' || t === 'text') },
  { id: 'sobre', label: 'Sobreposições', test: (i) => i.tags.includes('overlay') },
  { id: 'fundo', label: 'Fundos', test: (i) => i.tags.some((t) => t === 'background' || t === 'texture') },
  { id: 'vertical', label: 'Cenas verticais', test: (i) => i.type === 'block' && !!i.dimensions && i.dimensions.height > i.dimensions.width },
];

// catálogo guardado entre aberturas do painel (o servidor também guarda)
let cache: CatalogItem[] | null = null;
let loading: Promise<CatalogItem[]> | null = null;
export function useCatalog(officeId: string) {
  const [items, setItems] = useState<CatalogItem[] | null>(cache);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (cache) return;
    loading ??= api<{ items: CatalogItem[] }>(`/api/offices/${officeId}/motion/catalogo`).then((r) => (cache = r.items)).finally(() => { loading = null; });
    loading.then(setItems, (e: Error) => setErr(e.message));
  }, [officeId]);
  return { items, err };
}

export function MotionLibrary({ p, applyCaption }: { p: MotionProject; applyCaption?: (name: string) => Promise<boolean> }) {
  const office = useStore((s) => s.office)!;
  const notify = useStore((s) => s.notify);
  const { items, err } = useCatalog(office.id);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('tudo');
  const [open, setOpen] = useState<string | null>(null);
  const [onde, setOnde] = useState('');
  const [busy, setBusy] = useState(false);
  // algumas prévias do catálogo não abrem (o servidor deles recusa): cai no marcador
  const [broken, setBroken] = useState<Set<string>>(new Set());

  const shown = useMemo(() => {
    if (!items) return [];
    const f = FILTERS.find((x) => x.id === filter)!;
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => f.test(i) && words.every((w) => `${i.name} ${i.title} ${i.description} ${i.tags.join(' ')}`.toLowerCase().includes(w)))
      .sort((a, b) => Number(!!b.preview) - Number(!!a.preview));
  }, [items, q, filter]);

  const use = async (it: CatalogItem) => {
    setBusy(true);
    // legenda pronta com projeto de takes: o Office aplica na hora, sem passar pelo funcionário
    if (it.auto && applyCaption) {
      const ok = await applyCaption(it.name);
      setBusy(false);
      if (ok) { setOpen(null); return; }
      setBusy(true);
    }
    try {
      const r = await api<{ arquivos: string[]; snippet: string | null }>(`/api/offices/${office.id}/motion/catalogo/usar`, { body: { dir: p.dir, nome: it.name } });
      if (p.clientId) {
        const text = `Instalei "${it.title}" (${it.name}, ${it.type === 'block' ? 'bloco' : 'componente'} da biblioteca do HyperFrames) no projeto "${p.name}" (${p.dir}).\n`
          + `Arquivos: ${r.arquivos.join(', ') || 'ver compositions/'}.\n`
          + (r.snippet ? `Trecho para incluir no index.html:\n\`\`\`html\n${r.snippet}\n\`\`\`\n` : '')
          + `Encaixe no vídeo: ${onde.trim() || 'onde fizer mais sentido, e me diga onde pôs'}. Ajuste cores e fontes à marca do cliente, prenda o tempo a uma frase (data-frase) se o projeto tiver takes.json, rode o check do HyperFrames e me avise quando a prévia estiver atualizada.`;
        await api(`/api/offices/${office.id}/clients/${p.clientId}/conversa`, { body: { text } });
        notify(`"${it.title}" instalado. O funcionário vai encaixar no vídeo.`);
      } else notify(`"${it.title}" instalado no projeto. Projeto sem cliente: peça o encaixe numa conversa.`);
      setOpen(null); setOnde('');
    } catch (e) { notify((e as Error).message); }
    setBusy(false);
  };

  if (err) return <span className="error small">{err}</span>;
  if (!items) return <span className="row gap muted small"><Loader2 className="spin" size={14} /> Carregando a biblioteca…</span>;

  return (
    <div className="lib-panel">
      <label className="lib-search">
        <Search size={14} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar (em inglês: zoom, glitch, wipe, title…)" aria-label="Buscar na biblioteca" />
      </label>
      <div className="lib-filters" role="group" aria-label="Filtro">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className={`chip ${filter === f.id ? 'on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
        ))}
      </div>
      <span className="muted small">{shown.length} de {items.length} itens · bloco = cena pronta, componente = efeito ou peça</span>
      <ul className="lib-list">
        {shown.slice(0, 120).map((it) => (
          <li key={it.name} className={`lib-item ${open === it.name ? 'open' : ''}`}>
            <button type="button" className="lib-head" aria-expanded={open === it.name} onClick={() => { setOpen(open === it.name ? null : it.name); setOnde(''); }}>
              {it.preview?.poster && !broken.has(it.name)
                ? <img className="lib-thumb" src={it.preview.poster} alt="" loading="lazy" onError={() => setBroken((b) => new Set(b).add(it.name))} />
                : <span className="lib-thumb none">{it.type === 'block' ? 'cena' : 'efeito'}</span>}
              <span className="lib-info">
                <b>{it.title}</b>
                <span className="small muted">{it.type === 'block' ? 'Bloco' : 'Componente'}{it.dimensions ? ` · ${it.dimensions.width}×${it.dimensions.height}` : ''}{it.duration ? ` · ${it.duration.toFixed(1).replace('.', ',')} s` : ''}</span>
              </span>
            </button>
            {open === it.name && (
              <div className="lib-detail">
                {it.preview?.video && !broken.has(`v:${it.name}`) && <video onError={() => setBroken((b) => new Set(b).add(`v:${it.name}`))} src={it.preview.video} poster={it.preview.poster} autoPlay muted loop playsInline className="lib-video" />}
                <span className="small">{it.description}</span>
                {it.auto && applyCaption ? <span className="small take-in">Legenda aplicada na hora com as palavras dos takes</span> : <label className="small">Onde encaixar (opcional)
                  <input value={onde} onChange={(e) => setOnde(e.target.value)} placeholder="Ex.: entre a frase 2 e a 3; no título do começo" maxLength={300} />
                </label>}
                <button className="primary" disabled={busy} onClick={() => use(it)}>
                  {busy ? <Loader2 className="spin" size={14} /> : <Plus size={14} />} Usar neste vídeo
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {shown.length > 120 && <span className="muted small">Mostrando 120. Refine a busca para ver os outros.</span>}
    </div>
  );
}
