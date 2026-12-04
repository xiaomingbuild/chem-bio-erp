// WP-04 R0-pre (dependency cycles): qualification matrix rules of receipt-qualification.mjs,
// below configuration.
// Declarations moved verbatim; the original module re-exports every public name, so imports and results
// are unchanged.
import {requireThat as check} from './core.mjs';

export const qualificationKinds = {supplier: '供应商资格', license: '物料合规证照'};
export const qualificationActions = ['拦截', '隔离接收'];
export const qualificationPending = '待企业确认';
export const qualificationMatrixEvents = ['收货'];
const matrixKey = {
  [qualificationKinds.supplier]: 'supplierQualification',
  [qualificationKinds.license]: 'materialLicense'
};
const text = value => String(value ?? '').trim();
export function validateQualificationMatrix(r) {
  const c = r.content || {};
  check(qualificationMatrixEvents.includes(r.key), '证照—事件矩阵当前只适用于收货事件（业务编码：收货）');
  for (const [kind, key] of Object.entries(matrixKey))
    check(
      [...qualificationActions, qualificationPending].includes(c[key]),
      `请为「${kind}」失效选择处理方式：拦截、隔离接收或待企业确认`
    );
  check(text(c.basis), '证照—事件矩阵须填写批准依据');
  return true;
}
export {matrixKey, text};
