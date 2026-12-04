// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Layout, Drawer, Space, Button, Breadcrumb, Tooltip, Result, Alert, Tabs, Tag} from 'antd';
import {ContactGate} from './ContactGate.jsx';
import {gatedCode, mailto} from '../public-edition.mjs';
import {Sider, Header, Content, go, Title, Text, modules} from './page-helpers.jsx';
import {tokens, Status} from '../../../design-system/theme.jsx';
import {
  MenuOutlined,
  SearchOutlined,
  MoreOutlined,
  ArrowLeftOutlined,
  PlusOutlined,
  MailOutlined
} from '@ant-design/icons';
import {moduleAllowed, canAccess} from '../ui/access.mjs';
import {ownerSection, configSections, extraPages} from '../navigation.mjs';
import DashboardPanel from '../DashboardPanel.jsx';
import {DomainWorkspace} from '../DomainPanels.jsx';
import {configurationVisibleImpact} from '../domain/configuration.mjs';
import DemandSummaryPanel from '../DemandSummaryPanel.jsx';
import {writeJSON, sessionStore} from '../ui/browser-storage.mjs';
import {TransferPanel} from '../TransferPanel.jsx';
import {renderFunctionSearch} from '../dialogs/FunctionSearch.jsx';
import {renderDemoToolsDrawer, renderDemoGuide} from '../dialogs/DemoToolsDrawer.jsx';
import {renderBatchResultModal} from '../dialogs/BatchResultModal.jsx';
import {renderBusinessOperationModal} from '../dialogs/BusinessOperationModal.jsx';
import {renderVoucherDrawer} from '../dialogs/VoucherDrawer.jsx';

