# Erreichbarkeit des Nel Media Centers

Der Prüfer ist standardmäßig inaktiv. Die Gesundheitsseite liest ausschließlich die lokale Momentaufnahme. Aufrufe im Browser lösen keine Prüfung bei Nel aus.

Für den späteren Betrieb gehört `monitor.php` in das private Verzeichnis `private/mosa2-collector/periodic/availability/` neben `m027/`. PHP 8.2 oder neuer mit cURL oder HTTPS-Streams und gültigem CA-Speicher verwenden. Der Prozess braucht Schreibrechte im eigenen Ordner, die Health-API Leserechte auf `data/nel.json`. Erst nach Freigabe einmal pro Minute per Cron mit PHP CLI und `--run` starten. Ein Aufruf prüft sofort und nach 30 Sekunden, mit exklusiver Sperre. Nur ein Standort soll messen.

HTTP 200 gilt als normale HEAD-Antwort. Redirects werden nicht verfolgt. Für 429 gelten mindestens fünf Minuten Pause, für 401, 403, 405 und 501 eine Stunde. Längere Retry-After-Vorgaben haben Vorrang. Ein Verbindungsfehler kann auch lokal entstehen. Cache, Wartungsseiten mit HTTP 200 und inhaltliche Änderungen bleiben unentdeckt.

Die Datei enthält die letzte Messung und bis zu 120 Abweichungen bzw. Rückkehrmeldungen. Die API liefert die letzten zehn davon. Zeiten sind Messbeginn in Unix-Sekunden. Die Anzeige nutzt Berliner Ortszeit. Der Abstand zwischen zwei Fehlern darf höchstens 45 Sekunden betragen, damit sie gemeinsam als Störung zählen.

Offline testen mit `php tests/test_availability.php` und `node tests/availability.cjs`.
