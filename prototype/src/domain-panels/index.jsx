// WP-04 R3: moved verbatim from DomainPanels.jsx (declarations in their original order).
import {sessionStore, writeJSON} from '../ui/browser-storage.mjs';
import {canAccess} from '../ui/access.mjs';
import ImportPanel from '../ImportPanel.jsx';
import StockPanel from '../StockPanel.jsx';
import RuntimePanel from '../RuntimePanel.jsx';
import SalesPanel from '../SalesPanel.jsx';
import DeliveryPanel from '../DeliveryPanel.jsx';
import React, {useState} from 'react';
import {Typography, Space, Button, Drawer, Descriptions, Alert} from 'antd';
import {tokens} from '../../../design-system/theme.jsx';
import MaterialReturnPanel from '../MaterialReturnPanel.jsx';
import modules from '../modules.json';
import {
  extraPages,
  documentOwners,
  moduleDisplayName,
  configSections,
  configSectionFor,
  ownerSection,
  workspaceDescriptions
} from '../navigation.mjs';
import {Title, ReferenceLabels, referenceLabels, money, Grid, ActionDialog} from './shared.jsx';
import {ConfigurationPanel} from './ConfigurationPanel.jsx';
import {PurchasingPanel} from './PurchasingPanel.jsx';
import {TreasuryPanel} from './TreasuryPanel.jsx';
import {AssetPanel} from './AssetPanel.jsx';
import {LedgerPanel} from './LedgerPanel.jsx';

