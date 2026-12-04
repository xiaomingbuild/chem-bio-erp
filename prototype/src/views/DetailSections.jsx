// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Timeline, Button, Alert, Empty} from 'antd';
import {Text, Title, go, equipmentReady, modules} from '../shell/page-helpers.jsx';
import {planEquipmentBlock, command} from '../erp-store.mjs';
import {canAccess} from '../ui/access.mjs';
import MaterialImpactPanel from '../MaterialImpactPanel.jsx';
import {releasedInQuarantine} from '../domain/page-business-rules.mjs'; // WP-FIX F7c

export function renderHistory(ctx) {
  const {d, state} = ctx;

  return (
    <Timeline
      items={state.events
        .filter(e => e.document === d.id)
        .slice()
        .reverse()
        .map(e => ({
          color: e.action === '驳回' ? 'red' : 'green',
          content: (
            <>
              <Text strong>{e.action}</Text>
              <div>{e.detail}</div>
              <Text type="secondary">
                {e.user} · {new Date(e.time).toLocaleString('zh-CN')}
              </Text>
            </>
          )
        }))}
    />
  );
}

export function renderSourcingOrigin(ctx) {
  const {c, d, dataTable} = ctx;

  const basis = d?.sourcingOrigin;
  if (!basis) return null;
  const quoted = basis.snapshot.lines.filter(line => basis.allocation.some(row => row.quoteLine === line.id));
  return (
    <section className="surface">
      <Title level={5}>批准定标依据</Title>
      <Button type="link" onClick={() => go('SRC', 'D', basis.award)}>
        {basis.award}
      </Button>
      <Text>
        {' '}
        · 报价币种 {basis.snapshot.fields['币种']} · 送审版本 {basis.snapshot.version}
      </Text>
      <Alert
        className="inline-error"
        type={quoted.some(line => Number(line.freight) > 0) ? 'warning' : 'info'}
        showIcon
        title={
          d.status === '已取消'
            ? '本单已取消，保留原定标依据'
            : c === 'CTR'
              ? '定标承接合同草稿，需独立审核及登记签署'
              : '订单货价已按报价换算为不含税单价；订单仍需独立审核'
        }
        description={
          d.status === '已取消'
            ? '本单不再办理采购，报价与取消记录保留供追溯。'
            : quoted.some(line => Number(line.freight) > 0)
              ? '报价包含独立运费，尚缺明确的运费结算及分摊方案，暂不能提交此单据。原报价完整保留。'
              : c === 'CTR'
                ? '请补齐合同名称、生效与到期日期、额度控制和商务条款；合同草稿不代表采购订单，实际下单仍核对请购实时余额。'
                : '请补充收货模式、付款条件、质价条款及适用汇率后提交。数量或供方价税需改变时，请取消草稿并重新办理定标。'
        }
      />
      {dataTable(quoted, [
        ['sourceLine', '请购行'],
        ['item', '物料'],
        ['price', '原货价'],
        ['priceBasis', '价税口径'],
        ['tax', '税率 %'],
        ['freight', '单位含税运费'],
        ['due', '报价交期']
      ])}
    </section>
  );
}

export function renderRelated(ctx) {
  const {d, dataTable, docTable, docs, state, voucherTable} = ctx;

  const rel = docs.filter(
    x =>
      x.source === d.id ||
      x.id === d.source ||
      x.revisionOf === d.id ||
      x.id === d.revisionOf ||
      x.sourcingOrigin?.award === d.id ||
      x.id === d.sourcingOrigin?.award
  );
  const vouchers = state.vouchers.filter(x => x.source === d.id),
    movements = state.moves.filter(x => x.document === d.id);
  return (
    <>
      {rel.length ? (
        <>
          <Title level={5}>关联单据</Title>
          {docTable(rel)}
        </>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚无关联单据" />
      )}
      {movements.length > 0 && (
        <>
          <Title level={5}>库存流水</Title>
          {dataTable(movements, [
            ['batch', '批次'],
            ['type', '业务'],
            ['qty', '数量']
          ])}
        </>
      )}
      {vouchers.length > 0 && (
        <>
          <Title level={5}>关联凭证</Title>
          {voucherTable(vouchers, false)}
        </>
      )}
    </>
  );
}

