# API v1

Basis: `/api/v1`. OpenAPI-Datei: [openapi.json](openapi.json), live `/api/v1/openapi.json`. Fehlerformat: `{ "error": { "message": "…", "details": [] } }`. Alle Kalenderdaten ISO `YYYY-MM-DD`; keine UTC-Mitternacht oder Uhrzeit als Servicefeld senden. Fehlende Daten sind `null`, nicht ein erfundenes Datum.

## Authentifizierung

Web: `/api/auth/login` beginnt Authorization Code + PKCE S256 mit serverseitig gebundenem State/Nonce. Callback `/api/auth/callback` setzt ein HttpOnly-Sitzungscookie; Produktivbetrieb Secure und SameSite=Strict. `/me` liefert Benutzer und CSRF-Token. Schreibende Cookie-Anfragen brauchen `Origin: <APP_URL-Origin>` und `X-CSRF-Token`. Das Token ist kein allgemeiner API-Schlüssel.

Native Clients: OIDC-Discovery des eigenen Keycloak-Realms, Authorization Code + PKCE im Systembrowser. Token per `Authorization: Bearer …`; nur Access-Tokens mit aktiver Introspection, Rolle und Zielgruppe **kundenraum-api** werden angenommen. Administratoren brauchen ACR **2**. Kein Passwortgrant, kein Clientsecret in iOS, keine Speicherung von Tokens in UserDefaults. Details zur ausstehenden Client-Aktivierung stehen in der README.

## Kunden und Versionen

```http
GET /api/v1/customers?q=alpen&provider=Art&assignee=Marko&month=11&year=2026&payment_status=Unbezahlt&page=1&per_page=25
Authorization: Bearer <access-token>
```

Antwort enthält `data`, `total`, `page`, `per_page` (maximal 100). Filter sind kombinierbar. `q` sucht Kundennummer, Name, Telefon und MAC. `package_months` erlaubt 1,6,7,12,14; `service_status=active|expired` ist vom Zahlungsstatus unabhängig. Detail: `GET /customers/{id}` liefert `{ data, periods }`. `{id}` ist die interne numerische ID, keine Kundennummer.

Neuanlage `POST /customers`:

```json
{
  "name": "demo.alpen",
  "mac_address": "02:00:00:00:00:01",
  "provider": "Art",
  "assignee": "Marko",
  "package_months": 1,
  "service_start": "2026-01-31",
  "payment_status": "Unbezahlt",
  "postal_code": "00123"
}
```

Antwort **201** einschließlich schreibgeschützter serverseitiger `customer_number`, `version` und berechnetem Ende `2026-02-28`. Zusätzliche nicht definierte Eingabefelder werden zurückgewiesen.

```http
PATCH /api/v1/customers/42
Content-Type: application/json
```

```json
{ "version": 3, "data": { "comment": "Fiktive Notiz", "phone": "+436641234567" } }
```

Nur explizite Felder ändern sich. Importierte Enddaten bleiben erhalten, wenn `service_end` nicht ausdrücklich geändert wird. `DELETE /customers/{id}` benötigt Administratorrolle und `{ "version": 3, "confirm": true }`.

## Manueller Abgleich mit Google Kontakte

Alle Routen unter `/google-contacts` erfordern eine persönliche Administratorsitzung. Bearer-Zugriffe werden abgewiesen. POST erfordert JSON, Origin und den CSRF-Header der aktuellen Sitzung. Die [Einrichtung](GOOGLE-CONTACTS.md) erfolgt in der Kundenliste.

| Aufruf | Verhalten |
| --- | --- |
| `GET /google-contacts` | Lokaler Status mit Konto, Weiterleitungs-URI und letzter erfolgreicher Übertragung. Keine Google-Anfrage. |
| `POST /google-contacts/connect` | OAuth-Start mit `client.client_id` und `client.client_secret`. Beim erneuten Verbinden kann ein leeres Objekt die bestehende Konfiguration verwenden. |
| `POST /google-contacts/finish` | Tauscht `code` und `state` der laufenden Anmeldung einmalig ein. Kein Kontaktzugriff. |
| `POST /google-contacts/preview` | Ein leeres Objekt startet den Lesevergleich aller Kunden mit Google. Liefert eine fünf Minuten gültige `id`, Zählwerte und die für Google vorgesehenen Änderungen. |
| `POST /google-contacts/sync` | Erfordert die Vorschau-ID als `id` und `confirm: true`. Prüft beide Datenstände erneut und führt den bestätigten Plan höchstens einmal aus. |
| `POST /google-contacts/disconnect` | Entfernt die gespeicherten Zugangsdaten bei `confirm: true`. Kein Zugriff auf das Google-Adressbuch. |

