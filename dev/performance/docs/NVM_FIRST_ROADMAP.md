# NVM-first / Recovery – Entwicklungsplan

Status: WIP, [Issue #98](https://github.com/Vadergit/ELMOS-E703.11-Calibration-Web-App/issues/98). Dev zuerst, ESP32-C3 USB/GPIO4, v0.41/v0.41.3. Main und Standardfirmware bleiben unverändert.

| Paket | Stand | Abnahme |
|---|---|---|
| Original-NVM / UID / CRC | Dev Beta 6 | 64 Wörter, immutable, gleiche UID und Session, CRC8/16 |
| Gemeinsamer Sitzungs-Audit | Dev Beta 6 | direkte / RAM-assistierte Kommunikation gleich beurteilen, keine Schreibfreigabe aus Audit |
| RAM-Normalisierung | Teilweise bestehend | bestehende Messaktivierung; geplante Unterschiede prüfen, gezielte erlaubte Writes mit Rücklesung, Kommunikation nie überschreiben |
| Firmware-/App-Gates | Audit | `establishAccess(true,true)` setzt Firmware-Kaltstartnachweis bei UID; `NVM ARM HOST` verlangt `coldStartMatches()` und `probe()`. App blockiert 4-ms-Pfad bei psscRamRecovery noch. Keine Entfernung bis Hardwarematrix und dokumentierte Boot-/RAM-Abweichungen bestätigt |
| Magic Cookie | Dev Beta 5/6 | 125/187.5 kBd übernehmen, 7 Profile; Wiederverbindung darf Recovery verwenden |
| NVM-Ziel / Rücklesen | Dev Beta 6 plus bestehender Writer | Ziel auf Original, keine RAM-Kommunikationsbits; bestehender vollständiger readback vor/nach Schreibvorgang bleibt |
| Lesestress | Dev Beta 6 | 10 Zyklen, UID vor/nach, CRC-geprüfte AFE/ADC/DSP; keine neue Konversion/Analogspannung behaupten |
| Integration | Dev Beta 6 | normaler Audit + Troubleshooter JSON |
| Hardwarematrix | offen | 4/10/200 ms, permanent PLC, Analog 0.5–4.5 V, 20 Wiederverbindungen, UID-Wechsel, CRC-Fehler, USB-Abbruch, NVM-Diff und Schreibschutz; physische VDD/AODO messen |
| Main | offen | erst nach dokumentierter Freigabe |

## Zusammenarbeit
Teilaufgaben und Testberichte in #98 kommentieren. Kleine Commits, unabhängige Softwaretests, keine Änderung an Standardfirmware ohne Nachweis. Keine permanenten NVM-Experimente auf Kundensensoren.

## Beta 7
RAM-Normalisierung implementiert für validiertes kontinuierliches Profil; Spezialfälle bleiben bewusst bei vorhandenen sicheren Initialisierungswegen. Recovery-4-ms-Gate auf dokumentierten UID-/NVM-/Kaltstartnachweis umgestellt; Firmware ARM HOST unverändert und separat testbar ohne NVM-Schreiben. 20 Wiederverbindungen und 21 Cookie-Profilversuche in einem Export verfügbar. Optimum und Main-Freigabe bleiben messabhängig. Keine universelle Hardwarefreigabe behauptet.
