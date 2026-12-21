# Deploy

## Download automatico con Google Apps Script

Sono pronti i file `google-apps-script/Code.gs` e
`google-apps-script/appsscript.json`. Non sono pubblicati automaticamente:
la creazione, l'autorizzazione e la distribuzione nell'account Google devono
essere fatte manualmente dal proprietario.

Il servizio riceve il nome del PDF selezionato nell'app, lo recupera da
Federnuoto e restituisce il contenuto all'app senza chiedere agli utenti di
accedere a Google o scegliere un file. Non usa Drive, Gmail, Firebase o
credenziali degli utenti. Il trasferimento dei PDF pubblici passa dai server
Google; il codice non salva copie su Drive e non scrive il PDF nei log.

### Pubblicazione manuale (quando si decide di attivarlo)

1. Aprire https://script.google.com e creare un progetto.
2. Sostituire il contenuto del file `Codice.gs` (o `Code.gs`) con tutto il
   contenuto di `google-apps-script/Code.gs`, poi salvare.
3. In **Impostazioni progetto**, attivare la visualizzazione del manifest
   `appsscript.json`. Tornare nell'editor e sostituirlo con
   `google-apps-script/appsscript.json`. Il solo permesso richiesto dal codice
   e' la connessione a servizi esterni.
4. Selezionare **Distribuisci > Nuova distribuzione > App web**,
   **Esegui come: Me**, **Chi ha accesso: Chiunque**. Autorizzare soltanto
   dopo aver controllato il codice e i permessi, quindi distribuire.
   Gli account amministrati da un'organizzazione potrebbero non consentire
   l'accesso anonimo: non scegliere un'opzione che richiede il login agli utenti.
5. Copiare l'URL della distribuzione che termina con `/exec`, non l'URL
   dell'editor e non quello di prova `/dev`. Aprendolo si deve vedere una
   risposta JSON con `ok: true` e `service: "orari-batterie-fed-pdf"`.
   Questo controllo non scarica alcun PDF e non verifica ancora il permesso
   di collegarsi a Federnuoto.
6. In `public/index.html`, inserire quell'indirizzo nella costante
   `FED_APPS_SCRIPT_URL`, lasciando gli apici. L'indirizzo non e' una password.
   Configurare solo una propria distribuzione fidata: la risposta JSONP e'
   codice JavaScript che viene eseguito dalla pagina.
7. Provare il download di un PDF e poi pubblicare `public/index.html` su
   Firebase Hosting. Il caricamento di una gara nell'app scrive nel database
   reale, anche se la pagina e' aperta in locale.

In caso di successive modifiche allo script, aggiornare la versione della
distribuzione da **Distribuisci > Gestisci distribuzioni**, mantenendo lo
stesso URL `/exec`. Modificare soltanto il codice nell'editor non aggiorna
la versione pubblicata.

Con `FED_APPS_SCRIPT_URL` valorizzato, come nella versione attuale, tutti i
download dei PDF passano da Apps Script, anche con la pagina aperta in locale.
Solo se la costante e' vuota il sito pubblico mostra un errore esplicito di
configurazione e la pagina aperta da `http://127.0.0.1:8765` o
`http://localhost:8765` usa il server Python locale (`/fed-pdf`).
I proxy pubblici precedenti non vengono piu' utilizzati.

### Parametri e controlli

L'app carica l'URL `/exec` tramite JSONP, come previsto dal ContentService
Google: non e' un normale `fetch` del PDF e non richiede CORS a Federnuoto.
Google converte i byte in Base64, l'app verifica la risposta e ricostruisce
un `Blob` passato allo stesso elaboratore del caricamento manuale.

| Parametro | Valore |
| --- | --- |
| `action` | `pdf` |
| `file` | Percorso decodificato, es. `2026/11/1°-eso-TS.pdf` |
| `requestId` | Identificatore casuale di 32 caratteri esadecimali |
| `callback` | `fedPdf_` seguito dallo stesso `requestId` |

Il browser codifica i parametri nell'URL. Lo script non riceve un dominio
arbitrario: costruisce l'indirizzo esclusivamente sotto
`https://federnuotofriuliveneziagiulia.it/wp-content/uploads/`, ammettendo solo
cartelle `AAAA/MM` e nomi `.pdf`. Non segue reindirizzamenti e rifiuta
parametri duplicati, percorsi esterni, callback arbitrarie e file senza firma
`%PDF-`. Il limite applicativo e' 10 MB per PDF; l'app verifica anche nome,
dimensione, codifica e identificatore della risposta.

