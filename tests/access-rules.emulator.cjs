// Test delle regole dei codici Tifoso sull'emulatore Firebase Realtime Database.
// Avvio emulatore: java -jar firebase-database-emulator-v4.11.2.jar --port 9000
// Esecuzione:      node tests/access-rules.emulator.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000';
const NS = `demo-access-${Date.now()}`;
const RULES = fs.readFileSync(path.join(__dirname, '..', 'database.rules.json'), 'utf8');
const ADMIN_PASS = 'Frase-Segreta-Admin-2026';
const DAY = 86400000;
const TS = { '.sv': 'timestamp' };
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

async function req(who, method, dbPath, body) {
  const params = new URLSearchParams({ ns: NS });
  const headers = {};
  if (who) {
    headers.Authorization = 'Bearer owner';
    if (who !== 'owner') params.set('auth_variable_override', JSON.stringify({ uid: who, provider: 'anonymous' }));
  }
  const res = await fetch(`http://${HOST}/${dbPath}.json?${params}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
const as = who => ({
  get: p => req(who, 'GET', p),
  set: (p, v) => req(who, 'PUT', p, v),
  update: (p, v) => req(who, 'PATCH', p, v),
});
const owner = as('owner'), admin = as('ADMIN'), anonimo = as(null);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function consentito(res, msg) { assert.equal(res.status, 200, `${msg || ''} atteso 200, ricevuto ${res.status}: ${JSON.stringify(res.data)}`); }
function negato(res, msg) { assert.equal(res.status, 401, `${msg || ''} atteso 401, ricevuto ${res.status}: ${JSON.stringify(res.data)}`); }

function nuovoCodice() {
  return Array.from(crypto.randomBytes(20), b => ALPHABET[b % ALPHABET.length]).join('');
}
const formato = c => c.replace(/(.{4})(?=.)/g, '$1-');
let numero = 1;
async function generaCodice(pub) {
  const code = nuovoCodice();
  consentito(await admin.set(`accessCodes/${code}`, {
    label: `Tifoso ${String(numero++).padStart(2, '0')}`, contactName: '', phone: '', createdAt: TS,
    public: { status: 'available', ...pub },
    canone: { enabled: false, expiresAt: 0 }, eventoScadenza: { enabled: false, rule: '' },
    events: { generated: { type: 'generated', at: TS, code: formato(code) } }
  }), 'generazione codice');
  return code;
}
const annuale = (ms = 200 * DAY) => generaCodice({ expiryMode: 'annual', expiresAt: Date.now() + ms, annualDate: '30/06' });
const durata = giorni => generaCodice({ expiryMode: 'duration', durationDays: giorni });

// Stessa sequenza di letture/scritture di riscattaCodice() in public/index.html.
async function riscatta(uid, code, opzioni = {}) {
  const u = as(uid);
  const pub = await u.get(`accessCodes/${code}/public`);
  consentito(pub, 'lettura public');
  const claimRead = await u.get(`accessCodes/${code}/claim`);
  if (claimRead.status === 401) {
    const attempt = await u.set(`accessCodes/${code}/attempts/${uid}`, { type: 'second_device_attempt', at: TS });
    return { esito: 'secondo-dispositivo', attempt: attempt.status };
  }
  consentito(claimRead, 'lettura claim');
  const activatedAt = Date.now();
  let expiresAt = Number(pub.data.expiresAt || 0);
  if (pub.data.expiryMode === 'duration') expiresAt = activatedAt + pub.data.durationDays * DAY;
  if (opzioni.expiresAt) expiresAt = opzioni.expiresAt;
  const claimWrite = await u.set(`accessCodes/${code}/claim`, { uid, activatedAt: opzioni.activatedAt ?? TS, expiresAt });
  if (claimWrite.status !== 200) return { esito: 'claim-negato' };
  const claim = (await u.get(`accessCodes/${code}/claim`)).data;
  const profilo = await u.set(`accessUsers/${uid}`, { code, expiresAt: claim.expiresAt, activatedAt: claim.activatedAt });
  return { esito: profilo.status === 200 ? 'attivato' : 'profilo-negato', claim };
}
const leggeDati = async uid => (await as(uid).get('session')).status === 200;

let A, B, D, E, R, X;

test('preparazione: emulatore raggiungibile e regole caricate', async () => {
  const res = await fetch(`http://${HOST}/.settings/rules.json?ns=${NS}`, {
    method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: RULES
  }).catch(err => { throw new Error(`Emulatore non raggiungibile su ${HOST}: ${err.message}`); });
  assert.equal(res.status, 200, await res.text());
  consentito(await owner.update('', {
    config: { adminPass: ADMIN_PASS },
    session: { nome: 'Meeting di prova' }, monitorati: { x: 1 }, settings_global: { a: 1 },
    risultati_archivio: { r: 1 }, audit_log: { l: 1 }
  }));
});

