// WP-FIX F8a (§7 / §7.1, Q01–Q03, Q08): master-data parameters are configuration records, never code values.
// - unitSystem (计量单位体系, key default): base units per dimension (质量 / 体积), packaging and pricing units, quantity
//   bases (湿基 / 干基 …) and concentration types. A material's base, packaging and pricing units are checked against it.
// - productFamily (产品族): a software classification of canonical product names; names still awaiting the enterprise's
//   canonical identity (Q01) are listed as pendingProducts and cannot become formal material masters.
// A new demo state carries SIM records only; saved states are not upgraded. Without a published unit system a material
// master cannot be submitted (待企业确认 Q08); unit conversions of saved states keep their historical kg contract.
import {enterpriseParameter, enterprisePending} from './enterprise-parameters.mjs';
import {ruleAt, packageRules, configurationFingerprint} from './configuration-rules.mjs';
import {requireThat as check, nextId, copy} from './core.mjs';
import {text, unitSystemKey, legacyInventoryBase, unitSystemParameter} from './configuration-rules.mjs';
export {
  unitSystemKey,
  legacyInventoryBase,
  unitSystemParameter,
  materialBaseUnit,
  requireConversionBase
} from './configuration-rules.mjs';

const list = value => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const unique = values => new Set(values).size === values.length;

export function requireUnitSystem(s, org, on) {
  const found = unitSystemParameter(s, org, on);
  check(
    found,
    '计量单位体系尚未配置，按待企业确认处理（Q08，配置类型 unitSystem，编码 default）：不能确定基本单位、包装单位、计价单位、干湿基与浓度口径，物料档案不能提交'
  );
  check(!found.pending, `计量单位体系待企业确认（Q08，配置 ${found.record?.id || ''}）：物料档案不能提交`);
  return found.rule;
}
export function unitDimension(c, unit) {
  if (list(c?.massUnits).includes(unit)) return '质量';
  if (list(c?.volumeUnits).includes(unit)) return '体积';
  return null;
}
export function systemBaseUnits(c) {
  return [text(c?.massBase), text(c?.volumeBase)].filter(Boolean);
}
export function validateUnitSystem(r) {
  const c = r.content || {};
  check(r.key === unitSystemKey, '计量单位体系编码须为 default');
  const mass = list(c.massUnits),
    volume = list(c.volumeUnits),
    packaging = list(c.packagingUnits),
    pricing = list(c.pricingUnits),
    bases = list(c.quantityBases),
    concentrationBases = list(c.concentrationBases),
    types = list(c.concentrationTypes);
  check(text(c.massBase) && mass.includes(text(c.massBase)), '质量基本单位须在质量单位清单内');
  check(!text(c.volumeBase) || volume.includes(text(c.volumeBase)), '体积基本单位须在体积单位清单内');
  check(!volume.length || text(c.volumeBase), '维护体积单位时须声明体积基本单位');
  for (const [name, values] of [
    ['质量单位', mass],
    ['体积单位', volume],
    ['包装单位', packaging],
    ['计价单位', pricing],
    ['计量基准', bases],
    ['浓度类型', types]
  ])
    check(unique(values), name + '不能重复');
  check(!mass.some(unit => volume.includes(unit)), '同一单位不能同时属于质量和体积');
  check(!packaging.some(unit => mass.includes(unit) || volume.includes(unit)), '包装单位须与质量、体积单位分开');
  check(
    pricing.length && pricing.every(unit => mass.includes(unit) || volume.includes(unit)),
    '计价单位须为已声明的质量或体积单位'
  );
  check(bases.length > 0, '请维护计量基准（如湿基、干基）');
  check(
    concentrationBases.every(base => bases.includes(base)),
    '须填写浓度的计量基准须在计量基准清单内'
  );
  check(!concentrationBases.length || types.length > 0, '有须填写浓度的计量基准时，须维护浓度类型');
  check(text(c.basis), '请填写计量单位体系依据');
  return true;
}
// Checks of a unit conversion record against the unit system (validateConfiguration).
export function validateUnitRuleBase(s, r) {
  const c = r.content,
    found = unitSystemParameter(s, r.org, r.effective),
    system = found?.rule?.content;
  if (!system) {
    check(
      c.base === legacyInventoryBase,
      '计量单位体系未配置（Q08）：库存基本量沿用历史 kg 口径；克、吨或包装请维护至 kg 的换算，不得改写基本单位'
    );
    return;
  }
  const bases = systemBaseUnits(system);
  check(
    bases.includes(c.base),
    `换算目标须为计量单位体系声明的基本单位（${bases.join('、')}）；克、吨或包装请维护至基本单位的换算，不得改写基本单位`
  );
  if (c.item !== '*') {
    const published = [
      ...new Set(
        (s.published || [])
          .filter(p => p.code === 'MD' && p.status === '有效' && p.org === r.org && p.fields?.['产品'] === c.item)
          .map(p => text(p.fields['基本单位']))
      )
    ];
    check(
      !published.length || published.includes(c.base),
      `${c.item} 的基本单位为 ${published.join('、')}，换算规则不能换算到 ${c.base}`
    );
  }
  const from = unitDimension(system, c.unit),
    to = unitDimension(system, c.base);
  if (c.unit !== '袋' && from && to && from !== to) {
    check(c.item !== '*', '跨质量与体积的换算须按物料维护（例如按密度），不能使用通用规则');
    check(text(c.conversionBasis), '跨质量与体积的换算须填写换算依据（如密度及其来源）');
  }
  return true;
}
export function isSystemBaseUnit(s, org, on, unit) {
  const system = unitSystemParameter(s, org, on)?.rule?.content;
  return system ? systemBaseUnits(system).includes(unit) : unit === legacyInventoryBase;
}
function conversionTo(s, item, unit, base, on, org) {
  if (unit === base) return true;
  if (unit === '袋') return packageRules(s, item, on, org).some(rule => rule.content.base === base);
  const rule =
    ruleAt(s, 'unit', `${item}:${unit}`, on, org, {product: item}) ||
    ruleAt(s, 'unit', `*:${unit}`, on, org, {product: item});
  return !!rule && rule.content.base === base && Number(rule.content.factor) > 0;
}
const days = (value, label) => {
  if (!text(value)) return null;
  check(/^[1-9]\d*$/.test(text(value)), label + '须为正整数天数');
  return Number(value);
};

