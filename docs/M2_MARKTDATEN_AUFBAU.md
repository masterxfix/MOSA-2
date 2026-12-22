# Marktdaten · Ladetest · Stufe 0

Die eigenständige Testseite `marktdaten-aufbau.html` zeigt nur das Gerüst. Kopfzeile, Menütexte, Achsen, Überschriften, leere Flächen und Spalten kommen direkt aus dem HTML. Im Menü steht „Ladetest“ direkt nach „Wochenanalyse“. Ein Klick lädt das Dokument vollständig und startet die Messung neu. Die Navigation auf der Testseite führt mit normalen Links zurück zu den M2-Seiten. Beim Öffnen des Tests werden keine anderen Ansichten vorab geladen.

## Was wird geladen?

Neben dem HTML lädt der Browser das bestehende M2-Stylesheet sowie ein eigenes Stylesheet und die Messfunktion. Die Darstellung ist für den Versuch auf Nachtblau gesetzt. Die Seite startet keine Statusabfrage, Kursabfrage, Indizes, Logoabrufe oder Hintergrundaktualisierung. Die Sicherheitsrichtlinie sperrt Verbindungen für Datenabfragen. Der Zähler umfasst Fetch, XMLHttpRequest, Beacon und Ressourcen unter /api/.

## Messpunkte

Die Zeiten sind kumulativ ab Navigationsbeginn, in Millisekunden. Sie werden nicht addiert.

- **Erste Antwort** entspricht dem Navigationswert responseStart. Enthalten sind auch Verbindungsaufbau und eventuelle Wartezeit vor der Antwort.
- **Erste Anzeige** entspricht First Contentful Paint. Der Browser kann diesen Wert später melden. Fehlt er, steht dort ein Strich.
- **Gerüst bereit** verwendet denselben Endpunkt wie die M2-Navigation. Nach dem Ladeereignis wartet die Seite auf die nächste Gelegenheit zum Bildaufbau und danach auf eine Nachricht über MessageChannel. Fehlt der Kanal, folgt ein zweiter Animationsframe. Der Messwert gibt keinen exakten Zeitpunkt der Bildschirmausgabe an.
- **Neu messen** lädt das Dokument erneut. Es gibt keine künstliche Verzögerung und keine Umgehung des Browsercaches. Beim ersten gewerteten Aufruf können bereits statische Dateien im Cache liegen.
- **Messreihe** behält den ersten gültigen Aufruf separat und bis zu zehn Folgemessungen im Sitzungsspeicher des Tabs. Der Median bezieht sich auf „Gerüst bereit“ der Folgemessungen. Bei einem inaktiven Tab oder registriertem Datenabruf bleibt der aktuelle Wert sichtbar und geht nicht in die Reihe ein. „Messreihe leeren“ löscht nur den eigenen Schlüssel. Beim Zurückkehren aus dem Seitencache entsteht keine neue Messung.

## Nächste Stufen

Die Bereiche sind mit data-module markiert. Kursliste, Depotentwicklung, Depotbeiträge, Volumen, Umsatz, Handelsdruck und beide Indizes lassen sich so getrennt untersuchen. Für jede neue Stufe zuerst dieselben Fenstermaße und vergleichbare Cachebedingungen wählen. Nur einen zusätzlichen Datenweg aktivieren. Dann Abrufstart, Antwortende und Aufbau je Modul messen und die Gesamtlaufzeit mit der vorherigen Stufe vergleichen. Bei einer gemeinsamen Antwort den Abruf nur einmal zählen. Parallele Laufzeiten überlappen sich. Die Differenz zweier Gesamtzeiten allein ist keine Modullaufzeit.

Die automatischen Prüfungen stehen in `tests/marktdaten_aufbau.cjs`. Die Zeitmessung auf der Testseite erfolgt separat im angemeldeten Chrome.
