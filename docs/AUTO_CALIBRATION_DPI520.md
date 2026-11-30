# Automatischer Sensorabgleich – Druck DPI 520 / PACE 5000/6000, Beta 2

Experimenteller Entwicklungsbranch auf Basis v0.7.285. Main und Programmer-Firmware bleiben unverändert. Kein Hardware-Freigabestatus.

## Start
Chrome/Edge, HTTPS oder localhost. Repository-Branch lokal auschecken und im Projektordner `python3 -m http.server 8000` starten; im Browser `http://localhost:8000` öffnen. App-Einstellungen > Automatisierung aktivieren. Einen neuen Sensor mit separatem Sensoradapter verbinden (Druckregler-USB zunächst abgezogen), UID bestätigen. Druckregler-USB erst danach anschliessen. Kein automatisches USB-Port-Raten nach aktivierter Automatisierung.

Druckversorgung, unabhängige Druckbegrenzung, manuelle sichere Entlastung, Sensor-Nenndruck und Verkabelung prüfen. Das Messgerät muss relativ in bar eingestellt sein. Keine absolute oder differenzielle Range in dieser Beta. DPI 520: HOST-Port, Direct Mode, ASCII-Computerformat, CR/CRLF/LF als Antwortterminator; kein XON/XOFF. PACE: SCPI, Modul 1; RS232-Parameter und Terminator entsprechend Gerät. Keine automatische Suche mit Druckbeaufschlagung. Ohne eindeutige Modell-, Range-, Einheiten- und Sensoridentifikation stoppt der Ablauf.

## Ablauf
Original-NVM und UID prüfen; Druck entlasten; konservative AFE-Stufen und Polarität bestimmen, benachbarte Offset-Codes testen und Gain-Kombinationen auf Zielreserve optimieren. Bei Sättigung, unzureichendem Hub, Abweichungen oder bestehender Kalibrierung stoppen. Bestehende ELMOS-Aufnahme-, Fit-, RAM- und Verifikationsfunktionen verwenden. Diese Beta kalibriert 0/100 % Druck, ohne TK. Die gemessenen Endpunktreferenzen definieren den tatsächlichen Fitbereich; Soll-Nenndruck und Istbereich werden separat protokolliert. Druck vor und nach der SSC-Aufnahme überwachen. In-Limits plus Drucktoleranz und zusätzliche Stabilitätszeit mit Timeout. Die 3-/5-Punkt-Nachmessung wird gegen den tatsächlich gemessenen Referenzdruck ausgewertet; Fehler in bar und % des nominalen FS.

Option beim Start: dauerhaft speichern und neu starten. Nur nach bestandener RAM-Nachmessung und bestätigter Druckentlastung werden die unveränderten NVM-Schutzpfade aufgerufen. Alle ursprünglichen UID-, CRC-, Schnittstellen-, Ausgangs- und Archiv-Prüfungen bleiben verbindlich. Bei nicht standardmässigem Profil kann die vorhandene App Bestätigung verlangen. Ein automatischer Neustart benötigt einen funktionierenden Lastschalter. Analog: vorhandene Ausgangsart beibehalten, S0/S1 und VDD explizit vorgeben; keine automatische Umstellung des Kommunikationsmodus. Es wird DSP_S geprüft, nicht extern am AODO-Pin gemessene Spannung. Bei NVM-Fehlern Schreibzustand ggf. unklar, nicht blind erneut programmieren.

## Abbruch
Abbruch stoppt nach dem gerade laufenden asynchronen Vorgang und versucht die Entlastung. Browser/USB sind keine Sicherheitssteuerung. Bei Kommunikationsverlust, Timeout oder Gefahr Druckversorgung und externe Entlastung manuell bedienen. DPI: 0-bar-Sollwert, Istwert und C0-Rückmeldung; das ist keine Garantie für atmosphärische Druckfreiheit. PACE: Vent-Status 2 und Restdruck. Unabhängig Druckfreiheit prüfen, bevor eine Leitung gelöst wird.

## Protokoll / Diagnose
PDF über Browser-Drucken (als PDF speichern). Tabellen mit Soll, Referenz, DSP-Sensorwert, Abweichung bar/% FS, Stabilitätsdauer, OK/Fehler. AFE-PGA1/PGA2, Offset, Polarität, ADC-Endpunkte/Hub und DSP-Zielbereich. Falls NVM programmiert: NVM-/Neustartstatus und erneute Messung. Archiv: zusammengefasster Automationsevent, soweit ein Archiv aktiv ist. PDF wird nicht automatisch in den Archivordner geschrieben.

