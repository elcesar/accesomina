import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {hasSubscriptionDocumentLink,recordSubscriptionDocumentLink} from '../subscription-document-links.js';

test('vínculos de documentos restringidos por empresa con RLS y llaves compuestas (PGlite)',async()=>{
 const db=new PGlite();
 const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
 const RA='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',RA2='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',RB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
 const FA='cccccccc-cccc-4ccc-8ccc-ccccccccccc1',FB='dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
 try{
  await db.exec(`CREATE TABLE app_users(id uuid PRIMARY KEY);
   CREATE TABLE subscription_requests(id uuid PRIMARY KEY,tenant_id uuid NOT NULL,status text NOT NULL,documents jsonb DEFAULT '{}'::jsonb);
   CREATE TABLE file_objects(id uuid PRIMARY KEY,tenant_id uuid NOT NULL,entity_type text NOT NULL,deleted_at timestamptz,malware_status text);
   CREATE ROLE qa_limited NOLOGIN NOBYPASSRLS;`);
  await db.query("INSERT INTO subscription_requests(id,tenant_id,status) VALUES($1,$2,'REQUESTED'),($3,$2,'REQUESTED'),($4,$5,'REQUESTED')",[RA,A,RA2,RB,B]);
  await db.query("INSERT INTO file_objects(id,tenant_id,entity_type,malware_status) VALUES($1,$2,'subscription_document','clean'),($3,$4,'subscription_document','clean')",[FA,A,FB,B]);
  await db.exec(await fs.readFile('database/postgres/042_subscription_document_links.sql','utf8'));
  await db.exec(`ALTER TABLE subscription_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE subscription_requests FORCE ROW LEVEL SECURITY;
    CREATE POLICY q_requests ON subscription_requests USING (tenant_id::text=current_setting('app.current_tenant_id',true)) WITH CHECK (tenant_id::text=current_setting('app.current_tenant_id',true));
    ALTER TABLE file_objects ENABLE ROW LEVEL SECURITY; ALTER TABLE file_objects FORCE ROW LEVEL SECURITY;
    CREATE POLICY q_files ON file_objects USING (tenant_id::text=current_setting('app.current_tenant_id',true)) WITH CHECK (tenant_id::text=current_setting('app.current_tenant_id',true));
    GRANT SELECT,UPDATE ON subscription_requests,file_objects TO qa_limited;
    GRANT SELECT,INSERT ON subscription_document_links TO qa_limited; SET ROLE qa_limited;`);
  await db.query("SELECT set_config('app.current_tenant_id',$1,false)",[A]);
  assert.equal(await recordSubscriptionDocumentLink(db,{tenantId:A,requestId:RA,fileId:FA,userId:null}),true);
  assert.equal(await recordSubscriptionDocumentLink(db,{tenantId:A,requestId:RA,fileId:FA,userId:null}),false);
  assert.equal(await hasSubscriptionDocumentLink(db,{tenantId:A,requestId:RA2,fileId:FA}),false);
  await assert.rejects(db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id) VALUES($1,$2,$3)',[A,RA,FB]));
  await assert.rejects(db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id) VALUES($1,$2,$3)',[A,RB,FA]));
  await assert.rejects(db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id) VALUES($1,$2,$3)',[B,RB,FB]));
  await db.query("SELECT set_config('app.current_tenant_id',$1,false)",[B]);
  assert.equal((await db.query('SELECT * FROM subscription_document_links')).rows.length,0);
  assert.equal(await hasSubscriptionDocumentLink(db,{tenantId:A,requestId:RA,fileId:FA}),false);
  assert.equal(await recordSubscriptionDocumentLink(db,{tenantId:B,requestId:RB,fileId:FB,userId:null}),true);
  assert.equal((await db.query('SELECT * FROM subscription_document_links')).rows.length,1);
 }finally{await db.close();}
});
