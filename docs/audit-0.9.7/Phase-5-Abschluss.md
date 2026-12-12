# ShellX · Phase 5 · Abschluss des Audits

12. Dezember 2026 · Windows x64 · WebView2 · Arbeitsstand auf Basis von 0.9.7

**Die lokale Vorschau liegt unter [releases/v0.9.7/preview/](../../releases/v0.9.7/preview/).** Für einen direkten Test genügt die dortige `ShellX.exe`. Der Installer und die portable ZIP-Datei sind unsignierte Vorschauen. Die Versionsnummer bleibt 0.9.7. Es wurde kein Release veröffentlicht.

## Ergebnis für die 16 Befunde

Die Nummern beziehen sich auf das [ursprüngliche Audit](ShellX-Audit-0.9.7.md). Die damaligen Beobachtungen bleiben als Vergleich erhalten.

| Nr. | Änderung | Nachweis |
| ---: | --- | --- |
| 1 | Profildaten bleiben beim zugehörigen Auftrag. Bei einem neuen Versuch liest ShellX gespeicherte Kennwörter erneut. | Fehlverbindung, geändertes Passwort, Duplikat und Schnellverbindung |
| 2 | Eine explizit leere Login-Auswahl bleibt bestehen. | Neustart mit gespeichertem Standardlogin |
| 3 | Strg+C verwirft die laufende SSH-Eingabe. | Lokaler SSH-Server zählt Anmeldeversuche |
| 4 | Befehle zeigen Sitzungsnummer und tatsächliches Ziel. PowerShell bleibt lokal. | Gleichnamige Sitzungen, abgewählte Empfänger, lokaler Tab |
| 5 | Ungültige Adressen werden beim Speichern markiert. Bestehende Daten lassen sich mit einem Warnhinweis sichern. | Rettungsexport, Klartext und verschlüsselte Sicherung |
| 6 | Der Import zeigt geänderte Ziele und Anmeldezuordnungen zur Bestätigung. | Geänderte Übernahmeregel setzt die Zustimmung zurück |
| 7 | Modale Dialoge führen den Fokus und melden Fehler am Feld. | Tastaturtest und [Bilder](Phase-4-Oberflaeche.md) |
| 8 | Beide geprüften Platzhalter haben explizite Farben. | Dark mindestens 8,06∶1, Light 6,01∶1 |
| 9 | Tabwechsel verwenden vorhandene Profilzeilen weiter. | Vergleich mit 500 Profilen |
| 10 | Nach Schließen aller Geräte ist die Gruppenübertragung aus. | Auswahl bleibt beim Wiederverbinden erhalten |
| 11 | Ein verdeckter Tab übernimmt den aktiven Platz in einer vollen Aufteilung. | Neun Tabs, alle Layouts, Tausch und Schließen |
| 12 | Eine laufende Anmeldung blockiert unabhängige Sitzungen nicht. Die Auswahl privater Schlüssel bleibt geordnet. | Paralleler Ordnerstart und getrennte Anmeldungen |
| 13 | Fehler beim Ändern von Anmeldedaten werden gemeldet. Scheitert das Speichern, versucht ShellX die vorherigen Werte wiederherzustellen. | Simulierte Speicher- und Tresorfehler einschließlich fehlgeschlagener Wiederherstellung |
| 14 | Anwendung und Sicherung verwenden dieselbe Zuordnung für ältere IDs. | Verschlüsselte Sicherung mit alten IDs und wiederholter Import |
| 15 | Abgelehnte Schreibaufträge werden pro Ziel gemeldet. ShellX sendet sie nicht automatisch erneut. | Abgelehnte und fehlgeschlagene Übergaben. Die Ausführung auf dem Gerät bleibt außerhalb der Prüfung |
| 16 | Paketierung schützt vorhandene Dateien und Tags, prüft ZIP-Inhalte und sammelt neue Quellmodule ein. | Temporäres Git-Projekt, veränderte Dateien, Abbruch und Wiederaufnahme vor und nach dem Tag |

## Direkter Vergleich mit 0.9.7

Beide Programme wurden mit getrennten lokalen Testprofilen ausgeführt. Die Testversion wurde aus demselben Arbeitsstand gebaut, der dem Quellarchiv beiliegt. Die [Messung aus Phase 3](Phase-3-Performance.md) hat einen anderen Ausgangsstand. Hier ist die Vergleichsbasis die vorhandene veröffentlichte 0.9.7.

