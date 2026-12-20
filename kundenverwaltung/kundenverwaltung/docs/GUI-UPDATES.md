# Updates über die Weboberfläche

Unter **Einstellungen → Updates** können Administratoren den GitHub-Stand prüfen, eine verschlüsselte Sicherung speichern und die Installation freigeben. Das funktioniert auf dem Linux-Server mit der Standardinstallation aus `compose.server.yml` und Git-Branch `master`. Der Dienst kennt ausschließlich `Marksn1230/KundenDB` auf GitHub und die vorhandenen Remote-Namen `origin` oder `orgin`. Er verwendet die Git-Zugriffsrechte des Installationskontos. Private Repositories benötigen einen nichtinteraktiven Lesezugriff, zum Beispiel den [Deploy-Key aus der Installation](server-installation.md).

## Einmalige Einrichtung

Auf älteren Installationen zunächst **die Version mit dem neuen Updatebereich** über die [bisherige Anleitung](UPDATE.md) einspielen. Der Webcontainer braucht den neuen Socket-Mount aus `compose.server.yml`. Vor der Einrichtung muss die neue Version laufen und der vorherige Updatelauf vollständig abgeschlossen sein.

Auf Ubuntu mit dem Benutzer anmelden, dem der Git-Clone gehört. Im normalen Installationsordner ausführen.

```bash
cd /opt/kundenraum/kundenverwaltung/kundenverwaltung
sudo apt install age python3
sudo bash scripts/install-gui-updates.sh
```

**Sichere die ausgegebene Datei `~/.config/kundenraum/update-recovery.key` jetzt außerhalb des Servers.** Übertrage sie zum Beispiel per SFTP in einen geschützten Speicher und bewahre sie getrennt von den Backups auf. Ohne den privaten Schlüssel lassen sich die verschlüsselten Update-Backups nicht wiederherstellen. Bei erneuter Einrichtung bleibt der vorhandene Schlüssel erhalten. Für die automatischen Sicherungen wird nur der öffentliche Empfänger in `/var/lib/kundenraum-updater/recipient` benötigt.

Der systemd-Dienst `kundenraum-updater.service` arbeitet unabhängig vom Webcontainer. Er benötigt Docker- und Git-Zugriff und hat keine öffentliche Netzwerkadresse. Die Webanwendung erhält einen schreibgeschützt eingehängten Ordner mit einem lokalen Unix-Socket für die fest vorgegebenen Updateaktionen. Der private Schlüssel und der Docker-Socket werden nicht in die Webanwendung eingebunden.

## Normaler Ablauf

1. **Auf Updates prüfen** ruft den Stand von GitHub ab. Die laufende Anwendung bleibt unverändert. Bei einem neuen Stand werden die bisherige und die angebotene Commit-ID angezeigt. Lokale Quelländerungen, ein abweichender Branch oder ein unvollständiges Update blockieren die Installation.
2. **Backup erstellen und herunterladen** startet die vollständige Serversicherung. Mit der Sicherung pausieren die Dienste kurz. Plane für Docker-Images und Daten mehrere Gigabyte freien Platz auf Server und Computer ein. Lass das Fenster für den Download geöffnet. Starte während der Wartung keine weiteren Sicherungen oder Wiederherstellungen.
3. Der Browser speichert das Archiv direkt am ausgewählten Ort, sofern er das unterstützt. Andernfalls startet ein gewöhnlicher Download. Wähle die fertig gespeicherte Datei anschließend im Updatebereich zur Bestätigung aus. Die Weboberfläche prüft die Dateigröße und meldet nur die letzten 32 Bytes der verschlüsselten Datei zur Zuordnung an den Dienst. Die Datei wird nicht wieder hochgeladen. Die Prüfung bestätigt die Zuordnung zum Download. Einen vollständigen Wiederherstellungstest ersetzt sie nicht.
4. **Update installieren → Jetzt installieren** startet den geprüften Stand. Die Freigabe erfordert einen vollständig bedienten Download des eigenen Updates und eine passende Dateibestätigung innerhalb einer Stunde. Zum Sichern und Installieren darf die Administrator-Anmeldung höchstens fünf Minuten zurückliegen. Bei Bedarf führt der Anmeldelink zurück zum Updatebereich.
5. Die Anwendung zeigt den Fortschritt an. Während des Neustarts kann sie vorübergehend unerreichbar sein. Der Dienst arbeitet bei einem Verbindungsabbruch weiter. Nach der Prüfung auf **Neue Version laden** klicken. Bei einer abgelaufenen Sitzung erneut anmelden und **Einstellungen → Updates** öffnen.

