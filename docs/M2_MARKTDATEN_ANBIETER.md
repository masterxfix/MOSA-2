# MOSA 2 – Kursquellen für Aktien und ETFs

## Betriebsstand am 20. Dezember 2026

Alle aktiven ISINs verwenden denselben M2-Collector, die gleiche Kursauswahl und denselben Datenbank-Writer. Der Minutenjob rotiert durch die Registrierung. Die Größe der Gruppe wächst mit dem Bestand. Die Marktdatenansicht liest gespeicherte Ergebnisse alle 30 Sekunden. Handelszeit, Erfassungszeit, Kursart und Originalwährung bleiben unterscheidbar.

| Quelle | Betrieb im privaten M2 | Verarbeitete Informationen |
| --- | --- | --- |
| Lang & Schwarz | Automatische ISIN-Abfrage | Identität, Wertpapierart, Geld/Brief, Größen, Trades, Tabellen und weitere gelieferte Felder |
| Börse Frankfurt | Automatische ISIN-Abfrage für XFRA | Handelsdaten und vollständige erfolgreiche JSON-Antwort |
| Deutsche Börse | Automatisch für DGAT und DFRA vor und nach Handel sowie DETR nach Handel | Alle zur registrierten ISIN passenden Datensätze der verarbeiteten Dateien, einschließlich Preis, Mengen, Quellkennungen und Zeitstempeln. Tradegate nutzt diesen Dateidienst. |
| Xetra-Vorhandel, gettex (zusätzlich manueller Aktienlink im Labor) und Nasdaq Nordic ETP-Vorhandel | Auf ausdrücklichen Abruf je veröffentlichter Datei | Der Abruf filtert die Gesamtmarktdatei nach der aktuellen M2-Registrierung. M2 speichert passende Datensätze und den Hash der Quelldatei. |
| Euronext | Automatischer Wechsel zwischen sieben Handelsplätzen und den Produktgruppen Aktien und ETFs/Fonds | Ausgeführte Geschäfte. In M2 anhand der archivierten Originalfelder für Oslo in NOK und ETFP in EUR verifiziert. |
| Nasdaq Nordic/Baltic | Fünf automatische Ströme für Nordic und Baltic Equity vor und nach Handel sowie Nordic ETP nach Handel | Die Prüfprotokolle weisen je Strom heruntergeladene Publikationen, Anzahl passender Datensätze und Abrufstatus aus. |
| Nasdaq USA | Der zentrale Collector prüft täglich die [Monatsstatistik](https://www.nasdaqtrader.com/trader.aspx?ID=marketsharedaily) für abgeschlossene US-Kalendermonate. | Eine unveränderte private Originaldatei je Bericht. Die aufgeklappte ISIN liest ausschließlich „NASDAQ Matched Volume“ für den zugeordneten US-Ticker. [Persönliche, nichtkommerzielle Nutzung](https://www.nasdaqtrader.com/trader.aspx?id=copydisclaimmain). |
| OpenFIGI | Automatische Zuordnung über die registrierte ISIN | Alle zurückgegebenen Listings und Kennungen bleiben erhalten. Die Kursauswahl verwendet dafür ausschließlich Handelspreise aus den Kursquellen. |
| Hongkong (DataCedar) | Aus der gespeicherten OpenFIGI-Zuordnung ermittelt M2 den eindeutigen Hongkonger HKD-Code. | Der zentrale Minutenjob prüft je Lauf höchstens ein fälliges Wertpapier und speichert bestätigte Tagesvolumen in Stück. [HKEX-Handelskennungen](https://www.hkex.com.hk/Services/Trading/Securities/Overview/Trading-Mechanism/HKD-RMB-Dual-Counter-Model?sc_lang=en) |
| LSEG (XLON) | Vor- und Nachhandel im zentralen Minutenjob, 15 Minuten verzögert | Vollständige Quellenfelder je registrierter ISIN. Dateien über 8 MiB je Minute sind manuell abrufbar. |
| Baader Bank / Baader Trading | Geprüft am 20.12.2026. Auf Nutzerentscheidung kein Datenlieferant. | Keine Abfrage oder Speicherung. Die neun geprüften Umsätze stimmten bei Minute, Kurs und Stückzahl mit dem gettex-Chart überein. Kein eigener Handelsplatz für diese Beobachtungen. |
| Yahoo Finance | Im Betrieb ausgeschlossen · 20.12.2026 | Nur Offline-Test in `scripts/lab/yahoo_daily.php` mit synthetischen Chartdaten nach MOSA-Vorbild. US-Tagesvolumen und USD-Schlusskurs nur bei bestätigter Lücke je Feld und abgeschlossener Sitzung. Keine Zuordnung zu gettex, XNAS-Einzelausführungen oder Monatswerten. Kein Abruf, keine Speicherung. Vor Integration Nutzungsrechte klären und gesonderte Freigabe einholen. |
| Twelve Data, EODHD | Durch Nutzerentscheidung ausgeschlossen | Historische Implementierungen bleiben als Entwicklungsreferenz erhalten. |

Der Preis für die Anzeige und die Archivierung sind voneinander unabhängig. M2 bewahrt auch weitere Felder und passende Trades anderer Handelsplätze auf, wenn ein frischer deutscher Geld-/Briefkurs die Anzeige bestimmt. Vollständige Quellenzeilen liegen als komprimierte Dateien im privaten M2-Bereich. Die Datenbank verbindet sie über ISIN, Quelle, Zeit und Prüfsumme. Ein erfolgreich gelesener Marktbericht kann für die registrierten Wertpapiere null Treffer haben.

Die Marktdatenseite zeigte NEL und UBTECH als Aktien sowie iShares Global Clean Energy Transition als ETF. Alle drei hatten automatisch gespeicherte EUR-Kurse. Die private Datenbank lieferte zusätzlich Euronext-Handelsdaten mit MIC und Originalwährung und OpenFIGI-Zuordnungen für beide Wertpapierklassen. Die Nachweise beziehen sich auf die dokumentierten Börsen und Instrumente. Ein offizieller HKD-Handel für UBTECH und eine weltweite 24-Stunden-Versorgung sind weiterhin offen.

- [Zentraler Quellenkatalog](../api/market_sources.php)
- [Qualifizierung und automatischer Observation-/Current-Readback](https://github.com/masterxfix/MOSA-2/actions/workflows/m2-market-qualified-release.yml)
- [Datenbankmessung und Quellenstatus](https://github.com/masterxfix/MOSA-2/actions/workflows/m2-market-read-performance.yml)
- [Manueller Abruf großer Marktdateien](https://github.com/masterxfix/MOSA-2/actions/workflows/m2-market-files-on-demand.yml)

## Historischer Stand vom 12. November 2026

<details>
<summary>Damals aktive Quellen, frühere Abnahmen und Einzelprüfung NZX anzeigen</summary>

**Dokumentationsstand:** 12.11.2026. **Aktiver M2-Collector:** `a82439c0`; ein gemeinsamer ISIN-Kursauswahlweg für Aktien und ETFs, live nachgewiesen. Die internationale Originalwährungsabdeckung ist weiterhin keine freigegebene Gesamtfunktion.

> **Wichtig:** „Anbieter erreichbar“ ist nicht dasselbe wie „Kurs gespeichert“. Die internationale Heimatmarktversorgung ist noch nicht vollständig live abgenommen.

## 1. Wer liefert was?

| Kursanbieter | Aufgabe in MOSA 2 | Automatische ISIN-Abfrage | Unter welchen Bedingungen wird er bevorzugt? |
| --- | --- | --- | --- |
| **Lang & Schwarz (TradeCenter)** | ISIN-Suche, Instrumentendetails/Namensinformation, Geld-/Brief-Offerte und Handelswerte | **Aktiv** | Für Aktien und ETFs identisch: qualifizierter Geld-/Briefkurs kann im gemeinsamen Quotenvergleich gewinnen |
| **Tradegate BSX** | ISIN-bezogene Geld-/Brief-Offerte und letzte Umsätze | **Aktiv** | Für Aktien und ETFs identisch: kein typabhängiger Vorrang; Bewertung derselben Kursqualität |
| **Börse Frankfurt** | Letzter Kurs vom gezielt abgefragten Handelsplatz **XFRA** | **Aktiv** | Für Aktien und ETFs identisch: **Last-Trade-Fallback**, wenn keine geeignete vollständige Geld-/Brief-Offerte ausgewählt wird |
| **Yahoo Finance** | Früher für internationale Kurse (z. B. NEL in NOK) genutzt; heute nur historischer Entwicklungsnachweis | **AUSGESCHLOSSEN** (12.11.2026) | **Keine Nutzung in M2:** weder automatische noch manuelle Kursabfrage; keine Auswahl oder Speicherung |
| **Twelve Data** | Früher vorbereiteter internationaler ISIN-Adapter; kostenfreier Umfang und Konditionen ungeeignet/undurchsichtig für M2 | **AUSGESCHLOSSEN** (12.11.2026) | Keine automatische/manuelle M2-Kursabfrage, Registrierung oder Auswahl |
| **EODHD** | Früher vorbereiteter internationaler ISIN-Adapter; kostenloses API-Kontingent unzureichend für M2 | **AUSGESCHLOSSEN** (12.11.2026) | Keine automatische/manuelle M2-Kursabfrage, Registrierung oder Auswahl |
| **Euronext (inkl. Oslo)** | Öffentliche Vor-/Nachhandelsdaten, mögliche NOK-Kurse für NEL | **ZU PRÜFEN · nicht integriert** | ISIN-Zuordnung, NOK/MIC, Datenumfang, Abruf und Speicherrechte einzeln prüfen |
| **Nasdaq Nordic/Baltic** | Veröffentlichte Vor-/Nachhandelsdaten nordischer und baltischer Börsen | **ZU PRÜFEN · nicht integriert** | ISIN, Börsen-MIC, Originalwährung, Format und Nutzung prüfen |
| **London Stock Exchange (LSEG)** | Verzögerte Handelsplatz-/Marktdaten des Londoner Markts | **ZU PRÜFEN · nicht integriert** | Quelle, ISIN, Einheit/GBX, Format, Nutzungsbedingungen prüfen |
| **Deutsche Börse (MiFIR-Dateien)** | Separates offizielles verzögertes Datenprodukt, **nicht** die aktive Frankfurt-API | **ZU PRÜFEN · nicht integriert** | Marktabdeckung, ISIN/MIC, Datei-Format, Lizenz/Automatisierung prüfen |
| **gettex (Börse München)** | Verzögerte Pre-/Posttrade-Dateien | **ZU PRÜFEN · nicht integriert** | ISIN/MIC, Dateiverfügbarkeit, automatischer Abruf und Speicherung prüfen |
| **OpenFIGI** | Internationale ISIN-/FIGI-/Ticker-Zuordnung, **keine Kurse** | **ZU PRÜFEN · nicht integriert** | Kennungsqualität, Mehrfachtreffer, Limits und Nutzungsrechte prüfen |

**Klarstellung zur Tabelle:** **Drei Quellen sind tatsächlich aktiv; Yahoo Finance, Twelve Data und EODHD sind ausdrücklich ausgeschlossen. Sechs weitere Kandidaten haben ausschließlich den Status „ZU PRÜFEN“.** Historische Adapter/Tests bleiben als Entwicklungsreferenz, keine Betriebsfreigabe. Wiederaufnahme ausgeschlossener Quellen ausschließlich nach neuer ausdrücklicher Nutzerentscheidung, separatem überprüftem Nutzungsrecht und erfolgreicher Live-Abnahme. Kandidaten im `api/market_sources.php` haben `scheduled=false`, `status=candidate` und `requests=[]`: kein Adapter, keine Provider-GETs, keine DB-Registrierung, keine Schreibfreigabe.

**Aktueller Abnahmenachweis (12.11.2026, 20:21 UTC):** Die aktive private Collector-Version `a82439c0` verarbeitet im selben Minutenjob **Aktien und ETFs** mit **derselben Kursauswahl** und dem gemeinsamen M2-Writer. Nach der Umschaltung wurden sowohl **DroneShield (Aktie, Tradegate BSX, EUR)** als auch **iShares Automation & Robotics (ETF, Lang & Schwarz, EUR)** erneut als Current gespeichert. Der ETF erhielt damit nach dem Entfernen des pauschalen Tradegate-Vorrangs einen tatsächlich anders gewählten Anbieter. Unabhängiger Read-only-DB-Readback: **3 ISINs, 19 Währungseinheiten, 0 Yahoo-Quellen, 0 freigeschaltete internationale Quellen**. Der geöffnete M2-Marktdaten-Tab zeigte beide aktualisierten Werte und **233 ms** angezeigte Seitenladezeit; das war eine **DOM-/Textprüfung, kein visueller Screenshot**. **Internationale native Live-Kurse bleiben ungetestet, weil die Anbieterrechte noch fehlen.**

Belege: [Aktiver Collector/Unveränderter übriger Cron](https://github.com/masterxfix/MOSA-2/actions/runs/43298963840) · [Unabhängiger Live-Readback: Aktie + ETF](https://github.com/masterxfix/MOSA-2/actions/runs/43299387626) · [Gemeinsame Kursauswahl: 83/83 Tests](https://github.com/masterxfix/MOSA-2/actions/runs/43297929873).

## 2. Welche Quelle wird WANN tatsächlich ausgewählt?

### Vorbedingung: Eine Quelle muss verfügbar und berechtigt sein

- Ein **einziger** M2-Minutenjob verarbeitet die registrierten ISINs zurzeit in Chargen von bis zu **2 Einträgen**. Die angezeigte M2-Tabelle liest gespeicherte Kurse **alle 30 Sekunden**, ohne einen neuen Börsenabruf auszulösen.
- Maßgeblich sind der **gemeinsame Quellenkatalog**, die M2-Datenbank-Registrierung, die Scheduler-Sperre, der Quellencooldown und bei internationalen Anbietern zusätzlich private Rechte und Tages-/Minutenkontingente.
- Geprüft werden insbesondere passende ISIN, zugelassene Datenquelle, Preis, echter Marktzeitpunkt und eine in M2 **eingefrorene Originalwährungseinheit**. Es erfolgt **keine erfundene Umrechnung in EUR**.

### Internationale Kandidaten: ausdrücklich ausgeschlossen

**Twelve Data und EODHD dürfen nicht im M2-Collector aktiviert werden.**
Der gemeinsame Quellkatalog `api/market_sources.php` enthält weiterhin die historischen
Providerkennungen, liefert sie aber **nie** als aktive Quelle zurück, auch nicht
mit alten Berechtigungs-Flags. Der Quellen-/URL-Guard weist ihre Requests ab.
Die aktivierte private Release-Version war bereits vor dieser Entscheidung ohne
diese Anbieter konfiguriert. Die GitHub-Regel ist für künftige Releases maßgeblich.

**Neue internationale Originalwährungsquellen** werden nach ISIN, bestätigtem
Börsen-MIC, Originalwährung, Marktzeit und erlaubter Nutzung bewertet,
nicht aus den ausgeschlossenen APIs übernommen.

### Die drei aktiven deutschen Quellen – gemeinsame Kursauswahl

**Eine gemeinsame Auswahl für Aktien, ETFs, Fonds und andere registrierte Wertpapiere:**

1. Vollständige **Geld-/Brief-Offerten** werden **pro Währungsgruppe** verglichen: zuerst Frischeklasse (fresh vor aging), dann **niedrigerer relativer Spread**, danach **geringeres Datenalter**, bei Gleichstand stabiler Quellenschlüssel.
2. Gibt es Sieger aus verschiedenen Währungsgruppen, wird derzeit derjenige mit dem **jüngsten Marktzeitpunkt** genommen; nominale Preise verschiedener Währungen werden **nicht** direkt verglichen.
3. Gibt es keine geeignete vollständige Offerte, werden gültige **Last-Trades/Snapshots** aus den erlaubten Quellen geprüft. **Jüngerer Marktzeitpunkt** entscheidet. Die Kandidatenliste ist **keine feste Priorität Tradegate vor Frankfurt oder umgekehrt**.
4. Für den Tradegate-Last-Trade muss zusätzlich die zugehörige Tradegate-Quote dieselbe ISIN nachweisen.

**Wichtig:** Die frühere ETF-Sonderauswahl (Tradegate-Vorrang, feste 0,25-%-Gegenprüfung, Berliner Uhrzeitgrenze 08:00–22:00 Uhr) ist **nicht mehr an den M2-Kurswriter angebunden**. Der ETF-/Aktien-Typ ist nur Klassifikation/Metadatum; der Quote- und Last-Trade-Weg wählt unabhängig davon denselben Anbieter für dieselbe Quelleingabe. Reale Quellenzeiten, Marktzeitstempel und Währungsqualifikation werden weiterhin geprüft. Historische ETF-Shadow-Hilfsfunktionen können noch im übernommenen MOSA-Kern stehen, sind aber nicht Teil der M2-Auswahl.

## 3. Was bedeutet die Anzeige?

| Darstellung in M2 | Tatsächliche Bedeutung |
| --- | --- |
| **Mid (Geld/Brief)** | Rechenwert aus Geld- und Briefkurs. **Kein** tatsächlich gehandelter Kurs |
| **Last Trade** | Letzter vom Anbieter gemeldeter Handelspreis. **Keine** Zusage, jetzt zu diesem Preis handeln zu können |
| **EUR, AUD, JPY usw.** | Gespeicherte Original-Währung/Kurseinheit der qualifizierten Route, **keine automatische FX-Konvertierung** |
| **Marktzeitpunkt** | Zeitstempel des Preises an der Quelle |
| **Erfasst** | Zeitpunkt des M2-Datenabrufs bzw. der Erfassung |
| **Datenalter** | Alter des tatsächlichen Marktzeitpunkts; **kein** Countdown zum nächsten Handel |

Beim normalen EUR-Vergleich akzeptiert die Auswahl in der Regel höchstens **300 Sekunden** alte Kandidaten. Twelve Data verwendet ebenfalls **300 Sekunden**; für EODHD sind **1.800 Sekunden** zulässig. Der Anbieter beschreibt EODHD-Kurse als **verzögert**. Das Alter wird nicht durch erneutes Abrufen künstlich zurückgesetzt. Ein vorhandener älterer gespeicherter Wert muss in der M2-Ansicht als veraltet erkennbar bleiben.

## 4. Aktivierung und Kostenkontrolle

- Die drei tatsächlich **automatisch aktivierten** traditionellen Quellen sind **Lang & Schwarz**, **Tradegate BSX** und **Börse Frankfurt**. Der **einzige** Collector und derselbe Observation-/Current-Writer übernehmen die Speicherung.
- **Twelve Data: AUSGESCHLOSSEN** aufgrund Nutzerentscheidung. Keine M2-Nutzung; eine private Lizenzkonfiguration darf den Ausschluss nicht aufheben.
- **EODHD: AUSGESCHLOSSEN** aufgrund Nutzerentscheidung. Keine M2-Nutzung; eine private Lizenzkonfiguration darf den Ausschluss nicht aufheben.
- **Yahoo Finance: AUSGESCHLOSSEN** (siehe Tabelle). Historische MOSA-Parser/Tests bleiben ausschließlich technische Altnachweise, keine M2-Freigabe.
- Nach Quellenfehlern **401/403/429** gibt es Abkühlphasen; ohne gültigen neuen Marktpreis gibt es **keinen fingierten neuen Current**. Die vorhandenen deutschen Quellen bleiben als Rückfall erhalten.

## 5. Bewusst dokumentierte Schwachstellen / noch keine Gesamtfreigabe

1. **Kein verifizierter internationaler Livefeed:** Die internationalen Adapter sind programmiert und getestet, derzeit jedoch nicht mit berechtigter realer Originalwährungsquelle abgenommen.
2. **Internationale Lücke:** Nach dem Ausschluss der beiden optionalen APIs ist noch keine internationale Originalwährungsquelle produktiv. Die historische internationale Auswahl im Code ist ohne freigegebene Quellen nicht erreichbar.
3. **MIC ist nicht automatisch Heimatbörse:** Eine durch den Anbieter belegte Handelsplatzkennung muss zur tatsächlichen Heimatmarktbehauptung zusätzlich fachlich eingeordnet werden.
4. **Globale Handelszeiten:** Der ETF-spezifische Berliner Ausschluss ist aus der M2-Auswahl entfernt. Handelsunterbrechungen, Feiertage und internationale Sitzungskalender sind trotzdem noch nicht vollständig live abgenommen.
5. **Abnahme offen:** Erforderlich sind echte internationale Quellenantworten aus mehreren Zeitzonen, M2-eigene Observations/Current, korrektes Kursalter, ISIN/MIC/Originalwährung und **visuelle Browserkontrolle** am tatsächlich genutzten M2-Startweg.
6. **Kursauswahl nach Aktualität:** Innerhalb derselben Währung gewinnt seit der zentralen Auswahlkorrektur der jüngste validierte `market_at`-Zeitpunkt. Ein verifizierter Handelsplatz-MIC (z. B. XETA) erhält keinen pauschalen Vorrang vor einem aktuelleren L&S-/Tradegate-Kurs. Bei gleichem Marktzeitpunkt folgen Erfassungszeitpunkt und vollständige Geld-/Brief-Offerte als Tie-Breaker; Währungen werden weiterhin nicht künstlich umgerechnet.

Es gibt **keinen separaten Collector pro Land oder einzelner ISIN**. Die historischen internationalen Adapter bleiben nur für Offline-Regressionen erhalten und sind aus der laufzeitfähigen Quellenregistrierung ausgeschlossen. Neue Anbieteradapter brauchen dieselbe zentrale ISIN-neutrale Registrierungs- und Auswahlarchitektur.

## 6. Maßgebliche Implementierungen und Tests

- [Gemeinsamer Quellenkatalog, Freigaben und Auswahl](../api/market_sources.php): **catalog()**, **scheduled()**, **allowed()**, **fact()**, **choose()**.
- [Zentraler privater M2-Collector](../scripts/market_collector/mosa_tick.php): **sourceRegistry()**, **acquire()**, **syncFact()**, **main()**.
- [Gemeinsamer Quotenvergleich](../api/market_source_engine.php): **fixlabMosaMarketQuoteRouter()** und **fixlabMosaMarketSourceLabQuoteCandidate()** für alle Wertpapierklassen; der alte **EtfShadowSelection**-Helper gehört nicht mehr zur M2-Kursauswahl.
- [Twelve-Data-Adapter](../api/market_core/twelve_data.php), [EODHD-Adapter](../api/market_core/eodhd.php).
- [Vertiefung: internationale Quellen und Lizenzvoraussetzungen](database/M2_INTERNATIONAL_MARKET_PROVIDER.md).
- [Tests der gemeinsamen Quellenauswahl](../tests/test_market_tick_sources.php), [Twelve-Data-Tests](../tests/test_twelve_data_provider.php), [EODHD-Tests](../tests/test_eodhd_provider.php), [EODHD-MySQL-Tests](../tests/test_eodhd_mysql.php).

**Pflegeregel:** Bei Änderungen der Quellenaktivierung, Kursqualitäts-/Frischeregeln oder Lizenzfreigaben diese Seite mitaktualisieren. **Diese Markdown-Seite ist nur Dokumentation; die ausführbare zentrale Quellenregistrierung bleibt allein im Code.**

## 7. Quellen-Prüfliste – sechs Kandidaten, noch nicht integriert

**Status 12.11.2026:** Alle sechs auf Wunsch vorgemerkt. **Einzelprüfung noch ausstehend.**
Die drei derzeitigen aktiven deutschen Abfrageanbieter sind nicht zwingend die einzigen
kostenfreien Quellen. Ob jede genannte externe Quelle für M2 tatsächlich kostenlos und
dauerhaft automatisiert verwendbar ist, muss **einzeln** nachgewiesen werden.
Die genannten Daten-/Dateiformate und Verzögerungen sind Rechercheansätze,
keine für M2 bestätigten Live-Schnittstellen.

| Kandidat | Erwarteter Prüfgegenstand | Prüfstatus | Originalquelle |
| --- | --- | --- | --- |
| **Euronext** (inkl. **Oslo**) | ISIN, NOK, Handelsplatz-MIC, verfügbare Prints/Quotes, Verzögerung, Rechte | **ZU PRÜFEN** | [Euronext-Daten](https://www.euronext.com/en/data/pricing-specs-agreements/mifid-ii-compliant-data) |
| **Nasdaq Nordic/Baltic** | CSV-Datensätze, ISIN, Handelsplatz, Originalwährung, Rechte | **ZU PRÜFEN** | [Nasdaq Trade Reports](https://tradereports.nasdaq.com/) |
| **London Stock Exchange / LSEG** | UK-/XLON-Handelsdaten, GBX/GBP, ISIN/MIC, Aufbewahrung | **ZU PRÜFEN** | [LSEG Delayed Market Data](https://dmd.lseg.com/) |
| **Deutsche Börse (MiFIR-Dateien)** | Offizielle Vor-/Nachhandelsveröffentlichungen; keine Verwechslung mit Frankfurt-API | **ZU PRÜFEN** | [Deutsche Börse Delayed Data](https://www.mds.deutsche-boerse.com/mds-en/real-time-data/Delayed-data) |
| **gettex (Börse München)** | Veröffentlichte Vor-/Nachhandelsdaten, ISIN, MIC, Nutzungsbedingungen | **ZU PRÜFEN** | [gettex Delayed Data](https://www.gettex.de/handel/delayed-data/) |
| **OpenFIGI** | ISIN → FIGI/Ticker/Handelsplatz-Metadaten, Mehrdeutigkeit/Quoten; **keine Kurse** | **ZU PRÜFEN** | [OpenFIGI API](https://www.openfigi.com/api/documentation) |

**Ablauf jeder Einzelprüfung:** 1. Ohne neue M2-Laufzeitanbindung die Originalquelle
und kostenlosen Nutzungsumfang prüfen; 2. automatischen Abruf und private
Speicherung rechtlich klären; 3. echte Beispieldaten und ihre Felder/ISIN/MIC/
Währung/Zeitstempel belegen; 4. Anfragekosten, Dateigrößen und Verzögerung prüfen;
5. universelle Einbindung ohne ISIN-Sonderfälle entwerfen; 6. Ergebnis in dieser
Liste auf **geeignet**, **ungeeignet** oder **weiter offen** setzen. Die
Freischaltung erfordert eine separate bewusste Entscheidung und Live-Abnahme.
OpenFIGI wird ausschließlich als Kennungsdienst geprüft, nicht als Kursanbieter.

**Kritisch:** Die Lizenz einer offiziellen verzögerten Datei ist nicht automatisch die Lizenz einer anderen Website oder Echtzeit-API desselben Anbieters. Vor Integration Datenfelder, Aktualität, MIC, ISIN, Nutzungsrechte, Rate-Limits, Host-Erreichbarkeit, unveränderte Originalwährung und korrekten Source-Current/History-Readback prüfen. Keine Anbieter-Sonderkollektoren, keine unbegrenzten Downloads.

## 8. Einzelprüfung NZX Neuseeland – 12.11.2026

**Prüfergebnis:** **NZX DIREKT: öffentlich einsehbar, für den kostenlosen automatischen
M2-Collector nicht freigegeben/nicht nachgewiesen.** Nur Recherche,
**keine** Integration, DB-Speicherung, Collectoränderung oder Aktivierung. Dies ist
eine zusätzliche Einzelprüfung und **nicht** einer der sechs bereits vorgemerkten
Börsen-/Kennungskandidaten.

**Echte öffentliche Einzelwertprobe:** [NZX / Meridian Energy MEL](https://www.nzx.com/instruments/MEL)
mit ISIN **NZMELE0002S7**, Kurs-/Handelswährung **NZD**,
**20 Minuten** Börsenwebsite-Verzögerung und einem tatsächlich datierten
Börsenstand am **13.11.2026 um 10:29 NZDT**. Die Website zeigte:
Kurs **5,76 NZD**, Tageseröffnung **5,76 NZD**, Tageshoch **5,85 NZD**,
Tagestief **5,76 NZD**, Volumen **33.621 Stück**, Umsatz
**193.934,48 NZD**, **100 Trades**, "High Bid" **5,76 NZD** und
"Low Offer" **5,85 NZD**. Weiterhin ISIN, Wertpapierart,
Marktkapitalisierung (ausgewiesen in Tausendern), ausgegebene Aktien,
KGV, EPS, NTA, Bruttodividendenrendite und historische Dividenden.
Dies beweist **sichtbare Felder eines Instruments**, keinen gesicherten
maschinenlesbaren Datenfeed und keine Vollständigkeit für jede ISIN.

**NZX-Rechte und offizieller Feed:**
- [NZX Website-Nutzungsbedingungen](https://www.nzx.com/meta-pages/terms-of-use):
  Webseite/Informationen nur zum Ansehen; keine pauschale Erlaubnis, den
  HTML-Inhalt automatisch in M2 zu kopieren und dauerhaft zu speichern.
- [NZX Data & Connectivity](https://www.nzx.com/services/products-tools/data-connectivity):
  ITCH/MDF-Marktdaten, verzögerte Daten, Tick-Daten und NZX TransferHub/SFTP
  sind gesonderte, lizenzierte Datenprodukte.
- [NZX Data Licensing](https://www.nzx.com/services/products-tools/data-connectivity/nzx-market-data/data-licensing):
  eigene Rechte für non-display-Anwendungen/abgeleitete Daten.
- [NZX Data Products](https://new.nzx.com/services/data-connectivity/nzx-market-data/data-products):
  CSV-/SFTP-Historien-/Tagesdateien als abonnierbare Produkte; kein
  nachgewiesenes kostenloses maschinenlesbares M2-Minutenprodukt.

**Unabhängige, noch nicht integrierte Alternative: NZXplorer**
([API-Dokumentation](https://nzxplorer.co.nz/developers),
[Nutzungsbedingungen](https://nzxplorer.co.nz/terms)).
NZXplorer ist **nicht** die NZX-Börse. Laut eigener Dokumentation gibt es
einen kostenlosen API-Key mit **10 Requests/Minute**, **250/Tag**, JSON-
Endpunkte unter anderem **/api/v1/companies/{ticker}** und
**/api/v1/prices/{ticker}**, ISIN-/Ticker-Identität, **tägliche** OHLCV-
Kursreihen und Bekanntmachungen. Der Anbieter beschreibt Kursreihen als
**täglich aktualisiert**, nicht als 20-minütige Intraday-Feed-Zusage.
Zudem verbieten dessen Bedingungen systematisches Speichern zur Erstellung
konkurrierender Datenbanken/Services. Ohne Account, echte Response, rechtliche
Einordnung privater M2-Speicherung und Verfügbarkeitstests **keine**
Collectoraktivierung. Das Freikontingent allein ist kein Beleg für nutzbare
intraday-kursfähige Daten.

**Statusentscheidung:** NZX als offizielle frei nutzbare *Anzeige*
belegt; als kostenlose kontinuierliche M2-API **nicht geeignet/belegt**.
NZXplorer höchstens für separate **Tagesdaten-/Identitätsprüfung offen**;
keine Alternative für das Ziel einer minütlichen Originalwährungsabfrage.
M2-Quellenkatalog, Cron, DB und die sechs priorisierten Kandidaten
bleiben unverändert. Keine stille NZX-Website-Scraping-Lösung.

</details>
