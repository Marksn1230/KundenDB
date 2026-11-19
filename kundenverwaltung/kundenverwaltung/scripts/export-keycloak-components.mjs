// Regenerate when changing the upstream Keycloak release. Reads a verified local distribution.
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
const home=process.argv[2];if(!home)throw new Error('Usage: node scripts/export-keycloak-components.mjs KEYCLOAK_HOME');
const manifest=JSON.parse(fs.readFileSync('deploy/keycloak-security.json','utf8'));
if(!fs.existsSync(path.join(home,'lib/lib/main','org.keycloak.keycloak-core-'+manifest.keycloakVersion+'.jar')))throw new Error('Keycloak version does not match security manifest.');
const groups=['com.github.ben-manes.caffeine','com.google.protobuf','com.h2database','com.mysql','com.typesafe','com.webauthn4j','info.picocli','io.grpc','io.micrometer','io.opentelemetry.instrumentation','io.opentelemetry.semconv','io.opentelemetry','io.perfmark','io.reactivex.rxjava3','io.setl','net.java.dev.jna','org.bouncycastle','org.freemarker','org.hibernate.models','org.hibernate.orm','org.jspecify','org.liquibase','org.openjdk.nashorn','org.osgi','org.ow2.asm','org.postgresql','org.reactivestreams','org.twitter4j','org.graalvm.sdk'];
const components=new Map();
async function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
 const file=path.join(dir,entry.name);if(entry.isDirectory()){await walk(file);continue;}if(!entry.name.endsWith('.jar'))continue;
 const zip=await JSZip.loadAsync(fs.readFileSync(file));let found=false;
 for(const item of Object.values(zip.files))if(item.name.startsWith('META-INF/maven/')&&item.name.endsWith('/pom.properties')){
  const raw=await item.async('string'),props=Object.fromEntries(raw.split(/\r?\n/).filter(s=>s&&!s.startsWith('#')&&s.includes('=')).map(s=>{const i=s.indexOf('=');return[s.slice(0,i).trim(),s.slice(i+1).trim()];}));
  if(props.groupId&&props.artifactId&&props.version&&!props.version.includes('$')){const name=props.groupId+':'+props.artifactId;components.set(name+'@'+props.version,{name,version:props.version});found=true;}
 }
 if(!found){const group=groups.find(g=>entry.name.startsWith(g+'.'));const av=group&&entry.name.slice(group.length+1).match(/^(.*)-(\d[\w.]*?(?:-[a-zA-Z][\w.]*)?)\.jar$/);if(group&&av){const name=group+':'+av[1];components.set(name+'@'+av[2],{name,version:av[2]});}}
}}
await walk(path.join(home,'lib'));
const result={keycloakVersion:manifest.keycloakVersion,source:'Keycloak distribution Maven metadata and artifact filenames; security overrides applied at display time',components:[...components.values()].sort((a,b)=>a.name.localeCompare(b.name))};
fs.writeFileSync('deploy/keycloak-components.json',JSON.stringify(result,null,2)+'\n');console.log('Exported '+result.components.length+' Keycloak library versions.');
