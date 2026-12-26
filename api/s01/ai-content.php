<?php
declare(strict_types=1);
// Shared static markup. The personal page and the separate card flow authorize their own requests.
if (!defined('M2_AI_VERIFIED') && !defined('M2_AI_PERSONAL_VIEW')) { http_response_code(404); exit; }
return <<<'HTML'
<main id="inhalt" class="wrap m03">
  <link rel="stylesheet" href="/assets/css/ai-lab.css?v=2">
  <header>
    <div><small>M03.1  /  AI-LABOR</small><h1>Nutzung &amp; Kontingente</h1></div>
    <p>Messungen und Vergleichswerte vom <time datetime="2026-12-23">23.12.2026</time> · Kein Live-Abruf</p>
  </header>
  <div class="instruments">
    <section>
      <h2>ChatGPT &amp; Codex <span>Gemeinsamer Wochenvorrat</span></h2>
      <div class="readout">
        <svg viewBox="0 0 220 140" aria-label="71 Prozent des Wochenkontingents übrig" role="img">
          <path d="M18 106a92 92 0 0 1 184 0" pathLength="100" stroke="var(--line)" stroke-width="12" fill="none"/>
          <path class="sweep" d="M18 106a92 92 0 0 1 184 0" pathLength="100" stroke="currentColor" stroke-width="12" stroke-dasharray="71 100" fill="none"/>
          <path d="M18 106a92 92 0 0 1 184 0" pathLength="100" stroke="var(--bg)" stroke-width="14" stroke-dasharray=".55 1.45" fill="none"/>
          <text x="110" y="89" font-size="38" font-weight="600">71 %</text>
          <text x="110" y="110">übrig</text><text x="18" y="128">0</text><text x="202" y="128">100</text>
        </svg>
        <dl><dt>Plan</dt><dd>Pro 100 · 103 €/Monat</dd>
          <dt>Bis zum Wochenwechsel</dt><dd>3 Tage 21 Std.</dd>
          <dt>Voller Reset verfügbar</dt><dd>1 · bis 26.12., 07:25 MEZ</dd>
          <dt>Credits</dt><dd>0</dd></dl>
      </div>
      <p>Der Reset verfällt unabhängig vom Wochenwechsel.</p>
    </section>
    <section>
      <h2>Aktivität <span>17.–23. Dezember</span></h2>
      <div class="counts"><div><strong>2.111</strong> Nachrichten · 7 Tage</div><div><strong>2.617</strong> Plugin-Aufrufe · 30 Tage</div></div>
      <div class="bar"><i></i></div>
      <div class="ends"><b>Chats 96,7 %</b><span>Unbekannt 3,3 %</span></div>
      <p>Die Anteile beziehen sich auf die Nutzung in sieben Tagen. Die Zuordnung zu Modellen und Aufgaben ist offen.</p>
    </section>
    <section>
      <h2>OpenAI API <span>Separates Budget · USD</span></h2>
      <dl><dt>Token · 17.–23.12.</dt><dd>30.939</dd>
        <dt>Anfragen im Zeitraum</dt><dd>25</dd><dt>Kosten im Zeitraum</dt><dd>0,01 $</dd>
      </dl>
      <div class="ends"><b>Organisationsbudget</b><span>0,09 $ / 10,00 $</span></div>
      <div class="bar budget"><i></i></div>
      <p>Warnungen bei 8 und 10 $. Anfragen laufen auch über dem Budget weiter.</p>
    </section>
  </div>
  <section class="comparison" aria-label="Messungen der Tests 04 und 04a">
    <div>
      <h2>Modellkennungen <span>Lokale Messung · Tests 04 und 04a</span></h2>
      <div class="switch" role="group" aria-label="Rangfolge wählen">
        <label><input type="radio" name="metric" value="tokens" checked>Token</label>
        <label><input type="radio" name="metric" value="contexts">Kontexte</label>
      </div>
      <ol class="ranking tokens">
        <li><small>01</small><b>gpt-6.1-sol</b><meter aria-label="Anteil gpt-6.1-sol" min="0" max="14548666808" value="4771096639"></meter><span>4.771.096.639</span><b>32,79 %</b></li>
        <li><small>02</small><b>gpt-5.6-sol</b><meter aria-label="Anteil gpt-5.6-sol" min="0" max="14548666808" value="2902946986"></meter><span>2.902.946.986</span><b>19,95 %</b></li>
        <li><small>03</small><b>gpt-5.6-luna</b><meter aria-label="Anteil gpt-5.6-luna" min="0" max="14548666808" value="1873861092"></meter><span>1.873.861.092</span><b>12,88 %</b></li>
        <li class="review"><small>04</small><b>codex-auto-review</b><meter aria-label="Anteil codex-auto-review" min="0" max="14548666808" value="1408866301"></meter><span>1.408.866.301</span><b>9,68 %</b></li>
        <li><small>05</small><b>gpt-6-astra</b><meter aria-label="Anteil gpt-6-astra" min="0" max="14548666808" value="620027379"></meter><span>620.027.379</span><b>4,26 %</b></li>
        <li><small>06</small><b>gpt-6.2-astra</b><meter aria-label="Anteil gpt-6.2-astra" min="0" max="14548666808" value="504328934"></meter><span>504.328.934</span><b>3,47 %</b></li>
        <li><small>07</small><b>gpt-6.2-sol</b><meter aria-label="Anteil gpt-6.2-sol" min="0" max="14548666808" value="434433876"></meter><span>434.433.876</span><b>2,99 %</b></li>
        <li><small>08</small><b>gpt-6-sol</b><meter aria-label="Anteil gpt-6-sol" min="0" max="14548666808" value="270099681"></meter><span>270.099.681</span><b>1,86 %</b></li>
        <li><small>09</small><b>gpt-5.5</b><meter aria-label="Anteil gpt-5.5" min="0" max="14548666808" value="204817851"></meter><span>204.817.851</span><b>1,41 %</b></li>
        <li><small>10</small><b>gpt-6.3-astra</b><meter aria-label="Anteil gpt-6.3-astra" min="0" max="14548666808" value="92066072"></meter><span>92.066.072</span><b>0,63 %</b></li>
        <li><small>11</small><b>gpt-5.6-terra</b><meter aria-label="Anteil gpt-5.6-terra" min="0" max="14548666808" value="21872748"></meter><span>21.872.748</span><b>0,15 %</b></li>
        <li><small>12</small><b>gpt-6-luna</b><meter aria-label="Anteil gpt-6-luna" min="0" max="14548666808" value="6561159"></meter><span>6.561.159</span><b>0,05 %</b></li>
      </ol>
      <ol class="ranking contexts">
        <li class="review"><small>01</small><b>codex-auto-review</b><meter aria-label="Anteil codex-auto-review" min="0" max="21281" value="17015"></meter><span>17.015</span><b>79,95 %</b></li>
        <li><small>02</small><b>gpt-5.6-sol</b><meter aria-label="Anteil gpt-5.6-sol" min="0" max="21281" value="1437"></meter><span>1.437</span><b>6,75 %</b></li>
        <li><small>03</small><b>gpt-6.1-sol</b><meter aria-label="Anteil gpt-6.1-sol" min="0" max="21281" value="964"></meter><span>964</span><b>4,53 %</b></li>
        <li><small>04</small><b>gpt-5.6-luna</b><meter aria-label="Anteil gpt-5.6-luna" min="0" max="21281" value="871"></meter><span>871</span><b>4,09 %</b></li>
        <li><small>05</small><b>gpt-6-astra</b><meter aria-label="Anteil gpt-6-astra" min="0" max="21281" value="308"></meter><span>308</span><b>1,45 %</b></li>
        <li><small>06</small><b>gpt-6.2-astra</b><meter aria-label="Anteil gpt-6.2-astra" min="0" max="21281" value="215"></meter><span>215</span><b>1,01 %</b></li>
        <li><small>07</small><b>gpt-5.5</b><meter aria-label="Anteil gpt-5.5" min="0" max="21281" value="203"></meter><span>203</span><b>0,95 %</b></li>
        <li><small>08</small><b>gpt-6.2-sol</b><meter aria-label="Anteil gpt-6.2-sol" min="0" max="21281" value="158"></meter><span>158</span><b>0,74 %</b></li>
        <li><small>09</small><b>gpt-6-sol</b><meter aria-label="Anteil gpt-6-sol" min="0" max="21281" value="80"></meter><span>80</span><b>0,38 %</b></li>
        <li><small>10</small><b>gpt-5.6-terra</b><meter aria-label="Anteil gpt-5.6-terra" min="0" max="21281" value="15"></meter><span>15</span><b>0,07 %</b></li>
        <li><small>11</small><b>gpt-6.3-astra</b><meter aria-label="Anteil gpt-6.3-astra" min="0" max="21281" value="14"></meter><span>14</span><b>0,07 %</b></li>
        <li><small>12</small><b>gpt-6-luna</b><meter aria-label="Anteil gpt-6-luna" min="0" max="21281" value="1"></meter><span>1</span><b>0,00 %</b></li>
      </ol>
      <p class="tokens">Anteil an allen lokalen Token. Ohne Modellzuordnung bleiben 1.424.819.756 Token aus Startwerten und 12.868.334 weitere Token.</p>
      <p class="contexts">Anteil an 21.281 protokollierten Kontexten aus 1.408 Dateien. 67 Dateien enthielten keine Modellkennung.</p>
    </div>
    <div>
      <h2>codex-auto-review <span>Eine Kennung, zwei Rangplätze</span></h2>
      <div class="ends"><b>Platz 1 · Kontexte</b><b>79,95 %</b></div>
      <meter aria-label="Anteil Kontexte" max="21281" value="17015"></meter>
      <div class="ends"><b>Platz 4 · Token</b><b>9,68 %</b></div>
      <meter aria-label="Anteil Token" max="14548666808" value="1408866301"></meter>
      <p>Die Kennung taucht mit Abstand am häufigsten auf. Beim Tokenvolumen liegt gpt-6.1-sol vorn.</p>
      <h2>Summenvergleich <span>28.06.–12.12.2026</span></h2>
      <dl>
        <dt>Lokale Endstände</dt><dd>14.548.666.808</dd>
        <dt>OpenAI-Tageswerte</dt><dd>13.265.104.082</dd>
        <dt>Differenz lokal − OpenAI</dt><dd>+1.283.562.726</dd>
      </dl>
      <p>1.365 von 1.475 Dateien ausgewertet. 108 ohne Zähler, 2 mit Rückgang. Die Abweichung ist offen. Die Summen können unterschiedliche Aktivitäten enthalten.</p>
    </div>
  </section>
  <section class="probes">
    <h2>Was lässt sich auslesen? <span>Zeile öffnen für den Prüfweg</span></h2>
    <div class="filters">
      <label><input type="radio" name="probe" value="all" checked>Alle</label>
      <label><input type="radio" name="probe" value="sim">Simulation</label>
      <label><input type="radio" name="probe" value="tested">Geprüft</label>
      <label><input type="radio" name="probe" value="ref">Nur Anzeige</label>
    </div>
    <details class="sim"><summary><b>01　Wochenfenster</b><span>10.080 Minuten an erster oder zweiter Stelle → 71 % frei</span><em>Simulation</em></summary>
      <p>Testdaten mit 29 % Verbrauch. Ein 300-Minuten-Fenster darf das Wochenfenster nicht verdrängen. Fehlt es oder gibt es zwei Kandidaten, bleibt der Wert offen.</p></details>
    <details class="sim"><summary><b>02　Zeitabgleich</b><span>28 % genutzt um 00:00 UTC · 71 % frei im späteren Stand</span><em>Simulation</em></summary>
      <p>20.–27.12. · 26,8 % Chats + 1,2 % unbekannt ergeben 72 % Rest am 23.12. um 01:00 MEZ. Die Übersicht zeigt 71 % und einen Verlauf bis 07:00. Nur zeitgleiche Werte desselben Fensters vergleichen.</p></details>
    <details class="tested"><summary><b>03　Kontingent &amp; Reset</b><span>Test 01 · 70 % frei · Wochenwechsel am 27.12. um 09:10:02 MEZ</span><em>Geprüft</em></summary>
      <p>Codex App Server · account/rateLimits/read. Der manuelle Abruf ergab 70 % Rest und einen Reset. Die 71 % oben stammen aus der früheren Bildschirmaufnahme. Ablauf des Reset-Guthabens und reguläre Rücksetzung einzeln prüfen. Kein Reset wird ausgelöst.</p></details>
    <details class="tested"><summary><b>04　Token pro Tag</b><span>Test 02 · 148 Tageswerte · 14.784.865.834 Token bis 22.12.</span><em>Geprüft</em></summary>
      <p>Codex App Server · account/usage/read. Die Tageswerte ab 28.06. ergeben die gemeldete Gesamtsumme. Auf den 13.–22.12. entfallen 1.519.761.752 Token. Fehlende Tage bleiben Lücken. Aus Tokenzahlen lässt sich hier kein Prozentsatz des Wochenlimits ableiten.</p></details>
    <details class="ref"><summary><b>05　Nachrichten &amp; Tools</b><span>Nachrichten, Funktionsanteile und Plugin-Aufrufe</span><em>Nur Anzeige</em></summary>
      <p>Die ChatGPT-Analyse zeigt unterschiedliche Zeiträume. Ob M2 diese Angaben automatisch erhalten kann, ist ungeklärt. Chattitel und Inhalte bleiben außen vor.</p></details>
    <details class="ref"><summary><b>06　API &amp; Modelllimits</b><span>Ausgaben, Anfragen, Token und Grenzwerte pro Modell</span><em>Nur Anzeige</em></summary>
      <p>Plattform · Beispiel gpt-5.6-luna im Tarif Build mit 2.000.000 Token und 5.000 Anfragen pro Minute. Limits beschreiben Kapazität. Die Organisationswerte lassen sich bislang keinem einzelnen NOVA-Auftrag zuordnen.</p></details>
    <details class="sim"><summary><b>07　Keine Sitzung</b><span>Ohne Anmeldung bleibt die Live-Auswertung offen</span><em>Simulation</em></summary>
      <p>Im isolierten Test verlangten beide Lesemethoden eine Anmeldung. Bei fehlenden Daten darf die Anzeige weder 0 % noch einen alten Wert als aktuell melden.</p></details>
  </section>
</main>
HTML;
