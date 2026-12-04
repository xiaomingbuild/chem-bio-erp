// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Title, money, go} from '../../shell/page-helpers.jsx';
import {Alert, Descriptions, Space, Button} from 'antd';
import {users} from '../../erp-store.mjs';
import {formatDisplayValue} from '../../ui/display-format.mjs'; // WP-FIX UI-09 / UI-16

export function renderWeighingReviewPanel(ctx) {
  const {c, d} = ctx;

  if (c !== 'EXEC') return null;
  const review = d.weighingReview,
    status = review?.status || '未提交';
  const type =
    status === '已通过' ? 'success' : status === '已退回' ? 'error' : status === '待复核' ? 'warning' : 'info';
  return (
    <section className="surface">
      <Title level={5}>称量独立复核</Title>
      <Alert
        showIcon
        type={type}
        title={`称量复核状态：${status}`}
        description={
          status === '已通过'
            ? '复核版本与当前称量记录一致，可由生产执行员办理投料报工。'
            : status === '待复核'
              ? '已冻结本次秤号、称量时间、数量、投料批次和批记录证据，等待独立审核员确认。'
              : status === '已退回'
                ? `退回依据：${review.reviewReason || '—'}。生产执行员补正并保存后重新提交。`
                : '生产执行员保存称量事实并提交后，由不同人员复核；未经复核不得投料报工。'
        }
      />
      {review && (
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'scale', label: '秤号', children: review.basis?.fields?.['秤号'] || '—'},
            {key: 'time', label: '称量时间', children: review.basis?.fields?.['称量时间'] || '—'},
            {
              key: 'quantity',
              label: '复核数量',
              children:
                review.basis?.fields?.['称量数量'] !== undefined
                  ? `${review.basis.fields['称量数量']} ${review.basis.unit || 'kg'}`
                  : '—'
            },
            {
              key: 'planned',
              label: '计划投料量与容差',
              children:
                (review.basis?.items || [])
                  .map(row =>
                    row.tolerance === null
                      ? `${row.item || row.batch}：${row.source}`
                      : `${row.item}：计划 ${row.planned} kg ±${row.tolerance} kg，实称 ${row.weighed} kg（${row.source}）`
                  )
                  .join('；') || '—'
            },
            {
              key: 'range',
              label: '秤量程与分度',
              children: review.basis?.scale
                ? `${review.basis.scale.minimum}–${review.basis.scale.maximum} kg，分度 ${review.basis.scale.division} kg`
                : '—'
            },
            {
              key: 'submitter',
              label: '称量提交人',
              children: users.find(person => person.id === review.submittedBy)?.name || review.submittedBy
            },
            {
              key: 'reviewer',
              label: '独立复核人',
              children: users.find(person => person.id === review.reviewedBy)?.name || review.reviewedBy || '—'
            },
            {key: 'reviewedAt', label: '复核时间', children: formatDisplayValue(review.reviewedAt) || '—'},
            {key: 'evidence', label: '批记录证据', children: review.basis?.fields?.['批记录证据'] || '—'},
            {key: 'reason', label: '复核依据', children: review.reviewReason || review.note || '—'}
          ]}
        />
      )}
    </section>
  );
}

export function renderShipmentWeighingReviewPanel(ctx) {
  const {c, d} = ctx;

  if (c !== 'SHIP') return null;
  const review = d.shipmentWeighingReview,
    status = review?.status || '未提交';
  const type =
    status === '已通过' ? 'success' : status === '已退回' ? 'error' : status === '待复核' ? 'warning' : 'info';
  return (
    <section className="surface">
      <Title level={5}>装车计量独立复核</Title>
      <Alert
        showIcon
        type={type}
        title={`装车计量复核状态：${status}`}
        description={
          status === '已通过'
            ? '装车、磅单、实重和出厂依据与复核版本一致，可由仓储执行岗位办理唯一销售出库。'
            : status === '待复核'
              ? '已冻结本次磅单、毛皮重、逐行实重、批次和出厂依据，等待独立审核员确认。'
              : status === '已退回'
                ? `退回依据：${review.reviewReason || '—'}。仓储执行岗位补正并保存后重新提交。`
                : '仓储执行岗位保存装车与计量事实后提交；未经不同人员复核，不得扣减库存或形成应收来源。'
        }
      />
      {review && (
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'ticket', label: '磅单号', children: review.basis?.fields?.['磅单号'] || '—'},
            {key: 'scale', label: '地磅编号', children: review.basis?.fields?.['地磅编号'] || '—'},
            {key: 'gross', label: '毛重', children: review.basis?.fields?.['毛重'] ?? '—'},
            {key: 'tare', label: '皮重', children: review.basis?.fields?.['皮重'] ?? '—'},
            {
              key: 'submitter',
              label: '装车提交人',
              children: users.find(person => person.id === review.submittedBy)?.name || review.submittedBy
            },
            {
              key: 'reviewer',
              label: '独立复核人',
              children: users.find(person => person.id === review.reviewedBy)?.name || review.reviewedBy || '—'
            },
            {key: 'reviewedAt', label: '复核时间', children: formatDisplayValue(review.reviewedAt) || '—'},
            {key: 'evidence', label: '出厂复核依据', children: review.basis?.fields?.['出厂复核依据'] || '—'},
            {key: 'reason', label: '复核依据', children: review.reviewReason || review.note || '—'}
          ]}
        />
      )}
    </section>
  );
}