export function DomainWorkspace({code, state, user, transact, navigate, hasHiddenConfigurationImpact}) {
  const [task, setTask] = useState(null),
    [notice, setNotice] = useState(''),
    [opening, setOpening] = useState(null),
    [bank, setBank] = useState(null);
  const onSource = id => {
    const transformation = (state.stockTransformations || []).find(r => r.id === id);
    if (transformation) {
      navigate('STOCKOPS', 'L?source=' + encodeURIComponent(id));
      return;
    }
    const payment = (state.paymentInstructions || []).find(r => r.id === id);
    if (payment) {
      navigate('FUNDS', 'L?source=' + encodeURIComponent(id));
      return;
    }
    const costRun = (state.costRuns || []).find(r => r.id === id);
    if (costRun) {
      navigate('COSTRUN', 'L?source=' + encodeURIComponent(id));
      return;
    }
    const monthly = (state.monthlyValuations || []).find(r => r.id === id);
    if (monthly) {
      navigate('COSTRUN', 'L?source=' + encodeURIComponent(id));
      return;
    }
    const report = (state.reportSnapshots || []).find(r => r.id === id);
    if (report) {
      writeJSON(sessionStore, 'cb-erp-view-v13:LEDGER:tab', 'snapshots');
      navigate('LEDGER');
      return;
    }
    const cash = state.cashEvents.find(r => r.id === id);
    if (cash) {
      setBank(cash);
      return;
    }
    const configuration = state.configuration.find(r => r.id === id);
    if (configuration) {
      writeJSON(sessionStore, 'cb-erp-view-v13:CFG:type', configuration.type);
      navigate('CFG', 'L?source=' + encodeURIComponent(id));
      return;
    }
    const other = (state.otherStock || []).find(r => r.id === id);
    if (other) {
      writeJSON(sessionStore, 'cb-erp-view-v13:STOCKOPS:tab', 'other');
      navigate('STOCKOPS');
      return;
    }
    const project = (state.capitalProjects || []).find(r => r.id === id);
    if (project) {
      navigate('ASSETS', 'L?project=' + encodeURIComponent(id));
      return;
    }
    const transfer = [...(state.transferReceipts || []), ...(state.transferDifferences || [])].find(r => r.id === id);
    if (transfer) {
      navigate('MOV', 'D', transfer.source);
      return;
    }
    const batch = state.batches.find(r => r.id === id);
    if (batch) {
      if (
        canAccess(user, [
          ['modules', () => 'STK'],
          ['operations', () => 'read'],
          ['record', () => [state, batch]]
        ])
      )
        navigate('STK', 'Q?batch=' + encodeURIComponent(id));
      else if (
        canAccess(user, [
          ['modules', () => 'TRACE'],
          ['operations', () => 'read'],
          ['record', () => [state, batch]]
        ])
      )
        navigate('TRACE', 'Q?batch=' + encodeURIComponent(id));
      else setNotice('当前岗位不可查看该库存批次。');
      return;
    }
    const d = state.docs[id];
    if (d) navigate(d.code, 'D', id);
    else {
      const receipt = (state.openingReceipts || []).find(r => r.id === id),
        imported = (state.importRows || []).find(r => r.id === id);
      if (receipt) setOpening(receipt);
      else if (imported) navigate('MIG', 'L?source=' + encodeURIComponent(imported.job));
      else {
        const v = state.vouchers.find(v => v.id === id);
        if (v) navigate('VOUCH', 'Q?source=' + encodeURIComponent(v.id));
        else setNotice('该来源为专属业务记录：' + id + '。请在对应明细或历史页签查看。');
      }
    }
  };
  const params = new URLSearchParams(location.hash.split('?')[1] || ''),
    sectionKey =
      params.get('section') || configSectionFor(state.configuration.find(r => r.id === params.get('source'))?.type),
    section = configSections[sectionKey];
  const related = Object.entries(documentOwners)
    .filter(
      ([child, owner]) =>
        owner === code &&
        canAccess(user, [
          ['modules', () => child],
          ['operations', () => 'read']
        ]) &&
        (code !== 'CFG' || !section || ownerSection[child] === sectionKey)
    )
    .map(([child]) => child);
  const props = {state, user, transact, setTask, onSource, navigate, Grid, hasHiddenConfigurationImpact};
  return (
    <ReferenceLabels.Provider value={referenceLabels(state)}>
      <div className="page-heading">
        <Title level={2}>{code === 'CFG' && section ? section.name : extraPages[code].name}</Title>
      </div>
      {notice && (
        <Alert closable onClose={() => setNotice('')} className="inline-error" type="info" showIcon title={notice} />
      )}
      <section className="surface">
        {workspaceDescriptions[code] && (
          <Typography.Paragraph type="secondary">{workspaceDescriptions[code]}</Typography.Paragraph>
        )}
        {related.length > 0 && (
          <Space wrap className="inline-error">
            {related.map(child => (
              <Button key={child} onClick={() => navigate(child)}>
                {moduleDisplayName(child, modules)}
              </Button>
            ))}
          </Space>
        )}
        {
          {
            RETQC: <MaterialReturnPanel {...props} />,
            MIG: <ImportPanel {...props} />,
            OPS: <RuntimePanel {...props} />,
            STOCKOPS: <StockPanel {...props} />,
            DELIVERY: <DeliveryPanel {...props} />,
            SALESFLOW: <SalesPanel {...props} />,
            CFG: <ConfigurationPanel {...props} />,
            INVMATCH: <PurchasingPanel {...props} />,
            FUNDS: <TreasuryPanel {...props} />,
            ASSETS: <AssetPanel {...props} />,
            LEDGER: <LedgerPanel {...props} />
          }[code]
        }
      </section>
      <ActionDialog task={task} onClose={() => setTask(null)} transact={transact} />
      <Drawer title="资金事实与来源" open={!!bank} onClose={() => setBank(null)} size={tokens.overlay.detail}>
        {bank && (
          <>
            <Descriptions
              bordered
              column={{xs: 1, sm: 2}}
              items={[
                {key: 'id', label: '资金事实编号', children: bank.id},
                {key: 'number', label: '银行流水或指令', children: bank.number},
                {key: 'kind', label: '业务', children: bank.kind},
                {key: 'party', label: '客商', children: bank.customer || bank.party},
                {key: 'direction', label: '收付方向', children: bank.direction > 0 ? '收款' : '付款'},
                {key: 'amount', label: '金额 CNY', children: money(bank.amount)},
                {key: 'actual', label: '原银行日期', children: bank.actualDate || bank.date},
                {key: 'date', label: '记账日期', children: bank.date},
                {key: 'org', label: '组织', children: bank.org},
                {
                  key: 'source',
                  label: '业务来源',
                  children: state.docs[bank.source] ? (
                    <Button
                      type="link"
                      onClick={() => {
                        setBank(null);
                        onSource(bank.source);
                      }}
                    >
                      {bank.source}
                    </Button>
                  ) : (
                    bank.source
                  )
                }
              ]}
            />
            {(state.paymentInstructions || [])
              .filter(i => i.id === bank.source)
              .map(i => (
                <section key={i.id}>
                  <Title level={5}>付款指令及查证记录</Title>
                  <Grid
                    nested
                    rows={[i]}
                    columns={[
                      ['number', '指令号'],
                      ['party', '客商'],
                      ['amount', '金额 CNY', 'money'],
                      ['date', '申请日期'],
                      ['status', '银行状态', 'status'],
                      ['clearingStatus', '核销状态', 'status']
                    ]}
                  />
                  <Grid
                    nested
                    rows={(i.history || []).map((h, n) => ({...h, id: String(n)}))}
                    columns={[
                      ['eventId', '回执'],
                      ['sequence', '版本'],
                      ['result', '结果', 'status'],
                      ['date', '银行日期'],
                      ['evidence', '查证依据']
                    ]}
                  />
                </section>
              ))}
            <Button
              onClick={() => {
                writeJSON(sessionStore, 'cb-erp-view-v13:FUNDS:tab', bank.direction > 0 ? 'incoming' : 'payments');
                setBank(null);
                navigate('FUNDS');
              }}
            >
              继续办理资金业务
            </Button>
          </>
        )}
      </Drawer>
      <Drawer title="期初未票来源" open={!!opening} onClose={() => setOpening(null)} size={tokens.overlay.detail}>
        {opening && (
          <>
            <Descriptions
              column={{xs: 1, sm: 2}}
              items={[
                {key: 'key', label: '原系统明细号', children: opening.legacyKey},
                {key: 'supplier', label: '供应商', children: opening.fields.供应商},
                {key: 'date', label: '原业务日期', children: opening.legacyDate},
                {key: 'start', label: '新账簿承接日期', children: opening.date},
                {key: 'basis', label: '数量与去向依据', children: opening.evidence}
              ]}
            />
            <Grid
              nested
              rows={opening.lines}
              columns={[
                ['destinationKind', '期初去向'],
                ['item', '物料'],
                ['qty', '期初未票 kg', 'number'],
                ['receiptValue', '期初暂估', 'money'],
                ['batch', '关联库存'],
                ['openingStockQty', '在库关联 kg', 'number'],
                ['order', '工单', 'source'],
                ['materialLot', '生产材料明细'],
                ['openingWorkQty', '工单关联 kg', 'number'],
                ['expenseQty', '已结转损益 kg', 'number'],
                ['expenseAccount', '损益承接科目']
              ]}
              onSource={onSource}
            />
            <Button
              onClick={() => {
                setOpening(null);
                navigate('MIG', 'L?source=' + encodeURIComponent(opening.importJob));
              }}
            >
              查看原始导入与核对资料
            </Button>
          </>
        )}
      </Drawer>
    </ReferenceLabels.Provider>
  );
}
