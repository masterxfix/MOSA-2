# Marktdaten · Ladetest

„Ladetest“ öffnet ein eigenes Dokument. Die Kopfzeile wechselt zwischen **0 · Gerüst** (`?stufe=0`), **1 · Im Blick** (`?stufe=1`) und **2 · Depotbeiträge** (Standard). „Neu messen“ lädt die aktuelle Stufe erneut. Für einen Vergleich Fenstergröße, Cachebedingungen und Sichtbarkeit des Tabs beibehalten. Die Darstellung verwendet Nachtblau.

## Ablauf

1. Überschriften, leere Flächen, Achsen und Spalten kommen im HTML. Dazu lädt der Browser das M2-Stylesheet sowie die Teststile und den Messcode. Stufe 0 endet hier ohne Datenabruf.
2. Erst nach „Gerüst bereit“ lädt Stufe 1 die Anzeige und die beiden vorhandenen Indexmodelle. Gleichzeitig laufen drei getrennte, einmalige Leseabrufe. Jeder Teil erscheint, sobald seine Daten verarbeitet sind.
   - **Depot heute** verwendet `api/market_focus_day.php` mit Anmeldung über HTTPS und einer schreibgeschützten M2-Transaktion. Für Depotpositionen gilt dieselbe Auswahl zwischen geprüfter Beobachtung und Current wie im registrierten Abruf. Die bestehende Funktion `portfolioDay` berechnet die Tagesrendite. In Stufe 1 verlassen nur Rendite, Zahl der bewertbaren Positionen und Gesamtzahl den Server. Bei fehlender Abdeckung bleibt die Rendite offen.
   - **Fear & Greed** und **Cboe VIX** lesen die vorhandenen Collector-Stände einschließlich Vergleichsdaten über `api/market_sentiment.php?history=1` und `api/market_vix.php?history=1`. Das Modell berücksichtigt verzögerte VIX-Messpunkte und kennzeichnet veraltete Stände.
3. Stufe 2 ergänzt **Depotbeiträge heute**. Der bestehende Abruf für „Depot heute“ enthält mit `?contributions=1` auch Namen, ISIN, Anlageklasse und die berechneten Beiträge der Depotpositionen. Die HTTPS-Anmeldung bleibt Pflicht. Stückzahlen, Einsatz, Detailkurse und die Beobachtungsliste fehlen in der Antwort. Die Datenbankabfragen bleiben gleich. Die beiden Bereiche lesen denselben Datenstand. Die Beiträge erscheinen auch bei teilweiser Abdeckung. Für die Summen links und rechts und den Wechsel zwischen Euro und Prozentpunkten nutzt der Test das Originalmodul. Die Einheit gilt nur bis zum nächsten Laden.
4. Der Test zeigt die erste Ansicht. Es gibt keine Diagrammwechsel, wiederkehrenden Abrufe oder Anbieterzugriffe. Kursliste, Volumen und weitere Bereiche bleiben leer. Die Sicherheitsrichtlinie erlaubt Datenverbindungen nur zu diesen drei Pfaden auf der M2-Testadresse.

## Messung

- **Erste Antwort** entspricht `responseStart` ab Navigation, einschließlich Verbindungsaufbau und Wartezeit.
- **Erste Anzeige** entspricht First Contentful Paint. Der Browser kann den Wert nachreichen. Ein Strich bedeutet, dass der Wert fehlt.
- **Gerüst bereit** verwendet wie die M2-Navigation einen Animationsframe nach dem Ladeereignis und danach eine Nachricht über MessageChannel, ersatzweise einen zweiten Frame. Das ist eine Näherung für die Darstellung. Der Browser kann einen späteren Zeitpunkt für First Contentful Paint melden.
- **Ladezeit** am Titel „Im Blick“ misst vom Modulstart einschließlich des Ladens seiner Skripte bis zum letzten Bildaufbau der drei Teile. Ein Klick zeigt je Teil **Abruf** vom Aufruf bis zum vollständigen Lesen der Antwort, **Aufbau** für Verarbeitung, gegebenenfalls noch benötigte Skripte und denselben Bildaufbau wie beim Gerüst sowie **Dauer** für beides zusammen. Alle Werte werden unabhängig gerundet. Die drei Zeiten überlappen sich.
- **Ladezeit** bei „Depotbeiträge heute“ beginnt mit demselben Modulstart und endet nach dem Bildaufbau der Liste mit Summen. Der gemeinsame Depotabruf steht in beiden Aufschlüsselungen, zählt aber nur einmal. Beide Module laufen parallel und können unabhängig voneinander fertig werden.
- **Gesamt** zählt vom Navigationsbeginn bis zum letzten Teil. Die Werte für Antwort, erste Anzeige und Gerüst kommen jeweils vom Navigationsbeginn und dürfen nicht addiert werden.
- **Messreihe** behält je Stufe den Start und bis zu zehn Folgemessungen im Sitzungsspeicher des Tabs. Sie speichert nur Zeiten. Der Median berücksichtigt die Folgemessungen. Bei Hintergrundtabs, Fehlern oder unerwarteten Abrufen ist der Lauf von der Reihe ausgeschlossen. Der Zähler umfasst Fetch, XMLHttpRequest, Beacon und API-Ressourcen. „Messreihe leeren“ löscht nur die aktive Reihe. Beim Zurückkehren aus dem Seitencache entsteht keine neue Messung.

Die Testzeiten gelten nur für diesen isolierten Datenweg. Sie lassen sich nicht vom Ladezeitwert der regulären Seite abziehen, da diese gemeinsame Abrufe für mehrere Bereiche nutzt.

Prüfungen mit `node --test tests/marktdaten_aufbau.cjs tests/market_indicators.cjs` und `php tests/test_portfolio_positions.php`. Alle drei Stufen zusätzlich im angemeldeten Chrome über das Menü vergleichen.
