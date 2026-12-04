// WP-04 R0-pre (dependency cycles): validation, copy, date and quantity primitives of core.mjs,
// below configuration-rules and the voucher modules.
// Declarations moved verbatim; the original module re-exports every public name, so imports and results
// are unchanged.

export const copy = value => structuredClone(value);
export class DomainValidationError extends Error {
  constructor(message, {code = 'DOMAIN_VALIDATION', issues = []} = {}) {
    super(message);
    this.name = 'DomainValidationError';
    this.code = code;
    this.issues = issues;
  }
}
export function requireThat(condition, message, details) {
  if (!condition) throw new DomainValidationError(message, details);
}
export function scaled(value, places = 2) {
  requireThat(
    value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value)),
    '请输入有效数字'
  );
  let text = String(value).trim();
  if (/e/i.test(text)) text = Number(value).toFixed(Math.max(places + 6, 12));
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text);
  requireThat(match && (match[2] || match[3]), '数字格式无效');
  const sign = match[1] === '-' ? -1n : 1n;
  const fraction = (match[3] || '').padEnd(places + 1, '0');
  let result = BigInt(match[2] || '0') * 10n ** BigInt(places) + BigInt(fraction.slice(0, places) || '0');
  if (Number(fraction[places]) >= 5) result += 1n;
  result *= sign;
  requireThat(
    result <= BigInt(Number.MAX_SAFE_INTEGER) && result >= BigInt(Number.MIN_SAFE_INTEGER),
    '数值超过支持精度范围'
  );
  return Number(result);
}
export const quantity = value => scaled(value ?? 0, 6) / 1e6;
export function nextId(s, prefix) {
  s.sequences[prefix] = (s.sequences[prefix] || 0) + 1;
  return `${prefix}-${String(s.sequences[prefix]).padStart(6, '0')}`;
}
export function validDate(value) {
  const text = String(value || '');
  requireThat(/^\d{4}-\d{2}-\d{2}$/.test(text), '请选择有效业务日期');
  const date = new Date(text + 'T00:00:00Z');
  requireThat(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text, '业务日期不存在');
  return text;
}
