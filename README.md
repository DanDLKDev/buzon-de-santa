# Correspondencia de Santa (Buzón de Santa)

Aplicación web navideña estilo Villa Quién lista para desplegar en **Google Cloud Run**.

## Ejecución local

```bash
npm install
npm start
```

Abrir `http://localhost:8080`.

## Despliegue en Google Cloud Run

```bash
gcloud run deploy buzon-de-santa \
  --source . \
  --platform managed \
  --region us-central1 \
  --allow-unauthenticated
```

## Próxima etapa con Gemini / Vertex AI

El servicio `src/services/santaResponder.js` está desacoplado de las rutas HTTP y preparado para activar un proveedor de IA mediante `RESPONDER_PROVIDER=gemini`.
