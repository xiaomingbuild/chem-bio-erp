// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {canAccess, sameActor} from '../ui/access.mjs';
import BudgetControlPanel from '../BudgetControlPanel.jsx';
import {ReceiptMeasurementPanel, CountLossPanel} from '../PurchaseWarehouseReviewPanels.jsx'; // WP-FIX AUD-1-purchase-warehouse-7/-8
import SupplierRenewalPanel from '../SupplierRenewalPanel.jsx';
import {modules, go, Title, retiredFields, money, Text} from '../shell/page-helpers.jsx';
import QualityChainPanel from '../QualityChainPanel.jsx';
import BusinessAcceptancePanel from '../BusinessAcceptancePanel.jsx';
import CostAccountingAcceptancePanel from '../CostAccountingAcceptancePanel.jsx';
import {ApprovalMigrationHistory} from '../ApprovalMigrationPanel.jsx';
import ExportTradePanel from '../ExportTradePanel.jsx';
import {DemandSourcePanel} from '../DemandSummaryPanel.jsx';
import ProductionControlPanel from '../ProductionControlPanel.jsx'; // WP-FIX F7b R1: CST-04 损耗判定, CST-10 直接转固验收, QA-15 工单状态
import {Alert, Descriptions, Button, Tabs, Space} from 'antd';
import PreUnloadPanel from '../PreUnloadPanel.jsx';
import {OutsourcingReturnPanel, SettlementRevisionPanel} from '../PurchaseFollowupPanels.jsx'; // WP-FIX PUR-13/PUR-14
import {InventoryControlPanel} from '../InventoryControlPanels.jsx';
import SettlementQualityPanel from '../SettlementQualityPanel.jsx';
import SourcingReviewPanel from '../SourcingReviewPanel.jsx';
import MasterReviewPanel from '../MasterReviewPanel.jsx';
import {masterReviewDefinition} from '../domain/master-reviews.mjs';
import MasterChecksPanel from '../MasterChecksPanel.jsx';
import {progressStep, progressRole} from '../flow-progress.mjs';
import {progressPost, progressHandlers} from '../progress-handlers.mjs'; // WP-FIX UI-14
import {Status} from '../../../design-system/theme.jsx';
import {users, editable, remaining} from '../erp-store.mjs';
import {sessionStore} from '../ui/browser-storage.mjs';
import OrderChangesPanel from '../OrderChangesPanel.jsx';
import MasterReferencesPanel from '../MasterReferencesPanel.jsx';
import {PlanPreparationPanel, RecoveryReusePanel, OutsourcingBasisPanel} from '../ProductionDetailPanels.jsx';
import {nextDepreciationPeriod} from '../domain/assets.mjs';
import {periodOf} from '../domain/core.mjs';
import {ContractPanel} from '../ContractPanel.jsx';
import {TransferPanel} from '../TransferPanel.jsx';
import SamplePanel from '../SamplePanel.jsx'; // F-SAMPLE-N02..N06

