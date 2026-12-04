import CountBlindPanel from './CountBlindPanel.jsx';
import {canAccess, moduleAllowed, operationAllowed, sameActor} from './ui/access.mjs';
import React, {useEffect, useState} from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Descriptions,
  Empty,
  Input,
  InputNumber,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from 'antd';
import {tokens} from '../../design-system/theme.jsx';

import {editable, users} from './erp-store.mjs';
import {calculateTankCheck, requireTankCheck, tankFlowDirections, tankContHandoff} from './domain/tank.mjs';
import {
  externalWarehouses,
  externalSourceRows,
  validateExternalReceipt,
  externalBusinessPending
} from './domain/third-party-storage.mjs';
import {countScopeVisibleCandidates, countSelectionDraft, countObjectTypes} from './domain/count-scope.mjs';
import {countDifferenceSummary, countQuotaNote} from './domain/inventory-controls.mjs';

// G-GAP-60 panels on the document pages: 罐区计量 (F-TANK-N01/N02/N03/N06), 外仓回执与三方对账 (F-3PL-N01/N02/N05/N06) and
// 盘点方式 (F-COUNT-N02/N06). Every action goes through the document command of erp-store.mjs.
const {Text, Title} = Typography;
const kg = value =>
  value == null || value === '' ? '—' : Number(value).toLocaleString('zh-CN', {maximumFractionDigits: 6}) + ' kg';