// Product families (§1.3): a family groups canonical product names; pendingProducts are names awaiting Q01.
export function validateProductFamily(r) {
  const c = r.content || {},
    products = list(c.products),
    pending = list(c.pendingProducts);
  check(text(r.key) && text(c.name), '产品族须有编码和名称');
  check(unique(products) && unique(pending), '产品族的产品清单不能重复');
  check(!products.some(name => pending.includes(name)), '同一产品名不能既是已确认产品又待企业确认');
  check(text(c.basis), '请填写产品族依据');
  return true;
}
export function productFamilyParameter(s, key, on, org) {
  return enterpriseParameter(s, 'productFamily', key, on, org);
}
export function pendingProductFamily(s, name, org) {
  return (
    (s.configuration || []).find(
      r =>
        r.type === 'productFamily' &&
        r.org === org &&
        ['有效', enterprisePending].includes(r.status) &&
        list(r.content?.pendingProducts).includes(name)
    ) || null
  );
}

export const materialMasterOptionalFields = [
  '规格版本',
  '英文名',
  '品型',
  '产品族',
  '适用标准',
  '商品编码',
  '包装单位',
  '计价单位',
  '计量基准',
  '浓度类型',
  '保质期（天）',
  '复验期（天）',
  '储存条件'
];
// A material master of the strict contract (validateMasterIdentity): units against the published unit system, the product
// family and pending product names, the class's required fields, shelf-life and retest periods.
export function validateMaterialMasterConfiguration(s, d, classification) {
  const f = d.fields || {},
    item = text(f['产品']),
    rule = requireUnitSystem(s, d.org, d.date),
    c = rule.content;
  const pending = pendingProductFamily(s, item, d.org);
  check(
    !pending,
    `产品名「${item}」的规范身份、用途与市场待企业确认（Q01，产品族配置 ${pending?.id || ''}），不能建立正式物料档案`
  );
  const base = text(f['基本单位']),
    bases = systemBaseUnits(c);
  check(
    bases.includes(base),
    `基本单位固定为计量单位体系声明的基本单位（${bases.join('、')}）；${base || '空白'} 不是基本单位，克、吨或包装请在计量与包装中维护换算`
  );
  const others = [
    ...new Set(
      (s.published || [])
        .filter(
          p =>
            p.code === 'MD' &&
            p.org === d.org &&
            p.status === '有效' &&
            p.source !== d.id &&
            p.fields?.['产品'] === item
        )
        .map(p => text(p.fields['基本单位']))
        .filter(Boolean)
    )
  ];
  check(
    !others.length || others.includes(base),
    `${item} 已发布物料的基本单位为 ${others.join('、')}；不得改写历史基本单位，同一产品的各物料身份须使用相同基本单位`
  );
  const classBase = text(classification?.content?.base);
  check(
    !classBase || classBase === base || text(f['分类覆盖依据']),
    '基本单位与存货分类默认基本单位不同，须填写分类覆盖依据'
  );
  const packaging = text(f['包装单位']);
  if (packaging) {
    check(list(c.packagingUnits).includes(packaging), `包装单位 ${packaging} 不在计量单位体系的包装单位清单内`);
    check(
      conversionTo(s, item, packaging, base, d.date, d.org),
      `包装单位 ${packaging} 没有换算到基本单位 ${base} 的有效计量规则`
    );
  }
  const pricing = text(f['计价单位']);
  if (pricing) {
    check(list(c.pricingUnits).includes(pricing), `计价单位 ${pricing} 不在计量单位体系的计价单位清单内`);
    check(
      conversionTo(s, item, pricing, base, d.date, d.org),
      `计价单位 ${pricing} 没有换算到基本单位 ${base} 的有效计量规则`
    );
  }
  const quantityBasis = text(f['计量基准']),
    concentration = text(f['浓度类型']);
  if (quantityBasis)
    check(list(c.quantityBases).includes(quantityBasis), `计量基准 ${quantityBasis} 不在计量单位体系的计量基准清单内`);
  if (list(c.concentrationBases).includes(quantityBasis)) check(concentration, `按${quantityBasis}计量须填写浓度类型`);
  if (concentration)
    check(
      list(c.concentrationTypes).includes(concentration),
      `浓度类型 ${concentration} 不在计量单位体系的浓度类型清单内`
    );
  const family = text(f['产品族']);
  if (family) {
    const found = productFamilyParameter(s, family, d.date, d.org);
    check(found, `产品族「${family}」未发布，请先在产品族配置中发布`);
    check(!found.pending, `产品族「${family}」待企业确认（Q01/Q03，配置 ${found.record?.id || ''}），不能用于正式物料`);
    const products = list(found.content.products);
    check(!products.length || products.includes(item), `产品「${item}」不在产品族「${family}」的产品清单内`);
  }
  const required = list(classification?.content?.requiredFields),
    missing = required.filter(key => !text(f[key]));
  check(!missing.length, `存货分类 ${f['存货分类']} 要求填写：${missing.join('、')}`);
  const shelf = days(f['保质期（天）'], '保质期'),
    retest = days(f['复验期（天）'], '复验期');
  check(shelf === null || retest === null || retest <= shelf, '复验期不能长于保质期');
  d.unitSystemReference = {id: rule.id, version: rule.version, fingerprint: configurationFingerprint(rule)};
  return true;
}
// A historical (pre-contract) master keeps its published base unit.
export function validateLegacyMaterialBase(s, d) {
  const item = text(d.fields?.['产品']),
    base = text(d.fields?.['基本单位']);
  const prior = [
    ...new Set(
      (s.published || [])
        .filter(p => p.code === 'MD' && p.org === d.org && p.fields?.['产品'] === item)
        .map(p => text(p.fields['基本单位']))
        .filter(Boolean)
    )
  ];
  if (prior.length) {
    check(
      prior.includes(base),
      `基本单位固定为已发布版本的 ${prior.join('、')}；已有业务不能改写基本单位，请在计量与包装中新建换算版本`
    );
    return;
  }
  check(
    isSystemBaseUnit(s, d.org, d.date, base),
    '基本单位固定为计量单位体系声明的基本单位；已有业务不能改写基本单位，请在计量与包装中新建换算版本'
  );
}
export function validateClassBaseUnit(s, r) {
  return isSystemBaseUnit(s, r.org, r.effective, text(r.content?.base));
}
export function validateClassRequiredFields(r, fields) {
  const required = r.content?.requiredFields;
  if (required === undefined) return true;
  check(
    Array.isArray(required) &&
      required.every(key => materialMasterOptionalFields.includes(key) || fields.includes(key)) &&
      unique(required),
    '分类必填字段须为物料档案字段且不能重复'
  );
  return true;
}

