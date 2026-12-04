import OpeningObligationsPanel from './OpeningObligationsPanel.jsx';
import {openingOccupationKinds} from './domain/opening-obligations.mjs';
import {approverBlock} from './ui/access.mjs';

import React, {useEffect, useState} from 'react';
import {
  Alert,
  Button,
  Space,
  Tabs,
  Upload,
  Modal,
  Drawer,
  Form,
  Input,
  InputNumber,
  Select,
  DatePicker,
  Descriptions,
  Typography,
  Progress,
  Row,
  Col
} from 'antd';
import {UploadOutlined, DownloadOutlined, ArrowLeftOutlined} from '@ant-design/icons';
import dayjs from 'dayjs';
import {importAction, exportImport, parseImportCSV, importCSV, importColumns, importKinds} from './domain/imports.mjs';
import {recordRollbackPlan, rollbackExternalEvents} from './domain/migration-template.mjs'; // WP-FIX MIG-01 (§14.2)
import {
  openingSample,
  openingProductionSample,
  openingProductionEstimateSample,
  openingObligationSample
} from './import-samples.mjs';
import {users} from './erp-store.mjs';
import OpeningEvidencePanel from './OpeningEvidencePanel.jsx';
import {useViewState} from './view-state.jsx';
import {Status, tokens} from '../../design-system/theme.jsx';
const {Title, Text} = Typography;
const numeric = new Set([
  'qty',
  'completedQty',
  'wipQty',
  'usedQty',
  'usedAmount',
  'expenseQty',
  'workQty',
  'amount',
  'start',
  'original',
  'depreciation',
  'impairment',
  'months',
  'depreciatedMonths',
  'residual',
  'debit',
  'credit',
  'objectVersion',
  'deliveryAttempts',
  'statusVersion',
  'receiptVersion'
]);
const labels = Object.fromEntries(importColumns),
  fieldSets = {
    工单: [
      'item',
      'department',
      'route',
      'unit',
      'qty',
      'completedQty',
      'wipQty',
      'date',
      'equipment',
      'plannedStart',
      'plannedEnd',
      'reason'
    ],
    生产材料: [
      'order',
      'department',
      'item',
      'batch',
      'location',
      'owner',
      'quality',
      'unit',
      'account',
      'qty',
      'usedQty',
      'amount',
      'usedAmount',
      'expires',
      'reason'
    ],
    在制费用: ['order', 'department', 'element', 'amount', 'reason'],
    库存: [
      'item',
      'batch',
      'qty',
      'unit',
      'amount',
      'location',
      'owner',
      'quality',
      'account',
      'customer',
      'expires',
      'purpose'
    ],
    冻结: ['stock', 'start', 'qty', 'reason'],
    应付: ['supplier', 'amount', 'date', 'due'],
    暂估: [
      'supplier',
      'amount',
      'date',
      'item',
      'qty',
      'unit',
      'stock',
      'workQty',
      'material',
      'expenseQty',
      'expenseAccount',
      'reason'
    ],
    应收: ['customer', 'amount', 'date', 'due'],
    合同资产: ['customer', 'amount', 'date', 'reason'],
    预付: ['supplier', 'amount', 'date'],
    预收: ['customer', 'amount', 'date'],
    资产: [
      'item',
      'department',
      'date',
      'original',
      'depreciation',
      'impairment',
      'months',
      'depreciatedMonths',
      'residual'
    ],
    在建: ['item', 'department', 'amount'],
    总账: ['account', 'aux', 'department', 'project', 'debit', 'credit']
  };
