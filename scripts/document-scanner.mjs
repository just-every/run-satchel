// Firm-side HTTP bridge. The HTTPS proxy and the clamd socket stay under firm control.
import {createHash,timingSafeEqual} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {connect} from 'node:net';

const maxBytes=500*1024*1024;

async function sendOriginal(socket,request,size,sha256){
 await once(socket,'connect');
 socket.write('zINSTREAM\0');
 const hash=createHash('sha256');
 let bytes=0;
 for await(const chunk of request){
  bytes+=chunk.length;
  if(bytes>size)throw new Error('Original exceeds its declared size');
  hash.update(chunk);
  const length=Buffer.alloc(4);
  length.writeUInt32BE(chunk.length);
  socket.write(length);
  if(!socket.write(chunk))await once(socket,'drain');
 }
 if(bytes!==size||hash.digest('hex')!==sha256)throw new Error('Original failed its integrity check');
 socket.write(Buffer.alloc(4));
}

async function receiveVerdict(socket){
 let answer='';
 socket.on('data',chunk=>{
  answer+=chunk.toString('utf8');
  if(answer.length>1024)socket.destroy(new Error('Invalid scanner response'));
 });
 await once(socket,'end');
 if(answer==='stream: OK\0')return 'clean';
 if(/^stream: [^\0\r\n]+ FOUND\0$/.test(answer))return 'flagged';
 throw new Error('Scanner supplied no verdict');
}

const scannerKey=process.env.DOCUMENT_SCANNER_KEY;
const socketPath=process.env.CLAMD_SOCKET;
const port=Number(process.env.DOCUMENT_SCANNER_PORT??'3311');
if(!scannerKey||!socketPath||!Number.isInteger(port)||port<1||port>65535){
 throw new Error('Set DOCUMENT_SCANNER_KEY and CLAMD_SOCKET. DOCUMENT_SCANNER_PORT must be a valid TCP port.');
}
const authorization=Buffer.from(`Bearer ${scannerKey}`);
const server=createServer(async(request,response)=>{
 response.setHeader('cache-control','no-store');
 if(request.method!=='POST'||request.url!=='/scan'){response.writeHead(404).end();return;}
 const supplied=Buffer.from(request.headers.authorization??'');
 if(supplied.length!==authorization.length||!timingSafeEqual(supplied,authorization)){response.writeHead(401).end();return;}
 const size=Number(request.headers['x-original-size']),sha256=request.headers['x-original-sha256'];
 if(!Number.isSafeInteger(size)||size<1||size>maxBytes||typeof sha256!=='string'||!/^[0-9a-f]{64}$/.test(sha256)){
  response.writeHead(400).end();return;
 }
 const socket=connect(socketPath);
 const deadline=setTimeout(()=>socket.destroy(new Error('Scanner timed out')),290_000);
 const disconnect=()=>socket.destroy(new Error('Scan request disconnected'));
 response.once('close',disconnect);
 try{
  const [,verdict]=await Promise.all([sendOriginal(socket,request,size,sha256),receiveVerdict(socket)]);
  response.writeHead(204,{'x-original-sha256':sha256,'x-scan-verdict':verdict}).end();
 }catch{
  response.writeHead(503).end();
 }finally{
  clearTimeout(deadline);
  response.off('close',disconnect);
  socket.destroy();
 }
});
server.listen(port,'127.0.0.1',()=>console.log('Satchel document scanner ready'));