// WP-FIX F8a: SIM unit system and product families for a new demo state only; saved states are not upgraded.
export function initializeF8aConfigurations(s) {
  const add = (type, key, name, content, status, evidence) =>
    s.configuration.push({
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status,
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u1',
      reviewer: 'u2',
      publisher: 'u5',
      evidence,
      history: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    });
  add(
    'unitSystem',
    unitSystemKey,
    '计量单位体系（SIM 演练）',
    {
      massBase: 'kg',
      massUnits: ['kg', 't', 'g'],
      volumeBase: 'L',
      volumeUnits: ['L', 'mL', 'm³'],
      packagingUnits: ['袋', '桶'],
      pricingUnits: ['kg', 't', 'g', 'L'],
      quantityBases: ['湿基', '干基', '折纯'],
      concentrationBases: ['干基', '折纯'],
      concentrationTypes: ['质量分数', '干物质含量', '质量浓度 g/L'],
      basis:
        'SIM 演练：质量以 kg、体积以 L 为库存基本单位；包装、计价单位、干湿基与浓度类型为演示清单；正式单位体系待企业确认（Q08）'
    },
    '有效',
    'SIM 演练计量单位体系；收货计量、精度与浓度口径待企业确认（Q08）'
  );
  // Volume conversions to the SIM volume base unit L (the mass rules kg, t, g → kg already exist in a new demo state).
  for (const [unit, factor] of [
    ['L', 1],
    ['mL', 0.001],
    ['m³', 1000]
  ])
    add(
      'unit',
      `*:${unit}`,
      unit + ' → L（SIM 演练）',
      {item: '*', unit, base: 'L', factor, precision: 6},
      '有效',
      'SIM 演练体积换算；正式单位体系待企业确认（Q08）'
    );
  add(
    'productFamily',
    '水溶胶',
    '水溶胶产品族（SIM 演练）',
    {
      name: '水溶胶',
      products: ['生物多糖A', '生物多糖B', '可得然胶', '三赞胶'],
      pendingProducts: ['温轮胶'],
      basis: 'SIM 演练：按需求 §1.3 建议产品族 P01—P05；温轮胶的规范中文名、英文名与产品身份待企业确认（Q01）'
    },
    '有效',
    'SIM 演练产品族；正式产品目录待企业确认（Q01）'
  );
  add(
    'productFamily',
    '蛋白糖类',
    '蛋白／糖类产品族（待企业确认）',
    {
      name: '蛋白／糖类',
      products: ['粗蛋白', '葡聚糖'],
      pendingProducts: ['露寡糖'],
      basis: 'P06—P08 的主副产品属性、用途与路线待企业确认（Q01/Q03）'
    },
    enterprisePending,
    '未经企业确认：P06—P08 产品身份与路线（Q01/Q03）'
  );
  add(
    'productFamily',
    '功能成分',
    '功能成分产品族（待企业确认）',
    {
      name: '功能成分',
      products: ['植物甾醇', '芸苔素内酯', '麦角硫因'],
      pendingProducts: ['乙酰基多肽'],
      basis: 'P09—P12 的制造方式、用途与监管类别待企业确认；芸苔素内酯不得直接归入食品模板（Q01/Q03）'
    },
    enterprisePending,
    '未经企业确认：P09—P12 产品身份与用途（Q01/Q03）'
  );
  add(
    'productFamily',
    '生物有机肥',
    '生物有机肥产品族（待企业确认）',
    {
      name: '生物有机肥',
      products: ['生物有机肥料'],
      pendingProducts: [],
      basis: 'P13 是否独立产线、是否利用其他线副产物及产品资质待企业确认（Q03）'
    },
    enterprisePending,
    '未经企业确认：P13 产线与资质（Q03）'
  );
}
// The base unit of a strict material master (reserveMaterialCode, before a number is reserved).
export function requireMaterialBaseUnit(s, d) {
  const bases = systemBaseUnits(requireUnitSystem(s, d.org, d.date).content),
    base = text(d.fields?.['基本单位']);
  check(
    bases.includes(base),
    `基本单位固定为计量单位体系声明的基本单位（${bases.join('、')}）；${base || '空白'} 不是基本单位，克、吨或包装请在计量与包装中维护换算`
  );
  return base;
}
// The choices the material master and price list pages offer for these fields, from the published records only.
export function masterDataFieldChoices(s, {org, date}, field) {
  if (field === '产品族')
    return (s.configuration || [])
      .filter(
        r =>
          r.type === 'productFamily' &&
          r.org === org &&
          ruleAt(s, 'productFamily', r.key, date, org)?.id === r.id &&
          r.status === '有效'
      )
      .map(r => ({value: r.key, label: r.content?.name || r.name}));
  const found = unitSystemParameter(s, org, date);
  if (!found?.rule) return [];
  const c = found.rule.content;
  const values =
    field === '基本单位'
      ? systemBaseUnits(c)
      : field === '包装单位'
        ? list(c.packagingUnits)
        : field === '计价单位'
          ? list(c.pricingUnits)
          : field === '计量基准'
            ? list(c.quantityBases)
            : field === '浓度类型'
              ? list(c.concentrationTypes)
              : [];
  return values.map(value => ({value, label: field === '基本单位' ? `${value}（${unitDimension(c, value)}）` : value}));
}
