// WP-FIX DSH-01 (§13.4 经营看板与口径; enterprise items Q11/Q13, decision §7.1 of 2026-10-17).
// The ten §13.4 indicators form a catalogue (requirement text: title, calculation range, responsible data source). The
// enterprise definition of each indicator — display name, confirmed definition, data cut-off and owner — is a configuration
// record (dashboardKpi, key = indicator key). The dashboard never computes an indicator that needs an enterprise
// definition: without a record it shows 未配置, a 待企业确认 record shows 待企业确认, and a confirmed indicator whose
// calculation is not implemented shows 计算未实现. Only the SIM records of indicators the dashboard already computes refer
// to the existing per-product metrics (they compute nothing new).
import {requireThat as check} from './core.mjs';
import {enterpriseParameter, enterprisePending} from './enterprise-parameters.mjs';

export const dashboardKpiCatalogue = [
  {
    key: 'onTimeDelivery',
    title: '订单按期足量交付率',
    scope: '到期订单行中满足批准交期和数量的比例，取消／改期单列',
    source: '销售、交付事件',
    question: 'Q13'
  },
  {
    key: 'planAttainment',
    title: '计划达成与资源负荷',
    scope: '产品／线／工段、批准计划版本；实际占用含清洗、等待、故障分类',
    source: '计划、设备、批记录',
    question: 'Q13'
  },
  {
    key: 'firstPassQuality',
    title: '一次检验合格率／放行等待',
    scope: '有完整结果的检验批；判定到放行等待与检验耗时分开',
    source: '质量',
    question: 'Q13'
  },
  {
    key: 'stageYield',
    title: '各段收率与单位消耗',
    scope: '产品、规格、工段、期间和物料基准一致；跨期在制修正',
    source: '工艺、执行、计量',
    question: 'Q13',
    metrics: ['yield']
  },
  {
    key: 'traceability',
    title: '追溯完整率',
    scope: '来源和去向关系完整且数量可核对的批／全部适用批',
    source: '批次关系、库存、交付',
    question: 'Q13'
  },
  {
    key: 'recovery',
    title: '回收利用',
    scope: '可回用产出、实际回用、期末回收库存、纯组分回收率分列',
    source: '回收、质量、领用',
    question: 'Q13'
  },
  {
    key: 'unitCostMargin',
    title: '单位成本及毛利',
    scope: '实际／暂估／标准标签，按产品族、规格、客户、市场分析',
    source: '成本版本、收入、费用',
    question: 'Q11',
    metrics: ['gross']
  },
  {
    key: 'wipRestricted',
    title: '在制与受限库存',
    scope: '所在工序、等待原因、账龄、金额和责任；自有／代管分开',
    source: '在制、库存、质量',
    question: 'Q13',
    metrics: ['frozen']
  },
  {
    key: 'researchConversion',
    title: '研发转化',
    scope: '阶段完成、转移包通过、试验费用与成果状态；不以试验次数单独评价绩效',
    source: '研发项目',
    question: 'Q13'
  },
  {
    key: 'closeInterfaceHealth',
    title: '月结与接口健康',
    scope: '截止到关账时长、未记账、未计价、重复事件、未决差异',
    source: '财务及接口对账',
    question: 'Q11/Q12/Q13'
  }
];
const byKey = new Map(dashboardKpiCatalogue.map(row => [row.key, row]));
const text = value => String(value ?? '').trim();

export function validateDashboardKpi(r) {
  const c = r.content || {};
  check(
    byKey.has(r.key),
    '经营指标编码须为 §13.4 指标目录中的一项：' + dashboardKpiCatalogue.map(row => row.key).join('、')
  );
  check(text(c.label), '请填写指标显示名称');
  check(text(c.definition), '请填写企业确认的计算口径（未确认填“待企业确认”）');
  check(text(c.cutoff), '请填写数据截止口径（§13.4 看板显示数据截止时间；未确认填“待企业确认”）');
  check(text(c.owner), '请填写责任数据源或责任岗位（未确认填“待企业确认”）');
  check(text(c.basis), '请填写口径依据');
  // WP-FIX AUD-1-master-org-integration-7: an enterprise may confirm that an existing dashboard computation is its definition.
  if (text(c.computation))
    check(
      (byKey.get(r.key).metrics || []).includes(c.computation),
      `指标 ${r.key} 只能采用看板已有计算 ${(byKey.get(r.key).metrics || []).join('、') || '（无）'}`
    );
  return true;
}

