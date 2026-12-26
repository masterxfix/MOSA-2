# M2 · ISIN-Module

`assets/js/isin_quotes.js` verbindet die Module aus `assets/js/isin/`. Die Navigation ruft `MosaIsinLookup.mount(root)` auf, wartet auf `ready` und beendet die Ansicht mit `dispose()`.

| Aufgabe | Quelldateien |
| --- | --- |
| Gemeinsamer Zustand, validierte Momentaufnahme, lokale Liste | store.js, storage.js |
| ISIN, Zeitvergleich, manuelle Kurse, Anfragen und Register | quotes.js, manual.js, requests.js, registry.js |
| Sichtbarkeit, 30-Sekunden-Takt, Abbruch, Serverzeit und Ausfallhinweise | refresh.js, readState.js |
| Stammdaten, Namen, Logos, Zahlen und Berliner Zeit | marketMetadata.js, instruments.js, format.js |
| Frühe Hongkong-Meldungen und erste deutsche Kurse je Platz, getrennt von Wertung und Volumen | weekHongKong.js, weekly.js, hongKong.js |
| Hongkong in HKD, Zeit in Berlin und Datenalter, getrennt von EUR | hongKong.js, store.js, rows.js, details.js |
| Quelle des angezeigten Hauptkurses und Markierung beim zugehörigen Handelsplatz | quoteSource.js, details.js, rows.js, venueVolume.js |
| Sortierung, Filter, Tabellenmodell, Zeilen und Zellen | filters.js, table.js, rows.js, cells.js |
| Kursimpuls aus der Tagesreihe, Zeitfenster und Signalstärke | impulse.js, table.js, rows.js, filters.js, details.js |
| Ruhephase, Gemeinsamer Countdown und jüngster Anzeigekurs, EUR- und HKD-Reihenfolge | api/market_clock.php, marketClock.js, quoteDisplay.js, quoteCountdown.js, charts.js, rows.js |
| Kursreihen, Zeitachse und interaktive Anzeige | api/observations_read.php, api/market_clock.php, chartData.js, chartScale.js, chartInspect.js, charts.js |
| PNE und Nvidia · Wochenprognose und Vergleich | api/market_forecast.php, chartData.js, chartForecast.js, charts.js |
| Volumenansicht für alle Titel und Richtungen je Viertelstunde | details.js, volumeDirection.js, venueVolume.js, api/market_day_volume.php |
| Tagesvolumen, Handelsplätze und Bewertung | venueVolume.js, hkVolume.js, volume.js, api/market_volume_batch.php |
| Depot, Tagesverlauf und Beiträge beider Filter | portfolio.js, balanceMeter.js, contributions.js |
| Wochenanalyse, Auswertung und Diagramme | weekly.js, weekFeed.js, weekModel.js, weekCharts.js, weekOpenings.js, weekSignals.js, weekPanels.js, weekPodium.js, api/market_week.php, api/market_week_us.php |
| Watchlist-Aktionen, Detailzeile und Kennzahlen | watchlist.js, details.js, facts.js, positionResult.js, api/market_focus_facts.php |

Beim Menüwechsel zu Marktdaten startet navigation.js den ersten Leseabruf gleichzeitig mit dem Seitenfragment. isin_quotes.js übergibt den laufenden Abruf genau einmal an refresh.js. Der Startzeitpunkt gilt für die Anzeige der Abrufdauer und den nächsten 30-Sekunden-Takt. Ein abgebrochener Wechsel verwirft den Abruf. Hintergrundtabs und laufende manuelle Abfragen starten keinen vorgezogenen Abruf. Die Seitenladezeit umfasst weiterhin alle Daten und die Darstellung.

Jeder Aufruf von mount erzeugt einen Store. Die Zuordnung eines laufenden manuellen Auftrags und die lokal gespeicherten Depotvergleichswerte überleben die Navigation. Fachmodule erhalten ihre Abhängigkeiten über CommonJS-Importe und Funktionsparameter. Der periodische Abruf liest gespeicherte Werte. Anbieterabfragen gehören ausschließlich zum manuellen Ablauf.

Die Depot-Tagesanzeige nutzt den unveränderten `portfolio_day.return` auf einer festen Skala von ±5 %. `balanceMeter.js` animiert ausschließlich echte Änderungen der sichtbaren Rendite zwischen vergleichbaren `history_key`-Sitzungen (1,3 s Bewegung). Der Leuchtblock an der vorherigen Position, der waagerechte Pfeil vom vorherigen zum neuen Messwert sowie die Differenz der beiden angezeigten Werte in Prozentpunkten bleiben bis zur nächsten tatsächlichen Wertänderung sichtbar; die Pfeilrichtung ist unabhängig vom Vorzeichen der Rendite. Die letzten zwei beobachteten Werte werden im lokalen Browser-Speicher gespeichert und beim ersten gültigen Abruf wiederhergestellt. Bei einer zwischenzeitlichen Änderung zeigt der Hinweis den Vergleich seit der letzten gespeicherten Anzeige; unbeobachtete Zwischenwerte werden nicht erfunden. Fehlende Werte blenden den Vergleich aus, eine neue Depotzusammensetzung oder ein neuer Handelstag beginnt einen neuen Vergleich. Keine zusätzlichen Server- oder Datenbankabfragen.

