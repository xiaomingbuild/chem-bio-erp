import React, {useState} from 'react';
import {Alert, Button, Descriptions, Input, Modal, Select, Space, Table, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import {approvalMigrationCommand, previewApprovalMigration} from './domain/approval-migration.mjs';
import {users, effectiveUser} from './domain/context.mjs';
import {requireAccess} from './domain/authorization.mjs';
const {Title, Text} = Typography;
const person = id => users.find(u => u.id === id)?.name || id;
const reference = node =>
  [node?.user?.permissionVersion || '内置岗位', node?.user?.personVersion, ...node?.delegations?.map(d => d.source)]
    .filter(Boolean)
    .join(' / ');
function Comparison({preview}) {
  if (!preview) return null;
  return (
    <>
      <Descriptions
        column={{xs: 1, sm: 2}}
        items={[
          {key: 'date', label: '原业务日期', children: preview.businessDate},
          {key: 'now', label: '迁移授权日期', children: preview.date},
          {key: 'old', label: '原审批路由', children: `${preview.from.route.id} · V${preview.from.route.version}`},
          {key: 'new', label: '新审批路由', children: `${preview.to.route.id} · V${preview.to.route.version}`}
        ]}
      />
      <Table
        rowKey="index"
        size="small"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={preview.to.nodes.map((node, index) => ({
          index,
          node,
          old: preview.from.nodes[index],
          done: index < preview.plan.index
        }))}
        columns={[
          {title: '节点', render: (_, r) => `${r.index + 1} · ${r.done ? '已完成，保留' : '待承接'}`},
          {
            title: '原办理人 / 职责',
            render: (_, r) => (r.old ? `${person(r.old.user.id)} / ${r.old.user.role}` : '新增节点')
          },
          {title: '新办理人 / 职责', render: (_, r) => `${person(r.node.user.id)} / ${r.node.user.role}`},
          {title: '原授权依据', render: (_, r) => reference(r.old) || '—'},
          {title: '新授权依据', render: (_, r) => reference(r.node)}
        ]}
      />
    </>
  );
}
function MigrationRevisionHistory({request}) {
  if (!request.history?.length) return null;
  return (
    <>
      <Title level={5}>历次退回与修订</Title>
      <Table
        rowKey="revision"
        size="small"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={request.history}
        expandable={{expandedRowRender: r => <Comparison preview={r.submitted || r.preview} />}}
        columns={[
          {title: '原申请版本', dataIndex: 'revision', width: tokens.columns.version},
          {title: '原状态', dataIndex: 'status', width: tokens.columns.status},
          {title: '原迁移理由', dataIndex: 'reason', width: tokens.columns.narrative},
          {title: '复核人', width: tokens.columns.owner, render: (_, r) => (r.review ? person(r.review.user) : '—')},
          {title: '复核意见', width: tokens.columns.narrative, render: (_, r) => r.review?.reason || '—'},
          {title: '复核日期', width: tokens.columns.date, render: (_, r) => r.review?.date || '—'}
        ]}
      />
    </>
  );
}
export function ApprovalMigrationHistory({document: d}) {
  if (!d.approvalMigrations?.length) return null;
  return (
    <section className="surface">
      <Title level={5}>审批实例迁移记录</Title>
      <Table
        rowKey={r => r.id + ':' + r.revision}
        size="small"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={d.approvalMigrations}
        expandable={{
          expandedRowRender: r => (
            <>
              <Comparison preview={r.submitted || r.preview} />
              <MigrationRevisionHistory request={r} />
            </>
          )
        }}
        columns={[
          {title: '申请编号', dataIndex: 'id', width: tokens.columns.document},
          {title: '版本', dataIndex: 'revision', width: tokens.columns.version},
          {title: '状态', dataIndex: 'status', width: tokens.columns.status},
          {title: '申请人', dataIndex: 'maker', render: person, width: tokens.columns.owner},
          {title: '理由', dataIndex: 'reason', width: tokens.columns.narrative},
          {
            title: '独立复核',
            width: tokens.columns.narrative,
            render: (_, r) => (r.review ? `${person(r.review.user)} · ${r.review.reason}` : '待办理')
          }
        ]}
      />
    </section>
  );
}
export default function ApprovalMigrationPanel({state, user, transact, navigate}) {
  const [selected, setSelected] = useState(null),
    [reason, setReason] = useState(''),
    [review, setReview] = useState(''),
    [error, setError] = useState('');
  const documents = Object.values(state.docs).filter(d => {
      try {
        const actor = requireAccess(state, effectiveUser(state, user), 'read', d, 'AUTH');
        requireAccess(state, actor, 'read', d, d.code);
        return true;
      } catch {
        return false;
      }
    }),
    requests = documents.flatMap(d => (d.approvalMigrations || []).map(r => ({...r, code: d.code})));
  const d = selected && documents.find(d => d.id === selected.document),
    r = d?.approvalMigrations?.find(r => r.id === selected.requestId);
  let preview, previewError;
  if (d)
    try {
      preview = r?.submitted || r?.preview || previewApprovalMigration(state, d);
    } catch (e) {
      previewError = e.message;
    }
  const open = r => {
    setSelected({document: r.document, requestId: r.id});
    setReason(r.reason);
    setReview('');
    setError('');
  };
  const act = async action => {
    let message;
    const ok = await transact(s => {
      try {
        return approvalMigrationCommand(
          s,
          action,
          {...selected, revision: r?.revision, reason: ['approve', 'reject'].includes(action) ? review : reason},
          user
        );
      } catch (e) {
        message = e.message;
        throw e;
      }
    }, action);
    if (ok) {
      setError('');
      if (['approve', 'reject'].includes(action)) setSelected(null);
    } else setError(message || '办理失败，输入已保留');
  };
  return (
    <section className="surface">
      <div className="section-title">
        <Title level={5}>指定审批实例迁移</Title>
        <Button
          onClick={() => {
            setSelected({document: '', requestId: 'AM-' + crypto.randomUUID()});
            setReason('');
            setReview('');
            setError('');
          }}
        >
          新建迁移申请
        </Button>
      </div>
      <Alert
        showIcon
        type="info"
        title="独立批准后才更换未完成节点的承接人"
        description="发布权限或审批路由不会自动改变待审实例。保留已完成审批事实及原业务日期；旧实例缺少原角色与授权依据时，继续按原路由办理，或退回重新送审建立依据。"
      />
      <Table
        rowKey="id"
        size="small"
        scroll={{x: 'max-content'}}
        dataSource={requests}
        columns={[
          {
            title: '申请编号',
            dataIndex: 'id',
            render: (_, r) => (
              <Button type="link" onClick={() => open(r)}>
                {r.id}
              </Button>
            )
          },
          {
            title: '指定实例',
            dataIndex: 'document',
            render: (_, r) => (
              <Button type="link" onClick={() => navigate(r.code, 'D', r.document)}>
                {r.document}
              </Button>
            )
          },
          {title: '申请人', dataIndex: 'maker', render: person, width: tokens.columns.owner},
          {title: '状态', dataIndex: 'status', width: tokens.columns.status},
          {title: '理由', dataIndex: 'reason', width: tokens.columns.narrative},
          {title: '复核人', render: (_, r) => (r.review ? person(r.review.user) : '待复核')}
        ]}
      />
      <Modal
        open={!!selected}
        title="指定审批实例迁移申请"
        width={tokens.overlay.wide}
        onCancel={() => setSelected(null)}
        footer={
          <Space wrap>
            <Button onClick={() => setSelected(null)}>关闭</Button>
            {!r && (
              <Button disabled={!d || !!previewError} onClick={() => act('draft')}>
                保存迁移草稿
              </Button>
            )}
            {r && r.maker === user.id && ['草稿', '已退回'].includes(r.status) && (
              <>
                <Button onClick={() => act('save')}>保存迁移理由</Button>
                {r.status === '草稿' && (
                  <Button type="primary" disabled={reason !== r.reason} onClick={() => act('submit')}>
                    送审迁移申请
                  </Button>
                )}
              </>
            )}
            {r?.status === '待审核' &&
              ['审核员', '记账员'].includes(user.role) &&
              r.maker !== user.id &&
              d.maker !== user.id && (
                <>
                  <Button onClick={() => act('reject')}>退回迁移申请</Button>
                  <Button type="primary" onClick={() => act('approve')}>
                    独立批准迁移
                  </Button>
                </>
              )}
          </Space>
        }
      >
        {error && <Alert type="error" showIcon title={error} />}
        {previewError && <Alert type="warning" showIcon title={previewError} />}
        <Space orientation="vertical" className="full-control" size="middle">
          <label>
            指定待审实例
            <Select
              className="full-control"
              aria-label="指定待审实例"
              disabled={!!r}
              value={selected?.document || undefined}
              showSearch
              optionFilterProp="label"
              options={documents
                .filter(d => d.status === '待审核')
                .map(d => ({value: d.id, label: `${d.id} · ${d.code} · 待审节点 ${(d.approvalPlan?.index || 0) + 1}`}))}
              onChange={document => {
                setSelected({...selected, document});
                setError('');
              }}
            />
          </label>
          <Comparison preview={preview} />
          {r && <MigrationRevisionHistory request={r} />}
          <label>
            迁移理由
            <Input.TextArea
              aria-label="迁移理由"
              rows={3}
              value={reason}
              disabled={!!r && !(r.maker === user.id && ['草稿', '已退回'].includes(r.status))}
              onChange={e => setReason(e.target.value)}
            />
          </label>
          {r?.status === '草稿' && reason !== r.reason && <Text type="warning">理由已修改，请先保存再送审。</Text>}
          {r?.status === '待审核' &&
            ['审核员', '记账员'].includes(user.role) &&
            r.maker !== user.id &&
            d.maker !== user.id && (
              <label>
                迁移复核意见
                <Input.TextArea
                  aria-label="迁移复核意见"
                  rows={3}
                  value={review}
                  onChange={e => setReview(e.target.value)}
                />
              </label>
            )}
          {r?.review && (
            <Text>
              复核：{person(r.review.user)} · {r.review.reason}
            </Text>
          )}
        </Space>
      </Modal>
    </section>
  );
}
