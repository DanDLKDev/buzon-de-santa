if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile();
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.warn('No se pudo cargar .env:', err.message || err);
    }
  }
}

const path = require('path');
const express = require('express');
const cartasRouter = require('./src/routes/cartas');

const app = express();
const PORT = Number(process.env.PORT) || 8080;

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'buzon-de-santa' });
});

app.use('/api/cartas', cartasRouter);
app.use(express.static(path.join(__dirname, 'public')));

app.use((err, _req, res, _next) => {
  console.error('Error inesperado en el servidor:', err);
  res.status(500).json({
    error: 'Ocurrió un problema en el taller del Polo Norte. Intenta de nuevo.',
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Correspondencia de Santa escuchando en http://0.0.0.0:${PORT}`);
});
