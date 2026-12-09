# Performance DEV v0.7.470-perf.2

Basis: Main 0b4c69e7301df75f78296fbb9b753caa700825ba (v0.7.469).

- Start mit Live-Digits; bekannte lokale Anzeigeprofile optional im Leerlauf, Abbruch bei Benutzeraktion; bei unbekannten Sensoren vollständiges Anzeigeprofil erst nach expliziter NVM-Lesung.
- RAM-Anzeigecache (5000 ms, UID/Port/Sitzung/RAM-Token, konservative Invalidierung). Explizite Aktualisierung und Sicherheitslesungen bleiben live.
- NVM-Schnellstart: nur bestehendes CRC-geprüftes Original mit identischer Sitzung, physischer UID, neun NVM-Kontrollwörtern, Bootkonfiguration, Controllerstatus und komplettem RAM-Vergleich; vollständige Lesung vor NVM-Programmierung und nach Neustart unverändert.
- Adaptive Live-Anzeige und zusammengefasste Darstellung; Benutzerinteraktion hat Vorrang vor optionalen Aufgaben. Serielle Transaktionen bleiben sequenziell.
- BLE vorhandene RAMR/AFES/Blockbefehle; USB RAM/AFE nur bei den neuen USB-spezifischen Capabilities, abschaltbar mit ?perfUsbRam=0, USB NVM-Backupblöcke mit ?perfUsbNvm=1 und NVM_READ_BLOCK_USB_V1. Kein USB-Blockschreibpfad. Performance-Firmware v0.41.9 liegt separat als Quellcode bei; CI-Build/Hardwarefreigabe erforderlich. Produktionsfirmware unverändert. Keine automatische Wiederholung nach uneindeutiger USB-Antwort.
- Einstellungen > Kommunikationsperformance: gemessene Zeiten, Host-Kommandos, Cache-Treffer, NVM-Wörter, Export.

## Test
1. Ohne URL-Parameter, USB/BLE, Chip ohne Brücke und abgeglichenen Chip verbinden. Live-Digits und Verbindungszeit vergleichen.
2. EEPROM Viewer/Brückenrechner mehrfach öffnen; explizit RAM aktualisieren. Sensor wechseln und Neustart prüfen.
3. EEPROM vollständig lesen, anschliessend neuen Abgleich starten; NVM-Schnellstart nur bei bestehendem Kaltstartnachweis und passendem Original.
4. Vollständigen Abgleich bis Nachprüfung und NVM-Programmierung durchführen. Originalvergleich, CRC und Kaltstart bestätigen.
5. Erst separat USB RAM/AFE-Labormodus (mit passender Performance-Firmware), dann USB NVM (?perfUsbNvm=1) testen. Bei Timeout Adapter neu verbinden; keine Schreibversuche ohne verifiziertes Backup.
6. Performance JSON und USB-Debuglog exportieren.

Node: `node --test tests/performance-core.test.js`.

## Revision 2
- Alte /dev/-Experimente vollständig wiederhergestellt, Performance-Preview separat unter /dev/performance/.
- Cache invalidiert bei Protokollfehler, Sensorwechsel, Neustart und Trennung. Cache nur für Anzeige (5 s), niemals als Programmiernachweis.
- Optionale Profilprüfung nutzt abbrechbare Lease. In-flight-Transaktion wird nicht unterbrochen. Keine Neuordnung zusammengehöriger Schreibbefehle.
- UI-Rendering pro Frame zusammengefasst, teure Vollaktualisierung gedrosselt. Explizite Bedienaktionen bleiben synchron.
- Automatisierungs-Beta verwendet den bestehenden getrennten Runtime-Code; kein Performance-Versprechen für diese Beta.
- Neue Firmware und Browser-Smoketest werden in separater CI geprüft. Kein automatisches Firmware-Release.

## Revision 12 – fabrikneue Sensoren
- CFG_AFE1=0x0000 bedeutet nicht Kommunikationsausfall. UID und PLC-Konfiguration bleiben separat zu bestätigen; kein ADC_S als Verbindungsbedingung bei unkonfiguriertem AFE.
- Eindeutige Firmware-Blank-Meldung direkt behandeln; zusätzliche PLC RX DIAG entfällt bei bestätigtem Handoff. Host bestätigt AFE, Adresse und UID unabhängig.
- Bei unverändertem Blank-Sensor mit vorhandenem Handoff keine automatische Wiederholung des Kaltstarts, wenn die Startnachweise fehlen oder widersprüchlich sind. Stattdessen Diagnose. Ein erster physischer Start ohne vorherigen Nachweis oder ein bewusst neuer Abgleich mit geändertem RAM bleibt möglich.
- Vollständige CM-Lesung, UID/CRC8/CRC16, konservative Kontrolllesungen, unabhängiges NVM VERIFY FIRST und Schreibschutz bleiben unverändert. Bestehende Firmware v0.41.9 weiterverwenden.
- Prüfplatz: fabrikneuen Sensor verbinden, einen Erstabgleich starten, Debug-Log auf `Firmware-Blank-Handoff`, `RAM-Schnellstart` und Anzahl `PLC START` kontrollieren. Anschliessend bereits abgeglichenen Sensor und Sensorwechsel prüfen.

## Revision 13 – vollständiger Abgleich mit v0.41.10
Die Capability PLC_NATIVE_READ_LAB_V1 beschreibt den zusätzlichen Lesetest und sperrt keine vollständige Kalibrierung mehr. Native Firmware muss ihre üblichen RAM-/User-NVM-/Kalibrierfähigkeiten melden. UID, Original-Backup, CRC8/CRC16, Kaltstartnachweis, Firmware ARM FIRST/HOST, Werksschutz und Rücklesung bleiben unverändert. Native PLCN bleibt ein separater lesender Benchmark, schnelle CM-Lesezeiten bleiben erhalten.
