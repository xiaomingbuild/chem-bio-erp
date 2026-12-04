import {approverBlock, sameActor} from './ui/access.mjs';

import {tokens} from '../../design-system/theme.jsx';
import React, {useState} from 'react';
import {Alert, Button, Space, Tabs, Modal, Form, Input, DatePicker, Upload, Descriptions, Typography} from 'antd';
import dayjs from 'dayjs';
import {needsEstimateEvidence, estimateEvidenceAction, exportEstimateEvidence} from './domain/opening-evidence.mjs';
import {importCSV, parseImportCSV} from './domain/imports.mjs';
import {useViewState} from './view-state.jsx';
import {Status} from '../../design-system/theme.jsx';
const {Text} = Typography;
const download = (name, csv) => {
  const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'})),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
};
function DateValue({value, onChange, ...props}) {
  return (
    <DatePicker
      {...props}
      value={value ? dayjs(value) : null}
      onChange={(_, v) => onChange(v)}
      className="full-control"
    />
  );
}
export default function OpeningEvidencePanel({state, user, transact, setTask, Grid}) {
  const [tab, setTab] = useViewState('MIG:evidenceTab', 'sources'),
    [source, setSource] = useState(null),
    [detail, setDetail] = useState(null),
    [form] = Form.useForm(),
    [files, setFiles] = useState({}),
    [rows, setRows] = useState({}),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const requests = state.estimateEvidenceRequests || [],
    record = requests.find(r => r.id === detail),
    canRequest = ['经办员', '系统管理员'].includes(user.role);
  const start = e => {
    setSource(e);
    setRows({});
    setFiles({});
    setError('');
    form.resetFields();
    form.setFieldsValue({date: '2026-09-30', number: 'BZ-' + e.legacyKey});
  };
  async function upload(file, key) {
    try {
      const content = await file.text(),
        lines = parseImportCSV(content);
      if (lines.length !== 1) throw Error('每份补证文件必须恰好包含该笔暂估的一行明细');
      setRows(old => ({...old, [key]: lines[0]}));
      setFiles(old => ({...old, [key]: {name: file.name, content, kind: key}}));
      setError('');
    } catch (e) {
      setError(e.message);
      setRows(old => ({...old, [key]: null}));
      setFiles(old => ({...old, [key]: null}));
    }
    return false;
  }
  async function submit() {
    try {
      const values = await form.validateFields();
      if (!rows.line || !rows.reference) {
        setError('请分别上传来源资料与独立核对资料');
        return;
      }
      setBusy(true);
      let failure;
      const ok = await transact(s => {
        try {
          return estimateEvidenceAction(
            s,
            'request',
            {...values, estimate: source.id, line: rows.line, reference: rows.reference, files: Object.values(files)},
            user
          );
        } catch (e) {
          failure = e.message;
          throw e;
        }
      }, 'request');
      if (ok) {
        setSource(null);
        setTab('requests');
      } else setError(failure || '提交未成功，当前资料已保留');
    } catch (e) {
      if (!e.errorFields) setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const act = (r, action) => {
    const payload = {id: r.id, version: r.version};
    if (['reject', 'cancel'].includes(action))
      setTask({
        title: action === 'reject' ? '驳回暂估补证' : '撤回暂估补证',
        fields: [{key: 'reason', label: '处理依据', type: 'text'}],
        apply: (s, v) => estimateEvidenceAction(s, action, {...payload, ...v}, user)
      });
    else transact(s => estimateEvidenceAction(s, action, payload, user), action);
  };
  const exportRecord = async (r, reference) => {
    let csv;
    const ok = await transact(s => {
      const result = exportEstimateEvidence(s, r.id, user, reference);
      csv = result.csv;
      return result.state;
    }, 'export');
    if (ok) download(r.number + (reference ? '-核对.csv' : '-原件.csv'), csv);
  };
  const fields = [
    ['key', '原系统明细号'],
    ['supplier', '供应商'],
    ['item', '物料'],
    ['qty', '未票 kg'],
    ['amount', '暂估金额（元）'],
    ['stock', '期初库存明细'],
    ['workQty', '工单材料 kg'],
    ['material', '原生产材料明细'],
    ['expenseQty', '历史损益 kg'],
    ['expenseAccount', '损益科目'],
    ['reason', '数量与去向依据']
  ];
  return (
    <>
      <Alert
        className="inline-error"
        type="info"
        showIcon
        title="补证只建立可办理的未票来源，不改变已入账余额。"
        description="需要原实收未票明细、库存或成本去向与独立核对资料。资料不符时先更正原件，不能用补证修改原暂估金额。"
      />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'sources',
            label: '缺少来源的期初暂估',
            children: (
              <Grid
                rows={state.estimates.filter(e => needsEstimateEvidence(state, e))}
                columns={[
                  ['legacyKey', '原系统明细号'],
                  ['supplier', '供应商'],
                  ['amount', '原暂估', 'money'],
                  ['open', '未清余额', 'money'],
                  ['legacyDate', '原业务日期']
                ]}
                actions={e =>
                  canRequest && (
                    <Button
                      type="link"
                      disabled={requests.some(r => r.estimate === e.id && ['待审核', '已批准'].includes(r.status))}
                      onClick={() => start(e)}
                    >
                      补充来源依据
                    </Button>
                  )
                }
              />
            )
          },
          {
            key: 'requests',
            label: '补证申请与执行',
            children: (
              <Grid
                rows={requests}
                columns={[
                  ['number', '补证申请号'],
                  ['estimate', '原暂估'],
                  ['date', '补证日期'],
                  ['status', '状态', 'status'],
                  ['reason', '补证依据']
                ]}
                actions={r => (
                  <>
                    <Button type="link" onClick={() => setDetail(r.id)}>
                      查看补证资料
                    </Button>
                    {r.status === '待审核' && user.role === '审核员' && (
                      <>
                        <Button type="link" onClick={() => act(r, 'approve')}>
                          批准补证
                        </Button>
                        <Button type="link" onClick={() => act(r, 'reject')}>
                          驳回
                        </Button>
                      </>
                    )}
                    {r.status === '已批准' &&
                      user.role === '执行员' &&
                      (approverBlock(r.reviewer, user) ? (
                        <Text type="secondary">{approverBlock(r.reviewer, user)}</Text>
                      ) : (
                        <Button type="link" onClick={() => act(r, 'execute')}>
                          补建未票来源
                        </Button>
                      ))}
                    {['待审核', '已批准'].includes(r.status) && sameActor(r.maker, user.id) && (
                      <Button type="link" onClick={() => act(r, 'cancel')}>
                        撤回修正
                      </Button>
                    )}
                  </>
                )}
              />
            )
          }
        ]}
      />
      <Modal
        open={!!source}
        title="补充期初暂估来源"
        width={tokens.overlay.comparison}
        onCancel={() => setSource(null)}
        onOk={submit}
        okText="核对并提交独立审核"
        cancelText="取消"
        confirmLoading={busy}
      >
        {source && (
          <>
            <Descriptions
              items={[
                {key: 'key', label: '原系统明细号', children: source.legacyKey},
                {key: 'party', label: '供应商', children: source.supplier},
                {key: 'amount', label: '原入账金额', children: (source.amount / 100).toFixed(2) + '元'}
              ]}
            />
            <Form form={form} layout="vertical">
              <Form.Item name="number" label="补证申请号" rules={[{required: true}]}>
                <Input />
              </Form.Item>
              <Form.Item name="date" label="补证日期" rules={[{required: true}]}>
                <DateValue />
              </Form.Item>
              <Form.Item name="reason" label="补证依据" rules={[{required: true}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            </Form>
            <Space wrap>
              <Button
                onClick={() =>
                  download(
                    '暂估补证模板.csv',
                    importCSV([
                      {
                        kind: '暂估',
                        key: source.legacyKey,
                        supplier: source.supplier,
                        amount: (source.amount / 100).toFixed(2),
                        date: source.legacyDate,
                        unit: 'kg'
                      }
                    ])
                  )
                }
              >
                下载补证模板
              </Button>
              {[
                ['line', '读取补充来源 CSV'],
                ['reference', '读取独立核对 CSV']
              ].map(([key, label]) => (
                <Upload key={key} beforeUpload={f => upload(f, key)} showUploadList={false} accept=".csv,text/csv">
                  <Button>{label}</Button>
                </Upload>
              ))}
            </Space>
            <Text className="add-line">
              {Object.values(files)
                .filter(Boolean)
                .map(f => f.name)
                .join('；')}
            </Text>
            {error && <Alert className="inline-error" type="error" showIcon title={error} />}
            <Grid
              nested
              rows={Object.entries(rows)
                .filter(([, r]) => r)
                .map(([key, r]) => ({...r, id: key, group: key === 'line' ? '补充来源' : '独立核对'}))}
              columns={[['group', '资料'], ...fields]}
            />
          </>
        )}
      </Modal>
      <Modal
        open={!!record}
        title="期初暂估补证资料"
        width={tokens.overlay.evidence}
        footer={<Button onClick={() => setDetail(null)}>关闭</Button>}
        onCancel={() => setDetail(null)}
      >
        {record && (
          <>
            <Space wrap>
              <Text strong>{record.number}</Text>
              <Status value={record.status} />
              <Button onClick={() => exportRecord(record, false)}>下载补充原件</Button>
              <Button onClick={() => exportRecord(record, true)}>下载独立核对资料</Button>
            </Space>
            <Descriptions
              items={[
                {key: 'original', label: '原入账金额', children: (record.original.amount / 100).toFixed(2) + '元'},
                {key: 'files', label: '原文件', children: record.originalFiles.map(f => f.name).join('；')},
                {key: 'source', label: '生成来源', children: record.result || '待执行'}
              ]}
            />
            <Grid
              nested
              rows={[
                {...record.line, id: 'source', group: '补充来源'},
                {...record.reference, id: 'reference', group: '独立核对'}
              ]}
              columns={[['group', '资料'], ...fields]}
            />
            <Grid
              nested
              rows={record.history.map((h, i) => ({...h, id: String(i)}))}
              columns={[
                ['action', '动作'],
                ['user', '办理人'],
                ['time', '时间'],
                ['reason', '依据']
              ]}
            />
          </>
        )}
      </Modal>
    </>
  );
}
