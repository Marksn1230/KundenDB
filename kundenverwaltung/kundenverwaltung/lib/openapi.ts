const ref=(name:string)=>({$ref:'#/components/schemas/'+name});
const str={type:'string'}, date={type:['string','null'],format:'date'}, integer={type:'integer'};
const status={type:'string',enum:['Bezahlt','Unbezahlt','Unbekannt']};
const customerProperties={payment_method:{type:['string','null'],enum:['Bar','Konto',null]},payment_account:{type:'string',maxLength:160},cashier_subject:{type:['string','null']},name:{type:'string',minLength:1,maxLength:160},mac_address:{type:'string',example:'AA:BB:CC:DD:EE:FF'},phone:{type:'string',pattern:'^$|^\\+[1-9]\\d{6,14}$'},postal_code:str,address:str,
  provider:{type:['string','null'],enum:['Art','2GO',null]},assignee:{type:['string','null'],enum:['Marko','Mirko','Satem',null]},points:{type:['number','null']},package_months:{type:['integer','null'],enum:[1,6,7,12,14,null]},
  service_start:date,service_end:date,due_date:{...date,readOnly:true,description:'Servicebeginn plus ein Kalendermonat; historische Fälligkeiten bleiben erhalten.'},payment_status:status,comment:{...str,description:'Bei Anlage erste Notiz. Ein neuer Text per PATCH ergänzt den Verlauf. Leerer Text löscht keine Notizen.'},consent:{type:'boolean'},consent_note:str};