Eine abgelaufene, geänderte oder bereits verwendete Vorschau liefert HTTP 409. Bei unvollständiger Bestätigung durch Google können einzelne Änderungen bereits übernommen worden sein. Kontrolliere das Zielkonto vor einer neuen Vorschau. Die Anwendung wiederholt keine Schreibanfrage selbstständig.

## Kontaktdatei für Android

`GET /customers/contacts.vcf` ist Administratoren vorbehalten. Der Download umfasst alle Kundenkonten unabhängig von Suche, Filtern und Seitennummer. Die Antwort ist eine UTF-8-Datei mit dem Medientyp `text/x-vcard` und dem Namen `kundenraum-kontakte-JJJJ-MM-TT.vcf`. Gibt es keine geeignete Nummer, liefert die API HTTP 400 mit einer Fehlermeldung im JSON-Format.

Pro internationaler Handynummer enthält die Datei eine vCard 3.0. Lokale Nummern werden mit dem konfigurierten Standardland geprüft. Die Nummerntypen `MOBILE` und `FIXED_LINE_OR_MOBILE` werden als `TEL;TYPE=CELL` im E.164-Format exportiert. `FN` und das Vornamensfeld von `N` enthalten die Kundennummer mit MAC-Adresse oder freier Kennung aus `mac_address`. Bei `mac_mode=identifier` bleibt die Schreibweise erhalten. Mehrere Konten mit derselben Nummer sind im Kontaktnamen durch ` / ` getrennt.

Die Antwortheader `X-Contact-Count`, `X-Contact-Skipped`, `X-Contact-Without-Mac` und `X-Contact-Shared` zählen Kontakte, übersprungene Konten, Konten ohne MAC oder freie Kennung und gemeinsam genutzte Telefonnummern. Das Änderungsprotokoll speichert zum Export unter `contacts.export` nur diese Zählwerte.

## Verlängerung und Zahlung

`POST /customers/{id}/renew-preview` und `/renew` erhalten dasselbe Modell:

```json
{ "version": 3, "package_months": 6, "payment": "unpaid" }
```

`service_start` ist optional. Ohne Angabe laufend → bisheriges Ende; abgelaufen → heute in Europe/Vienna. `payment=keep` übernimmt den bisherigen Status; `unpaid` setzt den neuen auf Unbezahlt. Preview schreibt nichts; Renew archiviert den bisherigen Zeitraum und erhöht die Version atomar. `POST /service-preview` berechnet eine freie Formulavorschau aus Beginn und Paket.

`PATCH /customers/{id}/payment` kann den aktuellen oder historischen Zeitraum ändern:

```json
{ "version": 4, "period_id": 17, "payment_status": "Bezahlt" }
```

Jede echte Zahlungsänderung erhöht die Kundenversion und wird protokolliert.

## Dateiimport

1. `POST /imports/file`, Multipart-Feld `file` → `headers` und rohe `rows`.
2. `POST /imports/preview` → Snapshot mit Kategorien; keine Kundenänderung.

```json
{
  "profile": "unified",
  "rows": [{ "Benutzer": "demo.alpen", "Gerät": "020000000001", "Ende": "31.12.2026" }],
  "mapping": { "Benutzer": "name", "Gerät": "mac_address", "Ende": "service_end" }
}
```

Kategorien `existing`, `changed`, `new`, `review`. Name und MAC/Kennung dienen gemeinsam dem Abgleich. Freie Kennungen werden außen getrimmt und unter Beachtung der Groß-/Kleinschreibung verglichen. Die Moduserkennung kann mit modes: { "0": "identifier" } pro Zeile korrigiert werden. Nur Name und MAC-Adresse sind Pflicht; Serviceende darf fehlen oder leer sein; leere optionale Werte überschreiben nichts. Bei Bedarf erzeugt `resolutions: { "0": 42 }` eine **neue** Vorschau mit expliziter manueller Zuordnung der ersten Zeile zur internen Kunden-ID 42. Doppelte Zeilen und nicht eindeutige Identitäten bleiben gesperrt.

3. `POST /imports/commit`:

