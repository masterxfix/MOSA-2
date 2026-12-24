# MOSA 2 – Sicherheit & Zugang

Sicherheit ist ein Grundbestandteil von MOSA 2 und wird von Anfang an mitgeplant.

## Dokumentierter Sicherheitsvorfall

Der mögliche Privacy-/Security-Boundary-Fehler vom 17.10.2026 ist hier vollständig dokumentiert:

- [`INCIDENT_2026-10-17_CODEX_DRIVE_E.md`](INCIDENT_2026-10-17_CODEX_DRIVE_E.md)

Dort stehen bestätigte Beobachtungen, ausdrücklich nicht bewiesene Punkte, Chronologie, offene Fragen an OpenAI sowie der vorbereitete englische Bericht.

## Grundsatz

Der normale Zugang zu MOSA 2 soll **nur über FIDO2 / WebAuthn** möglich sein. Die bereits getestete FIDO-Karte ist dabei der primäre Zugangsschlüssel.

Ein klassischer Passwort-Login ist **nicht als normaler Fallback** vorgesehen.

## Verbindlicher Ausbauplan der MOSA-2-Authentifizierung

Die Sicherheitsarchitektur wird bewusst stufenweise aufgebaut. Die Zwischenstufen sind keine Änderung des Zielbilds, sondern ermöglichen eine kontrollierte Entwicklung und Abnahme, bevor echte MOSA-Daten verwendet werden.

### Stufe 1 – vorgeschalteter Passwortschutz der Testumgebung

- `mosa2-test.scharwerk.de` wird als erste äußere Schutzschicht vollständig serverseitig mit einer Passwortabfrage geschützt.
- Der Schutz gilt für den gesamten Document Root einschließlich direkter Asset- und Unterseitenzugriffe.
- Zugangsdaten werden nicht im Repository, in Issues, Logs oder im Seitenquelltext gespeichert.
- Diese Stufe ist ein Entwicklungs- und Übergangsschutz und **nicht** das endgültige MOSA-2-Login.
- Solange keine spätere Stufe ausdrücklich freigegeben und verifiziert wurde, bleibt der vorhandene Schutz aktiv.

### Stufe 2 – MOSA-Loginprinzip in MOSA 2 übernehmen

- Das in MOSA bereits erprobte Login-/Session-Prinzip wird für MOSA 2 übernommen und sauber in die neue Architektur integriert.
- Die bestehende Funktionsweise dient als Referenz; es wird keine parallele Sonderlösung erfunden.
- Secrets, Altlasten oder produktive Zugangsdaten werden nicht kopiert.
- Die konkrete technische Umsetzung wird vor der Übernahme gegen die MOSA-2-Architektur und Sicherheitsregeln geprüft.
- Der serverseitige Schutz aus Stufe 1 wird nicht stillschweigend entfernt; eine Änderung der äußeren Schutzschicht benötigt eine eigene Entscheidung und Prüfung.

### Stufe 3 – FIDO-Karte als starker physischer Faktor

- Die in MOSA bereits erfolgreich getestete FIDO-Funktion wird als primärer starker Authentifizierungsfaktor in MOSA 2 integriert.
- Ziel bleibt FIDO2 / WebAuthn als normaler Zugangsschlüssel; ein klassisches Passwort wird nicht zum normalen Fallback der endgültigen Anmeldung.
- Registrierung, Backup-Authenticator, Verlustfall und Step-up-Freigaben werden vor produktiver Nutzung verbindlich abgesichert.

### Stufe 4 – physischen Kartenstatus unterscheiden

MOSA 2 soll nicht nur erkennen, **dass** die FIDO-Karte vorhanden ist, sondern auch den physischen Präsentationszustand unterscheiden:

- **Karte aufgelegt** – kontaktlose Nutzung am Leser;
- **Karte steckt im Kartenleser** – gesteckte/kontaktbehaftete Nutzung.

