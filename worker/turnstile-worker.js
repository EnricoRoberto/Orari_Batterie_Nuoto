// Cloudflare Worker per la verifica umano/robot (Cloudflare Turnstile) di Orari·Batterie.
//
// Riceve dal browser il token Turnstile e l'ID token Firebase dell'utente anonimo,
// verifica entrambi e scrive in Realtime Database humanChecks/<uid> = ora del server.
// Le regole Firebase concedono i dati solo se quella verifica ha meno di 30 giorni.
//
// Variabili (Settings → Variables and Secrets del Worker):
//   FIREBASE_PROJECT_ID       es. swimstarttime
//   FIREBASE_DATABASE_URL     es. https://swimstarttime-default-rtdb.europe-west1.firebasedatabase.app
//   ALLOWED_ORIGINS           es. https://swimstarttime.web.app,https://swimstarttime.firebaseapp.com
//   TURNSTILE_SECRET          (secret) chiave segreta del widget Turnstile
//   FIREBASE_SERVICE_ACCOUNT  (secret) JSON completo della chiave dell'account di servizio Firebase

const GOOGLE_JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATABASE_SCOPES = 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';
const TURNSTILE_ACTION = 'accesso';
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

let googleKeys = { keys: [], until: 0 };
let googleAccess = { token: '', until: 0, email: '' };

class AuthError extends Error {}

export default {
  async fetch(request, env) {
    const origins = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const origin = request.headers.get('Origin') || '';
    if (!origins.includes(origin)) return json({ ok: false, error: 'origin' }, 403);
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return json({ ok: false, error: 'method' }, 405, cors);

    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'body' }, 400, cors); }
    const token = typeof body?.token === 'string' ? body.token : '';
    const idToken = typeof body?.idToken === 'string' ? body.idToken : '';
    if (!token || token.length > 2048 || !idToken || idToken.length > 4096) return json({ ok: false, error: 'body' }, 400, cors);

    try {
      const uid = await verificaIdToken(idToken, env.FIREBASE_PROJECT_ID);
      const esito = await verificaTurnstile(token, request.headers.get('CF-Connecting-IP'), env.TURNSTILE_SECRET);
      if (!esito.success) return json({ ok: false, error: 'turnstile', codes: esito['error-codes'] || [] }, 403, cors);
      const hostnames = origins.map(o => new URL(o).hostname);
      if (!hostnames.includes(esito.hostname)) return json({ ok: false, error: 'hostname' }, 403, cors);
      if (esito.action !== TURNSTILE_ACTION || esito.cdata !== uid) return json({ ok: false, error: 'binding' }, 403, cors);
      const verifiedAt = await registraVerifica(uid, env);
      return json({ ok: true, verifiedAt }, 200, cors);
    } catch (err) {
      if (err instanceof AuthError) return json({ ok: false, error: 'auth' }, 401, cors);
      console.error('Verifica umano non riuscita:', err && err.message ? err.message : err);
      return json({ ok: false, error: 'server' }, 500, cors);
    }
  }
};

function json(data, status, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

function base64UrlBytes(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}
function base64UrlJson(text) {
  return JSON.parse(new TextDecoder().decode(base64UrlBytes(text)));
}
function toBase64Url(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function chiaviGoogle(forza) {
  if (!forza && googleKeys.until > Date.now()) return googleKeys.keys;
  const res = await fetch(GOOGLE_JWK_URL);
  if (!res.ok) throw new Error(`chiavi Google ${res.status}`);
  const maxAge = Number((/max-age=(\d+)/.exec(res.headers.get('Cache-Control') || '') || [])[1] || 3600);
  googleKeys = { keys: (await res.json()).keys || [], until: Date.now() + maxAge * 1000 };
  return googleKeys.keys;
}

// Verifica un ID token Firebase come l'Admin SDK: firma RS256 di Google, progetto, scadenza.
async function verificaIdToken(idToken, projectId) {
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID mancante');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new AuthError('formato');
  let header, payload;
  try { header = base64UrlJson(parts[0]); payload = base64UrlJson(parts[1]); } catch { throw new AuthError('formato'); }
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new AuthError('algoritmo');
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) throw new AuthError('progetto');
  if (!(payload.exp > now) || !(payload.iat <= now + 300) || !(payload.auth_time <= now + 300)) throw new AuthError('scadenza');
  if (typeof payload.sub !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.sub)) throw new AuthError('uid');
  let jwk = (await chiaviGoogle(false)).find(k => k.kid === header.kid);
  if (!jwk) jwk = (await chiaviGoogle(true)).find(k => k.kid === header.kid);
  if (!jwk) throw new AuthError('chiave');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, RSA, false, ['verify']);
  const valid = await crypto.subtle.verify(RSA.name, key, base64UrlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new AuthError('firma');
  return payload.sub;
}

async function verificaTurnstile(token, ip, secret) {
  if (!secret) throw new Error('TURNSTILE_SECRET mancante');
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  const res = await fetch(SITEVERIFY_URL, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`siteverify ${res.status}`);
  return res.json();
}

function pemInBytes(pem) {
  const b64 = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

async function tokenAccessoGoogle(env) {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT || '{}');
  if (!account.client_email || !account.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT non valido');
  const now = Math.floor(Date.now() / 1000);
  if (googleAccess.token && googleAccess.email === account.client_email && googleAccess.until > now + 60) return googleAccess.token;
  const unsigned = `${toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${toBase64Url(JSON.stringify({
    iss: account.client_email, scope: DATABASE_SCOPES, aud: GOOGLE_TOKEN_URL, iat: now, exp: now + 3600
  }))}`;
  const key = await crypto.subtle.importKey('pkcs8', pemInBytes(account.private_key), RSA, false, ['sign']);
  const signature = await crypto.subtle.sign(RSA.name, key, new TextEncoder().encode(unsigned));
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${toBase64Url(signature)}` })
  });
  if (!res.ok) throw new Error(`token Google ${res.status}`);
  const data = await res.json();
  googleAccess = { token: data.access_token, until: now + Number(data.expires_in || 3600), email: account.client_email };
  return googleAccess.token;
}

async function registraVerifica(uid, env) {
  const base = String(env.FIREBASE_DATABASE_URL || '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) throw new Error('FIREBASE_DATABASE_URL non valido');
  const res = await fetch(`${base}/humanChecks/${uid}.json`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${await tokenAccessoGoogle(env)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ '.sv': 'timestamp' })
  });
  if (!res.ok) throw new Error(`database ${res.status}`);
  return Number(await res.json());
}
