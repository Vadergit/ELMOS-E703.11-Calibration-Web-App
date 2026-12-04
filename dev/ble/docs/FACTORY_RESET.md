# Factory Reset – Original-SSP3 und ESP32-C3 (Hardwaretest)

Nur am entbehrlichen Testchip, stabile Versorgung. Im EEPROM Viewer über Original-SSP3 oder ESP32-C3 / One-Wire verbinden. Laufende Kalibrierungen und Archive beenden. Reset-Profil wählen, Vorschau erzeugen, Original-Backup exportieren und explizit NVM-Schreiben bestätigen. Benutzerbereich CM 0x20–0x7E wird auf dokumentierte Werte zurückgesetzt; Factory CM 0x00–0x1E inklusive individueller Werkstrimmung und CRC8 bleibt unverändert. Quelle: E703.11 25DS0170E.04, Tabelle 6.6.1-1, S. 81–83. Die Temperaturkoeffizienten sind Hersteller-Beispielwerte, keine garantierte absolute Temperaturkalibrierung.

Standardprofil «SPI/I²C und Startauswahl erhalten»: CFG_SPI_I2C behält alle Bits ausser plc_en (wird gesetzt); CFG_PADS0 behält startup_com und alle übrigen Bits ausser startup_plc (4 ms); CFG_PADS1 erhält bestehende Bits und aktiviert erforderliche PLC-Pfade. Die expliziten früheren Profile bleiben auswählbar: I²C fest 0x6C06/0xC000, DFN14 0x6C06/0x4000, Bare die wie I²C fest. AODO ist bei permanentem One-Wire belegt. Keine zufälligen Werte. Druckkalibrierung und USER-ID werden zurückgesetzt.

64 Wörter und CRC vor und nach Schreibvorgang prüfen, Schnittstellen zuletzt, CRC16 zuletzt. Schreibfreigabe beenden. Nach erfolgreichem Rücklesen kontrolliert VDD aus/ein und erneut verbinden. «Nach Neustart prüfen» liest das NVM erneut und prüft RAM. I²C separat elektrisch prüfen. Bei unklarem Schreibzustand nicht unkontrolliert neu starten. Original-NVM und Reset-Protokoll aufbewahren. Keine globale Freigabe der Bootregister im normalen Kalibrierablauf. Hardwarevalidierung ausstehend.

## ESP32-C3 SuperMini

Die Firmware v0.28 und v0.29 besitzt bereits `BRIDGE_USER_NVM_V1` und `NVM ARM HOST`. Kein Firmwareumbau nötig. Ein bestätigter Kaltstart mit schaltbarer Sensorversorgung (GPIO10) und derselben Chip-UID ist erforderlich. Die Firmware bestätigt die Freigabe mit `# NVM HOST ARMED` und begrenzt den Schreibbereich unabhängig von der Web-App auf Wortindex 16–63 (CM 0x20–0x7E). Nach dem Vorgang wird `NVM DISARM` mit Quittung ausgeführt. Bei fehlendem Kaltstart oder fehlender Freigabe keine NVM-Schreibbefehle. Die Vorschau bleibt lesend möglich. Die Firmware-Schreibfreigabe ist zeitlich begrenzt (180 s absolut, 20 s Inaktivität); keine automatische Wiederholung bei abgebrochener Programmierung. One-Wire als Programmierschnittstelle, I²C als separat zu prüfende Zielkonfiguration. Kein Hardwaretest durchgeführt.

## Gezielte Wiederherstellung ohne Druckabgleich

Im EEPROM Viewer «EEPROM aus Backup wiederherstellen» wählen, ursprüngliches Backup derselben UID importieren (z.B. vor Factory Reset) und Umfang «Nur SPI/I²C-Startkonfiguration · Analog + 4 ms» auswählen. Die Vorschau übernimmt nur Bits 1:0 von NVM 17 und Bits 15:14 von NVM 18 aus dem Backup, löscht plc_en und setzt startup_plc=0. CRC16 wird neu berechnet. Nur Wörter 17, 18, 63 dürfen sich ändern; bestehende AFE-, DSP-, Ausgangs- und Factory-Daten bleiben unverändert. Alle bestehenden Schreibfreigaben, UID-/CRC-Prüfungen, vollständiges Rücklesen und explizite Bestätigung bleiben Pflicht. Hardwaretest ausstehend.

## Direkter Analog-Kommunikationstest (ab v0.7.385)

Im EEPROM Viewer den Button «I²C/SPI deaktivieren · Analog + 4 ms ins NVM schreiben» verwenden. Ohne Backup-Auswahl oder Download wird das aktuelle NVM gelesen und geprüft, NVM 17 Bits 2:0 werden gelöscht und NVM 18 Bits 15:12 auf 1100 gesetzt. Damit bleibt die Schnittstellenauswahl fest und das One-Wire-Fenster 4 ms. CRC16 neu berechnen. Nur geänderte Wörter 17/18/63 werden geschrieben; internes Transaktionsjournal, UID, Adapterfreigabe, GPIO10-Kaltstart und vollständiges Rücklesen bleiben Pflicht. Nach kontrolliertem Neustart erneut verbinden und prüfen; kein automatischer Neustart. Nur entbehrliche Testhardware, da der Kommunikationsverlust noch nicht geklärt ist.

## I²C-Fehlerreproduktion (ab v0.7.386)

«I²C aktivieren · 0x6C02 ins NVM schreiben» setzt an einem analogen Testsensor mit NVM 17 = 0x6C00 und NVM 18 = 0xC000 ausschliesslich Bit 1 in NVM 17 und berechnet CRC16 neu. Alle anderen NVM-Wörter bleiben unverändert. Bei abweichender Startkonfiguration erfolgt kein Schreibzugriff. Nach erfolgreichem Rücklesen kontrolliert kalt starten und Kommunikation prüfen. Der bisherige Deaktivierungsbutton bleibt verfügbar; bei verlorenem Zugriff zuerst SSC-Recovery. Keine automatische Freigabe für Produktion.
