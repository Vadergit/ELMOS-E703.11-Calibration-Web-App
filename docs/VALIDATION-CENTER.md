# ELMOS Validation Center – Ist-Dokumentation

Quellstand: `64b1f722f77b56493081479956d699a1d6f3ba8f` (30.11.2026). Keine Änderung der Kalibrator- oder Wiki-Logik.

## Nutzung

`validation-center.html` herunterladen und lokal im Browser öffnen. Keine Installation, kein Server, keine Hardwareverbindung. Die Datei ist selbstständig. GitHub zeigt HTML als Quelltext; GitHub Pages bleibt unverändert.

Die Prüfgruppen sind manuell verdichtet, keine vollständige formale Modellierung. Dokumentations-IDs entsprechen keinen Laufzeit-IDs. Die referenzierten Testdateien sind thematische Zuordnungen, keine vollständige Abdeckungsmessung. CI-Status ist historisch. Keine Hardwarefreigabe.

## Pflege

Bei Änderungen am Main-Branch neue Quellrevision prüfen, Quelllinks und Prüfgruppen aktualisieren; Soll-Regeln separat kennzeichnen. Keine produktiven Dateien ändern, solange die Dokumentation isoliert bleiben soll. Bei späterer Veröffentlichung auf Pages ausschliesslich neue Dokumentationsdateien übernehmen, keine Laufzeitimporte und keine Workflow-/Wiki-Änderungen.

## Prüfgruppen

