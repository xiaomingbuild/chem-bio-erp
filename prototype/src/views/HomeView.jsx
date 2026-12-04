// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Title, Text, go, modules} from '../shell/page-helpers.jsx';
import {date, org, planEquipmentBlock} from '../erp-store.mjs';
import {Space, Tag, Button} from 'antd';
import WorkBenchPanel from '../WorkBenchPanel.jsx';

export function renderHome(ctx) {
  const {rawState, setGuide, state, user} = ctx;

  return (
    <>
      <div className="page-heading">
        <div>
          <Title level={2}>工作台</Title>
          <Text type="secondary">
            {date} · {org}
          </Text>
        </div>
        <Space wrap className="home-guide">
          <Tag>演示数据</Tag>
          <Text type="secondary">本地原型，单据均为演示样例</Text>
          <Button type="primary" ghost onClick={() => setGuide(true)}>
            完整业务演练
          </Button>
        </Space>
      </div>
      <WorkBenchPanel state={state} user={user} navigate={go} planBlock={plan => planEquipmentBlock(rawState, plan)} />
    </>
  );
}

export function renderReview(ctx) {
  const {dataTable} = ctx;

  return (
    <section className="surface">
      <Title level={3}>评审资料</Title>
      <p>业务界面不显示流程编号。以下映射用于独立评审。</p>
      {dataTable(
        modules.map(m2 => ({id: m2.flow, name: m2.name, source: m2.source})),
        [
          ['id', '流程'],
          ['name', '业务模块'],
          ['source', '原文来源']
        ]
      )}
      {__HAS_REVIEW_FILES__ && (
        <a href="./review/flows/F-PR.svg" target="_blank" rel="noreferrer">
          采购申请泳道图
        </a>
      )}
    </section>
  );
}