| Messung | 0.9.7 | Vorschau |
| --- | ---: | ---: |
| Tabwechsel bei 500 sichtbaren Profilen, Median | 40,6 ms | 0,9 ms |
| Tabwechsel bei geschlossener Profilleiste, Median | 8,3 ms | 0,8 ms |
| Neue Profilzeilen in fünf Wechseln | 2.500 | 0 |
| Aufteilungen mit allen Schlusszeilen nach dem Einblenden | 6 von 8 | 8 von 8 |
| Hervorhebungen in verdeckten Terminals, Maximum | 180 | 0 |
| Eingabe bis zum lokalen Server, Median | 2,15 ms | 1,95 ms |
| Ausgabe bis zur sichtbaren Schlusszeile, Median | 521,5 ms | 518,5 ms |
| WebView2-Rechenzeit während der Ausgabe, Median | 230 ms | 238 ms |
| Arbeitssatz des nativen Prozesses | 34–37 MiB | 34–36 MiB |
| JavaScript-Heap nach Schließen und Speicherbereinigung | 3 MiB | 3–4 MiB |

Je fünf Tabwechsel bei 900 × 600 Pixeln, gemessen bis zur Layoutabfrage. Für die Terminalmessung gab es je 20 Konfigurationen bei 1360 × 860 Pixeln mit einer, vier oder acht lokalen Telnet-Sitzungen, jeweils einem oder allen Terminals sichtbar, Hervorhebung und Logging jeweils an oder aus. Jede Sitzung erhielt 1.536 Zeilen und eine Schlussmarke. Alle 50 Logdateien je Build entsprachen dem jeweiligen Datenstrom bytegenau.

**Der klare Gewinn liegt beim Tabwechsel.** Die kurzen Lastläufe belegen keine allgemeine Beschleunigung der Terminalausgabe. In der Achteransicht mit Hervorhebung und Logging benötigte die Vorschau beispielsweise 567 ms bis zur letzten sichtbaren Zeile gegenüber 504 ms in 0.9.7. Jede Konfiguration wurde je Build einmal gemessen. Die Werte hängen auch von der aktuellen Systemlast ab.

**Nachbesserung während der Abschlussprüfung.** Die CSS-Regel für den Abstand der Statusmeldung kostete bei vielen Terminaländerungen zusätzliche Rechenzeit. Bei acht Sitzungen und einem sichtbaren Terminal ergaben zwei Vergleichspaare mit der Regel 567 und 606 ms WebView2-Rechenzeit, ohne die Regel 221 und 229 ms. Der Abstand wird jetzt beim Layoutwechsel gesetzt. Im abschließenden Lauf brauchte diese Konfiguration ohne Hervorhebung und Logging 232 ms.

## Paket und Grenzen

- Der [Pakettest](../../tests/windows-package.test.mjs) verwendet ein temporäres Git-Projekt, einen Testschlüssel und simulierte Netzwerkbefehle. Er prüft auch den Rückbau der Versionsänderungen bei fehlgeschlagener Verifikation und die Übernahme eines vorhandenen Vorschauordners.
- 35 JavaScript-Tests, 6 Rust-Tests, der [Windows-Integrationstest](../../tests/tauri-smoke.cjs) und alle 20 [Lastfälle](../../tests/tauri-performance.cjs) der Vorschau bestanden. Die [Entwicklerdokumentation](../DEVELOPMENT.md) enthält die Aufrufe.
- Das Starten der portablen Ausgabe kann auf das reguläre ShellX-Benutzerprofil zugreifen. Die automatisierten Tests verwendeten isolierte Profile. Den Installer habe ich erstellt und nicht ausgeführt. Eine Installation, ein echtes Update, eine Veröffentlichung, physische Netzwerk- und COM-Geräte sowie ein Langzeitbetrieb waren nicht Teil der Prüfung.
- Vor einer Veröffentlichung ist der Arbeitsstand auf `main` zu prüfen. Die schon vor dem Audit unversionierte Datei `shellx-github-avatar.png` gehört nicht zur Vorschau. Die Freigabeprüfung erwartet einen sauberen Arbeitsbaum.

SHA-256 der portablen `ShellX.exe` im Vorschauordner

```text
C6C6D5178611F89AF47E90A69F90A45080D71E35EA16D56223F6F993B80D21D1
```
