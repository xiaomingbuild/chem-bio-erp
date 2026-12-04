import React from 'react';
import {Alert, Button, Descriptions, Space, Table, Tag, Typography} from 'antd';
import {containmentPreview, manualDeviation} from './domain/quality-containment.mjs';
const {Title, Text} = Typography;
export function QualityContainmentPanel({state, document: d, fields, onOpen}) {
  if (d?.code !== 'MRB') return null;
  if (!manualDeviation(d))
    return !d.source && !d.materialReturn && !d.productionDeviation ? (
      <Alert
        showIcon
        type="info"
        title="历史偏差记录"
        description="本单沿原处置与库存控制链办理，没有补写新版人工遏制快照。新建人工偏差在首次提交时登记范围冻结。"
      />
    ) : null;
  let scope = d.containment,
    error = '';
  // WP-FIX UI-18: a new disposition shows no error before the batch, quantity and reason are entered.
  const entered = {...d.fields, ...fields},
    pending =
      !scope &&
      !(
        String(entered['批次'] || '').trim() &&
        String(entered['处置数量'] ?? '').trim() &&
        String(entered['原因'] || '').trim()
      );
  if (!scope && !pending) {
    try {
      scope = containmentPreview(state, {...d, fields: entered});
    } catch (e) {
      error = e.message;
    }
  }
  const holds = (state.holds || []).filter(h => h.source === d.id && h.kind === '质量偏差遏制');
  return (
    <section className="surface">
      <Title level={5}>人工偏差遏制范围</Title>
      <Alert
        showIcon
        type={scope || pending ? 'info' : 'warning'}
        title={d.containment ? '遏制已登记，保留原风险记录' : '首次提交成功后登记冻结'}
        description={
          pending
            ? '填写批次、处置数量和原因后显示遏制范围。'
            : error ||
              '范围取所选批次当前在库区间，数量与处置数量一致。保存草稿不冻结；审核退回或取消不会自动解除质量风险。其他业务冻结仍独立有效。'
        }
      />
      {scope && (
        <Descriptions
          column={{xs: 1, lg: 2}}
          items={[
            {key: 'source', label: '偏差来源', children: scope.source},
            {
              key: 'batch',
              label: '批次',
              children: (
                <Button type="link" onClick={() => onOpen('STOCKOPS', 'L?batch=' + encodeURIComponent(scope.batch))}>
                  {scope.batch}
                </Button>
              )
            },
            {key: 'item', label: '物料', children: scope.item},
            {key: 'location', label: '来源位置', children: scope.location},
            {key: 'owner', label: '来源货权', children: scope.owner},
            {
              key: 'qty',
              label: '遏制数量',
              children: (
                <span style={{whiteSpace: 'nowrap'}}>
                  {scope.qty} {scope.unit}
                </span>
              )
            },
            {key: 'reason', label: '偏差与遏制原因', children: scope.reason},
            {key: 'ranges', label: '实际库存范围', children: scope.ranges.map(r => `${r.start}—${r.end}`).join('；')},
            {key: 'registered', label: '登记日期', children: scope.registeredOn || '提交时记录'}
          ]}
        />
      )}
      {!!holds.length && (
        <Table
          size="small"
          pagination={false}
          rowKey="id"
          scroll={{x: 'max-content'}}
          dataSource={holds}
          columns={[
            {title: '冻结记录', dataIndex: 'id'},
            {title: '承接批次', dataIndex: 'batch'},
            {title: '当前冻结数量', render: (_, h) => (h.active ? h.qty : 0)},
            {
              title: '状态',
              render: (_, h) => (
                <Tag color={h.active ? 'warning' : 'default'}>{h.active ? '冻结中' : '已解除或已处置'}</Tag>
              )
            },
            {title: '解除依据', render: (_, h) => h.releaseReason || h.exhaustedBy || '—'}
          ]}
        />
      )}
      {d.containment && (
        <Space wrap>
          <Text type="secondary">已登记范围不可改写。处置后由独立复核关闭本次遏制；取消单据后仍须办理受控解除。</Text>
          <Button onClick={() => onOpen('STK', 'L')}>查看库存冻结与解除</Button>
        </Space>
      )}
    </section>
  );
}
