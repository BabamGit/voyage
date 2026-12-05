// Résumé lisible des modifications d'un voyage partagé (alertes push aux autres participants).
// On ne signale que ce qui compte : ajouts, suppressions, horaires / aéroports de vol, dates d'hôtel,
// horaires d'activité, carte d'embarquement ajoutée, dates ou nom du voyage. Le réordonnancement est ignoré.
const fmtDay = (d) => {
  if (!d) return '';
  const [y, m, j] = d.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, j)));
};
const when = (it) => [fmtDay(it.date), it.time].filter(Boolean).join(' · ') || 'à planifier';
const label = (it) => (it.type === 'flight' ? `vol ${it.flightNo || [it.place?.code, it.place2?.code].filter(Boolean).join('→') || ''}`.trim() : `« ${it.name} »`);
const code = (p, t) => p?.code || (p?.label || t || '?').split(',')[0];

export function describeChanges(before, after) {
  const out = []; // { text, important }
  const B = new Map(before.items.map((i) => [i.id, i]));
  const A = new Map(after.items.map((i) => [i.id, i]));
  for (const [id, it] of A) {
    const was = B.get(id);
    if (!was) {
      out.push({ text: it.type === 'flight' ? `Nouveau ${label(it)} : ${code(it.place, it.placeText)} → ${code(it.place2, it.place2Text)}, ${when(it)}` : `Ajout de ${label(it)}${it.type === 'hotel' ? '' : ` (${when(it)})`}`, important: it.type === 'flight' });
      continue;
    }
    if (it.type === 'flight') {
      if (was.date !== it.date || was.time !== it.time) out.push({ text: was.date === it.date && was.time && it.time ? `${cap(label(it))} : départ ${was.time} → ${it.time} (${fmtDay(it.date)})` : `${cap(label(it))} : départ ${when(was)} → ${when(it)}`, important: true });
      else if (was.arrTime !== it.arrTime && it.arrTime) out.push({ text: `${cap(label(it))} : arrivée à ${it.arrTime}`, important: false });
      if (was.place?.code !== it.place?.code || was.place2?.code !== it.place2?.code) out.push({ text: `${cap(label(it))} : ${code(it.place, it.placeText)} → ${code(it.place2, it.place2Text)}`, important: true });
    } else if (it.type === 'hotel') {
      if (was.checkIn !== it.checkIn || was.checkOut !== it.checkOut) out.push({ text: `${cap(label(it))} : du ${fmtDay(it.checkIn)} au ${fmtDay(it.checkOut)}`, important: false });
    } else if (was.date !== it.date || was.time !== it.time) {
      out.push({ text: `${cap(label(it))} déplacé : ${when(it)}`, important: false });
    }
    const passes = (x) => (x.attachments || []).filter((a) => a.kind === 'boarding' || a.kind === 'ticket').length;
    if (passes(it) > passes(was)) out.push({ text: `Carte d’embarquement ajoutée${it.type === 'flight' ? ` au ${label(it)}` : ` à ${label(it)}`}`, important: false });
  }
  for (const [id, was] of B) if (!A.has(id)) out.push({ text: `${cap(label(was))} supprimé`, important: was.type === 'flight' });
  if (before.start !== after.start || before.end !== after.end) out.push({ text: `Dates du voyage : du ${fmtDay(after.start)} au ${fmtDay(after.end)}`, important: true });
  if (before.name !== after.name) out.push({ text: `Voyage renommé « ${after.name} »`, important: false });
  return out;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
