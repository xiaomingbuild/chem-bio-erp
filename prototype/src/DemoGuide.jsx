import {moduleAllowed} from './ui/access.mjs';
import {tokens} from '../../design-system/theme.jsx';
import React, {useState} from 'react';
import {Drawer, Alert, Select, Space, Typography, Collapse, Table, Button} from 'antd';
import {Status} from '../../design-system/theme.jsx';
import {users} from './erp-store.mjs';

import {openWorkbenchTask} from './workbench.mjs';
const {Text} = Typography;

export function demoPaths(state) {
  const sample = state.demoScenarios || {},
    docs = state.docs;
  const document = (source, code) =>
    source && docs[source]
      ? {code: docs[source].code, view: 'D', source, status: docs[source].status}
      : {code, view: 'L', status: '查看现有业务'};
  const panel = (code, tab) => ({code, view: 'L', preferences: tab ? {[code + ':tab']: tab} : {}});
  const step = (name, role, hint, target) => ({id: name, name, role, hint, action: '打开办理入口', ...target});
  const config = state.configuration.find(r => r.type === 'unit' && r.status === '草稿');
  return [
    {
      key: 'configuration',
      label: '管理配置 · 草稿、模拟、审核与生效',
      rows: [
        step(
          '维护与模拟规则',
          '管理员',
          '打开包装换算草稿，核对新旧系数和生效日期；先校验并模拟。',
          config
            ? {...panel('CFG'), source: config.id, preferences: {'CFG:type': 'unit'}, status: config.status}
            : panel('CFG')
        ),
        step(
          '业务批准与发布',
          '审核员 → 管理员',
          '同一配置由审核员批准，管理员发布；新交易命中新版本，原单保留换算依据。',
          panel('CFG')
        ),
        step('权限和审计', '管理员', '按组织、仓库及动作维护授权，查看配置和业务操作日志。', document(null, 'AUTH')),
        step(
          '失败与未知事件',
          '管理员',
          'U8同步页已有正常、失败和未知回执；未知先查询原事件再处理。',
          panel('OPS', 'interfaces')
        )
      ]
    },
    {
      key: 'purchase',
      label: '采购与应付 · 合同、实收、发票与付款',
      rows: [
        step(
          '签署合同与来源订单',
          '经办员 / 审核员',
          '核对签署版本、来源行及未执行余额。补充协议保留旧单价格。',
          document(sample.purchase?.order, 'PO')
        ),
        step(
          '分批实收与质量',
          '执行员',
          '两张实收承接同一订单；分别查看批次、质量和暂估。',
          document(sample.purchase?.receipts?.[0], 'RCV')
        ),
        step(
          '部分发票匹配',
          '执行员',
          '选择未匹配发票与实收来源，录入本次基本量；确认后库存数量不变。',
          panel('INVMATCH', 'invoice')
        ),
        step(
          '付款、查证与核销',
          '经办员 → 审核员 → 执行员',
          '初始付款为结果未知。查证原指令为成功后核对付款事实和应付未清。',
          panel('FUNDS', 'payments')
        ),
        step(
          '凭证与账簿',
          '审核员 → 记账员',
          '按来源检查分录、审核记账，再核对实收暂估及应付子账。',
          panel('LEDGER', 'reconciliation')
        )
      ]
    },
    {
      key: 'manufacturing',
      label: '仓储与成本 · 领退料、实投、完工与计价',
      rows: [
        step(
          '领料和实际投入',
          '执行员',
          '初始工单有领料、实投及线边余料，实投不重复记材料成本。',
          document(sample.manufacturing?.order, 'PLAN')
        ),
        step(
          '线边余料退库',
          '执行员',
          '从对应材料明细退回部分未用量，核对库存与工单成本变化。',
          panel('COSTRUN', 'line')
        ),
        step(
          '完工与质量放行',
          '执行员',
          '从工单承接完工批次，质量合格与正式放行分别办理。',
          document(sample.manufacturing?.output, 'FIN')
        ),
        step(
          '成本试算与确认',
          '执行员',
          '核对材料、加工、在制和线边余料；试算不记账，确认生成价值调整。',
          panel('COSTRUN', 'objects')
        ),
        step(
          '在途与差异',
          '审核员 → 执行员',
          '样例已部分签收，剩余数量含一笔退回申请；批准处理后继续接收。',
          document(sample.transfer, 'MOV')
        )
      ]
    },
    {
      key: 'sales',
      label: '销售与收款 · 出库、签收、开票、退货与核销',
      rows: [
        step(
          '合同订单与保障',
          '经办员 / 审核员',
          '核对销售来源、客户用途和信用或预收保障。',
          document(sample.sales?.order, 'SO')
        ),
        step(
          '部分出库与签收',
          '执行员',
          '初始第二笔发货尚有未签收量，按真实到货量继续签收。',
          document(sample.sales?.partialShipment, 'SHIP')
        ),
        step(
          '收入与开票',
          '经办员 → 审核员 → 执行员',
          '根据有效签收确认收入；选择收入来源开票，实物与发票分别核对。',
          panel('SALESFLOW', 'delivery')
        ),
        step(
          '到账、分配与核销',
          '执行员',
          '同一到账可按剩余余额分配和核销；原已核销金额保持。',
          panel('FUNDS', 'incoming')
        ),
        step(
          '退货与退款',
          '经办员 → 审核员 → 执行员',
          '按发货来源登记退货，实物回待检；财务结算及退款另行办理。',
          panel('SALESFLOW', 'returns')
        )
      ]
    },
    {
      key: 'assets',
      label: '资产与财务 · 卡片、变动、折旧与账表',
      rows: [
        step(
          '在建采购与转固',
          '经办员 → 审核员 → 执行员',
          '样例在建项目已验收，达到可使用状态后从项目建立转固单，原采购不重复形成应付。',
          panel('ASSETS', 'capital')
        ),
        step(
          '资产来源与卡片',
          '经办员 → 审核员 → 执行员',
          '核对采购验收及转固来源，查看原值、累计折旧和净值。',
          document(sample.asset, 'FA')
        ),
        step(
          '部门变动与拆分',
          '经办员 → 审核员 → 执行员',
          '申请时填写日期和依据；独立批准后执行，原卡及历史记录保留。',
          panel('ASSETS', 'cards')
        ),
        step(
          '折旧与部门汇总',
          '执行员',
          '切换期间查看计提状态与费用归属，确认后检查资产凭证。',
          panel('ASSETS', 'depreciation')
        ),
        step(
          '总账、辅助账及报表',
          '审核员 / 记账员',
          '用相同期间及记账口径核对，支持下钻、导出和固定报表版本。',
          panel('LEDGER', 'summary')
        )
      ]
    },
    {
      key: 'close',
      label: '期末处理 · 解决阻断、记账与关账',
      rows: [
        step(
          '检查与来源处理',
          '各责任岗位',
          '月结中心显示真实阻断。先处理银行未知、调拨差异、成本及未记账凭证。',
          panel('CLOSE')
        ),
        step(
          '数量截止',
          '经办员 → 审核员 → 执行员',
          '准备并批准本期结账单，由执行员核对实物后截止数量。',
          panel('CLOSE')
        ),
        step(
          '子账对账与凭证记账',
          '审核员 → 记账员',
          '从阻断项进入相关账表和凭证，逐项处理后回月结中心。',
          panel('LEDGER', 'reconciliation')
        ),
        step(
          '资产折旧与子账结账',
          '执行员',
          '有资产业务的期间，先按期间顺序计提折旧、处理或撤回未执行的变动申请，再关闭资产子账；之后才可损益结转和关闭总账。',
          panel('ASSETS')
        ),
        step(
          '损益结转与关账',
          '执行员 → 审核员 → 记账员 → 执行员',
          '生成结转凭证，审核记账后再次检查；全部条件满足才可关账。',
          panel('CLOSE')
        )
      ]
    }
  ];
}

