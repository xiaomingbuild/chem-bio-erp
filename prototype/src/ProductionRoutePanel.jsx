import React, {useState} from 'react';
import dayjs from 'dayjs';
import {recordAllowed, resolveUser, canAccess} from './ui/access.mjs';
import {Alert, Button, Descriptions, Space, Typography, Form, Select, DatePicker, Input} from 'antd';
import {
  previewProductionRoute,
  hasProductionRouteContract,
  legacyRouteSupplementChoices,
  productionRouteAction
} from './domain/production-route.mjs';
export default function ProductionRoutePanel({
  state,
  document: d,
  form,
  fieldValues,
  lines,
  preview,
  onPreview,
  onError,
  onSource,
  readOnly = false,
  user,
  transact
}) {
  if (!d || !['REC', 'PLAN', 'SEED', 'EXEC', 'FIN', 'OUT'].includes(d.code)) return null;
  if (!hasProductionRouteContract(state, d) && !d.routeSnapshot)
    return <LegacyRouteSupplement state={state} document={d} user={user} transact={transact} onSource={onSource} />;
  if (d.code === 'OUT' && !d.fields.工单)
    return (
      <section className="surface">
        <Alert type="info" showIcon title="无工单委外沿用独立工艺文件依据，不生成工单路线版本" />
      </section>
    );
  const candidate = form
    ? {
        ...d,
        date: fieldValues?.业务日期 || form.getFieldValue('业务日期') || d.date,
        fields: {...d.fields, ...form.getFieldsValue(true), ...fieldValues},
        lines: lines || d.lines
      }
    : d;
  let live,
    problem = '';
  try {
    live = previewProductionRoute(state, candidate);
  } catch (error) {
    problem = error.message;
  }
  const saved = preview || d.routePreview,
    shown = readOnly ? d.routeSnapshot : saved || live,
    changed = !!saved && JSON.stringify(saved) !== JSON.stringify(live);
  return (
    <section className="surface section-stack">
      <Typography.Title level={5}>{readOnly ? '已采用生产路线' : '生产路线来源预览'}</Typography.Title>
      {!readOnly && (problem || changed) && (
        <Alert showIcon type="warning" title={problem || '路线与最后预览不同，请核对后明确重新预览'} />
      )}
      <Descriptions
        column={{xs: 1, sm: 2, xl: 3}}
        items={[
          {
            key: 'source',
            label: '路线版本',
            children: shown ? shown.source.id + ' · V' + shown.source.version : '尚未确认'
          },
          {key: 'template', label: '支持能力', children: shown?.definition.key || '尚未确认'},
          {key: 'processes', label: '工序顺序', children: shown?.definition.steps.join(' → ') || '尚未确认'},
          {
            key: 'seed',
            label: '菌种要求',
            children: shown ? (shown.definition.needsSeed ? shown.definition.strains.join('、') : '不需要') : '尚未确认'
          },
          {
            key: 'equipment',
            label: '设备要求',
            children: shown
              ? shown.definition.needsEquipment
                ? '需要，执行时仍核对资源、证书、适配与清场'
                : '不需要'
              : '尚未确认'
          },
          {key: 'basis', label: '批准依据', children: shown?.source.evidence || '尚未确认'}
        ]}
      />
      <Space wrap className="section-actions">
        {!readOnly && ['REC', 'PLAN'].includes(d.code) && (
          <Button
            onClick={() => {
              try {
                onPreview(previewProductionRoute(state, candidate));
                onError('');
              } catch (error) {
                onError(error.message);
              }
            }}
          >
            确认生产路线预览
          </Button>
        )}
        {shown && <Button onClick={() => onSource?.(shown.source.id)}>查看路线依据</Button>}
      </Space>
    </section>
  );
}

function LegacyRouteSupplement({state, document: d, user, transact, onSource}) {
  const [form] = Form.useForm(),
    [error, setError] = useState('');
  const date = Form.useWatch('date', form) || dayjs(state.accessDate || d.date);
  const row = d.routeSupplements?.[0],
    actor = resolveUser(state, user);
  const mayConfirm =
    d.code === 'PLAN' &&
    !row &&
    ['已批准', '已完成'].includes(d.status) &&
    canAccess(actor, [
      ['roles', () => ['审核员']],
      ['operations', () => 'approve'],
      ['modules', () => 'PLAN'],
      ['differentFrom', () => d.maker]
    ]);
  const choices = mayConfirm
    ? legacyRouteSupplementChoices(state, d, date.format('YYYY-MM-DD')).filter(x => recordAllowed(state, actor, x.rule))
    : [];
  return (
    <section className="surface section-stack">
      <Typography.Title level={5}>生产路线历史依据</Typography.Title>
      <Alert
        type="info"
        showIcon
        title="此历史单据未保存企业路线批准版本"
        description="原审批历史保留。工单共同补证是本次新增的独立确认事实；后续新子单统一采用确认版本。"
      />
      {row && (
        <>
          <Descriptions
            column={{xs: 1, sm: 2}}
            items={[
              {key: 'rule', label: '本次共同补证', children: row.source.id + ' · V' + row.source.version},
              {key: 'date', label: '确认日期', children: row.date},
              {key: 'steps', label: '工序顺序', children: row.definition.steps.join(' → ')},
              {key: 'basis', label: '确认依据', children: row.reason}
            ]}
          />
          <Button onClick={() => onSource?.(row.source.id)}>查看补证发布依据</Button>
        </>
      )}
      {mayConfirm && (
        <Form
          form={form}
          layout="vertical"
          initialValues={{date: dayjs(state.accessDate || d.date)}}
          onFinish={async values => {
            setError('');
            try {
              const payload = {
                order: d.id,
                config: values.config,
                date: values.date.format('YYYY-MM-DD'),
                reason: values.reason,
                requestId: 'ROUTE-' + crypto.randomUUID()
              };
              await transact(
                s => productionRouteAction(s, 'confirmLegacySupplement', payload, user),
                'confirmLegacySupplement'
              );
            } catch (e) {
              setError(e.message);
            }
          }}
        >
          <Form.Item name="date" label="补证确认日期" className="compact-date-field" rules={[{required: true}]}>
            <DatePicker format="YYYY-MM-DD" />
          </Form.Item>
          <Form.Item
            name="config"
            label="本工单已发布补证路线"
            rules={[{required: true, message: '请选择本工单已发布补证路线'}]}
          >
            <Select
              placeholder="先由经办员维护明确指定本工单的路线并完成独立审核发布"
              options={choices.map(x => ({value: x.rule.id, label: x.rule.name + ' · V' + x.rule.version}))}
            />
          </Form.Item>
          <Form.Item name="reason" label="本次确认依据" rules={[{required: true, message: '请填写本次确认依据'}]}>
            <Input.TextArea rows={3} />
          </Form.Item>
          {error && <Alert type="error" showIcon title={error} />}
          <Space className="section-actions">
            <Button htmlType="submit" type="primary">
              确认工单共同路线补证
            </Button>
          </Space>
        </Form>
      )}
    </section>
  );
}
