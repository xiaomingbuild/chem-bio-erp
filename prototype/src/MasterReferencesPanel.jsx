import React from 'react';
import {Alert, Button, Space, Table, Typography} from 'antd';
import {masterReferences} from './domain/master-references.mjs';

export default function MasterReferencesPanel({state, document: d, navigate}) {
  const party = d.code === 'BP',
    rows = masterReferences(state, d);
  return (
    <section className="surface section-stack">
      <Typography.Title level={5}>身份、引用与变更限制</Typography.Title>
      <Alert
        showIcon
        type="info"
        title={party ? '同一信用代码沿用同一主体' : '库存基本单位：kg'}
        description={
          party
            ? '客户和供应商资格可分别建立，历史合同、未清款和凭证保持原主体。已有客商不能通过改名或替换信用代码合并；不同法律主体请新建独立档案，原主体按原合同结清未清款。'
            : '已发布档案保留历史；吨、克及包装规格的变化请在计量与包装中新建版本、模拟并审核生效，历史单据继续引用原版本。'
        }
      />
      <Space wrap className="section-actions">
        {!party && <Button onClick={() => navigate('CFG')}>维护计量与包装版本</Button>}
        {party && (
          <>
            <Button onClick={() => navigate('BP')}>管理客商档案与资格</Button>
            <Button onClick={() => navigate('FUNDS')}>核对原主体未清款</Button>
          </>
        )}
      </Space>
      <Table
        size="small"
        rowKey="rowKey"
        dataSource={rows.map((row, index) => ({...row, rowKey: row.kind + ':' + row.id + ':' + index}))}
        pagination={{defaultPageSize: 10, showSizeChanger: true}}
        scroll={{x: 'max-content'}}
        columns={[
          {title: '引用对象', dataIndex: 'id'},
          {title: '类型', dataIndex: 'kind'},
          {title: '状态', dataIndex: 'status'},
          {
            title: '来源',
            dataIndex: 'source',
            render: id =>
              state.docs[id] ? (
                <Button type="link" onClick={() => navigate(state.docs[id].code, 'D', id)}>
                  {id}
                </Button>
              ) : (
                id
              )
          }
        ]}
      />
    </section>
  );
}
