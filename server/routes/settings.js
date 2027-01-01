import { Router } from 'express';
import { withTenant } from '../db.js';
import { appendAudit } from '../audit.js';
import { allowRoles } from '../middleware.js';
import { decryptJson, encryptJson } from '../security.js';
import { sanitizeJson } from '../validation.js';
import { normalizeBranding,validLogoObject,tenantLogoObject,INACTIVE_INTEGRATIONS } from '../branding.js';
import { readStoredFile } from './files.js';
import { lockSubscriptionTenant } from '../subscriptions.js';
import { operationalZoneStatus, planOperationalZoneUpdate } from '../operational-zone-policy.js';

export const settingsRouter=Router();
const providers=new Set(['smtp','whatsapp','signature','erp','accreditation']);
const admins=allowRoles('domian_admin','client_admin');
const isSafeEndpoint=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!['localhost','127.0.0.1','::1'].includes(u.hostname)&&!/^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(u.hostname);}catch{return false;}};
const isHttps=value=>{if(!value)return true;try{return new URL(value).protocol==='https:';}catch{return false;}};
export async function tenantOperationalTimeZone(tenantId){return withTenant(tenantId,async client=>{const row=(await client.query('SELECT catalogs FROM tenant_settings WHERE tenant_id=$1',[tenantId])).rows[0];return operationalZoneStatus(row?.catalogs,null).effective;});}

export async function tenantIntegration(tenantId,provider){if(INACTIVE_INTEGRATIONS.has(provider))return {enabled:false,available:false,publicConfig:{},secret:{}};return withTenant(tenantId,async client=>{const row=(await client.query('SELECT enabled,public_config,encrypted_secret FROM tenant_integrations WHERE tenant_id=$1 AND provider=$2',[tenantId,provider])).rows[0];return row?{enabled:row.enabled,publicConfig:row.public_config||{},secret:decryptJson(row.encrypted_secret)}:null;});}

settingsRouter.get('/',async(req,res)=>{const result=await withTenant(req.auth.tenantId,async client=>{const row=(await client.query('SELECT s.branding,s.modules,s.alerts,s.catalogs,s.updated_at,c.zone AS confirmed_zone FROM tenant_settings s LEFT JOIN tenant_operational_zone_confirmation c ON c.tenant_id=s.tenant_id WHERE s.tenant_id=$1',[req.auth.tenantId])).rows[0]||{};const {confirmed_zone,...settings}=row;const integrations=(await client.query('SELECT provider,enabled,public_config,encrypted_secret IS NOT NULL AS configured,updated_at FROM tenant_integrations WHERE tenant_id=$1 ORDER BY provider',[req.auth.tenantId])).rows;return{settings,operationalZone:operationalZoneStatus(settings.catalogs,confirmed_zone),integrations:integrations.map(row=>INACTIVE_INTEGRATIONS.has(row.provider)?{...row,enabled:false,available:false}:row)};});res.json({...result,tenantId:req.auth.tenantId});});

settingsRouter.put('/',admins,async(req,res)=>{const clean=sanitizeJson(req.body||{}),incomingBranding=clean.branding||{},branding=normalizeBranding(incomingBranding),modules=Object.fromEntries(Object.entries(clean.modules||{}).filter(([,v])=>typeof v==='boolean')),alerts={warningDays:Math.min(365,Math.max(1,Number(clean.alerts?.warningDays)||30)),criticalDays:Math.min(365,Math.max(1,Number(clean.alerts?.criticalDays)||7))},incomingCatalogs={...(clean.catalogs||{})};if(!isHttps(branding.logoUrl))return res.status(400).json({error:'INVALID_LOGO_URL'});if(alerts.criticalDays>alerts.warningDays)return res.status(400).json({error:'INVALID_ALERT_THRESHOLDS'});if(Array.isArray(incomingCatalogs.specialties))incomingCatalogs.specialties=[...new Set(incomingCatalogs.specialties.map(x=>String(x).trim()).filter(Boolean))].slice(0,100);const row=await withTenant(req.auth.tenantId,async client=>{await lockSubscriptionTenant(client,req.auth.tenantId);if(branding.logoFileId){const file=await tenantLogoObject(client,req.auth.tenantId,branding.logoFileId);if(!validLogoObject(file))throw Object.assign(new Error('Logo no válido.'),{status:400,code:'INVALID_LOGO_FILE'});}const before=(await client.query('SELECT branding,modules,alerts,catalogs FROM tenant_settings WHERE tenant_id=$1',[req.auth.tenantId])).rows[0];const {catalogs}=planOperationalZoneUpdate({currentCatalogs:before?.catalogs,incomingCatalogs});const updated=(await client.query(`INSERT INTO tenant_settings(tenant_id,branding,modules,alerts,catalogs,updated_by) VALUES($1,$2,$3,$4,$5,$6)
ON CONFLICT(tenant_id) DO UPDATE SET branding=$2,modules=$3,alerts=$4,catalogs=$5,updated_by=$6,updated_at=now() RETURNING branding,modules,alerts,catalogs,updated_at`,[req.auth.tenantId,branding,modules,alerts,catalogs,req.auth.userId])).rows[0];await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'tenant_settings',action:'settings.updated',oldValue:before,newValue:updated});const confirmation=(await client.query('SELECT zone FROM tenant_operational_zone_confirmation WHERE tenant_id=$1',[req.auth.tenantId])).rows[0];return {...updated,operationalZone:operationalZoneStatus(updated.catalogs,confirmation?.zone)};});res.json({...row,tenantId:req.auth.tenantId});});

