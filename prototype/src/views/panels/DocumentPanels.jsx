// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Title, go, modules} from '../../shell/page-helpers.jsx';
import {Descriptions, Button, Alert} from 'antd';
import {canAccess} from '../../ui/access.mjs';
import {users} from '../../erp-store.mjs';
import FinanceDocumentPanel from '../../FinanceDocumentPanel.jsx'; // G-GAP-60: F-VAR-N01/N03/N05, F-WIP-N01/N02, F-CLOSE-N07, F-CREDIT-N02
import VoucherAuxiliaryPanel from '../../VoucherAuxiliaryPanel.jsx';

export function renderMaterialReturnSource(ctx) {
  const {c, d, state, user} = ctx;

  if (c !== 'MRB' || !d.materialReturn) return null;
  const source = d.sourceSnapshot || {},
    review = source.review || {};
  const returned = state.materialReturns.find(row => row.id === d.materialReturn);
  const currentBatch = state.batches.find(row => row.id === (returned?.batch || source.batch));
  const countDelta = (returned?.countAdjustments || []).reduce((total, event) => total + Number(event.delta || 0), 0);
  const disposedQty = (returned?.dispositions || [returned?.disposition].filter(Boolean)).reduce(
    (total, event) => total + Number(event.qty || 0),
    0
  );
  const sourceChanged =
    d.status !== '已完成' &&
    (Number(source.countDelta || 0) !== countDelta ||
      Number(source.priorDisposedQty || 0) !== disposedQty ||
      Number(source.availableQty ?? d.fields.处置数量) !== Number(currentBatch?.qty));
  return (
    <section className="surface">
      <Title level={5}>本单审批时来源与质量复核</Title>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'return', label: '退料记录', children: source.return || d.materialReturn},
          {
            key: 'issue',
            label: '原领料单 / 行',
            children: [source.issue, source.issueLine].filter(Boolean).join(' / ') || '—'
          },
          {
            key: 'origin',
            label: '原材料行 / 批次',
            children: [source.materialLot, source.originBatch].filter(Boolean).join(' / ') || '—'
          },
          {key: 'batch', label: '隔离批次', children: source.batch || d.fields.批次},
          {key: 'qty', label: '原退料量', children: `${source.qty ?? returned?.qty ?? d.fields.处置数量} kg`},
          {
            key: 'count',
            label: '审批时盘点增减量',
            children: `${Number(source.countDelta || 0) >= 0 ? '+' : ''}${source.countDelta || 0} kg`
          },
          {key: 'disposed', label: '本单之前已处置', children: `${source.priorDisposedQty ?? 0} kg`},
          {key: 'balance', label: '审批时可处置量', children: `${source.availableQty ?? d.fields.处置数量} kg`},
          {key: 'disposition', label: '本次处置量', children: `${d.fields.处置数量} kg`},
          {key: 'review', label: '质量复核', children: `${review.decision || '—'} · ${review.date || '—'}`},
          {key: 'reason', label: '复核依据', children: review.reason || '—'}
        ]}
      />
      <div className="material-return-current">
        <Title level={5}>当前退料状态</Title>
        <Descriptions
          column={{xs: 1, sm: 2, lg: 4}}
          items={[
            {key: 'count', label: '当前累计盘点增减', children: `${countDelta >= 0 ? '+' : ''}${countDelta} kg`},
            {key: 'disposed', label: '当前累计已处置', children: `${disposedQty} kg`},
            {key: 'balance', label: '当前隔离批余额', children: `${currentBatch?.qty ?? '—'} kg`},
            {key: 'status', label: '退料状态', children: returned?.status || '—'}
          ]}
        />
      </div>
      {(source.countAdjustments || []).length > 0 && (
        <>
          <Title level={5}>本单审批时盘点差异来源</Title>
          {source.countAdjustments.map(event => (
            <Descriptions
              key={event.document + ':' + event.line}
              column={{xs: 1, sm: 2, lg: 4}}
              items={[
                {
                  key: 'document',
                  label: '盘点单',
                  children: canAccess(user, [
                    ['modules', () => 'COUNT'],
                    ['operations', () => 'read']
                  ]) ? (
                    <Button type="link" onClick={() => go('COUNT', 'D', event.document)}>
                      {event.document}
                    </Button>
                  ) : (
                    event.document
                  )
                },
                {key: 'line', label: '盘点行', children: event.line},
                {key: 'date', label: '盘点日期', children: event.date},
                {key: 'delta', label: '数量增减', children: `${event.delta >= 0 ? '+' : ''}${event.delta} kg`},
                {
                  key: 'reviewer',
                  label: '审批人',
                  children: users.find(person => person.id === event.reviewer)?.name || event.reviewer || '—'
                }
              ]}
            />
          ))}
        </>
      )}
      {sourceChanged && (
        <Alert
          type="warning"
          showIcon
          title="来源数量或处置记录已变化"
          description="请核对最新盘点和前序处置，重新保存本单并提交独立审核。"
        />
      )}
      {canAccess(user, [
        ['modules', () => 'RETQC'],
        ['operations', () => 'read']
      ]) && (
        <Button onClick={() => go('RETQC', 'L?source=' + encodeURIComponent(d.materialReturn))}>查看退料记录</Button>
      )}
    </section>
  );
}

