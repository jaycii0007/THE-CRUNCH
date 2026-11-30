import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/deliveryAddress.ts', import.meta.url), 'utf8');
const module = { exports: {} };
const storage = new Map();
vm.runInNewContext(ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS}}).outputText, {
  module, exports: module.exports,
  localStorage: {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value)},
});
const {formatAddress, addressErrors, loadAddress, rememberAddress, validPhone, profileChanged} = module.exports;
const parts = [' B7 Lot 32-33, ', ' Heroesville 3, Brgy. Gaya-Gaya ', ' San Jose del Monte ', ' Bulacan '];
const address = formatAddress(parts);
assert.equal(address, 'B7 Lot 32-33, Heroesville 3, Brgy. Gaya-Gaya, San Jose del Monte, Bulacan');
assert.equal(addressErrors(parts, true).length, 0);
assert.equal(addressErrors(['', '', '', '']).length, 0, 'Pickup needs no address');
assert.equal(addressErrors(['', '', '', ''], true).length, 4);
assert.match(addressErrors(['Street', '', 'City', 'Province'])[0], /Barangay/);
assert.equal(addressErrors([',,,', 'Barangay', 'City', 'Province']).length, 1);
assert.equal(addressErrors(['x'.repeat(1000), 'Barangay', 'City', 'Province']).length, 1);
const legacy = 'Unit 5, Floor 2, Building A, Street, Barangay, City, Province';
assert.equal(loadAddress(legacy).join(''), '', 'Never guess legacy components');
rememberAddress(parts, address);
assert.equal(formatAddress(loadAddress(address)), address, 'Reload exact formatted address');
assert.equal(loadAddress(legacy).join(''), '', 'Metadata must match saved address');
const saved = {username: 'Customer', phoneNumber: '09123456789', deliveryAddress: legacy};
assert.equal(profileChanged('Customer', saved.phoneNumber, legacy, saved, true), false);
assert.equal(profileChanged('Customer', saved.phoneNumber, address, saved, true), true);
assert.equal(profileChanged('Customer', '09987654321', legacy, saved, true), true);
assert.equal(profileChanged('Customer', '09987654321', address, saved, false), false);
assert.equal(validPhone('09987654321'), true);
assert.equal(validPhone('abc'), false);
assert.equal(validPhone(''), true);
console.log('Structured address formatting, validation, safe reload, legacy preservation, pickup and profile dirty-state tests passed.');