test('admin: solo con la frase corretta; config mai leggibile', async () => {
  negato(await admin.set('admins/ADMIN', 'frase-sbagliata-lunga'));
  negato(await as('U1').set('admins/ADMIN', ADMIN_PASS.toLowerCase()), 'scrittura admin per altro uid');
  consentito(await admin.set('admins/ADMIN', ADMIN_PASS.toLowerCase()));
  negato(await as('U1').get('config'));
  negato(await admin.get('config'));
});

test('blocco disattivato (accessControl assente): dati liberi per utenti anonimi Firebase', async () => {
  assert.equal((await as('U1').get('accessControl/enabled')).data, null);
  for (const p of ['session', 'monitorati', 'settings_global', 'risultati_archivio', 'audit_log']) consentito(await as('U1').get(p), p);
  consentito(await as('U1').set('monitorati/x', 2));
  negato(await as('U1').set('session/nome', 'x'), 'session resta admin-only');
  negato(await anonimo.get('session'), 'senza autenticazione');
});

test('gestione codici: elenco e scrittura solo admin (correzione 1)', async () => {
  consentito(await admin.set('accessControl/nextNumber', 7));
  A = await annuale(); B = await annuale(); X = await annuale(); E = await annuale(4000); D = await durata(30);
  const elenco = await admin.get('accessCodes');
  consentito(elenco, 'admin legge /accessCodes');
  assert.ok(elenco.data[A] && elenco.data[D]);
  negato(await as('U1').get('accessCodes'), 'utente legge elenco');
  negato(await as('U1').get(`accessCodes/${A}`), 'utente legge record completo');
  negato(await as('U1').get(`accessCodes/${A}/phone`), 'telefono privato');
  negato(await as('U1').set(`accessCodes/${A}/public/status`, 'available'));
  negato(await as('U1').set(`accessCodes/${nuovoCodice()}`, { public: { status: 'available' } }));
  negato(await as('U1').set('accessControl/enabled', true));
  consentito(await admin.set('accessControl/enabled', true));
});

test('blocco attivo: senza codice niente dati, schermata di accesso leggibile', async () => {
  assert.equal((await as('U1').get('accessControl/enabled')).data, true);
  assert.equal(await leggeDati('U1'), false);
  negato(await as('U1').set('monitorati/x', 3));
  negato(await as('U1').get('risultati_archivio'));
  consentito(await as('U1').get('accessUsers/U1'));
  negato(await as('U1').get('accessUsers/U2'));
  const inesistente = await as('U1').get(`accessCodes/${nuovoCodice()}/public`);
  consentito(inesistente); assert.equal(inesistente.data, null);
  assert.equal(await leggeDati('ADMIN'), true, 'admin legge sempre');
});

test('primo riscatto: lettura claim vuoto consentita (correzione 2) e accesso attivato', async () => {
  const claimVuoto = await as('U1').get(`accessCodes/${A}/claim`);
  consentito(claimVuoto); assert.equal(claimVuoto.data, null);
  const r = await riscatta('U1', A);
  assert.equal(r.esito, 'attivato');
  assert.equal(r.claim.uid, 'U1');
  assert.ok(Math.abs(r.claim.activatedAt - Date.now()) < 5000);
  assert.equal(await leggeDati('U1'), true);
  consentito(await as('U1').set('monitorati/x', 4));
  consentito(await as('U1').set('audit_log/l', 2));
  negato(await as('U1').set('settings_global/a', 2), 'settings_global resta admin-only');
});

test('secondo browser con lo stesso codice: bloccato e tentativo registrato una volta', async () => {
  const r = await riscatta('U2', A);
  assert.equal(r.esito, 'secondo-dispositivo');
  assert.equal(r.attempt, 200);
  negato(await as('U2').set(`accessCodes/${A}/attempts/U2`, { type: 'second_device_attempt', at: TS }), 'tentativo duplicato');
  negato(await as('U2').set(`accessCodes/${A}/attempts/U9`, { type: 'second_device_attempt', at: TS }), 'tentativo per altro uid');
  negato(await as('U1').set(`accessCodes/${A}/attempts/U1`, { type: 'second_device_attempt', at: TS }), 'proprietario non registra tentativo');
  negato(await as('U2').set(`accessCodes/${A}/claim`, { uid: 'U2', activatedAt: TS, expiresAt: Date.now() + DAY }));
  negato(await as('U2').set('accessUsers/U2', { code: A, expiresAt: Date.now() + DAY, activatedAt: Date.now() }));
  assert.equal(await leggeDati('U2'), false);
  const elenco = await admin.get(`accessCodes/${A}/attempts`);
  consentito(elenco); assert.equal(elenco.data.U2.type, 'second_device_attempt');
  negato(await as('U1').get(`accessCodes/${A}/attempts`), 'tentativi visibili solo admin');
});

