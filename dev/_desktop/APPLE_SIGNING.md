# Apple-Signierung für ELMOS Desktop BETA

Der manuelle Desktop-Workflow verpackt den beim Start festgelegten Main-Commit. Nur die zwei macOS-Jobs verwenden Apple-Zugangsdaten. App-ID `ch.elmos.calibration.desktop`, Produktname und lokaler Chromium-Origin bleiben erhalten. Die macOS-Pakete sind für die Verteilung ausserhalb des Mac App Store vorgesehen.

## Einmalige Einrichtung

1. Mit dem bestehenden Konto unter [Apple Developer](https://developer.apple.com/account/) die aktive Mitgliedschaft und Team ID prüfen. Unter [Certificates](https://developer.apple.com/account/resources/certificates/list) und in der Schlüsselbundverwaltung nach einem gültigen **Developer ID Application**-Zertifikat des Teams suchen. `security find-identity -v -p codesigning` zeigt verwendbare lokale Identitäten mit privatem Schlüssel. Falls der Schlüssel auf einem anderen verwalteten Mac liegt, die Identität dort aus «Meine Zertifikate» als passwortgeschützte PKCS#12-Datei exportieren. Falls keine verwendbare Identität existiert, mit der Schlüsselbundverwaltung einen CSR erstellen und das Zertifikat vom Account Holder im bestehenden Team ausstellen lassen. Das Zertifikat auf dem Mac mit dem CSR-Schlüssel importieren, Identität prüfen und als `.p12` exportieren.
2. In [App Store Connect → Users and Access → Integrations](https://appstoreconnect.apple.com/access/integrations/api) unter **Team Keys** nach einem geeigneten aktiven Schlüssel suchen. Für die Wiederverwendung muss dessen Original-`.p8` vorliegen. Key ID und Issuer ID stehen auf der Integrationsseite. Falls nötig, erstellt der Account Holder oder Admin einen Team Key mit der Rolle **Developer** und lädt die Datei einmalig herunter. Individuelle Schlüssel unterstützen `notarytool` nicht. Die Anmeldung lässt sich lokal mit `xcrun notarytool history --key /sicherer/pfad/AuthKey.p8 --key-id KEY_ID --issuer ISSUER_ID` prüfen. Apple unterstützt zudem Apple-ID, Team ID und app-spezifisches Passwort. Eine Umstellung darauf erfordert eine entsprechende CI-Konfiguration.
3. In GitHub unter **Settings → Environments → macos-signing** muss eine benutzerdefinierte Deployment Branch Policy ausschliesslich den Branch `main` erlauben. Hinterlege dort die sechs Environment Secrets. Vorhandene gültige Werte können weiterverwendet werden. Die Umgebung braucht für Folge-Builds keinen zusätzlichen Reviewer. Die spätere Veröffentlichung des Entwurfs ist der separate Freigabeschritt.

| Secret | Wert |
| --- | --- |
| `MAC_CSC_LINK` | Base64 der passwortgeschützten `.p12` |
| `MAC_CSC_KEY_PASSWORD` | Exportpasswort der `.p12` |
| `APPLE_API_KEY` | Vollständiger Inhalt der `.p8` |
| `APPLE_API_KEY_ID` | Key ID des Team Keys |
| `APPLE_API_ISSUER` | Issuer ID |
| `APPLE_TEAM_ID` | Zehnstellige Developer Team ID |

Mit authentifizierter GitHub CLI können die Dateien direkt an GitHub übertragen werden. Die Befehle verwenden sichere lokale Pfade ausserhalb des Repositorys.

```bash
base64 -i /sicherer/pfad/DeveloperID.p12 | tr -d '\r\n' | gh secret set MAC_CSC_LINK --env macos-signing
gh secret set APPLE_API_KEY --env macos-signing < /sicherer/pfad/AuthKey.p8
gh secret set MAC_CSC_KEY_PASSWORD --env macos-signing
gh secret set APPLE_API_KEY_ID --env macos-signing
gh secret set APPLE_API_ISSUER --env macos-signing
gh secret set APPLE_TEAM_ID --env macos-signing
```

Die interaktiven Werte direkt in der CLI oder im GitHub-Dialog eingeben. Private Dateien und Passwörter ausschliesslich im vorgesehenen Schlüsselspeicher bzw. in Environment Secrets verwahren.

## Build und Freigabe

1. Unter **Actions → Build ELMOS Desktop (manual) → Run workflow** `main` wählen. `publish` erzeugt nach erfolgreicher Matrix und den bestehenden Main-CI-Prüfungen einen Draft-Prerelease. Im Feld `release_notes` können verständliche Hinweise ergänzt werden. Die veröffentlichten Desktop-Tags begrenzen den automatisch erzeugten Commit-Vergleich.
2. Electron Builder 26.18.1 importiert das Zertifikat aus `CSC_LINK`, signiert mit Developer ID und sicherem Zeitstempel, und lässt die App von Apple prüfen. Der Workflow erzeugt für `APPLE_API_KEY` einen geschützten temporären Dateipfad, wie ihn Electron Builder erwartet. Nach dem Stapling des App-Tickets erzeugt und signiert Electron Builder das DMG. Das Skript reicht das finale DMG ebenfalls mit `notarytool` ein, verlangt den Status `Accepted`, hängt dessen Ticket an und entfernt das temporäre Schlüsselverzeichnis.
3. Beide macOS-Jobs prüfen DMG, App-Signatur, Team, Runtime, Entitlements, Architektur und Tickets sowie Gatekeeper. Der App-Smoke-Test läuft vom gemounteten DMG und aus `/Applications` mit einem isolierten Profil. Die Prüfsummen entstehen nach dem Stapling. Anwendung und Installer werden erst nach den jeweiligen Prüfungen als Actions-Artefakte bereitgestellt. Der Draft erfordert alle vier erfolgreichen Jobs.
4. Im Entwurf die vier Installationsdateien, Prüfsummen, Release Notes und Freigabeergebnisse kontrollieren. Die Laborprüfung auf der tatsächlichen Hardware umfasst Programmer, Firmware-Flash, USB-Trennung, Archiv-/PDF-Export und NVM-Schreibvorgänge. Den BETA-Prerelease bewusst veröffentlichen, sobald die Freigabe vorliegt. Die integrierte Update-Prüfung berücksichtigt veröffentlichte Releases mit passendem Desktop-Tag und Architektur.

## Paket manuell prüfen

```bash
hdiutil verify "$DMG"
xcrun stapler validate "$DMG"
spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG"
codesign --verify --deep --strict "$APP"
codesign -dv --verbose=4 "$APP"
codesign -d --entitlements - "$APP"
xcrun stapler validate "$APP"
spctl --assess --type execute --verbose=2 "$APP"
lipo -archs "$APP/Contents/MacOS/ELMOS Calibration Studio"
shasum -a 256 "$DMG"
```

`APP` ist der Pfad zum App-Bundle im gemounteten Image oder im Programme-Ordner. Vergleiche den Hash mit `SHA256SUMS-mac-ARCH.txt`.

## Fehler und Erneuerung

- Fehlende Signieridentität oder Importfehler: Gültigkeit, Team, PKCS#12-Passwort und enthaltenen privaten Schlüssel prüfen.
- Apple-Authentifizierung: Team Key, Key ID, Issuer ID, API-Berechtigung und Status der Mitgliedschaft prüfen. Für einen abgelehnten Upload den Notarisierungsbericht mit `xcrun notarytool log SUBMISSION_ID` und denselben Authentifizierungsoptionen abrufen.
- Zeitüberschreitung oder Stapling-Fehler: Apple-Dienststatus und Submission prüfen, dann einen neuen Workflow-Lauf starten. Die Matrix muss vor der Entwurfserstellung erfolgreich sein.
- Vor Ablauf des Zertifikats eine gültige Developer-ID-Identität aus demselben Team hinterlegen und die beiden PKCS#12-Secrets gemeinsam aktualisieren. Bei API-Rotation PEM, Key ID und gegebenenfalls Issuer gemeinsam aktualisieren. Neue Zugangsdaten zuerst in einem vollständigen Build prüfen. Andere Projekte und ihre Identitäten bei der Rotation berücksichtigen.
- Lokale Entwicklung verwendet `npm run stage`, `npm test` und `npm run smoke`. Der Release-Pfad setzt eine gültige Developer-ID-Identität und Apple-Notarisierung voraus.

[Apple Developer ID](https://developer.apple.com/developer-id/) · [Apple Notarisierung](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow/) · [App Store Connect Team Keys](https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api)