Der Seitenbau verpackt alle direkt im Modulordner liegenden JS-Dateien und den Controller in `assets/js/isin_bundle.js`. Für Importe untereinander `require("./name")` verwenden. Der SHA-256-Inhaltshash versioniert das Bundle in allen sechs Einstiegsseiten. Änderungen an Quellen mit `python -B scripts/build_pages.py` erzeugen und mit `python -B scripts/build_pages.py --check` prüfen. Auf Dogado das Bundle vor den sechs Seiten übertragen.

Gezielte Tests mit `node --test tests/isin_modules.cjs` und den vier `tests/isin*_browser_check.cjs` ausführen. Für Navigation zusätzlich `node tests/market_ready_check.cjs` und den Wechsel über den Projektüberblick in Chrome prüfen.


Der Schalter am Tagesvolumen speichert die Ansicht für alle ISINs unter `mosa2-volume-view-v1` im Browser. „Heute / Vortag“ ist die Voreinstellung. Der Wechsel baut nur das Diagramm aus der letzten Detailantwort neu auf. Die Markierung der Kursquelle, der Berliner Zeitzeiger und die Zeitachse bleiben erhalten. Am Tageswechsel verfallen die alten Richtungen. Bei geänderten Mengen oder einer neuen Handelsdruckbewertung aktualisiert die offene Richtungsansicht die Daten im normalen Abrufzyklus.

`daily_volume.directions` enthält ausschließlich heute zugeordnete Stücke je MIC und Viertelstunde aus demselben geprüften Profil wie `intervals`. Gleiche Skalierung für Käufe und Verkäufe je Platz. Fehlende oder widersprüchliche Zuordnungen bleiben grau. Ohne Zeitangabe zählt die Menge nur in der Summe. Die offene Viertelstunde kann sich noch ändern. Die getrennte Handelsdruckbewertung nutzt abgeschlossene Vergleichsfenster und ihre bisherigen Mindestwerte. Tests mit `php tests/test_volume_direction.php` und `node --test tests/volume_direction.cjs`.

Der Collector erzeugt im bestehenden Durchlauf versionierte Profile und Bewertungen in seinem privaten Ordner. Der registrierte Marktdatenabruf liefert die Bewertungen gemeinsam. Nur bei fehlerfreier Verarbeitung gilt die Antwortkennung für die nächsten Abrufe derselben Viertelstunde und Sitzungsmenge. Keine Sitzung und kein belastbarer Vergleich sind reguläre Ergebnisse. Fehlende oder beschädigte Bewertungen zählen als Fehler und werden beim nächsten Abruf erneut angefordert. Für Lasttests siehe [Volumenmessung](VOLUMENMESSUNG.md).

### Wiederverwendung im Ladetest

Stufe 2 lädt `assets/js/marktdaten-depot.js` erst nach dem Gerüst. Der Seitenbau verpackt dafür den Einstieg `assets/js/ladetest/depot.js` zusammen mit `contributions.js` und seinen Hilfsmodulen. Der Test übergibt den bereits geladenen Depotstand. Die reguläre ISIN-Ansicht und ihre Aktualisierung starten dabei nicht. Stufe 3 lädt zusätzlich `assets/js/marktdaten-volumen.js` aus `ladetest/volumen.js` mit dem ursprünglichen Ring aus `volume.js` und der Kursrichtung aus `impulse.js`. Stufe 4 ergänzt die Originalmodule für Zeilen, Tabelle und Filter über `ladetest/isin.js`. Das Modul verwendet die Fabriken des Volumenmoduls in einem eigenen Kontext. Der Detailteil `ladetest/isin-details.js` lädt erst nach Auswahl. Beide arbeiten ohne Speicherung der Bedienzustände. Den Messablauf beschreibt [Marktdaten · Ladetest](M2_MARKTDATEN_AUFBAU.md).

### Stammdaten und Handelsplätze

`config/market_metadata.json` bündelt optionale Kurzbezeichnungen und Logo-Präferenzen sowie belegte Referenzbörsen je ISIN. Der Seitenbau erzeugt `assets/js/isin/marketMetadata.js` und `api/market_reference_venues.php`. Beide Ausgaben werden mit `--check` geprüft. Bei Änderungen auch die betroffenen generierten Dateien veröffentlichen. Die Oberfläche benötigt keinen zusätzlichen Abruf. Ohne Eintrag gelten automatische Kürzung, Standardlogo und MIC als Ersatzname. Der Katalog beeinflusst weder Kursauswahl noch Bewertung.

Der Collector ermittelt die Zuordnung von Handelsplätzen zu Ausführungsdateien aus `EXECUTION_FORMATS` in `api/market_day_volume.php`. Die Prüfung der Abschlusszeiten und Belege liegt in `session_close.php`. Der Adapter `hong_kong_volume.php` verarbeitet Tagesmeldungen im bestehenden Minutenlauf mit derselben Sperre und denselben Abrufgrenzen.

### M02.4a · Störungen beim Marktdatenabruf

Der letzte bestätigte Stand bleibt in der geöffneten Ansicht im Speicher. Die Berliner Uhrzeit im Hinweis bezeichnet den letzten erfolgreichen Serverabruf. Der originale Kurszeitpunkt und das Vergleichsfenster des Volumens behalten ihre eigene Bedeutung. Beim ersten Fehler erscheint eine orange Linie, ab dem zweiten aufeinanderfolgenden Fehler eine rote. HTTP 401 und 403 stoppen weiterhin die Aktualisierung. Bei einem erfolglosen Erstabruf gibt es keine Ersatzwerte.

