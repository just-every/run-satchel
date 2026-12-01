import assert from 'node:assert/strict';
import test from 'node:test';
import {harness,open} from './harness.mjs';

test('AGENT-003 compares retained order versions through the matter deadline review',async()=>{
 const h=await harness();
 try{
  const m=await open(h),documents='/matters/'+m.id+'/documents',compare='/matters/'+m.id+'/order-comparison';
  const upload=(name,body,extra={})=>h.json(documents,{name,mime:'text/plain',visibility:'matter',contentBase64:Buffer.from(body).toString('base64'),...extra},h.owner);
  const oldOrder='Responses are due on October 8, 2027.\nThe hearing is set for October 12, 2027.\nFile exhibits by October 5, 2027.';
  const amendedOrder='Responses are due on 10/11/2027.\nThe hearing is set for October 19, 2027.\nFile exhibits by October 5, 2027.';
  const earlier=await upload('Order.txt',oldOrder);
  const amended=await upload('Amended order.txt',amendedOrder,{documentId:earlier.id,revision:earlier.revision});
  const selection={earlier:{documentId:earlier.id,version:1},amended:{documentId:amended.id,version:2}};
  const review=await h.json(compare,selection,h.owner);
  assert.deepEqual(review.rows.map(row=>[row.expression,row.suggestedDate,row.uncertain]),[
   ['10/11/2027',null,true],['October 19, 2027','2027-10-19',false]
  ]);
  assert.deepEqual(review.rows.map(row=>[row.earlier.text,row.amended.text]),[
   ['Responses are due on October 8, 2027.','Responses are due on 10/11/2027.'],
   ['The hearing is set for October 12, 2027.','The hearing is set for October 19, 2027.']
  ]);
  for(const [side,version,original] of [['earlier',1,oldOrder],['amended',2,amendedOrder]]){
   const citation=review.rows[1][side];
   assert.deepEqual([citation.documentId,citation.version,citation.page,citation.sha256],[earlier.id,version,1,amended.versions[version-1].sha256]);
   const file=await h.request('/api/satchel/documents/'+citation.documentId+'/file?version='+version+'&sha256='+citation.sha256,undefined,h.owner);
   assert.equal(file.status,200);
   assert.equal(await file.text(),original);
  }
 }finally{await h.close();}
});
