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


## M02.4 · Collector-Ausfall bei erreichbarem Webserver (17.12.2026)

[Prüflauf 50120993216](https://github.com/masterxfix/MOSA-2/actions/runs/50120993216), Stand c092f44. Um 19:02 Uhr MEZ wurde der echte private Bericht ausschließlich gelesen. Vor der Simulation war er 41,64 s, danach 46,63 s alt; beide Messungen waren frisch. Eine temporäre Kopie und eine temporäre SQLite-Datei dienten als Testzustand. Es wurde weder der Collector angehalten noch die DB oder ein Cronjob verändert.

| Simulierte Zeit | Kopie | Ereignis | Unabhängiger HTTPS-Test |
|---:|---|---|---|
| 0 s | frisch | – | TLS/HTTP 401, Basic-Auth, 644 ms |
| 180 s | frisch | – | – |
| 181 s | veraltet | genau eine Warnung | TLS/HTTP 401, Basic-Auth, 616 ms |
| 240 s | veraltet | keine Doppelwarnung | – |
| 300/360 s | fehlt | keine Doppelwarnung | – |
| 380 s | ungültig | keine Entwarnung | – |
| 400 s | Zukunft (+10 s) | keine Entwarnung | – |
| 420 s | neuer gültiger Zeitstempel | genau eine Entwarnung | TLS/HTTP 401, Basic-Auth, 751 ms |
| 480 s | frisch | keine Wiederholung | – |

Die unabhängigen HTTPS-Prüfungen waren echte, nicht simulierte GETs der geschützten Marktdaten-HTML-Adresse ohne Zugangsdaten, ohne Ausführen von JavaScript und ohne Provider-/DB-Abfrage. HTTP 401 mit Basic-Auth belegt die Erreichbarkeit des geschützten Webservers, **nicht** das vollständige Laden der Seite. Um 19:02:31 MEZ, unmittelbar danach, bestätigte Chrome einen erfolgreichen authentifizierten Marktdatenabruf (HTTP 200, 0 Volumenfehler, 14 Depotpositionen, angezeigte Seitenladezeit 1,68 s). Der Ablauf erzeugte genau zwei Ereignisse im temporären SQLite-Protokoll und ausdrücklich als Simulation bezeichnete GitHub-Annotations. Sechs Python- und sieben Webaktualisierungstests bestanden.

**Abnahme M02.4:** vereinbarte isolierte Stillstandssimulation bestanden. Die 180 s sind weiterhin eine Testgrenze, keine produktiv garantierte Meldefrist. Weder ein echter Prozessstillstand noch tatsächlicher Wiederanlauf (M02.5) oder die Wiederherstellung aus Sicherung (M02.6) sind durch den Test nachgewiesen. Das bestehende Actions-Prüfprotokoll bleibt der gewählte Meldeweg; eine von manuellen Läufen unabhängige Dauerüberwachung mit persistentem Alarmzustand und belastbarem Intervall steht noch aus. Vor einem realen Eingriff zuerst die getrennte Wiederherstellung abnehmen. Nächster Schritt M02.4a: Dogado/FixWAN und getrennte Verbindungsfehler prüfen.
