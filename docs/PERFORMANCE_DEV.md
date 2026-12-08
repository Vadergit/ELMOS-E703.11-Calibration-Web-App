# Performance DEV v0.7.470-perf.1

Basis: Main 0b4c69e7301df75f78296fbb9b753caa700825ba (v0.7.469).

- Start mit Live-Digits; bekannte lokale Anzeigeprofile optional im Leerlauf, Abbruch bei Benutzeraktion; bei unbekannten Sensoren vollständiges Anzeigeprofil erst nach expliziter NVM-Lesung.
- RAM-Anzeigecache (1500 ms, UID/Port/Sitzung/RAM-Token, konservative Invalidierung). Explizite Aktualisierung und Sicherheitslesungen bleiben live.
- NVM-Schnellstart: nur bestehendes CRC-geprüftes Original mit identischer Sitzung, physischer UID, neun NVM-Kontrollwörtern, Bootkonfiguration, Controllerstatus und komplettem RAM-Vergleich; vollständige Lesung vor NVM-Programmierung und nach Neustart unverändert.
- Adaptive Live-Anzeige und zusammengefasste Darstellung; Benutzerinteraktion hat Vorrang vor optionalen Aufgaben. Serielle Transaktionen bleiben sequenziell.
- BLE vorhandene RAMR/AFES/Blockbefehle; USB RAM/AFE mit ?perfUsbRam=1 und Capability, USB NVM-Backupblöcke mit ?perfUsbNvm=1 und NVM_READ_BLOCK_USB_V1. Kein USB-Blockschreibpfad. Firmware unverändert. Keine automatische Wiederholung nach uneindeutiger USB-Antwort.
- Einstellungen > Kommunikationsperformance: gemessene Zeiten, Host-Kommandos, Cache-Treffer, NVM-Wörter, Export.

## Test
1. Ohne URL-Parameter, USB/BLE, Chip ohne Brücke und abgeglichenen Chip verbinden. Live-Digits und Verbindungszeit vergleichen.
2. EEPROM Viewer/Brückenrechner mehrfach öffnen; explizit RAM aktualisieren. Sensor wechseln und Neustart prüfen.
3. EEPROM vollständig lesen, anschliessend neuen Abgleich starten; NVM-Schnellstart nur bei bestehendem Kaltstartnachweis und passendem Original.
4. Vollständigen Abgleich bis Nachprüfung und NVM-Programmierung durchführen. Originalvergleich, CRC und Kaltstart bestätigen.
5. Erst separat USB RAM/AFE-Labormodus (?perfUsbRam=1), dann USB NVM (?perfUsbNvm=1) testen. Bei Timeout Adapter neu verbinden; keine Schreibversuche ohne verifiziertes Backup.
6. Performance JSON und USB-Debuglog exportieren.

Node: `node --test tests/performance-core.test.js`.
