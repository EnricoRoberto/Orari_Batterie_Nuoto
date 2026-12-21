const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Dispositivo fuori dall'Italia (salvo TZ esplicito): gli orari della gara devono restare quelli di Roma.
process.env.TZ ||= 'America/New_York';

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const tra = (inizio, fine) => {
  const i = app.indexOf(inizio), j = app.indexOf(fine, i);
  assert.ok(i >= 0 && j > i, `blocco non trovato: ${inizio}`);
  return app.slice(i, j) + '\n';
};
const motore = tra('function addMinutes(', 'function ricalcolaMeeting(');
const { ricalcolaParte: ricalcola, parseDataOra, fmtHM } = vm.runInNewContext(motore + '({ ricalcolaParte, parseDataOra, fmtHM })');

for (const metodo of ['classico', 'durata']) {
  test(`${metodo}: salta una specialità intera e ripristina la sua ancora manuale`, () => {
    const batteria = secondi => ({ atleti: [{ tempoSec: secondi }] });
    const prima = batteria(60), manuale = batteria(120), ultima = batteria(30);
    const ora = minuti => new Date(Date.UTC(2026, 11, 14, 9, minuti)).toISOString(); // 10:mm a Roma (UTC+1)
    Object.assign(manuale, { manuale: true, orario: ora(10) });
    const parte = { data: '14-12-2026', oraInizioOriginale: '10:00',
      eventi: [prima, manuale, ultima].map(b => ({ batterie: [b] })) };

    ricalcola(parte, 2, 1, metodo);
    const originale = ultima.orario;
    assert.equal(originale, ora(metodo === 'durata' ? 15 : 11));
    manuale.esclusa = true;
    ricalcola(parte, 2, 1, metodo);
    assert.equal(ultima.orario, ora(metodo === 'durata' ? 4 : 1));
    prima.esclusa = true;
    ricalcola(parte, 2, 1, metodo);
    assert.equal(ultima.orario, ora(0));
    delete prima.esclusa;
    delete manuale.esclusa;
    ricalcola(parte, 2, 1, metodo);
    assert.equal(manuale.orario, ora(10));
    assert.equal(ultima.orario, originale);
  });
}

test('orari della gara nel fuso Europe/Rome, anche al cambio dell’ora legale', () => {
  assert.equal(parseDataOra('14-12-2026', '10:00').toISOString(), '2026-12-14T09:00:00.000Z');
  assert.equal(parseDataOra('29-03-2026', '10:00').toISOString(), '2026-03-29T08:00:00.000Z');
  assert.equal(parseDataOra('29-03-2026', '02:30').toISOString(), '2026-03-29T01:30:00.000Z'); // ora saltata
  assert.equal(parseDataOra('25-10-2026', '02:30').toISOString(), '2026-10-25T00:30:00.000Z'); // ora ripetuta: la prima
  assert.equal(fmtHM(new Date('2026-03-29T08:05:00Z')), '10:05');
  assert.equal(fmtHM(new Date('2026-12-14T23:30:00Z')), '00:30');

  const parte = { data: '14-12-2026', oraInizioOriginale: '23:58',
    eventi: [{ batterie: [{ atleti: [] }, { atleti: [] }, { atleti: [] }] }] };
  assert.equal(ricalcola(parte, 2, 1, 'classico'), true);
  assert.deepEqual(parte.eventi[0].batterie.map(b => b.orario),
    ['2026-12-14T22:58:00.000Z', '2026-12-14T22:59:00.000Z', '2026-12-14T22:59:00.000Z']);
});

test('la modifica manuale di un orario usa l’ora di Roma', async () => {
  const STATE = { meta: { staccoBatteria: 2, staccoSpecialita: 1, metodoCalcolo: 'classico' }, meeting: [{
    data: '14-12-2026', oraInizioOriginale: '10:00', eventi: [{ specialita: '50 Stile libero',
      batterie: [{ numero: 1, totale: 2, atleti: [] }, { numero: 2, totale: 2, atleti: [] }] }] }] };
  const { onOrarioEdit, ricalcolaParte } = vm.runInNewContext(
    motore + tra('async function onOrarioEdit(', 'async function cambiaEsclusione(') + '({ onOrarioEdit, ricalcolaParte })',
    { STATE, canEdit: () => true, getOperatore: () => 'Test', salvaSessione: async () => {},
      document: { getElementById: () => ({ classList: { toggle() {} } }) } });
  ricalcolaParte(STATE.meeting[0], 2, 1, 'classico');

  await onOrarioEdit(0, 0, 0, '10:30');
  const [prima, seconda] = STATE.meeting[0].eventi[0].batterie;
  assert.equal(prima.orario, '2026-12-14T09:30:00.000Z');
  assert.equal(seconda.orario, '2026-12-14T09:32:00.000Z');
  assert.match(STATE.lastEdit.dettaglio, /10:00 → 10:30$/);
});

