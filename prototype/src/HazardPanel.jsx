import {approverBlock, canAccess, docApprovers, moduleAllowed, operationAllowed} from './ui/access.mjs';
import {sessionStore, writeJSON} from './ui/browser-storage.mjs';
import React, {useState} from 'react';
import {Alert, Button, Empty, Space, Table, Tabs, Tag, Typography} from 'antd';
import {Status} from '../../design-system/theme.jsx';
import {useViewState} from './view-state.jsx';
import {PanelTaskDialog} from './PanelTaskDialog.jsx';

import {
  HAZARD_MODULE_NOTE,
  hazardAction,
  hazardInboundTasks,
  hazardZoneTrial,
  materialHazardClassification,
  pendingInbound,
  plannedInbound
} from './domain/hazard.mjs';
const {Text} = Typography;
const table = {
  size: 'small',
  scroll: {x: 'max-content'},
  pagination: {pageSize: 10, showSizeChanger: true},
  rowKey: 'id',
  locale: {emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前没有记录" />}
};
const resultTag = value => <Tag color={value === '通过' ? 'green' : value === '不通过' ? 'red' : 'gold'}>{value}</Tag>;
const eventTag = value =>
  value ? <Tag color={value === '已接收（模拟）' ? 'green' : value === '发送失败' ? 'red' : 'gold'}>{value}</Tag> : '—';
const requestId = prefix => prefix + '-' + crypto.randomUUID();
// F-HAZ 受控库区工作台：库区限制规则（配置中心维护）、物料危险属性分类、仓管员入库安全检查（N05）与临界量预警处置和模拟上报（N06）。
export default function HazardPanel({state, user, transact, navigate}) {
  const [tab, setTab] = useViewState('HAZ:tab', 'rules'),
    [task, setTask] = useState(null);
  const today = state.accessDate || '2026-09-30';
  const rules = (state.configuration || [])
    .filter(r => r.type === 'hazardZone')
    .map(r => {
      const trial =
        r.status === '有效'
          ? hazardZoneTrial(state, {
              location: r.key,
              org: r.org,
              date: today < r.effective ? r.effective : today,
              rule: r
            })
          : null;
      return {
        ...r,
        location: r.key,
        classes: (r.content.allowedClasses || []).join('、'),
        capacity: r.content.capacity,
        threshold: r.content.threshold ?? '未设',
        pairs:
          (r.content.incompatible || []).map(p => `${p.a} × ${p.b}（${p.basis}）`).join('；') ||
          '无禁忌：' + (r.content.noIncompatibilityBasis || '—'),
        evidence: r.content.evidence,
        occupied: trial ? `${trial.occupied} kg` : '未生效',
        blocked: trial && !trial.ok ? trial.blocks.map(b => b.detail).join('；') : ''
      };
    });
  const items = [
    ...new Set(
      (state.published || [])
        .filter(p => p.code === 'MD' && p.status === '有效')
        .map(p => p.fields?.['产品'] + '\u0000' + p.org)
    )
  ].map(key => {
    const [item, org] = key.split('\u0000'),
      fact = materialHazardClassification(state, item, org, today);
    return {
      id: key,
      item,
      org,
      hazardClass: fact?.class || '未确认（不受库区规则管控）',
      basis: fact?.basis || '—',
      effective: fact?.effectiveDate || '—',
      source: fact?.source || ''
    };
  });
  const tasks = hazardInboundTasks(state),
    checks = state.hazardChecks || [],
    warnings = state.hazardWarnings || [];
  const keeper = canAccess(user, [
    ['roles', () => ['执行员']],
    ['operations', () => 'execute'],
    ['modules', () => 'HAZ']
  ]);
  const officer = canAccess(user, [
    ['roles', () => ['经办员']],
    ['operations', () => 'save'],
    ['modules', () => 'HAZ']
  ]);
  const keeperBlock = document =>
    user.role !== '执行员'
      ? '须由仓管员（执行员）办理'
      : !operationAllowed(user, 'execute')
        ? '当前授权不允许执行'
        : !moduleAllowed(user, 'HAZ')
          ? '当前岗位没有受控物料功能授权'
          : approverBlock(docApprovers(state.docs[document]), user);
  const openDoc = id => {
    const d = state.docs[id];
    if (d && moduleAllowed(user, d.code)) navigate(d.code, 'D', id);
  };
  const checkFields = [
    {
      key: 'items',
      label: '本次入库物料与基本数量 kg',
      type: 'rows',
      columns: [
        ['item', '物料'],
        ['qty', '基本数量 kg', 'number']
      ],
      blank: {item: '', qty: 0},
      addLabel: '添加物料'
    },
    {
      key: 'checks',
      label: '检查项、依据与结论（检查项由企业确认后逐条录入，系统不预置）',
      type: 'rows',
      columns: [
        ['name', '检查项'],
        ['basis', '依据'],
        ['pass', '结论', 'check']
      ],
      blank: {name: '', basis: '', pass: false},
      addLabel: '添加检查项'
    },
    {key: 'qualification', label: '检查人员资格'},
    {key: 'evidence', label: '检查证据', type: 'text'},
    {key: 'date', label: '检查日期', type: 'date'}
  ];
  const inspect = (row, id = requestId('HAZCHECK')) =>
    setTask({
      title: '入库安全检查 · ' + row.document + ' · ' + row.location,
      wide: true,
      operation: 'inboundCheck',
      description:
        '系统按当前生效规则重新试算分类准入、禁忌与库容；不通过时只留检查记录，不放行入库，请返回选址或拒收。执行入库时还会再次试算。',
      facts: [
        ['入库任务', row.document],
        ['目标库位', row.location],
        ['计划入库', row.lines.map(l => `${l.item} ${l.qty} kg`).join('；')],
        ['当前检查结论', row.result]
      ],
      values: {
        items: row.lines.map(l => ({item: l.item, qty: l.qty})),
        checks: [],
        date: state.docs[row.document]?.date || today
      },
      fields: checkFields,
      apply: (s, v) =>
        hazardAction(s, 'inboundCheck', {...v, document: row.document, location: row.location, requestId: id}, user)
    });
  const pending = Object.values(state.docs).filter(d => pendingInbound(state, d));
  const inspectOther = (id = requestId('HAZCHECK')) =>
    setTask({
      title: '登记其他入库任务的安全检查',
      wide: true,
      operation: 'inboundCheck',
      description: '适用于盘盈、召回追回、退货等没有预设入库行的任务；物料、数量与库位按实际入库填写。',
      values: {items: [{item: '', qty: 0}], checks: [], date: today},
      fields: [
        {
          key: 'document',
          label: '入库任务',
          options: pending.map(d => ({value: d.id, label: d.id + ' · ' + d.status}))
        },
        {
          key: 'location',
          label: '目标库位',
          options: [...new Set(rules.filter(r => r.status === '有效').map(r => r.location))]
        },
        ...checkFields
      ],
      apply: (s, v) => hazardAction(s, 'inboundCheck', {...v, requestId: id}, user)
    });
  const handle = (w, id = requestId('HAZHANDLE')) =>
    setTask({
      title: '处置临界量预警 · ' + w.location,
      operation: 'handleWarning',
      facts: [
        ['预警', w.id],
        ['临界量', w.threshold + ' kg'],
        ['当前占用', w.occupied + ' kg'],
        ['规则版本', 'V' + w.ruleVersion]
      ],
      description:
        '处置方式、是否上报及其依据由安全专员录入；系统不设上报时限或自动升级。需收紧容量请新建规则版本，需移库请办理库存调拨。',
      values: {date: today},
      fields: [
        {key: 'disposition', label: '处置方式'},
        {key: 'note', label: '处置说明', type: 'text'},
        {key: 'evidence', label: '处置证据', type: 'text'},
        {key: 'report', label: '是否向外部安全平台上报', options: ['需上报', '无需上报']},
        {key: 'reportBasis', label: '无需上报的依据（选择无需上报时必填）', type: 'text', required: false},
        {key: 'date', label: '处置日期', type: 'date'}
      ],
      apply: (s, v) => hazardAction(s, 'handleWarning', {...v, id: w.id, requestId: id}, user)
    });
  const report = (w, eventId = w.report?.id || requestId('HAZ-EVENT')) =>
    setTask({
      title: (w.report ? '同一事件重试' : '上报模拟安全平台') + ' · ' + w.location,
      operation: 'report',
      description:
        '模拟平台，非真实监管接口。发送失败用同一事件标识重试；结果未知只能查询原事件。平台回执与处置记录分开保存。',
      facts: [
        ['事件标识', eventId],
        ['上次结果', w.report?.status || '未发送']
      ],
      values: {outcome: '成功'},
      fields: [
        {
          key: 'outcome',
          label: '模拟平台返回结果',
          options: [
            {value: '成功', label: '成功返回回执'},
            {value: '失败', label: '连接失败，平台未接收'},
            {value: '未知已接收', label: '平台已接收，响应丢失'},
            {value: '未知未接收', label: '请求超时，平台未接收'}
          ]
        }
      ],
      apply: (s, v) => hazardAction(s, 'report', {...v, id: w.id, eventId, date: today}, user)
    });
  const columns = cols => cols.map(([key, title, render]) => ({key, dataIndex: key, title, render}));
  return (
    <section className="surface">
      <Alert
        className="inline-error"
        type="info"
        showIcon
        title={HAZARD_MODULE_NOTE}
        description="没有已发布的物料危险属性分类和库区危险物料限制时，收货、调拨、完工、回收、退货与盘点均不受影响。规则发布后，对该库位的全部入库路径硬拦截，任何岗位不可覆盖；分类、禁忌关系、库容、临界量和检查项均由用户逐项录入，系统不预置企业数值。"
      />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'rules',
            label: '库区限制规则',
            children: (
              <>
                <Space wrap className="inline-error">
                  <Button
                    onClick={() => {
                      writeJSON(sessionStore, 'cb-erp-view-v13:CFG:type', 'hazardZone');
                      navigate('CFG', 'L?section=inventory');
                    }}
                    disabled={!moduleAllowed(user, 'CFG')}
                  >
                    在配置中心维护库区限制
                  </Button>
                  <Text type="secondary">
                    安全专员（经办员）起草并模拟，独立审核员批准，系统管理员发布；业务编码填写受控库位。
                  </Text>
                </Space>
                <Table
                  {...table}
                  dataSource={rules}
                  columns={[
                    ...columns([
                      ['location', '受控库位'],
                      ['version', '版本'],
                      ['effective', '生效日期']
                    ]),
                    {key: 'status', dataIndex: 'status', title: '状态', render: v => <Status value={v} />},
                    ...columns([
                      ['classes', '允许分类'],
                      ['capacity', '库容上限 kg'],
                      ['threshold', '临界量 kg'],
                      ['pairs', '禁忌关系或无禁忌依据'],
                      ['evidence', '规则证据'],
                      ['occupied', '当前占用'],
                      ['blocked', '现存冲突']
                    ])
                  ]}
                />
              </>
            )
          },
          {
            key: 'materials',
            label: '物料危险属性分类',
            children: (
              <>
                <Text type="secondary">
                  分类在物料档案中随物料版本维护（分类、依据、生效日期），发布后才参与库区试算。
                </Text>
                <Table
                  {...table}
                  dataSource={items}
                  columns={[
                    ...columns([
                      ['item', '物料'],
                      ['hazardClass', '危险属性分类'],
                      ['basis', '分类依据'],
                      ['effective', '生效日期']
                    ]),
                    {
                      key: 'source',
                      title: '物料版本',
                      render: (_, r) =>
                        r.source ? (
                          <Button type="link" onClick={() => openDoc(r.source)}>
                            {r.source}
                          </Button>
                        ) : (
                          '—'
                        )
                    }
                  ]}
                />
              </>
            )
          },
          {
            key: 'tasks',
            label: '待入库安全检查',
            children: (
              <>
                <Space wrap className="inline-error">
                  <Button
                    disabled={!keeper}
                    title={keeper ? undefined : '须由仓管员（执行员）办理'}
                    onClick={() => inspectOther()}
                  >
                    登记其他入库任务检查
                  </Button>
                  <Text type="secondary">
                    仅列出已批准、尚未完成入库且目标库位受生效规则管控的任务；执行收货、完工、调拨接收等时须有通过的检查记录。
                  </Text>
                </Space>
                <Table
                  {...table}
                  dataSource={tasks}
                  columns={[
                    {
                      key: 'document',
                      title: '入库任务',
                      render: (_, r) => (
                        <Button type="link" onClick={() => openDoc(r.document)}>
                          {r.document}
                        </Button>
                      )
                    },
                    ...columns([
                      ['location', '受控库位'],
                      ['qty', '计划入库 kg']
                    ]),
                    {
                      key: 'lines',
                      title: '物料',
                      render: (_, r) => r.lines.map(l => l.item + ' ' + l.qty + ' kg').join('；')
                    },
                    {key: 'result', title: '检查结论', render: (_, r) => resultTag(r.result)},
                    {
                      key: 'actions',
                      title: '操作',
                      render: (_, r) => {
                        const block = keeperBlock(r.document);
                        return block ? (
                          <Text type="secondary">{block}</Text>
                        ) : (
                          <Button type="link" onClick={() => inspect(r)}>
                            {r.check ? '重新检查' : '入库安全检查'}
                          </Button>
                        );
                      }
                    }
                  ]}
                />
              </>
            )
          },
          {
            key: 'checks',
            label: '安全检查记录',
            children: (
              <Table
                {...table}
                dataSource={checks}
                columns={[
                  ...columns([
                    ['id', '检查记录'],
                    ['document', '入库任务'],
                    ['location', '库位'],
                    ['date', '检查日期']
                  ]),
                  {key: 'result', title: '结论', render: (_, r) => resultTag(r.result)},
                  {key: 'status', dataIndex: 'status', title: '记录状态', render: v => <Status value={v} />},
                  {key: 'rule', title: '规则版本', render: (_, r) => 'V' + r.ruleVersion},
                  {
                    key: 'items',
                    title: '检查数量 / 已入库',
                    render: (_, r) =>
                      r.items.map(i => `${i.item} ${i.qty} / ${r.consumed?.[i.item] || 0} kg`).join('；')
                  },
                  {key: 'trial', title: '试算占用', render: (_, r) => `${r.occupied} → ${r.after} / ${r.capacity} kg`},
                  {key: 'reasons', title: '不通过原因', render: (_, r) => r.reasons.join('；') || '—'},
                  {
                    key: 'checksDone',
                    title: '检查项',
                    render: (_, r) =>
                      r.checks.map(c => `${c.name}（${c.basis}）${c.pass ? '通过' : '未通过'}`).join('；')
                  },
                  ...columns([
                    ['qualification', '人员资格'],
                    ['executor', '检查人']
                  ])
                ]}
              />
            )
          },
          {
            key: 'warnings',
            label: '临界量预警',
            children: (
              <Table
                {...table}
                dataSource={warnings}
                columns={[
                  ...columns([
                    ['id', '预警'],
                    ['location', '库位'],
                    ['threshold', '临界量 kg'],
                    ['occupied', '当前占用 kg'],
                    ['createdAt', '触发日期']
                  ]),
                  {key: 'status', dataIndex: 'status', title: '状态', render: v => <Status value={v} />},
                  {
                    key: 'handling',
                    title: '处置',
                    render: (_, w) =>
                      w.handling
                        ? `${w.handling.disposition}；${w.handling.report}${w.handling.reportBasis ? '（' + w.handling.reportBasis + '）' : ''}`
                        : '—'
                  },
                  {
                    key: 'event',
                    title: '模拟平台事件',
                    render: (_, w) =>
                      w.report ? (
                        <Space>
                          {w.report.id}
                          {eventTag(w.report.status)}
                          {w.report.receipt && <Text type="secondary">回执 {w.report.receipt}</Text>}
                        </Space>
                      ) : (
                        '—'
                      )
                  },
                  {
                    key: 'actions',
                    title: '操作',
                    render: (_, w) =>
                      !officer ? (
                        <Text type="secondary">由安全专员（经办员）处置</Text>
                      ) : w.status === '待处置' ? (
                        <Button type="link" onClick={() => handle(w)}>
                          处置预警
                        </Button>
                      ) : w.status === '已处置待上报' ? (
                        w.report?.status === '结果未知' ? (
                          <Button
                            type="link"
                            onClick={() =>
                              transact(
                                s =>
                                  hazardAction(
                                    s,
                                    'query',
                                    {
                                      id: w.id,
                                      requestId:
                                        'HAZQ-' +
                                        w.id +
                                        '-' +
                                        (w.report?.id || '') +
                                        '-' +
                                        (w.report?.history?.length ?? 0)
                                    },
                                    user
                                  ),
                                'query'
                              )
                            }
                          >
                            查询原事件
                          </Button>
                        ) : (
                          <Button type="link" onClick={() => report(w)}>
                            {w.report ? '同一事件重试' : '上报模拟平台'}
                          </Button>
                        )
                      ) : (
                        <Text type="secondary">预警已交接</Text>
                      )
                  }
                ]}
              />
            )
          }
        ]}
      />
      <PanelTaskDialog task={task} onClose={() => setTask(null)} transact={transact} />
    </section>
  );
}
