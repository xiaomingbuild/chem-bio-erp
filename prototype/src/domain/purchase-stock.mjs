import {activeWarehouseRules} from './warehouse-configuration.mjs';
import {inventoryStatus} from './inventory.mjs';
import {quantity} from './core.mjs';

const sum = (rows, key) => quantity(rows.reduce((total, row) => total + Number(row[key] || 0), 0));

// These are stock facts only. They do not net open purchase orders or infer a
// recommended purchase quantity, because supplier dispatch is not recorded.
export function purchaseStockFacts(state, {item, org, location, date}) {
  if (!item || !org) return null;
  const warehouseLocations = new Set(
    activeWarehouseRules(state, org, date).flatMap(row => row.content.locations || [])
  );
  const stockState = {...state, holds: [...(state.holds || [])], sequences: {...(state.sequences || {})}};
  const rows = (state.batches || [])
    .filter(batch => batch.item === item && batch.org === org)
    .map(source => {
      const batch = {...source, ...(source.ranges ? {ranges: source.ranges.map(range => ({...range}))} : {})};
      const status = inventoryStatus(stockState, batch, undefined, date);
      return {...source, ...status};
    });
  const physical = rows.filter(row => !row.transit);
  const owned = row => !row.owner || row.owner === '本法人' || row.owner === org;
  const ownedPhysical = physical.filter(owned);
  const valid = ownedPhysical.filter(row => warehouseLocations.has(row.location));
  const invalid = ownedPhysical.filter(row => !warehouseLocations.has(row.location));
  return {
    onHandKg: sum(physical, 'qty'),
    availableAtLocationKg: sum(
      valid.filter(row => row.location === location),
      'available'
    ),
    availableOtherLocationsKg: sum(
      valid.filter(row => row.location !== location),
      'available'
    ),
    frozenKg: sum(ownedPhysical, 'frozen'),
    reservedKg: sum(ownedPhysical, 'reserved'),
    unlocatedKg: sum(invalid, 'qty'),
    foreignOwnerKg: sum(
      physical.filter(row => !owned(row)),
      'qty'
    ),
    internalTransitToLocationKg: sum(
      rows.filter(row => row.transit && owned(row) && row.destination === location),
      'qty'
    )
  };
}
