// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {sameActor, operationAllowed, moduleAllowed, approverBlock, docApprovers, canAccess} from '../ui/access.mjs';
import {planEquipmentBlock, schema, editable} from '../erp-store.mjs';
import {executionReportBlock} from '../domain/page-business-rules.mjs'; // WP-FIX F7c
import {recipeCountersignBlock} from '../domain/recipe-change.mjs';
import {exportDeliveryBlock} from '../domain/export-trade.mjs';
import {seedInoculationBlock} from '../domain/production.mjs';
import {Space, Button} from 'antd';
import {go, Text} from '../shell/page-helpers.jsx';
import DocumentOutput from '../DocumentOutput.jsx';

// Why the execute button is unavailable: mirrors, condition by condition, what the domain checks at execution
// (role, approver, equipment for routes that need it, weighing, process and shipment-weighing reviews).
export function renderExecuteBlock(ctx) {
  const {c, d, rawState, user} = ctx;

  const role = c === 'VOUCH' ? '记账员' : '执行员';
  if (c === 'MD' && sameActor(user.id, d.maker)) return '物料发布须由非起草人办理';
  if (user.role !== role) return '须由' + role + '办理';
  if (!operationAllowed(user, 'execute')) return '当前授权不允许执行';
  if (!moduleAllowed(user, c)) return '当前岗位没有该功能授权';
  const approver = approverBlock(docApprovers(d), user);
  if (approver) return approver;
  if (c === 'PLAN') {
    const equipment = planEquipmentBlock(rawState, d);
    if (equipment) return equipment;
  }
  if (c === 'EXEC') {
    const report = executionReportBlock(d);
    if (report) return report;
  } // WP-FIX UI-04: names the next step
  if (c === 'SHIP' && d.shipmentWeighingReview?.status !== '已通过') return '装车计量尚未通过独立复核';
  if (c === 'RM' && ['储罐', '器具'].includes(d.fields['资源类型']) && d.calibrationReview?.status !== '已通过')
    return '检定证书与标定版本尚未通过独立计量复核';
  if (c === 'REC') {
    const countersign = recipeCountersignBlock(d);
    if (countersign) return countersign;
  } // F-REC-N05
  if (c === 'EXPORT') {
    const receipts = exportDeliveryBlock(rawState, d);
    if (receipts) return receipts;
  } // F-EXPORT-N05
  if (c === 'VAR' && (d.improvements || []).some(i => i.status !== '已登记'))
    return '重大差异尚未全部登记原因、改进措施与处理结论'; // F-VAR-N05
  if (c === 'EXEC') {
    const seedBlock = seedInoculationBlock(rawState, d);
    if (seedBlock) return seedBlock;
  } // F-SEED-N07
  return '';
}