| ID | Phase | Prüfung | Reaktion | Quelle |
|---|---|---|---|---|
| CON-01 | Verbindung | Chipzugriff bestätigt | Sperre | [guided.js:1230](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/guided.js#L1230-L1235) |
| CON-02 | Neuer Abgleich | Laufende Vorgänge | Warten / Sperre | [app.js:7405](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L7405-L7428) |
| CON-03 | Neuer Abgleich | Offener Abgleich / Entwurf | Bestätigung | [app.js:7450](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L7450-L7459) |
| CON-04 | Neuer Abgleich | Neustart und Identität | Sperre | [app.js:7463](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L7463-L7482) |
| PLAN-01 | Messplan | Messmatrix | Sperre | [guided-plan.js:4](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/guided-plan.js#L4-L35) |
| PLAN-02 | Messplan | Referenzen und Polynom | Sperre | [guided-plan.js:14](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/guided-plan.js#L14-L53) |
| PLAN-03 | Messplan | Samples / DSP-Ziel | Sperre | [guided-plan.js:44](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/guided-plan.js#L44-L65) |
| AFE-01 | AFE | Temperatur-AFE vor Messung | Sperre | [guided.js:1264](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/guided.js#L1264-L1270) |
| AFE-02 | AFE | Exklusiver AFE-Zugriff | Sperre | [app.js:4479](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L4479-L4484) |
| PRE-01 | Vorabprüfung | Freier Sensor / Transport | Sperre | [app.js:1657](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1657-L1664) |
| PRE-02 | Vorabprüfung | Original-NVM und Backup | Sperre | [app.js:1661](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1661-L1666) |
| PRE-03 | Vorabprüfung | Startschutz nach Transport | Sperre | [app.js:1667](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1667-L1686) |
| PRE-04 | Vorabprüfung | Recovery und Ausgang | Sperre | [app.js:1676](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1676-L1689) |
| PRE-05 | Vorabprüfung | Physische UID / Messprofil | Sperre | [app.js:1690](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1690-L1701) |
| PRE-06 | Vorabprüfung | Messprofil seit erster Aufnahme | Sperre | [app.js:1702](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1702-L1709) |
| PRE-07 | Vorabprüfung | Betriebsprofiländerung | Bestätigung | [app.js:1710](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1710-L1727) |
| MEM-01 | NVM lesen | 64-Wort-Original | Sperre | [app.js:4963](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L4963-L4977) |
| MEM-02 | NVM lesen | CRC und Stabilität | Sperre | [app.js:4978](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L4978-L4987) |
| CAP-01 | Messpunkte | Messpunkt gültig | Sperre | [app.js:4655](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L4655-L4675) |
| CAP-02 | Messpunkte | Vollständigkeit / Hub | Sperre | [app.js:1245](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1245-L1288) |
| CAP-03 | Messpunkte | Gleiche Messbedingungen | Sperre | [app.js:1257](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L1257-L1288) |
| CAP-04 | Messpunkte | Geführte Freigabe | Warten / Sperre | [guided.js:1272](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/guided.js#L1272-L1276) |
| DSP-01 | DSP | Aktuelle Koeffizienten / RAM | Sperre | [app.js:5008](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5008-L5013) |
| DSP-02 | DSP-Verifikation | Prüfplan | Sperre | [app.js:5083](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5083-L5097) |
| DSP-03 | DSP-Verifikation | Frische Konversion / Sättigung | Sperre | [app.js:5103](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5103-L5139) |
| DSP-04 | DSP-Verifikation | Druckabweichung | Sperre | [app.js:5147](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5147-L5151) |
| DSP-05 | DSP-Verifikation | DSP_T und Prüfeinstellungen | Sperre / optional | [app.js:5155](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5155-L5184) |
| DSP-06 | DSP-Verifikation | Übergang zum Ausgang | Sperre | [guided.js:1278](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/guided.js#L1278-L1280) |
| OUT-01 | Ausgang / Alarm | Alarm-Schritt überspringen | Bedingt | [guided.js:1280](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/guided.js#L1280-L1288) |
| NVM-01 | NVM-Plan | Aktueller Fit und Original | Sperre | [app.js:5310](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5310-L5323) |
| NVM-02 | NVM-Plan | Ausgangsplan | Sperre | [app.js:5336](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5336-L5358) |
| NVM-03 | NVM-Freigabe | Aufgabenbezogene Voraussetzungen | Sperre | [app.js:5653](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5653-L5662) |
| NVM-04 | NVM-Freigabe | UID, Ausgangslimit, Alarmnachweis | Sperre | [app.js:5663](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5663-L5684) |
| NVM-05 | NVM-Freigabe | Recovery / Kaltstart | Sperre | [app.js:2152](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L2152-L2243) |
| NVM-06 | NVM-Freigabe | Profilfreigabe aktuell | Sperre | [app.js:5685](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5685-L5704) |
| NVM-07 | NVM-Freigabe | CRC / Analogziel / Fit | Sperre | [app.js:5705](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5705-L5717) |
| NVM-08 | NVM-Freigabe | Schreibumfang | Sperre | [app.js:5718](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5718-L5741) |
| NVM-09 | NVM-Freigabe | Vorgemerkte Register | Sperre | [app.js:5726](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5726-L5749) |
| NVM-10 | NVM-Freigabe | Archiv und Backup | Sperre | [app.js:5758](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5758-L5779) |
| NVM-11 | Unmittelbar vor Schreiben | Physische UID / Original erneut lesen | Sperre | [app.js:5793](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5793-L5816) |
| NVM-12 | Unmittelbar vor Schreiben | RAM-DSP / Temperaturprofil | Sperre | [app.js:5817](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5817-L5849) |
| WR-01 | NVM schreiben | Bridge-Arm / User-Freigabe | Sperre | [app.js:5853](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5853-L5866) |
| WR-02 | NVM schreiben | Wortweise Programmierung | Fehler nach Schreibstart | [app.js:5867](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5867-L5875) |
| WR-03 | NVM-Rücklesung | Vollständiger Vergleich | Fehler nach Schreibstart | [app.js:5876](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5876-L5892) |
| WR-04 | NVM-Rücklesung | Fehler-/Endbehandlung | Aufräumen | [app.js:5944](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5944-L5973) |
| BOOT-01 | Neustart / Abschluss | Automatischer Post-Boot | Bedingt | [app.js:5641](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5641-L5650) |
| BOOT-02 | Neustart / Abschluss | Neustartnachweis | Sperre | [app.js:5978](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5978-L6025) |
| BOOT-03 | Neustart / Abschluss | Post-Boot-Vergleich | Fehler nach Schreibstart | [app.js:6030](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L6030-L6057) |
| SER-01 | Sensorwechsel | Vorbereitung nächster Sensor | Sperre | [app.js:7490](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L7490-L7515) |
| INV-01 | Invalidierung | Berechnungszustand verwerfen | Aufräumen | [app.js:2485](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L2485-L2510) |
| INV-02 | Invalidierung | Neue DSP-Prüfung | Aufräumen | [app.js:5175](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/app.js#L5175-L5184) |
| BRG-01 | Brückendiagnose V2 | Aktiver Abgleich / Archiv | Sperre | [bridge-rechner-v2.js:947](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/bridge-rechner-v2.js#L947-L954) |
| BRG-02 | Brückendiagnose V2 | Transport und RAM-Messpfad | Bedingt | [bridge-rechner-v2.js:971](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/bridge-rechner-v2.js#L971-L983) |
| BRG-03 | Brückendiagnose V2 | Startnachweis für Prüfplatzmessung | Sperre | [bridge-rechner-v2.js:1009](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/bridge-rechner-v2.js#L1009-L1023) |
| BRG-04 | Brückendiagnose V2 | Aktive Hardwarefehler | Sperre | [bridge-rechner-v2.js:455](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/bridge-rechner-v2.js#L455-L465) |
| BRG-05 | Brückendiagnose V2 | Original wiederherstellen | Fehler / Restore | [bridge-rechner-v2.js:738](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/blob/64b1f722f77b56493081479956d699a1d6f3ba8f/bridge-rechner-v2.js#L738-L742) |
