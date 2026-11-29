import test from 'node:test';
import assert from 'node:assert/strict';
import { gen2PrinterProfiles, rateProfileInternalNames, rateProfilePrinter } from '../src/rateProfilePrinter.js';

const printer = (id, printerInterName, printerModel) => ({
  id, printerName: `Impresora ${id}`, printerInterName, printerModel, printerDeviceId: `device-${id}`
});
const configWith = (profiles, printerProfileId = '') => ({
  tasks: { finishPrint: { printerProfiles: profiles }, rateMake: { printerProfileId } }
});

test('solo las impresoras gen2 de Mis impresoras cuentan', () => {
  const config = configWith([printer('a', 'F001', 'Ender-3 V3'), printer('b', 'Ender-3', 'Ender-3')]);
  assert.deepEqual(gen2PrinterProfiles(config).map((profile) => profile.id), ['a']);
});

test('con una sola gen2 se elige sola; con varias, la elegida', () => {
  assert.equal(rateProfilePrinter(configWith([printer('a', 'F001', 'Ender-3 V3')]))?.id, 'a');
  const two = [printer('a', 'F001', 'Ender-3 V3'), printer('k', 'F008', 'K2 Plus')];
  assert.equal(rateProfilePrinter(configWith(two)), null);
  assert.equal(rateProfilePrinter(configWith(two, 'k'))?.id, 'k');
  assert.deepEqual(rateProfileInternalNames(configWith(two, 'k')), ['F008']);
});

test('sin impresora gen2 no hay códigos con los que comparar', () => {
  assert.deepEqual(rateProfileInternalNames(configWith([])), []);
  assert.deepEqual(rateProfileInternalNames(configWith([printer('b', 'Ender-3', 'Ender-3')])), []);
});