function preparaNow(orologio, risposta) {
  const STATE = { meta: { staccoBatteria: 2, staccoSpecialita: 1, metodoCalcolo: 'classico' }, meeting: [{
    data: '21-12-2026', oraInizioOriginale: '10:00', eventi: [{ specialita: '50 Stile libero',
      batterie: [1, 2, 3].map(numero => ({ numero, totale: 3, atleti: [] })) }] }] };
  const chiamate = { conferme: [], avvisi: [], salvataggi: 0 };
  const ctx = { STATE, canEdit: () => true, getOperatore: () => 'Test', oraServerApp: () => orologio.ora,
    salvaSessione: async () => { chiamate.salvataggi++; }, alert: msg => chiamate.avvisi.push(msg),
    confirm: msg => { chiamate.conferme.push(msg); orologio.ora += 5000; return risposta; },
    document: { getElementById: () => ({ classList: { toggle() {} } }) } };
  const f = vm.runInNewContext(motore + tra('async function onOrarioEdit(', 'async function cambiaEsclusione(') +
    '({ onPartenzaNow, ricalcolaParte })', ctx);
  f.ricalcolaParte(STATE.meeting[0], 2, 1, 'classico');
  const orari = () => STATE.meeting[0].eventi[0].batterie.map(b => b.orario);
  return { STATE, chiamate, onPartenzaNow: f.onPartenzaNow, orari };
}

test('Now registra l’ora del tocco, con i secondi, e ricalcola le batterie successive', async () => {
  const orologio = { ora: Date.UTC(2026, 11, 21, 9, 3, 7, 640) }; // 10:03:07.640 a Roma
  const { STATE, chiamate, onPartenzaNow, orari } = preparaNow(orologio, true);

  await onPartenzaNow(0, 0, 1);
  assert.match(chiamate.conferme[0], /Partenza della batteria 2\/3 — 50 Stile libero\nalle 10:03:07\?/);
  assert.deepEqual(orari(), ['2026-12-21T09:00:00.000Z', '2026-12-21T09:03:07.000Z', '2026-12-21T09:05:07.000Z']);
  assert.equal(STATE.meeting[0].eventi[0].batterie[1].manuale, true);
  assert.equal(STATE.lastEdit.tipo, 'partenza');
  assert.match(STATE.lastEdit.dettaglio, /batteria 2\/3: partita alle 10:03:07 \(prevista 10:02\)$/);
  assert.equal(chiamate.salvataggi, 1);
});

test('Now non cambia nulla se si annulla la conferma o fuori dal giorno della gara', async () => {
  const annullata = preparaNow({ ora: Date.UTC(2026, 11, 21, 9, 3, 7) }, false);
  const prima = annullata.orari();
  await annullata.onPartenzaNow(0, 0, 1);
  assert.equal(annullata.chiamate.conferme.length, 1);
  assert.deepEqual(annullata.orari(), prima);
  assert.equal(annullata.chiamate.salvataggi, 0);

  const altroGiorno = preparaNow({ ora: Date.UTC(2026, 11, 22, 9, 3, 7) }, true);
  await altroGiorno.onPartenzaNow(0, 0, 1);
  assert.match(altroGiorno.chiamate.avvisi[0], /solo il giorno della gara \(21\/12\/2026\)/);
  assert.equal(altroGiorno.chiamate.conferme.length, 0);
  assert.deepEqual(altroGiorno.orari(), prima);
  assert.equal(altroGiorno.chiamate.salvataggi, 0);
});

test('l’ora attuale è l’istante reale, non l’ora di Roma riletta nel fuso del dispositivo', () => {
  const nowRome = vm.runInNewContext(tra('function nowRome(){', 'function fmtDataIt(') + 'nowRome');
  assert.ok(Math.abs(nowRome().getTime() - Date.now()) < 1000);
});

test('dopo blocco e sblocco dell’accesso la sessione torna in ascolto', () => {
  const refs = new Map();
  const db = { ref: percorso => {
    if (!refs.has(percorso)) refs.set(percorso, { ascolti: [], on(_, cb) { this.ascolti.push(cb); },
      off() { this.ascolti = []; }, emetti(val) { this.ascolti.forEach(cb => cb({ val: () => val })); } });
    return refs.get(percorso);
  } };
  const nulla = () => {};
  const ctx = { db, CLIENT_ID: 'c1', MULTI_CLIENT: false, sessionRef: null, SUPPRESS_REMOTE: false, ACCESS_ALLOWED: true,
    STATE: { meta: {}, meeting: [], lastEdit: null }, PISCINE: [], PISCINE_DEFAULT: [], PISCINE_MODIFICATE: true,
    settingsGlobalRef: db.ref('settings_global'), auditLogRef: db.ref('audit_log'),
    maintenanceRef: db.ref('maintenance_monitorati'), monitoratiRef: db.ref('monitorati/c1'),
    normalizzaElencoPiscine: () => null, normalizzaMeeting: nulla, renderPiscineAdmin: nulla, syncSettingsFields: nulla,
    render: nulla, updateLockUI: nulla, attachAuditListener: nulla, attachMaintenanceListener: nulla,
    attachMonitoratiListener: nulla, document: { getElementById: () => null } };
  vm.runInNewContext(tra('function computeSessionRef(){', 'function canEdit(){') +
    tra('let realtimeListenersStarted', 'function syncSettingsFields(){'), ctx);
  const impostazioni = db.ref('settings_global'), sessione = db.ref('session');

  ctx.startRealtimeListeners();
  impostazioni.emetti({});
  sessione.emetti({ meeting: [{ parte: 1 }] });
  assert.equal(ctx.STATE.meeting.length, 1);

  // come mostraAccessoNegato() e poi consentiAccessoPagina()
  ctx.stopRealtimeListeners();
  ctx.STATE.meeting = [];
  ctx.startRealtimeListeners();
  impostazioni.emetti({});
  assert.equal(sessione.ascolti.length, 1);
  sessione.emetti({ meeting: [{ parte: 1 }] });
  assert.equal(ctx.STATE.meeting.length, 1);
});
