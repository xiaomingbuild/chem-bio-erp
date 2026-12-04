import {physicalQuantity} from './configuration.mjs';
import {quantity} from './core.mjs';
export function operationalReport(s, {view, period, keyword = ''}) {
  const matches = r => !keyword || JSON.stringify(r).includes(keyword),
    at = date => String(date || '').slice(0, 7) === period;
  const eventDate = e => {
    if (e.date) return e.date;
    const rows = [...Object.values(s.docs), ...Object.values(s).filter(Array.isArray).flat()];
    let source = e.source,
      seen = new Set();
    while (source && !seen.has(source)) {
      seen.add(source);
      const record = rows.find(r => r?.id === source);
      if (record?.date) return record.date;
      source = record?.source || record?.document;
    }
    return null;
  };
  let rows = [];
  if (['incoming', 'outgoing', 'inSummary', 'outSummary'].includes(view)) {
    const incoming = ['incoming', 'inSummary'].includes(view);
    rows = (s.stockValueChanges || [])
      .filter(e => e.period === period && (incoming ? e.qty > 0 : e.qty < 0))
      .map((e, i) => ({
        ...e,
        date: eventDate(e),
        id: e.id || e.source + ':' + e.batch + ':' + i,
        item: s.batches.find(b => b.id === e.batch)?.item,
        location: s.batches.find(b => b.id === e.batch)?.location,
        quantity: Math.abs(e.qty),
        value: incoming ? e.amount : -e.amount
      }))
      .filter(matches);
    if (view.endsWith('Summary')) {
      const grouped = {};
      for (const r of rows) {
        const x = (grouped[r.item] ||= {id: r.item, item: r.item, quantity: 0, value: 0, sources: []});
        x.quantity = quantity(x.quantity + r.quantity);
        x.value += r.value;
        x.sources.push(r.source);
      }
      rows = Object.values(grouped).map(r => ({...r, sources: [...new Set(r.sources)].join('、')}));
    }
  } else if (view === 'production') {
    rows = Object.values(s.docs)
      .filter(d => d.code === 'FIN' && d.status === '已完成' && at(d.date))
      .flatMap(d =>
        d.lines.map(l => ({
          id: d.id + ':' + l.id,
          source: d.id,
          item: l.item,
          batch: l.batch,
          date: d.date,
          quantity: physicalQuantity(l),
          order: d.fields['工单']
        }))
      )
      .filter(matches);
  } else {
    const shipped = () =>
      Object.values(s.docs)
        .filter(d => d.code === 'SHIP' && d.status === '已完成' && at(d.date))
        .flatMap(d =>
          d.lines.map(l => ({
            id: d.id + ':' + l.id,
            source: d.id,
            item: l.item,
            batch: l.batch,
            date: d.date,
            customer: d.fields['客户'],
            quantity: physicalQuantity(l)
          }))
        );
    const returns = () =>
      (s.salesReturnLines || [])
        .filter(r => at(s.docs[r.source]?.date))
        .map((r, i) => ({
          ...r,
          id: r.id || r.source + ':' + i,
          source: r.source,
          item: s.docs[r.shipment]?.lines.find(l => l.id === r.sourceLine)?.item,
          customer: s.docs[r.shipment]?.fields['客户'],
          date: s.docs[r.source]?.date,
          quantity: quantity(r.qty)
        }));
    if (view === 'sales-shipped') rows = shipped();
    if (view === 'sales-returned') rows = returns();
    if (view === 'sales-net') rows = [...shipped(), ...returns().map(r => ({...r, quantity: -r.quantity}))];
    if (view === 'sales-invoiced')
      rows = [
        ...(s.salesInvoices || [])
          .filter(i => at(i.date))
          .flatMap(i =>
            i.lines.map(l => ({
              id: i.id + ':' + l.id,
              source: l.shipment,
              invoice: i.number,
              item: l.item,
              customer: i.customer,
              date: i.date,
              quantity: l.qty,
              value: l.net
            }))
          ),
        ...(s.salesCredits || [])
          .filter(i => at(i.date))
          .flatMap(i =>
            i.lines.map((l, n) => {
              const inv = s.salesInvoices.find(v => v.id === i.invoice),
                original = inv?.lines.find(v => v.id === l.line);
              return {
                id: i.id + ':' + n,
                source: original?.shipment,
                invoice: inv?.number,
                item: original?.item,
                customer: inv?.customer,
                date: i.date,
                quantity: -l.qty,
                value: -l.net
              };
            })
          )
      ];
    if (view === 'sales-revenue')
      rows = [
        ...(s.receivables || [])
          .filter(r => at(r.date))
          .map(r => ({id: r.id, source: r.source, customer: r.customer, date: r.date, value: r.netAmount ?? r.amount})),
        ...(s.salesAdjustments || [])
          .filter(r => at(r.date))
          .map(r => ({
            id: r.id,
            source: r.id,
            credit: r.credit || s.salesCredits?.find(credit => credit.lines?.some(line => line.id === r.id))?.id,
            return: r.return,
            receivable: r.receivable,
            date: r.date,
            value: -r.net
          }))
      ];
    rows = rows.filter(matches);
  }
  return {
    scope: {
      view,
      period,
      keyword,
      currency: 'CNY',
      amountUnit: '分',
      quantityUnit: 'kg',
      direction: view === 'sales-net' || view === 'sales-invoiced' ? '退回或红冲为负' : '按列示口径'
    },
    rows,
    quantity: quantity(rows.reduce((n, r) => n + (r.quantity || 0), 0)),
    value: rows.reduce((n, r) => n + (r.value || 0), 0)
  };
}
