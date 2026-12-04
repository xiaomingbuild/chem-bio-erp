// WP-04 R2-2: moved verbatim from the return of main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Drawer, Alert, Divider, Form, Select, Space, Button, Tooltip} from 'antd';
import {tokens} from '../../../design-system/theme.jsx';
import {users} from '../erp-store.mjs';
import {go} from '../shell/page-helpers.jsx';
import DemoGuide from '../DemoGuide.jsx';

export function renderDemoToolsDrawer(ctx) {
  const {canReset, reset, setGuide, setTools, setUserID, tools, userID} = ctx;
  return (
    <Drawer title="演示工具" open={tools} onClose={() => setTools(false)} size={tokens.overlay.compact}>
      <Alert
        type="info"
        showIcon
        title="本地原型环境"
        description="所有业务数据为演示数据，银行、税务、设备及外部系统未连接。附件保存在当前浏览器。"
      />
      <Divider />
      <Form layout="vertical">
        <Form.Item label="演示用户">
          <Select
            aria-label="选择演示用户"
            value={userID}
            onChange={setUserID}
            options={users.map(u => ({value: u.id, label: u.name + ' · ' + u.role}))}
          />
        </Form.Item>
      </Form>
      <Space wrap>
        <Button
          onClick={() => {
            setTools(false);
            go('OPS');
          }}
        >
          备份与恢复
        </Button>
        <Tooltip title={canReset ? undefined : '需要完整组织与仓库范围、运行管理执行权限的管理员'}>
          <span>
            <Button danger disabled={!canReset} onClick={reset}>
              重置演示数据
            </Button>
          </span>
        </Tooltip>
      </Space>
      <Divider />
      <Space orientation="vertical">
        <Button
          onClick={() => {
            setTools(false);
            setGuide(true);
          }}
        >
          完整业务演练
        </Button>
        <a href="#/COVERAGE/L" onClick={() => setTools(false)}>
          查看评审映射
        </a>
        <a href="./components.html" target="_blank" rel="noreferrer">
          查看组件规范
        </a>
      </Space>
    </Drawer>
  );
}

export function renderDemoGuide(ctx) {
  const {guide, setGuide, setUserID, state, user, userID} = ctx;
  return (
    <DemoGuide
      open={guide}
      onClose={() => setGuide(false)}
      state={state}
      user={user}
      userID={userID}
      onUserChange={setUserID}
      navigate={go}
    />
  );
}
