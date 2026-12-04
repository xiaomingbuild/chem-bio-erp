import {setBusinessDate} from '../../src/demo-state.mjs';
import fs from 'node:fs';
import {createInitialState,create,save,command,users} from '../../src/erp-store.mjs';
import {configurationCommand} from '../../src/domain/configuration.mjs';
import {previewMaterialCode,effectiveMaterialChoices,prepareMaterialRevision} from '../../src/domain/material-coding.mjs';
import {compliancePolicyKey,previewRegulatoryClassification,previewDocumentCompliance} from '../../src/domain/compliance-configuration.mjs';
import {previewPartnerTradeScope} from '../../src/domain/partner-trade-scope.mjs';
export const modules=JSON.parse(fs.readFileSync(new URL('../../src/modules.json',import.meta.url)));
let request=0;
export function publishPolicy(state,{code='TEST-REG',name='TEST受控分类',activity='采购',types=['TEST许可'],date='2026-09-01',previous,scope={},override,filings}={}){
 const made=configurationCommand(state,'draft',{...(previous?{id:previous}:{}),type:'compliancePolicy',key:compliancePolicyKey(code,activity),name:name+' '+activity,org:state.organization,effective:date,evidence:'TEST显式政策依据',sourceKind:'演示资料',content:{classificationCode:code,classificationName:name,activity,requiredTypes:types,basis:'TEST有限范围要求',...(filings?{filings}:{})},scope,...(override?{override}:{}),requestId:'TEST-CMP-'+ ++request},users[0]);let s=made.s;
 for(const[op,user]of[['simulate',users[0]],['submit',users[0]],['approve',users[1]],['publish',users[4]]])s=configurationCommand(s,op,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:'TEST-CMP-'+ ++request,sample:{businessDate:date}},user).s;
 return {s,id:made.id};
}
export function publishMaterial(state,{item='TEST合规物料',code='TEST-REG',activities=['采购','销售','出口'],date='2026-09-25',revision,use,market}={}){
 let s=state,rule=s.configuration.find(r=>r.type==='materialCoding'&&r.status==='有效'&&r.effective<=date);
 if(!rule&&!revision){const made=configurationCommand(s,'draft',{type:'materialCoding',key:'MD',name:'TEST受控编号',org:s.organization,effective:'2026-09-01',evidence:'TEST编号前置',sourceKind:'演示资料',content:{objectType:'MD',segments:[{type:'固定字符',value:'TC'},{type:'流水'}],sequenceDigits:6,reset:'不重置',uniqueScope:'组织内物料',separator:'-'},requestId:'TEST-CMP-'+ ++request},users[4]);s=made.s;for(const[op,user]of[['simulate',users[4]],['submit',users[4]],['approve',users[1]],['publish',users[4]]])s=configurationCommand(s,op,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:'TEST-CMP-'+ ++request},user).s;rule=s.configuration.find(r=>r.id===made.id);}
 const made=create(s,modules,'MD',users[0],date);s=made.s;if(revision)prepareMaterialRevision(s,revision,s.docs[made.id]);
 s=save(s,modules,made.id,{fields:{...s.docs['MD-202609-0001'].fields,...(revision?s.docs[made.id].fields:{}),产品:item,编码规则:revision?s.docs[made.id].fields['编码规则']:rule.id,业务日期:date,生效日期:date,监管类别:code,监管活动:activities,监管分类依据:'TEST实际分类依据',监管生效日期:date,...(use?{用途:use}:{}),...(market?{目标市场:market}:{})},lines:revision?s.docs[made.id].lines:s.docs['MD-202609-0001'].lines},users[0]);
 s=save(s,modules,made.id,{...(revision?{}:{codingPreview:previewMaterialCode(s,s.docs[made.id])}),regulatoryClassificationPreview:previewRegulatoryClassification(s,s.docs[made.id])},users[0]);
 for(const[op,user]of[['submit',users[0]],['approve',users[1]],['execute',users[2]]])s=command(s,modules,made.id,op,user);
 return {s,id:made.id,identity:s.docs[made.id].materialIdentity};
}
export function publishLicense(state,{item='TEST合规物料',activity='采购',types=['TEST许可'],date='2026-09-25',number='TEST-CERT',checks=[{id:'CHECK1',stage:'购前',name:'核验真实许可',evidence:'TEST原件',pass:true}],validTo='2027-12-31',use,uses,market,stopAfterApproval=false,stopAfterSubmit=false}={}){
 let s=state;const material=effectiveMaterialChoices(s,{org:s.organization,date}).find(x=>x.name===item),made=create(s,modules,'CMP',users[0],date);s=made.s;const a={id:'FILE-'+made.id,version:1,org:s.organization,document:made.id,name:'TEST证照.txt',data:'data:text/plain;base64,VEVTVA==',size:4};
 s=save(s,modules,made.id,{fields:{业务日期:date,物料:item,监管类别:material.fields['监管类别'],业务方向:activity,用途:use||material.fields['用途'],适用市场:market||material.fields['目标市场'],许可编号:number,截止日期:validTo,审核结论:'TEST独立批准'},lines:checks,attachments:[a],licenseEvidence:types.map((type,i)=>({id:'CERT'+i,type,number:number+(i?'-'+i:''),holderOrg:s.organization,products:[material.id],uses:uses||[use||material.fields['用途']],markets:[market||material.fields['目标市场']],activities:['采购','销售','出口'],validFrom:'2026-09-01',validTo,basis:'TEST明确有限覆盖',attachments:[{id:a.id,version:1}]}))},users[0]);
 s=save(s,modules,made.id,{compliancePreview:previewDocumentCompliance(s,s.docs[made.id])},users[0]);for(const[op,user]of[['submit',users[0]],...(!stopAfterSubmit?[['approve',users[1]],...(!stopAfterApproval?[['execute',users[2]]]:[])]:[])])s=command(s,modules,made.id,op,user);return {s,id:made.id};
}
export function complianceFixture(options={}){
 let s=setBusinessDate(createInitialState(modules),{date:'2026-09-30',reason:'TEST真实控制日期',requestId:'TEST-DATE'},users[4]);for(const activity of ['采购','销售','出口'])s=publishPolicy(s,{activity,types:options.types||['TEST许可']}).s;
 const md=publishMaterial(s);s=grantPartnerScope(md.s,{identity:md.identity,source:md.id,use:options.use||'食品配料',market:options.market||'国内'});const cmp=publishLicense(s,options);return {...cmp,md:md.id,identity:md.identity};
}
function grantPartnerScope(state,{identity,source,use,market,effective='2026-09-25'}){const s=structuredClone(state),material=s.published.find(row=>row.code==='MD'&&row.source===source),version=material.materialVersion||material.version||1;for(const d of Object.values(s.docs).filter(row=>row.code==='BP'&&row.status==='已完成')){const id='TEST-'+source+'-'+use,attachment=d.attachments[0];if(!d.partnerTradeScope.rows.some(row=>row.id===id))d.partnerTradeScope.rows.push({id,material:{id:identity,source,version},use,market,effective,until:'2027-12-31',evidence:'TEST明确客商产品用途范围',attachment:{id:attachment.id,version:attachment.version}});d.snapshot.partnerTradeScope=structuredClone(d.partnerTradeScope);d.masterReview.snapshot=structuredClone(d.snapshot);if(!d.masterReview.lines.some(row=>row.line==='trade:'+id))d.masterReview.lines.push({line:'trade:'+id,decision:'适用',evidence:'TEST逐项独立核对客商产品用途范围'});const p=s.published.find(row=>row.code==='BP'&&row.source===d.id);p.partnerTradeScope=structuredClone(d.partnerTradeScope);p.review=structuredClone(d.masterReview);}return s;}
export function consumerDraft(state,{code='PR',item='TEST合规物料',documents=[],date='2026-09-30',fields={},lines}={}){
 const made=create(state,modules,code,users[0],date);let s=made.s,base=s.docs[code+'-202609-0001'];
 s=save(s,modules,made.id,{fields:{...base.fields,业务日期:date,用途:'食品配料',适用市场:'国内',目标市场:'国内',...fields},lines:lines||[{...base.lines[0],id:'L1',item,unit:'kg',complianceDocuments:documents}]},users[0]);
 s=save(s,modules,made.id,{compliancePreview:previewDocumentCompliance(s,s.docs[made.id]),...(['PO','SO'].includes(code)&&s.docs[made.id].partnerTradeContractVersion===1?{partnerTradePreview:previewPartnerTradeScope(s,s.docs[made.id])}:{})},users[0]);return {s,id:made.id};
}
export async function approveTestSupplier(state,item='TEST合规物料'){
 const {withMasterReview}=await import('./master-review-fixture.mjs');const made=create(state,modules,'SUP',users[0],'2026-09-25');let s=save(made.s,modules,made.id,{fields:{...state.docs['SUP-202609-0001'].fields,业务日期:'2026-09-25'},lines:[{...state.docs['SUP-202609-0001'].lines[0],scope:item,valid:'2027-12-31'}]},users[0]);s=command(s,modules,made.id,'submit',users[0]);s=withMasterReview(s,modules,made.id);s=command(s,modules,made.id,'approve',users[1]);s=command(s,modules,made.id,'execute',users[2]);return s;
}

