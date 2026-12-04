// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Alert, Row, Col, Select, Input, Space, Upload, Button, Tag} from 'antd';
import {QualityContainmentPanel} from '../../QualityContainmentPanel.jsx';
import {go, Title} from '../../shell/page-helpers.jsx';
import ProductionCountPanel from '../../ProductionCountPanel.jsx';
import {StorageControlPanel} from '../../StorageControlPanels.jsx';
import {editable} from '../../erp-store.mjs';
import {effectiveMaterialChoices} from '../../domain/material-coding.mjs';
import {previewCleaningRequirement} from '../../domain/cleaning-standard.mjs';
import {tokens} from '../../../../design-system/theme.jsx';
import CleaningStandardPanel from '../../CleaningStandardPanel.jsx';

// G-GAP-60: what the draft and execution pages of SEED, OUT, RECOV, ENV and CONT carry and where the values come from.
export function renderProductionNotes(ctx) {
  const {c, d, form, view} = ctx;

  if (c === 'SEED')
    return (
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="菌种取用绑定发酵工单"
        description="保藏管须在效期内、余量充足并已登记可用于工单产品；父阶段批须已放行且属于本工单，产出代次为来源代次加一。执行时每行一次扣减来源，按目标批号建立待检种子阶段批，并生成本阶段检验单。"
      />
    );
  if (c === 'OUT')
    return (
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="委外业务待企业确认，原型不预设受托方"
        description="受托方资质须覆盖委外工序，提交、批准与执行时均重新核对；委外物料由发出批次带出，执行时发出量须等于收回、在外余料与实际损耗之和，实际损耗不得超过批准额度。"
      />
    );
  if (c === 'RECOV') {
    const value = k => Number((view === 'C' ? form.getFieldValue(k) : undefined) ?? d.fields[k] ?? 0),
      cap = Number((value('溶液质量') * value('允许比例')).toFixed(6)),
      pure = Number((value('溶液质量') * value('质量分数')).toFixed(6));
    return (
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="回收物料身份与来源工序明确"
        description={`来源须为已完成的生产报工或连续报产，回收物料从物料档案选择；体积分数不能直接折纯。纯组分 = 溶液质量 × 质量分数 = ${pure} kg；本批可再投上限 = 溶液质量 × 批准允许比例 = ${cap} kg，再投由目标工单领料办理，只能用于批准目标路线且累计不超过上限。`}
      />
    );
  }
  if (c === 'ENV')
    return (
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="交接明细引用受控暂存登记"
        description="每行引用一条受控暂存的残余物登记，转出合计不得超过其未清余额（扣除其他在办交接）。签收数量在执行时按接收回执录入；部分签收余额暂未建模，签收须等于转出。"
      />
    );
  if (c === 'CONT' && view === 'E')
    return (
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="边界读数按送审复核版本报产"
        description="期初、期末与边界流入流出已送审并经复核，执行时不能改写；更正须退回后重新提交。主计量源仅登记，不参与计算。"
      />
    );
  return null;
}

// G-GAP-60: 罐区计量 (F-TANK-N01/N02/N03/N06), 外仓回执与三方对账 (F-3PL-N01/N02/N05/N06) and 盘点方式 (F-COUNT-N02/N06).
export function renderContainmentPanel(ctx, edit) {
  const {c, d, mrbBatch, mrbQty, mrbReason, state} = ctx;

  return c === 'MRB' ? (
    <QualityContainmentPanel
      state={state}
      document={d}
      fields={
        edit
          ? {批次: mrbBatch ?? d.fields.批次, 处置数量: mrbQty ?? d.fields.处置数量, 原因: mrbReason ?? d.fields.原因}
          : undefined
      }
      onOpen={go}
    />
  ) : null;
}

export function renderInventoryControl(ctx, mode) {
  const {
    contractDate,
    countDraft,
    countLocalSave,
    d,
    lines,
    perform,
    receiptCustodian,
    receiptSource,
    receiptType,
    setCountDraft,
    setDirty,
    setLines,
    setTankDraft,
    state,
    tankDraft,
    user
  } = ctx;

  return (
    <>
      <ProductionCountPanel state={state} document={d} user={user} onAction={perform} onOpen={go} />
      <StorageControlPanel
        state={state}
        document={d}
        user={user}
        mode={mode}
        localSave={countLocalSave}
        countDraft={countDraft}
        countDate={contractDate || d.date}
        onCountDraft={next => {
          setCountDraft(next);
          setDirty(true);
        }}
        onCountLines={next => {
          setLines(next);
          setDirty(true);
        }}
        draft={tankDraft}
        onDraft={next => {
          setTankDraft(next);
          setDirty(true);
        }}
        fields={{回执类型: receiptType, 保管方: receiptCustodian, 来源凭证: receiptSource}}
        lines={lines}
        onAction={perform}
        onOpen={go}
      />
    </>
  );
}