const moneyFields = new Set(['usedAmount', 'amount', 'original', 'depreciation', 'impairment', 'debit', 'credit']);
const person = id => users.find(u => u.id === id)?.name || id;
const obligationFields = (kind, occupation, status) =>
  kind === '接口未清'
    ? [
        'externalSystem',
        'externalId',
        'sourceDocument',
        'objectVersion',
        'eventSnapshot',
        'date',
        'legacyStatus',
        'statusVersion',
        'statusEvidence',
        'sendId',
        'sendDate',
        'deliveryAttempts',
        'reason'
      ]
    : [
        'externalSystem',
        'externalId',
        'occupationKind',
        ...(occupation === '客户退款' || occupation === '预收保障' ? ['customer'] : ['supplier']),
        ...(occupation === '采购预付'
          ? ['sourceDocument']
          : ['balanceKey', ...(occupation === '预收保障' ? ['sourceDocument'] : [])]),
        'amount',
        'date',
        'legacyStatus',
        'statusVersion',
        'statusEvidence',
        ...(occupation === '预收保障'
          ? []
          : [
              'makerName',
              'makerId',
              'makerMapping',
              ...(status === '待审核'
                ? []
                : ['reviewerName', 'reviewerId', 'reviewerMapping', 'approvedDate', 'approvalEvidence']),
              ...(['已发送', '结果未知'].includes(status) ? ['sendId', 'sendDate'] : []),
              'receiptVersion'
            ]),
        'reason'
      ];
function SnapshotFile({value, onChange, onBundle}) {
  let snapshot;
  try {
    snapshot = JSON.parse(value);
  } catch {}
  return (
    <Space orientation="vertical">
      <Upload
        accept=".json,application/json"
        showUploadList={false}
        beforeUpload={async file => {
          try {
            const data = JSON.parse(await file.text());
            if (!data.payload || data.fingerprint !== JSON.stringify(data.payload))
              throw Error('原事件导出须同时包含payload和一致的fingerprint');
            onChange(JSON.stringify(data.payload));
            onBundle(data);
          } catch (e) {
            onBundle(null, e.message);
          }
          return false;
        }}
      >
        <Button>读取原事件导出文件</Button>
      </Upload>
      <Text type="secondary">
        {snapshot
          ? `${snapshot.id} · V${snapshot.version} · ${snapshot.lines?.length || 0}行，保留原固定内容`
          : '原始文件须保留业务快照及固定内容校验，不从当前单据重建历史。'}
      </Text>
    </Space>
  );
}
function readable(value, normalized = false) {
  if (Array.isArray(value)) return value.map(r => readable(r, normalized)).join('\n');
  if (value && typeof value === 'object')
    return Object.entries(value)
      .filter(([k, v]) => labels[k] && v !== '' && v != null)
      .map(
        ([k, v]) =>
          labels[k] +
          '：' +
          (['eventSnapshot', 'eventFingerprint'].includes(k)
            ? '原导出快照已保留（业务字段可展开核对）'
            : normalized && moneyFields.has(k)
              ? (Number(v) / 100).toFixed(2) + '元'
              : v)
      )
      .join('；');
  if (typeof value === 'boolean') return value ? '是' : '否';
  return String(value ?? '');
}
function comparisonValue(value, kind) {
  if (kind === '来源对账') {
    try {
      return readable(JSON.parse(value), true);
    } catch {
      return readable(value);
    }
  }
  if (['子账与总账', '借贷平衡'].includes(kind) && typeof value === 'number') return (value / 100).toFixed(2) + '元';
  return readable(value);
}
function comparisonFields(check) {
  if (!check) return [];
  let expected = {},
    actual = {};
  try {
    expected = JSON.parse(check.expected);
  } catch {}
  try {
    actual = JSON.parse(check.actual);
  } catch {}
  const show = (k, v) =>
    v == null ? '未提供' : moneyFields.has(k) ? (Number(v) / 100).toFixed(2) + '元' : readable(v);
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
    .filter(k => labels[k] || k === 'org')
    .map(k => ({
      id: k,
      field: labels[k] || '组织',
      expected: show(k, expected[k]),
      actual: show(k, actual[k]),
      result: JSON.stringify(expected[k]) === JSON.stringify(actual[k]) ? '一致' : '有差异'
    }));
}
const briefComparison = (value, kind) =>
  kind === '来源对账' ? (value.startsWith('{') ? '查看字段明细' : value) : comparisonValue(value, kind);
