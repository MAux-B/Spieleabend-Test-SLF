# Stadt Land Fluss

Live-Partyspiel für mehrere Handys. Freunde treten per QR-Code bei – ohne Account, ohne App.

## Variante 0: Ohne Server – nur ein Link (empfohlen)

Der Ordner `docs/` ist eine fertige Webseite. Das Handy des Hosts betreibt den Raum,
die Mitspieler verbinden sich direkt mit ihm (Peer-to-Peer über PeerJS).

1. Repository auf **Public** stellen (GitHub Pages ist für private Repos kostenpflichtig).
2. **Settings → Pages → Branch: `main`, Ordner: `/docs` → Save**.
3. Nach 1–2 Minuten läuft das Spiel unter `https://<benutzername>.github.io/<repo>/`.

Wichtig: Der Host lässt die Seite während des Spiels offen und den Bildschirm an.

## Variante 1: Auf deinem Laptop im WLAN (für den Spieleabend zu Hause)

Voraussetzung: [Node.js](https://nodejs.org) ab Version 18.

```bash
npm install
npm start
```

Öffne dann **http://localhost:3000** im Browser und erstelle einen Raum.
Der QR-Code zeigt automatisch auf die WLAN-Adresse deines Laptops (z. B. `http://192.168.0.23:3000`).
Alle Handys müssen im selben WLAN sein.

Tipp: Fragt dein Laptop, ob Node Verbindungen annehmen darf (Firewall), sag **Ja / Zulassen**.

## Variante 2: Im Internet (Freunde können von überall mitspielen)

Kostenlos über [Render](https://render.com):

1. Diesen Ordner in ein GitHub-Repository hochladen.
2. Auf render.com anmelden → **New → Blueprint** → das Repository auswählen.
   Die Datei `render.yaml` sorgt für alle Einstellungen.
3. Nach ein paar Minuten bekommst du eine Adresse wie `https://stadt-land-fluss-xyz.onrender.com`.

Hinweis: Der kostenlose Render-Plan schläft nach 15 Minuten ohne Besucher ein.
Der erste Aufruf dauert dann etwa eine Minute – einfach kurz vor dem Spiel die Seite öffnen.

Optional: Mit der Umgebungsvariable `PUBLIC_URL` legst du fest, welche Adresse im QR-Code steht.

## Spielregeln

- Jede Runde: zufälliger Buchstabe + zufällige Kategorien aus den gewählten Paketen.
- Wer zuerst fertig ist, drückt **Stopp** – alle anderen haben noch 10 Sekunden.
- Danach stimmen alle ab: Eine Antwort zählt nicht, wenn mehr als die Hälfte der anderen dagegen ist.
- Punkte: 20 = nur du hast etwas in der Kategorie · 10 = eigene Antwort · 5 = jemand hat dasselbe · 0 = leer, falscher Buchstabe oder abgelehnt.
- Verlässt der Host das Spiel, wird automatisch jemand anderes Host.

## Dateien

- `server.js` – Spielserver (Node.js + WebSocket, Spiellogik und Punkte)
- `public/index.html`, `public/app.js` – die Spielseite
- `public/qrcode.js` – QR-Code-Generator (MIT-Lizenz, Kazuhiko Arase)
- `docs/` – Version ohne Server (Spiellogik in `engine.js`, Verbindung über `peerjs.min.js`, MIT-Lizenz)

## Oman Reiseplaner

Eigenständige Seite unter `docs/oman/index.html`, unabhängig vom Spiel. Einfach im Browser öffnen
oder über GitHub Pages unter `https://<benutzername>.github.io/<repo>/oman/` aufrufen.

Unter `docs/oman/karte/` (aufrufbar unter `/oman/karte/`) liegt eine Karte mit Tankstellen, Supermärkten
und McDonald's. `daten.js` enthält einen Auszug aus Overture Maps (u. a. OpenStreetMap), Stand 16.12.2026.
