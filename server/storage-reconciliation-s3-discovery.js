import { ListObjectsV2Command } from '@aws-sdk/client-s3';

// Read-only discovery, strictly bounded and limited to an explicitly selected
// synthetic/review scope. Never authorize erasure based on this listing:
// ListObjectsV2 does not cover versions, delete markers, in-flight requests,
// other prefixes/buckets or historical objects that no longer appear as live.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid=code=>Object.assign(new Error(code),{code});
export async function discoverS3ReconciliationCandidates({
  client, tenantId, bucket, maxKeys=1000,
}={}) {
  if (!client || typeof client.send!=='function' || !UUID.test(tenantId||'') ||
      typeof bucket!=='string' || !bucket || bucket.length>255 ||
      !Number.isInteger(maxKeys) || maxKeys<1 || maxKeys>1000) {
    throw invalid('INVALID_S3_REVIEW_SCOPE');
  }
  // Prefix is an inventory search boundary only, NEVER a proof of ownership.
  const prefix=`tenants/${tenantId}/objects/`;
  const found=new Map();
  const seenTokens=new Set();
  let token;
  for (;;) {
    const page=await client.send(new ListObjectsV2Command({
      Bucket:bucket,Prefix:prefix,MaxKeys:Math.min(1000,maxKeys+1),
      ...(token?{ContinuationToken:token}:{}),
    }));
    if (!page || !Array.isArray(page.Contents||[])) {
      throw invalid('S3_RECONCILIATION_LISTING_INVALID');
    }
    for (const item of page.Contents||[]) {
      if (typeof item.Key!=='string' || !item.Key.startsWith(prefix) || item.Key.length>2048) {
        throw invalid('S3_RECONCILIATION_SCOPE_MISMATCH');
      }
      found.set(item.Key,{provider:'s3',namespace:bucket,key:item.Key});
      if (found.size>maxKeys) throw invalid('S3_RECONCILIATION_LIMIT_EXCEEDED');
    }
    if (page.IsTruncated!==true) break;
    if (!page.NextContinuationToken || seenTokens.has(page.NextContinuationToken)) {
      throw invalid('S3_RECONCILIATION_PAGINATION_UNVERIFIED');
    }
    token=page.NextContinuationToken;
    seenTokens.add(token);
  }
  return {
    observations:[...found.values()],
    scannedPrefix:prefix,
    enumerationFinished:true,
    // Completion of a prefix LIST is not completion of storage reconciliation.
    inventoryComplete:false,
    ownershipVerified:false,
    canDelete:false,
    versionsReviewed:false,
    historicalObjectsReviewed:false,
  };
}
