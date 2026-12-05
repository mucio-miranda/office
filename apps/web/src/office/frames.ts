/**
 * Ritmo de quadros do mapa. Desenhar o escritório 60–144 vezes por segundo com tudo parado gastava um núcleo
 * inteiro do processador. Agora o mapa desenha em ritmo cheio só enquanto algo se mexe (avatar andando, câmera
 * indo para o lugar, mouse, teclado, controle) e, parado, num ritmo baixo que ainda mostra o "digitando".
 *
 * Quem anima chama `wake()` dentro do próprio useFrame; como o ritmo baixo continua rodando, o começo de um
 * movimento é percebido em no máximo um quadro lento.
 */
export const IDLE_FPS = 15;

let hotUntil = 0;

/** Pede ritmo cheio pelos próximos `ms` milissegundos. */
export function wake(ms = 250) {
  const t = performance.now() + ms;
  if (t > hotUntil) hotUntil = t;
}

export const isHot = (now = performance.now()) => now < hotUntil;

/** Sombra recalculada no próximo quadro (decoração, planta ou tema mudou). */
export const shadows = { dirty: true };
export const dirtyShadows = () => { shadows.dirty = true; wake(); };
