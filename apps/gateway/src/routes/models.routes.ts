import { Router, type Request, type Response } from 'express';
import { extractRows, type DatabaseConnection } from '@nova/database';
import { sql } from 'drizzle-orm';

export function createModelsRoutes(deps: { dbConn: DatabaseConnection }): Router {
  const router = Router();

  router.get('/models', async (_req: Request, res: Response): Promise<void> => {
    try {
      const resDb = await deps.dbConn.db.execute(sql`
        SELECT model_id, provider_slug, created_at FROM nova_gateway_list_models();
      `);

      const rows = extractRows<{
        model_id: string;
        provider_slug: string;
        created_at: Date | string;
      }>(resDb);

      if (rows.length > 0) {
        const data = rows.map((r) => ({
          id: r.model_id,
          object: 'model',
          created: Math.floor(new Date(r.created_at).getTime() / 1000),
          owned_by: r.provider_slug,
        }));

        res.status(200).json({
          object: 'list',
          data,
        });
        return;
      }

      // If database list returns 0 rows (e.g. before initial seeds), use standard catalog
      res.status(200).json({
        object: 'list',
        data: [
          { id: 'gpt-4o', object: 'model', created: 1700000000, owned_by: 'openai' },
          { id: 'gpt-4o-mini', object: 'model', created: 1700000000, owned_by: 'openai' },
          { id: 'gemini-1.5-flash', object: 'model', created: 1700000000, owned_by: 'gemini' },
          { id: 'gemini-1.5-pro', object: 'model', created: 1700000000, owned_by: 'gemini' },
          { id: 'llama-3.3-70b-versatile', object: 'model', created: 1700000000, owned_by: 'groq' },
        ],
      });
    } catch {
      // Fallback standard catalog if query fails
      res.status(200).json({
        object: 'list',
        data: [
          { id: 'gpt-4o', object: 'model', created: 1700000000, owned_by: 'openai' },
          { id: 'gpt-4o-mini', object: 'model', created: 1700000000, owned_by: 'openai' },
          { id: 'gemini-1.5-flash', object: 'model', created: 1700000000, owned_by: 'gemini' },
          { id: 'gemini-1.5-pro', object: 'model', created: 1700000000, owned_by: 'gemini' },
          { id: 'llama-3.3-70b-versatile', object: 'model', created: 1700000000, owned_by: 'groq' },
        ],
      });
    }
  });

  return router;
}
