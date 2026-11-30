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


## CTS / modularer Prüfstand (Beta 4)

Der bestehende Druckabgleich und die automatische Drucknachmessung bleiben ohne CTS lauffähig. Neue Kachel «Temperatur / kombinierte Automatisierung» (auch über App-Einstellungen). Für reine Temperaturabläufe nur CTS-USB und SSC-Adapter verbinden. Für kombinierte Abläufe zusätzlich einen separaten Druckregler-Port auswählen. Alle Geräteports werden von der automatischen Sensor-Portwahl ausgeschlossen.

CTS: Hersteller-ASCII-Protokoll mit STX/ETX, Adresse 1–32, MSB und XOR-Prüfung. 19'200 Baud, 8O1, kein Handshake. Temperaturkanal 0 als veränderbarer Startwert; tatsächliche Kanalbelegung und Kabel prüfen. Lesetest S/A/P funktioniert ohne Sensor. Automatische Steuerung verlangt zusätzlich Gx-Grenzwertabfrage (ITC ab 3.23); ältere Geräte sind zunächst nur für Lesetest vorgesehen. Kein Überschreiben laufender Fremdprogramme oder automatisches Quittieren von Störungen. Vor Start muss der Schrank gestoppt sein. Die tatsächlichen Temperaturgrenzen von Prüfling und Schrank sind einzutragen. Unabhängige Schutzbegrenzungen und manuelle Abschaltung erforderlich.

- Temperaturprüfung: frei definierte Temperaturreihe, Zyklen, Wiederholungen und Samples; optional dokumentierter manuell konstanter Druck. Keine automatische Druckregelung oder Druck-Istwertannahme.
- Kombinierte Prüfung: Temperaturstufe stabilisieren, Durchwärmzeit überwachen, Druckkurve abfahren. Druck vor Temperaturänderung entlasten und während Durchwärmung überwachen. Temperatur und Druck vor/nach jeder Messgruppe kontrollieren.
- Temperaturreferenz-Kalibrierung: hostseitiger linearer Fit aus internem ADC_T bzw. ADC_TC und gemessener CTS-Kammertemperatur. Keine Änderung der SSC-Temperaturkoeffizienten, weil deren Normalisierung mit der bestehenden Druckkompensation gekoppelt sein kann.
- Kombinierter Abgleich: TK0 (3 Punkte) oder TK0/TKE (4 Punkte), zwei Temperaturen >=10 °C Abstand, optionale AFE-Optimierung (PGA1/PGA2, Polarität und benachbarte Offset-Codes) bei erster Temperatur. Die gesamte Kalibriermatrix wird auf ADC-Aussteuerung geprüft; bei unzureichender Reserve an weiterer Temperatur wird abgebrochen, nicht automatisch weitergeschrieben. Bestehende ELMOS-Punktaufnahme/Fit/RAM-/Verifikationspfade; je 0/50/100 % unabhängige RAM-Prüfung bei beiden Temperaturen mit zusätzlicher DSP_T-Temperaturprüfung. Der Fit verwendet in dieser Beta Sollreferenzen mit streng begrenzter Abweichung; die tatsächlichen Referenzen vor/nach Aufnahme werden protokolliert. Optionale NVM-Programmierung über unveränderte ELMOS-Schreibschutzprüfungen; vorher Druck entlasten. Analogausgang-Skalierung bei bestehendem Analogmodus explizit vorgeben. Nach Neustart NVM/UID/CRC prüfen und sechs Prüfpunkte wiederholen. Erster Versuch ohne NVM empfohlen. Druck-only NVM-Option unverändert.
- Temperaturmessung: CTS-Kammerwert ist keine direkt gemessene Prüflingstemperatur. Durchwärmzeit einstellen (Standard 900 s zusätzlich zu 60 s Stabilität). Ohne bestätigte DSP_T-Skalierung nur Rohwerte; keine Temperaturtoleranzbewertung. Keine externe Pt100- oder Analogausgangsmessung.
- Archiv: bestehende verification-Datensätze inkl. Einzelgruppen, Referenzwerte, Parameter, PDF-Bericht; kombinierter Abgleich als Kalibrierprotokoll mit AFE-Hub, Temperatur-/Druckfehler und optionalem NVM-/Neustartstatus. Vollständiger Debug-Export enthält automaticClimate / climateAutomation (CTS Bytes, Druckkommunikation, Messwerte, Fehler); separates JSON aus der Maske.
- Ende/Abbruch: Druck entlasten, CTS stoppen und Rückmeldung prüfen. Schrankstopp ist keine Rückkehr auf Raumtemperatur. Bei USB-Ausfall keine garantierte Abschaltung, sofort unabhängig am Prüfstand reagieren. Keine unbeaufsichtigten Versuche.

Quelle: https://www.cts-umweltsimulation.de/downloads/dokumentation/de/ASCII_Schnittstellenprotokoll.pdf (Abschnitte 2.1, 3.3, 3.5, 3.7, 3.8, 3.11, 3.20). Herstellerframes und simulierte CTS-Kommandosequenz geprüft; reale Hardware und vollständige Browser-End-to-End-Matrix noch nicht validiert.
