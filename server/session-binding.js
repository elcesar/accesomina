// For SPA reads, pin the request to the already authenticated browser session.
// Legacy clients with no pin keep their existing cookie-authenticated behavior.
// Writes still use requireCsrf; this also avoids applying old-tab GET responses.
export const hasReadSessionMismatch = (method, expectedCsrf, actualCsrf) =>
  ['GET', 'HEAD'].includes(method) && Boolean(expectedCsrf) && expectedCsrf !== actualCsrf
