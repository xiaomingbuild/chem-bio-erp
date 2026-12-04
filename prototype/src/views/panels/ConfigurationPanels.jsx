// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import ComplianceConfigurationPanel from '../../ComplianceConfigurationPanel.jsx';
import {go} from '../../shell/page-helpers.jsx';
import {effectiveMaterialChoices} from '../../domain/material-coding.mjs';
import {previewPartnerTradeScope} from '../../domain/partner-trade-scope.mjs';
import PartnerTradeScopePanel from '../../PartnerTradeScopePanel.jsx';
import MaterialCodingPanel from '../../MaterialCodingPanel.jsx';
import {operationAllowed} from '../../ui/access.mjs';
import ProductionRoutePanel from '../../ProductionRoutePanel.jsx';
import ResourceReferencePanel from '../../ResourceReferencePanel.jsx';

export function renderCompliancePanel(ctx, readOnly) {
  const {
    attachments,
    cache,
    cleaningDraft,
    codingPreview,
    commercialDraft,
    complianceDraft,
    complianceValues,
    d,
    editVersion,
    form,
    keepDraft,
    lines,
    partnerTradeDraft,
    resourcePreview,
    routePreview,
    setComplianceDraft,
    setDirty,
    setLines,
    state,
    transact,
    user
  } = ctx;

  return (
    <ComplianceConfigurationPanel
      state={state}
      user={user}
      document={d}
      form={readOnly ? null : form}
      fieldValues={complianceValues}
      lines={readOnly ? d.lines : lines}
      attachments={readOnly ? d.attachments : attachments}
      draft={complianceDraft}
      readOnly={readOnly}
      transact={transact}
      onSource={id =>
        state.docs[id]
          ? go(state.docs[id].code, 'D', id)
          : go('CFG', 'L?section=rules&source=' + encodeURIComponent(id))
      }
      onChange={value => {
        setComplianceDraft(value);
        setDirty(true);
        keepDraft({
          version: editVersion || d.version,
          fields: form.getFieldsValue(true),
          lines,
          attachments,
          codingPreview,
          resourcePreview,
          routePreview,
          complianceDraft: value,
          partnerTradeDraft,
          commercialDraft,
          cleaningDraft
        });
      }}
      onLines={next => {
        setLines(next);
        cache(next);
      }}
    />
  );
}

export function renderPartnerTradePanel(ctx, readOnly) {
  const {
    attachments,
    cleaningDraft,
    codingPreview,
    commercialDraft,
    complianceDraft,
    d,
    editVersion,
    form,
    keepDraft,
    lines,
    partnerTradeDraft,
    resourcePreview,
    routePreview,
    setDirty,
    setLastError,
    setPartnerTradeDraft,
    state
  } = ctx;

  if (!d.partnerTradeContractVersion) return null;
  const scope = readOnly ? d.partnerTradeScope : partnerTradeDraft.partnerTradeScope || d.partnerTradeScope,
    preview = readOnly
      ? d.partnerTradeReferences
      : partnerTradeDraft.partnerTradePreview || d.partnerTradeReferences || d.partnerTradePreview;
  const materials = effectiveMaterialChoices(state, {org: d.org, date: form.getFieldValue('业务日期') || d.date});
  const change = patch => {
    const next = {...partnerTradeDraft, ...patch};
    setPartnerTradeDraft(next);
    setDirty(true);
    keepDraft({
      version: editVersion || d.version,
      fields: form.getFieldsValue(true),
      lines,
      attachments,
      codingPreview,
      resourcePreview,
      routePreview,
      complianceDraft,
      partnerTradeDraft: next,
      commercialDraft,
      cleaningDraft
    });
  };
  const previewNow = () => {
    try {
      const candidate = {
        ...d,
        date: form.getFieldValue('业务日期') || d.date,
        fields: {...d.fields, ...form.getFieldsValue(true)},
        lines,
        materialPreview: codingPreview || d.materialPreview
      };
      const value = previewPartnerTradeScope(state, candidate);
      change({partnerTradePreview: value});
      setLastError('');
    } catch (error) {
      setLastError(error.message);
    }
  };
  return (
    <PartnerTradeScopePanel
      document={d}
      scope={scope}
      preview={preview}
      qualification={d.shipmentUseQualification}
      materials={materials}
      attachments={readOnly ? d.attachments : attachments}
      readOnly={readOnly}
      onScope={value => change({partnerTradeScope: value})}
      onPreview={previewNow}
      onOpen={(code, id) => go(code, 'D', id)}
    />
  );
}