Vor dem Austausch des Zustands prüft M2 die UTC-Revision auf Mikrosekunden, bei identischer Quelle und Einheit auch den Marktzeitpunkt. Ein zurückgewiesener Abruf kann weder die Marktuhr zurücksetzen noch eine Registeränderung bestätigen. Ein isolierter Volumenfehler erhält die zusammengehörigen alten Bewertungen nur für denselben Berliner Tag und dieselben Titel samt Beobachtungsstatus. Der nächste Abruf fordert die vollständigen Bewertungen an. Die bisherigen Aktualisierungsintervalle und Anbieterabrufe bleiben unverändert.

Die Ausfalltests in `tests/market_recovery.cjs` verwenden den echten Abruf- und Anzeigecode mit einer simulierten Uhr, einer Testoberfläche und kontrollierten Antworten. Echte WAN-Ausfälle und Collector-Neustarts sind gesonderte Prüfungen.

## Kursverlauf der Einzelwerte · 21.12.2026

Die Tagesreihe stammt aus dem registrierten EUR-Bestand. Für weitere Zeiträume lädt `chartData.js` gemeinsam die Reihen der ausgewählten ISIN über `view=chart`. Der Leser gruppiert die bereits ausgewählten, vergleichbaren EUR-Kurse nach Berliner Marktzeit. „5 Tage“ beginnt am fünftletzten regulären Tag mit Daten. Zusätzliche Kurse an Wochenenden und bekannten deutschen Schließtagen bleiben im Zeitraum. Bei kürzerer Historie verwendet M2 die verfügbaren Punkte und zeigt die Anzahl der regulären Tage. Außerhalb des gepflegten Kalenders (Dezember 2025 bis Ende 2027) gelten Wochentage mit Kursen als Näherung. Das Wochenfenster reicht von Montag 00:00 Uhr bis Samstag 00:00 Uhr exklusiv in Berlin. Jeder Tag belegt ein Fünftel der Achse. Die Kurve endet an der letzten bekannten Marktzeit, auch in der laufenden Woche.

`chartSeries` reduziert lange Reihen in Blöcken auf Hoch und Tief. Für fünf Tage und Gesamt sichert es zusätzlich den ersten und letzten Kurs je Datum des Fünf-Tage-Fensters (maximal 32 Datumsgrenzenpaare). Performance und Extremwerte beziehen sich auf den jeweiligen Zeitraum. `chartScale.js` verteilt die dargestellten Kurse bei fünf Tagen und Gesamt nach Index, bei Tag und Woche nach Zeit. Die Beschriftung der komprimierten Achse nutzt echte Marktzeiten. Die Steigung auf dieser Achse zeigt keine Geschwindigkeit pro Stunde. Im Tageschart bleiben Lücken über 30 Minuten getrennt. Handelsstarts verwenden dieselben Uhrzeiten und Kalender wie die Wochenanalyse. US-Feiertage prüft `MosaIndicators.session`.

`chartInspect.js` markiert Hoch, Tief und den letzten Punkt und liest per Maus, Berührung oder Tastatur den nächsten dargestellten Kurs ab. Der Prozentwert bezieht sich auf den ersten Punkt. Keine Interpolation, zusätzlichen Abfragen oder Zugriffe auf MOSA. Tests in `tests/test_chart_ranges.php` und `tests/isin_modules.cjs`.


## Performance in den Marktdaten

Für eine offene Depotposition zeigt `positionResult.js` den Gewinn oder Verlust in Euro. Die Rechnung lautet Bestand × letzter M2-Kurs in Euro − Gesamteinsatz. Der Leser nutzt die gespeicherten Stücke einschließlich Bruchstücken. Er berechnet die Differenz in Dezimalstellen und rundet erst das Ergebnis auf Cent. Bei fehlendem Bestand, fehlendem Einsatz oder fehlendem EUR-Kurs steht ein Strich. Ein Ergebnis von null Cent bleibt neutral. Die Prozentangabe verwendet die ungerundete Differenz geteilt durch den Gesamteinsatz. Der Positionswert benötigt nur Bestand und letzten EUR-Kurs.

Der bestehende Abruf liefert bei angemeldetem HTTPS-Zugriff über `portfolioDay` die Anzahl bewertbarer Depotpositionen (`market_covered`). Nur bei vollständigen gespeicherten Stückzahlen und EUR-Kursen enthält jede Position `market_weight` als Anteil am Marktwert der Wertpapiere. Der Ring in „Im Blick“ verwendet denselben ungerundeten Anteil wie die Prozentanzeige. Bei fehlender Bewertung entfällt er. Dafür dienen die vorhandenen Positionsstände und Kurse, auch vor der ersten Tagesmeldung. Keine weiteren Abfragen, kein Barbestand, keine Watchlist, keine geschätzten Mengen und keine Archiv-Ersatzkurse. `weight` für die Tagesbeiträge bleibt unverändert. `charts.js` aktualisiert die Kennzahlen auch bei einem allein durch andere Positionen geänderten Depotanteil.

