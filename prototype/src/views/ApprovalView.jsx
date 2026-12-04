// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {currentApprover} from '../domain/post-authorization.mjs'; // WP-FIX ORG-02: the reviewer comes from the route, never a fixed account
import {canApproveDocument} from '../ui/document-actors.mjs'; // WP-FIX CLOSE-ui-p2-1 (AUD-1-ui-e2e-6): buttons and status fields share one check
import {masterReviewBlock, masterReviewDefinition} from '../domain/master-reviews.mjs';
import {Result, Button, Descriptions, Input, Space} from 'antd';
import {ClockCircleOutlined} from '@ant-design/icons';
import {go, Title, modules, Text} from '../shell/page-helpers.jsx';
import SettlementQualityPanel from '../SettlementQualityPanel.jsx';
import SourcingReviewPanel from '../SourcingReviewPanel.jsx';
import MasterReviewPanel from '../MasterReviewPanel.jsx';
import MasterChecksPanel from '../MasterChecksPanel.jsx';
import {users} from '../erp-store.mjs';
import {InventoryControlPanel} from '../InventoryControlPanels.jsx';
import {approveLabel} from '../flow-progress.mjs';
import {operationAllowed, moduleAllowed} from '../ui/access.mjs';

export function renderApproval(ctx) {
  const {
    busy,
    c,
    commercialConfigurationPanel,
    compliancePanel,
    containmentPanel,
    d,
    financePanel,
    finishSourceAllocationPanel,
    inventoryControl,
    lineTable,
    materialPanel,
    partnerTradePanel,
    perform,
    progress,
    rawState,
    reason,
    referenceLabel,
    resourcePanel,
    returnNotice,
    routePanel,
    setReason,
    state,
    transact,
    user
  } = ctx;

  const currentReviewer = currentApprover(rawState, d),
    canApprove = canApproveDocument(rawState, d, user); // WP-FIX CLOSE-ui-p2-1: the same check as 可办理人员
  const reviewBlock = masterReviewBlock(d); // F-BP-N04 / F-PRC-N04 / F-SUP-N04: approval waits for the independent review

  if (d.status !== '待审核')
    return (
      <Result
        icon={<ClockCircleOutlined />}
        title="当前单据不在待审核状态"
        subTitle={'当前状态：' + d.status}
        extra={<Button onClick={() => go(c, 'D', d.id)}>查看单据</Button>}
      />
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
      {c === 'RET' && returnNotice()}
      {c === 'SET' && <SettlementQualityPanel state={state} document={d} onOpen={go} />}
      {inventoryControl('review')}{' '}
      {c === 'SRC' && (
        <SourcingReviewPanel
          key={d.id + ':' + d.snapshot?.version}
          document={d}
          user={user}
          onReview={values => perform('reviewSourcing', values)}
        />
      )}
      {['BP', 'PRC', 'SUP'].includes(c) && (
        <MasterReviewPanel
          key={d.id + ':' + d.snapshot?.version}
          document={d}
          user={user}
          onReview={values => perform(masterReviewDefinition(d).type, values)}
        />
      )}
      <MasterChecksPanel state={state} document={d} onOpen={go} />
      <section className="surface">
        <Descriptions
          items={[
            {key: 'step', label: '当前审核人', children: users.find(u => u.id === currentReviewer)?.name},
            {key: 'route', label: '审批配置版本', children: d.approvalPlan?.rule},
            {key: 'who', label: '申请人', children: d.owner},
            {key: 'version', label: '送审版本', children: d.snapshot?.version},
            {key: 'org', label: '组织', children: d.org}
          ]}
        />
      </section>
      <section className="surface">
        <Title level={5}>送审资料</Title>
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={Object.entries(d.snapshot?.fields || {}).map(([key, value]) => ({
            key,
            label: c === 'SET' && key === '检验版本' ? '历史录入检验版本（非放行依据）' : key,
            children: referenceLabel(String(value))
          }))}
        />
        {c !== 'RECOV' && c !== 'STK' && lineTable(true, d.snapshot?.lines || d.lines)}
      </section>
      {finishSourceAllocationPanel(true, d.snapshot?.lines || d.lines)}
      {financePanel()}
      <InventoryControlPanel
        page="A"
        state={state}
        user={user}
        document={d}
        transact={transact}
        modules={modules}
        navigate={go}
      />
      <section className="surface">
        <Title level={5}>审核意见</Title>
        <Input.TextArea aria-label="审核意见" value={reason} onChange={e => setReason(e.target.value)} rows={3} />
      </section>
      <div className="action-bar">
        <Text type="secondary">{canApprove ? reviewBlock || '核对送审资料后处理' : '当前用户没有审核权限'}</Text>
        <Space>
          <Button onClick={() => go(c, 'D', d.id)}>返回详情</Button>
          <Button danger disabled={!canApprove} loading={busy} onClick={() => perform('reject', {reason})}>
            驳回
          </Button>
          <Button
            type="primary"
            data-flow-button="approve"
            disabled={!canApprove || !!reviewBlock}
            title={reviewBlock || undefined}
            loading={busy}
            onClick={() => perform('approve', {reason})}
          >
            {approveLabel(progress)}
          </Button>
        </Space>
      </div>
    </>
  );
}

// Why the exception cannot be cleared here: the same role and grant checks as the recover command.
export function renderRecoverBlock(ctx) {
  const {c, user} = ctx;

  if (user.role !== '执行员') return '须由执行员解除业务异常';
  if (!operationAllowed(user, 'execute')) return '当前授权不允许执行';
  if (!moduleAllowed(user, c)) return '当前岗位没有该功能授权';
  return '';
}
