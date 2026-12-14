# M2 · Volumenbewertung am 12.12.2026

## Dogado

Die Marktdatenseite lädt alle Bewertungen mit dem registrierten Kursabruf. Bei fehlerfreier Verarbeitung gilt die Antwortkennung bis zur nächsten Viertelstunde oder bis sich ein Handelsplatz, eine Quelle, ein Erfassungszeitpunkt, die Stückzahl, die Berechnungsbasis oder die Menge der Wertpapiere mit Sitzungsvolumen ändert. Eine einzelne fehlende oder beschädigte Bewertung erzeugt einen Teilfehler. M2 zählt diesen Abruf als unvollständig und versucht es beim regulären 30-Sekunden-Abruf erneut.

Der bestehende Collector berechnet die Bewertungen pro Gruppe und schreibt die geprüften Ergebnisse atomar in den privaten Profilordner. Die Version berücksichtigt Viertelstunde, ISIN, Quelle, Handelsplatz, Datenstand, Stückzahl und Berechnungsbasis. Die Auswertung nutzt die letzte gemeinsame abgeschlossene Berliner Viertelstunde und bis zu zehn vergleichbare Tage im 30-Tage-Fenster. Bei mehr als 512 Dateien für Orderbuch und Ausführungen prüft M2 die Ausführungen getrennt. Fehlt eine belastbare Zuordnung, bleibt die Druckanzeige leer.

