# Automatischer Sensorabgleich – DPI 520 Beta 1

Experimenteller Zweig auf Basis v0.7.285. Unter App-Einstellungen > Automatisierung einschalten. Die Startkachel und Einstellungsmaske zeigen eine Ablaufvorschau. Die Demo verwendet weder realen SSC noch DPI. Nur 2 Druckpunkte, 0 bis positiver relativer Nenndruck, eine Temperatur ohne TK0/TKE. 10/90 % sind veränderbare Vorschläge. Die Ausgangsauswahl ist in Beta 1 eine Vorschau; keine Übernahme in den SSC.

## Lesetest
1. Druckversorgung isolieren und Druckfreiheit unabhängig prüfen. Sensoradapter bei abgezogenem DPI-USB-Kabel verbinden und UID bestätigen.
2. DPI-USB-RS232 am HOST-Anschluss verbinden, nicht am USER-INTERFACE-Anschluss. Gerät auf Direct Mode stellen. Baudrate, Datenbits, Parität, Stopbits, Terminator und Handshake gemäss tatsächlicher Konfiguration setzen. Kein XON/XOFF in dieser Beta.
3. Einstellungen > Automatisierung > Autoabgleich öffnen > DPI-USB auswählen und Rohantwort lesen. Der Test sendet ausschliesslich CR (ASCII 13), gemäss K163 Abschnitt 4.5.3. Rohantwort und Geräteeinstellungen dokumentieren. Noch keine automatische Interpretation oder Geräteidentifikation.
4. Der Port wird nach dem Test geschlossen und bleibt in der laufenden Seite für Sensorzugriffe reserviert. Nach Nutzung eines Druckports ist automatische Portwahl auf den in der laufenden Seite bestätigten Sensorport beschränkt. Nach Reload explizite Sensor-Portwahl nötig. Bei falscher manueller Auswahl kann die Software den Port vor der ersten Zuordnung nicht sicher identifizieren.

## Weitere Freigabestufen
- Antworten, tatsächliche Geräteeinheit, Referenzart, Druckbereich, Kalibrierstatus, Status-/Fehlerformat und Handshake hardwareseitig validieren.
- Generisches PressureController-Interface mit Drucksollwert, Istwert, Stabilität, bestätigter Entlastung und Abbruch. Druckgrenze und unabhängige sichere Druckentlastung durch geeignete Hardware; Browser-Abbruch allein genügt nicht.
- Bestehende Guided-Plan-, AFE-, DSP-, Archiv- und NVM-Prüfpfade anbinden. Referenzdruck zeitlich mit SSC-Messung korrelieren. UID und Session prüfen. NVM-Freigabe zunächst explizit. Keine neue parallele Schreiblogik.
- Offline-/Demo-Regression, Kommunikationsfehler und beaufsichtigte Hardwaretests vor Freigabe. Später Mehrpunkt- und Temperaturabläufe ergänzen.

Quelle: Druck DPI 520 K163, https://www.manualslib.com/manual/3165536/Druck-Dpi-520.html?page=94
