# Modularer Abgleich – DEV v0.7.368-M3
1. Sensor verbinden, Neues Projekt anlegen (physische Chip-UID + NVM-User-ID + UUID).
2. Temperaturreferenzen auf der Heizplatte aufnehmen. Dies sind dokumentierte ADC_T-Rohreferenzen, keine eigenständige Temperaturkalibrierung.
3. Fertigungszustand beim Einbau ändern. Druck/TK-Daten bleiben in Historie; Temperaturreferenzen sind prüfpflichtig.
4. AFE über bestehende Seite einstellen. Messplan im modularen Dialog festlegen. Druck, TK0 (3 Punkte) und TK0/TKE (4 Punkte) in beliebiger Reihenfolge erfassen. Bei TK muss das AFE identisch bleiben.
5. Projekte werden nach jeder Aufnahme lokal gespeichert. JSON herunterladen und am anderen Rechner importieren. Vor Wiederherstellung: physische UID, vollständiges Original-NVM, User-ID, AFE/RAM-Profil und Messplan müssen passen. AFE bei Bedarf manuell über bestehenden AFE-Dialog wiederherstellen.
6. Berechnen und im bestehenden DSP-/NVM-Abgleich weiterarbeiten; keine zusätzliche Schreibfreigabe oder Zwischenprogrammierung.
## Grenzen M1
Separate ADC_T-Referenzen werden nicht in einen neuen Temperaturkoeffizienten-Fit eingespeist. Mechanisch veränderte TK-Daten werden nicht automatisch übernommen. Bei geänderter NVM-Version wird das Projekt nicht wiederverwendet; nach bereits erfolgter NVM-Programmierung ist ein neues Projekt erforderlich. Reale Hardwareprüfung erforderlich.

Messplan wird schon vor der ersten Aufnahme gespeichert. Eine optionale gewünschte User-ID kann für den normalen NVM-Schreibpfad vorgemerkt werden; die gespeicherte ID und physische UID bleiben unverändert bis zum bestätigten NVM-Schreiben.

## Oberfläche M3
Eigene geführte Seitenansicht im normalen Dokumentfluss. Navigation: Main → Einstellungen → DEV-Version → Modularer Abgleich. Linke Modulnavigation, Übersicht, Fortschritt, zurück zur Aufgabenauswahl ohne Projektlöschung. AFE öffnet die vorhandene geführte AFE-Seite und kehrt nach Weiter zum Modul zurück. Die finale Berechnung/Verifikation läuft über die vorhandenen geführten Schritte ab Koeffizienten; für modulare Messmatrizen werden die Originalkontrollen verwendet, ohne einen neuen Messplan anzuwenden.
