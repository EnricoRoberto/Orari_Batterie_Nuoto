// Test del Worker Turnstile (worker/turnstile-worker.js) con chiavi RSA reali e fetch simulato.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'worker', 'turnstile-worker.js'), 'utf8');
let istanza = 0;
// Import nuovo a ogni test: azzera le cache interne del Worker.
const caricaWorker = async () => (await import('data:text/javascript,' + encodeURIComponent(`${SRC}\n// ${++istanza}`))).default;

const PROJECT = 'swimstarttime';
const ORIGIN = 'https://swimstarttime.web.app';
const DB = 'https://db.example';
const UID = 'UidUtenteAnonimo123';
const KID = 'chiave-google-1';
const rsa = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const google = rsa(), estranea = rsa(), account = rsa();
const b64u = v => Buffer.from(v).toString('base64url');
const ENV = {
  FIREBASE_PROJECT_ID: PROJECT,
  FIREBASE_DATABASE_URL: `${DB}/`,
  ALLOWED_ORIGINS: `${ORIGIN}, https://swimstarttime.firebaseapp.com`,
  TURNSTILE_SECRET: 'segreto-turnstile',
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
    client_email: 'worker@swimstarttime.iam.gserviceaccount.com',
    private_key: account.privateKey.export({ type: 'pkcs8', format: 'pem' })
  })
};

function idToken(claims = {}, key = google.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64u(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }))}.${b64u(JSON.stringify({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: UID,
    iat: now - 10, auth_time: now - 10, exp: now + 3600, ...claims
  }))}`;
  return `${unsigned}.${b64u(crypto.sign('sha256', Buffer.from(unsigned), key))}`;
}
const risposta = (data, headers = {}) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', ...headers } });

function simulaRete(siteverify) {
  const chiamate = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    chiamate.push({ url, init });
    if (url.startsWith('https://www.googleapis.com/service_accounts/')) {
      return risposta({ keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] }, { 'Cache-Control': 'public, max-age=600' });
    }
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') return risposta(siteverify);
    if (url === 'https://oauth2.googleapis.com/token') return risposta({ access_token: 'ya29.token-di-prova', expires_in: 3599 });
    if (url.startsWith(DB)) return risposta(1767225600000);
    throw new Error(`URL inattesa ${url}`);
  };
  return chiamate;
}
const turnstileOk = (extra = {}) => ({ success: true, hostname: 'swimstarttime.web.app', action: 'accesso', cdata: UID, ...extra });
const richiesta = (body, { origin = ORIGIN, method = 'POST' } = {}) => new Request('https://orari-turnstile.example.workers.dev/', {
  method,
  headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' },
  body: method === 'POST' ? JSON.stringify(body) : undefined
});

test('verifica valida: humanChecks/<uid> scritto con ora del server tramite account di servizio', async () => {
  const worker = await caricaWorker();
  const chiamate = simulaRete(turnstileOk());
  const res = await worker.fetch(richiesta({ token: 'token-turnstile', idToken: idToken() }), ENV);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, verifiedAt: 1767225600000 });
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);

  const site = chiamate.find(c => c.url.includes('siteverify'));
  assert.equal(site.init.body.get('secret'), 'segreto-turnstile');
  assert.equal(site.init.body.get('response'), 'token-turnstile');
  assert.equal(site.init.body.get('remoteip'), '203.0.113.7');

  const oauth = chiamate.find(c => c.url === 'https://oauth2.googleapis.com/token');
  const form = new URLSearchParams(oauth.init.body);
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const [h, p, s] = form.get('assertion').split('.');
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), account.publicKey, Buffer.from(s, 'base64url')), 'firma account di servizio');
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.iss, 'worker@swimstarttime.iam.gserviceaccount.com');
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.match(claims.scope, /firebase\.database/);
  assert.equal(claims.exp - claims.iat, 3600);

  const scrittura = chiamate.find(c => c.url.startsWith(DB));
  assert.equal(scrittura.url, `${DB}/humanChecks/${UID}.json`);
  assert.equal(scrittura.init.method, 'PUT');
  assert.equal(scrittura.init.headers.Authorization, 'Bearer ya29.token-di-prova');
  assert.deepEqual(JSON.parse(scrittura.init.body), { '.sv': 'timestamp' });
});

test('origine non autorizzata rifiutata; preflight CORS per l’origine ammessa', async () => {
  const worker = await caricaWorker();
  const chiamate = simulaRete(turnstileOk());
  const pre = await worker.fetch(richiesta(null, { method: 'OPTIONS' }), ENV);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(pre.headers.get('Access-Control-Allow-Methods'), /POST/);
  const res = await worker.fetch(richiesta({ token: 't', idToken: idToken() }, { origin: 'https://sito-estraneo.example' }), ENV);
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(chiamate.length, 0);
});

test('ID token non valido (firma estranea, scaduto, altro progetto, alg none): 401 senza Siteverify', async () => {
  const worker = await caricaWorker();
  const now = Math.floor(Date.now() / 1000);
  const none = `${b64u(JSON.stringify({ alg: 'none', kid: KID }))}.${b64u(JSON.stringify({ aud: PROJECT, sub: UID }))}.`;
  for (const token of [
    idToken({}, estranea.privateKey),
    idToken({ exp: now - 5 }),
    idToken({ aud: 'altro-progetto', iss: 'https://securetoken.google.com/altro-progetto' }),
    idToken({ sub: 'uid/../admins' }),
    none
  ]) {
    const chiamate = simulaRete(turnstileOk());
    const res = await worker.fetch(richiesta({ token: 't', idToken: token }), ENV);
    assert.equal(res.status, 401, token.slice(0, 40));
    assert.deepEqual(await res.json(), { ok: false, error: 'auth' });
    assert.ok(!chiamate.some(c => c.url.includes('siteverify') || c.url.startsWith(DB)));
  }
});

test('Turnstile fallito o legato ad altro uid, dominio o azione: 403 senza scrittura', async () => {
  const worker = await caricaWorker();
  for (const [esito, errore] of [
    [{ success: false, 'error-codes': ['invalid-input-response'] }, 'turnstile'],
    [turnstileOk({ cdata: 'UidDiUnAltroUtente' }), 'binding'],
    [turnstileOk({ action: 'login' }), 'binding'],
    [turnstileOk({ hostname: 'sito-estraneo.example' }), 'hostname']
  ]) {
    const chiamate = simulaRete(esito);
    const res = await worker.fetch(richiesta({ token: 't', idToken: idToken() }), ENV);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, errore);
    assert.ok(!chiamate.some(c => c.url.startsWith(DB) || c.url.includes('oauth2')), errore);
  }
});

test('richieste malformate: 400/405', async () => {
  const worker = await caricaWorker();
  simulaRete(turnstileOk());
  assert.equal((await worker.fetch(richiesta({ token: 't' }), ENV)).status, 400);
  assert.equal((await worker.fetch(richiesta({ token: 'x'.repeat(3000), idToken: idToken() }), ENV)).status, 400);
  assert.equal((await worker.fetch(richiesta(null, { method: 'GET' }), ENV)).status, 405);
});
