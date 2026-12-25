# Kundenraum mit Telegram bedienen

Die Telegram-Steuerung verwendet den vorhandenen **Hauptbot**. Sie ist nach dem Update ausgeschaltet. Der separate Kassierer-Bot, die Google-Kontakte und die Einstellungen für den täglichen Versand bleiben unabhängig.

## Einmalig verbinden

1. Öffne in Telegram den privaten Chat mit dem normalen Bot für deine Ablaufmeldungen und sende `/start`. Solange die Steuerung aus ist, bleibt der Bot stumm.
2. Melde dich als Administrator in Kundenraum an und öffne **Einstellungen → Telegram-Steuerung**. Für Verknüpfung, Schreibfreigabe und Rechteänderungen darf die Anmeldung höchstens fünf Minuten zurückliegen. Bei Bedarf führt dich **erneut anmelden** zurück zu diesem Bereich.
3. Vergleiche die letzten vier Stellen der angezeigten Chat-ID mit deinem Hauptchat und wähle **Anfrage an Telegram senden**.
4. Bestätige im privaten Telegram-Chat innerhalb von fünf Minuten **Verknüpfung bestätigen**. Lehne Anfragen ab, die du selbst nicht gestartet hast.
5. Nun kannst du `/start` senden. Unter **Berechtigungen** kannst du Funktionen abschalten. Die Suche ist Voraussetzung für Verlängerungen und Zahlungsänderungen.
6. Zum Schreiben wähle in Kundenraum **Für 15 Minuten freigeben**. **Jetzt sperren** beendet die Frist sofort. Wer die zeitliche Begrenzung ausdrücklich ausschaltet und speichert, kann über den verknüpften Telegram-Zugang jederzeit eine Änderung bestätigen.

Es kann immer nur eine persönliche Administratorverknüpfung bestehen. **Verbindung trennen** oder `/sperren` entzieht sofort den Bot-Zugriff. Das beendet die Steuerung auch im Modus ohne Zeitlimit. Andere Administratoren können die Verbindung im Notfall ebenfalls trennen. Der normale Benachrichtigungsversand bleibt davon unberührt.

## Unterwegs

Ersetze die Beispieldaten durch deine Kundennummer oder MAC-Adresse.

| Nachricht | Ergebnis |
| --- | --- |
| `/start` oder `/hilfe` | Persönliches Menü und verfügbare Befehle |
| `K14215` | Kundenkarte mit Zeitraum, Anbieter und Zahlung |
| `02:11:22:33:44:55`, `02-11-22-33-44-55` oder `021122334455` | Suche nach der genauen MAC-Adresse |
| `K14215 - 02:11:22:33:44:55` | Suche mit dem Kontaktnamen aus dem Android-Export |
| `K14215 +12` | Verlängerung um zwölf Monate vorbereiten |
| `K14215 bezahlt` oder `K14215 offen` | Aktuellen Zahlungsstatus prüfen und ändern |
| `K14215 historie` | Aktuelle und frühere Servicezeiträume mit Zahlungsdatum |
| `/neu` | Kundendaten in einem geführten Dialog eingeben |
| `/heute` | Heute ablaufende aktuelle Servicezeiträume |
| `/offen` | Aktuell als unbezahlt markierte Kundenkonten |
| `/report` | Monatsreport mit Monatswechsel, offenen Posten und Kassiererübersicht |
| `/abbrechen` | Laufende Eingaben und Bestätigungen verwerfen |
| `/sperren` | Persönliche Telegram-Steuerung trennen |

Auch freie Kennungen werden exakt gesucht. Groß- und Kleinschreibung bleiben bei diesen Kennungen relevant. Bei mehreren Treffern, etwa einer gemeinsam genutzten MAC-Adresse, wählst du zuerst den richtigen Kunden aus. Der Bot führt einen mitgeschickten Zusatz wie `+12` bei Mehrdeutigkeit nicht aus.

### Verlängern und kassieren

