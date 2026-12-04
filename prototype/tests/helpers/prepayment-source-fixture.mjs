// Since G-GAP-60 a workbench prepayment names an approved purchase order or contract of the same supplier and stays
// within its unpaid amount (F-PAY-N01; whether unsourced prepayment is allowed is P-FIN-01). Tests that only need a
// prepayment to clear later payables get an approved order of that supplier and amount.
export function withPrepaymentSource(s,supplier,amountCents,id='PO-PREPAY-'+supplier){
  s.docs[id]={id,code:'PO',status:'已批准',org:s.organization,date:'2026-09-25',maker:'u1',fields:{供应商:supplier,币种:'CNY',汇率:1},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:1,price:amountCents/100}]};
  return id;
}
