import React, {useState} from 'react';
import {Alert, Button, Descriptions, Space, Table, Typography} from 'antd';
import {PanelTaskDialog} from './PanelTaskDialog.jsx';
import {processLossAction, processLossBlock} from './domain/process-loss.mjs';
import {assetAcceptanceAction, assetAcceptanceBlock} from './domain/assets.mjs';
import {workOrderStatus, workOrderLifecycleAction, workOrderLifecycleChoices} from './domain/work-order-lifecycle.mjs';
import {users} from './erp-store.mjs';

const {Title, Text} = Typography;
const requestId = prefix => prefix + '-' + crypto.randomUUID();
const nameOf = id => users.find(u => u.id === id)?.name || id || '—';
const table = {size: 'small', pagination: false, scroll: {x: 'max-content'}, rowKey: 'requestId'};
const reasonField = {key: 'reason', label: '办理依据', type: 'text'};

// WP-FIX F7b review round 1: page entries of the steps F7b made mandatory — the judgement of a completion's process loss
// (CST-04, FIN detail), the acceptance of a directly capitalised asset (CST-10, FA detail) and the life cycle of a work
// order (QA-15, PLAN detail). Each button calls the same domain action as the tests; what blocks the user is shown in place.
export default function ProductionControlPanel({state, user, document: d, transact}) {
  const [task, setTask] = useState(null);
  const sections = [];
  if (d.code === 'FIN' && d.processLoss) {
    const loss = d.processLoss,
      block = processLossBlock(state, d, user);
    const judge = (id = requestId('LOSS')) =>
      setTask({
        title: '完工损耗判定 · ' + d.id,
        operation: 'processLoss',
        facts: [
          ['待判定损耗', loss.qty + ' kg'],
          ['来源', loss.basis]
        ],
        description: '正常损耗由本次完工产出承担；非正常损耗单独计价，确认成本时转期间费用。两者之和须等于待判定损耗。',
        values: {normal: loss.qty, abnormal: 0},
        fields: [
          {key: 'normal', label: '正常损耗 kg', type: 'number'},
          {key: 'abnormal', label: '非正常损耗 kg', type: 'number'},
          {key: 'reason', label: '划分依据', type: 'text'}
        ],
        apply: (s, v) =>
          processLossAction(
            s,
            {finish: d.id, normal: v.normal, abnormal: v.abnormal, reason: v.reason, requestId: id},
            user
          )
      });
    sections.push(
      <section className="surface" key="loss">
        <Title level={5}>完工损耗判定</Title>
        <Alert
          className="inline-error"
          showIcon
          type={loss.status === '待判定' ? 'warning' : 'success'}
          title={
            loss.status === '待判定' ? '工序平衡差额待判定，成本复核与确认前须划分正常与非正常损耗' : '完工损耗已判定'
          }
        />
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'qty', label: '损耗数量', children: loss.qty + ' kg'},
            {key: 'status', label: '判定状态', children: loss.status},
            {key: 'normal', label: '正常损耗', children: loss.normal != null ? loss.normal + ' kg' : '—'},
            {key: 'abnormal', label: '非正常损耗', children: loss.abnormal != null ? loss.abnormal + ' kg' : '—'},
            {key: 'by', label: '判定人', children: loss.by ? nameOf(loss.by) : '—'},
            {key: 'reason', label: '划分依据', children: loss.reason || '—'}
          ]}
        />
        {loss.status === '待判定' && (
          <Space wrap className="section-actions">
            {block && <Text type="secondary">{block}</Text>}
            <Button type="primary" disabled={!!block} onClick={() => judge()}>
              判定损耗
            </Button>
          </Space>
        )}
      </section>
    );
  }
  if (d.code === 'FA' && !d.fields?.['在建项目'] && (d.status === '已批准' || d.assetAcceptance)) {
    const accepted = d.assetAcceptance,
      block = assetAcceptanceBlock(state, d, user);
    const register = (id = requestId('FA-ACCEPT')) =>
      setTask({
        title: '登记验收与可使用依据 · ' + d.id,
        operation: 'assetAcceptance',
        description:
          '验收依据与达到预定可使用状态的依据须为各自独立的记录；验收日期按实际填写，不默认单据日期，可使用日期不得晚于转固日期 ' +
          d.date +
          '。',
        fields: [
          {key: 'date', label: '实际验收日期', type: 'date'},
          {key: 'evidence', label: '验收依据', type: 'text'},
          {key: 'readyDate', label: '达到可使用状态日期', type: 'date'},
          {key: 'readyEvidence', label: '可使用依据', type: 'text'}
        ],
        apply: (s, v) => assetAcceptanceAction(s, {document: d.id, ...v, requestId: id}, user)
      });
    sections.push(
      <section className="surface" key="acceptance">
        <Title level={5}>直接转固验收</Title>
        <Alert
          className="inline-error"
          showIcon
          type={accepted ? 'success' : 'warning'}
          title={
            accepted
              ? '验收与可使用依据已登记，可办理转固'
              : '不经在建项目的直接转固须先由独立执行人登记验收与可使用依据'
          }
        />
        {accepted && (
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {key: 'date', label: '验收日期', children: accepted.date},
              {key: 'evidence', label: '验收依据', children: accepted.evidence},
              {key: 'ready', label: '可使用日期', children: accepted.readyDate},
              {key: 'readyEvidence', label: '可使用依据', children: accepted.readyEvidence},
              {key: 'by', label: '登记人', children: nameOf(accepted.by)}
            ]}
          />
        )}
        {!accepted && (
          <Space wrap className="section-actions">
            {block && <Text type="secondary">{block}</Text>}
            <Button type="primary" disabled={!!block} onClick={() => register()}>
              登记验收与可使用依据
            </Button>
          </Space>
        )}
      </section>
    );
  }
  if (d.code === 'PLAN' && d.status === '已完成' && state.workOrders?.[d.id]) {
    const status = workOrderStatus(state, d.id),
      history = state.workOrders[d.id].lifecycle?.history || [],
      choices = workOrderLifecycleChoices(state, d, user);
    const change = (choice, id = requestId('WO-' + choice.action)) =>
      setTask({
        title: choice.label + ' · ' + d.id,
        operation: 'workOrderLifecycle',
        facts: [['当前工单状态', status]],
        description: {
          complete: '声明完工后不再领料、报工；仍可办理在途的完工入库。',
          close: '关闭前须无线边余料、无未执行的完工入库，已投料的工单成本须已确认。',
          abort: '中止后不再领料、报工，未开始的设备预约失效。'
        }[choice.action],
        values: {date: state.accessDate || d.date},
        fields: [reasonField, {key: 'date', label: '办理日期', type: 'date'}],
        apply: (s, v) =>
          workOrderLifecycleAction(
            s,
            {order: d.id, action: choice.action, reason: v.reason, date: v.date, requestId: id},
            user
          )
      });
    sections.push(
      <section className="surface" key="lifecycle">
        <Title level={5}>工单状态</Title>
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'status', label: '工单状态', children: status},
            {key: 'doc', label: '计划单据状态', children: d.status}
          ]}
        />
        {history.length > 0 && (
          <Table
            {...table}
            dataSource={history}
            columns={[
              {title: '变更为', dataIndex: 'to'},
              {title: '原状态', dataIndex: 'from'},
              {title: '办理人', dataIndex: 'by', render: nameOf},
              {title: '日期', dataIndex: 'date'},
              {title: '依据', dataIndex: 'reason'}
            ]}
          />
        )}
        {choices.length > 0 && (
          <Space wrap className="section-actions">
            {choices.map(choice => (
              <React.Fragment key={choice.action}>
                <Button
                  danger={choice.action === 'abort'}
                  disabled={!!choice.block}
                  title={choice.block || undefined}
                  onClick={() => change(choice)}
                >
                  {choice.label}
                </Button>
                {choice.block && <Text type="secondary">{choice.block}</Text>}
              </React.Fragment>
            ))}
          </Space>
        )}
      </section>
    );
  }
  if (!sections.length) return null;
  return (
    <>
      {sections}
      <PanelTaskDialog task={task} onClose={() => setTask(null)} transact={transact} />
    </>
  );
}