// One row per §13.4 indicator. model is dashboardModel(...) for the same viewer: only its visible metrics are referred to.
export function dashboardKpiView(
  s,
  model,
  {org = model?.organization || s.organization, on = model?.asOf || s.accessDate || '2026-09-30'} = {}
) {
  const visible = new Set((model?.groups || []).flatMap(group => group.metrics.map(metric => metric.key)));
  return dashboardKpiCatalogue.map(kpi => {
    const found = enterpriseParameter(s, 'dashboardKpi', kpi.key, on, org),
      rule = found?.rule || found?.record,
      c = rule?.content || {};
    const row = {
      key: kpi.key,
      title: kpi.title,
      scope: kpi.scope,
      source: kpi.source,
      label: text(c.label) || kpi.title,
      definition: c.definition || '',
      cutoff: c.cutoff || '未配置',
      owner: c.owner || '',
      rule: rule ? {id: rule.id, version: rule.version} : null,
      asOf: model?.asOf || on,
      value: null,
      metrics: []
    };
    if (!found)
      return {
        ...row,
        status: '未配置',
        message: `指标口径未配置（配置类型 dashboardKpi，编码 ${kpi.key}；${kpi.question}），不计算`
      };
    if (found.pending)
      return {
        ...row,
        status: enterprisePending,
        message: `指标口径待企业确认（${kpi.question}，配置 ${rule.id}），不计算`
      };
    const metrics = (kpi.metrics || []).filter(key => visible.has(key));
    if (!kpi.metrics?.length)
      return {
        ...row,
        status: '计算未实现',
        message: `口径已确认（配置 ${rule.id} V${rule.version}），计算尚未实现，${kpi.question} 确认后启用`
      };
    if (!metrics.length) return {...row, status: '无查询权限', message: '当前账号无权查看该指标引用的业务数据'};
    // WP-FIX AUD-1-master-org-integration-7 (§13.4 异质指标不合并; §7.1): the message says per metric whether it is really split by
    // product; a confirmed definition is shown as applied only when the enterprise confirmed that the listed computation is it
    // (content.computation); otherwise the dashboard figure is not that indicator and the row says 计算未实现.
    const listed = metrics
      .map(key => {
        const metric = (model?.groups || []).flatMap(group => group.metrics).find(m => m.key === key);
        return `${key}（${Array.isArray(metric?.breakdown) ? '按产品分别计算，不合并' : '合计值，未按产品拆分'}）`;
      })
      .join('、');
    const sim = rule.sourceConfirmed === false || /SIM/.test(rule.name + text(c.basis));
    if (sim)
      return {
        ...row,
        status: 'SIM 演练口径',
        metrics,
        message: `列示看板已有计算 ${listed}；完整口径待企业确认（${kpi.question}）`
      };
    if (!metrics.includes(text(c.computation)))
      return {
        ...row,
        status: '计算未实现',
        message: `口径已确认（配置 ${rule.id} V${rule.version}）：确认口径的计算尚未实现；看板已有计算 ${listed} 不是该口径，不作为本指标列示（${kpi.question}）`
      };
    return {
      ...row,
      status: '已按配置口径列示',
      metrics: [c.computation],
      message: `按配置 ${rule.id} V${rule.version} 确认的口径列示看板已有计算 ${listed.split('、').find(x => x.startsWith(c.computation + '（'))}（${kpi.question}）`
    };
  });
}

export function simDashboardKpis() {
  const sim = {
    stageYield: {
      label: '发酵工序产出率（按产品与工段）',
      definition: 'SIM：已完成发酵工序产出 ÷ 实投，按产品与工段分别计算；规格、单位消耗与跨期在制修正待企业确认',
      cutoff: '业务基准日（看板 asOf）',
      owner: '工艺、执行、计量（SIM）'
    },
    unitCostMargin: {
      label: '毛利试算（凭证口径）',
      definition: 'SIM：同期间 6001 主营收入减 6401 主营成本；按产品族、规格、客户、市场的单位成本待企业确认',
      cutoff: '所选期间凭证',
      owner: '成本、总账（SIM）'
    },
    wipRestricted: {
      label: '冻结库存',
      definition: 'SIM：按批内冻结范围并集计算的冻结数量；在制工序、等待原因、账龄与金额待企业确认',
      cutoff: '当前快照',
      owner: '库存、质量（SIM）'
    }
  };
  return dashboardKpiCatalogue.map(kpi =>
    sim[kpi.key]
      ? [
          'dashboardKpi',
          kpi.key,
          `${kpi.title}（SIM 演练）`,
          {...sim[kpi.key], basis: `SIM 演练：引用看板已有计算；§13.4 完整口径待企业确认（${kpi.question}）`},
          '有效',
          `SIM 演练指标口径；完整口径待企业确认（${kpi.question}）`
        ]
      : [
          'dashboardKpi',
          kpi.key,
          `${kpi.title}（待企业确认）`,
          {
            label: kpi.title,
            definition: enterprisePending,
            cutoff: enterprisePending,
            owner: enterprisePending,
            basis: `§13.4：${kpi.scope}；责任数据源：${kpi.source}。计算口径、数据截止与责任岗位待企业确认（${kpi.question}）`
          },
          enterprisePending,
          `未经企业确认：${kpi.title}口径（${kpi.question}）`
        ]
  );
}
