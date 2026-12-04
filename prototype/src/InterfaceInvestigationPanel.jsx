import React from 'react';
import {Alert, Button, Descriptions, Space, Table, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import {users, effectiveUser} from './domain/context.mjs';
import {requireAccess} from './domain/authorization.mjs';
import {investigationAction, investigationCandidates} from './domain/interface-investigation.mjs';
const person = id => users.find(u => u.id === id)?.name || id || '未分派';
const labels = {draft: '保存候选', save: '修订候选', assign: '明确分派', accept: '本人接收', query: '提交查证证据'};
export default function InterfaceInvestigationPanel({state, user, event, transact, setTask}) {
  if (!event) return null;
  let actor;
  try {
    actor = requireAccess(state, effectiveUser(state, user), 'read', event, 'OPS');
  } catch {
    return null;
  }
  const task = event.investigation,
    current = state.docs[event.source],
    pending = event.status === '结果未知',
    owner = task?.owner === actor.id;
  const may = operation => {
    try {
      const u = requireAccess(state, actor, operation, event, 'OPS');
      return ['系统管理员', '执行员'].includes(u.role);
    } catch {
      return false;
    }
  };
  const action = (name, values = {}) =>
    transact(
      s =>
        investigationAction(
          s,
          name,
          {id: event.id, requestId: 'INV-' + crypto.randomUUID(), expectedRevision: task?.revision || 0, ...values},
          user
        ),
      name
    );
  const edit = () => {
    const requestId = 'INV-' + crypto.randomUUID();
    setTask({
      title: task?.owner ? '保存改派候选' : '保存查证责任候选',
      okText: '保存责任候选',
      description: '保存只记录候选。明确分派后才产生责任待办，改派后原责任人不能继续接收或提交查证。',
      values: {owner: task?.draft?.owner || task?.owner, reason: task?.draft?.reason || ''},
      fields: [
        {
          key: 'owner',
          label: '候选责任人',
          options: investigationCandidates(state, event).map(u => ({value: u.id, label: u.name + ' · ' + u.role}))
        },
        {key: 'reason', label: '分派或改派理由', type: 'text', required: false}
      ],
      apply: (s, values) =>
        investigationAction(
          s,
          task ? 'save' : 'draft',
          {id: event.id, requestId, expectedRevision: task?.revision || 0, ...values},
          user
        )
    });
  };
  const query = () => {
    const requestId = 'INV-' + crypto.randomUUID();
    setTask({
      title: '提交原事件查证证据',
      okText: '提交查证证据',
      description: `核对 ${event.id} 的原对象版本 V${event.objectVersion}。填写结果须与该原事件实际回执一致；仅传输接收仍保持未知，不能重新发送。`,
      fields: [
        {
          key: 'finding',
          label: '查证结果',
          options: ['已找到业务回执', '未找到业务回执', '仅找到传输回执'].map(value => ({value, label: value}))
        },
        {key: 'evidence', label: '查证证据', type: 'text'}
      ],
      apply: (s, values) =>
        investigationAction(s, 'query', {id: event.id, requestId, expectedRevision: task.revision, ...values}, user)
    });
  };
  return (
    <>
      <Typography.Title level={5}>原事件查证责任</Typography.Title>
      <Alert
        showIcon
        type="info"
        title="先分派、本人接收，再提交查证证据"
        description="查证始终对应本事件固定对象版本，业务单后续修订不会替换查证对象；传输接收与业务处理结果分开核对。"
      />
      <Descriptions
        column={{xs: 1, sm: 2}}
        items={[
          {key: 'event', label: '原事件', children: event.id},
          {key: 'version', label: '原对象版本', children: 'V' + event.objectVersion},
          {key: 'current', label: '当前业务版本', children: current ? 'V' + current.version : '当前来源不可查看'},
          {
            key: 'difference',
            label: '版本差异',
            children: current && current.version !== event.objectVersion ? '当前业务已修订，继续查原事件' : '原版本未变'
          },
          {key: 'owner', label: '具名责任人', children: person(task?.owner)},
          {key: 'status', label: '责任任务状态', children: task?.status || '未分派'},
          {key: 'assigned', label: '分派时间', children: task?.assignedAt || '—'},
          {key: 'accepted', label: '本人接收时间', children: task?.accepted?.time || '尚未接收'},
          {key: 'candidate', label: '未生效候选', children: task?.draft ? person(task.draft.owner) : '无'},
          {key: 'reason', label: '分派理由', children: task?.reason || '尚未明确分派'}
        ]}
      />
      <Space wrap className="section-actions">
        {pending && may('save') && <Button onClick={edit}>{task?.owner ? '维护改派候选' : '维护责任候选'}</Button>}
        {pending && task?.draft?.maker === actor.id && may('execute') && (
          <Button type="primary" onClick={() => action('assign')}>
            明确分派
          </Button>
        )}
        {pending && owner && task.status === '待接收' && may('execute') && (
          <Button type="primary" onClick={() => action('accept')}>
            本人接收查证任务
          </Button>
        )}
        {pending && owner && task.status === '已接收' && may('execute') && (
          <Button type="primary" onClick={query}>
            提交查证证据
          </Button>
        )}
      </Space>
      {!!task?.checks?.length && (
        <>
          <Typography.Title level={5}>查证证据及后续去向</Typography.Title>
          <Table
            rowKey="requestId"
            size="small"
            pagination={false}
            scroll={{x: 'max-content'}}
            dataSource={task.checks}
            columns={[
              {title: '办理人', width: tokens.columns.owner, dataIndex: 'user', render: person},
              {title: '原对象版本', width: tokens.columns.version, dataIndex: 'objectVersion', render: v => 'V' + v},
              {title: '查证结果', width: tokens.columns.status, dataIndex: 'finding'},
              {title: '证据', width: tokens.columns.narrative, dataIndex: 'evidence'},
              {title: '业务状态', width: tokens.columns.status, dataIndex: 'businessStatus'},
              {
                title: '后续去向',
                width: tokens.columns.narrative,
                render: (_, r) =>
                  r.businessStatus === '结果未知'
                    ? '继续查证，禁止重发'
                    : r.businessStatus === '发送失败'
                      ? '按原事件标识重试'
                      : '已核原业务回执，保留结果'
              }
            ]}
          />
        </>
      )}
      {!!task?.history?.length && (
        <>
          <Typography.Title level={5}>责任分派与接收历史</Typography.Title>
          <Table
            rowKey="revision"
            size="small"
            pagination={false}
            scroll={{x: 'max-content'}}
            dataSource={task.history}
            columns={[
              {title: '版本', dataIndex: 'revision', width: tokens.columns.version},
              {title: '动作', dataIndex: 'action', width: tokens.columns.businessType, render: v => labels[v] || v},
              {title: '办理人', dataIndex: 'user', width: tokens.columns.owner, render: person},
              {title: '原责任人', dataIndex: 'previousOwner', width: tokens.columns.owner, render: person},
              {title: '新责任人', dataIndex: 'owner', width: tokens.columns.owner, render: person},
              {title: '候选', dataIndex: 'candidate', width: tokens.columns.owner, render: v => (v ? person(v) : '—')},
              {title: '理由', dataIndex: 'reason', width: tokens.columns.narrative},
              {title: '时间', dataIndex: 'time', width: tokens.columns.dateTime}
            ]}
          />
        </>
      )}
    </>
  );
}
