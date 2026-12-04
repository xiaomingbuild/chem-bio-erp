import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {auditAll,auditCss,auditScript,unresolvedTokenReferences,unresolvedCssVariables,repoRoot} from './helpers/css-token-audit.mjs';
import {generateTokenFiles} from '../../scripts/generate-tokens.mjs';
import {loadComponent,renderComponent} from './helpers/render-jsx.mjs';

// WP-FIX F9 (F10 merged, user request 2026-10-17): every visual value on the pages comes from design-system/tokens.json.
const read=relative=>fs.readFileSync(path.join(repoRoot,relative),'utf8');
const tokens=JSON.parse(read('design-system/tokens.json'));

test('F10 (WP-FIX F9): the stylesheet source, all JSX and the design-system theme contain no hand-written visual values',()=>{
  const findings=auditAll();
  assert.deepEqual(findings,[],'以下位置手写了视觉数值，须改用 design-system/tokens.json 的 token：\n'+findings.map(f=>`${f.file}:${f.line} ${f.reason}: ${f.value}`).join('\n'));
});

test('F10 (WP-FIX F9): every tokens.<group>.<key> a page uses exists, so no component silently receives undefined',()=>{
  assert.deepEqual(unresolvedTokenReferences(),[]);
  assert.deepEqual(unresolvedCssVariables(),[]);
});

test('F10 (WP-FIX F9): tokens.css and style.css are exactly what npm run tokens generates from tokens.json and style.source.css',()=>{
  const generated=generateTokenFiles();
  assert.equal(read('design-system/tokens.css'),generated.tokensCss,'design-system/tokens.css 未重新生成（npm run tokens）');
  assert.equal(read('prototype/src/style.css'),generated.styleCss,'prototype/src/style.css 不得手改，须由 style.source.css 生成（npm run tokens）');
  assert.equal(read('flows/tokens.css'),generated.tokensCss,'flows/tokens.css 未重新生成（npm run tokens）');
});

// The guard itself is checked against known hand-written values, so it cannot rot into a test that finds nothing.
test('F10 (WP-FIX F9): the token audit flags hand-written values and accepts token references',()=>{
  for(const [declaration,reason] of [['color:#fff','colour literal'],['background:rgba(0,0,0,.1)','colour literal'],['color:white','colour literal'],['margin:4px','length literal'],['max-width:42rem','length literal'],['font-weight:500','font-weight literal'],['line-height:1.3','line-height literal'],['z-index:3','z-index literal'],['box-shadow:0 0 0 var(--cb-color-border)','shadow literal'],['transition:opacity 200ms','duration literal']])
    assert.ok(auditCss(`.a{${declaration}}`,'t.css').some(f=>f.reason===reason),`未发现手写值 ${declaration}`);
  assert.deepEqual(auditCss('.b{color:var(--cb-color-text);margin:0;width:100%;height:100vh;flex:1;grid-column:1/-1;padding:var(--cb-space-8) 0;line-height:var(--cb-line-height-tight);box-shadow:var(--cb-shadow-action);transition:none}','t.css'),[]);
  for(const source of ['<Space size={16}/>','<Table scroll={{x:900}}/>',"columns={[{title:'a',width:120}]}",'<Modal width={720}/>',"<div style={{margin:'12px 0'}}/>","<div style={{color:'#333'}}/>",'<text fontSize="13"/>','<rect rx="3"/>','const width=640,left=70;'])
    assert.ok(auditScript(source,'t.jsx').length>0,`未发现手写值 ${source}`);
  assert.deepEqual(auditScript(`<Space size={tokens.token.padding}><Table scroll={{x:'max-content'}} columns={[{width:tokens.columns.item}]}/><Col span={12}/><Input.TextArea rows={3}/><InputNumber min={0} precision={2}/><Title level={5}/><div style={{width:'100%',margin:0}}/></Space>`,'t.jsx'),[]);
});

test('F10 / GOV-07 (WP-FIX F9): the dashboard chart renders its text, marks and spacing from tokens and never plots a missing record as zero',()=>{
  const {SignedBarChart,MetricBars}=loadComponent('DashboardChart.jsx');
  const {html,errors}=renderComponent(SignedBarChart,{unit:'CNY',onOpen:()=>{},points:[{key:'a',label:'9月',value:1200,rows:[1]},{key:'b',label:'10月',value:null},{key:'c',label:'11月',value:-300,rows:[1]}]});
  assert.deepEqual(errors,[]);
  const chart=tokens.chart;
  assert.ok(chart,'tokens.json 须有 chart 组');
  assert.match(html,new RegExp(`viewBox="0 0 ${chart.width} ${chart.height}"`));
  assert.ok(html.includes(`font-size="${chart.labelSize}"`)&&html.includes(`font-size="${chart.noteSize}"`),'图表文字大小取自 tokens.chart');
  assert.equal((html.match(/<rect[^>]*fill="(#[0-9a-f]+)"/gi)||[]).filter(r=>!/transparent/.test(r)).length,2,'只画有记录的两根柱，缺失记录不画成零');
  assert.match(html,/无记录/);assert.match(html,new RegExp(tokens.token.colorError),'负值使用错误色 token');
  const bars=renderComponent(MetricBars,{unit:'%',onOpen:()=>{},metrics:[{key:'x',title:'收率',value:80},{key:'y',title:'损耗',value:null,emptyLabel:'待企业确认'}]});
  assert.deepEqual(bars.errors,[]);assert.match(bars.html,/width:100%/);assert.match(bars.html,/width:0%/);assert.match(bars.html,/待企业确认/);
});
