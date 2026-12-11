# Performance-Firmware v0.41.9 DEV (Quellcode, keine Hardwarefreigabe)

Ausgangsbasis v0.41.6 R5, Header ble_transport/recovery_lab aus v0.41.6 und plc_read/plc_lab aus dem vorhandenen v0.40-Pfad (gleiche benutzte PLC-Symbole; Kompilierung erforderlich). Die Firmware ist ausschliesslich für den isolierten Performance-DEV-Test vorgesehen. Bestehende Installer, Standard-Firmware und NVM-Schreiblogik bleiben unverändert.

- RAMR und AFES sind nun zusätzlich über USB freigegeben, aber nur bei exklusivem Transport (kein BLE-Owner auf USB, BLE-Peer identisch), nicht im I2C-Modus und nicht bei NVM-Arming.
- Eigene Capabilities RAM_READ_BATCH_USB_V1 / AFE_SAMPLE_SERIES_USB_V1. Die DEV-App aktiviert diese nur bei gemeldeter Capability.
- RAMR liefert weiterhin CRC pro Register; AFES weiterhin 7 lokale frische Samples mit UID vor/nach, Status und unverändertem Timing. USB-NVM-Block bleibt experimentell.
- Keine Änderungen an PLC-Start, Recovery, Schreibfreigaben, Kalibrierdaten oder Startfenster. Alte Boards verwenden unverändert Einzelwort-Lesen.
- Arduino ESP32-C3 Dev Module, USB CDC on boot, NimBLE-Arduino und ElmosI2c. Die CI baut ausschliesslich ein Testartefakt, kein Release und keine Auto-Installation.

Hardwaretests: zuerst read-only RAM, UID-Wechsel, BLE-Ownership, NVM-Block, dann Auto-AFE. Erst danach vollständiger Abgleich und Kaltstart/NVM-Validierung. Bei Timeout abbrechen, keine automatische Schreibwiederholung.
