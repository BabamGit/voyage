// Rendu PDF hors-ligne avec pdf.js (chargé à la demande) : pages dessinées en haute
// résolution pour que les codes-barres / QR codes des cartes d'embarquement restent nets.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const fontsUrl = new URL('./pdfjs/standard_fonts/', document.baseURI).href;

// Précharge le worker (mis en cache par le service worker pour l'usage hors-ligne)
export const warm = () => fetch(workerUrl).catch(() => {});

export async function renderPdf(blob, container, { zoom = 1, signal } = {}) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const task = pdfjs.getDocument({ data, isEvalSupported: false, standardFontDataUrl: fontsUrl, enableXfa: false });
  const doc = await task.promise;
  try {
    const frag = document.createDocumentFragment();
    const width = Math.max(280, container.clientWidth - 2);
    const dpr = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      if (signal?.aborted) return 0;
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const cssW = width * zoom;
      const vp = page.getViewport({ scale: (cssW / base.width) * dpr });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      canvas.style.width = `${cssW}px`;
      canvas.className = 'pdf-page';
      canvas.setAttribute('aria-label', `Page ${i} sur ${doc.numPages}`);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      frag.appendChild(canvas);
      pages.push(canvas);
    }
    container.replaceChildren(frag);
    return doc.numPages;
  } finally { task.destroy(); }
}