// Explicit positive-fixture preparation. Call before the test's targeted mutations, never on command retry.
// WP-FIX PUR-15: `filings` are the post-event filing deadlines the published policy declares for this classification and direction.
export function prepareExistingMaterialCompliance(state,{item,activity,date,use,uses,market,checks,code='TEST-FIXTURE',types=['TEST许可'],number,validTo,filings}){
 if(!item||!activity||!date||!use||!market)throw Error('测试合规前置须具名物料、活动、日期、用途和市场');
 let s=state;const name='TEST既有物料分类';
 const prior=s.configuration.find(r=>r.type==='compliancePolicy'&&r.key===compliancePolicyKey(code,activity)&&r.org===s.organization);
 if(prior)throw Error('本前置只用于尚未建立 TEST-FIXTURE 政策的初始测试场景');
 s=publishPolicy(s,{code,name,activity,types,date,filings}).s;
 const current=effectiveMaterialChoices(s,{org:s.organization,date}).find(x=>x.name===item);
 if(!current)throw Error('测试指定的既有物料身份不存在');
 const material=publishMaterial(s,{item,code,activities:[activity],date,revision:current.source});s=material.s;for(const allowedUse of [...new Set([use,...uses||[]])])s=grantPartnerScope(s,{identity:material.identity,source:material.id,use:allowedUse,market,effective:date});
 return publishLicense(s,{item,activity,types,date,use,uses,market,checks,number:number||code+'-'+item,...(validTo?{validTo}:{})});
}
export function selectFixtureCompliance(state,id,{documents,use,market}){
 const d=state.docs[id];if(!['草稿','已退回'].includes(d.status))throw Error('测试只能明确选择未送审业务的证照');
 let s=state;
 // WP-FIX AUD-1-ui-e2e-2: a purchase order from a request names no supplier; the buyer selects it here (the demo supplier earlier drafts carried by code default).
 if(!['SHIP','EXPORT'].includes(d.code))s=save(s,modules,id,{fields:{用途:use,[d.code==='SO'?'目标市场':'适用市场']:market,...(d.code==='PO'&&!d.fields['供应商']?{供应商:'东海原料供应有限公司'}:{})},lines:d.lines.map(line=>({...line,complianceDocuments:documents,...(d.complianceContractVersion!==1&&documents?.length===1?{complianceSource:documents[0]}:{})}))},users[0]);
 if(s.docs[id].complianceContractVersion===1)s=save(s,modules,id,{compliancePreview:previewDocumentCompliance(s,s.docs[id])},users[0]);
 if(['PO','SO'].includes(s.docs[id].code)&&s.docs[id].partnerTradeContractVersion===1)s=save(s,modules,id,{partnerTradePreview:previewPartnerTradeScope(s,s.docs[id])},users[0]);
 return s;
}
