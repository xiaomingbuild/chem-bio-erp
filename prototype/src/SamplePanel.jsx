import {approverBlock, canAccess, moduleAllowed, operationAllowed, sameActor} from './ui/access.mjs';
import React, {useState} from 'react';
import {Alert, Button, Descriptions, Empty, Space, Table, Typography} from 'antd';
import {Status} from '../../design-system/theme.jsx';
import {PanelTaskDialog} from './PanelTaskDialog.jsx';

import {batchExposure, retainedSampleFor, sampleAction} from './domain/sample.mjs';
import modules from './modules.json';
const {Title, Text} = Typography;
const requestId = prefix => prefix + '-' + crypto.randomUUID();
const table = {
  size: 'small',
  scroll: {x: 'max-content'},
  pagination: false,
  rowKey: 'id',
  locale: {emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚无调取或销毁申请" />}
};
// F-SAMPLE-N02/N03/N04/N06 on the retained-sample registration: ledger, requests, approval, execution and the
// re-grade impact hand-over. Re-test counts and arbitration follow the contract; nothing here caps or defaults them.
export default function SamplePanel({state, user, document: d, transact, navigate}) {
  const [task, setTask] = useState(null);
  const sample = retainedSampleFor(state, d.id),
    today = state.accessDate || '2026-09-30';
  if (!sample)
    return d.status === '已完成' ? null : (
      <section className="surface">
        <Title level={5}>留样台账</Title>
        <Alert
          type="info"
          showIcon
          title="登记留样执行后建立留样台账"
          description="台账记录余额、已批准预留、到期日与法定留存义务；复检、仲裁调取与到期销毁从台账申请、由质量负责人批准、执行员办理。"
        />
      </section>
    );
  const batch = state.batches.find(b => b.id === sample.batch),
    requests = (state.sampleRequests || []).filter(r => r.sample === sample.id && r.org === sample.org);
  const can = (role, operation) =>
    canAccess(user, [
      ['roles', () => [role]],
      ['operations', () => operation],
      ['modules', () => 'SAMPLE']
    ]);
  const open = (code, id) => (moduleAllowed(user, code) ? navigate(code, 'D', id) : null);
  const inspections = [
    ...new Set([batch?.inspection, ...(batch?.reportHistory || []).map(h => h.inspection)].filter(Boolean))
  ];
  const ask = (type, id = requestId('SAMPLEREQ')) =>
    setTask({
      title: '申请' + type + ' · ' + sample.id,
      operation: 'request',
      description:
        type === '到期销毁'
          ? '到期且无法定留存义务、无未关闭复检或有效召回时，方可一次销毁全部余额。'
          : '异议须关联批次当前有效检验报告；申请不改变批次质量结论和报告版本。复检次数与仲裁程序依合同，系统只记录轮次和合同引用。',
      facts: [
        ['批次', sample.batch],
        ['当前检验单 / 报告版本', (batch?.inspection || '—') + ' / V' + (batch?.reportVersion ?? '—')],
        ['留样余额 / 已批准预留', sample.balance + ' / ' + sample.reserved + ' kg'],
        ['到期日', sample.expiry],
        [
          '法定留存',
          sample.legalRetention ? sample.legalRetention.until + '（' + sample.legalRetention.basis + '）' : '未登记'
        ]
      ],
      values: {
        qty: type === '到期销毁' ? sample.balance : undefined,
        originalInspection: batch?.inspection,
        date: today
      },
      fields: [
        {key: 'qty', label: type === '到期销毁' ? '销毁数量 kg（须为全部余额）' : '调取数量 kg', type: 'number'},
        ...(type === '到期销毁'
          ? [{key: 'reason', label: '销毁依据', type: 'text'}]
          : [
              {key: 'originalInspection', label: '异议对应的原检验单', options: inspections},
              {key: 'objection', label: '异议来源与理由（客户投诉、内部复核等）', type: 'text'},
              {key: 'contractRef', label: '合同或仲裁约定引用', required: type === '仲裁调取'}
            ]),
        {key: 'date', label: '申请日期', type: 'date'}
      ],
      apply: (s, v) =>
        sampleAction(
          s,
          'request',
          {...v, type, sample: sample.id, org: sample.org, version: sample.version, requestId: id},
          user,
          modules
        )
    });
  const act = (r, action, title, fields, extra = {}, id = requestId('SAMPLE-' + action.toUpperCase())) =>
    setTask({
      title: title + ' · ' + r.id,
      operation: action,
      facts: [
        ['申请类型', r.type],
        ['数量', r.qty + ' kg'],
        ['原检验单 / 版本', (r.originalInspection || '—') + ' / V' + (r.snapshot?.batchReportVersion ?? '—')],
        ['异议或依据', r.objection || r.reason || '—'],
        ['申请人', r.maker]
      ],
      values: {date: today},
      ...extra,
      fields: [...fields, {key: 'date', label: '办理日期', type: 'date'}],
      apply: (s, v) => sampleAction(s, action, {...v, id: r.id, version: r.version, requestId: id}, user, modules)
    });
  const confirm = r => {
    const exposure = batchExposure(state, r.batch),
      failed = r.result?.quality === '不合格',
      expected = failed && exposure.used ? '交追溯召回' : '归档';
    const refs = Object.values(state.docs).filter(
      x => ['MRB', 'LOSS'].includes(x.code) && x.fields?.['批次'] === r.batch && x.status !== '已取消'
    );
    act(
      r,
      'confirmImpact',
      '确认改判影响',
      [
        {key: 'decision', label: '处理决定', options: ['交追溯召回', '归档']},
        {key: 'reason', label: '改判影响评估依据', type: 'text'},
        {key: 'valueNote', label: '价值净差处理说明（不生成凭证）', type: 'text'},
        {
          key: 'valueRefs',
          label: '引用已有质量处置或损失单据（可空）',
          options: refs.map(x => ({value: x.id, label: x.id + ' · ' + x.status})),
          multiple: true,
          required: false
        }
      ],
      {
        description: `复检结论 ${r.result?.quality}（原 ${r.result?.previousQuality}），报告 V${r.result?.previousVersion} → V${r.result?.reportVersion}。下游${exposure.used ? '已使用' : '未使用'}：在库 ${exposure.inStock} kg，已售 ${exposure.soldQty} kg。按流程应「${expected}」；交追溯时只承接本次复检报告，不另签发报告版本。`,
        values: {decision: expected, date: today}
      }
    );
  };
  const actions = r => {
    const out = [];
    if (r.status === '待审核') {
      if (can('审核员', 'approve') && !sameActor(user.id, r.maker))
        out.push(
          <Button
            key="a"
            type="link"
            onClick={() =>
              act(r, 'approve', '批准留样申请', [{key: 'reason', label: '审批意见', type: 'text', required: false}])
            }
          >
            批准
          </Button>,
          <Button
            key="r"
            type="link"
            danger
            onClick={() => act(r, 'reject', '驳回留样申请', [{key: 'reason', label: '驳回原因', type: 'text'}])}
          >
            驳回
          </Button>
        );
      else if (user.role === '审核员')
        out.push(
          <Text key="t" type="secondary">
            申请人不能审批本人申请
          </Text>
        );
      if (sameActor(user.id, r.maker))
        out.push(
          <Button
            key="w"
            type="link"
            onClick={() => act(r, 'withdraw', '撤回留样申请', [{key: 'reason', label: '撤回原因', type: 'text'}])}
          >
            撤回
          </Button>
        );
    }
    if (r.status === '已批准') {
      const block = user.role !== '执行员' ? '' : approverBlock(r.approval?.by, user);
      if (can('执行员', 'execute'))
        out.push(
          block ? (
            <Text key="b" type="secondary">
              {block}
            </Text>
          ) : (
            <Button
              key="e"
              type="link"
              onClick={() =>
                act(
                  r,
                  'execute',
                  r.type === '到期销毁' ? '执行销毁' : '执行调取',
                  [{key: 'evidence', label: r.type === '到期销毁' ? '销毁证据' : '调取交接证据', type: 'text'}],
                  {
                    description:
                      r.type === '到期销毁'
                        ? '销毁后余额归零、留样关闭。'
                        : '调取后扣减余额，并生成关联原检验单的复检检验草稿，由检验员按 LIMS 结果办理。'
                  }
                )
              }
            >
              {r.type === '到期销毁' ? '执行销毁' : '执行调取'}
            </Button>
          )
        );
      if (sameActor(user.id, r.maker))
        out.push(
          <Button
            key="c"
            type="link"
            onClick={() => act(r, 'cancel', '撤销已批准申请', [{key: 'reason', label: '撤销原因', type: 'text'}])}
          >
            撤销
          </Button>
        );
    }
    if (r.qc)
      out.push(
        <Button key="q" type="link" onClick={() => open('QC', r.qc)}>
          {r.status === '复检中' ? '办理复检检验 ' + r.qc : '复检检验 ' + r.qc}
        </Button>
      );
    if (r.status === '改判影响待确认')
      out.push(
        can('审核员', 'approve') && !sameActor(user.id, r.result?.executedBy) ? (
          <Button key="i" type="link" onClick={() => confirm(r)}>
            确认改判影响
          </Button>
        ) : (
          <Text key="i" type="secondary">
            由未执行该复检的质量负责人（审核员）确认
          </Text>
        )
      );
    if (r.trace)
      out.push(
        <Button key="tr" type="link" onClick={() => open('TRACE', r.trace)}>
          追溯召回单 {r.trace}
        </Button>
      );
    return out.length ? <Space wrap>{out}</Space> : '—';
  };
  const maker = can('经办员', 'create'),
    inStock = sample.status === '在库';
  return (
    <section className="surface">
      <Title level={5}>留样台账与复检、仲裁、销毁</Title>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'id', label: '留样编号', children: sample.id},
          {key: 'batch', label: '批次 / 物料', children: sample.batch + ' · ' + sample.item},
          {key: 'status', label: '台账状态', children: <Status value={sample.status} />},
          {key: 'qty', label: '登记数量', children: sample.qty + ' kg'},
          {key: 'balance', label: '当前余额', children: sample.balance + ' kg'},
          {key: 'reserved', label: '已批准预留', children: sample.reserved + ' kg'},
          {key: 'location', label: '保存位置', children: sample.location},
          {key: 'expiry', label: '到期日', children: sample.expiry},
          {
            key: 'legal',
            label: '法定留存',
            children: sample.legalRetention
              ? sample.legalRetention.until + ' · ' + sample.legalRetention.basis
              : '未登记法定留存义务'
          },
          {
            key: 'report',
            label: '批次当前检验单 / 版本',
            children: (batch?.inspection || '—') + ' / V' + (batch?.reportVersion ?? '—')
          },
          {key: 'quality', label: '批次当前质量', children: batch?.quality || '—'},
          {key: 'version', label: '台账版本', children: sample.version}
        ]}
      />
      <Space wrap className="inline-error">
        {(!maker || !inStock) && <Text type="secondary">申请：{!maker ? '由取样员（经办员）申请' : '留样已销毁'}</Text>}
        {['复检调取', '仲裁调取', '到期销毁'].map(type => (
          <Button
            key={type}
            disabled={!maker || !inStock}
            title={!maker ? '由取样员（经办员）申请' : !inStock ? '留样已销毁' : undefined}
            onClick={() => ask(type)}
          >
            申请{type}
          </Button>
        ))}
      </Space>
      <Table
        {...table}
        dataSource={requests}
        columns={[
          {key: 'id', dataIndex: 'id', title: '申请'},
          {key: 'type', dataIndex: 'type', title: '类型'},
          {key: 'round', title: '轮次', render: (_, r) => r.round ?? '—'},
          {key: 'qty', dataIndex: 'qty', title: '数量 kg', align: 'right'},
          {
            key: 'original',
            title: '原检验单 / 版本',
            render: (_, r) =>
              r.originalInspection ? r.originalInspection + ' / V' + (r.snapshot?.batchReportVersion ?? '—') : '—'
          },
          {key: 'objection', title: '异议或依据', render: (_, r) => r.objection || r.reason || '—'},
          {key: 'contract', dataIndex: 'contractRef', title: '合同引用'},
          {key: 'status', dataIndex: 'status', title: '状态', render: v => <Status value={v} />},
          {
            key: 'result',
            title: '复检结论',
            render: (_, r) =>
              r.result
                ? `${r.result.previousQuality} V${r.result.previousVersion} → ${r.result.quality} V${r.result.reportVersion}`
                : '—'
          },
          {
            key: 'impact',
            title: '改判影响',
            render: (_, r) => (r.impact ? r.impact.decision + '：' + r.impact.reason : '—')
          },
          {key: 'actions', title: '操作', render: (_, r) => actions(r)}
        ]}
      />
      <PanelTaskDialog task={task} onClose={() => setTask(null)} transact={transact} />
    </section>
  );
}