```json
{ "preview_id": "<uuid aus Vorschau>", "selection": [{ "index": 0, "payment": "keep" }] }
```

Nur ausgewählte Indizes werden freigegeben. Leere Auswahl schreibt keine Kunden. Default ist `keep`, individuelle Wahl `unpaid`; die Weboberfläche bietet zusätzlich Sammelauswahl. Antwort `{ "created": 1, "updated": 0, "skipped": 0 }`. Die identische Freigabe-ID ist idempotent; nach 409 muss eine neue Vorschau erzeugt werden. Die Vorschau ist 30 Minuten gültig und an den Benutzer gebunden.

## Reports und Administration

`GET /reports?provider=Art&assignee=Marko` liefert `unpaid`, separat `undated`, Monatswerte und zugehörige `periods` mit Kundenreferenzen. Rückstände sind volle Kalendermonate ab Fälligkeit. `overdue_label` kennzeichnet kurze Rückstände oder noch nicht fällige Posten.

In `months[]` zählt `collected` die im jeweiligen Monat als bezahlt gebuchten Servicezeiträume nach `paid_on` (lokaler Kalendertag in Europe/Vienna). `paid`, `unpaid`, `unknown` und `customer_ids` beziehen sich auf den Fälligkeitsmonat aus `due_date`. `expiries` zählt Serviceenden nach `service_end`. Für bezahlte Zeiträume ohne verlässliches Buchungsdatum bleibt `paid_on` leer (`null`).

Nur Administrator: `/settings`, `/messages/preview`, `/messages/whatsapp-test`, `/messages/telegram-test`, `/deliveries`, `/audit`, `/users`. Secrets sind ausschließlich Umgebungsvariablen. Testversand erlaubt keine Empfängerparameter. `/users` unterstützt die Aktionen `create`, `role`, `active` und `reset`; die OpenAPI-Datei beschreibt die Eingaben. Bearer-Tokens erhalten dadurch keine weitergehenden Rechte als Websitzungen.

## Relevante HTTP-Statuscodes

| Code | Bedeutung / Clientverhalten |
|---|---|
| 400 | Eingaben korrigieren; Details enthalten Feldnamen |
| 401 | Nicht angemeldet, Token abgelaufen/ungültig oder gesperrt; erneut anmelden |
| 403 | Rolle, MFA oder CSRF-Prüfung fehlt |
| 404 | Datensatz / Route nicht vorhanden |
| 409 | Versions-/Identitätskonflikt; Detail oder Importvorschau neu laden |
| 413 | Datei/Anfrage überschreitet Grenze |
| 415 | JSON bzw. unterstütztes Format verwenden |
| 429 | Rate Limit; nach 15 Minuten erneut versuchen |
| 502 / 503 | Providerfehler oder fehlende Einrichtung; keine automatische fachliche Freigabe |

## Notizen und Sammellöschung

Die Liste `notes` im Kundenobjekt enthält die ältesten Einträge zuerst. `at` und `author` stammen vom Server. Beim früheren Freitext mit der ID `legacy` sind beide Werte unbekannt. Das Feld `comment` liefert eine Textzusammenfassung für ältere Clients. Ein geänderter Text über das bisherige PATCH ergänzt eine Notiz. Ein leerer Text lässt den Verlauf unverändert.

- `POST /customers/{id}/notes` mit `{"version":3,"text":"Freitag anrufen"}` hängt eine Notiz an und liefert das aktualisierte Kundenobjekt. Kassierer verwenden weiterhin `PATCH /cashier/customers/{id}/comment` mit `version`, `period_id` und `comment`.
- `DELETE /customers/{id}/notes/{noteId}` mit `{"version":4,"confirm":true}` löscht nach Adminprüfung genau eine Notiz, ggf. auch die verknüpfte Kopie am Rundenstopp.
- `DELETE /bulk/customers` mit `{"customers":[{"id":42,"version":3},{"id":43,"version":1}],"confirm":true}` löscht als Administrator 1 bis 500 Konten in einer Transaktion. Fehlende, doppelte oder veraltete Einträge verhindern die gesamte Löschung.

## Integrierte Anmeldung und Massenaktionen

/api/auth/login?returnTo=%2Fkunden%2F42 speichert einen validierten internen Rücksprung. Das OIDC-Formular liegt unter derselben Origin /auth. Passwörter und OTP verarbeitet Keycloak im Kundenraum-Theme. Anonyme interne Seiten laden keine Kundendaten.

