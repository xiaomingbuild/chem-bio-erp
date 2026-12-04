import test from 'node:test';
import assert from 'node:assert/strict';
import {validate,fieldPrecision} from '../src/erp-store.mjs';
import {DomainValidationError,requireThat,validationIssuesOf} from '../src/domain/core.mjs';

test('shared form validation returns all header and line issues with stable locations',()=>{
  const module={code:'TEST',kind:'material',fields:['供应商','用途'],executionFields:[]};
  const document={code:'TEST',fields:{供应商:'',用途:''},lines:[{id:'L1',item:'',qty:'',price:-1,due:''}]};
  let error;
  try{validate(document,module);}catch(caught){error=caught;}
  assert.ok(error instanceof DomainValidationError);
  assert.equal(error.code,'FORM_VALIDATION');
  assert.deepEqual(error.issues.map(issue=>[issue.scope,issue.field,issue.line]),[
    ['header','供应商',undefined],['header','用途',undefined],['line','item',0],['line','qty',0],['line','price',0]
  ]);
  assert.match(error.message,/5 处表单错误/);
});

test('legacy domain messages still normalize to a field or line location',()=>{
  let headerError;try{requireThat(false,'请填写有效的本位币汇率');}catch(error){headerError=error;}
  assert.deepEqual(validationIssuesOf(headerError,{headerFields:['币种','汇率']}),[
    {scope:'header',field:'汇率',code:'DOMAIN_VALIDATION',message:'请填写有效的本位币汇率'}
  ]);
  const lineError=new DomainValidationError('第2行：复磅实重须为数字');
  assert.deepEqual(validationIssuesOf(lineError,{lineFields:[['weight','复磅实重','number']]}),[
    {scope:'line',line:1,field:'weight',label:'复磅实重',code:'DOMAIN_VALIDATION',message:'第2行：复磅实重须为数字'}
  ]);
});

test('field precision follows business semantics instead of one three-decimal fallback',()=>{
  assert.equal(fieldPrecision('实盘数量'),6);
  assert.equal(fieldPrecision('复磅实重'),6);
  assert.equal(fieldPrecision('损耗率 %'),6);
  assert.equal(fieldPrecision('发票金额',{type:'money'}),2);
  assert.equal(fieldPrecision('采购单价',{type:'money'}),6);
  assert.equal(fieldPrecision('汇率'),8);
  assert.equal(fieldPrecision('报告版本'),0);
});
