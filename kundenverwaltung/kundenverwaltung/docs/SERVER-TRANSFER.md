# Kundenraum mit allen Konten und 2FA umziehen

Für einen Serverwechsel genügt **eine verschlüsselte Datei** mit der Endung `.tar.age` und die getrennt aufbewahrte Passphrase. Erstellen und Einspielen laufen in der Serverkonsole. Unter **Einstellungen → Datenbank-Backup → Serverumzug mit allen Konten und 2FA** stehen die Befehle.

| Inhalt | Web-Download `.dump` | Umzugsbackup `.tar.age` |
| --- | --- | --- |
| Kunden, Zuordnungen, Zahlungen, Zeiträume und Änderungsprotokolle | Ja | Ja |
| Alle Keycloak-Konten, Rollen, gespeicherte Passwort-Hashes und eingerichtete 2FA-Geräte | Nein | Ja |
| Telegram- und WhatsApp-Zugangsdaten aus der Server-`.env`, Schlüssel zum Entschlüsseln des Kassierer-Bots | Nein | Ja |
| Laufende Docker-Images, Caddy-Zertifikate und bisherige Sicherheitsbackups des Web-Restores | Nein | Ja |

Der Umzug übernimmt auch die IP-Ausnahmen für 2FA aus der Kundendatenbank. Prüfe auf dem neuen Server, ob diese Adressen weiterhin zutreffen. Kassierer behalten ihre bisherige Anmelderegel. Ein altes Web-Backup allein reicht für die Übernahme der Logins nicht aus.

