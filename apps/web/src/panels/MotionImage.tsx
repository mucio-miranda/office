import { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw, Wand2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import type { MotionProject } from './MotionStudio';
import type { Imagem, TakesState } from './TakesPanel';

/**
 * Cor do vídeo com o tratamento de imagem do HyperFrames: preset + ajustes, aplicado em todos os takes (trocar o take não
 * perde a cor). Cada mudança reescreve o projeto e a prévia ao lado atualiza.
 */

const PRESETS: { id: string; label: string }[] = [
  { id: 'clean-studio', label: 'Estúdio limpo' },
  { id: 'warm-daylight', label: 'Luz do dia quente' },
  { id: 'skin-soft', label: 'Pele suave' },
  { id: 'soft-boost', label: 'Realce suave' },
  { id: 'bright-pop', label: 'Vivo e claro' },
  { id: 'deep-contrast', label: 'Contraste forte' },
  { id: 'muted-editorial', label: 'Editorial dessaturado' },
  { id: 'food-pop', label: 'Comida (food pop)' },
  { id: 'night-lift', label: 'Noite clareada' },
  { id: 'vintage-wash', label: 'Vintage' },
  { id: 'mono-clean', label: 'P&B limpo' },
  { id: 'mono-fade', label: 'P&B lavado' },
  { id: 'creator-camcorder', label: 'Câmera caseira' },
  { id: 'home-movie-8mm', label: 'Filme 8 mm' },
  { id: 'vhs-playback', label: 'VHS' },
  { id: 'neutral', label: 'Neutro' },
];

const SLIDERS: { key: string; label: string; group: 'ajuste' | 'acabamento'; min: number; max: number }[] = [
  { key: 'exposure', label: 'Exposição', group: 'ajuste', min: -1, max: 1 },
  { key: 'contrast', label: 'Contraste', group: 'ajuste', min: -1, max: 1 },
  { key: 'highlights', label: 'Realces', group: 'ajuste', min: -1, max: 1 },
  { key: 'shadows', label: 'Sombras', group: 'ajuste', min: -1, max: 1 },
  { key: 'temperature', label: 'Temperatura', group: 'ajuste', min: -1, max: 1 },
  { key: 'saturation', label: 'Saturação', group: 'ajuste', min: -1, max: 1 },
  { key: 'vignette', label: 'Vinheta', group: 'acabamento', min: 0, max: 1 },
  { key: 'grain', label: 'Granulado', group: 'acabamento', min: 0, max: 1 },
];

export function ImagemPanel({ st, p, onState }: { st: TakesState; p: MotionProject; onState: (s: TakesState) => void }) {
  const office = useStore((s) => s.office)!;
  const notify = useStore((s) => s.notify);
  const base = `/api/offices/${office.id}/motion/takes`;
  const saved: Imagem = st.takes?.imagem ?? {};
  // rascunho local: o controle mexe na hora e o projeto é reescrito quando a pessoa solta
  const [draft, setDraft] = useState<Imagem>(saved);
  const [busy, setBusy] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => { setDraft(st.takes?.imagem ?? {}); }, [st.takes?.imagem]);

  if (!st.takes) return <p className="muted small">Este projeto não tem takes.json: a cor vale quando o projeto for montado com takes.</p>;

  const send = async (next: Imagem, key: string) => {
    setBusy(key);
    try {
      onState(await api(`${base}/imagem`, { body: { dir: p.dir, preset: next.preset ?? null, intensidade: next.intensidade, ajuste: next.ajuste, acabamento: next.acabamento } }));
    } catch (e) { notify((e as Error).message); setDraft(saved); }
    setBusy(null);
  };
  const later = (next: Imagem) => {
    setDraft(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => send(next, 'slider'), 450);
  };
  // valor mostrado: o que a pessoa mexeu ou, se não mexeu, o que o preset definiu
  const value = (sl: (typeof SLIDERS)[number]) => {
    const own = draft[sl.group]?.[sl.key];
    if (own !== undefined) return own;
    const g = sl.group === 'ajuste' ? saved.grading?.adjust : saved.grading?.details;
    return g?.[sl.key] ?? 0;
  };
  const suggest = async () => {
    setBusy('sugerir');
    try {
      const r = await api<{ adjust?: Record<string, number>; diagnosis?: string[] }>(`${base}/imagem/sugerir`, { body: { dir: p.dir } });
      if (r.adjust) {
        await send({ ...draft, ajuste: { ...draft.ajuste, ...r.adjust } }, 'sugerir');
        notify(`Correção aplicada. ${r.diagnosis?.[0] ? `Leitura do HyperFrames: ${r.diagnosis[0]}.` : ''}`);
      } else notify('O HyperFrames não sugeriu nenhuma correção para este vídeo.');
    } catch (e) { notify((e as Error).message); }
    setBusy(null);
  };
  const hasAny = !!(saved.preset || Object.keys(saved.ajuste ?? {}).length || Object.keys(saved.acabamento ?? {}).length);

  return (
    <div className="image-panel">
      <div className="row gap">
        <button className="ghost small" disabled={!!busy} onClick={suggest} title="O HyperFrames mede o vídeo e corrige exposição, contraste e cor">
          {busy === 'sugerir' ? <Loader2 className="spin" size={13} /> : <Wand2 size={13} />} Sugerir correção
        </button>
        <span className="spacer" />
        <button className="ghost small" disabled={!!busy || !hasAny} onClick={() => { setDraft({}); send({}, 'limpar'); }} title="Volta à cor original dos takes">
          <RotateCcw size={13} /> Original
        </button>
      </div>

      <span className="small muted legend-sep">Preset</span>
      <div className="preset-grid">
        {PRESETS.map((pr) => (
          <button key={pr.id} type="button" className={`chip ${draft.preset === pr.id ? 'on' : ''}`} aria-pressed={draft.preset === pr.id} disabled={!!busy}
            onClick={() => { const next: Imagem = draft.preset === pr.id ? { acabamento: draft.acabamento } : { preset: pr.id, intensidade: 1, acabamento: draft.acabamento }; setDraft(next); send(next, `p:${pr.id}`); }}>
            {busy === `p:${pr.id}` && <Loader2 className="spin" size={11} />} {pr.label}
          </button>
        ))}
      </div>
      {draft.preset && (
        <label className="image-slider">
          <span>Intensidade <b className="mono">{Math.round((draft.intensidade ?? 1) * 100)}%</b></span>
          <input type="range" min={0} max={1} step={0.05} value={draft.intensidade ?? 1} onChange={(e) => later({ ...draft, intensidade: Number(e.target.value) })} />
        </label>
      )}

      <span className="small muted legend-sep">Ajustes {busy === 'slider' && <Loader2 className="spin" size={11} />}</span>
      {SLIDERS.map((sl) => {
        const v = value(sl);
        return (
          <label key={sl.key} className="image-slider">
            <span>{sl.label} <b className="mono">{v > 0 && sl.min < 0 ? '+' : ''}{v.toFixed(2).replace('.', ',')}</b></span>
            <input type="range" min={sl.min} max={sl.max} step={0.01} value={v}
              onChange={(e) => later({ ...draft, [sl.group]: { ...draft[sl.group], [sl.key]: Number(e.target.value) } })}
              onDoubleClick={() => { const g = { ...draft[sl.group] }; delete g[sl.key]; later({ ...draft, [sl.group]: g }); }} />
          </label>
        );
      })}
      <span className="small muted">Duplo clique num controle volta ao valor do preset. A cor vale para todas as falas.</span>
    </div>
  );
}
