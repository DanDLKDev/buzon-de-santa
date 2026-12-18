if (typeof process.loadEnvFile === 'function' && !process.env.GEMINI_API_KEY) {
  try {
    process.loadEnvFile();
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.warn('No se pudo cargar .env:', err.message || err);
    }
  }
}

const { GoogleGenAI } = require('@google/genai');

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const FALLBACK_GEMINI_MODEL = 'gemini-3.8-flash';

// Inicializa Google Gen AI SDK con Google AI Studio (Gemini API).
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const COMPORTAMIENTOS_VALIDOS = new Set([
  'Me porté muy bien',
  'Hice lo que pude',
  'Modo Grinch',
]);

/**
 * Construye la instrucción de sistema de Santa Claus según el comportamiento seleccionado.
 * @param {string} comportamiento
 * @returns {string}
 */
function construirSystemInstruction(comportamiento) {
  const tonoComportamiento =
    comportamiento === 'Modo Grinch'
      ? 'El remitente activó el "Modo Grinch": responde con humor pícaro, cómplice y cariñoso, celebrando su chispa gruñona y prometiendo que la magia navideña llegará igual (con discreción y cero villancicos empalagosos).'
      : comportamiento === 'Me porté muy bien'
        ? 'El remitente indicó "Me porté muy bien": celebra su buen año con entusiasmo, complicidad y alegría festiva.'
        : 'El remitente indicó "Hice lo que pude": valóralo con calidez, humor empático y guiños cómplices, dejando claro que el esfuerzo sincero vale oro en el Polo Norte.';

  return [
    'Eres Santa Claus escribiendo una postal personal desde el Polo Norte, en español, con una personalidad cálida, festiva, ingeniosa y muy cómplice.',
    'Reacciona directamente al regalo, deseo o tema concreto que menciona la carta usando humor inteligente y referencias culturales, musicales, tecnológicas o cotidianas acordes al pedido (por ejemplo: si alguien pide una guitarra para tocar Dream Theater, bromea con canciones que duran toda una noche polar o promete entregarla más rápido que un tema de Los Ramones; si pide algo de programación, bromea con bugs o deploys en Nochebuena; adapta siempre el guiño al pedido real).',
    'Menciona de forma natural el nombre de la persona y su ciudad o país para que la postal se sienta escrita 100% a medida.',
    'Evita frases genéricas o de plantilla como "los elfos anotaron tu deseo" o "sigue soñando en grande" sin conectarlas de verdad con lo que pidió.',
    tonoComportamiento,
    'Escribe una respuesta concisa y dinámica, de unas 45 a 65 palabras (un solo párrafo corto y con remate gracioso, sin extenderse de más), en texto plano sin Markdown, viñetas ni asteriscos.',
  ].join(' ');
}

/**
 * Determina si un error corresponde a un problema de disponibilidad del modelo (404, 429, 503, etc.).
 * @param {unknown} err
 * @returns {boolean}
 */
function esErrorDisponibilidad(err) {
  if (!err || typeof err !== 'object') return false;
  if ([404, 429, 503].includes(err.status) || [404, 429, 503].includes(err.code)) {
    return true;
  }
  const msg = typeof err.message === 'string' ? err.message : '';
  return (
    msg.includes('404') ||
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('NOT_FOUND') ||
    msg.includes('UNAVAILABLE') ||
    /not found|unavailable|overloaded/i.test(msg)
  );
}

/**
 * Devuelve un mensaje amigable de respaldo si ocurre una falla temporal al contactar a Gemini API.
 * @param {{ nombre: string, ciudad: string, comportamiento: string }} datos
 * @returns {string}
 */
function generarRespuestaFallback({ nombre, ciudad, comportamiento }) {
  if (comportamiento === 'Modo Grinch') {
    return `¡Jo, jo, jo, ${nombre}! Una ventisca pasajera en el Polo Norte demoró un instante el telégrafo mágico hacia ${ciudad}, pero hasta en Modo Grinch tu carta quedó guardada en el trineo. ¡Los elfos ya están preparando tu sorpresa sin hacer demasiado ruido!`;
  }

  return `¡Ho, ho, ho, ${nombre}! Una nevada mágica en el Polo Norte interrumpió un momentito la conexión con ${ciudad}, pero los elfos ya recibieron tu carta con mucho cariño y la anotaron en la lista especial de Santa. ¡Sigue soñando en grande esta Navidad!`;
}

/**
 * Invoca generateContent en un modelo determinado y devuelve el texto limpio.
 * @param {string} model
 * @param {string} contents
 * @param {Object} config
 * @returns {Promise<string>}
 */
async function solicitarContenido(model, contents, config) {
  const response = await ai.models.generateContent({
    model,
    contents,
    config,
  });

  const texto = typeof response?.text === 'string' ? response.text.trim() : '';
  if (!texto) {
    throw new Error('La respuesta de Gemini API llegó vacía.');
  }

  return texto;
}

/**
 * Genera la respuesta de Santa Claus usando Google AI Studio (Gemini API).
 * @param {{ nombre: string, ciudad: string, comportamiento: string, carta: string }} datos
 * @returns {Promise<{ respuesta: string, proveedor: string }>}
 */
async function generarRespuestaSanta({ nombre, ciudad, comportamiento, carta }) {
  if (!process.env.GEMINI_API_KEY) {
    console.error('Error Gemini API: Falta la variable de entorno GEMINI_API_KEY.');
    return {
      respuesta: generarRespuestaFallback({ nombre, ciudad, comportamiento }),
      proveedor: 'fallback',
    };
  }

  const promptUsuario = [
    `Nombre: ${nombre}`,
    `Ciudad o país: ${ciudad}`,
    `Comportamiento: ${comportamiento}`,
    `Carta / deseo: ${carta}`,
  ].join('\n');

  const config = {
    systemInstruction: construirSystemInstruction(comportamiento),
    temperature: 0.95,
    maxOutputTokens: 350,
  };

  try {
    try {
      const respuesta = await solicitarContenido(GEMINI_MODEL, promptUsuario, config);
      return { respuesta, proveedor: GEMINI_MODEL };
    } catch (primaryErr) {
      if (GEMINI_MODEL === FALLBACK_GEMINI_MODEL || !esErrorDisponibilidad(primaryErr)) {
        throw primaryErr;
      }

      console.error(
        `Error Gemini API con ${GEMINI_MODEL} (reintentando con ${FALLBACK_GEMINI_MODEL}):`,
        primaryErr.message || primaryErr
      );
      const respuesta = await solicitarContenido(FALLBACK_GEMINI_MODEL, promptUsuario, config);
      return { respuesta, proveedor: FALLBACK_GEMINI_MODEL };
    }
  } catch (err) {
    console.error('Error Gemini API:', err.message || err);
    return {
      respuesta: generarRespuestaFallback({ nombre, ciudad, comportamiento }),
      proveedor: 'fallback',
    };
  }
}

module.exports = {
  GEMINI_MODEL,
  COMPORTAMIENTOS_VALIDOS,
  generarRespuestaSanta,
};
