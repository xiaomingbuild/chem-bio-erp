// WP-04 R2-1: module constants and pure helpers moved verbatim from main.jsx.
import React from 'react';
import rawModules from '../modules.json';
import {moduleDisplayName, navigationGroups} from '../navigation.mjs';
import {Layout, Typography, DatePicker} from 'antd';
import {
  AccountBookOutlined,
  InboxOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
  ExperimentOutlined,
  CheckCircleOutlined
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {readJSON, sessionStore} from '../ui/browser-storage.mjs';

export const modules = rawModules.map(m => ({...m, name: moduleDisplayName(m.code, rawModules)}));

export const {Sider, Header, Content} = Layout,
  {Title, Text} = Typography;

export const groups = navigationGroups.map(g => g.name),
  icons = {
    财务管理: <AccountBookOutlined />,
    仓储管理: <InboxOutlined />,
    管理配置: <SettingOutlined />,
    采购管理: <ShoppingCartOutlined />,
    生产管理: <ExperimentOutlined />,
    质量管理: <CheckCircleOutlined />,
    销售管理: <ShoppingCartOutlined />
  };

export const isNarrative = k => /说明|原因|意见|理由|依据|方案|条件|条款|结论|备注|转移包|签署证据|偏差与处理/.test(k);

// G-GAP-60 F-RCV-N01 / F-SHIP-N02 / F-RET-N04/N05: header fields removed from these steps stay visible on older documents.
export const retiredFields = {
  RCV: ['库位'],
  SHIP: ['库位'],
  RET: ['批次', '处理方式', '退货数量', '退款金额', '红票依据']
};

export const money = n => Number(n || 0).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});

export const equipmentReady = e => Boolean(e?.clean && (!e.lastClean || e.lastClean.reviewedAt));

export function BusinessDate({value, onChange, time = false, ...props}) {
  const parsed = value ? dayjs(value) : null;
  return (
    <DatePicker
      {...props}
      value={parsed?.isValid() ? parsed : null}
      format={time ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD'}
      showTime={time ? {format: 'HH:mm'} : false}
      onChange={(_, text) => onChange?.(time ? String(text).replace(' ', 'T') : text)}
      className="full-control"
    />
  );
}

export function go(c = 'HOME', v = 'L', id) {
  location.hash = `/${c}/${v}${id ? '/' + encodeURIComponent(id) : ''}`;
}

export function writeDownload(name, data, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], {type}));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export const businessName = d =>
  d.fields['供应商'] ||
  d.fields['客户'] ||
  d.fields['主体名称'] ||
  d.fields['客商'] ||
  d.fields['产品'] ||
  d.fields['项目'] ||
  d.fields['设备'] ||
  d.fields['批次'] ||
  d.fields['期间'] ||
  d.lines[0]?.item ||
  d.lines[0]?.name ||
  '—';

export const tableProps = {
  size: 'small',
  pagination: {defaultPageSize: 10, showSizeChanger: true},
  scroll: {x: 'max-content'}
};

export function initialFilters() {
  return readJSON(sessionStore, 'erp-list-' + (location.hash.replace(/^#\/?/, '') || 'HOME').split('/')[0], {});
}