const errors=Object.fromEntries([400,401,403,404,409,413,415,429,500,502,503].map(code=>[code,{description:({400:'Validierungsfehler',401:'Anmeldung erforderlich oder Token widerrufen',403:'Berechtigung, MFA oder CSRF fehlt',404:'Nicht gefunden',409:'Versionskonflikt: neu laden / Vorschau aktualisieren',413:'Datei oder Anfrage zu groß',415:'Inhaltstyp nicht unterstützt',429:'Rate Limit',500:'Interner Fehler',502:'Integrationsfehler',503:'Konfiguration fehlt'} as Record<number,string>)[code],content:{'application/json':{schema:ref('Error')}}}]));
const body=(schema:unknown)=>({required:true,content:{'application/json':{schema}}});
const object=(properties:Record<string,unknown>,required:string[]=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const array=(items:unknown)=>({type:'array',items});
const response=(schema:unknown,description='Erfolgreich')=>({description,content:{'application/json':{schema}}});
function op(summary:string,schema:unknown,request?:unknown,admin=false){return {summary,description:admin?'Nur Administrator.':'Administrator oder Mitarbeiter. Mitarbeiter dürfen keine Konten löschen.',security:[{sessionCookie:[]},{oidc:['openid']}],...(request?{requestBody:body(request)}:{}),responses:{200:response(schema),...errors}};}
const idParam={name:'id',in:'path',required:true,schema:{type:'integer',minimum:1}};
const filterParams=[['q',str,'Suche in Kundennummer, Name, Telefon und MAC'],['provider',customerProperties.provider,'Anbieter'],['assignee',customerProperties.assignee,'Servicezuordnung, keine Rolle'],['payment_status',status,'Status des aktuellen Zeitraums'],['package_months',customerProperties.package_months,'Paket'],['year',{type:'string',pattern:'^\\d{4}$'},'Jahr des Serviceendes'],['month',{type:'integer',minimum:1,maximum:12},'Monat des Serviceendes'],['service_status',{type:'string',enum:['active','expired']},'Servicestatus'],['page',{type:'integer',minimum:1,default:1},'Seite'],['per_page',{type:'integer',minimum:1,maximum:100,default:25},'Seitengröße']].map(([name,schema,description])=>({name,in:'query',schema,description}));
const version={type:'integer',minimum:1}, selection=object({index:{type:'integer',minimum:0},payment:{type:'string',enum:['keep','unpaid'],default:'keep'}});
export const openapi={openapi:'3.1.0',info:{title:'Kundenraum API',version:'1.0.0',description:'Versionierte REST-API. Kalenderdaten sind JJJJ-MM-TT ohne Uhrzeit; Darstellung in der Weboberfläche TT.MM.JJJJ. Schreibende Cookie-Anfragen benötigen Origin=APP_URL und X-CSRF-Token aus /me. Bearer-Tokens verwenden OIDC Authorization Code + PKCE S256. Kundennummern werden nur serverseitig erzeugt. Optimistische Sperre über version. Alle Importfreigaben sind atomar. Rollen werden beim Identity Provider geprüft; Servicezuordnungen verleihen keine Rechte.'},servers:[{url:'/api/v1'}],
  components:{securitySchemes:{sessionCookie:{type:'apiKey',in:'cookie',name:'kr_session'},oidc:{type:'openIdConnect',openIdConnectUrl:'http://localhost:8080/realms/kundenraum/.well-known/openid-configuration',description:'Für Produktivsysteme durch OIDC_ISSUER + /.well-known/openid-configuration ersetzen. Native Clients: Authorization Code + PKCE S256, Zielgruppe kundenraum-api.'}},schemas:{
    CustomerInput:object(customerProperties,['name','mac_address','provider','assignee','package_months','service_start']),
    CustomerNote:object({id:str,author:{type:['string','null']},at:{type:['string','null'],format:'date-time'},text:str,round:object({id:str,name:str})},['id','author','at','text']),
    Customer:object({...customerProperties,comment:{...str,description:'Zusammenfassung für ältere Clients.'},notes:{...array(ref('CustomerNote')),readOnly:true},id:integer,customer_number:{type:'string',readOnly:true,description:'Neue Konten: sechs Zeichen A–Z/0–9. Bestehende Nummern unverändert.',example:'A7K2M9'},version,period_id:integer,end_source:{type:'string',enum:['calculated','imported']},needs_completion:{type:'boolean'},consent_at:{type:['string','null'],format:'date-time'}}),
    Period:object({id:integer,customer_id:integer,service_start:date,service_end:date,package_months:customerProperties.package_months,payment_status:status,paid_on:{...date,readOnly:true,description:'Lokaler Buchungstag, sofern bekannt (Europe/Vienna).'},due_date:date,end_source:str,is_current:integer}),
    Error:object({error:object({message:str,details:{}},['message'])}),
    Renewal:object({version,package_months:{type:'integer',enum:[1,6,7,12,14]},service_start:{type:'string',format:'date'},payment:{type:'string',enum:['keep','unpaid']}},['version','package_months','payment']),
    RenewalPreview:object({service_start:date,service_end:date,due_date:date,package_months:customerProperties.package_months}),
    ImportRow:object({index:integer,category:{type:'string',enum:['existing','changed','new','review']},reason:str,data:object(customerProperties,[]),customer_id:integer,customer_number:str,previous_end:date,version,fingerprint:str},['index','category','data','fingerprint']),
    ImportPreview:object({id:{type:'string',format:'uuid'},profile:{type:'string',enum:['mgmt','customers']},counts:object({existing:integer,changed:integer,new:integer,review:integer}),rows:array(ref('ImportRow'))}),
    ImportRequest:object({profile:{type:'string',enum:['mgmt','customers']},rows:{type:'array',maxItems:5000,items:{type:'object',additionalProperties:str}},mapping:{type:'object',description:'Dateispalte → Zielfeld. MGMT: nur name, mac_address, service_end.',additionalProperties:{type:'string',enum:Object.keys(customerProperties).filter(k=>!k.startsWith('consent'))}},resolutions:{type:'object',description:'Optional Zeilenindex → ausdrücklich manuell gewählte interne Kunden-ID. Erzeugt eine neue Vorschau.',additionalProperties:integer}},['profile','rows','mapping']),
    Report:object({as_of:date,customers:integer,active:integer,upcoming:integer,unpaid:array(ref('UnpaidItem')),undated:array(ref('UnpaidItem')),months:array(object({month:{type:'string',example:'2026-11'},paid:integer,unpaid:integer,unknown:integer,collected:{...integer,description:'Im Monat gebuchte Zahlungen nach paid_on. Die übrigen Zahlungszahlen beziehen sich auf die Fälligkeit.'},expiries:integer,customer_ids:array(integer)}))}),
    UnpaidItem:object({id:integer,customer_id:integer,service_end:date,due_date:date,payment_status:status,customer:ref('Customer'),due_month:{type:['string','null']},full_months_overdue:{type:['integer','null']},overdue_label:str}),
    Settings:object({version,whatsapp_enabled:{type:'boolean',default:false},telegram_enabled:{type:'boolean',default:false},offsets:{type:'array',items:{type:'integer',minimum:-365,maximum:365},example:[-7,0,3]},upcoming_days:{type:'integer',minimum:1,maximum:90},telegram_hour:{type:'integer',minimum:0,maximum:23}}),
  }},paths:{
    '/me':{get:{...op('Aktueller Benutzer, CSRF-Token und Konfigurationsstatus',object({
      user:{type:['object','null']},configured:{type:'boolean'},today:date,
      passkeyResult:{type:'string',enum:['registered','cancelled','unconfirmed'],description:'Einmaliger Hinweis nach dem Einrichten eines Passkeys in der aktuellen Browsersitzung.'},
    },['user','configured','today'])),security:[]}},
    '/logout':{post:op('Websitzung beenden',object({ok:{type:'boolean'}}),object({}))},
    '/customers':{get:{...op('Kunden suchen und filtern',object({data:array(ref('Customer')),total:integer,page:integer,per_page:integer})),parameters:filterParams},post:{...op('Konto anlegen',ref('Customer'),ref('CustomerInput')),responses:{201:response(ref('Customer')),...errors}}},
    '/customers/{id}':{parameters:[idParam],get:op('Kundendetails und gesamte Servicehistorie',object({data:ref('Customer'),periods:array(ref('Period'))})),patch:op('Konto ändern; importiertes Serviceende bleibt ohne ausdrückliche Änderung erhalten',ref('Customer'),object({version,data:object(customerProperties,[])})),delete:op('Konto nach Bestätigung löschen',object({ok:{type:'boolean'}}),object({version,confirm:{const:true}}),true)},
    '/customers/{id}/renew-preview':{parameters:[idParam],post:op('Verlängerung serverseitig berechnen',ref('RenewalPreview'),ref('Renewal'))},
    '/customers/{id}/renew':{parameters:[idParam],post:op('Verlängern und bisherigen Zeitraum archivieren',ref('Customer'),ref('Renewal'))},
    '/customers/{id}/payment':{parameters:[idParam],patch:op('Zahlungsstatus eines aktuellen oder historischen Zeitraums ändern',ref('Customer'),object({version,period_id:integer,payment_status:status}))},
    '/service-preview':{post:op('Kalendermonate mit Monatsende-Kappung berechnen',ref('RenewalPreview'),object({service_start:{type:'string',format:'date'},package_months:{type:'integer',enum:[1,6,7,12,14]}}))},
    '/reports':{get:{...op('Offene Posten und Monatsauswertungen aller Zeiträume',ref('Report')),parameters:filterParams.filter(p=>['provider','assignee'].includes(String(p.name)))}},
    '/imports/file':{post:{...op('CSV/XLSX prüfen und Spalten zum Zuordnen auslesen',object({headers:array(str),rows:array({type:'object',additionalProperties:str})})),requestBody:{required:true,content:{'multipart/form-data':{schema:object({file:{type:'string',format:'binary',description:'UTF-8 CSV oder XLSX, maximal 5 MB, 5.000 Datenzeilen, 40 Spalten. Keine Formeln.'}})}}}}},
    '/imports/preview':{post:op('Schreibfreie Vorschau; 30 Minuten gültig, an Benutzer gebunden',ref('ImportPreview'),ref('ImportRequest'))},
    '/imports/commit':{post:op('Nur explizite Auswahl atomar importieren; Wiederholung derselben Freigabe idempotent',object({created:integer,updated:integer,skipped:integer}),object({preview_id:{type:'string',format:'uuid'},selection:array(selection)}))},
    '/settings':{get:op('Integrationseinstellungen lesen',{},undefined,true),patch:op('Versand und Zeitplanung konfigurieren',ref('Settings'),ref('Settings'),true)},
    '/messages/preview':{get:op('Separate Testkunden-Vorschau und Telegram-Sammelmeldung',{},undefined,true)},
    '/messages/whatsapp-test':{post:op('Testkonto ausschließlich an feste WHATSAPP_TEST_NUMBER senden',{},object({}),true)},
    '/messages/telegram-test':{post:op('Testnachricht an konfigurierte private Chat-ID',{},object({}),true)},
    '/deliveries':{get:op('Letzte 200 Versandereignisse; unknown/processing vor erneutem Versand prüfen',{},undefined,true)},
    '/audit':{get:op('Letzte 200 Audit-Ereignisse',{},undefined,true)},
    '/users':{get:op('Bekannte persönliche Login-Konten lesen',{},undefined,true)},
  }};


const spec=openapi as unknown as {components:{schemas:Record<string,any>;securitySchemes:Record<string,any>};paths:Record<string,any>};
const googleOp=(summary:string,result:unknown,request?:unknown)=>({
  ...op(summary,result,request,true),security:[{sessionCookie:[]}],
  description:'Nur mit persönlicher Administratorsitzung. POST erfordert Origin und X-CSRF-Token.',
});
const googleReceipt=object({at:{type:'string',format:'date-time'},created:integer,updated:integer});
const googleClient=object({client_id:str,client_secret:{...str,writeOnly:true}});
const googleId={type:'string',format:'uuid'};
const googleCounts=object({contacts:integer,create:integer,update:integer,unchanged:integer,protected:integer,
  skipped:integer,withoutMac:integer,shared:integer,retained:integer});
spec.paths['/google-contacts']={get:googleOp('Lokalen Verbindungsstatus ohne Google-Anfrage lesen',object({
  email:{type:['string','null']},redirectUri:{type:'string',format:'uri'},last:{oneOf:[googleReceipt,{type:'null'}]},
}))};
spec.paths['/google-contacts/connect']={post:googleOp('Google OAuth starten oder eine Verbindung erneuern',
  object({url:{type:'string',format:'uri'}}),object({client:googleClient},[]))};
spec.paths['/google-contacts/finish']={post:googleOp('Google OAuth abschließen',object({ok:{const:true}}),
  object({code:{...str,writeOnly:true},state:str}))};
spec.paths['/google-contacts/disconnect']={post:googleOp('Zugangsdaten entfernen und Kontakte beibehalten',
  object({ok:{const:true}}),object({confirm:{const:true}}))};
spec.paths['/google-contacts/preview']={post:googleOp('Google-Kontakte lesen und eine Vorschau für fünf Minuten erstellen',
  object({id:googleId,counts:googleCounts,changes:array(object({name:str,phone:str,action:{enum:['create','update']}}))}),object({}))};
spec.paths['/google-contacts/sync']={post:googleOp('Bestätigte Vorschau einmalig zu Google übertragen',
  googleReceipt,object({id:googleId,confirm:{const:true}}))};
spec.components.schemas.Settings.properties.telegram_monthly_day={
  type:['string','null'],enum:['1','15','last',null],default:null,
  description:'Versandtag des monatlichen CSV-Reports im privaten Hauptbot. null deaktiviert den Report. Bei fehlendem Feld bleibt die Einstellung bestehen.',
};
spec.paths['/messages/telegram-monthly.csv']={get:{
  summary:'Unbezahlte Zeiträume des aktuellen Monats als CSV herunterladen',
  description:'Nur Administrator. Fälligkeitsmonat nach Europe/Vienna, einschließlich früherer Zeiträume. Löst keinen Telegram-Versand aus.',
  security:[{sessionCookie:[]},{oidc:['openid']}],
  responses:{200:{description:'CSV mit UTF-8-BOM und Semikolon als Trennzeichen',content:{'text/csv':{schema:{type:'string'}}}},...errors},
}};
spec.paths['/customers/contacts.vcf']={get:{
  summary:'Alle Kundenkontakte für Samsung und Android herunterladen',
  description:'Nur Administrator. Alle Seiten und unabhängig von Filtern. Eine vCard 3.0 pro Handynummer mit Kundennummer und MAC-Adresse oder freier Kennung (Benutzername).',
  security:[{sessionCookie:[]},{oidc:['openid']}],
  responses:{200:{
    description:'VCF-Datei in UTF-8',
    headers:{
      'Content-Disposition':{schema:str},
      'X-Contact-Count':{schema:integer,description:'Kontakte in der Datei'},
      'X-Contact-Skipped':{schema:integer,description:'Übersprungene Kundenkonten'},
      'X-Contact-Without-Mac':{schema:integer,description:'Konten nur mit Kundennummer'},
      'X-Contact-Shared':{schema:integer,description:'Nummern mit mehreren Konten'},
    },
    content:{'text/x-vcard':{schema:str}},
  },...errors},
}};
for(const name of ['CustomerInput','Customer']){
 spec.components.schemas[name].properties.mac_mode={type:'string',enum:['mac','identifier'],default:'mac',description:'Prüfart für denselben Wert in mac_address. Freie Kennungen sind nach äußerem Trimmen case-sensitive.'};
 spec.components.schemas[name].properties.phone={type:'string',maxLength:50,description:'Lokale oder internationale Schreibweise. Standardland initial AT; gültige Nummern werden nach E.164 normalisiert. Unklare Nummern werden vor WhatsApp ausgeschlossen.'};
}
spec.components.schemas.Settings.properties.default_country={type:'string',minLength:2,maxLength:2,example:'AT',description:'ISO-Ländercode als Standard für lokale Telefonnummern.'};
spec.components.securitySchemes.oidc.openIdConnectUrl='http://localhost:3000/auth/realms/kundenraum/.well-known/openid-configuration';
spec.components.schemas.ImportRequest.properties.profile={type:'string',enum:['unified','mgmt','customers'],default:'unified',description:'Kann entfallen. Historische Profilnamen sind nur API-Kompatibilitätsaliasse derselben gemeinsamen Logik.'};
spec.components.schemas.ImportRequest.required=['rows','mapping'];
spec.components.schemas.ImportRequest.properties.mapping.additionalProperties.enum.push('mac_mode');
spec.components.schemas.ImportRequest.properties.mapping.description='Dateispalte → Zielfeld. name, mac_address und service_end sind immer erforderlich. Die Vorlage verwendet Name, MAC-Adresse, Serviceende.';
spec.components.schemas.ImportRequest.properties.modes={type:'object',additionalProperties:{type:'string',enum:['mac','identifier']},description:'Optional: Zeilenindex → ausdrücklich korrigierte Prüfart. Erzeugt eine neue Vorschau.'};
spec.components.schemas.BulkRequest=object({action:{enum:['paid','whatsapp']},customers:{type:'array',minItems:1,maxItems:500,items:object({id:integer,version})}});
spec.components.schemas.BulkResult=object({successful:integer,skipped:integer,failed:integer,entries:array(object({id:integer,status:{enum:['successful','skipped','failed']},reason:str},['id','status']))});
spec.components.schemas.BulkPreview=object({id:{type:'string',format:'uuid'},action:{enum:['paid','whatsapp']},total:integer,eligible:integer,excluded:integer,items:array(object({id:integer,version,name:str,customer_number:str,period_id:integer,service_end:date,eligible:{type:'boolean'},reason:str,phone:str,preview:{}},['id','version','name','customer_number','eligible'])),template:{}});
spec.paths['/bulk/customers']={delete:op('Ausgewählte Kunden gemeinsam löschen. Bei Änderungen wird die gesamte Aktion abgebrochen.',
  object({ok:{const:true},deleted:integer}),object({customers:spec.components.schemas.BulkRequest.properties.customers,confirm:{const:true}}),true)};
spec.paths['/customers/{id}/notes']={parameters:[idParam],post:op('Eine Notiz mit Zeitstempel und angemeldetem Verfasser hinzufügen',
  ref('Customer'),object({version,text:{type:'string',minLength:1,maxLength:10000}}))};
spec.paths['/customers/{id}/notes/{noteId}']={parameters:[idParam,{name:'noteId',in:'path',required:true,schema:{oneOf:[{const:'legacy'},{type:'string',format:'uuid'}]}}],
  delete:op('Eine Notiz einschließlich eines verknüpften Rundenkommentars löschen',ref('Customer'),object({version,confirm:{const:true}}),true)};
spec.paths['/bulk/preview']={post:op('Massenaktion schreibfrei prüfen; paid für Mitarbeiter/Administrator, whatsapp nur Administrator',ref('BulkPreview'),ref('BulkRequest'))};
spec.paths['/bulk/commit']={post:op('Freigabe bestätigen: aktueller Zeitraum, serverseitige Rollenprüfung, Einzelresultate; identische batch_id wird nicht erneut ausgeführt',ref('BulkResult'),object({batch_id:{type:'string',format:'uuid'},confirm:{const:true}}))};
const initialPassword={type:'string',minLength:15,maxLength:128,writeOnly:true,description:'Temporäres Passwort ausschließlich an den Identity Provider; Änderung bei nächster Anmeldung, niemals Teil einer Antwort oder eines Audit-Logs.'};
spec.paths['/users'].post=op('Benutzer anlegen, Passwort neu setzen, Rolle ändern oder Konto sperren',object({ok:{type:'boolean'},subject:str,signed_out:{type:'boolean'}},['ok']),{oneOf:[
 object({action:{const:'create'},username:{type:'string',minLength:3,maxLength:64},name:str,password:initialPassword,role:{enum:['admin','employee']}},['action','username','password','role']),
 object({action:{const:'reset'},subject:str,password:initialPassword}),
 object({action:{const:'active'},subject:str,active:{type:'boolean'}}),
 object({action:{const:'role'},subject:str,role:{enum:['admin','employee']}})
]},true);
spec.paths['/health']={get:{summary:'Betriebsbereitschaft ohne Kundendaten',security:[],responses:{200:response(object({status:{const:'ok'}})),503:response(object({status:{const:'not_ready'}}),'Migration oder Datenbank nicht bereit')}}};

spec.components.schemas.ImportPreview.properties.profile={type:'string',enum:['unified','mgmt','customers']};
spec.components.schemas.Customer.required.push('mac_mode');
spec.components.schemas.Settings.required.push('default_country');

Object.assign(spec.components.schemas.UnpaidItem.properties,spec.components.schemas.Period.properties);
spec.components.schemas.Report.properties.periods=array(object({...spec.components.schemas.Period.properties,customer:ref('Customer')}));
spec.components.schemas.Report.required.push('periods');

spec.components.schemas.ImportRequest.properties.mode={type:'string',enum:['all','existing_only'],default:'all',description:'existing_only aktualisiert ausschließlich vorhandene Konten anhand des Benutzernamens. Keine Neuanlagen; Kennungswechsel brauchen approve_mac pro Zeile.'};
spec.components.schemas.ImportPreview.properties.mode={type:'string',enum:['all','existing_only']};
spec.components.schemas.ImportPreview.required.push('mode');
spec.components.schemas.ImportPreview.properties.counts.properties.unmatched=integer;
spec.components.schemas.ImportPreview.properties.counts.required.push('unmatched');
spec.components.schemas.ImportRow.properties.category.enum.push('unmatched');
Object.assign(spec.components.schemas.ImportRow.properties,{previous_mac:str,previous_mac_mode:{enum:['mac','identifier']},requires_mac_approval:{type:'boolean'}});
spec.paths['/imports/commit'].post.requestBody.content['application/json'].schema.properties.selection.items.properties.approve_mac={const:true,description:'Nur explizit für diese Zeile bestätigen. Bei abweichender Kennung im Aktualisierungsmodus zwingend.'};
const backupJob=object({id:{type:'string',format:'uuid'},status:{enum:['running','ready','failed','downloading']},filename:str,expires_at:{type:'string',format:'date-time'},bytes:integer,error:str},['id','status','filename','expires_at']);
spec.components.schemas.BackupJob=backupJob;
const updateId={type:'string',format:'uuid'};
const updateState=object({
 enabled:{type:'boolean'},own:{type:'boolean'},fresh:{type:'boolean'},id:updateId,
 status:{enum:['idle','checking','current','available','preparing','ready','installing','complete','failed']},
 current:str,target:str,phase:str,error:str,filename:str,bytes:integer,expires:integer,
},['enabled']);
spec.components.schemas.ServerUpdate=updateState;
spec.paths['/updates']={get:{...op('Lokaler Updatedienst und Fortschritt der Installation',ref('ServerUpdate'),undefined,true),security:[{sessionCookie:[]}]}};
for(const [action,summary,body] of [
 ['check','GitHub-Stand auf master und Voraussetzungen prüfen',object({})],
 ['backup','Verschlüsselte Serversicherung erstellen',object({id:updateId,confirm:{const:true}})],
 ['install','Geprüften Stand erst nach dem Download installieren',object({id:updateId,confirm:{const:true},receipt:{type:'string',pattern:'^[a-f0-9]{64}$',description:'Letzte 32 Bytes der gespeicherten .tar.age-Datei in Hex.'}})],
] as const) {
 spec.paths['/updates/'+action]={post:{...op(summary,ref('ServerUpdate'),body,true),security:[{sessionCookie:[]}],responses:{202:response(ref('ServerUpdate'),'Schritt gestartet'),...errors}}};
}
spec.paths['/updates/{id}/download']={parameters:[{name:'id',in:'path',required:true,schema:updateId}],get:{
 summary:'Verschlüsseltes Serverbackup des eigenen Updates herunterladen',security:[{sessionCookie:[]}],
 responses:{200:{description:'Serversicherung (.tar.age)',content:{'application/octet-stream':{schema:{type:'string',format:'binary'}}}},...errors}
}};
spec.paths['/backups']={
 get:{...op('Backup-Verfügbarkeit; nur persönliche Administratorsitzung',object({available:{type:'boolean'},reason:{type:['string','null']}}),undefined,true),security:[{sessionCookie:[]}]},
 post:{...op('PostgreSQL-Dump asynchron erstellen; höchstens 3/15 Minuten pro Administrator',ref('BackupJob'),object({}),true),security:[{sessionCookie:[]}],responses:{202:response(ref('BackupJob'),'Backup gestartet'),...errors}}
};
spec.paths['/backups/{backup_id}']={parameters:[{name:'backup_id',in:'path',required:true,schema:{type:'string',format:'uuid'}}],get:{...op('Status ausschließlich für erstellenden Administrator',ref('BackupJob'),undefined,true),security:[{sessionCookie:[]}]}};
spec.paths['/backups/{backup_id}/download']={parameters:[{name:'backup_id',in:'path',required:true,schema:{type:'string',format:'uuid'}}],get:{summary:'Einmaliger geschützter PostgreSQL-Custom-Dump-Download; Datei anschließend entfernen',security:[{sessionCookie:[]}],responses:{200:{description:'Dump für pg_restore; Dateiname über Content-Disposition',content:{'application/octet-stream':{schema:{type:'string',format:'binary'}}}},...errors}}};

spec.components.schemas.ImportRequest.properties.mapping.description='Dateispalte → Zielfeld. name und mac_address sind erforderlich; service_end ist optional. Fehlendes/leeres Datum erhält vorhandene Enddaten.';
spec.components.schemas.ImportRequest.properties.mode.description='all: Name und Kennung gemeinsam; existing_only: vorhandene Konten auch über eindeutigen Einzelfeldtreffer prüfen. Datum, Name und MAC sind unabhängig freigebbar. Keine Neuanlagen in existing_only.';
Object.assign(spec.components.schemas.ImportRow.properties,{previous_name:str,requires_name_approval:{type:'boolean'},end_change:{type:'string',enum:['initial','update'],description:'initial: Serviceende erstmals setzen; update: vorhandenes Ende ändern.'}});
const importSelection=spec.paths['/imports/commit'].post.requestBody.content['application/json'].schema.properties.selection.items;
importSelection.required=['index'];
importSelection.properties.approve_mac={const:true,description:'Nur die vorgeschlagene MAC-/Kennungsänderung freigeben. Ohne Zustimmung bleibt die gespeicherte Kennung erhalten.'};
importSelection.properties.approve_name={const:true,description:'Nur die vorgeschlagene Namensänderung freigeben. Ohne Zustimmung bleibt der gespeicherte Name erhalten.'};
importSelection.properties.approve_end={type:'boolean',default:true,description:'Gültiges, tatsächlich geändertes Enddatum übernehmen. false erlaubt eine reine Namens-/Kennungsfreigabe. Fehlende oder leere Importdaten löschen kein Datum.'};
spec.components.schemas.DuePage=object({as_of:date,through:date,group:{type:'string',enum:['expired','upcoming']},total:integer,page:integer,per_page:integer,data:array(ref('Customer'))});
spec.paths['/customers/due']={get:{...op('Aktuelle Services: alle abgelaufenen oder heute bis einschließlich 15 Kalendertage, Europe/Vienna',ref('DuePage')),parameters:[{name:'group',in:'query',required:true,schema:{type:'string',enum:['expired','upcoming']}},{name:'page',in:'query',schema:{type:'integer',minimum:1,default:1}},{name:'per_page',in:'query',schema:{type:'integer',minimum:1,maximum:100,default:10}}]}};

Object.assign(spec.components.schemas.Settings.properties,{telegram_minute:{type:'integer',minimum:0,maximum:59,default:0},telegram_second_time:{type:['string','null'],pattern:'^([01][0-9]|2[0-3]):[0-5][0-9]$',default:null}});
for(const choice of spec.paths['/users'].post.requestBody.content['application/json'].schema.oneOf)if(choice.properties.role)choice.properties.role.enum.push('cashier');
spec.paths['/activity']={post:op('Benutzeraktivität aktualisieren; Hintergrundabfragen verlängern das Inaktivitätslimit nicht',object({ok:{const:true}}),object({}))};
spec.paths['/cashiers']={get:op('Aktive Kassierer zur Kundenzuweisung lesen',{})};
spec.paths['/cashier/customers']={get:{...op('Nur eigene aktuelle offene Kunden; ausschließlich Kassierer',object({data:array(ref('Customer'))})),description:'Kassierer haben ausschließlich diesen Listenendpunkt, den eigenen Kommentar-Endpunkt und die Zahlungsaktion für eigene aktuelle Zeiträume. Andere Kundenendpunkte, Reports, Import und Administration sind gesperrt.'}};
spec.paths['/customers/{id}/payment'].patch.description+=' Kassierer dürfen ausschließlich eigene aktuelle offene Zeiträume auf Bezahlt setzen. Wiederholungen sind idempotent.';
const restoreJob=object({id:{type:'string',format:'uuid'},status:{enum:['validating','ready','restoring','complete','failed']},step:str,target:str,safety_backup:str,error:str,expires_at:{type:'string',format:'date-time'}},['id','status','step','target']);
spec.components.schemas.RestoreJob=restoreJob;
spec.paths['/backups/restore']={post:{...op('Custom-Dump hochladen und in isolierter Datenbank prüfen; höchstens 5 Minuten alte Admin-Anmeldung',ref('RestoreJob'),undefined,true),security:[{sessionCookie:[]}],requestBody:{required:true,content:{'multipart/form-data':{schema:object({file:{type:'string',format:'binary',description:'.dump, PostgreSQL Custom, maximal 50 MiB'}})}}},responses:{202:response(ref('RestoreJob')),...errors}}};
const restoreId={name:'restore_id',in:'path',required:true,schema:{type:'string',format:'uuid'}};
spec.paths['/backups/restore/{restore_id}']={parameters:[restoreId],get:{...op('Upload- und Wiederherstellungsfortschritt',ref('RestoreJob'),undefined,true),security:[{sessionCookie:[]}]}};
spec.paths['/backups/restore/{restore_id}/confirm']={parameters:[restoreId],post:{...op('Zieldatenbank ausdrücklich bestätigen; Sicherheitsbackup und atomare Wiederherstellung',ref('RestoreJob'),object({confirm:{const:true},target:str}),true),security:[{sessionCookie:[]}],responses:{202:response(ref('RestoreJob')),...errors}}};

const mfaPolicy=object({id:integer,version:integer,addresses:array(str),applied_addresses:array(str),applied_version:integer,status:{enum:['active','queued','applying','failed']},error:str,available:{type:'boolean'},updated_by:str,updated_at:str,changed:{type:'boolean'}},['id','version','addresses','applied_addresses','applied_version','status','error','available','updated_by','updated_at']);
spec.paths['/settings/mfa']={get:{...op('Exakte öffentliche IP-Ausnahmen für OTP und Aktivierungsstatus lesen',mfaPolicy,undefined,true),security:[{sessionCookie:[]}]},patch:{...op('IP-Liste prüfen und geänderte Regeln mit Caddy-/Keycloak-Neustart aktivieren; unveränderte Liste startet nichts',mfaPolicy,object({version:integer,addresses:array(str)}),true),security:[{sessionCookie:[]}]}};
spec.paths['/cashier/customers/{id}/comment']={parameters:[{name:'id',in:'path',required:true,schema:integer}],patch:{...op('Kassierer-Notiz zum eigenen aktuellen offenen Kunden hinzufügen',ref('Customer'),object({version:integer,period_id:integer,comment:{type:'string',minLength:1,maxLength:10000}})),description:'Ausschließlich Kassierer. Zuweisung, offener aktueller Zeitraum und Version werden erneut geprüft; keine weiteren Stammdatenänderungen. Autor und Änderung werden auditiert.'}};
const boolFlag={type:'boolean'};
const controlFlags=object({search:boolFlag,renew:boolFlag,payment:boolFlag,create:boolFlag,report:boolFlag,timed:boolFlag});
const controlState=object({configured:boolFlag,chat:{type:['string','null']},state:{enum:['off','pending','active','invalid']},
  version:integer,own:boolFlag,owner:{type:['string','null']},permissions:controlFlags,expires:{type:['integer','null']},
  writeUntil:integer,problem:{type:['string','null']},lastPoll:integer,fresh:boolFlag});
const controlInput=object({action:{enum:['pair','disconnect','save','grant','lock','test']},version:integer,permissions:controlFlags},['action','version']);
spec.paths['/settings/telegram-control']={
  get:{...op('Status der persönlichen Telegram-Steuerung lesen',controlState,undefined,true),security:[{sessionCookie:[]}]},
  post:{...op('Hauptbot verbinden, Berechtigungen speichern oder Schreibzugriff freigeben',controlState,controlInput,true),
    security:[{sessionCookie:[]}],description:'Persönliche Administratorsitzung. Für pair, save und grant ist eine frische Anmeldung erforderlich. save benötigt permissions.'},
};
const cashierRecipient=object({subject:str,name:str,username:str,chat_id:str});
spec.components.schemas.CashierTelegramSettings=object({version,enabled:{type:'boolean'},token_configured:{type:'boolean'},daily_time:{type:'string',pattern:'^([01][0-9]|2[0-3]):[0-5][0-9]$'},timezone:{const:'Europe/Vienna'},recipients:array(cashierRecipient)});
const cashierBotInput=object({version,enabled:{type:'boolean'},daily_time:{type:'string',pattern:'^([01][0-9]|2[0-3]):[0-5][0-9]$'},bot_token:{type:'string',maxLength:256,writeOnly:true,description:'Leer oder weggelassen behält den verschlüsselt gespeicherten Token; eigener Bot für Kassierer.'},remove_token:{type:'boolean'},recipients:array(object({subject:str,chat_id:{type:'string',pattern:'^$|^[1-9][0-9]{0,15}$'}}))},['version','enabled','daily_time','recipients']);
spec.paths['/settings/cashier-telegram']={get:op('Separaten Kassierer-Bot und persönliche Chatzuordnungen ohne Token lesen',ref('CashierTelegramSettings'),undefined,true),patch:op('Kassierer-Bot, verschlüsselten Token, tägliche Versandzeit und persönliche Chats speichern',ref('CashierTelegramSettings'),cashierBotInput,true)};
spec.paths['/messages/cashier-telegram-test']={post:op('Explizite Testnachricht mit Kassierername an dessen gespeicherten persönlichen Chat senden',object({status:{enum:['accepted','failed','unknown']}}),object({subject:str}),true)};
spec.paths['/messages/cashier-telegram-chats']={post:op('Private Chats nach /start beim separaten Kassierer-Bot laden; keine Nachrichtentexte zurückgeben',object({chats:array(object({chat_id:str,name:str,username:str}))}),object({}),true)};
spec.paths['/settings/versions']={get:op('Gemessene Laufzeitversionen und konfigurierte Container-, npm-, Go- und Java-Versionen lesen',object({generated_at:{type:'string',format:'date-time'},components:array(object({name:str,version:str,group:str,source:str,direct:{type:'boolean'},installed:{type:['boolean','null']}}))}),undefined,true)};

const roundStop=object({id:version,period:version,address:str,from:str,until:str});
const roundComment={type:'string',maxLength:10000,description:'Wird mit dem Wiener Tagesdatum am Stopp und im Kundenkommentar ergänzt. Die Gesamtlänge im Kundenkonto ist auf 10.000 Zeichen begrenzt.'};
const roundDraft=object({name:str,date:{type:'string',format:'date'},time:str,start:str,
  mode:{type:'string',enum:['auto','return','custom']},end:str,deadline:str,minutes:{type:'integer',minimum:1,maximum:180},
  stops:{...array(roundStop),minItems:1,maxItems:40}});
const roundId={name:'roundId',in:'path',required:true,schema:{type:'string',format:'uuid'}};
const roundResult={type:'object'};
function ownRound(summary:string,request?:unknown){
  return {...op(summary,roundResult,request),description:'Nur für Administratoren und Mitarbeiter. Jeder Benutzer verwaltet seine eigenen Runden.'};
}
spec.paths['/rounds']={
  get:ownRound('Runden, Besuchsverlauf und verfügbare Kunden'),
  post:{...ownRound('Runde anlegen',object({plan:roundDraft,start:{type:'boolean'}})),responses:{201:response(roundResult),...errors}},
};
spec.paths['/rounds/{roundId}']={parameters:[roundId],
  patch:ownRound('Bearbeiten, starten, abschließen oder Besuch verbuchen',{oneOf:[
    object({revision:version,action:{const:'edit'},draft:roundDraft}),
    object({revision:version,action:{enum:['start','finish']}}),
    object({revision:version,action:{const:'retry'},id:version}),
    object({revision:version,action:{const:'comment'},id:version,version,comment:{...roundComment,minLength:1}}),
    object({revision:version,action:{const:'visit'},id:version,result:{enum:['paid','missed']},version,comment:roundComment},['revision','action','id','result','version']),
    object({revision:version,action:{const:'visit'},id:version,result:{const:'skipped'},version,comment:roundComment},['revision','action','id','result','version']),
    object({revision:version,action:{const:'visit'},id:version,result:{const:'skipped'}}),
  ]}),
  delete:ownRound('Nur die Runde löschen',object({revision:version,confirm:{const:true}})),
};
spec.paths['/rounds/plan']={post:ownRound('Reihenfolge und Besuchszeiten lokal optimieren',roundDraft)};
spec.paths['/rounds/area']={post:ownRound('Gebietskarte lokal laden',object({ids:{...array(version),minItems:1,maxItems:25}}))};
spec.paths['/rounds/{roundId}/map']={parameters:[roundId],post:ownRound('Karte einer Runde lokal laden',object({revision:version}))};
spec.paths['/settings/rounds']={
  get:{...op('Konfigurationsstatus der Routenplanung',roundResult,undefined,true),security:[{sessionCookie:[]}]},
  post:{...op('Regionale Karten installieren oder aktualisieren',roundResult,object({action:{const:'update'}}),true),security:[{sessionCookie:[]}]},
};
