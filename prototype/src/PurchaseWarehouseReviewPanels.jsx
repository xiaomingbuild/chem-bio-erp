// WP-FIX AUD-1-purchase-warehouse-7/-8 (§14.4 U18、U19; §14.5): the page entries of two independent reviews that follow
// an executed warehouse document — the receipt measurement review (PUR-06: which recorded quantity settles a receipt
// whose shipped, weighbridge, tank and received quantities disagree) and the count excess-loss approval (PUR-17: the
// loss above the registered quota, held on 1901, approved as a normal or abnormal loss). Both call the domain actions
// the tests exercise; the block functions say why the current user cannot act.
import React, {useState} from 'react';
import {Alert, Button, Descriptions, Form, Input, Modal, Select, Space, Table, Typography} from 'antd';
import {Status} from '../../design-system/theme.jsx';
import {users} from './domain/context.mjs';
import {
  receiptMeasurementAction,
  receiptMeasurementQuantities,
  receiptMeasurementReviewBlock
} from './domain/receipt-measurement.mjs';
import {countLossAction, countLossBlock, countLossClassifications} from './domain/inventory-controls.mjs';

const {Title, Text} = Typography;
const person = id => users.find(u => u.id === id)?.name || id || '—';
const yuan = cents =>
  (Number(cents || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const shown = value => (value === undefined || value === null || value === '' ? '未登记' : String(value));

function useTask(transact) {
  const [task, setTask] = useState(null),
    [error, setError] = useState(''),
    [form] = Form.useForm();
  const open = next => {
    setError('');
    form.resetFields();
    setTask({...next, requestId: globalThis.crypto?.randomUUID?.() || String(Date.now())});
  };
  const submit = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    let failure = '';
    const ok = await transact(current => {
      try {
        return task.apply(current, values, task.requestId);
      } catch (e) {
        failure = e.message;
        throw e;
      }
    }, task.type);
    if (ok) setTask(null);
    else setError(failure || '办理未完成，输入已保留');
  };
  return {task, setTask, error, form, open, submit};
}

export function ReceiptMeasurementPanel({state, user, document: d, transact}) {
  const {task, setTask, error, form, open, submit} = useTask(transact);
  const result = d.measurementResult,
    review = d.measurementReview;
  if (!result) return null;
  const block = receiptMeasurementReviewBlock(state, d, user),
    pending = review?.status === '待计量复核';
  const recorded = receiptMeasurementQuantities.filter(key => result[key] !== undefined);
  const differences = (review?.differences || []).map((row, index) => ({...row, id: row.quantity + index}));
  return (
    <section className="surface">
      <div className="section-title">
        <div>
          <Title level={5}>收货计量复核</Title>
          <Text type="secondary">
            四种数量分别保存；差异经独立审核员确定结算量后才能结算或匹配发票，库存仍按实收量。
          </Text>
        </div>
        <Space wrap>
          {review ? <Status value={review.status} /> : <Text type="secondary">无计量差异</Text>}
          {pending && block && <Text type="secondary">{block}</Text>}
          {pending && (
            <Button
              disabled={!!block}
              onClick={() =>
                open({
                  type: 'reviewReceiptMeasurement',
                  title: '登记收货计量复核结论',
                  apply: (s, values, requestId) =>
                    receiptMeasurementAction(s, {receipt: d.id, ...values, requestId}, user)
                })
              }
            >
              登记复核结论
            </Button>
          )}
        </Space>
      </div>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'shipped', label: '发货量', children: shown(result.发货量)},
          {
            key: 'net',
            label: '净重（毛重－皮重）',
            children: `${shown(result.净重)}（${shown(result.毛重)}－${shown(result.皮重)}）`
          },
          {
            key: 'tank',
            label: '入罐量（罐增量＋同期出罐）',
            children:
              result.入罐量 === undefined ? '未登记' : `${result.入罐量}（${result.罐增量}＋${result.同期出罐}）`
          },
          {key: 'received', label: '实收量', children: shown(result.实收量)},
          {
            key: 'settled',
            label: '结算量',
            children:
              review?.status === '已复核'
                ? `${shown(result.结算量)}（复核取${review.settlementQuantity}）`
                : pending
                  ? '待计量复核'
                  : shown(result.结算量)
          },
          {
            key: 'basis',
            label: '结算量口径',
            children: result.basis
              ? `${result.basis.settlementQuantity} · 容差 ${result.basis.tolerancePercent}% · ${result.basis.rule} V${result.basis.version}`
              : '未配置'
          },
          ...(review?.status === '已复核'
            ? [
                {
                  key: 'reviewer',
                  label: '复核人',
                  children: person(review.reviewer) + ' · ' + shown(review.reviewedOn)
                },
                {key: 'reason', label: '复核结论', children: review.reason}
              ]
            : [])
        ]}
      />
      {differences.length > 0 && (
        <Table
          size="small"
          rowKey="id"
          pagination={false}
          scroll={{x: 'max-content'}}
          dataSource={differences}
          columns={[
            {title: '对照数量', dataIndex: 'quantity'},
            {title: '对照值', dataIndex: 'value'},
            {title: '实收量', dataIndex: 'received'},
            {title: '差异', dataIndex: 'difference'},
            {title: '说明', dataIndex: 'note'}
          ]}
        />
      )}
      <Modal
        open={!!task}
        title={task?.title}
        onCancel={() => setTask(null)}
        onOk={submit}
        okText="提交"
        cancelText="取消"
        forceRender
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        <Form form={form} layout="vertical">
          <Form.Item
            name="settlementQuantity"
            label="结算量取"
            rules={[{required: true, message: '请选择本次已登记的结算量'}]}
          >
            <Select options={recorded.map(key => ({value: key, label: `${key} ${result[key]}`}))} />
          </Form.Item>
          <Form.Item
            name="reason"
            label="复核结论"
            rules={[{required: true, whitespace: true, message: '请填写计量复核结论'}]}
          >
            <Input.TextArea autoSize />
          </Form.Item>
        </Form>
      </Modal>
    </section>
  );
}

