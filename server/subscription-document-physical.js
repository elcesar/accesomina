import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath } from 'node:fs/promises';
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
 const expectedSize=Number(file?.byte_size);
 const key=String(file?.storage_key||'');
 if(!/^[a-f0-9]{64}$/.test(expectedHash)||!Number.isSafeInteger(expectedSize)||expectedSize<0||expectedSize>MAX_DOCUMENT_BYTES||!key||
   (expectedBytes!==undefined&&(!Buffer.isBuffer(expectedBytes)||expectedBytes.length!==expectedSize)))throw unavailable();
 const signal=AbortSignal.timeout(10000);
 try {
  let stream;
  if(file.storage_provider==='local') {
   const base=await realpath(root);
   const target=await realpath(path.resolve(base,key));
   const relative=path.relative(base,target);
   if(!relative||relative==='..'||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw unavailable();
   stream=createReadStream(target,{signal});
  } else if(file.storage_provider==='s3') {
   if(!bucket)throw unverified();
   const object=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}),{abortSignal:signal});
   if(object.ContentLength!==undefined&&Number(object.ContentLength)!==expectedSize){object.Body?.destroy?.();throw unavailable();}
   stream=object.Body;
   if(!stream||typeof stream[Symbol.asyncIterator]!=='function')throw unverified();
   signal.addEventListener('abort',()=>stream.destroy?.(),{once:true});
  } else throw unverified();
  let size=0;const digest=createHash('sha256');
  for await(const chunk of stream) {
   const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
   const previousSize=size;
   size+=bytes.length;
   if(size>expectedSize||size>MAX_DOCUMENT_BYTES){stream.destroy?.();throw unavailable();}
   if(expectedBytes&&!bytes.equals(expectedBytes.subarray(previousSize,size))){stream.destroy?.();throw unavailable();}
   digest.update(bytes);
  }
  if(size!==expectedSize||digest.digest('hex')!==expectedHash)throw unavailable();
 } catch(error) {
  if(error?.code==='SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE'||error?.code==='SUBSCRIPTION_DOCUMENT_VERIFICATION_UNAVAILABLE')throw error;
  if(error?.code==='ENOENT'||error?.name==='NoSuchKey'||error?.name==='NotFound'||error?.$metadata?.httpStatusCode===404)throw unavailable();
  throw unverified();
 }
}
