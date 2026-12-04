import {canAccess, moduleAllowed, operationAllowed, recordAllowed, sameActor} from './ui/access.mjs';
import React from 'react';
import {useViewState} from './view-state.jsx';
import {Alert, Button, Descriptions, Space, Typography, Upload} from 'antd';
import {Status} from '../../design-system/theme.jsx';

import {users} from './erp-store.mjs';
import {
  reconciliationAction,
  reconciliationState,
  RECONCILIATION_ACCOUNTS,
  STATEMENT_NOTICE,
  RECONCILIATION_POLICY_NOTE,
  HARD_DIFFERENCE_ROUTES,
  CSV_HEADER
} from './domain/bank-reconciliation.mjs';
const {Title, Text} = Typography;
// F-CASH-N01/N02/N03/N04/N06: the 收付款管理「银行对账」tab — import simulated statements, submit the scope, review the
// exact matches and unmatched items, classify them, publish the report the period close reads.
const money = n => (Number(n || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
// An amount stays on one line in the four-column summary.
const amount = n => <span className="nowrap">{money(n)}</span>;
const rid = prefix => prefix + '-' + crypto.randomUUID();
const reasonField = {key: 'reason', label: '处理依据', type: 'text'};
const person = id => users.find(u => u.id === id)?.name || id || '—';

export default function BankReconciliationPanel({state, user, transact, setTask, Grid, onSource}) {
  const [selected, setSelected] = useViewState('FUNDS:reconciliation', null);
  const canCashier = canAccess(user, [
    ['modules', () => 'FUNDS'],
    ['operations', () => 'execute'],
    ['roles', () => ['经办员', '执行员']]
  ]);
  const canReview = canAccess(user, [
    ['modules', () => 'FUNDS'],
    ['operations', () => 'approve'],
    ['roles', () => ['审核员']]
  ]);
  const statements = (state.bankStatements || []).filter(r => recordAllowed(state, user, r)),
    recs = (state.bankReconciliations || []).filter(r => recordAllowed(state, user, r));
  const rec = recs.find(r => r.id === selected),
    view = rec?.match ? reconciliationState(state, rec) : null;
  const task = (title, action, fields, payload = {}, extra = {}) => {
    const requestId = rid('RECON');
    setTask({
      title,
      fields,
      ...extra,
      apply: (s, v) => reconciliationAction(s, action, {requestId, ...payload, ...v}, user)
    });
  };
  const importStatement = () => {
    const requestId = rid('BSTMT');
    setTask({
      title: '导入模拟银行流水',
      okText: '校验并导入',
      description:
        STATEMENT_NOTICE +
        ' 表头：' +
        CSV_HEADER +
        '。流水号在同一账户内唯一；整批校验，任一行有误或余额不平即全部不导入。',
      values: {period: '2026-09'},
      fields: [
        {
          key: 'account',
          label: '银行账户（演练配置，账户与币种待确认 P-FIN-02）',
          options: RECONCILIATION_ACCOUNTS.map(a => ({value: a.id, label: a.name + ' · ' + a.currency}))
        },
        {
          key: 'currency',
          label: '对账单币种（按原件）',
          options: ['CNY', 'USD', 'EUR'].map(value => ({value, label: value}))
        },
        {key: 'period', label: '对账期间（YYYY-MM）'},
        {key: 'openingBalance', label: '对账单期初余额', type: 'money'},
        {key: 'closingBalance', label: '对账单期末余额', type: 'money'},
        {key: 'fileName', label: '原件文件名'},
        {key: 'content', label: '对账单 CSV 内容（可选择文件或粘贴）', type: 'text'}
      ],
      content: form => (
        <Upload
          accept=".csv,text/csv"
          showUploadList={false}
          beforeUpload={file => {
            const reader = new FileReader();
            reader.onload = () => form.setFieldsValue({content: String(reader.result || ''), fileName: file.name});
            reader.readAsText(file);
            return false;
          }}
        >
          <Button>选择对账单 CSV 文件</Button>
        </Upload>
      ),
      apply: (s, v) => reconciliationAction(s, 'importStatement', {requestId, ...v}, user)
    });
  };
  const showLines = x =>
    setTask({
      title: '对账单流水 · ' + x.id,
      okText: '关闭',
      fields: [],
      content: () => (
        <>
          <Text type="secondary">
            {x.source} 原件 {x.fileName} · 内容指纹 {x.fileDigest}
          </Text>
          <Grid
            nested
            rows={x.lines.map(l => ({...l, directionText: l.direction > 0 ? '收' : '付'}))}
            columns={[
              ['serial', '流水号'],
              ['tradeDate', '交易日期'],
              ['valueDate', '起息日'],
              ['directionText', '方向'],
              ['amount', '金额', 'money'],
              ['counterparty', '对方户名'],
              ['memo', '摘要']
            ]}
          />
        </>
      ),
      apply: s => s
    });
  const submit = x =>
    task(
      '提交资金对账范围',
      'submitReconciliation',
      [
        {
          key: 'statements',
          label: '纳入的对账草稿（账户、主体、期间、币种须一致）',
          multiple: true,
          options: statements
            .filter(r => r.status === '对账草稿' && sameActor(r.maker, user.id))
            .map(r => ({value: r.id, label: r.id + ' · ' + r.accountName + ' · ' + r.period + ' · ' + r.fileName}))
        }
      ],
      {},
      {
        values: {statements: [x.id]},
        description:
          '提交后系统立即按流水号、金额、方向精确匹配 1002 已记账来源，生成余额调节表；匹配不生成资金、凭证或银行事实。'
      }
    );
  const open =
    rec && view
      ? view.items.map(i => ({
          ...i,
          label: i.side === 'bank' ? '银行已记、企业未记' : '企业已记、银行未记',
          key: i.serial || i.number || i.voucher,
          directionText: i.direction > 0 ? '收' : '付',
          type: i.classification?.type || '未确认',
          owner: i.classification?.owner || '',
          clearDate: i.classification?.clearDate || '',
          route: i.classification?.route || '',
          carriedText: i.carried ? '上期延续' : '',
          suspectText: i.suspect?.text || ''
        }))
      : [];
  const classify = item =>
    task(
      '确认未达项与差异 · ' + item.key,
      'classifyItem',
      [
        {
          key: 'type',
          label: '确认结果',
          options: (item.side === 'book' ? ['银行未达', '硬差异'] : ['企业未达', '硬差异']).map(value => ({
            value,
            label: value
          }))
        },
        {key: 'owner', label: '责任人'},
        {key: 'clearDate', label: '预计清理日期（未达项必填）', type: 'date', required: false},
        {
          key: 'route',
          label: '硬差异处理入口（硬差异必填）',
          required: false,
          options: HARD_DIFFERENCE_ROUTES.map(value => ({value, label: value}))
        },
        {...reasonField, label: '说明（硬差异必填）', required: false}
      ],
      {reconciliation: rec.id, version: rec.version, fingerprint: rec.match.fingerprint, item: item.id},
      {
        description:
          '未达项须有责任人和预计清理日期；金额不符、未知收付或重复记账确认为硬差异，经对应入口补记或冲销后由出纳重新匹配，对账本身不改账。'
      }
    );
  const manual = () =>
    task(
      '人工合并匹配',
      'manualMatch',
      [
        {
          key: 'bankItems',
          label: '银行流水',
          multiple: true,
          options: open
            .filter(i => i.side === 'bank')
            .map(i => ({value: i.id, label: i.key + ' ' + i.directionText + ' ' + money(i.amount)}))
        },
        {
          key: 'bookItems',
          label: '账面来源',
          multiple: true,
          options: open
            .filter(i => i.side === 'book')
            .map(i => ({value: i.id, label: (i.number || i.voucher) + ' ' + i.directionText + ' ' + money(i.amount)}))
        },
        {...reasonField, label: '合并匹配原因'}
      ],
      {reconciliation: rec.id, version: rec.version, fingerprint: rec.match.fingerprint},
      {description: '日期窗口、金额容差与一对多合并规则待企业确认；确认前由复核人逐笔人工合并，金额与方向须一致。'}
    );
  const makerBlock =
    rec &&
    (!canCashier
      ? '须由出纳（经办员或执行员）办理'
      : !sameActor(user.id, rec.maker)
        ? '只有提交对账的出纳可以办理'
        : '');
  const reviewBlock =
    rec &&
    (!canReview ? '须由资金复核人（审核员）办理' : sameActor(user.id, rec.maker) ? '提交人不能复核本人提交的对账' : '');
  return (
    <>
      <Alert
        className="inline-error"
        type="info"
        showIcon
        title={STATEMENT_NOTICE}
        description={RECONCILIATION_POLICY_NOTE + ' ' + RECONCILIATION_ACCOUNTS.map(a => a.note).join(' ')}
      />
      <Space wrap className="inline-error">
        {canCashier ? (
          <Button type="primary" onClick={importStatement}>
            导入模拟银行流水
          </Button>
        ) : (
          <Text type="secondary">导入与提交对账由出纳（经办员或执行员）办理</Text>
        )}
      </Space>
      <Title level={5}>对账单</Title>
      <Grid
        rows={statements.map(x => ({...x, lineCount: x.lines.length}))}
        columns={[
          ['id', '对账单'],
          ['accountName', '银行账户'],
          ['currency', '币种'],
          ['period', '期间'],
          ['fileName', '原件'],
          ['lineCount', '流水笔数', 'number'],
          ['openingBalance', '期初余额', 'money'],
          ['closingBalance', '期末余额', 'money'],
          ['status', '状态', 'status'],
          ['reconciliation', '对账']
        ]}
        actions={x => (
          <>
            <Button type="link" onClick={() => showLines(x)}>
              查看流水
            </Button>
            {x.status === '对账草稿' &&
              (canCashier && sameActor(x.maker, user.id) ? (
                <>
                  <Button type="link" onClick={() => submit(x)}>
                    提交对账范围
                  </Button>
                  <Button
                    type="link"
                    onClick={() =>
                      task(
                        '撤销对账草稿 · ' + x.id,
                        'cancelStatement',
                        [reasonField],
                        {statement: x.id},
                        {description: '保留原件与导入记录；撤销后可重新导入修正后的文件。'}
                      )
                    }
                  >
                    撤销
                  </Button>
                </>
              ) : (
                <Text type="secondary">由导入人提交或撤销</Text>
              ))}
          </>
        )}
      />
      <Title level={5}>资金对账</Title>
      <Grid
        rows={recs.map(r => {
          const v = r.match ? reconciliationState(state, r) : null;
          return {
            ...r,
            matched: (r.match?.matched.length || 0) + (r.manualMatches || []).length,
            openCount: v?.items.length || 0,
            difference: r.match?.table.difference || 0,
            staleText: v?.stale ? '账面已变化' : ''
          };
        })}
        columns={[
          ['id', '对账'],
          ['accountName', '银行账户'],
          ['period', '期间'],
          ['status', '状态', 'status'],
          ['matched', '已匹配', 'number'],
          ['openCount', '未达及差异', 'number'],
          ['difference', '调节后差额', 'money'],
          ['staleText', '匹配后变化'],
          ['report', '对账报告']
        ]}
        actions={r => (
          <Button type="link" onClick={() => setSelected(r.id)}>
            {r.id === selected ? '正在查看' : '查看与办理'}
          </Button>
        )}
      />
      {rec && view && (
        <section className="surface">
          <Title level={5}>
            {rec.id} · {rec.accountName} · {rec.period} <Status value={rec.status} />
          </Title>
          {view.stale && (
            <Alert
              className="inline-error"
              type="warning"
              showIcon
              title="匹配后 1002 账面或对账单已变化"
              description={
                rec.status === '已发布'
                  ? '对账报告已过期：关账检查会阻断，须由出纳重新匹配，复核后重新发布；旧版报告保留。'
                  : '须由出纳重新匹配后再复核。'
              }
            />
          )}
          <Descriptions
            size="small"
            column={{xs: 1, sm: 2, lg: 4}}
            items={[
              {key: 'a', label: '账户 / 币种', children: rec.accountName + ' / ' + rec.currency},
              {key: 's', label: '对账单', children: rec.statements.join('、')},
              {key: 'o', label: '银行期初', children: amount(rec.bankOpening)},
              {key: 'c', label: '银行期末', children: amount(rec.match.table.bankClosing)},
              {key: 'b', label: '1002 账面期末（已记账）', children: amount(rec.match.table.bookClosing)},
              {key: 'ab', label: '调节后银行余额', children: amount(rec.match.table.adjustedBank)},
              {key: 'ak', label: '调节后账面余额', children: amount(rec.match.table.adjustedBook)},
              {key: 'd', label: '调节后差额', children: amount(rec.match.table.difference)},
              {key: 'bi', label: '企业已收银行未收', children: amount(rec.match.table.bookOnlyIn)},
              {key: 'bo', label: '企业已付银行未付', children: amount(rec.match.table.bookOnlyOut)},
              {key: 'ki', label: '银行已收企业未收', children: amount(rec.match.table.bankOnlyIn)},
              {key: 'ko', label: '银行已付企业未付', children: amount(rec.match.table.bankOnlyOut)},
              {key: 'm', label: '提交人', children: person(rec.maker)},
              {key: 'r', label: '复核人', children: person(rec.reviewer)},
              {key: 'p', label: '报告版本', children: (rec.reports || []).join('、') || '—'},
              {key: 'u', label: '未记账 1002 凭证（不参与匹配）', children: rec.match.unposted.join('、') || '无'}
            ]}
          />
          <Title level={5}>未达项与差异</Title>
          <Grid
            nested
            rows={open}
            columns={[
              ['label', '方向'],
              ['key', '流水号 / 来源'],
              ['date', '日期'],
              ['directionText', '收付'],
              ['amount', '金额', 'money'],
              ['party', '对方'],
              ['carriedText', '来源'],
              ['type', '确认结果'],
              ['owner', '责任人'],
              ['clearDate', '预计清理日期'],
              ['route', '处理入口'],
              ['suspectText', '提示']
            ]}
            actions={i => (
              <>
                {i.suspect && (
                  <Button type="link" onClick={() => onSource?.(i.suspect.instruction)}>
                    到付款指令查证
                  </Button>
                )}
                {rec.status === '待复核' &&
                  !view.stale &&
                  (reviewBlock ? (
                    <Text type="secondary">{reviewBlock}</Text>
                  ) : (
                    <Button type="link" onClick={() => classify(i)}>
                      {i.classification ? '修改确认' : '确认'}
                    </Button>
                  ))}
              </>
            )}
          />
          <Title level={5}>已匹配</Title>
          <Grid
            nested
            rows={[
              ...rec.match.matched.map(m => ({id: m.bank, serial: m.serial, amount: m.amount, rule: m.rule})),
              ...(rec.manualMatches || []).map((m, i) => ({
                id: 'manual-' + i,
                serial: m.bankItems.join('、') + ' ↔ ' + m.bookItems.join('、'),
                amount: m.amount,
                rule: '人工合并：' + m.reason
              }))
            ]}
            columns={[
              ['serial', '流水号'],
              ['amount', '金额', 'money'],
              ['rule', '匹配依据']
            ]}
          />
          <Space wrap className="inline-error">
            {[...['待复核', '已退回', '对账复核'], ...(view.stale ? ['已发布'] : [])].includes(rec.status) &&
              (makerBlock ? (
                <Text type="secondary">重新匹配：{makerBlock}</Text>
              ) : (
                <Button
                  onClick={() =>
                    task(
                      '重新匹配流水及账面来源 · ' + rec.id,
                      'rematch',
                      [{...reasonField, required: false}],
                      {reconciliation: rec.id, version: rec.version},
                      {
                        description:
                          '按当前对账单与 1002 已记账来源重新匹配；指纹未变的未达项保留原确认，变化的须重新确认。'
                      }
                    )
                  }
                >
                  重新匹配
                </Button>
              ))}
            {(rec.status === '已退回' ||
              (rec.status === '待复核' &&
                !Object.keys(rec.classifications || {}).length &&
                !(rec.manualMatches || []).length)) &&
              !makerBlock && (
                <Button
                  onClick={() =>
                    task('撤回对账 · ' + rec.id, 'withdrawReconciliation', [reasonField], {
                      reconciliation: rec.id,
                      version: rec.version
                    })
                  }
                >
                  撤回对账
                </Button>
              )}
            {rec.status === '待复核' &&
              !view.stale &&
              (reviewBlock ? (
                <Text type="secondary">复核：{reviewBlock}</Text>
              ) : (
                <>
                  <Button onClick={manual}>人工合并匹配</Button>
                  {view.unclassified.length > 0 && (
                    <Text type="secondary">完成复核：尚有 {view.unclassified.length} 项未确认</Text>
                  )}
                  <Button
                    type="primary"
                    disabled={view.unclassified.length > 0}
                    title={view.unclassified.length ? '尚有 ' + view.unclassified.length + ' 项未确认' : undefined}
                    onClick={() =>
                      task('完成对账复核 · ' + rec.id, 'completeReview', [], {
                        reconciliation: rec.id,
                        version: rec.version,
                        fingerprint: rec.match.fingerprint
                      })
                    }
                  >
                    完成复核
                  </Button>
                </>
              ))}
            {['待复核', '对账复核'].includes(rec.status) && !reviewBlock && (
              <Button
                danger
                onClick={() =>
                  task('退回对账 · ' + rec.id, 'returnReconciliation', [reasonField], {
                    reconciliation: rec.id,
                    version: rec.version
                  })
                }
              >
                退回出纳
              </Button>
            )}
            {rec.status === '对账复核' &&
              (reviewBlock ? (
                <Text type="secondary">发布：{reviewBlock}</Text>
              ) : (
                <Button
                  type="primary"
                  disabled={view.stale || view.hard.length > 0 || !!rec.match.table.difference}
                  title={
                    view.hard.length || rec.match.table.difference
                      ? '存在硬差异未清，不能发布'
                      : view.stale
                        ? '账面已变化，须重新匹配'
                        : undefined
                  }
                  onClick={() =>
                    task(
                      '发布对账及现金流报告 · ' + rec.id,
                      'publishReconciliation',
                      [],
                      {reconciliation: rec.id, version: rec.version, fingerprint: rec.match.fingerprint},
                      {
                        description:
                          '报告固定调节表、未达项清单与本期现金流量，标明模拟银行流水；发布后 1002 再有记账，报告即过期并阻断关账。'
                      }
                    )
                  }
                >
                  发布对账报告
                </Button>
              ))}
          </Space>
        </section>
      )}
    </>
  );
}