export function renderDetailPage(ctx) {
  const {
    ask,
    attachmentView,
    c,
    closePanel,
    commercialConfigurationPanel,
    compliancePanel,
    containmentPanel,
    d,
    dataTable,
    dispositionClosurePanel,
    download,
    equipmentPreparation,
    financePanel,
    finishOutputBasis,
    finishSourceAllocationPanel,
    history,
    inventoryControl,
    issueReceiptPanel,
    lineTable,
    m,
    materialImpactPanels,
    materialPanel,
    materialReturnSource,
    openSeedRequest,
    partnerTradePanel,
    perform,
    processReviewPanel,
    productionDeviationSourcePanel,
    progress,
    rawState,
    referenceLabel,
    related,
    releaseLocationNotice,
    resourcePanel,
    returnNotice,
    revenueApprovalBasisPanel,
    routePanel,
    setTab,
    shipmentGatePanel,
    shipmentWeighingReviewPanel,
    sourcingOrigin,
    state,
    tab,
    tracePanel,
    transact,
    user,
    weighingReviewPanel
  } = ctx;

  const sourceProject =
    c === 'FA' ? (state.capitalProjects || []).find(project => project.id === d.fields['在建项目']) : null;
  const canViewSourceProject = Boolean(
    sourceProject &&
    canAccess(user, [
      ['modules', () => 'ASSETS'],
      ['operations', () => 'read'],
      ['record', () => [state, sourceProject]]
    ])
  );
  return (
    <>
      {routePanel(true)}
      {materialPanel(true)}
      {compliancePanel(true)}
      {partnerTradePanel(true)}
      {commercialConfigurationPanel(true)}
      {resourcePanel(true)}
      {containmentPanel()}
      {materialImpactPanels()}
      {['PR', 'PO', 'AP', 'FA'].includes(c) && (
        <BudgetControlPanel state={state} document={d} user={user} transact={transact} />
      )}{' '}
      {c === 'RCV' && <ReceiptMeasurementPanel state={state} user={user} document={d} transact={transact} />}
      {c === 'COUNT' && <CountLossPanel state={state} user={user} document={d} transact={transact} />}
      {c === 'SUP' && d.renewalTask && (
        <SupplierRenewalPanel
          state={state}
          document={d}
          user={user}
          modules={modules}
          transact={transact}
          navigate={go}
        />
      )}
      {['QC', 'REL'].includes(c) && (
        <QualityChainPanel
          state={state}
          document={d}
          user={user}
          onAction={perform}
          onOpenConfiguration={source => go('CFG', 'L?source=' + encodeURIComponent(source))}
        />
      )}
      {c === 'REL' && releaseLocationNotice()} {financePanel()}
      {['OUT', 'ENV'].includes(c) && d.status === '已完成' && (
        <BusinessAcceptancePanel state={state} document={d} user={user} transact={transact} />
      )}{' '}
      {['ALLOC', 'JOINT', 'FA', 'CASH'].includes(c) && (
        <CostAccountingAcceptancePanel state={state} document={d} user={user} transact={transact} />
      )}
      <ApprovalMigrationHistory document={d} />
      {finishOutputBasis()}
      {c === 'RET' && returnNotice()}
      {c === 'EXPORT' && ['已批准', '已完成'].includes(d.status) && (
        <ExportTradePanel state={state} user={user} document={d} transact={transact} navigate={go} />
      )}
      {c === 'PLAN' && <DemandSourcePanel document={d} navigate={go} />}
      <ProductionControlPanel key={'pcp-' + d.id} state={state} user={user} document={d} transact={transact} />
      {c === 'SHIP' && (
        <Alert
          className="inline-error"
          showIcon
          type="info"
          title="装车计量与客户签收分开记录"
          description="本页记录磅单、毛皮重、逐行实重和出厂复核依据；独立复核通过后才可销售出库。客户实际签收在交付工作台另行登记，不能用出厂依据代替。"
        />
      )}
      <PreUnloadPanel key={d.id} state={state} document={d} user={user} onDecide={perform} onOpen={go} />
      {c === 'OUT' && (
        <OutsourcingReturnPanel key={'out-' + d.id} state={state} document={d} user={user} onDecide={perform} />
      )}
      {c === 'SET' && (
        <SettlementRevisionPanel
          key={'rev-' + d.id}
          state={state}
          document={d}
          user={user}
          onDecide={perform}
          onOpen={go}
        />
      )}
      {materialReturnSource()}
      {sourcingOrigin()}
      {productionDeviationSourcePanel()}
      {issueReceiptPanel()}
      {weighingReviewPanel()}
      {shipmentWeighingReviewPanel()}
      {shipmentGatePanel()}
      {revenueApprovalBasisPanel()}
      {processReviewPanel()}
      {dispositionClosurePanel()}
      {inventoryControl('detail')}
      <InventoryControlPanel
        page="D"
        state={state}
        user={user}
        document={d}
        transact={transact}
        modules={modules}
        navigate={go}
      />
      {c === 'SET' && <SettlementQualityPanel state={state} document={d} onOpen={go} />}
      {c === 'SRC' && d.snapshot && (
        <SourcingReviewPanel
          key={d.id + ':' + d.snapshot.version}
          document={d}
          user={user}
          onReview={values => perform('reviewSourcing', values)}
        />
      )}
      {['BP', 'PRC', 'SUP'].includes(c) && d.snapshot && (
        <MasterReviewPanel
          key={d.id + ':' + d.snapshot.version}
          document={d}
          user={user}
          onReview={values => perform(masterReviewDefinition(d).type, values)}
        />
      )}
      <MasterChecksPanel state={state} document={d} onOpen={go} />
      <section className="surface">
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'org', label: '组织', children: d.org},
            {key: 'owner', label: '经办人', children: d.owner},
            {key: 'date', label: '业务日期', children: d.date},
            {key: 'approval', label: '审核状态', children: d.approval},
            {key: 'execution', label: '执行状态', children: d.execution},
            {key: 'version', label: '版本', children: d.version},
            ...(progress
              ? [
                  {
                    key: 'flowStep',
                    label: '当前环节',
                    children: <span data-flow-step={progress.step}>{progressStep(progress)}</span>
                  },
                  {key: 'flowRole', label: '办理岗位', children: progressRole(progress)},
                  {key: 'flowPost', label: '具名岗位', children: progressPost(rawState, d, progress)},
                  {key: 'flowHandlers', label: '可办理人员', children: progressHandlers(rawState, d, progress)}
                ]
              : []),
            ...(d.quality ? [{key: 'quality', label: '质量状态', children: <Status value={d.quality} />}] : []),
            ...(d.financial ? [{key: 'financial', label: '财务状态', children: d.financial}] : [])
          ]}
        />
      </section>
      {finishSourceAllocationPanel(true, d.lines)}
      {c === 'PO' && d.status !== '已取消' && (
        <section className="surface">
          <Title level={5}>订单发送与供方确认</Title>
          {d.orderDispatch?.status === '供方差异待处理' && (
            <Alert type="warning" showIcon title="供方差异待处理，暂停新增收货任务" description={d.result} />
          )}
          {d.orderDispatch?.previousReplies?.length > 0 &&
            dataTable(
              d.orderDispatch.previousReplies.map((reply, index) => ({
                key: index,
                result: reply.result,
                date: reply.confirmedDate,
                reason: reply.reason
              })),
              [
                ['result', '历史回复结果'],
                ['date', '历史回复交期'],
                ['reason', '历史回复依据']
              ]
            )}
          {d.orderDispatchHistory?.length > 0 && (
            <>
              <Alert
                type="info"
                showIcon
                title={
                  d.orderDispatch?.status === '供方已确认'
                    ? '当前订单已获供方确认，以下为历史回执'
                    : '订单已变更，供方回执需按变更后内容重新确认'
                }
                description="原回执保留在下方。原收货任务保留来源记录，新增到货计划须先发送并确认当前订单。"
              />
              {dataTable(
                d.orderDispatchHistory.map((entry, index) => ({
                  key: index,
                  change: entry.change,
                  version: entry.dispatch.sentVersion,
                  status: entry.dispatch.status,
                  date: entry.dispatch.confirmation?.confirmedDate || '—',
                  quantities: Object.entries(entry.dispatch.confirmation?.quantities || {})
                    .map(([line, qty]) => line + '：' + qty)
                    .join('；')
                })),
                [
                  ['change', '变更申请'],
                  ['version', '原发送版本'],
                  ['status', '原供方状态'],
                  ['date', '原确认交期'],
                  ['quantities', '原确认数量']
                ]
              )}
            </>
          )}
          {d.orderDispatch ? (
            <Descriptions
              column={{xs: 1, sm: 2, lg: 3}}
              items={[
                {key: 'status', label: '供方状态', children: d.orderDispatch.status},
                {key: 'version', label: '发送批准版本', children: d.orderDispatch.sentVersion},
                {key: 'sent', label: '模拟发送日期', children: d.orderDispatch.sentOn},
                {
                  key: 'sender',
                  label: '办理人',
                  children: users.find(person => person.id === d.orderDispatch.sentBy)?.name || d.orderDispatch.sentBy
                },
                {key: 'channel', label: '发送渠道', children: d.orderDispatch.channel},
                ...(d.orderDispatch.confirmation
                  ? [
                      {key: 'response', label: '确认结果', children: d.orderDispatch.confirmation.result},
                      {key: 'date', label: '确认交期', children: d.orderDispatch.confirmation.confirmedDate},
                      {
                        key: 'qty',
                        label: '确认数量',
                        children: Object.entries(d.orderDispatch.confirmation.quantities || {})
                          .map(([line, qty]) => line + ' ' + qty)
                          .join('；')
                      }
                    ]
                  : [])
              ]}
            />
          ) : (
            <Alert
              type="info"
              showIcon
              title="批准后先发送订单并登记供方确认"
              description="本页面只记录原型模拟渠道回执，不连接外部供应商系统。数量或交期不一致时保留原版本，并按合同余额建立待重审的新版本。"
            />
          )}
          {d.orderDispatch?.revisionId && (
            <Button onClick={() => go('PO', 'D', d.orderDispatch.revisionId)}>
              查看修订订单 {d.orderDispatch.revisionId}
            </Button>
          )}
        </section>
      )}
      {c === 'PO' && d.revisionOf && editable(d) && !sameActor(d.maker, user.id) && (
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title={`修订订单由 ${d.owner} 补充并重新提交`}
          description="请切换至经办用户后编辑、提交并重新审核此版本。"
        />
      )}
      <section className="surface">
        <Tabs
          activeKey={tab}
          onChange={key => {
            setTab(key);
            sessionStore.set('erp-tab-' + location.hash.split('?')[0], key);
          }}
          items={[
            {
              key: 'summary',
              label: '单据明细',
              children: (
                <>
                  <Descriptions
                    className="detail-fields"
                    column={{xs: 1, sm: 2, lg: 3}}
                    items={[
                      ...m.fields,
                      ...m.executionFields,
                      ...(retiredFields[c] || []).filter(k => String(d.fields[k] ?? '').trim()),
                      ...Object.keys(d.fields).filter(k => k.startsWith('扩展：'))
                    ]
                      .filter(k => !d.blindProjection || Object.hasOwn(d.fields, k))
                      .map(k => ({
                        key: k,
                        label: (retiredFields[c] || []).includes(k) ? k + '（历史字段）' : k,
                        children: referenceLabel(String(d.fields[k] ?? '—'))
                      }))}
                  />
                  {c !== 'RECOV' && c !== 'STK' && lineTable(true, d.lines)}
                  {d.calculation &&
                    !(c === 'WIP' && d.productionCostContractVersion) &&
                    (c === 'JOINT' ? (
                      <Descriptions
                        items={[
                          {key: 'source', label: '来源成本版本', children: d.calculation.run},
                          {key: 'rule', label: '分配规则版本', children: d.calculation.rule},
                          {
                            key: 'classification',
                            label: '产出分类策略',
                            children: d.calculation.policy?.classification
                              ? `${d.calculation.policy.classification.id} · V${d.calculation.policy.classification.version}`
                              : '—'
                          },
                          {key: 'total', label: '联合成本 CNY', children: money(d.calculation.total / 100)},
                          {
                            key: 'recovery',
                            label: '副产品回收价值 CNY',
                            children: money(d.calculation.recovered / 100)
                          }
                        ]}
                      />
                    ) : (
                      dataTable(
                        Object.entries(d.calculation).map(([key, value]) => ({key, value})),
                        [
                          ['key', '项目'],
                          ['value', '结果']
                        ]
                      )
                    ))}
                </>
              )
            },
            {key: 'related', label: '关联单据', children: related()},
            {key: 'history', label: '操作记录', children: history()},
            {key: 'files', label: '附件', children: attachmentView(true)}
          ]}
        />
      </section>
      {['PR', 'PO', 'SO', 'SRC'].includes(c) && d.status !== '已取消' && (
        <section className="surface">
          <Title level={5}>来源余额</Title>
          {dataTable(remaining(state, d), [
            ['item', '物料'],
            ['qty', '单据数量'],
            ['remaining', '未转数量'],
            ['closed', '已终止未转量']
          ])}
        </section>
      )}
      {['PO', 'SO', 'PR'].includes(c) && (
        <OrderChangesPanel state={state} user={user} document={d} transact={transact} />
      )}
      {['BP', 'MD'].includes(c) && <MasterReferencesPanel state={state} document={d} navigate={go} />}
      {c === 'RD' && (
        <section className="surface">
          <Title level={5}>项目协议、方案版本与技术转移</Title>
          <Space wrap>
            <Button
              type="primary"
              onClick={() =>
                go('RD', 'Q?project=' + encodeURIComponent(d.id) + '&tab=' + (d.transfer ? 'transfer' : 'versions'))
              }
            >
              {d.transfer ? '查看技术转移评审' : '查看项目方案版本'}
            </Button>
            {d.fields['权属协议'] && (
              <Button onClick={() => go('RD', 'Q?project=' + encodeURIComponent(d.id) + '&tab=agreements')}>
                查看协议档案
              </Button>
            )}
          </Space>
          <Text type="secondary">
            {d.transfer
              ? '技术转移记录：' +
                d.transfer +
                ' · ' +
                (state.researchTransfers || []).find(r => r.id === d.transfer)?.status
              : '批准试验方案后建立技术转移评审记录'}
          </Text>
        </section>
      )}
      {c === 'EQ' && d.source && (
        <section className="surface">
          <Title level={5}>生产计划来源</Title>
          <Descriptions
            items={[
              {key: 'plan', label: '生产计划', children: d.source},
              {key: 'equipment', label: '清洗设备', children: d.sourceSnapshot?.equipment}
            ]}
          />
          <Button onClick={() => go('PLAN', 'D', d.source)}>返回生产计划</Button>
        </section>
      )}
      {c === 'REC' && d.sourceTransfer && (
        <section className="surface">
          <Title level={5}>技术转移来源</Title>
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {key: 'transfer', label: '批准转移记录', children: d.sourceTransfer},
              {key: 'plan', label: '试验方案版本', children: d.sourcePlan},
              {key: 'trial', label: '实际试验记录', children: d.sourceTrial},
              {key: 'version', label: '商业配方版本', children: d.recipeVersion}
            ]}
          />
          <Button onClick={() => go('RD', 'Q?project=' + encodeURIComponent(d.source) + '&tab=transfer')}>
            查看技术转移评审
          </Button>
        </section>
      )}
      {c === 'PLAN' && d.recipeSnapshot && (
        <section className="surface">
          <Title level={5}>工单配方依据</Title>
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {key: 'source', label: '配方来源', children: d.recipeSnapshot.source},
              {key: 'version', label: '配方版本', children: d.recipeSnapshot.version},
              {key: 'transfer', label: '技术转移', children: d.recipeSnapshot.transfer || '期初已核对基线'}
            ]}
          />
          {state.docs[d.recipeSnapshot.source]?.code === 'REC' && (
            <Button onClick={() => go('REC', 'D', d.recipeSnapshot.source)}>查看已发布配方</Button>
          )}
        </section>
      )}
      {c === 'PLAN' && equipmentPreparation()}
      {c === 'PLAN' && <PlanPreparationPanel state={state} user={user} document={d} onDecide={ask} />}
      {c === 'RECOV' && <RecoveryReusePanel state={state} document={d} />}
      {c === 'OUT' && <OutsourcingBasisPanel document={d} />}
      {canViewSourceProject && (
        <section className="surface">
          <Title level={5}>转固来源</Title>
          <Descriptions
            items={[
              {key: 'project', label: '在建项目', children: sourceProject.id},
              {key: 'name', label: '项目名称', children: sourceProject.name}
            ]}
          />
          <Button onClick={() => go('ASSETS', 'L?project=' + encodeURIComponent(sourceProject.id))}>
            查看来源在建项目
          </Button>
        </section>
      )}
      {c === 'FA' &&
        d.status === '已完成' &&
        (() => {
          const due = nextDepreciationPeriod(
              state,
              (state.assetCards || []).filter(card => card.source === d.id).map(card => card.id)
            ),
            current = periodOf(state.accessDate || d.date),
            target = due && due <= current ? due : null;
          return (
            <Button
              disabled={user.role !== '执行员' || !target}
              onClick={() => ask('depreciate', '计提 ' + target + ' 折旧')}
            >
              {target ? '计提 ' + target + ' 折旧' : '本期已计提'}
            </Button>
          );
        })()}
      {['MD', 'BP', 'SUP', 'CUS', 'RM', 'PRC'].includes(c) &&
        d.status === '已完成' &&
        !d.deactivated &&
        canAccess(user, [
          ['roles', () => ['审核员']],
          ['differentFrom', () => d.maker],
          ['operations', () => 'approve']
        ]) && (
          <Button danger onClick={() => ask('deactivate', '停用主数据（历史单据保留，新业务不可再引用）')}>
            停用主数据
          </Button>
        )}
      {d.deactivated && (
        <Alert
          className="inline-error"
          type="warning"
          showIcon
          title={'已于 ' + d.deactivated.on + ' 停用'}
          description={d.deactivated.reason}
        />
      )}
      {c === 'CTR' && state.contracts?.some(r => r.id === d.id) && (
        <ContractPanel
          state={state}
          user={user}
          transact={transact}
          document={d.id}
          navigate={go}
          onExport={rows => download('合同履约-查询结果.json', rows)}
        />
      )}
      {['PO', 'SO'].includes(c) && (
        <section className="surface">
          <Space wrap>
            {d.fields['合同版本'] && (
              <Button onClick={() => go('CTR', 'D', d.fields['合同版本'])}>查看引用合同版本</Button>
            )}
            <Button onClick={() => go('CTR', 'Q')}>合同版本与履约</Button>
          </Space>
        </section>
      )}
      {c === 'MOV' && d.transfer && (
        <TransferPanel
          state={state}
          user={user}
          transact={transact}
          document={d.id}
          navigate={go}
          onExport={rows => download('库存调拨-查询结果.json', rows)}
        />
      )}
      {c === 'TRACE' && tracePanel(d.fields['批次'])}
      {c === 'SAMPLE' && (
        <SamplePanel key={'sample-' + d.id} state={state} user={user} document={d} transact={transact} navigate={go} />
      )}
      {c === 'CLOSE' && closePanel()}
      {c === 'AR' && d.financial === '附条件合同资产' && (
        <Button
          onClick={() => {
            const receivable = state.receivables.find(row => row.source === d.id);
            go('SALESFLOW', 'L?source=' + encodeURIComponent(receivable?.id || d.id));
          }}
        >
          办理条件解除
        </Button>
      )}
    </>
  );
}
