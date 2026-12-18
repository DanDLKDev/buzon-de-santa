const crypto = require('crypto');

const MAX_CARTAS = 30;

const cartas = [
  {
    id: crypto.randomUUID(),
    nombre: 'Sofía',
    ciudad: 'Valparaíso, Chile',
    comportamiento: 'Me porté muy bien',
    carta: 'Querido Santa, este año compartí mis lápices de colores y ayudé a regar las plantas. Me encantaría un telescopio para ver las estrellas.',
    respuestaSanta:
      '¡Ho, ho, ho, Sofía! Desde el Polo Norte vimos cómo cuidaste las plantas y compartiste tus lápices en Valparaíso, Chile. Rodolfito ya anotó ese telescopio en la lista dorada; prepárate para mirar la estrella de Navidad.',
    proveedor: 'templates',
    creadaEn: new Date(Date.now() - 1000 * 60 * 18).toISOString(),
  },
  {
    id: crypto.randomUUID(),
    nombre: 'Mateo',
    ciudad: 'Guadalajara, México',
    comportamiento: 'Modo Grinch',
    carta: 'No me gustan los villancicos muy ruidosos, pero igual quiero galletas de jengibre y un gorro verde bien calentito.',
    respuestaSanta:
      '¡Jo, jo, jo, Mateo! Incluso en Modo Grinch desde Guadalajara, México, tienes un corazón enorme (y muy buen gusto para las galletas de jengibre). Dejaremos un gorro verde silencioso junto a la chimenea.',
    proveedor: 'templates',
    creadaEn: new Date(Date.now() - 1000 * 60 * 7).toISOString(),
  },
];

/**
 * Devuelve las cartas recientes ordenadas de más nueva a más antigua.
 * @returns {Array<Object>}
 */
function listarCartas() {
  return [...cartas];
}

/**
 * Agrega una nueva carta al inicio del historial en memoria.
 * @param {Object} entrada
 * @returns {Object}
 */
function guardarCarta({ nombre, ciudad, comportamiento, carta, respuestaSanta, proveedor }) {
  const nueva = {
    id: crypto.randomUUID(),
    nombre,
    ciudad,
    comportamiento,
    carta,
    respuestaSanta,
    proveedor,
    creadaEn: new Date().toISOString(),
  };

  cartas.unshift(nueva);
  if (cartas.length > MAX_CARTAS) {
    cartas.length = MAX_CARTAS;
  }

  return nueva;
}

module.exports = {
  listarCartas,
  guardarCarta,
};