Bei [Backups aus dem Updatebereich](GUI-UPDATES.md#update-backup-wiederherstellen) übernimmt ein privater age-Schlüssel die Entschlüsselung. Beim Wiederherstellen `--identity /pfad/zum/update-recovery.key` ergänzen. Die interaktiv erstellten Archive verwenden weiterhin die Passphrase.

## Vorbereitung

- Verwende auf beiden Servern die Linux-Installation aus [Abschnitt 1 und 2 der Installationsanleitung](server-installation.md) mit gleicher CPU-Architektur, derselben Kundenraum-Version und der einzelnen `compose.server.yml`. Die Anleitung geht von derselben Domain aus. Docker und das Compose-Plugin müssen betriebsbereit sein. Auf beiden Systemen wird [age](https://github.com/FiloSottile/age#passphrases) benötigt. Auf Ubuntu genügt `sudo apt install age`.
- Auf dem Ziel die Installation **vor Abschnitt 3** unterbrechen. Dort weder `.env` erstellen noch Datenbanken oder Konten initialisieren. Der Umzug bricht bei vorhandener `.env`, bestehenden Projektcontainern oder Projektvolumes ab.
- Prüfe auf dem Quellserver mit `git rev-parse HEAD` den Quellstand. Die Hostdateien für Compose, Keycloak, Caddy und die Datenbankinitialisierung müssen auf dem Ziel zum Backup passen. Ein abweichender Compose-Projektname lässt sich auf dem jeweiligen Rechner mit `sudo COMPOSE_PROJECT_NAME=projektname bash scripts/server-transfer.sh …` angeben.
- Plane Platz für die laufenden Images, die Daten und temporäre Kopien ein. Während der Erstellung liegen das Arbeitsverzeichnis und das verschlüsselte Archiv nebeneinander. Auch auf dem Ziel ist zusätzlich Platz für Entschlüsselung, Entpacken, Docker-Images und die wiederhergestellten Volumes erforderlich.
- Vor der Sicherung laufende Änderungen, Updates und Wiederherstellungen abschließen. Die Server-`.env` muss dem laufenden System entsprechen. Insbesondere müssen der Keycloak-Wartungszugang und der Verschlüsselungsschlüssel gültig sein.

## 1. Auf dem bisherigen Server sichern

Für den tatsächlichen Wechsel ein Wartungsfenster wählen. Die Anwendung bleibt nach erfolgreichem Erstellen mit `--stop` angehalten. So entstehen keine weiteren Buchungen auf dem alten Server und die beiden Worker laufen nicht gleichzeitig.

```bash
cd /opt/kundenraum/kundenverwaltung/kundenverwaltung
sudo bash scripts/server-transfer.sh create --stop
```

Für eine reguläre Sicherung mit automatischem Wiederanlauf stattdessen `sudo bash scripts/server-transfer.sh create` verwenden. Beide Varianten speichern zuerst die Docker-Images. Dann pausieren Web, Worker, Caddy, Keycloak und die Sicherheitssteuerung. Das Skript sichert beide PostgreSQL-Datenbanken, prüft die Archivlisten und übernimmt die Caddy-Volumes sowie `restore-safety-backups`.

Gib die Passphrase am Terminal ein und bewahre sie in einem Passwortmanager auf. Ohne diese Passphrase ist das Archiv unbrauchbar. Kopiere ausschließlich die am Ende ausgegebene Datei `backups/kundenraum-….tar.age` geschützt auf den neuen Server. Die Datei enthält vertrauliche Schlüssel und alle Anmeldeinformationen. Spiele ausschließlich selbst erstellte, vertrauenswürdige Archive ein.

## 2. Auf dem neuen Server einspielen

Ersetze den Beispielpfad durch den tatsächlichen Speicherort der übertragenen Datei.

```bash
cd /opt/kundenraum/kundenverwaltung/kundenverwaltung
sudo bash scripts/server-transfer.sh restore /pfad/zur/Datei.tar.age
```

Nach Eingabe der Passphrase prüft das Skript das Archiv und die Serverdateien. Es lädt die gesicherten Images und erstellt die Datenbanken mit der gesicherten `.env`. Jede Datenbank wird über [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html) in einer eigenen Transaktion eingespielt. Vor dem Start der Schreibdienste vergleicht das Skript die Anzahl der Kunden, Zeiträume, lokalen Konten, Keycloak-Benutzer und OTP-Einträge sowie eine Prüfsumme über Benutzer, Rollenzuordnungen und Anmeldeinformationen. Die Prüfung gibt keine Passwörter oder OTP-Schlüssel aus.

Die Anwendung verwirft Websitzungen, Anmeldeversuche und temporäre Vorschauen. Der Domain-Abgleich beendet vorhandene Keycloak-Sitzungen. Offene Zuweisungs- und Zahlungsnachrichten werden verworfen, um einen erneuten Versand zu vermeiden. Die Sicherheitssteuerung erzeugt die IP-Regeln aus der übernommenen Konfiguration.

## 3. Umschalten und prüfen

1. Die Domain über die DNS-Einträge auf die neue Server-IP umstellen. Falls `SERVER_PUBLIC_IPS` für die DNS-Prüfung eingetragen ist, den Wert anpassen. Für einen Domainwechsel den [Domain-Assistenten](DOMAIN.md) verwenden.
2. Mit dem bisherigen Administrator-Passwort und dem vorhandenen Authenticator außerhalb einer IP-Ausnahme anmelden. Benutzer, Kassiererzuordnung, letzte Zahlungen und Telegram-Einstellungen prüfen.
3. Nur eine Installation aktiv betreiben. Bei einem Fehler den Zielserver vor dem Wiederanlauf des alten Servers anhalten. Nach bereits erfolgten Buchungen auf dem neuen Server zuerst die Datenstände abgleichen.
4. Zum Wiederanlauf des gestoppten Quellservers im ursprünglichen Anwendungsordner `sudo docker compose -f compose.server.yml start keycloak security-controller web worker caddy` verwenden.

Bei einem Abbruch nach der Datenbankanlage die Ausgabe und den Stand mit `sudo docker compose -f compose.server.yml ps -a` prüfen. Das Skript überschreibt beim erneuten Aufruf keine angelegten Datenbanken. Für einen neuen Einspielversuch ein leeres Ziel verwenden.

Die Sicherung umfasst den Kundenraum-Betrieb. Betriebssystem, externe DNS-Einträge, Firewall, Git-Zugang, fremde Dienste und alte Sicherungsordner des Hosts bleiben außerhalb des Archivs.

## Technischer Test mit fiktiven Konten

Auf einem Entwicklungsrechner mit Docker, den lokal gebauten PostgreSQL-, Keycloak- und Caddy-Images aus `compose.server.yml`, installiertem Projekt und Playwright mit Chrome ausführen. Die Testumgebung benötigt die freien Loopback-Ports 80 und 443 auf `127.0.0.3` sowie das Netz `172.30.97.0/29`. Der kurzlebige Testcontainer benötigt Zugriff auf den lokalen Docker-Socket.

```bash
docker build -t kundenraum-transfer-runner:test -f tests/fixtures/transfer-runner.Dockerfile .
docker build -t kundenraum:payment-transfer-fixture .
node tests/acceptance-transfer.mjs
```

Der Test richtet zwei isolierte Compose-Projekte ein. Er meldet einen Administrator mit Passwort und TOTP an, legt einen Kassierer an, prüft die doppelte Bestätigung einer Zahlung mit simuliertem Telegram-Versand und überträgt das Archiv auf ein leeres Ziel. Anschließend prüft er die ursprünglichen Logins, die gespeicherte Zuordnung, den Zahlungsstatus, die Serverkonfiguration, das Testzertifikat und ein Sicherheitsbackup. Die Testprojekte werden zum Schluss entfernt.
