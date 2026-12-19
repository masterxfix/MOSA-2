# M2 · ISIN-Module

`assets/js/isin_quotes.js` verbindet die Module aus `assets/js/isin/`. Die Navigation ruft `MosaIsinLookup.mount(root)` auf, wartet auf `ready` und beendet die Ansicht mit `dispose()`.

| Aufgabe | Quelldateien |
| --- | --- |
| Gemeinsamer Zustand, validierte Momentaufnahme, lokale Liste | store.js, storage.js |
| ISIN, Zeitvergleich, manuelle Kurse, Anfragen und Register | quotes.js, manual.js, requests.js, registry.js |
| Sichtbarkeit, 30-Sekunden-Takt, Abbruch, Serverzeit und Ausfallhinweise | refresh.js, readState.js |
| Stammdaten, Namen, Logos, Zahlen und Berliner Zeit | marketMetadata.js, instruments.js, format.js |
| Sortierung, Filter, Tabellenmodell, Zeilen und Zellen | filters.js, table.js, rows.js, cells.js |
| Kursimpuls aus der Tagesreihe, Zeitfenster und Signalstärke | impulse.js, table.js, rows.js, filters.js, details.js |
| Chart-Abruf und Zeichnung | chartData.js, charts.js |
| Tagesvolumen, Handelsplätze und Bewertung | venueVolume.js, volume.js, api/market_volume_batch.php |
| Depot, Tagesverlauf und Beiträge beider Filter | portfolio.js, balanceMeter.js, contributions.js |
| Wochenanalyse, Auswertung und Diagramme | weekly.js, weekModel.js, weekCharts.js, api/market_week.php |
| Watchlist-Aktionen, Detailzeile und Kennzahlen | watchlist.js, details.js, facts.js |

Jeder Aufruf von mount erzeugt einen Store. Die Zuordnung eines laufenden manuellen Auftrags und die lokal gespeicherten Depotvergleichswerte überleben die Navigation. Fachmodule erhalten ihre Abhängigkeiten über CommonJS-Importe und Funktionsparameter. Der periodische Abruf liest gespeicherte Werte. Anbieterabfragen gehören ausschließlich zum manuellen Ablauf.

Die Depot-Tagesanzeige nutzt den unveränderten `portfolio_day.return` auf einer festen Skala von ±5 %. `balanceMeter.js` animiert ausschließlich echte Änderungen der sichtbaren Rendite zwischen vergleichbaren `history_key`-Sitzungen (1,3 s Bewegung). Der Leuchtblock an der vorherigen Position, der waagerechte Pfeil vom vorherigen zum neuen Messwert sowie die Differenz der beiden angezeigten Werte in Prozentpunkten bleiben bis zur nächsten tatsächlichen Wertänderung sichtbar; die Pfeilrichtung ist unabhängig vom Vorzeichen der Rendite. Die letzten zwei beobachteten Werte werden im lokalen Browser-Speicher gespeichert und beim ersten gültigen Abruf wiederhergestellt. Bei einer zwischenzeitlichen Änderung zeigt der Hinweis den Vergleich seit der letzten gespeicherten Anzeige; unbeobachtete Zwischenwerte werden nicht erfunden. Fehlende Werte blenden den Vergleich aus, eine neue Depotzusammensetzung oder ein neuer Handelstag beginnt einen neuen Vergleich. Keine zusätzlichen Server- oder Datenbankabfragen.

Der Seitenbau verpackt alle direkt im Modulordner liegenden JS-Dateien und den Controller in `assets/js/isin_bundle.js`. Für Importe untereinander `require("./name")` verwenden. Der SHA-256-Inhaltshash versioniert das Bundle in allen sechs Einstiegsseiten. Änderungen an Quellen mit `python -B scripts/build_pages.py` erzeugen und mit `python -B scripts/build_pages.py --check` prüfen. Auf Dogado das Bundle vor den sechs Seiten übertragen.

Gezielte Tests mit `node --test tests/isin_modules.cjs` und den vier `tests/isin*_browser_check.cjs` ausführen. Für Navigation zusätzlich `node tests/market_ready_check.cjs` und den Wechsel über den Projektüberblick in Chrome prüfen.


