# Pressemonitor

Ein privater Minutenjob auf der M2-Testseite prüft Nel, Rheinmetall, IonQ, DroneShield und Max Power Mining nacheinander. Die Zieladressen stehen in `TARGETS`. Die Zeitfenster beginnen bei 0, 6, 12, 18 und 24 Sekunden und wiederholen sich 30 Sekunden später. Pro Abruf sind fünf Sekunden vorgesehen. Eine gemeinsame Sperre verhindert überlappende Läufe. Zu spät erreichte Zeitfenster werden übersprungen.

Die Installation erfolgt versioniert im privaten Verzeichnis `private/mosa2-collector/periodic/availability/`. Nur ein Eintrag mit `--run` ist aktiv. Der alte Nel-Prüfer bleibt als Rückfallversion erhalten. Die Gesundheitsseite und die Kopfzeile lesen lokale Dateien aus `data/`. Browseraufrufe lösen keine zusätzlichen HEAD-Anfragen aus. Die bisherige Freigabe für PC-Meldungen gilt für alle fünf Unternehmen. Für den Empfang muss mindestens ein aktualisierter M2-Tab laufen.

HTTP 200 gilt als normale HEAD-Antwort. Redirects werden nicht verfolgt. Für 429 gelten mindestens fünf Minuten Pause, für 401, 403, 405 und 501 eine Stunde. Längere Retry-After-Vorgaben haben Vorrang. Ein Verbindungsfehler kann auch lokal entstehen. Cache, Wartungsseiten mit HTTP 200 und inhaltliche Änderungen bleiben unentdeckt.

Jede Unternehmensdatei enthält die letzte Messung und bis zu 120 Abweichungen bzw. Rückkehrmeldungen. Die API liefert die letzten zehn davon. Zeiten sind Messbeginn in Unix-Sekunden. Die Anzeige nutzt Berliner Ortszeit. Der Abstand zwischen zwei Fehlern darf höchstens 45 Sekunden betragen, damit sie gemeinsam als Störung zählen.

Offline testen mit `php tests/test_availability.php` und `node tests/availability.cjs`.