- Die erste Archivprüfung ergab 20 Fehler bei 23 Werten und 7,7 Sekunden Laufzeit. Vorhandene historische Daten hatten keine vorbereiteten Profile. Die kombinierte Archivgrenze blockierte auch reine Volumendaten. Der erste Aktivierungslauf stellte den bisherigen Cron-Pfad wieder her, weil das ausgewertete Protokoll leer war.
- Aus den gespeicherten echten Handelsdaten entstanden einmalig 190 verwertbare Handelsplatzprofile. 35 weitere erreichten die Dateigrenze. Die Datenbank blieb dabei schreibgeschützt. Die automatische Abnahme gleicht nun die Abschlussmeldung der Volumenverarbeitung mit dem Kursprotokoll desselben Laufs ab.
- Die unabhängige [Vergleichsprüfung](https://github.com/masterxfix/MOSA-2/actions/runs/48986405908) für den 11.12. ergab 23 identische Ergebnisse einschließlich Zeitgrenze und geschätztem Druck. 14 Bewertungen, neun ohne belastbaren Vergleich, null technische Fehler. Der bisherige Leser brauchte 719,8 ms, der gemeinsame Leser 12,5 ms. Gemessen wurde die serverseitige Auswertung aller 23 Werte im selben Archivbestand ohne HTTP. Die Reihenfolge der Handelsplatznamen wurde für den Vergleich vereinheitlicht.
- Am Samstag zeigte Chrome für 23 Werte ohne laufendes Sitzungsvolumen vor der Umstellung 0,618 / 1,31 / 1,25 s und nach der letzten API-Auslieferung 0,633 / 1,26 / 1,26 s. Daraus lässt sich keine Beschleunigung im laufenden Handel ableiten. Dynamische Navigation, Filter, Details, Volumenanzeige und automatischer Abruf wurden geprüft.
- [Webseite und API](https://github.com/masterxfix/MOSA-2/actions/runs/48984122010), [korrigierter Leser](https://github.com/masterxfix/MOSA-2/actions/runs/48985554098) und [Collector 8260dca](https://github.com/masterxfix/MOSA-2/actions/runs/48985515793) wurden zurückgelesen. Im verifizierten automatischen Lauf waren fünf Werte fällig. Die Sitzungsverarbeitung lief fünfmal ohne Fehler. 23 Current-Einträge stimmten mit den Observations überein. Ohne neue Marktstände entstanden keine neuen Kurse oder Samstagsbewertungen.

## Reproduzierbarer Lastvergleich

PHP mit PDO SQLite und Chrome auf dem lokalen Windows-Rechner. Zwei Handelsplätze, zehn historische Vergleichstage und ein laufender Handelstag mit archivierten Ausführungen, Orderbuch, unterschiedlichen Volumina und Kauf- und Verkaufsdruck. Der Test mischt Aktien und ETFs. Der Volumenteil läuft mit echtem PHP, SQL, Archivprüfung und Browserdarstellung. Die übrigen Daten sind Testantworten. 40 ms pro Marktdatenanfrage und weitere 190 ms für die gemeinsame Basisantwort simulieren Transport und übrige Abfragen. Kein Zugriff auf produktive Daten, Zugangsdaten oder Provider.

| Werte | Seitenzeit bisher → vorbereitet | Marktdaten-HTTP | SQL Volumen | PHP-Zeit Volumen im Webabruf | Vorberechnung der Gruppe |
|---:|---:|---:|---:|---:|---:|
| 23 | 2,38 → 1,44 s | 24 → 1 | 47 → 1 | 227 → 7 ms | 131 ms |
| 50 | 3,59 → 0,473 s | 51 → 1 | 101 → 1 | 447 → 13 ms | 298 ms |
| 100 | 6,87 → 0,537 s | 101 → 1 | 201 → 1 | 845 → 21 ms | 596 ms |

Verglichen wurden frische Seitenaufrufe des bisherigen Lesers mit historischen Profilen und die neue Bereitstellung mit den vom Collector erzeugten Ergebnisdateien. Die Gruppenberechnung ist separat ausgewiesen und benötigte je zwei SQL-Abfragen zusätzlich zur vorhandenen Sitzungserfassung. Die HTTP-Zahlen enthalten den registrierten Abruf und die zugehörigen Bewertungen. SQL-Zahlen beziehen sich nur auf den Volumenanteil. Die PHP-Zeit bezeichnet die Summe der SQL-, Datei- und Rechenzeiten ohne simulierte Wartezeiten. Sie misst keine CPU-Auslastung. Die Browserwerte sind Einzelmessungen.

| Szenario | 23 Werte | 50 Werte | 100 Werte |
|---|---:|---:|---:|
| Leerer Bewertungscache, Tagesprofile vorhanden, gemeinsamer Vergleichslauf | 0,457 s | 0,556 s | 0,827 s |
| 12.15 Uhr mit Collector-Ergebnis | 0,446 s | 1,29 s | 1,57 s |
| Roharchive ohne Tagesprofile, bisher | 2,56 s | 5,11 s | 10,97 s |
| Roharchive ohne Tagesprofile, neuer Leser im gleichen Lauf | 0,908 s | 1,50 s | 3,85 s |
| SQL aus Roharchiven, bisher → neuer Leser | 553 → 8 | 1.201 → 13 | 2.401 → 24 |

Beim Viertelstundenwechsel im geöffneten Tab wechselten 100 von 100 Bewertungen von 12.00 auf 12.15 Uhr. Volumen und Druck berücksichtigten die zusätzliche Ausführung. Ein gezielt fehlerhafter Datensatz blieb isoliert.

**Grenze des Nachweises** Bei 100 Werten ohne vorbereitete Bewertungen schwankte die lokale Seitenzeit. Mit Tagesprofilen wurden auch 3,26 s, beim Viertelstundenwechsel 2,32 s und beim kompletten Neuaufbau 3,85 s gemessen. In der Wiederholung lagen dieselben drei Fälle bei 1,28 / 0,838 / 1,25 s. Alle Bewertungen waren sichtbar. Allein der PHP-Anteil des Roharchivaufbaus schwankte zwischen 637 und 2.873 ms. Ohne Tagesprofile werden Archivmetadaten in Gruppen von bis zu 100 Profilen geladen. Die Zwei-Sekunden-Grenze ist für diesen Ausweichfall nicht durchgehend belegt. Im vorbereiteten Ablauf und in den Dogado-Seitenmessungen wurde sie eingehalten.

## Reproduktion und offene Abnahme

- `php tests/test_volume_batch.php` prüft 23, 50 und 100 Werte, Wiederverwendung, Viertelstundenwechsel, Cache-Rücklesen, Archivgrenze und Teilfehler. Unter Windows ggf. PDO SQLite für die CLI aktivieren.
- `python tests/volume_fixture.py` startet den lokalen Vergleichsserver. Die Auswahl im ausgegebenen URL-Muster umfasst `old` aus deb5964 und `new`, die Bestandsgröße und den Modus. `profiles` verwendet vorhandene Tagesprofile, `raw` nur die Archive, `next` die Folgebewertung. `prepared` und `prepared-next` verwenden den produktiven Vorberechnungscode. Für `switch` und `prepared-switch` die neue Ansicht bis zum nächsten automatischen Abruf sichtbar lassen. Die temporäre metrics.csv enthält SQL-Anzahl und PHP-Laufzeit. Eine Datei namens `stop` im ausgegebenen temporären Verzeichnis beendet den Server und entfernt die Testdaten.
- Offen bleiben der erste und erneute Abruf auf Dogado im wirklichen Börsenbetrieb vor und nach einer Viertelstundengrenze sowie reale 50er- und 100er-Bestände unter Last. Die Abnahme erfordert alle erwarteten Ergebnisse, keine technischen Teilfehler und jeweils höchstens zwei Sekunden bis zur vollständigen Darstellung.

## Zeitstempel beim Neuaufbau · 12.12.2026

Lokaler Vergleich mit bb237b6 unter Linux, PHP 8.4.28, PDO SQLite und Chromium Headless 156. Je drei neue Browserkontexte pro Fall mit dem oben beschriebenen Testserver. Gemessen wurde ab Navigation bis alle Volumenzellen einen Vergleich mit Zeitgrenze und Druck enthielten, zuzüglich zweier Animationsframes. Angaben in ms als Median. Die Roharchive enthalten wiederkehrende Ausführungszeiten. Bei überwiegend individuellen Zeitstempeln kann der Vorteil kleiner sein.

| Werte | Roharchive vorher → nachher | Davon PHP vorher → nachher | Vorbereitet vorher → nachher | Größter Messwert nachher über beide Fälle |
|---:|---:|---:|---:|---:|
| 23 | 551 → 489 | 106 → 58 | 394 → 398 | 507 |
| 100 | 937 → 731 | 457 → 271 | 452 → 480 | 752 |
| 250 | 1748 → 1257 | 1120 → 556 | 580 → 562 | 1312 |

Der Neuaufbau verwendet pro Durchlauf bis zu 512 bereits umgerechnete UTC-Zeitstempel. Die Prüfung gegen den jeweiligen Erfassungszeitpunkt bleibt pro Meldung erhalten. Die Berliner Viertelstunde entsteht zusammen mit dem Handelstag. Der vorbereitete Pfad bleibt unverändert. Die SQL-Anzahlen lagen vor und nach der Änderung bei 8/24/57 für Roharchive und jeweils 1 für vorbereitete Ergebnisse. Die vollständigen Volumenantworten aus Roharchiven stimmten im separaten Vergleich überein. Die lokalen Messungen ersetzen weder den Windows-Vergleich noch die Abnahme auf Dogado.
