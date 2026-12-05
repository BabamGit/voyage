// Contenu reçu par « Partager » (e-mail, PDF, capture d'écran) → écran « Importer une réservation ».
// Android : petit plugin natif ShareTarget (android/app/…/ShareTargetPlugin.java) qui lit l'intent ACTION_SEND.
// PWA : share_target du manifeste ; le service worker garde le contenu reçu en cache puis ouvre ./?import=partage.
import { Capacitor, registerPlugin } from '@capacitor/core';

const SHARE_CACHE = 'voyage-share-v1';
const MAX_TEXT = 60000;
const clean = (d) => {
  if (!d) return null;
  const text = [typeof d.subject === 'string' ? d.subject : '', typeof d.text === 'string' ? d.text : '', typeof d.url === 'string' ? d.url : ''].filter(Boolean).join('\n').slice(0, MAX_TEXT);
  const html = typeof d.html === 'string' && d.html.length <= 600000 ? d.html : '';
  const f = d.file && typeof d.file.data === 'string' && typeof d.file.type === 'string' ? { name: String(d.file.name || 'document').slice(0, 80), type: d.file.type.toLowerCase(), data: d.file.data } : null;
  if (!text && !html && !f) return d.error ? { error: String(d.error) } : null;
  return { text, html, file: f, ...(d.error ? { error: String(d.error) } : {}) };
};

/** cb(shared) à chaque contenu partagé vers l'app ; shared = { text, html, file: { name, type, data } | null }. */
export async function initShareTarget(cb) {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      const ShareTarget = registerPlugin('ShareTarget');
      await ShareTarget.addListener('shareReceived', (d) => { const s = clean(d); if (s) cb(s); });
    } catch { /* plugin absent (ancienne APK) */ }
    return;
  }
  // PWA : ouverture par le share_target (le service worker a rangé le contenu dans un cache)
  const params = new URLSearchParams(location.search);
  if (params.get('import') !== 'partage') return;
  params.delete('import');
  history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : '') + location.hash);
  let shared = { text: '', html: '', file: null };
  try {
    const c = await caches.open(SHARE_CACHE);
    const meta = await c.match('./__partage/meta');
    if (meta) shared = clean(await meta.json()) || shared;
    const file = await c.match('./__partage/file');
    if (file) {
      const blob = await file.blob();
      const data = await new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, '')); fr.onerror = () => resolve(''); fr.readAsDataURL(blob); });
      if (data) shared.file = { name: decodeURIComponent(file.headers.get('x-name') || 'document'), type: (blob.type || '').toLowerCase(), data };
    }
    await caches.delete(SHARE_CACHE);
  } catch { /* cache indisponible : écran d'import vide */ }
  cb(shared);
}
