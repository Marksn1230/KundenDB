# Kundenraum

**Laufender Server** · [GitHub-Updates mit verschlüsseltem Backup-Download über die Oberfläche](docs/GUI-UPDATES.md) · [Erste Aktualisierung einer älteren Installation](docs/UPDATE.md)

[Vollständige Installation auf einem neuen Linux-Server: GitHub, PostgreSQL, HTTPS und erster Login](docs/server-installation.md).

Deutschsprachige Kundenverwaltung mit Next.js 16.5.3, TypeScript, OIDC/Keycloak, gemeinsamen CSV-/XLSX-Importen, Reports und optionalen WhatsApp-/Telegram-Nachrichten. Der vorhandene Stack wurde weiterverwendet. Lokal bleiben bestehende SQLite-Daten erhalten; für den Linux-Server gibt es PostgreSQL und eine kontrollierte Übernahme. Weboberfläche und /api/v1 nutzen dieselben Geschäftsregeln.

[Sicherheitsupdate und Scanergebnisse vom 21. Dezember 2026](docs/SECURITY-UPDATES.md)

## Am Desktop

**Heute** und **Kunden** starten mit **Alle**. Jede Zeile enthält Name und Kundennummer, MAC-Adresse oder Kennung, Telefonnummer, Anbieter, Paket, Serviceende, Zahlungsstatus und Kassierer. Fehlt eine Angabe, steht dort ein Gedankenstrich. Wenn rechts das Kundenblatt geöffnet ist, stehen einzelne Werte je nach Platz untereinander.

- Mit **Strg + K** oder **⌘ + K** nach Name, Kundennummer, Telefon oder MAC-Adresse suchen. Bei MAC-Adressen können die Doppelpunkte entfallen.
- Auf **Kundennummer**, **MAC-Adresse**, **Kennung** oder **Telefonnummer** tippen oder klicken, um den einzelnen Wert zu kopieren. Blockiert der Browser den Zugriff auf die Zwischenablage, wird der Wert zum manuellen Kopieren markiert. Der Kundenname öffnet die Details.
- Eine Zeile anklicken, um das Kundenblatt zu öffnen. Mit **↑** und **↓** auf derselben Seite den Kunden wechseln. **Esc** schließt das Blatt. Unter **Details & Verlauf** stehen alle Servicezeiträume.
- **Heute** zeigt offene und überfällige Zahlungen für den jeweils aktuellen Servicezeitraum. **Kassiert** zählt die im Monat gebuchten Zahlungen, einschließlich nachgeholter Zahlungen. Der **Monatsreport** zeigt auch frühere Zeiträume und trennt Buchungsmonat und Fälligkeit. Ein unbekannter Status zählt separat.
- Unter **Kunden** stehen weitere Filter, die Mehrfachauswahl und für Administratoren der manuelle Kontaktabgleich zur Verfügung. Kassierer sehen in **Meine Liste** ausschließlich die eigenen noch nicht als bezahlt markierten Konten. Bei einem geänderten Kommentar zuerst speichern, dann die Zahlung bestätigen.

## Als App auf Handy und Tablet

Kundenraum unter der gewohnten HTTPS-Adresse öffnen und anmelden. In der mobilen Ansicht unter **Mehr → App installieren** dem Dialog folgen. Kassierer finden den Eintrag unter **Konto**.

- Auf dem iPhone oder iPad in Safari **Teilen → Zum Home-Bildschirm** wählen. Falls angeboten, **Als Web-App öffnen** einschalten.
- Auf Samsung und anderen Android-Geräten in Chrome **⋮ → Zum Startbildschirm hinzufügen → Installieren** wählen, falls der Browser keinen Installationsdialog zeigt.
- Unter **Mehr** bzw. **Konto → Passkey einrichten** erneut anmelden und dem Gerätedialog folgen. Bei der nächsten Anmeldung **Mit vorhandenem Passkey anmelden** wählen. Die bestehende OTP-Regel gilt weiterhin. Die Anmeldung mit Passwort bleibt möglich.

