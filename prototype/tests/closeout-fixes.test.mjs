import {withAssetAcceptance,acceptedDirectAsset} from './helpers/asset-acceptance-fixture.mjs';
import {withBusinessSubmissionEvidence} from './helpers/business-acceptance-fixture.mjs';
import {projectBudgetBasisAction} from '../src/domain/cost-accounting-acceptance.mjs';
import {withProjectBudget} from './helpers/project-budget-fixture.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withPublishedMaterial} from './material-fixtures.mjs';
import {withRecipeCountersign} from './helpers/recipe-countersign-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,findCode,onlyCode,inFunction,jsxAttributes,nodesOf,pattern,matches,pageTree,pageSource}
  from './helpers/source-ast.mjs';
import {seed,users,save,create,command,batchAction,planEquipmentBlock,createRecipeFromTransfer} from '../src/erp-store.mjs';
import {researchAction} from '../src/domain/research.mjs';
import {financeAction} from '../src/domain/ledger.mjs';
import {unifiedWorkbenchTasks} from '../src/workbench.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withMasterEvidence,withMasterReview} from './helpers/master-review-fixture.mjs';
import {publishedPartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
// G-CLOSEOUT-59: regressions for the defects fixed by the full-scope acceptance pass.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),id=c=>c+'-202609-0001';
const [maker,reviewer,executor,poster]=users;const cmd=(s,k,t,u=executor,v={})=>command(s,modules,k,t,u,v);
function approve(s,k){s=withProductionRouteEvidence(s,modules,k);s=withMasterEvidence(withInspectionEvidence(withReceiptEvidence(s,modules,k),modules,k),modules,k);let next=cmd(s,k,'submit',maker);while(next.docs[k].status==='待审核'){next=withMasterReview(next,modules,k);const plan=next.docs[k].approvalPlan;next=cmd(next,k,'approve',users.find(user=>user.id===plan.steps[plan.index]));}return next;}
const edit=(s,k,fields={},lines)=>save(s,modules,k,{fields,...(lines?{lines}:{})},maker);
const partnerRevision=(state,source,target)=>{const attachments=(source.attachments||[]).map(file=>({...structuredClone(file),id:file.id+'-'+target,document:target,version:1})),ids=new Map(attachments.map((file,index)=>[(source.attachments||[])[index].id,file.id])),prior=publishedPartnerTradeScope(state,source.id);return {attachments,partnerTradeScope:{...structuredClone(source.partnerTradeScope),version:source.partnerTradeScope.version+1,previous:{source:prior.source,version:prior.version,fingerprint:prior.fingerprint},rows:source.partnerTradeScope.rows.map(row=>({...structuredClone(row),attachment:{id:ids.get(row.attachment.id),version:1}}))}};};

test('CF-01: a payment names the supplier’s current verified account version and is re-approved after an account change',()=>{
  let s=seed(modules);const pay=id('PAY'),supplier=s.docs[pay].fields['供应商'];
  assert.throws(()=>cmd(edit(s,pay,{账户版本:'V9'}),pay,'submit',maker),/当前核验版本 V1/,'送审版本与客商当前账户不一致即拒绝');
  const blank=create(s,modules,'PAY',maker);let b=save(blank.s,modules,blank.id,{fields:{...s.docs[pay].fields,银行指令:'FK-CF01-BLANK',账户版本:''},lines:structuredClone(s.docs[pay].lines)},maker);b=cmd(b,blank.id,'submit',maker);
  assert.equal(b.docs[blank.id].snapshot.fields['账户版本'],'V1','未填版本在送审时取当前核验版本并冻结');
  s=approve(s,pay);
  const partner=Object.values(s.docs).find(d=>d.code==='BP'&&d.status==='已完成'&&d.fields['主体名称']===supplier);
  const change=create(s,modules,'BP',maker);let c=save(change.s,modules,change.id,{fields:{...partner.fields,账户版本:'V2'},lines:partner.lines.map(line=>({...line,version:'V2',accountVersion:'V2'})),...partnerRevision(s,partner,change.id)},maker);
  c=approve(c,change.id);c=cmd(c,change.id,'execute');
  assert.equal(c.published.filter(p=>p.code==='BP'&&p.fields['主体名称']===supplier).at(-1).fields['账户版本'],'V2');
  assert.throws(()=>cmd(save(c,modules,pay,{fields:{银行结果:'成功'}},executor),pay,'execute'),/账户变更后须按新账户重新送审/,'批准后账户变更，执行前再次核对账户');
  // A payment derived from an invoice takes the supplier’s current account version.
  let chain=seed(modules);const purchaseCompliance=prepareExistingMaterialCompliance(chain,{item:'葡萄糖',activity:'采购',date:chain.docs[id('PR')].date,use:chain.docs[id('PR')].fields['用途'],market:chain.docs[id('PR')].fields['适用市场']});chain=purchaseCompliance.s;chain=selectFixtureCompliance(chain,id('PR'),{documents:[purchaseCompliance.id],use:chain.docs[id('PR')].fields['用途'],market:chain.docs[id('PR')].fields['适用市场']});const pr=id('PR');chain=approve(chain,pr);chain=cmd(chain,pr,'execute');const po=Object.values(chain.docs).find(d=>d.code==='PO'&&d.source===pr).id;
  chain=selectFixtureCompliance(chain,po,{documents:[purchaseCompliance.id],use:chain.docs[po].fields['用途'],market:chain.docs[po].fields['适用市场']});chain=approve(withBusinessSubmissionEvidence(chain,modules,po),po);chain=cmd(chain,po,'sendPO');chain=cmd(chain,po,'confirmPO',executor,{confirmedDate:chain.docs[po].fields['承诺交期'],quantities:Object.fromEntries(chain.docs[po].lines.map(l=>[l.id,Number(l.qty)]))});chain=cmd(chain,po,'execute');
  const rcv=Object.values(chain.docs).find(d=>d.code==='RCV'&&d.source===po).id;chain=approve(chain,rcv);chain=cmd(chain,rcv,'execute');
  const qc=Object.values(chain.docs).find(d=>d.code==='QC'&&d.source===rcv).id;chain=approve(chain,qc);chain=cmd(chain,qc,'execute');const rel=Object.values(chain.docs).find(d=>d.code==='REL'&&d.source===qc).id;chain=approve(chain,rel);chain=cmd(chain,rel,'execute');
  const set=Object.values(chain.docs).find(d=>d.code==='SET'&&d.source===rcv).id;chain=approve(chain,set);chain=cmd(chain,set,'execute');
  const ap=Object.values(chain.docs).find(d=>d.code==='AP'&&d.source===set).id;chain=save(chain,modules,ap,{fields:{发票号:'CF01-FP',到期日:'2026-10-25'}},maker);
  const chainPartner=Object.values(chain.docs).find(d=>d.code==='BP'&&d.status==='已完成'&&d.fields['主体名称']===chain.docs[po].fields['供应商']);
  const chainChange=create(chain,modules,'BP',maker);chain=save(chainChange.s,modules,chainChange.id,{fields:{...chainPartner.fields,账户版本:'V2'},lines:chainPartner.lines,...partnerRevision(chain,chainPartner,chainChange.id)},maker);chain=approve(chain,chainChange.id);chain=cmd(chain,chainChange.id,'execute');
  chain=approve(chain,ap);chain=cmd(chain,ap,'execute');
  const derivedPay=Object.values(chain.docs).find(d=>d.code==='PAY'&&d.source===ap);assert.equal(derivedPay.fields['账户版本'],'V2','由发票派生的付款单带出客商当前核验版本，而非默认 V1');
  // A payment approved before this rule with a blank version keeps its approval (legacy data).
  let legacy=approve(chain,derivedPay.id);legacy.docs[derivedPay.id].fields['账户版本']='';legacy.docs[derivedPay.id].snapshot.fields['账户版本']='';
  legacy=save(legacy,modules,derivedPay.id,{fields:{银行结果:'成功'}},executor);
  assert.equal(cmd(legacy,derivedPay.id,'execute').docs[derivedPay.id].status,'已完成','旧数据空白版本不被新规则卡住');
});

test('CF-02: asset depreciation defaults to the earliest month still owed, never beyond the current business period',()=>{
  let s=approve(withBusinessSubmissionEvidence(seed(modules),modules,id('FA')),id('FA'));s=withAssetAcceptance(s,id('FA')); /* WP-FIX CST-10 调用方式调整：直接转固须先由独立执行人登记验收和可使用依据 */s=cmd(s,id('FA'),'execute');const card=s.assetCards.find(a=>a.source===id('FA'));
  s=cmd(s,id('FA'),'depreciate');assert.deepEqual(s.assetCards.find(a=>a.id===card.id).depreciationPeriods,['2026-09']);
  assert.throws(()=>cmd(s,id('FA'),'depreciate'),/已计提/,'本期已计提时不自动提前计提未来月份');
  s.accessDate='2026-11-15';s=cmd(s,id('FA'),'depreciate');assert.deepEqual(s.assetCards.find(a=>a.id===card.id).depreciationPeriods,['2026-09','2026-10'],'按顺序补提最早未计提月份');
});

test('CF-03: recall recovery and closure evidence is recorded by commands, not typed into the execution record',()=>{
  let s=seed(modules);const trace=id('TRACE');s=save(s,modules,trace,{fields:{批次:'FG20260901',新报告版本:2,改判原因:'复验异常'}},maker);s=approve(s,trace);
  assert.throws(()=>save(s,modules,trace,{fields:{追回数量:40}},executor),/不能手工改写执行记录/);
  assert.throws(()=>save(s,modules,trace,{fields:{CAPA证据:'手工填写'}},executor),/不能手工改写执行记录/);
});

test('CF-04: batch approval reports a first-level approval as awaiting the next approver',()=>{
  let s=seed(modules);const mrb=id('MRB');
  // WP-FIX QA-01 / UI-05 前置：演示处置单让步须先登记限定客户、安全结论与风险依据，否则提交即被拦截。
  s=save(s,modules,mrb,{fields:{限定客户:'华北食品配料有限公司',让步安全结论:'不涉及禁售安全问题',风险依据:'TEST 让步风险评估'}},maker);s=cmd(s,mrb,'submit',maker);
  const result=batchAction(s,modules,[mrb],'approve',reviewer);assert.equal(result.s.docs[mrb].status,'待审核');
  assert.equal(result.results[0].detail,'本级已批准，待下一审批人');
});

test('CF-05: module node metadata stays identical to the flow node tables',()=>{
  const cols=['id','role','trigger','input','action','output','state','permission','next','failure','source','page'];
  for(const m of modules){
    const rows=Object.fromEntries(fs.readFileSync(new URL(`../../flows/${m.flow}-nodes.md`,import.meta.url),'utf8').split('\n').filter(line=>line.startsWith(`|${m.flow}-N`)).map(line=>line.replace(/^\||\|$/g,'').split('|')).filter(parts=>parts.length===12).map(parts=>[parts[0],Object.fromEntries(cols.map((key,index)=>[key,parts[index]]))]));
    for(const node of m.nodes){
      for(const key of cols.slice(1))if(key in node)assert.equal(node[key],rows[node.id][key],`${node.id} ${key}`);
      if(rows[node.id].input.startsWith('原文：'))assert.equal(node.guard,rows[node.id].input.slice(3),`${node.id} guard`);
    }
  }
});

test('CF-06: every test file belongs to at least one scoped test group',()=>{
  const runner=fs.readFileSync(new URL('../scripts/run-tests.mjs',import.meta.url),'utf8'),grouped=new Set([...runner.matchAll(/'([a-z0-9-]+)'/g)].map(m=>m[1]));
  const files=fs.readdirSync(new URL('.',import.meta.url)).filter(name=>name.endsWith('.test.mjs')).map(name=>name.replace('.test.mjs',''));
  assert.deepEqual(files.filter(name=>!grouped.has(name)),[]);
});

test('CF-07: every document and record status the domain assigns has a shared status token',()=>{
  const tokens=JSON.parse(fs.readFileSync(new URL('../../design-system/tokens.json',import.meta.url),'utf8')).states;
  const sources=['../src/erp-store.mjs',...fs.readdirSync(new URL('../src/domain/',import.meta.url)).map(name=>'../src/domain/'+name)].map(path=>fs.readFileSync(new URL(path,import.meta.url),'utf8')).join('\n');
  // Take each assigned expression (ternaries included) up to its end at bracket depth 0 and collect its Chinese literals.
  const assigned=new Set(),untraced=[];
  for(const match of sources.matchAll(/\b(?:status|quality)\s*(?::|=(?!=))\s*/g)){
    let depth=0,end=match.index+match[0].length;
    for(;end<sources.length;end++){const ch=sources[end];if('([{'.includes(ch))depth++;else if(')]}'.includes(ch)){if(!depth)break;depth--;}else if(!depth&&(ch===','||ch===';'||ch==='\n'))break;}
    const expression=sources.slice(match.index+match[0].length,end);
    for(const literal of expression.matchAll(/['"]([^'"\n]{0,8}?[\u4e00-\u9fff][^'"\n]{0,15})['"]/g))assigned.add(literal[1]);
    // A value picked from a table row by index (step[4] of steps.find(...)): read that column of the table literal.
    for(const index of expression.matchAll(/\b([A-Za-z_$][\w$]*)\[(\d+)\]/g)){
      const before=sources.slice(Math.max(0,match.index-3000),match.index);
      const row=[...before.matchAll(new RegExp(String.raw`\b${index[1]}\s*=\s*([A-Za-z_$][\w$]*)\.find\(`,'g'))].at(-1);
      const table=row&&[...before.matchAll(new RegExp(String.raw`\b${row[1]}\s*=\s*\[`,'g'))].at(-1);
      if(!table){untraced.push(expression.trim().slice(0,60));continue;}
      let level=0,close=table.index+table[0].length-1;for(;close<before.length;close++){if(before[close]==='[')level++;else if(before[close]===']'&&!--level)break;}
      for(const cells of before.slice(table.index+table[0].length,close).matchAll(/\[([^\[\]]*)\]/g)){
        const value=cells[1].split(',')[Number(index[2])]?.trim().match(/^['"](.*[\u4e00-\u9fff].*)['"]$/)?.[1];if(value)assigned.add(value);
      }
    }
  }
  assert.deepEqual(untraced,[],'按下标取值的状态须能找到取值表');
  // Literals inside these expressions that are not statuses: a material-class quality template, a review decision compared in a condition, a field key.
  const notStatus=new Set(['食品级质量标准 V1','放行','质价条款','确认','批准']); // 确认/批准是 decision 比较值；实际状态使用已确认/已批准等共享 token。
  assert.deepEqual([...assigned].filter(value=>!tokens[value]&&!notStatus.has(value)).sort(),[]);
});

test('CF-12: every value shown with the Status tag has a token — page columns, workbench rows and the values behind them',()=>{
  const read=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8'),tokens=JSON.parse(read('../../design-system/tokens.json')).states;
  // WP-04 R1-pre: the scan reads the syntax tree (tests/helpers/source-ast.mjs) instead of the source text, so quotes,
  // spaces, line breaks and parentheses do not change what it finds. Each rule names the text rule it replaces.
  // WP-04 R2/R3 (test owner): the pages split out of main.jsx (src/shell, src/dialogs, src/views) and DomainPanels.jsx
  // (src/domain-panels) are pages too; their .jsx files are read with the top-level ones (path relative to src/).
  const pageFiles=[...fs.readdirSync(new URL('../src/',import.meta.url))
    .filter(name=>name.endsWith('.jsx')&&name!=='gallery.jsx'),
    ...['shell','dialogs','views','domain-panels'].flatMap(dir=>fs.existsSync(new URL('../src/'+dir+'/',import.meta.url))
      ?fs.readdirSync(new URL('../src/'+dir+'/',import.meta.url),{recursive:true}).map(name=>dir+'/'+name)
        .filter(name=>name.endsWith('.jsx')).sort():[])];
  // View models the pages render (workbench rows, dashboard, demo and import samples) besides the domain modules.
  const views=fs.readdirSync(new URL('../src/',import.meta.url)).filter(name=>name.endsWith('.mjs')&&name!=='erp-store.mjs');
  const domain=['erp-store.mjs',...fs.readdirSync(new URL('../src/domain/',import.meta.url)).map(name=>'domain/'+name)],all=['pages',...views,...domain];
  const walked=new Map();
  const walk=path=>{if(!walked.has(path))walked.set(path,[...nodesOf(read(path))]);return walked.get(path);};
  const nodesIn=files=>files
    .flatMap(file=>file==='pages'?pageFiles.map(name=>['../src/'+name,name]):[['../src/'+file,file]])
    .flatMap(([path,name])=>walk(path).map(hit=>({...hit,file:name})));
  const isString=node=>node?.type==='Literal'&&typeof node.value==='string';
  // A shown status literal: a string of at most 49 characters with a CJK character among its first nine (the text rule
  // /['"]([^'"\n]{0,8}?[一-鿿][^'"\n]{0,40})['"]/).
  const shownLiteral=/^[^'"\n]{0,8}?[一-鿿][^'"\n]{0,40}$/;
  const literalsIn=node=>[...nodesOf(node)].map(hit=>hit.node)
    .filter(n=>isString(n)&&shownLiteral.test(n.value)).map(n=>n.value);
  const keyName=property=>!property.computed&&property.key?.type==='Identifier'?property.key.name:undefined;
  // Ancestors that open a `{` around a node (object literal, block, JSX expression, template `${`, …), innermost first.
  const braces=new Set(['ObjectExpression','ObjectPattern','BlockStatement','StaticBlock','ClassBody','SwitchStatement',
    'JSXExpressionContainer','JSXSpreadAttribute','JSXSpreadChild']);
  const enclosingBraces=(parents,node)=>parents.map((parent,index)=>[parent,parents[index+1]||node]).reverse()
    .filter(([parent,child])=>braces.has(parent.type)
      ||parent.type==='TemplateLiteral'&&parent.expressions.includes(child))
    .map(([parent])=>parent);
  // A dataIndex at an object's own level (a string of word characters).
  const ownIndex=object=>object.properties
    .find(p=>keyName(p)==='dataIndex'&&isString(p.value)&&/^\w+$/.test(p.value.value))?.value.value;
  // The render parameter of a column: the first parameter of its render function (or the name it renders with).
  const renderParameter=object=>{const value=object.properties.find(p=>keyName(p)==='render')?.value;
    if(value?.type==='Identifier')return value.name;
    const first=['ArrowFunctionExpression','FunctionExpression'].includes(value?.type)?value.params[0]:null;
    return first?.type==='Identifier'?first.name:undefined;};
  // Properties rendered with the Status tag: status-typed Grid columns, record fields read in a <Status … value={…}> expression
  // (x.prop, x?.prop, x['prop']), and table columns whose render passes its own parameter to Status — the column's dataIndex
  // is read from the enclosing column object in any key order. Anything that cannot be traced statically fails the test:
  // template strings, computed keys, function calls other than the registered contractStatus, and a bare name that is not
  // the column's render parameter (for example a local variable holding another field).
  const pageNodes=nodesIn(['pages']);
  // Grid columns ["key","label","status"]: exactly three strings, a word key, a label and the type "status".
  const statusColumn=n=>n.type==='ArrayExpression'&&n.elements.length===3&&n.elements.every(isString)
    &&/^\w+$/.test(n.elements[0].value)&&!/["']/.test(n.elements[1].value)&&n.elements[2].value==='status';
  const shown=new Set(pageNodes.map(hit=>hit.node).filter(statusColumn).map(n=>n.elements[0].value));
  const inline=new Set(),unresolved=[],keywords=new Set(['true','false','null','undefined']);
  const sharedRenderer=pattern("type === 'status'").node;
  for(const {node,parents,file} of pageNodes){
    const tag=node.type==='JSXElement'&&node.openingElement.name;
    if(tag?.type!=='JSXIdentifier'||tag.name!=='Status')continue;
    for(const attribute of node.openingElement.attributes){
      if(attribute.type!=='JSXAttribute'||attribute.name.name!=='value')continue;
      if(isString(attribute.value)){inline.add(attribute.value.value);continue;}
      if(attribute.value?.type!=='JSXExpressionContainer')continue;
      const expression=attribute.value.expression,where=file+' <Status value={…}>';
      // The shared Grid renderer for status-typed columns (type === 'status' ? v => <Status value={v}/> : …); those
      // columns are collected above.
      const [conditional,arrow]=parents.slice(-2);
      if(arrow?.type==='ArrowFunctionExpression'&&arrow.body===node
        &&arrow.params.length===1&&arrow.params[0].type==='Identifier'
        &&conditional?.type==='ConditionalExpression'&&conditional.consequent===arrow
        &&matches(sharedRenderer,conditional.test))continue;
      for(const literal of literalsIn(expression))inline.add(literal);
      const callee=expression.type==='CallExpression'&&expression.callee;
      if(callee?.type==='Identifier'&&callee.name==='contractStatus')continue;
      // Not traceable: a template string, a computed key or an array starting with a name, a call or a function.
      const inside=[...nodesOf(expression)].map(hit=>hit.node);
      if(inside.some(n=>n.type==='TemplateLiteral'||n.type==='MemberExpression'&&n.computed&&!isString(n.property)
        ||n.type==='ArrayExpression'&&n.elements[0]&&!['Literal','SpreadElement'].includes(n.elements[0].type)
        ||['CallExpression','NewExpression','ArrowFunctionExpression','FunctionExpression'].includes(n.type))){
        unresolved.push(where);continue;
      }
      for(const n of inside)if(n.type==='MemberExpression')shown.add(n.computed?n.property.value:n.property.name);
      // Names left once record reads (x.a.b, x?.a, x['a']) and string literals are removed.
      const reads=new Set();
      for(const n of inside)if(n.type==='MemberExpression'){reads.add(n.property);reads.add(n.object);}
      const bare=inside.filter(n=>n.type==='Identifier'&&!reads.has(n)&&!keywords.has(n.name)).map(n=>n.name);
      if(!bare.length)continue;
      const columnObject=enclosingBraces(parents,node).slice(0,4).find(n=>n.type==='ObjectExpression'&&ownIndex(n));
      const parameter=columnObject&&renderParameter(columnObject);
      if(columnObject&&bare.every(name=>name===parameter))shown.add(ownIndex(columnObject));else unresolved.push(where);
    }
  }
  assert.deepEqual(unresolved,[],'以状态标签展示的列须能确定其数据字段，无法静态追踪的写法须改写或登记取值来源');
  // Where each property's shown values are assigned (domain status and quality are CF-07); generic names are limited to the files that build the shown rows.
  const scopes={status:['pages',...views],quality:['pages',...views],bankIssue:all,clearingStatus:all,deliveryStatus:all,externalStatus:all,reviewStatus:all,financial:['domain/sales.mjs'],result:['domain/treasury.mjs','domain/integration.mjs'],state:['erp-store.mjs','domain/production.mjs'],
    // WP-FIX F8d INT-01 (§13.2): interface execution, acceptance and voucher states shown on the interface page.
    acceptanceStatus:['domain/interface-routing.mjs'],executionStatus:['domain/interface-routing.mjs'],postingStatus:['domain/interface-routing.mjs']};
  assert.deepEqual([...shown].sort(),Object.keys(scopes).sort(),'新增以状态标签展示的属性须在此登记取值来源');
  const values=new Set(inline);
  for(const [property,files] of Object.entries(scopes)){
    // Property writes (x.property = …) and object keys (property: …); array values are field or menu definitions, not
    // statuses. The whole assigned expression is read (the text rule read it up to its first line break).
    for(const {node} of nodesIn(files)){
      const written=node.type==='AssignmentExpression'&&node.operator==='='
        &&node.left.type==='MemberExpression'&&!node.left.computed&&node.left.property.name===property;
      const value=written?node.right:node.type==='Property'&&keyName(node)===property?node.value:null;
      if(value&&value.type!=='ArrayExpression')for(const literal of literalsIn(value))values.add(literal);
    }
  }
  // Values passed through variables: bank callback results, interface receipt results and the contract list status.
  const firstCheck=findCode(read('../src/domain/treasury.mjs'),'check([...$$].includes(result),...$$)')[0].node;
  for(const element of firstCheck.arguments[0].callee.object.elements)if(isString(element))
    for(const value of element.value.match(/[一-鿿]+/g)||[])values.add(value);
  for(const {node} of nodesOf(read('../src/domain/integration.mjs'))){
    const target=node.type==='AssignmentExpression'&&node.operator==='='?[node.left,node.right]
      :node.type==='VariableDeclarator'?[node.id,node.init]
      :node.type==='AssignmentPattern'?[node.left,node.right]:null;
    const assigned=target?.[0];
    const name=assigned?.type==='Identifier'?assigned.name
      :assigned?.type==='MemberExpression'&&!assigned.computed?assigned.property.name:null;
    if(name==='result'&&isString(target[1])&&target[1].value)values.add(target[1].value);
  }
  const contractStatus=onlyCode(read('../src/domain/contracts.mjs'),'export function contractStatus(...$$) {$$}',
    {topLevel:true});
  for(const {node} of nodesOf(contractStatus))
    if(isString(node)&&/^[一-鿿]+$/.test(node.value))values.add(node.value);
  // Not shown as tags: the demo guide prints 查看现有业务 as text, 查询模拟银行结果 is an operation-log label, 质量管理 is a
  // workbench group name under a quality key, and the dashboard prints its 未结清 balance rows without the Status tag.
  const notShown=new Set(['查看现有业务','查询模拟银行结果','质量管理','未结清']);
  assert.ok(['已核销','已发生','回执待核对','已应用','无在库批次','已复核待确认'].every(value=>values.has(value)),'扫描覆盖复核指出的核销、外部结果、回执、退货页与工作台取值');
  assert.deepEqual([...values].filter(value=>!tokens[value]&&!notShown.has(value)).sort(),[]);
});

test('CF-13: every icon a status token names is registered in the shared theme',()=>{
  const read=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8');
  const tokens=JSON.parse(read('../../design-system/tokens.json')).states,registered=new Set(read('../../design-system/theme.jsx').match(/const Icons=\{([^}]*)\}/)[1].split(','));
  assert.deepEqual([...new Set(Object.values(tokens).map(state=>state.icon))].filter(icon=>!registered.has(icon)).sort(),[]);
});

test('CF-08: a frozen report version can be published after the period closes (F-CLOSE-N08) without reopening it',()=>{
  let s=seed(modules);s.periods['2026-09']={...s.periods['2026-09'],closed:true};
  s=financeAction(s,'report',{period:'2026-09',name:'九月关账后正式报表'},poster);
  const snapshot=s.reportSnapshots.at(-1);assert.equal(snapshot.period,'2026-09');assert.equal(snapshot.periodClosed,true);assert.equal(s.periods['2026-09'].closed,true);
  assert.throws(()=>financeAction(s,'transfer',{period:'2026-09'},executor),/期间已经关闭/,'其他账务动作仍受关闭期间保护');
  for(const period of ['2026-13','2026-9','abc'])assert.throws(()=>financeAction(s,'report',{period,name:'格式错误'},poster),/请选择有效会计期间/,'报表期间格式仍须有效：'+period);
});

test('CF-09: weighing rejects lines of one material lot that together exceed the issued and unconsumed balance',()=>{
  let s=approve(seed(modules),id('PLAN'));s=cmd(s,id('PLAN'),'execute');const issue=Object.values(s.docs).find(d=>d.code==='ISS'&&d.source===id('PLAN')).id,report=Object.values(s.docs).find(d=>d.code==='EXEC'&&d.source===id('PLAN')).id;
  s=approve(s,issue);s=cmd(s,issue,'execute');s=cmd(s,issue,'confirmIssueReceipt',maker,{requestId:'CF09-RCPT',reason:'实发已核对'});
  const lot=s.workOrders[id('PLAN')].materialLots.find(row=>row.source===issue),balance=lot.qty-lot.returned-lot.used,part=Math.floor(balance*0.6),line=s.docs[report].lines[0];
  s=save(s,modules,report,{fields:{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00',实投数量:part*2,称量数量:part*2},lines:[{...line,batch:lot.batch,item:lot.item,qty:part},{...line,id:'L2',batch:lot.batch,item:lot.item,qty:part}]},maker);
  s=approve(s,report);
  assert.ok(part<=balance&&part*2>balance,'每行单独未超、合计超过已领未投');
  assert.throws(()=>cmd(s,report,'submitWeighing',executor,{requestId:'CF09-W',reason:'两行同批合计超量'}),/累计数量超过对应已领未投数量/);
});

test('CF-10: the workbench offers an approved manual voucher to the bookkeeper who posts it, not to the executor',()=>{
  let s=seed(modules);const vouch=id('VOUCH');s=approve(s,vouch);assert.equal(s.docs[vouch].status,'已批准');
  const offered=user=>unifiedWorkbenchTasks(s,user,'all',{period:'2026-09'}).filter(task=>task.id===vouch&&task.view==='E');
  assert.equal(offered(poster).length,1,'记账员看到办理记账凭证');assert.equal(offered(executor).length,0,'执行员不能记账，不再看到该任务');
});

test('CF-11: an asset cannot be submitted with a depreciation method the prototype would silently ignore',()=>{
  // WP-FIX PUR-20: the asset names its project, so it is bound to the project budget first (调用方式调整).
  const s=projectBudgetBasisAction(withProjectBudget(seed(modules),id('FA')),id('FA'),{milestone:'TEST设备到厂验收',capitalizationBasis:'TEST达到预定可使用状态后按直线法转固',evidence:'TEST项目预算批复与验收记录',attachment:{id:'CF11-BUDGET',version:1,name:'CF11-budget.txt',size:4,data:'data:text/plain;base64,VEVTVA=='},requestId:'CF11-BUDGET'},maker);assert.throws(()=>cmd(edit(s,id('FA'),{折旧方法:'双倍余额递减法'}),id('FA'),'submit',maker),/仅按直线法/);
  assert.equal(cmd(s,id('FA'),'submit',maker).docs[id('FA')].status,'待审核','直线法照常送审');
  const legacy=approve(s,id('FA'));legacy.docs[id('FA')].fields['折旧方法']='双倍余额递减法';legacy.docs[id('FA')].snapshot.fields['折旧方法']='双倍余额递减法';
  assert.throws(()=>cmd(legacy,id('FA'),'execute'),/仅按直线法/,'规则生效前已批准的其他方法不会按直线法悄悄入账');
});

test('CF-14: the plan execute button and the plan command share the equipment preconditions',()=>{
  const plan=id('PLAN');let s=approve(seed(modules),plan);
  const tank=s.equipment.find(row=>row.id===s.docs[plan].fields['设备']);tank.clean=false;tank.state='待清洗';
  const made=create(s,modules,'EQ',maker);s=made.s;delete s.docs[made.id].cleaningContractVersion; // Legacy late-cleaning fixture intentionally has no governed plan source.
  s=save(s,modules,made.id,{fields:{设备:tank.id,工单:plan,开始时间:'2026-10-03T06:00',结束时间:'2026-10-03T08:00',清洗方案:'CIP清洗规程 V1'},lines:[{...s.docs[id('EQ')].lines[0]}]},maker);
  s=cmd(cmd(s,made.id,'submit',maker),made.id,'approve',reviewer);
  s=save(s,modules,made.id,{fields:{实际清洗开始时间:'2026-10-03T06:00',实际清洗完成时间:'2026-10-03T08:00',清洗证据:'SIM-晚于计划的清洗',复核依据:'SIM-现场复核'},lines:[{...s.docs[made.id].lines[0],pass:true,result:'验收合格',operator:'李涛'}]},executor);
  s=cmd(cmd(s,made.id,'execute'),made.id,'verifyEquipment',reviewer,{reason:'记录真实但时间晚于计划',reviewedAt:'2026-10-03T12:00'});
  const reason=planEquipmentBlock(s,s.docs[plan]);assert.match(reason,/计划开始前完成/,'清洗晚于计划开始：页面写明原因');
  assert.throws(()=>cmd(s,plan,'execute'),new RegExp(reason),'页面原因与执行检查相同');
  let t=approve(seed(modules),plan);const window=t.docs[plan].fields;
  t.reservations.push({id:'RS-OTHER',order:'OTHER',equipment:window['设备'],start:window['开始时间'],end:window['结束时间'],status:'已预约'});
  assert.equal(planEquipmentBlock(t,t.docs[plan]),'设备预约时间冲突');assert.throws(()=>cmd(t,plan,'execute'),/设备预约时间冲突/);
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  assert.match(pageSource(),/planEquipmentBlock\(rawState, d\)/,'执行按钮使用同一检查');
});
test('CF-15: a plan whose route needs no equipment can be released from its page and the workbench; equipment limits are inclusive at the planned start',()=>{
  // A 复配加工 plan from an approved compound recipe: no equipment is needed.
  let s=withPublishedMaterial(seed(modules),modules,'生物有机肥料');const project=create(s,modules,'RD',maker);s=project.s;
  s=save(s,modules,project.id,{fields:{研发方式:'自主研发',权属协议:'',产品:'生物有机肥料',项目:'生物有机肥料复配工艺',设备:'混合机 M-01',转移包:'试验转移包 V1'},lines:structuredClone(s.docs['RD-202609-0001'].lines)},maker);
  for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=cmd(s,project.id,action,user);
  const transfer=s.researchTransfers.find(row=>row.project===project.id).id;
  for(const [user,evidence] of [[reviewer,'质量方法已核对'],[executor,'复配资源已核对'],[poster,'费用边界已核对']])s=researchAction(s,'reviewTransfer',{id:transfer,decision:'通过',evidence},user).s;
  const recipe=createRecipeFromTransfer(s,modules,transfer,maker);s=save(recipe.s,modules,recipe.id,{fields:{路线模板:'复配加工',基准产量:100,容差:0.5,回用比例:0,影响结论:'TEST首次复配配方已核对原料、工序、用途与在制影响，本路线不使用设备'},lines:[{id:'L1',item:'葡萄糖',qty:80,unit:'kg',phase:'混合',loss:1}]},maker);
  s=withProductionRouteEvidence(s,modules,recipe.id);for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=cmd(withRecipeCountersign(s,modules,recipe.id),recipe.id,action,user);
  const compound=create(s,modules,'PLAN',maker);s=save(compound.s,modules,compound.id,{fields:{产品:'生物有机肥料',生产路线:'复配加工',路线模板:'复配加工',配方版本:recipe.id,计划数量:100,交期:'2026-10-08'},lines:[{...s.docs[id('PLAN')].lines[0],qty:80}]},maker);s=withProductionRouteEvidence(s,modules,compound.id);
  s=cmd(cmd(s,compound.id,'submit',maker),compound.id,'approve',reviewer);
  assert.equal(planEquipmentBlock(s,s.docs[compound.id]),null,'免设备路线没有设备前置条件');
  const offered=unifiedWorkbenchTasks(s,executor,'all',{period:'2026-09'}).filter(row=>row.id===compound.id);
  assert.deepEqual(offered.map(row=>[row.action,row.view]),[['下达生产计划','E']],'工作台直达执行页');
  assert.equal(cmd(s,compound.id,'execute').docs[compound.id].status,'已完成');
  // A booking conflict or a late cleaning: the workbench does not offer release; the page shows the reason.
  const plan=id('PLAN');let t=approve(seed(modules),plan);const window=t.docs[plan].fields,tank=t.equipment.find(row=>row.id===window['设备']);
  const conflict=structuredClone(t);conflict.reservations.push({id:'RS-OTHER',order:'OTHER',equipment:tank.id,start:window['开始时间'],end:window['结束时间'],status:'已预约'});
  assert.deepEqual(unifiedWorkbenchTasks(conflict,executor,'all',{period:'2026-09',planBlock:d=>planEquipmentBlock(conflict,d)}).filter(row=>row.id===plan).map(row=>row.action),['查看已批准计划']);
  // Bounds: a booking that ends exactly at the planned start, and a cleaning finished and released exactly at it, still allow release.
  const adjacent=structuredClone(t);adjacent.reservations.push({id:'RS-BEFORE',order:'OTHER',equipment:tank.id,start:'2026-09-01T00:00',end:window['开始时间'],status:'已预约'});
  assert.equal(planEquipmentBlock(adjacent,adjacent.docs[plan]),null,'首尾相接的预约不冲突');
  const overlap=structuredClone(t);overlap.reservations.push({id:'RS-OVER',order:'OTHER',equipment:tank.id,start:'2026-09-01T00:00',end:window['开始时间'].slice(0,14)+'01',status:'已预约'});
  assert.equal(planEquipmentBlock(overlap,overlap.docs[plan]),'设备预约时间冲突','跨过计划开始一分钟即冲突');
  const exact=structuredClone(t),cleaned=exact.equipment.find(row=>row.id===tank.id);
  cleaned.clean=true;cleaned.lastClean={document:'EQ-EXACT',actualStart:'2026-09-01T00:00',actualEnd:window['开始时间'],reviewedAt:window['开始时间'],useRevision:cleaned.useRevision||0,reviewer:reviewer.id};
  assert.equal(planEquipmentBlock(exact,exact.docs[plan]),null,'清洗完成与复核恰在计划开始时仍可下达');
  const late=structuredClone(exact);late.equipment.find(row=>row.id===tank.id).lastClean.reviewedAt=window['开始时间'].slice(0,14)+'01';
  assert.match(planEquipmentBlock(late,late.docs[plan]),/计划开始前完成/);
  assert.deepEqual(unifiedWorkbenchTasks(late,executor,'all',{period:'2026-09'}).filter(row=>row.id===plan).map(row=>row.action),['查看已批准计划'],'已清洗但晚于计划开始：不提供下达');
  // The plan detail page uses the execute page's reason; the preparation panel only appears when cleaning is what is missing.
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const main=pageTree();
  assert.ok(hasCode(main,`<Button type="primary" disabled={!!executeBlock()}
    onClick={() => go(c, "E", d.id)}>{$$}</Button>`),
    '详情页入口与执行页同一判定');
  assert.ok(hasCode(main,inFunction(`const blocked=equipment&&planEquipmentBlock(rawState,d);
    if(!equipment||!blocked||(d.cleaningContractVersion!==1&&equipmentReady(equipment)))return null;`)),
    '设备准备面板按路线和清洗契约判断');
  assert.ok(hasCode(main,jsxAttributes('planBlock={plan=>planEquipmentBlock(rawState,plan)}')),'工作台使用完整状态判断设备');
});

test('CF-16: a foreign-currency price list exposes, validates and freezes its exchange rate',()=>{
  const prc=id('PRC');let s=seed(modules);
  assert.ok(modules.find(module=>module.code==='PRC').fields.includes('汇率'),'价格单页面必须提供提交校验所需的汇率');
  assert.throws(()=>cmd(edit(s,prc,{币种:'USD',汇率:0}),prc,'submit',maker),/有效的本位币汇率/);
  // The valid currency branch now also needs the signed contract/tax basis required by GAP03.
  const ctr=id('CTR');s=save(s,modules,ctr,{fields:{合同方向:'销售',客商:s.docs[prc].fields['适用客户'],币种:'USD',汇率:7.2,签署证据:'TEST CF16双方签署美元销售合同'},lines:s.docs[ctr].lines.map(line=>({...line,tax:13}))},maker);
  s=cmd(s,ctr,'submit',maker);while(s.docs[ctr].status==='待审核')s=cmd(s,ctr,'approve',users.find(user=>user.id===s.docs[ctr].approvalPlan?.steps?.[s.docs[ctr].approvalPlan.index])||reviewer);s=cmd(s,ctr,'execute',executor);
  s=edit(s,prc,{合同版本:ctr,币种:'USD',汇率:7.2,价税口径:'不含税',适用税率:13,税率来源:'TEST批准价格单13%增值税口径'});s=withCommercialConfigurationPreview(s,modules,prc,maker);s=cmd(s,prc,'submit',maker);
  assert.equal(s.docs[prc].snapshot.fields['汇率'],7.2,'送审快照冻结汇率');
  assert.equal(s.docs[prc].status,'待审核');
  assert.throws(()=>cmd(edit(seed(modules),prc,{币种:'CNY',汇率:7.2}),prc,'submit',maker),/CNY 的汇率必须为 1/);
});