export default function DemoGuide({open, onClose, state, user, userID, onUserChange, navigate}) {
  const [active, setActive] = useState(['purchase']);
  return (
    <Drawer title="完整业务演练" open={open} onClose={onClose} size={tokens.overlay.document}>
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="共用同一套本地演练数据"
        description="按下列入口办理并切换职责承接。刷新会保留进度；需要重新开始时，由管理员在演示工具中受控重置。所有规则参数为演练配置，外部系统仅作模拟。"
      />
      <Space wrap className="inline-error">
        <Text>演示职责</Text>
        <Select
          aria-label="演练职责"
          value={userID}
          onChange={onUserChange}
          options={users.map(u => ({value: u.id, label: u.name + ' · ' + u.role}))}
        />
      </Space>
      <Collapse
        activeKey={active}
        onChange={setActive}
        items={demoPaths(state).map(path => ({
          key: path.key,
          label: path.label,
          children: (
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={path.rows}
              columns={[
                {title: '办理任务', dataIndex: 'name'},
                {title: '承接职责', dataIndex: 'role'},
                {title: '操作与核对', dataIndex: 'hint', width: tokens.columns.guideAction},
                {
                  title: '来源状态',
                  dataIndex: 'status',
                  render: value => (value && value !== '查看现有业务' ? <Status value={value} /> : '按业务记录查看')
                },
                {
                  title: '入口',
                  render: (_, row) =>
                    moduleAllowed(user, row.code) ? (
                      <Button
                        type="link"
                        onClick={() => {
                          onClose();
                          openWorkbenchTask(row, navigate);
                        }}
                      >
                        打开办理入口
                      </Button>
                    ) : (
                      <Text type="secondary">由有权限的岗位办理</Text>
                    )
                }
              ]}
            />
          )
        }))}
      />
    </Drawer>
  );
}