**1Password in Safari auf iPhone und iPad**

Unter **Einstellungen → Allgemein → Automatisch ausfüllen & Passwörter** die Passkey-Funktion und 1Password aktivieren. In Kundenraum **Passkey einrichten** wählen und die Anmeldung mit Passwort und gegebenenfalls Bestätigungscode abschließen. Für 1Password auf diesem Gerät **Auf diesem Gerät speichern** wählen. Über **QR-Code oder Sicherheitsschlüssel** kannst du stattdessen ein zweites Gerät oder einen separaten Sicherheitsschlüssel verwenden. In 1Password den passenden Login aktualisieren oder einen neuen Login anlegen und speichern. [Anleitung von 1Password](https://support.1password.com/ios-autofill/)

Kundenraum bestätigt die Registrierung erst, wenn der Anmeldedienst im aktuellen Vorgang einen neuen Passkey für das Konto ausweist. Welcher Tresor ihn gespeichert hat, sieht nur der Passwortmanager. Falls die Bestätigung fehlt, zuerst den Login in 1Password prüfen und die Anmeldung in einem privaten Safari-Tab testen. Den bisherigen Zugang bis zum erfolgreichen Test behalten.

**Übersicht** startet mit **Alle**. Jede Karte zeigt Name und Kundennummer, MAC-Adresse oder Kennung, Telefon, Serviceende und Zahlungsstatus. Bei fehlenden Angaben wird das Feld gekennzeichnet. **Unbekannt** bleibt ein eigener Zahlungsstatus. Beim Antippen öffnen sich die weiteren Angaben und Aktionen, auf Tablets neben der Liste. Die Monatsleiste zeigt die im Monat erfassten Eingänge und die noch unbezahlten, in diesem Monat fälligen Zeiträume. Antippen öffnet den Report.

Unter **Kunden → Filter, Export & Sammelaktionen** bleiben die erweiterten Werkzeuge und der manuelle Kontaktabgleich erreichbar. Kassierer sehen ausschließlich ihre eigenen offenen Kunden. Änderungen am Kommentar zuerst speichern, dann den angezeigten Servicezeitraum prüfen und die Zahlung bestätigen.

Die App benötigt eine Verbindung. Der Service Worker zeigt bei einem fehlgeschlagenen Seitenaufruf einen allgemeinen Offline-Hinweis. Er speichert keine Kundendaten und stellt keine Zahlungen in eine Warteschlange. Nach einem Verbindungsabbruch den Zahlungsstatus neu laden und prüfen.

Das reguläre Serverupdate gleicht die optionale Passkey-Registrierung mit Keycloak ab. Beim Serverumzug die bisherige öffentliche Anmeldedomain beibehalten, damit eingerichtete Passkeys für sie gültig bleiben.

## Lokal unter Windows starten

Node.js ab 26.15.1 aus der 26er-Reihe und npm verwenden. Die Befehle im **inneren Projekt** ausführen.

```powershell
cd C:\Users\Maki\Documents\KundenDaten\kundenverwaltung\kundenverwaltung
npm ci
npm run setup
npm run migrate
npm run dev:full
```

http://localhost:3000 öffnen. Ausschließlich localhost verwenden, damit OIDC, Origin und Cookies übereinstimmen. dev:full startet den echten lokalen Keycloak mit portabler Java-Laufzeit, Next.js und Worker im Hintergrund. Beim ersten Lauf benötigt es Internet für überprüfte Java-/Keycloak-Downloads. Bestehende persönliche Konten bleiben erhalten. Ein neuer persönlicher lokaler Erstzugang steht ausschließlich in **.runtime/dev-access.txt**; Passwort nicht protokollieren oder weitergeben. Beim ersten Login Passwort ändern und Authenticator einrichten. Es gibt keinen Authentifizierungs-Bypass.

Die Anmeldung erscheint im Kundenraum-Design unter derselben Origin /auth. Passwort und OTP verarbeitet weiterhin Keycloak. Geschützte interne Links führen nach erfolgreicher Anmeldung zur ursprünglichen Seite. Kunden werden vor Authentifizierung weder geladen noch angezeigt. Bei nicht erreichbarem Provider erscheint eine verständliche Fehlerseite mit erneutem Anmeldestart.

.runtime/processes.json enthält die eigenen Prozess-IDs; Logs stehen in .runtime/web.log, keycloak.log und worker.log. Der portable Starter ist ausschließlich für lokale Entwicklung. Auf Linux die [Serveranleitung](docs/SERVER.md) mit **compose.server.yml** verwenden; die ältere docker-compose.yml ist keine Produktionskonfiguration.

## Benutzer und Rechte

Einstellungen → Login-Konten → **Benutzer anlegen**: Benutzername, Rolle und initiales Passwort (mindestens 15 Zeichen). Die nächste Anmeldung verlangt ein eigenes Passwort; OTP gilt gemäß Rollen- und IP-Regel. **Passwort neu setzen** verwendet ein temporäres Passwort und widerruft bestehende Sitzungen; OTP bleibt erhalten. Passwörter erscheinen weder in Antworten noch Auditdaten. Keine öffentliche Registrierung, kein Einladungsversand erforderlich.

| Funktion | Mitarbeiter | Administrator |
|---|---|---|
| Kunden lesen/anlegen/bearbeiten/verlängern, Zahlung ändern | Ja | Ja |
| Import prüfen/freigeben, Reports | Ja | Ja |
| Massenaktion bezahlt | Ja | Ja |
| Google Kontakte manuell abgleichen oder alle Kontakte als VCF exportieren | Nein | Ja |
| Privaten Telegram-Hauptbot verknüpfen und freigeben | Nein | Ja |
| Löschen mit Bestätigung | Nein | Ja |
| WhatsApp-Massenversand, Integrationen, Testversand | Nein | Ja |
| Login-Konten, Audit-/Versandprotokolle | Nein | Ja |

Marko, Mirko und Satem sind Servicezuordnungen und verleihen keine Berechtigung. Jeder API-Aufruf prüft serverseitig Authentifizierung und Rolle; Administratoren benötigen MFA-ACR 2. Der mitgelieferte Realm verlangt Passwort und, außer für Kassierer oder ausdrücklich freigegebene öffentliche Proxy-IPs, OTP.

## Kunden und Import

Neue Kundennummern werden serverseitig als sechs Zeichen A–Z/0–9 erzeugt, per UNIQUE gesichert und bei Kollision erneut versucht. Bestehende Nummern bleiben erhalten. Servicezeiten sind reine Kalenderdaten; Monatsende wird gekappt (31.01.2026 + 1 Monat = 28.02.2026). Importierte Enddaten bleiben bei anderen Änderungen erhalten. Verlängerungen bewahren den bisherigen Zeitraum samt Zahlungsstatus; Fälligkeit ist bei neuen Zeiträumen Servicebeginn plus ein Kalendermonat.

Telefon akzeptiert lokale und internationale Schreibweisen. Einstellungen → Standardland steht zunächst auf AT. Eindeutige Nummern werden international gespeichert; unklare Eingaben bleiben als Stammdaten erhalten und werden vom Versand ausgeschlossen. **MAC-Format prüfen** speichert den Modus pro Kunde; ohne Prüfung bleiben freie Kennungen einschließlich Groß-/Kleinschreibung in derselben Spalte erhalten.

Die Kundenliste zeigt Telefon, Zahlungs- und Servicestatus getrennt. Je Zeile bezahlt setzen oder mehrere Konten auswählen; Seitenauswahl und Anzahl sind sichtbar. Massenaktionen verlangen eine Vorschau/Bestätigung und zeigen erfolgreich/übersprungen/fehlgeschlagen. Bereits bezahlte Zeiträume bleiben unverändert.

Ein gemeinsamer Import verarbeitet CSV und XLSX. Pflicht: **Name und MAC-Adresse**; Serviceende ist optional. Unterstützte optionale Spalten und genaue Formate stehen direkt im Dialog und in der [Server-/Importanleitung](docs/SERVER.md#7-gemeinsamer-csv-xlsx-import). [CSV-Vorlage](public/examples/import-vorlage.csv), [Excel-Vorlage](public/examples/import-vorlage.xlsx) enthalten fiktive Daten. UTF-8; Semikolon/Komma (auch Tab) erkannt; Datum optional als TT.MM.JJJJ oder echte Excel-Datumszelle. Telefon/PLZ als Text erfassen.

Name und MAC/Kennung dienen **gemeinsam** dem Abgleich; freie Kennungen unterscheiden Groß-/Kleinschreibung, Namen nicht. Vorschau: Bereits vorhanden, Serviceende geändert, Neu, Prüfung erforderlich. Fehlende/mehrdeutige Identitäten erfordern Korrektur oder manuelle Zuordnung. Neue Konten benötigen aktive Auswahl und Freigabe. Leere optionale Felder überschreiben nichts; zwei Pflichtspalten reichen für Neuanlagen mit Unbekannt/zu ergänzen. Zahlungswahl bei Änderungen standardmäßig beibehalten. Erneute Daten erzeugen keine Duplikate/zusätzlichen Zeiträume. Versionskonflikte verlangen eine neue Vorschau.

## Notizen und Mehrfachauswahl

Im Kundenblatt zeigt **Notizen** die neuesten Einträge zuerst. Schreibe einen Kommentar und drücke **OK**. Jeder Eintrag erhält den Namen des angemeldeten Benutzers und die Wiener Ortszeit. Alte Freitexte bleiben als Bestandseintrag erhalten. Administratoren können einzelne Notizen nach Bestätigung löschen. Bei neuen Rundenkommentaren entfernt das auch den Eintrag am jeweiligen Stopp.

Zum gemeinsamen Löschen unter **Kunden** die gewünschten Konten markieren, **Auswahl löschen** wählen und die Liste mit Nummern und Namen prüfen. Am Handy zuerst **Filter, Export & Sammelaktionen** öffnen. Nur Administratoren dürfen löschen. Sobald sich ein ausgewähltes Konto seit der Auswahl geändert hat, bricht die gesamte Löschung ab. Bereits exportierte oder synchronisierte Kontakte bleiben erhalten.

## Telegram-Steuerung

Unter **Einstellungen → Telegram-Steuerung** kannst du den vorhandenen Hauptbot mit deinem Administratorkonto verbinden. Die Steuerung startet ausgeschaltet. Sende nach der Verknüpfung eine Kundennummer oder MAC-Adresse für die Kundenkarte. Mit `K14215 +12` bereitest du eine Verlängerung vor, mit `/neu` erfasst du einen Kunden und mit `/report` öffnest du den Monatsreport.

Änderungen brauchen standardmäßig eine 15-minütige Freigabe und immer eine Bestätigung im privaten Chat. Die Einstellungen für Tagesberichte und den Kassierer-Bot bleiben unabhängig. Die [Anleitung zur Telegram-Steuerung](docs/TELEGRAM-CONTROL.md) erklärt die Einrichtung und alle Befehle.

## Kontakte auf Samsung und Android

Öffne als Administrator **Kunden → Google Kontakte** und [verbinde einmalig dein Google-Konto](docs/GOOGLE-CONTACTS.md). Wähle **Vorschau erstellen**. Du kannst alle vorgesehenen Änderungen aufklappen. Erst **Jetzt synchronisieren** überträgt neue oder geänderte Kontakte in dein Google-Konto. Die Übertragung läuft nur in diese Richtung und hat keinen Zeitplan. Vorhandene private Kontakte werden übersprungen. Kundenraum löscht keine Google-Kontakte.

Die Synchronisierung des Galaxy mit Google hat eine eigene Einstellung. Für vollständig manuellen Betrieb schalte dort die Kontaktsynchronisierung aus und ziehe zum Abrufen in Google Kontakte die Liste nach unten. [Google erklärt die Einstellung für Samsung](https://support.google.com/contacts/answer/2753077?co=GENIE.Platform%3DAndroid&hl=de).

### Kontaktdatei ohne Google-Verbindung

1. Öffne als Administrator **Kunden → VCF**. Ein Klick lädt eine gemeinsame VCF-Datei aus dem gesamten Kundenbestand herunter. Filter, Auswahl und aktuelle Seite spielen keine Rolle.
2. Öffne die Datei auf deinem Galaxy unter **Eigene Dateien → Downloads** mit **Kontakte**. Wähle den gewünschten Speicherort und bestätige den Import. [Samsung beschreibt den Import aus einer VCF-Datei](https://www.samsung.com/ch/support/mobile-devices/wie-kann-ich-meine-kontakte-auf-einem-google-konto-kopieren/).

Der Kontakt heißt zum Beispiel `K14215 - 02:11:22:33:44:55`. Bei deaktivierter MAC-Prüfung steht die freie Kennung im Namen, etwa `K14215 - Wien.Aa12`. Das gilt für die VCF-Datei und für den manuellen Google-Abgleich. Prüfe deshalb, ob die Kennung im Telefonbuch sichtbar sein darf. Bei einer gemeinsamen Handynummer stehen alle zugehörigen Konten im selben Kontakt. Ohne verwertbare Kennung erscheint nur die Kundennummer. Kundenname und Notizen bleiben in Kundenraum. Bei lokalen Telefonnummern gilt das eingestellte Standardland. Die Meldung nach dem Download zeigt, wie viele Konten ohne gültige Handynummer übersprungen wurden.

Die Datei enthält die Telefonnummern im Klartext. Bewahre sie geschützt auf und lösche sie nach dem Import, sobald du sie nicht mehr brauchst. Ein erneuter Import kann doppelte Kontakte erzeugen.

## Datenbank und Migration

Ohne DATABASE_URL: SQLite unter DATABASE_PATH, standardmäßig data/kunden.sqlite; keine Datei auf Netzlaufwerken und keine verteilten Schreibinstanzen. Mit DATABASE_URL: PostgreSQL mit pg-Pool, explizitem Schema und serialisierten Geschäftsänderungen. Serverdaten werden als DATE gespeichert, keine Zeitzonen-Umdeutung.

```powershell
npm run migrate
npm run snapshot:sqlite -- --output transfer/kunden.sqlite
```

Vor Bestandsmigration Web/Worker stoppen und eine geprüfte Sicherung erstellen. SQLite-Migrationen sichern bestehende Dateien vor v2/v4, übernehmen Kundennummern, Stammdaten und Zahlungszeiträume, entfernen gezielt die alten Kundenfelder Erstellungsdatum und Art bezahlt. Technische Audittimestamps bleiben. v3 ergänzt Importbelege, v4 MAC-Modus, Standardland, Rücksprung und Massenfreigaben. Kein Löschen anderer Zahlungsinformationen. Historisch ungültige MAC-Werte werden zur Prüfung im Kommentar erhalten.

PostgreSQL-Migrationen: migrations/postgres. **npm run migrate** vor den Schreibdiensten ausführen. SQLite→PostgreSQL über npm run migrate:sqlite-to-postgres nur auf leerem Ziel; genaue Schritte und Rücksicherung in [SERVER.md](docs/SERVER.md). Persönliche Keycloak-Konten werden separat im Identity-DB-Backup erhalten. Vorschauen und Sitzungen sind absichtlich nicht übertragbar.

## API und spätere iOS-App

[API-Anleitung](docs/API.md), [OpenAPI](docs/openapi.json), live /api/v1/openapi.json. Kunden, Suche, kombinierte Filter, Pagination, Details/Änderungen, Verlängerung/Zahlung, Reports, Import und Massenaktionen liegen unter /api/v1. Schreibende Browseraufrufe benötigen Sitzung, passenden Origin und X-CSRF-Token. Native Clients verwenden Bearer-Access-Tokens mit Zielgruppe kundenraum-api und aktiver Introspection.

Der vorbereitete öffentliche Client **kundenraum-ios** bleibt deaktiviert. Vor Aktivierung: echte Bundle-ID/Universal-Link-Redirect registrieren, exakte Redirect-URI und Logout-Ziele erlauben, API-Audience und mitgelieferten MFA-Flow prüfen. Authorization Code + PKCE S256 über ASWebAuthenticationSession/Systembrowser, kein Clientsecret oder Passwortgrant. Access-/Refresh-Tokens ausschließlich im iOS-Schlüsselbund, Refresh-/Logout-/Widerrufspfad implementieren. Keine native App in diesem Projekt.

## Benachrichtigungen

Alle Produktivschalter standardmäßig aus. Offizielle WhatsApp Business Platform, genehmigte Vorlage und dokumentierte Einwilligung erforderlich. .env benötigt WHATSAPP_API_VERSION, TOKEN, PHONE_ID, TEMPLATE, LANGUAGE und feste TEST_NUMBER. Testversand verwendet ausschließlich die Testnummer und funktioniert unabhängig vom Produktivschalter. Massenversand nutzt dieselben aktuellen Prüfungen und protokollierten eindeutigen Sendungen; unklare Resultate verlangen manuelle Prüfung vor Wiederholung.

Der normale Telegram-Bot verwendet `TELEGRAM_BOT_TOKEN` und die private `TELEGRAM_CHAT_ID`. Zusätzlich zu den Tagesberichten erhält der Hauptbenutzer sofort eine [Zahlungsbestätigung](docs/CASHIER-TELEGRAM.md#zahlungsbestätigung-für-den-hauptbenutzer) mit Name, MAC-Adresse oder Kennung und Zeitpunkt, wenn ein Kassierer einen Kunden auf **Bezahlt** setzt. Beide Funktionen verwenden den bestehenden Telegram-Schalter und die Zeitzone Europe/Vienna. [Einrichtung](docs/SERVER.md#versand-einrichten).

**Monatlicher CSV-Report** unter **Einstellungen → Benachrichtigungen → Telegram → Unbezahlte Kunden**. Den 1., 15. oder letzten Monatstag wählen, den Telegram-Produktivversand aktivieren und speichern. Der Hauptbot sendet zur ersten täglichen Versandzeit eine CSV mit allen unbezahlten Zeiträumen, die im laufenden Monat fällig sind. Mit **Aktuelle CSV herunterladen** kannst du die Datei vorab prüfen. Der Monatsversand ist anfangs ausgeschaltet. [Details zum Monatsreport](docs/WORKFLOWS.md#monatlicher-csv-report)

Für Kassierer gibt es einen eigenen Bot unter **Einstellungen → Kassierer-Telegram**: Token, Aktivierung, tägliche Versandzeit und persönlicher Chat je Kassierer werden dort verwaltet. Jede neue Kundenzuweisung und die tägliche Anzahl noch nicht bezahlter Kunden werden mit dem Kassierernamen gemeldet. Der Ablauf-Bot bleibt getrennt. [Einrichtung und Versandverhalten](docs/CASHIER-TELEGRAM.md).

**Einstellungen → Versionen** zeigt die gemessenen Laufzeiten und Datenbankversionen sowie npm-, Go-, Java- und Container-Versionen mit ihrer Quelle. Suche und Filter helfen beim Abgleich mit CVE-Meldungen; Build-Vorgaben sind ausdrücklich gekennzeichnet.

## Prüfen und betreiben

```powershell
npm run api:export
npm run check
npm run build
npm test
npm audit
```

Für isolierte Builds neben laufendem Devserver NEXT_DIST_DIR=.next-verify setzen; denselben Wert für HTTP-Tests verwenden. Tests verwenden ausschließlich fiktive Daten und separate temporäre Datenbanken. [Prüfprotokoll](docs/VERIFICATION.md) und [ASVS-Kontrollen](docs/SECURITY.md) unterscheiden lokale Nachweise und ausstehende Zielserver-/Integrationsprüfungen. HTTPS, Domain, Backups und echte Versandzugänge müssen für Produktion eingerichtet werden.

## Erweiterung 0.3: Domainwechsel, Aktualisierungsimport und Backups

Server-.env verwendet APP_DOMAIN als einzige öffentliche Hosteinstellung. Caddy, App-URL und Issuer werden zur Laufzeit daraus abgeleitet. Bei einem Domainwechsel Container neu erstellen und den vorhandenen Keycloak-Client über identity-config abgleichen; kein Build und keine Schema-Migration. Exakte DNS-/HTTPS-/Callback-Schritte: [Serveranleitung](docs/SERVER.md#domain-nachträglich-wechseln--ohne-build-oder-datenbankmigration).

Der Import bietet Nur bestehende Kunden aktualisieren mit Einzelzustimmung für MAC-/Kennungswechsel. Kein Treffer legt nichts an. [Beispiel-CSV](public/examples/bestehende-kunden-aktualisieren.csv). Die Kundenliste hat einen kompakten Geldschein-/Häkchenbutton Als bezahlt markieren für unbezahlte/unbekannte aktuelle Zeiträume.

Für einen **[Serverwechsel mit allen Konten und 2FA](docs/SERVER-TRANSFER.md)** bündelt `sudo bash scripts/server-transfer.sh create` beide Datenbanken, die Serverkonfiguration, Zertifikate und laufende Docker-Images in einer verschlüsselten Datei. Die Anleitung steht auch unter **Einstellungen → Datenbank-Backup**.

Der dortige Web-Download sichert ausschließlich die Kundendatenbank als PostgreSQL-Custom-Dump. Temporäre Dateien laufen nach 15 Minuten ab. Download, Zugriffsschutz, Ablauf und Restore werden bei vorhandenen PostgreSQL-/Caddy-Binaries in tests/backup-postgres.test.ts gegen echte Prozesse geprüft. TEST_PG_BIN und TEST_CADDY_BINARY können eigene Testinstallationen benennen. Ohne diese Binaries wird dieser Integrationstest ausdrücklich übersprungen.

## Erweiterung: einfacher HTTPS-Assistent und flexible Fälligkeiten

Öffentliche Domain direkt am Linux-Server mit sudo ./scripts/configure-domain.sh einrichten. APP_DOMAIN, HTTPS_ENABLED und ACME_EMAIL sind zentral; Caddy verwendet ausschließlich Let’s Encrypt, Zertifikate bleiben im Volume. Der Assistent prüft DNS, fragt vor Änderungen, sichert .env, aktualisiert nur betroffene Dienste und prüft Zertifikatsablauf/Login-Origin. --acme-env staging für wiederholte Tests, --restore SICHERUNG für Rückkehr. [Alle kopierbaren Schritte](docs/DOMAIN.md).

Der Schnellzugriff **Serviceende** zeigt abgelaufene Services und alle Laufzeiten, die heute oder in den nächsten 15 Tagen enden. Er berücksichtigt nur aktuelle Zeiträume und sortiert nach Serviceende. Unter **Kunden → Weitere Filter → Abgelaufen** lassen sich die abgelaufenen Services einzeln anzeigen. Im Kundenblatt kann man verlängern oder als Administrator nach Bestätigung löschen.

Der Import benötigt nur Name und MAC-Adresse. Fehlendes/leeres Serviceende erhält bei Bestandskunden das Datum und bleibt bei neuen Kunden leer. Im Aktualisierungsmodus funktionieren eindeutige Treffer über Name oder Kennung; Datum, Name und MAC benötigen getrennte Freigaben. Serviceende erstmals setzen wird ausdrücklich angezeigt. [Aktuelle Importanleitung](docs/SERVER.md#7-gemeinsamer-csv-xlsx-import).

## Aktuelle Erweiterungen

[Installation und Betrieb: 60-Minuten-Sitzung, zwei Telegram-Zeiten, Backup-Wiederherstellung, IP-Ausnahmen und Kassierer](docs/WORKFLOWS.md). Die Docker-Abnahme bleibt bis zur manuellen Freigabe lokal; erst danach committen und pushen.