Diese beiden Zustände müssen technisch eindeutig erfasst und in MOSA 2 getrennt dargestellt werden. Die Zuordnung zu den Berechtigungsstufen beschreibt S01.

### Endziel

Der Endausbau besteht damit aus mehreren klar getrennten Ebenen:

```text
äußerer Zugangsschutz
       ↓
MOSA-2 Login / Session
       ↓
FIDO2 / WebAuthn mit physischem Authenticator
       ↓
Erkennung: Karte aufgelegt oder gesteckt
       ↓
Berechtigungen / Step-up für kritische Aktionen
```

Die Stufen werden einzeln umgesetzt, geprüft und dokumentiert. Keine spätere Stufe darf eine bereits wirksame Schutzebene unbeabsichtigt schwächen.

## S01 – Bedienung im Zugangslabor

**24.12.2026 · Nur Testdaten.** Kurzes Auflegen löst eine FIDO-Anmeldung mit Benutzerverifikation aus, sobald „Mit Karte anmelden“ gestartet wurde. Nach der Bestätigung darf die Karte weg. Das S2-Testdepot bleibt bis zur Sperre oder zum Ende der befristeten Testzuordnung offen. Für die S3-Vorschau aus S2 die Karte stecken und „Testjournal öffnen“ wählen. Entnahme beendet die Vorschau und erhält ein gültiges S2. Kein automatischer Wiederaufstieg. Die Positionsmeldung beweist weder den Signaturweg noch die Identität der gesteckten Karte. Das Labor erteilt keine echten M2-Rechte.

## S01 – Zugriffsregeln für den Alltagstest

**Version 1.0 · 24.12.2026 · Ursprüngliches Schutzkonzept, noch nicht aktiviert. Die Bedienung im Labor ist oben separat beschrieben.** S01 wird parallel zu M02 vorbereitet. Der bestehende Zugang bleibt bis zur gesonderten Abnahme erhalten.

| Stufe | Voraussetzung | Erlaubter Umfang |
| --- | --- | --- |
| S0 · Gesperrt | Keine gültige Sitzung | Nur Anmeldung und gesicherte Wiederherstellung |
| S1 · Beobachten | Angemeldet, ohne erweiterte Freigabe | Marktdaten, Charts, Volumen, Handelsdruck, Nachrichten, bereinigter Gesundheitsmonitor und allgemeine Prognosen |
| S2 · Analysieren | Karte aufgelegt und für S2 authentifiziert | Zusätzlich Depotzusammensetzung, Stückzahlen, Kaufpreise, Depotwert, Gewinn und Verlust, Gewichtung, Schmerzgrenzen und persönliche Analysen |
| S3 · Verwalten | Karte eingesteckt und für S3 authentifiziert | Zusätzlich Tagesgeld, Gesamtvermögen, Transaktionen, Steuern, manueller SC-Leseabgleich und Korrekturen in M2 |
| S4 · Administrieren | S3 und frische WebAuthn-Benutzerverifikation für die konkrete Aktion | Einmalig z. B. eine Ersatzkarte registrieren oder eine bestimmte Berechtigung ändern. Danach höchstens S3 |

SC bleibt in allen Stufen ausschließlich lesend. Wertpapierhandel ist ausgeschlossen. Der automatische SC-Depotabgleich bleibt offen. S3 beschreibt die spätere Berechtigung und erteilt keine Freigabe zur produktiven SC-Integration.

### Übergänge und Anzeige