Kunden unterstützen mac_mode: mac | identifier (Default mac). Freie Kennungen bleiben in mac_address. Lokale Telefonnummern werden über settings.default_country (Default AT) normalisiert; internationale Vorwahlen bleiben erhalten. Unklare Nummern sind vom Versand ausgeschlossen.

POST /bulk/preview mit {"action":"paid","customers":[{"id":42,"version":3}]} liefert Batch-ID, Anzahl, berechtigte/ausgeschlossene Einträge und Gründe. action: whatsapp benötigt Administratorrechte und liefert Vorlage/Nachrichtenvorschau. Maximal 500 Konten; doppelte IDs sind unzulässig. POST /bulk/commit mit {"batch_id":"<id>","confirm":true} liefert successful, skipped, failed und einzelne Ergebnisse. Vorschauen sind an den Login gebunden. Wiederholungen derselben abgeschlossenen Freigabe liefern das gespeicherte Ergebnis; laufende WhatsApp-Batches liefern 409. Geänderte Kunden werden nicht blind überschrieben. Alle Versand-Gates werden unmittelbar vor dem Senden erneut geprüft.

POST /users mit {"action":"create","username":"demo.user","role":"employee","password":"<individuelles initiales Passwort>"} legt ein persönliches Login an. action: reset benötigt subject und ein neues temporäres password. Mindestens 15, höchstens 128 Zeichen, ausschließlich schreibbar. Keine Rückgabe/Protokollierung, keine Einladungs-E-Mail. Die nächste Anmeldung verlangt Passwortwechsel. Reset widerruft Sessions und bewahrt OTP. Selbst-Reset liefert signed_out: true; eigene Sperre/Rollenänderung bleibt gesperrt.

Öffentlich: GET /health liefert ausschließlich {"status":"ok"} oder 503/not_ready, keine Verbindungsdetails. Vollständige Schemas, Grenzen und Fehler stehen in OpenAPI.

## Aktualisierungsimport und Datenbank-Backups

mode: existing_only prüft vorhandene Kunden über gemeinsamen oder eindeutigen einzelnen Name-/Kennungstreffer. Unterschiedliche Konten/Mehrdeutigkeit sind Konflikte. Name, MAC und Datum sind getrennt freigebbar; Details im folgenden Abschnitt. Andere Stammdaten werden in diesem Modus nicht überschrieben.

Nur Admin-Websitzung (keine Bearer-Tokens): GET /backups liefert Verfügbarkeit; POST /backups mit {} und gültigem Origin/CSRF liefert 202 und BackupJob. GET /backups/{backup_id} liefert running, ready oder failed für den erstellenden Administrator. GET /backups/{backup_id}/download liefert einmalig application/octet-stream mit Content-Disposition und anschließend 404. Andere Administratoren erhalten 404, Mitarbeiter 403, anonyme Clients 401. Lebensdauer 15 Minuten; maximal drei Starts/15 Minuten und ein gleichzeitig laufender Dump. SQLite-Umgebung: Erstellung 503. Fehler zeigen keine DB-Zugangsdaten. OpenAPI enthält die Modelle und Grenzen.

## Fälligkeiten und optionale Import-Enddaten

GET /customers/due?group=expired|upcoming&page=1&per_page=10 liefert aktuelle Kunden mit total/page/per_page/as_of/through. expired umfasst Serviceende vor heute; upcoming heute bis einschließlich 15 Kalendertage in Europe/Vienna. Datumslos und historische Zeiträume sind ausgeschlossen. Beide Rollen dürfen lesen; Löschen bleibt adminpflichtig und verlangt die bestehende Bestätigung.

Import benötigt nur name und mac_address. service_end darf ohne Zuordnung fehlen oder eine leere Zelle sein. Neue Konten erhalten dann null, bestehende behalten ihr Datum. Ein ausgefüllter ungültiger Wert bleibt review. Im Modus existing_only werden auch Name-only-/MAC-only-Treffer vorgeschlagen; unterschiedliche Konten/Mehrdeutigkeit sind review/Konflikt. Neu: previous_name, requires_name_approval, end_change initial|update. approve_name:true und approve_mac:true geben nur diese Identitätsänderung frei. Ohne sie bleibt das jeweilige Feld erhalten. approve_end (Standard true für bestehende API-Clients) steuert die Datumskorrektur unabhängig; die Weboberfläche sendet ihre einzelne Datumsfreigabe explizit. Ein reiner Identitätswechsel ohne Enddatumsfreigabe erhält Zahlungsstatus und Zeitraum. Serviceende erstmals setzen korrigiert den aktuellen Zeitraum und erzeugt keine zweite Historienzeile.

