// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Menu} from 'antd';
import {tokens} from '../../../design-system/theme.jsx';
import {DashboardOutlined, AccountBookOutlined} from '@ant-design/icons';
import {canAccess} from '../ui/access.mjs';
import {groups, go} from './page-helpers.jsx';

export function renderNavigation(ctx) {
  const {activeMenu, menuEntries, menuGroups, openGroups, setMobile, setOpenGroups, user} = ctx;
  return (
    <>
      <div className="brand">
        <span>CB</span>
        <div>
          示例化工生物<small>企业资源管理</small>
        </div>
      </div>
      <Menu
        mode="inline"
        inlineIndent={tokens.layout.menuInlineIndent}
        selectedKeys={[activeMenu]}
        openKeys={openGroups}
        onOpenChange={setOpenGroups}
        items={[
          {key: 'HOME', label: '工作台', icon: <DashboardOutlined />},
          ...(canAccess(user, [
            ['modules', () => 'DASH'],
            ['operations', () => 'read']
          ])
            ? [{key: 'DASH', label: '经营驾驶舱', icon: <AccountBookOutlined />}]
            : []),
          ...menuGroups
        ]}
        onClick={({key}) => {
          if (!groups.includes(key)) {
            const entry = menuEntries.find(e => e.key === key);
            go(entry?.code || key, entry?.view || 'L');
            setMobile(false);
          }
        }}
      />
    </>
  );
}