export function renderMaterialPanel(ctx, readOnly) {
  const {
    attachments,
    c,
    cleaningDraft,
    codingPreview,
    commercialDraft,
    complianceDraft,
    d,
    editVersion,
    form,
    keepDraft,
    lines,
    partnerTradeDraft,
    resourcePreview,
    reviseMaterial,
    routePreview,
    setCodingPreview,
    setDirty,
    setLastError,
    state,
    user
  } = ctx;

  return (
    <MaterialCodingPanel
      state={state}
      document={d}
      form={readOnly ? null : form}
      lines={lines}
      preview={codingPreview}
      readOnly={readOnly}
      onError={setLastError}
      onPreview={(value, options = {}) => {
        setCodingPreview(value);
        if (options.transient) return;
        setDirty(true);
        const saved = {
          version: editVersion || d.version,
          fields: form.getFieldsValue(true),
          lines,
          attachments,
          codingPreview: value,
          resourcePreview,
          routePreview,
          complianceDraft,
          partnerTradeDraft,
          commercialDraft,
          cleaningDraft
        };
        keepDraft(saved);
      }}
      onRevise={
        readOnly &&
        c === 'MD' &&
        d.status === '已完成' &&
        !d.deactivated &&
        user.role === '经办员' &&
        operationAllowed(user, 'create')
          ? reviseMaterial
          : undefined
      }
    />
  );
}

export function renderRoutePanel(ctx, readOnly) {
  const {
    attachments,
    cleaningDraft,
    codingPreview,
    commercialDraft,
    complianceDraft,
    d,
    editVersion,
    form,
    keepDraft,
    lines,
    partnerTradeDraft,
    resourcePreview,
    routePreview,
    routeValues,
    setDirty,
    setLastError,
    setRoutePreview,
    state,
    transact,
    user
  } = ctx;

  return (
    <ProductionRoutePanel
      state={state}
      user={user}
      transact={transact}
      document={d}
      form={readOnly ? null : form}
      fieldValues={routeValues}
      lines={lines}
      preview={routePreview}
      readOnly={readOnly}
      onError={setLastError}
      onSource={id => go('CFG', 'L?section=rules&source=' + encodeURIComponent(id))}
      onPreview={value => {
        setRoutePreview(value);
        setDirty(true);
        keepDraft({
          version: editVersion || d.version,
          fields: form.getFieldsValue(true),
          lines,
          attachments,
          codingPreview,
          resourcePreview,
          routePreview: value,
          complianceDraft,
          partnerTradeDraft,
          commercialDraft,
          cleaningDraft
        });
      }}
    />
  );
}

export function renderResourcePanel(ctx, readOnly) {
  const {
    attachments,
    c,
    cleaningDraft,
    cleaningPanel,
    codingPreview,
    commercialDraft,
    complianceDraft,
    d,
    editVersion,
    form,
    keepDraft,
    lines,
    partnerTradeDraft,
    resourcePreview,
    resourceValues,
    reviseResource,
    routePreview,
    setDirty,
    setLastError,
    setResourcePreview,
    state,
    tankDraft,
    user,
    view
  } = ctx;

  return (
    <>
      <ResourceReferencePanel
        state={state}
        document={d}
        form={readOnly ? null : form}
        fieldValues={resourceValues}
        lines={lines}
        tankDraft={tankDraft}
        preview={resourcePreview}
        readOnly={readOnly}
        onError={setLastError}
        onPreview={value => {
          setResourcePreview(value);
          setDirty(true);
          keepDraft({
            version: editVersion || d.version,
            fields: form.getFieldsValue(true),
            lines,
            attachments,
            codingPreview,
            resourcePreview: value,
            routePreview,
            complianceDraft,
            partnerTradeDraft,
            commercialDraft,
            cleaningDraft
          });
        }}
        onRevise={
          readOnly &&
          c === 'RM' &&
          d.status === '已完成' &&
          !d.deactivated &&
          user.role === '经办员' &&
          operationAllowed(user, 'create')
            ? reviseResource
            : undefined
        }
      />
      {cleaningPanel(['D', 'A'].includes(view))}
    </>
  );
}
