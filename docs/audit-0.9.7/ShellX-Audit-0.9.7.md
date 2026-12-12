# ShellX 0.9.7 · Technisches Audit

12. Dezember 2026 · Windows x64 · Stand `main` und `v0.9.7` bei `15739da80bc4243aa263aafbb5c21feae99b4d3c`

**Empfehlung** — Zuerst die Zuordnung von Zugangsdaten und Empfängern korrigieren. Danach die Speicher- und Sitzungsabläufe absichern und den gemessenen Aufwand beim Tabwechsel beseitigen. Für einen Austausch von Tauri, Rust oder xterm.js ergibt sich aus diesen Prüfungen kein Anlass.

**Umfang** — 29 Implementierungs-, Skript- und Testdateien mit 7.504 Zeilen in JS, MJS, CJS, Rust, HTML, CSS und PowerShell. Dazu kommen Tauri-Konfiguration, Berechtigungen, Build-Einstieg, NSIS-Hooks, Paket- und Versionsangaben, Projektvorgaben und Dokumentation. Eigener Anwendungscode stand im Mittelpunkt. Externe Bibliotheken, Lizenztexte und Binärdateien wurden nicht Zeile für Zeile geprüft.

16 Befunde insgesamt, davon 8 mit Priorität P1 vor der nächsten Veröffentlichung und 8 mit P2 für die anschließende Überarbeitung. Keine weiteren Befunde der Kategorien P0 oder P3. Die Bewertung bezieht sich auf Auswirkungen im Betrieb. Sie ist keine formelle Sicherheitszertifizierung. Die Kennzeichnung „nachgestellt“ steht für einen beobachteten Ablauf mit Testdaten. „Codeprüfung“ beschreibt einen nachvollziehbaren Pfad, dessen Auswirkung ich nicht am echten Gerät ausgelöst habe.

## P1 · Eingaben, Daten und Bedienung

### 1 · Profilpasswort gelangt in die nächste Schnellverbindung

**Nachgestellt** · `src/renderer.js:919–948, 1741–1808, 2054–2068` · Aufwand mittel

Ein SSH-Profil für Host A setzte Benutzername und Testpasswort im gemeinsamen Formular. Nach einer simulierten Ablehnung enthielt der Verbindungsauftrag für Host B dieselben Werte. Die Felder werden erst nach erfolgreichem Verbindungsaufbau geleert. Der Test hat den Auftrag vor dem Netzwerk abgefangen. Ein tatsächlicher Versand an ein fremdes Gerät wurde nicht beobachtet. Die SSH-Hostprüfung bleibt aktiv.

**Korrektur und Nachtest** — Profildaten unmittelbar für genau einen Verbindungsauftrag auflösen. Das gemeinsame Formular darf dabei keine Profilgeheimnisse übernehmen. Fehler, Abbruch, Tab-Schließen und Wechsel zwischen Passwort und Schlüssel testen. B darf jeweils nur ausdrücklich für B gewählte Daten erhalten. Beim erneuten Verbinden und Duplizieren gespeicherte Anmeldedaten erneut auflösen, damit nach einer Änderung keine veralteten Werte aus `session.connectionRequest` verwendet werden.

### 2 · „No saved login“ wird beim Laden überschrieben

**Nachgestellt** · `src/renderer.js:405–416, 474–476, 1746–1766, 2295–2305` · Aufwand klein

Mit vorhandenem Standardkonto und ausdrücklich leer gespeicherter Auswahl war nach dem Neuladen wieder das Standardkonto ausgewählt. Der nächste simulierte SSH-Auftrag enthielt das Testpasswort. Beim Einlesen wird zwischen fehlender und leerer Auswahl unterschieden. Beim Aufbau der Liste wird dieser Unterschied aufgehoben. Dieselbe Auswahl dient auch Telnet.

**Korrektur und Nachtest** — Eine bewusste Abwahl beim erneuten Rendern beibehalten. Erststart, leere Auswahl, gelöschtes Konto, Import und Neustart separat testen. Bei leerer Auswahl darf keine Passwortabfrage für ein gespeichertes Konto stattfinden.

### 3 · Strg+C bestätigt die bisherige SSH-Eingabe

**Nachgestellt** · `src/renderer.js:1705–1737`, `src-tauri/src/ssh.rs:63–99, 155–167, 270–275` · Aufwand klein bis mittel

