const express = require('express');
const {
  listarCartasRecientes,
  guardarCarta,
} = require('../services/cartasRepository');
const {
  COMPORTAMIENTOS_VALIDOS,
  generarRespuestaSanta,
} = require('../services/santaResponder');

const router = express.Router();

const MAX_NOMBRE = 60;
const MAX_CIUDAD = 80;
const MAX_CARTA = 500;

function limpiarTexto(valor) {
  return typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim() : '';
}

router.get('/', async (_req, res, next) => {
  try {
    const cartas = await listarCartasRecientes();
    res.json({ cartas });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const nombre = limpiarTexto(req.body?.nombre);
    const ciudad = limpiarTexto(req.body?.ciudad);
    const comportamiento = limpiarTexto(req.body?.comportamiento);
    const carta = typeof req.body?.carta === 'string' ? req.body.carta.trim() : '';

    if (!nombre || nombre.length > MAX_NOMBRE) {
      return res.status(400).json({
        error: `El nombre es obligatorio y debe tener máximo ${MAX_NOMBRE} caracteres.`,
      });
    }

    if (!ciudad || ciudad.length > MAX_CIUDAD) {
      return res.status(400).json({
        error: `La ciudad o país es obligatorio y debe tener máximo ${MAX_CIUDAD} caracteres.`,
      });
    }

    if (!COMPORTAMIENTOS_VALIDOS.has(comportamiento)) {
      return res.status(400).json({
        error: 'Selecciona un comportamiento válido.',
      });
    }

    if (!carta || carta.length > MAX_CARTA) {
      return res.status(400).json({
        error: `La carta es obligatoria y debe tener máximo ${MAX_CARTA} caracteres.`,
      });
    }

    const { respuesta, proveedor } = await generarRespuestaSanta({
      nombre,
      ciudad,
      comportamiento,
      carta,
    });

    const registro = await guardarCarta({
      nombre,
      ciudad,
      comportamiento,
      carta,
      respuesta,
      proveedor,
    });

    return res.status(201).json({ carta: registro });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
