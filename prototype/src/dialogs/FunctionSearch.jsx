// WP-04 R2-2: moved verbatim from the return of main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Modal, Input, Menu, Empty} from 'antd';
import {SearchOutlined} from '@ant-design/icons';

export function renderFunctionSearch(ctx) {
  const {
    closeFunctionSearch,
    functionSearchInput,
    functionSearchOpen,
    navSearch,
    openSearchResult,
    searchEntries,
    searchGroups,
    setNavSearch
  } = ctx;
  return (
    <Modal
      title="功能搜索"
      open={functionSearchOpen}
      onCancel={closeFunctionSearch}
      footer={null}
      afterOpenChange={open => {
        if (open) functionSearchInput.current?.focus();
      }}
    >
      <Input
        ref={functionSearchInput}
        aria-label="功能名称"
        prefix={<SearchOutlined />}
        placeholder="输入功能名称，如采购发票、库存"
        allowClear
        value={navSearch}
        onChange={e => setNavSearch(e.target.value)}
        onPressEnter={event => {
          event.preventDefault();
          if (searchEntries.length === 1) openSearchResult(searchEntries[0].key);
        }}
      />
      <div className="function-search-results">
        {searchEntries.length ? (
          <Menu selectable={false} items={searchGroups} onClick={({key}) => openSearchResult(key)} />
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={navSearch.trim() ? '未找到可用功能，请换个关键词' : '输入名称查找功能入口'}
          />
        )}
      </div>
    </Modal>
  );
}
