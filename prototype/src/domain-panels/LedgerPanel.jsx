// WP-04 R3: moved verbatim from DomainPanels.jsx (declarations in their original order).
import {sessionStore, writeJSON} from '../ui/browser-storage.mjs';
import {costObjectStatus, materialPosition} from '../domain/production.mjs';
import VoucherAuxiliaryPanel from '../VoucherAuxiliaryPanel.jsx';
import {canAccess, recordAllowed, requireAccess} from '../ui/access.mjs';
import {periodTransferAction} from '../domain/period-transfers.mjs';
import {useViewState} from '../view-state.jsx';
import React, {useEffect} from 'react';
import {Space, Button, Select, DatePicker, Tabs, Descriptions, Alert, Checkbox} from 'antd';
import {DownloadOutlined, PrinterOutlined} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  ledgerSummary,
  ledgerDetails,
  auxiliarySummary,
  cashFlowRows,
  reportValues,
  reconcileSubledgers,
  financeAction,
  reportTemplate
} from '../domain/ledger.mjs';
import {stockAt} from '../domain/inventory.mjs';
import {Title, Text, money, exportData, Grid} from './shared.jsx';

export function LedgerPanel({state, user, transact, setTask, onSource}) {
  const exportLedger = (name, rows) =>
    transact(s => {
      requireAccess(s, user, 'export', {org: user.scope || s.organization}, 'LEDGER');
      exportData(name, rows);
      return s;
    }, 'export');
  const [period, setPeriod] = useViewState('LEDGER:period', '2026-09'),
    [includeUnposted, setIncludeUnposted] = useViewState('LEDGER:includeUnposted', false),
    [account, setAccount] = useViewState('LEDGER:account', ''),
    [dimension, setDimension] = useViewState('LEDGER:dimension', 'aux'),
    [auxiliary, setAuxiliary] = useViewState('LEDGER:auxiliary', ''),
    [tab, setTab] = useViewState('LEDGER:tab', 'summary');
  const sourceId = new URLSearchParams(location.hash.split('?')[1] || '').get('source'),
    sourceVoucher = state.vouchers.find(v => v.id === sourceId);
  useEffect(() => {
    if (sourceVoucher) {
      setPeriod(sourceVoucher.period);
      setIncludeUnposted(sourceVoucher.status !== '已记账');
      setTab('details');
    }
  }, [sourceId]);
  const scopeNote = user.warehouses?.length
    ? '范围：' + user.warehouses.join('、') + '。当前为仓库筛选视图，完整法人报表须使用完整账簿权限。'
    : '范围：' + (user.scope || state.organization) + '；金额单位：元';
  const options = {period, includeUnposted, account, dimension, auxiliary, org: user.scope || state.organization},
    summary = ledgerSummary(state, options),
    details = ledgerDetails(state, options),
    aux = auxiliarySummary(state, options),
    cash = cashFlowRows(state, options),
    reports = reportValues(state, options),
    reconciliation = reconcileSubledgers(state, options);
  const sourceDetails = sourceVoucher ? details.filter(row => row.voucher === sourceId) : details;
  const commonColumns = [
    ['account', '科目'],
    ['opening', '期初余额', 'money'],
    ['debit', '本期借方', 'money'],
    ['credit', '本期贷方', 'money'],
    ['ending', '期末余额', 'money']
  ];
  const reconciliationDetail = row => {
    const vouchers = state.vouchers
      .filter(
        voucher =>
          voucher.org === options.org &&
          voucher.period <= period &&
          voucher.status !== '已作废' &&
          recordAllowed(state, user, voucher) &&
          voucher.lines.some(line =>
            String(line.account || '')
              .split(' ')[0]
              .startsWith(row.id)
          )
      )
      .map(voucher => ({
        ...voucher,
        debit: voucher.lines
          .filter(line =>
            String(line.account || '')
              .split(' ')[0]
              .startsWith(row.id)
          )
          .reduce((sum, line) => sum + Math.round(Number(line.debit || 0) * 100), 0),
        credit: voucher.lines
          .filter(line =>
            String(line.account || '')
              .split(' ')[0]
              .startsWith(row.id)
          )
          .reduce((sum, line) => sum + Math.round(Number(line.credit || 0) * 100), 0)
      }));
    const stockRows = ['1403', '1405'].includes(row.id)
      ? stockAt(state, period, options.org)
          .filter(batch => {
            const isFinished = batch.account?.startsWith('1405') || ['生物多糖A', '生物多糖B'].includes(batch.item);
            return row.id === '1405' ? isFinished : !isFinished;
          })
          .filter(batch => recordAllowed(state, user, batch))
      : [];
    const orderRows =
      row.id === '5001'
        ? Object.entries(state.workOrders)
            .filter(([id]) => state.docs[id]?.org === options.org)
            .map(([id]) => {
              const position = materialPosition(state, id, period),
                expense = state.costs
                  .filter(cost => cost.order === id && cost.type === '费用分配' && cost.period <= period)
                  .reduce((sum, cost) => sum + Number(cost.amount || 0), 0),
                latest = state.costRuns
                  .filter(run => run.order === id && run.status === '已确认' && run.period <= period)
                  .at(-1);
              const adjustment = (state.valueEvents || [])
                .filter(
                  event =>
                    event.order === id &&
                    event.kind !== 'order' &&
                    event.period <= period &&
                    event.subsequentCostAdjustment &&
                    event.costVersion === latest?.id
                )
                .reduce((sum, event) => sum + Number(event.amount || 0), 0);
              return {
                id,
                issued: position.issued,
                used: position.used,
                material: position.material,
                expense,
                finished: latest?.result.finished || 0,
                ending: position.material + expense - (latest?.result.finished || 0) - adjustment,
                ready: costObjectStatus(state, period).find(status => status.id === id)?.ready || false
              };
            })
        : [];
    const openVoucher = voucher =>
      canAccess(user, [
        ['modules', () => 'VOUCH'],
        ['operations', () => 'read'],
        ['record', () => [state, voucher]]
      ]);
    const openBatch = batch =>
      canAccess(user, [
        ['modules', () => 'STK'],
        ['operations', () => 'read'],
        ['record', () => [state, batch]]
      ]);
    setTask({
      title: row.name + ' · 勾稽明细',
      fields: [],
      okText: '关闭',
      content: () => (
        <>
          <Descriptions
            column={{xs: 1, sm: 3}}
            items={[
              {key: 'period', label: '统一截止期间', children: period},
              {key: 'scope', label: '组织', children: options.org},
              {key: 'unit', label: '金额 / 数量', children: 'CNY / kg'},
              {key: 'subledger', label: '业务子账', children: money(row.subledger) + ' CNY'},
              {key: 'ledger', label: '总账', children: money(row.ledger) + ' CNY'},
              {key: 'difference', label: '差额', children: money(row.difference) + ' CNY'}
            ]}
          />
          {stockRows.length > 0 && (
            <>
              <Title level={5}>收发存批次 · 截至 {period} 期末</Title>
              <Grid
                nested
                rows={stockRows.map(batch => ({...batch, value: batch.cost}))}
                columns={[
                  ['id', '批次'],
                  ['item', '物料'],
                  ['unit', '基本单位'],
                  ['qty', '期末数量', 'number'],
                  ['value', '期末价值', 'money'],
                  ['location', '库位']
                ]}
                actions={batch =>
                  openBatch(batch) ? (
                    <Button type="link" onClick={() => onSource(batch.id)}>
                      查看批次
                    </Button>
                  ) : (
                    <Text type="secondary">当前岗位不可查看</Text>
                  )
                }
              />
            </>
          )}
          {orderRows.length > 0 && (
            <>
              <Title level={5}>生产成本对象 · 截至 {period} 期末</Title>
              <Grid
                nested
                rows={orderRows}
                columns={[
                  ['id', '工单'],
                  ['issued', '累计领料 kg', 'number'],
                  ['used', '累计实投 kg', 'number'],
                  ['material', '材料余额', 'money'],
                  ['expense', '加工费用', 'money'],
                  ['finished', '已确认完工成本', 'money'],
                  ['ending', '期末生产成本', 'money'],
                  ['ready', '成本已完整', 'boolean']
                ]}
                actions={order =>
                  canAccess(user, [
                    ['modules', () => 'COSTRUN'],
                    ['operations', () => 'read']
                  ]) ? (
                    <Button
                      type="link"
                      onClick={() => {
                        writeJSON(sessionStore, 'cb-erp-view-v13:COSTRUN:period', period);
                        location.hash = '/COSTRUN/L?source=' + encodeURIComponent(order.id);
                      }}
                    >
                      查看成本对象
                    </Button>
                  ) : (
                    <Text type="secondary">当前岗位不可查看</Text>
                  )
                }
              />
            </>
          )}
          <Title level={5}>总账凭证来源 · 包含未记账凭证</Title>
          <Grid
            nested
            rows={vouchers}
            columns={[
              ['id', '凭证'],
              ['source', '业务来源'],
              ['period', '期间'],
              ['status', '状态', 'status'],
              ['debit', '借方', 'money'],
              ['credit', '贷方', 'money']
            ]}
            actions={voucher =>
              openVoucher(voucher) ? (
                <Button type="link" onClick={() => onSource(voucher.id)}>
                  打开凭证
                </Button>
              ) : (
                <Text type="secondary">当前岗位不可查看</Text>
              )
            }
          />
          <Title level={5}>三栏明细账</Title>
          <Grid
            nested
            rows={ledgerDetails(state, {...options, includeUnposted: true, account: row.id}).filter(
              detail => detail.voucher
            )}
            columns={[
              ['date', '日期'],
              ['voucher', '凭证'],
              ['source', '来源'],
              ['account', '科目'],
              ['summary', '摘要'],
              ['debit', '借方', 'money'],
              ['credit', '贷方', 'money'],
              ['balance', '余额', 'money']
            ]}
            actions={detail => {
              const voucher = state.vouchers.find(candidate => candidate.id === detail.voucher);
              return voucher && openVoucher(voucher) ? (
                <Button type="link" onClick={() => onSource(voucher.id)}>
                  查看凭证
                </Button>
              ) : (
                <Text type="secondary">当前岗位不可查看</Text>
              );
            }}
          />
        </>
      ),
      apply: s => s
    });
  };
  const detailsColumns = [
    ['date', '日期'],
    ['voucher', '凭证'],
    ['source', '来源', 'source'],
    ['account', '科目'],
    ['aux', '辅助项目'],
    ['summary', '摘要'],
    ['debit', '借方', 'money'],
    ['credit', '贷方', 'money'],
    ['balance', '余额', 'money']
  ];
  const template = reportTemplate(state, options),
    templateColumns = (template.content.columns || ['项目', '金额'])
      .map(
        k => ({'项目编码': ['id', '项目编码'], '项目': ['name', '项目'], '金额': ['amount', '金额 CNY', 'money']})[k]
      )
      .filter(Boolean);
  const exportRows = {
    summary: summary.filter(r => !account || r.id.startsWith(account)),
    details: sourceDetails,
    auxiliary: aux,
    auxDetail: sourceDetails,
    cash,
    reconciliation,
    balance: reports.balanceSheet,
    income: reports.income,
    cashReport: reports.cashFlow,
    snapshots: state.reportSnapshots || []
  }[tab];
  return (
    <>
      <Alert className="inline-error" type="info" showIcon title={scopeNote} />
      {sourceVoucher && <VoucherAuxiliaryPanel document={sourceVoucher} />}
      <div className="filter-bar">
        <DatePicker
          picker="month"
          aria-label="账表期间"
          value={dayjs(period + '-01')}
          onChange={(_, v) => v && setPeriod(v)}
        />
        <Select
          aria-label="会计科目"
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="全部科目"
          value={account || undefined}
          onChange={v => setAccount(v || '')}
          options={summary.map(r => ({value: r.id, label: r.account}))}
        />
        <Select
          aria-label="辅助核算维度"
          value={dimension}
          onChange={v => {
            setDimension(v);
            setAuxiliary('');
          }}
          options={[
            {value: 'aux', label: '客商 / 项目'},
            {value: 'department', label: '部门'},
            {value: 'project', label: '专项项目'}
          ]}
        />
        <Select
          aria-label="辅助核算项目"
          allowClear
          showSearch
          placeholder="全部辅助项目"
          value={auxiliary || undefined}
          onChange={v => setAuxiliary(v || '')}
          options={[...new Set(aux.map(r => r.auxiliary))].map(value => ({value, label: value}))}
        />
        <Checkbox checked={includeUnposted} onChange={e => setIncludeUnposted(e.target.checked)}>
          含未记账凭证
        </Checkbox>
      </div>
      <Space wrap className="inline-error">
        <Button
          icon={<DownloadOutlined />}
          onClick={() =>
            exportLedger(period + '-账表-' + tab, {
              scope: {...options, currency: 'CNY', amountUnit: '分'},
              template,
              rows: exportRows
            })
          }
        >
          导出当前账表
        </Button>
        <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
          打印当前账表
        </Button>
        <Button
          onClick={() =>
            setTask({
              title: '保存报表方案版本',
              fields: [{key: 'name', label: '报表方案名称'}],
              apply: (s, v) => financeAction(s, 'report', {...v, period, includeUnposted, org: options.org}, user)
            })
          }
        >
          保存报表版本
        </Button>
        {/* WP-FIX F8c R1 CST-11 U23 (Q11): entry for cutoff withdrawal and reverse close; the action states why it is blocked (待企业确认) */}
        {canAccess(user, [
          ['modules', () => 'LEDGER'],
          ['operations', () => 'execute']
        ]) && (
          <>
            <Button
              onClick={() =>
                setTask({
                  title: '撤回数量截止 · ' + period,
                  fields: [{key: 'reason', label: '撤回截止原因', type: 'text'}],
                  apply: (s, v) =>
                    financeAction(s, 'withdrawCutoff', {reason: v.reason, period, org: options.org}, user)
                })
              }
            >
              撤回数量截止
            </Button>
            <Button
              onClick={() =>
                setTask({
                  title: '反关账 · ' + period,
                  fields: [{key: 'reason', label: '反关账原因', type: 'text'}],
                  apply: (s, v) => financeAction(s, 'reopen', {reason: v.reason, period, org: options.org}, user)
                })
              }
            >
              反关账
            </Button>
          </>
        )}
      </Space>
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'summary',
            label: '科目余额与发生额',
            children: <Grid rows={summary.filter(r => !account || r.id.startsWith(account))} columns={commonColumns} />
          },
          {
            key: 'details',
            label: '三栏明细账',
            children: <Grid rows={sourceDetails} columns={detailsColumns} onSource={onSource} />
          },
          {
            key: 'auxiliary',
            label: '辅助余额表',
            children: <Grid rows={aux} columns={[['auxiliary', '辅助项目'], ...commonColumns]} />
          },
          {
            key: 'auxDetail',
            label: '辅助明细账',
            children: <Grid rows={sourceDetails} columns={detailsColumns} onSource={onSource} />
          },
          {
            key: 'cash',
            label: '现金流明细',
            children: (
              <Grid
                rows={cash}
                columns={[
                  ['category', '现金流项目'],
                  ['cashFlowActivity', '活动分类'],
                  ['cashFlowRule', '映射版本', 'source'],
                  ['cashFlowVersion', '版本号'],
                  ['date', '日期'],
                  ['voucher', '凭证'],
                  ['source', '业务来源', 'source'],
                  ['inflow', '流入', 'money'],
                  ['outflow', '流出', 'money'],
                  ['net', '净额', 'money']
                ]}
                onSource={onSource}
              />
            )
          },
          {
            key: 'reconciliation',
            label: '子账与总账核对',
            children: (
              <Grid
                rows={reconciliation}
                columns={[
                  ['name', '对账项目'],
                  ['subledger', '业务子账', 'money'],
                  ['ledger', '总账', 'money'],
                  ['difference', '差额', 'money'],
                  ['pending', '关联未记账凭证']
                ]}
                actions={row => (
                  <Button type="link" onClick={() => reconciliationDetail(row)}>
                    查看勾稽明细
                  </Button>
                )}
              />
            )
          },
          ...[
            ['balance', '资产负债表', reports.balanceSheet],
            ['income', '利润表', reports.income],
            ['cashReport', '现金流量表', reports.cashFlow]
          ].map(([key, label, rows]) => ({
            key,
            label,
            children: (
              <>
                <Title level={5}>
                  {template.content.title} · {label}
                </Title>
                <Text type="secondary">
                  {period} · CNY · 金额单位：元 · 模板版本 {template.version}
                </Text>
                {template.error ? (
                  <Alert type="error" showIcon title={template.error} />
                ) : (
                  <Grid rows={rows} columns={templateColumns} />
                )}
                <Text type="secondary">{template.content.footer}</Text>
              </>
            )
          })),
          {
            key: 'transfers',
            label: '自定义期末转账',
            children: (
              <>
                <Alert
                  className="inline-error"
                  showIcon
                  type="info"
                  title="定义在管理配置中维护、模拟及独立批准；财务经办员试算，另一财务执行员确认后生成待审核凭证。"
                />
                <Grid
                  rows={state.configuration.filter(r => r.type === 'periodTransfer' && r.status === '有效')}
                  columns={[
                    ['name', '定义名称'],
                    ['version', '规则版本'],
                    ['effective', '生效日期']
                  ]}
                  actions={r =>
                    canAccess(user, [
                      ['roles', () => ['经办员']],
                      ['operations', () => 'execute']
                    ]) ? (
                      <Button
                        type="link"
                        onClick={() =>
                          transact(
                            s => periodTransferAction(s, 'trial', {rule: r.id, period, org: options.org}, user),
                            'trial'
                          )
                        }
                      >
                        试算转账
                      </Button>
                    ) : (
                      <Text type="secondary">由财务经办员试算</Text>
                    )
                  }
                />
                <Grid
                  rows={(state.periodTransferRuns || []).filter(r => r.period === period)}
                  columns={[
                    ['id', '计算版本'],
                    ['name', '转账定义'],
                    ['rule', '定义版本'],
                    ['total', '转账金额', 'money'],
                    ['status', '状态', 'status'],
                    ['voucher', '凭证']
                  ]}
                  actions={r => (
                    <>
                      <Button
                        type="link"
                        onClick={() =>
                          setTask({
                            title: r.name + ' · 取数明细',
                            fields: [],
                            okText: '关闭',
                            content: () => (
                              <Grid
                                rows={r.rows}
                                columns={[
                                  ['account', '来源科目'],
                                  ['basis', '取数金额', 'money'],
                                  ['amount', '转出金额', 'money']
                                ]}
                              />
                            ),
                            apply: s => s
                          })
                        }
                      >
                        核对试算
                      </Button>
                      {r.status === '已试算' &&
                        (canAccess(user, [
                          ['roles', () => ['执行员']],
                          ['differentFrom', () => r.maker],
                          ['operations', () => 'execute']
                        ]) ? (
                          <Button
                            type="link"
                            onClick={() =>
                              transact(
                                s => periodTransferAction(s, 'confirm', {id: r.id, org: options.org}, user),
                                'confirm'
                              )
                            }
                          >
                            生成转账凭证
                          </Button>
                        ) : (
                          <Text type="secondary">等待另一财务执行员确认</Text>
                        ))}
                    </>
                  )}
                />
              </>
            )
          },
          {
            key: 'snapshots',
            label: '已保存报表版本',
            children: (
              <Grid
                rows={state.reportSnapshots || []}
                columns={[
                  ['name', '方案名称'],
                  ['period', '期间'],
                  ['revision', '数据版本'],
                  ['includeUnposted', '含未记账', 'boolean'],
                  ['createdAt', '保存时间']
                ]}
                actions={r => (
                  <>
                    <Button
                      type="link"
                      onClick={() =>
                        setTask({
                          title: r.name + ' · ' + r.period,
                          fields: [],
                          okText: '关闭',
                          content: () => (
                            <>
                              <Title level={5}>{r.template?.content.title || '财务报表历史版本'}</Title>
                              <Text type="secondary">
                                模板版本 {r.template?.version || '历史'} · CNY · 金额单位：元
                              </Text>
                              {Object.entries(r.values).map(([key, rows]) => (
                                <section key={key}>
                                  <Title level={5}>
                                    {{balanceSheet: '资产负债表', income: '利润表', cashFlow: '现金流量表'}[key]}
                                  </Title>
                                  <Grid
                                    rows={rows}
                                    columns={(r.template?.content.columns || ['项目', '金额'])
                                      .map(
                                        k =>
                                          ({
                                            '项目编码': ['id', '项目编码'],
                                            '项目': ['name', '项目'],
                                            '金额': ['amount', '金额 CNY', 'money']
                                          })[k]
                                      )
                                      .filter(Boolean)}
                                  />
                                </section>
                              ))}
                              <Text>{r.template?.content.footer}</Text>
                            </>
                          ),
                          apply: s => s
                        })
                      }
                    >
                      查看固定版本
                    </Button>
                    <Button type="link" onClick={() => exportLedger(r.name, r)}>
                      下载固定版本
                    </Button>
                  </>
                )}
              />
            )
          }
        ]}
      />
    </>
  );
}
