// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {editable, executionKeys, remaining, fieldPrecision, pickOptions} from '../../erp-store.mjs';
import {issueHeaderLocation, issueBatchChoices} from '../../domain/page-business-rules.mjs'; // WP-FIX F7c
import {receiptLineLabel, lineLabel} from '../../ui/business-labels.mjs'; // WP-FIX CLOSE-ui-p2-4 (UI-09)
import {Select, InputNumber, Checkbox, Input} from 'antd';
import {money, businessName, isNarrative, BusinessDate, Text} from '../../shell/page-helpers.jsx';
import {packageResourceInput} from '../../InventoryControlPanels.jsx';
import {inspectionResultInput} from '../../domain/quality.mjs';
import {hasProductionRouteContract, previewProductionRoute} from '../../domain/production-route.mjs';
import {auxiliaryRequirements, voucherAccount, auxiliaryField} from '../../domain/voucher-auxiliary.mjs';
import {VoucherAuxiliaryInput} from '../../VoucherAuxiliaryPanel.jsx';
import {residueOpen} from '../../domain/residues.mjs';
import {packageRules} from '../../domain/configuration.mjs';
import {inventoryStatus} from '../../domain/inventory.mjs';
import {warehouseLocations} from '../../domain/warehouse-configuration.mjs';

