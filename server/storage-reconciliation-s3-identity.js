import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from './config.js';

// A HEAD of the current object is evidence of what S3 returned at one instant.
// It cannot certify ownership, a complete bucket scan, or absence of other
// writers. Do not use this module to authorize deletion.
const s3 = new S3Client({ region: config.aws.region });
const nonempty = x => typeof x === 'string' && x.length > 0;

export function normalizeS3Head(result) {
  if (!result || result.DeleteMarker === true ||
      !nonempty(result.ETag) || !Number.isSafeInteger(result.ContentLength) ||
      result.ContentLength < 0 || !(result.LastModified instanceof Date) ||
      !Number.isFinite(result.LastModified.getTime())) return null;
  const versionId = nonempty(result.VersionId) && result.VersionId !== 'null'
    ? result.VersionId : null;
  return Object.freeze({
    status: versionId ? 'versioned' : 'unversioned',
    versionId,
    etag: result.ETag,
    contentLength: result.ContentLength,
    lastModified: result.LastModified.toISOString(),
  });
}

export function sameS3Identity(a,b) {
  return !!a && !!b &&
    a.status === b.status && a.versionId === b.versionId &&
    a.etag === b.etag && Number(a.contentLength) === Number(b.contentLength) &&
    String(a.lastModified) === String(b.lastModified);
}

/**
 * Only the configured application bucket may be probed. Never allow callers to
 * supply arbitrary bucket names to the application's IAM credentials.
 * Missing permission/object/version -> null (unverified), not "absent".
 */
export async function probeS3Object({provider,namespace,key} = {}) {
  if (provider !== 's3' || !nonempty(config.aws.bucket) ||
      namespace !== config.aws.bucket || !nonempty(key) || key.length > 2048) {
    return null;
  }
  try {
    return normalizeS3Head(await s3.send(new HeadObjectCommand({
      Bucket:namespace, Key:key,
    })));
  } catch {
    return null;
  }
}
