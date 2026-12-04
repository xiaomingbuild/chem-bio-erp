import React, {useEffect} from 'react';
import {Alert, Button, Descriptions, Space, Table, Typography} from 'antd';
import {previewMaterialCode, materialClassReference, previewMaterialReferences} from './domain/material-coding.mjs';
const {Title, Text} = Typography;
const sourceLabel = source => (source ? `${source.id} · v${source.version}` : '历史依据待核对');
export default function MaterialCodingPanel({
  state,
  document: d,
  form,
  lines,
  preview,
  onPreview,
  onError,
  onRevise,
  readOnly = false
}) {
  const candidate =
    d && form
      ? {
          ...d,
          date: form.getFieldValue('业务日期') || d.date,
          fields: {...d.fields, ...form.getFieldsValue(true)},
          lines: lines || d.lines
        }
      : d;
  const referenceKind = ['PR', 'PO', 'SO', 'PLAN'].includes(d?.code),
    selectionKey = referenceKind
      ? JSON.stringify({
          id: d.id,
          org: candidate.org,
          date: candidate.date,
          product: candidate.fields['产品'],
          identity: candidate.fields['物料身份'],
          lines: candidate.lines.map(l => [l.id, l.item, l.sourceLine])
        })
      : '';
  useEffect(() => {
    if (!readOnly && referenceKind) {
      const saved = d.materialPreview,
        selected =
          d.code === 'PLAN'
            ? [{id: 'product', item: candidate.fields['产品']}]
            : candidate.lines.filter(row => row.item),
        same =
          saved?.context?.org === candidate.org &&
          saved?.context?.date === candidate.date &&
          JSON.stringify(selected.map(row => [row.id, row.item])) ===
            JSON.stringify(saved.references.map(row => [row.line, row.item])) &&
          (d.code !== 'PLAN' ||
            !candidate.fields['物料身份'] ||
            saved.references[0]?.id === candidate.fields['物料身份']);
      /* WP-FIX AUD-1-master-org-integration-3: the plan's chosen identity */ try {
        onPreview(same ? saved : previewMaterialReferences(state, candidate), {transient: true});
        onError('');
      } catch (error) {
        onPreview(null, {transient: true});
      }
    }
  }, [selectionKey, readOnly]);
  if (!d) return null;
  if (referenceKind) {
    const rows = readOnly ? d.materialReferences : preview?.references;
    let changed = false;
    try {
      changed =
        !readOnly &&
        !!preview &&
        JSON.stringify(preview) !== JSON.stringify(previewMaterialReferences(state, candidate));
    } catch {
      changed = !!preview;
    }
    return (
      <section className="surface">
        <div className="section-title">
          <Title level={5}>{readOnly ? '已采用物料版本' : '物料来源预览'}</Title>
          {!readOnly && (
            <Button
              onClick={() => {
                try {
                  onPreview(previewMaterialReferences(state, candidate));
                  onError('');
                } catch (error) {
                  onError(error.message);
                }
              }}
            >
              重新预览物料来源
            </Button>
          )}
        </div>
        {changed && <Alert showIcon type="warning" title="物料来源或适用条件已变化，提交前请重新预览" />}
        <Table
          size="small"
          pagination={false}
          scroll={{x: 'max-content'}}
          rowKey="line"
          dataSource={rows || []}
          locale={{emptyText: '请选择本组织业务日期适用的已发布物料；提交前核对并保存来源预览'}}
          columns={[
            {title: '物料', dataIndex: 'item'},
            {title: '正式编号', render: (_, r) => r.code || '历史编号待核对'},
            {title: '物料来源', render: (_, r) => `${r.source} · v${r.version}`},
            {title: '用途 / 市场', render: (_, r) => `${r.fields?.['用途'] || '—'} / ${r.fields?.['目标市场'] || '—'}`},
            {title: '分类依据', render: (_, r) => sourceLabel(r.classSnapshot)}
          ]}
        />
      </section>
    );
  }
  if (d.code !== 'MD') return null;
  const current = form
    ? {...d, date: form.getFieldValue('业务日期') || d.date, fields: {...d.fields, ...form.getFieldsValue(true)}}
    : d;
  let classification = d.classSnapshot,
    problem = '';
  try {
    if (!readOnly) classification = materialClassReference(state, current);
  } catch (error) {
    problem = error.message;
  }
  const code = d.materialCode,
    shown = preview || d.codingPreview;
  return (
    <section className="surface">
      <div className="section-title">
        <Title level={5}>物料身份与编码依据</Title>
        <Space wrap>
          {!readOnly && d.masterContractVersion === 1 && !d.materialNumbering && !d.materialRevisionOf && (
            <Button
              onClick={() => {
                try {
                  onPreview(previewMaterialCode(state, current));
                  onError('');
                } catch (error) {
                  onError(error.message);
                }
              }}
            >
              预览物料编码
            </Button>
          )}
          {onRevise && <Button onClick={onRevise}>创建物料修订</Button>}
        </Space>
      </div>
      <Descriptions
        size="small"
        column={{xs: 1, sm: 2, xl: 3}}
        items={[
          {key: 'identity', label: '稳定物料身份', children: d.materialIdentity || '提交时建立'},
          {
            key: 'code',
            label: code ? '正式物料编号' : '预览编号',
            children: code || shown?.code || (d.masterContractVersion === 1 ? '尚未预览' : '历史编号待核对')
          },
          {
            key: 'version',
            label: '物料版本',
            children: d.materialVersion || (d.masterContractVersion === 1 ? '提交时建立' : '历史版本')
          },
          {key: 'coding', label: '编码规则版本', children: sourceLabel(d.codingSnapshot || shown?.snapshot)},
          {key: 'class', label: '分类与用途市场版本', children: sourceLabel(classification)},
          {key: 'revision', label: '修订来源', children: d.materialRevisionOf || '新物料身份'}
        ]}
      />
      {classification && (
        <Text type="secondary">
          允许用途：{(classification.content.usages || [classification.content.usage]).join('、')}；允许市场：
          {(classification.content.markets || [classification.content.market]).join('、')}
          。具体业务许可在后续业务环节核验。
        </Text>
      )}
      {!readOnly && (
        <Alert
          showIcon
          type={problem ? 'warning' : 'info'}
          title={
            problem ||
            (d.materialRevisionOf
              ? '修订沿用原物料身份和编号'
              : code
                ? '正式编号已分配，退回修改或取消不会回收编号'
                : '预览不占号；提交前须保存预览，编号或规则发生变化时会要求重新预览')
          }
          description={
            d.materialRevisionOf && !code ? '原档案缺历史编号，本次修订保留待核对标记，不补造旧编号。' : undefined
          }
        />
      )}
    </section>
  );
}