Komplettes Diagnosepaket erzeugt bestehendes ELMOS-Full-Debug-JSON mit zusätzlichem pressureAutomation-Objekt: Original-NVM, vorhandene RAM/NVM-Rücklesewerte und Proofs, UID, Programmer, sämtliche vorhandenen ELMOS-Kommunikations-/Fehlerlogs, Druckregler-Modell/Range, serielle Einstellungen, Rohbytes und Befehle, Druck-/Stabilitätsdaten, AFE-Versuche, Messpunkte, Ergebnisse und Abbruchzustände. Logs im RAM, vor Reload exportieren; Drucktrace auf 20'000 Einträge begrenzt, dropped-Zähler enthalten. Export führt keine neuen Hardwarebefehle aus.

## Teststand
Syntax und Protokollparser/Mock-Kommandosequenzen geprüft, kein realer DPI/PACE/SSC-Hardwaretest und keine vollständige Browser-/Hardware-End-to-End-Matrix. Nur beaufsichtigte Tests bei konservativem Druckbereich; erstes Testprofil ohne NVM-Speicherung empfohlen. Hersteller: DPI 520 K163 (Kapitel 4, insbesondere N1/N2/N3/N4/N5, Direct Mode), PACE K0472 (SCPI, In-Limits, Vent, System Error). Geräte-/Firmwarevarianten können abweichen; bei Fehlern Diagnosepaket exportieren. Nicht für unbeaufsichtigten oder produktiven Betrieb freigegeben.

Quellen:
- https://www.manualslib.com/manual/3165536/Druck-Dpi-520.html?page=88
- https://www.manualslib.com/manual/3165536/Druck-Dpi-520.html?page=94
- https://manuals.plus/m/4642c0808623c2afab60cbe0fbe45e609aa9184f2d5a55ae29b8bd8d746db3a1


## Eigenständige automatische Druckprüfung

Unter App-Einstellungen Automatisierung aktivieren. Neue Kachel «Automatische Druckprüfung» sowie Einstieg in Nachmessung und Test/Logging. Bestehenden Sensor verbinden, lokalen Archivordner wählen, Druckregler über separaten USB-RS232-Adapter. Identische Treiber wie beim Autoabgleich. Es werden keine AFE-/DSP-Koeffizienten oder NVM programmiert; bei Einzelmessbetrieb kann der vorhandene Messstartbefehl nötig sein.

Prüfname, Prüflingsbezeichnung, Prüfer/Kürzel, Auftrag, Prüfort, Prüfmittel/Zertifikat, Notizen, aktuelle Umgebungstemperatur optional in °C. ADC_T, ADC_TC und DSP_T werden pro Sample roh gespeichert. Keine Temperaturregelung, keine ungeprüfte Umrechnung in °C.

Standard: 0 / 25 / 50 / 75 / 100 / 75 / 50 / 25 / 0 % FS. Frei definierbare Druckreihe in % FS oder bar; positiver Relativdruck bis Nenndruck. 1–30 Zyklen, 1–20 Messgruppen je Druckpunkt, 1–100 Samples je Gruppe; maximal 3000 Gruppen bzw. 100'000 Samples. Einstellbar: In-Limits/Stabilitätsdauer, Drucktoleranz, zusätzliche Haltezeit, Wartezeit zwischen Gruppen, Sample-Abstand und Timeout. Druck unmittelbar vor/nach jeder Messgruppe geprüft; während Wartezeiten zusätzliche Druckabfragen. Abweichung aus Ist-Referenzdruck, keine Toleranzbewertung ohne passende bestätigte DSP-Skalierung. Ohne Skalierung Rohdatentest möglich. Bei bestätigter Skalierung werden Hysterese (Differenz der referenzkorrigierten Abweichungen), Nullpunktrückkehr und Wiederholbarkeit über Zyklen berechnet. Keine externe AODO-Messung.

Die normale Archivdatei vom Typ verification enthält alle Rohgruppen, aggregierte Prüfpunkte und Automatisierungszusammenfassung; PDF aus dem bestehenden Prüfprotokoll, auch nachträglich aus dem Archiv. Vollständiger Debug-Export enthält zusätzlich automaticPressureTest mit RS232-Trace. Bei Abbruch werden vorhandene Gruppen archiviert; Entlastung wird versucht, bei Fehler manuell prüfen. Druckfreiheit und unabhängige mechanische Begrenzung bleiben zwingend. Hardware-/Browser-End-to-End-Test steht aus.