export function renderShipmentGatePanel(ctx) {
  const {c, d} = ctx;

  if (c !== 'SHIP' || !d.shipmentGate) return null;
  const gate = d.shipmentGate,
    facts = gate.gateFacts || {},
    type = gate.status === '已放行' ? 'success' : gate.status === '待卸回' ? 'error' : 'warning';
  return (
    <section className="surface">
      <Title level={5}>独立门岗放行</Title>
      <Alert
        showIcon
        type={type}
        title={`门岗状态：${gate.status}`}
        description={
          gate.status === '待复核'
            ? '仓库已完成出库记账，车辆尚未获准出厂；门岗须独立核对车辆、铅封和有效出库指令。'
            : gate.status === '已放行'
              ? '门岗事实已冻结，可交客户签收；放行记录不能由仓储执行人代办。'
              : '门岗拒绝出厂，保持未交付与未确认收入，等待仓库按原批次卸回。'
        }
      />
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'vehicle', label: '车辆或车次', children: facts.vehicle || gate.basis?.trip || '—'},
          {key: 'seal', label: '实际铅封号', children: facts.sealNumber || '—'},
          {key: 'release', label: '放行编号', children: facts.releaseNumber || '—'},
          {key: 'time', label: '复核或放行时间', children: formatDisplayValue(facts.reviewedAt) || '—'},
          {
            key: 'gate',
            label: '门岗办理人',
            children:
              gate.reviewedByName || users.find(person => person.id === gate.reviewedBy)?.name || gate.reviewedBy || '—'
          },
          {key: 'reason', label: '门岗核对依据', children: gate.reason || '—'}
        ]}
      />
    </section>
  );
}

export function renderRevenueApprovalBasisPanel(ctx) {
  const {c, d, dataTable} = ctx;

  if (c !== 'AR') return null;
  const basis = d.revenueApprovalBasis;
  return (
    <section className="surface">
      <Title level={5}>收入审批交付基线</Title>
      <Alert
        showIcon
        type={basis ? 'success' : 'info'}
        title={basis ? '签收事件与收入金额已随送审版本冻结' : '送审时冻结实际签收事件与可确认金额'}
        description={
          basis
            ? '执行前再次核对每笔签收事件的未确认余额；后续新增签收不会自动扩大本次批准金额，已批准金额也不能在执行页改写。'
            : '先在交付工作台登记客户实际签收，再填写本次收入金额和收款权类型。出库或开票不能替代客户签收。'
        }
      />
      {basis && (
        <>
          <Descriptions
            column={{xs: 1, sm: 2, lg: 4}}
            items={[
              {key: 'reference', label: '交付来源', children: basis.reference},
              {key: 'date', label: '收入业务日期', children: basis.date},
              {key: 'right', label: '收款权', children: basis.right},
              {key: 'amount', label: '批准收入金额', children: `¥ ${money(basis.net / 100)}`}
            ]}
          />
          {dataTable(
            basis.deliveries.map(row => ({
              ...row,
              amount: money(row.amount / 100),
              net: money(row.net / 100),
              recognized: money(row.recognized / 100)
            })),
            [
              ['delivery', '签收事件'],
              ['shipment', '发货单'],
              ['date', '签收日期'],
              ['net', '签收净额'],
              ['recognized', '送审前已确认'],
              ['amount', '本次分配']
            ]
          )}
          {basis.exportControl &&
            dataTable(
              basis.exportControl.map(row => ({...row, id: row.export})),
              [
                ['export', '出口业务（F-EXPORT-N06）'],
                ['order', '订单'],
                ['version', '控制权评估版本'],
                ['decision', '评估结论'],
                ['evidenceType', '证据类型'],
                ['evidenceId', '证据']
              ]
            )}
        </>
      )}
    </section>
  );
}

export function renderIssueReceiptPanel(ctx) {
  const {c, d} = ctx;

  if (c !== 'ISS' || !d.issueDispatch) return null;
  const signed = d.issueReceipt?.status === '已签收';
  return (
    <section className="surface">
      <Title level={5}>仓库实发与车间签收</Title>
      <Alert
        showIcon
        type={signed ? 'success' : 'warning'}
        title={signed ? '车间已完成领料签收' : '仓库已发料，等待车间领料人签收'}
        description={
          signed
            ? '签收人已核对发料批次、数量和交接依据。后续未投余料从线边余料单独发起退库。'
            : '库存和生产成本已按仓库实发过账；未经车间签收，不得称量投料。退料不得与本次发料合并登记。'
        }
      />
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {
            key: 'executor',
            label: '仓库发料人',
            children: users.find(person => person.id === d.issueDispatch.executedBy)?.name || d.issueDispatch.executedBy
          },
          {key: 'date', label: '实发日期', children: d.issueDispatch.executedOn},
          {key: 'status', label: '交接状态', children: d.issueDispatch.status},
          {
            key: 'receiver',
            label: '车间签收人',
            children:
              users.find(person => person.id === d.issueReceipt?.confirmedBy)?.name ||
              d.issueReceipt?.confirmedBy ||
              '—'
          },
          {key: 'received', label: '签收日期', children: d.issueReceipt?.confirmedOn || '—'},
          {key: 'reason', label: '签收依据', children: d.issueReceipt?.reason || '—'}
        ]}
      />
    </section>
  );
}