export function renderEquipmentPreparation(ctx) {
  const {c, d, openEquipmentPreparation, rawState, state, user} = ctx;

  if (c !== 'PLAN' || d?.status !== '已批准') return null;
  const equipment = state.equipment.find(row => row.id === d.fields['设备']);
  // Only routes that need equipment, and only while cleaning is what is missing (a late cleaning or a booking conflict needs a new plan).
  const blocked = equipment && planEquipmentBlock(rawState, d);
  if (!equipment || !blocked || (d.cleaningContractVersion !== 1 && equipmentReady(equipment))) return null;
  const existing = Object.values(state.docs).find(
    row =>
      row.code === 'EQ' &&
      row.source === d.id &&
      !['已完成', '已取消', '已失效'].includes(row.status) &&
      (row.sourceSnapshot?.useRevision || 0) === (equipment.useRevision || 0)
  );
  return (
    <section className="surface">
      <Alert
        showIcon
        type="warning"
        title={blocked}
        description={
          existing
            ? `设备作业 ${existing.id} 当前状态：${existing.status}。完成质量复核后返回本计划下达。`
            : '请由设备经办人建立清洗作业，冻结适用标准、记录实际并完成独立质量复核。'
        }
        action={
          <Button
            onClick={openEquipmentPreparation}
            disabled={
              !canAccess(user, [
                ['modules', () => 'EQ'],
                ['operations', () => 'read']
              ]) ||
              (!existing &&
                !canAccess(user, [
                  ['roles', () => ['经办员']],
                  ['operations', () => 'create']
                ]))
            }
          >
            {existing ? '查看设备清洗作业' : '建立设备清洗作业'}
          </Button>
        }
      />
    </section>
  );
}

export function renderMaterialImpactPanels(ctx) {
  const {
    c,
    d,
    materialImpactDecision,
    materialImpactReason,
    materialImpactSelected,
    setMaterialImpactDecision,
    setMaterialImpactReason,
    setMaterialImpactSelected,
    state,
    transact,
    user
  } = ctx;

  if (!['MD', 'PLAN'].includes(c)) return null;
  const assessments = Object.values(state.docs)
    .filter(
      source =>
        source.code === 'MD' &&
        source.materialImpactAssessment &&
        (c === 'MD' ? source.id === d.id : source.materialImpactAssessment.rows.some(row => row.object === d.id))
    )
    .map(source => source.materialImpactAssessment)
    .sort((a, b) => b.publication.version - a.publication.version);
  return assessments.map(assessment => {
    const selected =
      c === 'PLAN'
        ? d.id
        : assessment.rows.some(row => row.object === materialImpactSelected)
          ? materialImpactSelected
          : assessment.rows[0]?.object;
    const receive = object => {
      const requestId = crypto.randomUUID();
      return transact(current => {
        const active = current.docs[assessment.source]?.materialImpactAssessment,
          target = active?.rows.find(row => row.object === object);
        return command(current, modules, assessment.source, 'receiveMaterialImpact', user, {
          object,
          requestId,
          expectedRevision: active?.revision,
          expectedDocumentVersion: current.docs[assessment.source]?.version,
          objectFingerprint: target?.fingerprint,
          decision: materialImpactDecision,
          reason: materialImpactReason,
          at: (current.accessDate || active?.on) + 'T10:00'
        });
      }, 'receiveMaterialImpact').then(ok => {
        if (ok) setMaterialImpactReason('');
      });
    };
    const refresh = () =>
      transact(current => {
        const active = current.docs[assessment.source]?.materialImpactAssessment;
        return command(current, modules, assessment.source, 'refreshMaterialImpact', user, {
          expectedRevision: active?.revision,
          on: current.accessDate || active?.on
        });
      }, 'refreshMaterialImpact');
    return (
      <MaterialImpactPanel
        key={assessment.source}
        state={state}
        assessment={assessment}
        selected={selected}
        decision={materialImpactDecision}
        reason={materialImpactReason}
        readOnly={!['经办员', '执行员'].includes(user.role)}
        onSelect={setMaterialImpactSelected}
        onDecision={setMaterialImpactDecision}
        onReason={setMaterialImpactReason}
        onReceive={receive}
        onRefresh={refresh}
        onSource={(code, source) => go(code, 'D', source)}
      />
    );
  });
}

// WP-FIX UI-15: a released lot still in a quarantine location is reported on the release until it is transferred.
export function renderReleaseLocationNotice(ctx) {
  const {d, state} = ctx;

  const b = state.batches.find(row => row.id === (d.releaseScope?.releasedBatch || d.fields['批次'])),
    notice = releasedInQuarantine(state, b);
  return notice ? (
    <Alert
      className="inline-error"
      type="warning"
      showIcon
      title="已放行批次仍在待检库位"
      description={notice}
      action={<Button onClick={() => go('MOV')}>办理调拨</Button>}
    />
  ) : null;
}
