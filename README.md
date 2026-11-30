# Abonos TV

App para vendedores de abonos (Firebase + Netlify).

- `public/` — la app (PWA). Netlify publica esta carpeta.
- `netlify/functions/push.mjs` — envía las notificaciones push.
- `firestore.rules` — reglas de seguridad (se pegan en Firebase → Firestore → Reglas).

Variable de entorno necesaria en Netlify: `FIREBASE_SERVICE_ACCOUNT` (JSON de la cuenta de servicio de Firebase).
