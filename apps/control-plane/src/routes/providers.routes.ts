import { Router } from 'express';
import {
  getProviderBySlug,
  listActiveProviders,
  listModelsForProvider,
  type DatabaseConnection,
} from '@nova/database';

export function createProviderRoutes(deps: { dbConn: DatabaseConnection }): Router {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      const providers = await listActiveProviders(deps.dbConn.db);
      res.json({ providers });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:providerSlug/models', async (req, res, next) => {
    try {
      const provider = await getProviderBySlug(deps.dbConn.db, req.params.providerSlug);
      if (!provider) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Provider not found.' } });
        return;
      }
      const models = await listModelsForProvider(deps.dbConn.db, provider.id);
      res.json({ provider, models });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
