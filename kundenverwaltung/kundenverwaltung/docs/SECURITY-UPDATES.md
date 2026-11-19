# Sicherheitsupdate vom 19. November 2026

## Aktualisierte Komponenten

| Komponente | Stand |
|---|---|
| Node.js | 26.13.1; projektweit als Mindestversion und in .node-version |
| Next.js / React | 16.4.6 / 19.3.1 in beiden Anwendungsordnern |
| minimatch in TypeScript-ESLint | Override 11.0.9 in beiden Anwendungsordnern |
| PostgreSQL und Client | 17.12, bestehende PostgreSQL-17-Datenverzeichnisse bleiben erhalten |
| PostgreSQL gosu | Herstellerquelle 1.20, festgeschriebene Go-Module; Go 1.27.4 und x/sys 0.50.0 |
| Keycloak | 26.8.2 mit gezielter Bibliothekskorrektur und Temurin 21.0.13.1+2 |
| Keycloak-Bibliotheken | Guava 33.7.2-jre, OpenTelemetry API und Context 1.67.0, MariaDB JDBC 3.5.11 |
| Caddy | 2.11.9, neu gebaut mit Go 1.27.4 und gepatchten Go-Abhängigkeiten |
| Containerbasis | Alpine 3.24; verfügbare APK-Sicherheitsupdates werden beim Build installiert |

Alle drei npm-Projekte besitzen eine Lockdatei. Die Hauptanwendung bleibt im Verzeichnis kundenverwaltung/kundenverwaltung. Der zusätzliche Ordner kundenverwaltung wird ebenfalls reproduzierbar installiert.

## Reproduzierbare Herstellerkorrekturen

Keycloak und Caddy hatten zum Prüfzeitpunkt kein neueres offizielles Release. Deshalb werden die Sicherheitskorrekturen aus öffentlichen Herstellerquellen in eigene lokale Images eingebaut. Es erfolgt keine Veröffentlichung dieser Images in einer Registry.

Keycloak: deploy/keycloak-security.json enthält die erwarteten SHA-256-Werte sowohl der ursprünglichen als auch der aktualisierten JAR-Dateien. scripts/patch-keycloak.mjs prüft sämtliche Downloads, bevor es die erste Bibliothek ersetzt. Unbekannte Ausgangsdateien und falsche Prüfsummen brechen ab. Die bisherigen Dateinamen bleiben wegen der serialisierten Quarkus-Klassenpfade bestehen; die tatsächlichen Maven-Versionen stehen in den aktualisierten JAR-Dateien. Die Java-Laufzeit wird aus einem ebenfalls SHA-256-geprüften Temurin-Archiv bezogen. Das aktuelle Archiv und damit dieser Keycloak-Build sind für die dokumentierte Zielplattform Linux/amd64 vorgesehen.

Caddy: deploy/caddy/go.mod und go.sum schreiben den vollständigen Modulstand fest. Smallstep certificates ist auf den Hersteller-Commit cddde30af36e238f156bb557bfd1f11a05ffe6f9 festgelegt. Dieser enthält die Umstellung auf die gepatchte go-jose-v4-API und ist noch kein getaggtes Release. Ein bloßes Upgrade von go.step.sm/crypto wäre mit Smallstep 0.30.2 inkompatibel. Die normale öffentliche Let's-Encrypt-Anbindung, lokale Test-CA und Proxyfunktionen bleiben verfügbar. Sobald kompatible Herstellerreleases erscheinen, diese Sonderkorrekturen gegen die Releases austauschen und erneut testen.

PostgreSQL: deploy/gosu/go.mod und go.sum fixieren die gleiche gosu-1.20-Herstellerquelle, die im offiziellen Image verwendet wird. Der Hilfsprozess wird mit der gepatchten Go-Laufzeit und Systembibliothek neu gebaut.

npm 12.2.3 wird ausschließlich im Build verwendet. Das fertige Anwendungsimage enthält keinen npm-/npx-Paketmanager; Worker und Migration starten direkt über Node und tsx. Dadurch gelangen die beiden noch gemeldeten npm-internen glob-/minimatch-Versionen nicht in die Laufzeit. Die npm-Skripte im lokalen Quellprojekt bleiben benutzbar.

## Bestehende Installation aktualisieren

Den in UPDATE.md beschriebenen Updateprozess mit Datenbank- und Quellstandsicherung verwenden. Schritt 03-build baut jetzt web, keycloak, caddy und db. Alle drei Datenbankdienste verwenden dasselbe neu gebaute PostgreSQL-Image. Keinen Versionswechsel auf PostgreSQL 18 durchführen und keine Volumes löschen.

Für eine Neuinstallation:

~~~sh
sudo docker compose -f compose.server.yml build --pull web keycloak caddy db
~~~

Der Git-Push installiert die Images nicht auf einem entfernten Server. Bestehende Container müssen durch den dokumentierten Updateprozess ersetzt werden.

Für Windows mindestens Node.js 26.13.1 verwenden. Der lokale Starter aktualisiert die Keycloak-Bibliotheken bei angehaltenem Identitätsprozess und bevorzugt Temurin 25.0.5.1+2, sobald dessen Windows-Archiv veröffentlicht ist. Unabhängig davon deaktiviert jeder neue Java-Start den betroffenen Base64-Intrinsic mit -XX:-UseBASE64Intrinsics. Eine bereits laufende lokale Java-Instanz übernimmt neue Startparameter erst nach einem Neustart.

## Prüfung

Nachweise und Grenzen des konkreten Prüflaufs stehen am Ende von VERIFICATION.md. Die maschinenlesbare Zusammenfassung der abschließenden Scans steht in security-scan-2026-11-19.json. Ein Scan dokumentiert bekannte veröffentlichte Schwachstellen zum Prüfzeitpunkt und muss regelm??ig wiederholt werden.

Referenzen: [Node-Sicherheitsrelease](https://nodejs.org/en/blog/release/v26.13.1), [PostgreSQL 17.12](https://www.postgresql.org/docs/17/release-17-12.html), [Java4Shell und gepatchte Temurin-Versionen](https://adoptium.net/news/2026/11/temurin-november-2026-cspu-java4shell), [Smallstep-Herstellerkorrektur](https://github.com/smallstep/certificates/commit/cddde30af36e238f156bb557bfd1f11a05ffe6f9).
