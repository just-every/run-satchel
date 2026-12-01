import {canonicalJson,sha256} from '../../modules/import-kit/src/d1/index';
import {decode,mediaType} from '../documents';
import {date,insist,text,type Data} from '../model';
import {contactProfile} from '../contact-data';
import {calendarIcs} from './ics';
import {parseCsv} from './csv';
import {prepareMyCase,type MyCaseSource} from './mycase';
import {smokeballPackage} from './smokeball';
import {filevineAccount,filevinePackage,filevineSchema} from './filevine';

export const kinds=['contacts','matters','relationships','documents','notes','calls','emails','calendar','tasks','time','expenses','invoices','trust','grow'] as const;
export const mycaseExtraKinds=['fees','financial','portal','sms'] as const;
export type Kind=typeof kinds[number]|typeof mycaseExtraKinds[number];
export const kindsFor=(p:{schema:string})=>p.schema==='satchel-mycase-v1'?[...kinds.slice(0,kinds.indexOf('invoices')),'fees',...kinds.slice(kinds.indexOf('invoices')),'financial','portal','sms'] as Kind[]:[...kinds];
export type MoveRow={kind:Kind;id:string;identity:string;hash:string;value:Data;line:number};
export type MoveFile={id:string;name:string;sha256:string;contentBase64:string;modifiedAt:string;mime:string;size:number};
export type MovePackage={schema:string;account:string;phase:string;currency?:string;previousFingerprint?:string;extractedAt?:string;datasets:Record<Kind,string>;files:MoveFile[];staff:Record<string,string>;clientRepairs:Record<string,string>;coverage:Record<string,string>;counts:Record<Kind,number>;balances:Data;trustAccountId?:string;trustControls?:string;calendarMatters?:Record<string,string>;binaryArchive?:Data;mycase?:MyCaseSource;mycaseReview?:Data;sourceAccount?:string;mappingRevision?:string;sourceExports?:Data[];sourceWarnings?:string[];sourceFiles?:Data[];filevine?:{filename:string;csv:string;archivedPhases:string[]};filevineErrors?:string[]};
const columns:Record<Kind,string[]>={
 contacts:['id','name'],matters:['id','display_number','description','client_id','adverse_party','status','opened_at'],
 relationships:['id','matter_id','contact_id','relation'],documents:['id','matter_id','file_id','date','visibility'],
 notes:['id','matter_id','title','body','occurred_at','visibility'],calls:['id','matter_id','title','body','occurred_at','visibility'],emails:['id','matter_id','title','body','occurred_at','visibility'],
 calendar:['id','matter_id','title','date','time','timezone','duration_minutes'],tasks:['id','matter_id','title','due_date','status'],
 time:['id','matter_id','date','description','minutes','rate_cents','amount_cents','invoice_id'],expenses:['id','matter_id','date','description','amount_cents','invoice_id'],
 invoices:['id','matter_id','number','ordinal','date','total_cents','ar_cents','pdf_file_id'],trust:['id','matter_id','client_id','balance_cents','statement_date','source_reference','document_id'],
 grow:['id','name','summary','created_at'],
 fees:['id','matter_id','date','description','amount_cents','invoice_id','terms'],financial:['id','matter_id','client_id','ledger','kind','date','amount_cents','invoice_id','document_id','source_reference'],portal:['id','matter_id','title','body','occurred_at','visibility','thread_id','author','recipient'],sms:['id','matter_id','title','body','occurred_at','visibility','thread_id','author','recipient'],
};
export const money=(v:unknown,label:string)=>{const s=String(v);insist(/^\d{1,12}$/.test(s)&&Number.isSafeInteger(Number(s)),`${label} must be exact nonnegative USD cents`);return Number(s);};
const trustControlColumns=['client_id','matter_id','trust_account_id','balance_cents','source_reference'];
export function parseTrustControls(csv:string){
 insist(typeof csv==='string','Clio trust controls must be CSV text');
 const {headers,rows}=parseCsv(csv);
 insist(trustControlColumns.every(c=>headers.includes(c)),'Trust controls need client_id, matter_id, trust_account_id, balance_cents and source_reference');
 const ledgers=new Set<string>();
 const controls=rows.map(({line,value:v})=>{
  insist(!v.currency?.trim()||v.currency.trim()==='USD',`Trust controls row ${line}: only USD is supported`);
  const clientId=text(v.client_id,'Trust control client ID',300),matterId=text(v.matter_id,'Trust control matter ID',300),bankAccountId=text(v.trust_account_id,'Trust control bank mapping',100);
  const key=canonicalJson([matterId,bankAccountId]);
  insist(!ledgers.has(key),`Trust controls row ${line}: duplicate matter and bank account`);
  ledgers.add(key);
  return {clientId,matterId,bankAccountId,sourceCents:money(v.balance_cents,`Trust controls row ${line} balance`),sourceReference:text(v.source_reference,`Trust controls row ${line} source reference`),sourceLine:line};
 });
 return {rows:controls,unmappedColumns:headers.filter(c=>c!=='currency'&&!trustControlColumns.includes(c))};
}
export function timestamp(v:unknown,label:string){const s=text(v,label,40);insist(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===(s.includes('.')?s:s.slice(0,-1)+'.000Z'),`${label} must be a UTC timestamp`);return s;}
export function parsePackage(input:unknown){
 insist(input&&typeof input==='object'&&!Array.isArray(input),'Supply a prepared migration package');
 const filevine=(input as Data).schema===filevineSchema?filevinePackage((input as Data).filevine,columns):undefined;
 const p=filevine?.movePackage??((input as Data).schema==='satchel-mycase-v1'?prepareMyCase(input as Data,columns) as unknown as MovePackage:(input as Data).schema==='satchel-smokeball-v1'?smokeballPackage(input as Data,columns):input as MovePackage);
 insist(['satchel-clio-v1','satchel-mycase-v1','satchel-smokeball-v1',filevineSchema].includes(p.schema),'Use a supported Clio, MyCase, Smokeball or Filevine export schema');
 insist(p.schema==='satchel-mycase-v1'||!p.mycase,'MyCase source envelope requires its own schema');
 text(p.account,'Source account reference',100);
 if(!filevine){
  insist(p.account!==filevineAccount&&!p.filevine,'Filevine project identities require the Filevine CSV schema');
  timestamp(p.extractedAt,'Extraction time');
 }
 insist(p.phase==='snapshot'||p.phase==='delta','Choose snapshot or delta');
 if(p.phase==='delta')insist(typeof p.previousFingerprint==='string'&&/^[a-f0-9]{64}$/.test(p.previousFingerprint),'A delta must name its preceding completed package');
 insist(p.datasets&&p.counts&&p.coverage&&p.balances&&p.staff&&p.clientRepairs,'Supply datasets, counts, coverage, balances and explicit staff and client mappings');
 insist(Array.isArray(p.files)&&p.files.length<=500,'Supply at most 500 small originals per package');
 insist(JSON.stringify(p).length<=12_000_000,'Split packages larger than 12 MB into reviewed deltas');
 insist(p.trustControls===undefined||p.schema==='satchel-clio-v1','Trust controls are supported for Clio packages');
 insist(p.trustControls===undefined||p.currency===undefined||p.currency==='USD','Clio trust controls require USD');
 const trustControls=p.trustControls===undefined?undefined:parseTrustControls(p.trustControls);
 const errors:string[]=[...(p.mycaseReview?.errors??[]),...(filevine?p.filevineErrors??[]:[])],warnings:string[]=[...(p.mycaseReview?.warnings??[]),...(p.sourceWarnings??[])],records:MoveRow[]=[];
 const fail=(message:string)=>errors.push(message);
 const files=new Map<string,MoveFile>();
 for(const f of p.files){
  text(f.id,'Original identity',100);text(f.name,'Original filename',240);insist(!/[\x00-\x1f/\\]/.test(f.name),'Original filenames cannot contain paths');
  const bytes=decode(f.contentBase64);timestamp(f.modifiedAt,'Original modification time');
  insist(/^[a-f0-9]{64}$/.test(f.sha256)&&sha256(bytes)===f.sha256,'Original hash does not match its bytes');
  insist(!files.has(f.id),'Original file identities must be unique');
  files.set(f.id,{...f,mime:mediaType(bytes),size:bytes.length});
 }
 for(const kind of kindsFor(p)){
  if(typeof p.datasets[kind]!=='string'){fail(`Missing ${kind} dataset; provide its header even when empty`);continue;}
  const parsed=kind==='calendar'&&p.datasets[kind].startsWith('BEGIN:VCALENDAR')?calendarIcs(p.datasets[kind],p.calendarMatters):parseCsv(p.datasets[kind]),missing=columns[kind].filter(c=>!parsed.headers.includes(c));
  insist(!missing.length,`${kind}: missing required columns ${missing.join(', ')}`);
  const ids=new Set<string>();
  for(const {line,value} of parsed.rows){
   const v:Data={...value};const sid=value.id?.trim();
   if(!sid||sid.length>300||ids.has(sid)){fail(`${kind} row ${line}: missing or duplicate source identity`);continue;}ids.add(sid);
   for(const key of columns[kind])if(v[key]===undefined)fail(`${kind} row ${line}: missing ${key}`);
   if(v.staff_id&&!p.staff[v.staff_id])fail(`${kind} ${sid}: map source staff ${v.staff_id} to an active firm member`);
   try{
    insist(!v.currency||v.currency==='USD','Only source USD records are supported; do not silently convert currency');
    for(const key of Object.keys(v)){
     if(key.endsWith('_cents')||key==='ordinal')money(v[key],`${kind} ${sid} ${key}`);
     if((key==='date'||key.endsWith('_date'))&&v[key])date(v[key]);
     if((key.endsWith('_at'))&&v[key])timestamp(v[key],`${kind} ${sid} ${key}`);
    }
    if(kind==='contacts'&&v.profile)contactProfile(JSON.parse(v.profile));
    if(kind==='contacts'||kind==='grow'){text(v.name,'Contact name',300);if(v.email)insist(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email),'Supply a valid contact email');}
    if(kind==='calendar'){insist(/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time),'Use a 24-hour calendar time');new Intl.DateTimeFormat('en-US',{timeZone:v.timezone});insist(/^\d+$/.test(v.duration_minutes)&&Number(v.duration_minutes)>=5&&Number(v.duration_minutes)<=1440,'Calendar duration must be 5–1440 minutes');insist(!v.frequency||['once','daily','weekly'].includes(v.frequency),'Map a supported calendar frequency');for(const [key,max] of [['repeat_interval',12],['occurrences',104]] as const)if(v[key])insist(/^\d+$/.test(v[key])&&Number(v[key])>=1&&Number(v[key])<=max,'Map a finite supported calendar recurrence');}
    if(kind==='tasks')insist(['open','done'].includes(v.status),'Task status must be open or done');
    if(kind==='matters'){
     text(v.display_number,'Matter number',200);text(v.description,'Matter title',200);if(!filevine)text(v.adverse_party,'Adverse party',200);
     insist(['open','closed'].includes(v.status),'Matter status must be open or closed');
     if(v.status==='closed')timestamp(v.closed_at,'Closed time');
     if(v.fields)insist(JSON.parse(v.fields)&&typeof JSON.parse(v.fields)==='object','Matter fields must be a JSON object');
    }
    if(['time','expenses'].includes(kind)){text(v.description,'Work description',2000);if(kind==='time')insist(/^\d+$/.test(v.minutes)&&Number(v.minutes)>=1&&Number(v.minutes)<=1440,'Time must contain 1–1440 minutes');}
    if(kind==='fees'){
     text(v.description,'Source fee description',2000);
     if(!v.invoice_id){const terms=JSON.parse(v.terms);insist(terms&&['flat','retainer','milestone'].includes(terms.kind)&&['on_approval','period_end','milestone'].includes(terms.earning)&&['permitted','prohibited'].includes(terms.trustDraw),'Unbilled fees need exact native fee terms for human review');}
    }
    if(kind==='financial'){
     insist(['ar','trust'].includes(v.ledger),'Map AR or trust source activity explicitly');
     insist((v.ledger==='ar'?['invoice','payment','credit','refund']:['opening','deposit','withdrawal']).includes(v.kind),'Map a supported historical financial activity kind');
     insist(Number(v.amount_cents)>0,'Financial activity needs a positive exact amount');
     insist(v.ledger!=='ar'||v.invoice_id,'AR activity must name its source invoice');
     insist(v.ledger!=='trust'||!v.invoice_id,'Trust activity cannot masquerade as an operating invoice allocation');
     text(v.source_reference,'Source financial reference',1000);
    }
    if(kind==='invoices')insist(Number(v.ar_cents)<=Number(v.total_cents)&&Number(v.ordinal)>0,'Invoice AR cannot exceed total; ordinal must be positive');
    if(kind==='documents')insist(['private','matter'].includes(v.visibility),'Map source document visibility explicitly');
    if(['notes','calls','emails','portal','sms'].includes(kind)){text(v.title,'History title',200);text(v.body,'History text',20000);}
    if(['notes','calls','emails','portal','sms'].includes(kind))insist(['private','team'].includes(v.visibility),'Map source history visibility explicitly');
    if(kind==='relationships'){if(v.other_contact_id){text(v.relation,'Contact relationship',200);insist(v.other_contact_id!==v.contact_id,'A contact relationship needs two different contacts');}else insist(['client','adverse','insurer','witness','expert','counsel'].includes(v.relation),'Map a supported native matter role');}
    if(['documents','invoices'].includes(kind)){
     const file=files.get(kind==='documents'?v.file_id:v.pdf_file_id);
     if(!file)fail(`${kind} ${sid}: missing original ${kind==='documents'?v.file_id:v.pdf_file_id}; supply it before apply`);
     if(kind==='invoices'&&file&&file.mime!=='application/pdf')fail(`Invoice ${sid}: supply the original PDF`);
    }
   }catch(e){fail(`${kind} ${sid}: ${(e as Error).message}`);}
   const file=['documents','invoices'].includes(kind)?files.get(kind==='documents'?v.file_id:v.pdf_file_id):undefined;
   const {source_line,...filevineValues}=v;
   records.push({kind,id:sid,identity:sha256(canonicalJson([p.account,kind,sid])),hash:sha256(canonicalJson({value:filevine?filevineValues:v,mapping:{...(p.schema==='satchel-smokeball-v1'?{revision:p.mappingRevision}:{}),...(kind==='matters'||p.mycase&&['trust','financial'].includes(kind)?{clientId:p.clientRepairs[v.client_id]??v.client_id??null}:{}),...(v.staff_id?{staff:p.staff[v.staff_id]??null}:{}),...(kind==='trust'?{trustAccountId:p.trustAccountId??null}:{})},...(file?{file:{id:file.id,sha256:file.sha256,modifiedAt:file.modifiedAt,name:file.name}}:{})})),value:v,line:filevine&&kind==='matters'?Number(source_line):line});
  }
  if(!Number.isSafeInteger(p.counts[kind])||p.counts[kind]<ids.size)fail(`${kind}: cumulative source count cannot be below package count`);
  if(p.coverage[kind]!=='complete')warnings.push(`${kind}: source history is not complete; retrieve an authorized supplemental export before cutover`);
 }
 insist(records.length<=1000&&(records.length>0||(filevine&&errors.length>0)||(p.phase==='delta'&&trustControls!==undefined)),'Supply 1–1,000 records or a Clio trust controls delta');
 if(p.mycase&&records.some(r=>['time','expenses','fees','invoices','trust','financial'].includes(r.kind))&&p.currency!=='USD')fail('Money datasets require explicitly reviewed source currency USD; currency conversion is not supported');
 const byKind=(kind:Kind)=>records.filter(r=>r.kind===kind),contactIds=new Set(byKind('contacts').map(r=>r.id)),matterIds=new Set(byKind('matters').map(r=>r.id));
 const references=records.flatMap(r=>r.kind==='matters'?[{row:r,kind:'contacts' as Kind,id:p.clientRepairs[r.value.client_id]??r.value.client_id}]:r.value.matter_id?[{row:r,kind:'matters' as Kind,id:r.value.matter_id}]:[]);
 for(const r of byKind('relationships')){references.push({row:r,kind:'contacts',id:r.value.contact_id});if(r.value.other_contact_id)references.push({row:r,kind:'contacts',id:r.value.other_contact_id});}
 for(const r of byKind('trust')){references.push({row:r,kind:'documents',id:r.value.document_id});references.push({row:r,kind:'contacts',id:p.clientRepairs[r.value.client_id]??r.value.client_id});}
 for(const r of [...byKind('time'),...byKind('expenses'),...byKind('fees'),...byKind('financial')])if(r.value.invoice_id)references.push({row:r,kind:'invoices',id:r.value.invoice_id});
 for(const r of byKind('financial')){references.push({row:r,kind:'contacts',id:p.clientRepairs[r.value.client_id]??r.value.client_id});references.push({row:r,kind:'documents',id:r.value.document_id});}
 for(const k of ['billedCents','unbilledCents','arCents','trustCents'])money(p.balances[k],k);
 return {package:p,records,files,references,errors,warnings,trustControls,fingerprint:sha256(canonicalJson(p)),kinds:kindsFor(p),mappingVersion:p.mycase?`${p.schema}:${p.mycase.mappingRevision}`:p.schema+(p.mappingRevision?':'+p.mappingRevision:''),columns,contactIds,matterIds,filevineRetainedFields:filevine?.retainedFields};
}
