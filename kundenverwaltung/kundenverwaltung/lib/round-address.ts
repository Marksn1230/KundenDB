import {DatabaseSync} from 'node:sqlite';
import {createReadStream} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import path from 'node:path';
import {fail} from './domain';

export type Coordinates=[number,number];
const fold=(v:string)=>v.toLowerCase().replaceAll('ß','ss').normalize('NFD').replace(/\p{M}/gu,'')
  .replace(/\bsankt\b/g,'st').replace(/[^\p{L}\d]/gu,'');
const road=(v:string)=>fold(v).replace(/str$/,'strasse');
const sizeByPlace:Record<string,number>={city:32,town:25,suburb:23,quarter:20,village:19,hamlet:17};

// Runs in a separate worker process. Keep only a search key and the coordinates needed
// for the three regions, with no copy of customer records or full-text geocoder.
export async function buildAddressIndex(dir:string){
  const db=new DatabaseSync(path.join(dir,'addresses.sqlite'));
  const places:string[]=[],counts:Record<string,number>={wien:0,niederosterreich:0,burgenland:0};
  try{
    db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-30000; CREATE TABLE locations (k TEXT, postal TEXT, city TEXT, lat INTEGER, lon INTEGER); BEGIN');
    const insert=db.prepare('INSERT INTO locations VALUES (?,?,?,?,?)');
    const rows=createInterface({input:createReadStream(path.join(dir,'addresses.tsv')),crlfDelay:Infinity});
    for await(const row of rows){
      const [street,num,code,town,region,place,y,x]=row.split('\t');
      const lat=Number(y),lng=Number(x);
      if(!Object.hasOwn(counts,region)||!(lat>=46000000&&lat<=50000000&&lng>=14000000&&lng<=18000000))continue;
      const city=fold(town||(region==='wien'?'Wien':''));
      if(place){
        if(Object.hasOwn(sizeByPlace,place))places.push([sizeByPlace[place],lat/1e6,lng/1e6,street].join('\t'));
        if(place==='station'||['town','city','village'].includes(place)){
          insert.run((place==='station'?'!':'@')+fold(street),code,city,lat,lng);
          if(region==='wien'&&/^Wien /i.test(street))insert.run('!'+fold(street.slice(5)),code,city,lat,lng);
        }
        continue;
      }
      if(!street||!num)continue;
      const key=road(street)+'#';
      insert.run(key+fold(num),code,city,lat,lng);
      const range=/^(\d+)\s*[-–]\s*(\d+)$/.exec(num);
      if(range&&Number(range[2])-Number(range[1])<=30){
        for(let i=Number(range[1]);i<=Number(range[2]);i+=2)insert.run('~'+key+i,code,city,lat,lng);
      }
      counts[region]++;
    }
    db.exec('COMMIT; CREATE INDEX lookup ON locations(k);');
    if(db.prepare('PRAGMA quick_check').get()?.quick_check!=='ok')throw Error('Address index');
    await writeFile(path.join(dir,'places.tsv'),places.sort().reverse().join('\n'));
    return counts;
  }finally{db.close()}
}

type Row={city:string;postal:string;lat:number;lon:number};
export function resolveAddresses(dir:string,entries:{address:string;label:string}[]):Coordinates[]{
  const db=new DatabaseSync(path.join(dir,'addresses.sqlite'),{readOnly:true});
  try{
    const statement=db.prepare('SELECT postal,city,lat,lon FROM locations WHERE k=?');
    const cache=new Map<string,Coordinates>();
    return entries.map(({address,label})=>{
      const hit=cache.get(address);
      if(hit)return hit;
      const v=address.trim().replace(/,?\s+(?:österreich|austria|at)$/i,'');
      const coords=/^(4[6-9]\.\d{3,8})\s*,\s*(1[4-7]\.\d{3,8})$/.exec(v);
      if(coords)return [Number(coords[1]),Number(coords[2])];
      const postal=v.match(/\b(?:A-)?(\d{4})\b/i);
      let clean=v.replace(postal?.[0]??'',' ').trim().replace(/^,|,$/g,'').trim();
      // Accept both "1150 Wien, Märzstraße 1" and "Märzstr.1, 1150 Wien".
      clean=clean.replace(/^([^,\d]+),\s*(.+\d[^,]*)$/, '$2, $1').replace(/([a-zäöüß.])(\d)/i,'$1 $2');
      const parts=/^(.+?)\s*,?\s+(\d+(?:\s*[-–]\s*\d+)?[a-z]?)(?:\/\S+)*\s*(?:,|\s|$)\s*(.*)$/i.exec(clean);
      const key=parts?road(parts[1])+'#'+fold(parts[2]):'@'+fold(clean.split(',')[0]);
      const city=fold(parts?.[3]??clean.split(',')[1]??'');
      const select=(name:string)=>{
        let list=statement.all(name) as Row[];
        if(postal)list=list.filter(p=>p.postal===postal[1]);
        if(city)list=list.filter(p=>p.city===city||(!p.city&&!!postal));
        return list;
      };
      let rows=select(key);
      if(!rows.length&&parts)rows=select('~'+key);
      if(!rows.length&&!parts)rows=city==='wien'?select('!wien'+key.slice(1)):[];
      if(!rows.length&&!parts)rows=select('!'+key.slice(1));
      const first=rows[0];
      if(!first||rows.some(p=>Math.hypot((p.lat-first.lat)*.111,(p.lon-first.lon)*.074)>130)){
        fail(label+' ist auf der regionalen Karte '+(first?'mehrdeutig':'nicht zu finden')+'. Bitte Straße, Hausnummer und PLZ prüfen oder Koordinaten wie 48.2082, 16.3738 eintragen.',422);
      }
      const point:Coordinates=[first.lat/1e6,first.lon/1e6];
      cache.set(address,point);
      return point;
    });
  }finally{db.close()}
}