Il servizio e' pubblico e di sola lettura: chi conosce l'URL puo' richiamarlo
per un PDF Federnuoto ammesso, consumando le quote del proprietario. La
limitazione dei percorsi non e' un'autenticazione e non elimina questo rischio.
Non inserire PIN, token o password nel codice della pagina.

Ogni richiesta PDF valida effettua una chiamata `UrlFetchApp`; non ci sono
tentativi automatici o archiviazione dei file. Il limite viene controllato
dopo il recupero, perche' `UrlFetchApp` consegna il corpo completo.
L'app attende al massimo 90 secondi; un timeout sul telefono non annulla
necessariamente l'esecuzione gia' partita su Google.
Autorizzazioni negate, quote esaurite, errori Federnuoto, risposte non valide
e timeout vengono mostrati come errori, senza simulare un caricamento riuscito.
Per la diagnosi usare **Esecuzioni** nel progetto Apps Script.

Quote Google aggiornabili senza preavviso:
https://developers.google.com/apps-script/guides/services/quotas

### Prove automatiche locali

Con Node.js 22 o successivo, dalla cartella del progetto:

```
node --test tests\fed-pdf.test.cjs
node --test tests\risultati.test.cjs
```

Le prove usano servizi Google e browser simulati: non accedono ad account,
non pubblicano lo script e non scrivono nel database. Una prova completa
su Apps Script e smartphone sara' possibile solo dopo la distribuzione manuale.
`tests\risultati.test.cjs` verifica la lettura dei PDF dei risultati (formati
provinciale, FIN e Propaganda), l'esclusione dei doppioni e le classifiche.

## Prova locale dei PDF Federnuoto

Avvia `python test_server.py` dalla cartella del progetto e apri
`http://127.0.0.1:8765/?dataTest=2026-11-20`. Il server locale serve la
cartella `public`. Con `FED_APPS_SCRIPT_URL` valorizzato, come nella versione
attuale, i PDF vengono scaricati comunque tramite il servizio Google Apps
Script; il percorso `/fed-pdf` del server locale, che li scarica direttamente
dal sito Federnuoto, viene usato solo se la costante è vuota. La data
simulata riguarda solo la ricerca; il caricamento usa comunque il database
Firebase configurato e può sostituire la gara della sessione corrente.
Questo server è solo per la prova locale e non viene pubblicato su Firebase Hosting.

## Opzione A — CI/CD da GitHub (deploy automatico ad ogni push)

1. Crea repo GitHub, push del contenuto di questa cartella (`deploy/`) come root del repo.
   ```
   cd deploy
   git init
   git add .
   git commit -m "init"
   git branch -M main
   git remote add origin <URL_REPO>
   git push -u origin main
   ```

2. Genera un service account per il CI:
   - Firebase Console → ⚙️ Project settings → **Service accounts** → **Generate new private key** → scarica il JSON.
   - Il service account di default ("Firebase Admin SDK") ha già i permessi necessari (Hosting Admin + Realtime Database Admin).

3. Su GitHub: repo → **Settings → Secrets and variables → Actions → New repository secret**
   - Nome: `FIREBASE_SERVICE_ACCOUNT`
   - Valore: incolla il contenuto **completo** del file JSON scaricato al punto 2.

4. Push su `main` → il workflow `.github/workflows/deploy.yml` esegue `firebase deploy --only hosting,database` in automatico. Le Cloud Functions non vengono pubblicate dal workflow. Log su GitHub → tab **Actions**.

Da qui in poi: modifichi `public/index.html` o `database.rules.json`, fai commit+push su `main`, il deploy parte da solo.

## Opzione B — deploy manuale da terminale

```
npm install -g firebase-tools
cd deploy
firebase login
firebase deploy --only hosting,database
```

Al termine, l'URL sarà tipo:
`https://swimstarttime.web.app` (o `.firebaseapp.com`)