- Die Anmeldung erfolgt im Zielbetrieb per FIDO2. Der Server prüft jede geschützte Anfrage. S1 erhält auch über Diagramme, Sortierung, APIs oder Diagnosen keine persönlichen Depotinformationen.
- Leserstatus und WebAuthn müssen vertrauenswürdig derselben Sitzung, demselben Gerät und derselben Karte zugeordnet sein. Die Positionsmeldung allein erteilt keine Rechte. Bei ungeklärter Zuordnung bleibt höchstens S1. Jede Erhöhung erfordert eine bewusste Bestätigung.
- Beim Entfernen oder Wechsel der Karte erweiterte Rechte widerrufen, sensible Dialoge schließen, persönliche Daten aus allen Tabs der Sitzung entfernen und weitere persönliche KI-Abrufe stoppen. Ziel bei Entfernung unter einer Sekunde. Nach erneutem Auflegen keine automatische Wiederfreigabe.
- Bei Leserausfall oder veraltetem Status nach kurzer, noch festzulegender Frist auf S1 zurückfallen. Bei Sitzungsende auf S0. Geräte getrennt behandeln. „Alles sperren“ widerruft sämtliche Sitzungen.
- Kopfzeile mit Leser-Symbol, Stufentext und dezenter 1-px-Linie. Weiß für S1, Blau für S2, Grün für S3, Orange für S4, Rot für Störung. Detailansicht mit Kartenposition, letzter Authentifizierung, Rechten, KI-Freigaben, Sitzungen und Sperrschalter.

### NOVA, Codex und Hintergrunddienste

- Eigene Rechte je Dienst. NOVA darf ab S1 allgemeine Märkte, ab S2 das persönliche Depot und ab S3 Handelsverhalten und Gesamtvermögen analysieren. Nur im ausdrücklich eingeräumten Umfang.
- Codex darf ab S1 bereinigte technische Diagnosen lesen. Persönliche Depotdaten frühestens ab S3 und nur nach separater Freigabe. Sensible Änderungen nur einzeln mit S4. Unabhängige externe Verbindungen liegen außerhalb der M2-Sperre.
- Kurse, Volumen, Community, Presse, Systemüberwachung, allgemeine Prognosen und Sicherungen laufen mit eigenen begrenzten Dienstrechten unabhängig von der Karte. Sicherheitsereignisse ohne Geheimnisse und Finanzinhalte protokollieren.

### Nachweise und Alltagstest

Im ursprünglichen MOSA wurden die Folge ohne Karte → aufgelegt → entfernt → eingesteckt → entfernt und die NFC-Freigabe beobachtet. Die Kontaktposition wurde erkannt. Eine eigene WebAuthn-Anmeldung über Kontakt wurde nicht bestätigt. Für M2 stehen die Tests aus.

1. Im isolierten Labor mit Testdaten zuerst die geplante Stufe anzeigen. Bestehende Schutzmaßnahmen beibehalten.
2. NFC und Kontakt jeweils aus gesperrtem Zustand prüfen. Kartenwechsel, Entfernen, Leserausfall, Sitzungsablauf, parallele Tabs und getrennte Geräte testen. Die Sperre auch bei direkten Datenabrufen nachweisen.
3. Einmalfreigabe, KI-Rechte, „Alles sperren“, Ersatzkarte und Wiederherstellung vor dem Alltagstest prüfen.
4. Im Alltag je Situation erwartete und tatsächliche Stufe, Sperrzeit und unnötige Rückfragen festhalten. Änderungen mit Datum und Versionsnummer dokumentieren.

## Vertraulichkeitsgrenze für lokale Daten

Lokale private Daten, die nicht ausdrücklich Bestandteil eines MOSA-Auftrags sind, gehören nicht in den Arbeitsbereich von MOSA oder Codex.

Für Laufwerk `E:` gilt ausdrücklich:

- `E:` ist **streng vertraulich** und fachlich nicht Teil von MOSA.
- MOSA/Codex darf `E:` weder lesen, auflisten, scannen, indexieren, initialisieren, entsperren noch verändern.
- Auch automatische Laufwerksinventarisierung durch Tools oder Launcher ist für MOSA nicht akzeptabel, wenn dabei `E:` berührt wird.
- Werkzeuge, die diese Grenze technisch nicht einhalten können, werden für MOSA nicht verwendet.
- Inhalte oder Metadaten von `E:` dürfen nicht in Logs, Diagnosen oder Projektdokumentation gelangen.
- Ein `E:`-bezogener interner Werkzeugfehler darf niemals zu einer Aufforderung führen, das Laufwerk zu entsperren oder zugänglich zu machen.

