import React from 'react';
import {Alert, Descriptions, Table, Typography} from 'antd';
import {Status, tokens} from '../../design-system/theme.jsx';
import {priceVersionChain, effectivePriceVersions} from './domain/price-terms.mjs';
const {Text, Title} = Typography;
const amount = value =>
  (Number(value || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const table = (rows, columns, key = 'rowKey') => (
  <Table
    size="small"
    rowKey={key}
    pagination={false}
    scroll={{x: 'max-content'}}
    dataSource={rows.map((row, index) => ({...row, rowKey: row.rowKey || String(index)}))}
    columns={columns}
  />
);
// Read-only results of the system rule nodes, frozen with the submitted version and rechecked at approval and
// publication: F-RM-N03 measurement, F-PRC-N03 tier trial and F-PRC-N06 version chain, F-CMP-N03 rule completeness,
// F-CUS-N03 admission and exposure, and the explicit price-version reference of a sales order (F-PRC-N06).
export default function MasterChecksPanel({state, document: d, onOpen}) {
  if (d.code === 'RM') {
    const check = d.measurementCheck,
      linked = (state.equipment || []).filter(row => row.resource === d.id);
    if (!check && !linked.length) return null;
    return (
      <section className="surface">
        <Title level={5}>量程、单位与检定核对</Title>
        {check ? (
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {key: 'on', label: '核对业务日期', children: check.on},
              {key: 'volume', label: '容积', children: check.volume + ' ' + check.unit},
              {key: 'rule', label: '容量单位换算版本', children: check.unitRule + ' · V' + check.unitVersion},
              {key: 'type', label: '资源类型', children: check.type},
              {key: 'calibration', label: '检定有效期', children: check.calibration || '—'},
              {
                key: 'bookable',
                label: '预约引用',
                children: check.bookable ? '储罐/器具：发布后供生产计划预约' : '仓库/库位：引用仓库配置，不进入设备预约'
              }
            ]}
          />
        ) : (
          <Text type="secondary">送审时由系统核对容量、单位及检定有效期。</Text>
        )}
        {linked.length > 0 && (
          <>
            <Title level={5}>已登记预约设备</Title>
            {table(
              linked.map(row => ({...row, rowKey: row.id})),
              [
                {title: '设备', dataIndex: 'id'},
                {title: '物理状态', dataIndex: 'state', render: value => <Status value={value} />},
                {title: '额定容量', render: (_, row) => row.capacity + ' ' + (row.capacityUnit || '')},
                {title: '资源版本', dataIndex: 'resourceVersion'}
              ]
            )}
            <Text type="secondary">
              发布只登记引用，不切换清洗或占用状态；新设备须经清洗验收与质量放行后才能下达计划。
            </Text>
          </>
        )}
      </section>
    );
  }
  if (d.code === 'PRC') {
    const trial = d.priceTrial,
      chain = d.status === '已完成' ? priceVersionChain(state, d) : [];
    if (!trial && !chain.length) return null;
    return (
      <section className="surface">
        <Title level={5}>区间边界与扣减上限试算</Title>
        {trial ? (
          <>
            <Text type="secondary">
              送审时冻结；批准和发布前按送审内容重算，内容变化须退回重新送审。扣减上限：
              {trial.cap == null ? '未另设（不超过基础单价）' : trial.cap}
            </Text>
            {trial.rows.length ? (
              table(trial.rows, [
                {title: '行', dataIndex: 'row', width: tokens.columns.rowNumber},
                {title: '物料', dataIndex: 'item'},
                {title: '指标', dataIndex: 'indicator'},
                {title: '区间', render: (_, row) => `${row.low} ～ ${row.high}`},
                {title: '区间归属', dataIndex: 'boundary'},
                {title: '扣补价', dataIndex: 'adjust'},
                {title: '净价', dataIndex: 'net'},
                {
                  title: '边界试算',
                  render: (_, row) =>
                    row.samples.map(sample => `${sample.value}→${sample.hits[0] || '无扣补'}`).join('；')
                }
              ])
            ) : (
              <Text type="secondary">本版本未设扣补区间，只按基础单价计价。</Text>
            )}
            {trial.gaps.length > 0 && (
              <Alert
                className="inline-error"
                type="info"
                showIcon
                title="区间之间存在空档，空档内无扣补"
                description={trial.gaps
                  .map(gap => `${gap.item} · ${gap.indicator}：${gap.low} ～ ${gap.high}`)
                  .join('；')}
              />
            )}
            {trial.totals.length > 0 &&
              table(trial.totals, [
                {title: '物料', dataIndex: 'item'},
                {title: '各指标最大扣补合计', dataIndex: 'maxDeduction'},
                {title: '基础单价', dataIndex: 'price'}
              ])}
          </>
        ) : null}
        {chain.length > 0 && (
          <>
            <Title level={5}>价目版本与生效期</Title>
            {table(
              chain.map(row => ({...row, rowKey: row.source})),
              [
                {
                  title: '价格单',
                  dataIndex: 'source',
                  render: value => <a onClick={() => onOpen?.('PRC', 'D', value)}>{value}</a>
                },
                {title: '生效日', dataIndex: 'effectiveFrom'},
                {title: '截止日', dataIndex: 'effectiveTo', render: value => value || '持续有效'},
                {title: '状态', dataIndex: 'status', render: value => <Status value={value} />}
              ]
            )}
            <Text type="secondary">新版本发布只截止旧版本，旧订单保留原引用；订单不自动取价。</Text>
          </>
        )}
      </section>
    );
  }
  if (d.code === 'CMP' && d.ruleCheck) {
    const check = d.ruleCheck;
    return (
      <section className="surface">
        <Title level={5}>适用规则完整性</Title>
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'on', label: '核对业务日期', children: check.asOf},
            {key: 'category', label: '监管类别', children: check.category},
            {
              key: 'source',
              label: '物料监管分类来源',
              children: check.classification.source + ' · ' + check.classification.effectiveDate
            },
            {key: 'pre', label: '购前检查项', children: check.pre.length},
            {key: 'post', label: '购后备案项', children: check.post.length}
          ]}
        />
        {check.post.length > 0 &&
          table(check.post, [
            {title: '购后备案项', dataIndex: 'name'},
            {title: '依据', dataIndex: 'evidence'},
            {title: '时限（天，自实收日起）', dataIndex: 'days'}
          ])}
        <Text type="secondary">
          购前项随采购申请、订单逐事件核对；事后备案时限由已发布合规政策按分类和方向（采购／销售）声明，实收或销售发货完成后生成备案任务。各类别必备项目清单待企业确认，原型不预置。
        </Text>
      </section>
    );
  }
  if (d.code === 'CUS' && d.exposureCheck) {
    const check = d.exposureCheck;
    return (
      <section className="surface">
        <Title level={5}>资格与历史敞口</Title>
        {check.blocking.length > 0 && (
          <Alert
            className="inline-error"
            type="error"
            showIcon
            title="存在阻断项"
            description={check.blocking.join('；')}
          />
        )}
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'on', label: '核对业务日期', children: check.asOf},
            {key: 'open', label: '未清无条件应收 CNY', children: amount(check.openReceivable)},
            {key: 'reserved', label: '在途销售订单信用占用 CNY', children: amount(check.reservedCredit)},
            {key: 'overdue', label: '逾期应收', children: check.overdue.length},
            {key: 'undated', label: '未维护到期日（无法判断逾期）', children: check.undated.length},
            {key: 'deactivated', label: '停用记录', children: check.deactivated.length}
          ]}
        />
        {check.overdue.length > 0 &&
          table(check.overdue, [
            {title: '逾期应收', dataIndex: 'id'},
            {title: '到期日', dataIndex: 'due'},
            {title: '未清 CNY', render: (_, row) => amount(row.open)}
          ])}
        {check.undated.length > 0 &&
          table(check.undated, [
            {title: '未维护到期日的应收', dataIndex: 'id'},
            {title: '未清 CNY', render: (_, row) => amount(row.open)}
          ])}
        <Text type="secondary">
          逾期仅按已维护到期日判断；容忍金额或天数、账期口径及其他黑名单来源待企业确认，不作默认。
        </Text>
      </section>
    );
  }
  if (d.code === 'SO') {
    const reference = d.priceReference,
      current = effectivePriceVersions(
        state,
        {org: d.org, customer: d.fields['客户'], currency: d.fields['币种']},
        d.date
      );
    if (!reference && !current.length) return null;
    return (
      <section className="surface">
        <Title level={5}>价目版本引用</Title>
        {reference ? (
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {
                key: 'doc',
                label: '引用价目版本',
                children: <a onClick={() => onOpen?.('PRC', 'D', reference.document)}>{reference.document}</a>
              },
              {key: 'product', label: '产品', children: reference.product},
              {key: 'base', label: '基础单价', children: reference.basePrice},
              {key: 'unit', label: '计价单位', children: reference.priceUnit || '未声明'},
              {key: 'from', label: '生效日', children: reference.effectiveFrom},
              {key: 'to', label: '送审时截止日', children: reference.effectiveTo || '持续有效'},
              {key: 'terms', label: '条款版本', children: reference.termsVersion}
            ]}
          />
        ) : (
          <Text type="secondary">
            本单未引用价目版本。订单日 {d.date} 有效的价目：
            {current
              .map(
                row =>
                  row.source +
                  ' · ' +
                  row.fields['产品'] +
                  ' · ' +
                  row.fields['基础单价'] +
                  (row.fields['计价单位'] ? ' / ' + row.fields['计价单位'] : '')
              )
              .join('；')}
          </Text>
        )}
        <Text type="secondary">引用只作核对并随送审冻结，不自动带价；偏离价目的授权口径待企业确认。</Text>
      </section>
    );
  }
  return null;
}
