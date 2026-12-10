# GRIDBOT CONSOLE

GRIDBOT CONSOLE ist eine lokale Weboberfläche für die Entwicklung und Steuerung einer Grid-Bot-Mechanik. Die Anwendung kombiniert Bot-Konfiguration, Chartansicht, Guthabenanzeige, Grid-Menü, Orderplan und Debug-Ansicht in einer kompakten Arbeitskonsole.

Die Mechanik ist in getrennte Bausteine aufgeteilt. Dadurch können Grid-Erstellung, Orderüberwachung und Schutzregeln einzeln geprüft und weiterentwickelt werden.

## Vorschau

### Overlay

![GRIDBOT CONSOLE Overlay](Bilder/bild_1_Overlay.PNG)

### Overlay mit geöffnetem Grid-Menü

![GRIDBOT CONSOLE mit geöffnetem Grid-Menü](Bilder/bild_2_Grid_Menu.PNG)

## Funktionen

- Lokale Weboberfläche mit React und Vite
- Lokaler API-Server für Bot-Daten und Phemex-Abfragen
- Speicherung der Bot-Parameter in `data/store.json`
- Phemex-Konfiguration über `.env`
- Chartansicht mit mehreren Intervallen
- Grid-Erstellung als separater Funktionsbaustein
- Orderüberwachung als separater Funktionsbaustein
- Schutz gegen Doppelorders
- Mindestabstand-Regel für Orderplatzierungen
- Start-Asset-Option für vorhandenes Asset-Guthaben
- Deutsch-/Englisch-Umschaltung der Oberfläche

## Projektstruktur

```text
.
├── Bilder/
│   ├── bild_1_Overlay.PNG
│   └── bild_2_Grid_Menu.PNG
├── Grid-Bot-Bausteine/
├── data/
│   └── store.json
├── scripts/
│   └── dev.mjs
├── server/
│   ├── phemexCreateGrid.mjs
│   └── phemexMonitor.mjs
├── src/
│   ├── App.tsx
│   ├── App.css
│   └── MarketChart.tsx
├── server.mjs
├── start-gridbot-menu.bat
└── README.md
```

## Lokaler Start

```bash
npm install
npm run dev
```

Weboberfläche:

```text
http://127.0.0.1:5173
```

API-Server:

```text
http://127.0.0.1:5174
```

### Demo und Live-Freigabe

Die Console startet nach jedem Serverneustart im **Demo-Modus**. Jeder Bot besitzt im Grid-Mechanik-Menü eine eigene Auswahl **Demo / Live**. Bots können unabhängig voneinander in unterschiedlichen Modi laufen. **Live** verlangt eine ausdrückliche Bestätigung; anschließend muss der gewünschte Bot mit **Start** gestartet oder ein Grid mit **Erstellen** angelegt werden. Ein Moduswechsel startet keinen Handel automatisch. Veraltete Anfragen und echte Orderänderungen ohne aktuelle Live-Freigabe werden im Server blockiert.

Demo verwendet aktuelle Kurse und kopiert beim ersten Durchlauf das verfügbare Guthaben als simuliertes Startguthaben. Die simulierten Orders, Ausführungen und Guthaben bleiben je Bot im Arbeitsspeicher, getrennt von echten Orders und deren Journalen. **Demo zurücksetzen**, ein Moduswechsel oder ein Serverneustart verwirft die Simulation. Die Guthabenanzeige oben zeigt weiterhin das echte Konto; simuliertes Guthaben steht separat im Grid-Menü. Der Chart ist mit **DEMO** gekennzeichnet und zeigt in diesem Modus nur simulierte Orders.

Die Simulation wertet die bei einem Durchlauf abgefragten Kurse aus und führt zum Limitpreis aus. Sie berücksichtigt keine zwischenzeitlichen Kursschwankungen, Gebühren, Slippage oder Teilausführungen. Bereits offene echte Börsenorders bleiben auch in Demo aktiv. Bereits an die Börse übermittelte Aktionen können nach dem Umschalten noch abgeschlossen werden.

### Grid-Bereich und Zurücksetzen

Im Chart lässt sich der Grid-Bereich per Rechtsklick festlegen: **Als Grid unten setzen** beziehungsweise **Als Grid oben setzen** übernehmen den Preis ins Grid-Menü. Die Grenzen sind beschriftet und blau beziehungsweise violett markiert. Diese Auswahl ist bei gestopptem Bot verfügbar und erstellt keine Orders; Anzahl und Asset-Menge werden weiterhin im Grid-Menü eingestellt.

**Zustand zurücksetzen** im Grid-Menü verwirft nach Bestätigung die internen Sperren und alten Kauf-/Verkaufszuordnungen des gestoppten Bots, auch für noch unverkaufte Käufe. Anschließend enthält der Bot nur noch die aktuell von der Börse gemeldeten offenen Orders. Sind keine offen, ist seine Orderliste leer. Offene Börsenorders und Guthaben bleiben unverändert. Ungeklärte Orderübermittlungen oder noch laufende Größenanpassungen verhindern das Zurücksetzen, bis diese Vorgänge geklärt sind.

### Windows-Startfenster

`Gridbot Console.exe` im Projektordner öffnet ein kleines Startfenster:

- **Starten** startet die lokalen Server ohne Terminalfenster und öffnet die Browseroberfläche.
- **Öffnen** zeigt die bereits laufende Console im Browser.
- **Beenden** stoppt nach Bestätigung die Console kontrolliert. Offene Börsenorders bleiben bestehen.

Die EXE benötigt weiterhin Node.js und die mit `npm install` installierten Projektabhängigkeiten. Sie muss zusammen mit der beim Build erzeugten `Gridbot Console.exe.config` im Projektordner bleiben. Der Starter verwendet .NET Framework 4.8 und eine monitorbezogene DPI-Skalierung für scharfe Schrift und ein skalierbares Logo. Belegte Ports werden nicht übernommen; nur ein Server mit passender Projektkennung kann beendet werden. Startmeldungen stehen in `gridbot-launcher.log`.

Die EXE wird lokal aus dem enthaltenen Quelltext gebaut:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-launcher.ps1
```

Alternativ bleibt der bisherige Start über die BAT-Datei verfügbar:

```text
start-gridbot-menu.bat
```

## Beenden

Das X rechts neben „Globales Setup“ öffnet die Sicherheitsabfrage zum Beenden der Gridbot Console. „Nein“ schließt die Abfrage. „Ja“ wartet auf laufende Prüfungen und beendet das Backend sowie den über die BAT-Datei gestarteten Webserver. Offene Börsenorders bleiben bestehen. Der Browser zeigt anschließend „Beendet / Stopped“.

## Build

```bash
npm run build
```

## Konfiguration

Die Phemex-Zugangsdaten werden lokal über eine `.env` Datei bereitgestellt.

```text
PHEMEX_API_KEY=
PHEMEX_API_SECRET=
PHEMEX_PASSPHRASE=
```

## Bausteine

- Bot-Start und Initialisierung
- Datenabfrage für Preis und Guthaben
- Grid-Level-Berechnung
- Grid-Erstellung
- Orderprüfung
- Buy-Abholung und Sperre
- Sell-Folgeorder
- Sell-Abholung und Freigabe
- Doppelorder-Blockierung
- Testplan
