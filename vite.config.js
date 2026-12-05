import { defineConfig, loadEnv } from 'vite';

// App native (--mode native) : l'URL du serveur est figée dans l'app (aucun réglage modifiable par l'utilisateur).
// Elle DOIT être en https (jeton Bearer + cartes d'embarquement) ; http seulement vers une machine de dev locale.
export function checkApiBase(raw) {
  const v = String(raw || '').trim();
  if (!v) throw new Error('VITE_API_BASE manquant pour le build natif (.env.native ou variable d’environnement)');
  let u;
  try { u = new URL(v); } catch { throw new Error(`VITE_API_BASE invalide : ${v}`); }
  const devHost = /^(localhost|127\.0\.0\.1|10\.0\.2\.2)$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && devHost)) throw new Error(`VITE_API_BASE doit être en https:// (reçu ${u.protocol})`);
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) {
    throw new Error('VITE_API_BASE : origine seule attendue (https://domaine[:port]), sans identifiants, chemin ni paramètres');
  }
  return u.origin;
}

// base relative : déployable dans un sous-dossier (GitHub Pages) ou derrière le serveur Node.
// En développement, /api est relayé vers le serveur Node (npm run server).
export default defineConfig(({ mode }) => {
  if (mode === 'native') checkApiBase(loadEnv(mode, process.cwd(), 'VITE_').VITE_API_BASE);
  return {
    base: './',
    build: {
      chunkSizeWarningLimit: 1500, // worker pdf.js et base d'aéroports : chargés à la demande
      // worker pdf.js émis en .js (certains hébergeurs servent mal le type MIME des .mjs)
      rollupOptions: { output: { assetFileNames: (a) => (/\.mjs$/.test(a.name || '') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]') } },
    },
    server: { proxy: { '/api': 'http://localhost:8787', '/t/': 'http://localhost:8787' } },
  };
});