test('manomissioni dal browser autorizzato: rifiutate', async () => {
  const claim = (await as('U1').get(`accessCodes/${A}/claim`)).data;
  negato(await as('U1').set(`accessCodes/${A}/claim/expiresAt`, claim.expiresAt + 365 * DAY));
  negato(await as('U1').set('accessUsers/U1', { code: A, expiresAt: claim.expiresAt + 365 * DAY, activatedAt: claim.activatedAt }));
  negato(await as('U1').set(`accessCodes/${A}/events/x`, { type: 'shared' }));
  const r = await riscatta('U1', B);
  assert.equal(r.esito, 'claim-negato', 'un browser con accesso valido non può occupare un secondo codice');
  assert.equal((await admin.get(`accessCodes/${B}/claim`)).data, null);
});

test('riscatti non validi: scadenza falsificata o attivazione retrodatata', async () => {
  assert.equal((await riscatta('U3', D, { expiresAt: Date.now() + 365 * DAY })).esito, 'claim-negato', 'durata gonfiata');
  assert.equal((await riscatta('U3', B, { expiresAt: Date.now() + 900 * DAY })).esito, 'claim-negato', 'annuale diversa');
  assert.equal((await riscatta('U3', B, { activatedAt: Date.now() - 600000 })).esito, 'claim-negato', 'attivazione retrodatata');
});

test('codice a durata: scadenza calcolata dal primo riscatto', async () => {
  const r = await riscatta('U3', D);
  assert.equal(r.esito, 'attivato');
  assert.ok(Math.abs(r.claim.expiresAt - (r.claim.activatedAt + 30 * DAY)) < 120000);
  assert.equal(await leggeDati('U3'), true);
});

test('revoca: accesso bloccato subito, poi nuovo codice sullo stesso browser', async () => {
  consentito(await admin.update(`accessCodes/${A}/public`, { status: 'revoked' }));
  consentito(await admin.set(`accessCodes/${A}/events/rev`, { type: 'revoked', at: TS, code: formato(A) }));
  assert.equal(await leggeDati('U1'), false);
  assert.equal((await riscatta('U4', A)).esito, 'secondo-dispositivo');
  const r = await riscatta('U1', B);
  assert.equal(r.esito, 'attivato');
  assert.equal(await leggeDati('U1'), true);
});

test('codice già revocato prima dell’uso: non attivabile', async () => {
  consentito(await admin.update(`accessCodes/${X}/public`, { status: 'revoked' }));
  assert.equal((await riscatta('U5', X)).esito, 'claim-negato');
  assert.equal(await leggeDati('U5'), false);
});

test('scadenza a tempo e rinnovo amministratore', async () => {
  assert.equal((await riscatta('U6', E)).esito, 'attivato');
  assert.equal(await leggeDati('U6'), true);
  await sleep(4500);
  assert.equal(await leggeDati('U6'), false, 'dopo la scadenza i dati non sono leggibili');
  assert.equal((await riscatta('U7', E)).esito, 'secondo-dispositivo');
  const next = Date.now() + 200 * DAY;
  consentito(await admin.update('', {
    [`accessCodes/${E}/public/expiresAt`]: next,
    [`accessCodes/${E}/claim/expiresAt`]: next,
    'accessUsers/U6/expiresAt': next
  }), 'rinnovo multi-path');
  assert.equal(await leggeDati('U6'), true, 'dopo il rinnovo');
});

test('browser con accesso scaduto può riscattare un nuovo codice', async () => {
  const breve = await annuale(3000);
  assert.equal((await riscatta('U8', breve)).esito, 'attivato');
  await sleep(3500);
  assert.equal(await leggeDati('U8'), false);
  const nuovo = await annuale();
  assert.equal((await riscatta('U8', nuovo)).esito, 'attivato');
  assert.equal(await leggeDati('U8'), true);
});

