import {hasComplianceContract, previewRegulatoryClassification} from './domain/compliance-configuration.mjs';
import {cleaningSavePatch} from './ui/draft-patches.mjs'; // WP-FIX AUD-1-ui-e2e-1/-9
import {prepareResourceRevision, resourceCandidates} from './domain/resource-references.mjs';
import {prepareMaterialRevision} from './domain/material-coding.mjs';
import {canAccess, moduleAllowed, operationAllowed, requireAccess, sameActor} from './ui/access.mjs';
import {hydrateDocuments} from './state/hydrate-documents.mjs';
import {storedState} from './state/page-load.mjs';
import {runTransaction} from './state/transaction.mjs';
// G-GAP-60 master-purchase: F-BP-N04/F-PRC-N04/F-SUP-N04 reviews, rule results (F-RM-N03, F-PRC-N03/N06, F-CMP-N03, F-CUS-N03) and F-CMP-N06 filings.
import {masterReviewTypes} from './domain/master-reviews.mjs';
import {equipmentResourceBlock as equipmentResourceReason} from './domain/resources.mjs';
import {orderEffectiveDate} from './domain/order-balance.mjs';
// G-GAP-60 F-REC-N05/N07, F-PLAN-N01, F-EXPORT-N05/N06: recipe countersign and release impact, demand summary, export receipts.
import {validationIssuesOf} from './domain/core.mjs';
import {jointSource} from './domain/cost-adjustments.mjs';
import {contractOrderPatch, contractPatchForExistingOrder} from './domain/contracts.mjs';
import {settlementReceiptRows} from './domain/purchasing.mjs';
import {readState, writeState, subscribeState} from './adapters/storage.mjs';
import {sessionStore, localStore, readJSON, writeJSON} from './ui/browser-storage.mjs';
import {readDraft, writeDraft, removeDraft, clearDrafts} from './state/draft-cache.mjs';
import {visibleState} from './domain/authorization.mjs';
import {resetDemo} from './demo-state.mjs';
import {
  extraPages,
  navigationGroups,
  groupFor,
  documentOwners,
  sidebarEntries,
  configSectionFor,
  ownerSection,
  nodeView
} from './navigation.mjs';
// G-GAP-60 production package: seed withdrawal, outsourcing, recovery, residue and workshop-receipt views.
import {hasCommercialConfigurationContract} from './domain/commercial-configuration.mjs';
import {closingChecks, activeProfitTransfer} from './domain/ledger.mjs';
// G-GAP-60 F-TANK / F-3PL / F-COUNT / F-STK document panels and field sources.
import {tankDraftOf} from './domain/tank.mjs';
import {externalReceiptLines} from './domain/third-party-storage.mjs';
import React, {useEffect, useState, useMemo, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {Button, Form, App as AntApp, Result, Badge, Popconfirm, Space} from 'antd';
import {DatabaseOutlined, LockOutlined} from '@ant-design/icons';
import {Theme, tokens} from '../../design-system/theme.jsx';
import {gatedCode} from './public-edition.mjs';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import {nodeProgress, actionFeedback} from './flow-progress.mjs';
import {userLabel, materialIdentityLabel, referencePathLabel} from './ui/display-format.mjs'; // WP-FIX UI-09 / UI-16
import {inheritHeaderDueDate} from './domain/page-business-rules.mjs'; // WP-FIX F7c
dayjs.locale('zh-cn');
if (typeof history !== 'undefined') history.scrollRestoration = 'manual';
import {
  KEY,
  users,
  schema,
  headers,
  lineDefaults,
  seed,
  baseQty,
  create,
  createEquipmentPreparationFromPlan,
  createSeedRequestFromPlan,
  save,
  command,
  editable,
  remaining,
  amount,
  recordError,
  effectiveUser,
  defaultShipmentBatch
} from './erp-store.mjs';
import './style.css';
import {modules, icons, go, writeDownload, businessName, initialFilters} from './shell/page-helpers.jsx'; // WP-04 R2-1
import {renderReferenceLabel, renderDocTable, renderListPage} from './views/ListView.jsx'; // WP-04 R2-3
import {renderHome, renderReview} from './views/HomeView.jsx'; // WP-04 R2-3
import {renderDataTable, renderVoucherTable} from './views/DataTables.jsx'; // WP-04 R2-3
import {renderQueryRows, renderQueryPage} from './views/QueryView.jsx'; // WP-04 R2-3
import {renderRecallPanel, renderTracePanel, renderClosePanel} from './views/QueryPanels.jsx'; // WP-04 R2-3
import {renderApproval, renderRecoverBlock} from './views/ApprovalView.jsx'; // WP-04 R2-3
import {renderException} from './views/ExceptionView.jsx'; // WP-04 R2-3
import {renderDetailPage} from './views/DetailView.jsx'; // WP-04 R2-3
import {renderExecuteBlock, renderActions} from './views/DetailActions.jsx'; // WP-04 R2-3
import {
  renderHistory,
  renderSourcingOrigin,
  renderRelated,
  renderEquipmentPreparation,
  renderMaterialImpactPanels,
  renderReleaseLocationNotice
} from './views/DetailSections.jsx'; // WP-04 R2-3
import {renderEditPage} from './views/EditView.jsx'; // WP-04 R2-3
import {renderResearchEditPage} from './views/ResearchEditView.jsx'; // WP-04 R2-3
import {renderMasterOptions, renderControl} from './views/edit/FieldControl.jsx'; // WP-04 R2-3
import {renderLineInput, renderLineFieldView} from './views/edit/LineInput.jsx'; // WP-04 R2-3
import {renderLineTable} from './views/edit/LineTable.jsx'; // WP-04 R2-3
import {renderAdaptationBlock, renderAttachmentView, renderFormField} from './views/edit/FormField.jsx'; // WP-04 R2-3
import {
  renderCompliancePanel,
  renderPartnerTradePanel,
  renderMaterialPanel,
  renderRoutePanel,
  renderResourcePanel
} from './views/panels/ConfigurationPanels.jsx'; // WP-04 R2-3
import {renderCommercialConfigurationPanel} from './views/panels/CommercialConfigurationPanel.jsx'; // WP-04 R2-3
import {
  renderWeighingReviewPanel,
  renderShipmentWeighingReviewPanel,
  renderShipmentGatePanel,
  renderRevenueApprovalBasisPanel,
  renderIssueReceiptPanel,
  renderProcessReviewPanel,
  renderProductionDeviationSourcePanel
} from './views/panels/ReviewPanels.jsx'; // WP-04 R2-3
import {
  renderMaterialReturnSource,
  renderReturnNotice,
  renderFinancePanel,
  renderFinishOutputBasis,
  renderDispositionClosurePanel
} from './views/panels/DocumentPanels.jsx'; // WP-04 R2-3
import {renderFinishSourceAllocationPanel} from './views/panels/FinishSourceAllocationPanel.jsx'; // WP-04 R2-3
import {
  renderProductionNotes,
  renderContainmentPanel,
  renderInventoryControl,
  renderCleaningPanel
} from './views/panels/ProductionPanels.jsx'; // WP-04 R2-3
import {renderNavigation} from './shell/Navigation.jsx'; // WP-04 R2-3
import {renderAppShell} from './shell/AppShell.jsx'; // WP-04 R2-3
// The stored state as commands use it: explicit load migrations only, each recorded in the audit (WP-FIX STATE-01).
// The load path lives in state/page-load.mjs so tests run the same code; this file only delegates to it.
function migrated(s) {
  return storedState(s, modules);
}
// The page view: drafts show blank fields they lack. It is never written back to storage (= pageView).
function hydrate(s) {
  s = migrated(s);
  return hydrateDocuments(s, modules);
}
async function load() {
  return hydrate(await readState(KEY));
}
async function loadStored() {
  return migrated(await readState(KEY));
}

function UI({initialState}) {
  const {message, modal} = AntApp.useApp();
  const [rawState, setState] = useState(initialState),
    [hash, setHash] = useState(location.hash),
    [userID, setUserID] = useState(localStore.get('cb-erp-user') || 'u1'),
    [search, setSearch] = useState(() => initialFilters().search || ''),
    [status, setStatus] = useState(() => initialFilters().status || '全部'),
    [navSearch, setNavSearch] = useState(''),
    [functionSearchOpen, setFunctionSearchOpen] = useState(false),
    [mobile, setMobile] = useState(false),
    [tools, setTools] = useState(false),
    [guide, setGuide] = useState(false),
    [selected, setSelected] = useState([]),
    [query, setQuery] = useState(new URLSearchParams(location.hash.split('?')[1] || '').get('batch') || ''),
    [dateFrom, setDateFrom] = useState(() => initialFilters().dateFrom || ''),
    [dateTo, setDateTo] = useState(() => initialFilters().dateTo || ''),
    [form] = Form.useForm(),
    [lines, setLines] = useState([]),
    [attachments, setAttachments] = useState([]),
    [request, setRequest] = useState(null),
    [reason, setReason] = useState(''),
    [capaEvidence, setCapaEvidence] = useState(''),
    [customerEvidence, setCustomerEvidence] = useState(''),
    [financialEvidence, setFinancialEvidence] = useState(''),
    [qualityEvidence, setQualityEvidence] = useState(''),
    [environmentEvidence, setEnvironmentEvidence] = useState(''),
    [quantities, setQuantities] = useState({}),
    [recallQty, setRecallQty] = useState(0),
    [dirty, setDirty] = useState(false),
    [editVersion, setEditVersion] = useState(0),
    [conflict, setConflict] = useState(false),
    [tab, setTab] = useState('summary'),
    [busy, setBusy] = useState(false),
    [lastError, setLastError] = useState(''),
    [validationIssues, setValidationIssues] = useState([]),
    [voucherDetail, setVoucherDetail] = useState(null);
  const user = useMemo(() => effectiveUser(rawState, users.find(u => u.id === userID) || users[0]), [rawState, userID]);
  const state = useMemo(() => visibleState(rawState, user), [rawState, user]);
  const reversalSource =
    voucherDetail?.reversalOf &&
    canAccess(user, [
      ['modules', () => 'VOUCH'],
      ['operations', () => 'read']
    ])
      ? state.vouchers.find(v => v.id === voucherDetail.reversalOf)
      : null;
  const canReset =
    user.role === '系统管理员' &&
    !user.scope &&
    !user.warehouses?.length &&
    canAccess(user, [
      ['modules', () => 'OPS'],
      ['operations', () => 'execute']
    ]);
  async function download(name, data, type) {
    try {
      requireAccess(rawState, user, 'export', null, c);
      if (data === rawState && (user.role !== '系统管理员' || user.scope || user.warehouses?.length))
        throw Error('完整备份需要未限制组织范围的演示管理员');
      writeDownload(name, data, type);
    } catch (e) {
      await saveFailure(e, 'export');
      message.error(e.message);
    }
  }
  const [c = 'HOME', v = 'L', routeID] = (hash.split('?')[0].replace(/^#\/?/, '') || 'HOME/L').split('/'),
    m = modules.find(m2 => m2.code === c),
    docs = Object.values(state.docs).filter(d => moduleAllowed(user, d.code)),
    id = routeID ? decodeURIComponent(routeID) : null,
    d = id ? state.docs[id] : null,
    invalid = id && (!d || d.code !== c),
    view = v.startsWith('N') ? 'D' : v,
    editableNow =
      d &&
      (editable(d)
        ? sameActor(d.maker, user.id) || (user.role === '系统管理员' && ['AUTH', 'MIG', 'EVENT'].includes(d.code))
        : d.status === '已批准' && ['执行员', '记账员'].includes(user.role) && !['PLAN', 'FIN', 'AR'].includes(d.code));
  const progress = d && m && !invalid ? nodeProgress(m, d, state) : null;
  const [codingPreview, setCodingPreview] = useState(null);
  const [resourcePreview, setResourcePreview] = useState(null);
  const [routePreview, setRoutePreview] = useState(null);
  const [cleaningDraft, setCleaningDraft] = useState({
    cleaningPreviousEvidence: null,
    cleaningPreview: null,
    cleaningActual: null
  });
  const [complianceDraft, setComplianceDraft] = useState({});
  const [partnerTradeDraft, setPartnerTradeDraft] = useState({});
  const [commercialDraft, setCommercialDraft] = useState({});
  const complianceValues = Form.useWatch(
    values =>
      Object.fromEntries(
        [
          '业务日期',
          '监管类别',
          '监管活动',
          '用途',
          '目标市场',
          '适用市场',
          '目的市场',
          '物料',
          '订单',
          '生效日期',
          '业务方向',
          '销售订单'
        ].map(key => [key, values[key]])
      ),
    form
  );
  const routeValues = Form.useWatch(
    values =>
      Object.fromEntries(
        ['业务日期', '产品', '路线版本', '路线模板', '配方版本', '生产路线', '工单'].map(key => [key, values[key]])
      ),
    form
  );
  const resourceValues = Form.useWatch(
    values =>
      Object.fromEntries(
        [
          '容量维度',
          '容量单位',
          '容积',
          '有效容量',
          '资源名称',
          '检定证书号',
          '证书版本',
          '规格依据',
          '生效日期',
          '设备',
          '产品',
          '计划数量',
          '毛重',
          '地磅编号',
          '毛重时间',
          '来源罐',
          '目标罐',
          '修正方法及版本'
        ].map(key => [key, values[key]])
      ),
    form
  );
  const materialCategory = Form.useWatch('存货分类', form);
  const transferMode = Form.useWatch('调拨用途', form);
  const mrbBatch = Form.useWatch('批次', form),
    mrbQty = Form.useWatch('处置数量', form),
    mrbReason = Form.useWatch('原因', form);
  const receiptType = Form.useWatch('回执类型', form),
    receiptCustodian = Form.useWatch('保管方', form),
    receiptSource = Form.useWatch('来源凭证', form); // F-3PL-N01
  const contractChoice = Form.useWatch('合同版本', form),
    contractDate = Form.useWatch('业务日期', form),
    contractDirection = Form.useWatch('合同方向', form);
  const researchProject = Form.useWatch('项目', form),
    researchProduct = Form.useWatch('产品', form),
    researchDate = Form.useWatch('业务日期', form);
  const watchedOrder = Form.useWatch('工单', form),
    watchedStrain = Form.useWatch('菌株', form),
    watchedSource = Form.useWatch('来源单', form); // G-GAP-60: SEED/OUT/RECOV choices follow their source
  const [batchResults, setBatchResults] = useState([]);
  const [countDraft, setCountDraft] = useState(null);
  const [countLocalSave, setCountLocalSave] = useState(null);
  const [materialImpactSelected, setMaterialImpactSelected] = useState('');
  const [materialImpactDecision, setMaterialImpactDecision] = useState('维持原版本');
  const [materialImpactReason, setMaterialImpactReason] = useState('');
  useEffect(() => {
    setCountDraft(
      d?.code === 'COUNT'
        ? {
            selection: structuredClone(d.countSelection || []),
            versions: structuredClone(d.countSelectionVersions || {}),
            ...(d.countIncludeZeroProduction ? {includeZeroProduction: true} : {})
          }
        : null
    );
  }, [d?.id, d?.version]);
  const [tankDraft, setTankDraft] = useState(null); // F-TANK-N01/N02: readings and concurrent flows edited with the draft
  useEffect(() => {
    setTankDraft(d?.code === 'TANK' ? tankDraftOf(d) : null);
  }, [d?.id, d?.version]);
  const [page, setPage] = useState(() => initialFilters().page || 1),
    filterMemory = useRef({code: c, search, status, page, dateFrom, dateTo});
  filterMemory.current = {code: c, search, status, page, dateFrom, dateTo};
  useEffect(() => {
    writeJSON(sessionStore, 'erp-list-' + c, {search, status, page, dateFrom, dateTo});
  }, [search, status, page, dateFrom, dateTo]);

  useEffect(() => {
    if (m && v.startsWith('N'))
      go(c, c === 'MOV' && d?.transfer ? 'D' : nodeView(m, v, {document: d, draft: !!d && editable(d)}), id);
  }, [c, v, id]);
  useEffect(() => {
    const fn = () => {
      const prior = filterMemory.current;
      const nextCode = (location.hash.replace(/^#\/?/, '') || 'HOME').split('/')[0];
      setHash(location.hash);
      requestAnimationFrame(() => {
        if (nextCode === 'HOME' && sessionStore.get('cb-erp-home-scroll')) {
          const restore = () => {
            if (!location.hash.startsWith('#/HOME/')) return;
            try {
              const saved = readJSON(sessionStore, 'cb-erp-home-scroll', {});
              window.scrollTo(0, saved.window || 0);
              document.querySelector('.ant-layout-content')?.scrollTo?.(0, saved.content || 0);
            } catch {
              window.scrollTo(0, 0);
            }
          };
          requestAnimationFrame(restore);
          setTimeout(() => {
            restore();
            sessionStore.remove('cb-erp-home-scroll');
          }, 160);
        } else {
          window.scrollTo(0, 0);
          document.querySelector('.ant-layout-content')?.scrollTo?.(0, 0);
        }
      });
      writeJSON(sessionStore, 'erp-list-' + prior.code, prior);
      const saved = readJSON(sessionStore, 'erp-list-' + nextCode, {});
      setSearch(saved.search || '');
      setStatus(saved.status || '全部');
      setPage(saved.page || 1);
      setDateFrom(saved.dateFrom || '');
      setDateTo(saved.dateTo || '');
      setSelected([]);
      setQuery(new URLSearchParams(location.hash.split('?')[1] || '').get('batch') || '');
      // Returning to a document restores the tab it was left on (e.g. 关联单据 after a drill-down).
      const savedTab = sessionStore.get('erp-tab-' + location.hash.split('?')[0]) || 'summary';
      setTab(savedTab);
      setDirty(false);
      setLastError('');
      setValidationIssues([]);
    };
    const unsubscribe = subscribeState(KEY, () =>
      load()
        .then(setState)
        .catch(e => setLastError(e.message))
    );
    window.addEventListener('hashchange', fn);

    return () => {
      window.removeEventListener('hashchange', fn);
      unsubscribe();
    };
  }, []);
  useEffect(() => {
    localStore.set('cb-erp-user', userID);
  }, [userID]);
  useEffect(() => {
    if (c !== 'VOUCH') return;
    const source = new URLSearchParams(hash.split('?')[1] || '').get('source');
    if (source) setVoucherDetail(state.vouchers.find(item => item.id === source) || null);
  }, [c, hash, state.vouchers]);
  // WP-FIX STATE-04 / STATE-08: drafts are bound to the data generation and the stored document, through guarded storage.
  const draftDoc = d && (rawState.docs[d.id] || d);
  function keepDraft(content) {
    if (d) writeDraft(sessionStore, rawState, draftDoc, content);
  }
  // A restore or reset seen from another tab (new data epoch) drops this tab's drafts as well.
  const epochSeen = useRef(rawState.dataEpoch);
  useEffect(() => {
    if (epochSeen.current === rawState.dataEpoch) return;
    epochSeen.current = rawState.dataEpoch;
    clearDrafts(sessionStore);
    setDirty(false);
  }, [rawState.dataEpoch]);
  useEffect(() => {
    if (!d) return;
    if (!['C', 'E'].includes(view)) {
      setLines(structuredClone(d.lines));
      setAttachments(d.attachments || []);
      return;
    }
    // WP-FIX STATE-04: a draft is reloaded only for the same data generation and the document it was started from.
    const {draft: cache2, conflict: draftConflict, discarded} = readDraft(sessionStore, rawState, draftDoc);
    if (discarded) message.info('业务数据已恢复、重置或替换，本单未保存的旧草稿已清除', 4);
    const valid = !!cache2;
    setEditVersion(cache2?.version || d.version);
    setConflict(draftConflict);
    form.resetFields();
    form.setFieldsValue(valid ? cache2.fields : {...d.fields, 业务日期: d.date});
    setLines(valid ? cache2.lines : structuredClone(d.lines));
    setAttachments((valid ? cache2.attachments : d.attachments) || []);
    setCodingPreview(
      valid
        ? cache2.codingPreview || d.codingPreview || d.materialPreview || null
        : d.codingPreview || d.materialPreview || null
    );
    setResourcePreview(valid ? cache2.resourcePreview || d.resourcePreview || null : d.resourcePreview || null);
    setRoutePreview(valid ? cache2.routePreview || d.routePreview || null : d.routePreview || null);
    setComplianceDraft(
      valid
        ? cache2.complianceDraft || {}
        : {
            licenseEvidence: d.licenseEvidence || [],
            compliancePreview: d.compliancePreview || null,
            regulatoryClassificationPreview: d.regulatoryClassificationPreview || null
          }
    );
    setPartnerTradeDraft(
      valid
        ? cache2.partnerTradeDraft || {}
        : {partnerTradeScope: d.partnerTradeScope || null, partnerTradePreview: d.partnerTradePreview || null}
    );
    setCommercialDraft(
      valid
        ? cache2.commercialDraft || {}
        : {
            pricePolicyPreview: d.pricePolicyPreview || null,
            commercialExceptionReason: d.commercialExceptionReason || '',
            outsourcingTerms: d.outsourcingTerms || null
          }
    );
    const cleaningBase = {
      cleaningPreviousEvidence: d.cleaningPreviousEvidence || null,
      cleaningPreview: d.cleaningPreview || d.cleaningRequirement || null,
      cleaningActual: d.cleaningActual || d.cleaningRequirement?.actual || null
    };
    setCleaningDraft(
      d.cleaningContractVersion === 1 && !editable(d)
        ? {cleaningActual: cleaningBase.cleaningActual}
        : valid
          ? cache2.cleaningDraft || cleaningBase
          : cleaningBase
    );
    setDirty(!!valid);
  }, [d?.id, d?.version, view, rawState.dataEpoch]);
  function cache(nextLines = lines, nextAttachments = attachments) {
    if (d) {
      const nextCommercialDraft =
        ['PRC', 'SRC', 'PO', 'SO'].includes(c) && commercialDraft.pricePolicyPreview
          ? {...commercialDraft, pricePolicyPreview: null}
          : commercialDraft;
      if (nextCommercialDraft !== commercialDraft) setCommercialDraft(nextCommercialDraft);
      keepDraft({
        version: editVersion || d.version,
        fields: form.getFieldsValue(true),
        lines: nextLines,
        attachments: nextAttachments,
        codingPreview,
        resourcePreview,
        routePreview,
        complianceDraft,
        partnerTradeDraft,
        commercialDraft: nextCommercialDraft,
        cleaningDraft
      });
      setDirty(true);
    }
  }
  async function saveFailure(error, operation) {
    try {
      const previous = await loadStored(),
        failed = recordError(previous, d?.id, user, error.message, operation);
      await writeState(KEY, failed, {expectedRevision: previous.revision});
      setState(hydrateDocuments(failed, modules));
    } catch (recordFailure) {
      setLastError(error.message + '；错误记录未保存：' + recordFailure.message);
    }
  }
  const transacting = useRef(false);
  const previousDueDate = useRef(null); // WP-FIX UI-11: the header 需求日期 the lines last followed
  async function transact(fn, operation) {
    // A repeated click while a transaction is still running is ignored instead of repeating the action.
    if (transacting.current) return false;
    transacting.current = true;
    setBusy(true);
    setLastError('');
    setValidationIssues([]);
    let result = false;
    const run = async () => {
      try {
        const {state: next} = await runTransaction(
          {read: loadStored, write: (value, options) => writeState(KEY, value, options)},
          fn
        );
        setState(hydrateDocuments(next, modules));
        setValidationIssues([]);
        result = true;
      } catch (e) {
        setLastError(e.message);
        const issues = validationIssuesOf(e, {
          headerFields: [...(m?.fields || []), ...(m?.executionFields || [])],
          lineFields: schema[m?.kind] || []
        });
        setValidationIssues(issues);
        if (['C', 'E'].includes(view)) {
          const headerIssues = issues.filter(issue => issue.scope === 'header' && issue.field);
          if (headerIssues.length)
            form.setFields(headerIssues.map(issue => ({name: issue.field, errors: [issue.message]})));
          const first = issues[0];
          if (first?.scope === 'header' && first.field) form.scrollToField(first.field, {block: 'center'});
          else if (first?.scope === 'line')
            requestAnimationFrame(() =>
              document
                .querySelector(`[data-line-field="${first.line}-${first.field || ''}"]`)
                ?.scrollIntoView({block: 'center'})
            );
        }
        await saveFailure(e, operation);
        message.error(e.message, 6);
      }
    };
    try {
      if (navigator.locks) await navigator.locks.request(KEY, run);
      else await run();
    } finally {
      transacting.current = false;
      setBusy(false);
    }
    return result;
  }
  async function createDoc() {
    let created;
    const ok = await transact(s => {
      const r = create(s, modules, c, user);
      created = r.id;
      return r.s;
    }, 'create');
    if (ok) go(c, 'C', created);
  }
  function formChanged(changed) {
    setValidationIssues([]);
    if (c === 'PLAN' && Object.hasOwn(changed, '产品')) form.setFieldsValue({物料身份: undefined}); // WP-FIX AUD-1-master-org-integration-3: identities belong to the product
    if (c === 'CREDIT' && Object.hasOwn(changed, '订单')) {
      form.setFieldsValue({保障方式: state.docs[changed.订单]?.fields['结算方式'] || ''});
      cache();
      return;
    } // F-CREDIT-N02: read from the order
    if (c === 'STK' && Object.hasOwn(changed, '批次')) {
      const b = state.batches.find(row => row.id === changed.批次);
      form.setFieldsValue({货主: b ? b.owner || '本法人' : '', 位置: b?.location || '', 限定客户: b?.customer || ''});
      cache();
      return;
    } // F-STK-N02: scope read from the lot
    if (c === '3PL' && ['回执类型', '保管方', '来源凭证'].some(key => Object.hasOwn(changed, key))) {
      if (!Object.hasOwn(changed, '来源凭证')) form.setFieldsValue({来源凭证: undefined});
      const next = externalReceiptLines(state, {...d, fields: {...d.fields, ...form.getFieldsValue(true)}});
      setLines(next);
      cache(next);
      return;
    } // F-3PL-N01: lines come from the source document
    if (c === 'LOSS' && changed.处置单) {
      const source = state.docs[changed.处置单];
      if (source?.scrapValue != null) {
        form.setFieldsValue({
          批次: source.fields.批次,
          账面金额: source.scrapValue / 100,
          调整金额: source.scrapValue / 100,
          残值: 0,
          赔偿: 0
        });
        const next = [
          {id: 'L1', batch: source.fields.批次, book: source.scrapValue / 100, salvage: 0, compensation: 0}
        ];
        setLines(next);
        cache(next);
        return;
      }
    }
    if (c === 'JOINT' && changed.工单) {
      try {
        const source = jointSource(state, changed.工单, (form.getFieldValue('业务日期') || d.date).slice(0, 7));
        const next = source.outputs.map((o, i) => ({
          id: 'L' + (i + 1),
          batch: o.batch,
          item: state.batches.find(b => b.id === o.batch)?.item,
          qty: o.qty,
          price: 20,
          classification: '联产品',
          recovery: 0,
          allocated: 0
        }));
        form.setFieldsValue({联合批: changed.工单, 联合成本: source.total / 100, 回收价值: 0});
        setLines(next);
        cache(next);
        return;
      } catch (e) {
        setLastError(e.message);
        cache();
        return;
      }
    }

    if (c === 'PR' && Object.hasOwn(changed, '需求日期')) {
      const next = inheritHeaderDueDate(
        lines,
        previousDueDate.current?.id === d.id ? previousDueDate.current.value : d.fields['需求日期'],
        changed['需求日期']
      );
      previousDueDate.current = {id: d.id, value: changed['需求日期']};
      setLines(next);
      cache(next);
      return;
    } // WP-FIX UI-11
    if (['PO', 'SO'].includes(c) && changed['合同版本']) {
      try {
        const patch = contractPatchForExistingOrder(
          state,
          {...d, fields: {...d.fields, ...form.getFieldsValue(true)}, lines},
          changed['合同版本'],
          form.getFieldValue('业务日期') || d.date
        );
        form.setFieldsValue(patch.fields);
        setLines(patch.lines);
        setLastError('');
        cache(patch.lines);
      } catch (e) {
        setLastError(e.message);
        cache();
      }
      return;
    }
    if (c === 'SRC' && Object.hasOwn(changed, '请购来源')) {
      const next = lines.map(line => ({...line, sourceLine: '', sourceDocument: ''}));
      setLines(next);
      cache(next);
      return;
    }
    if (c === 'SET' && Object.hasOwn(changed, '收货单')) {
      const receipt = state.docs[changed['收货单']];
      const available =
        receipt?.code === 'RCV'
          ? settlementReceiptRows(state, {...d, fields: {...d.fields, '收货单': receipt.id}, lines: []})
          : [];
      const next = (receipt?.lines || []).flatMap(source => {
        const balance = available.find(row => row.line === source.id)?.available || 0;
        return balance > 0
          ? [
              {
                ...lineDefaults(m.kind),
                ...source,
                id: source.id,
                receiptLine: source.id,
                item: source.item,
                unit: source.unit || 'kg',
                qty: balance,
                price: source.price,
                qualityDisposition: '',
                adjust: 0,
                deductionIndicator: '',
                deductionStart: 0,
                deductionQty: 0,
                termsVersion: receipt?.fields?.['质价条款'] || receipt?.fields?.['合同版本'] || '',
                deductionReason: ''
              }
            ]
          : [];
      });
      form.setFieldsValue({
        '处置方式': '正常结算',
        '限定客户': '',
        '币种': receipt?.fields?.['币种'] || 'CNY',
        '汇率': receipt?.fields?.['汇率'] || 1,
        '让步扣减': 0
      });
      setLines(next);
      cache(next);
      return;
    }
    // F-RCV-N01: the receipt batch shown here is a preview from the document date; save() generates or keeps the real one.
    const key = {PO: '请购来源', RCV: '采购订单', SHIP: '销售订单'}[c],
      parent = key && changed[key] ? state.docs[changed[key]] : null;
    if (parent) {
      const source = remaining(
        {...state, docs: Object.fromEntries(Object.entries(state.docs).filter(([key2]) => key2 !== d.id))},
        parent
      ).filter(l => l.remaining > 0);
      const next = source.map(l => ({
        ...lineDefaults(m.kind),
        ...l,
        qty: l.remaining,
        sourceLine: l.id,
        ...(c === 'RCV'
          ? {
              batch:
                'RM' +
                String(form.getFieldValue('业务日期') || d.date).replaceAll('-', '') +
                '-' +
                d.id.split('-').at(-1) +
                '-' +
                l.id,
              location: '待检区 A-02'
            }
          : c === 'SHIP'
            ? {
                batch: defaultShipmentBatch(
                  state,
                  parent,
                  l.item,
                  Number(l.remaining) * (Number(l.unitFactor) || 1),
                  form.getFieldValue('业务日期') || d.date
                ),
                weight: ''
              }
            : {})
      }));
      setLines(next);
      const f = parent.fields;
      form.setFieldsValue(
        Object.fromEntries(
          ['供应商', '客户', '币种', '汇率', '收货模式', '合同版本', '付款条件', '质价条款', '用途']
            .filter(k => f[k] != null)
            .map(k => [k, f[k]])
        )
      );
      cache(next);
    } else cache();
  }
  async function saveDoc() {
    let countSaveReceipt;
    const ok = await transact(s => {
      const next = save(
        s,
        modules,
        d.id,
        {
          fields: form.getFieldsValue(true),
          lines,
          attachments,
          ...(c === 'TANK' && tankDraft ? {tank: tankDraft} : {}),
          ...(c === 'COUNT' && countDraft ? {count: countDraft} : {}),
          ...(c === 'MD'
            ? {codingPreview}
            : ['PR', 'PO', 'SO', 'PLAN'].includes(c)
              ? {materialPreview: codingPreview}
              : {}),
          ...(['PLAN', 'EQ', 'RCV', 'SHIP', 'TANK'].includes(c) ? {resourcePreview} : {}),
          ...(['REC', 'PLAN'].includes(c) ? {routePreview} : {}),
          ...(c === 'EQ' && d.cleaningContractVersion === 1 ? cleaningSavePatch(d, cleaningDraft) : {}),
          ...(hasComplianceContract(state, d) ? complianceDraft : {}),
          ...(d.partnerTradeContractVersion === 1 ? partnerTradeDraft : {}),
          ...(hasCommercialConfigurationContract(d) ? commercialDraft : {})
        },
        user,
        editVersion || d.version
      );
      if (
        c === 'COUNT' &&
        s.docs[d.id]?.countBlind?.stage === '范围准备' &&
        next.docs[d.id]?.countBlind?.stage === '范围准备'
      )
        countSaveReceipt = {
          document: d.id,
          user: user.id,
          fromVersion: s.docs[d.id].version,
          toVersion: next.docs[d.id].version
        };
      return next;
    }, 'save'); // F-TANK-N01: readings saved with the draft
    if (ok) {
      if (countSaveReceipt) setCountLocalSave(countSaveReceipt);
      removeDraft(sessionStore, d.id);
      setDirty(false);
      message.success('已保存');
    }
    return ok;
  }
  async function perform(type, values = {}) {
    if (type === 'execute' && c === 'EQ' && d.cleaningContractVersion === 1 && !values.requestId)
      values = {...values, requestId: crypto.randomUUID()};
    let error;
    let generatedChild;
    let revisionOrder;
    let resultState;
    let created = [];
    const ok = await transact(s => {
      let next = s;
      try {
        let savedBeforeCommand = false;
        if (
          ['submit', 'execute'].includes(type) &&
          editableNow &&
          ['C', 'E'].includes(view) &&
          !(type === 'execute' && c === 'COUNT' && d.countContractVersion === 1)
        ) {
          next = save(
            next,
            modules,
            d.id,
            {
              fields: form.getFieldsValue(true),
              lines,
              attachments,
              ...(c === 'TANK' && tankDraft ? {tank: tankDraft} : {}),
              ...(c === 'COUNT' && countDraft ? {count: countDraft} : {}),
              ...(c === 'MD'
                ? {codingPreview}
                : ['PR', 'PO', 'SO', 'PLAN'].includes(c)
                  ? {materialPreview: codingPreview}
                  : {}),
              ...(['PLAN', 'EQ', 'RCV', 'SHIP', 'TANK'].includes(c) ? {resourcePreview} : {}),
              ...(['REC', 'PLAN'].includes(c) ? {routePreview} : {}),
              ...(c === 'EQ' && d.cleaningContractVersion === 1 ? cleaningSavePatch(d, cleaningDraft) : {}),
              ...(hasComplianceContract(state, d) ? complianceDraft : {}),
              ...(d.partnerTradeContractVersion === 1 ? partnerTradeDraft : {}),
              ...(hasCommercialConfigurationContract(d) ? commercialDraft : {})
            },
            user,
            editVersion || d.version
          ); // F-TANK-N02: submitted with its readings
          savedBeforeCommand = true;
        }
        const result = command(
          next,
          modules,
          d.id,
          type,
          user,
          values,
          savedBeforeCommand
            ? next.docs[d.id].version
            : values.countDraftVersion !== undefined
              ? values.countDraftVersion
              : d.version
        );
        generatedChild = values.requestId && result.docs[d.id]?.transferRequests?.[values.requestId]?.child;
        revisionOrder = result.docs[d.id]?.orderDispatch?.revisionId;
        resultState = result;
        created = Object.keys(result.docs).filter(key => !s.docs[key]);
        return result;
      } catch (e) {
        error = e;
        throw e;
      }
    }, type);
    if (ok) {
      removeDraft(sessionStore, d.id);
      setDirty(false);
      setRequest(null);
      const nextDoc = resultState?.docs[revisionOrder || generatedChild || d.id],
        nextProgress =
          nextDoc &&
          nodeProgress(
            modules.find(x => x.code === nextDoc.code),
            nextDoc,
            resultState
          );
      message.success(
        actionFeedback(
          {
            submit: '已提交审核',
            approve: '审核通过',
            reject: '已驳回',
            reviewCalibration: '检定及标定版本复核已确认',
            submitWeighing: '称量记录已提交复核',
            reviewWeighing: '称量复核已确认',
            reviewProcessDeviation: '过程偏差已登记，将隔离转序并建立质量处置',
            rejectWeighing: '称量记录已退回',
            submitShipmentWeighing: '装车计量已提交复核',
            reviewShipmentWeighing: '装车计量复核已确认',
            rejectShipmentWeighing: '装车计量记录已退回',
            reviewShipmentGate: '门岗已复核放行',
            returnShipmentGate: '已转待卸回',
            confirmShipmentUnloadReturn: '原批次卸回及成本冲回已完成',
            submitProcess: '过程记录已提交确认',
            reviewProcess: '过程记录与转序已确认',
            rejectProcess: '过程记录已退回',
            confirmIssueReceipt: '领料签收已确认',
            closeDisposition: '质量处置已复核关闭',
            execute: m.action + '成功',
            sendPO: '已模拟发送批准版本',
            confirmPO: revisionOrder ? '供方差异已记录并建立修订草稿' : '供方确认已登记',
            cancel: '已取消',
            acceptPreparation: '执行准备任务已接收',
            returnPreparation: '已退回计划',
            recover: '异常已恢复',
            deactivate: '主数据已停用，新业务不可再引用',
            reviseSettlement: '结算已修订，替代版本待送审',
            receiveOutsourcing: '委外余料收回已登记'
          }[type] || '处理成功',
          created,
          nextProgress
        )
      );
      const targetCode = generatedChild && (c === 'SRC' ? values.target || 'PO' : {PR: 'PO', PO: 'RCV', SO: 'SHIP'}[c]);
      if (type === 'reviewSourcing' || masterReviewTypes.includes(type)) return ok;
      if (revisionOrder) go('PO', 'D', revisionOrder);
      else go(targetCode || c, 'D', generatedChild || d.id);
    }
    return ok;
  }
  function ask(type, title2) {
    setLastError('');
    setReason('');
    setCapaEvidence('');
    setCustomerEvidence('');
    setFinancialEvidence('');
    setQualityEvidence('');
    setEnvironmentEvidence('');
    setRecallQty(0);
    if (type === 'execute' && ['PR', 'PO', 'SO', 'SRC'].includes(c))
      setQuantities(Object.fromEntries(remaining(state, d).map(l => [l.id, l.remaining])));
    if (type === 'confirmPO') setQuantities(Object.fromEntries(d.lines.map(line => [line.id, Number(line.qty)])));
    setRequest({
      type,
      target: 'PO',
      title: title2,
      requestId: crypto.randomUUID(),
      handoffDate: d
        ? [
            state.accessDate || d.date,
            orderEffectiveDate(state, d),
            d.orderDispatch?.sentOn || d.date,
            d.orderDispatch?.confirmation?.confirmedOn || d.date
          ]
            .sort()
            .at(-1)
        : '',
      reviewedAt: '',
      confirmedDate: type === 'confirmPO' ? d.fields['承诺交期'] || d.date : '',
      sealNumber: '',
      releaseNumber: ''
    });
  }
  function reset() {
    modal.confirm({
      title: '重置演示数据',
      content: '本浏览器中的单据、附件和操作记录将恢复初始样例。建议先导出数据。',
      okText: '重置',
      cancelText: '保留',
      onOk: async () => {
        const resetOK = await transact(previous => resetDemo(previous, modules, user), 'reset');
        if (!resetOK) throw Error('重置未完成，原有数据已保留');
        clearDrafts(sessionStore);
        for (const key of sessionStore.keys()) if (key.startsWith('cb-erp-view-v13:')) sessionStore.remove(key);
        go();
        setTools(false);
      }
    });
  }
  const currentGroup = groupFor(c),
    allNames = {
      ...Object.fromEntries(modules.map(m => [m.code, m.name])),
      ...Object.fromEntries(Object.entries(extraPages).map(([k, v]) => [k, v.name]))
    };
  const owner = documentOwners[c],
    params = new URLSearchParams(hash.split('?')[1] || ''),
    configSection =
      params.get('section') || configSectionFor(state.configuration.find(r => r.id === params.get('source'))?.type);
  const activeMenu =
    c === 'CFG' && configSection
      ? 'CFG:' + configSection
      : owner && moduleAllowed(user, owner)
        ? owner === 'CFG'
          ? 'CFG:' + ownerSection[c]
          : owner
        : c;
  const searchable = {...allNames};
  const menuGroups = navigationGroups
    .map(g => ({
      key: g.name,
      label: g.name,
      icon: icons[g.name],
      children: sidebarEntries(
        g,
        code =>
          canAccess(user, [
            ['modules', () => code],
            ['operations', () => 'read']
          ]),
        '',
        searchable
      ).map(entry => ({
        ...entry,
        title: entry.label,
        label: gatedCode(entry.code) ? (
          <Space size={tokens.layout.gapTight}>
            {entry.label}
            <LockOutlined aria-label="完整版功能" />
          </Space>
        ) : (
          entry.label
        )
      }))
    }))
    .filter(g => g.children.length);
  const menuEntries = menuGroups.flatMap(g => g.children);
  const functionSearchInput = useRef(null);
  const searchGroups = navSearch.trim()
    ? navigationGroups
        .map(g => ({
          key: g.name,
          type: 'group',
          label: g.name,
          children: sidebarEntries(
            g,
            code =>
              canAccess(user, [
                ['modules', () => code],
                ['operations', () => 'read']
              ]),
            navSearch,
            searchable
          ).map(entry => ({...entry, title: entry.label}))
        }))
        .filter(g => g.children.length)
    : [];
  if (
    navSearch.trim() &&
    '经营驾驶舱'.includes(navSearch.trim()) &&
    canAccess(user, [
      ['modules', () => 'DASH'],
      ['operations', () => 'read']
    ])
  )
    searchGroups.unshift({
      key: 'dashboard',
      type: 'group',
      label: '经营总览',
      children: [{key: 'DASH', code: 'DASH', label: '经营驾驶舱'}]
    });
  const searchEntries = searchGroups.flatMap(g => g.children);
  const closeFunctionSearch = () => {
    setFunctionSearchOpen(false);
    setNavSearch('');
  };
  const openSearchResult = key => {
    const entry = searchEntries.find(e => e.key === key);
    if (entry) {
      go(entry.code, entry.view || 'L');
      closeFunctionSearch();
      setMobile(false);
    }
  };
  const [openGroups, setOpenGroups] = useState([currentGroup || '采购管理']);
  useEffect(() => {
    if (currentGroup) setOpenGroups(keys => [...new Set([...keys, currentGroup])]);
  }, [currentGroup]);
  const visibleDocs = docs.filter(
    x =>
      (!user.scope || x.org === user.scope) &&
      (!m || x.code === m.code) &&
      (!search || (x.id + businessName(x)).includes(search)) &&
      (status === '全部' || x.status === status)
  );
  function referenceLabel(value) {
    return renderReferenceLabel(ctx, value);
  }
  function docTable(rows, selection = false) {
    return renderDocTable(ctx, rows, selection);
  }
  function executeBlock() {
    return renderExecuteBlock(ctx);
  }
  async function reviseMaterial() {
    let created;
    const ok = await transact(s => {
      const result = create(s, modules, 'MD', user);
      created = result.id;
      prepareMaterialRevision(result.s, d.id, result.s.docs[created]);
      return result.s;
    }, 'createMaterialRevision');
    if (ok) go('MD', 'C', created);
  }
  function compliancePanel(readOnly = false) {
    return renderCompliancePanel(ctx, readOnly);
  }
  function partnerTradePanel(readOnly = false) {
    return renderPartnerTradePanel(ctx, readOnly);
  }
  function commercialConfigurationPanel(readOnly = false) {
    return renderCommercialConfigurationPanel(ctx, readOnly);
  }
  function materialPanel(readOnly = false) {
    return renderMaterialPanel(ctx, readOnly);
  }
  async function reviseResource() {
    let created;
    const ok = await transact(s => {
      const result = create(s, modules, 'RM', user);
      created = result.id;
      prepareResourceRevision(result.s, d.id, result.s.docs[created]);
      return result.s;
    }, 'createResourceRevision');
    if (ok) go('RM', 'C', created);
  }
  function adaptationBlock(field, value) {
    return renderAdaptationBlock(ctx, field, value);
  }
  function routePanel(readOnly = false) {
    return renderRoutePanel(ctx, readOnly);
  }
  function resourcePanel(readOnly = false) {
    return renderResourcePanel(ctx, readOnly);
  }
  function masterOptions(k) {
    return renderMasterOptions(ctx, k);
  }
  const equipmentResourceBlock = (
    current,
    equipment,
    context = {org: d?.org, date: form.getFieldValue('业务日期') || d?.date, executionDate: current.accessDate}
  ) => equipmentResourceReason(current, equipment, context);
  function control(k) {
    return renderControl(ctx, k);
  }
  function lineInput(l, k, label, type, index, readOnly) {
    return renderLineInput(ctx, l, k, label, type, index, readOnly);
  }
  function lineFieldView(content, index, field) {
    return renderLineFieldView(ctx, content, index, field);
  }
  function lineTable(readOnly = false, records = lines) {
    return renderLineTable(ctx, readOnly, records);
  }
  function attachmentView(readOnly, scope = '单据附件') {
    return renderAttachmentView(ctx, readOnly, scope);
  }
  function formField(k, ro, base = false) {
    return renderFormField(ctx, k, ro, base);
  }
  function discardLocal() {
    modal.confirm({
      title: '放弃本页未保存修改？',
      content: '保留已保存版本，清除当前窗口的本地输入。',
      okText: '读取最新版本',
      cancelText: '继续保留',
      onOk: () => {
        removeDraft(sessionStore, d.id);
        form.setFieldsValue({...d.fields, 业务日期: d.date});
        setLines(structuredClone(d.lines));
        setAttachments(d.attachments || []);
        setEditVersion(d.version);
        setConflict(false);
        setDirty(false);
        setLastError('');
        setValidationIssues([]);
      }
    });
  }
  function materialReturnSource() {
    return renderMaterialReturnSource(ctx);
  }
  function returnNotice() {
    return renderReturnNotice(ctx);
  }
  function weighingReviewPanel() {
    return renderWeighingReviewPanel(ctx);
  }
  function shipmentWeighingReviewPanel() {
    return renderShipmentWeighingReviewPanel(ctx);
  }
  function shipmentGatePanel() {
    return renderShipmentGatePanel(ctx);
  }
  function revenueApprovalBasisPanel() {
    return renderRevenueApprovalBasisPanel(ctx);
  }
  function issueReceiptPanel() {
    return renderIssueReceiptPanel(ctx);
  }
  function processReviewPanel() {
    return renderProcessReviewPanel(ctx);
  }
  function productionDeviationSourcePanel() {
    return renderProductionDeviationSourcePanel(ctx);
  }
  function financePanel() {
    return renderFinancePanel(ctx);
  }
  function finishOutputBasis() {
    return renderFinishOutputBasis(ctx);
  }
  function finishSourceAllocationPanel(readOnly = false, records = lines) {
    return renderFinishSourceAllocationPanel(ctx, readOnly, records);
  }
  function dispositionClosurePanel() {
    return renderDispositionClosurePanel(ctx);
  }
  function researchEditPage() {
    return renderResearchEditPage(ctx);
  }
  function productionNotes() {
    return renderProductionNotes(ctx);
  }
  function containmentPanel(edit = false) {
    return renderContainmentPanel(ctx, edit);
  }
  function inventoryControl(mode) {
    return renderInventoryControl(ctx, mode);
  }
  function cleaningPanel(readOnly = false) {
    return renderCleaningPanel(ctx, readOnly);
  }
  function editPage() {
    return renderEditPage(ctx);
  }
  function history() {
    return renderHistory(ctx);
  }
  function sourcingOrigin() {
    return renderSourcingOrigin(ctx);
  }
  function related() {
    return renderRelated(ctx);
  }
  function actions() {
    return renderActions(ctx);
  }
  async function openEquipmentPreparation() {
    const equipment = state.equipment.find(row => row.id === d.fields['设备']);
    const existing = Object.values(state.docs).find(
      row =>
        row.code === 'EQ' &&
        row.source === d.id &&
        !['已完成', '已取消', '已失效'].includes(row.status) &&
        (row.sourceSnapshot?.useRevision || 0) === (equipment?.useRevision || 0)
    );
    if (existing) {
      go('EQ', 'D', existing.id);
      return;
    }
    let created;
    const ok = await transact(s => {
      const result = createEquipmentPreparationFromPlan(s, modules, d.id, user);
      created = result.id;
      return result.s;
    }, 'create');
    if (ok) go('EQ', 'C', created);
  }
  // F-SEED-N01: open the seed withdrawal of an approved fermentation plan, creating its draft once.
  async function openSeedRequest(existing) {
    if (existing) {
      go('SEED', editable(existing) && sameActor(existing.maker, user.id) ? 'C' : 'D', existing.id);
      return;
    }
    let created;
    const ok = await transact(s => {
      const result = createSeedRequestFromPlan(s, modules, d.id, user);
      created = result.id;
      return result.s;
    }, 'create');
    if (ok) go('SEED', 'C', created);
  }
  function equipmentPreparation() {
    return renderEquipmentPreparation(ctx);
  }
  function materialImpactPanels() {
    return renderMaterialImpactPanels(ctx);
  }
  function detailPage() {
    return renderDetailPage(ctx);
  }
  function releaseLocationNotice() {
    return renderReleaseLocationNotice(ctx);
  }
  function approval() {
    return renderApproval(ctx);
  }
  function recoverBlock() {
    return renderRecoverBlock(ctx);
  }
  function exception() {
    return renderException(ctx);
  }
  function dataTable(rows, cols) {
    return renderDataTable(ctx, rows, cols);
  }
  function voucherTable(rows, select = true) {
    return renderVoucherTable(ctx, rows, select);
  }
  function queryRows() {
    return renderQueryRows(ctx);
  }
  function queryPage() {
    return renderQueryPage(ctx);
  }
  function recallPanel(rc) {
    return renderRecallPanel(ctx, rc);
  }
  function tracePanel(batchID) {
    return renderTracePanel(ctx, batchID);
  }
  function closePanel() {
    return renderClosePanel(ctx);
  }
  function listPage() {
    return renderListPage(ctx);
  }
  function home() {
    return renderHome(ctx);
  }
  function review() {
    return renderReview(ctx);
  }
  const title = m
    ? view === 'Q'
      ? m.name + '台账'
      : !d
        ? m.name
        : view === 'C'
          ? (c === 'RD' && d.status === '已完成' ? '查看' : '编辑') + m.name
          : view === 'A'
            ? '审核' + m.name
            : view === 'E'
              ? c === 'MOV' && d?.transfer
                ? '调拨接收与差异处理'
                : m.action
              : view === 'X'
                ? '异常处理'
                : m.name + '详情'
    : '';
  const validationDescription =
    validationIssues.length > 1 ? (
      <ul className="validation-summary">
        {validationIssues.map((issue, index) => (
          <li key={`${issue.scope}-${issue.field || issue.line || index}-${index}`}>{issue.message}</li>
        ))}
      </ul>
    ) : undefined;
  const roleCanCreate = user.role === '经办员' || (user.role === '系统管理员' && ['AUTH', 'MIG', 'EVENT'].includes(c));
  const canCreateDocument =
    roleCanCreate &&
    canAccess(user, [
      ['modules', () => c],
      ['operations', () => 'create']
    ]);
  const createDisabledReason = !roleCanCreate
    ? `当前岗位为${user.role}，该业务单据由经办员新建。`
    : !operationAllowed(user, 'create')
      ? '当前账号没有该模块的新建权限。'
      : '当前岗位没有该模块权限。';
  const ctx = {
    actions,
    activeMenu,
    adaptationBlock,
    allNames,
    approval,
    ask,
    attachmentView,
    attachments,
    batchResults,
    busy,
    c,
    cache,
    canCreateDocument,
    canReset,
    capaEvidence,
    cleaningDraft,
    cleaningPanel,
    closeFunctionSearch,
    closePanel,
    codingPreview,
    commercialConfigurationPanel,
    commercialDraft,
    complianceDraft,
    compliancePanel,
    complianceValues,
    configSection,
    conflict,
    containmentPanel,
    contractChoice,
    contractDate,
    contractDirection,
    control,
    countDraft,
    countLocalSave,
    createDisabledReason,
    createDoc,
    currentGroup,
    customerEvidence,
    d,
    dataTable,
    dateFrom,
    dateTo,
    detailPage,
    dirty,
    discardLocal,
    dispositionClosurePanel,
    docTable,
    docs,
    download,
    editPage,
    editVersion,
    editableNow,
    environmentEvidence,
    equipmentPreparation,
    equipmentResourceBlock,
    exception,
    executeBlock,
    financePanel,
    financialEvidence,
    finishOutputBasis,
    finishSourceAllocationPanel,
    form,
    formChanged,
    formField,
    functionSearchInput,
    functionSearchOpen,
    guide,
    hash,
    history,
    home,
    id,
    invalid,
    inventoryControl,
    issueReceiptPanel,
    keepDraft,
    lastError,
    lineFieldView,
    lineInput,
    lineTable,
    lines,
    listPage,
    m,
    masterOptions,
    materialImpactDecision,
    materialImpactPanels,
    materialImpactReason,
    materialImpactSelected,
    materialPanel,
    materialReturnSource,
    menuEntries,
    menuGroups,
    message,
    mobile,
    mrbBatch,
    mrbQty,
    mrbReason,
    navSearch,
    openEquipmentPreparation,
    openGroups,
    openSearchResult,
    openSeedRequest,
    owner,
    page,
    partnerTradeDraft,
    partnerTradePanel,
    perform,
    processReviewPanel,
    productionDeviationSourcePanel,
    productionNotes,
    progress,
    qualityEvidence,
    quantities,
    query,
    queryPage,
    queryRows,
    rawState,
    reason,
    recallPanel,
    recallQty,
    receiptCustodian,
    receiptSource,
    receiptType,
    recoverBlock,
    referenceLabel,
    related,
    releaseLocationNotice,
    request,
    researchDate,
    researchEditPage,
    researchProduct,
    researchProject,
    reset,
    resourcePanel,
    resourcePreview,
    resourceValues,
    returnNotice,
    revenueApprovalBasisPanel,
    reversalSource,
    review,
    reviseMaterial,
    reviseResource,
    routePanel,
    routePreview,
    routeValues,
    saveDoc,
    search,
    searchEntries,
    searchGroups,
    selected,
    setAttachments,
    setBatchResults,
    setCapaEvidence,
    setCleaningDraft,
    setCodingPreview,
    setCommercialDraft,
    setComplianceDraft,
    setCountDraft,
    setCustomerEvidence,
    setDateFrom,
    setDateTo,
    setDirty,
    setEnvironmentEvidence,
    setFinancialEvidence,
    setFunctionSearchOpen,
    setGuide,
    setLastError,
    setLines,
    setMaterialImpactDecision,
    setMaterialImpactReason,
    setMaterialImpactSelected,
    setMobile,
    setNavSearch,
    setOpenGroups,
    setPage,
    setPartnerTradeDraft,
    setQualityEvidence,
    setQuantities,
    setQuery,
    setReason,
    setRecallQty,
    setRequest,
    setResourcePreview,
    setRoutePreview,
    setSearch,
    setSelected,
    setStatus,
    setTab,
    setTankDraft,
    setTools,
    setUserID,
    setVoucherDetail,
    shipmentGatePanel,
    shipmentWeighingReviewPanel,
    sourcingOrigin,
    state,
    status,
    tab,
    tankDraft,
    title,
    tools,
    tracePanel,
    transact,
    transferMode,
    user,
    userID,
    v,
    validationDescription,
    validationIssues,
    view,
    visibleDocs,
    voucherDetail,
    voucherTable,
    watchedOrder,
    watchedSource,
    watchedStrain,
    weighingReviewPanel
  };
  const nav = renderNavigation(ctx);
  return renderAppShell(ctx, nav);
}
class Boundary extends React.Component {
  state = {error: null};
  static getDerivedStateFromError(error) {
    return {error};
  }
  render() {
    return this.state.error ? (
      <Result
        status="error"
        title="页面加载失败"
        subTitle="已保存的数据仍保留，请重新加载。"
        extra={<Button onClick={() => location.reload()}>重新加载</Button>}
      />
    ) : (
      this.props.children
    );
  }
}
const root = createRoot(document.getElementById('root'));
root.render(
  <Theme>
    <Result title="正在读取本地业务数据" />
  </Theme>
);
(async () => {
  try {
    const initial = await loadStored(),
      stored = await writeState(KEY, initial, {ifAbsent: true});
    root.render(
      <Theme>
        <Boundary>
          <UI initialState={hydrate(stored)} />
        </Boundary>
      </Theme>
    );
  } catch (error) {
    root.render(
      <Theme>
        <Result
          status="error"
          title="本地业务数据未能打开"
          subTitle={error.message}
          extra={<Button onClick={() => location.reload()}>重新加载</Button>}
        />
      </Theme>
    );
  }
})();
