# NVM-first / Recovery – Entwicklungsplan

Status: WIP, [Issue #98](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/issues/98). Dev zuerst, ESP32-C3 USB/GPIO4, v0.41/v0.41.3. Main und Standardfirmware bleiben unverändert.

| Paket | Stand | Abnahme |
|---|---|---|
| Original-NVM / UID / CRC | Dev Beta 6 | 64 Wörter, immutable, gleiche UID und Session, CRC8/16 |
| Gemeinsamer Sitzungs-Audit | Dev Beta 6 | direkte / RAM-assistierte Kommunikation gleich beurteilen, keine Schreibfreigabe aus Audit |
| RAM-Normalisierung | Dev-Härtung | Aus dem bestätigten Original-NVM wird nur ein RAM-Plan erzeugt. Alle gemappten Nicht-Kommunikationsregister dürfen zurückgesetzt werden; CFG_SPI_I2C / CFG_PADS0 bleiben RAM-lokal und werden nie aus dem NVM überschrieben. Anwendung erst nach expliziter Hardwarefreigabe und Rücklesung. |
| Firmware-/App-Gates | Audit | `establishAccess(true,true)` setzt Firmware-Kaltstartnachweis bei UID; `NVM ARM HOST` verlangt `coldStartMatches()` und `probe()`. App blockiert 4-ms-Pfad bei psscRamRecovery noch. Keine Entfernung bis Hardwarematrix und dokumentierte Boot-/RAM-Abweichungen bestätigt |
| Magic Cookie | Dev Beta 5/6 | 125/187.5 kBd übernehmen, 7 Profile; Wiederverbindung darf Recovery verwenden |
| NVM-Ziel / Rücklesen | Dev-Härtung | Ziel auf Original, keine RAM-Kommunikationsbits. Ein eingefrorener Zielplan kann die exakte 64-Wort-Zielabbildung und erlaubte Differenzen binden; bestehender vollständiger Readback vor/nach Schreibvorgang bleibt. |
| Lesestress | Dev-Härtung | 1–100 Zyklen, UID vor/nach, CRC-geprüfte AFE/ADC/DSP sowie min/p50/p95/max-Latenz; keine neue Konversion/Analogspannung behaupten |
| Integration | Dev Beta 6 | normaler Audit + Troubleshooter JSON |
| Hardwarematrix | offen | 4/10/200 ms, permanent PLC, Analog 0.5–4.5 V, 20 Wiederverbindungen, UID-Wechsel, CRC-Fehler, USB-Abbruch, NVM-Diff und Schreibschutz; physische VDD/AODO messen |
| Main | offen | erst nach dokumentierter Freigabe |

## Zusammenarbeit
Teilaufgaben und Testberichte in #98 kommentieren. Kleine Commits, unabhängige Softwaretests, keine Änderung an Standardfirmware ohne Nachweis. Keine permanenten NVM-Experimente auf Kundensensoren.

## Verbindlicher Ablauf vor NVM-Schreiben

1. Vollständiges Original-NVM lesen, UID und CRC8/CRC16 prüfen und einfrieren.
2. Verbindungsweg als direkt oder Recovery klassifizieren; Recovery ist zulässig, aber keine Schreibfreigabe.
3. RAM mit Original vergleichen. Für Nicht-Kommunikationsregister wird höchstens ein **lesender Normalisierungsplan** erzeugt. Kommunikation bleibt während des Vorgangs im RAM.
4. Kalibrierung berechnen und ein Zielabbild erzeugen. Der Zielplan bindet UID, 64 Wörter und jede erlaubte Wortdifferenz.
5. Bestehende App- und Firmware-Gates müssen unabhängig zustimmen. Ein Audit oder Stresstest öffnet niemals ein Write-Gate.
6. Nach Schreiben: vollständiges NVM zurücklesen, CRC8/CRC16, UID und exakte Ziel-Differenzen prüfen. Danach Analogspannung extern messen.

## Hardware-Abnahmeprotokoll

Für jede Zeile JSON exportieren und im Issue #98 anhängen. Referenzsensoren bleiben lesend.

| Test | Sollkriterium |
|---|---|
| Direkt: PLC permanent | 20 Wiederverbindungen, UID/CRC stabil, kein NVM-Diff |
| Zeitfenster 4 / 10 / 200 ms | je 10 Kaltstarts; dokumentierter Recovery-Handoff, keine unerwartete RAM- oder NVM-Änderung |
| USB-Abbruch und Sensorwechsel | Sitzung wird gesperrt; kein RAM-/NVM-Write auf falsche UID |
| CRC-/Teil-Lesefehler | kein Original-Snapshot, kein Normalisierungs- oder Write-Plan |
| RAM-Normalisierung | alle erlaubten Nicht-Kommunikationsregister rückgelesen; Kommunikationsregister unverändert im RAM |
| Stresstest | mindestens 40 lesende Zyklen, 0 Fehler, UID stabil, p95 dokumentiert |
| NVM-Schreiben | Zielplan, unabhängige Gates, kompletter Readback und exakter Wort-Diff |
| Analogbetrieb | Neustart nach Schreiben, AODO/VDD extern messen, 0.5–4.5 V gemäss Kalibrierziel |
