import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const locks = new Set();
export const apiPrintExecution = { channel: 'api', label: 'API', fallbackUsed: false };
export const printIntentsDirectory = () => path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'flow-print-intents');
const filename = (deviceName, directory) => path.join(directory, `${crypto.createHash('sha256').update(deviceName).digest('hex')}.json`);
export const printIntentRevision = (intent) => crypto.createHash('sha256').update(JSON.stringify(intent)).digest('hex');

export function printIntentError(reason, message, context = {}) {
  const diagnostic = { phase: 'submission-recovery', reason, ...context };
  return Object.assign(new Error(message), {
    code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN', execution: apiPrintExecution,
    technical: JSON.stringify(diagnostic), diagnostics: { submissionRecovery: diagnostic }
  });
}

export async function withPrintIntentLock(deviceName, directory, callback) {
  const key = filename(deviceName, directory);
  if (locks.has(key)) throw printIntentError('submission-in-progress', 'Hay una operación de impresión en curso para esta impresora. Espera a que termine.');
  locks.add(key);
  try { return await callback(); } finally { locks.delete(key); }
}

export async function readPrintIntent(deviceName, directory = printIntentsDirectory()) {
  if (!deviceName) return null;
  try {
    const intent = JSON.parse(await fs.readFile(filename(deviceName, directory), 'utf8'));
    if (intent?.payload?.deviceName !== deviceName || !intent.payload.gcodeId || !Number.isFinite(Date.parse(intent.startedAt))) throw new Error('invalid intent');
    return intent;
  } catch (cause) {
    if (cause.code === 'ENOENT') return null;
    throw printIntentError('invalid-intent', 'No se pudo leer el intento anterior. No se enviará otra impresión.');
  }
}

// Discover persisted FlowSlicer submissions after a restart, without sending
// anything or relying on whichever printer/profile is currently selected.
export async function listFlowPrintIntents(directory = printIntentsDirectory()) {
  let names;
  try { names = await fs.readdir(directory); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const intents = [];
  for (const name of names.filter(name => /^[a-f0-9]{64}\.json$/.test(name)).sort()) {
    const stored = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8'));
    if (!stored?.flowSlicer || typeof stored.payload?.deviceName !== 'string' || !stored.payload.deviceName ||
        path.basename(filename(stored.payload.deviceName, directory)) !== name)
      throw printIntentError('invalid-intent', 'La reserva de FlowSlicer no coincide con la impresora. Revisa el Banco de trabajo.');
    const intent = await readPrintIntent(stored.payload.deviceName, directory);
    if (intent) intents.push(intent);
  }
  return intents.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}

export async function writePrintIntent(intent, directory = printIntentsDirectory(), { create = false } = {}) {
  await fs.mkdir(directory, { recursive: true });
  const target = filename(intent.payload.deviceName, directory);
  if (create) return fs.writeFile(target, JSON.stringify(intent), { flag: 'wx', mode: 0o600 });
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(intent), { mode: 0o600 });
    await fs.rename(temporary, target);
  } finally { await fs.rm(temporary, { force: true }); }
}

export async function removePrintIntent(deviceName, directory = printIntentsDirectory()) {
  await fs.rm(filename(deviceName, directory), { force: true });
}

export async function settleConfirmedPrintIntent(pending, record, { directory = printIntentsDirectory() } = {}) {
  if (!pending?.deviceName || !pending.printId || record?.printId !== pending.printId || (!record.completed && !record.failed)) return false;
  return withPrintIntentLock(pending.deviceName, directory, async () => {
    const intent = await readPrintIntent(pending.deviceName, directory);
    if (intent?.accepted?.printId !== pending.printId) return false;
    await removePrintIntent(pending.deviceName, directory);
    return true;
  });
}
export function recoveredPrintResult(intent) {
  return { ...intent.accepted, file: { id: intent.payload.gcodeId, name: intent.payload.taskName, ...(intent.flowSlicer ? { printTime: intent.flowSlicer.printTime, flowSlicer: intent.flowSlicer } : {}) },
    ...(intent.flowSlicer ? { flowSlicer: intent.flowSlicer } : {}),
    execution: apiPrintExecution, rewardVerification: { status: 'pending', before: intent.rewardBefore },
    recoveredSubmission: true, submissionStartedAt: intent.startedAt };
}