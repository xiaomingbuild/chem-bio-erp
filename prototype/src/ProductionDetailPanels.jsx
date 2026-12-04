import React from 'react';
import {Alert, Button, Descriptions, Space, Table, Typography} from 'antd';
import {Status} from '../../design-system/theme.jsx';
import {periodOf} from './domain/core.mjs';
import {recoveryReuse, recoveryReconciliationStatus} from './domain/material-recovery.mjs';
import {planPreparationBlock, planPreparationDecision} from './domain/plan-preparation.mjs';

const {Title, Text} = Typography;
const table = {size: 'small', pagination: false, scroll: {x: 'max-content'}, rowKey: 'id'};
const kg = value => Number(Number(value || 0).toFixed(6));

// F-RECOV-N03/N05/N06/N07: pure component, approved reuse scope, the issues that reused the batch, and the period reconciliation.
export function RecoveryReusePanel({state, document: d}) {
  const batch = state.batches.find(b => b.recovery?.document === d.id),
    rows = recoveryReuse(state, d.id);
  const mass = Number(d.fields['溶液质量'] || 0),
    fraction = Number(d.fields['质量分数'] || 0),
    ratio = Number(d.fields['允许比例'] || 0);
  const reused = kg(rows.reduce((n, row) => n + row.net, 0)),
    cap = d.approvedReuse ?? kg(mass * ratio);
  let reconciliation = '—';
  try {
    if (batch) reconciliation = recoveryReconciliationStatus(state, periodOf(d.date), d.org).status;
  } catch {}
  return (
    <section className="surface">
      <Title level={5}>折纯、批准再投与实用</Title>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {
            key: 'source',
            label: '来源单 / 工序',
            children: `${d.fields['来源单'] || '—'} / ${d.fields['来源工序'] || '—'}`
          },
          {
            key: 'identity',
            label: '回收料物料身份',
            children:
              batch?.item ||
              d.recoveredItem ||
              d.recoverySnapshot?.policy?.content?.recoveredItem ||
              '提交审核后按批准策略确定'
          },
          {key: 'solution', label: '溶液质量', children: `${kg(mass)} kg`},
          {key: 'pure', label: '折纯质量（溶液质量 × 质量分数）', children: `${d.pure ?? kg(mass * fraction)} kg`},
          {
            key: 'standard',
            label: '标准当量（折纯质量 ÷ 基准浓度）',
            children:
              d.standardEquivalent != null
                ? `${d.standardEquivalent} kg`
                : String(d.fields['基准浓度'] ?? '').trim()
                  ? '执行入库后计算'
                  : '未指定基准浓度'
          },
          {
            key: 'cap',
            label:
              batch?.recovery?.reuseBasis === '接收工单投料比例'
                ? '批准再投量（每张接收工单内回收料占净投料不超过允许比例）'
                : '批准再投上限（溶液质量 × 允许比例）',
            children: `${cap} kg`
          },
          {key: 'route', label: '批准目标路线', children: d.fields['目标路线'] || '—'},
          {
            key: 'policy',
            label: '回收策略版本 / 计价口径',
            children: d.recoverySnapshot?.policy
              ? `${d.recoverySnapshot.policy.id} · V${d.recoverySnapshot.policy.version} · ${d.recoverySnapshot.policy.content.valueMode}`
              : '提交审核后冻结'
          },
          {
            key: 'batch',
            label: '回收批',
            children: batch ? `${batch.id} · ${batch.quality} · 现存 ${batch.qty} kg` : '执行入库后生成'
          },
          {key: 'reused', label: '累计再投（净领用）', children: `${reused} kg · 剩余可再投 ${kg(cap - reused)} kg`},
          {key: 'reconcile', label: `${periodOf(d.date)} 回收对账`, children: reconciliation}
        ]}
      />
      <Alert
        className="inline-error"
        type="info"
        showIcon
        title="再投通过生产领料办理"
        description="回收批放行后，由目标工单领料申请再投：只能用于批准目标路线，再投量按批准策略的比例口径控制；跨期领用按领料日期形成新的领用事件，不回冲来源工单成本。回收料使用独立物料身份，溶液、折纯、标准当量分别保存；回收计价按批准策略的价值处理方式，其他计价口径待企业确认（Q07/Q11）。"
      />
      {rows.length > 0 && (
        <Table
          {...table}
          dataSource={rows}
          columns={[
            {title: '工单', dataIndex: 'order'},
            {title: '领料单', dataIndex: 'issue'},
            {title: '批次', dataIndex: 'batch'},
            {title: '领用期间', dataIndex: 'period'},
            {title: '领用 kg', dataIndex: 'issued', align: 'right'},
            {title: '实投 kg', dataIndex: 'used', align: 'right'},
            {title: '线边退回 kg', dataIndex: 'returned', align: 'right'},
            {title: '净领用 kg', dataIndex: 'net', align: 'right'}
          ]}
        />
      )}
    </section>
  );
}
// F-OUT-N01/N03: the trustee qualification and process basis the submission was checked against.
export function OutsourcingBasisPanel({document: d}) {
  const basis = d.trusteeSnapshot;
  return (
    <section className="surface">
      <Title level={5}>受托方资格与委外工艺</Title>
      {basis ? (
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'trustee', label: '受托方', children: basis.trustee},
            {key: 'process', label: '委外工序', children: basis.process},
            {key: 'scope', label: '资质适用范围', children: basis.scope},
            {key: 'qualification', label: '资质编号', children: basis.qualification},
            {key: 'valid', label: '资质有效期', children: basis.valid},
            {key: 'admission', label: '准入来源', children: basis.admission},
            {
              key: 'order',
              label: '关联工单 / 路线',
              children: basis.order ? `${basis.order} · ${basis.route}` : '未关联工单'
            },
            {key: 'checked', label: '送审核对日期', children: basis.checkedOn}
          ]}
        />
      ) : (
        <Alert
          type="info"
          showIcon
          title="提交时核对受托方委外资格"
          description="实际委外业务待企业确认，原型不预设受托方。受托方须在供应商准入中登记适用范围为「委外：工序」的有效资质；提交、批准与执行时均重新核对，执行时资格到期则单据保持已批准，补齐资格后按原单重试。"
        />
      )}
    </section>
  );
}
// F-PLAN-N06: the workshop lead receives the execution-preparation tasks of a released order or returns it to planning.
export function PlanPreparationPanel({state, user, document: d, onDecide}) {
  const decisions = d.workshopDecisions || [],
    work = state.workOrders?.[d.id];
  if (!decisions.length && !(d.status === '已完成' && work && !work.opening)) return null;
  const current = d.status === '已完成' ? planPreparationDecision(state, d) : null,
    block = planPreparationBlock(state, d, user);
  const pending = d.status === '已完成' && work && !work.opening && !current;
  return (
    <section className="surface">
      <Title level={5}>车间接收执行准备任务</Title>
      <Alert
        className="inline-error"
        showIcon
        type={current?.status === '已承接' ? 'success' : pending ? 'info' : 'warning'}
        title={
          current?.status === '已承接'
            ? '车间已接收，生产待执行'
            : pending
              ? '等待车间班长接收执行准备任务'
              : '准备不符，计划已退回'
        }
        description={
          pending
            ? '核对领料、报工任务、设备预约与现场准备。接收后按生产待执行办理；准备不符时退回计划，未执行的领料与报工任务撤销，设备预约保留为已失效版本。已有领料或报工事实后不能整单退回。'
            : current?.reason || decisions.at(-1)?.reason
        }
      />
      {decisions.length > 0 && (
        <Table
          {...table}
          rowKey="requestId"
          dataSource={decisions}
          columns={[
            {title: '下达序次', dataIndex: 'release'},
            {title: '车间决定', dataIndex: 'status', render: v => <Status value={v} />},
            {title: '依据', dataIndex: 'reason'},
            {title: '日期', dataIndex: 'on'},
            {
              title: '撤销任务',
              render: (_, row) => (row.status === '已退回' ? (row.tasks || []).join('、') || '—' : '—')
            }
          ]}
        />
      )}
      {pending && (
        <Space wrap className="section-actions">
          {block && <Text type="secondary">{block}</Text>}
          <Button type="primary" disabled={!!block} onClick={() => onDecide('acceptPreparation', '接收执行准备任务')}>
            接收执行准备任务
          </Button>
          <Button danger disabled={!!block} onClick={() => onDecide('returnPreparation', '退回计划')}>
            退回计划
          </Button>
        </Space>
      )}
    </section>
  );
}