## Cosa fa `firebase deploy`
- Pubblica `public/index.html` su Firebase Hosting (URL pubblico, raggiungibile da chiunque).
- Applica `database.rules.json` al Realtime Database esistente (`swimstarttime-default-rtdb`).
- La pulizia programmata del registro è una Cloud Function separata e richiede un deploy esplicito (vedi sotto).

## Sicurezza: frase segreta Amministratore (dalla versione 1.1.6)

Il vecchio PIN è stato eliminato dal codice e dalle regole: non ha più alcun valore.
L'accesso con codice dei tifosi è facoltativo e inizialmente disattivato. Solo chi sblocca
l'Amministratore con la **frase segreta** può gestire i codici e scrivere in `session`,
`settings_global` e `risultati_archivio`.

Come funziona: la frase è salvata solo nel database in `/config/adminPass`, che le regole
rendono illeggibile dal sito. Allo sblocco il browser ottiene in automatico un accesso
anonimo Firebase (invisibile all'utente) e scrive la frase in `/admins/{uid}`. Le regole
accettano quella scrittura solo se la frase coincide e da quel momento consentono le
modifiche a quel browser. "Torna a Utente" cancella la voce.

### Da fare UNA volta, PRIMA di pubblicare la 1.1.6

1. Console Firebase → **Authentication** → **Inizia** (se richiesto) →
   **Metodo di accesso** → attivare **Anonimo** → Salva.
2. Console Firebase → **Realtime Database** → **Dati**: sulla radice premere **+** e creare
   il nodo `config` con figlio `adminPass` = la frase scelta (testo).
   - Almeno 12 caratteri, senza spazi all'inizio o alla fine (es. `Delfino-Blu-Trieste-2026`).
   - Maiuscole e minuscole sono indifferenti: nell'app si può digitare in qualunque modo.
   - Con meno di 12 caratteri l'Amministratore resta bloccato per tutti.
3. Pubblicare insieme `public/index.html` e `database.rules.json` (push su `main` oppure
   `firebase deploy`). Pubblicare solo uno dei due blocca i salvataggi.
4. Facoltativo: cancellare dalla console i vecchi campi `_pin` in `session`,
   `settings_global` e `risultati_archivio`. In ogni caso vengono rimossi dall'app
   al primo salvataggio dell'Amministratore.

Per **revocare tutti gli Amministratori** (es. frase divulgata) basta cambiare
`config/adminPass` dalla console: alla successiva apertura dell'app tutti tornano Utente
e dovranno inserire la nuova frase. La frase non va mai scritta nel codice né su GitHub.

### Limiti noti
- La richiesta del codice resta disattivata finché l'Amministratore non la abilita in
  **Gestione accessi**. Quando è disattivata, il comportamento resta quello precedente.
- Quando viene attivata, le regole del database richiedono un accesso anonimo Firebase e
  un codice valido per leggere i dati applicativi. I dati già visualizzati non possono
  essere richiamati dalla memoria di un dispositivo; la revoca blocca le nuove richieste
  e la pagina copre i contenuti quando rileva la revoca o la scadenza.
- L'identificativo anonimo lega il codice all'account anonimo persistito nel browser, non
  all'hardware. Cancellando i dati del browser o cambiando browser può essere necessario
  sostituire il codice.
- Il numero di telefono e il contatto facoltativo sono conservati nel nodo amministrativo
  `/accessCodes`, leggibile solo dall'Amministratore. Il destinatario e il canale sono
  inseriti manualmente; l'app registra l'avvio della condivisione, non la consegna o lettura.
- Il sito pubblicato non è modificabile dagli utenti: chi altera la pagina nel proprio
  browser non ottiene permessi in più, perché il controllo è nelle regole del database.
- Per un'ulteriore protezione contro script esterni si può attivare **App Check**
  (reCAPTCHA) dalla console; non è necessario per il funzionamento.

### Tornare alla versione precedente
Le copie `index.backup-prima-sicurezza.html`, `database.rules.backup-prima-sicurezza.json`
e `DEPLOY.backup-prima-sicurezza.md` contengono la 1.1.5. Per tornare indietro copiarle
sopra `public/index.html`, `database.rules.json` e `DEPLOY.md` e pubblicare di nuovo
entrambi i file (la 1.1.5 richiede di nuovo le regole con il PIN).

## Codici d'accesso tifosi (versione 1.2.0)

La schermata di accesso e la gestione dei codici vengono pubblicate insieme a
`public/index.html` e `database.rules.json`, ma il blocco è inizialmente disattivato.
Il codice casuale è composto da 20 caratteri e può essere riscattato da un solo UID
anonimo Firebase. Le scadenze sono convalidate dalle regole usando l'orologio del
Realtime Database: una data annuale fissata al momento della generazione oppure una
durata in giorni dall'attivazione. Il canone e la scadenza per evento sono campi futuri
inattivi. Per un codice a durata, la scadenza decorre dal primo riscatto: prima
dell'attivazione non è necessario rinnovarlo.

### Attivazione graduale

1. Verificare in Firebase Authentication che l'accesso **Anonimo** sia attivo; è
   necessario sia agli Amministratori sia ai browser che riscattano i codici.
2. Pubblicare Hosting e regole con il workflow GitHub (o
   `firebase deploy --only hosting,database`). Il flag `/accessControl/enabled` assente
   equivale a `false`, quindi il sito non blocca nessuno.
3. Aprire il sito, sbloccare l'Amministratore con la frase segreta e aprire
   **🔑 Gestione accessi**. Generare i codici, inserire facoltativamente nome/soprannome
   e telefono, e condividerli in privato. Un link contiene il codice nella query
   `?codice=`; la pagina lo rimuove dalla barra degli indirizzi dopo averlo riscattato.
4. Solo dopo aver distribuito i codici, attivare **Richiedi un codice per accedere**.
   Prima di attivarlo, verificare che esista almeno un codice non scaduto.
5. Se una persona cambia browser o dispositivo, usare **Sostituisci**; il vecchio codice
   viene revocato e quello nuovo deve essere condiviso nuovamente.

La schermata coprente mostra il logo `public/header-logo.png`, ma la protezione effettiva
è nelle regole: nascondere la schermata con gli strumenti del browser non concede accesso
ai dati. Le regole proteggono sessioni, impostazioni, monitorati, log e archivio risultati.
Gli utenti autorizzati mantengono le funzionalità esistenti; i permessi di scrittura
amministrativi restano separati.

### Registro e pulizia fine stagione

Nel pannello **Gestione accessi tifosi** i codici sono raccolti in schede compatte. Seleziona una scheda per aprire i dettagli e il registro. Su un codice revocato, **Elimina definitivamente** rimuove il codice, il contatto e tutto il relativo registro dopo conferma. Il codice eliminato non può più essere usato.

Generazione, condivisione avviata, copia, attivazione, tentativo da un altro browser,
rinnovo, revoca e sostituzione sono registrati nel ramo amministrativo del singolo codice.
Il contatto e l'eventuale numero vengono salvati solo quando l'Amministratore li inserisce.
Il registro non prova che WhatsApp/Telegram abbia consegnato o fatto leggere il messaggio.
**Svuota ora il registro attività** elimina eventi e tentativi ma non i codici né gli accessi.

La pulizia automatica alla data di fine stagione usa
`functions/index.js` (`clearAccessActivity`), eseguita ogni giorno alle 03:00 (Europe/Rome). La
funzione elimina eventi e tentativi, non codici, contatti o accessi. L'Amministratore
imposta la data dalla gestione accessi; fino al deploy della funzione, usare la pulizia
manuale.

Per pubblicare la funzione in un secondo momento:

```
firebase deploy --only functions:clearAccessActivity --project swimstarttime
```

Il deploy delle Cloud Functions richiede il piano **Blaze** e un account di fatturazione.
Cloud Scheduler è indicato da Firebase a 0,10 USD/job al mese, con i primi tre job per
account Google senza costo; si applicano le tariffe correnti degli altri servizi e
l'eventuale uso eccedente delle quote gratuite. Questa funzione non viene distribuita
automaticamente da GitHub Actions. Non attivare Blaze né distribuire la funzione senza
aver prima verificato il piano e i costi in Firebase/Google Cloud.

Prima di abilitare i codici sul sito pubblico, le nuove regole devono essere provate con
Firebase Realtime Database Emulator: accesso anonimo senza codice, codice valido,
codice errato, seconda attivazione, scadenza, rinnovo, revoca e accesso amministratore.

## Verifica "non sono un robot" (Cloudflare Turnstile)

Facoltativa e indipendente dai codici. Quando è attiva, chi apre il sito spunta la
casella Turnstile una volta ogni 30 giorni per dispositivo (UID anonimo); solo dopo
vengono mostrati i dati oppure la richiesta del codice. Gli Amministratori sono esenti.
La protezione è nelle regole: senza `/humanChecks/{uid}` recente il database non
restituisce dati. Quel valore lo scrive solo il Worker Cloudflare (`worker/`), dopo aver
verificato con Cloudflare il token Turnstile e con Google l'ID token Firebase.

Costi: Turnstile è gratuito; il Worker rientra nel piano **Workers Free** (100.000
richieste al giorno, una richiesta per verifica). Non serve il piano Blaze.

### Da fare UNA volta, prima di attivarla

1. **Widget Turnstile** — Cloudflare Dashboard → Turnstile → *Add widget*: modalità
   **Managed**, hostname `swimstarttime.web.app` e `swimstarttime.firebaseapp.com`.
   Annotare **Site key** (pubblica) e **Secret key** (riservata).
2. **Account di servizio Firebase** — Console Firebase → Impostazioni progetto → Account
   di servizio → *Genera nuova chiave privata*. Il file JSON è una credenziale completa:
   non va mai caricato su GitHub né condiviso.
3. **Worker** — da terminale nella cartella `worker/` (oppure creando il Worker dalla
   dashboard e incollando `turnstile-worker.js`):

   ```
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put TURNSTILE_SECRET
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT
   ```

   Per `TURNSTILE_SECRET` incollare la Secret key; per `FIREBASE_SERVICE_ACCOUNT`
   l'intero contenuto del file JSON. Le variabili `FIREBASE_PROJECT_ID`,
   `FIREBASE_DATABASE_URL` e `ALLOWED_ORIGINS` sono in `worker/wrangler.toml` (dalla
   dashboard vanno inserite in *Settings → Variables*). Annotare l'indirizzo
   `https://orari-turnstile.<account>.workers.dev`.
4. **Pubblicare** `public/index.html` e `database.rules.json` con il workflow GitHub.
   Finché la verifica non è attivata, il sito si comporta come prima.

### Attivazione

1. Sbloccare l'Amministratore e aprire **🔑 Gestione accessi**.
2. Inserire Site key e indirizzo del Worker, spuntare **Verifica "non sono un robot"**
   e premere **Salva verifica umano/robot**. Il pannello chiede di completare una prova:
   la verifica viene salvata attiva solo se il Worker l'accetta. Se fallisce, il
   messaggio indica cosa controllare (Secret key, account di servizio, hostname).
3. Controllare da una finestra in incognito: deve comparire "Verifica di sicurezza",
   poi il sito (o la richiesta del codice, se i codici sono attivi).

Per disattivarla basta togliere la spunta e salvare: l'effetto è immediato.
In caso di emergenza si può anche impostare `/accessControl/humanCheck/enabled` a
`false` dalla console Firebase. Per revocare l'accesso del Worker, eliminare la chiave
dell'account di servizio dalla console Google Cloud.

## Accesso con QR code (bacheca)

Facoltativo e indipendente dai codici manuali. L'Amministratore attiva in
**🔑 Gestione accessi → Accesso con QR code** un QR da stampare o condividere in PDF: chi lo
inquadra con la fotocamera entra per le ore impostate (campo valido solo per i QR), senza
digitare nulla. Il QR contiene il link `https://swimstarttime.web.app/?qr=<segreto>`, **non**
un codice. Alla scansione il Worker (`POST /qr`) verifica l'ID token Firebase, confronta il
segreto con quello attuale (`/accessQr`), applica la verifica "non sono un robot" se attiva e
crea per quel browser un codice a tempo in `/accessCodes` con `source: "qr"` ed etichetta
**Via QR**; chi ha già un accesso valido non ne riceve un secondo.

Prerequisiti: Worker Cloudflare configurato (stessa sezione di Turnstile) e **indirizzo del
Worker salvato** nel pannello (anche con la verifica robot spenta).

### Aggiornamento una tantum (rispetto alla versione senza QR)

1. **Worker**: Cloudflare → Workers & Pages → `orari-turnstile` → *Edit code*, sostituire
   il contenuto con `worker/turnstile-worker.js` → *Deploy*. Variabili e Secret restano.
2. Solo **dopo**, pubblicare `public/index.html` e `database.rules.json` con il workflow
   GitHub. Se il Worker gestisce già i QR, per aggiungere il lettore sulla pagina di accesso
   bastano questi due file. Gli utenti autenticati da Firebase (anche in forma anonima)
   possono leggere solo `/accessQr/enabled`, non il token né il resto delle impostazioni.
3. Nel pannello attivare **Accesso con QR code**, scegliere le ore e premere **Salva durata**.

### Uso

- **Scansiona QR code**: quando il QR è attivo, nella pagina di accesso sotto **Entra**
  l'utente può aprire la fotocamera e inquadrare il QR senza cambiare pagina. Serve HTTPS
  e il consenso del browser. La lettura avviene sul dispositivo, con `BarcodeDetector` o,
  se non disponibile, con jsQR 1.4.0 caricato da jsDelivr. I fotogrammi non vengono inviati
  al server. **Annulla** riporta al codice manuale. Resta possibile aprire il link del QR
  dalla fotocamera del telefono.
- **Stampa / Condividi PDF / Scarica PDF**: il PDF (A4) ha titolo, QR, durata dell'accesso e
  data del QR; su telefono "Condividi PDF" apre il foglio di condivisione (WhatsApp, e-mail…),
  altrimenti il file viene scaricato.
- **Immagine per la piscina**: il pannello mostra l'indirizzo `…workers.dev/qr.svg`. È
  un'immagine pubblica che mostra sempre il QR attuale (cache circa 30 secondi): la piscina la
  inserisce una sola volta e non serve ripubblicare dopo una sostituzione. Con il QR
  disattivato mostra "Accesso via QR non attivo".
- **Sostituisci QR**: genera un nuovo segreto; il vecchio QR smette subito di funzionare. Gli
  accessi già emessi restano validi fino alla scadenza.
- **Disattivare** (spunta): nessuna nuova scansione dà accesso; chi è già dentro resta.
- **Revoca accessi QR già emessi**: blocca subito chi è entrato. Se il QR è ancora attivo,
  potrà rientrare scansionando di nuovo: per bloccare davvero disattiva o sostituisci il QR.
- **Elimina QR scaduti o revocati**: ripulisce l'elenco (ogni scansione crea un record).
  L'elenco ha un filtro Tutti / Solo manuali / Solo via QR.

### Limiti noti

Un QR si può fotografare e inoltrare, e se pubblicato su un sito non prova la presenza fisica
in piscina: serve a rendere comodo l'ingresso, non a garantirlo. Con la verifica "non sono un
robot" attiva, chi vuole ottenere molti accessi deve superare Turnstile per ogni browser.
Se il QR circola troppo, usare **Sostituisci QR**.

## Aggiornare l'app in futuro
Basta modificare `public/index.html` e rilanciare `firebase deploy` (o solo `firebase deploy --only hosting` se non tocchi le regole DB).

## Struttura dati Realtime Database

```
/config                        # NON leggibile dal sito; si modifica solo dalla console Firebase
  adminPass                    # frase segreta Amministratore (>= 12 caratteri)

/admins/{uid}                  # Amministratori sbloccati (accesso anonimo): la frase in minuscolo

/accessControl
  enabled (bool, predefinito assente/false), nextNumber, activityCleanupAt, activityLastClearedAt
  /humanCheck: enabled (bool), siteKey, workerUrl   # verifica Turnstile, impostata dal pannello
  /donation: enabled (bool, assente = true), url    # pulsante donazione PayPal.Me, impostato dal pannello

/humanChecks/{uid}             # ora (ms) dell'ultima verifica Turnstile; scritto solo dal Worker

/accessQr                      # configurazione riservata all'Amministratore
  enabled (bool)               # solo questo campo è leggibile anche dagli utenti autenticati
  hours (1-720), token (segreto del QR), siteUrl, rotatedAt

/accessCodes/{code}            # leggibile e gestibile solo dall'Amministratore
  label, contactName, phone facoltativo, createdAt, source ("qr" se creato dal QR; assente per i codici manuali)
  /public: status, expiryMode ("annual", "duration" o "hours" per i QR), expiresAt, annualDate, durationDays, durationHours
  /claim: uid, activatedAt, expiresAt  # scritto una volta dal browser che riscatta il codice
  /events/{id}: type, at, code, recipient, channel, dettagli
  /attempts/{uid}: type, at             # un tentativo registrato per UID/codice
  canone: { enabled:false, expiresAt:0 } # predisposto, inattivo
  eventoScadenza: { enabled:false, rule:"" } # predisposto, inattivo

/accessUsers/{uid}             # accesso associato all'UID anonimo del browser
  code, activatedAt, expiresAt

/session
  /meta
    fileName, uploadedAt, corsie, staccoBatteria, staccoSpecialita, piscina, luogoPdf
  /meeting
    [ { parte, data, oraInizioOriginale, eventi: [ { specialita, batterie: [ { numero, totale, orario (ISO), manuale (bool), atleti: [...] } ] } ] } ]
  /lastEdit
    { tipo, dettaglio, timestamp, operatore }

/monitorati
  { "NOME_COGNOME": "Nome Cognome", ... }

/settings_global
  multiClient (bool), piscine: [ { nome: "Città - Piscina", corsie }, ... ]
  # Quando l'Amministratore salva le piscine, le gare già caricate (in /session e /sessions)
  # che usano una piscina con corsie modificate vengono ricalcolate automaticamente.

/risultati_archivio            # archivio risultati condiviso (Record personali e Classifiche)
  /gare/{gk}                   # gk = "g" + hash del percorso del PDF
    file, url, titolo, titoloPdf, testo, luogo, data (AAAA-MM-GG), vasca, n, duplicati,
    senzaTempo, eventi, importatoIl (ISO), operatore
    identita: [ { nome, anno, societa, atletaId } ]   # associazioni confermate, anche se il risultato era già presente
  /perf/{gk}                   # una riga per risultato:
    "nome|anno|societa|distanza|stile|categoria|sesso|vasca|centesimi|data|atletaIdCodificato\n..."
  # Il campo finale, opzionale, usa encodeURIComponent solo per identità associate esplicitamente.
  # Le righe senza associazioni restano a 10 campi, compatibili con il formato precedente.
  # Identità predefinita: nome normalizzato + anno + società normalizzata.
  # Scrittura solo dall'Amministratore (frase segreta, come /session). Un risultato già presente
  # (stessa data, specialità, sesso, identità atleta, vasca e tempo) non viene scritto di nuovo.
  # Nelle gare miste ("M/F") il sesso resta "X" nell'archivio: Classifiche lo ricava dagli
  # altri risultati della stessa identità, mai da un omonimo di un'altra società. I tempi impossibili (righe del PDF
  # malformate, più veloci di 0,38 s/m) vengono scartati. I risultati sono salvati come righe compatte.
  # La "Pulizia totale" non tocca questo archivio.
```

Non serve creare nulla a mano: la prima volta che qualcuno carica un PDF, l'app scrive automaticamente questa struttura.

**Omonimi e conferma prima del salvataggio:** quando un nome e anno già noti compaiono
con una società diversa, oppure manca la società, l'importazione si ferma su
«Verifica identità atleta». Nessuna scelta è preselezionata. L'Amministratore può
mantenere una scheda distinta, associare esplicitamente i risultati a una scheda
esistente (per esempio dopo un cambio società), oppure annullare. Tutti i casi
del PDF devono essere risolti prima di qualsiasi scrittura di quel PDF.
Annullare o chiudere la richiesta interrompe il caricamento: i PDF precedenti
restano salvati, quello in corso e i successivi no. Le associazioni confermate
sono condivise e riutilizzate nelle importazioni successive; la società mancante
richiede comunque conferma, perché non basta nome e anno per riconoscere un atleta.
Record, ricerca e Classifiche usano la stessa identità.

Le righe di un vecchio archivio senza identità esplicita vengono distinte per società
alla lettura, senza riscrivere il database. Eventuali prestazioni già scartate dalla
vecchia deduplicazione non sono recuperabili dai dati salvati: occorre reimportare
i PDF interessati.

Per l'archivio dei risultati vanno pubblicate anche le regole del database
(`firebase deploy`, oppure `firebase deploy --only database`): finché la regola
`risultati_archivio` non è pubblicata, l'importazione dei risultati viene rifiutata.
