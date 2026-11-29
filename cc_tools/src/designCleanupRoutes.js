import { Router } from 'express';
import { designCleanupPredicate, designCleanupSettings, withDesignCleanupLock } from './designCompletion.js';

export function designCleanupRoutes({ readConfig, writeConfig, readDesigns, removeCompletedDesigns }) {
  const router = Router();
  router.put('/', async (req, res) => {
    const { enabled, scope, confirmedIds } = req.body || {};
    if (typeof enabled !== 'boolean' || !['all', 'others'].includes(scope)
      || (confirmedIds !== undefined && (!Array.isArray(confirmedIds) || !confirmedIds.every(id => typeof id === 'string')))) {
      return res.status(400).json({ ok: false, error: 'Ajustes de borrado no válidos.' });
    }
    try {
      const result = await withDesignCleanupLock(async () => {
        const config = await readConfig();
        const previous = designCleanupSettings(config);
        const expands = enabled && (!previous.enabled || (previous.scope === 'others' && scope === 'all'));
        const next = { enabled, scope };
        if (expands) {
          const candidates = (await readDesigns()).filter(designCleanupPredicate({ ...config, designCleanup: next }));
          const confirmed = new Set(confirmedIds || []);
          if (candidates.some(design => !confirmed.has(design.id))) {
            return { ok: false, confirmationRequired: true, count: candidates.length, ids: candidates.map(design => design.id), settings: previous };
          }
        }
        config.designCleanup = next;
        await writeConfig(config);
        return { ok: true, settings: next, expands };
      });
      if (!result.ok) return res.status(409).json(result);
      const removed = result.expands ? await removeCompletedDesigns() : [];
      res.json({ ok: true, settings: result.settings, removed: removed.length });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message || 'No se pudo guardar el borrado automático.' });
    }
  });
  return router;
}