const table = {
  size: 'small',
  pagination: false,
  scroll: {x: 'max-content'},
  locale: {emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无记录" />}
};
const person = (state, id) => users.find(user => user.id === id)?.name || id || '—';
const newRequest = () => crypto.randomUUID();
const attempt = fn => {
  try {
    return {value: fn()};
  } catch (error) {
    return {error: error.message};
  }
};

export function StorageControlPanel(props) {
  const code = props.document?.code;
  if (code === 'TANK') return <TankMeasurementPanel {...props} />;
  if (code === '3PL') return <ExternalStoragePanel {...props} />;
  if (code === 'COUNT')
    return props.document.countContractVersion ? (
      <>
        {!props.document.blindProjection && <CountMethodPanel {...props} />}
        <CountBlindPanel {...props} />
      </>
    ) : (
      <CountMethodPanel {...props} />
    );
  return null;
}

function TankMeasurementPanel({state, document: d, user, mode, draft, onDraft, onAction, onOpen}) {
  const draftable = mode === 'edit' && editable(d) && sameActor(d.maker, user.id) && draft;
  const readings = draftable ? draft.readings : d.tankReadings || [],
    flows = draftable ? draft.flows : d.concurrentFlows || [];
  const preview = attempt(() => calculateTankCheck({...d, tankReadings: readings, concurrentFlows: flows}));
  const frozen = d.tankCheck,
    current = frozen ? attempt(() => requireTankCheck(d)) : null;
  const execution = d.tankExecution,
    measurement = (state.tankMeasurements || []).find(r => r.document === d.id);
  const [requestId, setRequestId] = useState(newRequest),
    [pipeQty, setPipeQty] = useState(null),
    [reviewedAt, setReviewedAt] = useState(''),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setRequestId(newRequest());
    setError('');
    setPipeQty(null);
    setReviewedAt('');
    setReason('');
  }, [d.version]);
  const reviewBlock =
    d.status !== '待计量复核'
      ? ''
      : user.role !== '审核员'
        ? '须由审核员办理计量复核'
        : !canAccess(user, [
              ['operations', () => 'approve'],
              ['modules', () => 'TANK']
            ])
          ? '当前授权不允许复核'
          : sameActor(user.id, d.maker)
            ? '经办人不能复核本人提交的计量'
            : sameActor(user.id, execution?.executedBy)
              ? '执行人不能复核本人记录的移动'
              : '';
  const setReading = (index, key, value) =>
    onDraft({...draft, readings: draft.readings.map((row, i) => (i === index ? {...row, [key]: value ?? ''} : row))});
  const setFlow = (index, key, value) =>
    onDraft({...draft, flows: draft.flows.map((row, i) => (i === index ? {...row, [key]: value ?? ''} : row))});
  const flowSources = Object.values(state.docs).filter(
    o =>
      o.org === d.org &&
      o.id !== d.id &&
      !['草稿', '已退回', '已取消'].includes(o.status) &&
      ['RCV', 'ISS', 'FIN', 'SHIP', 'RET', 'MOV', 'TANK', 'CONT', 'RECOV', 'OUT', 'ENV', 'EXEC'].includes(o.code)
  );
  const number = (row, index, key, label, precision = 6) =>
    draftable ? (
      <InputNumber
        aria-label={`${row.tank}${row.phase} ${label}`}
        className="full-control"
        precision={precision}
        value={row[key] === '' ? null : row[key]}
        onChange={value => setReading(index, key, value)}
      />
    ) : row[key] === '' ? (
      '—'
    ) : (
      row[key]
    );
  const textCell = (row, index, key, label) =>
    draftable ? (
      <Input
        aria-label={`${row.tank}${row.phase} ${label}`}
        value={row[key]}
        onChange={event => setReading(index, key, event.target.value)}
      />
    ) : (
      row[key] || '—'
    );
  const massOf = row => preview.value?.rows.find(r => r.tank === row.tank && r.phase === row.phase);
  const result = frozen && mode !== 'edit' ? frozen : preview.value;
  async function review() {
    setBusy(true);
    setError('');
    try {
      const ok = await onAction('reviewTank', {requestId, pipeQty, reviewedAt, reason});
      if (!ok) setError('计量复核未完成，请核对提示后重试；同一次复核将沿用原办理标识。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface">
      <Title level={5}>罐区计量</Title>
      <Alert
        showIcon
        type="info"
        title="读数由罐区操作员逐行登记，核差在提交时由系统计算并冻结"
        description="液位、温度与密度按同一读数时间成对登记；罐容表体积与修正系数按企业罐容表和修正方法录入。原型不内置罐容表、修正公式或差异容差，缺项不能提交；液位计与 DCS 自动采集未连接。入罐量＝目标罐净增加＋同期出－其他入，出罐量对称计算，对照差进入在管待复核，不记损耗。"
      />
      <Title level={5}>作业前后读数</Title>
      <Table
        {...table}
        rowKey="id"
        dataSource={readings}
        columns={[
          {title: '罐别', dataIndex: 'tank'},
          {title: '时点', dataIndex: 'phase'},
          {
            title: '读数时间',
            width: tokens.columns.document,
            render: (_, row, index) =>
              draftable ? (
                <Input
                  type="datetime-local"
                  aria-label={`${row.tank}${row.phase} 读数时间`}
                  value={row.readAt}
                  onChange={event => setReading(index, 'readAt', event.target.value)}
                />
              ) : (
                row.readAt || '—'
              )
          },
          {
            title: '液位 m',
            width: tokens.columns.value,
            render: (_, row, index) => number(row, index, 'level', '液位', 4)
          },
          {
            title: '温度 ℃',
            width: tokens.columns.value,
            render: (_, row, index) => number(row, index, 'temperature', '温度', 2)
          },
          {
            title: '密度 kg/m³',
            width: tokens.columns.value,
            render: (_, row, index) => number(row, index, 'density', '密度', 3)
          },
          {
            title: '罐容表体积 m³',
            width: tokens.columns.value,
            render: (_, row, index) => number(row, index, 'volume', '罐容表体积')
          },
          {
            title: '修正系数',
            width: tokens.columns.value,
            render: (_, row, index) => number(row, index, 'factor', '修正系数')
          },
          {
            title: '液位计编号',
            width: tokens.columns.item,
            render: (_, row, index) => textCell(row, index, 'meter', '液位计编号')
          },
          {
            title: '罐容表版本',
            width: tokens.columns.item,
            render: (_, row, index) => textCell(row, index, 'tableVersion', '罐容表版本')
          },
          {title: '修正后质量', align: 'right', render: (_, row) => kg(massOf(row)?.mass)}
        ]}
      />
      <Title level={5}>同期其他流量</Title>
      <Table
        {...table}
        rowKey="id"
        dataSource={flows}
        columns={[
          {
            title: '所属罐',
            render: (_, row, index) =>
              draftable ? (
                <Select
                  aria-label={'同期流量所属罐 ' + (index + 1)}
                  className="full-control"
                  value={row.tank || undefined}
                  onChange={value => setFlow(index, 'tank', value)}
                  options={['来源罐', '目标罐'].map(value => ({value, label: value}))}
                />
              ) : (
                row.tank
              )
          },
          {
            title: '方向',
            render: (_, row, index) =>
              draftable ? (
                <Select
                  aria-label={'同期流量方向 ' + (index + 1)}
                  className="full-control"
                  value={row.direction || undefined}
                  onChange={value => setFlow(index, 'direction', value)}
                  options={tankFlowDirections.map(value => ({value, label: value}))}
                />
              ) : (
                row.direction
              )
          },
          {
            title: '数量 kg',
            align: 'right',
            render: (_, row, index) =>
              draftable ? (
                <InputNumber
                  aria-label={'同期流量数量 ' + (index + 1)}
                  className="full-control"
                  min={0}
                  precision={6}
                  value={row.qty === '' ? null : row.qty}
                  onChange={value => setFlow(index, 'qty', value)}
                />
              ) : (
                kg(row.qty)
              )
          },
          {
            title: '来源单据',
            width: tokens.columns.document,
            render: (_, row, index) =>
              draftable ? (
                <Select
                  aria-label={'同期流量来源单据 ' + (index + 1)}
                  className="full-control"
                  showSearch
                  allowClear
                  value={row.source || undefined}
                  onChange={value => setFlow(index, 'source', value)}
                  options={flowSources.map(o => ({value: o.id, label: o.id + ' · ' + o.status}))}
                />
              ) : row.source ? (
                <Button type="link" onClick={() => onOpen(state.docs[row.source]?.code, 'D', row.source)}>
                  {row.source}
                </Button>
              ) : (
                '—'
              )
          },
          {
            title: '说明',
            render: (_, row, index) =>
              draftable ? (
                <Input
                  aria-label={'同期流量说明 ' + (index + 1)}
                  value={row.note}
                  onChange={event => setFlow(index, 'note', event.target.value)}
                />
              ) : (
                row.note || '—'
              )
          },
          ...(draftable
            ? [
                {
                  title: '',
                  render: (_, row, index) => (
                    <Button
                      type="link"
                      onClick={() => onDraft({...draft, flows: draft.flows.filter((_, i) => i !== index)})}
                    >
                      移除
                    </Button>
                  )
                }
              ]
            : [])
        ]}
      />
      {draftable && (
        <Button
          className="add-line"
          type="dashed"
          onClick={() =>
            onDraft({
              ...draft,
              flows: [
                ...draft.flows,
                {id: 'F' + crypto.randomUUID().slice(0, 8), tank: '', direction: '', qty: '', source: '', note: ''}
              ]
            })
          }
        >
          添加同期流量
        </Button>
      )}
      <Title level={5}>
        {frozen && mode !== 'edit' ? '提交时冻结的核差结果' : '核差试算（提交时由系统重算并冻结）'}
      </Title>
      {result ? (
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'sourceNet', label: '来源罐净减少', children: kg(result.sourceNet)},
            {
              key: 'sourceFlows',
              label: '来源罐同期其他入 / 出',
              children: kg(result.sourceOtherIn) + ' / ' + kg(result.sourceOtherOut)
            },
            {key: 'sourceOut', label: '出罐量', children: kg(result.sourceOut)},
            {key: 'targetNet', label: '目标罐净增加', children: kg(result.targetNet)},
            {
              key: 'targetFlows',
              label: '目标罐同期出 / 其他入',
              children: kg(result.targetOtherOut) + ' / ' + kg(result.targetOtherIn)
            },
            {key: 'targetIn', label: '入罐量', children: kg(result.targetIn)},
            {key: 'difference', label: '对照差（进入在管待复核）', children: kg(result.difference)},
            {key: 'correction', label: '修正量合计', children: kg(result.correction)},
            ...(frozen && mode !== 'edit'
              ? [
                  {key: 'main', label: '计量主源确认量', children: frozen.mainSource + ' ' + kg(frozen.confirmedQty)},
                  {
                    key: 'basis',
                    label: '冻结依据',
                    children: current?.error ? (
                      <Text type="danger">{current.error}</Text>
                    ) : (
                      '与当前读数、同期流量和明细一致'
                    )
                  }
                ]
              : [])
          ]}
        />
      ) : (
        <Alert type="warning" showIcon title="读数尚不完整，无法试算" description={preview.error} />
      )}
      {d.status === '已退回' && frozen && (
        <Text type="secondary">上次提交的核差结果已随退回失效，重新提交时按当前读数重算。</Text>
      )}
      {execution && (
        <>
          <Title level={5}>两端实际移动</Title>
          <Table
            {...table}
            rowKey="id"
            dataSource={execution.lines}
            columns={[
              {title: '来源批次', dataIndex: 'batch'},
              {title: '调出', dataIndex: 'out', align: 'right', render: kg},
              {title: '目标罐批次', dataIndex: 'target'},
              {title: '入罐', dataIndex: 'targetQty', align: 'right', render: kg},
              {title: '在管批次', dataIndex: 'pipe', render: v => v || '—'},
              {title: '在管待复核', dataIndex: 'pipeQty', align: 'right', render: kg},
              {title: '复核后并入', dataIndex: 'landed', render: v => (v ? kg(v.qty) + ' → ' + v.target : '—')}
            ]}
          />
          <Text type="secondary">
            执行人 {person(state, execution.executedBy)} · {execution.executedOn} · 在管库位 {execution.pipeLocation}
          </Text>
        </>
      )}
      {d.status === '待计量复核' && (
        <div className="pre-unload-decision">
          <Alert
            showIcon
            type="warning"
            title="两端移动已记录，待独立计量复核"
            description="由不同于经办人与执行人的审核员核对两端读数、实际移动与在管量。复核在管量等于待核在管量时确认、在管量连同价值并入目标罐批次并形成计量记录；不一致时登记为差异未明的业务异常，单据保持待复核，不直接记损耗。"
          />
          {reviewBlock ? (
            <Text type="secondary">{reviewBlock}</Text>
          ) : (
            <Space orientation="vertical" size="middle" style={{width: '100%'}}>
              <label>
                复核在管量 kg（待核 {kg(execution?.pipeQty)}）
                <InputNumber
                  aria-label="复核在管量"
                  className="full-control"
                  min={0}
                  precision={6}
                  value={pipeQty}
                  onChange={setPipeQty}
                />
              </label>
              <label>
                复核时间
                <Input
                  type="datetime-local"
                  aria-label="计量复核时间"
                  value={reviewedAt}
                  onChange={event => setReviewedAt(event.target.value)}
                />
              </label>
              <label>
                复核依据
                <Input.TextArea
                  aria-label="计量复核依据"
                  rows={3}
                  value={reason}
                  onChange={event => setReason(event.target.value)}
                  placeholder="填写两端读数、在管容积与核对记录"
                />
              </label>
              <Button
                type="primary"
                loading={busy}
                disabled={pipeQty == null || !reviewedAt || !reason.trim()}
                onClick={review}
              >
                计量复核
              </Button>
              {error && <Text type="danger">{error}</Text>}
            </Space>
          )}
        </div>
      )}
      {(d.tankReviews || []).length > 0 && (
        <>
          <Title level={5}>计量复核记录</Title>
          <Table
            {...table}
            rowKey="requestId"
            dataSource={d.tankReviews}
            columns={[
              {title: '复核人', dataIndex: 'reviewedBy', render: v => person(state, v)},
              {title: '复核时间', dataIndex: 'reviewedAt'},
              {title: '待核在管', dataIndex: 'expectedPipe', align: 'right', render: kg},
              {title: '复核在管', dataIndex: 'pipeQty', align: 'right', render: kg},
              {title: '未明差异', dataIndex: 'unexplained', align: 'right', render: kg},
              {
                title: '结论',
                dataIndex: 'conclusion',
                render: v => <Tag color={v === '计量确认' ? 'success' : 'warning'}>{v}</Tag>
              },
              {title: '依据', dataIndex: 'reason'}
            ]}
          />
        </>
      )}
      {measurement && (
        <Descriptions
          className="detail-fields"
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'id', label: '计量确认记录', children: measurement.id},
            {key: 'qty', label: measurement.mainSource, children: kg(measurement.confirmedQty)},
            {key: 'pipe', label: '在管量', children: kg(measurement.pipeQty)},
            {key: 'handoff', label: '交接', children: tankContHandoff}
          ]}
        />
      )}
    </section>
  );
}

