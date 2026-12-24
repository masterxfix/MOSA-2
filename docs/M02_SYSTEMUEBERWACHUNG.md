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

## M02.4a · Dogado und FixWAN gemeinsam auswerten (19.12.2026)

Beim [Pi-Test am 17.12.](https://github.com/masterxfix/MOSA-2/actions/runs/50128494603) kamen drei echte Meldungen an. Die Sendepause war simuliert. Der damalige Testzugang ist abgelaufen. Die neue Simulation benötigt weder diesen Zugang noch eine Verbindung zum Pi. Sie ändert keine Dienste und sendet keine Nachrichten.

Der Workflow `m2-fixwan-simulation.yml` läuft bei Änderungen der Testdateien und auf manuellen Aufruf. Er prüft den bestehenden PHP-Empfänger in einem temporären Verzeichnis. Für den Vergleich werden die Eingaben von `collector_watch.probe_web` und dem Marktdatenleser `createRefresh` simuliert. Der registrierte Datenabruf läuft gegen lokale Antworten. Es wird keine reale Anmeldung vorgenommen. Die lokalen LAN- und Internetprüfungen des Pi sind Testdaten.

| Simulierter Fall | Sicht von außen | Sicht am Pi | Einordnung |
|---|---|---|---|
| API | Webserver antwortet, HTML gültig, API meldet 503 | Verbindung intakt | Datenabruf gestört |
| Website | HTML meldet 503, API liefert gültige Daten | Verbindung intakt | Seite gestört |
| Webzugang | HTTPS, HTML und API ohne Antwort | LAN und zwei externe Ziele erreichbar | Webzugang ausgefallen, genaue Ursache offen |
| WAN | HTML und API funktionieren, Lebenszeichen bleibt aus | Zunächst unbekannt. Zwei nachgelieferte Messungen zeigen, dass das LAN erreichbar war und beide externen Ziele nicht antworteten | Zunächst Kontaktlücke, nach der Nachlieferung Hinweis auf WAN-Störung |

Jede Zeitangabe bezieht sich auf die Uhr der Simulation. Nach einem guten Start bei 0 s wird der Fehler bei 30 s beobachtet, bei 60 s wiederholt und bei 90 s erstmals die Rückkehr bestätigt. Bei 120 s folgt eine gesunde Kontrollmessung. Die 60 s dazwischen sind der beobachtete Zeitraum. Der tatsächliche Ausfallbeginn zwischen zwei Abrufen und eine garantierte Meldefrist lassen sich daraus nicht ableiten. Die Grenze von 12 s für Lebenszeichen stammt aus dem komprimierten Pi-Test. Sie ist kein Betriebswert.

Die HTTPS-Prüfung ohne Anmeldung mit HTTP 401 zeigt, dass der geschützte Endpunkt antwortet. Beim angemeldeten Abruf bedeutet 401 oder 403 ein Zugangsproblem. Eine alte oder unvollständige Datenantwort mit HTTP 200 reicht nicht zur Entwarnung. Fehlende Messungen bleiben ungeklärt. Lokale Erfassung und Empfang werden getrennt ausgewertet. Für die spätere WAN-Zuordnung müssen die lokalen Prüfungen zu allen betroffenen Zeitpunkten passen. Eine einzelne nicht erreichbare Gegenstelle genügt nicht.

Das SQLite-Protokoll wird je Messung erneut geöffnet. Eine laufende Störung bleibt bei ungeklärter Lage offen. Erst eine vollständige gesunde Messung schließt sie. Nach dem Test wird die temporäre Datei gelöscht. Die simulierten Warnungen und Entwarnungen bleiben im Actions-Protokoll. Kein Zeitplan, keine externe Zustellung, keine Abschaltung. Ein echter WAN-Ausfall, dauerhafte Überwachung und der Wiederanlauf bleiben gesonderte Prüfungen. Vor einem realen Eingriff gilt die getrennte Wiederherstellungsprüfung M02.6.

Lokaler Test mit `python3 -B tests/test_fixwan_check.py -v`. Für die vier Ablaufprotokolle zusätzlich `python3 -B tests/test_fixwan_check.py --report` aufrufen. Node.js muss verfügbar sein.

### M02.4a · Messung am Pi 5 im Normalbetrieb

Der Block in `scripts/fixwan_normal_pi.sh` läuft einmalig in der vorhandenen Terminal-Sitzung am Pi 5. Er benötigt Python 3, iproute2 und ping ohne zusätzliche Rechte. Den Block erst im vereinbarten Testfenster in die Shell einfügen. Die beiden verdeckten Eingaben erfolgen am Pi. Der Test verwendet den vorhandenen HTTPS-Schutz und folgt keinen Weiterleitungen. Es werden keine Ports geöffnet und keine Dienste installiert.

Sechs Durchgänge im Abstand von fünf Sekunden. Der Pi prüft sein lokales IPv4-Gateway per ICMP und parallel je eine TCP-Verbindung zu 1.1.1.1 und 8.8.8.8 auf Port 443. Die Verbindungen zu den externen Prüfzielen transportieren keine Messdaten. Eine gesperrte Prüfverbindung bedeutet eine ungeklärte Messung. Die IPv4-Adresse des Gateways bleibt lokal. In einem privaten temporären Verzeichnis protokolliert der Pi die sechs Messungen und die zugehörigen Quittungen. Nur der geschützte M2-Testempfänger erhält die drei Wahrheitswerte, Nummer, Zeitpunkt, Testkennung und Modus.

Der Empfänger akzeptiert je Sequenznummer genau einen unveränderlichen Datensatz. Identische Wiederholungen werden gezählt, abweichende oder ungeordnete Meldungen abgewiesen. GitHub Actions liest den privaten Teststand unabhängig zurück. Mess- und Empfangszeiten sind UTC in ganzen Sekunden. Ihre Differenz enthält auch mögliche Uhrabweichungen. Der Start wartet höchstens 15 Minuten, die private Sitzung läuft nach höchstens 20 Minuten ab und wird nach dem Test vorzeitig deaktiviert. Die Testgrenze von 12 Sekunden gilt nur innerhalb der Reihe. Erwartet werden sechs vollständige Meldungen, sechs passende Quittungen, keine Doppelmeldungen und kein Alarm. Der Test prüft keine Unterbrechung des Internetzugangs.

#### 19.12.2026 · Normalbetrieb bestätigt

Der [einmalige Workflow](https://github.com/masterxfix/MOSA-2/blob/95284b6ea11c571362ce4211758e3e700f9777fd/.github/workflows/m2-fixwan-normal-once.yml) prüfte die Dateien vor der Aktivierung. Ohne Anmeldung erhielten GET und POST jeweils HTTP 401. [GitHub Actions 50485374862](https://github.com/masterxfix/MOSA-2/actions/runs/50485374862) las anschließend diese sechs Meldungen auf Dogado aus.

| Nr. | Pi in UTC | Dogado in UTC | Gateway | Ziel A | Ziel B |
|---|---|---|---|---|---|
| 1 | 12:11:01 | 12:11:01 | Ja | Ja | Ja |
| 2 | 12:11:06 | 12:11:06 | Ja | Ja | Ja |
| 3 | 12:11:11 | 12:11:11 | Ja | Ja | Ja |
| 4 | 12:11:16 | 12:11:16 | Ja | Ja | Ja |
| 5 | 12:11:21 | 12:11:21 | Ja | Ja | Ja |
| 6 | 12:11:26 | 12:11:26 | Ja | Ja | Ja |

Die Messreihe lief von 13:11:01 bis 13:11:26 Uhr MEZ. Alle 18 Verbindungsprüfungen waren erfolgreich. Alle sechs Messungen trafen genau einmal in der richtigen Reihenfolge ein. Der Pi bestätigte vor Ort die Prüfung aller sechs Quittungen. Die protokollierten Sekunden stimmen für jedes Paar überein. Daraus lässt sich keine exakte Netzlaufzeit ableiten.

Der unabhängige Abgleich ergab `M024A_NORMAL_PASS rows 6 warnings 0 duplicates 0 span_s 25`. Die Sitzung wurde unmittelbar danach geschlossen und mit `M024A_EXPIRED_PASS` sowie in Chrome mit `test_inactive` geprüft. Der einmalige Workflow wurde danach aus dem aktiven Bestand entfernt. Keine Portfreigabe, keine Änderung an Collector, Netzwerk oder Marktdatenbank.

Belegt ist der Normalbetrieb über diese 25 Sekunden. Dauerüberwachung und Verhalten bei einem echten WAN-Ausfall bleiben offen. Vor einem realen Eingriff ist die Wiederherstellung in getrennter Umgebung gemäß M02.6 abzunehmen.

### M02.4a · Ausfall und automatische Nachlieferung

Die erste Pi-Fassung beendete ihre Schleife beim ersten fehlgeschlagenen Versand. Für die Generalprobe sind Erfassung und Zustellung getrennt. Der Pi schreibt den Messzeitpunkt, drei Prüfergebnisse, Laufkennung und eine fortlaufende Nummer vor jedem Sendeversuch in eine private SQLite-Datei. Ein eigener Thread sendet die älteste offene Messung. Er hält während eines Netzaufrufs keine Datenbanksperre. Bei einem vorübergehenden Verbindungsfehler versucht er es spätestens beim nächsten Messimpuls nach dem fehlgeschlagenen Versuch erneut. Auch ohne weitere Messungen kann er die Warteschlange leeren.

Eine gültige Quittung muss exakt zu Nummer, Messzeitpunkt, Testmodus und Messwerten passen. Geht die Antwort nach dem Speichern verloren, kann derselbe Datensatz erneut eingehen. Der Empfänger antwortet dann mit dem unveränderten ersten Empfangszeitpunkt. Geänderte Daten unter einer vergebenen Nummer werden abgewiesen. Die Daten bleiben unter `~/.local/state/mosa2/fixwan` im privaten Laufverzeichnis (0700) in `measurements.sqlite` (0600). Die Zugangsdaten bleiben im Arbeitsspeicher. Unbestätigte Messungen werden bei einem Neustart im selben gültigen Testlauf nach dem Abgleich mit dem Server erneut gesendet. Erfolgt der Abbruch vor dem ersten erfolgreichen Verbindungsaufbau, ist noch kein Testlauf bestätigt. Ein automatischer Programmstart nach einem Neustart ist hier nicht eingerichtet.

**Nachvollziehbarkeit.** Der erzeugte Pi-Block `scripts/fixwan_normal_pi.sh` enthält dieselben Module `scripts/fixwan_pi.py` und `scripts/fixwan_delivery.py`, die wir testen. Nach Änderungen mit `python3 -B scripts/build_fixwan_pi.py` neu erzeugen und mit `--check` prüfen. Der Server legt den Modus fest. Die bisherige Normalmessung bleibt auf sechs Werte begrenzt. Für die Generalprobe akzeptiert der separate Modus `replay` maximal 108 Werte. Kein Webzugang wird durch einen Simulationstest aktiviert.

**Prüfablauf.** Die Aktion `M2 FixWAN rehearsal` läuft in einer isolierten GitHub-Umgebung ohne Zugang zum Heimnetz oder zu Dogado. Der PHP-Empfänger nutzt temporäre private Dateien. Der Test erzeugt die LAN- und Internetprüfergebnisse und löst beim Versand einen Zeitüberschreitungsfehler aus. Die Messintervalle, SQLite-Schreibvorgänge, Sendewiederholungen, Quittungen und der Abgleich mit dem PHP-Empfänger laufen tatsächlich. Die Messreihe umfasst drei Zeiträume, jeweils mit Beginn und ohne Ende des Intervalls.

| Zeit ab Start | Messungen | Erwarteter Stand |
|---|---|---|
| 0 bis 120 s | 1–24 | 24 beim Empfänger |
| 120 bis 420 s | 25–84 | 60 im lokalen Speicher offen, 24 beim Empfänger |
| 420 bis 540 s | 85–108 | Alle 108 bestätigt, keine offenen Messungen |

Die Beobachtung verwendet den letzten serverseitig bekannten Messpunkt. Erst wenn dessen Alter 30 Sekunden überschreitet, wird beim nächsten Fünf-Sekunden-Takt eine Kontaktlücke gemeldet. Die Alarmschwelle ist ein Testwert. Eine Nachlieferung mit alter Messzeit reicht nicht zur Entwarnung. Die Zuordnung zum simulierten WAN-Ausfall setzt lokale Prüfergebnisse für den gesamten Zeitraum voraus. Die Warnung und Entwarnung erscheinen nur im Actions-Protokoll.

Für den schnellen Prüflauf mit PHP CLI und Python 3 dient `python3 -B tests/test_fixwan_delivery.py -v`. Die neunminütige Variante startet mit `python3 -B tests/fixwan_rehearsal.py --realtime`. Vor dem Einsatz am realen Anschluss bleiben M02.6, ein neuer begrenzter Testzugang und die gesonderte Kontrolle der Messung am Pi erforderlich.

#### 19.12.2026 · Generalprobe bestanden

[Neunminütiger Lauf 50487051275](https://github.com/masterxfix/MOSA-2/actions/runs/50487051275) · 540,00 Sekunden, 108 gespeicherte Messungen, 108 Einträge beim Empfänger und 108 passende Quittungen. Kein doppelter Eintrag, keine offene Messung. Die folgenden Werte wurden dem Ablaufprotokoll entnommen.

| Sekunde | Nr. | Lokal offen | Beim Empfänger | Ereignis |
|---:|---:|---:|---:|---|
| 115 | 24 | 0 | 24 | Letzte Meldung vor der Unterbrechung |
| 120 | 25 | 1 | 24 | Erste fehlgeschlagene Übertragung |
| 150 | 31 | 7 | 24 | Einmalige Warnung wegen Kontaktverlust |
| 415 | 84 | 60 | 24 | Letzte Messung ohne Verbindung |
| 420 | 85 | 0 | 85 | Nachlieferung und aktuelle Messung bestätigt, einmalige Entwarnung |
| 535 | 108 | 0 | 108 | Letzte Messung vor Ablauf der neun Minuten |

Der Beobachter ordnete den Ausfall erst nach dem Abgleich aller 60 nachgelieferten Messungen dem simulierten WAN-Verlust zu. Das Leeren der Warteschlange bis zur Prüfung von Nr. 85 ist ein Ergebnis des lokalen Testempfängers. Die Übertragungsdauer aus dem Heimnetz zu Dogado ist separat zu messen.

[Zusätzlicher Prüflauf 50487571505](https://github.com/masterxfix/MOSA-2/actions/runs/50487571505) · 13 Tests der Warteschlange. Im beschleunigten Test des erzeugten Pi-Blocks ging die Antwort auf Nr. 40 verloren. Ein wiederholter Sendeversuch führte zur Bestätigung des ursprünglichen Eintrags. Alle 108 Datensätze blieben eindeutig. Diese absichtliche Wiederholung gehörte nur zum Zusatztest.

## M02.6 · Wiederherstellung der M2-Testdatenbank am 19.12.2026

Der [Lesezugriff im Prüflauf 50488465630](https://github.com/masterxfix/MOSA-2/actions/runs/50488465630) erfasste neun Migrationen mit ihren Prüfsummen und 47 InnoDB-Tabellen mit Primärschlüssel. Die Tabellenstatistik gab nur eine Schätzung ab. Für die Abnahme zählen die tatsächlich gelesenen Zeilen. Der [erste Versuch 50488995687](https://github.com/masterxfix/MOSA-2/actions/runs/50488995687) endete mit einem Rechtefehler beim Aufräumen. Er liefert keinen Nachweis für eine Wiederherstellung.

### Ablauf und Grenzen

1. Der Abgleich mit den SQL-Migrationen prüft den vollständigen Tabellenbestand. Die Prüfung der Metadaten nutzt eine reine Lesetransaktion. Für die Daten öffnet das Lesekonto auf Dogado eine eigene konsistente InnoDB-Momentaufnahme. Der Collector läuft weiter. Die Messung schließt spätere Schreibvorgänge aus.
2. Der Export enthält die Tabellendefinitionen und alle Spalten in Primärschlüsselreihenfolge. Pro Tabelle werden die Zeilen gezählt und über ihre eindeutige Darstellung einschließlich NULL und Binärdaten wird eine SHA-256-Prüfsumme berechnet.
3. Der Runner speichert die komprimierte Sicherung verschlüsselt mit AES-256-GCM in einem privaten temporären Verzeichnis. Nach Schließen der Quellverbindung liest er die Sicherung zurück und prüft die Integrität. Eine verkürzte Testdatei und ein abweichender Kontext müssen in den Vorprüfungen scheitern.
4. Eine leere MySQL-Instanz mit deaktiviertem Netzwerk und temporärem Datenverzeichnis nimmt die Daten über einen lokalen Socket auf. Der Prüfer liest die Tabellen erneut und vergleicht Struktur, Anzahl und Prüfsumme. Er prüft zusätzlich jede Fremdschlüsselbeziehung auf verwaiste Einträge, führt CHECK TABLE aus und ruft für die aktiven ISINs den M2-Leseweg mit Prüfung der Herkunft auf.
5. Die Testkopie, der isolierte Container und der Einmalschlüssel sind auf den Lauf begrenzt. Es gibt kein Datenbankartefakt zum Herunterladen. Eine regelmäßige Sicherung mit getrennt verwahrtem Wiederherstellungsschlüssel und definierter Aufbewahrung muss separat belegt werden. Eine Rücksicherung auf Dogado oder ein Neustart des Collectors gehört nicht zu diesem Test.

Die [zweite Prüfung 50489156392](https://github.com/masterxfix/MOSA-2/actions/runs/50489156392) stoppte beim Vergleich der Tabellendefinitionen. [Lauf 50489417768](https://github.com/masterxfix/MOSA-2/actions/runs/50489417768) grenzte die Differenz auf die Spalte `event_kind` in `m2_market_trades` ein. Die Zählerstände der automatisch vergebenen IDs und die Reihenfolge der benannten Einschränkungen erklärten sie nicht. [Der folgende Lauf 50489632772](https://github.com/masterxfix/MOSA-2/actions/runs/50489632772) erkannte zusätzlich abweichende Spaltenmetadaten bei `m2_market_quote_levels.side`. [Lauf 50489860282](https://github.com/masterxfix/MOSA-2/actions/runs/50489860282) stoppte vor dem Import bei der Prüfung der Datenbankvorgaben. Der [gesonderte Metadatenabruf 50490114087](https://github.com/masterxfix/MOSA-2/actions/runs/50490114087) belegte `utf8` und `utf8_general_ci` für die Datenbank und eine ENUM-Spalte, daneben drei ENUM-Spalten mit `utf8mb4`. Bei der Übertragung wird die Bezeichnung `utf8` nach Prüfung der Zeichenbreite auf `utf8mb3` abgebildet. `utf8mb4` bleibt eigenständig. Der Import setzt die Datenbankvorgaben und die Zeichensätze und Sortierregeln der ENUM-Spalten ausdrücklich anhand der Quellmetadaten. Die abschließende Prüfung vergleicht Datentyp, Zeichensatz und Sortierregel je Spalte separat. Erst wenn diese Metadaten stimmen, gleicht der Prüfer die Schreibweise geerbter und expliziter Zeichensatzangaben in der Tabellendefinition an. Abweichende Werte, Definitionen oder Folgezähler brechen die Prüfung ab.

### Ergebnis der [Wiederherstellungsprüfung 50490278738](https://github.com/masterxfix/MOSA-2/actions/runs/50490278738)

Messzeit am 19.12.2026 um 13:59:38 Uhr MEZ (12:59:38 UTC). Die verschlüsselte Datei umfasste 83.475.419 Byte. Die Erfassung einschließlich Vorprüfung dauerte 17,23 s. Rücklesen, Wiederherstellen und Prüfen dauerten zusammen 44,31 s.

| Prüfung | Ergebnis |
|---|---|
| Migrationen | 9 |
| Struktur, CHECK TABLE und Inhaltsprüfsummen | 47 von 47 Tabellen |
| Zeilen im geprüften Bestand | 863.888 |
| Fremdschlüssel ohne verwaiste Einträge | 105 |
| Zeilen in m2_market_observations | 47.203 |
| Zeilen in m2_market_current | 102 |
| Aktive Titel mit geprüfter Kursherkunft | 25 |

Bei drei Tabellen unterschied sich die Schreibweise der Zeichensatzangaben. Die effektiven Spaltentypen, Zeichensätze und Sortierregeln stimmten überein. Die Testinstanz und die temporäre Datei wurden entfernt. Das Ergebnis gilt für den gemessenen Stand von Schema 9. M02.5 und der echte WAN-Verlust bleiben getrennte Prüfungen.

### M02.4a · Vorbereitung des nächsten Testfensters

Die aktualisierte Empfangsdatei und der erzeugte Pi-Block verwenden dieselbe neue Testkennung. Die Veröffentlichung allein öffnet kein Testfenster. Der erste gemeinsame Lauf prüft sechs neue Quittungen bei intakter Verbindung. Vor einem Eingriff am Anschluss muss der Chat unabhängig über Mobilfunk erreichbar sein. Pi und lokales Terminal bleiben im Heimnetz. Der Pi darf über den Hotspot keine Ersatzroute bekommen.

Der Beobachter für den anschließenden Ausfallversuch prüft im Abstand von zwei Sekunden die gespeicherten Meldungen. Bei mehr als 30 Sekunden ohne aktuelle Messung meldet er eine Kontaktlücke. Erst eine nach der Warnung erfasste, höchstens zehn Sekunden alte Meldung mit drei erfolgreichen Prüfungen zählt als Rückkehr. Die nachträgliche Auswertung verlangt eine durchgehende Zeitreihe, lokal erreichbares Gateway und zwei ausgefallene externe Prüfziele im betroffenen Zeitraum. Reihenfolge, Wiederholungen und Empfangszeiten werden gesondert geprüft. Der Befund betrifft die Verbindung des Pi zu den Prüfzielen. Eine genaue Fehlerstelle beim Anbieter lässt sich daraus nicht ableiten.

[Vorbereitung 50489997861](https://github.com/masterxfix/MOSA-2/actions/runs/50489997861) · Die Prüfung des Beobachters mit 108 Einträgen und einer wiederholten Übertragung lief mit simulierten Zeitpunkten. GET und POST ohne Anmeldung ergaben HTTP 401. Mit Anmeldung bestätigte Chrome den inaktiven Testempfänger. Die Bereitstellung startete keine Sitzung.

### M02.4a · Prüfung des neuen Pi-Blocks am 19.12.2026

[GitHub Actions 50490610133](https://github.com/masterxfix/MOSA-2/actions/runs/50490610133) · Der Pi 5 sendete mit dem aktualisierten [Messprogramm](https://github.com/masterxfix/MOSA-2/blob/8e03f5f08e8c6c26933165145336ef86223886c9/scripts/fixwan_normal_pi.sh) zwischen 14:12:13 und 14:12:38 Uhr MEZ sechs aufeinanderfolgende Messungen im Abstand von fünf Sekunden. Alle sechs Prüfungen des Gateways und alle zwölf externen Verbindungsprüfungen waren erfolgreich. Dogado bestätigte jede Sequenz genau einmal. Die Zeiten der Messung und des Eingangs stimmen auf die protokollierte Sekunde überein. Das Protokoll enthält weder Warnungen noch Duplikate.

Die lokale Abschlusszeile mit sechs geprüften Quittungen wurde am Pi bestätigt. GitHub Actions deaktivierte den Zugang anschließend. Der angemeldete Abruf in Chrome bestätigte den inaktiven Zustand. Der Anschluss blieb im gesamten Test verfügbar. Die beiden aktiven Netzwerkschnittstellen am PC beweisen für sich allein keinen vom Heimanschluss unabhängigen Internetzugang. Vor der getrennten Ausfallmessung den Chat über Mobilfunk absichern und MobaXterm über das Heimnetz mit dem Pi verbinden.

### M02.4a · Gemeinsame Messung im Heimnetz am 19.12.2026

Für diesen Lauf wurden der Pi-Block und der geschützte Empfänger mit einer [eigenen Testkennung bereitgestellt](https://github.com/masterxfix/MOSA-2/actions/runs/50491802657). Die Prüfsummen der beiden Dateien wurden vor der Freischaltung überprüft. Die lokale Messung und die Übertragung liefen getrennt. Der [Beobachter in GitHub Actions](https://github.com/masterxfix/MOSA-2/actions/runs/50491905093) las den privaten Eingang bei Dogado. Der Nutzer bestätigte vor dem Test den Mobilfunkzugang zum Chat auf dem Smartphone.

Die [unabhängige Startprüfung](https://github.com/masterxfix/MOSA-2/actions/runs/50492029311) bestätigte den Empfang der ersten sechs Messungen nach zwei Verbindungszeitüberschreitungen beim zusätzlichen Fernzugriff. Die Zeitüberschreitungen betrafen den Kontrollabruf und traten vor der festgestellten Kontaktlücke auf. Die Aufzeichnung begann um 14:18:58 Uhr MEZ. Maßgeblich sind die tatsächlichen Messungen mit laufender Nummer und lokaler Zeit. Die für die Generalprobe verwendeten Messnummern bilden keine Vorgabe für die Auswertung.

| Uhrzeit MEZ | Beobachtung auf Dogado | Beleg |
|---|---|---|
| 14:21:37 | 32 Einträge, alle drei Prüfungen jeweils erfolgreich. Letzter Messpunkt um 14:21:33 Uhr | [Abruf 1](https://github.com/masterxfix/MOSA-2/actions/runs/50492461625/attempts/1) |
| 14:22:44 | Weiterhin 32 Einträge, letzte Messung 71 Sekunden alt | [Abruf 2](https://github.com/masterxfix/MOSA-2/actions/runs/50492461625/attempts/2) |
| 14:23:59 | Weiterhin 32 Einträge, letzte Messung 146 Sekunden alt | [Abruf 3](https://github.com/masterxfix/MOSA-2/actions/runs/50492461625/attempts/3) |
| 14:28:19 | 108 Eingänge, keine doppelte Übertragung am Empfänger, Testzugang inaktiv | [Abruf 5](https://github.com/masterxfix/MOSA-2/actions/runs/50492461625/attempts/5) |

Der vierte zusätzliche Abruf erreichte Dogado nicht rechtzeitig. Die unabhängige Langzeitbeobachtung lief weiter. Für die zeitliche Einordnung zählen die im Empfänger gespeicherten Paare aus Messzeit und Eingangszeit. Die Uhrzeiten in dieser Tabelle und der Auswertung beziehen sich auf Europe/Berlin.

| Abschnitt | Messungen | Ergebnis |
|---|---:|---|
| 14:18:58 bis 14:21:33 | 1–32 | Gateway und beide externen Ziele erreichbar |
| 14:21:38 bis 14:26:58 | 33–97 | 65 lokale Messungen mit erreichbarem Gateway und zwei nicht erreichbaren externen Zielen |
| 14:27:03 bis 14:27:53 | 98–108 | Alle drei Ziele wieder erreichbar |

**Kontakt und Rückkehr.** Die Warnung erschien um 14:22:05 Uhr. Zu diesem Zeitpunkt belegten die ausbleibenden Meldungen einen Kontaktverlust. Erst die Nachlieferung zeigte, dass der Pi weiterlief und bei allen 108 Prüfungen sein LAN-Gateway erreichte. Jedes externe Ziel war bei 43 von 108 Messungen erreichbar. Beide fielen bei denselben 65 Messungen aus. Der Fünf-Sekunden-Takt grenzt die Dauer der beobachteten Störung auf etwa 5 Minuten und 25 Sekunden ein. Die exakten Zeitpunkte des Ziehens und Einsteckens des Kabels lassen sich daraus nicht ablesen.

**Nachlieferung.** Die 65 gespeicherten Messungen trafen zwischen 14:27:02 und 14:27:06 Uhr bei Dogado ein. Die älteste Meldung war beim Eingang 324 Sekunden alt. Der Empfänger verzeichnete 108 eindeutige Nummern und keine erneute Einlieferung bereits bestätigter Nummern. Verbindungsversuche ohne Serverkontakt sind darin nicht enthalten. Die Entwarnung folgte um 14:27:08 Uhr nach Eingang der aktuellen Messung Nr. 98 mit drei erfolgreichen Prüfungen. Es blieb bei einer Warnung und einer Entwarnung im GitHub-Actions-Protokoll.

**Rückweg.** Der Nutzer bestätigte die wiederhergestellte Internetverbindung. Nach dem Neustart des PCs war die Terminalausgabe in MobaXterm nicht mehr sichtbar. Die schreibgeschützte Abfrage auf dem Pi für den Lauf `m024a-35a0290ba3c5` ergab `(108, 108, 0)`. Der Pi hat alle 108 Messungen erfasst, zu jeder eine passende Quittung gespeichert und keine Übertragung mehr offen. Das Ergebnis stimmt mit den 108 eindeutigen Eingängen bei Dogado überein. Damit ist M02.4a für diesen Test in beide Richtungen abgenommen. Der Beobachter bestätigte die Deaktivierung um 14:28:06 Uhr. Die unabhängige Kontrolle um 14:28:19 Uhr las die abgelaufene Sitzung erneut aus.

**Abgrenzung.** Dieser Test belegt das Verhalten des befristeten Pi-Programms und des Testempfängers. Er lokalisiert keine Fehlerstelle beim Anbieter. Für den Dauerbetrieb bleiben insbesondere die Verfügbarkeit des externen Beobachters, das Meldeziel und die Schwellwerte zu prüfen. Der automatische Wiederanlauf des Markt-Collectors ist eine eigene Aufgabe in M02.5.

#### Lokaler Nachweis bei geschlossener Terminalsitzung

Die Messungen liegen im Benutzerverzeichnis des Pi. Bei Verlust der Terminalausgabe auf dem PC zuerst im selben Pi-Konto den gespeicherten Stand prüfen. Der folgende Aufruf öffnet die Datei dieses Laufs ausschließlich zum Lesen. Die Reihenfolge der Ausgabe ist Messungen, geprüfte Quittungen, offene Übertragungen.

```bash
python3 -IB - <<'PY'
from pathlib import Path
import sqlite3

run = "m024a-35a0290ba3c5"
path = Path.home()/".local/state/mosa2/fixwan"/(run+"-replay")/"measurements.sqlite"
db = sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)
assert db.execute("SELECT run,mode FROM session WHERE id=1").fetchone() == (run,"replay")
print(db.execute("SELECT count(*),count(received),count(*)-count(received) FROM queue").fetchone())
db.close()
PY
```

Das vollständige Ergebnis lautet `(108, 108, 0)`. Fehlt eine Quittung, zunächst Nummer und Messzeit mit dem Serverprotokoll abgleichen. Eine erneute WAN-Unterbrechung kann die fehlende Quittung des früheren Laufs nicht nachweisen.

**Projektüberblick.** [Veröffentlichung 50494122258](https://github.com/masterxfix/MOSA-2/actions/runs/50494122258) bestätigte beide Dateien nach dem Hochladen per SHA-256. Der [isolierte Chrome-Test 50494267830](https://github.com/masterxfix/MOSA-2/actions/runs/50494267830) prüfte die Projektdateien bei 390 und 1.920 Pixeln Breite. Beim Aufruf und beim Zurückwechseln von Home waren sechs von acht Punkten erledigt, M02.5 aktiv und der Gelbe Zettel zugeklappt. Der isolierte Test misst keine Ladezeit auf Dogado.

## M02.5 · Automatischer Wiederanlauf des Kurs-Collectors · 19.12.2026

**Befund.** Der [lesende Abgleich 50494804866](https://github.com/masterxfix/MOSA-2/actions/runs/50494804866) bestätigte den einzelnen Minutenjob, die aktive Einstiegsdatei und 24 Berichte desselben Releases. Der bisherige Ablauf schrieb den nächsten Listenplatz bereits bei der Auswahl. Ein Prozessabbruch vor dem Speichern übersprang den offenen Titel bis zur nächsten Runde.

**Korrektur.** Der Collector bestimmt den nächsten Listenplatz zunächst im Speicher. Erst wenn die Verarbeitung des Titels zurückkehrt und die MySQL-Verbindung noch die Scheduler-Sperre hält, ersetzt er die geschützte Positionsdatei atomar. Ein regulär beendeter Versuch ohne verwertbaren Kurs lässt die Runde weiterlaufen. Die geordnete Liste der aktiven Titel, das Dateiformat und die bestehende Dublettenprüfung bleiben unverändert.

### Isolierter Nachweis

Der [erste Prüflauf 50495076314](https://github.com/masterxfix/MOSA-2/actions/runs/50495076314) prüfte die Fortsetzung nach vier harten Prozessabbrüchen. Im [zweiten Prüflauf 50495330063](https://github.com/masterxfix/MOSA-2/actions/runs/50495330063) war der Folgelauf vor jedem Abbruch auf vier Sekunden später angesetzt. Der erste Titel war bereits verarbeitet. Im zweiten Titel wartete der Testprozess an der jeweiligen Prüfstelle. Ein konkurrierender Aufruf durfte weder den Listenplatz noch die Berichte verändern. Anschließend beendete der Test nur seinen eigenen PHP-Kindprozess mit SIGKILL. Die Datenbank gab die Sperre frei. Der vorgemerkte Folgelauf setzte jeweils beim offenen zweiten Titel an. Der Test setzte keine Position und keine Daten zurück.

| Zeitpunkt des Abbruchs | Ergebnis beim nächsten Versuch |
| --- | --- |
| Beim Abruf | Der offene Kurs wurde einmal gespeichert. |
| In der offenen Transaktion | MySQL verwarf den unbestätigten Eintrag. Der nächste Versuch speicherte ihn einmal. |
| Nach dem Speichern des Kurses, vor der Aktualisierung von Current | Der bestehende Eintrag behielt seine ID. Current wurde mit diesem Ursprung verknüpft. |
| Nach der Aktualisierung von Current, vor dem Fortschreiben der Position | Die Wiederholung erkannte den unveränderten Kurs. Die Verarbeitung ging zum nächsten Titel über. |

Vier Testtitel mit vier Marktzeitpunkten ergaben genau 16 Einträge. Alle Preise und ursprünglichen IDs blieben erhalten. Nach jeder Runde hatten 4 von 4 aktuellen Kursen den passenden Ursprung einschließlich Handelszeit, Erfassungszeit und Prüfsumme. Die 111 Szenarien zur Quellenauswahl und die Tests der Rotation bestanden ebenfalls.

**Reproduzierbarkeit.** Der Actions-Workflow `m2-collector-recovery.yml` ist manuell und bei Änderungen an den betroffenen Dateien ausführbar. Er verwendet MySQL 8.0.46 mit den neun M2-Migrationen und einer leeren, temporären Datenbank. Nur in einer Testkopie werden der Verbindungsaufbau und die Anbieterantworten ersetzt, externe Folgeaufgaben einschließlich der Volumenberechnung ausgelassen und die Haltepunkte eingefügt. Sperre, Kursverarbeitung, Schreiblogik, Current und Fortschrittsdatei durchlaufen den M2-Code. Der Test benötigt keine Hosting-Zugänge.

**Grenzen.** Der Nachweis gilt für die Kursrotation bei stabiler Titelliste. M2 fragt den offenen Titel erneut ab. Ein inzwischen verschwundener Anbieterstand lässt sich dadurch nicht rekonstruieren. Ein regulärer Versuch ohne verfügbaren Kurs und ein abgebrochener Versuch sind getrennte Fälle. Die vier Sekunden sind ein Testintervall. Auf der Testumgebung ruft der Minutenjob den Collector auf.

### Regulärer Minutenjob auf der M2-Testumgebung

[Veröffentlichung und Abgleich 50495517510](https://github.com/masterxfix/MOSA-2/actions/runs/50495517510) prüfte die 97 privaten Dateien des aktiven Pakets gegen `689f7ad25ddf2b5d67e08b623c9404fc39f4c858` und las alle 97 Dateien der neuen Fassung zurück. Der einzelne Minutenjob verwendet seitdem `0c4da302b9e23251add5a8a3a42e245d8cacad01`. Der Zeitplan blieb unverändert. Auf Dogado wurde kein Prozess abgebrochen.

**Paket für spätere Vergleiche.** Allein `scripts/market_collector/mosa_tick.php` wurde aus der geprüften Revision übernommen (SHA-256 `79ea4645605a1e47ee34b1bb7e6ddb3ed9fb671adb3f7199bae3dee49dc7ff56`). Die anderen 96 Dateien stammen aus dem vorherigen Paket. Insbesondere blieben `api/market_day_volume.php` und `api/market_volume_batch.php` privat auf dem bisherigen Stand. Beide Dateien unterscheiden sich vom Git-Stand der neuen Revision. Beim nächsten Paketvergleich diese Herkunft berücksichtigen. Keine Volumenänderung, zusätzliche Aufgabe oder Schemaänderung durch diesen Wechsel.

- Am 19.12.2026 von 14:58:01 bis 15:02:11 Uhr MEZ erfassten fünf reguläre Durchläufe jeweils fünf Titel. Ab dem letzten Titel des Vorgängers war die Reihenfolge lückenlos. Die Zeitfenster überschnitten sich nicht.
- Alle 25 aktiven Titel hatten vor und nach der Runde den passenden Kursursprung. Bei den aktuellen Kursen gab es keinen Rückschritt und keine neue Dublette.
- Die Quellendienste antworteten 125-mal mit HTTP 200. Kein neuer Kurs wurde veröffentlicht. Der letzte gültige Stand blieb erhalten. Diese Prüfung umfasst keinen neuen Live-Schreibvorgang.

**Ergebnis.** M02.5 ist für den vereinbarten isolierten Wiederanlauf bestanden. Für M02.7 bleibt die Kontrolle beim ersten neuen Anbieterkurs offen. Handelszeit, gespeicherte Beobachtung, Current und Anzeige müssen übereinstimmen. Fehlerraten, Kursalter und Laufabstände über mehrere Handelstage messen und den Meldeweg gesondert absichern.

**Projektüberblick.** [Veröffentlichung 50496410176](https://github.com/masterxfix/MOSA-2/actions/runs/50496410176) brach beim ersten Versuch wegen eines SFTP-Timeouts vor dem Hochladen ab. Beim zweiten Versuch stimmten die SHA-256-Prüfsummen beider veröffentlichten Dateien. In Chrome zeigten der Rückweg aus den Marktdaten und der direkte Aufruf sieben von acht erledigten Punkten, M02.5 auf OK, M02.7 aktiv und den Gelben Zettel zugeklappt. Die Marktdaten mit 25 Titeln luden in 1,51 s. Der Projektüberblick benötigte 1,09 s beim Zurückwechseln und 215 ms beim erneuten Aufruf. Das sind Einzelmessungen.

## M02.7 · Vorbereitung des Dauerbetriebs · 19.12.2026

**Start am 21.12.2026 um 00:00 Uhr MEZ.** Der eigene Minutenjob der M2-Testumgebung wird in der ersten Minute aktiv. Der Collector bleibt der einzige Kursabruf. Der Beobachter fragt keine Anbieter ab, verwendet das vorhandene M2-Lesekonto, liest die privaten Zustandsberichte und schreibt ausschließlich seine eigene Messreihe außerhalb des Webverzeichnisses. Die Messung benötigt weder einen geöffneten Browser noch den Pi oder einen laufenden Chat. Die Zeitwerte werden als Unix-Zeit gespeichert und nach Europe/Berlin ausgewertet.

### Was M2 erfasst

| Messung | Takt und Bedeutung |
| --- | --- |
| Collector | Jede Minute. Alter des letzten gültigen Berichts, Startabstände aus dem privaten Laufprotokoll, Anzahl der Abrufe, HTTP-Fehler, fehlende Kurse, Schreib- und Volumenfehler getrennt. Nur neu beobachtete Läufe zählen. |
| Kurse und Volumen | Je Minute und aktivem Titel. Abgleich von Current mit dem gespeicherten Ursprung samt ID, Marktzeit, Erfassungszeit, Quelle, Route und Prüfsumme. Je Handelsplatz werden Marktzeit, Erfassung, Stückzahl und Abdeckung protokolliert. Die Tagesstände werden nicht aufsummiert. |
| Datenabruf | Der bereitgestellte Marktdatenleser wird mit der normalen registrierten Ansicht über PHP auf dem Server ausgeführt. Alle fünf Minuten, zusätzlich werktags von 08:45 bis vor 09:30 Uhr Berliner Zeit und von 08:30 bis einschließlich 10:30 Uhr New Yorker Zeit jede Minute. Zusätzliche Abgleiche bei neuen Tageskursen bis zum ersten bestätigten Treffer und nach einer Störung. |
| Frühester bestätigter Tageskurs | Der erste in einer Stichprobe bestätigte neue Tageskurs wird mit dem Kurs der registrierten Ansicht verglichen. Ist die Ansicht inzwischen weiter, zählt das als Fortschritt. Zwischen zwei Stichproben können weitere Kurse eingegangen sein. |
| Unabhängige Kontrolle | GitHub Actions prüft den geschützten HTTPS-Endpunkt, den Zeitplan, die Programmdatei und das Alter der Messreihe. Ein HTTP-401 mit Basic-Anmeldeaufforderung belegt nur die Erreichbarkeit. Die unabhängige Prüfung der Messreihe nutzt den autorisierten privaten Leseweg. |

Die Uhrzeitfenster sind Messzeiten. US-Vergleiche berücksichtigen die Sitzungstage aus dem vorhandenen M2-Kalender. Für Deutschland ist das Zeitfenster allein kein Nachweis eines Handelstages. Tageskursalter, Zeit seit dem letzten Bericht und Verzögerung zwischen Handelszeit und Empfang getrennt bewerten. Wochenendstände lösen allein keinen Fehler aus.

### Betrieb und Grenzen

Die privaten Stundenarchive enthalten komprimierte Messwerte je Minute. Doppelte Minuten werden verworfen. Die Zeitzone im Dateinamen trennt die beiden Stunden bei der Umstellung auf Winterzeit. M2 bewahrt den heutigen und die 20 vorherigen Kalendertage auf. Vor dem Start bleiben die automatischen Tests in einer separaten Bereitschaftsdatei. Proben des Archivformats werden in einem temporären Verzeichnis gelesen und danach entfernt.

[GitHub Actions · M2 operations report](https://github.com/masterxfix/MOSA-2/actions/workflows/m2-operations.yml) ist manuell sowie sechsmal täglich um 00:37, 07:37, 09:37, 14:37, 16:37 und 22:37 UTC eingeplant. Eine verzögerte Ausführung ändert den Messbeginn auf Dogado nicht. Die Übersicht enthält den Vortag und den laufenden Berliner Tag bis zur letzten vollen Minute. Das Protokoll enthält aggregierte Werte. Die Chrome-Probe rendert die Marktdatentabelle im isolierten Browser mit dem aktuellen Ergebnis des Lesers und seiner gemessenen Serverzeit. Webübertragung, Zusatzindizes und persönliche Depotberechnungen sind nicht Bestandteil dieser Probe. Ein echter Aufruf über den angemeldeten Browser bleibt eine gesonderte Prüfung.

Warnung und Entwarnung entstehen beim Zustandswechsel in der lokalen Messreihe. Der Grenzwert von 180 Sekunden ist vorläufig. Er beschreibt keine zugesicherte Benachrichtigungszeit. GitHub Actions bleibt der Meldeweg. Keine externe Nachricht. Vor der Abnahme normale Laufabstände über mehrere Handelstage auswerten, die erste neue Kurszuordnung bis in die sichtbare Tabelle prüfen, die Volumenprofile und den Tageswechsel kontrollieren und den Meldeweg mit dem gewählten Grenzwert testen.

### Nachweise vor Messbeginn

- [Erste Aktivierung 50497433062](https://github.com/masterxfix/MOSA-2/actions/runs/50497433062). Zwei automatische Abfragen zur vollen Minute benötigten 667,32 und 1.906,84 ms. Beide ordneten 25 von 25 Kursen korrekt zu.
- [Versetzte Messung 50497869418](https://github.com/masterxfix/MOSA-2/actions/runs/50497869418). Der bestehende Kursjob blieb unverändert. Der einzelne Beobachter startet über Cron und misst frühestens zur Sekunde 25. Die automatischen Proben um 15:18:25 und 15:19:25 MEZ benötigten 547,60 und 454,61 ms für den registrierten Abruf. Bei beiden Proben stimmten 25 von 25 Kurszuordnungen und der jeweils 15 Sekunden alte Bericht war gültig. Beide temporären Messarchive ließen sich nach dem Speichern wieder einlesen. Zwei Proben belegen die Funktion. Ein Lastvergleich über mehrere Handelstage steht aus.
- Die private Fassung stammt aus `851e474702a8da5814fd3280090f8a355567e153`. SHA-256 von `scripts/m027/monitor.php` ist `09deb2c7ec85384e73f32f1abd7921ab96269a6ae90f24919d38340ef29482d6`. Der befristete Workflow zur Aktivierung wird nach der Abnahme entfernt.
- Die erste isolierte Chrome-Probe lief wegen der Prüfung am falschen Seitenelement in einen Timeout. [Kontrolle 50498115151](https://github.com/masterxfix/MOSA-2/actions/runs/50498115151) und [Wiederholung 50498376661](https://github.com/masterxfix/MOSA-2/actions/runs/50498376661) prüften das tatsächlich geladene Element. Beide zeigten 25 Zeilen, in 1.180 und 1.150 ms. Die zugehörigen separaten Abrufe auf dem Server bestätigten alle 25 Zuordnungen. Fünf Auswertungstests prüften unter anderem einen simulierten Montag mit 1.440 Minuten, eine gezielt fehlende Minute, einen während der Auswertung eintreffenden Messwert, die US-Feiertage und die Zeitumstellung.
- [Projektüberblick 50498209604](https://github.com/masterxfix/MOSA-2/actions/runs/50498209604). Nach Rücklesen beider Dateien in Chrome geprüft. Beim ersten Rückweg aus den Marktdaten erschien eine Zeit von 2,02 s. Die Wiederholungen ergaben 187 und 171 ms. Der genaue Anteil von Netzwerk und Bildaufbau am ersten Messwert lässt sich nachträglich nicht bestimmen.
- [Einheitliche Zeitmessung 50498671265](https://github.com/masterxfix/MOSA-2/actions/runs/50498671265). Alle sechs Ansichten warten wie die Marktdaten auf das Dokument, die Daten und den ersten abgeschlossenen Bildaufbau. Bei verfügbarer MessageChannel-Schnittstelle entfällt das Warten auf ein zweites Animationsbild. Der Test mit 2,35 s künstlicher Verzögerung zählt die Wartezeit weiterhin vollständig mit. Sieben Dateien zurückgelesen und per SHA-256 abgeglichen. In angemeldetem Chrome benötigten der direkte Projektüberblick 138 ms, die Marktdaten mit 25 Titeln 1,48 und 1,06 s, die Wochenanalyse 550 ms, AI 79 ms, Home 1,03 s und Doku 996 ms. Der Rückweg zur Übersicht dauerte von der Wochenanalyse aus 995 ms und von den Marktdaten aus 1,08 s. Bei allen Prüfungen blieb M02.7 aktiv und der Gelbe Zettel zugeklappt. Dies sind Einzelmessungen vor dem Handelsbeginn.

### Grafischer Gesundheitsmonitor · 19.12.2026

[Projektüberblick › Gesundheitsmonitor](https://mosa2-test.scharwerk.de/gesundheitsmonitor.html) liest die vorhandenen Betriebsdaten. Der Aufruf löst weder Messungen noch Anbieterabrufe aus. Der Messjob, die Schreibrechte und der Pi bleiben unverändert. `api/health.php` liefert aggregierte Zähler, Zeitwerte und Platznamen. Wertpapierkennungen, Depotstände, Einzeldokumente und interne Fehlertexte bleiben auf dem Server. Die Platzbezeichnungen übernimmt der Seitengenerator aus der gemeinsamen Marktmetadatei.

- **Jetzt.** Alle 60 Sekunden aktualisiert die geöffnete Ansicht das letzte Lebenszeichen und höchstens 24 Sammlerläufe. Der Zeiger zählt mit der seit dem letzten erfolgreichen Abruf vergangenen Zeit weiter. Das ist das Alter der letzten bekannten Meldung. Bei einem Abruffehler bleibt der letzte Stand gekennzeichnet. Die neue Ansicht beendet beim Verlassen ihre Timer und Abrufe.
- **Handelsplätze.** Ein lesender Zugriff zeigt je Platz die letzte gemeldete Sitzung der letzten sieben Kalendertage. Pro Titel und Platz zählt die letzte gespeicherte Volumenmeldung. Der Abstand vom Marktzeitpunkt zur Erfassung enthält auch spätere Bestätigungen oder Handelspausen. Er eignet sich nicht als Messwert für die Netzwerklaufzeit.
- **Verlauf.** Zuerst bleibt die stündliche Probe außerhalb der Messreihe. Ab 21.12.2026 zählt die Übersicht wie der Betriebsbericht nur abgeschlossene Berliner Minuten. Die letzte Einzelprobe kann neuer sein. Der Tageswähler lädt je Aufruf höchstens einen Tag aus dem 21-Tage-Archiv. Leere und beschädigte Stunden können die Abdeckung nicht verbessern. Die Stundenansicht zählt HTTP- und Kursfehler zum Zeitpunkt ihrer Prüfung. Der Betriebsbericht ordnet die Anbieterabrufe nach deren Startzeit zu. Bei einem Stundenwechsel kann die Zuordnung entsprechend abweichen. P95 verwendet den Rang aufgerundet aus 0,95 × Anzahl.
- **Bedeutung.** Die Quote beschreibt die gemessenen Minuten ohne festgestellte Warnung oder Fehler. Daneben stehen Messabdeckung und Lücken. Ein erfolgreich abgerufener Kursbestand kann am Wochenende unverändert bleiben. Die Sicht von außen und die Benachrichtigung bei einem WAN-Ausfall sind eigenständige Prüfungen.

[Erstveröffentlichung 50508769029](https://github.com/masterxfix/MOSA-2/actions/runs/50508769029) und [Endprüfung 50509120213](https://github.com/masterxfix/MOSA-2/actions/runs/50509120213) mit Sicherung und SHA-256-Rücklesen auf der Testseite. Nach Korrektur der Datumsnamen im isolierten PHP-Test bestanden `php tests/test_health.php`, `python3 -B tests/health_browser.py` und `node tests/market_ready_check.cjs`. Chrome prüfte sechs Breiten zwischen 320 und 1.920 Pixeln, den Wechsel zur Tagesansicht, einen Archivwechsel, veraltete Meldungen, fehlgeschlagene Abrufe und die Navigation. Die reine Auswertung eines synthetischen Tages mit 1.440 Messungen und 216.000 Volumeneinträgen dauerte auf dem Prüfrechner 125 ms.

In Chrome auf der Testseite um 17:10 Uhr MEZ standen 24 Läufe mit 100 % erfolgreichen HTTP-Antworten, sechs Handelsplätze und vier Probeläufe. Die letzte Probe um 17:00:25 Uhr bestätigte 25 von 25 Zuordnungen. Datenbank 5,05 ms und Marktdatenabruf rund 434 ms. Für den 18.12. enthielt Frankfurt 25 Volumenmeldungen ohne Abschlussbestätigung, Tradegate 23 bestätigte von 24 und Xetra 7 von 7. Die endgültige Prüfung bleibt offen.

| Chrome auf der Testseite | Gemessene Ladezeit einschließlich Daten |
|---|---:|
| Gesundheitsmonitor direkt / beim Zurückwechseln | 172 / 112 und 139 ms |
| Marktdaten mit 25 Zeilen | 1,27 s |
| Wochenanalyse | 1,08 s |
| AI | 77 ms |
| Home | 136 ms |
| Doku | 75 ms |
| Projektüberblick vor / nach der redaktionellen Ergänzung | 89 / 103 ms |

[Projektüberblick 50509447466](https://github.com/masterxfix/MOSA-2/actions/runs/50509447466) aktualisiert und in Chrome geprüft. Sieben von acht Punkten erledigt, M02.7 aktiv, Gelber Zettel geschlossen. Die Standzeit im geöffneten Monitor wechselte automatisch zur nächsten Minute.

Am 21.12. abgeschlossene Minuten für denselben Zeitraum mit dem Betriebsbericht vergleichen. Den ersten neuen, vollständig zugeordneten Tageskurs gesondert prüfen. M02.7 bleibt bis zur Auswertung mehrerer realer Handelstage in Arbeit.

### Speicher und Wachstum · 19.12.2026

[Installation 50517259411](https://github.com/masterxfix/MOSA-2/actions/runs/50517259411) hat die bisherige M02.7-Minutenmessung und die Prüfsumme ihres aktiven Skripts vorab verglichen. Der Kursjob und das Messskript laufen unverändert weiter. Die eigenständige private Fassung von `scripts/m027/storage.php` stammt aus `7e1a6da72c3cec593226f802a82b455abd1b31b6`. SHA-256 `b8df4116cbc15dacf3ef5a22372c2e4278ec693f807767e310b082bdfe393550`. Ein einzelner zusätzlicher Zeitplaneintrag startet die Messung zu Minute 28 und 59. Die Datenbankabfrage beginnt frühestens zur Sekunde 42. Vorabprüfung, Zeitplan und automatischer erster Schreibvorgang wurden zurückgelesen.

Die Messung verwendet die bestehende M2-Lesekennung mit einer Nur-Lese-Transaktion. Sie schreibt ausschließlich eine private, atomar ersetzte Datei in `periodic/storage/data/usage.json`. Die Datei enthält den jeweils letzten Stand von maximal 400 Berliner Kalendertagen sowie die fünf aktuell größten Tabellen. Bei beschädigter Datei bricht die Aufzeichnung ab und überschreibt sie nicht. Nach 65 Minuten wird der Stand im Monitor als veraltet markiert. Der geschützte Monitor liest für das Diagramm höchstens 32 Kalendertage. Die Oberfläche löst keine zusätzliche Datenbankabfrage für die Speichermessung aus.

| Erste automatische Probe am 19.12.2026 um 18:28:42 MEZ | Ergebnis |
|---|---:|
| Tabellen | 47 |
| Tabellendaten einschließlich gruppierter Indizes | 200.376.320 Byte |
| Zusätzliche Indizes | 222.380.032 Byte |
| Eindeutige verknüpfte Marktdatenarchive | 403.340 |
| Komprimierte Dateien | 327.337.975 Byte |
| Datenbank und Archiv zusammen | 750.094.327 Byte |
| Laufzeit der Hintergrundmessung | 1.303 ms |

MySQL liefert eine Schätzung über die aktuelle Tabellenstatistik mit deaktivierter Zwischenspeicherung für diese Sitzung. Der Archivwert summiert die hinterlegte komprimierte Größe je eindeutigem Ablageschlüssel einmal. Die Anzeige beschreibt diese beiden Bestandteile von M2. Die Größen anderer Datenbanken, sonstige Dateien, Dateisystemblöcke, Hostingkontingent und Mail bleiben außerhalb der Messung. Die abweichenden Angaben aus oneHome und Plesk sind keine Grundlage für eine Restlaufzeit des Tarifs.

Ein um 23:59 Uhr beobachteter Stand schließt den Berliner Tag ab. Nur aufeinanderfolgende vollständige Abschlüsse liefern Tagesdifferenzen. Ein Handelstag ist ein Montag bis Freitag mit mindestens einer an diesem Tag datierten und neu gespeicherten Kursbeobachtung. Die Handelstagsanzeige mittelt ausschließlich verfügbare Differenzen solcher Tage. Die Projektion setzt die mittlere Nettoänderung aus 7 bzw. 30 durchgehenden Kalendertagen für 30 Tage fort. Bei unvollständiger Reihe, veraltetem Stand, fehlendem Messbestandteil oder rechnerisch negativer zukünftiger Größe bleibt die Prognose offen.

Bei durchgehender Aufzeichnung erste vollständige 7-Tage-Reihe am 26.12.2026 und 30-Tage-Reihe am 18.01.2027 jeweils ab 23:59 Uhr MEZ. Vorher mit getrennten Testdaten geprüft. Die Live-Abnahme mehrerer Handelstage bleibt Teil von M02.7.

[Erste Ansicht 50517746024](https://github.com/masterxfix/MOSA-2/actions/runs/50517746024), [Tabellendetails 50518155764](https://github.com/masterxfix/MOSA-2/actions/runs/50518155764) und [Projektstand 50518601798](https://github.com/masterxfix/MOSA-2/actions/runs/50518601798) jeweils mit Sicherung und SHA-256-Rücklesen auf der Testseite. In Chrome geprüfte Ladezeiten einschließlich Daten Gesundheitsmonitor 200 ms und beim erneuten Aufruf 168 ms, Marktdaten 1,46 s, Wochenanalyse 558 ms, Home 107 ms, AI 133 ms und Doku 119 ms. Projektüberblick nach dem redaktionellen Abgleich 150 ms, beim Rückweg vom Monitor 130 ms. Die Zeitleiste zeigt M02.7 als aktiv und sieben von acht Punkten als erledigt.

Wiederholbare Prüfungen im Projekt mit PHP, Node.js und der Testumgebung von GitHub Actions

- `php tests/test_storage_cli.php` für Rangfolge, Tagesgrenze, Aufbewahrung und Schutz vor beschädigten Daten.
- `PYTHONPATH=scripts python3 -B tests/test_storage_cron.py` mit den Abhängigkeiten aus `scripts/requirements-deploy.txt` für die Isolation des Zeitplaneintrags.
- `php tests/test_storage_api.php` prüft die freigegebenen Felder, veraltete Messungen und die Trennung von Test- und Echtzeitansicht.
- `node tests/storage_trend.cjs` für beide Zeitfenster, Komponenten, Handelstage, fehlende Tage und Rückgänge.
- `python3 -B tests/health_browser.py` mit Playwright und Chrome für die simulierte Tagesansicht, Zeitraum- und Tabellenwahl, Fehlerzustände und sechs Bildschirmbreiten.

### Kapazität und Reserven · 19.12.2026

Die M2-Datenbank und die Archivgrößen kommen weiterhin aus dem automatischen Messjournal. Die Vertragswerte wurden separat aus den beiden angemeldeten Ansichten von WEB M 3.0 abgelesen. In der Testumgebung ist kein automatischer Abruf der Paketstatistiken angebunden. Ein Klick auf „Aktualisieren“ liest die in M2 hinterlegte Ablesung. Das Datum der Ablesung bleibt sichtbar, ab dem achten Tag erscheint ein Altershinweis.

| Quelle am 19.12.2026 | Grenze | Belegt | Frei | Anteil der M2-Referenz am gemeldeten Verbrauch |
|---|---:|---:|---:|---:|
| Plesk · Statistiken | 150 GB | 18,3 GB | 131,7 GB | ca. 4,10 % |
| oneHome · Ressourcenverbrauch | 150 GB | 7,58 GB | 142,42 GB | ca. 9,90 % |

Die Anzeigen beziehen sich auf dasselbe Paket. Plesk meldete für den Dienst Datenbanken allein 15,7 GB. Die Differenz von 10,72 GB beim Gesamtwert bleibt offen. Beide Ansichten führen fünf Datenbanken, oneHome nennt 50 Plätze. Die 45 übrigen Plätze sagen nichts über eine Größenbeschränkung je Datenbank aus.

**Rechenweg** Die Größen werden für den Vergleich mit einer Milliarde Byte je GB umgerechnet. M2 erfasste bei der Referenzmessung 750.094.327 Byte, rund 0,50 % des Limits. Die Anteile sind Näherungswerte, da Einheit, Aktualisierungszeit und Zuordnung der Dienste in beiden Ansichten abweichen können. Das M2-Modell bildet für jede Quelle die Differenz zwischen aktueller M2-Messung und der M2-Referenz und addiert sie zum jeweiligen Paketstand. Bei gleichbleibender sonstiger Nutzung ergibt sich je Quelle eine Modellreserve. M2 teilt diese durch den durchschnittlichen Nettozuwachs je Kalendertag der letzten 7 oder 30 vollständigen Tagesabstände, unabhängig von der Wahl des Speicherbereichs. Volle Monate werden mit 30,4375 Tagen angesetzt. Über zehn Jahre erscheint nur eine Untergrenze. Ein fehlender Zeitraum, veraltete Messwerte und ausbleibender Zuwachs lassen die Zeit offen. Die Schätzung ist keine Vorhersage des tatsächlichen Vertragsverbrauchs.

**Warnungen** Ab 70, 85 und 95 Prozent kennzeichnen Text und Farbe die Auslastung. Das entspricht 105 GB, 127,5 GB und 142,5 GB. Ab 100 Prozent wird die Reserve mit null angegeben. Die Warnungen erscheinen in der Ansicht. Es wird keine externe Nachricht verschickt.

**Ablesung erneuern** Am selben Berliner Tag beide Paketwerte und die zeitlich passende vollständige Summe aus dem privaten M2-Journal prüfen. Das Feld `m2Bytes` trägt die Summe aus `data`, `indexes` und `archive` in Byte. Die erlaubten Felder stehen in `HOSTING_READING` in `api/health_capacity.php`. Ein geprüfter gemeinsamer Stand kann als private JSON-Datei unter `periodic/storage/data/capacity.json` mit Modus 0600 atomar bereitgestellt werden. Die Datei enthält ausschließlich die sieben Werte der Ablesung. Keine Kennwörter, Kontonamen oder Sitzungsdaten übernehmen. Bei unlesbarer oder ungültiger Datei wird der ursprüngliche datierte Ersatzstand angezeigt und die Modellrechnung ausgesetzt. Der öffentliche Leseweg bietet keine Schreibfunktion.

**Prüfungen** `php tests/test_health_capacity.php` deckt die private Datei, zulässige Felder und Fehlersituationen ab. `node tests/health_capacity.cjs` prüft Schwellen, Zu- und Abnahme, Doppelzählung, Laufzeit und fehlende Werte. `tests/health_browser.py` prüft die Umschaltung und Warnungen in Chrome mit isolierten Daten.

[Kapazitätsanzeige 50520268550](https://github.com/masterxfix/MOSA-2/actions/runs/50520268550) und [Projektüberblick 50520589377](https://github.com/masterxfix/MOSA-2/actions/runs/50520589377) auf der Testseite gesichert und nach dem Hochladen mit SHA-256 abgeglichen. In Chrome die getrennten Ansichten, beide Zeiträume und die Navigation geprüft. Der Gesundheitsmonitor zeigte beim nächsten automatischen Stand um 18:59 Uhr 715,4 MiB nach 715,3 MiB um 18:28 Uhr. Die Pegel im Modell reagierten auf die Differenz. Beim Zurückschalten waren die unveränderten abgelesenen Werte wieder sichtbar. Die Datumsangaben für die ersten 7 und 30 vollständigen Tagesabstände wechselten mit dem Zeitraum. Der Rückweg bestätigte 7 von 8 Punkten und M02.7 in Arbeit.

Gemessene Ladezeiten in Chrome einschließlich Datenabruf

| Seite | Ladezeit |
|---|---:|
| Gesundheitsmonitor | 258 ms, erneut 170 ms |
| Marktdaten | 1,04 s |
| Wochenanalyse | 509 ms |
| AI | 115 ms |
| Home | 141 ms |
| Doku | 83 ms |
| Projektüberblick | 151 ms, nach dem Abgleich 161 ms und beim Rückweg 133 ms |

### Anordnung im Gesundheitsmonitor · 19.12.2026

Die Standardansicht beginnt mit den Gesundheitsanzeigen. Darunter folgen Kapazität und Reserven, anschließend Sammler und Handelsplätze in einer gemeinsamen Zeile, der Systemverlauf und Speicher und Wachstum. Die Hilfe bleibt unter den Messbereichen.

Über „Module anordnen“ lassen sich die sechs Bereiche am Griff oder mit den Pfeiltasten verschieben. Das Spaltensymbol verbindet zwei aufeinanderfolgende einzelne Module oder löst eine gemeinsame Zeile auf. Ein Tausch der beiden Seiten erhält die Verbindung. Beim Verschieben eines Partners an eine entfernte Position löst sie sich. Bei einer Fensterbreite bis einschließlich 1.150 Pixeln folgen die Module untereinander. Die Aufteilung auf größeren Bildschirmen bleibt gespeichert. Die inneren Diagramme und Beschriftungen richten sich nach der Breite ihres jeweiligen Moduls.

„Speichern“ schreibt ausschließlich eine Liste der Modulkennungen je Zeile unter `m2-health-layout-v1` in den lokalen Speicher des aktuellen Browsers. „Standard“ zeigt die Ausgangsanordnung. Nach dem Speichern der Standardansicht entfernt M2 nur diesen Schlüssel. „Abbrechen“ oder Escape stellen die gespeicherte Ansicht wieder her. Escape während einer Ziehbewegung bricht zunächst den einzelnen Vorgang ab. Falls der Browser den Speicher sperrt, bleibt die gewählte Ansicht für den aktuellen Seitenaufruf erhalten. Die Oberfläche zeigt dann einen Hinweis.

`assets/js/health_layout.js` bewegt die vorhandenen Bereiche ohne erneuten Datenabruf. Bei ungültigen oder doppelten Kennungen wird die Standardanordnung verwendet. Später hinzugefügte Module erscheinen am Ende. Die Sammlerschalter gehören unmittelbar zum Diagramm. Kapazität und Wachstum teilen weiterhin den Zeitraum und dieselbe Messung. Die automatische Messung, die Datenbank und die Paketablesung bleiben unverändert.

`node tests/health_layout.cjs` prüft alle 36 Start- und Zielkombinationen, gültige Zeilen, Paare und gespeicherte Einstellungen. `python3 -B tests/health_browser.py` führt auch `tests/health_layout_browser.py` gegen isolierte Testdaten in einem flüchtigen Chrome-Profil aus. Das deckt Ziehen, Pfeile, Trennen und Verbinden, Abbrechen, Neuladen, Seitenwechsel, ungültige Einstellungen und das Zurücksetzen ab. Die Prüfung umfasst acht Fensterbreiten von 320 bis 2.560 Pixeln einschließlich der Stundenleiste in Bereitschaft.

[Veröffentlichung der Ansicht 50522452401](https://github.com/masterxfix/MOSA-2/actions/runs/50522452401) und [Projektstand 50523009942](https://github.com/masterxfix/MOSA-2/actions/runs/50523009942) mit Sicherung und SHA-256-Abgleich auf der Testseite. Im verbundenen Chrome wurden die Instrumente, die darunterliegende Kapazitätsansicht, der Sammler sowie die sechs Zeilen im Editor visuell geprüft. Beim Test der Vorschau ließen sich die Kapazität nach oben und die Handelsplätze in eine eigene Zeile verschieben. Abbrechen stellte die Standardansicht wieder her. Keine persönliche Einstellung wurde gespeichert. Der Monitor zeigte um 19:19 Uhr 25 von 26 Zuordnungen. In der Markttabelle war ein registrierter Titel ohne gespeicherten Kurs sichtbar. Beim nächsten Handelstag nach Lieferung eines Kurses erneut prüfen. Rückweg zum Projektüberblick mit M02.7 in Arbeit und sieben von acht Punkten bestätigt.

In Chrome gemessene Seitenladezeiten einschließlich Datenabruf

| Seite | Ladezeit |
|---|---:|
| Gesundheitsmonitor | 650 ms, im zweiten Tab 547 ms, beim erneuten Aufruf 179 ms |
| Marktdaten | 1,61 s und 1,45 s |
| Wochenanalyse | 1,44 s |
| Home | 159 ms |
| AI | 118 ms |
| Doku | 189 ms |
| Projektüberblick | 218 ms, nach Abgleich 138 ms, beim Rückweg 131 ms |

### Konkrete Prüfhinweise und erster Kurs · 19.12.2026

[Lesende Prüfung 50524203794](https://github.com/masterxfix/MOSA-2/actions/runs/50524203794) ergab 25 von 26 bestätigten Titeln. Beim Neuzugang gab es keine frühere Kursbeobachtung und in fünf Abrufen keine ausreichend frische Meldung. Das Archiv enthielt einen Frankfurter Handel vom 18.12. um 21:58:10 Uhr Berliner Zeit. Eine spätere Geld-Brief-Indikation ist kein neuer Handel.

Der Monitor gibt nur freigegebene Fehlerkategorien aus. Bei fehlendem Kurs nennt er den Titel und unterscheidet den ausstehenden Erstkurs von einem fehlenden aktuellen Eintrag trotz vorhandener Historie. Die daraus folgende Abweichung im Abgleich wird bei vollständig erklärter Lücke einmal angezeigt. Unabhängige Fehler bleiben sichtbar. Ein Archivkurs mit Handelsplatz und Zeit zählt weiterhin als offene Erstmeldung.

[Marktdaten und Monitor 50525187829](https://github.com/masterxfix/MOSA-2/actions/runs/50525187829), [Titel und Zeitzone 50525847562](https://github.com/masterxfix/MOSA-2/actions/runs/50525847562) und [Projektstand 50525958856](https://github.com/masterxfix/MOSA-2/actions/runs/50525958856) mit Sicherung und SHA-256-Rücklesen auf der Testseite geprüft. Nach Zeitüberschreitung beim ersten SSH-Verbindungsaufbau gelang der zweite Anlauf. Im ersten Browserdurchgang fehlte die Titelauflösung. Nach Korrektur des PHP-Klassennamens für die Zeitzone bestätigte eine lesende Prüfung über die Monitorfunktion genau einen Namen und eine Archivzeit für die offene Position.

Chrome mit vollständiger Datenanzeige am 19.12.2026. Marktdaten 1,66 s, Gesundheitsmonitor 229 ms, Wochenanalyse 1,49 s, AI 97 ms, Home 120 ms, Doku 146 ms, Projektüberblick nach Aktualisierung 143 ms. Über die Navigation erneut 183 ms im Monitor und 118 ms im Projektüberblick. Der Hinweis „Erster Kurs ausstehend“ enthielt Titel, Handelsplatz und Berliner Handelszeit. Kursabgleich 25 von 26, M02 weiterhin 7 von 8, Übergabenotiz eingeklappt.

Isoliert geprüft wurden die Ablösung bei identischem Kurswert, ungültige oder abgelaufene Belege, sichere Textausgabe, unabhängige gleichzeitige Fehler und Entwarnung. Der erste reguläre Kurs und der nachfolgende vollständige Abgleich bleiben im Handel zu beobachten. M02.7 bleibt in Arbeit.

## M02.7 · Erster Handelstag am 21.12.2026

### Zwei Auswertungen desselben Zeitraums

Der [Betriebsbericht](https://github.com/masterxfix/MOSA-2/actions/runs/50767346569) prüft in jedem Lauf die aktive Fassung des Messjobs und die Prüfsumme der bereitgestellten Monitorfunktion. Er ruft deren Tagesauswertung per PHP auf dem Testhost auf. Der dort ermittelte Zeitpunkt gilt für beide Auswertungen. Der unabhängige Python-Leser prüft die privaten Stundenarchive für den laufenden Berliner Tag und ab dem zweiten Tag auch für den Vortag. Die offene Minute bleibt unberücksichtigt. Ein später eintreffender Messpunkt darf die laufende Prüfung nicht verschieben.

Verglichen werden Soll, Ist, unauffällige Minuten, Anzahl und P95 der Serverabrufe, Zeitpunkt der ersten Bestätigung und die Position jedes einzelnen Minutenkennzeichens per SHA-256. Auch bei unveränderten Summen fällt eine verschobene Lücke auf. Ein beschädigtes Archiv oder ein abweichender Vergleich verhindert die Freigabe. Der Bericht schreibt die ausgewerteten Tagesdaten vor der zusätzlichen Browserprobe. Bei einem Abbruch gibt er den betroffenen Prüfschritt und eine begrenzte Fehlerklasse aus. Die Ursache der beiden Abbrüche vom 20.12. lässt sich aus den damaligen Protokollen nicht ableiten.

### Montag von 00:00 bis einschließlich 10:11 Uhr MEZ

| Messung | Ergebnis |
| --- | --- |
| Abgeschlossene Minuten | 612 von 612, davon 587 unauffällig. Alle Markierungen im Monitor und in Actions stimmen überein. |
| Sammler | 611 unterschiedliche protokollierte Starts, Abstand P95 61 s, maximal 65 s. Höchstes gemessenes Alter der letzten Abschlussmeldung 73 s. |
| Marktdatenleser | 165 Abrufe, P95 909,58 ms, Maximum 1.218,89 ms. Im deutschen Fenster von 08:45 bis 09:29 Uhr alle 45 Abrufe, P95 909,58 ms. |
| Anbieter | 25 fehlerhafte HTTP-Anfragen von 18.068 (0,14 %). Davon zwei in der Stunde ab 02:00 Uhr und 23 in 17 Messminuten ab 09:00 Uhr. Kein fehlgeschlagener Kursvorgang. 2.585 Versuche ohne verfügbaren Kurs getrennt gezählt. |
| Datenbank | 16.016 Titelprüfungen, sechs mit ausstehendem Erstkurs, keine ungültige Zuordnung. Eine Warnung und eine Entwarnung im Journal. |

Die Zahl abgeschlossener Messminuten, die Zahl der darin sichtbaren Sammlerläufe und die Zahl verschiedener zuletzt gelesener Abschlussmeldungen können abweichen. Ein Lauf kann beim Blick zur Sekunde 25 noch arbeiten. Die 180 Sekunden bleiben bis zum Vergleich mehrerer Handelstage ein vorläufiger Prüfwert.

### Erstkurse und Depotbeiträge

[Transaktion im Lesemodus](https://github.com/masterxfix/MOSA-2/actions/runs/50767863826) und Minutenarchiv stimmen überein. Der am Samstag noch offene Titel erhielt seinen ersten regulären EUR-Kurs am Sonntag um 16:30:33 Uhr, gespeichert um 16:31:05 Uhr. Dieser Vorgang lag vor dem Start der Minutenreihe. Der erste bestätigte EUR-Kurs vom Montag hatte die Marktzeit 07:05:40 Uhr. Erfassung um 07:06:04 Uhr, Speicherung um 07:06:06 Uhr und Abgleich mit der registrierten API-Ansicht um 07:06:25 Uhr. Das ist der erste im Intervall bestätigte Kurs. Zwischenzeitliche Kurse sind möglich.

Der um 08:27:44 Uhr neu registrierte Titel hatte um 08:28:25 bis 08:33:25 Uhr in sechs Stichproben noch keinen Kurs. Die fünf Abweichungen der Anzeigeprüfung gehören zu denselben sechs Minuten. Der erste Kurs wurde um 08:33:26 Uhr gemeldet und zwei Sekunden später gespeichert. Beobachtungs-ID und alle drei Zeiten stimmen mit dem Journal überein. Um 08:34:25 Uhr bestätigte die Marktdatenansicht alle 27 Zuordnungen. Die unabhängige Datenbankabfrage bestätigte auch für die inzwischen jüngeren Kurse alle 27 Ursprünge.

Im angemeldeten Chrome zeigten alle 27 Zeilen gespeicherte EUR-Kurse. Die Summe der 14 dargestellten Depotbeiträge entsprach mit +1,030 Prozentpunkten der Tagesänderung von +1,03 %. Die einzeln auf zwei Stellen gerundeten Gewichte ergaben 100,02 %. Die Live-Prüfung ab dem ersten verfügbaren Depotwert bleibt offen. Marktdaten 1,65 s, Gesundheitsmonitor 420 ms und beim Zurückwechseln 275 ms. Die isolierte Browserprobe im ersten Bericht benötigte 1,40 s.

### HTTP-Fehler im laufenden Betrieb

Die bisherige Minutensumme verrät weder die Quelle noch den Status einer fehlgeschlagenen Anfrage. Der Sammler behält nur die 24 letzten Entscheidungsprotokolle. Ab der Umstellung übernimmt der private Beobachter bei fehlerhaften Anfragen die Quelle und den Abruftyp aus dem gemeinsamen M2-Katalog sowie den Statuscode. Unbekannte Schlüssel erscheinen als unbekannt, ein fehlender oder unbrauchbarer Status separat. Keine URLs, Antworttexte oder Titel gelangen in diese Zähler. Es gibt keinen zusätzlichen Anbieterzugriff.

Der Beobachter bleibt ein einzelner Minutenjob. Die Tagesauswertung zählt jeden Lauf anhand seiner Startzeit einmal. Die Summe aller Gruppen und der früheren Fehler ohne Aufschlüsselung muss mit der Zahl der fehlgeschlagenen Anfragen übereinstimmen. Fehlende Aufschlüsselungen alter Daten bleiben offen. HTTP-Fehler, fehlende Kurse, Kursfehler und Messlücken bleiben getrennte Größen.

Die gezielten Tests prüfen auch Weiterleitungen, mehrfach gezählte Antworten innerhalb eines Laufs, unbekannte Anfragen, fehlende Statuscodes, gemischte alte und neue Minuten, eine doppelt gelieferte Laufkennung sowie abweichende Gruppensummen. Der erste Nachweis mit einem echten neuen HTTP-Fehler setzt einen entsprechenden Anbieterfehler voraus. Für die Abnahme wird kein Fehler provoziert.

[Umstellung des Beobachters 50768331534](https://github.com/masterxfix/MOSA-2/actions/runs/50768331534) auf die Fassung 3cee7cc6b46f882afe599502665c1828d7e281aa. Vorherigen SHA-256-Wert geprüft. Neue Prüfsumme 0de11407b1f194865a50a33a6ff7bd06b2aa7b06101a94866408a4bcea3067a1. Bestehenden Kursjob unverändert gelassen, Zeitplan zurückgelesen und beide automatischen Archivpunkte um 10:19:25 und 10:20:25 Uhr MEZ mit jeweils 27 Titeln und einem Sammlerlauf geprüft. Bei der Vorprüfung war ein Kurs zwischen den beiden Lesevorgängen bereits neuer. Die anderen 26 stimmten direkt überein. Beide Dateien der Doku nach Sicherung und Übertragung auf die Testseite per SHA-256 geprüft.

### M02.7 · US-Start und Volumenmeldungen ab 21.12.2026

Der Betriebsbericht wertet an US-Handelstagen die 121 Minuten von 08:30 bis einschließlich 10:30 Uhr in New York aus. Die Berliner Uhrzeiten folgen der Zeitumstellung beider Länder. Der Bericht weist das laufende Fenster als Zwischenstand aus. Er zählt abgeschlossene Messminuten, tatsächliche Serverabrufe, Tageskurse und Fehler getrennt. Für HTTP-Zähler zählt der Start des Sammlerlaufs, auch wenn erst eine spätere Archivminute den Lauf enthält. Der Tagesbericht markiert zusätzlich die ersten zehn Abrufe über zwei Sekunden.

Die Abschlussmeldung des Sammlers trennt Fehler beim Speichern der Tagesstände von Fehlern bei der Bewertung. Dieselbe Meldung kann in zwei Minuten vorliegen. Die Fehlersummen zählen sie anhand des Laufbeginns einmal. Der Gesundheitsmonitor zählt weiterhin alle betroffenen Messminuten. Die Zahl der beobachteten Abschlüsse ist deshalb kein Sollwert für die Minutenabdeckung.

Im Abschnitt zum US-Start steht das Alter des letzten Volumenstands je Messung neben der Zeit zwischen Marktzeit und Erfassung. Letztere zählt pro Titel, Platz, Marktzeit und Erfassungszeit nur einmal, sofern die Erfassung ins Fenster fällt. Stände von vorher beeinflussen nur das Alter. Ungültige Zeitpaare und Verzögerungen ab 30 Minuten werden je Platz gesondert gezählt. Der bisherige, nach Minuten gewichtete Gesamtwert bleibt für frühere Vergleiche erhalten. Weder ein alter letzter Umsatz noch der Abstand bis zur Erfassung belegt einen Ausfall oder die tatsächlich verlorenen Vergleichsviertelstunden. Dafür sind zusätzlich die bestätigten Abdeckungszeiten und der Abschlussstatus nötig.

Der Bericht nutzt das bestehende Minutenarchiv. Keine weiteren Anbieterabfragen und keine Änderung am Zeitplan. In GitHub Actions erscheinen nur aggregierte Werte. Die Tests decken unter anderem die versetzte Zeitumstellung, US-Feiertage, den letzten eingeschlossenen Minutenplatz, verspätete Auditdaten, leere PHP-Arrays und wiederholte Stände ab.

### 21.12.2026 · Auswertung der Speicherwarnungen

Im [Betriebsbericht bis 19:43 Uhr](https://github.com/masterxfix/MOSA-2/actions/runs/50872527648) stimmten alle 1.184 abgeschlossenen Minuten mit dem Gesundheitsmonitor überein. 76 beobachtete Läufe meldeten jeweils einen Speicherfehler, keiner einen Bewertungsfehler. Ein Serverabruf um 16:45 Uhr dauerte 5,427 s. Die separate Datenbankmessung derselben Minute dauerte 85 ms. Die Ursache des langsamen Abrufs ist offen.

Der [lesende Abgleich](https://github.com/masterxfix/MOSA-2/actions/runs/50873407762) rekonstruierte die Reihenfolge anhand der protokollierten Gruppengrößen und der letzten 24 Läufe. Ein Titel passte zu allen 76 Fehlern. Beim Nachlesen seiner Abschlüsse ließ sich der Fehler beim Entpacken reproduzieren. Letzte geänderte Stände im Archiv für diesen Titel waren Frankfurt um 11:08 Uhr sowie Xetra und Tradegate um 11:14 Uhr. Keine Titel oder Einzelumsätze im Protokoll.

Die [Prüfung der Dateigrößen](https://github.com/masterxfix/MOSA-2/actions/runs/50873867471) fand unter 1.167 geprüften Dateien genau eine über der bisherigen entpackten Grenze. Die Xetra-Datei von 11:15 Uhr hatte 350.727 Byte nach dem Entpacken. Prüfsumme, JSON-Zeilen und Titelzuordnung stimmten. Der gemeinsame Leser erlaubt für MiFIR-Sammeldateien nun höchstens 2 MiB entpackt. Einzelstände bleiben auf 256 KiB begrenzt. Pfadprüfung, SHA-256 und 64 KiB komprimiert bleiben verbindlich. Keine Teilverarbeitung bei einem Fehler. Die Aktivierung im privaten Minutenjob und ein neuer Tagesstand erfordern eigene Nachweise.

Hongkonger Tageswerte mit Sitzungsdatum um 00:00 UTC enthalten keine Handelsuhrzeit. Der Bericht weist sie getrennt aus und lässt sie bei Alter und Verzögerung aus. Er ordnet Speicher- und Bewertungsfehler nach dem Start des Sammlerlaufs zu. Die Anzahl der Minuten mit Warnungen folgt weiterhin dem Beobachtungszeitpunkt.

Die [Prüfung auf der Testseite](https://github.com/masterxfix/MOSA-2/actions/runs/50874356773) las nach Sicherung und SHA-256-Abgleich 1.169 Archive des betroffenen Titels ohne Auslassung oder Entpackfehler. Zwei Handelsplätze ergaben neuere Stände als im Minutenarchiv. Der Vergleich lief in einer reinen Lesetransaktion. Damit sind weder die Nachführung in der Datenbank noch eine Umstellung des laufenden Sammlers belegt.

Im [Bericht bis 19:53 Uhr](https://github.com/masterxfix/MOSA-2/actions/runs/50874356894) stimmen 1.194 von 1.194 Minuten überein. 77 Speicherfehler und kein Bewertungsfehler. In den 121 Messminuten von 14:30 bis 16:30 Uhr waren 19 Volumenwarnungen zu sehen. 18 betroffene Sammlerläufe starteten im Fenster, eine weitere Meldung stammte noch vom Lauf um 14:29 Uhr. Keine HTTP- oder Kursfehler im Fenster. Die drei Hongkonger Tageswerte sind separat ausgewiesen.

### 21.12.2026 · Nachweis im laufenden Sammler

Nach Freigabe und erfolgreicher Leseprobe wurde im [bestehenden M2-Minutenjob](https://github.com/masterxfix/MOSA-2/actions/runs/50874854271) nur die Funktion zum Lesen der Volumenarchive ersetzt. Die aktive private Fassung ist 93d654a260b09c666f4f9b7a65198a58bdbdd74e. Die bisherige Fassung 69f1ab8916c6ba3ea6e6acf5dea0c59f19375d81 bleibt für die Rückkehr erhalten. Die Freigabe galt ausschließlich für diese Korrektur. Alle 97 Dateien der privaten Fassung wurden zurückgelesen. Übrige Dateien einschließlich des Sammlereinstiegs unverändert aus dem geprüften Vorgänger übernommen. Weiterhin genau ein Kursjob je Minute. Prüfsumme und Zeitplan des separaten Beobachters kontrolliert.

Vor der Umstellung lagen beide betroffenen Handelsplätze hinter den archivierten Umsätzen. Zwischen 20:02:03 und 20:10:39 Uhr MEZ wurden neun automatische Läufe mit jeweils vollständiger Speicherung und fehlerfreier Bewertung geprüft. 35 Titelabrufe in Reihenfolge, 175 Antworten mit HTTP 200, alle 27 Kurszuordnungen fortgeschritten, keine neuen doppelten Kurszeitpunkte. Nach dem achten Lauf stimmte ein Platz überein, nach dem neunten beide. Stückzahl und letzte Marktzeit stimmten jeweils mit der unabhängigen Neuberechnung aus den archivierten Ausführungen überein. Kein manueller Datenbankeingriff. Die vorherigen Warnungen bleiben im Tagesprotokoll erhalten.

Der zusätzliche Test des ersten Berichts nach Mitternacht nutzt ein künstliches Archiv mit 1.440 Montagminuten. Er trennt die erste volle Dienstagminute von der noch offenen Minute und zählt eine mehrfach sichtbare Abschlussmeldung nur einmal als Speicherfehler. Der echte Tagesabschluss bleibt separat zu prüfen.

Der [Kontrollbericht bis 20:11 Uhr](https://github.com/masterxfix/MOSA-2/actions/runs/50877333703) bestätigte 1.212 von 1.212 abgeschlossenen Minuten. Der letzte der 78 beobachteten Speicherfehler gehörte zum Lauf um 19:56 Uhr, vor der Umstellung. Bei insgesamt 31.229 HTTP-Anfragen gab es 25 ältere Fehler ohne Aufschlüsselung und einen neuen Fehler beim Handelsabruf der Börse Frankfurt ohne verwertbaren HTTP-Status. Der Gesundheitsmonitor zeigte für den Lauf um 19:56 Uhr 21 von 22 erfolgreiche HTTP-Anfragen, vier Titel mit Kurs und keinen Kursfehler. Der ursprünglich fehlgeschlagene Zugriff des Berichtslaufs auf die Testseite war nach erneutem Start erfolgreich. Alle 15 Berichtstests bestanden.

### M02.7 · Lücken und Tagesabschluss ab 22.12.2026

Der Betriebsbericht vergleicht die Archivminute mit dem tatsächlichen Start des Kurslaufs und der beobachteten Abschlussmeldung des Sammlers. Die drei Nachweise können zeitversetzt eintreffen. Ein fehlender Start im aktuellen Ausschnitt kann beim nächsten Bericht noch auftauchen. Der Bericht weist höchstens 32 auffällige Minuten je Tag einzeln aus. Uhrzeiten enthalten den Berliner UTC-Versatz. Geprüft werden ausschließlich abgeschlossene Minuten bis zum gemeinsamen Stichtag auf dem Testhost.

Bei bis zu sechs fehlenden Messungen je Tag zählt eine Leseabfrage die archivierten Anbieterantworten in der Minute davor, währenddessen und danach. Sie bildet die tatsächlich gespeicherten Nutzdaten ab. Fehlende Einträge belegen allein keinen Ausfall. Zeitvergleiche für Viertelstunden mit fehlender Messung, fehlendem Datenbankstand, fehlendem Audit oder abweichender Startzahl bleiben offen. Beobachtete Zeiten und Fehler bleiben zur Diagnose sichtbar. Die Kursanzeige und die Berechnung der Handelsvolumen bleiben unverändert.

HTTP-Fehler zählen einmal je protokolliertem Start mit der gemeldeten Häufigkeit. Der Zeitraum nennt den ersten und letzten betroffenen Lauf je Quelle, Abfrageart und Status. Die Gesamtzahl der Anfragen je Quelle liegt im Minutenarchiv nicht vor. Ältere Fehler ohne Zuordnung bleiben separat.

Für den Vortag liest M2 mit dem vorhandenen Lesekonto die Tagesstände des derzeit aktiven Registers. Maßstab ist die letzte abgeschlossene Minute des Tages. Ohne diesen Eintrag entfällt der Abgleich. Pro Titel und Handelsplatz vergleicht der Bericht Status, Marktzeit und Erfassung sekundengenau sowie die Stückzahl. Nur für einen übereinstimmenden bestätigten Schluss mit passender Profilversion und Profilsumme wird der Zähler „Davon geprüft“ erhöht. Wiederholungen derselben Marktzeit und Stückzahl, Korrekturen und Wiederöffnungen werden separat ausgewiesen. Teilstände und reine Tageswerte ohne Handelsuhrzeit bleiben separat. Die Bestätigung eines Schlusses durch den Sammler und die Regel für drei vergleichbare historische Abschlüsse gelten unverändert. Dieses Verfahren prüft die gespeicherten Stände und ihre Profile, es rekonstruiert keine einzelnen Geschäfte.

Die Auswertung erfolgt über den bestehenden Betriebsbericht. Keine zusätzlichen Anbieterabrufe, Änderungen der Minutenjobs oder öffentlichen Schnittstellen. Die Ausgabe enthält nur Zähler, Zeitangaben und freigegebene Quellen- bzw. Platzkennungen.

### Kontrollmessung am 22.12.2026

Der [Profilcheck im zweiten Anlauf](https://github.com/masterxfix/MOSA-2/actions/runs/51030987679/attempts/2) fand alle 523 Profile der geprüften Vortage vor. Der erste Lauf scheiterte beim Verbindungsaufbau. Kein Profil musste rekonstruiert werden.

Im [Bericht bis 13:27](https://github.com/masterxfix/MOSA-2/actions/runs/51057483371) und im [Abgleich bis 13:29](https://github.com/masterxfix/MOSA-2/actions/runs/51057899284) fehlten dieselben Messungen. Für 04:27 Uhr lagen ein Laufstart und eine archivierte Antwort vor. Die nächste Messung erfasste zwei Läufe. Für 09:39 Uhr lagen weder Start noch archivierte Antwort vor, in den benachbarten Minuten 60 bzw. 106 Antworten. Die Ursache bleibt offen. Der Laufstart um 13:27 Uhr war im zweiten Bericht enthalten. Der Bericht weist einen ausstehenden Start der letzten Messminute des laufenden Tags deshalb vorläufig aus. Ohne Minutenmessung, Datenbankstand oder lesbares Audit gilt diese Ausnahme nicht. Ein abgeschlossener Tag hat keine vorläufige Minute.

Bis 13:29 Uhr waren 39 von 22.084 HTTP-Anfragen fehlerhaft. Lang &amp; Schwarz meldete zwischen 08:13 und 08:35 Uhr 24 Antworten mit 403, ein weiterer Abruf blieb ohne Status. Bei der Börse Frankfurt gab es 11 Antworten mit 404 und drei ohne Status. Keine gemeldeten Speicher- oder Bewertungsfehler in 802 beobachteten Abschlussmeldungen.

Am Montag stimmen alle 34 bestätigten Schlussstände mit Datenbank und Profil überein. 3.413 Wiederholungen derselben Marktzeit und Stückzahl ergaben keine zusätzliche Schlussmenge. 29 Teilstände blieben getrennt, davon 27 aus Frankfurt. Bei drei Tageswerten aus Hongkong stimmten Mengen, Status und Sitzungsdatum überein, nur der Erfassungszeitpunkt hatte sich geändert.

### M02.7 · Zweiter Tagesabschluss und Messgrenzen am 23.12.2026

Der [Nachtbericht](https://github.com/masterxfix/MOSA-2/actions/runs/51231756219) und der [erneute Abgleich](https://github.com/masterxfix/MOSA-2/actions/runs/51297935744) bestätigen für den 22.12. bis 23:59 Uhr 1.438 von 1.440 Messungen und 1.439 protokollierte Starts. Keine vorläufige Minute mehr, auch der Start um 20:01 ist enthalten. Die Minutenkennzeichen stimmen mit dem Monitor überein. Um 04:27 fehlt die Probe trotz eines Sammlerstarts. Um 09:39 fehlen Probe, Startprotokoll und archivierte Antwort. Die Ursache bleibt offen. Kein Rückschluss auf einen Serverausfall. Die Viertelstunden ab 04:15 und 09:30 sind ausgeklammert.

Alle 36 bestätigten Schlüsse stimmen mit Datenbank und Profil überein. Die [Profilprüfung](https://github.com/masterxfix/MOSA-2/actions/runs/51299094792) fand bei den 64 Titel-Platz-Paaren außerhalb der Hongkonger Tagesmeldungen 64 passende Mengenprofile. Davon hatten im 30-Tage-Fenster 32 Paare wenigstens drei bestätigte Abschlüsse mit demselben Anbieter und derselben Mengenbasis. Tradegate (XGAT) 22 von 25, Xetra 7 von 8, Tradegate (XGRM), Oslo und Paris jeweils 1 von 1, Frankfurt 0 von 28. Das ist eine Auswertung vorhandener Profile. Sie erlaubt keine nachträgliche Bestätigung eines Teilstands.

Von 96 Viertelstunden waren 94 auswertbar. Im Intervall ab 15:30 Uhr blieben 15 Serverabrufe unter 854 ms. Bis zum Ende des Intervalls ließ sich der Handelsdruck für 22 von 36 Paaren mit Ausführungen aus den vorhandenen Profilen rekonstruieren. Das ist keine Messung der damals sichtbaren Anzeige. Eine Frankfurter Meldung trug die Marktzeit 08:04:49 und die Erfassung 15:31:13. Die 7 h 26 min 24 s belegen für sich keinen Anbieterausfall. Die Serverabrufe um 11:00 und 20:35 dauerten 2,031 s und 2,393 s. Sie sind von vollständigen Chrome-Ladezeiten zu unterscheiden.

Bei 22 der 28 Frankfurter Teilstände fehlt ab 22:30 der zweite Zeitstempel im Abstand von mindestens 60 Sekunden. Fünf Stände ohne Umsatz sind nicht bestätigungsfähig. Eine Erfassung liegt vor der Grenze. Die Empfangsprüfung verwendet zwei getrennte erfolgreiche Antworten aus dem bestehenden Kurslauf. Das Archiv speichert identische Inhalte weiterhin nur einmal. Die Zuordnung verlangt denselben Titel, Handelstag, Zeitpunkt des letzten Handels und dieselbe positive Stückzahl. Korrekturen entziehen den Nachweis. Die Uhrzeit der zweiten Bestätigung begrenzt die Verwendung als Schlussstand. Keine weiteren Anbieterabfragen oder Änderungen an der Minutenmessung.

Der [isolierte Wiederanlauf](https://github.com/masterxfix/MOSA-2/actions/runs/51297935759) bestand alle vier Unterbrechungen. Der [Meldeweg in GitHub Actions](https://github.com/masterxfix/MOSA-2/actions/runs/51297935929) ergab an einer Berichtskopie bis 180 s keine Warnung, bei 181 s eine Warnung und nach einem neuen Bericht eine Entwarnung. Der echte Sammler blieb währenddessen aktiv. Im Journal erfolgte am Dienstag wegen eines fehlenden Kurses eine Warnung um 19:56 und die Entwarnung um 19:59. An beiden abgeschlossenen Tagen lag der Startabstand im 95. Perzentil bei 61 s. Das höchste beobachtete Alter der Abschlussmeldung betrug 73 bzw. 105 s. Die 180 s bleiben bis zum Vergleich mit weiteren Handelstagen ein Prüfwert. Das Protokoll belegt keine externe Zustellung.

Der Bericht unterscheidet nachträglich geladene Hongkonger Tageswerte für spätere Neuregistrierungen von fehlenden Schlussständen. Dazu müssen Anlage des Titels und Empfang nach dem Tageswechsel belegt sein. Ein bereits im Journal sichtbares Paar, eine fehlende letzte Messung oder ein vor dem Tageswechsel registrierter Titel bleiben prüfpflichtig.

[Freigabelauf 51299095386](https://github.com/masterxfix/MOSA-2/actions/runs/51299095386) prüfte die aktive Fassung und den einzelnen Minutenjob, die unveränderte Beobachterdatei und alle 97 privaten Dateien. Die Prüfung hielt beim ersten Vergleich an, weil die frühere Fassung von `api/observations_read.php` aus dem Paket 69f1ab8 erhalten geblieben war. Nach Abgleich mit genau dieser Revision blieben 95 Dateien unverändert. Nur `mosa_tick.php` und `session_close.php` wurden im bestehenden Sammler durch die getesteten Fassungen ersetzt. Neuer Stand 69c31dffce27bc84afd62d52ded70a19421ca733. Die vorherige Fassung 93d654a260b09c666f4f9b7a65198a58bdbdd74e bleibt für die Rückkehr verfügbar.

Von 10:38:01 bis 10:39:46 Berliner Zeit bestätigten zwei automatische Läufe acht Titel in Reihenfolge, acht Frankfurter Antworten mit HTTP 200, 29 gültige Kurszuordnungen und keine neue doppelte Kurszeit. Der Nachweis der Abendbestätigung und der anschließende Profilabgleich stehen aus. M02.7 bleibt offen.

### M02.7 · Tagesabschluss vom 23.12.2026, ausgewertet am 24.12.

Der [Nachtbericht](https://github.com/masterxfix/MOSA-2/actions/runs/51495438801) belegt bis 23:59 Uhr Berliner Zeit 1.440 von 1.440 Minuten und 1.440 Starts. Auch um 16:07 Uhr ist die Messung vorhanden. Monitor und Bericht stimmen überein. Das Tagesfenster wurde geschlossen und mit der Datenbank verglichen. Alle 61 bestätigten Schlussstände stimmen einschließlich Mengenprofil. Dazu zählen 26 XGAT, 24 XFRA, acht XETA und je ein XGRM, XOSL und XPAR. Vier Hongkonger Tageswerte bleiben separat. Keine Speicher- oder Bewertungsfehler in 1.437 unterschiedlichen Abschlussmeldungen. Von 36.276 HTTP-Anfragen scheiterten 23. Die 432 Serverabrufe dauerten höchstens 1.646,43 ms.

Die [unabhängige Prüfung](https://github.com/masterxfix/MOSA-2/actions/runs/51516280828) verglich die gespeicherten Empfangszeiten mit Datum, Marktzeit, positiver Menge und Erfassung im Datenbankstand. Alle 24 Frankfurter Bestätigungen hatten zwei passende Empfänge ab 22:30 Uhr mit 418,47 bis 463,04 Sekunden Abstand. Die zweite Meldung kam zwischen 22:37:03 und 22:44:02 Uhr. Sechs weitere Paare hatten null Umsatz. Die zwei XGAT-Teilstände betreffen Neuregistrierungen nach der für durchgehende Abdeckung nötigen Startzeit von 07:30 Uhr. Keine nachträgliche Aufwertung.

Die Registrierungen um 09:41:45 und 17:25:42 erhielten ihre ersten gespeicherten Kurse um 09:47:27 und 17:33:04. Dazu passen die Warnungen ab 09:42 und 17:26 und die Entwarnungen um 09:48 und 17:33. Alle 13 betroffenen Minuten hatten jeweils einen fehlenden Kurs. In den elf Minuten mit Ansichtsvergleich erklärt er jeweils die eine Abweichung. Der Zusatztest zählte auch zwei leere Ansichtsfelder mit. Maßgeblich sind die tatsächlich ausgeführten Vergleiche im Nachtbericht. Diese Befunde bleiben im Tagesprotokoll sichtbar.

Im 30-Tage-Fenster vom 24.11. bis 23.12. hatten 34 von 69 Titel-Platz-Paaren außerhalb der reinen Tageswerte mindestens drei bestätigte Abschlüsse mit positiver Stückzahl, passendem Profil, gleicher Quelle und Mengenbasis. Dieselben 34 Paare waren am 21., 22. und 23.12. bestätigt. XGAT 24 von 28, XETA 7 von 8, XGRM, XOSL und XPAR jeweils 1 von 1. In Frankfurt hatten 23 Paare einen Abschluss, eines zwei und sechs keinen. Drei Vergleichstage im Gesamtbericht reichen für diese Paare noch nicht.

Alle 96 Viertelstunden waren auswertbar. Im Intervall mit der höchsten Stückzahl aus Ausführungen ab 16:15 Uhr dauerten 15 Lesevorgänge höchstens 954,51 ms. Bis 16:30 erlaubten 26 von 38 Ausführungsprofilen eine Schätzung des Handelsdrucks. Im Intervall ab 15:30 Uhr mit den meisten zugeordneten Abschlüssen lag der Höchstwert bei 620,76 ms und die Abdeckung bis 15:45 bei 25 von 38. Die Rekonstruktion aus Tagesprofilen belegt die Berechenbarkeit. Ob dieselben Daten schon damals am Bildschirm vorlagen, bleibt davon getrennt.

An allen drei Tagen lag der Startabstand im 95. Perzentil bei 61 Sekunden. Das höchste gemessene Alter der Abschlussmeldung betrug am [21.12.](https://github.com/masterxfix/MOSA-2/actions/runs/51057899284) 73, am [22.12.](https://github.com/masterxfix/MOSA-2/actions/runs/51442265901) 105 und am 23.12. 75 Sekunden. Die beiden fehlenden Minuten vom 22.12. bleiben unbewertet. Die [Simulation](https://github.com/masterxfix/MOSA-2/actions/runs/51297935929) bestätigte den Übergang von 180 auf 181 Sekunden und die Entwarnung. Die 180 Sekunden bleiben der Prüfwert. GitHub Actions protokolliert diese Ereignisse, eine externe Zustellung wurde nicht geprüft.

M02.7 bleibt offen. Der M2-Kalender in `api/market_clock.php` setzt den deutschen Handel vom 24. bis 27.12. aus. Ab dem 28.12. bei jedem neuen Abschluss die echten Frankfurter Empfänge und nach Tageswechsel die Übereinstimmung mit Datenbank und Profilen prüfen. Für die 23 Paare mit bisher einem Schluss sind bei passendem Umsatz frühestens die Abschlüsse vom 28. und 29.12. ausreichend. Weitere Neuzugänge, Teilstände und Tage ohne Umsatz separat behandeln.