// F-RET-N04/N05: the return route is fixed and the original price comes from the original shipment line.
export function renderReturnNotice(ctx) {
  return (
    <Alert
      className="inline-error"
      showIcon
      type="info"
      title="退回量一律进入退货待检区并生成退货检验，须检验放行后才可用"
      description="提交和审核时核对原发货单、每行唯一原出库行及累计可退余额；原销售价由原出库行带出（按基本单位），不能手改。退款与红冲在应收管理的销售更正中独立办理。"
    />
  );
}

// G-GAP-60: finance documents show where their system-written values come from (VAR scope and result, WIP trial, CLOSE snapshot, CREDIT guarantee).
export function renderFinancePanel(ctx) {
  const {c, d, dirty, state, transact, user, view} = ctx;

  return (
    <>
      <FinanceDocumentPanel
        state={state}
        document={d}
        user={user}
        view={view}
        dirty={dirty}
        transact={transact}
        modules={modules}
      />
      {c === 'VOUCH' && <VoucherAuxiliaryPanel document={d} />}
    </>
  );
}

export function renderFinishOutputBasis(ctx) {
  const {c} = ctx;

  if (c !== 'FIN') return null;
  return (
    <Alert
      className="inline-error"
      showIcon
      type="info"
      title="完工产出按基本单位守恒"
      description="每个包装批保留本行计量单位、换算版本及产出角色；系统统一换算为 kg 后核对产出、留样、损耗与来源数量。主产品必须匹配工单，联产品或副产品须逐行明确标注。多来源合并须在来源分配表逐项记录报工、来源量、产出、留样和损耗，不能只写一个来源批。"
    />
  );
}

export function renderDispositionClosurePanel(ctx) {
  const {ask, c, d, user} = ctx;

  if (c !== 'MRB' || !d.dispositionExecution) return null;
  const execution = d.dispositionExecution,
    closure = d.dispositionClosure,
    pending = d.status === '待关闭复核';
  const canClose =
    pending &&
    canAccess(user, [
      ['roles', () => ['审核员']],
      ['operations', () => 'approve'],
      ['differentFrom', () => d.maker],
      ['differentFrom', () => execution.executedBy]
    ]);
  return (
    <section className="surface">
      <Title level={5}>处置执行与独立关闭复核</Title>
      <Alert
        showIcon
        type={closure ? 'success' : 'warning'}
        title={closure ? '质量处置已独立复核关闭' : '处置已执行，尚未完成关闭复核'}
        description={
          closure
            ? '质量、价值影响及环保交接证据已由独立审核员核对。'
            : '批次和账务事实已经发生；关闭前须核对质量结果、价值影响、环保交接，返工还须完成同批次复检。'
        }
      />
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'method', label: '处置方式', children: execution.method},
          {key: 'qty', label: '处置数量', children: `${execution.qty} kg`},
          {key: 'batch', label: '处置批次', children: execution.batch},
          {
            key: 'executor',
            label: '执行人',
            children: users.find(person => person.id === execution.executedBy)?.name || execution.executedBy
          },
          {key: 'date', label: '执行日期', children: execution.executedOn},
          {
            key: 'inspection',
            label: '返工复检',
            children: execution.reinspection ? (
              <Button type="link" onClick={() => go('QC', 'D', execution.reinspection)}>
                {execution.reinspection}
              </Button>
            ) : (
              '不适用'
            )
          }
        ]}
      />
      {closure && (
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {
              key: 'reviewer',
              label: '关闭复核人',
              children: users.find(person => person.id === closure.reviewedBy)?.name || closure.reviewedBy
            },
            {key: 'date', label: '关闭日期', children: closure.reviewedOn},
            {key: 'reason', label: '关闭依据', children: closure.reason},
            {key: 'quality', label: '质量证据', children: closure.qualityEvidence},
            {key: 'financial', label: '价值影响', children: closure.financialEvidence},
            {key: 'environment', label: '环保交接', children: closure.environmentEvidence}
          ]}
        />
      )}{' '}
      {pending && (
        <Button type="primary" disabled={!canClose} onClick={() => ask('closeDisposition', '复核并关闭质量处置')}>
          {canClose ? '复核并关闭' : '切换至独立质量审核员办理'}
        </Button>
      )}
    </section>
  );
}
