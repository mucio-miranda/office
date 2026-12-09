/**
 * Ritmo de quadros do mapa. Desenhar o escritório 60–144 vezes por segundo com tudo parado gastava um núcleo
 * inteiro do processador. Agora o mapa desenha em ritmo cheio só enquanto algo se mexe (avatar andando, câmera
 * indo para o lugar, mouse, teclado, controle) e, parado, num ritmo baixo que ainda mostra o "digitando".
 *
 * Quem anima chama `wake()` dentro do próprio useFrame; como o ritmo baixo continua rodando, o começo de um
 * movimento é percebido em no máximo um quadro lento.
 */
// Parado, cada quadro do mapa custa ~1.600 desenhos (um por móvel, boneco e enfeite): 15 por segundo ocupavam metade
// da tela do Office. 8 ainda mostra o "digitando"; com a janela fora de foco (a pessoa em outro programa), 2.
export const IDLE_FPS = 8;
export const BLUR_FPS = 2;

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
