import {ProductionCountEvidence} from './ProductionCountPanel.jsx';
import React, {useEffect, useRef, useState} from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Table,
  Typography,
  Upload
} from 'antd';
import {users} from './erp-store.mjs';
import {requireAccess, resolveUser} from './domain/authorization.mjs';
import {resourcePhysicalCandidates} from './domain/resource-references.mjs';
const {Title, Text} = Typography,
  person = id => users.find(u => u.id === id)?.name || id || '未指派';
export default function CountBlindPanel({state, document: d, user, onAction, localSave}) {
  const r = d.countBlind,
    objects = r.objects || [];
  const [counter, setCounter] = useState(),
    [reviewer, setReviewer] = useState(),
    [entries, setEntries] = useState([]),
    [measurements, setMeasurements] = useState([]),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [requests, setRequests] = useState({});
  const draft = useRef({id: d.id, user: user.id, version: d.version, dirty: false, epoch: 0}),
    latest = useRef(d),
    consumedLocalSave = useRef(null),
    pending = useRef(false),
    [conflict, setConflict] = useState(false);
  latest.current = d;
  const loadLatest = () => {
    const doc = latest.current,
      round = doc.countBlind;
    draft.current = {id: doc.id, user: user.id, version: doc.version, dirty: false, epoch: draft.current.epoch + 1};
    setEntries(
      (round.objects || []).map(o => ({
        object: o.id,
        unit: o.unit,
        actual: '',
        note: '',
        measurement: '',
        ...(round.entries || []).find(e => e.object === o.id)
      }))
    );
    setMeasurements(structuredClone(round.measurements || []));
    setReason('');
    setError('');
    setRequests({});
    setConflict(false);
  };
  useEffect(() => {
    if (draft.current.id !== d.id || draft.current.user !== user.id) {
      loadLatest();
      return;
    }
    if (pending.current) return;
    if (
      r.stage === '范围准备' &&
      localSave &&
      consumedLocalSave.current !== localSave &&
      localSave.document === d.id &&
      localSave.user === user.id &&
      localSave.fromVersion === draft.current.version &&
      localSave.toVersion === d.version
    ) {
      consumedLocalSave.current = localSave;
      draft.current.version = d.version;
      setConflict(false);
      setError('');
      return;
    }
    if (draft.current.dirty) {
      if (draft.current.version !== d.version) setConflict(true);
      return;
    }
    loadLatest();
  }, [d.id, d.version, user.id, localSave]);
  const markDirty = () => {
    draft.current.dirty = true;
  };
  const edit = user.id === r.counter && r.stage === '盲盘录入',
    review = user.id === r.reviewer && r.stage === '待实盘复核';
  const candidates = op =>
    users
      .filter(u => {
        try {
          const a = resolveUser(state, u);
          requireAccess(state, a, op, d, 'COUNT');
          return a.role !== '系统管理员' && (op !== 'approve' || a.role === '审核员');
        } catch {
          return false;
        }
      })
      .map(u => ({value: u.id, label: person(u.id)}));
  const run = async (type, values = {}) => {
    if (conflict || draft.current.version !== d.version) {
      setConflict(true);
      setError('单据已在其他窗口更新，本页实盘与附件已保留；请核对后读取最新版本。');
      return;
    }
    if (type === 'handoffCount' && draft.current.dirty) {
      setError('请先保存本页实盘与计量证据，再交复核。');
      return;
    }
    setBusy(true);
    pending.current = true;
    setError('');
    const requestId = requests[type] || crypto.randomUUID();
    setRequests(old => ({...old, [type]: requestId}));
    try {
      const ok = await onAction(type, {requestId, ...values, countDraftVersion: draft.current.version});
      if (ok) {
        draft.current.dirty = false;
        loadLatest();
      } else setError('办理未完成，输入已保留。请核对页面阻断项后重试。');
    } finally {
      pending.current = false;
      setBusy(false);
      if (draft.current.dirty && draft.current.version !== latest.current.version) setConflict(true);
    }
  };
  const setEntry = (id, key, value) => {
    markDirty();
    setEntries(rows => rows.map(e => (e.object === id ? {...e, [key]: value ?? ''} : e)));
  };
  const setComponent = (object, id, key, value) => {
    markDirty();
    setEntries(rows =>
      rows.map(e =>
        e.object === object
          ? {...e, components: (e.components || []).map(c => (c.id === id ? {...c, [key]: value ?? ''} : c))}
          : e
      )
    );
  };
  const addComponent = o => {
    markDirty();
    setEntries(rows =>
      rows.map(e =>
        e.object === o.id
          ? {
              ...e,
              components: [
                ...(e.components || []),
                {
                  id: crypto.randomUUID(),
                  process: '',
                  materialLot: o.sourceKind === 'materialLot' ? o.source : '',
                  actual: '',
                  materialCompletion: o.sourceKind === 'materialLot' ? 1 : '',
                  processingCompletion: o.sourceKind === 'materialLot' ? 0 : '',
                  materialBasis: '',
                  processingBasis: '',
                  attachments: []
                }
              ]
            }
          : e
      )
    );
  };
  const componentField = (o, c, key, label, type = 'text') => (
    <Form.Item label={label} key={key}>
      {type === 'number' ? (
        <InputNumber
          aria-label={label + ' ' + o.id + ' ' + c.id}
          min={0}
          max={key.includes('Completion') ? 1 : undefined}
          precision={6}
          value={c[key] === '' ? null : c[key]}
          disabled={o.sourceKind === 'materialLot' && key.includes('Completion')}
          onChange={v => setComponent(o.id, c.id, key, v)}
        />
      ) : (
        <Input.TextArea
          aria-label={label + ' ' + o.id + ' ' + c.id}
          rows={2}
          value={c[key]}
          onChange={e => setComponent(o.id, c.id, key, e.target.value)}
        />
      )}
    </Form.Item>
  );
  const setMeasurement = (index, key, value) => {
    markDirty();
    setMeasurements(rows => rows.map((m, i) => (i === index ? {...m, [key]: value ?? ''} : m)));
  };
  let resources = [];
  try {
    resources = resourcePhysicalCandidates(state, {org: d.org, date: d.date, type: '储罐'}).filter(p =>
      objects.some(o => o.location === p.physicalName)
    );
  } catch {}
  const payloadMeasurements = measurements.map(m => ({
    ...m,
    resource: typeof m.resource === 'object' ? m.resource.source : m.resource,
    allocations: entries
      .filter(e => objects.find(o => o.id === e.object)?.location === m.physicalName)
      .map(e => ({object: e.object, actual: e.actual}))
  }));
  const field = (m, index, key, label, type = 'text') => (
    <Form.Item key={key} label={label}>
      {type === 'number' ? (
        <InputNumber
          style={{width: 'var(--cb-filter-medium)'}}
          aria-label={label + ' ' + index}
          value={m[key] === '' ? null : m[key]}
          onChange={v => setMeasurement(index, key, v)}
        />
      ) : type === 'note' ? (
        <Input.TextArea
          aria-label={label + ' ' + index}
          rows={3}
          value={m[key]}
          onChange={e => setMeasurement(index, key, e.target.value)}
        />
      ) : (
        <Input
          aria-label={label + ' ' + index}
          type={type}
          value={m[key]}
          onChange={e => setMeasurement(index, key, e.target.value)}
        />
      )}
    </Form.Item>
  );
  return (
    <section className="surface section-stack">
      <Title level={5}>盲盘与实盘复核</Title>
      <Alert
        showIcon
        type="info"
        title={r.stage}
        description={
          d.blindProjection
            ? '本页仅提供盘点对象和实盘输入；提交实盘后交指定复核人。'
            : '先保存范围，再明确开始盘点；开始时冻结账面依据。实盘人员独立录数，复核人比较差异后办理原审批。'
        }
      />
      {conflict && (
        <Alert
          showIcon
          type="warning"
          title="实盘记录已在其他窗口更新，本页未保存的输入和附件已保留"
          description="请核对两边记录。读取最新版本会放弃本页未保存输入，再按最新记录重新填写。"
          action={<Button onClick={loadLatest}>放弃本页输入并读取最新实盘</Button>}
        />
      )}
      {conflict && (
        <Card size="small" title="本页未保存记录">
          <Text>
            盘点人：{person(counter || r.counter)}；复核人：{person(reviewer || r.reviewer)}
          </Text>
          {reason && <p>本页处理依据：{reason}</p>}
          <Table
            size="small"
            pagination={false}
            scroll={{x: 'max-content'}}
            rowKey="object"
            dataSource={entries}
            columns={[
              {title: '对象', dataIndex: 'object'},
              {title: '本页实盘量', dataIndex: 'actual'},
              {title: '本页实盘依据', dataIndex: 'note'}
            ]}
          />
          {measurements.map((m, i) => (
            <div key={i}>
              <Text strong>
                {m.id || '未命名计量记录'} · {m.physicalName}
              </Text>
              <p>
                {m.qty} {m.unit} · {m.method} · {m.measuredAt} · 有效至 {m.validUntil}
              </p>
              <p>{m.basis}</p>
              {m.method === '罐表温密换算' && (
                <p>
                  体积 {m.volume} m³；密度 {m.density} kg/m³；温度 {m.temperature} ℃；修正系数 {m.factor}；罐容表{' '}
                  {m.tableVersion}；换算来源 {m.conversionBasis}
                </p>
              )}
              {(m.attachments || []).map(a => (
                <div key={a.id}>
                  <a href={a.data} download={a.name}>
                    {a.name}
                  </a>
                </div>
              ))}
            </div>
          ))}
          <ProductionCountEvidence document={{countBlind: {entries}}} />
        </Card>
      )}
      <Descriptions
        column={{xs: 1, lg: 3}}
        items={[
          {key: 'round', label: '盘点轮次', children: r.round || '尚未开始'},
          {key: 'counter', label: '盘点人', children: person(r.counter)},
          {key: 'reviewer', label: '复核人', children: person(r.reviewer)}
        ]}
      />
      {r.stage === '范围准备' && user.id === d.maker && (
        <>
          <Form component="div" layout="vertical">
            <Space wrap align="start">
              <Form.Item label="指定盘点人">
                <Select
                  aria-label="指定盘点人"
                  style={{minWidth: 'var(--cb-filter-medium)'}}
                  value={counter}
                  onChange={v => {
                    markDirty();
                    setCounter(v);
                  }}
                  options={candidates('save').filter(u => u.value !== d.maker && u.value !== reviewer)}
                />
              </Form.Item>
              <Form.Item label="指定复核人">
                <Select
                  aria-label="指定复核人"
                  style={{minWidth: 'var(--cb-filter-medium)'}}
                  value={reviewer}
                  onChange={v => {
                    markDirty();
                    setReviewer(v);
                  }}
                  options={candidates('approve').filter(u => u.value !== counter)}
                />
              </Form.Item>
            </Space>
          </Form>
          <Button
            type="primary"
            loading={busy}
            disabled={!counter || !reviewer}
            onClick={() => run('startCount', {counter, reviewer})}
          >
            按已保存范围开始盘点
          </Button>
        </>
      )}
      {!!objects.length && (
        <Table
          size="small"
          pagination={false}
          scroll={{x: 'max-content'}}
          rowKey="id"
          dataSource={objects}
          columns={[
            {title: '对象', dataIndex: 'id'},
            {title: '物料', dataIndex: 'item'},
            {title: '位置', dataIndex: 'location'},
            {title: '单位', dataIndex: 'unit'},
            ...(!d.blindProjection && r.stage !== '盲盘录入'
              ? [
                  {title: '开始时账面', render: (_, o) => d.countScope?.rows.find(x => x.id === o.id)?.qty ?? '—'},
                  {
                    title: '实盘差异',
                    render: (_, o) => {
                      const actual = r.entries?.find(e => e.object === o.id)?.actual,
                        book = d.countScope?.rows.find(x => x.id === o.id)?.qty;
                      return actual == null || book == null ? '—' : Number((actual - book).toFixed(6));
                    }
                  }
                ]
              : []),
            {
              title: '实盘量',
              render: (_, o) =>
                edit ? (
                  <InputNumber
                    style={{width: 'var(--cb-filter-medium)'}}
                    aria-label={'实盘量 ' + o.id}
                    min={0}
                    precision={6}
                    value={
                      entries.find(e => e.object === o.id)?.actual === ''
                        ? null
                        : entries.find(e => e.object === o.id)?.actual
                    }
                    onChange={v => setEntry(o.id, 'actual', v)}
                  />
                ) : (
                  (r.entries?.find(e => e.object === o.id)?.actual ?? '未录入')
                )
            },
            {
              title: '实盘依据',
              render: (_, o) =>
                edit ? (
                  <Input.TextArea
                    aria-label={'实盘依据 ' + o.id}
                    rows={2}
                    value={entries.find(e => e.object === o.id)?.note}
                    onChange={e => setEntry(o.id, 'note', e.target.value)}
                  />
                ) : (
                  r.entries?.find(e => e.object === o.id)?.note || '—'
                )
            }
          ]}
        />
      )}
      {edit &&
        objects
          .filter(o => ['materialLot', 'workOrder'].includes(o.sourceKind))
          .map(o => (
            <Card key={o.id} size="small" title={'生产组分 · ' + o.id}>
              <div className="section-stack">
                <Text type="secondary">
                  实际数量须现场明确录入，包括零；组分互斥且合计等于该对象实盘量。材料、加工完成度分别填写 0 至 1
                  及依据。
                </Text>
                {(entries.find(e => e.object === o.id)?.components || []).map((c, index) => (
                  <Card key={c.id} size="small" title={'组分 ' + (index + 1)}>
                    <Form component="div" layout="vertical">
                      <Form.Item label="实测所在工序">
                        <Select
                          aria-label={'实测所在工序 ' + o.id + ' ' + c.id}
                          value={c.process || undefined}
                          options={(o.processes || []).map(value => ({value, label: value}))}
                          onChange={v => setComponent(o.id, c.id, 'process', v)}
                        />
                      </Form.Item>
                      <Form.Item label="组分材料来源">
                        <Select
                          aria-label={'组分材料来源 ' + o.id + ' ' + c.id}
                          allowClear={o.sourceKind !== 'materialLot'}
                          disabled={o.sourceKind === 'materialLot'}
                          value={c.materialLot || undefined}
                          options={(o.materialLots || []).map(l => ({
                            value: l.id,
                            label: l.id + ' · ' + l.item + ' · ' + l.batch
                          }))}
                          onChange={v => setComponent(o.id, c.id, 'materialLot', v)}
                        />
                      </Form.Item>
                      {componentField(o, c, 'actual', '组分实测量 kg', 'number')}
                      {componentField(o, c, 'materialCompletion', '组分材料完工程度', 'number')}
                      {componentField(o, c, 'processingCompletion', '组分加工完工程度', 'number')}
                      {componentField(o, c, 'materialBasis', '材料完成依据')}
                      {componentField(o, c, 'processingBasis', '加工完成依据')}
                      <Form.Item label="本组分实际证据">
                        <Upload
                          showUploadList={false}
                          beforeUpload={file => {
                            markDirty();
                            const epoch = draft.current.epoch,
                              reader = new FileReader();
                            reader.onload = () => {
                              if (epoch !== draft.current.epoch) return;
                              setEntries(rows =>
                                rows.map(e =>
                                  e.object === o.id
                                    ? {
                                        ...e,
                                        components: (e.components || []).map(row =>
                                          row.id === c.id
                                            ? {
                                                ...row,
                                                attachments: [
                                                  ...(row.attachments || []),
                                                  {
                                                    id: crypto.randomUUID(),
                                                    name: file.name,
                                                    size: file.size,
                                                    data: reader.result
                                                  }
                                                ]
                                              }
                                            : row
                                        )
                                      }
                                    : e
                                )
                              );
                            };
                            reader.readAsDataURL(file);
                            return false;
                          }}
                        >
                          <Button>上传本组分证据 {index + 1}</Button>
                        </Upload>
                        {(c.attachments || []).map(a => (
                          <Space key={a.id} wrap>
                            <a href={a.data} download={a.name}>
                              {a.name}
                            </a>
                            <Button
                              type="link"
                              onClick={() =>
                                setComponent(
                                  o.id,
                                  c.id,
                                  'attachments',
                                  c.attachments.filter(x => x.id !== a.id)
                                )
                              }
                            >
                              移除附件
                            </Button>
                          </Space>
                        ))}
                      </Form.Item>
                    </Form>
                    <Button
                      onClick={() => {
                        markDirty();
                        setEntries(rows =>
                          rows.map(e =>
                            e.object === o.id ? {...e, components: e.components.filter(x => x.id !== c.id)} : e
                          )
                        );
                      }}
                    >
                      移除此组分
                    </Button>
                  </Card>
                ))}
                <Button
                  disabled={
                    o.sourceKind === 'materialLot' && !!entries.find(e => e.object === o.id)?.components?.length
                  }
                  onClick={() => addComponent(o)}
                >
                  添加实测组分 {o.id}
                </Button>
              </div>
            </Card>
          ))}
      {!edit && <ProductionCountEvidence document={d} />}
      {edit && (
        <>
          {objects.some(o => o.sourceKind === 'batch') && (
            <>
              <Title level={5}>罐内存量计量记录</Title>
              <Text type="secondary">填写物理罐的绝对存量，按上表实盘值明确分配各批；转罐流量不能作为存量。</Text>
              {measurements.map((m, index) => (
                <Card size="small" key={index} title={'存量记录 ' + (index + 1)}>
                  <Form component="div" layout="vertical">
                    <Form.Item label="存量记录号">
                      <Input
                        aria-label={'存量记录号 ' + index}
                        value={m.id}
                        onChange={e => {
                          setMeasurement(index, 'id', e.target.value);
                          for (const o of objects.filter(o => o.location === m.physicalName))
                            setEntry(o.id, 'measurement', e.target.value);
                        }}
                      />
                    </Form.Item>
                    <Form.Item label="物理储罐">
                      <Select
                        aria-label={'物理储罐 ' + index}
                        value={m.physicalName || undefined}
                        options={resources.map(p => ({
                          value: p.physicalName,
                          label: p.physicalName + (p.block ? ' · ' + p.block : ''),
                          disabled: !!p.block
                        }))}
                        onChange={v => {
                          markDirty();
                          const resource = resources.find(p => p.physicalName === v);
                          setMeasurements(rows =>
                            rows.map((x, i) => (i === index ? {...x, physicalName: v, resource: resource.source} : x))
                          );
                          for (const o of objects.filter(o => o.location === v)) setEntry(o.id, 'measurement', m.id);
                        }}
                      />
                    </Form.Item>
                    <Form.Item label="计量方法">
                      <Select
                        aria-label={'计量方法 ' + index}
                        value={m.method}
                        onChange={v => setMeasurement(index, 'method', v)}
                        options={['质量直接称量', '罐表温密换算'].map(value => ({value, label: value}))}
                      />
                    </Form.Item>
                    {field(m, index, 'qty', '整罐实存质量 kg', 'number')}
                    {field(m, index, 'measuredAt', '实际测量时间', 'datetime-local')}
                    {field(m, index, 'validUntil', '计量记录有效截止', 'date')}
                    {m.method === '罐表温密换算' && (
                      <>
                        {[
                          ['volume', '罐表体积 m³'],
                          ['density', '密度 kg/m³'],
                          ['temperature', '温度 ℃'],
                          ['factor', '修正系数']
                        ].map(([k, label]) => field(m, index, k, label, 'number'))}
                        {field(m, index, 'tableVersion', '罐容表版本')}
                        {field(m, index, 'conversionBasis', '批准换算来源', 'note')}
                      </>
                    )}
                    {field(m, index, 'basis', '计量方法及证据依据', 'note')}
                    <Form.Item label="本条计量证据附件">
                      <Upload
                        showUploadList={false}
                        beforeUpload={file => {
                          markDirty();
                          const epoch = draft.current.epoch,
                            reader = new FileReader();
                          reader.onload = () => {
                            if (epoch !== draft.current.epoch) return;
                            setMeasurements(rows =>
                              rows.map((row, i) =>
                                i === index
                                  ? {
                                      ...row,
                                      attachments: [
                                        ...row.attachments,
                                        {id: crypto.randomUUID(), name: file.name, size: file.size, data: reader.result}
                                      ]
                                    }
                                  : row
                              )
                            );
                          };
                          reader.readAsDataURL(file);
                          return false;
                        }}
                      >
                        <Button>上传本条计量证据</Button>
                      </Upload>
                      {m.attachments.map(a => (
                        <div key={a.id}>{a.name}</div>
                      ))}
                    </Form.Item>
                  </Form>
                  <Button
                    onClick={() => {
                      markDirty();
                      setMeasurements(rows => rows.filter((_, i) => i !== index));
                    }}
                  >
                    移除此条计量记录
                  </Button>
                </Card>
              ))}
              <Button
                onClick={() => {
                  markDirty();
                  setMeasurements(rows => [
                    ...rows,
                    {
                      id: '',
                      resource: '',
                      physicalName: '',
                      method: '质量直接称量',
                      qty: '',
                      unit: 'kg',
                      measuredAt: '',
                      validUntil: '',
                      basis: '',
                      attachments: [],
                      allocations: []
                    }
                  ]);
                }}
              >
                添加存量计量记录
              </Button>
            </>
          )}
          <Space wrap>
            <Button loading={busy} onClick={() => run('recordCount', {entries, measurements: payloadMeasurements})}>
              保存本人实盘记录
            </Button>
            <Button type="primary" loading={busy} onClick={() => run('handoffCount')}>
              将已保存实盘交复核
            </Button>
          </Space>
        </>
      )}
      {!edit &&
        (r.measurements || []).map(m => (
          <Card size="small" title={m.id + ' · ' + m.physicalName} key={m.id}>
            <Text>
              {m.qty} {m.unit} · {m.measuredAt} · 有效至 {m.validUntil}
            </Text>
            <p>{m.basis}</p>
            {(m.attachments || []).map(a => (
              <div key={a.id}>
                <a href={a.data} download={a.name}>
                  {a.name}
                </a>
              </div>
            ))}
          </Card>
        ))}
      {(review || (user.id === d.maker && r.stage !== '范围准备' && ['草稿', '已退回'].includes(d.status))) && (
        <>
          <Form component="div" layout="vertical">
            <Form.Item label={review ? '实盘复核依据' : '重新盘点原因'}>
              <Input.TextArea
                aria-label="实盘复核依据或重开原因"
                rows={3}
                value={reason}
                onChange={e => {
                  markDirty();
                  setReason(e.target.value);
                }}
              />
            </Form.Item>
          </Form>
          <Space wrap>
            {review ? (
              <>
                <Button type="primary" loading={busy} onClick={() => run('reviewCount', {reason})}>
                  确认实盘复核
                </Button>
                <Button loading={busy} onClick={() => run('returnCount', {reason})}>
                  退回原盘点人补正
                </Button>
              </>
            ) : (
              <Button loading={busy} onClick={() => run('reopenCount', {reason})}>
                关闭本轮并重新准备范围
              </Button>
            )}
          </Space>
        </>
      )}
      {error && <Alert type="error" showIcon title={error} />}
    </section>
  );
}
