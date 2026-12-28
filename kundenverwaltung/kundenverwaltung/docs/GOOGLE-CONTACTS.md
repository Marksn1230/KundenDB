# Kundenkontakte manuell mit Google und Samsung abgleichen

Du entscheidest bei jedem Abgleich, wann Kundenraum Daten an Google sendet. Der Weg ist **Kundenraum → Google Kontakte → Samsung**. Änderungen in Google fließen nicht zurück in die Kundendatenbank. Kundenraum hat dafür weder einen Zeitplan noch einen Hintergrunddienst.

## Einmalig mit Google verbinden

Du brauchst Administratorrechte in Kundenraum und ein Google-Konto auf dem Galaxy. Ein separates Google-Konto für Kundenkontakte erleichtert die Trennung von privaten Nummern. Für den Server brauchst du eine öffentliche HTTPS-Adresse. Bei lokaler Entwicklung funktioniert auch die Loopback-Adresse.

1. Öffne in Kundenraum **Kunden → Google Kontakte**. Kopiere die angezeigte Weiterleitungs-URI. Sie endet auf `/auth-google-kontakte`.
2. Erstelle oder wähle in Google Cloud ein Projekt und aktiviere die [Google People API](https://console.cloud.google.com/apis/library/people.googleapis.com).
3. Richte in der [Google Auth Platform](https://console.cloud.google.com/auth/overview) den Zustimmungsbildschirm mit App-Name und Kontaktadresse ein. Für ein privates Google-Konto wählst du die externe Zielgruppe. Im Testbetrieb trägst du das Google-Konto als Testnutzer ein. Unter Datenzugriff benötigt die App Zugriff auf Kontakte (`https://www.googleapis.com/auth/contacts`) und die Anmeldung mit E-Mail-Adresse.
4. Lege unter [Clients](https://console.cloud.google.com/auth/clients) einen OAuth-Client vom Typ **Webanwendung** an. Füge bei den autorisierten Weiterleitungs-URIs exakt die Adresse aus Schritt 1 ein. Lade die JSON-Datei nach dem Erstellen herunter und bewahre sie wie ein Passwort auf.
5. Wähle die JSON-Datei im Kundenraum-Dialog aus und klicke auf **Google-Konto verbinden**. Melde dich bei Google mit dem Konto auf deinem Galaxy an und erlaube den Zugriff auf Kontakte. Kundenraum zeigt anschließend die verbundene E-Mail-Adresse an. Bis hierhin werden keine Kundendaten übertragen.

[Google beschreibt die Einrichtung einer Webanwendung und den Zugriff per OAuth](https://developers.google.com/identity/protocols/oauth2/web-server). Bei externen Apps im Status „Testing“ läuft die [Google-Freigabe für diese Berechtigungen nach sieben Tagen ab](https://developers.google.com/identity/protocols/oauth2#expiration). Über **Erneut verbinden** kannst du sie erneuern. Wenn sich die Serveradresse ändert, passe auch die autorisierte Weiterleitungs-URI an.

## Kontakte übertragen

1. Öffne **Kunden → Google Kontakte** und kontrolliere das angezeigte Google-Konto.
2. Klicke **Vorschau erstellen**. Kundenraum liest deine Google-Kontakte zum Vergleich und berücksichtigt alle Kunden, auch bei aktiver Suche oder Auswahl. Klappe die Änderungen auf, um die vorgesehenen Namen und Nummern zu prüfen. Beim Schließen wird nichts übertragen.
3. Klicke **Jetzt synchronisieren**. Die Vorschau gilt für fünf Minuten und kann nur einmal bestätigt werden. Bei geänderten Daten kann eine neue Vorschau erforderlich sein. Den letzten erfolgreichen Abgleich siehst du beim nächsten Öffnen.

Ein Beispiel für einen Kontakt ist **K14215 - 02:11:22:33:44:55** mit der Handynummer im internationalen Format. Ist die MAC-Prüfung ausgeschaltet, erscheint die gespeicherte Kennung samt Groß- und Kleinschreibung, etwa **K14215 - Wien.Aa12**. Prüfe die Namen vor der Übertragung. Die nächste manuell bestätigte Synchronisierung ergänzt die Kennung auch an unveränderten Kontakten, die Kundenraum schon verwaltet. Privat bearbeitete Kontakte bleiben geschützt.

Bei mehreren Kunden mit derselben Nummer entsteht ein gemeinsamer Kontakt. Ohne verwertbare Kennung erscheint nur die Kundennummer. Die Felder für Kundenname, Zahlungsinformationen und Notizen bleiben in Kundenraum.

Eine bereits privat oder per VCF bei Google gespeicherte Nummer bleibt geschützt. Kundenraum aktualisiert nur selbst angelegte Kontakte, wenn sich der ursprüngliche Name und die Nummer weiterhin eindeutig zuordnen lassen. Ein geänderter Name, zusätzliche Nummern, ein gelöschter Google-Kontakt oder eine unklare Zuordnung führen zum Überspringen. Das Löschen eines Kunden in Kundenraum löscht keinen Google-Kontakt.

Wenn Google einen Abgleich nur teilweise bestätigt, kontrolliere zuerst [Google Kontakte](https://contacts.google.com/). Warte, bis die Änderungen sichtbar sind, und erstelle dann eine neue Vorschau. Bestätigte Zuordnungen werden für jedes übertragene Paket gespeichert. Es gibt keine automatische Wiederholung.

## Auch auf dem Galaxy nur manuell abrufen

Die automatische Synchronisierung von Google zum Handy wird unabhängig von Kundenraum eingestellt. Ändere das vor der ersten Übertragung, wenn das Handy nur auf Wunsch aktualisiert werden soll.

1. Öffne **Einstellungen → Konten und Sicherung → Konten verwalten** auf dem Galaxy.
2. Wähle dasselbe Google-Konto, öffne **Kontosynchronisierung** und schalte **Kontakte** aus. Das betrifft alle Kontakte dieses Google-Kontos auf dem Gerät.
3. Öffne zum Abrufen die App **Google Kontakte**, wähle dieses Konto und ziehe die Kontaktliste nach unten. Achte darauf, dass Samsung Kontakte das betreffende Konto anzeigt.

Die [Google-Anleitung zur manuellen Synchronisierung](https://support.google.com/contacts/answer/2753077?co=GENIE.Platform%3DAndroid&hl=de) enthält einen eigenen Abschnitt für Samsung-Geräte.

## Verbindung trennen und Daten sichern

Über das Trennsymbol neben dem Google-Konto entfernst du die Zugangsdaten aus Kundenraum. In Google bleiben die Kontakte erhalten. Die Freigabe bei Google kannst du zusätzlich unter [Verbindungen zu Drittanbietern](https://myaccount.google.com/connections) widerrufen.

Kundenraum speichert Client-Zugangsdaten, das Aktualisierungstoken und die Zuordnungen verschlüsselt je Administrator. Die Zuordnungen bleiben beim Trennen für ein erneutes Verbinden desselben Kontos erhalten. Der Vergleich privater Kontakte erfolgt im Arbeitsspeicher. Das Protokoll enthält beim Abgleich nur die Anzahl neu angelegter und aktualisierter Kontakte.

Die verschlüsselten Daten sind in der Anwendungsdatenbank enthalten. Für die Entschlüsselung nach einem Umzug ist derselbe `SESSION_ENCRYPTION_KEY` erforderlich. Eine Datenbankwiederherstellung macht Änderungen im externen Google-Konto nicht rückgängig und startet keinen Abgleich.
