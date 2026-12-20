# Persönlicher Telegram-Bot für Kassierer

Unter **Einstellungen → Kassierer-Telegram** richtet ein Administrator den Bot vollständig über die Oberfläche ein. Der bisherige Bot für Ablaufmeldungen bleibt getrennt und unverändert konfiguriert.

1. In Telegram bei [BotFather](https://t.me/BotFather) mit `/newbot` einen eigenen Bot erstellen. Dessen Token in **Separater Telegram-Bot-Token** einfügen und speichern; der Kassierer-Bot kann dabei ausgeschaltet bleiben.
2. Jeder Kassierer öffnet den neuen Bot und sendet `/start`. Telegram erlaubt einem Bot nicht, einen persönlichen Chat von selbst zu beginnen.
3. **Gestartete Chats laden** anklicken. Den richtigen persönlichen Chat dem jeweiligen aktiven Kassiererkonto zuordnen; alternativ die positive Chat-ID direkt eintragen. Gruppen und mehrfach zugeordnete Chat-IDs sind nicht erlaubt.
4. Versandzeit wählen, **Kassierer-Bot aktivieren** einschalten und **Kassierer-Bot speichern** anklicken. Eine leere Chat-ID lässt diesen Kassierer ohne Telegram-Nachrichten.
5. Optional mit **Test an …** die Zuordnung prüfen. Ein Test ist auch bei ausgeschaltetem Bot möglich und sendet ausschließlich in den zuvor gespeicherten persönlichen Chat. Noch nicht gespeicherte Änderungen müssen zuerst gespeichert werden.

Der Token wird mit AES-256-GCM und dem bestehenden serverseitigen Sitzungsschlüssel verschlüsselt gespeichert. Er wird weder beim Laden der Einstellungen zurückgegeben noch im Audit- oder Versandprotokoll ausgegeben. Ein leeres Tokenfeld behält den gespeicherten Token bei. Die Option zum Entfernen löscht ihn und deaktiviert den Bot. Ein Bot mit derselben Telegram-Bot-ID wie der konfigurierte Ablauf-Bot wird abgewiesen.

## Zahlungsbestätigung für den Hauptbenutzer

Markiert ein Kassierer einen zugewiesenen Kunden als **Bezahlt**, erhält der Hauptbenutzer über den normalen Telegram-Bot eine Nachricht. Bei bereits aktivierten Tagesberichten ist alles eingerichtet. Ziel ist der private Chat aus `TELEGRAM_CHAT_ID`, gesendet wird mit `TELEGRAM_BOT_TOKEN`. Der Schalter unter **Einstellungen → Benachrichtigungen → Telegram** steuert die Tagesberichte und Zahlungsbestätigungen gemeinsam. Der Kassierer-Bot darf ausgeschaltet sein.

> ✅ **Zahlung bestätigt**
>
> Kunde: **Max Beispiel**<br>
> MAC-Adresse: `02:10:20:30:40:50`<br>
> Bezahlt am 18.12.2026 um 17:45 Uhr

Bei Konten mit freier Kennung zeigt die Nachricht die Kennung. Maßgeblich sind der gespeicherte Kundenname, die MAC-Adresse oder Kennung und der Zeitpunkt der Statusänderung in **Europe/Vienna**. Änderungen durch Administratoren, Mitarbeiter und Importe sowie wiederholte Klicks auf eine bereits erfasste Zahlung erzeugen keine Nachricht.

Die App speichert den Auftrag mit der Zahlung und startet den Versand nach dem Speichern. Der Worker übernimmt offene Aufträge beim nächsten Lauf. Der Text wird beim Übernehmen des Auftrags entfernt. Im Versandprotokoll steht **Telegram · Zahlung**. Die Zahlung bleibt auch bei einem Versandfehler gespeichert. Unklare Zustellungen werden nicht automatisch wiederholt. Abschalten oder Wiederherstellen verwirft ausstehende Bestätigungen.

Für bestehende Installationen die [Serveraktualisierung](UPDATE.md) mit PostgreSQL-Migration 005 ausführen. Lokal verwendet SQLite Schema 8.

## Nachrichten an Kassierer

Bei einer neuen oder geänderten Kundenzuweisung:

> Kundenraum · Kassierer Maria
>
> User zugewiesen. Bitte Portal kontrollieren.

Einmal täglich zur eingestellten Uhrzeit, Zeitzone **Europe/Vienna**:

> Kundenraum · Kassierer Maria
>
> Tagesübersicht 19.11.2026: 5 Kunden sind noch nicht als bezahlt markiert.
> Bitte Portal kontrollieren.

Gezählt werden ausschließlich die aktuellen, diesem Kassierer zugewiesenen Servicezeiträume mit Status Unbezahlt oder Unbekannt, genauso wie im Kassiererportal. Auch bei 0 offenen Kunden wird die tägliche Nachricht gesendet. Der Kassierer-Bot überträgt keine Kundennamen, MAC-Adressen oder Telefonnummern.

## Verarbeitung und Fehler

Zuweisung und Versandauftrag werden in derselben Datenbanktransaktion gespeichert. Nach erfolgreichem Speichern startet der Webprozess den Versand im Hintergrund; der vorhandene Worker verarbeitet noch ausstehende Aufträge zusätzlich mindestens einmal pro Minute. Ein inzwischen entfernter, neu zugewiesener oder gesperrter Kassierer erhält keine alte ausstehende Zuweisungsmeldung. Normale Stammdatenänderungen ohne Wechsel des Kassierers erzeugen keine Meldung.

Der Tagesbericht wird je lokalem Datum und Kassierer genau einmal beansprucht. Parallele Worker und die doppelte Stunde bei der Zeitumstellung erzeugen dadurch keine doppelten Tagesberichte. Bei einem unklaren Netzwerkergebnis erfolgt keine automatische Wiederholung, weil Telegram die Nachricht schon angenommen haben könnte. Im Versandprotokoll steht dann **Unklar – prüfen**. Vor einem manuellen Test oder erneuten Versand den persönlichen Chat prüfen. Fehler des Kassierer-Bots schalten den Ablauf-Bot nicht ab.

Schemaaktualisierung: PostgreSQL-Migration 004, SQLite-Schema 7. Bestehende Installationen beginnen mit ausgeschaltetem Kassierer-Bot und ohne Token oder Chatzuordnung. Web und Worker benötigen denselben bereits vorhandenen SESSION_ENCRYPTION_KEY; Compose reicht ihn an beide Prozesse weiter. Das normale Serverupdate führt die Migration aus. Backups enthalten die verschlüsselten Bot-Einstellungen; bei einem Serverwechsel den Schlüssel erhalten oder den Token neu in der Oberfläche speichern. Ausstehende Kassierer-Aufträge aus einem zurückgespielten Backup werden verworfen, damit alte Meldungen nicht erneut verschickt werden.

## Komponenten-Versionen

**Einstellungen → Versionen** zeigt gemessene Node-/OpenSSL-/Datenbank-/Betriebssystemversionen, installierte npm-Pakete und den vorgesehenen Container-, Java- und Go-Stand. Die Suche schließt auch transitive Pakete ein. Der Schalter für transitive Abhängigkeiten zeigt das vollständige npm-/Go-/Keycloak-Inventar. Nicht installierte plattformspezifische npm-Pakete sind ausdrücklich als Lockdatei-Einträge markiert.

Containerangaben sind Build-Vorgaben und keine Fernabfrage der laufenden Nachbarcontainer. Die Oberfläche führt keinen automatischen CVE-Scan aus. Beim Wechsel der Keycloak-Version das geprüfte Inventar mit `node scripts/export-keycloak-components.mjs KEYCLOAK_HOME` erneuern; Sicherheitsmanifest-Versionen werden darübergelegt.

Referenzen: [Telegram Bot API](https://core.telegram.org/bots/api), [Bot-Erstellung und Funktionen](https://core.telegram.org/bots/features#botfather).