test('sostituzione: vecchio codice bloccato, nuovo codice attivabile', async () => {
  R = nuovoCodice();
  const pub = (await admin.get(`accessCodes/${B}/public`)).data;
  consentito(await admin.update('', {
    [`accessCodes/${B}/public/status`]: 'replaced',
    [`accessCodes/${B}/replacedBy`]: R,
    [`accessCodes/${B}/events/sost`]: { type: 'replaced', at: TS, code: formato(B), replacement: formato(R) },
    [`accessCodes/${R}`]: {
      label: 'Tifoso 99', contactName: 'Mario', phone: '', createdAt: TS,
      public: { ...pub, status: 'available', expiresAt: Date.now() + 200 * DAY },
      events: { generated: { type: 'generated', at: TS, code: formato(R) } }
    }
  }), 'sostituzione multi-path');
  assert.equal(await leggeDati('U1'), false);
  assert.equal((await riscatta('U1', R)).esito, 'attivato');
  assert.equal(await leggeDati('U1'), true);
});

test('registro: admin legge tutto, svuota eventi/tentativi e disattiva il blocco', async () => {
  const tutto = (await admin.get('accessCodes')).data;
  assert.ok(tutto[A].events.rev && tutto[A].attempts.U2);
  const updates = {};
  for (const code of Object.keys(tutto)) { updates[`accessCodes/${code}/events`] = null; updates[`accessCodes/${code}/attempts`] = null; }
  consentito(await admin.update('', updates));
  consentito(await admin.set('accessControl/activityLastClearedAt', TS));
  const dopo = (await admin.get('accessCodes')).data;
  assert.ok(Object.values(dopo).every(c => !c.events && !c.attempts));
  assert.equal(dopo[R].claim.uid, 'U1', 'i codici e gli accessi restano');
  negato(await as('U1').set('accessControl/enabled', false));
  consentito(await admin.set('accessControl/enabled', false));
  assert.equal(await leggeDati('U9'), true, 'blocco disattivato: accesso libero');
});

test('verifica umano/robot: senza verifica recente niente dati, admin esente', async () => {
  negato(await as('U1').set('accessControl/humanCheck', { enabled: true }), 'solo admin attiva la verifica');
  consentito(await admin.set('accessControl/humanCheck', { enabled: true, siteKey: '0x4AAAAAAAtest', workerUrl: 'https://w.example' }));
  assert.equal(await leggeDati('H1'), false, 'senza verifica');
  negato(await as('H1').set('monitorati/x', 5), 'scrittura senza verifica');
  assert.equal(await leggeDati('ADMIN'), true, 'admin esente');
  negato(await as('H1').set('humanChecks/H1', Date.now()), 'l’utente non si auto-certifica');
  consentito(await owner.set('humanChecks/H1', TS), 'scrittura del Worker (privilegi admin)');
  assert.equal(await leggeDati('H1'), true, 'verifica recente');
  consentito(await as('H1').set('monitorati/x', 5));
  consentito(await as('H1').get('humanChecks/H1'));
  negato(await as('H2').get('humanChecks/H1'), 'flag altrui non leggibile');
  consentito(await owner.set('humanChecks/H2', Date.now() - 31 * DAY));
  assert.equal(await leggeDati('H2'), false, 'verifica più vecchia di 30 giorni');
  consentito(await owner.set('humanChecks/H3', 'falso'));
  assert.equal(await leggeDati('H3'), false, 'valore non numerico');
});

test('verifica umano/robot insieme ai codici: servono entrambi', async () => {
  consentito(await admin.set('accessControl/enabled', true));
  const code = await annuale();
  assert.equal((await riscatta('H4', code)).esito, 'claim-negato', 'riscatto senza verifica');
  assert.equal((await admin.get(`accessCodes/${code}/claim`)).data, null);
  consentito(await owner.set('humanChecks/H4', TS));
  assert.equal(await leggeDati('H4'), false, 'verifica senza codice');
  assert.equal((await riscatta('H4', code)).esito, 'attivato');
  assert.equal(await leggeDati('H4'), true);
  consentito(await owner.set('humanChecks/H4', Date.now() - 31 * DAY));
  assert.equal(await leggeDati('H4'), false, 'codice valido ma verifica scaduta');
  consentito(await owner.set('humanChecks/H5', Date.now() - 31 * DAY));
  const r5 = await riscatta('H5', code);
  assert.equal(r5.esito, 'secondo-dispositivo');
  assert.equal(r5.attempt, 401, 'tentativo non registrato senza verifica');
  consentito(await admin.set('accessControl/humanCheck/enabled', false));
  assert.equal(await leggeDati('H4'), true, 'verifica disattivata: basta il codice');
  consentito(await admin.set('accessControl/enabled', false));
  assert.equal(await leggeDati('H9'), true, 'tutto disattivato: accesso libero');
});
