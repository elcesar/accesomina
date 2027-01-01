import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from './config.js';

const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
const s3 = new S3Client({ region:config.aws.region });
const problem=(code,message,status)=>Object.assign(new Error(message),{code,status});
const unavailable=()=>problem('SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE','Un documento comercial ya no está disponible o no coincide con el archivo registrado. Contacta a soporte para revisarlo.',409);
const unverified=()=>problem('SUBSCRIPTION_DOCUMENT_VERIFICATION_UNAVAILABLE','No fue posible verificar un documento comercial. Intenta nuevamente o contacta a soporte.',503);

// Upload reuses its established 409 code for a confirmed missing or altered
// object, but a transient verifier/storage failure must remain retryable.
export function commercialVerificationError(error) {
 if(error?.code==='SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE')
  return problem('SUBSCRIPTION_DOCUMENT_UNAVAILABLE','No se pudo verificar el documento comercial almacenado. Contacta a soporte.',409);
 return unverified();
}

// This is an integrity check at the time of the operation; it is not an
// ownership certificate or a guarantee against subsequent storage changes.
export async function verifySubscriptionDocumentPhysical(file,{client=s3,root=config.uploadDir,bucket=config.aws.bucket,expectedBytes}={}) {
 const expectedHash=String(file?.sha256||'').toLowerCase();
 const sizeMetadata=file?.byte_size;
 const sizeKnown=typeof sizeMetadata==='number'||typeof sizeMetadata==='bigint'||typeof sizeMetadata==='string'&&/^\d+$/.test(sizeMetadata);
 const expectedSize=sizeKnown?Number(sizeMetadata):NaN;
 const key=String(file?.storage_key||'');
 if(!/^[a-f0-9]{64}$/.test(expectedHash)||!Number.isSafeInteger(expectedSize)||expectedSize<0||expectedSize>MAX_DOCUMENT_BYTES||!key||
   (expectedBytes!==undefined&&(!Buffer.isBuffer(expectedBytes)||expectedBytes.length!==expectedSize)))throw unavailable();
 const signal=AbortSignal.timeout(10000);
 let stream,onAbort;
 const within=(base,target)=>{const relative=path.relative(base,target);return Boolean(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&!path.isAbsolute(relative);};
 try {
  if(file.storage_provider==='local') {
   // A missing or inaccessible storage root is an infrastructure failure,
   // not evidence that this particular document disappeared.
   let base;
   try{base=await realpath(root);if(!(await stat(base)).isDirectory())throw unverified();}catch{throw unverified();}
   const candidate=path.resolve(base,key);
   if(!within(base,candidate))throw unavailable();
   const target=await realpath(candidate);
   if(!within(base,target))throw unavailable();
   const metadata=await stat(target);
   if(!metadata.isFile()||metadata.size!==expectedSize)throw unavailable();
   signal.throwIfAborted();
   stream=createReadStream(target,{signal});
  } else if(file.storage_provider==='s3') {
   if(!bucket)throw unverified();
   const object=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}),{abortSignal:signal});
   if(object.ContentLength!==undefined&&Number(object.ContentLength)!==expectedSize){object.Body?.destroy?.();throw unavailable();}
   stream=object.Body;
   if(!stream||typeof stream[Symbol.asyncIterator]!=='function')throw unverified();
   onAbort=()=>stream.destroy?.(signal.reason);
   signal.addEventListener('abort',onAbort,{once:true});
   signal.throwIfAborted();
  } else throw unverified();
  let size=0;const digest=createHash('sha256');
  for await(const chunk of stream) {
   signal.throwIfAborted();
   const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
   const previousSize=size;
   size+=bytes.length;
   if(size>expectedSize||size>MAX_DOCUMENT_BYTES){stream.destroy?.();throw unavailable();}
   if(expectedBytes&&!bytes.equals(expectedBytes.subarray(previousSize,size))){stream.destroy?.();throw unavailable();}
   digest.update(bytes);
  }
  signal.throwIfAborted();
  if(size!==expectedSize||digest.digest('hex')!==expectedHash)throw unavailable();
 } catch(error) {
  if(error?.code==='SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE'||error?.code==='SUBSCRIPTION_DOCUMENT_VERIFICATION_UNAVAILABLE')throw error;
  if(error?.name==='NoSuchBucket'||signal.aborted)throw unverified();
  if(error?.code==='ENOENT'||error?.name==='NoSuchKey'||error?.name==='NotFound'||error?.$metadata?.httpStatusCode===404)throw unavailable();
  throw unverified();
 } finally {
  if(onAbort)signal.removeEventListener('abort',onAbort);
  stream?.destroy?.();
 }
}
