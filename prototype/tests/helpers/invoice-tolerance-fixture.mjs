export function withInvoiceTolerance(state,{netCents=0,taxCents=0,basis='TEST-企业批准的采购发票价税容差',effective='2026-01-01'}={}){
  const next=structuredClone(state);
  next.configuration.push({
    id:`TEST-INVOICE-TOLERANCE-${netCents}-${taxCents}`,
    type:'invoiceTolerance',key:'default',name:'TEST-采购发票价税容差',
    content:{netCents,taxCents,basis},version:1,status:'有效',effective,
    org:next.organization,maker:'u5',reviewer:'u2',publisher:'u5',evidence:basis,history:[],
  });
  return next;
}
