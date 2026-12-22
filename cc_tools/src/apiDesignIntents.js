import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const directory = () => path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'api-design-intents');
function filename(userId, action, dir) {
  if (!userId || !action) throw new Error('Falta la identidad del intento API.');
  return path.join(dir, crypto.createHash('sha256').update(`${userId}:${action}`).digest('hex') + '.json');
}
export async function pendingDesignIntent(userId, action, dir = directory()) {
  if (!userId) return null;
  try { return { ...JSON.parse(await fs.readFile(filename(userId, action, dir), 'utf8')), file: filename(userId, action, dir) }; }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    // A damaged record is still a reservation, never permission to send again.
    return { userId, action, unreadable: true };
  }
}
export async function reserveDesignIntent(userId, action, modelId = '', dir = directory(), design = {}) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = filename(userId, action, dir);
  const intent = { userId: String(userId), action, modelId: String(modelId), nonce: crypto.randomUUID(), createdAt: new Date().toISOString() };
  if (action === 'comments' && design.id) {
    intent.designId = String(design.id);
    intent.channel = design.channel;
  }
  if (action === 'download' && design.title) {
    intent.title = String(design.title);
    intent.url = String(design.url || '');
  }
  let handle;
  try {
    handle = await fs.open(file, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(intent));
    await handle.sync();
  } catch (error) { if (error.code === 'EEXIST') return null; throw error; }
  finally { await handle?.close(); }
  return { ...intent, file };
}
export async function completeDesignIntent(intent) {
  const stored = JSON.parse(await fs.readFile(intent.file, 'utf8'));
  if (stored.nonce !== intent.nonce) throw new Error('El intento API ha cambiado.');
  await fs.rm(intent.file);
}
export function pendingDesignResult(action) {
  return { success: false, message: action === 'comments'
    ? 'Hay un comentario pendiente de confirmación. Se comprobará su historial antes de publicar.'
    : 'Hay un envío API pendiente de comprobar. No se repetirá automáticamente ni mediante Chromium.', screenshots: [],
    details: { execution: { channel: 'api', label: 'API', fallbackUsed: false }, acted: [], downloaded: [], failures: [],
      retryableToday: false, pendingAction: action, rewardVerification: { status: 'unverified' } } };
}
