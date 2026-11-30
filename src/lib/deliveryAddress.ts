export const addressLabels = ['House / Building No. and Street', 'Barangay / Subdivision', 'City / Municipality', 'Province'] as const;
export type AddressParts = [string, string, string, string];
export const emptyAddress = (): AddressParts => ['', '', '', ''];
const clean = (value: string) => value.trim().replace(/\s*,\s*(?:,\s*)*/g, ', ').replace(/^,\s*|,\s*$/g, '').trim();
export const formatAddress = (parts: AddressParts) => parts.map(clean).filter(Boolean).join(', ');
export function addressErrors(parts: AddressParts, required = false): string[] {
  if (!required && !parts.some(value => value.trim())) return [];
  const errors = parts.flatMap((value, index) => clean(value) ? [] : [`${addressLabels[index]} is required.`]);
  const length = formatAddress(parts).length;
  if (!errors.length && (length < 10 || length > 1000)) errors.push('Complete delivery address must be between 10 and 1000 characters.');
  return errors;
}
// The API stores only display text. Never infer boundaries from commas.
export function loadAddress(address: string): AddressParts {
  try {
    const value: unknown = JSON.parse(localStorage.getItem('crunch-address-parts-v1') || 'null');
    if (Array.isArray(value) && value.length === 4 && value.every(part => typeof part === 'string') && formatAddress(value as AddressParts) === address && !addressErrors(value as AddressParts, true).length) return value as AddressParts;
  } catch { /* Unavailable storage leaves the saved address intact. */ }
  return emptyAddress();
}
export function rememberAddress(parts: AddressParts, saved: string) {
  if (addressErrors(parts, true).length || formatAddress(parts) !== saved) return;
  try { localStorage.setItem('crunch-address-parts-v1', JSON.stringify(parts.map(clean))); } catch { /* Saving the profile still succeeds without browser storage. */ }
}
export function validPhone(phone: string) {
  return !phone.trim() || (/^[+\d()\s-]{7,40}$/.test(phone.trim()) && phone.replace(/\D/g, '').length >= 7 && phone.replace(/\D/g, '').length <= 15);
}
export function profileChanged(username: string, phone: string, address: string, saved: {username: string; phoneNumber?: string; deliveryAddress?: string}, customer: boolean) {
  return username.trim() !== saved.username || (customer && (phone.trim() !== (saved.phoneNumber || '') || address !== (saved.deliveryAddress || '')));
}