function ExternalStoragePanel({state, document: d, user, mode, fields, lines, onAction, onOpen}) {
  const draftFields = {
    ...d.fields,
    ...Object.fromEntries(Object.entries(fields || {}).filter(([, value]) => value !== undefined))
  };
  const warehouses = externalWarehouses(state, d.org, d.date),
    rows = attempt(() => externalSourceRows(state, {...d, fields: draftFields})).value || [];
  const check = mode === 'review' ? attempt(() => validateExternalReceipt(state, d)) : null,
    execution = d.externalExecution;
  const [requestId, setRequestId] = useState(newRequest),
    [values, setValues] = useState({}),
    [reconciledOn, setReconciledOn] = useState(''),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setRequestId(newRequest());
    setError('');
    setValues({});
    setReconciledOn('');
    setReason('');
  }, [d.version]);
  const block =
    d.status !== '待三方对账'
      ? ''
      : user.role !== '记账员'
        ? '须由财务复核人（记账员）办理三方对账'
        : !canAccess(user, [
              ['operations', () => 'approve'],
              ['modules', () => '3PL']
            ])
          ? '当前授权不允许对账'
          : sameActor(user.id, d.maker)
            ? '经办人不能对账本人登记的回执'
            : sameActor(user.id, execution?.executedBy)
              ? '在外库存确认人不能办理三方对账'
              : '';
  const set = (id, key, value) => setValues(current => ({...current, [id]: {...current[id], [key]: value}}));
  async function reconcile() {
    setBusy(true);
    setError('');
    try {
      const ok = await onAction('reconcileExternal', {
        requestId,
        reason,
        reconciledOn: reconciledOn || execution.executedOn,
        lines: execution.lines.map(line => ({
          id: line.id,
          thirdParty: values[line.id]?.thirdParty ?? '',
          spotCheck: values[line.id]?.spotCheck ?? ''
        }))
      });
      if (!ok) setError('三方对账未完成，请核对提示后重试；同一次对账将沿用原办理标识。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface">
      <Title level={5}>外仓回执与三方对账</Title>
      <Alert
        showIcon
        type="warning"
        title={externalBusinessPending}
        description="原型只建立外仓回执、在外库存变化与三方对账的结构和流程规则，未预置任何外仓或保管方。外部代储仓须在「仓库与库位」配置中登记保管方并生效；外仓系统回执接口未连接，回执编号与附件由仓管员登记。演练数据须标注“演练”。"
      />
      {mode === 'edit' && (
        <>
          {warehouses.length ? (
            <Descriptions
              column={1}
              items={warehouses.map(r => ({
                key: r.id,
                label: r.content.custodian,
                children: (r.content.locations || []).join('、') + ' · ' + r.name
              }))}
            />
          ) : (
            <Alert
              className="inline-error"
              showIcon
              type="info"
              title="本组织尚无生效的外部代储仓"
              description="提交将被阻断，直至企业确认代储业务并登记外仓与保管方。"
            />
          )}
          <Title level={5}>来源可承接明细</Title>
          <Table
            {...table}
            rowKey="line"
            dataSource={rows}
            columns={[
              {title: '来源行', dataIndex: 'line'},
              {title: '批次', dataIndex: 'batch'},
              {title: '外仓库位', dataIndex: 'location'},
              {title: '来源数量', dataIndex: 'qty', align: 'right', render: kg},
              {title: '系统账面', dataIndex: 'book', align: 'right', render: kg},
              {title: '可承接余额', dataIndex: 'available', align: 'right', render: kg}
            ]}
          />
          <Text type="secondary">
            回执明细由来源凭证带出，只需填写回执数量；系统账面数量在提交时写入。当前明细 {lines?.length || 0}{' '}
            行，请上传外仓回执或保管凭证附件。
          </Text>
        </>
      )}
      {mode === 'review' && (
        <Alert
          className="inline-error"
          showIcon
          type={check.error ? 'error' : 'success'}
          title={check.error ? '复核时校验未通过' : '货权、来源余额与回执唯一性复核通过'}
          description={
            check.error ||
            `保管方 ${check.value.custodian} · 货主 ${check.value.owner} · 来源 ${check.value.source} · 外仓 ${check.value.locations.join('、')}`
          }
        />
      )}
      {d.externalReceipt && mode !== 'edit' && (
        <Table
          {...table}
          rowKey="id"
          dataSource={d.externalReceipt.lines}
          columns={[
            {title: '来源行', dataIndex: 'sourceLine'},
            {title: '批次', dataIndex: 'batch'},
            {title: '外仓库位', dataIndex: 'location'},
            {title: '回执数量', dataIndex: 'qty', align: 'right', render: kg},
            {title: '提交时系统账面', dataIndex: 'book', align: 'right', render: kg},
            {title: '提交时可承接', dataIndex: 'available', align: 'right', render: kg},
            {title: '批次货权', dataIndex: 'owner'}
          ]}
        />
      )}
      {execution && (
        <>
          <Title level={5}>在外库存变化</Title>
          <Table
            {...table}
            rowKey="id"
            dataSource={execution.lines}
            columns={[
              {title: '来源行', dataIndex: 'sourceLine'},
              {title: '数量', dataIndex: 'qty', align: 'right', render: kg},
              {title: '对账批次', dataIndex: 'reconBatch'},
              {title: '调拨接收', dataIndex: 'receipt', render: v => v || '—'},
              {title: '外仓冻结', dataIndex: 'hold', render: v => v || '—'}
            ]}
          />
          <Text type="secondary">
            {execution.type}回执 · 确认人 {person(state, execution.executedBy)} · {execution.executedOn}
            ；回执不改变批次质量状态，入库未收数量保留在途。
          </Text>
        </>
      )}
      {d.status === '待三方对账' && (
        <div className="pre-unload-decision">
          <Alert
            showIcon
            type="info"
            title="待三方对账"
            description="系统账面取外仓批次当前数量，不能录入；第三方对账数与抽盘数由财务复核人登记。三方一致完成；未抽盘的批次保持待补（抽盘比例待企业确认）；任何差异生成盘点草稿，本单不直接调账。"
          />
          {block ? (
            <Text type="secondary">{block}</Text>
          ) : (
            <Space orientation="vertical" size="middle" style={{width: '100%'}}>
              <Table
                {...table}
                rowKey="id"
                dataSource={execution.lines.map(line => ({
                  ...line,
                  book: state.batches.find(b => b.id === line.reconBatch)?.qty
                }))}
                columns={[
                  {title: '对账批次', dataIndex: 'reconBatch'},
                  {title: '系统账面', dataIndex: 'book', align: 'right', render: kg},
                  {
                    title: '第三方对账数 kg',
                    render: (_, row) => (
                      <InputNumber
                        aria-label={'第三方对账数 ' + row.id}
                        min={0}
                        precision={6}
                        value={values[row.id]?.thirdParty ?? null}
                        onChange={value => set(row.id, 'thirdParty', value ?? '')}
                      />
                    )
                  },
                  {
                    title: '抽盘数 kg（未抽盘留空）',
                    render: (_, row) => (
                      <InputNumber
                        aria-label={'抽盘数 ' + row.id}
                        min={0}
                        precision={6}
                        value={values[row.id]?.spotCheck ?? null}
                        onChange={value => set(row.id, 'spotCheck', value ?? '')}
                      />
                    )
                  }
                ]}
              />
              <label>
                对账日期
                <Input
                  type="date"
                  aria-label="三方对账日期"
                  value={reconciledOn}
                  onChange={event => setReconciledOn(event.target.value)}
                />
              </label>
              <label>
                对账依据
                <Input.TextArea
                  aria-label="三方对账依据"
                  rows={3}
                  value={reason}
                  onChange={event => setReason(event.target.value)}
                  placeholder="填写第三方对账单编号与抽盘记录"
                />
              </label>
              <Button type="primary" loading={busy} disabled={!reason.trim()} onClick={reconcile}>
                完成三方对账
              </Button>
              {error && <Text type="danger">{error}</Text>}
            </Space>
          )}
        </div>
      )}
      {(d.externalReconciliations || []).length > 0 && (
        <>
          <Title level={5}>三方对账记录</Title>
          <Table
            {...table}
            rowKey="id"
            dataSource={d.externalReconciliations.flatMap(entry =>
              entry.rows.map(row => ({
                ...row,
                key: entry.id + row.id,
                entry: entry.id,
                on: entry.reconciledOn,
                by: entry.reconciledBy,
                conclusion: entry.conclusion,
                count: entry.count
              }))
            )}
            columns={[
              {title: '对账记录', dataIndex: 'entry'},
              {title: '日期', dataIndex: 'on'},
              {title: '财务复核人', dataIndex: 'by', render: v => person(state, v)},
              {title: '批次', dataIndex: 'batch'},
              {title: '系统账面', dataIndex: 'book', align: 'right', render: kg},
              {title: '第三方', dataIndex: 'thirdParty', align: 'right', render: kg},
              {title: '抽盘', dataIndex: 'spotCheck', align: 'right', render: v => (v == null ? '未抽盘' : kg(v))},
              {
                title: '行结果',
                dataIndex: 'result',
                render: v => <Tag color={v === '一致' ? 'success' : 'warning'}>{v}</Tag>
              },
              {title: '结论', dataIndex: 'conclusion'},
              {
                title: '差异盘点',
                dataIndex: 'count',
                render: v =>
                  v ? (
                    <Button type="link" onClick={() => onOpen('COUNT', 'D', v)}>
                      {v + ' · ' + (state.docs[v]?.status || '')}
                    </Button>
                  ) : (
                    '—'
                  )
              }
            ]}
          />
        </>
      )}
    </section>
  );
}

function CountMethodPanel({
  state,
  document: d,
  mode,
  user,
  countDraft,
  onCountDraft,
  lines,
  onCountLines,
  countDate,
  onOpen
}) {
  const [scopeType, setScopeType] = useState('全部'),
    [scopeSearch, setScopeSearch] = useState(''),
    [restrictedOnly, setRestrictedOnly] = useState(false),
    [scopeError, setScopeError] = useState('');
  const canEdit =
    mode === 'edit' &&
    editable(d) &&
    sameActor(d.maker, user.id) &&
    (!d.countContractVersion || d.countBlind?.stage === '范围准备');
  const includeZeroProduction = canEdit ? !!countDraft?.includeZeroProduction : !!d.countIncludeZeroProduction;
  const preview = attempt(() =>
      countScopeVisibleCandidates(state, d.org, countDate || d.date, user, {includeZeroProduction})
    ),
    candidates = preview.value || [];
  const picked = canEdit
    ? [
        ...new Set([
          ...(lines || []).map(l => 'stock:' + l.batch),
          ...(countDraft?.selection || []).filter(id => !id.startsWith('stock:'))
        ])
      ]
    : d.countScope?.selection || [];
  const rows = canEdit ? candidates : d.countScope?.rows || [];
  const shown = rows.filter(
    r =>
      (scopeType === '全部' || r.type === scopeType) &&
      (!restrictedOnly || r.restricted.length) &&
      (!scopeSearch || [r.id, r.item, r.location, r.owner, r.order].join(' ').includes(scopeSearch))
  );
  const selectObjects = ids => {
    try {
      const selected = ids.map(id => candidates.find(r => r.id === id));
      if (selected.some(r => !r)) throw Error('来源已变化，请刷新页面后重新选择');
      const stock = selected.filter(r => r.sourceKind === 'batch'),
        extra = selected.filter(r => r.sourceKind !== 'batch');
      onCountLines(
        stock.map(
          r =>
            (lines || []).find(l => l.batch === r.batch) || {
              id: 'L' + crypto.randomUUID().slice(0, 8),
              batch: r.batch,
              location: r.location,
              book: r.qty,
              actual: '',
              reason: ''
            }
        )
      );
      onCountDraft(
        countSelectionDraft(
          state,
          {...d, date: countDate || d.date, countIncludeZeroProduction: includeZeroProduction},
          selected.map(r => r.id)
        )
      );
      setScopeError('');
    } catch (error) {
      setScopeError(error.message);
    }
  };
  const summary = countDifferenceSummary(
      mode === 'review' ? d.snapshot?.lines || d.lines : canEdit ? lines || [] : d.lines
    ),
    method = mode === 'review' ? d.snapshot?.fields?.['盘点方式'] : d.fields['盘点方式'];
  const holds = (state.holds || []).filter(h => h.source === d.id && h.kind === '盘点冻结');
  return (
    <section className="surface">
      <Title level={5}>盘点对象范围</Title>
      <Alert
        showIcon
        type="info"
        title="按来源剩余量选择盘点对象"
        description={
          d.countContractVersion
            ? '库存、线边、在制、在外分别保留来源身份。保存范围后明确开始盘点，一次冻结账面依据；指定人员随后盲盘。含线边或在制时，普通库存调整不能直接完成该范围。'
            : '库存、线边、在制、在外分别保留来源身份；受限状态独立列示，不增加可用库存。提交在同一时点生成快照。含线边或在制时，须办理生产实盘及独立复核，普通库存调整不能直接完成该范围。'
        }
      />
      {canEdit && (
        <Checkbox
          checked={includeZeroProduction}
          onChange={e => {
            const enabled = e.target.checked;
            const next = countSelectionDraft(
              state,
              {...d, date: countDate || d.date, countIncludeZeroProduction: enabled},
              []
            );
            onCountLines([]);
            onCountDraft({...next, includeZeroProduction: enabled});
            setScopeError('范围选项已改变，请重新选择并保存本次盘点对象。');
          }}
        >
          包括已投料但在制为零的工单
        </Checkbox>
      )}
      <Space wrap style={{margin: 'var(--cb-space-12) 0'}}>
        <Select
          aria-label="盘点对象类型"
          style={{width: 'var(--cb-picker-min)'}}
          value={scopeType}
          onChange={setScopeType}
          options={['全部', ...countObjectTypes].map(value => ({value, label: value}))}
        />
        <Input
          aria-label="盘点对象搜索"
          placeholder="物料、来源、位置或权属"
          allowClear
          value={scopeSearch}
          onChange={e => setScopeSearch(e.target.value)}
        />
        <Select
          aria-label="盘点受限筛选"
          value={restrictedOnly ? '受限对象' : '全部状态'}
          onChange={v => setRestrictedOnly(v === '受限对象')}
          options={['全部状态', '受限对象'].map(value => ({value, label: value}))}
        />
        <Button
          onClick={() => {
            setScopeType('全部');
            setScopeSearch('');
            setRestrictedOnly(false);
          }}
        >
          清空范围筛选
        </Button>
        {canEdit && (
          <>
            <Button onClick={() => selectObjects([])}>清空对象选择</Button>
            <Button onClick={() => selectObjects(picked)}>刷新选择依据</Button>
          </>
        )}
      </Space>
      {(scopeError || preview.error) && <Alert showIcon type="error" title={scopeError || preview.error} />}
      <Table
        {...table}
        rowKey="id"
        dataSource={shown}
        pagination={{pageSize: 8, showSizeChanger: false}}
        rowSelection={
          canEdit
            ? {
                selectedRowKeys: picked,
                onChange: selectObjects,
                preserveSelectedRowKeys: true,
                getCheckboxProps: r => ({disabled: !!r.cutoffIssue, 'aria-label': '选择盘点对象 ' + r.id})
              }
            : undefined
        }
        columns={[
          {title: '对象类型', dataIndex: 'type'},
          {
            title: '来源标识',
            dataIndex: 'id',
            render: (id, r) =>
              r.order ? (
                <Button type="link" onClick={() => onOpen('PLAN', 'D', r.order)}>
                  {id}
                </Button>
              ) : (
                id
              )
          },
          {title: '物料 / 产品', dataIndex: 'item'},
          {title: '权属', dataIndex: 'owner'},
          {title: '位置', dataIndex: 'location'},
          {title: '来源余额', align: 'right', render: (_, r) => r.qty + ' ' + r.unit},
          {title: '数量来源', dataIndex: 'quantitySource'},
          {title: '受限状态 / 截止问题', render: (_, r) => r.cutoffIssue || r.restricted.join('；') || '无受限状态'},
          {
            title: '外部保管依据',
            render: (_, r) =>
              (r.custodians || []).map(c => c.custodian + ' · ' + c.id + ' V' + c.version).join('；') || '—'
          }
        ]}
      />
      <Text type="secondary">
        已选 {picked.length} 个对象。
        {d.countScope
          ? '快照：' +
            d.countScope.cutoff.businessDate +
            ' · 库存流水 ' +
            d.countScope.cutoff.moveIndex +
            ' · 生产记录 ' +
            d.countScope.cutoff.productionEventIndex
          : d.countContractVersion
            ? '尚未开始盘点；保存草稿不冻结对象。'
            : '尚未提交快照；保存草稿不冻结对象。'}
      </Text>
      <Title level={5}>盘点方式与差异口径</Title>
      {mode === 'edit' && (
        <Alert
          showIcon
          type="info"
          title={d.countContractVersion ? '开始盘点时锁定范围与方式' : '提交时选择快照或冻结方式'}
          description={
            d.countContractVersion
              ? '快照方式在明确开始时锁定账面；冻结方式同时冻结所列批次。退回实盘补正保留本轮快照；关闭本轮、审批退回或取消时解除冻结。后续送审不会重新拍账面。'
              : '快照：提交时锁定账面，盘点期间允许收发，执行时按实盘减快照调整。冻结：提交时冻结所列批次，执行、退回或取消时自动解除。快照时点由系统在提交时写入。'
          }
        />
      )}
      <Descriptions
        column={{xs: 1, lg: 2}}
        items={[
          {key: 'method', label: '盘点方式', children: method || '—'},
          {
            key: 'snapshot',
            label: '快照时点',
            children: d.fields['快照时点'] || (d.countContractVersion ? '开始盘点时由系统写入' : '提交时由系统写入')
          },
          {
            key: 'freeze',
            label: '盘点冻结',
            children:
              method === '冻结'
                ? holds.length
                  ? holds.map(h => h.batch + (h.active ? ' 冻结中' : ' 已解除')).join('；')
                  : d.countContractVersion
                    ? '开始盘点后冻结所列批次'
                    : '提交后冻结所列批次'
                : '不冻结（快照方式）'
          },
          {
            key: 'gain',
            label: '盘盈合计（单列）',
            children: <span style={{whiteSpace: 'nowrap'}}>{kg(summary.gain)}</span>
          },
          {
            key: 'loss',
            label: '盘亏合计（单列）',
            children: <span style={{whiteSpace: 'nowrap'}}>{kg(summary.loss)}</span>
          },
          {
            key: 'quota',
            label: '登记定额损耗',
            children: (
              <>
                {d.fields['定额损耗'] === '' || d.fields['定额损耗'] == null ? '未登记' : d.fields['定额损耗']}
                <Text type="secondary"> · {countQuotaNote}</Text>
              </>
            )
          }
        ]}
      />
    </section>
  );
}
