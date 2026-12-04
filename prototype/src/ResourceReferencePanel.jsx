import React from 'react';
import {Alert, Button, Descriptions, Space, Table, Typography} from 'antd';
import {previewResourceReferences, resourceCapacity} from './domain/resource-references.mjs';
const {Title} = Typography;
export default function ResourceReferencePanel({
  state,
  document: d,
  form,
  fieldValues,
  lines,
  tankDraft,
  preview,
  onPreview,
  onError,
  onRevise,
  readOnly = false
}) {
  if (!d) return null;
  const candidate = form
    ? {
        ...d,
        date: form.getFieldValue('业务日期') || d.date,
        fields: {...d.fields, ...form.getFieldsValue(true), ...fieldValues},
        lines: lines || d.lines,
        ...(tankDraft ? {tankReadings: tankDraft.readings, concurrentFlows: tankDraft.flows} : {})
      }
    : d;
  if (d.code === 'RM') {
    let capacity = d.measurementCheck?.capacity,
      problem = '';
    try {
      if (!readOnly && d.resourceContractVersion === 1)
        capacity = resourceCapacity(state, candidate, candidate.fields['生效日期']);
    } catch (error) {
      problem = error.message;
    }
    return (
      <section className="surface">
        <div className="section-title">
          <Title level={5}>资源身份与计量依据</Title>
          {onRevise && <Button onClick={onRevise}>创建资源修订</Button>}
        </div>
        <Descriptions
          size="small"
          column={{xs: 1, sm: 2, xl: 3}}
          items={[
            {key: 'identity', label: '稳定资源身份', children: d.resourceIdentity || '历史身份待核对'},
            {key: 'version', label: '资源版本', children: d.resourceVersion || '历史版本'},
            {key: 'source', label: '修订来源', children: d.resourceRevisionOf || '新资源身份'},
            {
              key: 'capacity',
              label: '额定 / 有效容量',
              children: capacity
                ? `${capacity.rated} / ${capacity.effective} ${capacity.unit}（${capacity.dimension}）`
                : '尚未完整维护'
            },
            {
              key: 'certificate',
              label: '证书及版本',
              children: `${candidate.fields['检定证书号'] || '未登记'} · ${candidate.fields['证书版本'] || '历史版本待核对'}`
            },
            {
              key: 'review',
              label: '独立计量复核',
              children: d.calibrationReview
                ? `${d.calibrationReview.reviewerName} · ${d.calibrationReview.on}`
                : '待独立复核'
            }
          ]}
        />
        {problem && <Alert type="warning" showIcon title={problem} />}
        <Alert
          type="info"
          showIcon
          title="资源资料更新不改变清洗或实际占用状态"
          description="质量与体积容量分开核算。无批准转换依据时，系统不会把 kg 与 m³ 直接比较。"
        />
      </section>
    );
  }
  if (!['PLAN', 'EQ', 'RCV', 'SHIP', 'TANK'].includes(d.code)) return null;
  let live,
    error = '';
  try {
    live = previewResourceReferences(state, candidate);
  } catch (e) {
    error = e.message;
  }
  const saved = preview || d.resourcePreview,
    shown = readOnly ? d.resourceReferences : saved?.references || live?.references || [],
    changed = !!saved && JSON.stringify(saved) !== JSON.stringify(live);
  return (
    <section className="surface">
      <div className="section-title">
        <Title level={5}>{readOnly ? '已采用资源及证书版本' : '资源及证书来源预览'}</Title>
        {!readOnly && (
          <Button
            onClick={() => {
              try {
                onPreview(previewResourceReferences(state, candidate));
                onError('');
              } catch (e) {
                onError(e.message);
              }
            }}
          >
            确认资源来源预览
          </Button>
        )}
      </div>
      {!readOnly && (error || changed) && (
        <Alert showIcon type="warning" title={error || '资源或证书版本已变化，请确认来源后再提交'} />
      )}
      <Table
        size="small"
        rowKey="slot"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={shown || []}
        columns={[
          {title: '使用环节', dataIndex: 'slot'},
          {title: '所选物理资源 / 档案', render: (_, r) => (r.physical ? `${r.physical.name} / ${r.name}` : r.name)},
          {title: '来源版本', render: (_, r) => `${r.source} · v${r.version}`},
          {
            title: '容量',
            render: (_, r) =>
              r.physical?.effectiveCapacity != null
                ? `${r.physical.effectiveCapacity} ${r.physical.unit}（${r.physical.dimension || '维度待核对'}）`
                : r.measurement?.capacity
                  ? `${r.measurement.capacity.effective} ${r.measurement.capacity.unit}（${r.measurement.capacity.dimension}）`
                  : '历史容量依据待核对'
          },
          {
            title: '计量证书',
            render: (_, r) => (
              <Space orientation="vertical" size={0}>
                <span>
                  {r.certificate.number || '未登记'} · {r.certificate.version || '版本待核对'}
                </span>
                <span>有效至 {r.certificate.validUntil || '未登记'}</span>
              </Space>
            )
          },
          {
            title: '适配规则及负荷',
            render: (_, r) =>
              r.adaptation ? (
                <Space orientation="vertical" size={0}>
                  <span>
                    {r.adaptation.rule.id} · v{r.adaptation.rule.version} · {r.adaptation.purpose}
                  </span>
                  <span>
                    允许 {r.adaptation.minimum}–{r.adaptation.maximum} {r.adaptation.baseUnit} / 物理有效容量{' '}
                    {r.adaptation.effectiveCapacity}
                  </span>
                  {r.adaptation.loads.map((l, i) => (
                    <span key={i}>
                      {l.baseQuantity} {r.adaptation.baseUnit}：{l.basis}
                    </span>
                  ))}
                </Space>
              ) : (
                '历史适配依据待核对'
              )
          },
          {title: '依据属性', dataIndex: 'provenance'}
        ]}
      />
    </section>
  );
}