export function renderAppShell(ctx, nav) {
  const {
    actions,
    allNames,
    approval,
    c,
    canCreateDocument,
    configSection,
    createDisabledReason,
    createDoc,
    currentGroup,
    d,
    detailPage,
    download,
    editPage,
    exception,
    hash,
    home,
    id,
    invalid,
    lastError,
    listPage,
    m,
    mobile,
    owner,
    queryPage,
    rawState,
    referenceLabel,
    review,
    setFunctionSearchOpen,
    setMobile,
    setTools,
    state,
    title,
    transact,
    user,
    v,
    validationDescription,
    view
  } = ctx;
  return (
    <Layout className="shell">
      <Sider width={tokens.layout.sidebar} className="desktop-nav" theme="light">
        {nav}
      </Sider>
      <Drawer
        title="功能导航"
        placement="left"
        open={mobile}
        onClose={() => setMobile(false)}
        classNames={{body: 'navigation-drawer-body'}}
      >
        {nav}
      </Drawer>
      <Layout className="main-layout">
        <Header className="topbar">
          <Space className="topbar-location">
            <Button
              className="mobile-menu"
              aria-label="打开导航"
              icon={<MenuOutlined />}
              onClick={() => setMobile(true)}
            />
            <Breadcrumb
              items={[
                {title: '示例化工生物'},
                {title: c === 'DASH' ? '经营驾驶舱' : currentGroup || '工作台'},
                ...(owner && moduleAllowed(user, owner)
                  ? [
                      {
                        title: (
                          <a href={'#/' + owner + '/L' + (owner === 'CFG' ? '?section=' + ownerSection[c] : '')}>
                            {owner === 'CFG' ? configSections[ownerSection[c]].name : extraPages[owner].name}
                          </a>
                        )
                      }
                    ]
                  : []),
                ...(m || extraPages[c]
                  ? [{title: c === 'CFG' && configSection ? configSections[configSection]?.name : allNames[c]}]
                  : [])
              ]}
            />
          </Space>
          <Space className="topbar-actions">
            <Tooltip title="查找功能入口">
              <Button
                type="text"
                aria-label="功能搜索"
                icon={<SearchOutlined />}
                onClick={() => setFunctionSearchOpen(true)}
              >
                <span className="function-search-label">功能搜索</span>
              </Button>
            </Tooltip>
            <Tag>公开演示版</Tag>
            <Button type="link" icon={<MailOutlined />} href={mailto()}>
              <span className="function-search-label">获取完整版</span>
            </Button>
            <span className="current-user">
              {user.name} · {user.role}
            </span>
            <Button type="text" icon={<MoreOutlined />} aria-label="演示工具" onClick={() => setTools(true)} />
          </Space>
        </Header>
        <Content className="workspace" data-page-id={m ? 'P-' + c + '-' + v : 'P-' + c}>
          {!canAccess(user, [
            ['modules', () => c],
            ['operations', () => 'read']
          ]) ? (
            <Result
              status="403"
              title="当前岗位没有此功能授权"
              subTitle="请联系管理员核对生效中的岗位、组织和仓库范围。"
            />
          ) : gatedCode(c) ? (
            <ContactGate code={gatedCode(c)} name={allNames[gatedCode(c)]} />
          ) : c === 'HOME' ? (
            home()
          ) : c === 'DASH' ? (
            <DashboardPanel state={rawState} user={user} navigate={go} />
          ) : c === 'COVERAGE' ? (
            review()
          ) : c === 'CO' ? (
            <Result
              status="info"
              title="成本对象旧入口已停用"
              subTitle="成本政策在基础配置维护；成本对象完整性及归集任务在成本核算工作台办理。"
              extra={
                <Space wrap>
                  <Button type="primary" onClick={() => go('CFG', 'L?section=rules')}>
                    打开基础配置
                  </Button>
                  <Button onClick={() => go('COSTRUN', 'L')}>打开成本核算</Button>
                </Space>
              }
            />
          ) : extraPages[c] && !(['MIG', 'CLOSE'].includes(c) && id) ? (
            <>
              {lastError && (
                <Alert
                  className="inline-error"
                  type="error"
                  showIcon
                  title={lastError}
                  description={validationDescription}
                />
              )}
              <DomainWorkspace
                key={c + (hash.split('?')[1] || '')}
                code={c}
                state={state}
                user={user}
                transact={transact}
                navigate={go}
                hasHiddenConfigurationImpact={
                  c === 'CFG' ? record => configurationVisibleImpact(rawState, record, user).hidden : undefined
                }
              />
            </>
          ) : !m || invalid ? (
            <ContactGate code={null} name={null} />
          ) : (
            <>
              <div className="page-heading">
                <div className="page-title">
                  {d && <Button type="text" icon={<ArrowLeftOutlined />} aria-label="返回列表" onClick={() => go(c)} />}
                  <div>
                    <Title level={2}>{title}</Title>
                    {d && (
                      <div className="document-meta">
                        <Text>{referenceLabel(d.id)}</Text>
                        <Status value={d.status} />
                        {d.quality && <Status value={d.quality} />}
                      </div>
                    )}
                  </div>
                </div>
                {d ? (
                  view === 'D' ? (
                    actions()
                  ) : null
                ) : (
                  <Space wrap>
                    {['PO', 'SO'].includes(c) && <Button onClick={() => go('CTR', 'Q')}>合同版本与履约</Button>}
                    {c === 'PLAN' && (
                      <DemandSummaryPanel
                        state={state}
                        user={user}
                        modules={modules}
                        transact={transact}
                        navigate={go}
                      />
                    )}
                    {['FIN', 'SHIP'].includes(c) && (
                      <Button
                        onClick={() => {
                          writeJSON(
                            sessionStore,
                            'cb-erp-view-v13:operational:view',
                            c === 'FIN' ? 'production' : 'sales-shipped'
                          );
                          writeJSON(sessionStore, 'cb-erp-view-v13:STOCKOPS:tab', 'reports');
                          go('STOCKOPS');
                        }}
                      >
                        查看产销统计
                      </Button>
                    )}
                    {['RCV', 'SHIP'].includes(c) ? (
                      <Button
                        type="primary"
                        onClick={() => go(c === 'RCV' ? 'PO' : 'SO')}
                        disabled={
                          !canAccess(user, [
                            ['modules', () => (c === 'RCV' ? 'PO' : 'SO')],
                            ['operations', () => 'read']
                          ])
                        }
                      >
                        从{c === 'RCV' ? '采购' : '销售'}订单生成{c === 'RCV' ? '收货' : '发货'}任务
                      </Button>
                    ) : c === 'REL' ? (
                      <Text type="secondary">批次放行由检验合格单自动生成</Text>
                    ) : c === 'REC' ? (
                      <Button
                        type="primary"
                        onClick={() => go('RD', 'Q?tab=transfer')}
                        disabled={
                          !canAccess(user, [
                            ['modules', () => 'RD'],
                            ['operations', () => 'read']
                          ])
                        }
                      >
                        从已批准技术转移建立配方
                      </Button>
                    ) : canCreateDocument ? (
                      <Button aria-label={'新建' + m.name} type="primary" icon={<PlusOutlined />} onClick={createDoc}>
                        新建{m.name}
                      </Button>
                    ) : (
                      <>
                        <Tooltip title={createDisabledReason}>
                          <span className="disabled-action">
                            <Button aria-label={'新建' + m.name} type="primary" icon={<PlusOutlined />} disabled>
                              新建{m.name}
                            </Button>
                          </span>
                        </Tooltip>
                        <Text type="secondary" data-create-block>
                          {createDisabledReason}
                        </Text>
                      </>
                    )}
                  </Space>
                )}
              </div>
              {!d && (
                <Tabs
                  activeKey={['L', 'A', 'E', 'X', 'Q'].includes(view) ? view : 'L'}
                  onChange={v2 => go(c, v2)}
                  items={[
                    {key: 'L', label: '全部单据'},
                    {key: 'A', label: '待审核'},
                    {key: 'E', label: '待执行'},
                    {key: 'X', label: '异常单据'},
                    {
                      key: 'Q',
                      label:
                        c === 'MOV'
                          ? '在途与接收'
                          : c === 'CTR'
                            ? '合同版本与履约'
                            : c === 'RD'
                              ? '协议与方案版本'
                              : '业务台账'
                    }
                  ]}
                />
              )}{' '}
              {lastError && (
                <Alert
                  className="inline-error"
                  type="error"
                  showIcon
                  title={lastError}
                  description={validationDescription}
                />
              )}{' '}
              {invalid ? null : !d ? (
                view === 'Q' ? (
                  queryPage()
                ) : (
                  listPage()
                )
              ) : view === 'A' ? (
                approval()
              ) : view === 'D' || v.startsWith('N') ? (
                detailPage()
              ) : view === 'X' ? (
                exception()
              ) : view === 'Q' ? (
                queryPage()
              ) : view === 'E' && c === 'MOV' && d.transfer ? (
                <TransferPanel
                  state={state}
                  user={user}
                  transact={transact}
                  document={d.id}
                  navigate={go}
                  onExport={rows => download('库存调拨-查询结果.json', rows)}
                />
              ) : view === 'E' && d.status !== '已批准' ? (
                <Result
                  title={d.status === '已完成' ? '该单据已完成' : '该单据尚未批准'}
                  subTitle={d.status === '已完成' ? '可在详情中查看执行结果和关联单据。' : '请先完成提交和审核。'}
                  extra={<Button onClick={() => go(c, 'D', d.id)}>查看详情</Button>}
                />
              ) : (
                editPage()
              )}
            </>
          )}
        </Content>
      </Layout>
      {renderFunctionSearch(ctx)}
      {renderDemoToolsDrawer(ctx)}
      {renderDemoGuide(ctx)}
      {renderBatchResultModal(ctx)}
      {renderBusinessOperationModal(ctx)}
      {renderVoucherDrawer(ctx)}
    </Layout>
  );
}
