import {useCallback,useEffect,useRef,useState} from 'react';
import {Field,type Run} from './common';

const scanByteLimit=1024*1024;
const cameraUnavailable='The camera is unavailable. Choose a JPEG or PNG page, or try the camera again.';
type Step='closed'|'opening'|'camera'|'choose'|'review';

async function capturePage(video:HTMLVideoElement){
 const canvas=document.createElement('canvas');
 const scale=Math.min(1,2048/Math.max(video.videoWidth,video.videoHeight));
 canvas.width=Math.round(video.videoWidth*scale);
 canvas.height=Math.round(video.videoHeight*scale);
 const context=canvas.getContext('2d');
 if(!context||!canvas.width||!canvas.height)throw new Error('The camera has no page to capture yet.');
 context.drawImage(video,0,0,canvas.width,canvas.height);
 for(const quality of [0.9,0.75,0.6]){
  const image=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
  if(image?.type==='image/jpeg'&&image.size>0&&image.size<=scanByteLimit){
   const timestamp=new Date().toISOString().replaceAll(':','-');
   return new File([image],`Scan ${timestamp}.jpg`,{type:image.type});
  }
 }
 throw new Error('The camera image could not be saved within 1 MiB. Retake the page or choose a file.');
}

export function DocumentScan({run,saveOriginal}:{run:Run;saveOriginal:(file:File,visibility:string)=>Promise<unknown>}){
 const [step,setStep]=useState<Step>('closed'),[error,setError]=useState('');
 const [ready,setReady]=useState(false),[capturing,setCapturing]=useState(false),[saving,setSaving]=useState(false);
 const [page,setPage]=useState<File>(),[url,setUrl]=useState(''),[reviewReady,setReviewReady]=useState(false);
 const video=useRef<HTMLVideoElement>(null),opener=useRef<HTMLButtonElement>(null),heading=useRef<HTMLHeadingElement>(null);
 const stream=useRef<MediaStream|null>(null),request=useRef<AbortController|null>(null);
 const restoreFocus=useRef(false);

 const stopCamera=useCallback(()=>{
  request.current?.abort();
  request.current=null;
  for(const track of stream.current?.getTracks()??[]){track.onended=null;track.stop();}
  stream.current=null;
  if(video.current)video.current.srcObject=null;
 },[]);
 useEffect(()=>stopCamera,[stopCamera]);
 useEffect(()=>{
  if(!page){setUrl('');return;}
  const preview=URL.createObjectURL(page);
  setUrl(preview);
  return()=>URL.revokeObjectURL(preview);
 },[page]);
 useEffect(()=>{if(step==='opening'||step==='review')heading.current?.focus();},[step]);
 useEffect(()=>{
  if(step==='closed'&&!saving&&restoreFocus.current){
   restoreFocus.current=false;
   opener.current?.focus();
  }
 },[step,saving]);

 const useFileInstead=()=>{
  stopCamera();
  setCapturing(false);
  setError(cameraUnavailable);
  setStep('choose');
 };
 const startCamera=async()=>{
  stopCamera();
  setPage(undefined);
  setReady(false);
  setCapturing(false);
  setError('');
  setStep('opening');
  const pending=new AbortController();
  request.current=pending;
  try{
   const camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1440}}});
   const preview=video.current;
   if(pending.signal.aborted||!preview){for(const track of camera.getTracks())track.stop();return;}
   stream.current=camera;
   for(const track of camera.getVideoTracks())track.onended=useFileInstead;
   preview.srcObject=camera;
   await preview.play();
   if(!pending.signal.aborted)setStep('camera');
  }catch{if(!pending.signal.aborted)useFileInstead();}
 };
 const review=(file:File)=>{
  stopCamera();
  setCapturing(false);
  setError('');
  setReviewReady(false);
  setPage(file);
  setStep('review');
 };
 const capture=async()=>{
  const preview=video.current,camera=stream.current;
  if(!preview||!camera||capturing)return;
  setCapturing(true);
  setError('');
  try{
   const file=await capturePage(preview);
   if(stream.current===camera)review(file);
  }catch(reason){
   if(stream.current===camera){setError((reason as Error).message);setCapturing(false);}
  }
 };
 const close=()=>{
  stopCamera();
  setPage(undefined);
  setError('');
  restoreFocus.current=true;
  setStep('closed');
 };

 return <section className="panel document-scan" aria-labelledby="document-scan-heading">
  <h2 id="document-scan-heading" ref={heading} tabIndex={-1}>{step==='review'?'Review scanned page':'Scan paper'}</h2>
  {step==='closed'&&<button type="button" ref={opener} onClick={()=>void startCamera()}>Open camera</button>}
  <video ref={video} autoPlay muted playsInline aria-label="Live camera preview" hidden={step!=='camera'&&step!=='opening'} onCanPlay={()=>setReady(true)}/>
  {step==='opening'&&<p role="status">Opening camera…</p>}
  {error&&<p role="alert">{error}</p>}
  {step==='camera'&&<button type="button" disabled={!ready||capturing} onClick={()=>void capture()}>Capture page</button>}
  {step==='choose'&&<button type="button" className="quiet" onClick={()=>void startCamera()}>Try camera again</button>}
  {(step==='opening'||step==='camera'||step==='choose')&&<label>Choose a page image (JPEG or PNG, up to 1 MiB)
   <input type="file" accept="image/jpeg,image/png" onChange={event=>{
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(!file)return;
    if(!['image/jpeg','image/png'].includes(file.type)||!file.size||file.size>scanByteLimit){
     setError('Choose a JPEG or PNG image between 1 byte and 1 MiB.');
     return;
    }
    review(file);
   }}/>
  </label>}
  {step==='review'&&page&&<form onSubmit={async event=>{
   event.preventDefault();
   if(!reviewReady||saving)return;
   const visibility=String(new FormData(event.currentTarget).get('visibility'));
   setSaving(true);
   try{await run(async()=>{await saveOriginal(page,visibility);close();},'Scanned page saved as a matter original');}
   finally{setSaving(false);}
  }}>
   {url&&<img src={url} alt="Scanned page to review" onLoad={()=>setReviewReady(true)} onError={()=>{setReviewReady(false);setError('This image could not be opened. Retake the page or choose another file.');}}/>}
   <p className="scan-filename">{page.name}</p>
   <Field label="Who can read the scanned page" name="visibility"><select name="visibility">
    <option value="matter">Everyone assigned to this matter</option><option value="private">Uploader and principal only</option>
   </select></Field>
   <div className="actions">
    <button type="submit" disabled={!reviewReady||saving}>Save scanned page</button>
    <button type="button" className="quiet" disabled={saving} onClick={()=>void startCamera()}>Retake page</button>
   </div>
  </form>}
  {step!=='closed'&&<button type="button" className="quiet" disabled={saving} onClick={close}>Cancel scan</button>}
 </section>;
}