1. Wähle auf der Kundenkarte **Verlängern** und eines der Pakete für 1, 6, 7, 12 oder 14 Monate. Bei `K14215 +12` ist die Laufzeit schon gewählt.
2. Prüfe Beginn, Ende und Fälligkeit. Der neue Zeitraum beginnt am bisherigen Ende oder bei abgelaufenem Service heute. Maßgeblich ist die Zeitzone Europe/Vienna.
3. Wähle **Unbezahlt** oder **Status übernehmen** und bestätige die angezeigte Verlängerung. Der vorherige Zeitraum bleibt in der Historie.
4. Wenn du jetzt Geld erhältst, kannst du den neuen Zeitraum zuerst als **Unbezahlt** anlegen und dann **Als bezahlt markieren** bestätigen. Ein übernommener Status „Bezahlt“ ist kein neuer Zahlungseingang. **Wieder öffnen** entfernt das Zahlungsdatum des aktuellen Zeitraums.

### Tägliche Ablaufmeldung

Der Hauptbot sendet die Übersicht als normale Textnachricht ohne Schaltflächen. Sie zeigt **Läuft demnächst ab**, **Läuft heute ab** und **Abgelaufen**. Leere Gruppen entfallen. Pro Kunde siehst du Kundennummer, Name, Anbieter und Serviceende.

Unter **Einstellungen → Benachrichtigungen → Telegram** legst du die Versandzeit in Wiener Zeit und den Vorlauf für „Demnächst“ fest. Für eine Nachricht pro Tag lässt du die zweite Versandzeit ausgeschaltet. Bei aktiver Telegram-Steuerung öffnest du die einzelnen Listen über `/start`.

### Kunden anlegen

Sende `/neu`. Gib Name und MAC-Adresse ein oder wähle **Freie Kennung verwenden**. Der Bot fragt Anbieter, Zuordnung, Paket, Servicebeginn, optional die Telefonnummer und den Kassierer sowie den Zahlungsstatus ab. Unter **Korrigieren** kannst du einzelne Angaben vor dem Speichern ändern. Erst **Kunden anlegen** erzeugt die Kundennummer und den Zeitraum. Der manuelle Google-Abgleich bleibt ein gesonderter Schritt.

### Report richtig lesen

**Kassiert im Monat** zählt tatsächliche Zahlungseingänge nach hinterlegtem Zahlungsdatum. **Fällig im Monat** teilt die in diesem Monat fälligen Zeiträume einschließlich früherer Zeiträume nach Zahlungsstatus auf. Der Prozentsatz bezieht sich auf diese Fälligkeiten. **Nach Kassierer** verwendet die heutige Zuordnung. Verlängerungen und Neuanlagen werden anhand der protokollierten Aktionen gezählt. Frühere offene Zeiträume öffnen die Historie, damit eine Zahlung nicht versehentlich dem aktuellen Zeitraum zugeordnet wird.

## Betrieb und Schutz

- Der Server nutzt `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `SESSION_ENCRYPTION_KEY` und die bestehende Anwendungsadresse. Wenn der normale private Bot schon funktioniert, brauchst du keinen weiteren Token. Der Worker muss mit dem gleichen Stand und den gleichen Zugangsdaten wie der Webdienst laufen.
- Zum Update gehören PostgreSQL-Migration 008 bzw. SQLite-Schema 11. Die Telegram-Verknüpfung, laufende Freigaben und Dialoge werden bei Datenbankwiederherstellung und Servertransfer verworfen. Richte sie danach erneut ein. Bei einem normalen Update bleiben gültige Verknüpfungen erhalten.
- Der Worker nutzt [Telegram Long Polling](https://core.telegram.org/bots/api#getupdates) parallel zu den Versandaufgaben. Ein anderer Empfänger oder Webhook kann den Empfang blockieren. Kundenraum entfernt keine fremden Webhooks. Bei einem Konflikt prüfe, ob noch eine andere Installation denselben Hauptbot abfragt.
- Der Bot akzeptiert nur den konfigurierten privaten Absender und Chat. Gruppen und erkennbare Weiterleitungen werden ignoriert. Kundendaten in Chatnachrichten werden über Telegram übertragen. Sende keine Passwörter oder Einmalcodes.
- Entwürfe und Schaltflächen werden auf dem Server verschlüsselt gespeichert. Für Eingaben und Bestätigungen gilt pro Schritt eine Frist von fünf Minuten. Speichern der Rechte, Sperren einer Freigabe und Trennen machen laufende Aktionen ungültig.
- Das Änderungsprotokoll hält fest, welcher Administrator welche Änderungen vorgenommen hat. Bestätigung und Datenänderung erfolgen in einer Transaktion. Bei einem Verbindungsabbruch kann eine Buchung schon gespeichert sein. Öffne die Kundenkarte und prüfe die Historie, bevor du erneut buchst.
