import React from 'react';
import {Alert, Button, Checkbox, Descriptions, Input, Space, Table, Typography, Upload} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import {PlusOutlined} from '@ant-design/icons';

// The owning command layer supplies permission-filtered facts and callbacks.
// This component neither resolves rules nor creates successful cleaning facts.
export default function CleaningStandardPanel({
  requirement,
  actual,
  onActualChange,
  onPreview,
  readOnly = false,
  actualReadOnly = readOnly,
  operatorId = '',
  blocked = '',
  release
}) {
  const context = requirement?.context,
    source = requirement?.source,
    rows = requirement?.requirements || [];
  const update = (id, key, value) =>
    onActualChange?.({
      ...actual,
      rows: rows.map(row => {
        const current = actual?.rows?.find(item => item.id === row.id) || {
          id: row.id,
          pass: null,
          result: '',
          operator: ''
        };
        return row.id === id ? {...current, [key]: value, ...(operatorId ? {operator: operatorId} : {})} : current;
      })
    });
  const upload = file => {
    if (file.size > 2 * 1024 * 1024) return false;
    const reader = new FileReader();
    reader.onload = () =>
      onActualChange?.({
        ...actual,
        attachments: [
          ...(actual?.attachments || []),
          {id: crypto.randomUUID(), version: 1, name: file.name, size: file.size, data: reader.result}
        ]
      });
    reader.readAsDataURL(file);
    return false;
  };
  return (
    <section className="surface">
      <Space orientation="vertical" size={tokens.token.padding} style={{width: '100%'}}>
        <div className="section-title">
          <Typography.Title level={5}>清洗标准与实际检查</Typography.Title>
          {onPreview && <Button onClick={onPreview}>刷新标准预览</Button>}
        </div>
        {blocked && <Alert type="warning" showIcon title={blocked} />}
        {!requirement ? (
          <Alert type="info" showIcon title="请明确前后产品、物理设备与清洗依据后预览标准" />
        ) : (
          <>
            <Descriptions
              size="small"
              column={{xs: 1, sm: 2, xl: 3}}
              items={[
                {key: 'standard', label: '标准来源', children: `${source.id} · v${source.version}`},
                {
                  key: 'sop',
                  label: 'SOP 编号 / 版本',
                  children: `${source.content.sopNumber} / ${source.content.sopVersion}`
                },
                {key: 'physical', label: '物理设备', children: context.resource},
                {
                  key: 'previous',
                  label: '前产品',
                  children:
                    context.previousProduct === 'FIRST_USE'
                      ? '已明确核对首次使用'
                      : context.previous?.name || context.previousProduct
                },
                {key: 'next', label: '后产品', children: context.next?.name || context.nextProduct},
                {key: 'revision', label: '设备使用轮次', children: context.useRevision},
                {
                  key: 'validity',
                  label: '有效期',
                  children: `${source.content.validity.durationMinutes} 分钟，自${source.content.validity.origin === 'actualEnd' ? '实际完成' : '质量复核'}起算；${source.content.validity.coverage === 'entireUseWindow' ? '覆盖整个使用窗口' : '须在有效期内开始使用'}`
                },
                {key: 'basis', label: '期限依据', children: source.content.validity.basis},
                ...(release ? [{key: 'released', label: '已复核放行至', children: release.validUntil}] : [])
              ]}
            />
            <Alert
              type="info"
              showIcon
              title="标准仅提供检查要求，实际结果须逐项记录并独立质量复核"
              description={source.content.basis}
            />
            <Space wrap className="section-actions">
              <label>
                实际开始{' '}
                <Input
                  disabled={actualReadOnly}
                  type="datetime-local"
                  aria-label="实际清洗开始时间"
                  value={actual?.actualStart || ''}
                  onChange={event => onActualChange?.({...actual, actualStart: event.target.value})}
                />
              </label>
              <label>
                实际完成{' '}
                <Input
                  disabled={actualReadOnly}
                  type="datetime-local"
                  aria-label="实际清洗完成时间"
                  value={actual?.actualEnd || ''}
                  onChange={event => onActualChange?.({...actual, actualEnd: event.target.value})}
                />
              </label>
            </Space>
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={rows}
              columns={[
                {title: '检查项目', dataIndex: 'name', width: tokens.columns.item},
                {title: '判定依据', dataIndex: 'criterion', width: tokens.columns.narrative},
                {
                  title: '实际结果',
                  render: (_, row) => {
                    const value = actual?.rows?.find(item => item.id === row.id)?.result || '';
                    return actualReadOnly ? (
                      value || '未记录'
                    ) : (
                      <Input.TextArea
                        aria-label={`${row.name}实际结果`}
                        autoSize={{minRows: 2, maxRows: 4}}
                        value={value}
                        onChange={event => update(row.id, 'result', event.target.value)}
                      />
                    );
                  }
                },
                {
                  title: '操作人标识',
                  width: tokens.columns.owner,
                  render: (_, row) => actual?.rows?.find(item => item.id === row.id)?.operator || operatorId || '未记录'
                },
                {
                  title: '检查通过',
                  width: tokens.columns.status,
                  render: (_, row) => {
                    const value = actual?.rows?.find(item => item.id === row.id)?.pass;
                    return actualReadOnly ? (
                      value === true ? (
                        '通过'
                      ) : value === false ? (
                        '不通过'
                      ) : (
                        '未记录'
                      )
                    ) : (
                      <Checkbox
                        aria-label={`${row.name}检查通过`}
                        checked={value === true}
                        onChange={event => update(row.id, 'pass', event.target.checked)}
                      />
                    );
                  }
                }
              ]}
            />
            {!actualReadOnly && (
              <Upload beforeUpload={upload} showUploadList={false}>
                <Button icon={<PlusOutlined />}>上传清洗实际附件</Button>
              </Upload>
            )}
            <Space orientation="vertical">
              {(actual?.attachments || []).map(file => (
                <Space key={file.id}>
                  <a href={file.data} download={file.name}>
                    {file.name}
                  </a>
                  <Typography.Text type="secondary">{file.size} B</Typography.Text>
                  {!actualReadOnly && (
                    <Button
                      type="link"
                      danger
                      onClick={() =>
                        onActualChange?.({...actual, attachments: actual.attachments.filter(row => row.id !== file.id)})
                      }
                    >
                      移除
                    </Button>
                  )}
                </Space>
              ))}
            </Space>
          </>
        )}
      </Space>
    </section>
  );
}
