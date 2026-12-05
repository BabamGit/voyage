import { isNative, saveBlob } from './native.js';
// Visionneuse plein écran des pièces jointes (cartes d'embarquement, billets…)
// - fond blanc lumineux et « mode scan » pour les lecteurs de codes-barres à l'aéroport
// - écran maintenu allumé (Wake Lock), zoom par double-tap, balayage entre documents
// - PDF rendus localement (pdf.js) : fonctionne hors-ligne une fois le document téléchargé
import { icon } from './icons.js';
import { esc, toast, confirmDialog, vibrate } from './ui.js';
import { getAttachmentBlob, fmtSize } from './files.js';

export const KIND_LABELS = { boarding: 'Carte d’embarquement', ticket: 'Billet', booking: 'Confirmation', other: 'Document' };

let current = null;
export const viewerOpen = () => !!current;

export function openViewer({ trip, item, startId, onRemove }) {
  current?.close(true);
  const atts = item.attachments || [];
  if (!atts.length) return;
  let idx = Math.max(0, atts.findIndex((a) => a.id === startId));
  if (!startId) { const b = atts.findIndex((a) => a.kind === 'boarding'); if (b >= 0) idx = b; }
  let scan = atts[idx].kind === 'boarding' || atts[idx].kind === 'ticket';
  let zoom = 1, blobUrl = null, ctrl = null, wake = null, closed = false;

  const el = document.createElement('div');
  el.className = 'viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `
    <header class="viewer-top">
      <button class="v-btn" data-v="close" aria-label="Fermer">${icon('x', 22)}</button>
      <div class="vt-title"><strong id="vKind"></strong><small id="vSub"></small></div>
      <button class="v-btn v-scan" data-v="scan" aria-pressed="false" title="Mode scan (fond blanc, écran allumé)">${icon('sun', 20)}<span>Scan</span></button>
      <div class="v-menu-wrap">
        <button class="v-btn" data-v="menu" aria-label="Plus d’options">${icon('more', 22)}</button>
        <div class="menu v-menu" hidden>
          <button data-v="open">${icon('external', 18)} Ouvrir dans un nouvel onglet</button>
          <button data-v="download">${icon('download', 18)} Enregistrer sur l’appareil</button>
          ${onRemove ? `<hr><button data-v="remove" class="danger">${icon('trash', 18)} Supprimer ce document</button>` : ''}
        </div>
      </div>
    </header>
    <div class="viewer-stage" id="vStage"><div class="v-doc" id="vDoc"></div></div>
    <div class="scan-hint" id="vHint">${icon('sun', 16)} Montez la luminosité de l’écran pour le scan · double-tap pour zoomer</div>
    <footer class="viewer-bottom">
      <span class="v-status" id="vStatus"></span>
      <div class="v-pager" id="vPager"></div>
    </footer>`;
  document.body.appendChild(el);
  document.body.classList.add('viewer-open');
  requestAnimationFrame(() => el.classList.add('open'));
  history.pushState({ viewer: true }, '');

  const $ = (s) => el.querySelector(s);
  const stage = $('#vStage'), doc = $('#vDoc'), menu = $('.v-menu');

  async function lock() {
    try { if ('wakeLock' in navigator && !wake && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch { /* non supporté */ }
  }
  const onVis = () => { if (document.visibilityState === 'visible' && !closed) lock(); };
  document.addEventListener('visibilitychange', onVis);
  lock();

  function setScan(on) {
    scan = on;
    el.classList.toggle('scan', on);
    $('[data-v=scan]').setAttribute('aria-pressed', on);
    if (on) vibrate(8);
  }

  async function show() {
    const a = atts[idx];
    ctrl?.abort(); ctrl = new AbortController();
    const signal = ctrl.signal;
    zoom = 1; el.classList.remove('zoomed');
    $('#vKind').textContent = KIND_LABELS[a.kind] || 'Document';
    const route = item.type === 'flight' ? [item.place?.code, item.place2?.code].filter(Boolean).join(' → ') : '';
    $('#vSub').textContent = [item.type === 'flight' ? item.flightNo || 'Vol' : item.name, route, atts.length > 1 ? `${idx + 1}/${atts.length}` : ''].filter(Boolean).join(' · ');
    // libellés numérotés quand plusieurs documents ont le même type (« Carte d’embarquement 2 »)
    const tabLabel = (x, i) => {
      const same = atts.filter((y) => y.kind === x.kind);
      return KIND_LABELS[x.kind] + (same.length > 1 ? ' ' + (same.indexOf(x) + 1) : '');
    };
    $('#vPager').innerHTML = atts.length > 1 ? atts.map((x, i) => `<button class="${i === idx ? 'active' : ''}" data-i="${i}" aria-label="${esc(tabLabel(x, i))}">${icon(x.mime === 'application/pdf' ? 'file' : 'image', 16)}<span>${esc(tabLabel(x, i))}</span></button>`).join('') : '';
    $('#vStatus').innerHTML = '';
    doc.className = 'v-doc loading';
    doc.innerHTML = '<span class="spinner big"></span>';
    try {
      const { blob } = await getAttachmentBlob(trip, a);
      if (signal.aborted) return;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      blobUrl = URL.createObjectURL(blob);
      $('#vStatus').innerHTML = `${icon('cloudCheck', 15)} Disponible hors-ligne · ${fmtSize(blob.size)}`;
      if (a.mime === 'application/pdf') {
        doc.className = 'v-doc pdf';
        let mod;
        try { mod = await import('./pdfview.js'); } catch {
          // lecteur PDF pas encore en cache (premier usage hors-ligne) : lecteur du système
          if (signal.aborted) return;
          doc.className = 'v-doc failed';
          doc.innerHTML = `<div class="v-err">${icon('file', 36)}<p>Le lecteur PDF intégré sera disponible après une connexion. Vous pouvez ouvrir le fichier avec le lecteur de l’appareil :</p><button class="btn" data-v="open">${icon('external', 18)} Ouvrir le PDF</button></div>`;
          return;
        }
        doc.innerHTML = '';
        await mod.renderPdf(blob, doc, { zoom, signal });
      } else if (a.mime === 'image/heic' && !(await canShowHeic())) {
        doc.className = 'v-doc failed';
        doc.innerHTML = `<p>Ce navigateur ne sait pas afficher les photos HEIC.</p><button class="btn" data-v="open">${icon('external', 18)} Ouvrir le fichier</button>`;
      } else {
        doc.className = 'v-doc img';
        doc.innerHTML = `<img src="${blobUrl}" alt="${esc(KIND_LABELS[a.kind])}" draggable="false">`;
      }
    } catch (e) {
      if (signal.aborted) return;
      doc.className = 'v-doc failed';
      doc.innerHTML = `<div class="v-err">${icon(e.code === 'offline' ? 'offline' : 'file', 36)}<p>${esc(e.message || 'Impossible d’afficher ce document')}</p><button class="btn" data-v="retry">Réessayer</button></div>`;
    }
  }

  async function rezoom(z, cx, cy) {
    zoom = z;
    el.classList.toggle('zoomed', z > 1);
    const a = atts[idx];
    const relX = cx != null ? (stage.scrollLeft + cx) / stage.scrollWidth : 0.5;
    const relY = cy != null ? (stage.scrollTop + cy) / stage.scrollHeight : 0.5;
    if (a.mime === 'application/pdf' && blobUrl) {
      const { renderPdf } = await import('./pdfview.js');
      const blob = await fetch(blobUrl).then((r) => r.blob());
      await renderPdf(blob, doc, { zoom });
    } else {
      const img = doc.querySelector('img');
      if (img) img.style.width = z > 1 ? `${z * 100}%` : '';
    }
    requestAnimationFrame(() => {
      stage.scrollLeft = relX * stage.scrollWidth - stage.clientWidth / 2;
      stage.scrollTop = relY * stage.scrollHeight - stage.clientHeight / 2;
    });
  }

  function go(d) {
    if (atts.length < 2) return;
    idx = (idx + d + atts.length) % atts.length;
    show();
  }

  function download() {
    const a = atts[idx];
    if (!blobUrl) return;
    if (isNative) {
      fetch(blobUrl).then((r) => r.blob()).then((b) => saveBlob(b, a.name || 'document')).catch((e) => toast(`Partage impossible : ${e.message}`, { type: 'error' }));
      return;
    }
    const l = document.createElement('a');
    l.href = blobUrl; l.download = a.name || 'document';
    document.body.appendChild(l); l.click(); l.remove();
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-v], [data-i]');
    if (!b) { menu.hidden = true; return; }
    if (b.dataset.i != null) { idx = +b.dataset.i; show(); return; }
    const v = b.dataset.v;
    if (v !== 'menu') menu.hidden = true;
    if (v === 'close') close();
    if (v === 'scan') setScan(!scan);
    if (v === 'menu') { e.stopPropagation(); menu.hidden = !menu.hidden; }
    if (v === 'open' && blobUrl) { if (isNative) download(); else window.open(blobUrl, '_blank', 'noopener'); }
    if (v === 'download') download();
    if (v === 'retry') show();
    if (v === 'remove') {
      const a = atts[idx];
      if (!(await confirmDialog({ title: 'Supprimer ce document ?', text: `« ${a.name} » sera retiré de cet élément${trip.shared ? ' pour tout le monde' : ''}.`, ok: 'Supprimer', danger: true }))) return;
      onRemove(a);
      atts.splice(idx, 1);
      if (!atts.length) return close();
      idx = Math.min(idx, atts.length - 1);
      show();
    }
  });
  // double-tap / double-clic : zoom
  let lastTap = 0;
  stage.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse') return;
    const now = Date.now();
    if (now - lastTap < 300) { rezoom(zoom > 1 ? 1 : 2.2, e.clientX, e.clientY - stage.getBoundingClientRect().top); lastTap = 0; } else lastTap = now;
  });
  stage.addEventListener('dblclick', (e) => rezoom(zoom > 1 ? 1 : 2.2, e.clientX, e.clientY - stage.getBoundingClientRect().top));
  // balayage horizontal entre documents (si pas de zoom)
  let sx = null, sy = null;
  stage.addEventListener('touchstart', (e) => { if (e.touches.length === 1 && zoom === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  });
  const onKey = (e) => {
    if (e.key === 'Escape' && !document.querySelector('.sheet-backdrop')) close();
    if (e.key === 'ArrowRight') go(1);
    if (e.key === 'ArrowLeft') go(-1);
  };
  document.addEventListener('keydown', onKey);
  const onPop = () => close(true);
  window.addEventListener('popstate', onPop);

  function close(fromHistory = false) {
    if (closed) return;
    closed = true;
    current = null;
    ctrl?.abort();
    wake?.release?.().catch(() => {});
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('popstate', onPop);
    if (!fromHistory && history.state?.viewer) history.back();
    el.classList.remove('open');
    document.body.classList.remove('viewer-open');
    setTimeout(() => { el.remove(); if (blobUrl) URL.revokeObjectURL(blobUrl); }, 250);
  }

  current = { close };
  setScan(scan);
  show();
  return current;
}

let heic = null;
function canShowHeic() {
  if (heic) return heic;
  heic = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true); img.onerror = () => resolve(false);
    // HEIC minimal invalide : on se fie surtout au moteur (Safari décode HEIC)
    img.src = 'data:image/heic;base64,AAAAGGZ0eXBoZWljAAAAAG1pZjFoZWlj';
    setTimeout(() => resolve(/Safari/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent)), 500);
  });
  return heic;
}
