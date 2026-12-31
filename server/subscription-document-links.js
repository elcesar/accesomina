export function historicalDocumentFileId(document) {
 if(!document || typeof document!=='object')return '';
 const candidate=String(document.fileId||'') || String(document.url||'').match(/^\/api\/files\/([0-9a-f-]{36})(?:\/download)?$/i)?.[1] || '';
 return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)?candidate:'';
}

// The caller must already have verified global requests.documents authority,
// locked the tenant, and confirmed that this request can receive uploads.
// The insertion must use the same transaction as the completed file upload.
export async function recordSubscriptionDocumentLink(client,{tenantId,requestId,fileId,userId,documentKind}) {
 const request=(await client.query(`SELECT id,status,documents FROM subscription_requests
   WHERE tenant_id=$1 AND id=$2 AND status IN ('REQUESTED','UNDER_REVIEW','APPROVED','SCHEDULED','EXECUTION_FAILED') FOR SHARE`,[tenantId,requestId])).rows[0];
 if(!request)throw Object.assign(new Error('La solicitud no admite documentos.'),{status:409,code:'SUBSCRIPTION_DOCUMENT_REQUEST_UNAVAILABLE'});
 const file=(await client.query(`SELECT id FROM file_objects WHERE tenant_id=$1 AND id=$2
   AND entity_type='subscription_document' AND deleted_at IS NULL AND malware_status='clean' FOR SHARE`,[tenantId,fileId])).rows[0];
 if(!file)throw Object.assign(new Error('El archivo comercial no está disponible.'),{status:409,code:'SUBSCRIPTION_DOCUMENT_UNAVAILABLE'});
 if(['SCHEDULED','EXECUTION_FAILED'].includes(request.status)) {
  const existing=['quote','purchaseOrder','invoice'].includes(documentKind) && historicalDocumentFileId(request.documents?.[documentKind])===fileId;
  if(!existing)throw Object.assign(new Error('Para revisar una solicitud programada carga el mismo archivo ya registrado. Para modificar sus documentos inicia una nueva solicitud.'),{status:409,code:'SUBSCRIPTION_REVIEW_FILE_MISMATCH'});
 }
 const result=await client.query(`INSERT INTO subscription_document_links(tenant_id,request_id,file_id,linked_by)
   VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,request_id,file_id) DO NOTHING RETURNING file_id`,[tenantId,requestId,fileId,userId]);
 return Boolean(result.rows[0]);
}

export async function hasSubscriptionDocumentLink(client,{tenantId,requestId,fileId}) {
 const result=await client.query(`SELECT l.file_id FROM subscription_document_links l
   JOIN file_objects f ON f.id=l.file_id AND f.tenant_id=l.tenant_id
   WHERE l.tenant_id=$1 AND l.request_id=$2 AND l.file_id=$3 AND f.entity_type='subscription_document'
     AND f.deleted_at IS NULL AND f.malware_status='clean'`,[tenantId,requestId,fileId]);
 return Boolean(result.rows[0]);
}
