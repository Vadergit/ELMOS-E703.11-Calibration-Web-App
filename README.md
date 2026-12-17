# ELMOS E703.11 – Web-Kalibrierassistent

**UI v0.7.545 (17.12.2026)** – «Fehlerbericht herunterladen» bündelt die Diagnose für den Support. Die separate Logger-Ansicht und der Protokollexport in der geführten Diagnose sind über die Expertenparameter zugänglich.

**UI v0.7.544 (17.12.2026)** – Unter «Neue Features · DEV / Beta» führt ein einziger Link zur DEV-Version. CTS-Diagnose und Mehrsensor-Labor bleiben über ihre bisherigen Direktadressen erreichbar.

**UI v0.7.543 (17.12.2026)** – Diagnose vereinfacht. Bei fehlender Sensorantwort zuerst erneut verbinden. Auf kompatiblen ESP32-C3 über USB steht die automatische Fehlerbehebung (Beta) zur Verfügung. Manuelle Wiederherstellung unter «Verbindung & Diagnose» → «Erweiterte Diagnose» → «Sensor wiederherstellen». Fehlerlogger und Debug-Paket unter «Einstellungen» → «Fehlerbericht». Das Mehrsensor-Labor liegt unter «Neue Features · DEV / Beta».

**UI v0.7.542 (16.12.2026)** – Live-Messung nach verifizierter SDA-Rückumstellung/Kaltstart wieder freigeben; manuelle Pause und ungeklärte NVM-Schreibsperren bleiben erhalten. USB-Trennung und DSP-Anzeigeprofil korrigiert.

**UI v0.7.541 (16.12.2026)** – SDA-Reconnect: bei passender UID, gespeicherter CRC-bestätigter Ausgangsumstellung und passenden gelesenen RAM-Ausgangsregistern ursprünglichen DSP-Endwert bzw. umgerechnetes Ziel bereits vor vollständiger NVM-Lesung als vorläufige Anzeige verwenden. Kein Rückfall auf I²C-Standard bei passendem Beleg, keine Änderung der Schreibfreigabe. Ältere SDA-Belege mit unverändertem Druckpolynom behalten ihren ursprünglichen Zielbereich.

**UI v0.7.540 (16.12.2026)** – SDA-Ausgangswechsel: Druckpolynom inkl. TK-Kreuztermen auf ±26’214 Digits umrechnen; exakte Originalkoeffizienten als Basis für Rückumstellung, DSP-RAM-Rücklesen und Sättigungsprüfung vor NVM, Anzeigeprofil mit Zielbereich fortführen. Unbekanntes Originalziel oder aktive Alarm-/Nachskalierung blockiert die Umrechnung. Hardware-/Kaltstartprüfung offen.

**UI v0.7.539 (16.12.2026)** – Geänderter Original-NVM-Stand blockiert nur die Wiederaufnahme des alten Abgleichs, nicht den ausdrücklich gewählten Neustart. Der Recovery-Dialog bietet «Neuen Abgleich starten» an und archiviert den lokalen Entwurf unverändert vor der Vorbereitung. Nach dem Verbinden bleibt die Aufgabenauswahl sichtbar. Die Sensorwertanzeige nutzt beim SDA-Test und bei der Rückumstellung den passenden, bestätigten Testbeleg als Prozent-Zielvorgabe (kein Druckabgleich); I²C-Prozentanzeige auch bei PLC-Zugriff. NVM-/UID-/CRC-Prüfung und One-Wire-Startschutz bleiben unverändert.

**UI v0.7.538 (16.12.2026)** – Kontrollierte SDA-Rückumstellung über «Nur Ausgang ändern» mit UID-/CRC-gebundenem ursprünglichem SDA-Testbeleg. Originale Start-/Pin-Wörter exakt wiederherstellen, gewählten Analog-/PWM-/FM-Ausgang separat berechnen, Kalibrierkoeffizienten erhalten. Pflichtbackup, Journal, 64/64 Rücklesung und getrennte Neustartprüfung; kein genereller Startschutz-Bypass.

**UI v0.7.537 (16.12.2026)** – Beim Wechsel weg von I²C/SDA verschwindet dessen Hinweisbox auch bei vorhandenem SDA-Testbeleg; der normale Vormerk-Button kehrt zurück. Fehlende Analog-Sollwerte 10/90 % VDD, DSP-Ziel aus Profil bzw. Vorschlag/Standardwert ±30’000 Digits (vor Vormerkung bestätigen). Keine Hardware- oder NVM-Änderung durch die Auswahl.

**UI v0.7.536 (16.12.2026)** – SDA-Reconnect über vorhandene One-Wire-RAM-Recovery als separater Zugriffsnachweis. Prüft UID, exaktes NVM und DSP ohne NVM-Schreiben; regulärer Kaltstart bleibt separat offen. Status und Debug-Export kennzeichnen Recovery, keine Änderung an Startbits oder Firmware.

**UI v0.7.535 (16.12.2026)** – SDA-Pin-14-Kaltstarttest ohne Live-Umverdrahtung. Der direkte, ausdrücklich bestätigte NVM-Test prüft Original-UID, 4-ms-Bits, Downstream und den exakten Zielplan; der RAM-Test bleibt optional. Nach vollständiger Rücklesung und CRC-Prüfung stromlos umverdrahten. I²C und One-Wire erst nach getrennten Kaltstartprüfungen als bestätigt ausweisen. Nur entbehrliche Testsensoren.

**UI v0.7.534 (16.12.2026)** – SDA (AODO / Pin 14) nach erfolgreichem RAM-Test und bestätigtem Original-Kaltstart im separaten Ausgangs-NVM-Schritt programmierbar. Exakter UID-/Original-CRC-gebundener Plan (CM 16/17/18/20/63), festes I²C beim Start, 4-ms-PLC-Fenster und Downstream unverändert. Entbehrlicher Testsensor, Pflichtbackup, Journal, 64/64-Wort-Rücklesen und Schreibsperre, danach separate I²C- und One-Wire-Kaltstartnachweise. Keine automatische Neustartsequenz und keine Lockerung normaler NVM-Abgleichschutzregeln. Hardware-Nachweis offen.

**UI v0.7.533 (16.12.2026)** – SDA (AODO / Pin 14) direkt in der Ausgangsauswahl anwählbar. Die Auswahl aktiviert die AODO-Option des separaten I²C-RAM-Tests und bleibt als SDA-Ziel sichtbar. Standard-I²C bleibt wählbar. Kein NVM-Schreiben oder Ändern des One-Wire-Startschutzes.

**UI v0.7.532 (16.12.2026)** – I²C-RAM-Test und AODO-Option im geführten und kompakten Ausgangsschritt sichtbar. Das eigene Ausgangsprotokoll blockiert den separaten RAM-Test nicht mehr; laufende Kalibrierungen und fremde Sensorsitzungen bleiben gesperrt. NVM- und One-Wire-Startschutz unverändert.

**UI v0.7.531 (16.12.2026)** – I²C in der Ausgangsauswahl auch bei analogem Sensor wählbar. Separater RAM-Test via bestätigtem USB-PLC- oder I²C-Zugriff: I²C zunächst auf Pin 11 mit UID-/Register-/DSP-Prüfung, optional danach AODO als SDA. Für PLC-Aktivierung Standardadresse 0x6C; 4-ms-Startup und PLC-Downstream im Original-NVM erforderlich. Kein EEPROM-Schreiben, keine Änderung der Startup-Register, explizite Verdrahtungsdialoge, JSON-Protokoll und Rückkehr zur Originalverdrahtung per Kaltstart. Aktive Abgleiche bleiben geschützt. Syntax und simulierte Abläufe in beiden Runtimes geprüft; realer Hardwaretest und dauerhafte AODO-NVM-Umstellung offen.

**UI v0.7.530 (15.12.2026)** – I²C-AODO-SDA-RAM-Test in der regulären Ausgangsansicht (kein DEV-Parameter erforderlich). Nur bei bestätigtem I²C auf Pin 11, PLC=0, ohne EOC-Konflikt, mit geprüftem Original-NVM und freier USB-Sensorsitzung. Flüchtige Registerumlegung, UID-/Register-/DSP-Rücklesen, JSON-Protokoll und Kaltstart mit Originalverdrahtung. Permanente NVM-Umlegung aufgrund des Datenblattwiderspruchs und fehlender Hardwareabnahme weiterhin gesperrt.

**UI v0.7.524 (15.12.2026)** – PTC-Temperatur-AFE mit bestätigtem I²C-Kaltstart und frischer Einzelmessung; Digital-I²C-Preset 10–90 % (symmetrisch) für automatischen Druck- und kombinierten Abgleich. Neue Einzelmessungen in manueller/automatischer Nachmessung. Bestehende NVM-Gates bleiben aktiv. Mock- und Syntaxprüfungen erfolgreich, reale Hardwareabnahme offen.

**UI v0.7.521 (15.12.2026)** – Automatische Nachmessung mit deutlich pulsierendem blauem Rahmen, aktuellem Prozessstatus und zuletzt erfasstem Sensorwert inklusive Prüfpunkt. Manuelle Messbuttons während der Automatik ausgeblendet. Syntax- und Statuslogik geprüft; Browser-/Hardwaretest offen.

**UI v0.7.520 (15.12.2026)** – Umgebungstemperatur bei reiner Druck-Nachmessung und Charakterisierung auch mit vollständiger Rohdatensicherung optional (manuell und automatisch). Fehlende Referenz bleibt null; temperaturabhängige Optimierung benötigt weiterhin eine Referenz. Validierungstests erfolgreich, Hardwaretest offen.

**UI v0.7.519 (15.12.2026)** – Fehler beim Start der DPI-Nachmessung und kombinierten CTS-Automatik behoben: korrekte Addressed-Treiberklasse, Typprüfung vor dem Start und Freigabe der DPI-Sitzung. Konstruktor mit realen JS-Treibermodulen geprüft; Hardwaretest ausstehend.

**UI v0.7.518 (15.12.2026)** – Automatische Nachmessung bietet nur freigeschaltete Prüfarten an, wählt bei reiner DPI-Automatik automatisch Nur Druck und meldet aktive Vorgänge getrennt. Auswahl- und Syntaxprüfungen erfolgreich; Hardwaretest ausstehend.

**UI v0.7.517 (15.12.2026)** – Gemeinsame manuelle und automatische Nachmessung mit Moduswechsel, integriertem DPI-/CTS-Ablauf und an die DPI-Auflösung angepasstem Stabilitätsfenster. Software-Simulation geprüft; Hardwaretest ausstehend.

**UI v0.7.516 (12.12.2026)** – Das kompakte Design ist Standard. Die Startseite öffnet ohne Vorauswahl. Die Farbmodi einschliesslich ChatGPT Dark sind unter den persönlichen Einstellungen verfügbar.

**UI v0.7.510 (12.12.2026):** Gemeinsame Reglerskalen, verständliche Diagrammfilter und kompaktere Simulationsbedienung.

**UI v0.7.509 (12.12.2026):** Vereinfachter Fitvergleich mit Fehlerübersicht, Legende und optionaler manueller Simulation.

**UI v0.7.508 (12.12.2026):** Mehrfachimport und Best-Fit-Vergleich ohne vorgegebene Zieltoleranz; optionale Simulationsgrenze.

**UI v0.7.507 (12.12.2026):** Abgleichoptimierung erklärt Einsatzmöglichkeiten und erwartete Simulationsergebnisse direkt vor der Messdateneingabe.

**UI v0.7.506 (12.12.2026):** Nachmessung: klar getrennte Start- und Fortsetzen-Buttons, responsive Darstellung.

**UI v0.7.505 (12.12.2026):** Verbindung / Diagnose als Vollbreitenansicht ohne Abgleichnavigation und Schrittfortschritt; bestehende Verbindungslogik unverändert.

**Standardwechsel (11.12.2026):** ESP32-C3 v0.42.11 (Smart Recovery, USB-Suchabbruch) ist nach erfolgreichem Anwender-Praxistest die empfohlene Standardauswahl. Das unveränderte RC2-Binärpaket wird verwendet; v0.42 und v0.41 bleiben Rückfallversionen. Updatehinweis für ältere ESP32-C3-Firmware nach SHA-256-Paketprüfung; Installation nur manuell über USB. Vollständige BLE- und NVM-Regressionsabnahme noch offen.

## Neue Features – verbindlicher zentraler Testeinstieg

**[Main öffnen](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/)** → **Einstellungen → Neue Features · DEV / Beta**. Die zentrale Testliste erscheint ausschliesslich in den Einstellungen, nicht auf Home oder in der klassischen Navigation. Reguläre Verbindungstools bleiben in Verbindung & Diagnose.

- Jede neue eigenständige Testseite, DEV-Variante oder noch nicht freigegebene Funktion muss im selben Änderungspaket in der zentralen Liste `#newFeaturesLinks` in `index.html` des Main-Zugangs eingetragen werden. Keine nur im Chat genannten, versteckten oder schwer auffindbaren Test-URLs.
- Eintrag: eindeutiger Name, kurzer Zweck, tatsächlicher Versions-/Teststatus, bei Bedarf Firmware und Sicherheitsvoraussetzungen. Nur existierende bzw. zusammen mit dem Eintrag veröffentlichte Zielpfade verlinken. Der öffentliche Main-Einstieg bleibt konstant; stabile Zielpfade bei Updates bevorzugen.
- Experimentellen Code getrennt von der produktiven Laufzeit halten (DEV-Branch/isolierter Preview-Pfad, bei Bedarf eigenständige Testseite). Die Verlinkung aus Main ist keine Freigabe und kein Merge der experimentellen Funktion in die normale Kalibrierung. Keine automatische Hardwareverbindung, NVM-Programmierung oder Übernahme produktiver Browserdaten durch einen Testlink.
- Vor Abschluss: Link und Zielpfad im Main prüfen, Version aktualisieren, Browser-/Softwaretests dokumentieren, Pages-Erreichbarkeit überprüfen; nicht geprüfte Hardware- oder Deployment-Tests als offen markieren.
- Nach ausdrücklicher Freigabe die Funktion regulär integrieren und den Beta-Eintrag entfernen oder als freigegeben kennzeichnen; veraltete und doppelte Einträge bereinigen. Main-Navigation darf nicht auf einen unpassenden alten DEV-Stand umgeleitet werden.

**Experimentelle ESP32 v0.41.6:** CRC16-CCITT-gesicherte Profil- und Abschlussdatensätze mit Sitzungsnummer, Profilnummer und Wiederholung bis zur passenden Bestätigung. R5-Diagnose ohne NVM-Reparatur; V41 bleibt Standard. Nur Profil- und Abschlussdaten sind CRC-gesichert, zusätzliche Rohdiagnosemeldungen nicht. Hardwarevalidierung ausstehend.

**Experimentelle ESP32 v0.41.5:** zusätzliche USB-Drain-Aufrufe und wiederholte ACK-Anforderung alle 250 ms, ohne Wiederholung des Sensorprofils. V41 bleibt Standard. Hardwarevalidierung ausstehend.

**Experimentelle ESP32 v0.41.4:** R5-Suchprofile mit Host-ACK und begrenzter USB-Ausgabe; Auswahl im integrierten Programmer erst nach vollständigem Build und Prüfsummen. Kein Standardwechsel, keine Hardwarefreigabe. Nur Testhardware, vorerst keine NVM-Reparatur.

**Aktueller Main (17.12.2026):** App v0.7.545, ESP32-C3 v0.42.11 als USB-/Bluetooth-Standard. Desktop BETA verwendet beim Build den ausgewählten Main-Stand inklusive BLE-Transport, Firmware und Wiki; native Bluetooth-Geräteauswahl und optionale Kopplung sind vorgesehen. Hardwareprüfung der Desktop-BLE-Verbindung auf Windows, macOS und Linux steht aus. [Desktop-/Offline-Anleitung](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/offline-anleitung.html) · [Desktop-Builds](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/actions/workflows/desktop-build.yml).

### Aktuelle Bedienung und Diagnose (v0.7.422–426)

