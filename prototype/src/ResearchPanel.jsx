import {approverBlock, canAccess, sameActor} from './ui/access.mjs';

import React, {useEffect, useState} from 'react';
import {
  Button,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Typography
} from 'antd';
import {tokens, Status} from '../../design-system/theme.jsx';
import {researchAction, researchAgreementChoices} from './domain/research.mjs';
import {createRecipeFromTransfer} from './erp-store.mjs';
import {ruleAt} from './domain/configuration.mjs';
const {Text} = Typography;
const common = {size: 'small', scroll: {x: 'max-content'}, pagination: {defaultPageSize: 10, showSizeChanger: true}};

export default function ResearchPanel({state, user, transact, navigate, modules, projectId = '', initialTab = ''}) {
  const [tab, setTab] = useState(initialTab || (projectId ? 'versions' : 'agreements')),
    [selected, setSelected] = useState(null),
    [task, setTask] = useState(null),
    [form] = Form.useForm();
  const trialDate = Form.useWatch('date', form);
  useEffect(() => setTab(initialTab || (projectId ? 'versions' : 'agreements')), [initialTab, projectId]);
  const projects = Object.values(state.docs).filter(d => d.code === 'RD' && (!user.scope || d.org === user.scope));
  const agreements = (state.researchAgreements || []).filter(r => !user.scope || r.org === user.scope);
  const plans = (state.researchPlans || []).filter(
    r => projects.some(d => d.id === r.project) && (!projectId || r.project === projectId)
  );
  const trials = (state.researchTrials || []).filter(
    r => projects.some(d => d.id === r.project) && (!projectId || r.project === projectId)
  );
  const transfers = (state.researchTransfers || []).filter(
    r => projects.some(d => d.id === r.project) && (!projectId || r.project === projectId)
  );
  const project = projects.find(d => d.id === projectId),
    record = agreements.find(r => r.id === selected),
    planRecord = plans.find(r => r.id === selected),
    trialRecord = trials.find(r => r.id === selected);
  const transferRecord = transfers.find(r => r.id === selected);
  useEffect(() => {
    form.resetFields();
    if (task) form.setFieldsValue(task);
  }, [form, task]);
  const apply = async (action, payload) => {
    const ok = await transact(s => researchAction(s, action, payload, user).s, action);
    if (ok) {
      setTask(null);
      form.resetFields();
    }
    return ok;
  };
  const makeRecipe = async transfer => {
    let id;
    const ok = await transact(s => {
      const result = createRecipeFromTransfer(s, modules, transfer.id, user);
      id = result.id;
      return result.s;
    }, 'create');
    if (ok && id) {
      setSelected(null);
      navigate('REC', 'C', id);
    }
  };
  const open = (kind, values = {}) => setTask({kind, ...values});
  const submit = async () => {
    const values = await form.validateFields();
    if (task.kind === 'agreement') await apply('agreementDraft', {...values, previous: task.previous});
    if (task.kind === 'agreementEdit') await apply('agreementSave', {id: task.id, ...values});
    if (task.kind === 'agreementReject') await apply('agreementReject', {id: task.id, ...values});
    if (task.kind === 'retire') await apply('agreementRetire', {id: task.id, ...values});
    if (task.kind === 'review') await apply('reviewTransfer', {id: task.id, ...values});
    if (task.kind === 'transferResubmit') await apply('resubmitTransfer', {id: task.id, ...values});
    if (task.kind === 'stage') await apply('advanceStage', {project: task.project, target: task.target, ...values});
    if (task.kind === 'planRevise')
      await apply('planRevise', {project: task.project, previous: task.previous, ...values});
    if (task.kind === 'planEdit') await apply('planSave', {id: task.id, editRevision: task.editRevision, ...values});
    if (task.kind === 'planReject') await apply('planReject', {id: task.id, ...values});
    if (task.kind === 'trialStart') await apply('startTrialRun', {project: task.project, plan: task.plan, ...values});
    if (task.kind === 'trialEdit') await apply('saveTrialRun', {id: task.id, revision: task.revision, ...values});
  };
  const nextStage = d => {
    const rule = ruleAt(state, 'researchStage', 'default', d.date, d.org),
      current = rule?.content.stages.find(x => x.code === d.researchStage?.code);
    return rule?.content.stages.find(x => x.code === current?.next);
  };
  const tabs = [
    {
      key: 'agreements',
      label: '协议档案',
      children: (
        <>
          <div className="filter-bar">
            <Button
              type="primary"
              disabled={!['经办员', '系统管理员'].includes(user.role)}
              onClick={() =>
                open('agreement', {
                  project: project?.fields['项目'] || '',
                  product: project?.fields['产品'] || '',
                  effective: state.accessDate || '2026-09-30'
                })
              }
            >
              登记协议版本
            </Button>
            <Text type="secondary">协议由登记岗位提交、独立审核后才可引用；历史项目保留所选版本。</Text>
          </div>
          <Table
            {...common}
            rowKey="id"
            dataSource={agreements}
            columns={[
              {title: '协议编号', dataIndex: 'number'},
              {title: '版本', dataIndex: 'version'},
              {title: '名称', dataIndex: 'name'},
              {title: '适用项目', dataIndex: 'project', render: v => v || '不限'},
              {title: '适用产品', dataIndex: 'product', render: v => v || '不限'},
              {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
              {
                title: '操作',
                render: (_, r) => (
                  <Button type="link" onClick={() => setSelected(r.id)}>
                    查看与办理
                  </Button>
                )
              }
            ]}
          />
        </>
      )
    },
    {
      key: 'versions',
      label: '项目方案版本',
      children: (
        <>
          <Text type="secondary">
            方案编号在每个项目内生成。已批准版本及原始试验快照只读；跨项目同名 V1 不是同一条记录。
          </Text>
          <Table
            {...common}
            rowKey="id"
            dataSource={plans}
            columns={[
              {
                title: '项目',
                dataIndex: 'project',
                render: id => (
                  <Button type="link" onClick={() => navigate('RD', 'D', id)}>
                    {id}
                  </Button>
                )
              },
              {title: '版本', dataIndex: 'number'},
              {title: '版本记录', dataIndex: 'id'},
              {title: '前版', dataIndex: 'previous', render: v => v || '初始版本'},
              {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
              {title: '修改依据', dataIndex: 'reason'},
              {title: '试验行', render: (_, r) => r.snapshot?.lines?.length || 0},
              {
                title: '操作',
                render: (_, r) => (
                  <Button type="link" onClick={() => setSelected(r.id)}>
                    查看与办理
                  </Button>
                )
              }
            ]}
          />
        </>
      )
    },
    {
      key: 'trials',
      label: '试验执行记录',
      children: (
        <>
          <Text type="secondary">同一项目的每个已批准方案建立独立试验记录；实际结果、转移资料与旧版快照分别保留。</Text>
          <Table
            {...common}
            rowKey="id"
            dataSource={trials}
            columns={[
              {title: '试验记录', dataIndex: 'id'},
              {
                title: '项目',
                dataIndex: 'project',
                render: id => (
                  <Button type="link" onClick={() => navigate('RD', 'D', id)}>
                    {id}
                  </Button>
                )
              },
              {title: '方案版本', dataIndex: 'plan'},
              {title: '业务日期', dataIndex: 'date'},
              {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
              {title: '技术转移', dataIndex: 'transfer', render: v => v || '待建立'},
              {
                title: '操作',
                render: (_, r) => (
                  <Button type="link" onClick={() => setSelected(r.id)}>
                    查看与办理
                  </Button>
                )
              }
            ]}
          />
        </>
      )
    },
    {
      key: 'transfer',
      label: '技术转移评审',
      children: (
        <>
          <Text type="secondary">质量、生产与财务按职责依次确认；评审未完成前不得作为已发布商业配方使用。</Text>
          <Table
            {...common}
            rowKey="id"
            dataSource={transfers}
            columns={[
              {title: '转移记录', dataIndex: 'id'},
              {
                title: '项目',
                dataIndex: 'project',
                render: id => (
                  <Button type="link" onClick={() => navigate('RD', 'D', id)}>
                    {id}
                  </Button>
                )
              },
              {title: '方案版本', dataIndex: 'plan'},
              {title: '转移包', dataIndex: 'packet'},
              {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
              {title: '配方草稿', dataIndex: 'recipe', render: v => v || '未建立'},
              {
                title: '操作',
                render: (_, r) => (
                  <Space>
                    <Button
                      type="link"
                      onClick={() => open('review', {id: r.id, decision: '通过'})}
                      disabled={
                        !(
                          {'待质量评审': '审核员', '待生产评审': '执行员', '待财务评审': '记账员'}[r.status] ===
                          user.role
                        )
                      }
                    >
                      办理评审
                    </Button>
                    {r.status === '已退回' && sameActor(r.maker, user.id) && (
                      <Button type="link" onClick={() => open('transferResubmit', {id: r.id, packet: r.packet})}>
                        补正并重提
                      </Button>
                    )}
                    {r.status === '已批准' && (
                      <Button
                        type="link"
                        disabled={!r.recipe && user.role !== '经办员'}
                        onClick={() =>
                          r.recipe && state.docs[r.recipe]?.status !== '已取消'
                            ? navigate('REC', 'D', r.recipe)
                            : makeRecipe(r)
                        }
                      >
                        {r.recipe && state.docs[r.recipe]?.status !== '已取消' ? '查看配方' : '建立配方草稿'}
                      </Button>
                    )}
                    <Button type="link" onClick={() => setSelected(r.id)}>
                      查看依据
                    </Button>
                  </Space>
                )
              }
            ]}
          />
        </>
      )
    },
    {
      key: 'stages',
      label: '阶段进度',
      children: (
        <>
          <Text type="secondary">
            阶段选项来自“管理配置 → 业务规则 → 研发阶段与推进规则”；演练顺序及准入条件须经企业确认。
          </Text>
          <Table
            {...common}
            rowKey="id"
            dataSource={project ? projects.filter(d => d.id === project.id) : projects}
            columns={[
              {
                title: '项目',
                dataIndex: 'id',
                render: id => (
                  <Button type="link" onClick={() => navigate('RD', 'D', id)}>
                    {id}
                  </Button>
                )
              },
              {title: '名称', render: (_, d) => d.fields['项目']},
              {title: '当前阶段', render: (_, d) => d.fields['阶段'] || '待确认'},
              {title: '状态', dataIndex: 'status'},
              {
                title: '推进',
                render: (_, d) => {
                  const next = nextStage(d);
                  return next ? (
                    <Button
                      type="link"
                      disabled={d.status !== '已完成' || user.role !== '执行员'}
                      onClick={() => open('stage', {project: d.id, target: next.code})}
                    >
                      推进至{next.name}
                    </Button>
                  ) : (
                    <Text type="secondary">当前规则无下一阶段</Text>
                  );
                }
              }
            ]}
          />
        </>
      )
    }
  ];
  return (
    <div className="section-stack">
      {projectId && (
        <div>
          <Button onClick={() => navigate('RD', 'C', projectId)}>返回项目记录 · {projectId}</Button>
        </div>
      )}
      <Tabs activeKey={tab} onChange={setTab} items={tabs} />
      <Drawer
        title={record?.name || planRecord?.id || trialRecord?.id || transferRecord?.id || '研发记录'}
        open={!!selected}
        onClose={() => setSelected(null)}
        size={tokens.overlay.standard}
      >
        {record ? (
          <>
            <Descriptions
              column={1}
              bordered
              items={[
                ['协议编号', record.number],
                ['版本', record.version],
                ['状态', record.status],
                ['适用项目', record.project || '不限'],
                ['适用产品', record.product || '不限'],
                ['主体', record.party],
                ['生效日期', record.effective],
                ['到期日期', record.expires || '未维护'],
                ['原件依据', record.evidence],
                ['上一版本', record.previous || '无']
              ].map(([label, children]) => ({key: label, label, children}))}
            />
            <Space wrap className="section-actions">
              <Button
                disabled={record.status !== '有效' || !['经办员', '系统管理员'].includes(user.role)}
                onClick={() =>
                  open('agreement', {
                    previous: record.id,
                    number: record.number,
                    name: record.name,
                    party: record.party,
                    project: record.project,
                    product: record.product,
                    effective: state.accessDate || '2026-09-30',
                    expires: record.expires,
                    evidence: ''
                  })
                }
              >
                创建修订版本
              </Button>
              <Button
                disabled={!['草稿', '已退回'].includes(record.status) || !sameActor(record.maker, user.id)}
                onClick={() =>
                  open('agreementEdit', {
                    id: record.id,
                    name: record.name,
                    party: record.party,
                    project: record.project,
                    product: record.product,
                    effective: record.effective,
                    expires: record.expires,
                    evidence: record.evidence
                  })
                }
              >
                编辑草稿
              </Button>
              <Button
                disabled={!['草稿', '已退回'].includes(record.status) || !sameActor(record.maker, user.id)}
                onClick={() => apply('agreementSubmit', {id: record.id})}
              >
                提交审核
              </Button>
              <Button
                type="primary"
                disabled={
                  record.status !== '待审核' ||
                  !canAccess(user, [
                    ['roles', () => ['审核员']],
                    ['differentFrom', () => record.maker]
                  ])
                }
                onClick={() => apply('agreementApprove', {id: record.id})}
              >
                批准生效
              </Button>
              <Button
                disabled={
                  record.status !== '待审核' ||
                  !canAccess(user, [
                    ['roles', () => ['审核员']],
                    ['differentFrom', () => record.maker]
                  ])
                }
                onClick={() => open('agreementReject', {id: record.id})}
              >
                驳回协议
              </Button>
              <Button
                disabled={record.status !== '有效' || user.role !== '系统管理员'}
                onClick={() => open('retire', {id: record.id})}
              >
                停用版本
              </Button>
            </Space>
            <Table
              {...common}
              rowKey="rowKey"
              dataSource={(record.history || []).map((row, index) => ({...row, rowKey: String(index)}))}
              columns={[
                {title: '动作', dataIndex: 'action'},
                {title: '办理人', dataIndex: 'user'},
                {title: '依据', dataIndex: 'reason'}
              ]}
            />
          </>
        ) : null}
        {planRecord && (
          <>
            <Descriptions
              column={1}
              bordered
              items={[
                ['所属项目', planRecord.project],
                ['版本', planRecord.number],
                ['状态', planRecord.status],
                ['上一版本', planRecord.previous || '初始版本'],
                ['修改依据', planRecord.reason],
                ['编制人', planRecord.maker],
                ['审核人', planRecord.reviewer || '待审核']
              ].map(([label, children]) => ({key: label, label, children}))}
            />
            <Space wrap className="section-actions">
              <Button
                disabled={planRecord.status !== '已批准' || user.role !== '经办员'}
                onClick={() => open('planRevise', {project: planRecord.project, previous: planRecord.id})}
              >
                创建修订版本
              </Button>
              <Button
                disabled={
                  planRecord.status !== '已批准' ||
                  user.role !== '经办员' ||
                  trials.some(r => r.plan === planRecord.id) ||
                  projects.find(d => d.id === planRecord.project)?.status !== '已完成'
                }
                onClick={() =>
                  open('trialStart', {
                    project: planRecord.project,
                    plan: planRecord.id,
                    date: state.accessDate || '2026-09-30',
                    agreement: projects.find(d => d.id === planRecord.project)?.fields['权属协议'] || undefined
                  })
                }
              >
                开始此版试验
              </Button>
              <Button
                disabled={!['草稿', '已退回'].includes(planRecord.status) || !sameActor(planRecord.maker, user.id)}
                onClick={() =>
                  open('planEdit', {
                    id: planRecord.id,
                    editRevision: planRecord.editRevision || 0,
                    reason: planRecord.reason,
                    lines: planRecord.snapshot.lines
                  })
                }
              >
                编辑草稿
              </Button>
              <Button
                type="primary"
                disabled={!['草稿', '已退回'].includes(planRecord.status) || !sameActor(planRecord.maker, user.id)}
                onClick={() => apply('planSubmit', {id: planRecord.id})}
              >
                提交审核
              </Button>
              <Button
                type="primary"
                disabled={
                  planRecord.status !== '待审核' ||
                  !canAccess(user, [
                    ['roles', () => ['审核员']],
                    ['differentFrom', () => planRecord.maker]
                  ])
                }
                onClick={() => apply('planApprove', {id: planRecord.id})}
              >
                批准方案
              </Button>
              <Button
                disabled={
                  planRecord.status !== '待审核' ||
                  !canAccess(user, [
                    ['roles', () => ['审核员']],
                    ['differentFrom', () => planRecord.maker]
                  ])
                }
                onClick={() => open('planReject', {id: planRecord.id})}
              >
                驳回方案
              </Button>
            </Space>
            <Text strong>计划试验项目</Text>
            <Table
              {...common}
              rowKey="id"
              dataSource={planRecord.snapshot.lines}
              columns={[
                {title: '试验项目', dataIndex: 'name'},
                {title: '计划投入', dataIndex: 'input'},
                {title: '计划产出', dataIndex: 'output'}
              ]}
            />
            <Text strong>版本履历</Text>
            <Table
              {...common}
              rowKey="rowKey"
              dataSource={(planRecord.history || []).map((row, index) => ({...row, rowKey: String(index)}))}
              columns={[
                {title: '动作', dataIndex: 'action'},
                {title: '办理人', dataIndex: 'user'},
                {title: '依据', dataIndex: 'reason'}
              ]}
            />
          </>
        )}
        {trialRecord && (
          <>
            <Descriptions
              column={1}
              bordered
              items={[
                ['所属项目', trialRecord.project],
                ['批准方案', trialRecord.plan],
                ['业务日期', trialRecord.date],
                ['状态', trialRecord.status],
                [
                  '权属协议',
                  trialRecord.agreement?.number
                    ? `${trialRecord.agreement.number} V${trialRecord.agreement.version}`
                    : '自主研发'
                ],
                ['技术转移', trialRecord.transfer || '待建立'],
                ['转移资料包', trialRecord.packet || '未登记']
              ].map(([label, children]) => ({key: label, label, children}))}
            />
            <Space wrap className="section-actions">
              {trialRecord.status === '待执行' &&
                user.role === '执行员' &&
                approverBlock(plans.find(r => r.id === trialRecord.plan)?.reviewer, user) && (
                  <Text type="secondary">
                    {approverBlock(plans.find(r => r.id === trialRecord.plan)?.reviewer, user)}
                  </Text>
                )}
              <Button
                disabled={
                  trialRecord.status !== '待执行' ||
                  user.role !== '执行员' ||
                  !!approverBlock(plans.find(r => r.id === trialRecord.plan)?.reviewer, user)
                }
                onClick={() =>
                  open('trialEdit', {
                    id: trialRecord.id,
                    revision: trialRecord.revision,
                    lines: trialRecord.actualLines,
                    packet: trialRecord.packet
                  })
                }
              >
                记录实际试验
              </Button>
              <Button
                type="primary"
                disabled={
                  trialRecord.status !== '待执行' ||
                  user.role !== '执行员' ||
                  !!approverBlock(plans.find(r => r.id === trialRecord.plan)?.reviewer, user)
                }
                onClick={() => apply('executeTrialRun', {id: trialRecord.id})}
              >
                完成试验并发起转移评审
              </Button>
              {trialRecord.transfer && (
                <Button
                  onClick={() => {
                    setSelected(null);
                    setTab('transfer');
                  }}
                >
                  查看技术转移评审
                </Button>
              )}
            </Space>
            <Text strong>批准方案与实际记录</Text>
            <Table
              {...common}
              rowKey="id"
              dataSource={trialRecord.actualLines.map(line => ({
                ...line,
                plannedInput: trialRecord.planSnapshot.lines.find(x => x.id === line.id)?.input,
                plannedOutput: trialRecord.planSnapshot.lines.find(x => x.id === line.id)?.output
              }))}
              columns={[
                {title: '试验项目', dataIndex: 'name'},
                {title: '计划投入', dataIndex: 'plannedInput'},
                {title: '实际投入', dataIndex: 'input'},
                {title: '计划产出', dataIndex: 'plannedOutput'},
                {title: '实际产出', dataIndex: 'output'},
                {title: '结论', dataIndex: 'result'},
                {title: '偏差', dataIndex: 'deviation'}
              ]}
            />
          </>
        )}
        {transferRecord && (
          <>
            <Descriptions
              column={1}
              bordered
              items={Object.entries(transferRecord)
                .filter(([key]) => !['planSnapshot', 'trialSnapshot', 'reviews'].includes(key))
                .map(([key, value]) => ({
                  key,
                  label: key,
                  children: typeof value === 'object' ? JSON.stringify(value) : String(value)
                }))}
            />
            <Text strong>批准方案与实际试验</Text>
            <Table
              {...common}
              rowKey="id"
              dataSource={transferRecord.trialSnapshot.lines.map(line => ({
                ...line,
                plannedInput: transferRecord.planSnapshot.lines.find(x => x.id === line.id)?.input,
                plannedOutput: transferRecord.planSnapshot.lines.find(x => x.id === line.id)?.output
              }))}
              columns={[
                {title: '试验项目', dataIndex: 'name'},
                {title: '计划投入', dataIndex: 'plannedInput'},
                {title: '实际投入', dataIndex: 'input'},
                {title: '计划产出', dataIndex: 'plannedOutput'},
                {title: '实际产出', dataIndex: 'output'},
                {title: '结论', dataIndex: 'result'},
                {title: '偏差', dataIndex: 'deviation'}
              ]}
            />
            <Table
              {...common}
              rowKey="rowKey"
              dataSource={(transferRecord.reviews || []).map((row, index) => ({...row, rowKey: String(index)}))}
              columns={[
                {title: '环节', dataIndex: 'step'},
                {title: '结论', dataIndex: 'decision'},
                {title: '依据', dataIndex: 'evidence'},
                {title: '办理人', dataIndex: 'user'}
              ]}
            />
          </>
        )}
      </Drawer>
      <Modal
        title={
          task?.kind === 'agreement' && task.previous
            ? '修订协议版本'
            : {
                agreement: '登记协议版本',
                agreementEdit: '编辑协议草稿',
                agreementReject: '驳回协议版本',
                retire: '停用协议版本',
                review: '办理技术转移评审',
                transferResubmit: '补正并重提技术转移包',
                stage: '推进研发阶段',
                planRevise: '创建方案修订版本',
                planEdit: '编辑试验方案',
                planReject: '驳回试验方案',
                trialStart: '开始批准方案的试验',
                trialEdit: '记录实际试验与转移资料'
              }[task?.kind]
        }
        open={!!task}
        onCancel={() => setTask(null)}
        onOk={submit}
        okText="确认"
        width={tokens.overlay.standard}
      >
        {task && (
          <Form form={form} layout="vertical">
            {['agreement', 'agreementEdit'].includes(task.kind) && (
              <>
                {task.kind === 'agreement' && (
                  <Form.Item name="number" label="协议编号" rules={[{required: true}]}>
                    <Input />
                  </Form.Item>
                )}
                <Form.Item name="name" label="协议名称" rules={[{required: true}]}>
                  <Input />
                </Form.Item>
                <Form.Item name="party" label="相关主体" rules={[{required: true}]}>
                  <Input />
                </Form.Item>
                <Form.Item name="project" label="适用项目名称（可空）">
                  <Input />
                </Form.Item>
                <Form.Item name="product" label="适用产品（可空）">
                  <Input />
                </Form.Item>
                <Form.Item name="effective" label="生效日期" rules={[{required: true}]}>
                  <Input placeholder="YYYY-MM-DD" />
                </Form.Item>
                <Form.Item name="expires" label="到期日期（可空）">
                  <Input placeholder="YYYY-MM-DD" />
                </Form.Item>
                <Form.Item name="evidence" label="原件或审核依据" rules={[{required: true}]}>
                  <Input.TextArea rows={3} />
                </Form.Item>
              </>
            )}
            {task.kind === 'review' && (
              <Form.Item name="decision" label="评审结论" rules={[{required: true}]}>
                <Select options={['通过', '退回'].map(value => ({value, label: value}))} />
              </Form.Item>
            )}
            {['review', 'stage'].includes(task.kind) && (
              <Form.Item name="evidence" label="评审或阶段准入依据" rules={[{required: true}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            )}
            {['retire', 'planRevise', 'planReject', 'agreementReject'].includes(task.kind) && (
              <Form.Item name="reason" label="办理依据" rules={[{required: true}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            )}
            {task.kind === 'transferResubmit' && (
              <>
                <Form.Item name="packet" label="补正后的技术转移包" rules={[{required: true}]}>
                  <Input.TextArea rows={3} />
                </Form.Item>
                <Form.Item name="reason" label="补正依据" rules={[{required: true}]}>
                  <Input.TextArea rows={3} />
                </Form.Item>
              </>
            )}
            {task.kind === 'trialStart' && (
              <>
                <Form.Item name="date" label="本次试验业务日期" rules={[{required: true}]}>
                  <Input placeholder="YYYY-MM-DD" />
                </Form.Item>
                {projects.find(d => d.id === task.project)?.fields['研发方式'] === '合作研发' && (
                  <Form.Item name="agreement" label="本次适用权属协议" rules={[{required: true}]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      options={researchAgreementChoices(state, {
                        ...projects.find(d => d.id === task.project),
                        date: trialDate || task.date
                      }).map(r => ({value: r.id, label: `${r.number} V${r.version} · ${r.name}`}))}
                    />
                  </Form.Item>
                )}
              </>
            )}
            {task.kind === 'trialEdit' && (
              <>
                <Form.Item name="packet" label="技术转移资料包" rules={[{required: true}]}>
                  <Input.TextArea rows={3} />
                </Form.Item>
                <Form.List name="lines">
                  {fields => (
                    <div className="section-stack">
                      {fields.map(field => (
                        <div className="research-record-field" key={field.key}>
                          <Form.Item name={[field.name, 'id']} hidden>
                            <Input />
                          </Form.Item>
                          <Form.Item name={[field.name, 'name']} label={`试验项目 ${field.name + 1}`}>
                            <Input readOnly />
                          </Form.Item>
                          <Form.Item name={[field.name, 'input']} label="实际投入" rules={[{required: true}]}>
                            <InputNumber min={0} className="full-width-control" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'output']} label="实际产出" rules={[{required: true}]}>
                            <InputNumber min={0} className="full-width-control" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'result']} label="试验结论" rules={[{required: true}]}>
                            <Input.TextArea rows={2} />
                          </Form.Item>
                          <Form.Item name={[field.name, 'deviation']} label="偏差与处理">
                            <Input.TextArea rows={2} />
                          </Form.Item>
                        </div>
                      ))}
                    </div>
                  )}
                </Form.List>
              </>
            )}
            {task.kind === 'planEdit' && (
              <>
                <Form.Item name="reason" label="方案修订依据" rules={[{required: true}]}>
                  <Input.TextArea rows={2} />
                </Form.Item>
                <Form.List name="lines">
                  {fields => (
                    <div className="section-stack">
                      {fields.map(field => (
                        <div className="research-record-field" key={field.key}>
                          <Form.Item name={[field.name, 'id']} hidden>
                            <Input />
                          </Form.Item>
                          <Form.Item
                            name={[field.name, 'name']}
                            label={`试验项目 ${field.name + 1}`}
                            rules={[{required: true}]}
                          >
                            <Input />
                          </Form.Item>
                          <Form.Item name={[field.name, 'input']} label="计划投入" rules={[{required: true}]}>
                            <InputNumber min={0} className="full-width-control" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'output']} label="计划产出" rules={[{required: true}]}>
                            <InputNumber min={0} className="full-width-control" />
                          </Form.Item>
                        </div>
                      ))}
                    </div>
                  )}
                </Form.List>
              </>
            )}
          </Form>
        )}
      </Modal>
    </div>
  );
}