export function CountLossPanel({state, user, document: d, transact}) {
  const {task, setTask, error, form, open, submit} = useTask(transact);
  const loss = d.excessLoss;
  if (!loss) return null;
  const block = countLossBlock(state, d, user),
    pending = loss.status === '待损失审批';
  return (
    <section className="surface">
      <div className="section-title">
        <div>
          <Title level={5}>超定额损失审批</Title>
          <Text type="secondary">
            定额内盘亏计入管理费用；超定额部分先转 {loss.account}，经独立审批判定正常或非正常损失后转出。
          </Text>
        </div>
        <Space wrap>
          <Status value={loss.status} />
          {pending && block && <Text type="secondary">{block}</Text>}
          {pending && (
            <Button
              type="primary"
              disabled={!!block}
              onClick={() =>
                open({
                  type: 'approveCountLoss',
                  title: '批准盘点超定额损失',
                  apply: (s, values) => countLossAction(s, 'approve', {count: d.id, ...values}, user)
                })
              }
            >
              批准
            </Button>
          )}
        </Space>
      </div>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'loss', label: '盘亏', children: `${loss.loss} kg`},
          {key: 'quota', label: '定额损耗', children: `${loss.quota} kg`},
          {key: 'excess', label: '超定额损耗', children: `${loss.qty} kg`},
          {key: 'value', label: '待处理金额', children: `${yuan(loss.value)} 元（${loss.account}）`},
          {key: 'executed', label: '盘点执行人', children: person(loss.executedBy)},
          ...(loss.status === '已批准损失'
            ? [
                {key: 'class', label: '损失判定', children: loss.classification},
                {key: 'by', label: '审批人', children: person(loss.approvedBy) + ' · ' + shown(loss.approvedOn)},
                {key: 'reason', label: '审批依据', children: loss.reason}
              ]
            : [])
        ]}
      />
      <Modal
        open={!!task}
        title={task?.title}
        onCancel={() => setTask(null)}
        onOk={submit}
        okText="批准"
        cancelText="取消"
        forceRender
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        <Form form={form} layout="vertical">
          <Form.Item
            name="classification"
            label="损失判定"
            rules={[{required: true, message: '请明确正常或非正常损失'}]}
          >
            <Select options={countLossClassifications.map(value => ({value, label: value}))} />
          </Form.Item>
          <Form.Item
            name="reason"
            label="审批依据"
            rules={[{required: true, whitespace: true, message: '请填写损失审批依据'}]}
          >
            <Input.TextArea autoSize />
          </Form.Item>
        </Form>
      </Modal>
    </section>
  );
}
