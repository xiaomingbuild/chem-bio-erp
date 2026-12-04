// WP-04 R2-2: moved verbatim from the return of main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Drawer, Descriptions, Button, Space} from 'antd';
import {tokens, Status} from '../../../design-system/theme.jsx';
import {Text} from '../shell/page-helpers.jsx';
import VoucherAuxiliaryPanel from '../VoucherAuxiliaryPanel.jsx';
import {canAccess} from '../ui/access.mjs';
import {voucherAction} from '../erp-store.mjs';
import VoucherActions from '../VoucherActions.jsx';

export function renderVoucherDrawer(ctx) {
  const {dataTable, reversalSource, setVoucherDetail, transact, user, voucherDetail} = ctx;
  return (
    <Drawer
      title={voucherDetail?.id}
      open={!!voucherDetail}
      onClose={() => setVoucherDetail(null)}
      size={tokens.overlay.record}
    >
      {voucherDetail && (
        <>
          <Descriptions
            items={[
              {key: 'source', label: '来源', children: voucherDetail.source},
              {key: 'status', label: '状态', children: <Status value={voucherDetail.status} />},
              ...(voucherDetail.reversalOf
                ? [
                    {
                      key: 'original',
                      label: '原凭证',
                      children: reversalSource ? (
                        <Button type="link" onClick={() => setVoucherDetail(reversalSource)}>
                          {reversalSource.id}
                        </Button>
                      ) : (
                        <Text type="secondary">原凭证当前不可查看</Text>
                      )
                    }
                  ]
                : [])
            ]}
          />
          {dataTable(voucherDetail.lines, [
            ['summary', '摘要'],
            ['account', '科目'],
            ['aux', '辅助核算'],
            ['debit', '借方'],
            ['credit', '贷方']
          ])}
          <VoucherAuxiliaryPanel document={voucherDetail} />
          <Space wrap className="section-actions">
            {voucherDetail.status === '待审核' &&
              canAccess(user, [
                ['roles', () => ['审核员']],
                ['differentFrom', () => voucherDetail.maker],
                ['operations', () => 'approve']
              ]) && (
                <Button
                  type="primary"
                  onClick={() => transact(s => voucherAction(s, [voucherDetail.id], 'approve', user), 'approve')}
                >
                  审核凭证
                </Button>
              )}
            {voucherDetail.status === '已审核' &&
              canAccess(user, [
                ['roles', () => ['记账员']],
                ['operations', () => 'post']
              ]) && (
                <Button
                  type="primary"
                  disabled={voucherDetail.signatureRequired && !voucherDetail.signedBy}
                  onClick={() => transact(s => voucherAction(s, [voucherDetail.id], 'post', user), 'post')}
                >
                  记账凭证
                </Button>
              )}
            <VoucherActions voucher={voucherDetail} user={user} transact={transact} />
          </Space>
        </>
      )}
    </Drawer>
  );
}