`positionMetrics` dividiert den Gesamteinsatz durch den gespeicherten Bestand. Die Anzeige der Gewinnschwelle hat bis zu sechs Nachkommastellen. Für den Abstand gilt die ungerundete Differenz zwischen Einsatz und Marktwert, geteilt durch den aktuellen Marktwert. Im Verlust erscheint der nötige Anstieg, im Gewinn der mögliche Rückgang bis zur Schwelle. Bei Gleichstand steht „Erreicht“. „Kurs ±1 %“ entspricht dem Marktwert geteilt durch 100. Der zweite Betrag ist der Bestand mal dem Kursschritt von 1 Cent unter 10 €, 10 Cent ab 10 € und 1 € ab 100 €. Die Auswahl nutzt den ungerundeten EUR-Kurs und bleibt bei fehlendem EUR-Kurs bei 1 Cent. Erst das Ergebnis wird auf Cent gerundet. Nur die kursabhängigen Größen brauchen einen aktuellen EUR-Kurs. Die vier Kennzahlen erscheinen allein im Depot.

### Schmerzgrenze im Depot

Für diesen Modellvergleich gilt ein festes Verlustbudget je Position. Grundlage ist die vereinbarte Zahl der Sparmonate multipliziert mit der monatlichen Sparrate. Nur der resultierende Eurobetrag wird privat hinterlegt. Er gilt als Obergrenze des gesamten Verlusts je Titel einschließlich des bisherigen Buchverlusts. Die Summe aller Szenarien ist kein Risikobudget für das Gesamtdepot. Keine automatische Anpassung, Warnung oder Order.

`lossThreshold` nutzt (Gesamteinsatz − Verlustbudget) ÷ gespeicherte Stückzahl. Die zweite Zeile zeigt −100 × Verlustbudget ÷ Gesamteinsatz in Prozent. Der Grenzkurs bleibt bei Kursschwankungen gleich. M2 rechnet mit den vollständigen Bruchstücken und rundet für die Anzeige auf maximal fünf Nachkommastellen. Bei gleichem Einsatz und Budget lautet die Schwelle 0,00 €. Ein höheres Budget ist durch Kursverluste allein unerreichbar. Dann steht unter „Kein Grenzkurs“ der maximale Verlust bei Kurs null. Kosten eines Verkaufs und Steuern bleiben unberücksichtigt. Für einen fehlenden oder ungültigen Wert steht ein Strich.

`market_focus_facts.php` liest den Modellbetrag für angemeldete HTTPS-Aufrufe mit Bestand und Einsatz aus `mosa2-position-private/loss-budget.json` außerhalb des Webverzeichnisses. Die vorhandene Detailantwort liefert Betrag und Währung in `position_loss_budget`. Keine zusätzliche Datenbankabfrage. Depotaktien zeigen die Schwelle anstelle des KBV, Depot-ETFs behalten zusätzlich die Angabe zur Ertragsverwendung. Für beobachtete Aktien bleibt das KBV sichtbar. Tests mit `php tests/test_position_budget.php` und `node --test tests/position_result.cjs`.

Die Übernahme erfasst je Depot-ISIN den im MOSA-Chart ausgewiesenen Ø Kaufpreis und Gesamteinsatz in EUR als separate Positionsstände in `m2_events`. Bei Aktien können Gebühren im Gesamteinsatz enthalten sein, während der angezeigte Kaufkurs ohne Gebühren gerechnet ist. Bei ETFs gilt die verbleibende Kostenbasis. Die Auswertung liest ausschließlich M2-Daten und benötigt keine Verbindung zu MOSA. Sie bildet die offene Position ab. Realisierte Ergebnisse, Ausschüttungen und hypothetische Verkaufskosten werden nicht hinzugerechnet.

Die gemeinsame Funktion `heldUnits` liest in Tages- und Wochenberechnungen vorrangig den zum Stichtag gespeicherten Bestand. Fehlt eine Mengenmeldung, gilt die bisherige Näherung aus Gesamteinsatz und Ø Kaufpreis. Bei einem gemeldeten Nullbestand oder ungültigen Mengen greift diese Näherung nie. Für den offenen Gewinn oder Verlust gibt es keine Schätzung.

## Wochenanalyse

Die rechte Ranglistenspalte startet in „Umsatz €“. `m2.week.ranking.unit` speichert die Wahl pro Browser. `weekModel.js` addiert Centbeträge bis zum ausgewählten Tag. Die aktive Einheit bestimmt Betrag, Linienlänge relativ zum Gruppenmaximum und die Sortierung der Volumenspalte. Die übrigen Mengenansichten bleiben in Stück.

`market_week.php` bewertet den letzten Mengenstand je ISIN, Platz und Berliner Handelstag. `preparedBins` akzeptiert nur passende Profilversionen mit vollständiger Stücksumme. M2 multipliziert die Menge je Viertelstunde mit dem Mittel der EUR-Beobachtungen derselben ISIN im Zeitfenster. Ohne passende Zuordnung gilt für die betreffenden Mengen das Tagesmittel. Die Basis steht in `volume[].turnover.basis` (quarter, mixed, day, zero, missing). Gerundet wird nach der Addition aller Plätze je Tag. Positive Mengen ohne Tageskurs lassen den Gesamtbetrag offen. Fehlende Mengen und gemeldete Null bleiben unterscheidbar. ≈ kennzeichnet eine Schätzung, da die Wochenansicht keine Ausführungspreise pro Geschäft enthält. Keine zusätzlichen Anbieterabrufe, Archivdurchläufe oder SQL-Abfragen.

