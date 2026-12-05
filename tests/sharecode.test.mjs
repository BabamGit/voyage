// Partage par code côté appli : saisie, liens, messages (sans navigateur). Lancé par npm run test:share.
import assert from 'node:assert/strict';
import { parseShareCode, formatShareCode, typingShareCode, shareLink, codeFromLocation, shareErrorMessage, previewCounts, OFFLINE_SHARE_MSG, SHARE_ALPHABET } from '../src/sharecode.js';
import { ALPHABET } from '../server/share.js';
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓', name); };
t('même alphabet que le serveur', () => assert.equal(SHARE_ALPHABET, ALPHABET));
t('saisie : code, code formaté, lien complet, minuscules', () => {
  assert.equal(parseShareCode('k7p-4qx'), 'K7P4QX');
  assert.equal(parseShareCode(' K7P 4QX '), 'K7P4QX');
  assert.equal(parseShareCode('https://voyage.example.fr/s/K7P4QX'), 'K7P4QX');
  assert.equal(parseShareCode('https://voyage.example.fr/?partage=K7P4QX#/'), 'K7P4QX');
  for (const b of ['K7P4Q', 'KOP4QX', 'javascript:alert(1)', '', null]) assert.equal(parseShareCode(b), null);
  assert.equal(formatShareCode('K7P4QX'), 'K7P-4QX');
  assert.equal(typingShareCode('k7p4'), 'K7P-4');
  assert.equal(typingShareCode('k7p-4qx99'), 'K7P-4QX');
  assert.equal(typingShareCode('o1il'), '');
});
t('liens et adresse ouverte', () => {
  assert.equal(shareLink('https://voyage.example.fr/', 'K7P4QX'), 'https://voyage.example.fr/s/K7P4QX');
  assert.equal(codeFromLocation({ pathname: '/s/K7P4QX', search: '' }), 'K7P4QX');
  assert.equal(codeFromLocation({ pathname: '/', search: '?partage=k7p4qx' }), 'K7P4QX');
  assert.equal(codeFromLocation({ pathname: '/', search: '?trip=abc' }), null);
});
t('messages : serveur injoignable dans l’appli native, code expiré, connexion', () => {
  assert.equal(shareErrorMessage(0, { native: true }), OFFLINE_SHARE_MSG);
  assert.equal(OFFLINE_SHARE_MSG, 'Le partage sera disponible quand l’appli sera en ligne');
  assert.match(shareErrorMessage(0), /injoignable/);
  assert.equal(shareErrorMessage(404), 'Code inconnu ou expiré');
  assert.match(shareErrorMessage(401), /Connectez-vous/);
  assert.equal(previewCounts({ items: [{ type: 'hotel' }, { type: 'hotel' }, { type: 'flight' }] }).text, '1 vol · 2 hébergements');
  assert.equal(previewCounts({ items: [{ type: 'transport', mode: 'train' }, { type: 'transport', mode: 'ferry' }, { type: 'flight' }] }).text, '1 vol · 1 train · 1 trajet');
});
console.log(`\n${n} tests partage (appli) OK`);
