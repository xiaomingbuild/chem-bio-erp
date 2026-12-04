import {approverBlock, canAccess, docApprovers, moduleAllowed, operationAllowed} from './ui/access.mjs';
import React, {useState} from 'react';
import {
  Alert,
  Button,
  Checkbox,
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
import dayjs from 'dayjs';
import {Status, tokens} from '../../design-system/theme.jsx';
import {command} from './erp-store.mjs';

import {
  varianceScope,
  varianceProducts,
  VARIANCE_POLICY_NOTE,
  VARIANCE_RULE,
  VARIANCE_PENDING,
  VARIANCE_RESOLUTIONS
} from './domain/variance.mjs';
const {Title, Text} = Typography;
// F-VAR-N01/N03/N05: analysis scope and standard snapshot, the price/mix/yield result, significance marks and the
// responsible departments' improvement registration, worked on the VAR document's own pages.
const yuan = n =>
  n === null || n === undefined
    ? VARIANCE_PENDING
    : (n / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const kg = n => (n === null || n === undefined ? '—' : Number(n).toLocaleString('zh-CN', {maximumFractionDigits: 6}));
const table = {size: 'small', pagination: false, scroll: {x: 'max-content'}};
const departments = state =>
  (state.configuration || [])
    .filter(r => r.type === 'department' && r.status === '有效')
    .map(r => ({value: r.key, label: r.content?.name || r.key}));

export default function VariancePanel({state, document: d, user, view, dirty, transact, modules}) {
  const [dialog, setDialog] = useState(null),
    [marks, setMarks] = useState(() =>
      Object.fromEntries((d.varianceReview?.marks || []).map(m => [m.line, m.department]))
    );
  const [form] = Form.useForm(),
    products = Form.useWatch('products', form);
  const run = (type, values) =>
    transact(s => command(s, modules, d.id, type, user, {requestId: crypto.randomUUID(), ...values}, d.version), type);
  const result = d.varianceResult,
    scope = d.analysisScope,
    standard = d.standardSnapshot;
  const editable = ['草稿', '已退回'].includes(d.status),
    canBuild =
      editable &&
      canAccess(user, [
        ['sameAs', () => d.maker],
        ['modules', () => 'VAR'],
        ['operations', () => 'save']
      ]);
  const step = d.approvalPlan?.steps?.[d.approvalPlan.index],
    canMark =
      view === 'A' &&
      d.status === '待审核' &&
      canAccess(user, [
        ['sameAs', () => step],
        ['differentFrom', () => d.maker],
        ['roles', () => ['审核员', '记账员']],
        ['operations', () => 'approve']
      ]);
  const registerBlock = !['经办员', '执行员'].includes(user.role)
    ? '须由责任部门经办岗位登记'
    : !operationAllowed(user, 'save')
      ? '当前授权不允许保存'
      : approverBlock(docApprovers(d), user) || '';
  let preview = null,
    previewError = '';
  if (dialog === 'scope' && products?.length) {
    try {
      preview = varianceScope(state, {period: d.fields['期间'], family: d.fields['产品族'], products, org: d.org});
    } catch (e) {
      previewError = e.message;
    }
  }
  const previewItems = preview
    ? [
        ...new Set([
          ...preview.rows.flatMap(r => r.materials.map(m => m.item)),
          ...preview.rows.flatMap(r =>
            (state.workOrders[r.order]?.recipe?.lines || []).map(l => l.item).filter(Boolean)
          )
        ])
      ].sort()
    : [];
  const openScope = () => {
    form.resetFields();
    form.setFieldsValue({
      products: scope?.products || [],
      processingRate: standard?.processingRate ?? null,
      ...Object.fromEntries((standard?.prices || []).map(p => ['price:' + p.item, p.price]))
    });
    setDialog('scope');
  };
  const buildScope = async () => {
    const v = form.getFieldsValue(true);
    const prices = Object.fromEntries(previewItems.map(item => [item, v['price:' + item]]));
    if (await run('buildVarianceScope', {products: v.products || [], prices, processingRate: v.processingRate}))
      setDialog(null);
  };
  const [improvement, setImprovement] = useState(null),
    [impForm] = Form.useForm();
  const openImprovement = (item, kind) => {
    impForm.resetFields();
    impForm.setFieldsValue(
      kind === 'register'
        ? {...item.registration, dueDate: item.registration?.dueDate ? dayjs(item.registration.dueDate) : null}
        : {department: undefined, reason: ''}
    );
    setImprovement({item, kind});
  };
  const saveImprovement = async () => {
    const v = await impForm.validateFields();
    const ok =
      improvement.kind === 'register'
        ? await run('registerVarianceImprovement', {
            improvement: improvement.item.id,
            reasonCategory: v.reasonCategory,
            owner: v.owner,
            measure: v.measure,
            dueDate: v.dueDate?.format('YYYY-MM-DD'),
            resolution: v.resolution,
            resolutionEvidence: v.resolutionEvidence
          })
        : await run('reassignVarianceImprovement', {
            improvement: improvement.item.id,
            department: v.department,
            reason: v.reason
          });
    if (ok) setImprovement(null);
  };
  const lineColumns = [
    {title: '工单', dataIndex: 'order'},
    {title: '产品', dataIndex: 'product'},
    {title: '成本项目', dataIndex: 'item'},
    {title: '实际用量 kg', dataIndex: 'AQ', align: 'right', render: kg},
    {
      title: '标准用量 kg',
      dataIndex: 'SQ',
      align: 'right',
      render: (v, r) => (r.kind === '材料' ? (v === null ? '标准用量待确认' : kg(v)) : '—')
    },
    {
      title: '实际单价',
      dataIndex: 'AP',
      align: 'right',
      render: v => (v === null || v === undefined ? '—' : v.toFixed(4))
    },
    {
      title: '标准单价',
      dataIndex: 'SP',
      align: 'right',
      render: (v, r) => (r.kind === '材料' ? (v === null ? VARIANCE_PENDING : v) : '—')
    },
    {title: '实际金额', dataIndex: 'AV', align: 'right', render: yuan},
    {title: '标准金额', dataIndex: 'standard', align: 'right', render: yuan},
    {title: '价格差', dataIndex: 'price', align: 'right', render: (v, r) => (r.kind === '材料' ? yuan(v) : '—')},
    {title: '配比差', dataIndex: 'mix', align: 'right', render: (v, r) => (r.kind === '材料' ? yuan(v) : '—')},
    {title: '收率差', dataIndex: 'yield', align: 'right', render: (v, r) => (r.kind === '材料' ? yuan(v) : '—')},
    {
      title: '用量差（小计）',
      dataIndex: 'usage',
      align: 'right',
      render: (v, r) => (r.kind === '材料' ? <Text type="secondary">{yuan(v)}</Text> : '—')
    },
    {
      title: '加工费用差',
      dataIndex: 'processing',
      align: 'right',
      render: (v, r) => (r.kind === '加工费用' ? yuan(v) : '—')
    },
    {
      title: '口径',
      dataIndex: 'basis',
      render: (v, r) => (
        <Space size={tokens.layout.gapTight}>
          {<Tag color={v === '含暂估' ? 'warning' : 'default'}>{v}</Tag>}
          {(r.notes || []).map(n => (
            <Tag key={n} color="warning">
              {n}
            </Tag>
          ))}
        </Space>
      )
    },
    ...(view === 'A'
      ? [
          {
            title: '重大差异（复核人判定）',
            key: 'mark',
            render: (_, r) => (
              <Space>
                <Checkbox
                  aria-label={'重大差异 ' + r.key}
                  disabled={!canMark}
                  checked={r.key in marks}
                  onChange={e =>
                    setMarks(m => {
                      const next = {...m};
                      if (e.target.checked) next[r.key] = next[r.key] || '';
                      else delete next[r.key];
                      return next;
                    })
                  }
                />
                {r.key in marks && (
                  <Select
                    aria-label={'责任部门 ' + r.key}
                    className="control-select"
                    disabled={!canMark}
                    placeholder="责任部门"
                    value={marks[r.key] || undefined}
                    options={departments(state)}
                    onChange={value => setMarks(m => ({...m, [r.key]: value}))}
                  />
                )}
              </Space>
            )
          }
        ]
      : [])
  ];
  return (
    <section className="surface">
      <Title level={5}>分析范围、标准快照与差异结果</Title>
      <Alert
        className="inline-error"
        type="info"
        showIcon
        title="演练口径：分析不调整库存、应付或凭证"
        description={VARIANCE_POLICY_NOTE}
      />
      {!scope && (
        <Alert
          className="inline-error"
          type="warning"
          showIcon
          title="尚未建立分析范围"
          description="请先保存期间与产品族，再建立分析范围及标准快照；实际成本、标准成本与分析明细由系统按范围生成，不可手填。"
        />
      )}
      {scope && (
        <>
          <Descriptions
            size="small"
            column={{xs: 1, sm: 2, lg: 4}}
            items={[
              {key: 'p', label: '分析期间（截止）', children: scope.period},
              {key: 'f', label: '产品族', children: scope.family},
              {key: 'pr', label: '纳入产品', children: scope.products.join('、')},
              {
                key: 'c',
                label: '完整度',
                children: scope.completeness.included + ' / ' + scope.completeness.total + ' 个成本对象'
              },
              {key: 'b', label: '实际口径', children: scope.basis},
              {key: 'r', label: '产品族口径', children: scope.familyRule},
              {key: 'fp', label: '范围指纹', children: scope.fingerprint}
            ]}
          />
          <Table
            {...table}
            rowKey="order"
            dataSource={scope.rows}
            columns={[
              {title: '工单', dataIndex: 'order'},
              {title: '产品', dataIndex: 'product'},
              {title: '已确认成本版本', dataIndex: 'run', render: (v, r) => v + ' 第' + r.runVersion + '版'},
              {title: '完工量 kg', dataIndex: 'completed', align: 'right', render: kg},
              {title: '在制量 kg', dataIndex: 'wip', align: 'right', render: kg},
              {title: '材料约当产量 kg', dataIndex: 'materialOutput', align: 'right', render: kg},
              {title: '实际材料', dataIndex: 'material', align: 'right', render: yuan},
              {title: '实际加工费用', dataIndex: 'expense', align: 'right', render: yuan},
              {
                title: '口径标识',
                dataIndex: 'basis',
                render: v => <Tag color={v === '含暂估' ? 'warning' : 'default'}>{v}</Tag>
              }
            ]}
          />
          {scope.incomplete.length > 0 && (
            <Alert
              className="inline-error"
              type="warning"
              showIcon
              title={'未纳入的成本对象 ' + scope.incomplete.length + ' 个（发布时标明完整度）'}
              description={scope.incomplete.map(r => r.order + ' ' + r.product + '：' + r.reason).join('；')}
            />
          )}
          <Title level={5}>标准快照</Title>
          <Text type="secondary">
            {standard.priceSource}；加工费用标准：
            {standard.processingRate === null ? VARIANCE_PENDING : standard.processingRate + ' 元/kg 约当产量'}
          </Text>
          <Table
            {...table}
            rowKey="item"
            dataSource={standard.prices}
            columns={[
              {title: '物料', dataIndex: 'item'},
              {
                title: '标准单价（元/kg）',
                dataIndex: 'price',
                align: 'right',
                render: v => (v === null ? VARIANCE_PENDING : v)
              }
            ]}
          />
          <Table
            {...table}
            rowKey="order"
            dataSource={standard.recipes}
            columns={[
              {title: '工单', dataIndex: 'order'},
              {
                title: '配方快照',
                dataIndex: 'source',
                render: (v, r) => (v || '—') + (r.version ? ' · ' + r.version : '')
              },
              {
                title: '基准产量 kg',
                dataIndex: 'baseline',
                align: 'right',
                render: v => (v === null ? '待确认' : kg(v))
              },
              {
                title: '组成（kg / 基准产量）',
                dataIndex: 'lines',
                render: v =>
                  v.map(l => l.item + ' ' + kg(l.qty) + '（损耗率 ' + l.loss + '%，仅展示）').join('；') || '—'
              },
              {title: '说明', dataIndex: 'error', render: v => (v ? <Tag color="warning">{v}</Tag> : '—')}
            ]}
          />
        </>
      )}
      {result && (
        <>
          <Title level={5}>
            差异结果 <Status value={result.status} />
          </Title>
          <Text type="secondary">{VARIANCE_RULE}</Text>
          <Table {...table} rowKey="key" dataSource={result.lines} columns={lineColumns} />
          <Descriptions
            size="small"
            column={{xs: 1, sm: 2, lg: 4}}
            items={[
              ['actual', '实际成本'],
              ['standard', '标准成本'],
              ['variance', '合计差异'],
              ['price', '价格差'],
              ['mix', '配比差'],
              ['yield', '收率差'],
              ['usage', '用量差（小计，不另加）'],
              ['processing', '加工费用差']
            ].map(([key, label]) => ({key, label, children: yuan(result.totals[key])}))}
          />
          <Text type="secondary">
            {result.draft
              ? '草稿试算结果；提交时按当前账簿重新计算并随送审冻结，批准和发布前再次核对。'
              : '送审冻结结果 · 指纹 ' + result.fingerprint}
          </Text>
        </>
      )}
      {view === 'A' && result && (
        <Space wrap className="inline-error">
          {canMark ? (
            <Button
              onClick={() =>
                run('markVarianceLines', {
                  marks: Object.entries(marks).map(([line, department]) => ({line, department}))
                })
              }
            >
              保存重大差异标记
            </Button>
          ) : (
            <Text type="secondary">当前审批路由指定的复核人可逐行标记重大差异并指定责任部门</Text>
          )}
          <Text type="secondary">
            {d.varianceReview
              ? '已标记 ' + d.varianceReview.marks.length + ' 行；批准后生成改进事项'
              : '未标记重大差异的分析批准后可直接发布'}
          </Text>
        </Space>
      )}
      {(d.improvements || []).length > 0 && (
        <>
          <Title level={5}>重大差异改进事项</Title>
          <Table
            {...table}
            rowKey="id"
            dataSource={d.improvements}
            columns={[
              {title: '差异行', dataIndex: 'label'},
              {title: '责任部门', dataIndex: 'departmentName'},
              {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
              {title: '原因分类', key: 'r', render: (_, r) => r.registration?.reasonCategory || '—'},
              {title: '责任人', key: 'o', render: (_, r) => r.registration?.owner || '—'},
              {title: '改进措施', key: 'm', render: (_, r) => r.registration?.measure || '—'},
              {title: '完成期限', key: 'due', render: (_, r) => r.registration?.dueDate || '—'},
              {title: '处理结论', key: 'resolution', render: (_, r) => r.registration?.resolution || '—'},
              {
                title: '更正单据 / 无需调账依据',
                key: 'resolutionEvidence',
                render: (_, r) => r.registration?.resolutionEvidence || '—'
              },
              {
                title: '操作',
                key: 'a',
                render: (_, r) =>
                  d.status !== '已批准' ? (
                    <Text type="secondary">{d.status === '已完成' ? '已随分析发布' : '—'}</Text>
                  ) : (
                    <Space>
                      {registerBlock ? (
                        <Text type="secondary">{registerBlock}</Text>
                      ) : (
                        <Button type="link" onClick={() => openImprovement(r, 'register')}>
                          {r.registration ? '更新原因、措施与结论' : '登记原因、措施与结论'}
                        </Button>
                      )}
                      {canAccess(user, [
                        ['roles', () => ['审核员']],
                        ['differentFrom', () => d.maker],
                        ['operations', () => 'approve']
                      ]) && (
                        <Button type="link" onClick={() => openImprovement(r, 'reassign')}>
                          改派责任部门
                        </Button>
                      )}
                    </Space>
                  )
              }
            ]}
          />
          <Text type="secondary">
            原因分类字典与整改期限标准待企业确认；每项重大差异必须关联更正单据或登记无需调账依据后，财务负责人才能发布分析。
          </Text>
        </>
      )}
      {view === 'C' && (
        <Space wrap className="inline-error">
          {canBuild ? (
            <Button disabled={dirty} title={dirty ? '请先保存期间与产品族' : undefined} onClick={openScope}>
              {scope ? '刷新分析范围及标准快照' : '建立分析范围及标准快照'}
            </Button>
          ) : (
            <Text type="secondary">{editable ? '只有经办人可以建立分析范围' : '分析范围已随送审冻结'}</Text>
          )}
          {dirty && canBuild && <Text type="secondary">请先保存期间与产品族</Text>}
        </Space>
      )}
      <Modal
        open={dialog === 'scope'}
        title="建立分析范围及标准快照"
        okText="建立并试算"
        cancelText="取消"
        onCancel={() => setDialog(null)}
        onOk={buildScope}
        destroyOnHidden
      >
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title="只取本期已确认且投入未变化的成本版本；标准单价逐项录入，尚未确认的留空，结果显示「标准待确认」，不以 0 代替。"
        />
        <Form form={form} layout="vertical">
          <Form.Item name="products" label="纳入本次分析的产品（产品族口径待企业确认）">
            <Select mode="multiple" options={varianceProducts(state, d.org).map(value => ({value, label: value}))} />
          </Form.Item>
          {previewError && <Alert className="inline-error" type="error" showIcon title={previewError} />}
          {preview && (
            <Text type="secondary">
              将纳入 {preview.rows.length} 个已确认成本对象
              {preview.incomplete.length ? '，未完成 ' + preview.incomplete.length + ' 个' : ''}
            </Text>
          )}
          {previewItems.map(item => (
            <Form.Item key={item} name={'price:' + item} label={item + ' 标准单价（元/kg，演练录入）'}>
              <InputNumber className="full-control" min={0} precision={4} placeholder="未确认请留空" />
            </Form.Item>
          ))}
          <Form.Item name="processingRate" label="加工费用标准（元/kg 约当产量，演练录入）">
            <InputNumber className="full-control" min={0} precision={4} placeholder="未确认请留空" />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        open={!!improvement}
        title={improvement?.kind === 'register' ? '登记差异原因、改进措施与处理结论' : '改派责任部门'}
        okText="确认"
        cancelText="取消"
        onCancel={() => setImprovement(null)}
        onOk={saveImprovement}
        destroyOnHidden
      >
        {improvement && (
          <Text type="secondary">
            {improvement.item.label} · 当前责任部门 {improvement.item.departmentName}
          </Text>
        )}
        <Form form={impForm} layout="vertical">
          {improvement?.kind === 'register' ? (
            <>
              <Form.Item
                name="reasonCategory"
                label="原因分类（字典待企业确认）"
                rules={[{required: true, message: '请填写原因分类'}]}
              >
                <Input />
              </Form.Item>
              <Form.Item name="owner" label="责任人" rules={[{required: true, message: '请填写责任人'}]}>
                <Input />
              </Form.Item>
              <Form.Item name="dueDate" label="完成期限" rules={[{required: true, message: '请选择完成期限'}]}>
                <DatePicker className="full-control" />
              </Form.Item>
              <Form.Item name="measure" label="改进措施" rules={[{required: true, message: '请填写改进措施'}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
              <Form.Item
                name="resolution"
                label="差异处理结论"
                rules={[{required: true, message: '请选择差异处理结论'}]}
              >
                <Select options={VARIANCE_RESOLUTIONS.map(value => ({value, label: value}))} />
              </Form.Item>
              <Form.Item
                name="resolutionEvidence"
                label="更正单据编号或无需调账依据"
                rules={[{required: true, message: '请填写处理结论依据'}]}
              >
                <Input.TextArea rows={2} />
              </Form.Item>
            </>
          ) : (
            <>
              <Form.Item name="department" label="改派至" rules={[{required: true, message: '请选择责任部门'}]}>
                <Select options={departments(state).filter(o => o.value !== improvement?.item.department)} />
              </Form.Item>
              <Form.Item name="reason" label="改派原因" rules={[{required: true, message: '请填写改派原因'}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>
    </section>
  );
}