`MosaWeek.mount` liest über `api/market.php?view=week&back=0` die aktuelle Kalenderwoche in einer Lesetransaktion. Der Server grenzt sie in Berliner Zeit ab Montag um 00 Uhr bis zum Abrufzeitpunkt ein, längstens bis zum Ende des Freitags. Am Wochenende bleibt der Abschluss sichtbar. Für frühere Wochen gilt `back=1` bis `52`.

`weekFeed.js` aktualisiert die sichtbare aktuelle Woche montags bis freitags alle 30 Sekunden. Am Wochenende wartet die Seite bis zum nächsten Montag laut Serverzeit. Verborgene Tabs pausieren und holen den Stand beim Einblenden nach. Archivwochen bleiben stehen. Beim Verlassen enden Timer und Leseanfrage. Bei einem Fehler bleibt der letzte Stand gekennzeichnet. Ältere Antworten werden verworfen.

Die Auswahl folgt dem heutigen Register. Kursreihen kommen aus dem ungekürzten Chart-Leser, Mengen aus den gespeicherten Tagesständen je Titel und Platz. Die Basis `prior_close` ist der letzte gültige EUR-Kurs vor Montag, 00:00 Uhr Berlin, einschließlich etwaiger Sonntagskurse. `weekBases` liest pro Gruppe in einer Abfrage mit der EUR-Auswahl von `portfolioDay`, bei beobachteten Titeln auf derselben Route. Die erste aktuelle EUR-Meldung genügt für Rangliste, Tagesänderung am Montag und Kurspfad. Ohne Basis bleibt der Vergleich offen. Die Basis zählt weder als Meldung noch als Extremwert der Woche. Fehlende Volumendaten zählen je Titel und Tag unabhängig von Kurslücken. Tageswerte überbrücken keine Lücken. Der Durchschnitt gewichtet alle vergleichbaren Titel gleich. Der Wochenlauf überspringt Tage ohne Meldungen. Beim Aktualisieren bleiben Rückblick, Filter, Sortierung und geöffnete Details erhalten.

`weekSignals.js` berechnet pro Auswahl und Stichtag den Median, den Durchschnitt ohne die ersten ein bis drei Titel, den Anteil der zwei volumenstärksten Titel, die Ränge seit Montag und Tagesfolgen. `weekPanels.js` zeichnet die Vergleiche. Auch beim Abspielen bleiben die nachfolgenden Tage ausgeblendet.

`weekPodium.js` nutzt ausschließlich die bereits nach Auswahl und Stichtag gefilterten Kursreihen. Die Punktzahl entspricht der ungerundeten Kursänderung seit Montag in Prozent multipliziert mit dem Anteil der Tage in derselben Richtung. Tage mit unverändertem Kurs bleiben im Nenner. Mindestens zwei Titel brauchen lückenlose Tagesänderungen ab Montag. Die zwei höchsten positiven Punktwerte erhalten Gold und Silber. Der niedrigste negative Punktwert belegt die rote Stufe. Bei gleicher Anzeige teilen sich Titel eine Stufe. Ein Klick öffnet den gewählten Titel in der Rangliste. Das Treppchen teilt sich Wiedergabe und Aktualisierung mit der übrigen Seite.

### Handelsstart · 21.12.2026