Nach drei Zeichen in der verdeckten Terminalabfrage zeigte die Oberfläche ^C und übergab eine Antwort mit Länge drei an `respondAuth`. Die Rust-Seite behandelt eine Antwort mit passender Kennung und Feldanzahl als reguläre Eingabe. Betroffen ist die Abfrage direkt im Terminal. Das separate MFA-Formular verwendet einen anderen Ablauf.

**Korrektur und Nachtest** — Abbruch und Antwort als unterschiedliche Vorgänge behandeln. Eingabepuffer verwerfen und den Verbindungsversuch sauber beenden. Im lokalen SSH-Test muss die Zahl der Anmeldeversuche bei Abbruch des Passwortdialogs unverändert bleiben. Auch leere und mehrteilige Eingaben prüfen.

### 4 · Empfänger und tatsächliches Ziel eines Befehls sind nicht immer eindeutig

**Nachgestellt und im Code geprüft** · `src/index.html:137–139`, `src/renderer.js:1056–1064, 1379–1429, 1595–1597, 1685–1692` · Aufwand mittel

Zwei SSH-Sitzungen unter demselben Namen auf Port 22 und 23 erscheinen in der Empfängerliste identisch. Die Reihenfolge der Tabs kann separat geändert werden. Der Command Manager nennt dauerhaft das aktive Terminal als Ziel. Bei aktivem „Send to All“ gehen Befehle aus einem entfernten Tab an die ausgewählten Sitzungen. Bei aktivem PowerShell-Tab führt derselbe Klick den Befehl dagegen lokal aus, während die Anzeige weiterhin entfernte Ziele markieren kann. PowerShell wird selbst nicht in die Broadcast-Gruppe aufgenommen.

**Korrektur und Nachtest** — Immer das tatsächliche Ziel direkt am Befehl zeigen. Bei Namensgleichheit mindestens Host, Port und eine stabile Sitzungsnummer ergänzen. Lokale Ausführung während einer aktiven Gruppenübertragung explizit kenntlich machen. Tests mit umsortierten Tabs, unmarkiertem aktivem Tab, PowerShell und zwei gleichnamigen Profilen.

[Beleg in Dark](targets.png) · [Beleg in Light](light.png)

### 5 · Einzelnes ungültiges Profil blockiert die Sicherung der Bibliothek

**Nachgestellt** · `src/renderer.js:2370–2407, 2447–2452`, `src/backup-data.mjs:51–74, 101–103, 121–123`, `src/backup-ui.js:93–100, 189–200` · Aufwand klein bis mittel

Der Profileditor speicherte „bad host“. Beim Export erschien „Invalid ShellX backup: invalid host.“ Der Fehler benennt den betroffenen Eintrag nicht. Auch die Importvorschau erzeugt einen validierten Schnappschuss der aktuellen Bibliothek. Ein ungültiger Altbestand kann deshalb die Wiederherstellung behindern.

**Korrektur und Nachtest** — Eine gemeinsame Eingabeprüfung vor dem Speichern verwenden, einschließlich der Hostlänge und Leerzeichen. Bereits vorhandene Fehler mit Profilname und Korrekturmöglichkeit anzeigen. Einen Rettungsexport ohne stilles Verwerfen von Datensätzen vorsehen. Beide Backup-Formate und eine Wiederherstellung bei fehlerhaftem Altbestand testen.

### 6 · Backup-Änderungen an Verbindungszielen werden vor dem Import nicht sichtbar

**Modultest und Codeprüfung** · `src/backup-data.mjs:121–140`, `src/backup-ui.js:91–141`, `src-tauri/src/backup.rs:308–347`, `src/renderer.js:919–943` · Aufwand mittel

Beim Abgleich gleicher IDs bleibt Host A standardmäßig erhalten. Mit „Update existing entries“ wurde er im Modultest durch B ersetzt. Die Vorschau zeigt Mengen und Überschneidungen. Ein JSON-Backup lässt vorhandene Passwörter wie dokumentiert bestehen. So unterstützt die gleiche Profil-ID anschließend ein anderes Ziel mit dem alten Passwort. Der Import selbst öffnet keine Verbindung.

**Korrektur und Nachtest** — Änderungen an Host, Port, Protokoll und Login-Zuordnung vor dem Import gesondert ausweisen. Bei einem Zielwechsel die Wiederverwendung des bestehenden Passworts bewusst bestätigen lassen. Die normale Wiederherstellung desselben Geräts weiter unterstützen.

### 7 · Dialoge verlieren Tastaturfokus und verdecken Fehler

