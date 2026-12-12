# ShellX · Phase 4 · Oberfläche und Bedienung

12. Dezember 2026 · Windows x64 · WebView2 · Arbeitsstand 0.9.7 vor Veröffentlichung

Nachtest der Befunde 7, 8 und 11 aus dem [Audit](ShellX-Audit-0.9.7.md). Die Bilder zeigen ein isoliertes Testprofil mit simulierten Verbindungen bei 900 × 600 CSS-Pixeln und Standardschrift.

## Split View

**Beim Wechsel zu einem ausgeblendeten Tab bleibt das Layout erhalten.** Sind alle Plätze belegt, übernimmt der gewählte Tab den blau umrandeten Bereich. Die bisherige Sitzung bleibt geöffnet. Ein bereits sichtbarer Tab erhält den Fokus an seiner bisherigen Position. Über die Auswahl am unteren Rand lassen sich zwei Sitzungen tauschen.

| Messung mit offener Profilleiste und „Send to All“ | Audit | Nachtest |
| --- | ---: | ---: |
| Spalten × Zeilen je Terminal bei acht Sitzungen | 14 × 9 | 16 × 10 |
| Breite des Sitzungswählers | 71 px | 113 px |
| Sichtbare Terminals nach Wechsel zu einem verdeckten Tab im Zweierlayout | 1 | 2 |

Die Sitzungsnummer bleibt bei langen Namen sichtbar. Das Menü zeigt Protokoll und Zieladresse. In schmalen Bereichen entfällt der Text neben dem Kontrollkästchen. Der vollständige Name steht im Tooltip und ist für Hilfstechniken hinterlegt. Bei acht Sitzungen brechen lange Zeilen weiterhin früh um.

[Achteransicht vorher](eightlight.png) · [Nachher in Light](phase4-eight-light.png) · [Nachher in Dark](phase4-eight-dark.png)

## Dialoge

Tab und Umschalt+Tab bleiben in den Verbindungsoptionen, im Profil- und Befehlseditor und in „Saved Logins“ innerhalb des jeweiligen Dialogs. Escape schließt die oberste Ebene. Wer „Saved Logins“ aus den Optionen schließt, landet wieder auf „Manage logins…“. Beim Anlegen eines Profils kehrt der Fokus zum Menü „New“ zurück.

Die Eingabeprüfung führt zum betroffenen Feld und zeigt dort den Fehler an. Beim Fehlschlagen eines Speichervorgangs bleibt der Befehlsentwurf geöffnet. Die Schaltflächen bleiben auch beim Scrollen im Profileditor erreichbar.

[Fehlermeldung vorher](toast.png) · [Anmeldung nachher](phase4-logins-dark.png) · [Profileditor nachher](phase4-profile-light.png)

## Kontrast der Platzhalter

Gemessen aus den in WebView2 berechneten Text- und Hintergrundfarben bei leeren Eingabefeldern. Beide Felder überschreiten das im Audit verwendete Ziel von 4,5∶1.

| Feld | Dark vorher | Dark nachher | Light nachher |
| --- | ---: | ---: | ---: |
| Zieladresse | ca. 4,0∶1 | 8,06∶1 | 6,01∶1 |
| Profilsuche | ca. 4,0∶1 | 8,07∶1 | 6,01∶1 |

## Wiederholbare Prüfungen

Der Windows-Build, 31 JavaScript-Tests, 6 Rust-Tests und der Integrationstest waren erfolgreich. Alle 20 Lastfälle mit einer, vier oder acht Sitzungen liefen durch. Die 50 erzeugten Logdateien stimmten bytegenau mit der Testausgabe überein. Bei 500 Profilen blieb die Scrollposition während des Tabwechsels stabil.

Der [Windows-Integrationstest](../../tests/tauri-smoke.cjs) prüft mit neun offenen Tabs alle Aufteilungen von zwei bis acht Bereichen einschließlich der gestapelten Ansicht. Er prüft auch den Tausch zweier Sitzungen, das Nachrücken beim Schließen, die Tastatursteuerung, den Fokus der Empfängerliste direkt nach dem Tabwechsel und Fehler beim Speichern.

Der [Lasttest](../../tests/tauri-performance.cjs) prüft separat die Ausgabe und Eingabe über lokale Telnet-Verbindungen, das Wiederanzeigen verdeckter Terminals, den Scrollverlauf und die Logdateien. Die hier genannten Kontrastwerte und Bilder stammen aus der ergänzenden Oberflächenprüfung.