export function renderProcessReviewPanel(ctx) {
  const {c, d} = ctx;

  if (c !== 'EXEC') return null;
  const review = d.processReview,
    status = review?.status || '未提交';
  const type =
    status === '已通过'
      ? 'success'
      : status === '已退回'
        ? 'error'
        : ['待复核', '偏差已登记'].includes(status)
          ? 'warning'
          : 'info';
  return (
    <section className="surface">
      <Title level={5}>过程记录与转序确认</Title>
      <Alert
        showIcon
        type={type}
        title={`过程确认状态：${status}`}
        description={
          status === '已通过'
            ? '班长确认版本与当前过程记录一致，可办理工序报工。'
            : status === '偏差已登记'
              ? '实际投入、产出与批记录已经冻结；报工后自动建立来源锁定的质量处置，产出只进入待检隔离链，处置关闭前不得放行。'
              : status === '待复核'
                ? '已冻结工序投入产出、实际用罐时间、操作人和批记录证据，等待独立确认。'
                : status === '已退回'
                  ? `退回依据：${review.reviewReason || '—'}。执行员补正并保存后重新提交。`
                  : d.weighingReview?.status === '已通过'
                    ? '称量复核通过后，执行员须提交完整过程记录，由不同人员确认转序。'
                    : '先完成称量独立复核，再提交过程记录确认。'
        }
      />
      {review && (
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'start', label: '过程开始', children: review.basis?.fields?.['实际用罐开始时间'] || '—'},
            {key: 'end', label: '过程结束', children: review.basis?.fields?.['实际用罐结束时间'] || '—'},
            {key: 'output', label: '工序产出量', children: review.basis?.fields?.['工序产出量'] ?? '—'},
            {
              key: 'submitter',
              label: '过程记录提交人',
              children: users.find(person => person.id === review.submittedBy)?.name || review.submittedBy
            },
            {
              key: 'reviewer',
              label: '独立确认人',
              children: users.find(person => person.id === review.reviewedBy)?.name || review.reviewedBy || '—'
            },
            {key: 'reviewedAt', label: '确认时间', children: formatDisplayValue(review.reviewedAt) || '—'},
            {key: 'evidence', label: '批记录证据', children: review.basis?.fields?.['批记录证据'] || '—'},
            {
              key: 'reason',
              label: status === '偏差已登记' ? '偏差描述' : '确认依据',
              children: review.deviationReason || review.reviewReason || review.note || '—'
            },
            {key: 'containment', label: '现场遏制证据', children: review.containmentEvidence || '—'}
          ]}
        />
      )}{' '}
      {d.processDeviation && (
        <Space wrap>
          <Button onClick={() => go('FIN', 'D', d.processDeviation.output)}>查看待检产出</Button>
          <Button type="primary" onClick={() => go('MRB', 'D', d.processDeviation.mrb)}>
            查看质量处置
          </Button>
        </Space>
      )}
    </section>
  );
}

export function renderProductionDeviationSourcePanel(ctx) {
  const {c, d, state} = ctx;

  if (c !== 'MRB' || !d.productionDeviation) return null;
  const source = d.sourceSnapshot || {},
    origin = state.docs[d.productionDeviation],
    output = state.docs[d.sourceOutput];
  return (
    <section className="surface">
      <Title level={5}>生产偏差来源</Title>
      <Alert
        showIcon
        type="warning"
        title="本单由过程记录偏差自动建立"
        description="实际投入和过程记录保持原值；处置批次只能引用本次待检产出。企业处置决定由本单独立审核，不从参考图自动推断。"
      />
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {
            key: 'execution',
            label: '生产报工',
            children: (
              <Button type="link" onClick={() => go('EXEC', 'D', d.productionDeviation)}>
                {d.productionDeviation}
              </Button>
            )
          },
          {key: 'work', label: '生产工单', children: source.workOrder || origin?.fields?.['工单'] || '—'},
          {
            key: 'output',
            label: '待检产出单',
            children: (
              <Button type="link" onClick={() => go('FIN', 'D', d.sourceOutput)}>
                {d.sourceOutput}
              </Button>
            )
          },
          {key: 'batch', label: '受控产出批次', children: d.fields['批次']},
          {key: 'qty', label: '整批隔离处置范围', children: d.fields['处置数量']},
          {key: 'reason', label: '过程偏差', children: source.processReview?.deviationReason || d.fields['原因']},
          {
            key: 'containment',
            label: '现场遏制证据',
            children: source.processReview?.containmentEvidence || d.fields['风险依据']
          },
          {key: 'outputStatus', label: '产出交接状态', children: output?.status || '—'}
        ]}
      />
    </section>
  );
}
