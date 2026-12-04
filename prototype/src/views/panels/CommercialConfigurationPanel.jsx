// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {
  hasCommercialConfigurationContract,
  previewPricePolicy,
  outsourcingOwnership,
  outsourcingFeeBases
} from '../../domain/commercial-configuration.mjs';
import {Title, go} from '../../shell/page-helpers.jsx';
import {Alert, Descriptions, Space, Button, Input, Row, Col, Form, Select} from 'antd';
import {tokens} from '../../../../design-system/theme.jsx';

export function renderCommercialConfigurationPanel(ctx, readOnly) {
  const {
    attachments,
    c,
    cleaningDraft,
    codingPreview,
    commercialDraft,
    complianceDraft,
    d,
    editVersion,
    form,
    keepDraft,
    lines,
    partnerTradeDraft,
    resourcePreview,
    routePreview,
    setCommercialDraft,
    setDirty,
    setLastError,
    state
  } = ctx;

  if (!hasCommercialConfigurationContract(d)) return null;
  if (['PRC', 'SRC', 'PO', 'SO'].includes(c)) {
    const preview = readOnly ? d.pricePolicyReference || d.pricePolicyPreview : commercialDraft.pricePolicyPreview;
    const refresh = () => {
      try {
        const candidate = {
          ...d,
          date: form.getFieldValue('业务日期') || d.date,
          fields: {...d.fields, ...form.getFieldsValue(true)},
          lines
        };
        const value = previewPricePolicy(state, candidate),
          next = {...commercialDraft, pricePolicyPreview: value};
        setCommercialDraft(next);
        setDirty(true);
        keepDraft({
          version: editVersion || d.version,
          fields: form.getFieldsValue(true),
          lines,
          attachments,
          codingPreview,
          resourcePreview,
          routePreview,
          complianceDraft,
          partnerTradeDraft,
          commercialDraft: next,
          cleaningDraft
        });
        setLastError('');
      } catch (error) {
        setLastError(error.message);
      }
    };
    return (
      <section className="surface">
        <Title level={5}>价格与毛利政策</Title>
        {preview ? (
          <>
            <Alert
              showIcon
              type={preview.evaluation.exceptionRequired ? 'warning' : 'success'}
              title={preview.evaluation.exceptionRequired ? '需要独立价格例外审批' : '当前价格在政策范围内'}
              description={
                preview.evaluation.reasons.join('；') ||
                `比较价 ${preview.evaluation.reference}；业务价 ${preview.evaluation.selected}${preview.evaluation.priceUnit ? ' · 元/' + preview.evaluation.priceUnit : ''}`
              }
            />
            <Descriptions
              column={{xs: 1, sm: 2, lg: 3}}
              items={[
                {key: 'policy', label: '政策版本', children: preview.policy.id + ' V' + preview.policy.version},
                {key: 'source', label: '比较来源', children: preview.evaluation.source},
                {key: 'route', label: '例外审批路由', children: preview.approvalRoute.key},
                {key: 'unit', label: '比较计价单位', children: preview.evaluation.priceUnit || '—'},
                {
                  key: 'deviation',
                  label: '价格偏离',
                  children: Number.isFinite(preview.evaluation.deviation)
                    ? preview.evaluation.deviation.toFixed(2) + '%'
                    : '不可比'
                },
                {
                  key: 'margin',
                  label: '毛利率',
                  children:
                    preview.evaluation.margin == null
                      ? '不适用'
                      : Number.isFinite(preview.evaluation.margin)
                        ? preview.evaluation.margin.toFixed(2) + '%'
                        : '不可计算'
                }
              ]}
            />
          </>
        ) : (
          <Alert
            showIcon
            type="info"
            title="提交前须按当前业务价格运行政策试算"
            description="系统只判断是否需要例外审批，不会覆盖单据价格；改动价格、合同或明细后须重新试算。"
          />
        )}
        {!readOnly && (
          <Space orientation="vertical" className="full-control">
            <Button onClick={refresh}>按当前单据重新试算</Button>
            <Input.TextArea
              aria-label="价格例外理由"
              rows={3}
              placeholder="超出价格或毛利阈值时必填"
              value={commercialDraft.commercialExceptionReason || ''}
              onChange={event => {
                const next = {...commercialDraft, commercialExceptionReason: event.target.value};
                setCommercialDraft(next);
                setDirty(true);
                keepDraft({
                  version: editVersion || d.version,
                  fields: form.getFieldsValue(true),
                  lines,
                  attachments,
                  codingPreview,
                  resourcePreview,
                  routePreview,
                  complianceDraft,
                  partnerTradeDraft,
                  commercialDraft: next,
                  cleaningDraft
                });
              }}
            />
          </Space>
        )}
      </section>
    );
  }
  if (c === 'CTR' && d.outsourcingTerms) {
    const terms = readOnly ? d.outsourcingTerms : commercialDraft.outsourcingTerms || d.outsourcingTerms,
      change = (key, value) => {
        const nextTerms = {...terms, content: {...terms.content, [key]: value}},
          next = {...commercialDraft, outsourcingTerms: nextTerms};
        setCommercialDraft(next);
        setDirty(true);
        keepDraft({
          version: editVersion || d.version,
          fields: form.getFieldsValue(true),
          lines,
          attachments,
          codingPreview,
          resourcePreview,
          routePreview,
          complianceDraft,
          partnerTradeDraft,
          commercialDraft: next,
          cleaningDraft
        });
      };
    return (
      <section className="surface">
        <Title level={5}>委外合同条款来源</Title>
        <Alert
          showIcon
          type="info"
          title={`${terms.content.process} · ${terms.content.feeBasis} · ${terms.content.currency}/${terms.content.taxBasis}`}
          description="合同保存模板来源和批准后的具体约定；模板后续更新不会改写本合同。"
        />
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'source', label: '模板版本', children: terms.source.id + ' V' + terms.source.version},
            {key: 'process', label: '适用工序', children: terms.content.process},
            {key: 'trustees', label: '受托方范围', children: terms.content.trustees.join('、')}
          ]}
        />
        {readOnly ? (
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {key: 'material', label: '材料归属', children: terms.content.materialOwnership},
              {key: 'byproduct', label: '副产归属', children: terms.content.byproductOwnership},
              {key: 'residual', label: '余料处理', children: terms.content.residualHandling},
              {key: 'fee', label: '计费基础', children: `${terms.content.feeBasis} / ${terms.content.feeUnit}`},
              {key: 'quality', label: '质量依据', children: terms.content.qualityBasis}
            ]}
          />
        ) : (
          <Row gutter={[tokens.layout.gap, 0]}>
            <Col xs={24} sm={12}>
              <Form.Item label="材料归属" required>
                <Select
                  value={terms.content.materialOwnership}
                  options={outsourcingOwnership.map(value => ({value, label: value}))}
                  onChange={value => change('materialOwnership', value)}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item label="副产归属" required>
                <Select
                  value={terms.content.byproductOwnership}
                  options={outsourcingOwnership.map(value => ({value, label: value}))}
                  onChange={value => change('byproductOwnership', value)}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item label="计费基础" required>
                <Select
                  value={terms.content.feeBasis}
                  options={outsourcingFeeBases.map(value => ({value, label: value}))}
                  onChange={value => change('feeBasis', value)}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item label="计费单位" required>
                <Input value={terms.content.feeUnit} onChange={event => change('feeUnit', event.target.value)} />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item label="余料处理" required>
                <Input.TextArea
                  rows={2}
                  value={terms.content.residualHandling}
                  onChange={event => change('residualHandling', event.target.value)}
                />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item label="质量验收依据" required>
                <Input.TextArea
                  rows={2}
                  value={terms.content.qualityBasis}
                  onChange={event => change('qualityBasis', event.target.value)}
                />
              </Form.Item>
            </Col>
          </Row>
        )}
      </section>
    );
  }
  if (c === 'OUT') {
    const ref = d.outsourcingTermsReference;
    return (
      <section className="surface">
        <Title level={5}>具体委外合同依据</Title>
        {ref ? (
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {
                key: 'contract',
                label: '生效合同',
                children: (
                  <Button type="link" onClick={() => go('CTR', 'D', ref.contract)}>
                    {ref.contract}
                  </Button>
                )
              },
              {key: 'template', label: '模板来源', children: ref.template.id + ' V' + ref.template.version},
              {key: 'process', label: '工序', children: ref.process},
              {key: 'trustee', label: '受托方', children: ref.trustee},
              {key: 'fee', label: '计费基础', children: ref.terms.feeBasis},
              {key: 'quality', label: '质量依据', children: ref.terms.qualityBasis}
            ]}
          />
        ) : (
          <Alert
            showIcon
            type="info"
            title="请选择已签署生效的具体委外合同"
            description="提交时同时校验合同条款、工序、受托方及当前有效资格。"
          />
        )}
      </section>
    );
  }
  return null;
}
