# M2 · Volumenbewertung

Reproduzierbare Messung mit PHP und PDO SQLite über `php tests/test_volume_batch.php`. Für die vollständige Chrome-Ansicht `python tests/volume_fixture.py` im Repository ausführen und die ausgegebenen lokalen Seiten öffnen. Der Test liest den Stand deb5964 mit Git. Die Datei `stop` im ausgegebenen temporären Verzeichnis beendet den lokalen Server. Keine produktiven Daten, Provider oder Zugangsdaten.

Je Wertpapier zwei Handelsplätze, zehn historische Vergleichstage, ein laufender Handelstag mit archivierten Ausführungen und Orderbuch, unterschiedliche Volumina und Kauf- und Verkaufsdruck. Der Test mischt Aktien und ETFs. Zeitgrenze 12.00 Uhr und Wechsel auf 12.15 Uhr Berliner Zeit. Die Volumenberechnung läuft mit echtem PHP, SQL, Archivprüfung und Rendern in Chrome. Die übrigen Daten sind Testantworten. 40 ms pro Marktdatenanfrage und weitere 190 ms für die gemeinsame Basisantwort simulieren Transport und übrige Abfragen. Kein Nachweis der realen Dogado-Last bei 100 Wertpapieren.

## Vergleich am 12.12.2026

| Werte | Marktdaten-HTTP vorher → nachher | SQL für Volumen vorher → nachher | PHP-Wandzeit Volumen vorher → nachher | Seitenzeit vorher → nachher |
|---:|---:|---:|---:|---:|
| 23 | 24 → 1 | 47 → 3 | 145 → 57 ms | 2,47 → 1,28 s |
| 50 | 51 → 1 | 101 → 3 | 483 → 101 ms | 3,54 → 0,59 s |
| 100 | 101 → 1 | 201 → 3 | 963 → 187 ms | 6,88 → 1,28 s |

Erster vollständiger Vergleichslauf je Größe mit leerem Bewertungs- und PHP-Cache und vorhandenen, vom Collector erzeugbaren historischen Profilen. PHP-Wandzeit ist die Summe der gemessenen SQL-, Datei- und Rechenzeiten im Bewertungsteil ohne simulierte Wartezeiten. Sie ist kein CPU-Auslastungswert. Die API-Zahlen zählen den registrierten Abruf und die zugehörigen Bewertungen. Andere Seitenfunktionen bleiben unverändert.

Der Gruppenabruf liest heutige Sitzungen, bei Cachefehlern die Historie und bei fehlenden Profilen die Archivmetadaten in Gruppen von bis zu 100 Profilen. Mit gültigem privatem Ergebnis oder identischer Viertelstunde genügt die erste Abfrage. Ohne jegliche historische Profile hängt die Zahl der Gruppen von der Anzahl rekonstruierbarer Handelstage und Handelsplätze ab. Die Berechnung verwendet weiterhin maximal zehn vergleichbare Tage im letzten 30-Tage-Fenster und die letzte gemeinsame abgeschlossene Viertelstunde.

Offen bleiben ein Viertelstundenwechsel im laufenden Börsenbetrieb und Messungen unter realer gleichzeitiger Last bei 50 und 100 registrierten Werten.
