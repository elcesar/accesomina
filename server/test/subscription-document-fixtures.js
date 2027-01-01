// Test-only document bytes for subscription domain fixtures.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { config } from '../config.js';

const prefix=`qa-subscription-docs-${process.pid}-${randomUUID()}`;
const contents=Buffer.from('%PDF-1.4\nDocumento ficticio QA');
const digest=createHash('sha256').update(contents).digest('hex');
export async function createSubscriptionFixtureFile(client,{tenantId,userId=null,entityId='qa'}={}) {
 if(config.env==='production'||config.fileStorage!=='local')throw new Error('Subscription fixture requires isolated test storage');
 const key=`${prefix}/${randomUUID()}.pdf`;
 await fs.mkdir(path.join(config.uploadDir,prefix),{recursive:true});
 await fs.writeFile(path.join(config.uploadDir,key),contents,{flag:'wx'});
 return (await client.query("INSERT INTO file_objects(tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,'subscription_document',$3,'qa.pdf','application/pdf',$4,'local',$5,$6,'clean') RETURNING id",[tenantId,userId,entityId,contents.length,key,digest])).rows[0];
}
export async function cleanupSubscriptionFixtureFiles() {
 if(config.env==='production'||config.fileStorage!=='local')throw new Error('Subscription fixture requires isolated test storage');
 await fs.rm(path.join(config.uploadDir,prefix),{recursive:true,force:true});
}