settingsRouter.post('/operational-time-zone/confirm',admins,async(req,res)=>{
  const row=await withTenant(req.auth.tenantId,async client=>{
    await lockSubscriptionTenant(client,req.auth.tenantId);
    const before=(await client.query('SELECT catalogs FROM tenant_settings WHERE tenant_id=$1',[req.auth.tenantId])).rows[0];
    const {catalogs,confirmZone}=planOperationalZoneUpdate({currentCatalogs:before?.catalogs,incomingCatalogs:{...(before?.catalogs||{}),operationalTimeZone:req.body?.zone},explicitConfirmation:true});
    await client.query(`INSERT INTO tenant_settings(tenant_id,catalogs,updated_by) VALUES($1,$2,$3)
      ON CONFLICT(tenant_id) DO UPDATE SET catalogs=$2,updated_by=$3,updated_at=now()`,[req.auth.tenantId,catalogs,req.auth.userId]);
    await client.query(`INSERT INTO tenant_operational_zone_confirmation(tenant_id,zone,confirmed_by,confirmed_at) VALUES($1,$2,$3,now())
      ON CONFLICT(tenant_id) DO UPDATE SET zone=$2,confirmed_by=$3,confirmed_at=now()`,[req.auth.tenantId,confirmZone,req.auth.userId]);
    await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'tenant_settings',action:'settings.operational_zone_confirmed',oldValue:{zone:before?.catalogs?.operationalTimeZone||null},newValue:{zone:confirmZone}});
    return {operationalZone:operationalZoneStatus(catalogs,confirmZone),tenantId:req.auth.tenantId};
  });res.json(row);
});

settingsRouter.put('/integrations/:provider',admins,async(req,res)=>{const provider=req.params.provider;if(INACTIVE_INTEGRATIONS.has(provider))return res.status(409).json({error:'INTEGRATION_NOT_AVAILABLE'});if(!providers.has(provider))return res.status(404).json({error:'UNKNOWN_PROVIDER'});const enabled=req.body.enabled===true,publicConfig=sanitizeJson(req.body.publicConfig||{}),secret=sanitizeJson(req.body.secret||{});if(['signature','erp','accreditation'].includes(provider)&&publicConfig.url&&!isSafeEndpoint(publicConfig.url))return res.status(400).json({error:'UNSAFE_INTEGRATION_URL'});const row=await withTenant(req.auth.tenantId,async client=>{const before=(await client.query('SELECT provider,enabled,public_config,encrypted_secret IS NOT NULL AS configured FROM tenant_integrations WHERE tenant_id=$1 AND provider=$2',[req.auth.tenantId,provider])).rows[0];const encrypted=Object.keys(secret).length?encryptJson(secret):null;const updated=(await client.query(`INSERT INTO tenant_integrations(tenant_id,provider,enabled,public_config,encrypted_secret,updated_by) VALUES($1,$2,$3,$4,$5,$6)
ON CONFLICT(tenant_id,provider) DO UPDATE SET enabled=$3,public_config=$4,encrypted_secret=COALESCE($5,tenant_integrations.encrypted_secret),updated_by=$6,updated_at=now() RETURNING provider,enabled,public_config,encrypted_secret IS NOT NULL AS configured,updated_at`,[req.auth.tenantId,provider,enabled,publicConfig,encrypted,req.auth.userId])).rows[0];await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'tenant_integration',entityId:null,action:'integration.configured',oldValue:before,newValue:{provider,enabled,publicConfig,configured:updated.configured}});return updated;});res.json(row);});

settingsRouter.get('/logo',async(req,res)=>{
  const file=await withTenant(req.auth.tenantId,async client=>{
    const settings=(await client.query('SELECT branding FROM tenant_settings WHERE tenant_id=$1',[req.auth.tenantId])).rows[0]
    const id=settings?.branding?.logoFileId
    return id ? tenantLogoObject(client,req.auth.tenantId,id) : null
  })
  if(!validLogoObject(file))return res.status(404).json({error:'FILE_NOT_FOUND'})
  res.set({'Content-Type':file.content_type,'Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).send(await readStoredFile(file))
})
