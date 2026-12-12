# ShellX · Phase 3 · Leistungsmessung

12. Dezember 2026 · Windows x64 · WebView2 · Arbeitsstand 0.9.7 nach Phase 2 und nach Phase 3

**Befund 9 aus dem [Audit](ShellX-Audit-0.9.7.md) ist im Nachtest behoben.** Bei 500 Profilen blieb jede Zeile während des Tabwechsels erhalten. In beiden Ansichten stimmte die aktive Markierung bei jedem Wechsel. Auch die Scrollposition blieb stabil.

## Tabwechsel

| Profilleiste | Median vorher | Median nachher | Neue Profilzeilen in fünf Wechseln | Fünf Einzelwerte nachher in ms |
| --- | ---: | ---: | ---: | --- |
| Sichtbar | 54,9 ms | 1,2 ms | 2.500 → 0 | 1,9 · 1,3 · 1,2 · 1,1 · 1,0 |
| Geschlossen | 8,5 ms | 0,8 ms | 2.500 → 0 | 0,5 · 1,0 · 0,8 · 0,9 · 0,8 |

Je fünf programmatische Wechsel zwischen zwei simulierten Profilsitzungen bei 900 × 600 CSS-Pixeln. Gemessen wurde vom Klick bis zur Layoutabfrage. Ein MutationObserver zählte die eingefügten Zeilen. Die Zeiten erfassen einen Teil der Arbeit bis zur Bildausgabe. Für beide Messreihen wurde derselbe Testablauf verwendet. Die Ausgangswerte stammen aus dem vollständigen Vergleichslauf. Bei einem separaten Vortest lag der Median mit sichtbarer Liste bei 60,5 ms.

**Umsetzung.** Die Profilansicht aktualisiert die vorherige und die neue Markierung über einen Index. Die aktive Sitzungsliste behält ihre Elemente und Ereignishandler. Suche, Bearbeitung und Ordnerwechsel dürfen die Bibliotheksansicht weiter neu aufbauen. Profile und Befehle verwenden dieselbe Ordnerstruktur im Code. Beim Schließen aller Tabs wird das Layout einmal aktualisiert.

## Terminalausgabe

Bei acht Sitzungen, einem sichtbaren Terminal und aktiver Hervorhebung sank die Anzahl der Elemente für Hervorhebungen in verdeckten Terminals von 1.008 auf 0. Beim Einblenden der Terminals erschienen die letzte Zeile und die Hervorhebungen wieder.

In einem Zwischenlauf enthielten alle vier Terminalpuffer die 1.536 Testzeilen und die Schlussmarke. Drei zuvor verdeckte Terminals zeigten nach dem Wechsel in die geteilte Ansicht einen um 21 Zeilen versetzten Ausschnitt. ShellX wartet beim Einblenden jetzt einen weiteren Animationsframe, damit xterm.js die Anzeige vor der Größenänderung reaktiviert. Der Nachtest prüft den exportierten Text und die sichtbare Schlussmarke. Ein separater Mausradtest prüft, dass nach einem Tabwechsel weiterhin der Verlauf sichtbar ist, wenn zuvor hochgescrollt wurde.

ShellX verarbeitet den Datenstrom auch bei unsichtbaren Tabs weiter. Die native Seite serialisiert die Bytes direkt im bestehenden Ereignisformat. Unveränderte Terminalgrößen werden bei Tabwechseln nicht erneut gesendet.

**Pro Durchlauf** wurden 20 Kombinationen getestet. Ein lokaler Telnet-Server lieferte pro Sitzung 16 Blöcke mit je 96 identischen UTF-8-Zeilen und eine Schlussmarke. Das Fenster war 1360 × 860 CSS-Pixel groß. Alle 50 automatisch erzeugten Logdateien je Durchlauf entsprachen dem vollständigen gesendeten Datenstrom. Alle lokalen Testverbindungen schlossen nach „Close All“. Das synchrone Schreiben der Logs blieb unverändert. Aus diesen kurzen Messungen ergibt sich kein verlässlicher Vorteil für eine zusätzliche Schreibwarteschlange.

**Lesart der Tabelle.** Jeder Pfeil zeigt den Wechsel von Phase 2 zu Phase 3. „Arbeit“ ist die WebView2-Metrik `TaskDuration` während der Ausgabe einschließlich 180 ms Nachlauf. „Ende“ misst die Zeit vom Sendestart bis zur sichtbaren Schlussmarke in allen eingeblendeten Terminals einschließlich der Sendepausen. „Eingabe“ misst pro Kombination einmal die Dauer von der simulierten Texteingabe über WebView2 bis zum Eintreffen am lokalen Server. „Heap“ ist der belegte JavaScript-Heap vor dem Schließen. „Verdeckt“ zählt Hervorhebungen in nicht sichtbaren Terminals.

