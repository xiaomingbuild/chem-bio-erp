import {ProductionCostRows, ProductionCountEvidence} from './ProductionCountPanel.jsx';
import {countDocumentView} from './domain/count-read-model.mjs';
import React, {useRef, useState} from 'react';
import {Modal, Button, Typography, Descriptions, Table, Alert, Space} from 'antd';
import {PrinterOutlined, DownloadOutlined} from '@ant-design/icons';
import {tokens} from '../../design-system/theme.jsx';
import {documentTemplate} from './domain/configuration.mjs';
const {Title, Text} = Typography;

export default function DocumentOutput({state, document: original, user, definition, onExport}) {
  const document = countDocumentView(state, original, user);
  const [open, setOpen] = useState(false),
    [error, setError] = useState(''),
    content = useRef(null),
    template = document.blindProjection
      ? {
          title: '盲盘记录',
          columns: ['对象', '物料', '位置', '单位', '本人实盘量'],
          footer: '仅本人实盘记录',
          version: 1
        }
      : documentTemplate(state, document);
  const aliases = {
    物料: 'item',
    产品: 'item',
    数量: 'qty',
    单位: 'unit',
    单价: 'price',
    批次: 'batch',
    金额: 'amount',
    资产名称: 'name',
    原值: 'value'
  };
  const available = definition.map(([key, title]) => ({key, title, dataIndex: key}));
  const picked = template.columns
    .map(name => available.find(c => c.title === name) || available.find(c => c.key === aliases[name]))
    .filter(Boolean);
  const columns = document.blindProjection
    ? [
        {title: '对象', dataIndex: 'id'},
        {title: '物料', dataIndex: 'item'},
        {title: '位置', dataIndex: 'location'},
        {title: '单位', dataIndex: 'unit'},
        {title: '本人实盘量', dataIndex: 'actual'}
      ]
    : picked.length
      ? [...new Map(picked.map(c => [c.key, c])).values()]
      : available;
  const print = () => {
    setError('');
    const popup = window.open('', '_blank');
    if (!popup) {
      setError('浏览器未能打开打印窗口，请允许本页弹出窗口后重试。');
      return;
    }
    popup.document.title = document.id + ' · ' + template.title;
    for (const node of window.document.head.querySelectorAll('style,link[rel="stylesheet"]'))
      popup.document.head.appendChild(node.cloneNode(true));
    const body = content.current.cloneNode(true);
    body.style.padding = tokens.token.paddingLG + 'px';
    popup.document.body.replaceChildren(body);
    popup.document.body.style.background = tokens.token.colorBgContainer;
    popup.document.fonts.ready.then(() => {
      popup.focus();
      popup.print();
    });
  };
  return (
    <>
      <Space>
        <Button aria-label="打印预览" icon={<PrinterOutlined />} onClick={() => setOpen(true)}>
          打印预览
        </Button>
        <Button aria-label="导出单据" icon={<DownloadOutlined />} onClick={() => onExport({document, template})}>
          导出单据
        </Button>
      </Space>
      <Modal
        open={open}
        title="单据打印预览"
        width={tokens.overlay.document}
        onCancel={() => setOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setOpen(false)}>关闭</Button>
            <Button type="primary" aria-label="打印单据" icon={<PrinterOutlined />} onClick={print}>
              打印单据
            </Button>
          </Space>
        }
      >
        {error && <Alert type="error" showIcon title={error} />}
        <article ref={content}>
          <Title level={3}>{template.title}</Title>
          <Text type="secondary">
            {document.id} · {document.date} · {document.org} · 模板 V{template.version || 1}
          </Text>
          <Descriptions
            className="detail-fields"
            column={{xs: 1, sm: 2}}
            items={Object.entries(document.fields).map(([key, value]) => ({
              key,
              label: key,
              children: typeof value === 'object' ? JSON.stringify(value) : String(value ?? '—')
            }))}
          />
          {document.code === 'WIP' && document.productionCostContractVersion ? (
            <ProductionCostRows document={document} />
          ) : (
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={document.lines}
              columns={columns}
            />
          )}
          <ProductionCountEvidence document={document} />
          <Text>{template.footer}</Text>
        </article>
      </Modal>
    </>
  );
}
