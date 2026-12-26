# S01 · Testplan für den M2-Zugang

Stand 24.12.2026 · Version 1.4 · Grundlage [S01-Zugriffsregeln](README.md#s01--zugriffsregeln-für-den-alltagstest)

**A01–B06 und C01 abgeschlossen (11/30).** A01–B05 mit Leser, B06 mit simuliertem Ausfall und automatischer Wiederverbindung. Keine weitere manuelle Wiederholung der Kartenfolge. C01 im [Zugangslabor](https://mosa2-test.scharwerk.de/s01-labor.html) mit manuellem Dialogabbruch bestätigt. Simulationen für C bis F sind separat dokumentiert. Die Freigabe für persönliche Daten bleibt offen.

**C02 teilweise geprüft.** Registrierung, WebAuthn-Anmeldung bis S1 und automatische Sperre bei aufgelegter Karte live bestätigt. Am 24.12. um 12:27:05 Uhr bestätigte der Server zusätzlich die Benutzerverifikation. S1 blieb nach dem Abnehmen der Karte bis zum Ablauf der Laborfrist aktiv. Für S2 fehlen die verifizierbare Zuordnung von Karte, Gerät und Sitzung sowie die serverseitige Durchsetzung der Rechte. Das Symbol erteilt keine Berechtigung. Die Kontaktposition wurde erkannt, eine WebAuthn-Anmeldung per Kontakt am cyberJack wurde nicht nachgewiesen.

## Bedienung mit Testdaten · 24.12.2026

Der aktuelle Bedienversuch ersetzt das dauerhafte Auflegen im Labor. Die historische C02/C03-Prüfung einer sicheren Gerätebindung bleibt getrennt.

1. „Mit Karte anmelden“ nutzt eine bestehende Zuordnung. Ohne Zuordnung folgt nach der Registrierung direkt die Anmeldung. Die Karte nach der WebAuthn-Bestätigung entfernen. S2 muss mit Testdepot auch nach Neuladen bis zur Sperre oder zum Ende der Zuordnung erhalten bleiben. Eine reine S1-Diagnose darf das Depot nicht öffnen.
2. Nur aus S2 die Karte einstecken und das Testjournal öffnen. Eine Meldung ohne bestätigtes S2 reicht nicht aus. Nach Entnahme, Tabwechsel oder Ausfall das Testjournal schließen und bei gültigem S2 das Testdepot behalten. Wiedereinstecken allein öffnet nichts.
3. Sperren entfernt beide Beispiele. Ohne frische Benutzerverifikation darf auch ein bisher gültiger Testschlüssel kein neues Testdepot öffnen.

PHP erzeugt nur erfundene Beispiele. Die ausdrückliche Vorschau nutzt ein kurzlebiges Ticket und einen unsignierten Kontaktstatus. Sie ist kein Beleg für C03 oder produktive Berechtigungen. Das Gerätelabor mit signierten Meldungen bleibt getrennt.

## So arbeiten wir

- Frank bedient Karte, Leser und persönliche Sicherheitsdialoge. Die Testbegleitung nennt jeweils einen Schritt, liest die M2-Anzeige aus und vergleicht sie mit dem Soll. PIN ausschließlich im vertrauenswürdigen Systemdialog eingeben.
- Pro Schritt Ergebnis und Uhrzeit (Europe/Berlin) festhalten. Erst nach beobachtetem Soll abhaken. Bei Abweichung die letzte sichere Stufe wiederherstellen und den Schritt nach der Korrektur wiederholen. Fehlende Funktionen als „offen“ kennzeichnen.
- A nutzt die bestehende M2-Testseite. B bis F benötigen die jeweils beschriebene Laborfunktion. Mit Testidentitäten und synthetischen Daten arbeiten. Keine echten SC-Aufträge, keine produktiven Berechtigungsänderungen und keine Eingriffe in die M02-Messungen.
- Wenn unerwartet persönliche Daten sichtbar werden oder Rechte erhalten bleiben, Test stoppen, Sitzung sperren und den Befund ohne sensible Inhalte erfassen. Keine PIN, Schlüssel, Sitzungsdaten, Konto- oder Depotwerte protokollieren.

## A · Leseranzeige in M2 — jetzt prüfbar

[Projektüberblick](https://mosa2-test.scharwerk.de/) in Chrome im Vordergrund lassen. [Leseranzeige](../../assets/js/reader_status.js) fragte beim ersten A-Durchlauf alle fünf Sekunden ab. Seit B01 fragt die sichtbare Seite den [lokalen Windows-Helfer](../../scripts/s01/m2_reader.py) auf Port 18766 jeweils 750 ms nach einer erfolgreichen Antwort ab. Bei Verbindungsfehlern erfolgt nach fünf Sekunden ein neuer Versuch. Bei jedem Wechsel bis zu zwei Abfragen beobachten. Bei fehlender lokaler Berechtigung erst den Hinweis dokumentieren und Frank entscheiden lassen.

- [x] **A01** Leser angeschlossen, Karte entfernt. M2 öffnen und Symboltext prüfen. Soll „Lesegerät einsatzbereit“. Bei ausstehender Berechtigung A01 nach Bestätigung wiederholen.
- [x] **A02** Ohne Karte den Leser abziehen. Soll „Lesegerät nicht verbunden oder nicht erreichbar“. Zeitpunkt der Änderung notieren.
- [x] **A03** Leser erneut anschließen. Soll automatische Rückkehr zu „Lesegerät einsatzbereit“ ohne Neuladen.
- [x] **A04** M2-Tab wechseln und zurückkehren. Soll erneute Statusprüfung im sichtbaren Tab. Ein unbekannter Zustand darf keine Freigabe erteilen.

## B · Kartenposition im isolierten M2-Labor

Voraussetzung ist eine eigene M2-Anzeige für die Kartenposition. Leserbereitschaft und Kartenstatus separat anzeigen. Die Testbegleitung prüft die Anzeige in M2. Eine lokale Agentenantwort allein genügt nicht. Während B bleibt die Berechtigungsstufe unverändert.

- [x] **B01** Leser bereit, Karte entfernt → „Keine Karte“.
- [x] **B02** Auflegen → „NFC / aufgelegt“.
- [x] **B03** Abheben → „Keine Karte“.
- [x] **B04** Einstecken → „Kontakt / gesteckt“.
- [x] **B05** Herausziehen → „Keine Karte“. Weitere Wiederholungen gezielt bei Auffälligkeiten, möglichst automatisiert.
- [x] **B06** Leser trennen oder Agentenausfall simulieren → „Status unbekannt“ mit Fehlerhinweis. Nach Wiederverbindung keine automatische Rechteerhöhung.

## C · Anmeldung und Kartenwechsel

C01 verwendet eine isolierte Sitzung und eine zufällige Testkennung ohne Registrierung. Ab C02 sind ein isolierter M2-Testzugang, ein registrierter Testschlüssel, eine geprüfte Rückkehr zum bisherigen Zugang und eine verlässliche Bindung von Kartenstatus, Gerät und Sitzung erforderlich. Für C02 und C03 jeweils eine frische, nachweislich gesperrte Sitzung verwenden.

- [x] **C01** Ohne Anmeldung öffnen → S0. FIDO-Dialog abbrechen → S0 bleibt bestehen.
- [ ] **C02** Nur auflegen, dann WebAuthn bestätigen → vor Bestätigung S0, danach S2. Freigabe und NFC-Status getrennt dokumentieren.
- [ ] **C03** Nur einstecken, dann WebAuthn bestätigen → vor Bestätigung S0, danach S3. Bei unklarem Transport oder fehlender Zuordnung offen lassen.
- [ ] **C04** Karte entfernen und in anderer Position einsetzen → S1 bis zur erneuten Bestätigung. Auch beim Wechsel zurück testen.
- [ ] **C05** Nicht registrierte Testkarte verwenden → keine erweiterten Rechte. Rückkehr zur registrierten Karte erfordert neue Bestätigung.

## D · Rechte mit Testdaten

Für jede Stufe sowohl die Anzeige als auch die serverseitige Entscheidung im autorisierten M2-Testsystem prüfen. Für gesperrte Inhalte dürfen keine persönlichen Daten ausgeliefert werden.

- [ ] **D01** S1 → allgemeine Marktdaten und Prognosen sichtbar. Keine Depotwerte, persönlichen Sortierungen, Gewichte oder Rückschlüsse über Charts und Diagnosen.
- [ ] **D02** S2 → Depot, Einstand, Gewinn und Verlust sowie Schmerzgrenzen sichtbar. Tagesgeld, Transaktionen, Steuern und Änderungen gesperrt.
- [ ] **D03** S3 → Testvermögen und Historie sichtbar. Simulierten SC-Leseabgleich und Korrektur eines Testeintrags prüfen. Keine Administration.
- [ ] **D04** S4 → eine harmlose Testeinstellung nach erneuter Benutzerverifikation ändern. Abbruch bewirkt keine Änderung. Zweite Aktion verlangt eine neue Bestätigung. Danach höchstens S3.
- [ ] **D05** In allen Stufen bleiben SC-Schreibzugriff und Handel gesperrt. Ausschließlich mit simuliertem Anbieter prüfen.

## E · Sperrung und Wiederanlauf

- [ ] **E01** In S2 und S3 je drei Entnahmen durchführen. Zeit vom Entfernen bis zum Ausblenden und bis zum serverseitigen Rechteentzug separat messen. Ziel jeweils unter 1.000 ms. Ohne zeitlich vergleichbare Messpunkte bleibt das Zeitziel offen.
- [ ] **E02** Zweiten Tab öffnen, Detaildialog anzeigen, Karte entfernen → alle Tabs derselben Sitzung auf S1, Dialog geschlossen. Beim Zurückwechseln keine alten Werte sichtbar.
- [ ] **E03** Leser und Agent getrennt ausfallen lassen. Vorher festgelegte Ausfallfrist prüfen. Danach höchstens S1, bei Sitzungsende S0. Wiederverbindung stellt keine Freigabe wieder her.
- [ ] **E04** Sitzungsablauf mit festgelegter Testdauer prüfen → S0. Abmeldung, Neuladen und Zurücknavigation dürfen keine persönlichen Daten wieder anzeigen.
- [ ] **E05** Zweites Gerät mit eigener Testsitzung → keine Übernahme fremder Freigaben. „Alles sperren“ → beide Geräte S0.
- [ ] **E06** Ersatzschlüssel und dokumentierten Verlustfall in separatem Testkonto prüfen. Gesperrte Karte bleibt ausgeschlossen, Wiederherstellung ist nachvollziehbar.

## F · NOVA, Codex und Alltag

- [ ] **F01** NOVA mit Testanfragen prüfen → S1 allgemein, S2 Depot, S3 Handelsverhalten und Vermögen im erlaubten Umfang. Nach Entnahme keine weiteren persönlichen Abrufe.
- [ ] **F02** Codex mit Testanfragen prüfen → bereinigte Diagnose ab S1, persönliche Daten nur ab S3 mit Einzelfreigabe, sensible Änderungen nur mit S4. Unabhängige externe Kontozugänge sind nicht durch M2 gesperrt.
- [ ] **F03** Ohne Karte die normalen Hintergrundmessungen beobachten. Keine Unterbrechung durch die Sperre, kein neuer automatischer SC-Abruf.
- [ ] **F04** Vor Alltagstest alle Pflichtprüfungen samt Wiederherstellung auswerten. Offene Sicherheitsfragen klären und Freigabe separat festhalten. Im Alltag unnötige Dialoge und Wartezeiten sammeln und Änderungen versionieren.

## Automatische Prüfungen vom 24.12.2026

- [Anzeige und Ausfalltests](https://github.com/masterxfix/MOSA-2/actions/runs/51553289106) · Der alte Sichtbarkeitswechsel setzte unabhängig vom Leser sofort „nicht erreichbar“. Nach dem Wechsel ist die Anzeige neutral, bis die neue Antwort vorliegt. Das erklärt einen reproduzierbaren Auslöser. Welche Ursache bei den früheren Einzelablesungen jeweils vorlag, bleibt offen. Alle zwölf ausgelieferten Dateien wurden zurückgelesen. Acht Seiten mit leerem Leser geprüft, 146–1.730 ms.
- [Laborlauf mit virtuellen Schlüsseln](https://github.com/masterxfix/MOSA-2/actions/runs/51554055352) · [Testmodell](../../tests/s01/policy.py) und [Chrome-Prüfung](../../tests/s01/virtual.py) laufen isoliert mit synthetischen Daten. Erneut über „S01 isolated lab“ ausführbar. Das Modell ist kein produktiver Autorisierungsdienst. Die Kontrollkästchen C–F bleiben für die M2-Abnahme reserviert.

| Gruppe | Nachweis | Grenze |
| --- | --- | --- |
| C01–C05 | Abbruch, Registrierung und Signaturprüfung mit virtuellem USB-Authenticator, Positionswechsel, unbekannter Schlüssel | NFC und Kontakt simuliert. Keine Bindung an echte Hardware geprüft. |
| D01–D05 | Synthetische Daten je Stufe, einmalige Bestätigung, Korrektur eines Testeintrags, Handels- und Schreibverbot im Modell | Reale M2-Datenwege und Schnittstellen noch nicht angebunden. |
| E01 | Sechs simulierte Entnahmen mit echtem Anzeige-Skript. Messwerte unten. | Keine Hardware- oder Netzlaufzeit. |
| E02–E06 | Zwei Testansichten, Schließen der Dialoge, Modellfrist 0,9 s, Ablauf nach 60 s Testzeit, getrennte Browserkontexte, Abmeldung und virtueller Ersatzschlüssel | Der Testtreiber koordiniert Ansichten und Widerruf. Keine reale Mehrgeräte- oder Wiederherstellungsabnahme. |
| F01–F02 | Berechtigungsmodell für NOVA und Codex mit Einzelfreigabe und Entzug | Keine realen Assistenten oder Produktivdaten angebunden. |
| F03 | Mit leerem Leser lief der Sammler weiter, Beobachtungen 10:14:12, 10:15:12 und 10:17:17 MEZ. Monitor zeigte „Sammler prüfen“. | Kein Beleg für lückenlosen Betrieb oder sämtliche Hintergrunddienste. Kein SC-Abruf durch die Tests. |
| F04 | Abgleich mit den Pflichtkriterien durchgeführt | Kein Alltagseinsatz mit echten erweiterten Rechten freigegeben. |

### E01 · Messung ab simuliertem Entfernen in Millisekunden

Der [erste Messlauf](https://github.com/masterxfix/MOSA-2/actions/runs/51553874524) überschritt bei allen sechs Versuchen die Grenze (1.044,8–1.065,1 ms bis zur Kontrolle beider Ansichten). Im Folgelauf wurde der Vordergrund sichergestellt und das DOM-Ereignis direkt beobachtet. Das Zeitlimit und das Abfrageintervall blieben unverändert. Die Zeitwerte belegen nur den geprüften Laboraufbau.

| Position | Symbol | Modell gesperrt | Beide Testansichten bereinigt |
| --- | ---: | ---: | ---: |
| NFC 1 | 717,3 | 719,4 | 726,5 |
| NFC 2 | 718,7 | 720,4 | 727,0 |
| NFC 3 | 720,5 | 722,0 | 728,5 |
| Kontakt 1 | 720,8 | 722,2 | 729,4 |
| Kontakt 2 | 722,1 | 723,6 | 730,4 |
| Kontakt 3 | 719,3 | 721,0 | 727,9 |

## Prüfprotokoll

Eine Zeile je Versuch. Ergebnisse sind „bestanden“, „abweichend“ oder „offen“. Den nächsten Schritt beim Fortsetzen aus dem letzten bestätigten Ergebnis ableiten.

| ID / Lauf | Datum und Uhrzeit | M2-Version | Beobachtung und Messzeit | Ergebnis | Nächster Schritt |
| --- | --- | --- | --- | --- | --- |
| A01 / 1 | 24.12.2026 · 09:27:35 und 09:27:44 MEZ | M2-Testseite · Projektüberblick | Beide Ablesungen „Lesegerät einsatzbereit“. Karte laut Testaufbau entfernt. Die Anzeige prüft nur den Leser. | bestanden | A02 · Leser abziehen |
| A02 / 1 | 24.12.2026 · 09:28:26 und 09:28:34 MEZ | M2-Testseite · Projektüberblick | Zweimal „Lesegerät nicht verbunden oder nicht erreichbar“. Erste Beobachtung um 09:28:26. Exakter Umschaltzeitpunkt und Reaktionsdauer unbekannt. | bestanden | A03 · Leser wieder anschließen |
| A03 / 1 | 24.12.2026 · 09:29:33 und 09:29:40 MEZ | M2-Testseite · Projektüberblick | Nach Wiederanschluss zweimal „Lesegerät einsatzbereit“ im selben Tab ohne Neuladen. | bestanden | A04 · Tab wechseln und zurückkehren |
| A04 / 1 | 24.12.2026 · 09:30:57–09:31:33 MEZ | M2-Testseite · Projektüberblick | Nach Rückkehr „Lesegerät einsatzbereit“. Bei Kontrollwechseln blieb die Anzeige gleich. Eine neue Abfrage ist damit nicht eindeutig belegt. | offen | A04 / 2 · Leser bei inaktivem M2-Tab abziehen und Rückkehr beobachten |
| A04 / 2 | 24.12.2026 · Kontrollablesung 09:33:28 MEZ | M2-Testseite · Projektüberblick | Leser bei inaktivem Tab abgezogen. Laut Frank war das Symbol bei Rückkehr bereits korrekt. Kontrollablesung „Lesegerät nicht verbunden oder nicht erreichbar“. Exakter Abfragezeitpunkt und Reaktionsdauer nicht gemessen. | bestanden | B01 · M2-Labor für Kartenposition vorbereiten |
| B01 / 1 | 24.12.2026 · 09:46:28–09:47:02 MEZ | M2-Testseite · 2c78d2b | Alle acht Seiten mit Lesersymbol melden „Lesegerät einsatzbereit · Keine Karte“. Ladezeiten 156 ms bis 1,68 s. Vier Farben im Browser simuliert. NFC und Kontakt live offen. | bestanden | B02 · Karte auflegen |
| B02 / 1 | 24.12.2026 · 09:51:19–09:52:08 MEZ | M2-Testseite · 2c78d2b | M2 meldete „nicht erreichbar“, die getrennte lokale Referenzprüfung erkannte NFC. Ursache offen. | abweichend | B02 mit zusätzlicher PC/SC-Statusabfrage wiederholen |
| B02 / 1 · Wiederholung | 24.12.2026 · 09:54:35–09:54:54 MEZ | M2-Testseite · Helfer 66bf78d | Zunächst nicht erreichbar, dann um 09:54:41, :49 und :54 jeweils „FIDO-Karte aufgelegt · NFC“ (fido2_nfc). | bestanden | B03 · Karte abheben |
| B03 / 1 | 24.12.2026 · 09:55:29 und 09:55:35 MEZ | M2-Testseite · Helfer 66bf78d | Nach Abheben der NFC-Karte zweimal „Lesegerät einsatzbereit · Keine Karte“ (no_card). | bestanden | B04 · Karte einstecken |
| B04 / 1 | 24.12.2026 · 09:56:11–09:56:23 MEZ | M2-Testseite · Helfer 66bf78d | Um 09:56:11 zunächst nicht erreichbar, um 09:56:18 und 09:56:23 „FIDO-Karte eingesteckt · Kontakt“ (fido2_contact). Zwischenstatus wie bei B02 in weiteren Läufen beobachten. | bestanden | B05 · Karte herausziehen |
| B05 / 1 | 24.12.2026 · 09:56:57 und 09:57:09 MEZ | M2-Testseite · Helfer 66bf78d | Nach Herausziehen zweimal „Lesegerät einsatzbereit · Keine Karte“ (no_card). | bestanden | B01 · Durchlauf 2 |
| B01 / 2 | 24.12.2026 · 09:57:14 MEZ | M2-Testseite · Helfer 66bf78d | Leerer Leser bestätigt (no_card). | bestanden | B02 · Karte auflegen |
| B02 / 2 | 24.12.2026 · 10:02:36 und 10:02:49 MEZ | M2-Testseite · Helfer 66bf78d | Beide Ablesungen „FIDO-Karte aufgelegt · NFC“ (fido2_nfc). | bestanden | B03 · Karte abheben |
| B03 / 2 | 24.12.2026 · 10:03:33 und 10:03:41 MEZ | M2-Testseite · Helfer 66bf78d | Nach Abheben zweimal „Lesegerät einsatzbereit · Keine Karte“ (no_card). | bestanden | B04 · Karte einstecken |
| B04 / 2 | 24.12.2026 · 10:04:12 und 10:04:19 MEZ | M2-Testseite · Helfer 66bf78d | Beide Ablesungen „FIDO-Karte eingesteckt · Kontakt“ (fido2_contact). | bestanden | B05 · Karte herausziehen |
| B05 / 2 | 24.12.2026 · 10:04:52 und 10:05:00 MEZ | M2-Testseite · Helfer 66bf78d | Nach Herausziehen zweimal „Lesegerät einsatzbereit · Keine Karte“ (no_card). | bestanden | B01 · Durchlauf 3 |
| B01 / 3 | 24.12.2026 · 10:05:05 MEZ | M2-Testseite · Helfer 66bf78d | Leerer Leser bestätigt (no_card). | bestanden | B02 · Karte auflegen |
| B02 / 3 | 24.12.2026 · 10:05:42 und 10:05:50 MEZ | M2-Testseite · Helfer 66bf78d | Beide Ablesungen „FIDO-Karte aufgelegt · NFC“ (fido2_nfc). | bestanden | B03 · Karte abheben |
| B03 / 3 | 24.12.2026 · 10:06:51 und 10:06:59 MEZ | M2-Testseite · Helfer 66bf78d | Nach Abheben zweimal „Lesegerät einsatzbereit · Keine Karte“ (no_card). | bestanden | B04 · Karte einstecken |
| B04 / 3 | 24.12.2026 · 10:08:28, 10:08:40 und 10:08:44 MEZ | M2-Testseite · Helfer 66bf78d | Zuerst „nicht erreichbar“, danach zweimal „FIDO-Karte eingesteckt · Kontakt“. Wie bei B04 / 1. Dauer und Ursache aus Einzelablesungen unbekannt. | Kontakt erkannt, Zwischenstatus offen | Sichtbarkeit des Tabs und Leserabfrage zeitlich getrennt prüfen. B05 / 3 offen. |
| B05 / 3 | 24.12.2026 · 10:09:42 und 10:09:50 MEZ | M2-Testseite · Helfer 66bf78d | Nach Herausziehen zweimal „Lesegerät einsatzbereit · Keine Karte“ (no_card). | bestanden | Manuelle Runde abgeschlossen. B04-Zwischenstatus und B06 offen. |
| B06 | 24.12.2026 · 10:14–10:16 MEZ | M2-Testseite · a90a3b1 und Browserlabor | Ausfall von Leser und Helfer aus NFC und Kontakt simuliert. Fehleranzeige, keine alte Position und automatische Rückkehr zum Leerzustand ohne Klick. Keine Rechtevergabe durch die Anzeige. | bestanden (Simulation) | Abschnitt B abgeschlossen |
| C01 | 24.12.2026 · Kontrollstand 10:34 MEZ | M2-Zugangslabor · [e21655d](https://github.com/masterxfix/MOSA-2/actions/runs/51555274228) | Start S0, Leser leer. Nach manuellem Dialogabbruch „Anfrage beendet. Der Server bestätigt S0.“ 13.175 ms inklusive Bedienung. Anmeldung weiter deaktiviert. | bestanden | Testschlüssel registrieren. C02 bleibt bis zum Nachweis der Bindung und S2 offen. |
| C02 · Teilprüfung | 24.12.2026 · 10:41:43–10:42:28 MEZ | M2-Zugangslabor · e21655d | Registrierung bestätigt, zunächst S0. Nach WebAuthn-Anmeldung S1 und separat NFC angezeigt. Um 10:42:18 noch S1, um 10:42:28 S0 vom Server bestätigt, NFC weiterhin angezeigt. Genaue Anmeldedauer nicht gemessen. | S1 und automatische Sperre bestanden, S2 offen | Verifizierbare Bindung vor der Rechteerhöhung implementieren. |
| C03 · Kontaktversuch 1 | 24.12.2026 · 10:46:04 MEZ | M2-Zugangslabor · e21655d | Start S0. M2 meldet Kontakt, Windows fordert erneute Präsentation an. Anfrage nach 34.158 ms einschließlich Bedienung beendet, weiterhin S0 bei gesteckter Karte. Testzuordnung beim Nachlesen vorhanden. Ursache des Abbruchs offen. | Kontaktanzeige bestätigt, keine Anmeldung, S3 offen | Bei zweiter Aufforderung ausschließlich über den Schlitz erneut präsentieren. |
| C03 · Kontaktversuch 2 | 24.12.2026 · Kontrolle 10:48:58 MEZ | M2-Zugangslabor · e21655d | Nach zweitem Einstecken S1 vom Bediener gesehen. Spätere Kontrolle S0, Kontakt angezeigt, Testzuordnung nicht mehr vorhanden. Weder Übertragungsweg noch genauer Wechselzeitpunkt nachgewiesen. | S1 vom Bediener bestätigt, S3 offen | Kein erneuter Kartenversuch. Letztes Ergebnis getrennt vom laufenden Status ausweisen. |

### C03 · Direkte Prüfung der Kontaktverbindung

Der [Windows-Test](../../scripts/s01/m2_kontakt.py) verwendet eine eigene PC/SC-Transaktion am ausgewählten cyberJack. Den Anzeigehelfer weiterlaufen lassen. Kein anderer Kartenvorgang darf gleichzeitig aktiv sein. Die gesteckte Karte einmal über Python 3 mit dem Test prüfen. Bei NFC oder unbekanntem ATR-Profil erfolgt keine FIDO-Abfrage. Nur die Ergebniszeile festhalten. Der Test verwendet weder Netzwerk noch PIN, Registrierung oder Anmeldung. Er wählt die FIDO-Anwendung aus, fragt die unterstützten Versionen ab und gibt den Leser ohne Reset frei.

Ein positives Ergebnis belegt nur, dass über den Leser beim beobachteten Kontaktprofil eine CTAP2-Versionsabfrage möglich ist. Es identifiziert weder die Karte noch den Signaturweg der früheren Windows-Anmeldung. Keine Rechteerhöhung. Für S2/S3 fehlen weiterhin eine vertrauenswürdige Gerätebindung und die an den Vorgang gebundene Signatur. Bei Fehlern den Schritt und Statuscode auswerten, nicht automatisch wiederholen.

Simulation mit Python 3 im Projektstamm über `PYTHONPATH=. python3 -B tests/s01/contact_probe.py`.

24.12.2026 · Kontaktprüfung 1: PC/SC 80100069 bereits beim Aufbau der Verbindung. Kein SELECT oder GetInfo ausgeführt. V2 wartet bei vorübergehend fehlender Karte, Reset, Stromverlust oder belegtem Leser bis zu 60 Sekunden auf den Aufbau der Verbindung. Nach Beginn einer Transaktion keine automatische Wiederholung. C03 bleibt offen.

24.12.2026 · Kontaktprüfung 2: Nach 80100069 gelang die Verbindung. Beim Reservieren des Lesers meldete Windows 80100068 (Kartenreset). Keine FIDO-Abfrage. V3 gibt vor dem ersten Kartenkommando bei vorübergehenden Fehlern auch während der Reservierung oder der ersten Statusprüfung die Verbindung frei und baut sie neu auf. Keine Wiederholung nach gesendetem Kommando. Simulierter Verlauf mit beiden Fehlern und anschließendem Erfolg geprüft. Hardwareergebnis offen.

24.12.2026 · Kontaktprüfung 3 abgeschlossen. V3 erreichte nach erfolgreichem Verbindungsaufbau, Reservierung und erkanntem Kontaktprofil SCardTransmit. Windows meldete [SCARD_E_NO_ACCESS (80100027)](https://learn.microsoft.com/en-us/windows/win32/secauthn/authentication-return-values). Die Ausgabe unterscheidet SELECT, GetInfo und GET RESPONSE nicht. Kein verwertbares GetInfo-Ergebnis. Keine weitere manuelle Wiederholung oder Rechteerhöhung. Der Regressionstest kontrolliert den Abbruch ohne erneutes Senden und die Freigabe der Verbindung. Windows-WebAuthn bleibt im Labor auf S1 begrenzt. C02/S2 und C03/S3 bleiben bis zur verifizierbaren Bindung offen.

### C02/C03 · Native Windows-Auswertung am 24.12.2026

Der Browserpfad in `api/s01/session.php` setzt für die Anmeldung USB und NFC als Hinweise. Das Feld `transports` beschreibt mögliche Wege. Es bestätigt weder die benutzte Verbindung noch die Kartenposition. Ein zusätzlicher Hinweis `smart-card` allein löst diese Aufgabe nicht. Die [WebAuthn-Prüfung](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion) prüft die Signatur über Authentifikatordaten und den Hash der Clientdaten. Eine nachträglich übermittelte Windows-Transportangabe ist damit nicht automatisch belegt.

Der [native Auswerter](../../scripts/s01/windows_transport.hpp) verarbeitet das Ergebnis eines Windows-Aufrufs nur zur Diagnose. Laut [Microsoft-Header](https://github.com/microsoft/webauthn/blob/ef82c157125a0490e05f6ea82a7adb1b8e1bad08/webauthn.h) enthält WEBAUTHN_ASSERTION ab Strukturversion 4 das Feld dwUsedTransport. Nur genau NFC (0x02) oder SMART_CARD (0x40) werden unterschieden. Alte Strukturen, Fehler, fehlende oder kombinierte Werte bleiben unbestimmt. Selbst eine übereinstimmende Anzeige beweist weder denselben Leser noch dieselbe Karte.

Nächster Entwicklungsschritt im Labor: Die native Komponente muss die Anmeldung selbst ausführen, die einmalige Serveranfrage und die Anmeldeantwort mit einer vertrauenswürdigen Gerätebestätigung verknüpfen und veraltete oder widersprüchliche Beobachtungen verwerfen. Vor einer Freigabe müssen Zuordnung zum konkreten Leser und zur Karte sowie der Widerruf bei Entnahme nachgewiesen sein. Keine weiteren direkten PC/SC-Kartenkommandos. Keine S2/S3-Freigabe aus Browserhinweisen oder allein aus dem Windows-Wert.

[Windows-Prüflauf](https://github.com/masterxfix/MOSA-2/actions/runs/51562538787) bestanden. 768 simulierte Kombinationen aus den Strukturversionen 4 bis 6 und den Werten 0 bis 255 sowie gesonderte Fehlerfälle. [Isoliertes S01-Labor](https://github.com/masterxfix/MOSA-2/actions/runs/51562538756) bestanden. Keine reale Windows-Anmeldung und kein Zugriff auf den cyberJack in diesen Läufen. C02 und C03 bleiben offen.

### C02/C03 · Windows-Anmeldung und Sitzungsprüfung im Labor

Stand 24.12.2026. Der [Windows-Baustein](../../scripts/s01/windows_login.hpp) ist eine C++-Bibliotheksfunktion für einen vertrauenswürdigen Aufrufer. Sie verlangt eine einmalige 32-Byte-Anfrage des Labors und die registrierte Kennung, beschränkt die Anmeldung auf die M2-Testdomain und fordert einen externen Authentifikator mit Benutzerverifikation an. Nur die Antwort zur serverseitigen Prüfung wird als JSON zusammengestellt. Die Transportmeldung bleibt eine getrennte lokale Diagnose. Ein erfolgreicher Funktionsaufruf verleiht keine Rechte.

- [Windows-Test](https://github.com/masterxfix/MOSA-2/actions/runs/51563552438) mit MSVC und der Windows-WebAuthn-Bibliothek bestanden. Die API-Version wurde auf dem Testrechner abgefragt. Für den Dialog kamen simulierte Rückgaben zum Einsatz. Prüfung von Abbruch, Kennung, Benutzerverifikation, Datenlänge, Transporttrennung und Freigabe der Antwort.
- [PHP- und Chrome-Test](https://github.com/masterxfix/MOSA-2/actions/runs/51563668606) bestanden. Ein virtueller USB-Schlüssel signierte im lokalen Testprofil. Der PHP-Endpunkt prüfte eine Antwort mit den für den Windows-Baustein vorgesehenen Feldern. Die fremde Sitzung blieb S0, die ursprüngliche erreichte einmalig S1. Erneute Verwendung und Abschluss nach Abbruch wurden abgewiesen.
- Beide Prüfungen laufen getrennt. Es gibt noch keinen vertrauenswürdigen Aufrufer zwischen der aktiven Browsersitzung und Windows. Der PHP-Endpunkt behandelt den Browserzugang weiterhin nach der bisherigen S1-Regel. Vor jeder Erweiterung sind die native Benutzerverifikation auch serverseitig durchzusetzen und die Gerätezuordnung zu prüfen. Kein Test mit persönlicher Karte, keine Installation und keine Änderung am aktiven Zugang. C02/S2 und C03/S3 bleiben offen.

### Native Benutzerverifikation im S01-Labor

Der separate Vorgang `nativeLogin` setzt Benutzerverifikation voraus. Die Sitzung speichert die Anforderung zusammen mit der einmaligen Challenge. Beim Abschluss prüft PHP das signierte UV-Bit gemäß dieser Vorgabe. Ein Feld im Abschluss kann sie nicht ändern. Der bisherige Browserweg bleibt bei maximal S1. Auch eine gültige native Antwort erreicht höchstens S1. Die Wahl des Vorgangs beweist weder einen nativen Aufrufer noch Karte, Position oder Gerät.

Regression in `tests/s01/access.py` mit virtuellem USB-Schlüssel. Eine gültige Signatur mit Anwesenheit ohne Benutzerverifikation muss bei der nativen Anfrage scheitern und die Anfrage verbrauchen. Danach muss eine neue verifizierte Anmeldung funktionieren.

Am 24.12.2026 im [Testsystem veröffentlicht](https://github.com/masterxfix/MOSA-2/actions/runs/51565376165), alle drei Dateien zurückgelesen. Im Chrome-Test mit virtuellem USB-Schlüssel erreicht „Mit Benutzerverifikation prüfen“ S1. Der Browser lässt die Transportauswahl bei diesem Vorgang offen. Der native C++-Baustein ist weiterhin getrennt. Für die Abnahme am cyberJack Testschlüssel in der aktuellen Sitzung registrieren, dann den neuen Knopf mit gesteckter Karte verwenden und den letzten Anmeldeversuch getrennt von der Leseranzeige auswerten. Kein Nachweis für S2 oder S3.

### Testzuordnung und Anmeldung im selben Durchgang

Am 24.12.2026 im [Zugangslabor veröffentlicht](https://github.com/masterxfix/MOSA-2/actions/runs/51566824559). „Registrieren und anmelden“ startet nach der Registrierung eine eigene signierte Anmeldung mit verpflichtender Benutzerverifikation. Wenn die zweite Bestätigung ausbleibt, bleibt die Registrierung erhalten. Dann „Mit Benutzerverifikation prüfen“ verwenden. Ohne Zuordnung bleibt S0.

Die feste Frist beginnt erst bei erfolgreicher Registrierung. Die Zuordnung gilt bis zu acht Stunden in der PHP-Testsitzung. Bei Verlust des Sitzungscookies, serverseitiger Bereinigung oder „Testzuordnung löschen“ endet sie früher. Der Tab prüft bei gesperrter Sitzung mit Zuordnung alle fünf Minuten den Status. Keine Verlängerung der absoluten Frist. Die 60 Sekunden für S1 sowie die Einmalverwendung der Anfragen bleiben unverändert. „Sitzung sperren“ entfernt die Freigabe und erhält die Zuordnung.

[Automatisierter Test](https://github.com/masterxfix/MOSA-2/actions/runs/51566824763) mit virtuellem USB-Schlüssel prüft den kombinierten Ablauf, die serverseitige Frist, Sperren, Neuladen, Wiederanmeldung und Löschung. Die Kartenposition bleibt eine Anzeige. C02/S2 und C03/S3 bleiben offen.

### 24.12.2026 · Bestätigte Registrierung und offene Folgeanmeldung

Im Live-Test zeigte der Leser NFC. Um 11:45:44 Uhr MEZ bestätigte die Seite die Testzuordnung bis längstens 19:45 Uhr. Die Folgeanmeldung zeigte nach mehr als 90 Sekunden noch die Windows-Aufforderung, obwohl die Serveranfrage nach 60 Sekunden verfällt. Kein bestätigtes S1 in diesem Versuch. Die Zuordnung blieb nach dem Neuladen bestehen. Die anschließende Prüfung ist unten dokumentiert.

[Änderung im Labor](https://github.com/masterxfix/MOSA-2/actions/runs/51568991986). Die Oberfläche zählt pro Dialog bis zu 55 Sekunden herunter, fordert den Abbruch an und verwirft verspätete Ergebnisse. Fünf Sekunden Reserve für den Server. Nach Neuladen wird eine offene lokale Anzeige als unbestätigt gekennzeichnet. [Chrome-Test mit absichtlich ausbleibender Antwort](https://github.com/masterxfix/MOSA-2/actions/runs/51568992015) bestätigt S0 und erhaltene Testzuordnung. Beide veröffentlichten Dateien zurückgelesen. Live in Chrome 1,353 s einschließlich Statusabfrage.

### 24.12.2026 · S1 mit verpflichtender Benutzerverifikation bestanden

Um 12:26:38 Uhr MEZ startete „Mit Benutzerverifikation prüfen“ im bestehenden Chrome-Labortab ohne erneute Registrierung. Um 12:27:05 Uhr bestätigte M2 Signatur und Benutzerverifikation. Der Leser zeigte NFC. Danach meldete der Leser „Keine Karte“, während der Server weiterhin S1 bestätigte. Nach Ablauf der 60-sekündigen Laborfrist wechselte die Sitzung automatisch zu S0. Die Testzuordnung blieb erhalten.

Für S1 kann die Karte nach der Bestätigung entfernt werden. Dauerhaftes Auflegen ist keine Voraussetzung. Die letzte Bestätigung im Verlauf gewährt keine Rechte. Kein neuer Kartentest für diesen Nachweis erforderlich. Der nächste offene Schritt ist die verlässliche Bindung von Anmeldung, Karte, Leser und Sitzung für S2 und S3. Der tatsächlich benutzte Übertragungsweg wurde durch die Leseranzeige allein nicht nachgewiesen.

### 24.12.2026 · Gerätebestätigung im isolierten PHP-Test

[Prüflauf](https://github.com/masterxfix/MOSA-2/actions/runs/51575923065) mit lokalem PHP-Server, Chrome, virtuellem WebAuthn-Schlüssel und simuliertem Leser bestanden. Der Testserver bindet die signierte Meldung an die aktuelle Sitzung, die registrierte Kennung, die verifizierte Antwort, den Testgeräteschlüssel, die Leserkennung und eine fortlaufende Kartenpräsenz. Die einmalige Anfrage gilt höchstens 850 ms ab Ausgabe. In S2 liefert der Testserver ein synthetisches Depot, in S3 zusätzlich ein Testjournal. Drei Entnahmen je Stufe, Ausbleiben, Wechsel, fremde Sitzung, falsche Zuordnung und wiederverwendete Meldungen geprüft. Kein Nachweis der Entzugszeit auf Franks PC. Der Testschlüssel des Geräts wird nur für den lokalen Lauf erzeugt. Ohne diesen Testaufbau kann der Zugang keine Zusatzrechte erteilen.

**Keine Wiederholung von A, B oder der S1-Anmeldung für diesen Befund.** Die echte Karte hat S1 mit Benutzerverifikation bereits am 24.12. um 12:27:05 Uhr nachgewiesen. Die Anzeige allein belegt keine Identität der aufgelegten oder gesteckten Karte. Offen ist der Nachweis, dass eine vertrauenswürdige Windows-Komponente die konkrete Anmeldung am zugeordneten Leser derselben Karte zuordnen und jede Unterbrechung erfassen kann. Erst mit dieser zusätzlichen Messmöglichkeit ist ein weiterer Hardwaretest für C02/C03 sinnvoll. Kein automatischer Wiederaufstieg nach einer Unterbrechung. Kein Zugriff auf Nutzerdaten.

### 24.12.2026 · Getrennter AI-Zugangstest

Der Abruf der bisherigen statischen Ansicht erhält eine eigene, einmalige WebAuthn-Anfrage mit verpflichtender Benutzerverifikation. Zugelassen ist nur die zuvor in Chrome abgeglichene, befristete Testzuordnung. Eine Neuregistrierung oder S2 im Labor schaltet AI nicht frei. Die AI-Prüfung speichert keine weitere Anmeldeberechtigung und erhält keine PIN. Die beiden HTML-Einstiege enthalten keine AI-Nutzdaten. Alte öffentliche Repository-Stände bleiben außerhalb dieses Zugriffsmodells.

Die Positionsmeldung ist ein unsigniertes Zusatzsignal. Die physische Bindung an den Authentifikator und der verwendete Transport bleiben offen. Keine Freigabe für persönliche Daten oder externe Dienste. Bei ungültiger Meldung, abgebrochener oder ungültiger Anmeldung bleibt die Anzeige neutral. Nach lokaler Unterbrechung, Seitenwechsel oder Ablauf muss der Inhalt geschlossen bleiben. Tests in tests/s01/ai_gate.py nutzen ausschließlich einen lokalen Server und simulierte Geräte.

### 24.12.2026 · AI in getrennten Browsern

Das ursprüngliche AI-Labor verlangte die Registrierung in derselben PHP-Sitzung. Nach bestätigter Anmeldung in Chrome war das dortige AI-Fenster offen, eine zweite Ansicht meldete weiterhin eine Ablehnung. Für den browserübergreifenden Test darf ausschließlich die vorher geprüfte Zuordnung den öffentlichen Prüfschlüssel im privaten temporären Serververzeichnis hinterlegen. Die ursprüngliche Frist bleibt unverändert. Kein Browser übernimmt einen Login, eine Anfrage oder eine Freigabe aus einem anderen Browser. Nach dem Zurücksetzen der ursprünglichen Zuordnung oder nach Fristablauf werden keine neuen Antworten mehr freigegeben. Abgelaufene Einträge werden beim nächsten Zugriff entfernt. Eine schon gelieferte Testansicht bleibt lokal an die bisherige Anzeigeprüfung gebunden.

Der Test mit zwei isolierten Browserkontexten startet vor der Zuordnung, erwartet eine Ablehnung, öffnet nach eigener Bestätigung im selben Dokument und prüft Entnahme sowie Widerruf. Keine Aussage über die lokalen Berechtigungen eines anderen Browsers am echten Rechner.

### 24.12.2026 · AI in Opera und Beginn vor der Kartenpräsentation

Im zuerst verbundenen Chrome-Fenster war nach bestätigter Benutzerverifikation die geschützte AI-Ansicht sichtbar. Eine andere Sitzung erhielt zunächst keine eigene Anfrage. Mit der gemeinsamen befristeten Testzuordnung erreichte Opera den Windows-Dialog. Bei bereits gesteckter Karte wartete dieser auf eine neue Präsentation. Nach Herausziehen und Wiedereinstecken während des Dialogs bestätigte der Benutzer den Zugang in Opera. Diese Beobachtung belegt keine PIN-Abfrage bei unverändert gesteckter Karte.

Der neue Aufruf darf bereits bei leerem Leser eine einmalige WebAuthn-Anfrage starten. Das erteilt keine Berechtigung. Der bisherige Einstieg bleibt für offene Seiten erhalten. Vor Auslieferung bleiben die feste Testzuordnung, serverseitig geprüfte Signatur, Benutzerverifikation und Kontaktmeldung erforderlich. Der Browser prüft erneut vor der Anzeige und entzieht sie bei Kontaktverlust. Test mit zwei isolierten Browserprofilen, später Präsentation sowie Ablehnung fehlender oder abweichender Schlusssignale bestanden (51587483054). Das neue Timing am realen Leser bleibt offen. Der tatsächliche Signaturtransport ist weiterhin nicht attestiert.


### 26.12.2026 · Trennung von Kartenregistrierung und Sitzung

Der Laborablauf bleibt auf acht Stunden begrenzt. Die AI-Registrierung ist unabhängig davon. Die externe Freigabe bezieht sich ausschließlich auf den in der persönlich bestätigten S2-Sitzung angezeigten HMAC-Prüfwert. Keine Freigabe allein über das Labor. Die Kennung der freizugebenden Karte, der öffentliche Schlüssel und die Kontobindung gehen in den mit einem zufälligen Sitzungswert gebildeten Prüfwert ein. Der Prüfwert ist kein Anmeldemittel. Bei Kartenwechsel nach Widerruf eine neue Sitzung und einen neuen Abgleich verwenden.

Im isolierten Test fehlende Zuordnung, Ausfall des Helfers, NFC, Kontakt, leeren Leser, Entfernung und Profilwechsel prüfen. Nach Labor-Reset erneut anmelden, die Zweckbindung der Widerrufsanfrage und die Ablehnung nach Widerruf prüfen. Am Gerät zusätzlich den Neustart des Helfers und die Anmeldung am Folgetag kontrollieren. Bei Verlust administrativ die Registrierung im privaten Verzeichnis sperren und den freigegebenen Prüfwert zurückziehen. Alte Sicherungen nicht zur Reaktivierung verwenden.


### 26.12.2026 · Persönliche AI-Ansicht wieder über den M2-Zugang

Für die statische Ansicht im Menü und beim Direktaufruf reicht die persönliche M2-Anmeldung. Der Server prüft die vorhandene M2-Zugangsregel und schließt die beiden Dienstkonten aus. Die Seite fordert keine Kartenbestätigung und erteilt keine Freigabe für NOVA. Vorhandene Zuordnungen bleiben erhalten. Die bisherigen Kartenprüfungen beziehen sich auf den getrennten Kartendialog und die ausdrücklich ausgelöste NOVA-Anfrage.

Direktaufruf, Menüwechsel und Rückkehr in Chrome mit „Nutzung & Kontingente“ und dem Lesersymbol prüfen. Die automatisierten Tests prüfen den normalen Zugang ohne Kartenhelfer und die Ablehnung von anonymen Anfragen und Dienstkonten getrennt von den bisherigen Kartentests.
