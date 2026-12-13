# Repository instructions

Read [README.md](README.md) and [DEVELOPMENT.md](DEVELOPMENT.md) before making changes.

## Required preview navigation

For every new standalone feature preview, experiment or test page, register its direct link in the Main app's existing central registry, `#newFeaturesLinks` in `index.html`, in the same delivery. Show this registry only in Settings → Neue Features · DEV / Beta; never duplicate it in guided Home or the classic sidebar. Keep normal connection and diagnosis tools in their existing locations. Maintain one source of truth, never only give a chat URL. Use stable URLs, title, short purpose, actual version/status and required firmware or safety constraints; no dead links. If a feature is part of a DEV app rather than a standalone page, link to its actual test entry point. Keep experimental runtime isolated; Main's preview link is not approval to merge the feature into stable calibration. Explicit user approval and required tests precede production integration. Remove stale/duplicate preview entries on promotion. Increase appropriate version numbers, preserve existing safety gates and connection ownership, verify navigation and target paths, report unverified deployment and hardware tests. Never claim a Pages or hardware pass without evidence.

Use Swiss German spelling for German UI and documentation.

## Main-first DEV (verbindlich)

- Jede neue Funktion startet vom aktuellen Main-HEAD; bei länger laufenden Branches vor jeder neuen Testlieferung Main integrieren, Konflikte lösen und Tests erneut ausführen. Kein Weiterentwickeln einer alten DEV-Kopie.
- Die allgemeine DEV-Adresse /dev/ ist nur ein Einstieg in dieselbe aktuelle App-Oberfläche (Root index.html und identische CSS-/JS-Dateien); sie öffnet die echte Hardware-Ansicht, ohne automatische Geräteverbindung beim Start. Neue integrierte Funktionen als getrennte Beta-Module oder DEV-Overlays auf aktuellem Main entwickeln; bei Kernänderungen den vollständigen, mit Main synchronisierten Feature-Branch testen. Keine automatischen Schreib- oder Hardwareaktionen beim Öffnen.
- Neue Änderungen am gemeinsamen Layout und an der Navigation auf Main und dem Feature-Branch prüfen. Historische DEV-Dateien nur für bestehende Labore/Archiv behalten, nicht als neue Ausgangsbasis nutzen. Standalone-Labore nutzen die aktuellen gemeinsamen Design-Tokens, sofern kompatibel.
- Ein Feature-Branch wird mit seinem vollständigen Root-Stand getestet (scripts/preview.py auf localhost, in getrenntem Browserprofil). Die öffentliche Main-basierte DEV-Adresse zeigt nur bereits auf Pages bereitgestellten Code, nicht automatisch ungemergte Branches. DEV-Beta-Schalter sind getrennt; der gemeinsame Web-Origin isoliert übrige Browserdaten nicht. Echte Hardwaretests nur in getrenntem Testprofil bzw. getrenntem Origin; vor einem Wechsel laufende Geräteverbindungen beenden.
