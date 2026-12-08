import { Router } from 'express';
import { designCleanupPredicate, designCleanupSettings, withDesignCleanupLock } from './designCompletion.js';

function validConfirmation(ids) {
  return ids === undefined || (Array.isArray(ids) && ids.every(id => typeof id === 'string'));
}

export function designCleanupRoutes({ readConfig, writeConfig, readDesigns, removeCompletedDesigns }) {
  const router = Router();
  router.post('/apply', async (req, res) => {
    const { confirmedIds } = req.body || {};
    if (!validConfirmation(confirmedIds)) return res.status(400).json({ ok: false, error: 'Confirmación no válida.' });
    try {
      const config = await readConfig();
      const settings = designCleanupSettings(config);
      if (!settings.enabled) return res.status(409).json({ ok: false, error: 'El borrado automático está desactivado.' });
      if (confirmedIds === undefined) {
        const ids = (await readDesigns()).filter(designCleanupPredicate(config)).map(design => design.id);
        if (ids.length) return res.status(409).json({ ok: false, confirmationRequired: true, count: ids.length, ids, settings });
        return res.json({ ok: true, removed: 0 });
      }
      const removed = await removeCompletedDesigns(confirmedIds);
      res.json({ ok: true, removed: removed.length });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message || 'No se pudo completar la limpieza.' });
    }
  });
  router.put('/', async (req, res) => {
    const { enabled, scope, confirmedIds } = req.body || {};
    if (typeof enabled !== 'boolean' || !['all', 'others'].includes(scope)
      || !validConfirmation(confirmedIds)) {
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
      const removed = result.expands ? await removeCompletedDesigns(confirmedIds || []) : [];
      res.json({ ok: true, settings: result.settings, removed: removed.length });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message || 'No se pudo guardar el borrado automático.' });
    }
  });
  return router;
}
