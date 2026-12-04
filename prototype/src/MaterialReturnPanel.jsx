import {canAccess, moduleAllowed, operationAllowed, sameActor} from './ui/access.mjs';
import {sessionStore, writeJSON} from './ui/browser-storage.mjs';
import React, {useEffect, useState} from 'react';
import {Alert, Button, Descriptions, Space, Typography} from 'antd';
import {Status, tokens} from '../../design-system/theme.jsx';
import {productionAction} from './domain/production.mjs';

import {createMaterialReturnDisposition, editable} from './erp-store.mjs';
import modules from './modules.json';

const {Text} = Typography;
const requestId = () => `RETURN-REVIEW-${crypto.randomUUID()}`;

export default function MaterialReturnPanel({state, user, transact, setTask, onSource, navigate, Grid}) {
  const selected = new URLSearchParams(location.hash.split('?')[1] || '').get('source');
  const [narrow, setNarrow] = useState(() => window.innerWidth <= tokens.layout.breakpointMobile);
  useEffect(() => {
    const query = window.matchMedia(`(max-width:${tokens.layout.breakpointMobile}px)`),
      update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const canRead = code =>
    canAccess(user, [
      ['modules', () => code],
      ['operations', () => 'read']
    ]);
  const records = (state.materialReturns || [])
    .filter(row => !selected || row.id === selected || row.issue === selected || row.batch === selected)
    .map(row => ({
      ...row,
      countDelta: (row.countAdjustments || []).reduce((total, event) => total + Number(event.delta || 0), 0),
      disposedQty: (row.dispositions || [row.disposition].filter(Boolean)).reduce(
        (total, event) => total + Number(event.qty || 0),
        0
      ),
      currentQty: state.batches.find(batch => batch.id === row.batch)?.qty ?? 0,
      reviewReason: row.review?.reason || '—'
    }));
  const review = (row, decision) =>
    setTask({
      title: `${decision === '放行' ? '复核放行' : '判定不合格'} · ${row.id}`,
      values: {date: [row.date, ...(row.countAdjustments || []).map(event => event.date)].sort().at(-1)},
      fields: [
        {key: 'date', label: '复核日期', type: 'date'},
        {key: 'reason', label: '包装、暴露及质量复核依据', type: 'text'}
      ],
      description: `核对原领料 ${row.issue} / ${row.issueLine}、材料行 ${row.materialLot} 与退料批 ${row.batch}；结论只作用于该退料批。`,
      apply: (s, values) =>
        productionAction(s, 'reviewReturn', {id: row.id, decision, ...values, requestId: requestId()}, user)
    });
  const openBatch = row => {
    writeJSON(sessionStore, 'cb-erp-view-v13:STOCKOPS:keyword', row.batch);
    writeJSON(sessionStore, 'cb-erp-view-v13:STOCKOPS:tab', 'stock');
    navigate('STOCKOPS', 'L');
  };
  const disposition = async row => {
    const existing =
      Object.values(state.docs).find(
        d => d.code === 'MRB' && d.materialReturn === row.id && !['已取消', '已作废', '已完成'].includes(d.status)
      ) || (row.status === '已处置' ? state.docs[row.disposition?.document] : null);
    if (existing) {
      navigate(
        'MRB',
        editable(existing) &&
          canAccess(user, [
            ['sameAs', () => existing.maker],
            ['operations', () => 'save']
          ])
          ? 'C'
          : 'D',
        existing.id
      );
      return;
    }
    let target,
      view = 'C';
    const ok = await transact(s => {
      const result = createMaterialReturnDisposition(s, modules, row.id, user);
      target = result.id;
      view = editable(result.s.docs[target]) && sameActor(result.s.docs[target].maker, user.id) ? 'C' : 'D';
      return result.s;
    }, 'create');
    if (ok) navigate('MRB', view, target);
  };
  const activeDisposition = row =>
    Object.values(state.docs).find(
      d => d.code === 'MRB' && d.materialReturn === row.id && !['已取消', '已作废', '已完成'].includes(d.status)
    );
  const rowActions = row => (
    <>
      {row.status === '待质量复核' &&
      canAccess(user, [
        ['roles', () => ['审核员']],
        ['differentFrom', () => row.maker],
        ['operations', () => 'approve'],
        ['modules', () => 'QC']
      ]) ? (
        <>
          <Button type="link" onClick={() => review(row, '放行')}>
            复核放行
          </Button>
          <Button type="link" danger onClick={() => review(row, '不合格')}>
            判定不合格
          </Button>
        </>
      ) : row.status === '待质量复核' ? (
        <Text type="secondary">等待独立质量复核</Text>
      ) : null}
      {canRead('MRB') && activeDisposition(row) && (
        <Button type="link" onClick={() => navigate('MRB', 'D', activeDisposition(row).id)}>
          查看办理中处置单
        </Button>
      )}
      {canRead('MRB') &&
        (row.dispositions || [row.disposition].filter(Boolean)).map(event => (
          <Button type="link" key={event.document} onClick={() => navigate('MRB', 'D', event.document)}>
            查看处置 {event.document}（{event.qty} kg）
          </Button>
        ))}
      {row.status === '不合格待处置' &&
        !activeDisposition(row) &&
        canRead('MRB') &&
        canAccess(user, [
          ['roles', () => ['经办员']],
          ['operations', () => 'create'],
          ['operations', () => 'save']
        ]) && (
          <Button type="link" onClick={() => disposition(row)}>
            {row.dispositions?.length ? '继续处置剩余量' : '发起不合格品处置'}
          </Button>
        )}
      {canRead('STOCKOPS') && (
        <Button type="link" onClick={() => openBatch(row)}>
          查看批次库存
        </Button>
      )}
      {(row.countAdjustments || []).map((event, index) =>
        canRead('COUNT') ? (
          <Button
            type="link"
            key={event.document + ':' + event.line}
            onClick={() => navigate('COUNT', 'D', event.document)}
          >
            {narrow
              ? row.countClosure?.document === event.document
                ? '查看结案盘点'
                : `查看盘点 ${index + 1}`
              : `${row.countClosure?.document === event.document ? '查看结案盘点' : '查看盘点'} ${event.document}（${event.delta > 0 ? '+' : ''}${event.delta} kg）`}
          </Button>
        ) : (
          <Text key={event.document + ':' + event.line} type="secondary">
            盘点 {event.document}（{event.delta > 0 ? '+' : ''}
            {event.delta} kg）
          </Text>
        )
      )}
    </>
  );
  return (
    <>
      <Alert
        className="inline-error"
        type="info"
        showIcon
        title="线边退料质量状态"
        description="退料另成批次。待复核时隔离，复核通过后仅放行该退料批；不合格退料可以分次处置，剩余量继续隔离。具体结果以各行状态为准。"
      />
      {selected && (
        <Button className="inline-error" onClick={() => navigate('RETQC', 'L')}>
          查看全部退料
        </Button>
      )}
      {narrow ? (
        <div className="section-stack">
          {records.map(row => (
            <section className="surface" key={row.id}>
              <Space wrap>
                <Text strong>{row.id}</Text>
                <Status value={row.status} />
              </Space>
              <Descriptions
                column={1}
                items={[
                  {key: 'item', label: '物料与退回量', children: `${row.item} · ${row.qty} kg`},
                  {
                    key: 'count',
                    label: '盘点增减 / 已处置 / 当前批次',
                    children: `${row.countDelta >= 0 ? '+' : ''}${row.countDelta} kg / ${row.disposedQty} kg / ${row.currentQty} kg`
                  },
                  {key: 'batch', label: '隔离批次', children: row.batch},
                  {
                    key: 'issue',
                    label: '原领料单 / 行',
                    children: canRead('ISS') ? (
                      <Button type="link" onClick={() => onSource?.(row.issue)}>
                        {row.issue} / {row.issueLine}
                      </Button>
                    ) : (
                      `${row.issue} / ${row.issueLine}`
                    )
                  },
                  {key: 'lot', label: '原材料行 / 批次', children: `${row.materialLot} / ${row.originBatch}`},
                  {key: 'date', label: '退料日期', children: row.date},
                  ...(row.countAdjustments?.length
                    ? [
                        {
                          key: 'countSources',
                          label: '逐笔盘点来源',
                          children: row.countAdjustments
                            .map(
                              event =>
                                `${event.document} / ${event.line}：${event.delta > 0 ? '+' : ''}${event.delta} kg（${event.date}）`
                            )
                            .join('；')
                        }
                      ]
                    : []),
                  ...(row.countClosure
                    ? [
                        {
                          key: 'closure',
                          label: '盘亏结案依据',
                          children: `${row.countClosure.document} · ${row.countClosure.date} · 原退料 ${row.countClosure.originalQty} kg · 累计盘点 ${row.countClosure.countDelta} kg`
                        }
                      ]
                    : []),
                  {key: 'reason', label: '复核依据', children: row.reviewReason}
                ]}
              />
              <Space wrap>{rowActions(row)}</Space>
            </section>
          ))}
        </div>
      ) : (
        <Grid
          rows={records}
          columns={[
            ['id', '退料记录'],
            ['status', '质量状态', 'status'],
            ['order', '工单', canRead('PLAN') ? 'source' : undefined],
            ['issue', '原领料单', canRead('ISS') ? 'source' : undefined],
            ['materialLot', '原材料行'],
            ['originBatch', '原批次'],
            ['batch', '隔离批次'],
            ['item', '物料'],
            ['qty', '原退料 kg', 'number'],
            ['countDelta', '盘点增减 kg', 'number'],
            ['disposedQty', '已处置 kg', 'number'],
            ['currentQty', '批次余额 kg', 'number'],
            ['amount', '退回价值', 'money'],
            ['date', '退料日期'],
            ['reviewReason', '复核依据']
          ]}
          onSource={onSource}
          actions={rowActions}
        />
      )}
    </>
  );
}
