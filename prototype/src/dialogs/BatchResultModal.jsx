// WP-04 R2-2: moved verbatim from the return of main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Modal, Button} from 'antd';

export function renderBatchResultModal(ctx) {
  const {batchResults, dataTable, setBatchResults} = ctx;
  return (
    <Modal
      title="批量处理逐项结果"
      open={batchResults.length > 0}
      onCancel={() => setBatchResults([])}
      footer={<Button onClick={() => setBatchResults([])}>关闭</Button>}
    >
      {dataTable(batchResults, [
        ['id', '单据或凭证'],
        ['result', '结果'],
        ['detail', '处理说明']
      ])}
    </Modal>
  );
}
