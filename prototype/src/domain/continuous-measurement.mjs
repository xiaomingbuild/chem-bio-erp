// WP-FIX PUR-18 (v1.0 §9.3; §14.4 U34): a continuous-unit report (CONT) books its period output from the primary
// metering source only. Each other measurement line — a tank difference, a second meter — is kept as a comparison with
// its own computed quantity and its difference to the primary output. Tank transfers already posted in the same period
// and organisation (TANK, executed and reviewed) of the line's tank group are linked to the comparison: their quantity is an in-group movement,
// so the inflow a tank line shows for them is not a boundary input of the unit.
import {quantity} from './core.mjs';

const text = value => String(value ?? '').trim();
const lineOutput = line =>
  quantity(Number(line.end || 0) - Number(line.start || 0) + Number(line.outflow || 0) - Number(line.inflow || 0));
export function postedTankTransfers(s, d) {
  const period = text(d.fields?.['期间']);
  return Object.values(s.docs || {})
    .filter(
      doc =>
        doc.code === 'TANK' &&
        doc.org === d.org &&
        doc.status === '已完成' &&
        String(doc.date || '').slice(0, 7) === period
    )
    .map(doc => ({
      document: doc.id,
      group: text(doc.fields?.['罐组']),
      from: text(doc.fields?.['来源罐']),
      to: text(doc.fields?.['目标罐']),
      qty: quantity(
        Number(doc.tankCheck?.confirmedQty ?? doc.lines?.reduce((n, line) => n + Number(line.qty || 0), 0) ?? 0)
      )
    }));
}
export function continuousComparisons(s, d, primary, output) {
  const transfers = postedTankTransfers(s, d);
  return d.lines
    .filter(line => line !== primary && line.id !== primary.id)
    .map(line => {
      const measured = lineOutput(line),
        tank = /罐/.test(text(line.name));
      // WP-FIX F7a R1 (PUR-18): only a transfer of this line's tank group is an in-group movement. The group is the line's
      // declared group (group / 罐组) or, failing that, a group the line name cites; other transfers are listed, not offset.
      // WP-FIX AUD-1-purchase-warehouse-2 (U34): the page meter line has a 罐组 column (document-model schema.meter), so the
      // group is declared by the user rather than guessed from the line name.
      const ownGroup = transfer => {
        const group = text(line.group ?? line['罐组']);
        return Boolean(transfer.group) && (group ? group === transfer.group : text(line.name).includes(transfer.group));
      };
      const linked = tank ? transfers.filter(ownGroup) : [],
        internal = quantity(linked.reduce((n, row) => n + row.qty, 0));
      return {
        line: line.id,
        source: text(line.name),
        measured,
        primary: text(primary.name) || '主计量源',
        primaryOutput: output,
        difference: quantity(measured - output),
        ...(tank
          ? {
              tankTransfers: linked,
              internalTransferQty: internal,
              boundaryInflow: quantity(Number(line.inflow || 0) - internal),
              unmatchedTankTransfers: transfers.filter(row => !ownGroup(row)),
              groupBasis: linked.length
                ? '只抵减本罐组的同期罐间转移'
                : '罐差行未对应同期罐间转移的罐组（请在计量行“罐组”列填写本罐差所属罐组），转移只列示待计量复核，不抵减边界流入'
            }
          : {}),
        basis: '非主源只作对照，不过账'
      };
    });
}
