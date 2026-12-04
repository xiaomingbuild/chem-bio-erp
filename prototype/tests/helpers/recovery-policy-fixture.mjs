import {configurationFingerprint} from '../../src/domain/configuration-rules.mjs';
// WP-FIX F5 CST-09: the reuse-ratio basis is a parameter of the approved recovery policy (Q07). Tests that exercise the
// 回收批溶液质量比例 basis switch the seeded SIM policy to it, re-approving the record as a published configuration would.
export function withRecoveryReuseBasis(s,reuseBasis){
  for(const rule of s.configuration.filter(row=>row.type==='recoveryPolicy')){rule.content.reuseBasis=reuseBasis;rule.approvedFingerprint=configurationFingerprint(rule);rule.publishedFingerprint=rule.approvedFingerprint;}
  return s;
}