export function renderCleaningPanel(ctx, readOnly) {
  const {c, cleaningDraft, d, form, rawState, setCleaningDraft, setDirty, setLastError, user} = ctx;

  if (c !== 'EQ' || d.cleaningContractVersion !== 1) return null;
  const requirement = readOnly
    ? d.cleaningRequirement || d.cleaningPreview
    : cleaningDraft.cleaningPreview || d.cleaningRequirement;
  const actual = readOnly
    ? d.cleaningAttempts?.at(-1) || d.cleaningActual
    : cleaningDraft.cleaningActual || requirement?.actual;
  const previous = cleaningDraft.cleaningPreviousEvidence || {};
  const equipment = rawState.equipment.find(row => row.id === d.fields['设备']);
  const actualPrevious = equipment?.lastUse?.cleaningProduct;
  const canConfigure = !readOnly && editable(d),
    canActual = !readOnly && d.status === '已批准' && user.role === '执行员';
  const candidates = effectiveMaterialChoices(rawState, {org: d.org, date: d.date});
  const updatePrevious = patch => {
    setCleaningDraft(current => ({
      ...current,
      cleaningPreviousEvidence: {...(current.cleaningPreviousEvidence || {}), ...patch},
      cleaningPreview: null
    }));
    setDirty(true);
  };
  const uploadPrevious = file => {
    if (file.size > 2 * 1024 * 1024) {
      setLastError('前产品核对附件不能超过 2 MB');
      return false;
    }
    const reader = new FileReader();
    reader.onload = () =>
      updatePrevious({
        attachments: [
          ...(previous.attachments || []),
          {id: crypto.randomUUID(), version: 1, name: file.name, size: file.size, data: reader.result}
        ]
      });
    reader.readAsDataURL(file);
    return false;
  };
  const preview = () => {
    try {
      const candidate = {
        ...d,
        fields: {...d.fields, ...form.getFieldsValue(true)},
        cleaningPreviousEvidence: actualPrevious ? undefined : previous
      };
      const working = {...rawState, docs: {...rawState.docs, [d.id]: candidate}};
      const next = previewCleaningRequirement(working, candidate);
      setCleaningDraft(current => ({...current, cleaningPreview: next, cleaningActual: next.actual}));
      setDirty(true);
      setLastError('');
    } catch (error) {
      setLastError(error.message);
    }
  };
  return (
    <>
      {canConfigure && !actualPrevious && (
        <section className="surface form-section">
          <Title level={5}>前产品来源核对</Title>
          <Alert
            className="inline-error"
            type="info"
            showIcon
            title="设备没有可核查的最近实际产品"
            description="请选择首次使用或历史残留核对；依据和实际附件会随清洗要求一并冻结。"
          />
          <Row gutter={[tokens.layout.gap, 0]}>
            <Col xs={24} md={8}>
              <label>
                前产品来源
                <Select
                  className="full-control"
                  aria-label="前产品来源"
                  value={previous.mode}
                  options={[
                    {value: 'firstUse', label: '首次使用核对'},
                    {value: 'historicalVerification', label: '历史残留核对'}
                  ]}
                  onChange={mode =>
                    updatePrevious({
                      mode,
                      previousIdentity: mode === 'firstUse' ? undefined : previous.previousIdentity
                    })
                  }
                />
              </label>
            </Col>
            {previous.mode === 'historicalVerification' && (
              <Col xs={24} md={8}>
                <label>
                  历史前产品
                  <Select
                    showSearch
                    className="full-control"
                    aria-label="历史前产品"
                    value={previous.previousIdentity}
                    options={candidates.map(row => ({value: row.id, label: `${row.name} · ${row.id}`}))}
                    onChange={previousIdentity => updatePrevious({previousIdentity})}
                  />
                </label>
              </Col>
            )}
            <Col xs={24} md={previous.mode === 'historicalVerification' ? 8 : 16}>
              <label>
                核对依据
                <Input.TextArea
                  aria-label="前产品核对依据"
                  autoSize={{minRows: 2, maxRows: 4}}
                  value={previous.basis || ''}
                  onChange={event => updatePrevious({basis: event.target.value})}
                />
              </label>
            </Col>
          </Row>
          <Space wrap className="section-actions">
            <Upload beforeUpload={uploadPrevious} showUploadList={false}>
              <Button>上传核对附件</Button>
            </Upload>
            {(previous.attachments || []).map(file => (
              <Tag
                closable
                key={file.id}
                onClose={() => updatePrevious({attachments: previous.attachments.filter(row => row.id !== file.id)})}
              >
                {file.name}
              </Tag>
            ))}
          </Space>
        </section>
      )}
      {canConfigure && actualPrevious && (
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title="前产品取自设备最近实际使用"
          description={`${actualPrevious.name || actualPrevious.identity} · ${equipment.lastUse.document}`}
        />
      )}
      <CleaningStandardPanel
        requirement={requirement}
        actual={actual}
        release={d.cleaningRelease}
        operatorId={canActual ? user.id : ''}
        blocked={d.cleaningPreviewError || ''}
        readOnly={readOnly}
        actualReadOnly={!canActual}
        onPreview={canConfigure ? preview : undefined}
        onActualChange={
          canActual
            ? value => {
                setCleaningDraft(current => ({...current, cleaningActual: value}));
                setDirty(true);
              }
            : undefined
        }
      />
    </>
  );
}