- **EEPROM-Editor:** Standardfunktion mit freigabepflichtiger Klickbearbeitung, verständlichen Auswahlfeldern sowie separater RAM-/NVM-Lesung, Entwürfen und Schreibfreigaben. Werksdaten geschützt. [Wiki: EEPROM-Editor](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/wiki.html#config/eeprom-editor).
- **Druckbereiche:** Neuer Abgleich standardmässig 0–100 %. Negative und bipolare Referenzen direkt im Messkonzept eingeben; Auto-AFE verwendet Pmin → Pmax → Pmin. Bei bipolaren Bereichen DSP-Prüfung am Referenznullpunkt. Gespeicherte Sensorprofile bleiben beim Zurücksetzen neuer Referenzfelder unverändert.
- **Diagnose:** Geführte Problemlösung nach fehlgeschlagener Neuinitialisierung; R5-Suche bei passenden Voraussetzungen und Zustimmung automatisch möglich. Aktivitätsindikator und Stillstandserkennung; permanente NVM-Reparatur separat freigeben.
- **SSP3 und Ausgang:** UID-/CRC-gebundene PLC-Adressbestätigung bei Wiederverbindung und lesende NVM-Neuprüfung auch für reine Ausgangsänderungen. Bestehende Schreibschutzprüfungen bleiben aktiv.
- **Logs:** Startlog-Dateiname benennt den tatsächlich bestätigten Programmer, ohne Bestätigung UNKNOWN; zusätzliche Programmer-Metadaten im JSON.
- **Navigation:** EEPROM Viewer ohne klassische Seitenleiste, wenn aus Geführt geöffnet. Home zur Aufgabenauswahl; expliziter Moduswechsel stellt klassische Navigation wieder her.

[Wiki v4.28](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/wiki.html) · [Änderungsverlauf](CHANGELOG.md). Hardwareprüfung der neuen Editor-Schreibvorgänge, vollständige Browser-/Hardwarevalidierung und Desktop-BLE-Prüfung stehen weiterhin aus.

## Development Roadmap – geplante Weiterentwicklungen

**Stand: 05.12.2026** · Zentrale Checkliste für die weitere Entwicklung. Offene Punkte sind geplant und noch nicht als abgeschlossen oder hardwarevalidiert zu verstehen.

- [ ] **1. 🚀 Geschwindigkeits- und Performance-Optimierung (hohe Priorität)**
  - [ ] Bluetooth-Kommunikation weiter beschleunigen
  - [ ] USB-Kommunikation weiter optimieren
  - [ ] NVM-/EEPROM-Lesevorgänge beschleunigen
  - [ ] NVM-Schreib- und Verifikationsvorgänge optimieren
  - [ ] Messintervalle und Live-Messwerte verbessern
  - [ ] AFE-Optimierung beschleunigen
  - [ ] Berechnungszeiten reduzieren
  - [ ] Unnötige Kommunikations- und Lesevorgänge eliminieren
  - [ ] Ladezeiten und Seitenwechsel optimieren
  - [ ] Performance zwischen USB und Bluetooth messen und vergleichen
  - [ ] Kommunikationsstabilität, Datenintegrität und bestehende Sicherheitsprüfungen sicherstellen

- [ ] **2. 🎨 UI- und Design-Optimierung (hohe Priorität)**
  - [ ] Gesamte Benutzeroberfläche aufräumen
  - [ ] Einheitliches Design über alle Seiten sicherstellen
  - [ ] Buttons, Icons, Abstände und Bedienelemente vereinheitlichen
  - [ ] Navigation und Benutzerführung verbessern
  - [ ] Unnötige und doppelte Elemente entfernen
  - [ ] Komplexe Einstellungen sinnvoll gruppieren
  - [ ] Status-, Fehler- und Warnmeldungen vereinheitlichen
  - [ ] Helle und dunkle Designs weiter optimieren
  - [ ] Responsive Darstellung verbessern

- [ ] **3. 🛠️ Fehlerhandling und gezielte Fehlerbehebung (hohe Priorität)**
  - [ ] Zentrales, einheitliches Fehlerhandling für alle Ansichten und Abläufe entwickeln
  - [ ] Sämtliche Fehler eindeutig mit Fehlercode, verständlichem Titel und betroffener Funktion kennzeichnen
  - [ ] Konkreten fehlgeschlagenen Arbeitsschritt und betroffene Parameter, Register oder Messwerte anzeigen, soweit bekannt
  - [ ] Soll- und Istwerte, Grenzwerte sowie erwarteten und tatsächlichen Zustand bei Prüfabweichungen anzeigen
  - [ ] Bestätigte Fehlerursachen von möglichen Ursachen und unbekannten Fehlern klar unterscheiden
  - [ ] Fehler, Warnungen und Hinweise nach Schweregrad sowie erforderlicher Benutzeraktion unterscheiden
  - [ ] Konkrete Handlungsempfehlungen anzeigen: Was muss korrigiert, geprüft oder wiederholt werden?
  - [ ] Direkte Navigation zum betroffenen Arbeitsschritt, Parameter oder Diagnosebereich anbieten (z. B. «Zur Fehlerbehebung»)
  - [ ] Betroffene Eingabefelder und Einstellungen hervorheben und bei Bedarf automatisch den passenden Bereich öffnen
  - [ ] Fehlgeschlagene Teilschritte gezielt wiederholen können, ohne den gesamten Abgleich unnötig neu zu starten
  - [ ] Gültige Messwerte und bisherige Fortschritte erhalten, sofern Sensoridentität und Ausgangszustand weiterhin verifiziert sind
  - [ ] USB-, Bluetooth-, AFE-, Berechnungs-, NVM-/CRC-, Verifikations- und Automatisierungsfehler gezielt behandeln
  - [ ] Bei unklarem NVM-Schreibzustand zuerst sicher rücklesen und prüfen; keine unkontrollierte Wiederholung von Schreibbefehlen
  - [ ] Technische Details und Diagnoseprotokolle bei Bedarf ausklappbar und exportierbar machen
  - [ ] Fehlercodes mit passenden Wiki-Artikeln und Anleitungen zur Fehlerbehebung verknüpfen
  - [ ] Fehlerfälle und Recovery-Abläufe systematisch in Web- und Desktop-App testen; bestehende Sicherheitsprüfungen beibehalten

- [ ] **4. 🔧 Klassische Abgleichansicht überarbeiten**
  - [ ] Klassische Abgleichansicht neu strukturieren
  - [ ] Bedienoberfläche übersichtlicher gestalten
  - [ ] Parameter und Funktionen sinnvoll gruppieren
  - [ ] Bestehende Funktionen erweitern
  - [ ] Manuellen Abgleich flexibler gestalten
  - [ ] Bedienkonzept mit dem geführten Abgleich harmonisieren

- [ ] **5. ⚙️ Expertenmodus erweitern**
  - [ ] Expertenmodus für den klassischen Abgleich erweitern
  - [ ] Expertenmodus für den geführten Abgleich erweitern
  - [ ] Sämtliche kundenseitig konfigurierbaren Sensorparameter zugänglich machen
  - [ ] Erweiterte AFE- und DSP-Einstellungen integrieren
  - [ ] Erweiterte Kommunikationsparameter zugänglich machen
  - [ ] Parameter für manuelle Optimierungen freigeben
  - [ ] Tooltips und Parameterbeschreibungen ergänzen
  - [ ] Kritische Einstellungen absichern; geschützte Werksdaten und bestehende Schreibschutzmechanismen erhalten
  - [ ] Standardansicht weiterhin einfach und übersichtlich halten

- [ ] **6. 🤖 Automatisierung des Sensorabgleichs erweitern**
  - [ ] Automatisierten Druckabgleich weiterentwickeln
  - [ ] Vollautomatischen Temperaturabgleich ermöglichen
  - [ ] Externe Temperaturkammern integrieren (z. B. CTS)
  - [ ] Externe Peltier-Elemente und Temperaturregler integrieren
  - [ ] Steuerung externer Geräte über ESP32 oder separate Schnittstellen ermöglichen
  - [ ] Automatische Temperaturstabilisierung implementieren
  - [ ] Temperatur- und Drucksequenzen frei konfigurierbar machen
  - [ ] Automatisierte kombinierte Druck- und Temperaturkalibrierung ermöglichen
  - [ ] Automatische Nachmessung und Verifikation erweitern
  - [ ] Automatisierte Prüfprotokolle erstellen

- [ ] **7. 🔌 Universelle Programmer-Firmware**
  - [ ] Bestehende Programmer-Firmwares analysieren und zusammenführen
  - [ ] Einheitliche, modulare ESP32-Firmware-Architektur entwickeln
  - [ ] Gemeinsame Kommunikationsfunktionen modularisieren
  - [ ] Unterschiedliche SSCs und Kommunikationsprotokolle unterstützen
  - [ ] Automatische Programmer- und Geräteerkennung erweitern
  - [ ] Einheitliches Firmware-Versionsmanagement implementieren
  - [ ] Gemeinsame Firmware-Update-Funktion entwickeln
  - [ ] Integration in ein übergeordnetes Global SSC Calibration Tool (Arbeitstitel) vorbereiten

- [ ] **8. 💻 Desktop-App (Beta – grundsätzlich funktionsfähig)**
  - [x] Eigenständige Desktop-App erstellt
  - [x] Plattformübergreifende Desktop-Version umgesetzt
  - [ ] Umfangreiche Tests unter macOS
  - [ ] Umfangreiche Tests unter Windows
  - [ ] Umfangreiche Tests unter Linux
  - [ ] USB- und Bluetooth-Kommunikation testen
  - [ ] Lokale Dateiverwaltung und Speicherfunktionen testen
  - [ ] Offline-Funktionalität vollständig überprüfen
  - [ ] Update-Mechanismus und Release-Prozess testen
  - [ ] Beta-Feedback sammeln und Fehler beheben
  - [ ] Erste stabile öffentliche Version veröffentlichen

- [ ] **9. 📚 Wiki und Dokumentation**
  - [ ] Bestehendes Wiki ausbauen und neu strukturieren
  - [ ] Schnellstartanleitung erstellen
  - [ ] Geführten und klassischen Abgleich dokumentieren
  - [ ] Expertenparameter ausführlich beschreiben
  - [ ] Programmer-Hardware und Firmware dokumentieren
  - [ ] Advanced Programmer und Diagnosefunktionen dokumentieren
  - [ ] USB- und Bluetooth-Verbindungen dokumentieren
  - [ ] Automatisierungsfunktionen dokumentieren
  - [ ] Desktop-App und Installation dokumentieren
  - [ ] Fehlerbehebung und Troubleshooting erweitern
  - [ ] Technische Hintergründe und Kalibrierungsalgorithmen beschreiben
  - [ ] Mobile Darstellung des Wikis verbessern

**Langfristiges Ziel:** Eine universelle ESP32-basierte Programmer-Plattform für unterschiedliche Signal Conditioning ICs (SSCs), mit der diese programmiert, konfiguriert, geprüft und kalibriert werden können. Der ELMOS E703.11 Web-Kalibrierassistent dient als Grundlage und Referenzimplementierung.

*Diese Roadmap wird laufend erweitert und an den aktuellen Entwicklungsstand angepasst.*

---

**App v0.7.291:** Auto-AFE ist der Standard im geführten Abgleich; bestätigte Ergebnisse bleiben bei unverändertem Sensorprofil beim Wechsel zu Manuell und zurück erhalten. Geräteautomatisierung bleibt separat aktivierbare Beta. [Auto-AFE-Anleitung](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/wiki.html#afe/auto-afe-ablauf) · [Automatisierte Prüfplatzabläufe](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/wiki.html#automatisierung).

**App v0.7.285:** Geführter Kalibrierabschluss mit einem roten Button: vollständige NVM-Änderungsprüfung und anschliessende Programmierung nur bei bestehender Schreibfreigabe. Klassische Ansicht, separate Alarm-/Ausgangsaufgaben und alle NVM-Sicherheitsprüfungen unverändert.

**App v0.7.284:** Vorhandene Sensor-ID aus UID-/sitzungsgebundenem, CRC-geprüftem NVM vorbelegen, bei nicht zugewiesener ID leer lassen. Manuelle Eingabe bleibt erhalten; Sensorwechsel und neuer Abgleich setzen alte Eingaben und Schreibstatus zurück. Geführte NVM-Seite kompakter; keine Änderung an NVM-Schreibfreigaben.

**App v0.7.283:** SSP3-Abschluss ohne zusätzliche Neustartprüfung nach erfolgreich geschriebenem und vollständig verifiziertem NVM. DIY- und Demo-Neustartprüfung sowie alle Schreibschutz-/Vorabprüfungen bleiben unverändert. Elektrische Funktionsprüfung bleibt erforderlich.

**Wiki v4.15:** 57 Artikel auf Deutsch und Englisch mit identischen Kapitel-Links, Auto-AFE Schritt für Schritt, automatisierte Prüfplatzabläufe (Beta), geführter RAM-Fit, Ausgangs-Istwerte, Sensor-ID, NVM-Abschluss, Brückenrechner V2 Beta 45 und Bridge-Firmware. Bestehende Formeln, Modelle, Registersuche, Favoriten und Druckansicht bleiben erhalten.


**Wiki v4.28 (17.12.2026):** Web und Desktop v0.7.545. Anleitungen für Fehlerbericht, Wiederherstellung, I²C, automatische Nachmessung und DEV-Zugriff aktualisiert.

**Wiki v4.27 (13.12.2026):** Deutsche und englische Dokumentation zu Main v0.7.516 sowie CTS DEV 0.2.1, Smart Recovery, Suchabbruch, sicheren Lesewiederholungen, Abgleichoptimierung, Desktop-Beta und aktuellen Bedienabläufen. Hardwareprüfungen separat gekennzeichnet.

**[Wiki & Nachschlagewerk öffnen](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/wiki.html)** – Volltextsuche, 59 Artikel, alle 64 NVM-Wörter, 81 Formelpaare, Glossar und interaktive Modellrechner.

**[Elmos-Grenzrechner v1.4](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/wiki.html#afe-grenzen)** – nomineller und optionaler Eckwert-Druck-AFE-Rechner; zulässiger Nullpunkt, maximaler Druckhub, maximale TK0-Abweichung, automatische oder feste PGA1/PGA2-Auswahl, 17 DAC-Stufen, separate PGA1-/ADC-Grenzen. Live-Signalfluss, Nullpunktfenster, PGA1-/ADC-Grenzgrafiken, Temperatur-Hüllkurve, Eingabekacheln mit Einheiten und acht dynamische Formel-/Beispielpaare, Standard-Druckhub 1.75 mV/V sowie explizite DAC-Verschiebung und Restoffset. Keine Hardware- oder DSP-Freigabe. Numerischer Regressionstest: `node wiki-afe-limits.test.cjs`.

**Mindesthub-Modus (v1.3):** DSP-Grenze (S_F/S4), 4000-Digits-Grenze der aktuellen App, Rohcode-Auflösung, frei einstellbares Rauschbudget und gemeinsame AFE-Intervalle. Synthetischer linearer Zweipunkt-Fit mit `calibration.js`; Post-Scaling separat erklärt, kein DLL-/Hardware-Nachweis. Nullpunkt bleibt Standardmodus.

**Sensorauslegung (v1.4):** vollständiges Nullpunktfenster in mV/V oder mV bei definierter Messversorgung, exakte Intervallgrenzen, nominelle/Eckwert-Abdeckung, ADC-Hub, Rohbits, linearer DSP-Grenzwert und Kompromissbewertung. Intervallabdeckung ist keine Ausbeute; keine Hardwarefreigabe. Nullpunkt bleibt Standardmodus.

## Brückenrechner V2 (Beta 45 · Versorgungseignung)

Beta 45: STATUS.bs_fail ist ein gespeichertes W1C-Ereignis. Nur vor der ersten Messprofiländerung und bei bestätigtem Kaltstart, gleicher UID sowie unauffälligem HW_DIAG wird ausschliesslich Bit 7 im STATUS quittiert. Vorher drei Zustandsprüfungen, danach fünf über 500 ms; wiederkehrendes Ereignis oder Hardwarefehler sperren die Matrix. Keine erneute Quittierung während der Matrix oder Wiederherstellung. Bei gültigem Kaltstartnachweis kein unnötiger Neustart; kurze Vergleichsmatrix liest Originalprofil ohne zusätzlichen Idle/Start. Originale Diagnosefilter- und AFE-Wörter im JSON. Keine Änderung an Firmware, Widerstandsmodell, SVDD/RPGA2 oder NVM. Hardware-Retest ausstehend.

### Beta 44 · kompakte Ergebnisübersicht

Nullpunkt, Signalhub, TK0 und TKE sowie der Brückenwiderstand stehen im Vordergrund. ADC-Hub, druckbezogener TK0, AFE-Parameter und ausführliche Hinweise befinden sich in einem aufklappbaren Detailbereich; aktuelles Brückensignal und ADC_S bleiben nur im JSON-Protokoll. Messlogik und Sicherheitsprüfungen unverändert.

## Brückenrechner (v0.7.280 · automatische I²C-Referenz)

Im normalen Brückenrechner wird die passende digitale Referenz automatisch verwendet (Standard 10–90 %, sofern kein passendes Profil oder eigene Vorgabe vorhanden ist). Änderungen der beiden DSP-Endpunkte werden nach Verlassen des Feldes automatisch übernommen; Prozentwerte und Hub werden unmittelbar angezeigt. Kein zusätzlicher Übernahmebutton.

## Brückenrechner V2 (Beta 43 · gemeinsame I²C-Referenz)

Der digitale Bereich gilt für V2, normalen Brückenrechner und Sensorwert in Prozent. Manuelle Eingaben werden lokal an UID und vollständiges geprüftes NVM gebunden; ohne passenden Abgleich gilt die gekennzeichnete Standardvorgabe. Keine NVM-Programmierung.

## Brückenrechner V2 (Beta 42 · DSP-Prozentanzeige)

Die DSP-Endpunkte und der Hub werden live zusätzlich in Prozent des gesamten signed 16-Bit-Digitalbereichs (−32’768 bis +32’767) angezeigt. Die Prozentwerte des effektiv verwendeten Bereichs erscheinen auch im Ergebnis und im JSON. Keine Änderung der Messung.

## Brückenrechner V2 (Beta 41 · digitaler DSP-Bereich)

I²C: vor der Rückrechnung frei wählbare DSP-Endpunkte (signed 16 Bit), Standard −26’214 bis +26’214 entsprechend 10–90 % des Digitalbereichs. Passende gespeicherte Referenz optional bevorzugt; manuelle Eingabe hat nach Bearbeitung Vorrang. Nur Rückrechnung, kein Eingriff in den Abgleich oder die Impedanzmessung.

## Brückenrechner V2 (Beta 40 · I²C-Auswertung)

Beta 40: Bei abgeglichenem Sensor ohne bestätigten DSP-Endwert können Druckkennwerte mit ausdrücklich angenommenen ±25’000 Digits angezeigt werden. Passende gespeicherte Referenzen haben Vorrang. Vollständig zurückgeprüfte stabile Widerstands-Rohschätzungen werden separat gekennzeichnet angezeigt. Keine Änderung der Hardwaregrenzen oder NVM-Schreibrechte.

## Brückenrechner V2 (Beta 39 · adaptive Kurzprüfung)

Beta 39: Messstatus direkt unter den Messbuttons, oben sichtbar und während Scrollen fixiert. Normaler V2-Ablauf beendet die TPGA-Matrix nach mindestens zwei konsistenten, vollständig frischen und registerbestätigten gültigen Messprofilen (max. 2 % Abweichung); bei fehlender Bestätigung werden weitere zulässige Kombinationen wie bisher gemessen. Unnötige Profile im JSON als übersprungen protokolliert. Sechs ADC-Werte pro Profil, Sicherheitsgrenzen, Originalprofil-Wiederherstellung, vollständige RAM-/NVM-Prüfung und Widerstandsauswertung unverändert. Kein vollständiger theoretischer Versorgungssweep im kurzen Modus.


Beta 38: Beide Sensorbrücken-Rechner zeigen TK0 in % FSO/K (bezogen auf Signalhub bei T1) und TKE in ppm/K. Interne Rohgrössen tk0 und tkr bleiben zur Kompatibilität unverändert, explizite neue Einheitenfelder ergänzt. Live-Formelansicht angepasst. V2 zeigt während der Impedanzmessung und Abschlussprüfung einen dauerhaft sichtbaren Ladeindikator; Start und Download bis zum Abschluss gesperrt. Keine Änderung an Widerstandsmessung, Firmware oder NVM.


Beta 37: Ein Messablauf mit NVM-Rückrechnung über dieselbe Berechnungsfunktion wie V1, kompakte Kennwertkarten, anschliessender kurzer Strommessung und Originalzustandsprüfung. Widerstand als experimentelle Schätzung gekennzeichnet, Rohwerte und Vergleichsmodell bleiben im JSON. Keine Änderung der Messformel oder Firmware. Keine NVM-Programmierung. Fehlende Kennwerte werden nicht erfunden.


Beta 36: Kurze Vergleichsmessung mit separatem experimentellem Faktor 2.83, unverändertem Rohwert, optionaler Referenz pro Lauf und VDD-Angabe. Keine Verwendung für Hardwarefreigabe, RPGA-Empfehlungen, Kalibrierung oder NVM. Vergleich nur bei bestätigter Wiederherstellung und mindestens zwei konsistenten, frisch belegten Profilen. Erweiterte Diagnose weiterhin optional. Seit v0.7.305 wird die separate stabile Rohschätzung ausserhalb des empfohlenen Bereichs mit 0.95916 empirisch korrigiert (Referenz 9.910 kΩ / Rohwert 10.332 kΩ); Rohwert und Faktor bleiben im JSON erhalten. Warnung und sämtliche Freigabebedingungen bleiben unverändert.


Beta 35: Bekannte UID 002000FDF6F5: gezielter Strompfadtest zuerst; wiederholte Druck-AFE-Matrix nach Beta 33/34 ausgelassen. Physikalischer Konsistenzvergleich der Referenz mit nominaler MUX-Spannung, konservativen Intervallen, erforderlicher Versorgung und virtuellem Messwiderstand als Hypothesen; keine Korrektur. Keine Wiederholung unbestätigter START-Schreibbefehle, RPGA2/SVDD unverändert.


Beta 34: STATUS_SYNC 0x32 bei PLC-Lese-Timeout einmal nach UID-Prüfung erneut lesen (kein ADC/DSP-Zugriff dazwischen, keine Schreibwiederholung). AFE-Teilresultate und PGA2-2.86-Vergleich auch nach Abbruch zusammenfassen; unvollständige Kontrollreihe kennzeichnen. Keine Änderung an Widerstandsformel, Versorgung, NVM oder allgemeiner USB-Steuerung.


Beta 33: Kalibrierte Originalprofile werden zunächst im laufenden Zustand geprüft; überflüssiger initialer Idle/Start entfällt. Bei PLC-Timeout ausschliesslich STATUS/HW_DIAG einmal nach Wartezeit und erneuter UID-Prüfung lesen, mit Ereignisprotokoll. Keine Schreibbefehle oder ADC-/STATUS_SYNC-Datenregister wiederholen, keine Änderungen an USB-Verbindungssteuerung/Firmware, SVDD/RPGA2 oder NVM.


Beta 32: Kein globaler Abbruch bei kalibriertem Druckprofil. Brückenstrommatrix mit unverändertem Druck-AFE; bei ungeradem RPGA-Code zuerst kleinere RPGA1-Stufe. Das beobachtete kalibrierte Profil 0x1C4B/0x13D6 erhält bei stabiler Unity-Referenz den internen Nullsignaltest mit Offset 0 und sichere PGA-/Offset-Variationen; kein unkompensiertes Sensorsignal erzwingen. Filter 190 Hz mit AADC 0.953854 unterstützt. Referenz 11.16 kΩ nur für bisherige UID. Keine NVM-Schreibbefehle oder RPGA2-/SVDD-Wechsel.


Beta 31: Druck-AFE Gain-Sweep 4 PGA1 × 9 PGA2 je mit echtem Sensorsignal und internem Nullsignal; PGA2 2.86 zuerst (0x0980/0x2980). Offset-DAC ±1…8 bei Minimum-Gain je Eingangsmodus geplant. Jede zusätzliche Stufe nur mit bestätigter Live-Referenz, dokumentiertem Filterprofil und konservativer PGA1-/ADC_S-Reserve; bei Grenzwert Fehlerzweig stoppen und Originalprofil wiederherstellen. ADC_S-Limit beim dokumentierten 790-Hz-Filter ±17500 Digits. Alle Ergebnisse/Skips im gemeinsamen JSON; keine Ohm-Korrektur, keine RPGA2-/SVDD-Umschaltung, kein NVM-Schreiben.


Beta 30: Nach PLC-Timeout in Beta 29 wird der interne Nullsignaltest zuerst durchgeführt, mit nur einem Unity-Brückenprofil vorab statt wiederholter TPGA-Matrix. Danach weitere AFE-Varianten und vollständige TPGA-/Polaritätsmatrix. Bei Abbruch bleiben gültige Rohmessungen und unbestätigte Teilmatrix-Auswertung erhalten; Fehlerphase dokumentiert. Keine Wiederholung unbestätigter Schreibbefehle, keine Änderung USB/Firmware, RPGA2/SVDD oder NVM.


Beta 29: Erweiterter automatischer Prüfplatzlauf bei bestätigtem Minimum-Druck-AFE (CFG_AFE1 0x0800, Offset 0, PGA1 3.5, PGA2 2). Alle 16 TPGA-Kombinationen je zulässigem RPGA1-Code werden geplant und nach Live-Reserve geprüft. Internes PGA1-Nullsignal (s_pga1_zero) mit eigener Unity-Referenz und TPGA-Matrix, PGA2-/ADC_S-Invertierung; kein physisches Abtrennen. Modellvergleich 3 SVDD × 16 RPGA × 16 TPGA, ohne Änderung von RPGA2/SVDD. Werkskorrektur G01/G2OFF nur für dokumentierte Temperatur-Gain-Konfiguration; keine Ohm-Korrektur. Sicherheitsabbruch und RAM/NVM-Rückprüfung bleiben unverändert.


Beta 28 (temporäres Prüfprogramm): zwei Buttons, feste Vergleichsreferenz 11.16 kΩ ±10 %, NVM/RAM-Vorprüfung, ursprünglicher Strompfad mit TPGA-/Polaritätsmatrix, separate Offset/PGA-/SIP-SIN-Diagnose, NVM/RAM-Abschlussprüfung. Ein JSON enthält alle Teiltests, Rohdaten, Fehler, übersprungene Profile und Fortschritt. STATUS.bs_fail wird als Fehler ausgewertet; kein erneutes Anfahren des fehlgeschlagenen RPGA-12-Profils oder Druck-ADC-AUS, keine RPGA2-/SVDD-Umschaltung. Kein NVM-Schreiben; keine hardwarevalidierte Absolutmessung.


Beta 27: Der Hauptbutton behält RPGA2/SVDD unverändert. Bei Widerspruch zu einer unabhängigen Referenz wird die nominelle Schätzung als nicht plausibel verworfen. Nur die separate Referenzdiagnose mit bestätigter vollständiger angeschlossener Last darf einen einzelnen konservativ berechneten RPGA2-Kandidaten im Idle prüfen (Unity, danach bedingt TPGA1=2). SVDD, Factory-NVM, Adapterfirmware und USB unverändert; Abbruch bei HW-Diagnose, Original-RAM/NVM-Rückprüfung. Kein Korrekturfaktor und keine absolute Hardwarevalidierung.


Beta 26: Feldbefund bei deaktivierter Druckkonversion (CFG_EN 0x1218): ADC_T=ADC_TC=32767, ADC_S-Update aus. Kein gültiger Stromwert. Dieser Zustand wird nicht mehr angefahren. Hauptbutton prüft stattdessen ADC_T normal/invertiert/normal (CFG_AFE2 0x1142 / 0x1542 / 0x1142) bei unveränderter Druckkonversion und Versorgung. Rohdaten, Kontrollreferenz, Halbsumme/Halbdifferenz nur diagnostisch; keine absolute Stromkorrektur. Kein NVM-Schreiben. Hardwarevalidierung ausstehend.

Beta 25: Hauptbutton führt statt der vollständigen Druck-AFE-Matrix einen begrenzten Druck-ADC-EIN/AUS/EIN-Vergleich bei bestätigtem Factory-Profil durch (CFG_EN 0x121A / 0x1218 / 0x121A; s_cor_en, keine weiteren Bits). ADC_T/TC, ADC_S-Update, Rücklesung und Drift; AFE-Matrix bleibt im erweiterten Menü. Optionaler Referenzstrom/RPGA-Bereichsvergleich; native SSP3-Strommessung ist ein separater Hardwarepfad und nicht über ESP32 emulierbar. Keine RPGA2-/SVDD-Änderung, keine NVM-Programmierung. Hardwarevalidierung ausstehend.

Beta 24: Hauptbutton ergänzt bei bestätigtem Factory-Druckprofil 0x0800, stabilem ADC_S innerhalb ±8000 Digits und gültigem Unity-Profil eine begrenzte RAM-Matrix: Referenz, DAC −1/+1, PGA1 6, PGA2 2.22, interne Invertierung und Schlussreferenz. Jede Variante wird im bestätigten Idle exakt freigegeben, nachgemessen und auf das Originalprofil zurückgesetzt. ADC_S/T/TC, Rohwörter, Register, nominale Stromänderung und Referenzdrift im JSON. Stop bei Hardwarefehler oder ADC-Grenze/Instabilität, keine Änderung von RPGA2/SVDD, keine Druckpfad-Deaktivierung ohne zusätzliche Freigabe. Keine Hardwarevalidierung.

Beta 23 Feld-Diagnose: 11.16 kΩ extern gemessen, 3.984 kΩ nominal geschätzt (−64.3 %). Die absolute Ursache ist noch offen. TPGA-Profile sind keine unabhängigen Strommessungen; SVDD/RPGA2 bleiben unverändert. Erweiterter JSON-Export mit ADC_T/TC-Rohwort, STATUS_SYNC aus der Konversion, Zeitstempeln, Quellen-/Registerprüfung, Original-/End-RAM und NVM, Gain- und Einschwingvergleich sowie separatem Factory-Temperaturmodell. Optionale externe Referenz im Hauptbutton dient ausschliesslich dem Vergleich; keine Anpassung der Rechenwerte. Bei Referenzwiderspruch keine RPGA-Empfehlung. Ohne Referenz bleibt der Absolutwert ausdrücklich unbestätigt. Kein NVM-Schreiben.
«Widerstand automatisch messen» benötigt keinen Sollwert. Die störungsfrei laufende RPGA2-/SVDD-Stufe bleibt unverändert; niedrigster RPGA1-/TPGA-Gain zuerst, weitere Profile nur mit gemessener Reserve. Nominaler Median, Modell-Toleranzband und Profilabweichung. Kein Ergebnis bei >2 % Profilabweichung, Hardwarefehler oder unbestätigter Wiederherstellung. Einzelprofil wird gekennzeichnet. Optionale Referenz nur für erweiterte Diagnose. Absolute Genauigkeit und weitere Lasten noch nicht hardwarevalidiert; keine automatische Umschaltung der Versorgungsstufe.

Ein gespeicherter Messpunktentwurf allein sperrt die Brückenmessung nicht; fremde Temperatur-Baselines werden nicht als aktuelle RAM-Änderung gewertet. Offene ruhende Abgleichprotokolle können nach Bestätigung abgeschlossen werden (kein fremder Sensor-Snapshot). Aktive Messungen, ungespeicherte Abgleichpunkte und aktuelle temporäre AFE-Änderungen bleiben geschützt. Die vollständige RAM/NVM-Prüfung bleibt unverändert.

Erstabgleich-Testprints: bei CRC-geprüftem, vom vorhandenen Erstabgleich-Prüfer erkanntem Druck-Blank sind exakt CFG_EN (ADC_S aktiv), CFG_PERIOD=1 und AFE1-Pflichtbit 11 als Startabweichungen zulässig. Ohne bestätigten Kaltstart bleiben sie gesperrt. Keine NVM-Änderung.

SSP3-Kaltstart: die bereits im Kalibrierkern validierte exakte Schnittstellenabweichung NVM 0x6C06 / RAM 0x6C04 wird auch im V2 akzeptiert, ausschliesslich mit SSP3/PLC-Kontext und bestätigtem Kaltstart. Kein genereller Registermasken-Bypass.

ESP32-Druck-Blank: Ein explizit beantworteter PLC START mit AFE-Nullantwort und danach UID-/CRC-geprüftem RAM-Messstart kann einen separaten V2-Prüfplatznachweis liefern. Bei Timing-fähiger Firmware sind die Starttiming-Daten obligatorisch. Kein Nachweis aus Timeout, PLC ACCESS oder fremder Sitzung. VDD bleibt physikalisch ungemessen; die normale NVM-Kaltstartfreigabe bleibt unverändert.

Stabile ADC-Rohwerte ausserhalb des empfohlenen MUX-/RPGA2-Strombereichs werden separat als nicht freigegebene diagnostische Rohschätzung angezeigt; bevorzugt Profile im empfohlenen MUX-Fenster, mit konkretem Grenzwert, Profilabweichung und nominaler SVDD. Keine Änderung der Messwertfreigabe, kein automatischer RPGA2-Wechsel. Feldtrace 10 kΩ: ca. 10.287 kΩ, 233 µA unter 240 µA.

I²C: V2-Lese-/RAM-Transport getrennt von NVM-Programmierung. DIY mit CRC und BRIDGE_GENERIC_RAM_V1 benötigt für temporäre Messprofile weiterhin explizit bestätigten direkten I²C-Kaltstart (UID/Port/Sitzung, kein RAM-Enable). SSP3-I²C ohne CRC erlaubt nur lesende NVM-/Registerdiagnose; kein automatischer Messpfad ohne verifizierten Startablauf. Normale NVM-Freigaben unverändert.

I²C-Prüfplatzstart nutzt bei fehlendem Nachweis gezielt den vorhandenen Firmwarebefehl I2C COLD START statt I2C START mit möglichem One-Wire-Fallback. Adapterantwort, RAM_ENABLE, COLD_START und UID-Rücklesung werden diagnostiziert; keine Freigabe ohne direkten Nachweis. Keine Firmware- oder NVM-Schreibänderung.

Kompatibilität mit ursprünglichem ESP32 v0.14 (Versionsantwort und Fähigkeiten geprüft): gezielter I2C START statt nicht vorhandenem I2C COLD START. Nur eindeutige RAM_ENABLE=0-Antwort, zweimalige UID-Rücklesung, identische vorherige UID/Sitzung und vollständige RAM/NVM-Prüfung erlauben den V2-RAM-Test. Host-Nachweis, VDD nicht gemessen, keine NVM-Schreibfreigabe. Neuere Firmware nutzt unverändert den expliziten Kaltstart.

Ein Hauptbutton «Brücke ausmessen»: komplette bestehende Messmatrix, fünf frische ADC_S-Werte im Originalprofil, nominale mV/V-Rückrechnung über dieselbe Datenblattfunktion wie NVM-Endpunkte, gespeicherte Nullpunkt-/Hub-/TK-Werte soweit rekonstruierbar, RPGA-Empfehlung aus konservativen Stromgrenzen. Aktueller Druck unbekannt: Signal nur bei tatsächlichem Nulldruck als Nullpunkt interpretierbar. Keine neue Hubmessung ohne zweiten Druckpunkt. Erweitertes Diagnosemenü und Rohdaten eingeklappt; Neustart im Hauptdialog mitbestätigt. Keine RPGA2-Umschaltung ohne Hardwarevalidierung.

### Bisheriger Referenzmodus (Beta 12)
Die neue separate Messmatrix protokolliert bis zu acht dokumentierte RPGA1/TPGA-Profile, bei unverändertem RPGA2 und SVDD. Zuerst Unity-Gain messen; höhere Gains nur bei ausreichender Reserve. Erfasst erste/frische und verzögerte ADC_T/ADC_TC-Rohwerte (benachbarte Lesezugriffe), Register, Status, Zeitstempel und nominale Modellwerte. Originalprofil nach jeder Stufe, vollständige RAM-/NVM-Prüfung am Ende, JSON-Export. Keine absolute Ohm-Messung aus Matrixdaten; keine Factory- oder NVM-Änderung.
**Aktiver Sicherheitsmodus:** Experimenteller Referenztest nur mit unabhängig gemessenem Brückenwiderstand, bestätigtem Kaltstart und vollständiger Bereichsabdeckung. RPGA2 bleibt unverändert; zuerst Originalprofil Idle/Start prüfen. Kein NVM-Schreiben. Bei fehlendem Kaltstartnachweis liest der Prüfplatztest zunächst NVM/RAM vollständig und verlangt dann eine separate Bestätigung für die bestehende Adapter-Neuinitialisierung. SSP3 benötigt seinen eigenen UID-/Sitzungsgebundenen Power-Start-Nachweis; im Notfall manuell stromlos machen. Hardwarevalidierung offen.
Dokumentierte, durch den bestehenden Boot-Prüfer bestätigte One-Wire-/I²C-Startabweichungen werden vor der Messung toleriert. Alle 64 NVM-Wörter und der exakte ursprüngliche RAM-Zustand (62 Register) müssen nach dem Neustart weiterhin übereinstimmen.
Zwei separate Messaktionen: «Aktuelle Stufe messen» und «RPGA-Test mit Referenz». Der RPGA-Test benötigt eine ausdrückliche Bestätigung des tatsächlichen Gesamtwiderstands. Original-, Ziel- und rückgelesener RPGA-Code werden angezeigt; blockierende RAM/NVM-Abweichungen werden einzeln aufgelistet.
Separates Diagnosefenster im klassischen und geführten Brückenrechner. NVM-Analyse mit CRC8/CRC16; nominale ADC_T-Widerstandsschätzung. Temporäre Umschaltung nur bei NVM-identischem Konfigurations-RAM, kontinuierlicher Messung und bestätigtem DIY-Kaltstart über One-Wire oder I²C. RPGA bleibt ohne unabhängige Referenzmessung unverändert. Mit unabhängig gemessenem Gesamtwiderstand ist eine temporäre, datenblattgeprüfte RPGA-Auswahl möglich; SVDD bleibt unverändert. Kein NVM-Schreiben. Rückprüfung aller 64 NVM-Wörter und 62 gemappter RAM-Register. Noch nicht hardwarevalidiert; SSP3 zunächst nur lesende Analyse oder bereits kompatibler ADC_T-Pfad; DIY-I²C nutzt I2C COLD START mit RAM_ENABLE=0 und COLD_START=1. Nur am Prüfplatz verwenden.

**Ein geführter Kalibrierassistent für den ELMOS E703.11 mit SSP3-Eval-Board, ESP32-C3 SuperMini oder Arduino Pro Micro.** Ziel ist ein verständlicher Abgleich, der auch ohne tiefere Vorkenntnisse Schritt für Schritt funktioniert. Wer mehr benötigt, kann zusätzliche Messpunkte, DSP-Parameter und einen geschützten Expertenmodus verwenden.

**Version: v0.7.262 · Brückenrechner V2 Beta 23** · [Änderungsverlauf](CHANGELOG.md) · **[Geplante Funktionen](ROADMAP.md)**

Die SSC-Temperatur wird auch ohne Temperaturabgleich aus dem internen ADC_T oder, bei bestätigtem PTC-Modus mit aktiver interner Diodenmessung und Standardgains, aus ADC_TC anhand der typischen Elmos-Beispielkennlinie geschätzt. Der reine Druckfit bleibt temperaturunabhängig. Ein reiner Druckabgleich kann die gemessene Temperaturreferenz zur Einpunkt-Offsetkorrektur verwenden. Die Referenz wird nach erfolgreicher NVM-Programmierung pro Chip-UID im Browser gespeichert; bestehende Temperaturregister bleiben unverändert. Ein erkannter vollständiger Temperaturabgleich hat Vorrang. Näherungen sind keine individuell validierte Temperaturmessung.

Die optionale Sensor-ID (USER-ID) wird standardmässig dezimal (0–65535) eingegeben. Der umgerechnete Hex-Wert steht direkt darunter; per Umschaltung ist auch die direkte Hex-Eingabe möglich. Das aktive Format ist direkt im Feldtitel sichtbar; die Umschaltung ist optisch getrennt. Ungültige Eingaben werden beim Tippen und Einfügen abgewiesen, ohne sie in einen anderen Zahlenwert umzudeuten. Eine leere Eingabe erhält die bisherige ID, die Chip-UID bleibt unverändert.

Der **Demo-Modus** wird in den Einstellungen erst nach Aktivierung von **Expertenparameter** angezeigt. Er simuliert Sensorwerte und Schreibvorgänge; die echte Hardware wird dabei nicht programmiert.

**[Web-App öffnen](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/)** · **[Archiv & Nachmessung](ARCHIV_NACHMESSUNG.md)** · **[Test / Logging](TEST_LOGGING.md)** · **[Bedienungsanleitung](ANLEITUNG.md) · [DSP-Skalierung und Sicherheitsreserven](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/docs/DSP_SKALIERUNG.html)** · **[Config-Dateien & EEPROM Viewer](CONFIG_DATEIEN.md)** · **[Ausgang & 1-Wire erklärt](AUSGANG_1WIRE.md)** · **[Testbericht und Grenzen](TESTBERICHT.md)**

> **Entwicklungsstand: Laborprototyp.** Die vollständige Kalibrierung einschliesslich dauerhafter NVM-Programmierung ist **noch nicht mit einem echten E703.11 als Gesamtablauf freigegeben**. Hardwareverhalten, AODO-Ausgangsmodi und NVM-Wiederherstellung müssen am Testchip geprüft werden. Nicht für die Serienproduktion oder unersetzliche Sensoren einsetzen.

> **Geführter Assistent:** Nach bestätigter Sensorverbindung stehen die Schritt-für-Schritt-Führung, die klassische Ansicht und der optionale Kompaktmodus zur Verfügung. Ein E703.11-Chip muss für den Abgleich verbunden sein. Als DIY-Programmer sind ESP32-C3 SuperMini und Arduino Pro Micro mit kompatibler Bridge-Firmware und integriertem Lastschalter vorgesehen. Die originalen ELMOS SSP3-Adapter bleiben separat unterstützt. Der vollständige Hardwaretest der DIY-Programmer ist noch offen.
>
> [Geführter Abgleich](docs/GEFUEHRTER_ASSISTENT.md) · [DIY-Programmer (ESP32-C3 / Pro Micro)](docs/USB_BRIDGE_GUIDE.md) · [Pinbelegung der zwei Boards](docs/ESP_BOARD_OPTIONS.md) · [DIY-Firmware-Installer](firmware-update.html)

## Neu in v0.7.203 – 28.11.2026

Die Erweiterungen aus dem Integrationsbranch `integration/ptc-eoc-beta` (Integration 13) sind jetzt Teil des Main-Branches. Die bestehende interne Temperaturquelle bleibt der Standard. Die zusätzlichen Temperaturpfade werden innerhalb desselben geführten Assistenten angeboten, ohne separate Web-App.

### Erweiterter Druck- und Temperaturabgleich

| Messquelle / Funktion | Beschreibung |
| --- | --- |
| Interner Temperatursensor | Bestehender Standard-Abgleich; auch reiner Druckabgleich ohne Temperaturkompensation möglich. |
| Brückentemperatur / PTC (Beta) | Temperaturinformation aus Brückenwiderstand bzw. Brückenstrom, mit AFE-/RPGA-Auslegung und Korrekturmodell. |
| Externer Temperaturfühler / EOC (Beta) | Alternativer Temperaturpfad mit passender AFE-Konfiguration und quellenabhängiger Koeffizientenberechnung. |
| Alarm- und Fehlerkonfiguration | Integrierter optionaler Schritt; vorhandene Alarmregister bleiben beim Überspringen unverändert. |
| ADC und DSP | Individuell einstellbarer DSP-Zielbereich, keine starre ADC-Grenze bei ±25'000 Digits; digitale ADC-Grenzen und DSP-Referenz werden getrennt dargestellt. |

Die erweiterten Temperaturpfade verfügen über DLL-Referenzdaten und separate Software-Regressionstests. Eine vollständige numerische und reale Hardwarevalidierung aller Temperaturverfahren ist noch offen; PTC/EOC bleiben deshalb Beta-Funktionen.

### Geführter Ablauf und Bedienung

- Schnellverbindung direkt auf der Aufgabenauswahl mit SSP3, ESP32-C3 oder Pro Micro und Auswahl von 1-Wire/I²C.
- Beim expliziten Start eines neuen Abgleichs: Sensorneustart bzw. manuelle Bestätigung, erneute UID-/CRC-geprüfte NVM-Lesung und Abgleich des Messprofils.
- Sensorbrücken-Rechner direkt im geführten Modus mit Zurück-Funktion, ohne Verlust des laufenden Abgleichplans.
- Temperaturmodell bei reinem Druckabgleich ausgeblendet; automatische Routine-Vorabprüfungen ohne zusätzlichen Bedienaufwand.
- Kompakter Live-Kopfbereich und Abschlussseite mit Sensorwert und Messgraph.

### Automatische NVM-Abschlussprüfung

1. Kalibrierung dauerhaft ins NVM schreiben und alle 64 Wörter zurücklesen und prüfen.
2. Bei ESP32-C3 und Arduino Pro Micro automatisch einen Kaltstart über den integrierten Lastschalter auslösen (GPIO10 bzw. D7). Die Lastschaltersteuerung ist fest aktiv; frühere deaktivierte Einstellungen werden nicht übernommen.
3. Chip-UID, NVM, CRC8/CRC16, Bootregister, Brückenspannung und bei echtem Kalibrierabgleich die relevanten DSP-/Profilregister prüfen.
4. Automatisch zur Abschlussprüfung wechseln und den tatsächlichen Neustartstatus anzeigen. Beim realen SSP3 endet der geführte Abgleich nach erfolgreicher vollständiger NVM-Rücklesung; keine manuelle Kaltstartbestätigung und kein erneuter Verbindungszwang. Die separate manuelle Prüfung bleibt in der klassischen Ansicht verfügbar. Fehler werden nicht als erfolgreiche Prüfung gewertet.

Die elektrische Ausgangsmessung am Sensor bleibt erforderlich. Die automatische Neustartprüfung ersetzt keine Hardwarefreigabe. Die vollständige Testsuite nach dem Merge, die reale Hardwareprüfung der Erweiterungen und die Pages-Veröffentlichung wurden noch nicht verifiziert.

[Änderungsverlauf](CHANGELOG.md) · [Integrations- und Testdokumentation](docs/PTC_EOC_INTEGRATION_TEST.md) · [Temperatur-AFE-Rechner](temperature-beta/temperature-afe.html)

---

## v0.7.143 – Digitaler Sensorwert in Prozent

Bei bestätigtem Kalibrierprofil wird DSP_S aus dem unveränderlich zugeordneten DSP-Endbereich in 0–100 % umgerechnet. Für ältere Sensoren ist die automatische Annahme einer ratiometrischen Kennlinie von 10–90 % VDD standardmässig aktiv. Nur bei geeigneter Ausgangsskalierung und übereinstimmenden relevanten RAM-/NVM-Registern wird eine ausdrücklich als AODO-Näherung gekennzeichnete Prozentzahl angezeigt. Bei fehlender Referenz oder unplausiblen Registern bleiben Digits sichtbar. Die Automatik lässt sich im EEPROM Viewer ausschalten. USER-ID und NVM werden durch die Anzeige nicht verändert; die Prüfung ersetzt keine reale Druckmessung.

## v0.7.142 – Sensorbrücken-Rechner: NVM/Komplettabgleich laden

Der Sensorbrücken-Rechner importiert **`E70311-CM64-v2`** (64 EEPROM-Wörter) und bestätigte **`E70311-CALIBRATION-COMPLETE-v1`**-Dateien mit einem eindeutigen Erfolgs-/Fehlerstatus. Ein ungültiges optionales Kalibrierprofil verwirft nicht mehr die gültigen EEPROM-Daten. Bereits importierte Backups bleiben auch bei einer fehlerhaften nächsten Dateiauswahl aktiv, und dieselbe Datei kann erneut gewählt werden. Dateien mit nicht programmierten Druckkoeffizienten werden als vollständig eingelesen, aber nicht kalibriert gekennzeichnet. Lokaler Import ist nur lesend; der Dateistand ist keine Bestätigung eines aktuellen Sensorabgleichs.

## v0.7.141 – Auffällige DSP-Grenzwert- und Sättigungswarnung

Beim Berechnen mit wenig DSP-Reserve ab ±31'000 Digits, bei nicht darstellbaren Koeffizienten oder bei einem gesetzten `STATUS_SYNC.dsp_sat` im RAM beziehungsweise in der unabhängigen DSP-Prüfung öffnet sich jetzt ein auffälliges Warnfenster mit konkreten Werten. Es erscheint nur einmal pro Ereignis, nicht bei jeder Live-Abfrage. Ein vorgeschlagener kleinerer DSP-Endwert kann direkt eingesetzt werden; die bisherigen Koeffizienten müssen anschliessend neu berechnet und im RAM/mit unabhängiger DSP-Messung wieder geprüft werden. Referenzmesspunkte bleiben erhalten, die NVM-Freigabe bleibt geschützt. Keine Chipprogrammierung durch das Popup.

## v0.7.140 – DSP und AODO gemeinsam mit ESP32-C3 User-NVM prüfen

Der Magic-Cookie-Recovery-Abgleich wurde für **ESP32-C3 SuperMini** erweitert: Eine ausdrücklich vorgemerkte, zu S0/S1 passende Analogskalierung darf zusammen mit den DSP-Koeffizienten in den geprüften Änderungsplan aufgenommen werden, **wenn** die Firmware `BRIDGE_GENERIC_RAM_V1` und `BRIDGE_USER_NVM_V1` meldet und ein tatsächlicher, per Lastschalter am GPIO10 gestarteter Sensor-Kaltstart derselben UID/Sitzung bestätigt ist. Die Firmware verlangt zusätzlich beim eigentlichen NVM-Write den hardwaregebundenen `NVM ARM HOST`-Nachweis. Ein reiner RAM-Magic-Cookie-/PLC-RECOVER-Zugriff reicht nicht. Original-NVM-Backup, CRC/UID/Bootschutz, analoge Spannungsvorschau und Hardwaretest bleiben Pflicht. Bestehende Sensor-RAM-Abgleiche vor einem Browser-Reload archivieren.

## v0.7.139 – Kaltstartnachweis beim NVM-Plan sicher nachprüfen

Bei einem bestätigten SSP3-Stromstart kann eine kurzzeitig fehlgeschlagene `CFG_SPI_I2C.plc_en`-RAM-Rücklesung die gemeinsame DSP-/AODO-NVM-Programmierung unnötig blockieren. Der NVM-Plan liest in diesem Fall nur die aktuellen PLC-RAM-Register nochmals und verknüpft das Ergebnis **ausschliesslich** mit dem bereits nachgewiesenen Stromzyklus derselben USB-Sitzung und Chip-UID. Ohne den ursprünglichen Hardwarebeleg bleibt der NVM-Write gesperrt; die Oberfläche zeigt nun genau, welcher Nachweis fehlt. Hardwarevalidierung weiterhin erforderlich. Vor dem Laden einer neuen Softwareversion laufende RAM-Kalibrierungen sichern.

## v0.7.138 – DSP-Sättigungswarnung und AODO-Prüfung vor NVM

Nach der DSP-RAM-Übernahme zeigt die Software ein gesetztes `STATUS_SYNC.dsp_sat` als Warnung, und bei der unabhängigen DSP-Prüfung nennt sie den Status, den aktuellen DSP-Wert und konkrete Korrekturschritte. Ein zu nah an der 16-Bit-Grenze liegender DSP-Zielwert wird bereits bei der Berechnung als Risiko markiert. Nach jeder neuen DSP-Berechnung werden zuvor vorgemerkte AODO-Werte ungültig und müssen für S0/S1 neu berechnet und ausdrücklich bestätigt werden. Liegt das Original-NVM vor, warnt die Software auf der Ausgangsseite vor einer nicht passenden Ausgangsskalierung und verhindert im geführten Ablauf den Weitergang ohne gültige Vormerkung. Kein NVM-Schreibschutz wurde entfernt. Nur für den Labortest; Hardwarefreigabe steht aus.

## v0.7.137 – SSP3-Kaltstart wird bei NVM-Freigabe korrekt anerkannt

Wenn der Sensor nach einem durch den originalen SSP3 bestätigten Kaltstart mit Magic Cookie erreicht wird, erkennt die NVM-Freigabe neu denselben voll geprüften UID-/Port-/Sitzungs-Nachweis wie die Ausgangsprüfung. Nur ein tatsächlicher, quittierter Power-Cycle mit bestätigtem PLC-RAM-Zugriff kann den vorherigen Sonderblock lösen; sämtliche EEPROM-/CRC-/DSP-/AODO-Sicherheitsprüfungen bleiben bestehen. Die Änderung ist softwareseitig geprüft, benötigt aber weiterhin einen Labortest mit einem entbehrlichen Sensor.

## v0.7.131 – Auto-Connect nutzt denselben ESP32-C3-/Pro-Micro-Initialisierungsablauf wie manuell

**Ursache:** Der bisherige automatische Bridge-Zugriff rief `connectBridgeChip({autoProbe:true})` auf. Bei `PLC_NO_VALID_FRAME` unterdrückte dieser Modus die `PLC RECOVER`-Funktion, obwohl genau die normale `connectBridgeChip()`-Initialisierung im manuellen Ablauf funktioniert.

Bei aktiviertem Auto-Connect werden jetzt dieselben Schritte wie im manuellen Bridge-Initialisierungspfad verwendet: Adapterfirmware und Interface konfigurieren, `BRIDGE_INFO` lesen, `PLC ACCESS` / optional `PLC START` durchführen und bei Bedarf `PLC RECOVER` versuchen. Anschliessend wird die Chip-UID verlangt. Die automatische Reinitialisierung ändert **keine NVM-Wörter** und übernimmt niemals alte Kalibrierpunkte. Bei Fehlern erfolgt ein erneuter Versuch.

**Achtung:** `PLC RECOVER` kann für die Kommunikation vorübergehend Einstellungen im Sensor-RAM verändern und damit den Analogausgang beeinflussen. Die App zeigt diesen Hinweis bei der ausdrücklich aktivierten Auto-Connect-Option. Für an sicherheitsrelevante Folgesysteme angeschlossene Sensoren die Funktion nicht einschalten. Kein voller Praxistest mit echter Hardware erfolgt.

## v0.7.130 – Rückkehr zum zuletzt funktionierenden manuellen Sensorstart

Die v0.7.129 eingeführte Umstellung der Sensor-VDD-Voreinstellung und der zusätzlichen Verbindungsoption wird rückgängig gemacht. Die manuelle Neuinitialisierung und der bisherige ESP32-C3/Pro-Micro-1-Wire-Ablauf werden technisch wieder auf den Stand der v0.7.128 gesetzt, einschliesslich der bekannten `PLC RECOVER`-Option (nur Sensor-RAM) nach nicht beantwortetem normalem `PLC ACCESS` beziehungsweise `PLC START`. Die neu eingeführten VDD-Schalter in den Einstellungen wurden entfernt.

**Wichtig:** Die bisherige automatische Neuverbindung ist bei `PLC_NO_VALID_FRAME` noch nicht ausreichend mit der erfolgreichen manuellen Neuinitialisierung gleichgesetzt. Auto-Connect bleibt optional und standardmässig ausgeschaltet. Für einen Sensorwechsel bis zur Hardwarebestätigung die manuelle Schaltfläche «Sensor neu initialisieren» verwenden. Beim ersten Start dieser Version wird ein zuvor aktivierter Auto-Connect vorsorglich einmal ausgeschaltet, damit keine wiederholten Hintergrundzugriffe den manuellen Ablauf stören. Bei Bedarf kann er nach einem erfolgreichen manuellen Test bewusst wieder aktiviert werden. Ein bereits laufender Auto-Connect-Versuch blockiert die manuelle Initialisierung nicht mehr dauerhaft: der manuelle Wunsch wartet auf die laufende Übertragung und übernimmt danach die Verbindung. Die Änderungen sind ein gezielter Rückbau der Regression, keine Bestätigung eines funktionierenden Auto-Connect.

## v0.7.129 – VDD-Schaltung und PLC_NO_VALID_FRAME verstehen

Unter **Einstellungen → Verbindung** gibt es neu **«Sensor-VDD über Adapter schalten (GPIO10 / D7)»**. Sie ist bei neuen Installationen standardmässig ausgeschaltet; gespeicherte Einstellungen bleiben erhalten. Sie ist mit der entsprechenden Option in der klassischen Adapterkonfiguration synchronisiert und wirkt sofort auf den laufenden Auto-Connect, ohne erneutes USB-Verbinden.

Nur mit einem **wirklich angeschlossenen externen Lastschalter** kann der ESP32-C3 (GPIO10) beziehungsweise Pro Micro (D7) den E703.11 versorgungsseitig neu starten. Dann wird bei 1-Wire `PLC START` benutzt; andernfalls `PLC ACCESS`. Der gelbe Verbindungsbalken zeigt den aktiven Weg an. Der Fehler `PLC_NO_VALID_FRAME` bedeutet, dass kein gültiger Sensorframe vorliegt, nicht dass der USB-Adapter ausgefallen ist.

Nach jedem dritten erfolglosen Auto-Connect-Versuch verwendet die App die lesende `PLC RX DIAG`-Funktion, falls die Bridge-Firmware sie unterstützt. Die Ergebnisse (ECHO/EDGES/CRC) erscheinen im Diagnoseprotokoll. **Kein automatisches NVM-Schreiben und keine automatische PSSC-RAM-Recovery.** Die Ursache kann weiterhin in der Hardware, im Startfenster, bei der 25/100-kBd-Konfiguration oder am Sensor liegen.

## v0.7.128 – Auto-Connect für E703.11 mit kurzem 1-Wire-Startfenster

Die bisherige automatische Wiedererkennung verwendete bei bereits geöffnetem USB-Port ausschliesslich `PLC ACCESS`. Nach dem 4/10/200-ms-Startfenster antwortet ein nicht für dauerhafte 1-Wire-Kommunikation konfigurierter Sensor nicht mehr zuverlässig. Bei eingeschaltetem Auto-Connect und der bereits aktivierten Einstellung **Sensorversorgung steuern** wird jetzt `PLC START` verwendet. Dies ist nur wirksam, wenn **GPIO10 am ESP32-C3** beziehungsweise **D7 am Pro Micro** einen tatsächlich vorhandenen Lastschalter für die Sensorversorgung ansteuert. Fehlt der Lastschalter, kann das Startfenster nicht automatisch neu geöffnet werden.

Bei deaktivierter Sensor-VDD-Steuerung bleibt es bei `PLC ACCESS`. Unbeaufsichtigte PSSC-RAM-Wiederherstellung und Magic-Cookie-Freigaben bleiben gesperrt. Für I²C wird im automatischen Modus weiterhin `I2C ACCESS` verwendet. Automatische NVM-Programmierung ist ausgeschlossen. Der gelbe Sensorbalken zeigt jetzt an, ob Auto-Connect aktiv ist, wie oft geprüft wurde und welcher letzte Kommunikationsfehler auftrat.

## v0.7.127 – Auto-Connect nach erneut angeschlossenem Sensor

Der Auto-Connect funktionierte beim ESP32-C3 SuperMini und Arduino Pro Micro bisher nicht zuverlässig, wenn der USB-Adapter angeschlossen blieb, aber der Sensor entfernt und später wieder angeschlossen wurde. Die reine Registerabfrage ohne vorheriges Chip-ACCESS wurde ersetzt: Bei aktivierter Einstellung führt die App nun regelmässig den Bridge-Handshake und PLC ACCESS beziehungsweise I²C ACCESS aus, liest die Sensorregister und bestätigt danach die Chip-UID. Ein USB-Handschlag ohne Chip startet ebenfalls die Wiederholungsversuche.

Der automatische Prüfvorgang führt **kein PLC START, I²C START, keine PSSC-RAM-Wiederherstellung, keine Magic-Cookie-Freigabe und keine NVM-Programmierung** durch. Bei kurzen 1-Wire-Startfenstern kann weiterhin «Sensor neu initialisieren» erforderlich sein. Die Einstellung ist aus Sicherheitsgründen standardmässig ausgeschaltet und unter **Einstellungen → Verbindung** aktivierbar.

## v0.7.126 – Sensorabbruch und physischer USB-Verlust unterscheiden

Ein Sensor-Kommunikationsfehler bei weiterhin offenem USB-Port lässt die bisherige Ansicht (klassisch oder geführt) unverändert und zeigt den gelben Neuinitialisierungsbalken. **Nur wenn der COM-/USB-Port physisch entfernt wird**, öffnet im geführten Modus die Verbindungsdiagnose. Alte Messpunkte und Schreibfreigaben werden bei Sensorverlust ungültig; nach erneuter UID-Erkennung beginnt ein neuer geführter Abgleich.

**Einstellungen → Verbindung → Sensor automatisch wiederverbinden:** optional, standardmässig ausgeschaltet. Bei aktiviertem Auto-Connect liest die Web-App in Abständen einen noch angeschlossenen Sensor am vorhandenen Adapter. Bei physischem USB-Wechsel öffnet sie nur einen eindeutig passenden und zuvor freigegebenen Port. Bei manueller Trennung werden die Versuche unterdrückt. Keine automatische NVM-Programmierung. Bei sehr kurzem 1-Wire-Startfenster kann eine explizite Neuinitialisierung nötig bleiben.

## v0.7.125 – Digitales Clipping unabhängig von S0/S1

Die Zielspannungen **S0/S1 bleiben auf den linearen 10–90-%-VDD-Bereich begrenzt**. Die separaten LIMIT_LO/HI-Grenzen sind nun auch ausserhalb von 10–90 % VDD zulässig (z. B. 0,3 / 4,8 V bei 5 V), sofern die Reihenfolge, 0–VDD und der digital codierbare vorzeichenbehaftete 14-Bit-Q0.13-Bereich eingehalten werden. Exakt 100 % VDD lässt sich nicht codieren. Bei Grenzwerten ausserhalb des linearen Bereichs erscheint eine deutliche Warnung: Das physikalische Analogsignal ist dort **nicht linearitätsgarantiert** und muss am Sensor vermessen werden. Clipping darf keine unpassende AODO-Rohskalierung kaschieren. Keine automatische NVM-Programmierung.

## v0.7.124 – Geführte Diagnose: Zurück-Navigation und Expertenparameter

Die Seite «Verbindung & Diagnose» hat nun oben und unten einen jederzeit erreichbaren Zurück-Button. Beide führen zur zuvor geöffneten Seite des geführten Assistenten, auch wenn die Verbindung noch geprüft wird; die Navigation unterbricht **keine** laufende Hardwareoperation. Der obere Umschalter zeigt während der Diagnose ausdrücklich «Zurück zum Assistenten».

Im normalen geführten Modus erscheinen nur Protokollwechsel, Wiederverbinden und USB-Protokoll-Export. Registerdiagnose, 12-Sekunden-1-Wire-Test und die experimentelle Magic-Cookie-Freigabe werden nur bei **aktivierten Expertenparametern** gezeigt und können ohne sie nicht gestartet werden. Auch der SPI-Testmodus erfordert Expertenparameter. Bei erneutem Öffnen der Diagnose sind experimentelle Freigabe-Checkboxen zurückgesetzt.

## v0.7.123 – Verbindung und Protokoll direkt im geführten Modus wechseln

Über **«Verbindung & Diagnose»** ist nun auf jeder Seite des geführten Assistenten eine Verbindungskontrolle verfügbar. Das Protokoll kann zwischen 1-Wire, I²C und (beim Original-SSP3) SPI gewechselt werden; Original-SSP3 und DIY-Bridge lassen sich auswählen. Die App beendet den bisherigen Archivvorgang geschützt, verwirft alte Messpunkte und Schreibfreigaben und initialisiert den Chip am bekannten USB-Port erneut. Bei einem Adapterwechsel kann ein anderer USB-Port ausgewählt werden. Für Kommunikationsprobleme stehen lesende Registerdiagnose, 1-Wire-Lesetest und USB-Protokollexport zur Verfügung. Eine gesondert bestätigte Magic-Cookie-Option zur vorübergehenden 1-Wire-Freigabe im RAM ist für SSP3-Prüfplätze im aufklappbaren Expertenbereich vorhanden. Ein Sensorverlust öffnet die Hilfsansicht automatisch.

**Wichtig:** Der Wechsel erfolgt nur nach bewusstem Klick, nicht automatisch während der Kalibrierung. Die echte Hardware-Kompatibilität jedes Protokolls, insbesondere SPI und DIY-Bridges, ist separat zu prüfen.

## v0.7.122 – Alarm- und Ausgangsbegrenzungswerte im RAM-Vergleich

Im EEPROM Viewer werden nach «Aktuelle RAM-Werte vergleichen» auch die Alarm-/DSP-Nachskalierungsregister CM55/CM56 und die Ausgangsbegrenzung CM59/CM60 korrekt dargestellt. Diese Register wurden bereits ausgelesen, aber die bisherige Textauswertung erwartete fälschlicherweise ein vollständiges 64-Wort-NVM-Array statt des RAM-Snapshots. Die Auswertung prüft nun für RAM die tatsächlich benötigten Register, für vollständige EEPROM-Arrays weiterhin alle 64 Wörter. Nicht vorhandene oder ungültige Werte bleiben neutral. Die Änderung ist ausschliesslich lesend, ohne neue Sensor- oder Schreibbefehle.

## v0.7.121 – EEPROM-/RAM-Vergleich farblich hervorheben

Im **EEPROM Viewer → Sensoreinstellungen im Überblick** erscheinen abweichende, tatsächlich ausgelesene RAM-Werte mit gelbem Texthintergrund. Gleiche oder nicht gelesene RAM-Werte bleiben neutral; in einzelnen Bitfeldern zählt die dargestellte Einstellung, bei mehrteiligen Registern der zugehörige Rohwertvergleich. Auch die einzelnen S0–S15- und T0–T3-Koeffizienten werden in der aufgeklappten Detailtabelle auf Abweichungen geprüft. Die Markierung ist rein visuell; keine Register werden geschrieben.

## v0.7.120 – Vollständige Kalibrierungsdatei nach NVM-Programmierung

Nach bestätigter 64-Wort-NVM-Rücklesung eines echten Kalibrierabgleichs erstellt die Web-App im gewählten Archivordner automatisch eine eigenständige JSON-Komplettdatei. Sie enthält die Original-NVM-Daten, das fertig programmierte NVM, Messpunkte, AFE-/DSP-Einstellungen, Prüfresultate, Chip-UID und das vollständige ursprüngliche Archivprotokoll.

Die Datei wird bei der Neustartprüfung und beim Abschluss aktualisiert. Sie kann im Archiv heruntergeladen und direkt im NVM-Rechner mitsamt den gespeicherten Referenzen und Messpunkten geöffnet werden. Reine Ausgangs-/Alarmänderungen und NVM-Wiederherstellungen werden nicht als Kalibriererfolg exportiert. Browser-Caches für die beteiligten Module wurden aktualisiert.

**Validierung:** Automatisierte Regressionstests vorhanden; vollständige Hardwareprüfung des Gesamtablaufs noch offen.

## v0.7.119 – Universelle USB-Bridge für ESP32-C3 und Pro Micro

ESP32-C3 SuperMini und Arduino Pro Micro (5 V / 16 MHz oder 3,3 V / 8 MHz) besitzen jetzt im **Firmware-Quellcode** dieselben generischen RAM-Register- und User-NVM-Befehle: `BRIDGE_GENERIC_RAM_V1`, `BRIDGE_USER_NVM_V1` und `NVM ARM HOST`. Die Web-App verwendet ihre **eigenen** Kalibrier-, Alarm-, Ausgangs- und EEPROM-Sicherheitsregeln auch für beide DIY-Programmer. Bei neuen Registerfunktionen muss keine neue Firmware-Whitelist gepflegt werden.

**Wichtig:** Neue Funktionen sind nur aktiv, wenn die angeschlossene Bridge die neuen Capabilities tatsächlich meldet. Der Firmware-Build veröffentlicht nach erfolgreichem `main`-Build die **ESP32-C3 v0.12**- und **Pro-Micro v0.28**-Laborimages. Bis diese Dateien gebaut und installiert sind, haben bestehende Boards weiterhin ihre alten Einschränkungen. Factory-NVM bleibt gesperrt, User-NVM benötigt eine zeitlich begrenzte Schreibfreigabe nach echtem Sensor-Kaltstart. Die elektrische Funktionsparität ist **noch nicht hardwarevalidiert**.

[Architektur, Befehle und Testmatrix](docs/UNIVERSAL_BRIDGE.md) · [Firmware installieren](firmware-update.html)

## v0.7.118 – Alarme optional zwischen Ausgang und NVM, auch geführt und als Config

Nach **Ausgang konfigurieren** folgt in beiden Arbeitsansichten der optionale Schritt **Alarme & Fehler**. Ohne ausdrückliche Auswahl wird **keine Alarmänderung** ins NVM übernommen; bereits vorhandene Chipalarme bleiben beim Überspringen erhalten. Die Schaltfläche «Ohne Alarmänderung zum NVM» überspringt den Schritt. Mit «Alle Alarm- und Fehlerfunktionen deaktivieren» kann man die Funktionen dagegen ausdrücklich ausschalten; erst nach Vorschau, RAM-Test und NVM-Freigabe wird dies dauerhaft.

Bei einem normalen Abgleich werden bestätigte Alarmänderungen mit **DSP-/AFE-/AODO-Koeffizienten zu einem einzigen NVM-Abbild** samt CRC16 zusammengeführt. Nachträgliche Alarmänderungen an bestehenden Sensoren funktionieren weiterhin separat, ohne neue Druckmessung, über SSP3 oder generische USB-Bridge mit UID-, CRC-, RAM- und Backupsicherung.

**Config v2** besitzt jetzt die unabhängige optionale Gruppe «Alarme & Fehler». Sie speichert keine chipbezogenen Registerdaten. Standardinhalt ist `mode: skip`. Importierte Alarmvorlagen ändern den Chip **nicht** automatisch: nach Sensoridentifikation sind die Bedingungen erneut zu prüfen und im RAM zu verifizieren.

## v0.7.117 – Eigener Tab «Alarme & Fehler» mit Live-Regelprüfung

In der klassischen Navigation befindet sich jetzt ein unabhängiger Tab **Alarme & Fehler**, getrennt vom EEPROM-Rohdatenviewer. Die Alarm- und EOC-Diagnose sowie der vollständige Editor liegen dort zusammen. Von dort lassen sich EEPROM-Lesung und anschliessend der geschützte NVM-Schritt direkt aufrufen.

Ein **Live-Regelwerk** erklärt im selben Tab die aktiven Chipmodi, ausgewählte STATUS-Verknüpfungen und voneinander abhängige Funktionen. Echte Konflikte (DSP-Post-Scaling, überlappende Hystereseschwellen, EOC/One-Wire-/Temperatur-/SDA-Pinkollisionen, ungültige Werte) verhindern die Vorschau auch im Berechnungsmodul. Unwirksame oder riskante Einstellungen erzeugen Hinweise. One-Wire-Startbits und EOC-Pinrouting bleiben weiterhin unverändert.

Details und Hardwarevorbehalte: [Alarmkonfiguration](docs/ALARM_KONFIGURATION.md).

## v0.7.116 – Alarme und Fehler jetzt auch einstellen

Der **EEPROM Viewer** enthält unter der Alarm-/EOC-Diagnose einen Editor für Druckalarme (Grenzen, Hysterese), EOC-ODER-Signale, sechs Fehlerreaktionen und Ersatzwerte. Alle Änderungen werden zunächst als NVM-Diff berechnet, dann **nur im RAM** geschrieben und rückgelesen. Eine anschliessende dauerhafte Programmierung ist erst nach zusätzlicher Bestätigung und gesichertem Original-NVM möglich. **Original-SSP3 oder generische DIY-Bridge mit bestätigten Fähigkeiten** für diesen Schreibpfad; ältere DIY-Firmware bleibt nur lesend. Pinrouting und One-Wire-Startfenster werden nicht verändert.

**Anleitung:** [Alarme & Fehler konfigurieren](docs/ALARM_KONFIGURATION.md). Noch keine produktive Hardwarefreigabe: Der reale Alarm- und EOC-Kaltstarttest steht aus.

## v0.7.115 – Original-PSSC-Lesbarkeit, Alarmdiagnose und Druckeinheit

Die EEPROM-Konfigurationsübersicht zeigt alle **40 dokumentierten ADC-Filterprofile** als Filtertyp, Grenzfrequenz und Abtastrate, dazu Temperaturquelle, EOC-ODER-Verknüpfungen, Alarmschwellen beziehungsweise DSP-Post-Scaling, Fehleraktionen und Ersatzwerte in Klartext. Unbekannte Kombinationen werden nicht geraten.

Unter EEPROM Viewer gibt es eine separate **Alarm-/EOC-Diagnose**, die `STATUS_SYNC` auf Wunsch einmalig nur lesend abruft. Die bisherige geschützte NVM-Programmierung bleibt unverändert.

Beim erfolgreichen Abgleich werden Druckbereich und Einheit lokal mit der **Chip-UID und NVM-CRC** verknüpft und nach einem bestätigten EEPROM-Scan wiederhergestellt. Diese Metadaten liegen nicht auf dem Sensor und sind auf anderen Rechnern nicht automatisch verfügbar.

**Wichtig:** [18-Punkte-Vergleich zur originalen Elmos-GUI](docs/PSSC_FEATURE_PARITY.md). Viele weitere Herstellerfunktionen (Alarm-Editor, DMM-Overall, Class Calibration, DLL-Golden-Vectors, etc.) sind weiterhin offen und nicht als produktiv fertig zu betrachten.

## Labor-Update 17.11.2026 – Elmos-konforme DSP/AODO-NVM-Konsistenz

Die neu ergänzte Abschlussprüfung berechnet die Analogsollwerte aus den **tatsächlich geplanten NVM-Registern** und verhindert, dass ein korrekt abgeglichener DSP mit falscher alter Analogskalierung programmiert wird. Die analoge Vorgabe aus S0/S1 wird bei neuem Abgleich automatisch in die NVM-Änderungsliste aufgenommen, wenn der gewählte Ausgangsmodus analog ist. Bei temporärem One-Wire-Zugriff bleiben die PLC-/Bootregister geschützt; eine nicht speicherbare Analogänderung wird blockiert. Clipping ersetzt nicht die Ausgangsskalierung.

**Für den nächsten Labortest:** [Kaltstart- und DMM-Testprotokoll](docs/ELMOS_KALTSTART_TEST.md) · [Offline-Regressionstests](tests/elmos-calibration.test.cjs).

Wichtige Grenze: Dies ist **keine nachgewiesene 1:1-Portierung der proprietären Elmos-DLL**. Deren automatische Koeffizientenauswahl und Analogkorrektur mit gemessenen DAC-Spannungen sind noch nicht gegen Original-DLL-Testvektoren verglichen. Der reale Analogausgang muss nach einem echten Versorgungsaus/ein mit einem Voltmeter geprüft werden.

## Neu – TK0 mit 3 Punkten und TK0 + TKE mit 4 Punkten

Unter **Sensor neu abgleichen → Abgleich planen** stehen zwei neue Presets zur Verfügung:

| Abgleich | Druck bei 25 °C | Druck bei 75 °C | Korrektur |
| --- | --- | --- | --- |
| **TK0 · 3 Punkte** | 0 bar und 6 bar | 0 bar | Nullpunkt-Temperaturgang + lineare Druckspanne, **keine TKE-Korrektur** |
| **TK0 + TKE · 4 Punkte** | 0 bar und 6 bar | 0 bar und 6 bar | Nullpunkt- und Empfindlichkeits-Temperaturgang |

Die Temperaturen und der Druckbereich sind frei einstellbar. Bei 2 Druckpunkten und 2 Temperaturbedingungen lässt sich der Modus auch über «Temperaturmodell» wählen. Im klassischen Bereich «Koeffizienten berechnen» steht dieselbe Auswahl.

**Rechenmodell:** Die 3-Punkte-Variante verwendet nur S0, S1 und T1 (Basis, Druck, Temperatur), ohne den gemischten S1×T1-Koeffizienten. Die 4-Punkte-Variante verwendet auch diesen Koeffizienten. In beiden Fällen wird die numerische Unabhängigkeit geprüft. Ein vollständiges lineares Druck-/Temperaturmodell lässt sich weiterhin nicht mit nur drei Messpunkten berechnen.

Die Koeffizienten werden weiterhin **zuerst nur ins RAM geschrieben**, rückgelesen und in einer unabhängigen DSP-Prüfung kontrolliert. Beim TK0-Abgleich wird die temperaturabhängige Empfindlichkeit nicht neu kompensiert: Der fehlende Messpunkt am oberen Druck bei höherer Temperatur ist deshalb eine sinnvolle **zusätzliche, unabhängige Nachmessung**, besonders bei anspruchsvollen Toleranzen. Das Temperaturmodell wird in archivierten Fitdaten, Kalibrier-PDF und Config-v2-Profilen ausgewiesen. Ältere Profile bleiben kompatibel.

**Hardwarestatus:** Die Berechnung wurde mit synthetischen Messpunkten getestet. Ein vollständiger realer E703.11-Test samt Temperaturmessung, RAM-/NVM-Rücklesung und Kaltstart ist vor der Freigabe weiterhin notwendig.

## Funktionsumfang – historischer Stand v0.7.77

Die Software enthält die folgenden Bereiche; die verlinkten Anleitungen beschreiben die **aktuelle Bedienung**, während die nachfolgenden älteren Versionsabschnitte die Entwicklungshistorie dokumentieren:

| Bereich | Aktuelle Möglichkeiten | Anleitung |
| --- | --- | --- |
| **Verbindung / Live** | ELMOS SSP3 sowie ausschliesslich **ESP32-C3 SuperMini / Arduino Pro Micro** als DIY-Programmer; One-Wire (AODO), I²C, Live-ADC-/DSP-Sensorwerte, Sensor neu initialisieren, **250 ms adaptive Abfragepause** neben den bisherigen Intervallen | [Bedienungsanleitung](ANLEITUNG.md) |
| **Kalibrierung** | Geführter/klassischer Assistent, AFE-Optimierung, 2–10 Druckmesspunkte, optionale Temperaturpunkte, Berechnung, RAM-Prüfung und geschützte NVM-Abläufe | [Bedienungsanleitung](ANLEITUNG.md) |
| **Nachmessung** | Druck-/Temperatur-Prüfplan, Eingabe in % oder physikalischer Einheit, digitale Sensorwerte, Referenzdruck, Abweichung und Hysterese, **optionale Toleranzbewertung** | [Archiv und Nachmessung](ARCHIV_NACHMESSUNG.md) |
| **Test / Logging** | Intervall- oder Einzelaufnahme, Mittelwert/Median, Testdauer, Marker, externe Referenzangaben, vollständige JSON-/JSONL-Rohdaten | [Test / Logging](TEST_LOGGING.md) |
| **Archiv / Berichte** | Lokaler Archivordner, Suche und Vergleich, **ein übersichtlicher CSV-Export pro Protokoll**, **PDF für Nachmessung und Logging**, maximal **zwei komprimierte Fotos** inklusive PDF-Anhang | [Archiv und Nachmessung](ARCHIV_NACHMESSUNG.md) |
| **Ausgang / EEPROM** | Ausgangskonfiguration und Diagnose, Config-Vorlagen, EEPROM Viewer, abgesicherte Schreib- und Rückleseschritte | [Config & EEPROM Viewer](CONFIG_DATEIEN.md) |

**Wichtig:** «Im Code umgesetzt» bedeutet nicht «am realen Sensor vollständig validiert». Die Verbindungsstabilität bei 250 ms, längere Logging-Aufzeichnungen, Fotos im PDF sowie die komplette Druck-/Temperatur- und NVM-Hardwareprüfung sind weiterhin praktisch am Prüfstand zu bestätigen. Siehe [Testbericht](TESTBERICHT.md) und [Roadmap](ROADMAP.md).

## Neu in v0.7.74 – Optional schnellerer Live-Modus

Unter **Einstellungen → Live-Abfrageintervall** ist zusätzlich **«250 ms · Adaptiv (schneller)»** auswählbar. **250 ms adaptiv ist nun der Standard bei neuen Installationen.** Bisher bewusst gespeicherte Intervalle bleiben erhalten. Die früheren 400/650/1000/1500/2000-ms-Auswahlmöglichkeiten stehen weiterhin zur Verfügung. Die angegebene Zahl beschreibt die Pause **nach** dem vollständig abgeschlossenen ADC-/DSP-Lesezyklus; die tatsächliche Live-Aktualisierung kann durch USB, SSP3, Chipmodus und Sensor-Konversionszeit länger dauern.

Im adaptiven Modus erhöht die App bei langsamen Antwortzeiten die Pause vorübergehend auf 400 oder 650 ms und reduziert sie nach stabilen erfolgreichen Abfragen wieder. Bei Lesefehlern gelten weiterhin die vorhandene 2-Sekunden-Retry-Pause und die bisherigen Verbindungs-Schutzmechanismen. Es gibt **keine parallelen seriellen Sensorbefehle** und keine Änderungen an Registern oder NVM. Vor einem produktiven Einsatz bitte mit deinem Sensor und Adapter auf Stabilität prüfen.

## Neu in v0.7.9 – Messpunktansicht vereinfacht

Die zusätzliche grüne Tabelle **«Bereits aufgenommen»** wurde aus Schritt 5 entfernt, weil sie die linke Messpunktnavigation wiederholt und zu viel Platz benötigt. Nach einer erfolgreichen Aufnahme erscheint nur noch eine **kleine Bestätigung «✓ Messpunkt X aufgenommen»**; direkt darunter steht der **nächste Referenzpunkt**. Links bleiben die Status «Aufgenommen», «Jetzt messen» und «Noch offen» sichtbar. Wenn alle Punkte erfasst sind, erscheint eine einzige Abschlussanzeige. Die Originalmessdaten, ADC-Werte und Protokolle bleiben vollständig erhalten.

## Neu in v0.7.8 – Deutlicher Übergang zwischen Referenzmesspunkten

Im geführten Abgleich wird jeder tatsächlich erfasste Referenzmesspunkt links als abgeschlossen markiert. Eine kurze Bestätigung zeigt **«Messpunkt 1 aufgenommen»**. Erst danach wird der nächste offene Punkt in **Blau mit «Als Nächstes: Messpunkt 2 messen»** hervorgehoben.

Links in der Messpunktliste sind aufgenommene Punkte dauerhaft **grün und als «Aufgenommen» bezeichnet**, der aktive Punkt zeigt **«Jetzt messen»**. Du kannst bereits erfasste Punkte jederzeit auswählen und bei Bedarf nochmals aufnehmen. Nach allen Punkten erscheint eine eindeutige Abschlussmeldung.

Die Anzeige wechselt erst nach Bestätigung durch die bereits vorhandene Kalibrierlogik. Fehlerhafte Messungen werden niemals als erfolgreich markiert. Die UI wird nicht mehr bei jedem Live-Poll unnötig neu aufgebaut. Es gibt **keine Änderung an der eigentlichen Messung, Kalibrierung oder NVM-Programmierung**.

## Neu in v0.7.7 – Kontrastreiches helles und dunkles Design

Unter **⚙ Einstellungen → Darstellung / Farbmodus** kannst du zwischen **«Hell · hoher Kontrast»** und **«Dunkel · Darkmode»** wechseln. Die Auswahl gilt sofort für alle Teile der Web-App: geführter Assistent, klassische Ansicht, Kompaktmodus, Test/Logging, EEPROM Viewer, Archiv und Nachmessung. Die Einstellung bleibt lokal im Browser gespeichert und wird vor dem Anzeigen der Webseite geladen, damit beim Start im Darkmode kein heller Bildschirm aufblitzt.

Im hellen Design sind feine Linien und Nebenbeschriftungen dunkler und deutlicher sichtbar. Im Darkmode werden dunkle Panels, gut lesbare Eingabefelder, farblich unterscheidbare Meldungen sowie ein an die Darstellung angepasster ADC-Verlauf verwendet. Es gibt **keine Änderungen an der Sensor- oder NVM-Programmierung**. [Bedienungsanleitung](ANLEITUNG.md).

## Neu in v0.7.6 – Sechs Aufgabenkacheln und Hilfeseiten in neuen Tabs

Im geführten Einstieg stehen jetzt **sechs direkt anklickbare Kacheln** bereit: Sensor neu abgleichen, Nur Ausgang ändern, EEPROM/Diagnose, Test/Logging, **Nachmessung** und **Archiv**. Die sechs Aufgaben werden platzsparend in zwei Reihen angezeigt; auf schmalen Bildschirmen ordnen sie sich automatisch um.

**Archiv** öffnet direkt die lokale Archivsuche und benötigt zum Anzeigen vorhandener Dateien keinen angeschlossenen Sensor. **Nachmessung** öffnet direkt den Druck-/Temperaturprüfplan. Auch wenn der zusätzliche Button in der oberen Navigation über die Einstellungen standardmässig ausgeblendet ist, **bleibt die Kachel im geführten Einstieg sichtbar**. Bestehende Sicherheitsprüfungen für tatsächliche Sensormessungen und NVM-Schreibvorgänge bleiben erhalten. Nach Schliessen des Archivs kommst du zur geführten Auswahl zurück.

**Dokumentations- und Diagnose-Webseiten** werden aus der App heraus in einem **neuen Tab** geöffnet (je nach Browser auch in einem separaten Fenster). Dadurch bleibt die Haupt-Web-App mit ihrer USB-/Sensorverbindung offen. Der ZIP-Download bleibt ein Download und startet keinen unnötigen Tab.

## Neu in v0.7.5 – Offline-Anleitung und Nachmessung in den Einstellungen

Der bisherige Offline-Hinweis unter der oberen Navigation ist entfernt. Die **«Anleitung für Einsteiger»** zum lokalen Speichern der Webseite findest du unter **⚙ Einstellungen → Web-App offline verwenden**.

**Nachmessung einblenden** ist ein neuer Schalter in den App-Einstellungen. Er ist beim ersten Aufruf **ausgeschaltet**. Nur nach Aktivierung erscheint der obere Navigationsbutton «Nachmessung» für Druck- und Temperatur-Prüframpen. Die Auswahl bleibt lokal im Browser gespeichert und kann jederzeit geändert werden. Eine noch laufende Nachmessung muss vor dem Ausblenden zuerst beendet oder abgebrochen werden. Gespeicherte Nachmessungsprotokolle sind unabhängig davon weiterhin im Archiv sichtbar.

## Neu in v0.7.4 – DUT und Firmware richtig zuordnen

- **Test / Logging** besitzt jetzt das eigene, optionale Feld **«Produkt / DUT-Bezeichnung»**, unabhängig vom Testnamen. Es wird beim Teststart im JSON erfasst und im Archiv, in der Suche, beim Direktvergleich und in jeder exportierten CSV-Zeile angezeigt.
- **Archivplatz gespart:** kompakte obere Werkzeugleiste, zusammengezogene Statistik-Kacheln sowie Geräte- und Aufzeichnungsdaten in mehreren Spalten; VDD-Istspannungsfelder sind aufklappbar.
- **Firmware korrigiert:** Die bisherige Zahl `02.08.02.04` ist die über den SSP3-Befehl `.VERSION` gelesene **Adapter-Firmware**, keine E703.11-Sensorfirmware. Alte und neue JSON-Protokolle werden daher ausdrücklich als **«Adapter-Firmware»** angezeigt. Ein separater Eintrag **«E703.11 Chip-Version (Reg. 0x38)»** zeigt den echten ausgelesenen Sensorregisterwert, sofern vorhanden; das ist keine Sensor-Firmwareversion.
- Bestehende Logdateien bleiben unverändert und kompatibel.

## Neu in v0.7.3 – Logviewer und direkte Aufgabenwahl

- **Sofortstart:** Im geführten Einstieg öffnet ein Klick auf die gewünschte Kachel direkt die entsprechende Aufgabe. Ein zusätzlicher Klick auf «Weiter» ist nicht mehr nötig. Bestehende Sensor- und Archiv-Schutzprüfungen werden weiterhin durchgeführt.
- **Neuer Logviewer:** Im Archiv erscheinen eine kompakte Gesamtübersicht, nach Datum sortierte Messdateien mit UID, Board, Softwarestand, Dauer, Fehlern und Toleranzabweichungen.
- **Schnellkontrolle:** Ein Klick auf «Ergebnisse prüfen» zeigt Messpunkte, Rohsamples, Status, Gerätedaten, Mittelwert, Minimum, Maximum, Streuung, einen DSP_S-Signalverlauf und wichtige Fehlermeldungen/Notizen, sofern die entsprechenden Daten vorhanden sind.
- **Direktvergleich:** Zwei Dateien auswählen und parallel betrachten; Messwert-Unterschiede werden auf Basis der tatsächlich gespeicherten Rohwerte angezeigt, ebenso Änderungen der 64 NVM-Wörter. Abweichende Chip-UIDs werden ausdrücklich gekennzeichnet.
- Die bisherige Archiv-JSON-Struktur bleibt kompatibel; fremde Dateien werden weiterhin ignoriert, und die Speicherung erfolgt unverändert lokal. [Archiv-Anleitung](ARCHIV_NACHMESSUNG.md).

## Neu in v0.7.2 – Archiv, Nachmessung und Test / Logging klar getrennt

Die obere Navigation hat nun **«Archiv»** und **«Nachmessung»** als separate Buttons. Im Archiv werden Kalibrier-, Test- und Nachmessungsprotokolle durchsucht; der Prüfplan-Editor ist nur unter **«Nachmessung»** sichtbar.

In der **klassischen Ansicht** gibt es direkt **unter «EEPROM Viewer»** den eigenen Reiter **«Test / Logging»**. Dieselbe Messmaske funktioniert weiterhin im geführten Einstieg, ohne dass beim Wechsel doppelte Logger entstehen oder laufende Aufzeichnungen verloren gehen.

**Testdauer:** Zusätzlich zu frei wählbaren Abfrageintervallen kann die gewünschte Gesamtdauer in Sekunden, Minuten oder Stunden eingegeben werden. **0 = unbegrenzt** (manuelles Beenden). Nach Ablauf stoppt und speichert die Aufzeichnung automatisch; **Pausen halten die Restzeit an**. Die laufende Einzelmessung wird noch gespeichert, und Testdauer sowie Abschlussgrund erscheinen im Protokoll. [Logger-Anleitung](TEST_LOGGING.md).

## Neu in v0.7.1 – Freies Sensor-Test-Logging

Auf der ersten Seite des geführten Assistenten gibt es die vierte Auswahl **«Test / Logging»**. Hier lassen sich beliebige Versuche durchführen und archivieren, ohne eine neue Kalibrierung oder NVM-Programmierung.

- Freie **Messintervalle von 1 bis 3’600’000 ms**, **1–100 Einzelmessungen pro Messpunkt** sowie ein frei bestimmbarer Abstand dazwischen (0–60’000 ms).
- Pro Messpunkt frei wählbar: **keine Mittelung**, **arithmetischer Mittelwert** oder **Median**. Alle Einzelrohwerte bleiben vollständig erhalten.
- Pro Einzelmessung alle verfügbaren ADC-/DSP-Rohwerte, Statusregister, Zeitstempel und Lesefehler; ausserdem Versorgungsvorgaben, AFE, Hardware/Firmware, UID und Web-App-Version.
- Testname, Beschreibung, Kategorie und Operator. Während der Aufzeichnung: **Pause**, **Einzelaufnahme**, **Marker/Bemerkungen** und optionale manuelle Referenzwerte für Druck, Temperatur und VDD.
- Automatische lokale Speicherung als Archiv-`JSON` plus fortlaufende `JSONL`-Rohdaten in Teilen à maximal 100 Messpunkte; Export eines vollständigen `JSON` oder einer `CSV` mit einzelnen Rohsamples und Mittelwerten. Fremde Dateien im selben Archivordner bleiben unverändert.
- Der tatsächlich erreichte Zeitabstand und ausgelassene Sollintervalle werden protokolliert, weil Web Serial und der Sensor nicht zeitdeterministisch arbeiten.

**Wichtig:** Browser-/USB-Latenzen setzen die tatsächliche Höchstgeschwindigkeit. Die Software misst die reale VDD nicht ohne zusätzliche Hardware; der Istwert kann manuell mit Quelle erfasst werden. Das Feature ist softwaregetestet, aber noch nicht am echten SSP3-/ESP32-Prüfplatz als Gesamtablauf freigegeben. [Schritt-für-Schritt-Anleitung](TEST_LOGGING.md).

## Neu in v0.7.0 – Lokales Kalibrierarchiv und Nachmessung

Ab **v0.7.85** wird der **gemeinsame lokale Speicherordner für Kalibrierungen, Nachmessungen und Test/Logging direkt in «App-Einstellungen → Speicherort»** ausgewählt oder geändert. Der Ordner bleibt im Browser über IndexedDB vorgemerkt. Falls Chrome/Edge die Dateiberechtigung nach einem Neustart zurücksetzt, kann der Schreibzugriff dort erneut freigegeben werden. Während einer laufenden Aufzeichnung ist ein Wechsel gesperrt, damit zusammengehörige Protokolle nicht auf verschiedene Ordner verteilt werden. Der Browser gibt den absoluten Dateipfad nicht preis. Ab **v0.7.86** kann unter den Einstellungen zusätzlich ein **vollständiger Pfad als reine Anzeigebeschriftung** manuell eingetragen werden (z. B. `C:\\Projekte\\Messungen`). Die Beschriftung wird lokal gespeichert und bleibt beim Neuladen sichtbar, ist aber **nicht technisch überprüfbar** und verändert niemals den tatsächlichen freigegebenen Ordner. Beim Ordnerwechsel wird die Beschriftung bewusst zurückgesetzt. Der dekorative «Esc»-Hinweis im Einstellungsfenster wurde entfernt; die Escape-Taste funktioniert weiter.

Der neue Bereich **«Archiv & Nachmessung»** (oben in der Web-App) liest und speichert `elmos-e70311-record`-JSON-Dateien direkt in einem vom Benutzer freigegebenen Ordner. Fremde Dateien werden ignoriert. Es gibt keine Cloudspeicherung. Chrome kann eine erneute Berechtigung verlangen; empfohlen ist HTTPS oder `localhost`.

- Vor dem geführten Abgleich wird ein Prüfprotokoll angelegt und die Ausgangskonfiguration von RAM und den 64 NVM-Wörtern ausgelesen. Auch die klassische Ansicht kann einen Abgleich explizit protokollieren.
- Aufgezeichnet werden Chip-UID und USER-ID, **Web-App-Version und Board/Firmware (SSP3 oder ESP32-Bridge)**, alle aufgenommenen Rohsamples, Referenzen, PGA/Offset, Brückenspannung, DSP-Koeffizienten, Wiederholungen, Verifikationsfehler sowie ursprüngliches und programmiertes NVM.
- VDD-Istwerte werden nur als gemessen gekennzeichnet, wenn sie ausdrücklich als manuelle Messung samt Quelle eingetragen wurden. VDD-Sollwert, aus Registern abgeleitete SVDD und S0/S1-Ausgangssollwerte bleiben davon getrennt.
- Ein neuer Prüfplan-Editor unterstützt frei definierbare Druck- und Temperaturrampen, Umkehrpunkte, mehrere Zyklen und Hysteresepaare. Die Messung wird manuell bei stabilisiertem Prüfpunkt ausgelöst. Vorherige Fehlversuche werden nicht überschrieben.
- Suche und Filter über alle Datensätze im gewählten Ordner, chronologischer Messverlauf, JSON-Export und NVM-Vergleich zweier Protokolle.
- Temperatur-Abweichungen in °C werden nur bei ausdrücklich bestätigter DSP_T-Skalierung als bewertbar behandelt. Eine tatsächliche DUT-VDD- oder externe Temperaturmessung über zusätzliche Geräte ist derzeit **nicht** automatisch implementiert.

**Sicherheitsstatus:** Die neue Archivierung ersetzt keine vollständige Hardwareprüfung. Die bisherige geschützte NVM-Programmierlogik bleibt bestehen; ohne beschreibbares Archiv wird ein neuer NVM-Schreibvorgang gesperrt. Die Software-Regressionstests sind unter `tests/archive.test.cjs` ergänzt. Siehe [Schritt-für-Schritt-Anleitung](ARCHIV_NACHMESSUNG.md).

## PLC-Adresse 0x6C / 0x7C automatisch erkennen (ab v0.6.40; Diagnose v0.6.41)

Beim Verbinden und unter **Sensor neu initialisieren** prüft die Web-App beim echten SSP3/1-Wire zuerst ohne Power-Cycle, ob der Sensor auf **0x6C** oder **0x7C** antwortet. Für die eingereichte Original-PSSC-XML ergibt sich aus `CFG_SPI_I2C=0x7C05` und `CFG_PADS1=0x099F` die Adresse **0x7C**, jedoch nur dann, wenn diese Konfiguration im betreffenden Chip wirklich aktiv ist. CRC8, AFE1, ADC_S und die konfigurierten Adressbits werden verifiziert. Anschliessend wird dieselbe Adresse für Live-Reads, RAM-Änderungen und protokollierte Freigabesequenzen verwendet. Schlägt der direkte Zugriff fehl, greift weiterhin der begrenzte SSP3-Startablauf. **Keine automatische NVM-Programmierung.**

Falls beide Adressen weiterhin keine gültige Antwort liefern, ist ab v0.6.41 oben im Sensor-Warnbanner **«Diagnose exportieren»** direkt verfügbar. Die JSON-Datei erlaubt den Vergleich der gesendeten Befehle und Rückmeldungen. Der frühere Web-Log gehört zu einer anderen Chip-ID als die eingereichte PSSC-XML, deshalb bleibt die tatsächliche Hardware-Adresse unbestätigt. 

Die erkannte Adresse steht bei aktivierten Experteneinstellungen unter **USB & Chip** sowie im SSP3-JSON-Diagnoseexport. Bestehende Tests am echten SSP3 sind weiterhin erforderlich.

## USB-Port-Fehler und Protokoll-Sitzungen trennen (v0.6.39)

Im Testprotokoll des Anwenders vom 12.11.2026 ist ein früherer, erfolgreicher Chipstart um 15:54 UTC enthalten, während nach dem fehlgeschlagenen SSP3-Handshake um 16:03 UTC `chipDetected=false` und `firmware=""` gemeldet werden. Grund: Bei der neuen USB-Verbindung wurde der gespeicherte `startupTrials`-Verlauf bisher nicht zurückgesetzt. Ab v0.6.39 beginnen `startupTrials`, Chiplayout-/Lese-Diagnosen und Sitzungszeit bei jedem neuen Öffnen des USB-Ports neu. Im JSON stehen `sessionStartedAt`, `sessionIndex`, `adapterNoReply` und `readerAlive`.

Wenn der **SSP3 selbst auf `.VERSION` nicht antwortet**, zeigt die App nun **«SSP3 antwortet nicht»** statt nur **«Sensor nicht verbunden»**. Die Aktion **«SSP3-Port neu öffnen»** schliesst auf ausdrücklichen Klick den bereits berechtigten WebSerial-Port und öffnet ihn neu, ohne F5 oder neue Browser-Permission. Dabei wird der reguläre kontrollierte SSP3-/Sensorstart durchgeführt. Ein spontanes Ende des USB-Reader-Loops wird ebenfalls als Adapterunterbruch angezeigt. Die Unterscheidung ist für die Fehlersuche wichtig: Ein USB-Handshake-Timeout beweist nicht, dass der Sensor falsch konfiguriert ist.

Die hochgeladene Datei `ConfigFile_Save.xml` ist ein **originales PSSC-Sensor-Konfigurationsarchiv** und enthält Kalibrier-/NVM-Daten für die Chip-ID `0x200109F7DB`. Im Web-Log wurde zuvor `0020011DBBE7` erkannt. Die IDs sind verschieden. **Die Datei ist nicht mit einer chipunabhängigen Web-Config-Datei gleichzusetzen und darf nicht ungeprüft als NVM-Abbild eines anderen Sensors programmiert werden.** Ob und welche EEPROM-Daten tatsächlich auf den getesteten Chip geschrieben wurden, geht aus dem Web-Log nicht hervor.

## SSP3 PSSC-Bibliothek: PLC-Geschwindigkeiten für bekannten Adapter (v0.6.38)

Beim Prüfen der vom Anwender bereitgestellten Original-Bibliothek `ssp3_lib.dll` zeigte sich, dass die PSSC über `ssp3_plc_set_bit_rate` die dokumentierte `PLC_CFG 1 %04X`-Schnittstelle verwendet. Die darin implementierte neuere Delay-Umrechnung ergibt für die bekannte Firmware `02.08.02.04` die Presets **100 kHz → Delay 0x0007** und **50 kHz → Delay 0x000E**. Diese Werte entsprechen PSSC-Optionen aus der Evaluation-Kit-Einführung (100/50/7/6 kHz).

Die Web-App verwendet ab v0.6.38 beim **ersten** geregelten Startversuch `PLC_CFG 1 0007` und ein gemeinsames USB-Paket `PWR_ON …\rPLC T\r`. Scheitert die Chiperkennung, testet sie bei quittierter VSUPPLY genau **einmal** mit `PLC_CFG 1 000E` und dem bisherigen Zweipaketverfahren. Ein Fehler oder fehlende Quittung bei PLC_CFG wird protokolliert; der bisherige SSP3-Takt bleibt dann unangetastet. Auf anderen oder unbekannten Firmwareversionen wird `PLC_CFG` **nicht** verändert.

Die langsameren PSSC-Modi 7/6 kHz werden bewusst nicht automatisch ausprobiert, weil die Freigabesequenz bei einem möglichen **4-ms-Startfenster** zu lang sein kann. Auch die in der Bibliothek sichtbaren historischen, speziellen Cookie-Telegramme werden ohne experimentell bestätigten Protokollvergleich **nicht** automatisch übertragen; die dokumentierte AN0204-Methode `PLC P/T` bleibt erhalten. `PLC_CFG` verändert **nur den Host-Signaltakt**, keine Chipregister oder NVM-Daten.

Die beiden Versuche sind unter `startupTrials` im JSON enthalten, jeweils mit `plcTestSpeedKhz`, `plcTestDelay`, `plcSpeedApplied`, `plcSpeedError`, `usbWriteMode` sowie den vollständigen bisherigen Antworten. `PWR_ON 0C80 00C8 0` ist weiterhin ein Spannungsschwellwert von 3,2 V mit 200-µs-Wartezeit und **keine VDD-Programmierung**. Für den Hardwareversuch auch die FTDI-Latenz (1 ms) und USB-Transfergrössen (512) prüfen. Änderungen an den Windows-Treibereinstellungen erfordern ausreichende Berechtigungen und erneutes Verbinden.

**Noch nicht mit Jürgs SSP3 verifiziert.** Kein NVM-Schreiben, aber geregelte Labor-Versorgungsschaltvorgänge und temporäre RAM-/AODO-Einflüsse sind möglich. Test nur am vorgesehenen isolierten Prüfaufbau.

## Testbereit für Jürg – Startfenster und FTDI-Latenz (v0.6.37)

Der erste automatische SSP3-Start sendet `PWR_ON 0C80 00C8 0\rPLC T\r` in **einem USB-Schreibvorgang**. Damit entfällt die potenzielle Latenz zwischen zwei USB-Paketen, die bei einem 4-ms-One-Wire-Startfenster problematisch ist. Falls die Chipantwort dennoch ungültig bleibt und die SSP3-Versorgung als eingeschaltet quittiert wurde, führt die App **maximal einen zweiten geregelten Power-Cycle** mit dem bisherigen, getrennten USB-Verfahren durch. Danach erfolgt die vorhandene CRC8- und Mehrregisterdiagnose. Beide Versuche sind im JSON-Export unter `startupTrials` enthalten.

VDD (Sensorversorgung), SVDD (interne Brückenspannung) und der 3,2-V-Schwellwert des SSP3-Befehls `PWR_ON 0C80 00C8 0` sind drei verschiedene Grössen. Der SSP3-Befehl stellt nicht VDD auf 3,2 V ein. `PLC_CFG` bleibt absichtlich unverändert: Die Elmos-Anleitung dokumentiert Clock-Zyklen, aber für die verwendete Firmware ist kein belastbarer Taktwert vorhanden, der eine sichere automatische Umrechnung in 100/50/7/6 kHz erlaubt.

Für den **einzigen nächsten Test** am PC von Jürg: gegebenenfalls im Windows-Geräte-Manager bei den Eigenschaften des FTDI-USB-Serial-Ports den Latency Timer auf **1 ms** und die USB-Transfergrössen auf **512** einstellen (nach Elmos Eval-Kit-Anleitung; das Dokument enthält eine vermutlich falsche Zeiteinheit). Dann die Web-App v0.6.37 neu öffnen und den SSP3 verbinden. Die App führt die beiden Varianten automatisch aus. Anschliessend genau einen JSON-Export über **Web-App-SSP3-Protokoll exportieren** erstellen und übermitteln. FTDI-Einstellungen nur mit ausreichenden Berechtigungen/IT-Freigabe ändern; Port danach erneut öffnen.

Keine automatische NVM-Programmierung. Beide Versuche schalten die SSP3-Versorgung eines isolierten Laborprüflings; ein angeschlossener Analogausgang kann während der One-Wire-Freigabe überlagert werden. Der neue Ablauf wurde noch nicht mit Jürgs Hardware verifiziert.

## Brückenspannung SVDD im AFE einstellen (v0.6.36)

Im AFE-Reiter steht nun **Brückenspannung SVDD** als Auswahl mit 2,4 V (Code 0, Standard), 1,6 V (Code 1) und 2,0 V (Code 2). Die Auswahl liest den Istwert aus **CFG_AFE0 (0x1A), Bits 1:0**; Code 3 bleibt gesperrt. Die Versorgung **VDD** des Chips ist davon verschieden: Für SVDD 2,4 V benötigt VDD mindestens 3,0 V, für 1,6/2,0 V mindestens 2,7 V (siehe E703.11 25DS0170E.04, Kapitel 6.2.1.2, Tabelle 4.4-1 und CFG_AFE0).

Erst **«Brückenspannung ins RAM übernehmen»** schreibt den gewünschten Code. Vorher erfolgt eine frische CFG_AFE0-Lesung, die Schreiboperation verändert ausschliesslich Bits 1:0 und bewahrt **br_gain und sämtliche übrigen Bits**. Die Rücklesung wird mit dem Sollregister verglichen, Boot-/Kommunikationsregister bleiben überwacht; Messpunkte werden nach Änderung verworfen. Keine automatische NVM-Programmierung. Der Wert wird im Demo-Modus simuliert und optional in neuen Config-v2-Dateien gespeichert. Alte Config-Dateien ohne `bridgeSupply` lassen den Istwert unverändert.

Wichtig: **Die Änderung hilft nicht beim Initialisieren eines Chips, der überhaupt nicht erkannt wird**, denn zum Schreiben von CFG_AFE0 ist bereits ein bestätigter Registerzugriff nötig. Ein unpassendes SVDD kann Messsignal und Brückendiagnose beeinflussen, aber die bisherigen Jürg-Logs beweisen keine solche Ursache. Die bestehende SSP3-Initialisierung und die dortigen PWR_ON-Schwellen bleiben unverändert. Die Kombination aus Brückenspannung und br_gain muss zum zulässigen Brückenstrom passen. Hardwaretest ausstehend.

## Weitere Diagnose nach Jürgs zweitem SSP3-Protokoll (v0.6.35)

Im zweiten Protokoll wird die Magic Cookie jetzt korrekt ausgelöst und beide Telegramme werden vom SSP3 quittiert. Trotzdem liefert CFG_AFE1 vor **und** nach dem Fallback die Daten `00 00 35` (Registerwert `0x0000`). Die CRC8 `0x35` stimmt für das Antwortformat [Registeradresse 0x1C, CRC4-Header 0x0C, Slave-Präambel 0x02, Daten 00 00] überein. Der Web-App-CRC8-Algorithmus wurde mit dem E703.11-Datenblattbeispiel (Adresse 0x6A, Daten 0x1234, CRC8 0x65) verifiziert.

Die Web-App prüft CRC8 ab v0.6.35 selbst. **Eine gültige CRC bestätigt nur das Datenformat und die Integrität des Frames, nicht die Plausibilität des Sensors oder den Erfolg der Magic Cookie.**

Wenn die Initialisierung nach dem vorhandenen PLC P/T-Start und dem RAM-Fallback weiterhin scheitert, werden **erst danach** fünf verschiedene Register `CFG_EN`, `CFG_PADS0`, `CFG_PADS1`, `CFG_AFE1` und `ADC_S` nur lesend geprüft. Proben, Rohantworten und CRC-Ergebnisse werden im SSP3-JSON-Protokoll unter `powerCycle.failureProbes` sowie `chipDiag.probes` gespeichert. Es werden keine zusätzlichen Start-/RAM-/NVM-Schreibbefehle ausgeführt und das kurze One-Wire-Startfenster wird nicht durch die Diagnose verzögert.

Offene Punkte: Unterschied der PLC_CFG-/Startsequenz der Original-PSSC-Software, tatsächliches One-Wire-Startfenster (4/10/200 ms), reales VSUPPLY-Verhalten am AODO-Prüfplatz. In AN 0204 ist `PWR_ON 0C80 00C8 0` ein **3.2-V-Spannungsschwellwert plus 200-µs-Verzögerung**, keine Einstellung einer Ausgangsspannung auf 3.2 V.

## SSP3-Protokoll von Jürg: 0x0000-Fallback (v0.6.34)

Das am 12.11.2026 exportierte Web-App-Protokoll zeigt, dass die SSP3-Kommandos PWR_OFF, PLC P, PWR_ON und PLC T quittiert wurden. Die erste Registerabfrage von CFG_AFE1 (0x1C) lieferte jedoch die formal parsebare Antwort `00 00 35` und damit `0x0000`. Der bisherige automatische Magic-Cookie-Fallback behandelte ausschliesslich `PLC nothing received`; er wurde in diesem Fall **nicht aufgerufen**.

v0.6.34 behandelt **ausschliesslich** einen tatsächlich gelesenen AFE-Nullwert (`AFE_ZERO_READBACK` mit passendem PLC-Antwortdatensatz) zusätzlich zum expliziten `PLC nothing received` als einmaligen Auslöser für den bereits vorhandenen, dokumentierten Magic-Cookie-RAM-Fallback. Alle anderen unplausiblen AFE-Werte, Parsing- und Kommunikationsfehler bleiben gesperrt. Nach dem Fallback muss die Chiperkennung den AFE-Wert und ADC_S erneut erfolgreich lesen. Eine blosse SSP3-Befehlsquittung genügt nicht.

**Noch nicht auf Jürgs Prüfplatz verifiziert.** Im E703.11-Datenblatt ist für die PLC-Freigabe ein konfigurierbares 4/10/200-ms-Startfenster dokumentiert. Falls die Cookie-Sequenz nach der ersten fehlgeschlagenen Leseabfrage zu spät eintrifft, kann der Fehler trotz Anpassung bestehen bleiben. Keine automatische NVM-Programmierung; RAM-/Ausgangsänderungen während der One-Wire-Freigabe sind möglich. Die Startspannung ist derzeit `PWR_ON 0C80` (3.2 V); bei weiteren Fehlern mit der originalen PSSC-Einstellung abgleichen. Für die weitere Diagnose nach einem erneuten Versuch das SSP3-Web-Log aus dem Expertenmodus exportieren.

## Rücknahme der Temperaturanzeige (v0.6.33)

Die zusätzliche Temperaturanzeige in °C aus v0.6.32 wurde auf Wunsch zurückgenommen. Oben werden wieder nur **ADC_S, ADC_T, DSP_S und Sensorwert** angezeigt. DSP_T wird nicht mehr im Live-Zyklus abgefragt. Die Sensor-Neuinitialisierung ohne Seitenneuladen aus v0.6.31 bleibt erhalten.

Wenn SSP3 zwar über USB erreichbar ist, aber vom E703.11 nur eine nicht plausible Antwort wie CFG_AFE1=0x0000 zurückkommt, zeigt die App einen verständlichen Hinweis zur Prüfung von Sensor, Versorgung und 1-Wire-Verbindung. Die vollständige technische Fehlermeldung bleibt im TX/RX-Protokoll. Dies ersetzt keinen Hardwaretest und bestätigt nicht die eigentliche Ursache.

## Sensor getrennt / erneut anschliessen (v0.6.31)

Wenn während der Live-Messung zweimal hintereinander keine gültige ADC_S-Antwort vom E703.11 ankommt, stoppt die App die Live-Abfrage. Im Kopf erscheint «Sensor nicht verbunden» und darunter der Knopf **«Sensor neu initialisieren»**. Der USB-Port des SSP3 bleibt offen; ein F5-Neuladen ist nicht nötig. Einzelne kurzzeitige Lesefehler lösen noch keinen Sensorwechsel aus.

Nach dem Wiederanschliessen den Knopf verwenden. Für SSP3 + 1-Wire wird der bereits vorhandene, kontrollierte VSUPPLY/PLC-Start einschliesslich des geprüften RAM-Magic-Cookie-Fallbacks wiederholt. Das kann den analogen Ausgang während des Tests beeinflussen, programmiert aber **kein NVM/EEPROM**. Für andere Adapter/Schnittstellen wird die jeweilige Schnittstelle neu konfiguriert und der Chip erneut erkannt.

**Sicherheitsregel:** Bei Kommunikationsverlust werden aktuelle Messwerte, RAM-/NVM-Schreibfreigaben und erfasste Kalibrierpunkte in der aktuellen Sitzung zurückgesetzt. Vor erneuter Programmierung ist eine neue Prüfung erforderlich. Technische Details bleiben im USB-Protokoll. Die Wiederinitialisierung ist noch nicht mit einem realen Sensorwechsel als vollständiger Hardwaretest bestätigt.

## Projektziel

- **Einfacher Einstieg:** Die App führt durch den gesamten Ablauf und sperrt Schritte, deren Voraussetzungen fehlen.
- **Direktes Feedback:** Wichtige Sensorwerte sind oben in allen Schritten sichtbar; AFE-Änderungen zeigen ihre Wirkung unmittelbar.
- **Erweiterbar:** Zusätzliche Kalibrier- und Prüfpunkte, DSP-Ausgangsspanne und Expertenparameter für anspruchsvollere Abgleiche.
- **Schutz der Werksdaten:** Factory-Kalibrierung bleibt lesbar, aber nicht frei editierbar. Permanente Änderungen werden vor dem Schreiben kontrolliert.

## Funktionen

| Bereich | Aktueller Stand |
| --- | --- |
| Kompaktmodus / One-Pager | **Opt-in unter Einstellungen:** Verbindung, AFE-RAM-Stufen, Config-Vorlagen, Messpunkte, Berechnung, DSP-Prüfung, Ausgang und geschützte NVM-Programmierung auf einer Bildschirmfläche. Originale UI-Steuerelemente und dieselben Sicherheitsprüfungen; Zusatz-Messpunkte per Punktauswahl, Detailinformationen eingeklappt. Die normale siebenstufige Ansicht bleibt bei deaktiviertem Modus unverändert | 
| **Geführter Assistent** | Neue Oberfläche nach SSP3-Verbindung: Aufgabe, Druck-/Temperaturmatrix, Config-Vorlage, AFE, Messpunkte, DSP-Fit/RAM, unabhängige Verifikation, Ausgang und geschützte NVM-Programmierung. Originalfunktionen und klassische Ansicht bleiben erhalten |
| **USB-Bridge (experimentell)** | **ESP32-C3 SuperMini (v0.12 Labor) und Arduino Pro Micro (v0.28 Labor; 8/16 MHz)**: One-Wire-/I²C-DIY-Firmware mit Kennung, Registerzugriff und vorhandenen RAM-/NVM-Schutzbedingungen. Hardware-End-to-End-Freigabe noch offen |
| Verbindung | Browserbasiert über **Chrome / Web Serial**, FTDI / SSP3, standardmässig **1-Wire (AODO)**; I²C/SPI-Optionen |
| Live-Werte | Obere Statusleiste mit **ADC_S**, **ADC_T**, **DSP_S** und umgerechnetem Sensorwert; Live-Status und letzter Messzeitpunkt in allen sieben Schritten |
| AFE-Abgleich | Diskrete **− / +** Tasten in der Reihenfolge **PGA1 → Offset → PGA2**. Jeder Klick schreibt die neue Einstellung direkt ins **RAM** und liest sie zurück. Kein NVM-Schreiben |
| Messpunkte | **2–10 Kalibrierpunkte** (Standard 2), eigene Namen, Referenzen und Temperaturen; **1–100 Samples** pro Punkt (Standard 12), Median und Streuungsprüfung |
| Koeffizienten | Berechnung im Browser, einstellbare Polynomordnungen und symmetrischer DSP-Zielbereich **±1’000 bis ±32’000 Digits** |
| RAM & DSP | Berechnete Koeffizienten ins RAM schreiben, rücklesen und DSP_S gegen Referenz/Toleranz prüfen; **1–10 Prüfpunkte** (Standard 1) |
| NVM | Vor dem permanenten Schreiben vollständige **64-Wort-Lesung**, CRC-/Schutzprüfung und Änderungsliste; optionales Backup; 48-Bit-Chip-UID wird automatisch eingetragen und beim Schreiben geprüft |
| Ausgangskonfiguration | Eigener **Schritt 6**, PSSC-orientiert mit Digital Interface, AODO pin, Scaling, Limiting, Error Signaling und Error Values. **«One Wire only»** als bedingt wählbarer Betriebszustand mit Prüfung des Original-NVM. Nicht validierte Registeroptionen bleiben nur lesbar |
| 1-Wire-Startschutz | Vor NVM-Schreiben Prüfung von AODO-Modus 1–5, PLC-Startup, Downstream/Upstream und persistentem Registerzugriff. **One Wire only benötigt bereits plc_en=1 im Original-NVM**; der Assistent ändert keine Bootregister. Kaltstarttest weiter nötig |
| Expertenmodus | Über **⚙ Einstellungen → Expertenparameter freischalten** aktivieren. Zusätzliche, selten genutzte Einstellungen werden **direkt im passenden Reiter** eingeblendet (AFE, Ausgang, EEPROM Viewer); kein separates Fenster |
| EEPROM Viewer | **Eigenständiger Navigationstab** mit 64 NVM-/EEPROM-Wörtern, Funktionsspalte, Freitextsuche nach Registerinhalt und Bedeutung sowie aufklappbarer Registerreferenz (EEPROM-Wort-/Byteadresse, RAM-Register, Rohwert und Q3.12/Q0.15-Wert). Im Expertenmodus: bekannte Bitfelder und Formeln. Nur lesend; Backup-Export chipbezogen |
| Config-Vorlagen | **JSON speichern/laden:** AFE-Gains und Offset, DSP- und Messvorgaben, Ausgang und S0/S1. Keine Seriennummern, Werksregister, EEPROM-Abbilder oder sensorspezifischen Koeffizienten. Bei enthaltenem AFE nach dem ausdrücklichen Importklick direkt ins RAM mit Rücklesung; kein EEPROM-Schreiben |\n| Diagnose | Register-/Chipanzeige, technisches Log und Dokumentation |

Antwortet das SSP3, aber der E703.11 nach der 1-Wire-Initialisierung nicht, bleibt der USB-Port jetzt **offen**. In **USB & Chip → One-Wire-Startfenster testen** startet eine maximal 12 Sekunden dauernde, abbrechbare Folge von ausschliesslich lesenden PLC-Abfragen (CFG_AFE1). Währenddessen muss nur die **Sensorversorgung VDD** physisch neu eingeschaltet werden. Ein USB-Neuaufbau des SSP3 ist kein Sensor-Power-Cycle. Bei einem 4-ms-Startfenster kann die Browserlösung ohne bestätigte hardwareseitige, synchronisierte VDD-Schaltung keinen garantierten Zugriff erreichen. Der Leseversuch ändert weder RAM noch NVM.
 
**Nur lesende CFG_AFE1-Verbindungsdiagnose:** Bei einer gezielt gestarteten Diagnose nach fehlgeschlagenem Chiptest zeigt die App automatisch **3× CFG_AFE1**, zusätzlich **CFG_AFE0/CFG_AFE2/ADC_S**, den tatsächlichen 16-Bit-Wert, **Bit 11**, PGA-/Offset-Rohcodes und die **empfangenen drei 1-Wire-Bytes inklusive CRC8-Byte**. Die Antwortdaten können unter «USB & Chip → Chipdiagnose» erneut gelesen und als **JSON** gespeichert werden. Alle Registerzugriffe dieser Diagnose sind **nur lesend**; eine fehlende Pflichtbit-1 wird **nicht** automatisch korrigiert und erteilt **keine** RAM-/NVM-Schreibfreigabe. Der CRC8-Inhalt wird vorerst nur protokolliert: Die exakte SSP3-Antwortbasis muss anhand eines bekannten Elmos-Traces bestätigt werden, bevor die Web-App «CRC gültig» melden darf.

**Kompaktmodus:** Über ⚙ Einstellungen → «Kompaktmodus · One-Pager» einschalten. Rechts oben «Normalansicht» schaltet zurück; die Auswahl wird im Browser gespeichert. Auf ausreichend grossen Desktop-Bildschirmen werden alle Hauptschritte ohne Seitenwechsel nebeneinander gezeigt. Bei kleineren Auflösungen oder vielen Details können einzelne Karten intern scrollen. Sämtliche Eingaben, Kalibrier- und NVM-Schutzabläufe bleiben unverändert; nicht benötigte Langtexte sind gekürzt oder aufklappbar. Für selten verwendete Experten- und Diagnosefunktionen steht weiterhin die vollständige Normalansicht zur Verfügung.

Für Entwickler gibt es **64 Software-Regressionstests** (Stand v0.6.30) mit Node.js: `node --test tests/safety.test.cjs`. Geprüft werden Boot-/Kommunikationsschutz, One Wire only, S0/S1-Skalierung, die sieben Kalibrierschritte, der separate EEPROM-Reiter, das Einblenden der Expertenparameter und der sichere Config-Import/-Export. Die Tests ersetzen keine Browser- und Hardwareprüfung.

Die Browser-App verwendet eine **eigene JavaScript-Koeffizientenberechnung**, nicht die originale Elmos-Kalibrier-DLL. Eine Übereinstimmung mit der Herstellersoftware muss auf der Zielhardware verifiziert werden.

## Geführter Kalibrierablauf

1. **Verbinden:** SSP3 auswählen, Chip erkennen und Live-Werte kontrollieren.
2. **AFE optimieren:** PGA1, Offset, PGA2 mit **− / +** einstellen. Jede Änderung wird sofort im Chip-RAM übernommen und mit ADC_S kontrolliert.
3. **Messpunkte aufnehmen:** Anzahl (2–10), Samples (1–100), Referenzbereich, Einheit und Namen festlegen; alle gewählten Punkte erfassen.
4. **Berechnen & RAM:** Koeffizienten sowie DSP-Endwert wählen, berechnen und ins RAM übertragen.
5. **DSP prüfen:** Kalibrierten Ausgang live ansehen und gewählte Prüfpunkte mit Toleranz kontrollieren. **Ein einzelner Prüfpunkt bestätigt nicht die gesamte Kennlinie.**
6. **Ausgang konfigurieren:** AODO-Ausgang wählen (inklusive **«One Wire only»**, wenn permanentes 1-Wire bereits im Chip-NVM vorliegt). Bei Analog Ratiometric PSSC-ähnliche S0/S1-Zielspannungen einstellen; für eine neue Kalibrierung wird der tatsächliche **DSP-Endwert (z. B. ±25’000)** automatisch aus «Berechnen & RAM» übernommen und Gain/Offset passend berechnet. Der separate ADC_S-Arbeitsbereich ±25’000 beeinflusst das Ausgangs-Scaling nicht. Erweiterten Gain/Offset nur bei Bedarf manuell bearbeiten. Für bestehende Sensoren ist das separate Auslesen des Original-NVM direkt hier möglich. Das NVM-Schreiben bleibt bis zur 1-Wire-Verbindung gesperrt.
7. **NVM speichern:** **«NVM lesen & Änderungen prüfen»** erstellt den Änderungsplan. Die **12-stellige Chip-UID wird automatisch ausgefüllt**, ist editierbar und muss vor dem Schreiben mit dem Chip übereinstimmen. Der finale Knopf startet nach den Schutzprüfungen die dauerhafte Programmierung. Das alte NVM wird auf Wunsch unmittelbar davor automatisch gesichert und als JSON exportiert.

**Reihenfolge:** Messwerte → Berechnung → RAM → DSP-Prüfung → **erst dann NVM**. Für die reine AFE-Optimierung sind keine permanenten Schreibvorgänge erforderlich.

## Config-Vorlagen und EEPROM Viewer

**Config laden und speichern** unter **USB & Chip → Config-Vorlagen**: Beim **Speichern werden immer alle fünf Gruppen** (AFE, Referenz, Messung, DSP und Ausgang) in der JSON-Datei gesichert. Der Downloadname enthält automatisch erkennbare Merkmale wie **`2P_Druck_3T_Temp_0-10bar_0p5-4p5V`** und den selbst gewählten Profilnamen. **Erst beim Import** wählt man aus, welche der enthaltenen Gruppen übernommen werden. Wird AFE angehakt, werden PGA1, Offset und PGA2 nach dem ausdrücklich bestätigten Import direkt ins Sensor-RAM geschrieben und rückgelesen. Ohne AFE erfolgt kein AFE-RAM-Schreiben. **Keine** Chip-ID, Factory-Daten, NVM-Wörter oder sensorspezifische Polynomkoeffizienten werden kopiert; eine Config programmiert nie automatisch das EEPROM.

**[Beispiel-Config für 0–10 bar](examples/Beispiel_0-10bar.json)** · **[Details zu Format, Import und Sicherheit](CONFIG_DATEIEN.md)**

Der **EEPROM Viewer** ist ein eigener, jederzeit erreichbarer Navigationstab **zusätzlich zu den sieben Kalibrierschritten**. Die 64 NVM-Wörter werden über den bestehenden CRC-geprüften Leseweg angezeigt; eine Tabelle enthält die PSSC-ähnlichen Spalten Adresse (Wortindex), Bitfield, Data Hex, Data und Schutzstatus. Suche und vollständiger chipgebundener EEPROM-Backup-Export sind möglich. Die Tabelle enthält **keinen Editor und keinen direkten EEPROM-Schreibbefehl**.

## Einstellungen und Expertenfunktionen

Das **Zahnrad oben rechts** öffnet die App-Einstellungen. Mit «Expertenparameter freischalten» werden selten gebrauchte Felder **direkt dort eingeblendet, wo sie hingehören**. Es gibt **kein Experten-Popup**:

- **AFE optimieren:** zusätzliche Anzeigeeinstellungen für bereits kalibrierte Sensoren.
- **Ausgang konfigurieren:** Digital Interface, AODO_F/O (Gain/Offset), Limiting und Error Signaling (soweit nicht validiert nur lesend).
- **EEPROM Viewer:** erweiterte Chip-/Registerdiagnose, chipbezogene Backup-Historie und geprüfte Restore-Vorbereitung.

Die normale AODO-Moduswahl, S0/S1-Skalierung, Config-Vorlagen und der EEPROM Viewer bleiben **auch ohne Expertenmodus** zugänglich. Ein- und Ausschalten ändert keine Sensorregister. Factory- und Boot-/Kommunikationswerte bleiben geschützt. Für «One Wire only» gilt weiterhin: permanenter PLC-Betrieb muss im Original-NVM bereits aktiviert sein; der Assistent programmiert keine geschützten Startup-Register. [Details zur 1-Wire-Kommunikation](AUSGANG_1WIRE.md).

**Backups:** «Altes NVM automatisch sichern» ist vor dem finalen NVM-Schreiben standardmässig aktiv, kann aber bewusst abgewählt werden. Auch ohne dauerhafte Sicherung erfolgt das vollständige Lesen/Prüfen des Original-NVM. Die EEPROM-Backups enthalten Chip-ID und NVM-Wörter und dürfen **nicht** mit den chipunabhängigen Config-Vorlagen verwechselt werden.

## Starten – ausschliesslich im Browser

Die App wird direkt über **GitHub Pages** gestartet:

**[ELMOS E703.11 – Web-App öffnen](https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/)**

Erforderlich sind ein geeigneter Chromium-Browser (getestet mit Chrome), ein USB-/FTDI-Anschluss und die Browserfreigabe für den seriellen Port. **Keine Installation, kein Python, kein lokaler Webserver und keine Startskripte.**

Für USB-Probleme steht die ebenfalls browserbasierte [SSP3-USB-Diagnose](usb-diagnose.html) zur Verfügung. Wenn Chrome den FTDI-Port zwar auswählen, aber nicht öffnen kann, ist dies zunächst ein **COM-/Web-Serial-Problem**, kein Nachweis für einen Fehler in der E703.11-Kommunikation. Weitere Hinweise stehen in der [Anleitung](ANLEITUNG.md).

## Test- und Sicherheitsstatus

- **Im Softwaretest geprüft:** Grundlegende UI-Funktionen, Sample- und Koeffizientenlogik, RAM-/NVM-Freigaben und simulierte SSP3-Transaktionen. Einzelheiten im [Testbericht](TESTBERICHT.md).
- **Noch offen:** Vollständiger SSP3-Hardwaretest, Vergleich der DSP-Koeffizienten mit der Originalsoftware, reale AODO-Ausgänge und ein sicherer vollständiger NVM-Schreib-/Restore-Test.
- **Niemals blind programmieren:** Ein fehlerhafter NVM-Vorgang oder Stromunterbruch kann den Sensor unbrauchbar machen. Zuerst an einem entbehrlichen Testchip prüfen.

Der aktuelle Code wird als **statische Web-App ohne Buildprozess** ausgeliefert. Frühere Syntax-, UI- und Rechentests sowie die weiterhin offenen Hardwareprüfungen sind im [Testbericht](TESTBERICHT.md) beschrieben. Die Node-Regressionstests liegen im Repository und sind manuell startbar; es gibt derzeit keine dokumentierte CI- oder Hardware-Produktionsfreigabe.

## Feedback willkommen

Die Oberfläche und der Ablauf sind noch in Entwicklung. Besonders hilfreich ist Feedback dazu, **welche Funktionen fehlen**, ob der **Abgleich auch ohne Vorkenntnisse verständlich** ist, wo die **Bedienung noch unübersichtlich** wirkt und ob die **Reihenfolge der Schritte** in der Praxis sinnvoll ist. Für komplexere Kalibrierungen und weitere Expertenparameter ist der Ausbau erst nach einer stabilen Grundstruktur vorgesehen.

## Lizenz und Hinweise

Aktuell ist **keine Open-Source-Lizenz** festgelegt. Öffentlich einsehbarer Code ist deshalb nicht automatisch zur freien Weiterverwendung lizenziert. Dieses Projekt ist **keine offizielle ELMOS-Anwendung**; Produkt- und Markennamen gehören ihren jeweiligen Inhabern. Hersteller-DLLs und proprietäre Entwicklungsdateien sind nicht Bestandteil des Repositorys.

**1-Wire-Sicherheitsgrenze:** Der Assistent verändert keine bisherigen Kommunikations-/Bootwörter im NVM. Vor permanentem Schreiben verlangt er eine tatsächlich lesbare 1-Wire-Verbindung und prüft den geplanten NVM-Inhalt. Eine hundertprozentige Hardwaregarantie gibt es ohne validierten Kaltstarttest und Hersteller-Dokumentation der relevanten Bits nicht. Vor dem Einsatz am Produktionssensor am Testchip prüfen.

## Datenblatt-Abgleich für den Ausgang (v0.3.2)

Verwendet wurde **E703.11 25DS0170E.04, Production Data vom 16.11.2023**: §6.3.2.6 (Q3.12-Ausgangsskalierung), §6.4.1.1 (nominaler DAC-Ausgang und 10–90 % VDD), §6.4.5.7–8 (1-Wire-Voraussetzungen und Startup), §6.5.1.1–2 (Konfigurationsregister), §6.5.7.2 (AODO-F/O-Register). Das Datenblatt ist ein externes Herstellerdokument und nicht im Repository enthalten.

Der Assistent erfordert für NVM-Schreibvorgänge die im Original-NVM nachweisbare PLC-Startaktivierung, Downstream- und Upstream-Kommunikation und einen persistenten Register-Lese-/Schreibzugang. Sensoren, die nur über eine kurzzeitige Magic-Cookie-Freigabe kommunizieren, werden vorsorglich nicht dauerhaft programmiert. Die App ändert keine geschützten Startup-Register, um diese Situation zu umgehen. Ein Hardware-Kaltstarttest bleibt Pflicht.

**Versions- und Cache-Hinweis:** Die Skript-Dateien (inklusive `config.js`) werden in v0.6.30 mit derselben Versionskennung wie die Web-App geladen. Für die Überprüfung im Browser gegebenenfalls mit `Ctrl + F5` neu laden.


### Aktueller SSP3-Verbindungsbefund (12.11.2026, v0.6.30)

In der originalen Elmos-PSSC-Software lässt sich ein Sensor mit analogem 0–5-V-Ausgang und 4-ms- oder 200-ms-PLC-Startfenster **ohne manuelle Unterbrechung der Versorgung** weiterhin programmieren. Die Web-App verwendet momentan `IF_CFG 7 0 0` und sendet dann `PLC 026D1C0C.`; SSP3 antwortet dabei mit `!PLC nothing received`. Das bedeutet: Der SSP3 verarbeitet das Hostkommando, aber es wurde **keine Sensorantwort** empfangen; es liegt weder ein verifiziertes Chip- noch ein CRC-Problem vor.

**Noch nicht gelöst:** Die unbekannte Original-SSP3-Start-/Freigabesequenz kann nicht aus dem E703.11-Datenblatt allein abgeleitet werden. PSSC könnte die DUT-Versorgung über das SSP3 neu starten, eine PLC-Magic-Cookie-Freigabe verwenden oder I²C/SPI nutzen. Eine entsprechende Funktion wird erst integriert, wenn ihre Befehle und Nebenwirkungen anhand eines echten PSSC-Protokoll-Traces geprüft wurden.

Unter **USB & Chip → SSP3-Verbindungsdiagnose** gibt es jetzt den **Export des Web-App-SSP3-Protokolls** für den Vergleich. Die ergänzende 12-s-PLC-Lesediagnose ist optional und ersetzt keinen Boot-Handshake. **Kein Sensor muss manuell abgesteckt werden, bloss weil die Web-App keine Antwort erhält.**


### Experimenteller Magic-Cookie-Test v0.6.30 (12.11.2026)

Unter **USB & Chip → SSP3-Verbindungsdiagnose → Experimentell · One-Wire-Magic-Cookie (RAM)** kann eine einzige exakt definierte E703.11-Magic-Cookie-Sequenz manuell getestet werden. Sie ist nicht Teil des automatischen Verbindungsaufbaus. Nach ausdrücklicher Warnbestätigung sendet die Web-App über den bereits geöffneten SSP3 direkt nacheinander `PLC 026CAC0F2B4299` (0xAC → 0x2B42) und `PLC 026C0E095CFDCA` (0x0E → 0x5CFD), dann versucht sie die bestehenden Register-/ADC-Abfragen. Keine NVM-Programmierung. Das PLC-Write-Format wurde gegen das Elmos-Datenblatt 25DS0170E.04 §6.4.5.6.2 geprüft (`PLC 026C6A0A67895F`). Ein SSP3-Prompt belegt die erfolgreiche Übernahme durch den Sensor **nicht**; nur echtes erfolgreiches Registerlesen bestätigt den Zugriff. Die Antwort und beide Befehle werden im USB-Protokoll exportiert.

**Sicherheitsgrenze:** Bei erkannter Cookie-Sequenz wird `CFG_PADS1.plc_rw_en` und `CFG_SPI_I2C.plc_en` flüchtig aktiviert. Damit kann der normale 0–5-V-AODO-Ausgang bis zum Sensor-Reset entfallen. Nur am nicht sicherheitskritischen Prüfplatz ausführen. Ist das Startfenster bereits abgelaufen, genügt die Sequenz nicht; ohne belegten SSP3-Sensorstart kann der Test weiterhin fehlschlagen.


**Zusätzliche einmalige Startvariante:** Vor dem USB-Verbinden im experimentellen Bereich zuerst den Warnhinweis bestätigen, dann «Einmalig beim nächsten SSP3-Verbinden vor dem ersten Registerlesen testen» anhaken. Die App sendet nach dem SSP3-Handshake und `IF_CFG` die beiden Magic-Cookie-Frames *vor* jedem Chip-Leseversuch. Die Auswahl wird sofort gelöscht und bei der nächsten Verbindung nicht ohne erneute Freigabe ausgeführt. Auch diese Variante kann ein zuvor abgelaufenes NVM-PLC-Startfenster nicht eigenständig wieder öffnen.

## SSP3-Sensorstart nach Elmos AN 0204 (v0.6.30, 12.11.2026)

Der Anwender hat die Hersteller-Application-Note AN 0204 bereitgestellt, die erstmals die zuvor unbekannten SSP3-DUT-Power-Befehle dokumentiert. Nach einer expliziten Bestätigung am isolierten Prüfplatz kann die Web-App folgenden **einmaligen Test** über schaltbare SSP3-VSUPPLY durchführen:

`IF_CFG 7 0 0` → `Power_OFF 03E8` (1000 mV Abschaltschwelle) → 30 ms Ruhe → `PLC P` (Cookie vorbereiten) → `PWR_ON 0C80 00C8 0` (Herstellerbeispiel 3200 mV, 200 µs, Einzelsocket) → unmittelbar `PLC T` → bestehende Chipregister-/ADC-Erkennung.

**Achtung:** Der Abschaltbefehl heisst laut Seite 7 **`Power_OFF`**, während der Einschaltbefehl **`PWR_ON`** heisst. Bei Fehlschlag nach einem begonnenen Ausschalten versucht die App dokumentiertes `PWR_ON 0 0 0` zur Wiederherstellung. Im Log stehen die Antworten und Laufzeiten jeder Stufe.

Aufruf: **USB & Chip → SSP3-Verbindungsdiagnose → Neu · SSP3-Sensorstart (AN 0204, Prüfplatz)**. Alternativ gibt es eine einmalige Opt-in-Option beim nächsten Connect **vor dem ersten Registerlesen**. Die Originalsoftware-Sequenz ist mangels Mitschnitt weiterhin nicht 1:1 belegt; insbesondere ein 4-ms-Startfenster ist durch Browser-/USB-Latenzen nicht garantiert. Nur bei über SSP3-VSUPPLY versorgtem Prüfsensor verwenden; externes VDD wird eventuell nicht geschaltet. Keine NVM-Programmierung, aber temporäre Überlagerung des analogen AODO-Ausgangs ist möglich.


### Firmwareabweichung SSP3 / AN0204 (v0.6.30, 12.11.2026)

**Echter SSP3-Test:** Das dokumentierte `Power_OFF 03E8` wurde von der vorhandenen SSP3-Firmware ausdrücklich als `Unknown command (POWER_OFF)` abgewiesen. Der Notfallbefehl `PWR_ON 0 0 0` wurde dagegen bestätigt. Die PLC-Pufferbefehle `PLC P` und `PLC T` wurden deshalb im letzten Test noch überhaupt nicht ausgeführt; es gab keinen nachgewiesenen Sensor-Power-Cycle.

Die v0.6.30 erlaubt die **rein lesende Firmware-Befehlsauskunft mit `?`** im SSP3-Diagnosebereich. Die vollständige Antwort wird angezeigt und exportiert. Der experimentelle Power-Starttest liest die Hilfe vor dem ersten Ausschaltversuch selbständig und läuft nur weiter, wenn diese konkrete Firmware ausdrücklich `PWR_OFF` aufführt. Nur dann wird mit bestätigter Prüfplatzfreigabe das alternative `PWR_OFF 03E8` gesendet und anschliessend `PLC P`, `PWR_ON 0C80 00C8 0`, `PLC T` und der echte Chip-Lesetest. Fehlt der Befehl, stoppt der Test **ohne** Ausschaltbefehl; bei begonnener Abschaltung wird nach Fehler ein `PWR_ON 0 0 0` zur Wiederherstellung versucht. Diese PWR_OFF-Schreibweise ist eine **bedingte, noch nicht an Hardware bestätigte Abweichung von AN0204**, nicht als dokumentiert ausgegeben.

Die originale PSSC-Firmwaresequenz bleibt bis zum Vergleich eines PSSC-Traces unbewiesen. Die Bereitstellung von `?` allein ist noch keine Bestätigung, dass die betreffende Firmware eine unterbrechbare SSP3-VSUPPLY unterstützt.

## Experimenteller PLC-Syntaxvergleich für SSP3-Firmware v02.08.02.04 (v0.6.30, 12.11.2026)

Das reale SSP3-Log belegt einen bestätigten Host-Handshake für `PWR_OFF 03E8` (15 ms), `PLC P` (18 ms), `PWR_ON 0C80 00C8 0` (15 ms) und `PLC T` (16 ms). **Ein Chipregister konnte danach noch nicht gelesen werden.** Der Schluss, die Stromversorgung sei elektrisch tatsächlich ein- und ausgeschaltet worden, ist allein aus der Hostbestätigung nicht beweisbar. Die aktuelle Originalsoftware-PLC-Startsequenz ist weiterhin nicht mitgeschnitten.

Neu ist ein konkreter möglicher Syntaxunterschied: **Elmos AN 0204** dokumentiert `PLC 026D1C0C.` als zusammenhängendes Hostargument, die vom vorhandenen SSP3 selbst ausgegebene `?`-Hilfe nennt dagegen `PLC <slave_id> <data>`. Deshalb bietet **USB & Chip → SSP3-Sensorstart → PLC-Befehlsformat** die beiden Testvarianten:

- **AN0204 / Legacy (Standard):** `PLC 026D1C0C.`
- **SSP3-Firmwarehilfe / Slave-ID separat:** `PLC 02 6D1C0C.`

Die jeweils gewählte Hostformatierung wird nach dem ausdrücklich freigegebenen, einmaligen Versorgungstest auf die **erste reine Registerabfrage** angewendet. Erhält die App gültige Registerdaten, wird das Format für die restliche Sitzung beibehalten; auch spätere PLC-Schreibtelegramme werden dann entsprechend formatiert, aber erst nach unveränderten NVM-/RAM-Sicherheitsprüfungen. Die One-Wire-Chipdaten und CRC-Felder werden **nicht** geändert, nur das Leerzeichen im SSP3-ASCII-Kommando. Keine NVM-Programmierung beim Test. Der Vergleich klärt eine echte Firmwareabweichung, garantiert aber keine Freigabe bei 4-ms-Startfenster. Pro Durchlauf nur **eine** Variante versuchen und anschliessend das JSON-Log exportieren.

## Startfenster im NVM beibehalten · Diagnose verborgen (v0.6.30)

Ein E703.11 kann nach jedem Einschalten ein One-Wire-Zeitfenster von 4, 10 oder 200 ms auf AODO öffnen. Danach erscheint der konfigurierte Analogausgang. Die im NVM vorhandene `CFG_PADS0.startup_plc`-Einstellung (CM-Wort 18) wird bei jeder normalen Kalibrier-NVM-Programmierung **bitgenau beibehalten**, ebenso `CFG_SPI_I2C` (CM-Wort 17) und `CFG_PADS1` (CM-Wort 19). Die App programmiert diese geschützten Interface-/Bootregister nicht automatisch um.

Das Datenblatt 25DS0170E.04 §§6.4.5.7–8 erlaubt einen Magic-Cookie-basierten Start auch mit im NVM deaktivierten `plc_us_en` und `plc_rw_en`, sofern ein zeitlich begrenztes Fenster vorhanden ist. Der alte Startschutz verwechselte dies mit vollständig deaktiviertem One Wire. Die neue Prüfung akzeptiert diesen Zustand **nur dann für dauerhaftes Kalibrier-NVM-Schreiben**, wenn die schaltbare SSP3-Versorgung, die anschliessende One-Wire-Lesung und die **gleiche Chip-UID** in dieser Sitzung bestätigt sind. Ohne diesen Nachweis bleiben NVM-Programmierung und Boot-Änderungen gesperrt.

Die zusätzlichen SSP3-Fehlersuchwerkzeuge bleiben technisch vorhanden, sind aber im normalen Arbeitsablauf ausgeblendet. Sie lassen sich über **⚙ Einstellungen → Expertenparameter freischalten → USB & Chip** erneut öffnen. Der EEPROM-Viewer und die normalen Kalibrierfunktionen bleiben unverändert.

**Wichtig:** Das Update schreibt selbst nichts in den Sensor. Das Startfenster bleibt genau so lange aktiv, wie es im Original-NVM eingestellt ist, und wird nach jedem Kaltstart neu geöffnet. Eine erfolgreiche echte NVM-Programmierung mit dieser Änderung ist noch nicht hardwaregetestet.

### Normaler SSP3-Verbindungsaufbau wiederhergestellt (v0.6.30, 12.11.2026)

**Korrigierter Hardwarebefund:** Trotz der Anzeige `PLC <slave_id> <data>` in der SSP3-Firmwarehilfe wird `PLC 02 6D1C0C.` ausdrücklich mit `!PLC frame contains invalid data ( )` abgewiesen. Die tatsächliche USB-Kommunikation erfordert das kompakte Telegramm `PLC 026D1C0C.` ohne zusätzliches Leerzeichen. Die Web-App stellt für die bekannte SSP3-Firmware `@02 08 02 04` nun das Legacy-Format ein.

**Neue Standardverbindung am bestätigten SSP3-Prüfplatz:** Bei Adapter **SSP3** und Chip-Schnittstelle **One Wire/AODO** wird ohne zusätzliche Checkbox immer der dokumentierte Neustart der schaltbaren SSP3-VSUPPLY durchgeführt: `IF_CFG 7 0 0` → `?` → `PWR_OFF 03E8` → `PLC P` → `PWR_ON 0C80 00C8 0` → `PLC T` → `PLC 026D1C0C.`. Andere Schnittstellen (I²C, SPI) und die ESP32-Bridge nutzen diesen SSP3-Power-Pfad nicht. Die bestehenden Schutzbedingungen und der Versuch einer Wiederherstellung der VSUPPLY nach Fehlern bleiben erhalten. **Voraussetzung für einen sicheren Einsatz ist weiterhin, dass der Prüfsensor tatsächlich über die schaltbare SSP3-VSUPPLY versorgt wird und eine kurze Stromunterbrechung verträgt.**

Die zuletzt hinterlegte 4/10/200-ms-Startup-Einstellung bleibt im Sensor-NVM unverändert und öffnet sich nach jedem Kaltstart wieder. Eine erfolgreiche Versorgungsschaltung und NVM-Sicherheit müssen vor der NVM-Programmierung weiterhin geprüft werden; ein echter Test der neuen Startautomatik steht noch aus. Zusatzdiagnosen bleiben hinter «Expertenparameter freischalten» verborgen.

### v0.6.30 – verbindlicher SSP3-Hardwarebefund und automatischer Start (12.11.2026)

Der kombinierte Test mit dem getrennten ASCII-PLC-Frame `PLC 02 6D1C0C.` scheiterte am SSP3 mit `!PLC frame contains invalid data ( )` noch **bevor** eine Sensorantwort verarbeitet werden konnte. Die Firmwarehilfe gibt das interne Parameterformat missverständlich wieder. Deshalb wird der getrennte Modus in der Expertenansicht deaktiviert und für SSP3-Firmware `02.08.02.04` die originale kompakte Form erzwungen. Beim Verbinden mit SSP3+OneWire ist der bereits mehrfach geprüfte Stromstart jetzt **immer aktiv**, ohne UI-Checkbox und unabhängig von einem früheren Browserwert. `PLC P` und `PLC T` werden durch die Firmware ausgelöst; andere Schnittstellen bleiben davon unberührt. Der Schritt schreibt niemals NVM. Die ursprünglichen geschützten Interface-NVM-Wörter 17/18/19 und das beim Sensorstart verfügbare One-Wire-Fenster werden durch eine spätere Kalibrier-NVM-Aktualisierung unverändert beibehalten. Die neuen Diagnosebereiche bleiben standardmässig verborgen. Ein erfolgreicher Hardware-Retest der v0.6.30 steht noch aus.

### v0.6.30 – schneller SSP3-PLC-Start bei 4-ms-Fenster (12.11.2026)

Das bisherige Hostprotokoll wartete zwischen `PWR_ON 0C80 00C8 0` und `PLC T` auf eine komplette USB-Antwort. Frühere reale Logs zeigten dabei rund **15 ms**, was das beim E703.11 auf **4 ms** programmierte Startfenster bereits überschreitet. Die Elmos AN 0204 §2.3.4 dokumentiert, dass `PLC P` den Cookie-Frame vorbereitet und `PLC T` den Puffer überträgt. Das Datenblatt 25DS0170E.04 §6.4.5.8 verlangt, dass die Cookie-Sequenz vollständig während des Startfensters übertragen wird.

Für den **normalen SSP3 + 1-Wire**-Verbindungsaufbau bleibt daher die dokumentierte Reihenfolge `IF_CFG 7 0 0`, `PWR_OFF 03E8`, `PLC P` erhalten. Neu werden `PWR_ON 0C80 00C8 0\rPLC T\r` **ohne USB-Antwort-Wartezeit in einer einzigen seriellen Schreiboperation** an die SSP3-Firmware übermittelt. Die Software erwartet anschliessend **zwei getrennte Firmware-Prompts**, prüft die Quittung beider Kommandos und liest erst danach die E703.11-Register. Bei Fehlern wird die bisherige Strom-Wiederherstellungsroutine angewendet. Es werden **keine NVM-Werte verändert** und keine undokumentierten Sensorbefehle gesendet.

**Hardwarevorbehalt:** Die SSP3-Firmware muss mehrere CR-getrennte Befehle in einer USB-Schreiboperation korrekt puffern und verarbeiten; dies ist aus AN 0204 nicht ausdrücklich garantiert. Ein erfolgreicher Hardwaretest steht noch aus. Auch mit schnellerem Hostversand kann insbesondere bei 4 ms das zeitliche Verhalten der SSP3-Firmware oder die PLC-Bitrate weiterhin einen Zugriff verhindern. Dann sind die tatsächlichen SSP3-Antworten auszuwerten und nötigenfalls die PLC_CFG-Einstellungen beziehungsweise ein Original-PSSC-Trace zu vergleichen.

### v0.6.30 – SSP3-Power-Start: einzelne serielle Befehle ohne Wartepause (12.11.2026)

Der reale SSP3 mit Firmware `02.08.02.04` hat den v0.6.21-Versuch `PWR_ON 0C80 00C8 0\rPLC T\r` in einem einzelnen Web-Serial-Write nicht mit beiden Prompts beantwortet. Ein kombinierter USB-Write ist damit **nicht als unterstützt bestätigt**. In v0.6.30 werden die beiden CR-terminierten SSP3-Kommandos als **zwei separate `writer.write()`-Aufrufe** in derselben seriellen Writer-Sitzung übertragen, aber ohne zwischenzeitliches Warten auf die `PWR_ON`-Antwort. Erst danach werden zwei SSP3-Prompts sowie die Echozeilen `#PWR_ON` und `#PLC T` überprüft. Die Übertragungsdauer der beiden Writes wird gemessen.

Bei einem Timeout wird die **tatsächlich bis dahin empfangene Teilantwort**, die Zahl der Prompts und gegebenenfalls ein Schreibfehler im Feld `powerCycle` des exportierten JSON-Logs gesichert. Aus einem einzigen Prompt darf die App nicht auf eine erfolgreiche PLC-Freigabe schliessen. Die bestehende VSUPPLY-Wiederherstellung nach Fehlschlag bleibt bestehen. Kein NVM-Schreiben, keine Änderung von `CFG_PADS0.startup_plc` oder der geschützten Interface-Konfiguration.

**Einschränkung:** Auch zwei unmittelbar aufeinanderfolgende Web-Serial-Schreibaufrufe können für ein 4-ms-Startfenster zu langsam sein, je nach Betriebssystem und SSP3-Firmware. Ein tatsächlicher Zeitnachweis ist erst mit dem SSP3-Hardwaretest möglich. Bleibt die Übertragung unzuverlässig, ist eine adapterseitige Sequenzierung oder ein Original-PSSC-Protokollvergleich erforderlich, statt weitere blinde Timing-Versuche zu senden.

### v0.6.30 – SSP3-Antwortparser akzeptiert verkettete Prompt-/Echo-Fragmente (12.11.2026)

**Echter SSP3-Hardwarebefund mit v0.6.22:** Zwei getrennte Web-Serial-Schreibaufrufe für `PWR_ON 0C80 00C8 0` und `PLC T` wurden beide vom SSP3 quittiert. Der empfangene Text enthält jedoch `#PWR_ON 0c80 00c8 0000 :#PLC T :` – die Firmware schreibt den Doppelpunkt-Prompt direkt vor das nächste Kommandoecho, ohne zwingend einen zusätzlichen Zeilenumbruch. Der bisherige `ssp3PromptCount()` zählte nur einen Doppelpunkt auf einer eigenen Zeile und lieferte deshalb falsch **1/2**; auch die Echo-Prüfung für `#PLC T` war zu streng.

In v0.6.30 erkennt der Parser `:` vor dem folgenden `#`-Kommandoecho oder am Antwortende auch ohne CR/LF. `PWR_ON` und `PLC T` werden getrennt als Echo nach Start/Prompt-Grenze verifiziert, ohne auf einen Zeilenbeginn beschränkt zu sein. Der Sender bleibt identisch: zwei serielle Writes direkt nacheinander, dann zwei SSP3-Quittungen auswerten und erst danach echte E703.11-Register lesen. Keine Änderung an Versorgungskommandos, PLC-Telegramm, Konfigurationsmemory/NVM oder Bootstartfenster.

**Noch nicht bewiesen:** Dass der E703.11 den PLC-Cookie innerhalb seines konfigurierten Fensters empfangen hat. Die neue Prüfung beseitigt ausschliesslich einen Hostparser-Fehler und lässt den Chipzugriff erstmals nach diesem Burst wieder testen. Hardwareergebnis des nachfolgenden Registerlesens muss separat geprüft werden.

### v0.6.30 – Automatischer Magic-Cookie-Fallback nach SSP3-Start (12.11.2026)

Der echte E703.11 liess sich nach Angaben aus dem Prüfversuch über den separaten Magic-Cookie-Test erreichen, während der normale SSP3-Power-Start mit `PLC P`/`PLC T` und anschliessender Lesung nur `!PLC nothing received` lieferte. Daher wird **bei SSP3 + One Wire automatisch genau einmal** folgender, bereits manuell erprobter Fallback verwendet, **nur wenn der erste PLC-Register-Lesezugriff keine Chipantwort erhält**:

1. Bestehender dokumentierter Power-Start: `PWR_OFF 03E8` → `PLC P` → `PWR_ON 0C80 00C8 0` und `PLC T` schnell hintereinander.
2. Erste reine Register-Lesung. Wenn gültig, ist keine zusätzliche Magic Cookie nötig.
3. Ausschliesslich bei `!PLC nothing received` zwei spezielle CRC-geschützte PLC-Writes: `PLC 026CAC0F2B4299` (0xAC→0x2B42) und direkt danach `PLC 026C0E095CFDCA` (0x0E→0x5CFD).
4. Erneut echten E703.11-Registerzugriff lesen und erst dann die Verbindung/Chip-UID als erfolgreich markieren.

Die zwei Schreibtelegramme sind nach E703.11-Datenblatt §6.4.5.7 eine **flüchtige RAM-/One-Wire-Freigabe**, keine NVM- oder Factory-Programmierung. Jeder Schritt und die tatsächliche Leseantwort werden im SSP3-JSON-Protokoll erfasst. Bei Zeitüberschreitung, anderer Chip-Fehlermeldung oder ungültigen AFE-Daten erfolgt **kein** stillschweigender Wiederholungsversuch und kein NVM-Schreiben. Der normale Kalibrierweg und die geschützten Startregister in NVM 17, 18 und 19 bleiben unverändert. Bei einem erfolgreichen Fallback wird die SSP3-Power-Startverifikation auf die aktuelle UID bezogen, damit der vorhandene NVM-Schutz weiter funktioniert.

**Hardwarevorbehalt:** Ob dieser Fallback automatisch funktioniert, ist noch nicht bestätigt. Bei sehr kurzen NVM-Startfenstern kann das zusätzliche Senden nach einem ersten fehlgeschlagenen Lesen bereits zu spät sein. Der Befund des manuellen Tests macht diesen Versuch aber gegenüber weiteren undokumentierten SSP3-Kommandos sinnvoll.

### v0.6.30 – Live-ADC nach Magic-Cookie-Erkennung stabilisiert (12.11.2026)

Der Nutzer bestätigt, dass sich der Chip mit dem automatischen SSP3-Magic-Cookie-Verbindungsablauf von v0.6.24 erkennen lässt, aber anschliessend die Live-Werte fehlen. **Codeanalyse:** Der alte `readADC()`-Pfad fragte zuerst `ADC_TC (0x26)`, dann `ADC_T (0x28)` und erst zuletzt `ADC_S (0x2A)` ab. Wenn ein Temperaturregister keinen PLC-Frame liefert, blieb **auch ADC_S leer**, selbst bei funktionierender Druckkommunikation; nach nur drei Fehlern stoppte die Endlosschleife.

**Änderungen:** Die Chiperkennung liest AFE und ADC_S, übernimmt den bereits bestätigten Druck-Rohwert sofort in die Anzeige und versucht weitere Live-Register unabhängig. Der **Live-Pfad** liest ADC_S als Erstes und behandelt fehlende ADC_T-/ADC_TC-/DSP_S-Antworten einzeln; nicht gelesene Werte werden als nicht verfügbar markiert, nie erfunden. Der **strenge Kalibrierpfad** behält die vollständige Messpunktaufnahme von ADC_S, ADC_T und ADC_TC und die bestehenden Schreiben-/NVM-Sicherheitsprüfungen. Die kontinuierliche Live-Schleife beginnt beim automatischen SSP3-Start erst, nachdem die Magic-Cookie-/Power-Start-Verifikation beendet ist. Vorübergehende ADC_S-Ausfälle werden mit begrenzter Wiederholung (bis 10 aufeinanderfolgende Fehler, danach Stop mit klarer Fehlermeldung) behandelt, ohne zusätzliche Power-Cycles oder RAM-/NVM-Schreibbefehle.

Die Änderung behebt die UI- und Abbruchabhängigkeit vom Temperaturregister. **Ob tatsächlich alle ADC-/DSP-Register über die Hardware erreichbar sind, ist noch nicht bestätigt**; wenn gerade ADC_S selbst nicht antwortet, liefert die App nun eine gezielte Diagnosemeldung statt stillschweigend leerer Werte.

### v0.6.30 – Kontinuierliche Live-Messung ohne Blockierung durch weitere Sensorregister (12.11.2026)

Nach dem automatischen Magic-Cookie-Start liefert der Sensor beim Seitenaufbau einen initialen Wert, aber gemäss Hardwarefeedback bisher keine laufenden Live-Aktualisierungen. Die bis v0.6.25 verwendete Live-Abfrage versuchte bei jedem Zyklus **ADC_S, ADC_T, ADC_TC und DSP_S nacheinander**; jeder fehlende Registerzugriff konnte einen Timeout auslösen und die nächsten Druckwerte deutlich verzögern. Nach zehn fehlgeschlagenen ADC_S-Lesungen wurde die Live-Schleife vollständig gestoppt.

Die neue `readLiveSample()` liest in **jedem Zyklus zuerst ADC_S (Register 0x2A)** und ruft sofort `updateADC` auf, damit Anzeige, Verlauf und geführter Abgleich regelmässig neue Druckwerte erhalten. Die sekundären Register werden rotierend abgefragt: Zyklus 1 ADC_T (0x28), Zyklus 2 ADC_TC (0x26), Zyklus 3 DSP_S (0x30), Zyklus 4 nur ADC_S. Misslingt ein Sekundärregister, wird **ausschliesslich dieser Wert** als nicht verfügbar protokolliert; ADC_S bleibt unabhängig. Sekundärabfragen sind zeitlich auf 1100 ms begrenzt, ADC_S auf 1600 ms. Zwischen erfolgreichen Zyklen liegen nominell 650 ms plus die tatsächliche SSP3-Kommunikationszeit.

Bei nicht beantworteten ADC_S-Abfragen bleibt die Live-Schleife trotz mehrerer Aussetzer aktiv (erneute Abfrage alle 2 s), **zeigt aber keine erfundenen oder künstlich aktualisierten Messwerte**. Der Status weist auf die fehlenden aktuellen ADC-Daten hin und protokolliert die Anzahl aufeinanderfolgender Leseprobleme. Strenge Kalibrier-Messpunktaufnahmen bleiben wie zuvor auf vollständige Druck-/Temperaturantworten angewiesen; NVM, Startfenster und der bestätigte Magic-Cookie-Verbindungsablauf werden nicht verändert.

**Hardwarevorbehalt:** Bei anhaltendem `!PLC nothing received` auf ADC_S nach dem Startup handelt es sich möglicherweise um eine nicht dauerhaft aktivierte 1-Wire-RAM-Freigabe. Dies kann die Software nicht durch häufigeres Lesen beheben; das neue Verhalten und das USB-Log machen diesen Sachverhalt überprüfbar. Echte Live-Aktualisierung ist erst nach einem erneuten SSP3-Test bestätigt.

### v0.6.30 – RAM-Status der dauerhaften One-Wire-Freigabe prüfen (12.11.2026)

Die Live-Abfrage bleibt wie in v0.6.26 auf einen aktuellen **ADC_S-Wert in jedem Zyklus** fokussiert; Temperatur und DSP werden zeitlich verteilt gelesen. Zusätzlich prüft die App nach dem erfolgreich erkannten E703.11 **einmalig und nur lesend** Register `CFG_SPI_I2C (0x06)`, Bit `plc_en` (Bit 2). Gemäss E703.11-Datenblatt 25DS0170E.04, §6.4.5.8 aktiviert eine vollständig empfangene Magic Cookie dieses flüchtige Bit und öffnet das PLC-Fenster **bis zum nächsten Reset dauerhaft**. Wird nur während des zeitlich begrenzten NVM-Startfensters ein ADC-Wert gelesen, aber `plc_en` bleibt 0, lässt sich der Sensor später nicht zuverlässig weiter abfragen.

Die App speichert im exportierten SSP3-Protokoll `powerCycle.plcConfigRam`, `powerCycle.plcEnabledInRam` und im Fehlerfall `powerCycle.plcConfigReadError`. Sie zeigt bei **explizit gelesenem `plc_en=0`** eine Warnung statt einen uneingeschränkten Erfolg. Falls das Statusregister gar nicht lesbar ist, wird dies gesondert protokolliert und nicht als 0 interpretiert. Diese Prüfung schreibt **keinerlei NVM- oder RAM-Register** und verändert weder den bestätigten Verbindungsablauf noch die Schutzlogik der Kalibrierung.

**Hardwaretest ausstehend:** Nur die reale SSP3-Antwort kann bestätigen, ob eine dauerhaft aktive One-Wire-Schnittstelle vorliegt. Wenn die Verbindung zwar einen Wert, aber kein `plc_en=1` liefert, muss die Cookie-Sequenz **während des Startupfensters vor dem ersten Lesezugriff** zuverlässig im SSP3/Chip ankommen. Wiederholtes Registerlesen oder bloss schnelleres Browser-Polling behebt das nicht.
## v0.6.30 – 12.11.2026: Live-Start unabhängig von NVM-Schreibfreigabe

- Bei bestätigtem ADC_S darf die **nur lesende** Live-Abfrage nach Ende der SSP3-Initialisierung beginnen, auch wenn die gesonderte NVM-relevante Startfreigabe noch offen ist. Kein Aufweichen der NVM-Schutzprüfungen.
- Die normale Kopfzeile zeigt fortlaufend erfolgreiche/gestartete Live-ADC-Abfragen und letzte Fehler. Bei nachgewiesenem `CFG_SPI_I2C.plc_en=0` wird das fehlende dauerhafte One Wire ausdrücklich angezeigt.
- Der SSP3-Protokollexport enthält zusätzlich `liveDiagnostic` mit Zählern, letzter Antwort, Fehler und `plcEnabledInRam`. Damit lässt sich ein blockierter Browser-Poll von auslaufendem Chip-Startfenster unterscheiden.
- Keine neuen RAM-/NVM-Schreibbefehle, kein zusätzlicher Power-Cycle. Ein echter Hardwaretest ist weiterhin erforderlich.


### v0.6.30 – Statische ADC-Werte trotz erfolgreichem SSP3-One-Wire-Lesen

Echter UI-Befund: `ADC 101/101`, aber unveränderte ADC/DSP-Werte bis zum nächsten F5-Neustart. Erneute erfolgreiche Registerreads bedeuten nicht, dass der Chip neue Messungen erzeugt. Das Datenblatt nennt `CFG_PERIOD 0x0E`: 0 = keine Messung, 1 = kontinuierlich, 2 = eine Messung nach CMD.start, Werte ab 3 = periodisch. Beim Einschalten erfolgt laut §6.7.1 ein CMD.start; bei Einzelmessungsmodus folgt deshalb exakt ein frischer Wert.

Die App liest `CFG_PERIOD` und `STATUS (0x36)` nach dem erfolgreichen SSP3-Boot nur lesend. **Nur bei nachgewiesenem `CFG_PERIOD=0x0002`** wird im normalen SSP3-One-Wire-Live-Zyklus der dokumentierte `CMD.start` an Register `0x22` mit Wert `0x8B93` gesendet, dann auf `STATUS.adc_s_up` (Bit 1) gewartet und erst nach bestätigter neuer Konversion ADC_S gelesen. Dies ist ein flüchtiger Laufzeitbefehl, verändert weder die PLC-Freigabe noch das NVM oder `CFG_PERIOD`. Ein fehlender neuer ADC-Status wird als Fehler angezeigt.

Bei unbekanntem oder abweichendem `CFG_PERIOD` erfolgen **keine** zusätzlichen Schreibbefehle; bei CFG_PERIOD=0 meldet die Anzeige die deaktivierte Messung. Im SSP3-JSON-Export stehen nun Periodenmodus, STATUS, tatsächliche CMD-Starts und Zählung unterschiedlicher ADC-Werte. Der Ablauf muss noch am echten SSP3 validiert werden.

### v0.6.30 – Magic Cookie verändert CFG_PERIOD und kann die Live-Messung stoppen

Screenshot: `Manuell pausiert`, `ADC 51/51`, `CFG_PERIOD=0x5CFD`, `STATUS=idle`. Das Register CFG_PERIOD liegt bei 0x0E, der zweite dokumentierte Magic-Cookie-Schreibbefehl enthält exakt `(0x0E, 1, 0x5CFD)`; die aktuelle Web-App findet diesen Wert tatsächlich im Sensor-RAM vor. Damit ist der Registerzugriff möglich, während das Messprogramm möglicherweise im idle-Zustand bleibt. Ein Browser-F5 startet die Stromversorgung neu und liefert zunächst einen neuen Messwert.

**Gezielte Korrektur:** Wenn der SSP3-Autostart ausdrücklich die dokumentierte Magic Cookie verwendet hat, der Chip erfolgreich identifiziert wurde und das RAM-Register CFG_PERIOD exakt 0x5CFD enthält, setzt die Web-App **nur im RAM** CFG_PERIOD=0x0001 (kontinuierlich), prüft das Rücklesen von 0x0001 und sendet CMD.start=0x8B93 an Register 0x22. STATUS wird nach dem Start nochmals gelesen. Erfolg und Fehler werden im SSP3-Diagnoseexport sichtbar. Keine NVM-/CM-Programmierung, kein Eingriff in die PLC-Startup-NVM-Wörter; nach Hardware-Neustart kehrt die originale Konfiguration zurück. Die temporäre Live-Betriebsart kann eine höhere Stromaufnahme als periodischer Betrieb verursachen und ist für den aktiven Kalibrierprüfplatz gedacht.

**Bedienhinweis:** Der Screenshot zeigt ausserdem «Manuell pausiert». Die Aufnahme kann über den Button **«Live-Messung starten»** wieder aktiviert werden; eine vom Benutzer gesetzte Pause wird nicht automatisch aufgehoben. Echt-Hardwareprüfung der Korrektur steht noch aus.
