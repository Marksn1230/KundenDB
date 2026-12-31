# Kundenraum mit allen Konten und 2FA umziehen

Für einen Serverwechsel brauchst du das verschlüsselte **Serverbackup (.tar.age)** und den passenden **Schlüssel oder die Passphrase**. Der Serverassistent unterstützt den Export vom bisherigen Server und den Import vor der ersten Anmeldung. Er ist unabhängig von einem verfügbaren Update. Ein Datenbank-Download mit der Endung .dump genügt dafür nicht.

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

## Serverassistent für Windows

Auf beiden Servern sind zusätzlich Python 3 und age einschließlich age-keygen erforderlich. Bei der Vorbereitung unter Ubuntu werden sie mit `sudo apt install python3 age` installiert. Der Starter verwendet den Windows-OpenSSH-Client, den Standardordner `/opt/kundenraum/kundenverwaltung/kundenverwaltung` und das Compose-Projekt `kundenraum`. Dein SSH-Benutzer braucht sudo-Rechte. Halte den alten Server für den Wechsel erreichbar und prüfe vorab den SSH-Zugang zum Ziel.

1. Öffne **Einstellungen → Datenbank-Backup → Windows-Starter laden**. Alternativ liegt [Kundenraum-Start.cmd](../public/Kundenraum-Start.cmd) im Projekt. Verwende den Starter nur aus deiner eigenen Installation oder dem vertrauenswürdigen Projektstand.
2. Starte die Datei per Doppelklick und wähle **1**. Gib den SSH-Zugang zum bisherigen Server als `benutzer@server-ip` ein und bestätige den SSH-Port. Prüfe bei der ersten Verbindung den Hostschlüssel anhand der Angaben des Hosters. Gib Passwörter nur in den vorgesehenen SSH- und sudo-Abfragen ein.
3. Öffne den persönlichen Link aus dem Fenster im Browser desselben PCs. Der Link funktioniert einmal. Danach kannst du den Tab neu laden. Halte das SSH-Fenster offen und gib den Link nicht weiter.
4. Lade den neuen Schlüssel herunter, lege ihn sicher ab und wähle ihn zur Kontrolle wieder aus. **Für den endgültigen Wechsel „gestoppt lassen“ anhaken.** Bei einer gewöhnlichen Sicherung ohne Haken starten die Dienste anschließend wieder. Warte auf den vollständigen Download, behalte die .key-Datei getrennt vom Archiv und schließe danach den Starter. Eine verschlüsselte Kopie bleibt im Ordner `backups/` auf dem bisherigen Server.
5. Starte die Datei erneut und wähle **2** mit der IP des vorbereiteten, leeren Zielservers. Öffne den neuen persönlichen Link und wähle **Backup importieren**. Wähle die .tar.age-Datei und anschließend den zugehörigen Schlüssel. Für eine Sicherung aus dem Updatebereich ist das `update-recovery.key`, für einen interaktiven Konsolenexport die zugehörige Passphrase.
6. Prüfe in der Vorschau die Domain sowie die Anzahl der Kunden, Zeiträume, Zuordnungen, Keycloak-Konten und OTP-Einträge. Die Zahlen stammen aus dem Archiv. Bestätige die bisherige HTTPS-Domain innerhalb von 15 Minuten. Importiere nur eigene Sicherungen aus vertrauenswürdiger Quelle. Die enthaltenen Docker-Images führen Software aus. Stelle vor der Freigabe sicher, dass der alte Server gestoppt ist und seit der Sicherung keine Änderungen erfolgt sind.
7. Warte auf den Abschluss. Der Import vergleicht Bestandszahlen und die Prüfsumme über Keycloak-Konten, Rollenzuordnungen und Anmeldedaten. Gehe anschließend zu [Umschalten und prüfen](#3-umschalten-und-prüfen).

**Neue Installation** ist für einen leeren Neustart vorgesehen. Stelle zuerst die DNS-Einträge auf den neuen Server um. Gib Domain, E-Mail und den persönlichen Admin-Benutzernamen ein. Speichere das einmal angezeigte Startpasswort sofort. Es steht auf dem Server auch in der geschützten .env. Bei der ersten Anmeldung wird ein neues Passwort vergeben und 2FA eingerichtet.

### Zugriff und Abbruch

Der Assistent läuft vorübergehend auf `127.0.0.1:17653` und ist über eine SSH-Portweiterleitung erreichbar. Öffne keinen zusätzlichen Firewall-Port. Nach 20 Minuten Inaktivität endet der Zugang, nach erfolgreicher Installation nach 10 Minuten. Die Datei wird abschnittsweise übertragen. Der Assistent akzeptiert bis zu 128 GiB und verlangt für die Prüfung mindestens zwei Archivgrößen plus 1 GiB freien Platz. Für Docker und Datenbanken ist zusätzlich freier Speicher nötig.

Vor der Bestätigung kannst du die Vorschau abbrechen. Bei einem falschen Schlüssel kannst du die Entschlüsselung erneut versuchen. Nach dem Start die Installation zu Ende laufen lassen. Vorhandene Installationen werden abgewiesen. Bei einem Fehler nach dem Anlegen der .env oder der Volumes bleiben sie zur Diagnose erhalten. Lösche keine Daten, um eine Prüfung zu umgehen.

Unter Linux oder macOS kannst du denselben Assistenten über den folgenden SSH-Aufruf öffnen. Für die Sicherung auf dem **bisherigen Server** am Ende des entfernten Befehls hinter `server.py` den Zusatz ` --export` ergänzen. Passe Benutzernamen und Adresse an.

~~~bash
ssh -tt -o ExitOnForwardFailure=yes -o ForwardAgent=no -L 127.0.0.1:17653:127.0.0.1:17653 benutzer@server-ip 'cd /opt/kundenraum/kundenverwaltung/kundenverwaltung && sudo python3 -IB scripts/first-start/server.py'
~~~

## 1. Auf dem bisherigen Server über die Konsole sichern

Für den tatsächlichen Wechsel ein Wartungsfenster wählen. Die Anwendung bleibt nach erfolgreichem Erstellen mit `--stop` angehalten. So entstehen keine weiteren Buchungen auf dem alten Server und die beiden Worker laufen nicht gleichzeitig.

```bash
cd /opt/kundenraum/kundenverwaltung/kundenverwaltung
sudo bash scripts/server-transfer.sh create --stop
```

Für eine reguläre Sicherung mit automatischem Wiederanlauf stattdessen `sudo bash scripts/server-transfer.sh create` verwenden. Beide Varianten speichern zuerst die Docker-Images. Dann pausieren Web, Worker, Caddy, Keycloak und die Sicherheitssteuerung. Das Skript sichert beide PostgreSQL-Datenbanken, prüft die Archivlisten und übernimmt die Caddy-Volumes sowie `restore-safety-backups`.

Gib die Passphrase am Terminal ein und bewahre sie in einem Passwortmanager auf. Ohne diese Passphrase ist das Archiv unbrauchbar. Kopiere ausschließlich die am Ende ausgegebene Datei `backups/kundenraum-….tar.age` geschützt auf den neuen Server. Die Datei enthält vertrauliche Schlüssel und alle Anmeldeinformationen. Spiele ausschließlich selbst erstellte, vertrauenswürdige Archive ein.

## 2. Auf dem neuen Server über die Konsole einspielen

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

Die Sicherung umfasst den Kundenraum-Betrieb. Betriebssystem, externe DNS-Einträge, Firewall, Git-Zugang, fremde Dienste und alte Sicherungsordner des Hosts bleiben außerhalb des Archivs. Die regionalen Karten müssen auf dem Ziel erneut geladen werden. Richte den [GUI-Updatedienst](GUI-UPDATES.md) für den neuen Host separat ein und sichere dessen Wiederherstellungsschlüssel.

## Technischer Test mit fiktiven Konten

Auf einem Entwicklungsrechner mit Docker, den lokal gebauten PostgreSQL-, Keycloak- und Caddy-Images aus `compose.server.yml`, installiertem Projekt und Playwright mit Chrome ausführen. Die Testumgebung benötigt die freien Loopback-Ports 80 und 443 auf `127.0.0.3` sowie das Netz `172.30.97.0/29`. Der kurzlebige Testcontainer benötigt Zugriff auf den lokalen Docker-Socket.

```bash
docker build -t kundenraum-transfer-runner:test -f tests/fixtures/transfer-runner.Dockerfile .
docker build -t kundenraum:payment-transfer-fixture .
node tests/acceptance-transfer.mjs
TEST_WIZARD=key node tests/acceptance-transfer.mjs
TEST_WIZARD=phrase node tests/acceptance-transfer.mjs
TEST_WIZARD=install node tests/acceptance-transfer.mjs
node tests/acceptance-first-start.mjs
```

Der Test richtet zwei isolierte Compose-Projekte ein. Er meldet einen Administrator mit Passwort und TOTP an, legt einen Kassierer an, prüft die doppelte Bestätigung einer Zahlung mit simuliertem Telegram-Versand und überträgt das Archiv auf ein leeres Ziel. Anschließend prüft er die ursprünglichen Logins, die gespeicherte Zuordnung, den Zahlungsstatus, die Serverkonfiguration, das Testzertifikat und ein Sicherheitsbackup. Die Testprojekte werden zum Schluss entfernt. Die Variante install nutzt die zuvor gebauten Images und den echten Konfigurationsgenerator. Der separate Browsertest deckt die Bedienelemente mit simulierten Docker- und age-Aufrufen ab und benötigt Python 3 sowie den freien lokalen Port 17653.
