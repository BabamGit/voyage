#!/usr/bin/env node
// Passage au mode comptes : attribue les voyages existants (data/trips/*.json) à un propriétaire.
//
//   node scripts/migrate-accounts.mjs --owner babam@example.com [--data-dir ./data] [--dry-run]
//
// - Crée (si besoin) le compte de cet e-mail, « réservé » : il sera relié automatiquement à la première
//   connexion Google / Apple / lien e-mail qui atteste la même adresse.
// - Chaque voyage SANS propriétaire devient la propriété de ce compte ; les voyages déjà attribués ne bougent pas.
// - Idempotent : peut être relancé sans risque (par exemple après avoir ajouté des voyages en mode mot de passe).
// - Ne modifie AUCUN fichier de voyage : seule data/accounts.db est écrite.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAccountStore, normEmail } from '../server/accounts/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRIP_FILE = /^([A-Za-z0-9_-]{22,64})\.json$/;

export function migrateTrips({ dataDir, ownerEmail, dryRun = false, store = null, log = () => {} }) {
  const email = normEmail(ownerEmail);
  if (!email) throw new Error('E-mail du propriétaire invalide (--owner)');
  const tripsDir = path.join(dataDir, 'trips');
  const ids = fs.existsSync(tripsDir) ? fs.readdirSync(tripsDir).map((f) => f.match(TRIP_FILE)?.[1]).filter(Boolean) : [];
  const own = store || openAccountStore({ dataDir });
  try {
    const existing = own.userByEmail(email);
    const user = existing || (dryRun ? null : own.ensureUserByEmail(email).user);
    const assigned = []; const skipped = [];
    for (const id of ids) {
      if (own.hasMembers(id)) { skipped.push(id); continue; }
      if (!dryRun) own.setRole(id, user.id, 'owner');
      assigned.push(id);
      log(`${dryRun ? '[simulation] ' : ''}${id} → ${email} (propriétaire)`);
    }
    return { userId: user?.id || null, created: !existing && !dryRun, total: ids.length, assigned, skipped };
  } finally { if (!store) own.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const ownerEmail = get('--owner');
  const dataDir = path.resolve(get('--data-dir') || process.env.DATA_DIR || path.join(ROOT, 'data'));
  const dryRun = args.includes('--dry-run');
  if (!ownerEmail) {
    console.error('Usage : node scripts/migrate-accounts.mjs --owner <email> [--data-dir ./data] [--dry-run]');
    process.exit(2);
  }
  try {
    const r = migrateTrips({ dataDir, ownerEmail, dryRun, log: console.log });
    console.log(`\n${r.total} voyage(s) trouvé(s) dans ${dataDir}/trips : ${r.assigned.length} attribué(s), ${r.skipped.length} déjà attribué(s).`);
    if (r.created) console.log(`Compte créé pour ${ownerEmail} : il sera relié à la première connexion vérifiée avec cette adresse.`);
    if (dryRun) console.log('Simulation : rien n’a été écrit.');
  } catch (e) { console.error('Erreur :', e.message); process.exit(1); }
}
