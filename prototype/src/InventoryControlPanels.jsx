import {approverBlock, canAccess, docApprovers, moduleAllowed, operationAllowed, sameActor} from './ui/access.mjs';
// Document panels of the inventory warning rule (F-WARN) and the packaging/container issue (F-PKG): field controls for
// the draft, the frozen trial or check on the review page, and the post tasks that follow the approved document
// (scan, claim, quality review; returns, cleaning, deposit settlement) on its detail and execution pages.
import React, {useState} from 'react';
import {
  Typography,
  Space,
  Button,
  Table,
  Modal,
  Form,
  Input,
  InputNumber,
  DatePicker,
  Alert,
  Descriptions,
  Select
} from 'antd';
import dayjs from 'dayjs';
import {tokens, Status} from '../../design-system/theme.jsx';

import {users} from './erp-store.mjs';
import {fundBalance} from './domain/treasury.mjs';
import {
  warningTypes,
  warningDecisions,
  warningThresholdUnit,
  warningScopes,
  warningOwnerChoices,
  warningAction,
  warningTaskState,
  warningSuperseded
} from './domain/warnings.mjs';
import {
  packageResources,
  packageAction,
  packageLineBalance,
  packagePool,
  packageDepositBalance,
  shipmentOutstanding
} from './domain/packages.mjs';
const {Title, Text} = Typography;
const person = id => users.find(u => u.id === id)?.name || id || '—';
const yuan = cents =>
  (Number(cents || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const uid = () => crypto.randomUUID();
const DateValue = ({value, onChange, ...props}) => (
  <DatePicker
    {...props}
    className="full-control"
    value={value ? dayjs(value) : null}
    onChange={(_, text) => onChange?.(text)}
  />
);
const table = (rows, columns, empty) => (
  <Table
    size="small"
    rowKey="id"
    pagination={false}
    scroll={{x: 'max-content'}}
    dataSource={rows}
    columns={columns}
    locale={{emptyText: empty}}
  />
);

// F-WARN-N01/N02 and F-PKG-N01/N03: header controls whose choices come from configuration, users or source documents.
export function inventoryFieldControl(code, key, {state, document: d, customer}) {
  if (code === 'WARN' && key === '预警类型')
    return (
      <Select
        aria-label="预警类型"
        placeholder="选择一种预警类型"
        options={warningTypes.map(value => ({
          value,
          label:
            value === '到期'
              ? '到期（按批次有效期，不设阈值）'
              : value + '（阈值单位：' + warningThresholdUnit(value) + '）'
        }))}
      />
    );
  if (code === 'WARN' && key === '范围')
    return (
      <Select
        aria-label="范围"
        showSearch
        placeholder="选择仓库或库位"
        options={warningScopes(state, d.org).map(value => ({value, label: value}))}
      />
    );
  if (code === 'WARN' && key === '责任人')
    return (
      <Select
        aria-label="责任人"
        placeholder="选择认领预警任务的仓储执行人"
        options={warningOwnerChoices(state).map(u => ({value: u.name, label: u.name + ' · ' + u.role}))}
      />
    );
  if (code === 'PKG' && key === '原发出单')
    return (
      <Select
        aria-label="原发出单"
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="选择随货发出的销售出库单"
        options={Object.values(state.docs)
          .filter(
            x =>
              x.code === 'SHIP' &&
              x.org === d.org &&
              (!customer || x.fields['客户'] === customer) &&
              ['已批准', '已完成'].includes(x.status)
          )
          .map(x => ({value: x.id, label: x.id + ' · ' + x.fields['客户'] + ' · ' + x.status}))}
      />
    );
  if (code === 'PKG' && key === '押金到账流水')
    return (
      <Select
        aria-label="押金到账流水"
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="已收押金时选择本客户的到账（可不填）"
        options={(state.funds || [])
          .filter(
            f =>
              f.org === d.org &&
              (!customer || f.customer === customer) &&
              (f.purpose !== '押金' || f.depositFor === d.id) &&
              !f.allocated
          )
          .map(f => ({
            value: f.id,
            label: f.id + ' · ' + f.customer + ' · 可用 ' + yuan(fundBalance(state, f).free) + ' 元'
          }))}
      />
    );
  return null;
}
// F-PKG-N01: a container line names a registered 器具 resource; its identity follows the resource.
export function packageResourceInput({state, document: d, line, index, onSelect}) {
  const resources = packageResources(state, d.org);
  return (
    <Select
      aria-label={`包装物 第${index + 1}行`}
      className="full-control control-select"
      showSearch
      optionFilterProp="label"
      placeholder={resources.length ? '选择已登记器具' : '请先在仓储资源登记器具'}
      value={line.name || undefined}
      options={resources.map(r => ({
        value: r.name,
        label: r.name + ' · ' + (r.identity || '身份未登记'),
        disabled: !r.identity
      }))}
      onChange={value => onSelect(value, resources.find(r => r.name === value)?.identity || '')}
    />
  );
}

function WarningPanel({page, state, user, document: d, transact, modules, navigate}) {
  const [task, setTask] = useState(null),
    [form] = Form.useForm(),
    [error, setError] = useState(''),
    decision = Form.useWatch('decision', form);
  const trial = d.warningTrial,
    rule = d.warningRule,
    tasks = (state.warningTasks || []).filter(t => t.rule === d.id);
  const unit = warningThresholdUnit(d.fields['预警类型']);
  const hint = (
    <Alert
      className="inline-error"
      showIcon
      type="info"
      title="预警规则：一种类型一张单，阈值与责任人由业务确认"
      description="临期、呆滞阈值填天数，安全库存填 kg，到期按批次有效期判定不填阈值；系统不提供默认值。提交时按当前库存只读试算命中对象，不冻结、不占用可用量；批准后由执行员启用并扫描，任务由指定责任人认领，再由质量审核员评审交复检、处置或补料。"
    />
  );
  const trialTable = rows =>
    table(
      rows.map((row, index) => ({...row, id: row.object || String(index)})),
      [
        {title: '对象', dataIndex: 'object'},
        {title: '库位/范围', dataIndex: 'location'},
        {title: '观察值', render: (_, row) => row.observed + ' ' + (row.type === '安全库存' ? 'kg' : '天')},
        {title: '阈值', render: (_, row) => (row.threshold == null ? '不设' : row.threshold + ' ' + unit)},
        {title: '依据', dataIndex: 'basis'}
      ],
      '当前库存未命中本规则'
    );
  const trialSection = trial && (
    <section className="surface">
      <Title level={5}>提交时试算（只读）</Title>
      <Text type="secondary">
        试算基准日 {trial.asOf} · 命中 {trial.rows.length} 项{trial.note ? ' · ' + trial.note : ''}
      </Text>
      {trialTable(trial.rows)}
    </section>
  );
  if (page === 'C') return d.status === '已退回' || !trial ? hint : null;
  if (page === 'A') {
    const replaced = warningSuperseded(state, d);
    return (
      <>
        {trialSection}
        <section className="surface">
          <Title level={5}>版本替代</Title>
          <Text>
            {replaced.length
              ? '批准并启用后将替代现行版本：' + replaced.map(o => o.id).join('、')
              : '同类型同范围暂无现行版本，本版本启用后即为现行规则'}
          </Text>
        </section>
      </>
    );
  }
  if (!rule)
    return d.status === '已批准' ? (
      <>
        {trialSection}
        <Alert
          className="inline-error"
          showIcon
          type="info"
          title="规则已批准，待执行员启用"
          description="启用即生效并按启用日扫描建立预警任务；同类型同范围的现行版本将被替代。已批准未启用的版本可由经办人撤回。"
        />
      </>
    ) : (
      trialSection || null
    );
  const canScan =
    canAccess(user, [
      ['roles', () => ['执行员']],
      ['operations', () => 'execute'],
      ['modules', () => 'WARN']
    ]) && !approverBlock(docApprovers(d), user);
  const scanBlock =
    rule.status !== '有效'
      ? '规则版本已被 ' + (rule.supersededBy || '新版本') + ' 替代，不再扫描'
      : user.role !== '执行员'
        ? '预警扫描须由仓储执行员办理'
        : approverBlock(docApprovers(d), user) || (!canScan ? '当前授权不允许执行' : '');
  const claimBlock = t =>
    !canAccess(user, [
      ['roles', () => ['执行员']],
      ['sameAs', () => t.owner]
    ])
      ? '须由责任人 ' + person(t.owner) + ' 认领'
      : approverBlock(docApprovers(d), user) || '';
  const reviewBlock = t =>
    !canAccess(user, [
      ['roles', () => ['审核员']],
      ['operations', () => 'approve']
    ])
      ? '须由质量审核员评审'
      : !canAccess(user, [
            ['differentFrom', () => t.claim?.by],
            ['differentFrom', () => d.maker]
          ])
        ? '认领人或规则经办人不能评审'
        : '';
  const run = async (fn, operation) => {
    setError('');
    let failure;
    const ok = await transact(s => {
      try {
        return fn(s);
      } catch (e) {
        failure = e.message;
        throw e;
      }
    }, operation);
    if (ok) setTask(null);
    else setError(failure || '办理未完成，输入已保留');
    return ok;
  };
  const open = (kind, t) => {
    setError('');
    form.resetFields();
    form.setFieldsValue(
      kind === 'scan'
        ? {asOf: [state.accessDate, d.date].filter(Boolean).sort().at(-1)}
        : {
            date: [state.accessDate, t.asOf, t.claim?.on].filter(Boolean).sort().at(-1),
            decision: undefined,
            qty: null,
            reason: ''
          }
    );
    setTask({kind, task: t, requestId: uid()});
  };
  const submit = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    if (task.kind === 'scan')
      await run(
        s => warningAction(s, 'scan', {document: d.id, asOf: values.asOf, requestId: task.requestId}, user, modules),
        'warningScan'
      );
    else
      await run(
        s => warningAction(s, 'decide', {task: task.task.id, ...values, requestId: task.requestId}, user, modules),
        'warningReview'
      );
  };
  const rows = tasks.map(t => ({...t, status: warningTaskState(state, t)}));
  return (
    <section className="surface">
      <div className="section-title">
        <div>
          <Title level={5}>预警规则版本与任务</Title>
          <Text type="secondary">
            任务按规则版本与对象唯一；重复扫描不新增。到期批次扫描时冻结在库范围，不能在库存管理直接解除；复检不延长原标签有效期。
          </Text>
        </div>
        <Space wrap>
          {scanBlock ? <Text type="secondary">{scanBlock}</Text> : null}
          <Button disabled={!!scanBlock} onClick={() => open('scan')}>
            运行扫描
          </Button>
        </Space>
      </div>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'status', label: '版本状态', children: <Status value={rule.status} />},
          {key: 'enabled', label: '启用', children: person(rule.enabledBy) + ' · ' + rule.enabledOn},
          {key: 'owner', label: '任务责任人', children: person(rule.owner)},
          {key: 'replaced', label: '替代的旧版本', children: rule.supersedes?.join('、') || '无'},
          {key: 'by', label: '被替代', children: rule.supersededBy || '—'},
          {key: 'scans', label: '扫描次数', children: (state.warningScans || []).filter(r => r.rule === d.id).length}
        ]}
      />
      {error && !task && <Alert className="inline-error" type="error" showIcon title={error} />}
      {table(
        rows,
        [
          {
            title: '任务与对象',
            render: (_, t) => (
              <Space orientation="vertical" size={0}>
                <Text>{t.object}</Text>
                <Text type="secondary">
                  {t.id}
                  {t.occurrence > 1 ? ' · 第' + t.occurrence + '次命中' : ''}
                </Text>
              </Space>
            )
          },
          {title: '依据', dataIndex: 'basis', width: tokens.columns.narrative},
          {title: '状态', dataIndex: 'status', render: value => <Status value={value} />},
          {title: '认领人', render: (_, t) => (t.claim ? person(t.claim.by) + ' · ' + t.claim.on : '—')},
          {
            title: '交接单',
            render: (_, t) =>
              t.handoff ? (
                <Button type="link" onClick={() => navigate(t.handoff.code, 'D', t.handoff.id)}>
                  {t.handoff.id} · {state.docs[t.handoff.id]?.status || '不可见'}
                </Button>
              ) : t.reviews?.at(-1)?.decision === '关闭' ? (
                '已关闭：' + t.reviews.at(-1).reason
              ) : (
                '—'
              )
          },
          {
            title: '操作',
            render: (_, t) =>
              t.status === '待认领' ? (
                claimBlock(t) ? (
                  <Text type="secondary">{claimBlock(t)}</Text>
                ) : (
                  <Button
                    type="link"
                    onClick={() =>
                      run(s => warningAction(s, 'claim', {task: t.id, requestId: uid()}, user, modules), 'warningClaim')
                    }
                  >
                    认领任务
                  </Button>
                )
              ) : t.status === '待质量评审' ? (
                reviewBlock(t) ? (
                  <Text type="secondary">{reviewBlock(t)}</Text>
                ) : (
                  <Button type="link" onClick={() => open('decide', t)}>
                    评审复检或处置
                  </Button>
                )
              ) : (
                '—'
              )
          }
        ],
        '规则启用后尚无命中对象'
      )}
      {trialSection && (
        <details>
          <summary>提交时试算</summary>
          {trialTable(trial.rows)}
        </details>
      )}
      <Modal
        className="business-operation-modal"
        centered
        forceRender
        title={task?.kind === 'scan' ? '运行扫描' : '评审复检或处置 · ' + (task?.task?.object || '')}
        open={!!task}
        onCancel={() => setTask(null)}
        onOk={submit}
        okText={task?.kind === 'scan' ? '运行扫描' : '确认评审'}
        cancelText="取消"
        width={tokens.overlay.standard}
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        <Form form={form} layout="vertical">
          {task?.kind === 'scan' ? (
            <Form.Item name="asOf" label="扫描基准日" rules={[{required: true, message: '请选择扫描基准日'}]}>
              <DateValue />
            </Form.Item>
          ) : (
            <>
              <Alert
                className="inline-error"
                showIcon
                type="info"
                title={task?.task?.basis || ''}
                description="交复检生成复检单（不带新有效期）；交处置生成不合格品处置单，处置数量由评审人录入；交补料仅限安全库存，需求数量由评审人录入；关闭须写明依据，到期批次仍有库存时不能关闭。"
              />
              <Form.Item name="decision" label="评审结论" rules={[{required: true, message: '请选择评审结论'}]}>
                <Select
                  options={warningDecisions
                    .filter(value =>
                      task?.task?.type === '安全库存' ? ['交补料', '关闭'].includes(value) : value !== '交补料'
                    )
                    .map(value => ({value, label: value}))}
                />
              </Form.Item>
              {['交处置', '交补料'].includes(decision) && (
                <Form.Item
                  name="qty"
                  label={decision === '交处置' ? '处置数量 kg' : '补料需求数量 kg'}
                  rules={[{required: true, message: '请填写数量'}]}
                >
                  <InputNumber className="full-control" min={0} precision={6} />
                </Form.Item>
              )}
              <Form.Item name="date" label="评审日期" rules={[{required: true}]}>
                <DateValue />
              </Form.Item>
              <Form.Item name="reason" label="评审依据" rules={[{required: true, message: '请填写评审依据'}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>
    </section>
  );
}

function PackagePanel({page, state, user, document: d, transact, navigate}) {
  const [task, setTask] = useState(null),
    [form] = Form.useForm(),
    [error, setError] = useState('');
  const issue = d.packageIssue,
    check = d.packageCheck;
  const poolRows = packageResources(state, d.org)
    .filter(r => r.identity === '周转')
    .map(r => ({id: r.name, name: r.name, ...packagePool(state, r.name, d.org)}));
  const poolTable = table(
    poolRows,
    [
      {title: '周转器具', dataIndex: 'name'},
      {title: '已清洗可回用', dataIndex: 'available'},
      {title: '回收待清洗', dataIndex: 'pendingCleaning'},
      {title: '累计破损', dataIndex: 'damaged'}
    ],
    '尚未登记周转器具'
  );
  if (page === 'C')
    return (
      <>
        <Alert
          className="inline-error"
          showIcon
          type="info"
          title="器具发出：身份随器具档案，押金与计租依据按合同录入"
          description="包装物取自仓储资源（资源类型：器具）档案，一次性或周转身份随档案带出、不可手改。回用器具只能使用已回收并确认清洗的件数；新启用器具须写明包装质量依据。周转器具须按合同填写押金金额（无押金填 0）、计租依据和退还方式，系统不设默认，审批后锁定。回收与押金核销在发出后于本单分次办理。"
        />
        {poolRows.length > 0 && (
          <section className="surface">
            <Title level={5}>周转器具可回用数量</Title>
            {poolTable}
          </section>
        )}
      </>
    );
  const checkSection = check && (
    <section className="surface">
      <Title level={5}>系统核对：在外数量与押金来源</Title>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'ship', label: '原发出单', children: check.ship},
          {
            key: 'deposit',
            label: '押金金额',
            children: check.deposit ? yuan(check.deposit.amount) + ' 元' : '不适用（一次性包装）'
          },
          {key: 'source', label: '押金来源', children: check.deposit?.source || '—'}
        ]}
      />
      {table(
        check.lines.map(l => ({
          ...l,
          id: l.line,
          before: check.outstanding[l.name]?.before ?? '—',
          after: check.outstanding[l.name]?.after ?? '—'
        })),
        [
          {title: '包装物', dataIndex: 'name'},
          {title: '身份', dataIndex: 'identity'},
          {title: '来源', dataIndex: 'source'},
          {title: '发出数', dataIndex: 'sent'},
          {title: '客户在外（发出前）', dataIndex: 'before'},
          {title: '客户在外（发出后）', dataIndex: 'after'},
          {title: '包装质量依据', dataIndex: 'quality'}
        ],
        ''
      )}
    </section>
  );
  if (page === 'A' || !issue)
    return (
      <>
        {checkSection}
        {!issue && d.status === '已批准' && (
          <Alert
            className="inline-error"
            showIcon
            type="info"
            title="押金与计租依据已确认，待仓储执行员确认器具实际发出"
            description="确认发出时重新核对回用器具的清洗可用数和押金到账；已批准未发出的单据可由经办人撤回。"
          />
        )}
      </>
    );
  const deposit = packageDepositBalance(state, d),
    returns = (state.packageReturns || []).filter(r => r.source === d.id),
    settlements = (state.depositSettlements || []).filter(r => r.source === d.id);
  const warehouseBlock = !canAccess(user, [
    ['roles', () => ['执行员']],
    ['operations', () => 'execute']
  ])
    ? '回收与清洗须由仓储执行员办理'
    : approverBlock(docApprovers(d), user) || '';
  const settleBlock = !canAccess(user, [
    ['roles', () => ['记账员']],
    ['operations', () => 'execute']
  ])
    ? '押金核销须由往来会计（记账员）办理'
    : !returns.length
      ? '尚无回收记录'
      : deposit.balance <= 0
        ? '押金余额为 0'
        : returns.some(r => sameActor(r.executor, user.id))
          ? '回收验收人不能核销押金'
          : '';
  const run = async (fn, operation) => {
    setError('');
    let failure;
    const ok = await transact(s => {
      try {
        return fn(s);
      } catch (e) {
        failure = e.message;
        throw e;
      }
    }, operation);
    if (ok) setTask(null);
    else setError(failure || '办理未完成，输入已保留');
    return ok;
  };
  const latest = (...dates) => dates.filter(Boolean).sort().at(-1);
  const open = (kind, extra = {}) => {
    setError('');
    form.resetFields();
    form.setFieldsValue({
      date: latest(
        state.accessDate,
        issue.date,
        kind === 'clean' ? extra.row.date : kind === 'settle' ? latest(...returns.map(r => r.date)) : null
      ),
      ...(kind === 'return'
        ? {received: null, damaged: 0, evidence: ''}
        : kind === 'clean'
          ? {evidence: ''}
          : {refund: null, deduction: null, number: '', fund: undefined, reason: ''})
    });
    setTask({kind, ...extra, requestId: uid()});
  };
  const submit = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const payload = {document: d.id, requestId: task.requestId, ...values};
    if (task.kind === 'return')
      await run(s => packageAction(s, 'return', {...payload, line: task.line.line}, user), 'packageReturn');
    else if (task.kind === 'clean')
      await run(s => packageAction(s, 'clean', {...payload, return: task.row.id}, user), 'packageClean');
    else await run(s => packageAction(s, 'settle', payload, user), 'packageSettle');
  };
  const lineRows = issue.lines.map(l => ({
    ...l,
    id: l.line,
    ...(l.identity === '周转'
      ? packageLineBalance(state, d, l)
      : {received: '—', damaged: '—', outstanding: '—', pendingCleaning: '—'})
  }));
  const shipment = shipmentOutstanding(state, issue.ship, d.org);
  const instruction = r => (state.paymentInstructions || []).find(i => i.id === r.instruction);
  return (
    <section className="surface">
      <div className="section-title">
        <div>
          <Title level={5}>器具在外、回收与押金</Title>
          <Text type="secondary">
            原发出单 {issue.ship} · 发出 {issue.date} · 执行 {person(issue.executedBy)}
            。回收可分次登记，不超过在外数；完好件确认清洗后才可回用。
          </Text>
        </div>
        <Status value={d.status} />
      </div>
      {error && !task && <Alert className="inline-error" type="error" showIcon title={error} />}
      {table(
        lineRows,
        [
          {title: '包装物', dataIndex: 'name'},
          {title: '身份', dataIndex: 'identity'},
          {title: '来源', dataIndex: 'source'},
          {title: '发出', dataIndex: 'sent'},
          {title: '完好回收', dataIndex: 'received'},
          {title: '破损', dataIndex: 'damaged'},
          {title: '在外', dataIndex: 'outstanding'},
          {title: '待清洗', dataIndex: 'pendingCleaning'},
          {
            title: '操作',
            render: (_, l) =>
              l.identity !== '周转' ? (
                '一次性不回收'
              ) : !(l.outstanding > 0) ? (
                '—'
              ) : warehouseBlock ? (
                <Text type="secondary">{warehouseBlock}</Text>
              ) : (
                <Button type="link" onClick={() => open('return', {line: l})}>
                  登记回收
                </Button>
              )
          }
        ],
        ''
      )}
      {Object.keys(shipment).length > 0 && (
        <Text type="secondary">
          同一原发出单 {issue.ship} 在外合计：
          {Object.entries(shipment)
            .map(([name, n]) => name + ' ' + n + ' 件')
            .join('；')}
        </Text>
      )}
      <Title level={5}>回收与清洗记录</Title>
      {table(
        returns,
        [
          {title: '回收记录', dataIndex: 'id'},
          {title: '日期', dataIndex: 'date'},
          {title: '包装物', dataIndex: 'package'},
          {title: '完好', dataIndex: 'received'},
          {title: '破损', dataIndex: 'damaged'},
          {title: '验收依据', dataIndex: 'evidence'},
          {title: '验收人', render: (_, r) => person(r.executor)},
          {
            title: '清洗',
            render: (_, r) =>
              r.cleaning ? (
                '已清洗 ' + r.cleaning.date + ' · ' + r.cleaning.evidence
              ) : !(r.received > 0) ? (
                '无完好件'
              ) : warehouseBlock ? (
                <Text type="secondary">待清洗 · {warehouseBlock}</Text>
              ) : (
                <Button type="link" onClick={() => open('clean', {row: r})}>
                  确认清洗
                </Button>
              )
          }
        ],
        '尚无回收记录'
      )}
      <div className="section-title">
        <Title level={5}>押金核销</Title>
        <Space wrap>
          {settleBlock ? <Text type="secondary">{settleBlock}</Text> : null}
          <Button disabled={!!settleBlock} onClick={() => open('settle')}>
            确认退款或破损扣款
          </Button>
          <Button onClick={() => navigate('FUNDS', 'L')}>收付款管理</Button>
        </Space>
      </div>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'amount', label: '合同押金', children: yuan(deposit.amount) + ' 元'},
          {key: 'fund', label: '押金到账流水', children: deposit.fund || '未关联'},
          {key: 'refunded', label: '已退款（银行成功）', children: yuan(deposit.refunded) + ' 元'},
          {key: 'flight', label: '在途退款', children: yuan(deposit.inFlight) + ' 元'},
          {key: 'deducted', label: '破损扣款', children: yuan(deposit.deducted) + ' 元'},
          {key: 'balance', label: '押金余额', children: yuan(deposit.balance) + ' 元'}
        ]}
      />
      {deposit.released > 0 && (
        <Alert
          className="inline-error"
          showIcon
          type="warning"
          title={'有 ' + yuan(deposit.released) + ' 元退款指令失败、被驳回或撤销，押金余额已恢复'}
          description="请核对原指令结果后重新确认退款；结果未知的指令须先在收付款管理查询，不能另发退款。"
        />
      )}
      {table(
        settlements.map(r => ({
          ...r,
          instructionText: r.instruction
            ? (instruction(r)?.number || r.number) + ' · ' + (instruction(r)?.status || '不可见')
            : '—'
        })),
        [
          {title: '核销记录', dataIndex: 'id'},
          {title: '日期', dataIndex: 'date'},
          {title: '退款', render: (_, r) => yuan(r.refund)},
          {title: '扣款', render: (_, r) => yuan(r.deduction)},
          {title: '退款指令', dataIndex: 'instructionText'},
          {title: '依据', dataIndex: 'reason'},
          {title: '扣款记账', render: (_, r) => r.deductionAccounting || '—'},
          {title: '记账员', render: (_, r) => person(r.by)}
        ],
        '尚无押金核销'
      )}
      <Modal
        className="business-operation-modal"
        centered
        forceRender
        title={
          task?.kind === 'return'
            ? '登记回收 · ' + task.line.name
            : task?.kind === 'clean'
              ? '确认清洗 · ' + task.row.id
              : '确认退款或破损扣款'
        }
        open={!!task}
        onCancel={() => setTask(null)}
        onOk={submit}
        okText="确认"
        cancelText="取消"
        width={tokens.overlay.standard}
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        <Form form={form} layout="vertical">
          {task?.kind === 'return' && (
            <>
              <Alert
                className="inline-error"
                showIcon
                type="info"
                title={'当前在外 ' + task.line.outstanding + ' 件'}
                description="完好件进入待清洗，确认清洗后才可回用；破损件不再回用，破损扣款由往来会计按合同确认。"
              />
              <Form.Item
                name="received"
                label="完好回收件数"
                rules={[{required: true, message: '请填写完好件数（无则填 0）'}]}
              >
                <InputNumber className="full-control" min={0} precision={0} />
              </Form.Item>
              <Form.Item name="damaged" label="破损件数" rules={[{required: true}]}>
                <InputNumber className="full-control" min={0} precision={0} />
              </Form.Item>
            </>
          )}
          {task?.kind === 'settle' && (
            <>
              <Alert
                className="inline-error"
                showIcon
                type="info"
                title={'押金余额 ' + yuan(deposit.balance) + ' 元（在途退款已占用）'}
                description="退款生成客户退款指令，由收付款管理的审核员批准、出纳按模拟银行执行；结果未知先查询原指令。扣款金额按合同由往来会计录入，扣款科目待企业确认，原型不生成扣款凭证。"
              />
              <Form.Item name="refund" label="退款金额（元）">
                <InputNumber className="full-control" min={0} precision={2} />
              </Form.Item>
              <Form.Item name="deduction" label="破损扣款金额（元）">
                <InputNumber className="full-control" min={0} precision={2} />
              </Form.Item>
              <Form.Item name="number" label="退款指令号（有退款时填写，唯一）">
                <Input />
              </Form.Item>
              {!deposit.fund && (
                <Form.Item name="fund" label="押金到账流水（有退款时选择）">
                  {inventoryFieldControl('PKG', '押金到账流水', {state, document: d, customer: issue.customer})}
                </Form.Item>
              )}
            </>
          )}
          <Form.Item name="date" label="办理日期" rules={[{required: true}]}>
            <DateValue />
          </Form.Item>
          <Form.Item
            name={task?.kind === 'settle' ? 'reason' : 'evidence'}
            label={
              task?.kind === 'return' ? '回收验收依据' : task?.kind === 'clean' ? '清洗及包装质量验收依据' : '核销依据'
            }
            rules={[{required: true, message: '请填写依据'}]}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </section>
  );
}

// page: C draft editor, A review page, D detail, E execution page.
export function InventoryControlPanel(props) {
  if (props.document?.code === 'WARN') return <WarningPanel {...props} />;
  if (props.document?.code === 'PKG') return <PackagePanel {...props} />;
  return null;
}
