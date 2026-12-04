// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {
  effectiveMaterialChoices,
  materialCodingChoices,
  materialClassReference,
  planMaterialIdentityChoices
} from '../../domain/material-coding.mjs';
import {options, editable, remaining, numericField, fieldPrecision} from '../../erp-store.mjs';
import {inactiveMaster} from '../../domain/master-references.mjs';
import {hasComplianceContract, complianceActivities} from '../../domain/compliance-configuration.mjs';
import {Select, Input, InputNumber} from 'antd';
import {recordAllowed} from '../../ui/access.mjs';
import {masterDataFieldChoices} from '../../domain/master-data-configuration.mjs';
import {inventoryFieldControl} from '../../InventoryControlPanels.jsx';
import {resourcePhysicalCandidates, resourceVolumeUnits} from '../../domain/resource-references.mjs';
import {tankResources, tankMainSources} from '../../domain/tank.mjs';
import {externalReceiptTypes, externalCustodians, externalSourceChoices} from '../../domain/third-party-storage.mjs';
import {businessName, BusinessDate, money, isNarrative} from '../../shell/page-helpers.jsx';
import {productionRouteChoices, routeForPlan} from '../../domain/production-route.mjs';
import {routeForRecipeTemplate, productionRoutes} from '../../domain/production.mjs';
import {outsourcingProcesses} from '../../domain/outsourcing.mjs';
import {contractStatus} from '../../domain/contracts.mjs';
import {recoverySources, recoverySourceRoute, concentrationTypes} from '../../domain/material-recovery.mjs';
import {residueDestinations} from '../../domain/residues.mjs';
import {researchAgreementChoices, researchPlanChoices} from '../../domain/research.mjs';
import {effectivePriceVersions} from '../../domain/price-terms.mjs';
import {ruleAt} from '../../domain/configuration.mjs';
import {salesHeaderOptions, usageOptions, marketOptions, regulatoryOptions} from '../../header-options.mjs';
import {costCenterOptions} from '../../domain/organization.mjs';
import {productionEquipmentChoices} from '../../domain/page-business-rules.mjs'; // WP-FIX F7c
import {warehouseLocations} from '../../domain/warehouse-configuration.mjs';

export function renderMasterOptions(ctx, k) {
  const {d, form, state} = ctx;

  if (k === '产品' || k === '物料') {
    try {
      return [
        ...new Set(
          effectiveMaterialChoices(state, {
            org: d?.org || state.organization,
            date: form.getFieldValue('业务日期') || d?.date || state.accessDate
          }).map(r => r.name)
        )
      ];
    } catch {
      return [];
    }
  }

  const extra =
    k === '供应商' || k === '客户'
      ? state.published.filter(p => p.code === 'BP' && p.fields['角色标签'] === k).map(p => p.fields['主体名称'])
      : k === '产品' || k === '物料'
        ? state.published.filter(p => p.code === 'MD').map(p => p.fields['产品'])
        : [];
  // Deactivated master data is not offered for new entries; history keeps the name it was created with.
  const master =
    k === '供应商' || k === '客户' ? ['BP', '主体名称'] : k === '产品' || k === '物料' ? ['MD', '产品'] : null;
  const candidates = master ? extra : [...(options[k] || []), ...extra];
  return [...new Set(candidates)].filter(
    name =>
      !master ||
      !inactiveMaster(state, master[0], master[1], name, d?.org, k === '供应商' || k === '客户' ? k : undefined)
  );
}

