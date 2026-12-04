import React, {useState} from 'react';
import {Button, Space, Modal, Form, Input, Alert} from 'antd';
import {voucherAction} from './erp-store.mjs';
import {financeAction} from './domain/ledger.mjs';
export default function VoucherActions({voucher: v, user, transact}) {
  const [action, setAction] = useState(null),
    [reason, setReason] = useState(''),
    [period, setPeriod] = useState(v.period);
  const titles = {
    sign: '签字确认',
    archive: '整理归档',
    void: '撤销未记账凭证',
    reverse: '生成关联冲销凭证',
    reissue: '重新生成凭证'
  };
  const apply = async () => {
    if (
      await transact(
        s =>
          action === 'reverse'
            ? financeAction(s, 'reverse', {voucher: v.id, org: v.org, period, reason}, user)
            : voucherAction(s, [v.id], action, user, reason),
        action
      )
    )
      setAction(null);
  };
  const open = a => {
    setAction(a);
    setReason('');
    setPeriod(v.period);
  };
  return (
    <>
      <Space wrap>
        {user.role === '记账员' && (
          <>
            {!['已作废', '已记账'].includes(v.status) &&
              !v.signedBy &&
              v.lines.some(l => String(l.account).startsWith('1002')) && (
                <Button type="link" onClick={() => open('sign')}>
                  签字
                </Button>
              )}
            {v.status === '已记账' && (
              <>
                <Button type="link" onClick={() => open('reverse')}>
                  关联冲销
                </Button>
                {!v.archive && (
                  <Button type="link" onClick={() => open('archive')}>
                    整理归档
                  </Button>
                )}
              </>
            )}
            {['待审核', '已审核'].includes(v.status) && (
              <Button type="link" onClick={() => open('void')}>
                撤销凭证
              </Button>
            )}
            {v.status === '已作废' && !v.reissuedAs && (
              <Button type="link" onClick={() => open('reissue')}>
                重新生成
              </Button>
            )}
          </>
        )}
      </Space>
      <Modal
        title={titles[action]}
        open={!!action}
        onCancel={() => setAction(null)}
        onOk={apply}
        okText="确认"
        cancelText="取消"
      >
        <Alert
          type="info"
          showIcon
          title={v.id}
          description={
            action === 'reverse'
              ? '生成待审核的反向凭证，原凭证保留。业务数量、应收应付等更正应从原业务办理，完成后核对子账。'
              : action === 'void'
                ? '保留原编号、来源和撤销记录；原业务事实不撤销。可重新生成后独立审核记账，未补齐前月结对账会提示差异。'
                : action === 'archive'
                  ? '按期间和原凭证编号保存归档索引及行快照；保留原编号和审计记录。'
                  : '按演练岗位权限办理；签字制度是否强制由有效凭证规则决定。'
          }
        />
        {action === 'reverse' && (
          <Form.Item label="更正期间">
            <Input aria-label="更正期间" value={period} onChange={e => setPeriod(e.target.value)} />
          </Form.Item>
        )}
        <Form.Item label="办理依据">
          <Input.TextArea aria-label="凭证办理依据" rows={3} value={reason} onChange={e => setReason(e.target.value)} />
        </Form.Item>
      </Modal>
    </>
  );
}
