const { Firestore, FieldValue } = require('@google-cloud/firestore');
const {
  listarCartas: listarCartasMemoria,
  guardarCarta: guardarCartaMemoria,
} = require('./cartasStore');

const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || 'formal-platform-482713-u5';
const COLLECTION_NAME = 'cartas';

let firestore = null;
try {
  firestore = new Firestore({
    projectId: PROJECT_ID,
    preferRest: true,
  });
} catch (err) {
  console.error(
    `[Firestore] No se pudo inicializar el cliente (proyecto: ${PROJECT_ID}). Se usará fallback en memoria:`,
    err.message || err
  );
}

let firestoreAuthPromise = null;

/**
 * Verifica una única vez si hay credenciales ADC disponibles (o emulador)
 * para evitar rechazos internos no manejados de gRPC/google-gax en local.
 * @returns {Promise<boolean>}
 */
async function ensureFirestoreReady() {
  if (!firestore) return false;
  if (process.env.FIRESTORE_EMULATOR_HOST) return true;

  if (!firestoreAuthPromise) {
    firestoreAuthPromise = (async () => {
      try {
        const { GoogleAuth } = require('google-auth-library');
        const auth = new GoogleAuth({
          scopes: ['https://www.googleapis.com/auth/datastore'],
        });
        await auth.getClient();
        return true;
      } catch (err) {
        console.error(
          `[Firestore] No se detectaron credenciales ADC válidas para el proyecto "${PROJECT_ID}". Usando fallback en memoria:`,
          err.message || err
        );
        return false;
      }
    })();
  }

  return firestoreAuthPromise;
}

/**
 * Normaliza un documento de Firestore al formato esperado por el frontend.
 * @param {string} id
 * @param {Object} data
 * @returns {Object}
 */
function normalizarDocumento(id, data) {
  const createdAt =
    data.createdAt && typeof data.createdAt.toDate === 'function'
      ? data.createdAt.toDate().toISOString()
      : data.createdAt || data.creadaEn || null;

  return {
    id,
    nombre: data.nombre,
    ciudad: data.ciudad,
    comportamiento: data.comportamiento,
    carta: data.carta,
    respuestaSanta: data.respuestaSanta ?? data.respuesta ?? '',
    proveedor: data.proveedor,
    createdAt,
  };
}

/**
 * Guarda una carta y la respuesta de Santa en Firestore (con fallback en memoria).
 * @param {Object} entrada
 * @returns {Promise<Object>}
 */
async function guardarCarta({
  nombre,
  ciudad,
  comportamiento,
  carta,
  respuesta,
  respuestaSanta,
  proveedor,
}) {
  const respuestaTexto = respuesta ?? respuestaSanta ?? '';
  const payload = {
    nombre,
    ciudad,
    comportamiento,
    carta,
    respuestaSanta: respuestaTexto,
    proveedor,
  };

  if (await ensureFirestoreReady()) {
    try {
      const docRef = await firestore.collection(COLLECTION_NAME).add({
        ...payload,
        createdAt: FieldValue.serverTimestamp(),
      });

      return {
        id: docRef.id,
        ...payload,
        createdAt: new Date().toISOString(),
      };
    } catch (err) {
      console.error(
        `[Firestore] Error al guardar carta en "${COLLECTION_NAME}" (proyecto: ${PROJECT_ID}). Usando fallback en memoria:`,
        err.message || err
      );
    }
  }

  return guardarCartaMemoria(payload);
}

/**
 * Lista las cartas más recientes ordenadas por createdAt descendente.
 * @param {number} [limite=20]
 * @returns {Promise<Array<Object>>}
 */
async function listarCartasRecientes(limite = 20) {
  if (await ensureFirestoreReady()) {
    try {
      const snapshot = await firestore
        .collection(COLLECTION_NAME)
        .orderBy('createdAt', 'desc')
        .limit(limite)
        .get();

      return snapshot.docs.map((doc) => normalizarDocumento(doc.id, doc.data()));
    } catch (err) {
      console.error(
        `[Firestore] Error al listar cartas desde "${COLLECTION_NAME}" (proyecto: ${PROJECT_ID}). Usando fallback en memoria:`,
        err.message || err
      );
    }
  }

  return listarCartasMemoria().slice(0, limite);
}

module.exports = {
  guardarCarta,
  listarCartasRecientes,
};