export function renderActions(ctx) {
  const {ask, c, d, download, executeBlock, m, state, user} = ctx;

  if (c === 'MIG')
    return (
      <Space wrap>
        <Button
          type="primary"
          onClick={() => {
            location.hash = '#/MIG/L?source=' + encodeURIComponent(d.id);
          }}
        >
          建立或查看对账作业
        </Button>
        <Button onClick={() => go('OPS')}>运行与数据管理</Button>
      </Space>
    );
  return (
    <Space wrap>
      {operationAllowed(user, 'export') && (
        <DocumentOutput
          state={state}
          user={user}
          document={d}
          definition={schema[m.kind] || schema.material}
          onExport={value => download(d.id + '.json', value)}
        />
      )}
      {c === 'PO' && (
        <Button
          onClick={() => go('SUP')}
          disabled={
            !canAccess(user, [
              ['modules', () => 'SUP'],
              ['operations', () => 'read']
            ])
          }
        >
          供应商准入台账
        </Button>
      )}
      {c === 'PO' &&
        d.status === '已批准' &&
        canAccess(user, [
          ['operations', () => 'execute'],
          ['roles', () => ['执行员']]
        ]) &&
        d.orderDispatch?.status !== '供方已确认' &&
        approverBlock(docApprovers(d), user) && <Text type="secondary">{approverBlock(docApprovers(d), user)}</Text>}
      {c === 'PO' &&
        d.status === '已批准' &&
        canAccess(user, [
          ['operations', () => 'execute'],
          ['roles', () => ['执行员']]
        ]) &&
        !approverBlock(docApprovers(d), user) &&
        !d.orderDispatch && (
          <Button type="primary" onClick={() => ask('sendPO', '发送已批准版本')}>
            发送已批准版本
          </Button>
        )}
      {c === 'PO' &&
        d.status === '已批准' &&
        ['待供方确认', '供方差异待处理'].includes(d.orderDispatch?.status) &&
        canAccess(user, [
          ['operations', () => 'execute'],
          ['roles', () => ['执行员']]
        ]) &&
        !approverBlock(docApprovers(d), user) && (
          <Button type="primary" onClick={() => ask('confirmPO', '登记供方确认')}>
            登记供方确认
          </Button>
        )}
      {c === 'VAR' && (
        <>
          <Button onClick={() => go('COSTRUN')}>办理有来源的成本重算</Button>
          <Button onClick={() => go('INVMATCH')}>办理采购价差调整</Button>
        </>
      )}
      {c === 'MOV' && <Button onClick={() => go('MOV', 'D', d.id)}>在途与接收</Button>}
      {['MIG', 'EVENT'].includes(c) && <Button onClick={() => go('OPS')}>运行与数据管理</Button>}
      {c === 'STK' && <Button onClick={() => go('STOCKOPS')}>批次控制与合批拆包装</Button>}
      {c === 'SHIP' && d.status === '待门岗复核' && (
        <>
          <Button
            type="primary"
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.shipmentGate?.executedBy]
              ])
            }
            onClick={() => ask('reviewShipmentGate', '门岗复核放行')}
          >
            门岗放行
          </Button>
          <Button
            danger
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.shipmentGate?.executedBy]
              ])
            }
            onClick={() => ask('returnShipmentGate', '拒绝出厂并转待卸回')}
          >
            转待卸回
          </Button>
        </>
      )}
      {c === 'SHIP' && d.status === '待卸回' && (
        <Button
          type="primary"
          disabled={
            !canAccess(user, [
              ['roles', () => ['执行员']],
              ['operations', () => 'execute'],
              ['differentFrom', () => d.shipmentGate?.reviewedBy]
            ])
          }
          onClick={() => ask('confirmShipmentUnloadReturn', '确认原批次卸回')}
        >
          确认卸回
        </Button>
      )}
      {c === 'SHIP' &&
        d.status === '已完成' &&
        canAccess(user, [
          ['modules', () => 'DELIVERY'],
          ['operations', () => 'read']
        ]) && (
          <Button
            type="primary"
            disabled={!operationAllowed(user, 'execute')}
            onClick={() => go('DELIVERY', 'L?source=' + encodeURIComponent(d.id))}
          >
            办理客户交付
          </Button>
        )}
      {c === 'SHIP' &&
        d.status === '已完成' &&
        canAccess(user, [
          ['modules', () => 'SALESFLOW'],
          ['operations', () => 'read']
        ]) && <Button onClick={() => go('SALESFLOW', 'L?source=' + encodeURIComponent(d.id))}>查看收入与开票</Button>}
      {['AR', 'RET'].includes(c) && (
        <Button
          onClick={() => go('SALESFLOW', 'L?source=' + encodeURIComponent(d.id))}
          disabled={
            !canAccess(user, [
              ['modules', () => 'SALESFLOW'],
              ['operations', () => 'read']
            ])
          }
        >
          {c === 'AR' ? '查看收入与应收' : '办理退货结算'}
        </Button>
      )}
      {c === 'RM' &&
        d.status === '已批准' &&
        ['储罐', '器具'].includes(d.fields['资源类型']) &&
        !d.calibrationReview && (
          <Button
            type="primary"
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker]
              ])
            }
            onClick={() => ask('reviewCalibration', '复核检定证书与标定版本')}
          >
            计量复核
          </Button>
        )}
      {c === 'EQ' && d.status === '待质量复核' && (
        <>
          <Button
            type="primary"
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.cleaningAttempts?.at(-1)?.user]
              ])
            }
            onClick={() => ask('verifyEquipment', '质量复核放行设备')}
          >
            质量复核通过
          </Button>
          <Button
            danger
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.cleaningAttempts?.at(-1)?.user]
              ])
            }
            onClick={() => ask('returnEquipment', '退回清洗记录')}
          >
            退回补正
          </Button>
        </>
      )}
      {c === 'SHIP' && d.status === '已批准' && d.shipmentWeighingReview?.status === '待复核' && (
        <>
          <Button
            type="primary"
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.shipmentWeighingReview.submittedBy]
              ])
            }
            onClick={() => ask('reviewShipmentWeighing', '确认装车计量')}
          >
            确认装车计量
          </Button>
          <Button
            danger
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.shipmentWeighingReview.submittedBy]
              ])
            }
            onClick={() => ask('rejectShipmentWeighing', '退回装车计量记录')}
          >
            退回装车计量
          </Button>
        </>
      )}
      {c === 'EXEC' && d.status === '已批准' && d.weighingReview?.status === '待复核' && (
        <>
          <Button
            type="primary"
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.weighingReview.submittedBy]
              ])
            }
            onClick={() => ask('reviewWeighing', '确认称量记录')}
          >
            确认称量
          </Button>
          <Button
            danger
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.weighingReview.submittedBy]
              ])
            }
            onClick={() => ask('rejectWeighing', '退回称量记录')}
          >
            退回称量
          </Button>
        </>
      )}
      {c === 'EXEC' && d.status === '已批准' && d.processReview?.status === '待复核' && (
        <>
          <Button
            type="primary"
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.processReview.submittedBy]
              ])
            }
            onClick={() => ask('reviewProcess', '确认过程记录与转序')}
          >
            确认过程记录
          </Button>
          <Button
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.processReview.submittedBy]
              ])
            }
            onClick={() => ask('reviewProcessDeviation', '登记偏差并隔离转序')}
          >
            登记过程偏差
          </Button>
          <Button
            danger
            disabled={
              !canAccess(user, [
                ['roles', () => ['审核员']],
                ['operations', () => 'approve'],
                ['differentFrom', () => d.maker],
                ['differentFrom', () => d.processReview.submittedBy]
              ])
            }
            onClick={() => ask('rejectProcess', '退回过程记录')}
          >
            退回过程记录
          </Button>
        </>
      )}
      {c === 'ISS' && d.status === '待领料签收' && (
        <Button
          type="primary"
          disabled={
            !canAccess(user, [
              ['roles', () => ['经办员']],
              ['sameAs', () => d.maker],
              ['operations', () => 'save']
            ])
          }
          onClick={() => ask('confirmIssueReceipt', '确认领料签收')}
        >
          确认领料签收
        </Button>
      )}
      {d.paymentInstruction && (
        <Button onClick={() => go('FUNDS', 'L?source=' + encodeURIComponent(d.paymentInstruction))}>
          查询银行指令
        </Button>
      )}
      {c === 'WIP' && <Button onClick={() => go('COSTRUN', 'L?source=' + encodeURIComponent(d.id))}>试算与确认</Button>}
      {c === 'AP' && (
        <Button onClick={() => go('INVMATCH', 'L?source=' + encodeURIComponent(d.id))}>查看发票匹配</Button>
      )}
      {editable(d) && sameActor(d.maker, user.id) && <Button onClick={() => go(c, 'C', d.id)}>编辑</Button>}
      {d.status === '待审核' &&
        canAccess(user, [
          ['operations', () => 'approve'],
          ['roles', () => ['审核员', '记账员']],
          ['differentFrom', () => d.maker]
        ]) &&
        (!d.approvalPlan || sameActor(d.approvalPlan.steps[d.approvalPlan.index], user.id)) && (
          <Button type="primary" onClick={() => go(c, 'A', d.id)}>
            审核
          </Button>
        )}
      {c === 'EXEC' &&
        d.status === '已批准' &&
        canAccess(user, [
          ['operations', () => 'execute'],
          ['roles', () => ['执行员']]
        ]) && <Button onClick={() => go(c, 'E', d.id)}>录入或补正执行记录</Button>}
      {c === 'SHIP' &&
        d.status === '已批准' &&
        canAccess(user, [
          ['operations', () => 'execute'],
          ['roles', () => ['执行员']]
        ]) && <Button onClick={() => go(c, 'E', d.id)}>录入或补正装车计量</Button>}
      {d.status === '已批准' &&
        (c !== 'PO' || d.orderDispatch?.status === '供方已确认') &&
        canAccess(user, [
          ['operations', () => 'execute'],
          ['roles', () => [c === 'VOUCH' ? '记账员' : '执行员']]
        ]) &&
        !(d.approvalPlan?.approvals || []).some(approval => sameActor(approval.user, user.id)) && (
          <>
            {executeBlock() && <Text type="secondary">{executeBlock()}</Text>}
            <Button type="primary" disabled={!!executeBlock()} onClick={() => go(c, 'E', d.id)}>
              {m.action}
            </Button>
          </>
        )}
      <Button onClick={() => go(c, 'X', d.id)}>异常处理</Button>
    </Space>
  );
}
