import React from 'react';
import {Alert, Button, Descriptions, Form, Input, InputNumber, Select, Space, Typography} from 'antd';
import {Status} from '../../design-system/theme.jsx';
import VariancePanel from './VariancePanel.jsx';
import {CLOSE_SNAPSHOT_NOTE, WIP_TRIAL_NOTE, CREDIT_GUARANTEE_NOTE} from './domain/finance-fields.mjs';
import {allocationEstimateAction, allocationEstimates, payableConsumption} from './domain/cost-allocation.mjs';
const {Title, Text} = Typography;
const yuan = n => (Number(n || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
// G-GAP-60: what the finance documents' system-written fields come from (F-VAR-N01/N03/N05, F-WIP-N01/N02,
// F-CLOSE-N07, F-CREDIT-N02), shown on their draft, review, detail and execution pages.
// WP-FIX CST-02 / CST-12: the allocation's tail record and the settlement of its approved estimate (暂估转实际 / 暂估冲回).
function AllocationEstimatePanel({state, document: d, user, transact}) {
  const [form] = Form.useForm(),
    estimate = allocationEstimates(state, d.org).find(e => e.source === d.id),
    tail = d.allocationTail;
  const canAct = ['经办员', '执行员'].includes(user?.role) && estimate && estimate.open > 0 && d.status === '已完成';
  const payables = (state.payables || [])
    .filter(p => p.org === d.org)
    .map(p => ({
      value: p.id,
      label: `${p.id} · ${p.supplier || ''} · ${yuan(p.amount)} 元（已承接 ${yuan(payableConsumption(state, p.id).amount)}）`
    }));
  const act = async action => {
    const values = await form.validateFields(
      action === 'settle' ? ['payable', 'amount', 'date', 'reason'] : ['date', 'reason']
    );
    transact(
      s =>
        allocationEstimateAction(s, action, {estimate: estimate.id, requestId: crypto.randomUUID(), ...values}, user),
      action === 'settle' ? '暂估转实际' : '暂估冲回'
    );
  };
  if (!tail && !estimate) return null;
  return (
    <section className="surface">
      {tail && (
        <>
          <Title level={5}>分配尾差</Title>
          <Descriptions
            size="small"
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {key: 'a', label: '尾差金额', children: yuan(tail.amount) + ' 元'},
              {key: 'o', label: '承接对象', children: tail.order || '按累计舍入分摊（见各行）'},
              {key: 'm', label: '舍入方法', children: tail.method}
            ]}
          />
        </>
      )}
      {estimate && (
        <>
          <Title level={5}>
            制造费用暂估 {estimate.id} <Status value={estimate.status || '待处理'} />
          </Title>
          <Descriptions
            size="small"
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {key: 'amt', label: '暂估金额', children: yuan(estimate.amount) + ' 元'},
              {key: 'open', label: '未转实际余额', children: yuan(estimate.open) + ' 元'},
              ...(estimate.settlements || []).map(r => ({
                key: r.id,
                label: r.type + ' ' + r.id,
                children: `${r.date} · ${r.payable ? r.payable + ' 实际 ' + yuan(r.actual) + ' 元 · ' : ''}差额 ${yuan(r.difference)} 元 · ${r.reason}`
              }))
            ]}
          />
          {canAct && (
            <Form form={form} layout="vertical">
              <Form.Item name="payable" label="实际供应商应付（转实际时必填）">
                <Select options={payables} showSearch />
              </Form.Item>
              <Form.Item name="amount" label="实际费用金额（元，转实际时必填）">
                <InputNumber className="full-control" min={0} precision={2} />
              </Form.Item>
              <Form.Item name="date" label="处理日期" rules={[{required: true, message: '请填写处理日期'}]}>
                <Input placeholder="YYYY-MM-DD" />
              </Form.Item>
              <Form.Item name="reason" label="处理依据" rules={[{required: true, message: '请填写处理依据'}]}>
                <Input />
              </Form.Item>
              <Space>
                <Button type="primary" onClick={() => act('settle')}>
                  转实际
                </Button>
                <Button onClick={() => act('reverse')}>冲回</Button>
              </Space>
            </Form>
          )}
        </>
      )}
    </section>
  );
}
export default function FinanceDocumentPanel({state, document: d, user, view, dirty, transact, modules}) {
  if (!d) return null;
  if (d.code === 'ALLOC') return <AllocationEstimatePanel state={state} document={d} user={user} transact={transact} />;
  if (d.code === 'VAR')
    return (
      <VariancePanel
        key={d.id + ':' + d.version}
        state={state}
        document={d}
        user={user}
        view={view}
        dirty={dirty}
        transact={transact}
        modules={modules}
      />
    );
  if (d.code === 'WIP') {
    const run = (state.costRuns || []).find(r => r.id === d.costReview?.run),
      r = run?.result;
    return (
      <section className="surface">
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title="成本计算明细来自送审试算"
          description={WIP_TRIAL_NOTE}
        />
        {r && (
          <>
            <Title level={5}>
              送审试算 {run.id} 第{run.version}版 <Status value={run.status} />
            </Title>
            <Descriptions
              size="small"
              column={{xs: 1, sm: 2, lg: 4}}
              items={[
                {key: 'm', label: '实投材料成本', children: yuan(r.material)},
                {key: 'e', label: '加工费用', children: yuan(r.expense)},
                {key: 'l', label: '线边余料（不摊入完工）', children: yuan(r.lineValue)},
                {key: 'f', label: '完工成本', children: yuan(r.finished)},
                {key: 'w', label: '工序在制成本', children: yuan(r.inProcess)},
                {key: 'c', label: '完工量 kg', children: r.completed},
                {key: 'q', label: '在制量 kg', children: r.wip},
                {
                  key: 'p',
                  label: '材料 / 加工完工程度',
                  children: r.materialCompletion + ' / ' + r.processingCompletion
                }
              ]}
            />
          </>
        )}
        {!r && view !== 'C' && <Text type="secondary">本单尚未携带送审试算结果。</Text>}
      </section>
    );
  }
  if (d.code === 'CLOSE')
    return (
      <section className="surface">
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title="成本版本与检查明细由系统生成"
          description={CLOSE_SNAPSHOT_NOTE}
        />
        {(d.closeCostVersions || []).length > 0 && (
          <Descriptions
            size="small"
            column={{xs: 1, sm: 2, lg: 3}}
            items={d.closeCostVersions.map(v => ({
              key: v.order,
              label: v.order,
              children: v.run ? v.run + ' 第' + v.version + '版' : '尚未确认成本'
            }))}
          />
        )}
      </section>
    );
  if (d.code === 'CREDIT') {
    const approved = d.snapshot?.fields || {},
      changed = ['到账金额', '分配金额'].filter(
        k => d.snapshot && String(approved[k] ?? '') !== String(d.fields[k] ?? '')
      );
    return (
      <section className="surface">
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title="保障方式按销售订单结算方式"
          description={CREDIT_GUARANTEE_NOTE}
        />
        {changed.length > 0 && (
          <Alert
            className="inline-error"
            type="warning"
            showIcon
            title="执行登记值与送审值不同（执行期可否调整待企业确认）"
            description={changed.map(k => k + '：送审 ' + approved[k] + '，当前 ' + d.fields[k]).join('；')}
          />
        )}
      </section>
    );
  }
  return null;
}
