# M02.1 · Störungsmeldungen am 16.12.2026

Geprüfter Stand 20c24cc. Ein Fehler im Statusfeld belegt noch keine zugestellte Benachrichtigung. Für keinen der folgenden Fälle ist eine vom geöffneten Browser unabhängige Zustellung an den Betreiber nachgewiesen.

## Marktdaten

Reproduzierbar mit `node --test tests/m2_monitoring.cjs tests/volume_refresh.cjs`. Der Test verwendet das echte Modul assets/js/isin/refresh.js mit simulierter Uhr, HTTP-Antwort und Volumenbewertung. Er prüft Status und Infotext, keine gerenderte Oberfläche. Ausgangspunkt ist ein erfolgreicher Abruf bei Sekunde 0. Die Seite bleibt sichtbar und frei für den nächsten Abruf. Im Hintergrund oder bei blockierter Bedienung gibt es keine garantierte Frist.

| Störung | Erkennung und Meldeweg | Zeit im Versuch und Folge |
|---|---|---|
| HTTP 503 oder unvollständiges Datenobjekt | Lesestatus Fehler, Infotext „Abruf unvollständig“ | Sofortantwort bei 30 s, wieder ok bei 60 s |
| Ausbleibende Antwort | Abbruchsignal nach 8 s, gleicher Infotext | Bei 37,999 s noch ok, Fehler bei 38 s, wieder ok bei 60 s |
| Volumenbewertung meldet Fehler | Kurse ok, Gesamtstatus fehlerhaft, gleicher Infotext | 30 s, wieder ok bei 60 s |
| HTTP 401 oder 403 | Fehler, automatisches Lesen in dieser Ansicht gestoppt | 30 s, kein weiterer Versuch bei 60 s. Zugang prüfen und Ansicht neu öffnen |
| Website vor dem ersten Laden unerreichbar | Kein laufender M2-Seitencode | Keine eigene Meldung durch diese Seite |

Der Infotext gehört zum Zähler der Beobachtungen bei eingebundener Volumenansicht. Ohne Einträge zeigt table.js bei Lesefehlern „Wertpapiere derzeit nicht verfügbar.“ Die Werte 30 und 38 s sind Modellzeiten ab dem vorigen Abrufstart. Sie sind keine gemessenen Zustellzeiten.

## Betrieb

| Störung | Befund | Zeit bis zum Hinweis |
|---|---|---|
| Kursquelle liefert keine Daten | scripts/market_collector/mosa_tick.php gibt unavailable und Einzelresultate aus. Kursalter allein erklärt die Ursache nicht. | Am Laufende, keine garantierte Frist |
| Feed- oder Bewertungsfehler | Privater Bericht market-file-health.json enthält Feedstatus und Fehlerzahl der Volumenbewertungen. Kein Gesamtzähler für Kursfehler. | Bei erfolgreichem Berichtsschreiben am Laufende |
| Scheduler-Sperre belegt | GET_LOCK liefert keinen Zugriff, der Versuch kehrt still zurück | Keine eigene Meldung, einzelner Übersprung kann normal sein |
| DB- oder Laufzeitfehler im äußeren Fehlerpfad | Fehlercode auf STDERR, Exit 1 | Beim Abbruch, Zustellung unbekannt |
| Cron steht oder Bericht bleibt alt | Ein ausgefallener Prozess kann seinen eigenen Zeitstempel nicht fortschreiben | Kein unabhängiger Alarm belegt |
| Inkonsistentes Current, fehlende Sicherung oder gescheiterte Wiederherstellung | Erfolgreicher Webabruf prüft diese Fälle nicht | Keine laufende Meldung belegt. M02.2 und M02.6 separat prüfen |
| Profilprüfung fehlerhaft oder verspätet | m2-closed-volume.yml bricht bei errors oder leerer Prüfung ab. Verspätung und unresolved allein lösen dort keinen Fehler aus. | Fehler im Job bei Auswertung, kein Fristalarm belegt |

[Geplanter Lauf 49818692341](https://github.com/masterxfix/MOSA-2/actions/runs/49818692341) am 16.12. mit Soll 04:17 und Start 15:22:24 Uhr MEZ. 307 geprüft und vorhanden, 0 Fehler, 0 ungeklärt. Ursache der Verspätung offen. Dieser Lauf belegt keine pünktliche Prüfung vor Handelsbeginn.

## M02.1 · Prüfung des Collector-Berichts

[Prüflauf 49870561928](https://github.com/masterxfix/MOSA-2/actions/runs/49870561928) vom 16.12.2026 um 19:20:49 MEZ, Stand cf0a65a. Der private Bericht war bei der einmaligen Messung 4,42 Sekunden alt. Der Lauf las ihn per SFTP und arbeitete danach ausschließlich mit einer temporären Kopie. Weder der Collector noch die Datenbank wurden verändert.

| Simulierte Zeit ab Bericht | Zustand | Neues Ereignis |
|---|---|---|
| 0 s und 180 s | frisch | keines |
| 181 s | veraltet | Warnung |
| 240 s | weiter veraltet | keines |
| 300 s und 360 s | Kopie fehlt | keines |
| 420 s | neuer Zeitstempel auf der Kopie | Entwarnung |
| 480 s | weiter frisch | keines |

Die versuchsweise Grenze von 180 Sekunden bezieht sich auf das Ende des Laufs in `utc`. Die Erkennung erfolgt erst beim nächsten Prüftermin. Sie beweist weder einen Prozessstillstand noch richtige Kurse. Vor dem Dauerbetrieb sind die normalen Laufabstände einschließlich längerer Durchläufe zu messen. Ein fehlender Bericht beim ersten Prüfen löste im separaten Test sofort eine Warnung aus. Ein unlesbarer, ungültiger oder in der Zukunft datierter Bericht kann keine Entwarnung auslösen.

Lokal mit `python3 -B -m unittest discover -s tests -p test_collector_watch.py -v` reproduzierbar. Fünf Prüfungen des Berichts und sieben Tests der Webaktualisierung bestanden. Die Ereignisse stehen im temporären SQLite-Protokoll und als zwei ausdrücklich simulierte GitHub-Hinweise im Prüflauf. Der Test öffnet die Datenbank je Prüfung neu. Zwischen separaten Actions-Läufen bleibt sie nicht erhalten.

Der Workflow `m2-watch-check.yml` läuft bei relevanten Änderungen und auf manuellen Aufruf. Eine laufende unabhängige Überwachung mit dauerhaftem Zustand und bestätigter Zustellung steht aus. Vor einem realen Eingriff Sicherung und getrennte Wiederherstellung prüfen.
