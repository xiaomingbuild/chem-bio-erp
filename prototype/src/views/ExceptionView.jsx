// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Title, Text, go} from '../shell/page-helpers.jsx';
import {Descriptions, Alert, Empty, Divider, Space, Button} from 'antd';
import {cancellable} from '../erp-store.mjs';
import {sameActor} from '../ui/access.mjs';

export function renderException(ctx) {
  const {ask, c, d, history, rawState, recoverBlock, user} = ctx;

  return (
    <section className="surface">
      <Title level={4}>异常处理</Title>
      <Descriptions
        items={[
          {key: 'id', label: '业务单据', children: d.id},
          {key: 'status', label: '单据状态', children: d.status},
          {key: 'owner', label: '责任人', children: d.exception?.owner || d.owner}
        ]}
      />
      {d.exception ? (
        <Alert showIcon type="warning" title={d.exception.reason} />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前未登记异常" />
      )}
      {d.operationFailure && d.exception?.origin !== '操作失败' && (
        <Alert showIcon type="error" title="最近一次操作失败" description={d.operationFailure.reason} />
      )}
      <Divider />
      <Space wrap>
        <Button onClick={() => ask('exception', '登记异常')}>登记异常</Button>
        {d.exception && recoverBlock() && <Text type="secondary">{recoverBlock()}</Text>}
        <Button disabled={!d.exception || !!recoverBlock()} onClick={() => ask('recover', '确认恢复依据')}>
          解除异常
        </Button>
        {cancellable(d, rawState) && sameActor(d.maker, user.id) && (
          <Button danger onClick={() => ask('cancel', '取消未执行单据')}>
            取消未执行单据
          </Button>
        )}
        <Button onClick={() => go(c, 'E', d.id)}>返回办理</Button>
      </Space>
      <Divider />
      {history()}
    </section>
  );
}