export function renderControl(ctx, k) {
  const {
    adaptationBlock,
    c,
    contractChoice,
    contractDate,
    contractDirection,
    d,
    docs,
    equipmentResourceBlock,
    form,
    masterOptions,
    receiptCustodian,
    receiptType,
    referenceLabel,
    researchDate,
    researchProduct,
    researchProject,
    routeValues,
    setDirty,
    state,
    user,
    watchedOrder,
    watchedSource
  } = ctx;

  if (hasComplianceContract(state, d)) {
    if (k === '监管活动')
      return (
        <Select
          mode="multiple"
          aria-label="监管活动"
          options={complianceActivities.map(value => ({value, label: value}))}
        />
      );
    if (k === '监管类别') {
      const draft = {
        ...d,
        date: form.getFieldValue('业务日期') || d.date,
        fields: {...d.fields, ...form.getFieldsValue(true)}
      };
      const candidates = state.configuration.filter(
        r =>
          r.type === 'compliancePolicy' &&
          r.org === d.org &&
          r.status === '有效' &&
          r.effective <= draft.date &&
          (!r.ended || draft.date < r.ended) &&
          recordAllowed(state, user, r)
      );
      return (
        <Select
          allowClear
          showSearch
          aria-label="监管类别"
          optionFilterProp="label"
          options={[
            ...new Map(
              candidates.map(r => [
                r.content.classificationCode,
                {
                  value: r.content.classificationCode,
                  label: r.content.classificationCode + ' · ' + r.content.classificationName
                }
              ])
            ).values()
          ]}
        />
      );
    }
    if (c === 'MD' && k === '生效日期' && !editable(d)) return <Input readOnly aria-label="生效日期（已送审冻结）" />;
    if (k === '合规来源') return <Input readOnly placeholder="在合规来源区域逐行选择" />;
  }
  if (c === 'MD') {
    const current = {
      ...d,
      date: form.getFieldValue('业务日期') || d.date,
      fields: {...d.fields, ...form.getFieldsValue(true)}
    };
    if (k === '产品') return <Input readOnly={!!d.materialRevisionOf || !!d.materialNumbering} aria-label="产品" />;
    if (k === '物料编码') return <Input readOnly aria-label="物料编码" placeholder="提交时分配正式编号" />;
    if (k === '编码规则')
      return (
        <Select
          allowClear
          aria-label="编码规则"
          disabled={!!d.materialRevisionOf || !!d.materialNumbering}
          placeholder="选择当前已发布的物料编码规则"
          options={materialCodingChoices(state, current).map(r => ({
            value: r.id,
            label: r.name + ' · v' + r.version
          }))}
        />
      );
    if (['用途', '目标市场'].includes(k)) {
      let ref;
      try {
        ref = materialClassReference(state, current);
      } catch {}
      const values =
        k === '用途' ? ref?.content.usages || [ref?.content.usage] : ref?.content.markets || [ref?.content.market];
      return (
        <Select
          allowClear
          aria-label={k}
          placeholder="先选择有效存货分类"
          options={values.filter(Boolean).map(value => ({value, label: value}))}
        />
      );
    }
    // WP-FIX MD-01 / MD-04 (Q08, Q01/Q03): units and product family come from the published unit system and families.
    if (['基本单位', '包装单位', '计价单位', '计量基准', '浓度类型', '产品族'].includes(k)) {
      const choices = masterDataFieldChoices(state, {org: d.org, date: current.date}, k);
      return (
        <Select
          allowClear
          aria-label={k}
          placeholder={
            choices.length
              ? '选择已发布配置'
              : k === '产品族'
                ? '无已发布产品族（待企业确认 Q01/Q03）'
                : '计量单位体系未发布（待企业确认 Q08）'
          }
          options={choices}
        />
      );
    }
  }
  if (c === 'PRC' && k === '计价单位') {
    const choices = masterDataFieldChoices(state, {org: d.org, date: form.getFieldValue('业务日期') || d.date}, k);
    return (
      <Select
        allowClear
        aria-label="计价单位"
        placeholder={choices.length ? '基础单价按此单位计价' : '计量单位体系未发布（待企业确认 Q08）'}
        options={choices.filter(row => row.value !== '袋')}
      />
    );
  } // WP-FIX MD-01 / U2SRC-02

  if (c === 'TRACE' && d?.retestSource && ['批次', '新报告版本'].includes(k))
    return <Input readOnly aria-label={k + '（由复检报告承接）'} />; // F-SAMPLE-N06: re-test hand-over cites the re-test report
  const inventoryControl =
    ['WARN', 'PKG'].includes(c) &&
    inventoryFieldControl(c, k, {state, document: d, customer: form.getFieldValue('客户') || d.fields['客户']});
  if (inventoryControl) return inventoryControl; // F-WARN-N01 / F-PKG-N01: choices from configuration, users and source documents
  if (c === 'RCV' && k === '磅单来源') return <Input readOnly aria-label="磅单来源" />;
  // F-STK-N02 / F-COUNT-N02 / F-TANK-N02 / F-3PL-N01: system-derived fields are read-only; tanks and custodians come from master data.
  if (c === 'STK' && ['货主', '位置', '限定客户'].includes(k))
    return (
      <Input
        readOnly
        aria-label={k}
        placeholder={k === '限定客户' ? '无客户限制（由所选批次带出）' : '由所选批次带出'}
      />
    );
  if (c === 'COUNT' && k === '快照时点') return <Input readOnly aria-label="快照时点" placeholder="提交时由系统写入" />;
  if (c === 'TANK' && ['来源罐', '目标罐'].includes(k))
    return (
      <Select
        showSearch
        allowClear
        placeholder="选择已启用的储罐资源"
        options={(d.resourceReferenceContractVersion === 1
          ? resourcePhysicalCandidates(state, {
              org: d.org,
              date: form.getFieldValue('业务日期') || d.date,
              type: '储罐'
            })
          : tankResources(state, d.org)
        )
          .map(p => ({...p, block: p.block || adaptationBlock(k, p.physicalName || p.fields['资源名称'])}))
          .map(p => ({
            value: p.physicalName || p.fields['资源名称'],
            disabled: !!p.block,
            label:
              (p.physicalName || p.fields['资源名称']) +
              ' · 检定有效期 ' +
              (p.fields['检定有效期'] || '未登记') +
              (p.block ? ' · ' + p.block : '')
          }))}
      />
    );
  if (c === 'TANK' && k === '计量主源')
    return (
      <Select
        allowClear
        placeholder="选择唯一计量主源"
        options={tankMainSources.map(value => ({value, label: value}))}
      />
    );
  if (c === '3PL' && k === '回执类型')
    return (
      <Select
        allowClear
        placeholder="选择入库、出库或冻结回执"
        options={externalReceiptTypes.map(value => ({value, label: value + '回执'}))}
      />
    );
  if (c === '3PL' && k === '保管方') {
    const custodians = externalCustodians(state, d.org, d.date);
    return (
      <Select
        allowClear
        showSearch
        placeholder={custodians.length ? '选择已登记的外部保管方' : '未配置外部代储仓（待企业确认）'}
        options={custodians.map(value => ({value, label: value}))}
      />
    );
  }
  if (c === '3PL' && k === '来源凭证')
    return (
      <Select
        allowClear
        showSearch
        placeholder="按回执类型选择来源凭证"
        options={externalSourceChoices(
          state,
          d,
          receiptType ?? d.fields['回执类型'],
          receiptCustodian ?? d.fields['保管方']
        ).map(o => ({value: o.id, label: o.id + ' · ' + businessName(o)}))}
      />
    );
  if (c === '3PL' && k === '回执来源') return <Input readOnly aria-label="回执来源" />;
  if (c === 'QC' && k === '检验结果来源') return <Input readOnly aria-label="检验结果来源" />;
  // G-GAP-60: system-written finance fields (F-CREDIT-N02 保障方式, F-CLOSE-N07 成本版本, F-VAR-N01 实际成本/标准成本).
  if (
    (c === 'CREDIT' && k === '保障方式') ||
    (c === 'CLOSE' && k === '成本版本') ||
    (c === 'VAR' && ['实际成本', '标准成本'].includes(k))
  )
    return (
      <Input
        readOnly
        aria-label={k}
        placeholder={
          c === 'CREDIT'
            ? '选择订单后取自销售订单结算方式'
            : c === 'CLOSE'
              ? '提交时由系统写入本期已确认成本版本'
              : '由分析范围计算；标准未确认时为空'
        }
      />
    );
  if (c === 'REC' && k === '路线版本') {
    const candidate = {
      ...d,
      date: routeValues?.业务日期 || d.date,
      fields: {...d.fields, ...form.getFieldsValue(true)}
    };
    return (
      <Select
        showSearch
        allowClear
        optionFilterProp="label"
        placeholder="选择产品适用的已发布路线"
        options={productionRouteChoices(state, candidate).map(r => ({
          value: r.id,
          label: r.name + ' · ' + r.key + ' V' + r.version
        }))}
        onSelect={id => {
          const r = state.configuration.find(r => r.id === id);
          form.setFieldValue('路线模板', r.content.template);
          setDirty(true);
        }}
      />
    );
  }
  if (c === 'REC' && k === '路线模板' && d.routeContractVersion === 1)
    return <Input readOnly aria-label="路线支持能力" />;
  // WP-FIX AUD-1-master-org-integration-3 (MD-02): the identity the plan produces, among the product's published identities.
  if (c === 'PLAN' && k === '物料身份') {
    const choices = planMaterialIdentityChoices(state, {
      ...d,
      date: researchDate || d.date,
      fields: {...d.fields, 产品: researchProduct ?? d.fields['产品']}
    });
    return (
      <Select
        showSearch
        allowClear
        optionFilterProp="label"
        aria-label="物料身份"
        placeholder={
          choices.length > 1
            ? '产品有多个物料身份，请选择本计划生产的身份'
            : choices.length
              ? '产品只有一个物料身份，可不选'
              : '先选择已发布产品'
        }
        options={choices.map(r => ({
          value: r.id,
          label: [r.name, r.code || r.id, r.fields?.['用途'], r.fields?.['目标市场'], r.fields?.['规格版本']]
            .filter(Boolean)
            .join(' · ')
        }))}
      />
    );
  }
  if (c === 'PLAN' && k === '配方版本')
    return (
      <Select
        showSearch
        optionFilterProp="label"
        placeholder="选择已发布的适用配方"
        options={[
          ...(d.legacyRecipeBaseline
            ? [{value: '期初已核对配方基线', label: '期初已核对配方基线 · 仅此演示工单'}]
            : []),
          ...state.published
            .filter(
              r =>
                r.code === 'REC' &&
                r.status === '有效' &&
                r.org === d.org &&
                r.fields['产品'] === (researchProduct || d.fields['产品']) &&
                state.docs[r.source]?.date <= (researchDate || d.date)
            )
            .map(r => ({value: r.source, label: `${r.fields['产品']} · ${r.fields['配方版本']} · ${r.source}`}))
        ]}
        onSelect={id => {
          const template =
            id === '期初已核对配方基线'
              ? d.recipeSnapshot?.fields['路线模板']
              : state.published.find(r => r.code === 'REC' && r.source === id)?.fields['路线模板'];
          const route =
            state.published.find(r => r.source === id)?.routeSnapshot?.definition || routeForRecipeTemplate(template);
          form.setFieldsValue({
            路线模板: template || '',
            生产路线: route?.key || '',
            ...(route && !route.needsEquipment ? {设备: '', 开始时间: '', 结束时间: ''} : {})
          });
          setDirty(true);
        }}
      />
    );
  if (c === 'PLAN' && k === '路线模板') return <Input readOnly aria-label="已发布配方路线模板" />;
  // G-GAP-60: choices bound to their sources (F-SEED-N01, F-OUT-N01, F-RECOV-N01, F-ENV-N03); no default values.
  if (c === 'SEED' && k === '菌株')
    return (
      <Select
        showSearch
        allowClear
        placeholder="选择保藏管台账中的菌株"
        options={[...new Set((state.seedBank || []).map(row => row.strain))].map(value => ({value, label: value}))}
      />
    );
  if (c === 'OUT' && k === '委外工序') {
    const route = routeForPlan(state.docs[watchedOrder ?? d.fields['工单']]);
    return (
      <Select
        showSearch
        allowClear
        placeholder={route ? '选择工单路线内的工序' : '选择已建模的生产工序'}
        options={(route ? route.steps : outsourcingProcesses()).map(value => ({value, label: value}))}
      />
    );
  }
  if (c === 'OUT' && k === '委外合同')
    return (
      <Select
        showSearch
        allowClear
        optionFilterProp="label"
        placeholder="选择已签署生效的委外合同"
        options={(state.contracts || [])
          .filter(
            record =>
              contractStatus(state, record, form.getFieldValue('业务日期') || d.date) === '有效' &&
              record.org === d.org &&
              record.outsourcingTerms
          )
          .map(record => ({
            value: record.id,
            label: record.number + ' · ' + record.party + ' · ' + record.outsourcingTerms.content.process
          }))}
      />
    );
  if (c === 'OUT' && k === '受托方')
    return (
      <Select
        showSearch
        allowClear
        placeholder="选择已准入的供方"
        options={masterOptions('供应商').map(value => ({value, label: value}))}
      />
    );
  if (c === 'RECOV' && k === '来源单')
    return (
      <Select
        showSearch
        allowClear
        optionFilterProp="label"
        placeholder="选择已完成的生产报工或连续报产"
        options={recoverySources(state, d.org).map(row => ({
          value: row.id,
          label: row.id + ' · ' + businessName(row)
        }))}
      />
    );
  if (c === 'RECOV' && k === '来源工序') {
    const route = recoverySourceRoute(state.docs[watchedSource ?? d.fields['来源单']]);
    return (
      <Select
        allowClear
        placeholder={route ? '选择来源路线的工序' : '先选择来源单'}
        options={(route?.steps || []).map(value => ({value, label: value}))}
      />
    );
  }
  if (c === 'RECOV' && k === '回收物料')
    return (
      <Select
        showSearch
        allowClear
        placeholder="从物料档案选择"
        options={masterOptions('物料').map(value => ({value, label: value}))}
      />
    );
  if (c === 'RECOV' && k === '浓度类型')
    return <Select allowClear options={concentrationTypes.map(value => ({value, label: value}))} />;
  if (c === 'RECOV' && k === '目标路线')
    return (
      <Select
        allowClear
        placeholder="跨线利用待企业确认，仅可选来源路线"
        options={productionRoutes.map(row => ({value: row.key, label: row.key}))}
      />
    );
  if (c === 'ENV' && k === '去向')
    return <Select allowClear options={residueDestinations.map(value => ({value, label: value}))} />;
  if (c === 'ENV' && k === '接收资格有效期') return <BusinessDate />;
  if (c === 'PLAN' && k === '生产路线' && d.routeContractVersion === 1)
    return <Input readOnly aria-label="配方批准生产路线" />;
  if (c === 'PLAN' && k === '生产路线')
    return (
      <Select
        options={options['生产路线'].map(value => ({value, label: value}))}
        onSelect={value => {
          if (!routeForRecipeTemplate(value)?.needsEquipment)
            form.setFieldsValue({设备: '', 开始时间: '', 结束时间: ''});
          setDirty(true);
        }}
      />
    );
  if (c === 'RD' && k === '权属协议') {
    const candidate = {
      ...d,
      date: researchDate || d.date,
      fields: {...d.fields, 项目: researchProject ?? d.fields['项目'], 产品: researchProduct ?? d.fields['产品']}
    };
    return (
      <Select
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="选择当前项目适用的协议版本"
        options={researchAgreementChoices(state, candidate).map(r => ({
          value: r.id,
          label: r.name + ' · ' + r.number + ' V' + r.version + ' · ' + r.party
        }))}
      />
    );
  }
  if (c === 'RD' && k === '阶段') return <Input readOnly aria-label="研发当前阶段" />;
  if (c === 'RD' && k === '试验版本')
    return (
      <Select
        showSearch
        optionFilterProp="label"
        options={researchPlanChoices(state, d).map(r => ({
          value: r.id,
          label: r.number + ' · ' + r.status + ' · ' + r.project
        }))}
      />
    );
  if (k === '合同版本' && ['PO', 'SO'].includes(c))
    return (
      <Select
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="选择已签署合同版本（可选）"
        options={(state.contracts || [])
          .filter(r => r.direction === (c === 'PO' ? '采购' : '销售'))
          .map(r => ({
            value: r.id,
            label:
              r.number + ' V' + r.version + ' · ' + r.party + ' · ' + contractStatus(state, r, contractDate || d.date),
            disabled: r.id !== contractChoice && contractStatus(state, r, contractDate || d.date) !== '有效'
          }))}
      />
    );
  if (c === 'RM' && k === '容量维度')
    return <Select allowClear options={['质量', '体积'].map(value => ({value, label: value}))} />;
  if (c === 'RM' && k === '资料属性')
    return <Select allowClear options={['演示资料', '正式资料'].map(value => ({value, label: value}))} />;
  if (c === 'RM' && k === '有效容量') return <InputNumber min={0} className="full-control" />;
  if (c === 'RM' && k === '容量单位')
    return (
      <Select
        allowClear
        placeholder="按容量维度选择单位"
        options={(form.getFieldValue('容量维度') === '体积'
          ? resourceVolumeUnits.map(r => r.unit)
          : [
              ...new Set(
                state.configuration
                  .filter(
                    r =>
                      r.type === 'unit' &&
                      r.org === d.org &&
                      r.status === '有效' &&
                      r.content?.item === '*' &&
                      r.effective <= (form.getFieldValue('生效日期') || d.date)
                  )
                  .map(r => r.content.unit)
              )
            ]
        ).map(value => ({value, label: value}))}
      />
    );
  if (['RCV', 'SHIP'].includes(c) && k === '地磅编号') {
    let rows = [];
    try {
      rows = resourcePhysicalCandidates(state, {
        org: d.org,
        date: String(form.getFieldValue('毛重时间') || '').slice(0, 10) || form.getFieldValue('业务日期') || d.date,
        type: '器具',
        dimension: '质量'
      });
    } catch {}
    return (
      <Select
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="选择本组织已发布计量资源"
        options={rows
          .map(r => ({...r, block: r.block || adaptationBlock(k, r.physicalName)}))
          .map(r => ({
            value: r.physicalName,
            disabled: !!r.block,
            label:
              r.physicalName +
              ' · 证书 ' +
              (r.fields['证书版本'] || r.fields['标定版本'] || '历史待核对') +
              (r.block ? ' · ' + r.block : '')
          }))}
      />
    );
  }

  if (c === 'SO' && k === '价目版本')
    return (
      <Select
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="选择订单日有效的价目版本（可选，不自动带价）"
        options={effectivePriceVersions(
          state,
          {
            org: d.org,
            customer: form.getFieldValue('客户') || d.fields['客户'],
            currency: form.getFieldValue('币种') || d.fields['币种']
          },
          form.getFieldValue('业务日期') || d.date
        ).map(r => ({
          value: r.source,
          label:
            r.source +
            ' · ' +
            r.fields['产品'] +
            ' · 基础单价 ' +
            r.fields['基础单价'] +
            ' · ' +
            r.effectiveFrom +
            ' 起'
        }))}
      />
    ); // F-PRC-N06
  if (c === 'PRC' && k === '合同版本') {
    const customer = form.getFieldValue('适用客户') || d.fields['适用客户'],
      product = form.getFieldValue('产品') || d.fields['产品'],
      on = form.getFieldValue('有效日期') || d.fields['有效日期'] || d.date;
    return (
      <Select
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="选择价目生效日有效的销售合同"
        options={(state.contracts || [])
          .filter(
            row =>
              row.org === d.org &&
              row.direction === '销售' &&
              row.party === customer &&
              row.lines?.some(line => line.item === product) &&
              contractStatus(state, row, on) === '有效'
          )
          .map(row => ({value: row.id, label: `${row.number} · V${row.version} · ${row.party} · ${row.currency}`}))}
      />
    );
  }
  if (k === '存货分类' || k === '运输方式') {
    const type = k === '存货分类' ? 'materialClass' : 'transport',
      rows = state.configuration.filter(r => r.type === type && ruleAt(state, type, r.key, d.date, d.org)?.id === r.id);
    return (
      <Select
        aria-label={k}
        options={rows.map(r => ({value: r.key, label: r.name}))}
        onSelect={value => {
          if (k === '存货分类') {
            const r = rows.find(r => r.key === value);
            form.setFieldsValue({
              用途: r.content.usage,
              目标市场: r.content.market,
              质量模板: r.content.quality,
              基本单位: r.content.base,
              分类覆盖依据: ''
            });
          }
          setDirty(true);
        }}
      />
    );
  }
  if (k === '客商' && c === 'CTR')
    return (
      <Select
        showSearch
        options={masterOptions((contractDirection || d.fields['合同方向']) === '销售' ? '客户' : '供应商').map(
          value => ({value, label: value})
        )}
      />
    );
  if (k === '处置方式' && c === 'SET')
    return (
      <Select
        options={[
          {value: '正常结算', label: '正常结算（逐行合格放行）'},
          {value: '让步', label: '让步结算（逐行引用已完成质量处置）'}
        ]}
      />
    );
  if (k === '处置方式' && c === 'MRB' && d.materialReturn) {
    const batch = state.batches.find(row => row.id === d.fields.批次);
    return (
      <Select
        options={['报废', ...(batch?.originReceipt && batch?.originLine ? ['退货'] : [])].map(value => ({
          value,
          label: value
        }))}
      />
    );
  }
  if (k === '处置方式' && c === 'MRB' && d.productionDeviation)
    return <Select options={['让步', '返工', '报废'].map(value => ({value, label: value}))} />;
  if (c === 'MRB' && k === '让步安全结论')
    return (
      <Select
        options={['未完成安全评估', '不涉及禁售安全问题', '涉及禁售安全问题'].map(value => ({value, label: value}))}
      />
    );
  if (c === 'MRB' && k === '检验版本' && d.purchaseInspectionSource)
    return <Input readOnly placeholder="由来源采购检验单自动承接" />;
  if (k === '在建项目')
    return (
      <Select
        allowClear
        showSearch
        optionFilterProp="label"
        options={(state.capitalProjects || [])
          .filter(p => p.open > 0)
          .map(p => ({value: p.id, label: p.name + ' · 待转固 ' + money(p.open / 100) + ' 元'}))}
      />
    );
  if (c === 'FA' && k === '采购验收批次') {
    const project = form.getFieldValue('在建项目');
    const events = (state.capitalProjectEvents || [])
      .filter(e => e.type === '到货验收' && (!project || e.project === project))
      .map(e => {
        const transferred = (state.capitalProjectEvents || [])
          .filter(x => x.type === '验收转固' && x.acceptanceEvent === e.id)
          .reduce((n, x) => n - x.amount, 0);
        return {...e, remaining: e.amount - transferred};
      })
      .filter(e => e.remaining > 0);
    return (
      <Select
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="选择已验收的来源批次"
        options={events.map(e => ({
          value: e.id,
          label: `${e.project} · ${e.date} · 剩余 ${money(e.remaining)} 元 · ${e.evidence}`
        }))}
      />
    );
  }
  // WP-FIX UI-10 (§11.1): sales-order use, target market, payment terms and quality-price terms are chosen from published lists.
  if (c === 'SO' && ['用途', '目标市场', '付款条件', '质价条款'].includes(k)) {
    const on = form.getFieldValue('业务日期') || d.date,
      values = salesHeaderOptions(state, k, {
        org: d.org,
        date: on,
        customer: form.getFieldValue('客户') || d.fields['客户']
      }),
      current = form.getFieldValue(k);
    return (
      <Select
        allowClear
        showSearch
        aria-label={k}
        placeholder={'选择' + k}
        options={[...new Set([...values, ...(current ? [current] : [])])].map(value => ({
          value,
          label: values.includes(value) ? value : value + '（不在当前有效清单）'
        }))}
      />
    );
  }
  if (['PR', 'PO'].includes(c) && ['用途', '适用市场', '成本中心', '管制类别'].includes(k)) {
    const on = form.getFieldValue('业务日期') || d.date,
      context = {org: d.org, date: on},
      values =
        k === '成本中心'
          ? costCenterOptions(state, d.org, on)
          : k === '用途'
            ? usageOptions(state, context)
            : k === '适用市场'
              ? marketOptions(state, context)
              : regulatoryOptions(state, context),
      current = form.getFieldValue(k);
    return (
      <Select
        allowClear
        showSearch
        aria-label={k}
        placeholder={'选择' + k}
        options={[...new Set([...values, ...(current ? [current] : [])])].map(value => ({
          value,
          label: values.includes(value) ? value : value + '（不在当前有效清单）'
        }))}
      />
    );
  }
  if (k === '使用部门')
    return (
      <Select
        showSearch
        options={state.configuration
          .filter(r => r.type === 'department' && r.status === '有效')
          .map(r => ({value: r.content.name, label: r.content.name}))}
      />
    );
  if (k === '设备' && c === 'FA') return <Input />;
  if (c === 'REL' && k === '检验版本') return <Input readOnly placeholder="由合格检验单自动承接" />;
  const docTypes = {
    '采购订单': 'PO',
    '请购来源': 'PR',
    '工单': 'PLAN',
    '销售订单': 'SO',
    '订单': 'SO',
    '来源单': c === 'CASH' ? 'AR' : 'AP',
    '实收单': 'RCV',
    '收货单': 'RCV',
    '结算版本': 'SET',
    '原发货单': 'SHIP',
    '处置单': 'MRB',
    '交付证据': 'SHIP',
    '来源批': 'EXEC'
  };
  if (k === '设备' && d.resourceReferenceContractVersion === 1) {
    const context = {
      org: d.org,
      date: form.getFieldValue('业务日期') || d.date,
      executionDate: state.accessDate,
      contractVersion: 1
    };
    return (
      <Select
        showSearch
        optionFilterProp="label"
        options={productionEquipmentChoices(state, d.org).map(e => {
          const reason = equipmentResourceBlock(state, e, context) || adaptationBlock(k, e.id);
          return {
            value: e.id,
            label: (e.name || e.id) + ' · ' + e.state + (reason ? ' · ' + reason : ''),
            disabled: !!reason
          };
        })}
      />
    );
  } // WP-FIX UI-09: production equipment only, shown by name
  if (k === '设备')
    return (
      <Select
        showSearch
        options={productionEquipmentChoices(state, d.org).map(e => ({
          value: e.id,
          label:
            (e.name || e.id) +
            ' · ' +
            e.state +
            (c === 'PLAN' && equipmentResourceBlock(state, e) ? ' · ' + equipmentResourceBlock(state, e) : ''),
          disabled: c === 'PLAN' && !!equipmentResourceBlock(state, e)
        }))}
      />
    ); // Legacy resource contract

  if (k === '批次' || k === '发出批次')
    return (
      <Select
        showSearch
        optionFilterProp="label"
        options={[...state.batches, ...(c === 'QC' ? state.arrivals || [] : [])].map(b => ({
          value: b.id,
          label: referenceLabel(b.id) + ' · ' + b.item + ' · ' + b.quality
        }))}
      />
    );
  if (docTypes[k])
    return (
      <Select
        allowClear
        showSearch
        placeholder="选择来源单据"
        options={docs
          .filter(
            d2 =>
              (d2.code === docTypes[k] ||
                (k === '来源批' && c === 'FIN' && d2.code === 'PLAN' && state.workOrders[d2.id]?.opening)) &&
              d2.status !== '已取消' &&
              (!(c === 'SRC' && k === '请购来源') ||
                (['已批准', '已完成'].includes(d2.status) &&
                  d2.org === d.org &&
                  remaining(state, d2).some(line => line.remaining > 0))) &&
              (k !== '处置单' || c !== 'LOSS' || (d2.status === '已完成' && d2.scrapValue != null))
          )
          .map(d2 => ({
            value: d2.id,
            label: (d2.legacyKey ? '期初工单 · ' + d2.legacyKey : d2.id) + ' · ' + businessName(d2)
          }))}
      />
    );
  if (c === 'MOV' && ['调出位置', '调入位置'].includes(k))
    return (
      <Select
        showSearch
        options={warehouseLocations(state, d.org, form.getFieldValue('业务日期') || d.date).map(value => ({
          value,
          label: value
        }))}
      />
    );
  if (options[k])
    return <Select allowClear showSearch options={masterOptions(k).map(value => ({value, label: value}))} />;
  if (isNarrative(k)) return <Input.TextArea autoSize={{minRows: 3, maxRows: 8}} placeholder={'请输入' + k} />;
  if (c === 'SET' && ['合同扣减', '让步扣减'].includes(k))
    return <InputNumber min={0} precision={2} className="full-control" />;
  if (['报告版本', '新报告版本'].includes(k)) return <InputNumber min={1} precision={0} className="full-control" />;
  if (k.includes('时间')) return <BusinessDate time />;
  if (numericField.test(k))
    return (
      <InputNumber
        min={0}
        precision={fieldPrecision(k, {type: /金额|单价|成本|费用|原值|价值|预算/.test(k) ? 'money' : 'number'})}
        className="full-control"
      />
    );
  if (
    k.includes('日期') ||
    ['有效期', '有效日期', '证照有效期', '检定有效期', '到期日', '截止日期', '交期', '承诺交期', '基准日'].includes(k)
  )
    return <BusinessDate />;
  return <Input allowClear />;
}
