import React, {useState} from 'react';
import {
  Alert,
  Button,
  DatePicker,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import dayjs from 'dayjs';
import {budgetAction, budgetBalance} from './domain/budget.mjs';
import {userLabel} from './ui/display-format.mjs'; // WP-FIX AUD-1-ui-e2e-4 (UI-09)

const {Title, Text} = Typography;
const money = value => (Number(value || 0) / 100).toLocaleString('zh-CN', {style: 'currency', currency: 'CNY'});
const color = value => (value === '已批准' ? 'green' : value === '待审核' ? 'gold' : 'default');

// WP-FIX UI-18: budget versions are prepared from the purchase request, order or asset page; an invoice only shows its
// budget reference and actual.
const budgetCreatingCodes = ['PR', 'PO', 'FA'];
export default function BudgetControlPanel({state, document, user, transact}) {
  const [task, setTask] = useState(null),
    [form] = Form.useForm(),
    [busy, setBusy] = useState(false);
  const versions = (state.budgetVersions || [])
    .filter(row => row.org === document.org)
    .sort((a, b) => b.id.localeCompare(a.id));
  const reference = document.budgetReference,
    version = versions.find(row => row.id === reference?.budgetVersion),
    line = version?.lines.find(row => row.id === reference?.line),
    balance = version && line ? budgetBalance(state, version.id, line.id) : null;
  const adjustments = (state.budgetAdjustments || [])
    .filter(row => !version || row.budgetVersion === version.id)
    .sort((a, b) => b.id.localeCompare(a.id));
  const events = (state.budgetEvents || [])
    .filter(row => reference && row.budgetVersion === reference.budgetVersion && row.line === reference.line)
    .sort((a, b) => b.id.localeCompare(a.id));
  const options = versions
    .filter(row => row.status === '已批准')
    .flatMap(row =>
      row.lines.map(item => {
        const current = budgetBalance(state, row.id, item.id);
        return {
          value: `${row.id}|${item.id}`,
          project: row.project,
          label: `${row.project} · ${row.name} · ${item.category} · 可用 ${money(current.available)}`
        };
      })
    );
  const run = async (action, payload, label) => {
    setBusy(true);
    try {
      await transact(s => budgetAction(s, action, payload, user), action);
      setTask(null);
      form.resetFields();
    } finally {
      setBusy(false);
    }
  };
  const submit = async () => {
    const values = await form.validateFields(),
      requestId = crypto.randomUUID();
    if (task === 'create')
      return run(
        'createVersion',
        {
          project: values.project,
          name: values.name,
          effective: values.effective.format('YYYY-MM-DD'),
          lines: [{id: 'L1', category: values.category, amount: values.amount}],
          requestId
        },
        'createBudgetVersion'
      );
    if (task === 'bind') {
      const [budgetVersion, lineId] = values.line.split('|');
      return run(
        'bindDocument',
        {document: document.id, budgetVersion, line: lineId, project: values.project, amount: values.amount, requestId},
        'bindBudget'
      );
    }
    if (task === 'adjust')
      return run(
        'requestAdjustment',
        {
          budgetVersion: version.id,
          line: line.id,
          amount: values.amount,
          reason: values.reason,
          expectedRevision: balance.revision,
          requestId
        },
        'requestBudgetAdjustment'
      );
  };
  return (
    <section className="surface">
      <Space orientation="vertical" size={tokens.token.padding} style={{width: '100%'}}>
        <Title level={5} style={{margin: 0}}>
          项目预算生命周期
        </Title>
        {!reference ? (
          <Alert
            type="info"
            showIcon
            title="当前单据尚未绑定项目预算"
            description="项目采购可绑定已批准预算行；请购送审形成占用，订单批准转承诺，发票或资产验收转实际。"
          />
        ) : (
          <>
            <Descriptions
              size="small"
              column={{xs: 1, sm: 2, lg: 4}}
              items={[
                {key: 'project', label: '项目', children: reference.project},
                {key: 'version', label: '预算版本', children: reference.budgetVersion},
                {key: 'line', label: '预算行', children: line?.category || reference.line},
                {
                  key: 'bound',
                  label: document.code === 'PR' || document.code === 'FA' ? '本单金额' : '请购绑定金额',
                  children: money(reference.amount)
                },
                ...(reference.committed != null
                  ? [{key: 'committed', label: '本单承诺', children: money(reference.committed)}]
                  : []),
                {key: 'approved', label: '批准预算', children: money(balance?.approved)},
                {key: 'adjustment', label: '批准调整', children: money(balance?.adjustment)},
                {
                  key: 'used',
                  label: '占用 / 承诺 / 实际',
                  children: `${money(balance?.occupied)} / ${money(balance?.committed)} / ${money(balance?.actual)}`
                },
                {key: 'available', label: '可用预算', children: <Text strong>{money(balance?.available)}</Text>}
              ]}
            />
            <Alert
              type="success"
              showIcon
              title="预算引用已冻结到单据版本"
              description="提交、批准和执行时仍会核对项目、组织、版本、并发修订及剩余额度。"
            />
          </>
        )}
        <Space wrap>
          {user.role === '经办员' && budgetCreatingCodes.includes(document.code) && (
            <Button
              onClick={() => {
                form.resetFields();
                form.setFieldsValue({
                  project: document.fields?.['项目'] || '',
                  effective: dayjs(state.accessDate || document.date)
                });
                setTask('create');
              }}
            >
              新建预算版本
            </Button>
          )}
          {!reference && user.id === document.maker && ['草稿', '已退回'].includes(document.status) && (
            <Button
              type="primary"
              disabled={!options.length}
              onClick={() => {
                form.resetFields();
                setTask('bind');
              }}
            >
              绑定已批准预算
            </Button>
          )}
          {reference && user.role === '经办员' && version?.status === '已批准' && (
            <Button
              onClick={() => {
                form.resetFields();
                setTask('adjust');
              }}
            >
              申请预算调整
            </Button>
          )}
        </Space>
        <Title level={5} style={{marginBottom: 0}}>
          预算版本
        </Title>
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          scroll={{x: 'max-content'}}
          dataSource={versions}
          columns={[
            {title: '版本', dataIndex: 'id'},
            {title: '项目', dataIndex: 'project'},
            {title: '名称', dataIndex: 'name'},
            {
              title: '金额',
              align: 'right',
              render: (_, row) => money(row.lines.reduce((sum, item) => sum + item.amount, 0))
            },
            {title: '预算口径', render: (_, row) => (row.basis ? `${row.basis.taxBasis} · 人民币` : '按当前发布口径')},
            {title: '状态', dataIndex: 'status', render: value => <Tag color={color(value)}>{value}</Tag>},
            {title: '制单人', dataIndex: 'maker', render: value => userLabel(value)},
            {title: '审核人', dataIndex: 'reviewer', render: value => (value ? userLabel(value) : '—')},
            {
              title: '操作',
              render: (_, row) =>
                row.status === '待审核' && user.role === '审核员' && user.id !== row.maker ? (
                  <Button
                    size="small"
                    onClick={() =>
                      run('approveVersion', {id: row.id, expectedSequence: row.sequence}, 'approveBudgetVersion')
                    }
                  >
                    独立批准
                  </Button>
                ) : (
                  '—'
                )
            }
          ]}
        />
        <Title level={5} style={{marginBottom: 0}}>
          调整与追加
        </Title>
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          scroll={{x: 'max-content'}}
          dataSource={adjustments}
          columns={[
            {title: '申请', dataIndex: 'id'},
            {title: '项目', dataIndex: 'project'},
            {title: '预算行', dataIndex: 'line'},
            {title: '调整金额', dataIndex: 'amount', align: 'right', render: money},
            {title: '依据', dataIndex: 'reason'},
            {title: '状态', dataIndex: 'status', render: value => <Tag color={color(value)}>{value}</Tag>},
            {
              title: '操作',
              render: (_, row) =>
                row.status === '待审核' && user.role === '审核员' && user.id !== row.maker ? (
                  <Button
                    size="small"
                    onClick={() => run('approveAdjustment', {id: row.id}, 'approveBudgetAdjustment')}
                  >
                    独立批准
                  </Button>
                ) : (
                  '—'
                )
            }
          ]}
        />
        {reference && (
          <>
            <Title level={5} style={{marginBottom: 0}}>
              预算台账
            </Title>
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={events}
              columns={[
                {title: '事件', dataIndex: 'id'},
                {title: '类型', dataIndex: 'kind'},
                {title: '桶', dataIndex: 'bucket'},
                {title: '金额', dataIndex: 'amount', align: 'right', render: money},
                {title: '来源单据', dataIndex: 'source'},
                {title: '依据', dataIndex: 'evidence'},
                {title: '日期', dataIndex: 'date'}
              ]}
              locale={{emptyText: '尚无占用、承诺或实际'}}
            />
          </>
        )}
      </Space>
      <Modal
        open={!!task}
        title={{create: '新建项目预算版本', bind: '绑定已批准预算', adjust: '申请预算调整'}[task]}
        onCancel={() => setTask(null)}
        onOk={submit}
        confirmLoading={busy}
        okText="提交"
        cancelText="取消"
        forceRender
      >
        <Form form={form} layout="vertical">
          {task === 'create' && (
            <>
              <Form.Item name="project" label="项目稳定标识" rules={[{required: true}]}>
                <Input />
              </Form.Item>
              <Form.Item name="name" label="预算版本名称" rules={[{required: true}]}>
                <Input />
              </Form.Item>
              <Form.Item name="effective" label="生效日期" rules={[{required: true}]}>
                <DatePicker className="full-control" />
              </Form.Item>
              <Form.Item name="category" label="预算科目" rules={[{required: true}]}>
                <Input />
              </Form.Item>
              <Form.Item name="amount" label="批准预算金额（元）" rules={[{required: true}]}>
                <InputNumber className="full-control" min={0.01} precision={2} />
              </Form.Item>
            </>
          )}
          {task === 'bind' && (
            <>
              <Form.Item name="line" label="批准预算行" rules={[{required: true}]}>
                <Select
                  options={options}
                  onChange={value => form.setFieldValue('project', options.find(row => row.value === value)?.project)}
                />
              </Form.Item>
              <Form.Item name="project" label="项目稳定标识" rules={[{required: true}]}>
                <Input />
              </Form.Item>
              <Form.Item name="amount" label="本单预算金额（元）" rules={[{required: true}]}>
                <InputNumber className="full-control" min={0.01} precision={2} />
              </Form.Item>
            </>
          )}
          {task === 'adjust' && (
            <>
              <Form.Item name="amount" label="调整金额（元，可为负）" rules={[{required: true}]}>
                <InputNumber className="full-control" precision={2} />
              </Form.Item>
              <Form.Item name="reason" label="调整依据" rules={[{required: true}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>
    </section>
  );
}
