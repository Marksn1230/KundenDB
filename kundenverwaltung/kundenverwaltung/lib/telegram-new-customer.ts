import {all,audit,get} from './db';
import {addMonths,calendarDate,customerSchema,normalizeIdentifier,packages,today,type CustomerInput,AppError} from './domain';
import {createCustomer} from './customers';
import {validatedPhone} from './phone';
import {button,cancel,pager,ref,webLink,type Form,type Draft,type Link,type Step,type Screen,type Button} from './telegram-control';

const format=(s:string)=>s.split('-').reverse().join('.');
const fields:Step[]=['name','mac','provider','assignee','months','start','phone','cashier','payment'];
const labels=['Name','MAC oder Kennung','Anbieter','Zuordnung','Paket','Servicebeginn','Handynummer','Kassierer','Zahlungsstatus'];
const values={
  provider:customerSchema.shape.provider.unwrap().unwrap().options,
  assignee:customerSchema.shape.assignee.unwrap().unwrap().options,
};
type Account={subject:string;name:string};

export async function newCustomer(link:Link,form:Form,canPay:boolean):Promise<Screen>{
  const {step,value,page=0}=form;
  const data:Draft={...form.data};
  const index=step==='identifier'?1:fields.indexOf(step);
  const title=`➕ Neuer Kunde · ${index+1}/${fields.length}\n\n`;
  const action=(next:Step,option?:string):Form=>({kind:'form',step:next,data,edit:form.edit,value:option});
  const pick=(title:string,option=title)=>button(title,action(step,option));
  const prompt=(text:string,buttons:Button[][]=[]):Screen=>({
    text:title+text,rows:[...buttons,cancel()],dialog:action(step),
  });
  const advance=()=>newCustomer(link,action(form.edit?'preview':fields[index+1]||'preview'),canPay);

  if (step==='edit') {
    return {text:'Was möchtest du korrigieren?',dialog:action('edit'),rows:[
      ...fields.map((s,i)=>[button(labels[i],{kind:'form',step:s,data,edit:true})]),cancel(),
    ]};
  }
  if (step==='preview'||step==='save') {
    const {cashierName,...raw}=data;
    const c=customerSchema.parse(raw);
    if (!c.service_start||!c.package_months||!c.provider||!c.assignee) return {text:'Bitte die Anlage mit /neu neu beginnen.'};
    if (c.payment_status==='Bezahlt'&&!canPay) return {text:'Die Berechtigung für Zahlungen fehlt.'};
    if (c.cashier_subject&&!await get("SELECT subject FROM principals WHERE subject=? AND name=? AND role='cashier' AND active=1",c.cashier_subject,cashierName||'')) {
      return {text:'Der Kassierer hat sich geändert. Bitte korrigiere die Zuordnung.',dialog:action('edit'),
        rows:[[button('Korrigieren',{...action('cashier'),edit:true})],cancel()]};
    }
    if (step==='save') {
      const result=await createCustomer(c,link.owner);
      await audit(link.owner,'telegram.control.create',String(result.id),{period:result.period_id});
      return {text:`✅ Kunde angelegt\n\n${result.name} · ${result.customer_number}\n${result.mac_address}\nGültig bis ${format(result.service_end!)} · ${result.payment_status}`,
        rows:[[button('Kunde anzeigen',{kind:'view',ref:ref(result)})],webLink(link,'/kunden/'+result.id,'In Kundenraum öffnen'),[button('Menü',{kind:'menu'})]]};
    }
    return {text:[
      '📋 Kundenanlage prüfen','',c.name,c.mac_address,c.provider+' · '+c.assignee,c.package_months+(c.package_months===1?' Monat':' Monate'),
      format(c.service_start)+' → '+format(addMonths(c.service_start,c.package_months)),
      'Telefon · '+(c.phone||'ohne'),'Kassierer · '+(cashierName||'ohne'),c.payment_status,
      '', 'Erst mit deiner Bestätigung wird der Kunde angelegt.',
    ].join('\n'),dialog:action('preview'),rows:[
      [button('✅ Kunden anlegen',action('save'))],[button('Korrigieren',action('edit'))],cancel(),
    ]};
  }
  if (step==='name') {
    if (!value||value.length>160||/[\p{Cc}]/u.test(value)) return prompt('Bitte den Kundennamen senden (1 bis 160 Zeichen).');
    data.name=value;
  } else if (step==='mac'||step==='identifier') {
    const rows=[[button(step==='mac'?'Freie Kennung verwenden':'MAC-Adresse verwenden',action(step==='mac'?'identifier':'mac'))]];
    if (!value) return prompt(step==='mac'?'Bitte die MAC-Adresse senden.':'Bitte die freie Kennung senden.',rows);
    data.mac_mode=step==='mac'?'mac':'identifier';
    try{data.mac_address=normalizeIdentifier(value,data.mac_mode);}
    catch(e){if(e instanceof AppError)return prompt(e.message,rows);throw e;}
  } else if (step==='provider'||step==='assignee') {
    const options:readonly string[]=values[step];
    if (!value||!options.includes(value)) return prompt(labels[index]+' wählen.',[options.map(v=>pick(v))]);
    if (step==='provider') data.provider=value as CustomerInput['provider'];
    else data.assignee=value as CustomerInput['assignee'];
  } else if (step==='months') {
    const months=packages.find(n=>String(n)===value);
    if (!months) return prompt('Welches Paket?', [packages.map(n=>pick(n+' M',String(n)))]);
    data.package_months=months;
  } else if (step==='start') {
    const date=value?.replace(/^(\d\d)\.(\d\d)\.(\d{4})$/,'$3-$2-$1');
    if (!date||!calendarDate(date)||!calendarDate(addMonths(date,data.package_months!))) {
      return prompt('Servicebeginn wählen oder Datum als TT.MM.JJJJ senden.',[[pick('Heute · '+format(today()),today())]]);
    }
    data.service_start=date;
  } else if (step==='phone') {
    const rows=[[pick('Überspringen','-')]];
    if (!value) return prompt('Optional die Handynummer senden.',rows);
    const config=await get<{default_country:string}>('SELECT default_country FROM integration_settings WHERE id=1');
    try{data.phone=value==='-'?'':validatedPhone(value,config?.default_country||'AT').number;}
    catch(e){if(e instanceof AppError)return prompt(e.message,rows);throw e;}
  } else if (step==='cashier') {
    const people=await all<Account>("SELECT subject,name FROM principals WHERE role='cashier' AND active=1 ORDER BY name,subject");
    const chosen=people.find(p=>p.subject===value);
    if (!chosen&&value!=='-') return prompt('Kassierer zuordnen?',[
      ...people.slice(page*6,page*6+6).map(p=>[pick(p.name.slice(0,55),p.subject)]),
      pager(page,people.length,6,n=>({...action(step),page:n})),[pick('Ohne Kassierer','-')],
    ]);
    data.cashier_subject=chosen?.subject||null;
    data.cashierName=chosen?.name;
  } else if (step==='payment') {
    if (value!=='Unbezahlt'&&value!=='Unbekannt'&&!(value==='Bezahlt'&&canPay)) {
      return prompt('Zahlungsstatus wählen.',[[pick('Unbezahlt'),pick('Unbekannt')],canPay?[pick('Bezahlt')]:[]]);
    }
    data.payment_status=value;
  }
  return advance();
}
