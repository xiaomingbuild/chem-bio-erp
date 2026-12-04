import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {assignmentUser,organizationAction,organizationContext,sameLegalEntity,secondaryOrganization} from '../src/domain/organization.mjs';
import {recordAllowed,requireAccess,visibleState} from '../src/domain/authorization.mjs';
import {dispatchTransfer} from '../src/domain/transfers.mjs';
import {makeBackup,restoreBackup} from '../src/domain/recovery.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,,, ,admin]=users;
function withB(state){
 state.batches.push({...structuredClone(state.batches[0]),id:'B-BATCH',org:secondaryOrganization,location:'二工厂原料库 A-01'});
 state.docs['B-DOC']={...structuredClone(Object.values(state.docs)[0]),id:'B-DOC',org:secondaryOrganization,source:null,fields:{},lines:[],events:[]};
 state.funds.push({id:'B-FUND',org:secondaryOrganization,date:'2026-09-25',amount:10000});
 state.vouchers.push({id:'B-VOUCH',org:secondaryOrganization,period:'2026-09',date:'2026-09-25',status:'待审核',lines:[]});
 state.configuration.push({...structuredClone(state.configuration[0]),id:'B-CFG',org:secondaryOrganization,key:'B-ORG'});return state;
}

test('K5 hierarchy contains two legal entities with book, factory, warehouse, department and cost center levels',()=>{
 const s=seed(modules),types=id=>{const rows=[],walk=key=>{const row=s.organizationUnits.find(item=>item.id===key);if(row){rows.push(row.type);if(row.parent)walk(row.parent);}};walk(id);return rows;};
 assert.equal(s.organizationUnits.filter(row=>row.type==='法人').length,2);assert.deepEqual(types('WH-A-RM'),['仓库','工厂','账簿','法人']);assert.deepEqual(types('COST-B-SUPPLY'),['成本中心','部门','工厂','账簿','法人']);assert.deepEqual(organizationContext(s,s.organization),{legalEntity:'LEGAL-A',book:'BOOK-A',factory:'FACTORY-A',org:s.organization});
});

test('K5 A and B assignments isolate inventory, documents, funds, vouchers and configuration',()=>{
 let s=withB(seed(modules));s=organizationAction(s,'assign',{account:'u1',template:'ROLE-MAKER',legalEntity:'LEGAL-B',book:'BOOK-B',factory:'FACTORY-B',warehouses:['WH-B-RM'],effective:'2026-01-01',evidence:'法人 B 经办授权'},admin);const bAssignment=s.organizationAssignments.at(-1);
 const aUser={...maker,assignmentId:'ASSIGN-u1'},bUser={...maker,assignmentId:bAssignment.id};const a=visibleState(s,aUser),b=visibleState(s,bUser);
 assert.equal(a.batches.some(row=>row.id==='B-BATCH'),false);assert.equal(a.docs['B-DOC'],undefined);assert.equal(a.funds.some(row=>row.id==='B-FUND'),false);assert.equal(a.vouchers.some(row=>row.id==='B-VOUCH'),false);assert.equal(a.configuration.some(row=>row.id==='B-CFG'),false);
 assert.equal(b.batches.some(row=>row.id==='B-BATCH'),true);assert.equal(b.batches.some(row=>row.org===s.organization),false);assert.throws(()=>requireAccess(s,aUser,'read',s.batches.find(row=>row.id==='B-BATCH'),'STK'),/组织或仓库范围/);assert.equal(recordAllowed(s,assignmentUser(s,bUser),s.batches.find(row=>row.id==='B-BATCH')),true);
});

test('K5 real session auto-selects one assignment and requires an explicit choice for multiple assignments',()=>{
 let s=withB(seed(modules));const resolved=assignmentUser(s,maker);assert.equal(resolved.assignmentId,'ASSIGN-u1');assert.equal(visibleState(s,maker).batches.some(row=>row.id==='B-BATCH'),false);assert.throws(()=>requireAccess(s,maker,'read',s.batches.find(row=>row.id==='B-BATCH'),'STK'),/组织或仓库范围/);
 s=organizationAction(s,'assign',{account:'u1',template:'ROLE-MAKER',legalEntity:'LEGAL-B',book:'BOOK-B',factory:'FACTORY-B',warehouses:['WH-B-RM'],effective:'2026-01-01',evidence:'法人 B 经办授权'},admin);const ambiguous=assignmentUser(s,maker);assert.equal(ambiguous.assignmentRequired,true);assert.equal(ambiguous.expired,true);assert.equal(visibleState(s,maker).batches.length,0);
});

test('K5 system administrator retains global configuration visibility without business duties',()=>{
 const s=withB(seed(modules)),resolved=assignmentUser(s,admin),view=visibleState(s,admin);assert.equal(resolved.scope,undefined);assert.deepEqual(resolved.operations,['read','export','config']);assert.equal(view.configuration.some(row=>row.id==='B-CFG'),true);
});

test('K5 administrator cannot self-assign a business duty and assignment expiry removes access',()=>{
 let s=seed(modules);assert.throws(()=>organizationAction(s,'assign',{account:'u5',template:'ROLE-REVIEWER',legalEntity:'LEGAL-A',book:'BOOK-A',factory:'FACTORY-A',warehouses:[],effective:'2026-01-01',evidence:'违规授权'},admin),/系统管理员不能取得业务/);
 s=organizationAction(s,'assign',{account:'u1',template:'ROLE-MAKER',legalEntity:'LEGAL-A',book:'BOOK-A',factory:'FACTORY-A',warehouses:['WH-A-RM'],effective:'2026-01-01',ended:'2026-09-01',evidence:'短期授权'},admin);assert.equal(assignmentUser(s,{...maker,assignmentId:s.organizationAssignments.at(-1).id}).expired,true);
});

test('K5 ordinary transfer rejects an actual destination organization in another legal entity',()=>{
 const s=seed(modules),document=structuredClone(s.docs['MOV-202609-0001']);document.fields['跨法人']='否';document.fields['调入组织']=secondaryOrganization;assert.equal(sameLegalEntity(s,s.organization,secondaryOrganization),false);assert.throws(()=>dispatchTransfer(s,document,users[2]),/跨法人移动须通过内部交易/);
});

test('K5 organization model and assignments survive backup and restore',async()=>{
 let s=seed(modules);s=organizationAction(s,'assign',{account:'u1',template:'ROLE-MAKER',legalEntity:'LEGAL-B',book:'BOOK-B',factory:'FACTORY-B',warehouses:['WH-B-RM'],effective:'2026-10-01',evidence:'法人 B 项目授权'},admin);const pack=await makeBackup(s,admin),changed=structuredClone(s);changed.organizationUnits=[];changed.roleTemplates=[];changed.organizationAssignments=[];changed.revision++;
 const restored=await restoreBackup(changed,pack,admin,{reason:'验证组织岗位完整恢复',expectedRevision:changed.revision});assert.deepEqual(restored.organizationUnits,s.organizationUnits);assert.deepEqual(restored.roleTemplates,s.roleTemplates);assert.deepEqual(restored.organizationAssignments,s.organizationAssignments);
});