Der Collector erzeugt im bestehenden Durchlauf versionierte Profile und Bewertungen in seinem privaten Ordner. Der registrierte Marktdatenabruf liefert die Bewertungen gemeinsam. Nur bei fehlerfreier Verarbeitung gilt die Antwortkennung für die nächsten Abrufe derselben Viertelstunde und Sitzungsmenge. Keine Sitzung und kein belastbarer Vergleich sind reguläre Ergebnisse. Fehlende oder beschädigte Bewertungen zählen als Fehler und werden beim nächsten Abruf erneut angefordert. Für Lasttests siehe [Volumenmessung](VOLUMENMESSUNG.md).

### Stammdaten und Handelsplätze

`config/market_metadata.json` bündelt optionale Kurzbezeichnungen und Logo-Präferenzen sowie belegte Referenzbörsen je ISIN. Der Seitenbau erzeugt `assets/js/isin/marketMetadata.js` und `api/market_reference_venues.php`. Beide Ausgaben werden mit `--check` geprüft. Bei Änderungen auch die betroffenen generierten Dateien veröffentlichen. Die Oberfläche benötigt keinen zusätzlichen Abruf. Ohne Eintrag gelten automatische Kürzung, Standardlogo und MIC als Ersatzname. Der Katalog beeinflusst weder Kursauswahl noch Bewertung.

Der Collector ermittelt die Zuordnung von Handelsplätzen zu Ausführungsdateien aus `EXECUTION_FORMATS` in `api/market_day_volume.php`. Die Prüfung der Abschlusszeiten und Belege liegt in `session_close.php`. Der Adapter `hong_kong_volume.php` verarbeitet Tagesmeldungen im bestehenden Minutenlauf mit derselben Sperre und denselben Abrufgrenzen.

### M02.4a · Störungen beim Marktdatenabruf

Der letzte bestätigte Stand bleibt in der geöffneten Ansicht im Speicher. Die Berliner Uhrzeit im Hinweis bezeichnet den letzten erfolgreichen Serverabruf. Der originale Kurszeitpunkt und das Vergleichsfenster des Volumens behalten ihre eigene Bedeutung. Beim ersten Fehler erscheint eine orange Linie, ab dem zweiten aufeinanderfolgenden Fehler eine rote. HTTP 401 und 403 stoppen weiterhin die Aktualisierung. Bei einem erfolglosen Erstabruf gibt es keine Ersatzwerte.

Vor dem Austausch des Zustands prüft M2 die UTC-Revision auf Mikrosekunden, bei identischer Quelle und Einheit auch den Marktzeitpunkt. Ein zurückgewiesener Abruf kann weder die Marktuhr zurücksetzen noch eine Registeränderung bestätigen. Ein isolierter Volumenfehler erhält die zusammengehörigen alten Bewertungen nur für denselben Berliner Tag und dieselben Titel samt Beobachtungsstatus. Der nächste Abruf fordert die vollständigen Bewertungen an. Die bisherigen Aktualisierungsintervalle und Anbieterabrufe bleiben unverändert.

Die Ausfalltests in `tests/market_recovery.cjs` verwenden den echten Abruf- und Anzeigecode mit einer simulierten Uhr, einer Testoberfläche und kontrollierten Antworten. Echte WAN-Ausfälle und Collector-Neustarts sind gesonderte Prüfungen.

## Wochenanalyse

`MosaWeek.mount` liest über `api/market.php?view=week&back=0` die letzte abgeschlossene Woche in einer Lesetransaktion. Der Samstag um 00 Uhr Berliner Zeit eröffnet die nächste Auswertung. Der Parameter `back` erlaubt 0 bis 52 vergangene Wochen. Die Auswahl folgt dem heutigen Register. Kursreihen kommen aus dem ungekürzten Chart-Leser, Mengen aus den gespeicherten Tagesständen je Titel und Platz. Die Rangliste braucht einen ersten Montagskurs und einen letzten Freitagskurs. Tageswerte überbrücken keine Lücken. Der mittlere Kursgewinn ist gleich gewichtet. Das Abspielen und Filtern wertet nur die bereits geladenen Tage aus. Beim Verlassen enden Timer und Leseanfrage.

Prüfungen mit `php tests/test_market_week.php`, `node --test tests/week.cjs` und `node tests/market_ready_check.cjs`. Für die Veröffentlichung das vollständige gemeinsame Leserpaket sowie das Wochenmodul, CSS, Bundle, Navigation, Fragment und die Seiten mit gemeinsamem Menü berücksichtigen.