Vollständige Modelle siehe OpenAPI.

## Monatlicher CSV-Report für den Hauptbot

`GET /settings` liefert `settings.telegram_monthly_day` und `next_monthly_telegram_run`. Der nächste Termin enthält `date` und `time` in Europe/Vienna. Bei deaktiviertem Versand ist er `null`. Für `PATCH /settings` sind die Werte `"1"`, `"15"`, `"last"` und `null` (aus) zulässig. Ein ausgelassenes Feld lässt die gespeicherte Auswahl unverändert. Der Versand setzt `telegram_enabled` voraus und verwendet die erste tägliche Uhrzeit.

`GET /messages/telegram-monthly.csv` liefert Administratoren die aktuell unbezahlten Zeiträume mit Fälligkeit im laufenden Monat als UTF-8-CSV mit BOM und Semikolon. Der Download löst keinen Telegram-Versand aus. Im Versandprotokoll hat die Monatsdatei den Kanal `telegram` und den Typ `monthly_unpaid`.

## Persönliche Telegram-Steuerung

`GET /settings/telegram-control` liefert Verbindungszustand, Versionsnummer, maskiertes Chat-Ziel, Rechte und Fristen in Millisekunden. `POST /settings/telegram-control` erwartet JSON mit `version` und `action`. Beide benötigen eine persönliche Administratorsitzung. POST prüft zusätzlich Origin und CSRF-Token. Eine veraltete Version führt zu HTTP 409.

| Aktion | Wirkung |
| --- | --- |
| `pair` | Sendet eine fünf Minuten gültige Anfrage an den konfigurierten privaten Hauptchat. |
| `save` | Speichert die sechs booleschen Werte `search`, `renew`, `payment`, `create`, `report` und `timed` im Objekt `permissions`. Verwirft laufende Dialoge und Schreibfristen. |
| `grant` | Gibt Schreibaktionen für 15 Minuten frei, wenn die zeitliche Begrenzung aktiv ist. |
| `lock` | Beendet die befristete Freigabe und verwirft ausstehende Aktionen. |
| `test` | Sendet ausdrücklich eine Testnachricht mit Menü an den verknüpften Hauptchat. |
| `disconnect` | Trennt die Verbindung und löscht die Aktionsdaten. Auch für andere Administratoren als Notsperre verfügbar. |

Für `pair`, `save` und `grant` darf die Anmeldung höchstens fünf Minuten zurückliegen. Nur der verknüpfte Administrator kann seine Rechte speichern, Schreibfristen verwalten und den Testversand nutzen. Der Worker liest eingehende Telegram-Updates per Long Polling. Es gibt keinen öffentlichen Bot-Endpunkt. [Befehle und Betrieb](TELEGRAM-CONTROL.md)

## Persönlicher Kassierer-Bot und Komponenten-Versionen

Nur Administratoren mit der bestehenden MFA-Anforderung: `GET/PATCH /settings/cashier-telegram` verwaltet Aktivierung, Uhrzeit und persönliche Chat-IDs aktiver Kassierer. Änderungen benötigen die aktuelle `version`; 409 verlangt erneutes Laden. Ein übergebener `bot_token` wird verschlüsselt gespeichert und niemals zurückgegeben. Leer behält den Token bei; `remove_token:true` entfernt ihn und verlangt einen ausgeschalteten Bot.

`POST /messages/cashier-telegram-chats` mit `{}` liefert bereits gestartete persönliche Chats zur manuellen Zuordnung. `POST /messages/cashier-telegram-test` mit `{subject}` sendet ausdrücklich an den zuvor gespeicherten Kassierer-Chat, auch bei ausgeschaltetem Bot. Beide Aktionen sowie Einstellungsänderungen sind begrenzt und benötigen bei Cookie-Sitzungen Origin und CSRF. `GET /settings/versions` liefert das Komponenten-Inventar mit Versionsquelle und Erfassungszeitpunkt. Vollständige Schemas stehen in [OpenAPI](openapi.json); [Einrichtung](CASHIER-TELEGRAM.md).
