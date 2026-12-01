import {PDFDocument} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fontData from './assembly-font.ttf?inline';
import {insist} from './model';

export type EngagementSigner={name:string;email:string};
export type HourlyTerms={attorneyRateCents:number;paralegalRateCents:number;scope:string};
export const hourlyVersion=1;

export async function hourlyAgreement(title:string,firm:string,adverse:string,signers:EngagementSigner[],terms:HourlyTerms,at:string,reference:string) {
 const pdf=await PDFDocument.create();
 pdf.setTitle(title);pdf.setCreationDate(new Date(at));pdf.setModificationDate(new Date(at));
 pdf.registerFontkit(fontkit);
 const font=await pdf.embedFont(Uint8Array.from(atob(fontData.split(',')[1]),c=>c.charCodeAt(0)),{subset:true});
 const characters=new Set(font.getCharacterSet());
 const usd=(cents:number)=>'USD '+(cents/100).toFixed(2);
 let page=pdf.addPage([612,792]),y=740;
 const write=(value:string,size=11)=>{
  for(const paragraph of value.split(/\r?\n/)) {
   let line='';
   const draw=()=>{
    if(y<60){page=pdf.addPage([612,792]);y=740;}
    if(line)page.drawText(line,{x:54,y,size,font});
    y-=size+7;line='';
   };
   for(const word of paragraph.split(/\s+/).filter(Boolean)) {
    if(line&&font.widthOfTextAtSize(line+' '+word,size)>504)draw();
    if(line)line+=' ';
    for(const char of word) {
     insist(characters.has(char.codePointAt(0)!),'Use letter text supported by the agreement font');
     if(line&&font.widthOfTextAtSize(line+char,size)>504)draw();
     line+=char;
    }
   }
   draw();
  }
 };
 write('Hourly engagement agreement',19);
 write(firm);
 write(title);
 write('Agreement reference '+reference+' · Hourly form v'+hourlyVersion,10);
 write(' ');
 write('Client · '+signers[0].name+' <'+signers[0].email+'>');
 write('Payer · '+signers[1].name+' <'+signers[1].email+'>');
 write('Adverse party · '+adverse);
 write('Attorney hourly rate · '+usd(terms.attorneyRateCents));
 write('Paralegal hourly rate · '+usd(terms.paralegalRateCents));
 write(' ');
 write('Scope and additional terms',14);
 write(terms.scope);
 if(y<280){page=pdf.addPage([612,792]);y=740;}
 const fields=signers.map((signer,index)=>{
  y-=18;
  write((index===0?'Client':'Payer')+' signature · '+signer.name);
  const field={id:index===0?'client-signature':'payer-signature',label:index===0?'Client signature':'Payer signature',
   signer:index,type:'signature',page:pdf.getPageCount()-1,x:54/612,y:(792-y)/792,width:252/612,height:36/792};
  y-=48;
  return field;
 });
 return {pdfBase64:await pdf.saveAsBase64(),fields};
}
