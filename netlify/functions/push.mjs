// Envía notificaciones push a los celulares suscriptos.
// La app llama a esta función después de dejar un aviso en buzon/{para}/items/{id}.
// Necesita UNA variable de entorno en Netlify: FIREBASE_SERVICE_ACCOUNT (el JSON de la cuenta de servicio de Firebase).
import admin from 'firebase-admin';
import webpush from 'web-push';

let listo = null;
function iniciar() {
  if (listo) return listo;
  if (!admin.apps.length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-vendedores' });
    else admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  const db = admin.firestore();
  // Las claves VAPID se generan solas la primera vez y quedan guardadas en Firestore (los clientes no pueden leerlas)
  listo = db.runTransaction(async (t) => {
    const ref = db.doc('config/vapid');
    const snap = await t.get(ref);
    if (snap.exists) return snap.data();
    const k = webpush.generateVAPIDKeys();
    const datos = { publicKey: k.publicKey, privateKey: k.privateKey, creado: new Date().toISOString() };
    t.set(ref, datos);
    return datos;
  }).then((v) => {
    webpush.setVapidDetails('mailto:admin@vendedores-app.com', v.publicKey, v.privateKey);
    return { db, auth: admin.auth(), vapid: v };
  }).catch((e) => { listo = null; throw e; });
  return listo;
}

const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

export const enviar = { sendNotification: (...a) => webpush.sendNotification(...a) }; // reemplazable en pruebas

export default async (req) => {
  try {
    const { db, auth, vapid } = await iniciar();

    // GET: la app pide la clave pública para suscribirse
    if (req.method === 'GET') return json({ publicKey: vapid.publicKey });
    if (req.method !== 'POST') return json({ error: 'método no permitido' }, 405);

    // Solo usuarios de la app (con sesión de Firebase)
    const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
    try { await auth.verifyIdToken(token); } catch { return json({ error: 'sin sesión' }, 401); }

    const { para, id } = await req.json().catch(() => ({}));
    if (!/^(admin|[A-Z]{2}\d{4})$/.test(para || '') || !/^[\w-]{1,60}$/.test(id || '')) return json({ error: 'datos inválidos' }, 400);

    // El aviso tiene que existir, ser reciente y no haberse enviado antes
    const ref = db.doc(`buzon/${para}/items/${id}`);
    const item = await db.runTransaction(async (t) => {
      const s = await t.get(ref);
      if (!s.exists) return null;
      const d = s.data();
      const fecha = d.fecha && d.fecha.toDate ? d.fecha.toDate() : new Date(0);
      if (d.pushEnviado || Date.now() - fecha.getTime() > 10 * 60 * 1000) return null;
      t.update(ref, { pushEnviado: true });
      return d;
    });
    if (!item) return json({ enviados: 0, motivo: 'aviso inexistente, viejo o ya enviado' });

    const titulo = item.tipo === 'prueba' ? 'Abonos TV · Prueba' : para === 'admin'
      ? `Abonos TV · ${item.vendedorNombre || item.vendedor || 'Vendedor'}`
      : 'Abonos TV · Novedad del admin';
    const payload = JSON.stringify({ title: titulo, body: item.texto, tag: `${para}-${id}`, url: './' });

    const subs = await db.collection(`push/${para}/subs`).get();
    let enviados = 0, detalle = '';
    await Promise.all(subs.docs.map(async (d) => {
      const sub = d.data().sub;
      try { await enviar.sendNotification(sub, payload, { TTL: 86400, urgency: 'high' }); enviados++; }
      catch (e) {
        // Suscripción vencida o borrada del celular: se elimina
        if (e.statusCode === 404 || e.statusCode === 410) await d.ref.delete().catch(() => {});
        else { detalle = `${e.statusCode || ''} ${(e.body || e.message || '').toString().slice(0, 80)}`.trim(); console.error('push', detalle); }
      }
    }));
    return json({ enviados, suscriptos: subs.size, detalle });
  } catch (e) {
    console.error(e);
    return json({ error: 'error interno' }, 500);
  }
};

export const config = { path: '/api/push' };
