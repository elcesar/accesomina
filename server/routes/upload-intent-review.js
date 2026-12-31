import { Router } from 'express';
import { allowRoles } from '../middleware.js';
import { listPendingUploadIntents } from '../upload-intent-review.js';

// Mount only within the authenticated tenant-administration router. The
// service repeats the role check so a future mount cannot weaken access.
export function createUploadIntentReviewRouter({ list = listPendingUploadIntents } = {}) {
  const router = Router({ mergeParams: true });
  router.use(allowRoles('domian_admin'));
  router.get('/', async (req, res) => {
    const result = await list({ actor: req.auth, tenantId: req.params.tenantId, cursor: req.query.cursor, limit: req.query.limit });
    res.set('Cache-Control', 'private, no-store');
    res.json(result);
  });
  return router;
}
