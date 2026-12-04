// WP-04 R3: moved verbatim from DomainPanels.jsx (declarations in their original order).
import {approverBlock, canAccess, recordAllowed, resolveUser} from '../ui/access.mjs';
import {useViewState} from '../view-state.jsx';
import React, {useEffect} from 'react';
import {Button, Input, InputNumber, DatePicker, Form, Tabs, Alert, Row, Col} from 'antd';
import dayjs from 'dayjs';
import {tokens} from '../../../design-system/theme.jsx';
import {assetAction, depreciationPreview, assetNetValue} from '../domain/assets.mjs';
import {create, save} from '../erp-store.mjs';
import modules from '../modules.json';
import {Text, money, opts, requestId, Grid, reasonField, dateField} from './shared.jsx';

export function AssetPanel({state, user, transact, setTask, onSource, navigate}) {
  const [period, setPeriod] = useViewState('ASSETS:period', '2026-09'),
    [tab, setTab] = useViewState('ASSETS:tab', 'cards');
  const actor = resolveUser(state, user),
    businessDate = state.accessDate || '2026-09-30',
    projectParam = new URLSearchParams(location.hash.split('?')[1] || '').get('project');
  const laterDate = (...dates) => dates.filter(Boolean).sort().at(-1) || businessDate;
  const canDepreciate = canAccess(actor, [
      ['roles', () => ['执行员']],
      ['modules', () => 'ASSETS'],
      ['operations', () => 'execute']
    ]),
    canCloseAssetPeriod = canDepreciate && !actor.scope && !actor.warehouses?.length;
  const canRequestAssetChange = a =>
    canAccess(actor, [
      ['roles', () => ['经办员']],
      ['modules', () => 'ASSETS'],
      ['operations', () => 'create'],
      ['record', () => [state, a]]
    ]);
  const canApproveAssetChange = r =>
    canAccess(actor, [
      ['roles', () => ['审核员']],
      ['modules', () => 'ASSETS'],
      ['operations', () => 'approve'],
      ['differentFrom', () => r.maker],
      ['record', () => [state, r]]
    ]);
  const canWithdrawAssetChange = r =>
    canAccess(actor, [
      ['roles', () => ['经办员']],
      ['sameAs', () => r.maker],
      ['modules', () => 'ASSETS'],
      ['operations', () => 'create'],
      ['record', () => [state, r]]
    ]);
  const canExecuteAssetChange = r =>
    canAccess(actor, [
      ['roles', () => ['执行员']],
      ['modules', () => 'ASSETS'],
      ['operations', () => 'execute'],
      ['record', () => [state, r]]
    ]);
  const canCreateCapital = canAccess(actor, [
    ['roles', () => ['经办员']],
    ['modules', () => 'ASSETS'],
    ['operations', () => 'create']
  ]);
  const canApproveCapital = p =>
    canAccess(actor, [
      ['roles', () => ['审核员']],
      ['modules', () => 'ASSETS'],
      ['operations', () => 'approve'],
      ['differentFrom', () => p.maker],
      ['record', () => [state, p]]
    ]);
  const canAcceptCapital = p =>
    canAccess(actor, [
      ['roles', () => ['执行员']],
      ['modules', () => 'ASSETS'],
      ['operations', () => 'execute'],
      ['record', () => [state, p]]
    ]);
  const canCapitalize = p =>
    canAccess(actor, [
      ['roles', () => ['经办员']],
      ['modules', () => 'FA'],
      ['operations', () => 'create'],
      ['record', () => [state, p]]
    ]);
  useEffect(() => {
    if (projectParam) setTab('capital');
  }, [projectParam]);
  let preview = [];
  try {
    preview = depreciationPreview(
      state,
      period,
      state.assetCards.filter(a => recordAllowed(state, actor, a)).map(a => a.id)
    );
  } catch {}
  const change = (a, kind) =>
    setTask({
      title: '申请' + kind,
      description:
        kind === '处置'
          ? '处置前须已计提此前各开放月份折旧；处置当月是否计提属会计政策（待确认），如需当月计提，请先计提本月再执行处置。'
          : undefined,
      values: {
        date: businessDate,
        parts: [
          {name: a.name + ' A', weight: 1},
          {name: a.name + ' B', weight: 2}
        ]
      },
      fields: [
        dateField,
        ...(kind === '部门变动'
          ? [
              {
                key: 'department',
                label: '变更后部门',
                options: opts(
                  state.configuration.filter(r => r.type === 'department' && r.status === '有效'),
                  'name',
                  r => r.content.name
                ).map(o => ({...o, value: o.label}))
              }
            ]
          : ['拆分', '处置'].includes(kind)
            ? []
            : [
                {
                  key: 'amount',
                  label: kind === '减值' ? '减值金额' : '原值调整金额',
                  type: 'money',
                  min: kind === '原值调整' ? -a.original / 100 : 0
                },
                ...(kind === '原值调整'
                  ? [
                      {
                        key: 'sourceAccount',
                        label: '来源科目（WP-FIX CST-13）',
                        options: state.configuration
                          .filter(
                            r =>
                              r.type === 'account' &&
                              r.status === '有效' &&
                              !['1601', '1602', '1603', '1606'].includes(r.key)
                          )
                          .map(r => ({value: r.key + ' ' + r.content.name, label: r.key + ' ' + r.content.name}))
                      },
                      {key: 'sourceAux', label: '来源辅助项（客商或项目，可选）', required: false}
                    ]
                  : [])
              ]),
        reasonField
      ],
      content:
        kind === '拆分'
          ? () => (
              <Form.List name="parts">
                {(fields, {add, remove}) => (
                  <>
                    <Text type="secondary">按比例分配原值、累计折旧和减值，分配尾差随累计值处理。</Text>
                    {fields.map(({key, name}) => (
                      <Row key={key} gutter={tokens.layout.gap}>
                        <Col span={14}>
                          <Form.Item label="拆分后资产名称" name={[name, 'name']} rules={[{required: true}]}>
                            <Input />
                          </Form.Item>
                        </Col>
                        <Col span={6}>
                          <Form.Item label="比例权重" name={[name, 'weight']} rules={[{required: true}]}>
                            <InputNumber min={0.000001} />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Button onClick={() => remove(name)}>移除</Button>
                        </Col>
                      </Row>
                    ))}
                    <Button onClick={() => add({name: '', weight: 1})}>增加拆分卡片</Button>
                  </>
                )}
              </Form.List>
            )
          : undefined,
      apply: (s, v) => assetAction(s, 'request', {asset: a.id, kind, ...v}, user)
    });
  const capitalize = p => {
    let id;
    const acceptances = (state.capitalProjectEvents || [])
      .filter(e => e.project === p.id && e.type === '到货验收')
      .map(e => {
        const transferred = (state.capitalProjectEvents || [])
          .filter(x => x.type === '验收转固' && x.acceptanceEvent === e.id)
          .reduce((n, x) => n - x.amount, 0);
        return {...e, remaining: e.amount - transferred};
      })
      .filter(e => e.remaining > 0);
    const initialAcceptance = acceptances[0],
      acceptanceDate = initialAcceptance?.date || p.lastAcceptanceDate || businessDate;
    const initialAmount = initialAcceptance ? Math.min(p.open, initialAcceptance.remaining) : p.open;
    const fields = [
      {
        key: 'amount',
        label: '本次转固金额（元）',
        type: 'money',
        max: acceptances.length
          ? acceptanceId =>
              Math.min(p.open, acceptances.find(e => e.id === acceptanceId)?.remaining ?? initialAmount) / 100
          : initialAmount / 100,
        dependsOn: acceptances.length ? 'acceptanceEvent' : undefined
      },
      {key: 'date', label: '转固业务日期', type: 'date'},
      {key: 'readyDate', label: '达到可使用状态日期', type: 'date'}
    ];
    if (acceptances.length)
      fields.push({
        key: 'acceptanceEvent',
        label: '对应到货验收批次',
        options: acceptances.map(e => ({
          value: e.id,
          label: `${e.date} · 剩余 ${money(e.remaining)} 元 · ${e.evidence}`
        }))
      });
    else if (p.opening)
      fields.push(
        {key: 'acceptanceDate', label: '本次验收日期', type: 'date'},
        {key: 'acceptanceEvidence', label: '本次验收依据', type: 'text'}
      );
    fields.push({key: 'readyEvidence', label: '达到可使用状态的独立依据', type: 'text'});
    setTask({
      title: '在建项目部分或全部转固',
      description:
        '转固金额受所选验收批次剩余金额限制；选择不同批次会同步更新本次金额上限和转固日期。可使用日期请按实际证据填写，且不得早于所选验收或晚于转固日期。期初在建余额需补录本次验收日期与依据。',
      values: {
        amount: initialAmount / 100,
        date: laterDate(businessDate, acceptanceDate),
        acceptanceEvent: initialAcceptance?.id,
        acceptanceDate
      },
      fields,
      onValuesChange: (changed, values, form) => {
        if (!Object.hasOwn(changed, 'acceptanceEvent')) return;
        const selectedAcceptance = acceptances.find(e => e.id === values.acceptanceEvent);
        if (!selectedAcceptance) return;
        const amount = Math.min(p.open, selectedAcceptance.remaining);
        form.setFieldsValue({
          amount: amount / 100,
          date: laterDate(businessDate, selectedAcceptance.date),
          readyDate: undefined
        });
      },
      apply: (s, v) => {
        const event = (s.capitalProjectEvents || []).find(e => e.id === v.acceptanceEvent),
          r = create(s, modules, 'FA', user, v.date);
        id = r.id;
        return save(
          r.s,
          modules,
          id,
          {
            fields: {
              '业务日期': v.date,
              项目: p.name,
              采购来源: p.id,
              在建项目: p.id,
              采购验收批次: v.acceptanceEvent,
              采购验收日期: event?.date || v.acceptanceDate,
              供应商: p.supplier || '期初在建承接',
              使用部门: p.department,
              设备: p.name,
              预算: v.amount,
              可使用日期: v.readyDate,
              折旧方法: '直线法',
              资产原值: v.amount,
              验收依据: event?.evidence || v.acceptanceEvidence || '',
              可使用依据: v.readyEvidence
            },
            lines: [{id: 'L1', name: p.name, value: v.amount, life: 10, residual: 5}]
          },
          user
        );
      },
      onSuccess: () => navigate('FA', 'C', id)
    });
  };
  const departments = [
    ...new Set(state.assetEvents.filter(e => e.type === '折旧' && e.period === period).map(e => e.department))
  ].map((department, i) => ({
    id: String(i),
    department,
    amount: state.assetEvents
      .filter(e => e.type === '折旧' && e.period === period && e.department === department)
      .reduce((n, e) => n + e.amount, 0)
  }));
  const capitalRows = (state.capitalProjects || [])
    .filter(p => (!projectParam || p.id === projectParam) && recordAllowed(state, actor, p))
    .map(p => ({...p, acceptedAmount: p.acceptedAmount || 0, remainingAcceptance: p.amount - (p.acceptedAmount || 0)}));
  return (
    <>
      <div className="filter-bar">
        <DatePicker
          picker="month"
          aria-label="资产期间"
          value={dayjs(period + '-01')}
          onChange={(_, v) => v && setPeriod(v)}
        />
        {canCreateCapital && (
          <Button
            onClick={() =>
              setTask({
                title: '登记在建采购到货',
                values: {date: businessDate, department: '发酵车间'},
                fields: [
                  {key: 'name', label: '在建项目名称'},
                  {key: 'supplier', label: '设备或工程供应商'},
                  {
                    key: 'department',
                    label: '归属部门',
                    options: state.configuration
                      .filter(r => r.type === 'department' && r.status === '有效')
                      .map(r => ({value: r.content.name, label: r.content.name}))
                  },
                  {key: 'amount', label: '采购合同金额（元）', type: 'money'},
                  dateField,
                  {key: 'evidence', label: '到货签收依据', type: 'text'},
                  {
                    key: 'project',
                    label: '预算项目',
                    required: false,
                    extra: '填写项目时须同时选择该项目已批准的预算版本与预算行，登记即形成预算占用（WP-FIX PUR-20）'
                  },
                  {
                    key: 'budgetVersion',
                    label: '项目预算版本',
                    required: false,
                    options: (state.budgetVersions || [])
                      .filter(r => r.status === '已批准' && r.org === state.organization)
                      .map(r => ({value: r.id, label: `${r.project} · ${r.name}`}))
                  },
                  {
                    key: 'budgetLine',
                    label: '预算行',
                    required: false,
                    options: [
                      ...new Map(
                        (state.budgetVersions || [])
                          .filter(r => r.status === '已批准' && r.org === state.organization)
                          .flatMap(r =>
                            r.lines.map(line => [line.id, {value: line.id, label: `${line.id} · ${line.category}`}])
                          )
                      ).values()
                    ]
                  }
                ],
                apply: (s, v) => assetAction(s, 'capital', v, user)
              })
            }
          >
            登记在建采购
          </Button>
        )}
        {canDepreciate && !preview.some(r => r.status === '待计提') && (
          <Text type="secondary">本期没有待计提折旧的资产</Text>
        )}
        {canDepreciate && (
          <Button
            disabled={!preview.some(r => r.status === '待计提')}
            onClick={() => transact(s => assetAction(s, 'depreciate', {period}, user), 'depreciate')}
          >
            确认本期折旧
          </Button>
        )}
        {canCloseAssetPeriod && (
          <Button onClick={() => transact(s => assetAction(s, 'close', {period}, user), 'close')}>资产子账结账</Button>
        )}
      </div>
      {projectParam && (
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title={`来源定位：在建项目 ${projectParam}`}
          action={<Button onClick={() => navigate('ASSETS')}>查看全部项目</Button>}
        />
      )}
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'capital',
            label: '在建采购与转固',
            children: (
              <Grid
                rows={capitalRows}
                columns={[
                  ['id', '项目编号'],
                  ['name', '在建项目'],
                  ['supplier', '供应商'],
                  ['department', '部门'],
                  ['amount', '采购合同金额', 'money'],
                  ['acceptedAmount', '累计验收金额', 'money'],
                  ['open', '待转固金额', 'money'],
                  ['status', '办理状态', 'status'],
                  ['arrivalDate', '到货日期'],
                  ['arrivalEvidence', '到货依据']
                ]}
                actions={p => (
                  <>
                    {p.status === '待审核' && canApproveCapital(p) && (
                      <Button
                        type="link"
                        onClick={() =>
                          transact(s => assetAction(s, 'approveCapital', {project: p.id}, user), 'approveCapital')
                        }
                      >
                        批准在建采购
                      </Button>
                    )}
                    {['已批准', '在建'].includes(p.status) &&
                      p.remainingAcceptance > 0 &&
                      canAcceptCapital(p) &&
                      (approverBlock(p.reviewer, actor) ? (
                        <Text type="secondary">{approverBlock(p.reviewer, actor)}</Text>
                      ) : (
                        <Button
                          type="link"
                          onClick={() => {
                            const acceptanceRequestId = requestId('CIP-ACCEPT');
                            setTask({
                              title: '登记到货验收',
                              values: {
                                amount: p.remainingAcceptance / 100,
                                date: laterDate(businessDate, p.arrivalDate)
                              },
                              fields: [
                                {
                                  key: 'amount',
                                  label: '本次验收金额（元）',
                                  type: 'money',
                                  max: p.remainingAcceptance / 100
                                },
                                {key: 'date', label: '实际验收日期', type: 'date'},
                                {key: 'evidence', label: '独立验收依据', type: 'text'}
                              ],
                              apply: (s, v) =>
                                assetAction(
                                  s,
                                  'executeCapital',
                                  {project: p.id, ...v, requestId: acceptanceRequestId},
                                  user
                                )
                            });
                          }}
                        >
                          登记到货验收
                        </Button>
                      ))}
                    {p.open > 0 && canCapitalize(p) && (
                      <Button type="link" onClick={() => capitalize(p)}>
                        办理转固
                      </Button>
                    )}
                  </>
                )}
              />
            )
          },
          {
            key: 'cards',
            label: '资产卡片',
            children: (
              <Grid
                rows={state.assetCards
                  .filter(a => recordAllowed(state, actor, a))
                  .map(a => ({...a, net: assetNetValue(a)}))}
                columns={[
                  ['id', '卡片编号'],
                  ['name', '资产名称'],
                  ['department', '使用部门'],
                  ['original', '原值', 'money'],
                  ['depreciation', '累计折旧', 'money'],
                  ['impairment', '减值', 'money'],
                  ['net', '净值', 'money'],
                  ['status', '状态', 'status'],
                  ['source', '转固或变动来源', 'source']
                ]}
                onSource={onSource}
                actions={a =>
                  a.status === '在用' &&
                  canRequestAssetChange(a) && (
                    <>
                      <Button type="link" onClick={() => change(a, '部门变动')}>
                        部门变动
                      </Button>
                      <Button type="link" onClick={() => change(a, '拆分')}>
                        拆分
                      </Button>
                      <Button type="link" onClick={() => change(a, '原值调整')}>
                        原值调整
                      </Button>
                      <Button type="link" onClick={() => change(a, '减值')}>
                        减值
                      </Button>
                      <Button type="link" onClick={() => change(a, '处置')}>
                        处置
                      </Button>
                    </>
                  )
                }
              />
            )
          },
          {
            key: 'requests',
            label: '变动申请与审核',
            children: (
              <Grid
                rows={(state.assetRequests || []).filter(r => recordAllowed(state, actor, r))}
                columns={[
                  ['id', '申请编号'],
                  ['asset', '资产'],
                  ['kind', '变动类型'],
                  ['status', '状态', 'status'],
                  ['date', '日期'],
                  ['cancelReason', '撤回依据']
                ]}
                actions={r => (
                  <>
                    {r.status === '待审核' && canApproveAssetChange(r) && (
                      <>
                        <Button
                          type="link"
                          onClick={() => transact(s => assetAction(s, 'approve', {request: r.id}, user), 'approve')}
                        >
                          批准
                        </Button>
                        <Button
                          type="link"
                          onClick={() =>
                            setTask({
                              title: '驳回资产变动',
                              fields: [reasonField],
                              apply: (s, v) => assetAction(s, 'reject', {request: r.id, ...v}, user)
                            })
                          }
                        >
                          驳回
                        </Button>
                      </>
                    )}
                    {r.status === '已批准' &&
                      canExecuteAssetChange(r) &&
                      (approverBlock(r.reviewer, actor) ? (
                        <Text type="secondary">{approverBlock(r.reviewer, actor)}</Text>
                      ) : (
                        <Button
                          type="link"
                          onClick={() =>
                            transact(
                              s =>
                                assetAction(
                                  s,
                                  'execute',
                                  {request: r.id, requestId: 'ASSET-EXEC-' + r.id + '-V' + (r.version ?? 0)},
                                  user
                                ),
                              'execute'
                            )
                          }
                        >
                          执行变动
                        </Button>
                      ))}
                    {['待审核', '已批准'].includes(r.status) && canWithdrawAssetChange(r) && (
                      <Button
                        type="link"
                        onClick={() =>
                          setTask({
                            title: '撤回资产变动 · ' + r.id,
                            description: '保留原申请与审核记录，不修改资产卡片；撤回后不再阻断资产子账结账。',
                            fields: [reasonField],
                            apply: (s, v) => assetAction(s, 'cancel', {request: r.id, ...v}, user)
                          })
                        }
                      >
                        撤回
                      </Button>
                    )}
                  </>
                )}
              />
            )
          },
          {
            key: 'depreciation',
            label: '折旧明细与试算',
            children: (
              <Grid
                rows={preview}
                columns={[
                  ['id', '资产卡片'],
                  ['name', '名称'],
                  ['department', '部门'],
                  ['original', '原值', 'money'],
                  ['accumulated', '累计折旧', 'money'],
                  ['net', '净值', 'money'],
                  ['amount', '本期应提', 'money'],
                  ['status', '计提状态', 'status']
                ]}
              />
            )
          },
          {
            key: 'department',
            label: '部门折旧汇总',
            children: (
              <Grid
                rows={departments}
                columns={[
                  ['department', '部门'],
                  ['amount', '本期折旧', 'money']
                ]}
              />
            )
          },
          {
            key: 'events',
            label: '卡片变动历史',
            children: (
              <Grid
                rows={state.assetEvents.filter(e => recordAllowed(state, actor, e))}
                columns={[
                  ['id', '记录'],
                  ['asset', '资产'],
                  ['type', '业务'],
                  ['amount', '金额', 'money'],
                  ['period', '期间'],
                  ['reason', '依据'],
                  ['source', '来源']
                ]}
              />
            )
          }
        ]}
      />
    </>
  );
}