Diese Grenze ist unabhängig von der späteren MOSA-2-Zugangsarchitektur und gilt bereits für Entwicklung und Codex-Aufträge.

## Zielbild

```text
Netz / Fernzugriff
       ↓
äußerer Zugangsschutz
       ↓
FIDO2 / WebAuthn
       ↓
MOSA-2 Session
       ↓
Berechtigungen
       ↓
kritische Aktionen ggf. erneut bestätigen
```

Damit werden drei Dinge getrennt:

1. Wer darf MOSA 2 überhaupt erreichen?
2. Wer meldet sich tatsächlich an?
3. Welche Aktionen darf diese Identität ausführen?

## FIDO-Zugang

- Primäre FIDO-Karte für den normalen Zugang.
- Mindestens ein zweiter physischer FIDO-Authenticator als Backup.
- Backup-Authenticators werden getrennt von der Hauptkarte aufbewahrt.
- Neue FIDO-Authenticators dürfen nur nach starker erneuter Bestätigung registriert werden.
- Verlust oder Defekt einer Karte darf nicht zu einem schwächeren Passwort-Login führen.

## Unterwegs / Fernzugriff

Auch unterwegs soll der sichere FIDO-Zugang erhalten bleiben.

Der Fernzugriff wird deshalb später als eigener Sicherheitsbaustein geplant, z.B. über VPN, privaten Tunnel oder einen vorgeschalteten Access-Gateway. MOSA 2 soll möglichst nicht einfach ungeschützt direkt im Internet stehen.

Ziel bleibt:

> Auch unterwegs erfolgt die eigentliche Anmeldung weiterhin mit FIDO.

## Notfall / Recovery

Der endgültige Recovery-Weg ist noch offen und wird separat geplant.

Wichtige Leitlinien:

- Recovery darf nicht schwächer sein als der normale Sicherheitsstandard.
- Kein dauerhaft nutzbares Notfall-Passwort.
- Ein Recovery-Verfahren soll möglichst nur die Registrierung eines neuen FIDO-Authenticators ermöglichen.
- Ein verwendeter Recovery-Schlüssel muss anschließend ungültig werden bzw. ersetzt werden.
- Recovery-Vorgänge werden vollständig protokolliert.

## Step-up für kritische Aktionen

Eine bestehende Session reicht später nicht für jede Aktion aus.

Für besonders sensible Vorgänge kann eine erneute FIDO-Bestätigung erforderlich sein, z.B.:

- neue FIDO-Karte registrieren;
- Sicherheits- oder KI-Berechtigungen ändern;
- wichtige Daten löschen;
- kritische Systemkonfiguration ändern;
- sensible M2-Einstellungen bestätigen. Wertpapierhandel bleibt ausgeschlossen.

## KI und Sicherheit

Auch die spätere KI-Autonomie folgt demselben Modell.

Die KI darf nur innerhalb ausdrücklich definierter Rechte handeln. Je kritischer eine Aktion, desto höher die notwendige Freigabestufe.

Beispiel:

```text
lesen / analysieren
        ↓
empfehlen
        ↓
Aktion vorbereiten
        ↓
definierte Aktion ausführen
        ↓
kritische Aktion nur mit zusätzlicher Freigabe
```

Alle sicherheitsrelevanten und autonomen Aktionen müssen nachvollziehbar protokolliert werden.

## Noch zu entscheiden

- konkrete Backup-FIDO-Strategie;
- sicherer Fernzugang;
- Break-Glass-/Recovery-Verfahren;
- Sitzungsdauer und Frist bei ausbleibendem Leserstatus;
- vollständige Liste der Einzelaktionen für S4;
- technische Durchsetzung der Dienstrechte und Entscheidung zum automatischen SC-Abgleich.

Diese Punkte werden vor Umsetzung der produktiven MOSA-2-Authentifizierung verbindlich festgelegt.