**Nachgestellt** · `src/index.html:105–106, 147–148, 273–294, 325`, `src/renderer.js:114–120, 2099–2129, 2308–2324`, `src/styles.css:326–328, 346` · Aufwand mittel

Bei offenen Verbindungsoptionen erreichte Tab nach „Done“ den Einstellungen-Knopf im Hintergrund. Im Profileditor verließ der Fokus nach „Save“ den Dialog. In „Saved Logins“ wurde der Validierungsfehler beim leeren Formular hinter zwei abgedunkelten Ebenen angezeigt. Dieser Hinweis ist kaum lesbar.

**Korrektur und Nachtest** — Für Profile, Befehle und Optionen dieselbe modale Dialogtechnik wie in den Einstellungen verwenden. Fehlermeldungen im aktiven Dialog neben dem betroffenen Feld platzieren. Tab, Umschalt+Tab, Escape und die Rückkehr zum Auslöser prüfen. [W3C-Leitfaden für modale Dialoge](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) · [Bild der verdeckten Meldung](toast.png)

### 8 · Dark Theme unterschreitet den Mindestkontrast zweier Platzhalter

**Gemessen** · `src/styles.css:61–63, 140` · Aufwand klein

Für „IP address or DNS name“ und „Find a profile“ meldete der gerenderte Test jeweils rund 4,0∶1. Für diesen normalen Text gelten 4,5∶1. In der geprüften hellen Ansicht meldete der Detektor keine entsprechenden Treffer. [WCAG 2.2, Kriterium 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

**Korrektur und Nachtest** — Die Platzhalterfarbe je Theme explizit festlegen und beide Eingabefelder im leeren Zustand erneut messen. Den blinkenden xterm-Cursor hat der Detektor als Dekoration eingestuft. Er hat hier eine Eingabefunktion. Auch das Symbol im leeren Arbeitsbereich werte ich nicht als Funktionsfehler.

## P2 · Stabilität, Geschwindigkeit und Auslieferung

### 9 · Tabwechsel baut die gesamte Profilliste neu auf

**Gemessen** · `src/renderer.js:271–321, 756–824, 1491–1514` · Aufwand klein bis mittel

Die aktive Markierung wird bereits aktualisiert, danach ersetzt `renderProfiles()` alle Zeilen einschließlich der Ereignisbehandlung. Fünf Wechsel zwischen zwei simulierten Tabs bei 500 flachen Testprofilen ergaben in WebView2 bei 900 × 600 folgende Stichprobe.

| Seitenleiste | Neu eingefügte Zeilen | Einzelwerte in ms | Median |
|---|---:|---|---:|
| Sichtbar | 2.500 | 117, 98, 86, 77, 70 | 86 ms |
| Geschlossen | 2.500 | 13, 9, 11, 9, 9 | 9 ms |

Gemessen wurde vom programmatischen Tab-Klick bis zur anschließenden Layoutabfrage. Ein MutationObserver zählte die eingefügten Zeilen. Die beiden Läufe sind lokale Stichproben mit getrennten App-Starts. Die Zeiten umfassen weitere Arbeit am Tab und sind keine Messung der gesamten Bildausgabe.

**Korrektur und Nachtest** — Bei reiner Auswahl die bisherige und neue Markierung aktualisieren. Die Liste nur bei geänderten Daten, Suchbegriff, Sortierung oder Ordnerzustand aufbauen. Ziel sind null neu eingefügte Profilzeilen beim reinen Tabwechsel. Suchzustand, Fokus und Scrollposition erhalten. Erst danach über Virtualisierung entscheiden.

### 10 · „Close All“ lässt „Send to All“ eingeschaltet

**Nachgestellt** · `src/renderer.js:1426–1429, 1523–1553, 2160–2186` · Aufwand klein

Nach Schließen aller Tabs und Öffnen einer neuen Sitzung blieb die Gruppenübertragung mit null Zielen aktiv. Die normale Eingabe im neuen entfernten Tab geht dann an die leere Auswahl und erzeugt einen Hinweis. Das ist von einer kurzen Trennung mit anschließendem Reconnect zu unterscheiden.

**Korrektur und Nachtest** — Beim Entfernen der letzten Sitzung den Modus zurücksetzen. Beim Wiederverbinden existierender Tabs die Auswahl weiterhin erhalten. [Beleg](newsession.png)

### 11 · Split View und Layout-Anzeige können auseinanderlaufen

**Nachgestellt** · `src/renderer.js:1195–1223, 1328–1347`, `src/styles.css:302–308, 356–381` · Aufwand mittel

Bei acht offenen Sitzungen und Zweierlayout reduzierte der Wechsel auf einen nicht zugeordneten Tab die Ansicht auf ein Terminal. Der Schalter meldete weiterhin „Layout: 2 sessions“. In der Achteransicht bei 900 × 600 mit offener Seitenleiste und Gruppenübertragung blieben je Terminal 14 × 9 Zeichen. Die Sitzungswähler hatten 71 Pixel für 127 Pixel Inhalt.

**Korrektur und Nachtest** — Entweder den aktiven Platz durch den gewählten Tab ersetzen oder den temporären Einzelmodus sichtbar ausweisen. In engen Fenstern das Ziel kompakt kennzeichnen und den vollständigen Namen zugänglich halten. Alle Layouts mit überzähligen Tabs prüfen. [Achteransicht](eightlight.png)

### 12 · Eine offene Anmeldung blockiert weitere Verbindungsversuche

**Nachgestellt und im Code geprüft** · `src/renderer.js:745–754, 919–949, 1741–1808, 2215`, `src-tauri/src/ssh.rs:107–155, 279–302` · Aufwand mittel bis hoch

Ein zweiter Klick auf das weiterhin aktive „Connect“ erzeugte während eines ausstehenden Verbindungsauftrags keinen weiteren Versuch. Die globale Sperre umfasst auch das Warten auf Benutzereingaben. Ein Ordner wird sequenziell abgearbeitet. Abfragen von Zugangsdaten und Änderungen am gemeinsamen Formular können bereits vor der Sperre stattfinden.

**Korrektur und Nachtest** — Verbindungszustand und Abbruch pro Sitzung führen. Solange eine Operation bewusst serialisiert wird, den Grund anzeigen. Einen wartenden SSH-Login neben einer zweiten Verbindung, Ordnerstart, Abbruch und „Close All“ prüfen.

### 13 · Fehler beim Löschen und Speichern von Zugangsdaten bleiben teilweise unsichtbar

**Codeprüfung** · `src/renderer.js:459–468, 610–614, 2319–2337, 2385–2406`, `src/backup-storage.mjs:15–32`, `src-tauri/src/backup.rs:308–347` · Aufwand mittel

Beim Löschen werden Metadaten zuerst entfernt. Fehler des Windows-Speichers werden verworfen. Umgekehrt kann beim Speichern eine Passwortänderung erfolgreich sein und das anschließende Schreiben der Metadaten scheitern. Die vorhandenen Rücksetzmechanismen des Imports gelten für diese normalen Editor-Aktionen nicht.

**Korrektur und Nachtest** — Fehlschläge sichtbar und wiederholbar machen. Validierung und Speichern koordinieren. Fehler des Passwortspeichers und erschöpften WebView-Speicher mit Test-Doubles prüfen. Einen alten Eintrag erst nach erfolgreichem Abschluss aus der Ansicht entfernen.

### 14 · Unterschiedliche ID-Regeln bei importierten Altbeständen

**Modultest und Codeprüfung** · `src/backup-data.mjs:14, 87`, `src-tauri/src/backup.rs:110–124, 230–246`, `src-tauri/src/desktop.rs:82–95` · Aufwand mittel

Der JavaScript-Validator akzeptiert beispielsweise die in Testdaten verwendete Login-ID „login-1“. Die Windows-Schnittstelle für Zugangsdaten erwartet eine UUID. Beim Ermitteln verschlüsselter Backup-Inhalte fallen solche IDs aus der Passwortliste heraus. Normale, über die jetzige Oberfläche erzeugte IDs sind UUIDs.

**Korrektur und Nachtest** — Beim Import alter Daten die betroffenen IDs mitsamt ihren Referenzen konsistent migrieren oder klar auf die Einschränkung hinweisen. Wiederholte Importe müssen ohne Duplikate funktionieren.

### 15 · Fehlgeschlagene Schreibaufträge werden nicht ausgewertet

**Codeprüfung** · `src-tauri/src/session.rs:260–270`, `src/renderer.js:1056–1064, 1426–1429, 1685–1692` · Aufwand mittel

Der Rust-Befehl kann bei einer inzwischen geschlossenen Sitzung „false“ liefern. Die aufrufenden Funktionen verwerfen das Ergebnis. Bei einem Verbindungsabbruch während eines Gruppenbefehls bleibt unklar, welche Ziele den Auftrag überhaupt in die lokale Warteschlange übernehmen konnten.

**Korrektur und Nachtest** — Bei gespeicherten Befehlen fehlgeschlagene Übergaben pro Ziel nennen. Bei laufender Tastatureingabe Fehler zusammenfassen. Keinen automatischen Neuversand auslösen. Eine erfolgreiche Übergabe an ShellX belegt noch keine Ausführung auf dem Gerät.

### 16 · Lokale Pakete und Wiederaufnahme nach einem Fehler

**Codeprüfung** · `scripts/package-windows.cjs:13–20, 21–29, 50–61, 73–80`, `scripts/release-windows.ps1:113–116, 172–198` · Aufwand mittel

Der Überschreibschutz gilt bei der Paketierung nur mit `--updater`. Ein normaler portabler Build oder `--sign` kann gleichnamige lokale Dateien im Versionsordner ersetzen. Ein Abbruch nach dem Kopieren der Dateien und vor dem Tag kann den nächsten regulären Release-Lauf am gefüllten Ordner stoppen. Der ZIP-Prüfschritt vergleicht nur Dateinamen. Das Vorschau-Quellarchiv berücksichtigt neue, noch nicht von Git erfasste Anwendungsdateien außerhalb der kurzen Ausnahmeliste nicht.

**Korrektur und Nachtest** — Veröffentlichte Versionsverzeichnisse für alle Paketierungsvarianten schützen. Ergebnisse zunächst vollständig prüfen und anschließend zusammen übernehmen. Tests in temporären Verzeichnissen für vorhandene Version, Fehler vor dem Tag, Wiederaufnahme und neue unversionierte Quellmodule vorsehen. Der aktuelle Checkout enthält bereits die unversionierte Datei `shellx-github-avatar.png`. Der reguläre Release-Lauf würde bei diesem Arbeitsstand an der Prüfung in `scripts/release-windows.ps1:85` stoppen. Die Datei blieb unverändert.

## Architektur und weitere Messungen

Die Rust-Module trennen Verbindungsverwaltung, SSH, Telnet und seriellen Transport, lokale Konsole, Windows-Funktionen und Backup. Die Oberfläche verwendet eine kleine Tauri-Brücke sowie eigenständige Module für Einstellungen, SSH-Dialoge, Backups, Updates und Hervorhebung. Diese Grenzen sind sinnvoll. In `renderer.js` liegen auf 2.642 Zeilen allerdings Verbindungsdaten, DOM, Sitzungszustand, Bibliotheken und Empfängerauswahl eng beieinander.

1. Zunächst den Verbindungsauftrag von den Formularfeldern trennen und die drei Anmeldefehler mit Tests absichern. Passwortwerte nur so lange halten, wie der gewählte Ablauf sie benötigt.
2. Eine gemeinsame Funktion für die tatsächlich adressierten Sitzungen verwenden. Dieselbe Entscheidung soll die Beschriftung, Tastatureingaben und gespeicherten Befehle steuern. Sitzungsstatus und Reconnect dabei separat testen.
3. Bibliotheksdaten, Eingabeprüfung und Speicherung von der Darstellung trennen. Die vorhandenen Backup- und Terminalmodule bieten dafür ein passendes Vorbild.
4. Erst mit Vergleichsmessungen den Transport optimieren. `session.rs:124–135` schreibt Logs synchron und übergibt Bytefolgen als JSON. `tauri-bridge.js:56–65` erzeugt daraus pro Ereignis ein Byte-Array und dekodiert fortlaufend je Sitzung. `cisco-highlighting.mjs:46–82` bearbeitet bei Aktivität alle sichtbaren Zeilen des jeweiligen Terminals, auch wenn der Tab verdeckt ist. Bei den seriellen und lokalen Transporten gibt es zusätzlich synchrone Schreibvorgänge. Diese Stellen sind Messkandidaten. Ein Durchsatzproblem oder Speicherleck ist damit nicht belegt.

**Messplan** — Dieselbe protokollierte Ausgabe mit einer, vier und acht Sitzungen abspielen. Vordergrund und Hintergrund, Logging und Hervorhebung jeweils getrennt variieren. Zeit bis zur letzten sichtbaren Zeile, Eingabeverzögerung, CPU, Arbeitsspeicher und vollständige Logausgabe erfassen. Nach wiederholtem Öffnen und Schließen die verbliebenen Prozesse, Schlüsselreferenzen und Logpfade prüfen. Erst dann über Bündelung, Hintergrundschreiben oder andere Transportformate entscheiden.

## Bewertung der Oberfläche

**Das visuelle Grundsystem ist stimmig.** Die Arbeitsfläche, Seitennavigation, Empfängerfarbe und Einstellungen sind in beiden Themes wiedererkennbar. Die größten Einschränkungen betreffen die Zuverlässigkeit der angezeigten Ziele, den Dialogfokus und dicht belegte Ansichten. Die Punktzahl ist meine technische Einschätzung nach dem lokalen Impeccable-Raster und gilt ausschließlich für die UI.

| Bereich | Punkte | Wesentlicher Befund |
|---|---:|---|
| Barrierefreiheit | 2/4 | Modalität und Kontrast, gute Tastaturführung in den Einstellungen |
| Performance | 2/4 | Vollständiger Listenaufbau bei jedem Tabwechsel |
| Themes | 3/4 | Beide Themes funktionieren, einzelne dunkle Platzhalter zu schwach |
| Fenstergrößen | 2/4 | Acht Terminals bei Mindestgröße sind schwer lesbar |
| Konsistenz der Umsetzung | 3/4 | Gute Grundstruktur, uneinheitliche Dialoge und Statusanzeigen |
| **Gesamt** | **12/20** | **Gezielte Überarbeitung erforderlich** |

Als UI-Arbeitsschritte bieten sich `$impeccable harden` für Dialogzustände, `$impeccable clarify` für Empfänger, `$impeccable optimize` für Listen, `$impeccable adapt` für enge Ansichten und abschließend `$impeccable polish` an. Danach mit `$impeccable audit` erneut prüfen. Die Schritte lassen sich einzeln oder zusammen ausführen.

## Prüfnachweise und Grenzen

- **14 von 14 JavaScript-Tests** und **4 von 4 Rust-Tests** bestanden. Rust lief offline mit festgeschriebenen Abhängigkeiten in einer temporären Kopie im Debug-Profil. Der erste Versuch scheiterte beim Linken im langen Sandbox-Pfad. Der Lauf unter dem kürzeren temporären Pfad war erfolgreich.
- **Windows-Integrationstest** mit vorhandenem Build und isoliertem Profil bestanden, ausgenommen den bewusst ausgelassenen Block zum dauerhaften Ersetzen und Wiederverwenden eines Hostschlüssels in Windows. Geprüft wurden unter anderem lokale SSH- und Telnet-Testserver, Ablehnung eines geänderten Hostschlüssels vor der Anmeldung, einmaliges Vertrauen, Agent mit OTP, UTF-8, PowerShell, Logging, Duplizieren, Ordnerstart, parallele Reconnects, Empfängerauswahl und Update-Dialog. Für serielle Geräte wurde nur die Portliste geprüft.
- **WebView2** mit separaten Testprofilen, simulierten Verbindungen und Tastatureingaben. Gerenderte Ansichten bei 1360 × 860 und 900 × 600 CSS-Pixeln, Dark und Light. [Einstellungen](settings.png) · [Profil](profile.png) · [Befehle](commandDark.png) · [Acht Sitzungen in Dark](eight.png). Keine physische Touchprüfung, kein Screenreader-Test und keine vollständige Prüfung aller Windows-Skalierungen.
- **Lokale Release-Dateien** geprüft. Die getestete EXE ist bytegleich mit der lokalen portablen 0.9.7. Installer-Signatur einschließlich Versionsbindung, URL und Signatur im Manifest, Changelog sowie ZIP-Inventar stimmen. Zusätzlich wurden die vier ZIP-Dateiinhalte einzeln mit ihren lokalen Gegenstücken verglichen. Kein neuer Installer, kein Live-Update, keine Veröffentlichung und kein Abgleich mit den aktuell auf GitHub ausgelieferten Bytes.
- **Weitere Grenzen** — Keine realen Kundengeräte, kein absichtlich herbeigeführter Ausfall des Windows-Anmeldespeichers, keine Dauerlastmessung und kein externer Abgleich sämtlicher Abhängigkeiten gegen Sicherheitsmeldungen. Der Bericht erfasst eigene Codepfade und die beschriebenen Laufzeittests.
- **Arbeitsstand** — Während des Audits blieben Projektdateien, Version, Changelog und Git-Index unverändert. Diese Kopie des Berichts und die verlinkten Screenshots wurden anschließend unter `docs/audit-0.9.7/` abgelegt.