| Sitzungen | Sichtbar | Farben | Log | Arbeit ms | Ende ms | Eingabe ms | Heap MiB | Verdeckt |
| ---: | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | aus | aus | 75 → 64 | 508 → 523 | 2,9 → 3,1 | 11 → 7 | 0 → 0 |
| 1 | 1 | aus | an | 60 → 59 | 508 → 512 | 2,1 → 2,0 | 4 → 3 | 0 → 0 |
| 1 | 1 | an | aus | 197 → 161 | 537 → 527 | 1,8 → 1,9 | 6 → 4 | 0 → 0 |
| 1 | 1 | an | an | 198 → 155 | 513 → 524 | 2,1 → 1,7 | 5 → 5 | 0 → 0 |
| 4 | 1 | aus | aus | 232 → 171 | 499 → 502 | 2,6 → 3,6 | 7 → 5 | 0 → 0 |
| 4 | 1 | aus | an | 212 → 120 | 513 → 521 | 1,8 → 1,8 | 5 → 8 | 0 → 0 |
| 4 | 1 | an | aus | 326 → 223 | 519 → 538 | 1,8 → 1,7 | 9 → 7 | 432 → 0 |
| 4 | 1 | an | an | 355 → 205 | 518 → 506 | 2,6 → 3,4 | 6 → 7 | 432 → 0 |
| 4 | 4 | aus | aus | 123 → 104 | 514 → 510 | 2,0 → 1,7 | 5 → 6 | 0 → 0 |
| 4 | 4 | aus | an | 131 → 101 | 500 → 501 | 1,8 → 2,2 | 6 → 7 | 0 → 0 |
| 4 | 4 | an | aus | 238 → 233 | 509 → 502 | 2,2 → 1,8 | 9 → 7 | 0 → 0 |
| 4 | 4 | an | an | 325 → 227 | 536 → 518 | 1,7 → 1,8 | 10 → 10 | 0 → 0 |
| 8 | 1 | aus | aus | 298 → 245 | 500 → 503 | 2,1 → 2,4 | 9 → 9 | 0 → 0 |
| 8 | 1 | aus | an | 390 → 185 | 531 → 514 | 2,9 → 1,8 | 7 → 14 | 0 → 0 |
| 8 | 1 | an | aus | 577 → 259 | 541 → 532 | 8,5 → 2,3 | 15 → 15 | 1008 → 0 |
| 8 | 1 | an | an | 541 → 289 | 508 → 531 | 13,1 → 1,9 | 14 → 13 | 1008 → 0 |
| 8 | 8 | aus | aus | 249 → 200 | 503 → 519 | 2,2 → 3,1 | 13 → 14 | 0 → 0 |
| 8 | 8 | aus | an | 273 → 200 | 503 → 506 | 2,6 → 1,7 | 10 → 11 | 0 → 0 |
| 8 | 8 | an | aus | 416 → 330 | 506 → 550 | 3,9 → 1,7 | 10 → 11 | 0 → 0 |
| 8 | 8 | an | an | 385 → 306 | 522 → 526 | 2,1 → 2,5 | 10 → 15 | 0 → 0 |

## Speicher und Grenzen

- Der JavaScript-Heap nach dem Schließen und expliziter Speicherbereinigung lag gerundet bei 3–4 MiB vorher und 3 MiB nachher. Der Arbeitssatz des nativen ShellX-Prozesses lag bei 34–37 MiB vorher und 36–39 MiB nachher. Eine generelle Reduktion des Arbeitsspeichers lässt sich daraus nicht ableiten. WebView2-Prozesse sind in diesem Arbeitssatz nicht enthalten.
- Die CPU-Zeit des nativen Prozesses lag bei 0–250 ms bzw. 0–63 ms. Die grobe Auflösung und kurze Laufzeit erlauben keine belastbare Aussage zur gesamten CPU-Last. Die Messwerte stammen aus je einer Stichprobe pro Konfiguration. Einzelne Zeiten sind auch höher ausgefallen.
- Die Windows-Integration prüft die Freigabe gemeinsam genutzter Schlüsselverweise mit einem simulierten Dateidialog. Pro Sitzung merkt sich ShellX den letzten Logpfad und entfernt ihn beim Schließen. Das betrifft nur Verweise im Arbeitsspeicher. Schlüssel- und Logdateien bleiben erhalten.
- Der Test deckt lokale, kurzzeitige Last ab. Ein Langzeittest, physische Netzwerkgeräte und langsame Netzlaufwerke sind offen.

## Wiederholen

Im Projektordner mit installierten Abhängigkeiten und Windows-Buildwerkzeugen ausführen.

```powershell
pnpm run build:tauri
node tests/tauri-performance.cjs
```

Der [Leistungstest](../../tests/tauri-performance.cjs) verwendet ein temporäres WebView2-Profil und lokale Testserver. Er gibt die Messwerte als JSON-Zeilen aus. Er prüft die Funktion und die Vollständigkeit der Logs ohne feste Zeitgrenzen. Die Prüfungen für null neue Profilzeilen, verdeckte Hervorhebungen und den Verlauf kamen nach der Ausgangsmessung hinzu.
