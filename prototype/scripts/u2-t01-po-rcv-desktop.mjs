import {openScene,selectOption,switchUser,confirmAction,fillField,readState,check,confirmSourcePreviews,confirmResourcePreview,fillLine} from './u2-scene-helper.mjs';
const t=await openScene('T01-PO-RCV'),{page}=t;
t.report.expectations={orderedKg:100,receiptsKg:[40,60],remainingKg:0,totalValueCNY:2000,estimateCNY:[800,1200],exception:'41kg against 40kg source allocation rejected; no stock/accounting change',notApplicable:'Quality release and payable invoice matching are downstream and outside T01; vouchers remain awaiting review, not claimed posted.'};
try{
 await t.goto('CTR/L');
 await t.step('新建独立100kg采购合同',async()=>{
  await page.getByRole('button',{name:'新建采购与销售合同',exact:true}).click();await page.getByRole('heading',{name:'编辑采购与销售合同',exact:true}).waitFor();
  for(const [k,v] of Object.entries({'合同编号':'U2-T01-CONTRACT','合同名称':'U2分次收货合同','生效日期':'2026-09-25','到期日':'2026-12-31','付款条件':'月结30日','质价条款':'按检验及合同约定结算','用途':'食品配料'}))await fillField(page,k,v);
  await selectOption(page,'合同方向','采购');await selectOption(page,'客商','东海原料供应有限公司');await selectOption(page,'额度控制','数量');
  await page.getByRole('button',{name:'添加明细行',exact:true}).click();await fillLine(page,0,{item:'葡萄糖',spec:'食品级',qty:100,price:20,due:'2026-10-01'});
  await confirmSourcePreviews(page,{compliance:false,price:false});await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核',exact:true})).click();
 });
 await page.waitForURL(/#\/CTR\/D\//);await switchUser(page,'王宁 · 审核员');await page.getByRole('button',{name:'审核',exact:true}).click();await fillField(page,'审核意见','合同范围、数量和付款条款已独立核对');await page.locator('[data-flow-button="approve"]').or(page.getByRole('button',{name:'批准',exact:true})).click();await page.waitForURL(/#\/CTR\/D\//);await switchUser(page,'李涛 · 执行员');await page.getByRole('button',{name:'登记签署并生效',exact:true}).click();await fillField(page,'本方签署日期','2026-09-25');await fillField(page,'对方签署日期','2026-09-25');await page.getByLabel('签署证据',{exact:true}).fill('U2-T01双方签署模拟文件记录');await page.getByRole('button',{name:'登记签署并生效',exact:true}).click();
 await page.getByRole('button',{name:'创建采购订单',exact:true}).waitFor();await switchUser(page,'陈敏 · 经办员');
 await page.getByRole('button',{name:'创建采购订单',exact:true}).click();await page.locator('.ant-modal:visible').getByLabel('适用市场',{exact:true}).fill('国内');await page.locator('.ant-modal:visible').getByRole('button',{name:'从合同下单',exact:true}).click();
 await page.getByRole('heading',{name:'编辑采购订单',exact:true}).waitFor();await fillField(page,'承诺交期','2026-10-01');await confirmSourcePreviews(page);await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核',exact:true})).click();await page.waitForURL(/#\/PO\/D\//);await t.checkView();
 await switchUser(page,'王宁 · 审核员');await page.getByRole('button',{name:'审核',exact:true}).click();await fillField(page,'审核意见','100kg订单与独立合同一致');await page.locator('[data-flow-button="approve"]').or(page.getByRole('button',{name:'批准',exact:true})).click();await page.waitForURL(/#\/PO\/D\//);await t.checkView();await switchUser(page,'李涛 · 执行员');
 await confirmAction(page,'发送已批准版本','U2订单已发送供方模拟回执');await confirmAction(page,'登记供方确认','供方确认数量100kg及原承诺交期一致');
 const orderID=page.url().split('/').at(-1);t.report.order=orderID;const receipts=[];
 for(const qty of [40,60]){
 await t.goto('PO/D/'+orderID);
 await page.getByRole('button',{name:'生成收货单',exact:true}).click();await page.waitForURL(/#\/PO\/E\//);await page.getByRole('button',{name:'生成收货单',exact:true}).click();
 const split=page.locator('.ant-modal:visible');await split.getByRole('spinbutton').fill(String(qty));await split.getByRole('button',{name:'确认',exact:true}).click();await split.waitFor({state:'hidden'});
 await page.waitForURL(/#\/RCV\/D\//);await t.checkView();await switchUser(page,'陈敏 · 经办员');await page.getByRole('button',{name:'编辑',exact:true}).click();
 for(const [k,v] of Object.entries({'车次':'U2-T01-TRIP-'+qty,'供方批号':'U2-SUP-'+qty,'磅单号':'U2-T01-WB-'+qty,'毛重时间':'2026-09-30T08:00','毛重':String(qty+25),'地磅编号':'SIM-SCALE-01','运输依据':'U2模拟送货凭据'}))await fillField(page,k,v);await confirmResourcePreview(page);
 if(qty===40){
 const before=await readState(page);await page.locator('[data-line-field="0-qty"] input').fill('41');await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核',exact:true})).click();
 await page.getByText('本次收货数量超过原转单批准数量；请返回订单重新生成剩余任务',{exact:true}).first().waitFor();
 const after=await readState(page);for(const key of ['batches','moves','estimates','payables','vouchers'])check(t.report,'over-receipt leaves '+key+' unchanged',after[key],before[key]);
 check(t.report,'rejected input retained',await page.locator('[data-line-field="0-qty"] input').inputValue(),'41.000000');await page.locator('[data-line-field="0-qty"] input').fill('40');t.report.steps.push('41kg超过40kg转单配额被拒，输入保留且库存账务不变，修正为40kg继续');
 }

 await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核',exact:true})).click();await page.waitForURL(/#\/RCV\/D\//);await t.checkView();await switchUser(page,'王宁 · 审核员');await page.getByRole('button',{name:'审核',exact:true}).click();await fillField(page,'审核意见','来源数量及毛重磅单一致');await page.locator('[data-flow-button="approve"]').or(page.getByRole('button',{name:'批准',exact:true})).click();await page.waitForURL(/#\/RCV\/D\//);await t.checkView();await switchUser(page,'李涛 · 执行员');
 await page.getByRole('button',{name:'确认收货',exact:true}).click();await page.waitForURL(/#\/RCV\/E\//);await page.getByRole('heading',{name:'确认收货',exact:true}).waitFor();await fillField(page,'皮重时间','2026-09-30T09:00');await fillField(page,'皮重','25');await page.getByRole('button',{name:'保存执行记录',exact:true}).click();await page.getByText('修改已保存',{exact:true}).waitFor();await page.getByRole('button',{name:'确认收货',exact:true}).click();await page.waitForURL(/#\/RCV\/D\//);await t.checkView();

 await page.getByText('已暂估',{exact:true}).waitFor();await page.getByText('数量合计 '+qty+' kg',{exact:true}).waitFor();receipts.push(page.url().split('/').at(-1));t.report.steps.push(qty+'kg收货已完成、待检、已暂估');
 }
 const state=await readState(page);const docs=receipts.map(id=>state.docs[id]);check(t.report,'two receipts quantities',docs.map(d=>d.lines.reduce((n,l)=>n+Number(l.qty),0)),[40,60]);check(t.report,'both completed',docs.map(d=>d.status),['已完成','已完成']);const batches=docs.flatMap(d=>d.lines.map(l=>state.batches.find(b=>b.id===l.batch)));
 check(t.report,'received stock kg',batches.reduce((n,b)=>n+b.qty,0),100);check(t.report,'received stock value cents',batches.reduce((n,b)=>n+b.cost,0),200000);check(t.report,'both pending inspection',batches.map(b=>b.quality),['待检','待检']);
 const estimates=state.estimates.filter(e=>receipts.includes(e.source));check(t.report,'estimates by receipt cents',estimates.map(e=>e.amount),[80000,120000]);check(t.report,'open estimate cents',estimates.reduce((n,e)=>n+e.open,0),200000);
 const vouchers=state.vouchers.filter(v=>receipts.includes(v.source));check(t.report,'one estimate voucher per receipt',vouchers.length,2);for(const v of vouchers){check(t.report,v.source+' debit credit balance',v.lines.reduce((n,l)=>n+l.debit-l.credit,0),0);check(t.report,v.source+' source amount',v.lines.reduce((n,l)=>n+l.debit,0)*100,estimates.find(e=>e.source===v.source).amount);}
 await t.goto('PO/D/'+orderID);await page.getByText('全部转单',{exact:true}).waitFor();check(t.report,'UI order remaining zero',/葡萄糖\s+100\s+0\s+0/.test(await page.locator('.workspace').innerText()),true);
 t.report.receipts=receipts;
 for(let i=0;i<receipts.length;i++){
 await t.goto('RCV/D/'+receipts[i]);await page.getByRole('tab',{name:'关联单据',exact:true}).click();await page.getByRole('heading',{name:'关联凭证',exact:true}).waitFor();await t.checkView();
 const row=page.locator('.ant-table-row').filter({hasText:vouchers[i].id});const text=await row.innerText();t.report.checks.push({name:'UI voucher '+receipts[i],passed:text.includes('待审核')&&text.includes(i===0?'800.00':'1,200.00'),text});
 }
 await t.goto('RCV/Q');for(let i=0;i<receipts.length;i++){const row=page.locator('.ant-table-row').filter({hasText:receipts[i]});const cells=await row.getByRole('cell').allTextContents();check(t.report,'UI estimate amount and open '+receipts[i],cells.slice(-2),i===0?['800.00','800.00']:['1,200.00','1,200.00']);}
 await t.goto('STK/Q');for(let i=0;i<batches.length;i++){const row=page.locator('.ant-table-row').filter({hasText:batches[i].id});const cells=(await row.getByRole('cell').allTextContents()).map(s=>s.trim());check(t.report,'UI stock qty freeze available quality '+batches[i].id,cells.slice(-4),[String(i===0?40:60),'0','0','待检']);}await t.checkView();
 await t.finish();
}catch(e){await t.finish(e);}
