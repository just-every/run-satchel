import {documentFile,visibleDocument} from './documents';
import {readableText} from './document-readable-text';
import {insist,integer,need,stmt,text,matter,human,type Actor,type Data} from './model';

const months='Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const monthDay='(?:'+months+')\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?';
const dateExpression=new RegExp('\\b(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[./-]\\d{1,2}(?:[./-]\\d{2,4})?|'+monthDay+'|\\d{1,2}\\s+(?:'+months+')\\.?(?:\\s+\\d{4})?|(?:\\d+|one|two|three|four|five|seven|ten|fourteen|thirty|sixty|ninety)\\s+(?:(?:business|calendar|court)\\s+)?(?:days?|weeks?|months?)\\s+(?:after|before|from|of|following)\\b|to be (?:set|determined)|TBD)\\b','gi');
const clean=(value:string)=>value.replace(/\s+/g,' ').trim().toLowerCase();
const monthNames=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];

function explicitDate(expression:string){
 const iso=expression.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
 const named=expression.match(new RegExp('^('+months+')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})$','i'));
 const reverse=expression.match(new RegExp('^(\\d{1,2})\\s+('+months+')\\.?\\s+(\\d{4})$','i'));
 const namedMonth=(name:string)=>monthNames.indexOf(name.toLowerCase().slice(0,3))+1;
 const parts=iso?[+iso[1],+iso[2],+iso[3]]:named?[+named[3],namedMonth(named[1]),+named[2]]:reverse?[+reverse[3],namedMonth(reverse[2]),+reverse[1]]:null;
 if(!parts)return null;
 const date=parts.map((part,i)=>String(part).padStart(i===0?4:2,'0')).join('-'),parsed=new Date(date);
 return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===date?date:null;
}

type Page={page:number;body:string};
function passages(pages:Page[],pdf:boolean){
 // PDF extraction emits physical lines. Keep wrapped dates and their surrounding
 // sentence together, while leaving text and office document structure intact.
 return pages.flatMap(({page,body})=>(pdf?body.replace(/\r?\n/g,' '):body).split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/).flatMap(line=>{
  const passage=line.trim(),dates=[...passage.matchAll(dateExpression)].map(match=>match[0]);
  if(!dates.length)return [];
  return [{page,passage,dates,key:clean(passage.replace(dateExpression,'{date}')),exact:clean(passage)}];
 }));
}

export async function orderSource(db:D1Database,actor:Actor,matterId:string,input:Data,current:boolean){
 const documentId=text(input?.documentId,'Order document',100),version=integer(input?.version,'Order version',1);
 const document=await visibleDocument(db,actor,documentId);
 insist(document.matter_id===matterId&&!document.erased_at,'Order file not found',404);
 if(current)insist(version===document.current_version,'Choose the current amended order version',409);
 const original=await stmt(db,'SELECT name,mime,declared_mime,sha256 FROM s_document_versions WHERE document_id=? AND version=? AND content_base64 IS NOT NULL',documentId,version).first<Data>();
 insist(original,'Order file version not found',404);
 insist(!input.sha256||input.sha256===original.sha256,'The order file no longer matches the cited version',409);
 return {document,original};
}

async function orderVersion(db:D1Database,actor:Actor,matterId:string,input:Data,current:boolean){
 const {document,original}=await orderSource(db,actor,matterId,input,current);
 const {documentId,version}=input;
 const file=await documentFile(db,actor,documentId,version,original.sha256);
 const extracted=await readableText(new Uint8Array(await file.arrayBuffer()),original.mime,{mime:original.mime,declaredMime:original.declared_mime,name:original.name}).catch(()=>null);
 insist(extracted&&extracted.pages.some(page=>page.body.trim()),'Order text is unavailable. Choose a readable original.',422);
 const citation={documentId,version,name:original.name as string,sha256:original.sha256 as string,unit:/^(text\/plain|application\/pdf|image\/)/.test(original.mime)?'page':'section'};
 return {document,citation,passages:passages(extracted.pages,original.mime==='application/pdf'),uncertain:Boolean(extracted.ocrPages||extracted.missing.length)};
}

export async function compareOrders(db:D1Database,actor:Actor,matterId:string,body:Data){
 human(actor);need(actor,'owner','lawyer');
 await matter(db,actor,matterId);
 const [earlier,amended]=await Promise.all([
  orderVersion(db,actor,matterId,body.earlier,false),
  orderVersion(db,actor,matterId,body.amended,true)
 ]);
 insist(earlier.citation.documentId!==amended.citation.documentId||earlier.citation.version!==amended.citation.version,'Choose two different order versions');
 const oldByText=new Map<string,typeof earlier.passages>();
 for(const passage of earlier.passages){
  const matches=oldByText.get(passage.exact)??[];matches.push(passage);oldByText.set(passage.exact,matches);
 }
 // Pair unchanged occurrences first. A repeated phrase must not hide an
 // additional occurrence or prevent two remaining changes from being matched.
 const matchedEarlier=new Set<(typeof earlier.passages)[number]>();
 const changedAmended=amended.passages.filter(passage=>{
  const unchanged=oldByText.get(passage.exact)?.pop();
  if(!unchanged)return true;
  matchedEarlier.add(unchanged);
  return false;
 });
 const oldByKey=new Map<string,typeof earlier.passages>();
 for(const passage of earlier.passages){
  if(matchedEarlier.has(passage))continue;
  const matches=oldByKey.get(passage.key)??[];matches.push(passage);oldByKey.set(passage.key,matches);
 }
 const newKeyCounts=new Map<string,number>();
 for(const passage of changedAmended)newKeyCounts.set(passage.key,(newKeyCounts.get(passage.key)??0)+1);
 const extractionNeedsReview=earlier.uncertain||amended.uncertain;
 const rows=changedAmended.flatMap(passage=>{
  const matches=oldByKey.get(passage.key);
  const before=matches?.length===1&&newKeyCounts.get(passage.key)===1?matches[0]:null;
  if(before)matchedEarlier.add(before);
  return passage.dates.flatMap((expression,index)=>{
   if(before&&clean(before.dates[index])===clean(expression))return [];
   const suggestedDate=explicitDate(expression);
   return [{
    earlier:before?{...earlier.citation,page:before.page,text:before.passage}:null,
    amended:{...amended.citation,page:passage.page,text:passage.passage},
    expression,suggestedDate,
    uncertain:!suggestedDate||!before||extractionNeedsReview
   }];
  });
 });
 const unmatchedEarlier=earlier.passages.filter(p=>!matchedEarlier.has(p))
  .map(p=>({...earlier.citation,page:p.page,text:p.passage}));
 const excerpts=[...rows.flatMap(row=>[row.amended,row.earlier]),...unmatchedEarlier];
 insist(rows.length+unmatchedEarlier.length<=40&&excerpts.every(p=>(p?.text.length??0)<=2000),
  'Orders exceed the review limit of 40 date changes and 2,000 characters per passage.',422);
 return {earlier,amended,rows,unmatchedEarlier,extractionNeedsReview};
}
