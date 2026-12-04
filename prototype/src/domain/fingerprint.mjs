// G-GAP-60: short deterministic content digest (FNV-1a 64-bit) used as a fingerprint for frozen analysis inputs,
// bank statement files and reconciliation book scopes. It identifies content; it is not a security hash.
export function digest(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  let hash = 0xcbf29ce484222325n;
  for (const char of text) {
    hash ^= BigInt(char.codePointAt(0));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return 'FP-' + hash.toString(16).padStart(16, '0');
}
