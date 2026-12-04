import {save} from '../../src/erp-store.mjs';
// Since G-GAP-60 a work order's processing cost needs an allocation source (F-CO-N06, F-ALLOC-N04: a missing source is
// never valued at zero). Tests written for an order without processing cost declare that through the seed's
// allocation draft: an approved allocation with a zero pool, its basis written in 来源事件. It creates no payable.
export const ALLOCATION='ALLOC-202609-0001';
export function declareZeroProcessingCost(s,modules,order,run,maker){
  s=save(s,modules,ALLOCATION,{fields:{费用来源类型:'零费用声明',来源事件:'本期该工单无加工费用（测试声明）',费用池:0},lines:[{...s.docs[ALLOCATION].lines[0],object:order,driver:1}]},maker);
  return run(s,ALLOCATION);
}
