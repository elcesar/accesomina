// A new build URL bypasses a previously cached immutable response. The origin
// also revalidates stable paths so direct visits do not stay stale.
const buildVersion = typeof __PUBLIC_ASSET_VERSION__ === 'string' ? __PUBLIC_ASSET_VERSION__ : 'dev'

export function publicAsset(path, version = buildVersion) {
  return `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}`
}
