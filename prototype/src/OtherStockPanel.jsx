import {approverBlock, sameActor} from './ui/access.mjs';

import React from 'react';
import {Space, Button, Alert, Form, Select, InputNumber, Typography} from 'antd';
import {otherStockAction} from './domain/other-stock.mjs';
import {ruleAt} from './domain/configuration.mjs';
import modules from './modules.json';
const {Text} = Typography;
function Sources({form, state}) {
  const purpose = Form.useWatch('purpose', form),
    source = Form.useWatch('source', form),
    trial = Form.useWatch('trial', form),
    origin = purpose === '未用余料退库',
    code = purpose === '设备维护领用' ? 'EQ' : 'RD';
  const run = (state.researchTrials || []).find(r => r.id === trial),
    plan = (state.researchPlans || []).find(r => r.id === run?.plan);
  return (
    <>
      {origin ? (
        <Form.Item name="origin" label="原其他领用记录" rules={[{required: true}]}>
          <Select
            showSearch
            optionFilterProp="label"
            options={(state.otherStock || [])
              .filter(r => r.status === '已执行' && r.purpose !== '未用余料退库' && r.qty > (r.returned || 0))
              .map(r => ({
                value: r.id,
                label: r.id + ' · ' + r.item + ' · 未退 ' + (r.qty - (r.returned || 0)) + ' kg'
              }))}
            onChange={id => {
              const r = state.otherStock.find(r => r.id === id);
              form.setFieldsValue({
                batch: r.batch,
                source: r.source,
                trial: r.trial,
                trialLine: r.trialLine,
                qty: r.qty - (r.returned || 0)
              });
            }}
          />
        </Form.Item>
      ) : (
        <Form.Item name="source" label={code === 'RD' ? '研发项目' : '已批准执行的设备作业'} rules={[{required: true}]}>
          <Select
            showSearch
            optionFilterProp="label"
            options={Object.values(state.docs)
              .filter(
                d =>
                  d.code === code &&
                  (code === 'RD'
                    ? ['已批准', '已完成'].includes(d.status) &&
                      (state.researchTrials || []).some(r => r.project === d.id)
                    : d.status === '已完成')
              )
              .map(d => ({value: d.id, label: d.id + ' · ' + (d.fields.项目 || d.fields.设备)}))}
            onChange={() => form.setFieldsValue({trial: undefined, trialLine: undefined})}
          />
        </Form.Item>
      )}
      {!origin && purpose === '研发样品领用' && (
        <>
          <Form.Item name="trial" label="已批准方案的试验记录" rules={[{required: true}]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={(state.researchTrials || [])
                .filter(
                  r =>
                    r.project === source &&
                    ['待执行', '已完成'].includes(r.status) &&
                    state.researchPlans?.find(p => p.id === r.plan)?.status === '已批准'
                )
                .map(r => ({value: r.id, label: r.id + ' · ' + r.plan + ' · ' + r.status}))}
              onChange={() => form.setFieldsValue({trialLine: undefined})}
            />
          </Form.Item>
          <Form.Item name="trialLine" label="试验项目行" rules={[{required: true}]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={(plan?.snapshot.lines || []).map(r => ({value: r.id, label: r.id + ' · ' + r.name}))}
            />
          </Form.Item>
        </>
      )}
      <Form.Item name="batch" label="来源库存批次" rules={[{required: true}]}>
        <Select
          disabled={origin}
          showSearch
          optionFilterProp="label"
          options={state.batches
            .filter(b => !b.transit)
            .map(b => ({value: b.id, label: b.id + ' · ' + b.item + ' · ' + b.location + ' · ' + b.qty + ' kg'}))}
        />
      </Form.Item>
      <Form.Item name="qty" label="本次基本数量 kg" rules={[{required: true}]}>
        <InputNumber className="full-control" min={0.000001} precision={6} />
      </Form.Item>
    </>
  );
}
export default function OtherStockPanel({state, user, transact, setTask, onSource, Grid}) {
  const request = () =>
    setTask({
      title: '申请其他收发',
      values: {purpose: '研发样品领用', date: '2026-09-30', qty: 1},
      fields: [
        {
          key: 'purpose',
          label: '收发用途',
          options: (ruleAt(state, 'dictionary', 'other-stock')?.content.values || []).map(value => ({
            value,
            label: value
          }))
        },
        {key: 'date', label: '业务日期', type: 'date'},
        {key: 'reason', label: '收发依据', type: 'text'}
      ],
      content: form => <Sources form={form} state={state} />,
      apply: (s, v) => otherStockAction(s, 'request', v, user, modules)
    });
  return (
    <>
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="研发样品承接已批准的试验记录与项目行；未用退库承接原领用并重新待检。"
        description="实际转出价值记入管理费用并标记研发项目辅助核算；研发费用会计科目仍按企业政策确认。采购、销售和生产收发使用各自来源。"
      />
      <Space wrap className="section-actions">
        <Button onClick={request}>申请其他收发</Button>
      </Space>
      <Grid
        rows={state.otherStock || []}
        columns={[
          ['id', '收发编号'],
          ['purpose', '用途'],
          ['source', '业务来源', 'source'],
          ['plan', '方案版本'],
          ['trial', '试验记录'],
          ['trialLine', '试验行'],
          ['batch', '原批次'],
          ['item', '物料'],
          ['qty', '基本量 kg', 'number'],
          ['returned', '已退 kg', 'number'],
          ['cost', '价值', 'money'],
          ['date', '日期'],
          ['status', '办理状态', 'status'],
          ['reason', '依据']
        ]}
        onSource={onSource}
        actions={r => (
          <>
            {r.status === '待审核' && user.role === '审核员' && (
              <>
                <Button
                  type="link"
                  onClick={() => transact(s => otherStockAction(s, 'approve', {id: r.id}, user, modules), 'approve')}
                >
                  批准收发
                </Button>
                <Button
                  type="link"
                  onClick={() =>
                    setTask({
                      title: '驳回其他收发',
                      fields: [{key: 'reason', label: '驳回依据', type: 'text'}],
                      apply: (s, v) => otherStockAction(s, 'reject', {id: r.id, ...v}, user, modules)
                    })
                  }
                >
                  驳回
                </Button>
              </>
            )}
            {r.status === '已批准' &&
              user.role === '执行员' &&
              (approverBlock(r.reviewer, user) ? (
                <Text type="secondary">{approverBlock(r.reviewer, user)}</Text>
              ) : (
                <Button
                  type="link"
                  onClick={() => transact(s => otherStockAction(s, 'execute', {id: r.id}, user, modules), 'execute')}
                >
                  执行收发
                </Button>
              ))}
            {['待审核', '已批准'].includes(r.status) && sameActor(r.maker, user.id) && (
              <Button
                type="link"
                onClick={() =>
                  setTask({
                    title: '撤回其他收发',
                    fields: [{key: 'reason', label: '撤回依据', type: 'text'}],
                    apply: (s, v) => otherStockAction(s, 'cancel', {id: r.id, ...v}, user, modules)
                  })
                }
              >
                撤回
              </Button>
            )}
            {r.inspection && (
              <Button type="link" onClick={() => onSource(r.inspection)}>
                退库批次检验
              </Button>
            )}
            {r.status === '已执行' && <Text type="secondary">已进入收发存与凭证</Text>}
          </>
        )}
      />
    </>
  );
}