`market_week.php` nutzt im selben Lesedurchlauf die nach Marktzeit sortierten EUR-Kurse aus `courseRows`. Es gibt keine neuen Anbieterabrufe, Tabellen oder Schreibvorgänge. `market_week_us.php` legt für jeden Berliner Tag zwei Zeitpunkte fest. DE folgt dem Xetra-Haupthandel um 09:00 Uhr Europe/Berlin, US dem Start um 09:30 Uhr America/New_York. Die Zeitumstellung folgt beiden Zeitzonen. DE nutzt die Wochentagsausnahmen aus `market_clock.php` für 2026/27 und die Schließtage im Dezember 2025 für das Archiv. Außerhalb dieser Abdeckung bleibt DE offen. Grundlage ist der [Handelskalender der Deutschen Börse](https://www.cashmarket.deutsche-boerse.com/cash-de/Handel/handelskalender-und-zeiten). US verwendet in der Ansicht weiterhin `market_indicators.js` und seinen Sitzungskalender. Ein Börsenstart bezeichnet den Messzeitpunkt. Die EUR-Kurse können von anderen Plätzen stammen.

Für 5, 15, 30 und 60 Minuten vergleicht M2 gleich lange Abschnitte vor und nach Handelsstart. Je Messpunkt zählt der letzte Kurs einer Quelle im halboffenen Fenster von fünf Minuten vor dem Messpunkt bis unmittelbar davor. Bei mehreren Quellen hat ein vollständiges Tripel Vorrang, danach die geringste Summe der Kursalter. Eine Meldung genau zur Eröffnung beeinflusst den Startwert nicht. Erst abgeschlossene Zeitfenster erscheinen. Ohne ersten Messpunkt bleibt nur die Änderung ab Start. Die bisherigen US-Stundenpaare bleiben für bestehende Clients erhalten.

`weekOpenings.js` bildet Ø und Median aus den Beträgen vollständiger Paare bis zum gewählten Tag. Im Vergleich zählen nur die beiden Bewegungen nach Start für dasselbe Wertpapier am selben Tag. Gleiches und entgegengesetztes Vorzeichen werden getrennt gezählt. Null bleibt in der Statistik, ohne einer Richtung zugeordnet zu werden. Die Tabellenzeilen behalten das Vorzeichen. In der laufenden Ansicht folgt die Automatik dem letzten abgeschlossenen Fenster. Erneutes Anklicken der fixierten Dauer aktiviert sie wieder. Bei Wechsel von Woche, Filter oder Stichtag bleiben die Bedieneinstellungen erhalten.

Die Depotzeile misst separat die vorzeichenbehaftete Rendite am gewählten Tag. Das Modell nutzt dieselben konstanten Tagesstückzahlen wie die Wochenrechnung und gewichtet mit den Positionswerten unmittelbar vor dem jeweiligen Start. Startkurs und Endkurs müssen aus derselben Quelle stammen. Im Vergleich teilen sich beide Börsenstarts dieselbe Titelmenge. M2 liefert nur aggregierte Renditen und Anzahl, keine Stückzahlen. In DE und US öffnet die stärkste absolute Einzelbewegung ab Start die zugehörigen Details.

Nur bestätigte Aktienreferenzen XNYS und XNAS aus dem zentralen Katalog bilden die US-Gruppe. Der Anteil am Depotwert bezieht sich auf den Stichtagskurs, die Modellbeiträge auf den Startwert der bewertbaren Depotpositionen. Stichtagsbestände werden wie in portfolioDay aus Investition und Einstand abgeleitet und konstant gehalten. Der Server liest die Startstände und berücksichtigt nur Änderungen bis zum jeweiligen Berliner Stichtag. Er gibt ausschließlich aggregierte Verhältnisse und Abdeckung zurück. Ab der ersten bewertbaren Position teilen sich die verfügbaren Titel 100 % Gewicht nach Startwert. Bei Teilabdeckung zeigt das Depotmodell den Anteil bewertbarer Titel als Anzahl. Die Kursbilanz bleibt gleich gewichtet. Weder ETF-Durchschau noch Transaktionsrendite oder Kausalität werden unterstellt.

Prüfungen mit `php tests/test_market_week.php`, `php tests/test_market_week_us.php`, `node --test tests/week.cjs tests/week_live.cjs tests/week_signals.cjs tests/week_podium.cjs` und `node tests/market_ready_check.cjs`. Für die Veröffentlichung das vollständige gemeinsame Leserpaket sowie das Wochenmodul, CSS, Bundle, Navigation, Fragment und die Seiten mit gemeinsamem Menü berücksichtigen.

### Anzeige vor dem ersten Kurs · 19.12.2026

Der registrierte Bestand kann schon vor dem ersten gespeicherten Kurs einen Titel enthalten. In diesem Fall ergänzt die geschützte Ansicht `registered` optional `registered[].archive_price` mit Preis, Währung, MIC und Handelszeit. Bei vorhandener Historie ohne zugehörigen aktuellen Eintrag bleibt die Lücke zur Prüfung offen.

`api/market_archive_price.php` liest bei Bedarf in einer Sammelabfrage bis zu 50 Lücken und je Titel höchstens die letzte erfolgreiche Frankfurter Archivdatei. Prüfen von Pfad, SHA-256, ISIN, Quelle, XFRA, EUR, Stücknotierung und positivem Preis. Die Handelszeit darf weder nach dem Abruf liegen noch mehr als sieben Tage zurückliegen. Ohne eindeutigen Nachweis bleibt der Kurs leer. Es gibt keinen zusätzlichen Anbieterabruf.

Die Anzeige nutzt das bestehende Kursmodul. Das Kennzeichen „Archiv“ verschwindet mit dem ersten regulären Kurs auch bei identischem Preis. Kein Eintrag in `items`, Kursverlauf, Tagesrendite, Depotberechnung oder Kursabgleich. Tests in `tests/test_archive_price.php` und `tests/isin_automation_browser_check.cjs`.

### Nächster Kurs · 20.12.2026

Die gefilterten Zeilen teilen sich einen lokalen Timer. `quoteCountdown.js` nutzt `marketNow` und `quoteDisplay.listClock`. Die früheste offene Empfangszeit aus `windows.de` und `windows.hk` bestimmt Höhe und Einheit der Restzeit. Eine frische EUR- oder HKD-Meldung beendet sie. Die bisherigen Frischegrenzen (15 bzw. 30 Minuten) bleiben bestehen. Die Hongkonger Nachmittagssitzung hat ein eigenes Fenster. Wechsel bei 60 Minuten und 300 Sekunden, Pause in verborgenen Tabs, Abbruch beim Verlassen. Keine weiteren Abrufe oder Schreibzugriffe.

`quoteDisplay.newerReference` vergleicht bestätigte HKD-Minutenmeldungen nach Marktzeit mit dem EUR- bzw. Archivkurs. Bei Gleichstand bleibt EUR sichtbar. Tagesbalken ohne Marktzeit und der EZB-Richtwert dienen ausschließlich als Zusatzinformation. Die Anzeige bestimmt Kurs, Datenalter, Zeitstempel und Quellenmarkierung. Die Sortierung nach Alter folgt der angezeigten Marktzeit. Der Kopfbereich behält seine eigenständige Vorrangregel.

Der gespeicherte EUR-Kurs und seine Historie bleiben getrennt. Nur sie liefern Kurssortierung, Geld/Brief, Tagesperformance, Impuls, Trend, Chart und Depotbewertung. `observations_read.php` begrenzt Beobachtungsrenditen und gemeinsame Kursreihen einschließlich der Wochenanalyse auf EUR als Währung und Einheit. Kein Beimischen von HK-Mengen in deutsche Volumina oder Handelsdruck. Die gesonderten Hongkong-Ansichten bleiben erhalten.

Prüfungen mit `node --test tests/market_clock.cjs tests/quote_source.cjs`, `node tests/isin_automation_browser_check.cjs`, `php tests/test_market_clock.php` und `php tests/test_market_euro_scope.php`.

### Depotbeiträge heute · 22.12.2026

`portfolioDay` gewichtet nur Depotpositionen mit ermittelbarer Stückzahl, heutigem EUR-Kurs und letztem gültigen EUR-Kurs vor Berliner Tagesbeginn. Die Basis ist die Summe ihrer vorherigen Positionswerte. Gewicht = vorheriger Positionswert / Basis. Beitrag in Prozentpunkten = 100 × Stückzahl × Kursdifferenz / Basis. Die erste Position erhält 100 % Gewicht. Ein unveränderter Kurs zählt mit, fehlende Werte bleiben offen. Jeder neue Stand berechnet alle Gewichte neu, ohne weitere Abfragen.

Bei angemeldeten HTTPS-Aufrufen liefert `portfolioDay` außerdem `daily_eur` als Tagesbeitrag (Bestand × Kursdifferenz in Euro, auf Cent gerundet). Beim ersten Aufruf steht die Anzeige auf Euro. Der Umschalter speichert nur die Wahl in `m2.depot.contributions.unit`. Bei fehlender Mengenmeldung steht ≈ vor geschätzten Beträgen. Der Wechsel löst keine Abfrage aus. Kursänderungen beziehen sich auf den aktuell gespeicherten Bestand, ohne untertägige Käufe oder Verkäufe als Zahlungsflüsse abzubilden. Fehlende Kurse bleiben offen.

Die Summenzeile im Depot addiert Verluste links und Gewinne rechts aus denselben Positionen wie die Liste. Eurobeträge werden in ganzen Cent addiert, gewichtete Beiträge erst nach der Addition auf drei Nachkommastellen in Prozentpunkten gerundet. ≈ gilt je Seite mit geschätztem Beitrag. Ohne bewertbare Position stehen zwei Striche, bei bewerteten Positionen ohne Verlust oder ohne Gewinn auf der jeweiligen Seite null. Weder zusätzliche Abfragen noch Speicherung der Summen. Bei „Beobachtet“ entfällt die Zeile.

`contributions.js` zeigt bei Teilabdeckung die Anzahl bewerteter Positionen und je Titel das Gewicht im Tooltip. Gesamtrendite und Tageskurve bleiben bis zur vollständigen Bewertung offen. Beobachtete Titel bleiben getrennt. Prüfungen mit `php tests/test_depot_contributions.php` und `node --test tests/isin_modules.cjs`.


### PNE und Nvidia · Prognoseversuch in „1 Woche“

Nur die Wochenansichten von PNE (DE000A0JBPG2) und Nvidia (US67066G1040) fordern über den Header X-M2-Forecast das Experiment an. Öffnet jemand eine der beiden Ansichten, prüft M2 beide Titel in derselben bestehenden Kursabfrage. Das Modul trennt die ungekürzten, vergleichbaren EUR-Kurse nach ISIN. An den Browser gehen die Kursreihe und der Wochenstand des gewählten Titels sowie die gemeinsame Statistik. Ohne Wochenabruf läuft keine zusätzliche Aufgabe im Hintergrund. Keine neue Quelle, keine zusätzliche SQL-Abfrage, kein NOVA-Aufruf. Die letzte tatsächliche Meldung jedes der zehn regulären Handelstage vor Wochenbeginn muss mindestens von 21 Uhr Berliner Zeit stammen. Es handelt sich um beobachtete Tagesendstände, keine amtlichen Schlusskurse.

Bei Lücken vor Wochenbeginn zeigt die Ansicht die Anzahl verwertbarer Tagesendstände, die fehlenden Daten und den frühesten Start, falls alle noch offenen Abschlüsse eintreffen. Für diesen Hinweis prüft M2 die nächsten fünf Kalenderwochen einschließlich der Schließtage. Es setzt keine Ersatzwerte ein. Die laufende Woche fließt frühestens ab der nächsten Woche in das Modell ein.

Der erste geeignete Abruf pro Berliner Kalenderwoche und Titel braucht zwei Tageskurse, einen höchstens 30 Minuten alten letzten Kurs zwischen 7 und 23 Uhr sowie mindestens einen folgenden regulären Handelstag. Der Server speichert Modellversion, Erstellungszeit, Marktzeit, EUR-Startwert, Streuung und Grenzen je Prüfzeit einmalig als private JSON-Datei je ISIN und Wochenmontag außerhalb der Webwurzel. Ein vorhandener ungültiger Stand wird nicht ersetzt. Ohne geeignete Daten oder bei Speicherfehlern bleibt der echte Verlauf sichtbar.

Modell eur-log-rms-10-v1 verwendet die Wurzel des Mittels der neun quadrierten logarithmischen Tagesänderungen. Die Referenz bleibt beim Startkurs. Für den h-ten folgenden Handelstag gelten Startkurs × exp(±k × Streuung × √h), innen k = 1 und außen k = 2. Die Schattierung zwischen Prüfpunkten illustriert die Entwicklung der Breite. Sie liefert keine kalibrierten Wahrscheinlichkeiten. Wochenenden und deutsche Schließtage zählen nicht.

Ab der gleichen Berliner Marktzeit ermittelt M2 den letzten Messwert aus den vorangegangenen 15 Minuten einschließlich des Prüfpunkts aus der ungekürzten Reihe. Spätere Kurse bleiben unberücksichtigt. Fehlende Werte werden nicht gewertet. Der Vergleich wird beim Abruf neu ermittelt und ändert die Prognose nicht. Achse und Bänder teilen sich die Kursskala, während Statistik, Maus und Tastatur ausschließlich den realen Verlauf nutzen. Tests mit php tests/test_market_forecast.php und node --test tests/forecast.cjs.


Der aufklappbare Vergleich liest die eingefrorenen Wochenstände für Modell 1 aus bis zu 52 Kalenderwochen ab 21.12.2026. Die Auswertung zählt jeden fälligen Vergleich je Titel genau einmal, wahlweise im Innenband, nur im Außenband oder außerhalb. Die Grenzen zählen zum jeweiligen Band. Fehlende und ausstehende Kurse stehen getrennt und gehen nicht in die Mittelwerte ein. Die mittlere absolute Abweichung ist der Betrag der Kursdifferenz zur Mitte geteilt durch den Startkurs, die mittlere Fächerbreite ist die Differenz der äußeren Grenzen geteilt durch den Startkurs. Ohne Wertung bleiben beide Größen offen.

Für den Direktvergleich müssen beide Titel in derselben Woche am gleichen Prognosetag mit derselben Zahl von Handelstagen auswertbar sein. Startzeiten der Kurse, Prüfzeiten und Zeitstempel der beiden verwendeten Istkurse dürfen jeweils höchstens 15 Minuten auseinanderliegen. Ergebnisse eines einzelnen Titels bleiben auch bei fehlendem Partner sichtbar. Ein späterer Modellwechsel erfordert eine getrennte Auswertung.

#### PNE · Richtungstest in „1 Woche“

Nur das Öffnen der PNE-Wochenansicht am Starttag kann zusätzlich eine Richtungsschätzung erzeugen. Das Modell `eur-clock-replay-60-v1` verwendet dieselbe ungefilterte zeitliche Auflösung der vergleichbaren EUR-Kurse wie der Fächer. Die ursprüngliche Mitte bleibt für beide Seiten die Schwelle. Der separate Basiskurs ist die letzte Meldung bis zum Zeitpunkt der Schätzung, frühestens der Startkurs des Fächers und höchstens 15 Minuten alt. Erstellungszeit und Marktzeit bleiben getrennt.

Die letzten 60 regulären Handelstage vor Wochenbeginn bilden das Vergleichsfenster. Je früherem Starttag zählt der letzte Kurs bis zur Berliner Uhrzeit des Basiskurses und nach der gleichen Zahl von Handelstagen der letzte Kurs bis zur Prüfzeit. Beide dürfen höchstens 15 Minuten alt sein. Fehlende Sitzungen bleiben als Lücken erhalten. Wochenenden und Feiertage zählen nicht. M2 multipliziert den Basiskurs mit dem Verhältnis von früherem Zielkurs zu früherem Startkurs und vergleicht das Ergebnis mit der unveränderten Mitte.

Ab fünf eindeutigen Vergleichspaaren gilt je Horizont `oben = rund(100 × (darüber + 1) / (darüber + darunter + 2))`. Unten steht der Rest zu 100 %. Ein rechnerischer Fall je Seite dämpft extreme Werte bei kleinen Stichproben. Gleichstände werden gesondert ausgewiesen. Die Zeiträume können sich überschneiden. Die Prozentwerte sind unkalibrierte Modellschätzungen. Es fließen weder Volumen noch Orderbuch noch zusätzliche Datenquellen ein.

Der erste auswertbare Stand wird in einer eigenen privaten Wochendatei mit der Endung `-direction.json` atomar hinterlegt. Bei einem Fehler bleibt der bestehende Prognosefächer verfügbar. Es gibt keine nachträgliche Schätzung für bereits vergangene Starttage. Die Pfeile im Chart weichen dem laufenden Kurs. Unter dem Chart bleiben die fixierte Schätzung, die Anzahl der Vergleiche und am Prüftag das tatsächliche Ergebnis sichtbar. Ein fehlender Istkurs zählt nicht als Treffer oder Fehlprognose. Der Test verändert weder die Bandwertung noch die gemeinsame Statistik mit Nvidia.

Erste Prüfung auf der Testseite am 21.12.2026 nach der [geprüften Übertragung](https://github.com/masterxfix/MOSA-2/actions/runs/50881414293). Um 20:34:42 Uhr MEZ fixierte M2 die Schätzung für PNE auf Basis von 4,545 € um 20:28:20 Uhr. Die um 12:30:08 Uhr gespeicherte Mitte von 4,6025 € und beide Bänder blieben unverändert. Am 22.12. lagen zwei von elf historischen Szenarien über und neun unter der Mitte, am 23.12. zwei von zehn darüber und acht darunter. Das ergibt nach Glättung 77 % beziehungsweise 75 % unter der Mitte. Beide tatsächlichen Kurse um jeweils 12:27:29 Uhr stehen bei der ersten Prüfung noch aus.
