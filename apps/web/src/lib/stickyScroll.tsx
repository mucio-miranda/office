import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Folga para contar como "no fim": quem está a menos disso do fundo acompanha as mensagens novas. */
const NEAR = 80;

/**
 * Rolagem de conversa: no fim, acompanha o que chega (inclusive o texto que cresce numa mensagem que já está na tela);
 * rolado para cima, fica parado onde está e só conta as mensagens novas, para o aviso "mensagens novas".
 * `count` é o número de mensagens; `reset` muda quando a conversa na tela é outra (volta para o fim).
 */
export function useStickyScroll(count: number, reset?: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const seen = useRef(count);
  const [unseen, setUnseen] = useState(0);

  const toBottom = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stuck.current = true;
    seen.current = count;
    setUnseen(0);
  }, [count]);

  // outra conversa: começa no fim
  useLayoutEffect(() => { stuck.current = true; seen.current = count; setUnseen(0); const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [reset]); // eslint-disable-line react-hooks/exhaustive-deps

  const countRef = useRef(count);
  countRef.current = count;

  // a pessoa rolou (está no fim ou lendo para cima) e texto que cresce (resposta chegando aos poucos, imagem que
  // carrega), que só acompanha quem está no fim. A caixa pode aparecer depois (conversa que carrega), então liga
  // os ouvintes quando ela existe e de novo se for trocada
  const attached = useRef<{ el: HTMLDivElement; off: () => void } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (attached.current?.el === el) return;
    attached.current?.off();
    attached.current = null;
    if (!el) return;
    const follow = () => { if (stuck.current) el.scrollTop = el.scrollHeight; };
    const onScroll = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
      stuck.current = near;
      if (near) { seen.current = countRef.current; setUnseen(0); }
    };
    const obs = new MutationObserver(follow);
    obs.observe(el, { childList: true, subtree: true, characterData: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('load', follow, true);
    attached.current = { el, off: () => { obs.disconnect(); el.removeEventListener('scroll', onScroll); el.removeEventListener('load', follow, true); } };
  });
  useEffect(() => () => { attached.current?.off(); attached.current = null; }, []);

  // mensagem nova: no fim, desce junto; lendo para cima, não mexe e soma no aviso
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (count < seen.current) seen.current = count;
    if (stuck.current) { el.scrollTop = el.scrollHeight; seen.current = count; setUnseen(0); }
    else setUnseen(count - seen.current);
  }, [count]);

  return { ref, unseen, toBottom };
}

/** Aviso flutuante no pé da conversa: aparece só para quem está lendo para cima e chegou coisa nova. */
export function NewMessages({ unseen, onClick }: { unseen: number; onClick: () => void }) {
  if (unseen <= 0) return null;
  return (
    <button type="button" className="new-msgs" onClick={onClick}>
      ↓ {unseen === 1 ? '1 mensagem nova' : `${unseen} mensagens novas`}
    </button>
  );
}