// F-RCV-N01 / F-RET-N05: the receipt batch is system-generated and the return price comes from the original shipment line.
export function renderLineInput(ctx, l, k, label, type, index, readOnly) {
  const {
    c,
    cache,
    contractChoice,
    contractDate,
    d,
    docs,
    form,
    lines,
    m,
    masterOptions,
    referenceLabel,
    routeValues,
    setDirty,
    setLines,
    state,
    watchedOrder,
    watchedStrain
  } = ctx;

  const locked =
    readOnly ||
    (c === 'RCV' && k === 'batch') ||
    (c === 'RET' && k === 'price') ||
    (!editable(d) && !executionKeys(m).includes(k)) ||
    (c === 'OUT' && k === 'item') ||
    (type === 'packageSpec' &&
      ((['RCV', 'SHIP'].includes(c) && !!d.source) ||
        (['PO', 'SO'].includes(c) && !!(contractChoice || d.fields['合同版本'])))) ||
    (c === 'PO' && k === 'location' && !!(d.source || d.fields['合同版本'])) ||
    (c === 'ISS' && k === 'location'); // WP-FIX UI-15: the issue location is the lot's location
  const set = value => {
    // WP-FIX UI-15: an issue line takes the location of its lot and the header location follows the lines.
    const issueLocation =
      c === 'ISS' && k === 'batch' ? {location: state.batches.find(b => b.id === value)?.location || ''} : {};
    const next = lines.map((x, i) =>
      i === index
        ? {
            ...x,
            [k]: value,
            ...issueLocation,
            ...(['item', 'unit', 'packageSpec'].includes(k)
              ? {
                  unitFactor: undefined,
                  unitRule: undefined,
                  unitVersion: undefined,
                  unitPrecision: undefined,
                  ...(k === 'item' ? {packageSpec: ''} : {})
                }
              : {})
          }
        : x
    );
    if (c === 'ISS' && k === 'batch') {
      form.setFieldsValue({库位: issueHeaderLocation(state, next)});
      setDirty(true);
    }
    setLines(next);
    cache(next);
  };
  // WP-FIX CLOSE-ui-p2-4 (AUD-1-ui-e2e-4, UI-09): a settlement or invoice line names its receipt line by number and material.
  if (k === 'receiptLine' && ['SET', 'AP'].includes(c)) {
    const receiptId = c === 'SET' ? form.getFieldValue('收货单') || d.fields['收货单'] : l.source,
      receipt = state.docs[receiptId];
    if (locked || type === 'readonly')
      return <span>{l[k] ? receiptLineLabel(state, receiptId, l[k], {withReceipt: false}) : '—'}</span>;
    return (
      <Select
        aria-label={`${label} 第${index + 1}行`}
        value={l[k] || undefined}
        allowClear
        className="full-control control-select"
        placeholder={receipt ? '选择实收行' : '先选择实收单'}
        options={(receipt?.lines || []).map(row => ({value: row.id, label: lineLabel(receipt.lines, row.id)}))}
        onChange={value => set(value || '')}
      />
    );
  }
  if (locked || type === 'readonly')
    return (
      <span>
        {type === 'packageSpec'
          ? l.packageSpec || '无袋装约定'
          : type === 'check'
            ? l[k]
              ? '通过'
              : '未通过'
            : type === 'money'
              ? l[k] == null || String(l[k]).trim() === ''
                ? '—'
                : money(l[k])
              : referenceLabel(String(l[k] || '—'))}
      </span>
    );
  if (type === 'packageResource')
    return packageResourceInput({
      state,
      document: d,
      line: l,
      index,
      onSelect: (name, identity) => {
        const next = lines.map((x, i) => (i === index ? {...x, name, identity} : x));
        setLines(next);
        cache(next);
      }
    }); // F-PKG-N01: identity follows the registered container
  const common = {'aria-label': `${label} 第${index + 1}行`, value: l[k], onChange: set};
  // WP-FIX QA-09 R1: a qualitative test is entered from the controlled result list and has no limits.
  const qualitative = c === 'QC' ? inspectionResultInput(l, k) : null;
  if (qualitative?.type === 'qualitative')
    return (
      <Select
        {...common}
        allowClear
        placeholder={'判定要求：' + (l.expected || '—')}
        className="full-control control-select"
        options={qualitative.options.map(value => ({value, label: value}))}
      />
    );
  if (qualitative?.type === 'none') return <span>定性项目</span>;
  if (k === 'phase' && ['REC', 'EXEC'].includes(c) && hasProductionRouteContract(state, d)) {
    let route = d.routeSnapshot?.definition;
    try {
      route = previewProductionRoute(state, {
        ...d,
        date: routeValues?.业务日期 || d.date,
        fields: {...d.fields, ...form.getFieldsValue(true)},
        lines
      }).definition;
    } catch {}
    return (
      <Select
        {...common}
        allowClear
        placeholder="选择批准路线工序"
        options={(route?.steps || []).map(value => ({value, label: value}))}
      />
    );
  }
  if (c === 'VOUCH' && ['account', 'aux', 'department', 'project'].includes(k)) {
    const effectiveDocument = {...d, date: contractDate || d.date};
    let required = [];
    try {
      required = auxiliaryRequirements(voucherAccount(state, l, effectiveDocument.date, d.org).content.auxiliary);
    } catch {}
    if (k === 'account' || required.some(dimension => auxiliaryField(dimension) === k))
      return (
        <VoucherAuxiliaryInput
          state={state}
          document={effectiveDocument}
          line={l}
          field={k}
          index={index}
          onChange={line => {
            const next = lines.map((row, i) => (i === index ? line : row));
            setLines(next);
            cache(next);
          }}
        />
      );
  }
  if (type === 'qualityDisposition') {
    const receipt = state.docs[form.getFieldValue('收货单') || d?.fields['收货单']],
      sourceLine = receipt?.lines.find(row => row.id === (l.receiptLine || l.id));
    const choices = docs.filter(
      row =>
        row.code === 'MRB' &&
        row.status === '已完成' &&
        row.org === d.org &&
        row.fields['处置方式'] === '让步' &&
        row.fields['批次'] === sourceLine?.batch &&
        !!row.purchaseInspectionSource &&
        row.fields['让步安全结论'] === '不涉及禁售安全问题'
    );
    return (
      <Select
        {...common}
        allowClear
        showSearch
        optionFilterProp="label"
        className="full-control control-select"
        placeholder="选择已完成的采购让步处置"
        options={choices.map(row => ({
          value: row.id,
          label: `${row.id} · ${row.fields['限定客户']} · ${row.fields['处置数量']} kg`
        }))}
        onChange={value => {
          const selected = choices.find(row => row.id === value);
          set(value || '');
          if (selected && form.getFieldValue('处置方式') === '让步')
            form.setFieldsValue({'限定客户': selected.fields['限定客户']});
        }}
      />
    );
  }
  if (type === 'sourcingLine') {
    const source = state.docs[form.getFieldValue('请购来源')];
    const available = source ? remaining(state, source).filter(row => row.remaining > 0) : [];
    return (
      <Select
        {...common}
        allowClear
        className="full-control control-select"
        placeholder="选择请购明细"
        options={available.map(row => ({
          value: row.id,
          label: `${row.id} · ${row.item} · ${row.spec || ''} · 余 ${row.remaining} ${row.unit || ''}`
        }))}
        onChange={value => {
          const demand = available.find(row => row.id === value);
          const next = lines.map((row, i) =>
            i === index
              ? {
                  ...row,
                  sourceLine: value || '',
                  sourceDocument: source?.id || '',
                  item: demand?.item || '',
                  unit: demand?.unit || ''
                }
              : row
          );
          setLines(next);
          cache(next);
        }}
      />
    );
  }
  // F-SEED-N05: a line takes from a preservation tube or a stage batch of the same work order; F-ENV-N03: from an open registration.
  if (type === 'seedSource') {
    const strain = watchedStrain ?? d.fields['菌株'],
      order = watchedOrder ?? d.fields['工单'];
    return (
      <Select
        {...common}
        allowClear
        showSearch
        optionFilterProp="label"
        className="full-control control-select"
        placeholder="选择保藏管或本工单父阶段批"
        options={[
          ...(state.seedBank || [])
            .filter(row => row.org === d.org && (!strain || row.strain === strain))
            .map(row => ({
              value: row.id,
              label: `${row.id} · 保藏管 · ${row.strain} · 第${row.generation}代 · 余 ${row.qty} ${row.unit || '支'} · 效期 ${row.expires}`,
              disabled: !(row.qty > 0)
            })),
          ...state.batches
            .filter(b => b.seed && b.seed.workOrder === order && (!strain || b.seed.strain === strain))
            .map(b => ({
              value: b.id,
              label: `${b.id} · ${b.seed.stage} · 第${b.seed.generation}代 · ${b.quality} · ${b.qty} kg`
            }))
        ]}
      />
    );
  }
  if (type === 'residue')
    return (
      <Select
        {...common}
        allowClear
        showSearch
        optionFilterProp="label"
        className="full-control control-select"
        placeholder="选择受控暂存登记"
        options={(state.residues || [])
          .filter(row => row.org === d.org && row.status === '待处理')
          .map(row => ({
            value: row.id,
            label: `${row.id} · ${row.name} · 未清 ${residueOpen(state, row.id, {exclude: d.id})} kg · ${row.identity}`
          }))}
      />
    );
  if (type === 'packageSpec')
    return (
      <Select
        {...common}
        allowClear={l.unit !== '袋'}
        showSearch
        optionFilterProp="label"
        className="full-control control-select"
        placeholder={l.unit === '袋' ? '选择袋装规格' : '无袋装约定'}
        options={packageRules(state, l.item, d.date, d.org).map(rule => ({
          value: rule.content.packageSpec || `${rule.content.factor}kg/袋`,
          label: `${rule.content.packageSpec || `${rule.content.factor}kg/袋`} · ${rule.content.factor} kg/袋 · V${rule.version}`
        }))}
      />
    );
  if (['number', 'money', 'optionalNumber'].includes(type))
    return (
      <InputNumber
        {...common}
        min={0}
        precision={fieldPrecision(label, {type: type === 'money' ? 'money' : 'number'})}
        className="full-control control-number"
      />
    );
  if (type === 'check')
    return (
      <Checkbox aria-label={`${label} 第${index + 1}行`} checked={!!l[k]} onChange={e => set(e.target.checked)}>
        通过
      </Checkbox>
    );
  let opts =
    type === 'workorder'
      ? Object.keys(state.workOrders).map(id2 => ({value: id2, label: id2}))
      : type === 'batch'
        ? state.batches.map(b => ({value: b.id, label: referenceLabel(b.id) + ' ' + b.item}))
        : type === 'receipt'
          ? docs
              .filter(z => z.code === 'RCV' && z.status === '已完成')
              .map(z => ({value: z.id, label: z.id + ' · ' + businessName(z)}))
          : type === 'document'
            ? docs.filter(z => z.status !== '已取消').map(z => ({value: z.id, label: z.id}))
            : (type === 'supplier'
                ? masterOptions('供应商')
                : type === 'customer'
                  ? masterOptions('客户')
                  : type === 'item'
                    ? masterOptions('物料')
                    : pickOptions[type]
              )?.map(v2 => ({value: v2, label: v2}));
  if (c === 'ISS' && type === 'batch')
    opts = issueBatchChoices(
      state,
      {...d, fields: {...d.fields, ...form.getFieldsValue(true)}},
      l,
      form.getFieldValue('业务日期') || d.date
    ); // WP-FIX UI-03: same material, with quality, available quantity and expiry
  if (c === 'TANK' && type === 'batch')
    opts = state.batches
      .filter(b => !b.transit && b.qty > 0 && b.org === d.org)
      .map(b => ({value: b.id, label: b.id + ' · ' + b.item + ' · ' + b.location + ' · 现存 ' + b.qty + ' kg'})); // F-TANK-N02
  if (c === 'MOV' && type === 'batch')
    opts = state.batches.map(b => ({
      value: b.id,
      label:
        b.id +
        ' · ' +
        b.item +
        ' · ' +
        b.location +
        ' · ' +
        (b.transit ? '在途' : '可用 ' + inventoryStatus(state, b, b.customer, d.date).available + ' kg'),
      disabled: !!b.transit
    }));
  if (c === 'MOV' && type === 'location')
    opts = warehouseLocations(state, d.org, form.getFieldValue('业务日期') || d.date).map(value => ({
      value,
      label: value
    }));
  if (['PR', 'PO'].includes(c) && type === 'location')
    opts = warehouseLocations(state, d.org, form.getFieldValue('业务日期') || d.date).map(value => ({
      value,
      label: value
    }));
  if (opts)
    return (
      <Select
        {...common}
        showSearch
        optionFilterProp="label"
        className={type === 'item' ? 'full-control control-item' : 'full-control control-select'}
        options={opts}
      />
    );
  if (isNarrative(label) && !(c === 'SET' && k === 'termsVersion'))
    return (
      <Input.TextArea
        aria-label={`${label} 第${index + 1}行`}
        value={l[k]}
        onChange={e => set(e.target.value)}
        autoSize={{minRows: 2, maxRows: 5}}
      />
    );
  if (type === 'date') return <BusinessDate aria-label={`${label} 第${index + 1}行`} value={l[k]} onChange={set} />;
  return (
    <Input
      aria-label={`${label} 第${index + 1}行`}
      type="text"
      value={l[k]}
      onChange={e => set(e.target.value)}
      className="control-text"
    />
  );
}

export function renderLineFieldView(ctx, content, index, field) {
  const {validationIssues} = ctx;

  const issue = validationIssues.find(
    item => item.scope === 'line' && item.line === index && (!item.field || item.field === field)
  );
  return (
    <div data-line-field={`${index}-${field}`} className={issue ? 'line-field-error' : undefined}>
      {content}
      {issue && (
        <Text type="danger" className="line-field-error-text">
          {issue.message}
        </Text>
      )}
    </div>
  );
}