Der Updater akzeptiert nur den geprüften Commit als Fast-forward. Er sichert vor dem Wechsel zusätzlich den alten Softwarestand und vor der Datenbankmigration beide Datenbanken bei gestoppten Schreibdiensten. Buchungen zwischen dem Browserdownload und der letzten Server-Sicherung stehen nur im späteren Datenbankstand. Die Archive in `backups/` bleiben auf dem Server. Speicherplatz und Aufbewahrung regelmäßig prüfen.

## Update-Backup wiederherstellen

Das Archiv enthält beide PostgreSQL-Datenbanken mit Anmeldungen, Rollen und 2FA, Serverkonfiguration, Schlüssel aus der Server-`.env`, Caddy-Daten, Docker-Images und bisherige Sicherheitsbackups. Verwende einen frischen Server mit dem zum Backup passenden Quellstand **vor dem Update**. Für Vorbereitung, Domain und Nachkontrolle gilt [Serverumzug](SERVER-TRANSFER.md). Der private Schlüssel ersetzt hier die Passphrase.

```bash
cd /opt/kundenraum/kundenverwaltung/kundenverwaltung
sudo bash scripts/server-transfer.sh restore /pfad/zur/sicherung.tar.age --identity /pfad/zum/update-recovery.key
```

Für künftige GUI-Updates den Dienst auf dem neuen Host einmal einrichten. Verwende dafür das gesicherte Schlüsseldateipaar oder bewahre den alten privaten Schlüssel für bestehende Archive auf.

## Falls der Vorgang abbricht

### Serversicherung scheitert kurz nach dem Start

Nach einem neuen Docker-Build kann sich die ID des Image-Index ändern, obwohl der laufende Container exakt dasselbe Plattform-Manifest verwendet. Die Sicherung vergleicht bei abweichenden IDs den Digest des laufenden Manifests mit dem der lokal gespeicherten Plattform. Nur bei Übereinstimmung darf sie fortfahren. Vor und nach dem Export werden die Image-IDs geprüft. Bei einer tatsächlich abweichenden oder nicht prüfbaren Version bleibt das Update gesperrt.

**Einmalige Reparatur älterer Installationen** bei einem dadurch blockierten Backup. Als Installationsbenutzer auf dem Server anmelden. Der folgende Block holt die Korrektur aus dem konfigurierten Git-Repository. Prüfe den angezeigten Commit vor der Installation. Bei einem abweichenden Branch oder einem laufenden Vorgang zuerst den Serverstatus prüfen.

```bash
cd "$(systemctl show kundenraum-updater.service -p WorkingDirectory --value)" &&
git fetch &&
fix=$(git rev-parse --verify '@{upstream}^{commit}') &&
git log -1 --oneline "$fix"
```

In derselben Sitzung mit dem geprüften Commit fortfahren.

```bash
git show "$fix:./scripts/install-gui-updates.sh" | sudo bash -s -- --repair-backup "$fix"
```

Die Reparatur startet nur den Updatedienst neu. Sie legt in seinem privaten Verzeichnis eine Fassung des Sicherungsskripts für den bisher installierten Commit ab. Der Arbeitsordner, der Wiederherstellungsschlüssel und die Datenbanken bleiben unverändert. Der vorherige Fehler kann noch angezeigt werden. **Einstellungen → Updates → Auf Updates prüfen** startet einen neuen Versuch. Danach das vollständige Backup herunterladen und die Installation bestätigen. Nach dem Wechsel verwendet der Dienst automatisch wieder das Sicherungsskript im Projekt.

### Download oder Installation unterbrochen

Bei einem abgebrochenen Download nochmals **Backup herunterladen** wählen. Eine fehlende oder unvollständige Sicherung gibt das Update nicht frei. Bei einem Fehler im eigentlichen Updatelauf bleiben Protokoll und Sicherungen erhalten. Wenn die Weboberfläche nicht zurückkehrt, mit dem Installationsbenutzer im Anwendungsordner prüfen.

```bash
sudo systemctl status kundenraum-updater.service
sudo bash /var/lib/kundenraum-updater/update-runner.sh status
```

Nur nach der Fehlerbehebung und bei einem tatsächlich unvollständigen Lauf mit `sudo bash /var/lib/kundenraum-updater/update-runner.sh resume` fortsetzen. Die [Hinweise zu Wiederanlauf und Rollback](UPDATE.md) gelten weiterhin. Es erfolgt keine automatische Rücksicherung und kein Löschen von Volumes.

## Tests

`npm run build` und `npm test` prüfen unter anderem die Rollen, CSRF, die Statusabfrage und beide Browser-Downloadwege mit einem simulierten Dienst. `python3 -IB tests/gui-update-linux.py` prüft unter Linux den Unix-Socket, lokale Git-Updates, echte age-Verschlüsselung und die Abbruchbedingungen mit simulierten Docker-Befehlen. Dafür werden Bash, Python 3, Git, curl, age, GNU tar, flock und die üblichen Linux-Werkzeuge benötigt.