function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], {type: 'text/csv;charset=utf-8'})),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
function DateValue({value, onChange, ...props}) {
  return (
    <DatePicker
      {...props}
      className="full-control"
      value={value ? dayjs(value) : null}
      onChange={(_, v) => onChange?.(v)}
      format={props.showTime ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD'}
    />
  );
}
export default function ImportPanel({state, user, transact, setTask, Grid, navigate}) {
  const [selected, setSelected] = useViewState('MIG:selected', null),
    [tab, setTab] = useViewState('MIG:tab', 'rows'),
    [creating, setCreating] = useState(false),
    [form] = Form.useForm(),
    [rows, setRows] = useState([]),
    [reference, setReference] = useState([]),
    [files, setFiles] = useState({}),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [legacy, setLegacy] = useState(null),
    [editing, setEditing] = useState(null),
    [editForm] = Form.useForm();
  const occupationKind = Form.useWatch('occupationKind', editForm),
    legacyStatus = Form.useWatch('legacyStatus', editForm);
  const kind = Form.useWatch('kind', editForm),
    job = (state.importJobs || []).find(j => j.id === selected),
    jobs = state.importJobs || [];
  const [checking, setChecking] = useState(null),
    checkRow = job?.validation?.checks.find(r => r.id === checking);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  useEffect(() => setChecking(null), [selected]);
  function openCreate(source) {
    setError('');
    setFiles({});
    setReference([]);
    setLegacy(source?.id || null);
    setRows(
      source
        ? source.lines.map((l, i) => ({
            kind: '库存',
            key: l.id || 'L' + (i + 1),
            item: l.item,
            batch: l.batch,
            qty: String(l.qty),
            unit: 'kg',
            amount: (Number(l.qty) * Number(l.price)).toFixed(2),
            location: l.location,
            owner: '本法人',
            quality: '待检',
            account: l.item === '生物多糖A' ? '1405' : '1403'
          }))
        : []
    );
    setCreating(true);
    form.resetFields();
    const period = state.openingPeriod;
    form.setFieldsValue({
      number: source?.fields['批次号'] || '',
      period,
      cutoff: dayjs(period + '-01')
        .subtract(1, 'day')
        .format('YYYY-MM-DD')
    });
  }
  useEffect(() => {
    const id = new URLSearchParams(location.hash.split('?')[1] || '').get('source');
    if (!id) return;
    const existing = jobs.find(j => j.id === id || j.legacyDocument === id);
    if (existing) setSelected(existing.id);
    else if (state.docs[id]?.code === 'MIG') openCreate(state.docs[id]);
  }, []);
  async function upload(file, target) {
    try {
      setError('');
      const content = await file.text(),
        parsed = parseImportCSV(content);
      if (target === 'lines') setRows(parsed);
      else setReference(parsed);
      setFiles(old => ({...old, [target]: {name: file.name, content, kind: target}}));
    } catch (e) {
      setError(e.message);
      if (target === 'lines') setRows([]);
      else setReference([]);
      setFiles(old => ({...old, [target]: null}));
    }
    return false;
  }
  async function create() {
    try {
      const values = await form.validateFields();
      if (error) return;
      setBusy(true);
      let id;
      const ok = await transact(s => {
        const next = importAction(
          s,
          'create',
          {...values, lines: rows, reference, files: Object.values(files).filter(Boolean), legacyDocument: legacy},
          user
        );
        id = next.importJobs.at(-1).id;
        return next;
      }, 'create');
      if (ok) {
        setSelected(id);
        setTab('rows');
        setCreating(false);
      }
    } catch (e) {
      if (!e.errorFields) setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const act = (action, payload = {}) =>
    transact(s => importAction(s, action, {id: job.id, version: job.version, ...payload}, user), action);
  async function replaceFile(file, group) {
    try {
      setError('');
      const content = await file.text(),
        rows = parseImportCSV(content);
      setTask({
        title: '更换导入资料',
        description: file.name + ' · ' + rows.length + '行。保留原文件及更换记录，重新进行全部校验。',
        fields: [{key: 'reason', label: '更换依据', type: 'text'}],
        apply: (s, v) =>
          importAction(
            s,
            'replace',
            {id: job.id, version: job.version, group, rows, file: {name: file.name, content}, ...v},
            user
          )
      });
    } catch (e) {
      setError(e.message);
    }
    return false;
  }
  // WP-FIX MIG-01 (§14.2): the rollback plan lists the events already executed outside and how each is handled.
  const rollback = () =>
    setTask({
      title: '登记回退计划',
      description:
        '§14.2：列明切换前已经对外执行的事件（发货、付款等）及各自处理方式；这些事件不能靠恢复数据库当作未发生。含主数据与配置、菌种或在途业务的迁移须先登记。',
      values: job.rollbackPlan
        ? {
            externallyExecuted: job.rollbackPlan.externallyExecuted,
            restorePoint: job.rollbackPlan.restorePoint,
            owner: job.rollbackPlan.owner,
            evidence: job.rollbackPlan.evidence
          }
        : {externallyExecuted: [{event: '发货', handling: ''}]},
      fields: [
        {
          key: 'externallyExecuted',
          label: '已对外执行事件及处理方式',
          type: 'rows',
          columns: [
            ['event', '事件', undefined, rollbackExternalEvents],
            ['handling', '处理方式']
          ],
          addLabel: '增加事件',
          blank: {handling: ''}
        },
        {key: 'restorePoint', label: '恢复基点（截止时点与备份）'},
        {key: 'owner', label: '回退负责人或岗位'},
        {key: 'evidence', label: '回退计划依据', type: 'text'}
      ],
      apply: (s, v) => recordRollbackPlan(s, {id: job.id, version: job.version, plan: v}, user)
    });
  const explain = action =>
    setTask({
      title: action === 'reject' ? '驳回期初导入' : '退回导入作业',
      fields: [{key: 'reason', label: '处理依据', type: 'text'}],
      apply: (s, v) => importAction(s, action, {id: job.id, version: job.version, ...v}, user)
    });
  function correct(group, index) {
    setEditing({group, index});
    setError('');
    editForm.resetFields();
    editForm.setFieldsValue({...job[group][index], correctionReason: ''});
  }
  async function saveRow() {
    try {
      const values = await editForm.validateFields();
      setBusy(true);
      const {correctionReason, ...r} = values;
      if (r.kind === '接口未清') r.eventFingerprint = editForm.getFieldValue('eventFingerprint');
      let failure;
      const ok = await transact(s => {
        try {
          return importAction(
            s,
            'correct',
            {
              id: job.id,
              version: job.version,
              ...editing,
              row: {...job[editing.group][editing.index], ...r},
              reason: correctionReason
            },
            user
          );
        } catch (e) {
          failure = e.message;
          throw e;
        }
      }, 'correct');
      if (ok) setEditing(null);
      else setError(failure || '修正未保存，请核对错误提示');
    } catch (e) {
      if (!e.errorFields) setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const downloadSample = control =>
    download(control ? '独立核对资料-演练.csv' : '期初明细-演练.csv', importCSV(openingSample()));
  async function downloadJob(original) {
    let csv;
    const ok = await transact(s => {
      const result = exportImport(s, job.id, user, original);
      csv = result.csv;
      return result.state;
    }, 'export');
    if (ok) download(job.number + (original ? '-原始明细.csv' : '-当前明细.csv'), csv);
  }
  const editable =
    job &&
    ['草稿', '校验中', '校验失败', '已校验', '已驳回'].includes(job.status) &&
    ['系统管理员', '经办员'].includes(user.role);
  const list = items =>
    items.map((r, index) => ({
      ...r,
      id: String(index),
      index,
      party: r.customer || r.supplier || '',
      balance: r.kind === '资产' ? r.original : r.kind === '总账' ? r.debit || r.credit : r.amount
    }));
  const columns = [
    ['kind', '类型'],
    ['key', '原系统明细号'],
    ['item', '物料/资产'],
    ['party', '客商'],
    ['location', '库位'],
    ['qty', '数量'],
    ['balance', '金额 CNY（元）']
  ];
  return (
    <>
      <Space wrap className="inline-error">
        {['系统管理员', '经办员'].includes(user.role) && (
          <Button type="primary" onClick={() => openCreate()}>
            新建导入作业
          </Button>
        )}
        <Button icon={<DownloadOutlined />} onClick={() => downloadSample(false)}>
          下载明细样例
        </Button>
        <Button icon={<DownloadOutlined />} onClick={() => downloadSample(true)}>
          下载核对样例
        </Button>
        <Button
          icon={<DownloadOutlined />}
          onClick={() => download('期初工单与在制明细样例.csv', importCSV(openingProductionSample()))}
        >
          下载在制明细样例
        </Button>
        <Button
          icon={<DownloadOutlined />}
          onClick={() => download('期初工单与在制核对样例.csv', importCSV(openingProductionSample()))}
        >
          下载在制核对样例
        </Button>
        <Button
          icon={<DownloadOutlined />}
          onClick={() => download('期初未票生产材料明细.csv', importCSV(openingProductionEstimateSample()))}
        >
          下载未票材料样例
        </Button>
        <Button
          icon={<DownloadOutlined />}
          onClick={() => download('期初未票生产材料核对.csv', importCSV(openingProductionEstimateSample()))}
        >
          下载未票材料核对
        </Button>
        <Button
          icon={<DownloadOutlined />}
          onClick={() => download('SIM-期初占用与接口未清.csv', importCSV(openingObligationSample()))}
        >
          下载占用未清样例
        </Button>
        <Button
          icon={<DownloadOutlined />}
          onClick={() => download('SIM-占用未清独立核对.csv', importCSV(openingObligationSample()))}
        >
          下载占用未清核对
        </Button>
        <Button onClick={() => navigate('COSTRUN')}>期初工单与成本</Button>
        <Button onClick={() => setEvidenceOpen(true)}>旧暂估补证</Button>
        <Button onClick={() => navigate('LEDGER')}>期初账表核对</Button>
        <Button onClick={() => navigate('INVMATCH')}>暂估与发票匹配</Button>
        <Button onClick={() => navigate('SALESFLOW')}>合同资产与应收</Button>
      </Space>
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="先校验原始明细与独立核对资料，再由财务审核、执行员统一入账。期初总账必须提供平衡明细；系统不会自动填入差额。"
        description="样例为CNY演练期初，覆盖库存与冻结、往来、预收预付、资产、在建和总账。占用未清样例为SIM金额和身份，不代表企业原事实；采购预付及预收保障还须引用真实已批准的原合同或订单。未票材料样例同时覆盖在库、工单材料及历史损益去向。实际导入需分别取得业务子账及财务核对资料。"
      />
      {!job ? (
        <Tabs
          items={[
            {
              key: 'jobs',
              label: '导入作业',
              children: (
                <Grid
                  rows={jobs.map(j => ({...j, count: j.lines.length, progress: j.cursor + '/' + j.lines.length}))}
                  columns={[
                    ['number', '导入批次'],
                    ['period', '启用期间'],
                    ['cutoff', '期初截止日'],
                    ['count', '行数', 'number'],
                    ['progress', '校验进度'],
                    ['status', '状态', 'status']
                  ]}
                  actions={j => (
                    <Button type="link" onClick={() => setSelected(j.id)}>
                      查看作业
                    </Button>
                  )}
                />
              )
            },
            {
              key: 'legacy',
              label: '原导入来源单',
              children: (
                <Grid
                  rows={Object.values(state.docs).filter(d => d.code === 'MIG')}
                  columns={[
                    ['id', '来源单号'],
                    ['date', '原登记日期'],
                    ['status', '状态', 'status'],
                    ['importJob', '对应作业']
                  ]}
                  actions={d => (
                    <Button
                      type="link"
                      onClick={() => {
                        const j = jobs.find(j => j.legacyDocument === d.id);
                        if (j) setSelected(j.id);
                        else openCreate(d);
                      }}
                    >
                      建立或查看对账作业
                    </Button>
                  )}
                />
              )
            }
          ]}
        />
      ) : (
        <>
          <Space wrap>
            <Button icon={<ArrowLeftOutlined />} onClick={() => setSelected(null)}>
              返回作业列表
            </Button>
            <Title level={4}>{job.number}</Title>
            <Status value={job.status} />
          </Space>
          <Descriptions
            items={[
              {key: 'period', label: '启用期间', children: job.period},
              {key: 'cutoff', label: '期初截止日', children: job.cutoff},
              {key: 'source', label: '来源单', children: job.legacyDocument || '文件导入'},
              {key: 'maker', label: '经办人', children: person(job.maker)},
              {key: 'reviewer', label: '审核人', children: person(job.reviewer) || '待审核'},
              {key: 'files', label: '原文件', children: job.originalFiles.map(f => f.name).join('、') || '来源单明细'},
              {
                key: 'rollback',
                label: '回退计划',
                children: job.rollbackPlan
                  ? `V${job.rollbackPlan.version} · ${job.rollbackPlan.externallyExecuted.map(r => r.event + '：' + r.handling).join('；')} · 恢复基点 ${job.rollbackPlan.restorePoint} · ${job.rollbackPlan.owner}`
                  : '未登记'
              }
            ]}
          />
          <Space wrap className="inline-error">
            {editable && (
              <>
                <Upload accept=".csv,text/csv" beforeUpload={f => replaceFile(f, 'lines')} showUploadList={false}>
                  <Button>更换导入明细 CSV</Button>
                </Upload>
                <Upload accept=".csv,text/csv" beforeUpload={f => replaceFile(f, 'reference')} showUploadList={false}>
                  <Button>更换核对资料 CSV</Button>
                </Upload>
              </>
            )}
            {editable && <Button onClick={rollback}>{job.rollbackPlan ? '修改回退计划' : '登记回退计划'}</Button>}
            {editable && (
              <Button onClick={() => act('validate', {limit: 200})}>
                {job.status === '校验中' ? '继续校验' : '校验与对账'}
              </Button>
            )}
            {job.status === '已校验' && editable && (
              <Button type="primary" onClick={() => act('submit')}>
                提交独立审核
              </Button>
            )}
            {job.status === '待审核' && user.role === '审核员' && (
              <>
                <Button type="primary" onClick={() => act('approve')}>
                  批准导入
                </Button>
                <Button onClick={() => explain('reject')}>驳回</Button>
              </>
            )}
            {job.status === '已批准' &&
              user.role === '执行员' &&
              (approverBlock(job.reviewer, user) ? (
                <Text type="secondary">{approverBlock(job.reviewer, user)}</Text>
              ) : (
                <Button type="primary" onClick={() => act('commit')}>
                  执行完整导入
                </Button>
              ))}
            {['待审核', '已批准'].includes(job.status) && ['系统管理员', '经办员'].includes(user.role) && (
              <Button onClick={() => explain('withdraw')}>退回修正</Button>
            )}
            <Button onClick={() => downloadJob(false)}>导出当前明细</Button>
            <Button onClick={() => downloadJob(true)}>下载原始明细</Button>
          </Space>
          {error && !creating && !editing && <Alert className="inline-error" showIcon type="error" title={error} />}
          <Progress
            percent={Math.round((job.cursor / job.lines.length) * 100)}
            status={job.status === '校验失败' ? 'exception' : job.status === '校验中' ? 'active' : undefined}
          />
          <Tabs
            activeKey={tab}
            onChange={setTab}
            items={[
              {
                key: 'rows',
                label: '导入明细与错误',
                children: (
                  <>
                    <Grid
                      rows={list(job.lines).map(r => ({
                        ...r,
                        result: job.rowResults.find(z => z.index === r.index)?.ok
                          ? '行校验通过'
                          : job.rowResults.some(z => z.index === r.index)
                            ? '行校验失败'
                            : '待校验'
                      }))}
                      columns={[...columns, ['result', '行结果']]}
                      actions={r =>
                        editable ? (
                          <Button type="link" onClick={() => correct('lines', r.index)}>
                            修正本行
                          </Button>
                        ) : null
                      }
                    />
                    <Title level={5}>字段错误</Title>
                    <Grid
                      rows={(
                        job.validation?.errors ||
                        job.rowResults.flatMap(r => r.errors.map(e => ({...e, line: r.index + 1, group: '导入明细'})))
                      ).map((r, i) => ({...r, id: String(i), fieldName: labels[r.field]}))}
                      columns={[
                        ['group', '资料'],
                        ['line', '行号', 'number'],
                        ['fieldName', '字段'],
                        ['message', '错误原因']
                      ]}
                    />
                  </>
                )
              },
              {
                key: 'compare',
                label: '明细与总账对账',
                children: (
                  <Grid
                    rows={(job.validation?.checks || []).map(r => ({
                      ...r,
                      expected: briefComparison(r.expected, r.kind),
                      actual: briefComparison(r.actual, r.kind),
                      result: r.ok ? '一致' : '有差异'
                    }))}
                    columns={[
                      ['kind', '检查类型'],
                      ['key', '检查明细'],
                      ['result', '结果'],
                      ['expected', '核对资料/应有值'],
                      ['actual', '实际值'],
                      ['message', '说明']
                    ]}
                    actions={r =>
                      r.kind === '来源对账' ? (
                        <Button type="link" onClick={() => setChecking(r.id)}>
                          逐字段核对
                        </Button>
                      ) : null
                    }
                  />
                )
              },
              {
                key: 'reference',
                label: '独立核对资料',
                children: (
                  <Grid
                    rows={list(job.reference)}
                    columns={columns}
                    actions={r =>
                      editable ? (
                        <Button type="link" onClick={() => correct('reference', r.index)}>
                          按依据修正
                        </Button>
                      ) : null
                    }
                  />
                )
              },
              {
                key: 'history',
                label: '处理与修正记录',
                children: (
                  <Grid
                    rows={job.history.map((h, i) => ({
                      ...h,
                      id: String(i),
                      user: person(h.user),
                      line: h.index == null ? '' : h.index + 1,
                      before: readable(h.before),
                      after: readable(h.after)
                    }))}
                    columns={[
                      ['action', '动作'],
                      ['user', '办理人'],
                      ['time', '时间'],
                      ['line', '修正行'],
                      ['reason', '依据'],
                      ['before', '原值'],
                      ['after', '新值']
                    ]}
                  />
                )
              },
              {
                key: 'obligations',
                label: '占用与接口未清',
                children: <OpeningObligationsPanel state={state} user={user} job={job} navigate={navigate} />
              },
              {
                key: 'results',
                label: '导入结果',
                children: (
                  <>
                    <Alert
                      className="inline-error"
                      type={job.status === '已导入' ? 'success' : 'info'}
                      showIcon
                      title={
                        job.status === '已导入'
                          ? '该批明细与期初总账已在同一事务中导入'
                          : '校验和审核阶段不增加任何库存或账务余额'
                      }
                    />
                    <Grid
                      rows={(state.importRows || []).filter(r => r.job === job.id)}
                      columns={[
                        ['kind', '类型'],
                        ['key', '原系统明细号'],
                        ['importedId', '新系统记录'],
                        ['location', '库位'],
                        ['customer', '客户'],
                        ['supplier', '供应商']
                      ]}
                    />
                  </>
                )
              }
            ]}
          />
        </>
      )}
      <Modal
        open={creating}
        title="建立期初导入作业"
        width={tokens.overlay.comparison}
        onCancel={() => setCreating(false)}
        onOk={create}
        okText="保存待校验作业"
        cancelText="取消"
        confirmLoading={busy}
      >
        <Form form={form} layout="vertical">
          <Row gutter={tokens.layout.gap}>
            <Col xs={24} sm={8}>
              <Form.Item name="number" label="导入批次号" rules={[{required: true}]}>
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="period" label="账簿启用期间" rules={[{required: true}]}>
                <Select options={[{value: state.openingPeriod, label: state.openingPeriod}]} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="cutoff" label="期初截止日" rules={[{required: true}]}>
                <DateValue />
              </Form.Item>
            </Col>
          </Row>
        </Form>
        {legacy && (
          <Alert
            className="inline-error"
            type="info"
            showIcon
            title={'承接来源单 ' + legacy + '；请上传完整账务及核对明细后校验。'}
          />
        )}
        <Space wrap>
          <Upload accept=".csv,text/csv" beforeUpload={f => upload(f, 'lines')} showUploadList={false}>
            <Button icon={<UploadOutlined />}>读取导入明细 CSV</Button>
          </Upload>
          <Text>
            {files.lines?.name || '未上传文件'} · {rows.length}行
          </Text>
        </Space>
        <br />
        <Space wrap className="add-line">
          <Upload accept=".csv,text/csv" beforeUpload={f => upload(f, 'reference')} showUploadList={false}>
            <Button icon={<UploadOutlined />}>读取独立核对 CSV</Button>
          </Upload>
          <Text>
            {files.reference?.name || '未上传文件'} · {reference.length}行
          </Text>
        </Space>
        {error && <Alert className="inline-error" showIcon type="error" title={error} />}
        <Title level={5}>导入明细预览</Title>
        <Grid rows={list(rows)} columns={columns} />
      </Modal>
      <Modal
        open={!!editing}
        title="修正导入明细"
        width={tokens.overlay.standard}
        onCancel={() => setEditing(null)}
        onOk={saveRow}
        okText="保存修正并重新校验"
        cancelText="取消"
        confirmLoading={busy}
      >
        <Form form={editForm} layout="vertical">
          <Row gutter={tokens.layout.gap}>
            <Col xs={24} sm={12}>
              <Form.Item name="kind" label="类型" rules={[{required: true}]}>
                <Select options={importKinds.map(value => ({value, label: value}))} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item name="key" label="原系统明细号" rules={[{required: true}]}>
                <Input />
              </Form.Item>
            </Col>
            {(['往来占用', '接口未清'].includes(kind)
              ? obligationFields(kind, occupationKind, legacyStatus)
              : fieldSets[kind] || []
            ).map(k => (
              <Col
                xs={24}
                sm={
                  [
                    'reason',
                    'statusEvidence',
                    'makerMapping',
                    'reviewerMapping',
                    'approvalEvidence',
                    'eventSnapshot'
                  ].includes(k)
                    ? 24
                    : 12
                }
                key={k}
              >
                <Form.Item name={k} label={labels[k]}>
                  {['plannedStart', 'plannedEnd'].includes(k) ? (
                    <DateValue showTime format="YYYY-MM-DD HH:mm" />
                  ) : ['date', 'due', 'expires', 'approvedDate', 'sendDate'].includes(k) ? (
                    <DateValue />
                  ) : k === 'eventSnapshot' ? (
                    <SnapshotFile
                      onBundle={(data, failure) => {
                        if (failure) setError(failure);
                        else {
                          setError('');
                          editForm.setFieldsValue({
                            eventFingerprint: data.fingerprint,
                            sourceDocument: data.payload.id,
                            objectVersion: data.payload.version
                          });
                        }
                      }}
                    />
                  ) : k === 'occupationKind' ? (
                    <Select options={openingOccupationKinds.map(value => ({value, label: value}))} />
                  ) : ['makerId', 'reviewerId'].includes(k) ? (
                    <Select options={users.map(u => ({value: u.id, label: u.name + ' · ' + u.role}))} />
                  ) : k === 'legacyStatus' ? (
                    <Select
                      options={(kind === '接口未清'
                        ? ['结果未知']
                        : occupationKind === '预收保障'
                          ? ['未核销保障']
                          : ['待审核', '已批准', '已发送', '结果未知']
                      ).map(value => ({value, label: value}))}
                    />
                  ) : ['reason', 'statusEvidence', 'makerMapping', 'reviewerMapping', 'approvalEvidence'].includes(
                      k
                    ) ? (
                    <Input.TextArea rows={3} />
                  ) : numeric.has(k) ? (
                    <InputNumber
                      className="full-control"
                      min={0}
                      precision={
                        ['months', 'depreciatedMonths'].includes(k)
                          ? 0
                          : [
                                'qty',
                                'completedQty',
                                'wipQty',
                                'usedQty',
                                'expenseQty',
                                'workQty',
                                'start',
                                'residual'
                              ].includes(k)
                            ? 6
                            : 2
                      }
                    />
                  ) : (
                    <Input />
                  )}
                </Form.Item>
              </Col>
            ))}
          </Row>
          <Form.Item name="correctionReason" label="修正依据" rules={[{required: true}]}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
        {error && <Alert className="inline-error" showIcon type="error" title={error} />}
      </Modal>
      <Drawer
        open={!!checkRow}
        title={'字段核对 · ' + (checkRow?.key || '')}
        onClose={() => setChecking(null)}
        size={tokens.overlay.standard}
      >
        <Grid
          nested
          rows={comparisonFields(checkRow)}
          columns={[
            ['field', '字段'],
            ['expected', '独立核对资料'],
            ['actual', '导入明细'],
            ['result', '结果']
          ]}
        />
      </Drawer>
      <Drawer
        open={evidenceOpen}
        title="旧期初暂估补证"
        onClose={() => setEvidenceOpen(false)}
        size={tokens.overlay.full}
      >
        <OpeningEvidencePanel state={state} user={user} transact={transact} setTask={setTask} Grid={Grid} />
      </Drawer>
    </>
  );
}
