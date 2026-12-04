// WP-FIX CLOSE-ui-p2-2 (AUD-1-ui-e2e-10, Q11): automatic vouchers take their accounts from the voucherAccounts
// configuration. A new demo state carries the SIM records; a legacy saved state (old fixtures) and the voucher types used
// only by a test (journal called directly) do not. This helper publishes SIM records for them in the fixture — the same
// records a user would publish on the configuration page — so the tests keep exercising their own rule (因规则变更更新夹具).
import {simVoucherAccounts} from '../../src/domain/voucher-posting.mjs';

export function withSimVoucherAccounts(state,extra={}){
  const rows=[...simVoucherAccounts(),...Object.entries(extra).map(([type,roles])=>['voucherAccounts',type,`${type}凭证科目（测试 SIM）`,{accounts:roles.map(role=>role+'='+role),basis:'SIM 测试夹具：测试专用凭证类型，按原型科目表逐项对应（Q11）'},'有效','测试 SIM'])];
  state.configuration=state.configuration||[];let n=state.configuration.length;
  for(const [type,key,name,content,status,evidence] of rows){
    if(state.configuration.some(r=>r.type===type&&r.key===key&&r.org===state.organization))continue;
    state.configuration.push({id:'CFG-VA-'+String(++n).padStart(4,'0'),type,key,name,content:structuredClone(content),version:1,status,effective:'2026-01-01',org:state.organization,maker:'u1',reviewer:'u2',publisher:'u5',evidence,history:[],sourceKind:'演示资料',sourceConfirmed:false});
  }
  return state;
}
