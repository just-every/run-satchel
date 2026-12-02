import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';

export async function assertViewportFits(page){
 const initial=page.viewportSize();
 for(const viewport of [initial,initial.width===390?{width:1440,height:1000}:{width:390,height:844}]){
  await page.setViewportSize(viewport);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
  assert.equal(overflow,0,`Page fits at ${viewport.width}px`);
 }
 await page.setViewportSize(initial);
}

// Keep the real viewport fixed while documenting long forms. Element screenshots
// resize/scroll around oversized panels; viewport tiles show what a person sees.
export async function capturePanel(page,target,directory,stem){
 await mkdir(directory,{recursive:true});
 const box=await target.evaluate(element=>{const panel=element.closest('article.record')??element.closest('section.panel')??element,rect=panel.getBoundingClientRect();return {top:rect.top+window.scrollY,height:rect.height};});
 const step=page.viewportSize().height-80;
 for(let offset=0,index=0;offset<box.height;offset+=step,index++){
  await page.evaluate(top=>window.scrollTo({left:0,top,behavior:'instant'}),Math.max(0,box.top+offset-20));
  await page.screenshot({path:`${directory}/${stem}-${index}.png`});
 }
}
