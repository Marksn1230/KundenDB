# Sicherheitsupdate vom 21. Dezember 2026

**Trivy meldete in den vier neu gebauten Linux-Images keine bekannten Schwachstellen.** Die Vergleichswerte stammen aus den vier lokal vorhandenen Test-Images vom 19. November. Der Stand einer konkreten Serverinstallation kann abweichen.

| Image | Bisherige Paketmeldungen | Davon kritisch / hoch | Nach dem Update |
|---|---:|---:|---:|
| Kundenraum für Web, Worker und Hilfsdienste | 37 | 1 / 16 | 0 |
| Keycloak | 32 | 0 / 13 | 0 |
| PostgreSQL für alle drei Datenbanken | 59 | 0 / 26 | 0 |
| Caddy | 40 | 0 / 19 | 0 |
| **Gesamt** | **168** | **1 / 74** | **0** |

Die 168 Paketmeldungen betreffen 45 unterschiedliche Sicherheitskennungen. Betroffene Bibliotheken können mehrfach vorkommen. Trivy 0.77.0 prüfte jeweils die fertigen Images für `linux/amd64` mit denselben Datenbanken vom 21. Dezember, allen Schweregraden und einschließlich Befunden ohne verfügbaren Fix. Die [Scanergebnisse](security-scan-2026-12-21.json) enthalten die Image-Kennungen, Zeitpunkte, Paketanzahlen und alle drei npm-Audits. Der [Novemberbericht](security-scan-2026-11-19.json) verwendet den damaligen Stand der Schwachstellendatenbank.

## Was aktualisiert wurde

- Die Anwendung verwendet [Node.js 26.15.1 LTS](https://nodejs.org/en/blog/release/v26.15.1), Next.js 16.5.3 mit den [Dezemberkorrekturen](https://nextjs.org/blog/december-2026-security-release) und React 19.3.1. Die Lockdateien legen unter anderem `cross-spawn` 7.1.2, `unzipper` 0.12.5 für ExcelJS und `minimatch` 11.0.21 für TypeScript-ESLint fest. Die drei npm-Audits ergaben zusammen 0 Meldungen. Im Build bleibt npm 12.2.3. Das Laufzeit-Image startet direkt über Node.
- [Keycloak 26.8.4](https://github.com/keycloak/keycloak/releases/tag/26.8.4) liefert Guava 33.7.2-jre und MariaDB JDBC 3.5.11 bereits mit. Für OpenTelemetry API und Context 1.69.1 prüft `scripts/patch-keycloak.mjs` die SHA-256-Werte der Ausgangsdateien und der Downloads aus `deploy/keycloak-security.json`. Die JAR-Dateinamen bleiben für den Quarkus-Klassenpfad erhalten. Das Image verwendet Temurin 21.0.13.1+2.
- PostgreSQL bleibt bei [17.12](https://www.postgresql.org/docs/17/release-17-12.html). Die drei Dienste nutzen dasselbe aktualisierte Image mit neu gebautem gosu 1.20. Der PostgreSQL-Client im App-Image hat ebenfalls Version 17.12.
- Caddy 2.11.9 und gosu verwenden [Go 1.27.5](https://go.dev/doc/devel/release#go1.27.5). Caddy bindet `x/net` 0.65.0, [Smallstep Certificates 0.31.0](https://github.com/smallstep/certificates/releases/tag/v0.31.0) und quic-go 0.64.1 ein. Die getesteten neueren quic-go-Versionen ab 0.65 stellen eine von diesem Caddy-Release benötigte Funktion nicht mehr bereit.
- Die Image-Builds erneuern die Alpine-Pakete. Bei einem neuen Sicherheitslauf mit unverändertem Basis-Image die `SECURITY_REVISION` im jeweiligen Dockerfile erhöhen oder mit `--no-cache` bauen. Geänderte Server-Images für Keycloak, Caddy und PostgreSQL haben jeweils neue Tags.

ESLint 9.39.5 und TypeScript 6.0.3 entsprechen den unterstützten Versionsbereichen der installierten React-, Import- und Next.js-Plugins. Für einen Wechsel auf ESLint 10 oder TypeScript 7 zuerst deren Kompatibilität prüfen.

## Installation und Prüfung

Auf dem laufenden Server über **Einstellungen → Updates** die Sicherung herunterladen und das Update bestätigen. Die [GUI-Anleitung](GUI-UPDATES.md) beschreibt den Ablauf. Für ältere Installationen gilt die [Anleitung zur ersten Aktualisierung](UPDATE.md). Beim Wechsel bleiben die PostgreSQL-17-Volumes bestehen. Ein Git-Push allein aktualisiert keine laufenden Container.

Für den lokalen Windows-Starter ist Node.js 26.15.1 oder neuer aus der 26er-Reihe vorgesehen. `npm run dev:full` lädt die festgelegte Keycloak-Version und prüft das ZIP-Archiv. Bei einem Wechsel kopiert der Starter die H2-Datenbank nach dem Anhalten des Anmeldedienstes in ein neues Verzeichnis. Die alte Datenbank bleibt erhalten. Der automatische Wechsel bricht bei einer fehlenden Datenbank oder einem Downgrade ab.

Beide Next.js-Projekte ließen sich bauen. Typprüfung, Lint der geänderten Skripte und Tests sowie alle 124 Anwendungstests bestanden, einschließlich Backup und Wiederherstellung. Ein zusätzlicher Test startete sieben Dienste im internen Docker-Netz mit leeren Testdatenbanken. Geprüft wurden Migration, Einrichtung der Anmeldung, Synchronisierung der 2FA-Regeln und die HTTPS-Routen für Dienststatus und OIDC. Der Test verwendete ein internes TLS-Zertifikat und eine feste Test-Proxyregel ohne Docker-Socket. Die lokale H2-Übernahme wurde mit Testdateien geprüft.

Der Scan erfasst bekannte Paketprobleme zum angegebenen Zeitpunkt. Für einen neu gebauten oder produktiv eingesetzten Stand den Scan auf dessen konkreten Images wiederholen.
