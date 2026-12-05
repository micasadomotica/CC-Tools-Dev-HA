import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const locks = new Set();
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
export const shopIntentError = () => Object.assign(new Error('Hay un canje sin confirmar. Comprueba los pedidos antes de resolver el intento; no se repetirá por API ni Chromium.'), { code: 'SHOP_REDEEM_UNVERIFIED' });
async function read(file) {
  try { const value = JSON.parse(await fs.readFile(file, 'utf8')); if (!value || !value.nonce) throw shopIntentError(); return value; }
  catch (error) { if (error.code === 'ENOENT') return null; throw shopIntentError(); }
}
export async function withShopRedemption(userId, goal, callback, { directory = path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'api-shop-intents') } = {}) {
  if (!userId || !goal.productId) throw shopIntentError();
  const dir = path.join(directory, hash(String(userId)));
  const key = hash(JSON.stringify([String(goal.productId), String(goal.region || 'ES').toUpperCase(), String(goal.scheduledAt || '')]));
  const file = path.join(dir, key + '.json'), pendingFile = path.join(dir, 'pending.json');
  if (locks.has(dir)) throw shopIntentError();
  locks.add(dir);
  try {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const pending = await read(pendingFile);
    if (pending) {
      if (!/^[a-f0-9]{64}$/.test(pending.key || '')) throw shopIntentError();
      const saved = await read(path.join(dir, pending.key + '.json'));
      if (!saved?.accepted?.orderNumber || saved.nonce !== pending.nonce) throw shopIntentError();
      await fs.rm(pendingFile);
    }
    const previous = await read(file);
    if (previous) {
      if (!previous.accepted?.orderNumber || previous.accepted.success !== true) throw shopIntentError();
      return { ...previous.accepted, availablePoints: Number.NaN, remainingPoints: Number.NaN, recoveredSubmission: true };
    }
    let intent = null;
    const reserve = async () => {
      intent = { nonce: crypto.randomUUID(), key, productId: String(goal.productId), scheduledAt: String(goal.scheduledAt || ''), startedAt: new Date().toISOString() };
      const handle = await fs.open(pendingFile, 'wx', 0o600).catch(error => { if (error.code === 'EEXIST') throw shopIntentError(); throw error; });
      try { await handle.writeFile(JSON.stringify(intent)); await handle.sync(); } finally { await handle.close(); }
    };
    const rejected = async () => {
      if (intent && (await read(pendingFile))?.nonce === intent.nonce) await fs.rm(pendingFile);
    };
    const accepted = async result => {
      if (!intent || result.success !== true || !result.orderNumber) throw shopIntentError();
      const temp = file + '.' + intent.nonce + '.tmp';
      try { await fs.writeFile(temp, JSON.stringify({ ...intent, accepted: result }), { mode: 0o600 }); await fs.rename(temp, file); }
      finally { await fs.rm(temp, { force: true }); }
      await rejected();
    };
    return await callback({ reserve, rejected, accepted });
  } finally { locks.delete(dir); }
}
