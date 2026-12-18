import { workerEvidenceAvailability } from './worker-evidence-availability.js';

// Authentication and tenant context are installed by the parent router. Injecting
// dependencies here also permits authorization tests without a real database.
export function createWorkerEvidenceAvailabilityHandler({isCommercial,assertModuleAccess,withTenant,assertEntityTypeAccess,assertSubscriptionFileAccess,uploadDir,statLocal,headS3}) {
  return async (req,res) => {
    if (isCommercial(req)) return res.status(404).json({error:'FILE_NOT_FOUND'});
    assertModuleAccess(req.auth,'trabajadores');
    const raw = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = raw ? raw.split(',') : [];
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (ids.length > 100 || ids.some(id => !uuid.test(id))) return res.status(400).json({error:'INVALID_EVIDENCE_IDS'});
    const {workers,files}=await withTenant(req.auth.tenantId,async client=>{
      const workers=(await client.query("SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key='trabajadores'",[req.auth.tenantId])).rows[0]?.data || [];
      const files=ids.length?(await client.query('SELECT id,tenant_id,entity_type,storage_provider,storage_key,malware_status,deleted_at FROM file_objects WHERE tenant_id=$1 AND id=ANY($2::uuid[])',[req.auth.tenantId,ids])).rows:[];
      return {workers,files};
    });
    const result=await workerEvidenceAvailability({tenantId:req.auth.tenantId,workers,files,requestedIds:ids,uploadDir,statLocal,
      canRead:file=>{assertEntityTypeAccess(req.auth,file.entity_type);assertSubscriptionFileAccess(req.auth,file.entity_type);return true;},headS3});
    return res.set('Cache-Control','private, no-store').json({files:result});
  };
}
