// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Alert, Button, Form, Row, Card, Col, Empty, Space} from 'antd';
import {Title, Text, go} from '../shell/page-helpers.jsx';
import {tokens} from '../../../design-system/theme.jsx';
import {editable, lineDefaults} from '../erp-store.mjs';
import {PlusOutlined} from '@ant-design/icons';
import {sameActor} from '../ui/access.mjs';

export function renderResearchEditPage(ctx) {
  const {
    busy,
    c,
    cache,
    conflict,
    d,
    dirty,
    discardLocal,
    editableNow,
    form,
    formChanged,
    formField,
    lineInput,
    lines,
    perform,
    saveDoc,
    setLines,
    user
  } = ctx;

  const ro = !editableNow;
  return (
    <>
      {conflict && (
        <Alert
          className="inline-error"
          showIcon
          type="warning"
          title="单据已在其他窗口更新，本页输入已保留"
          action={<Button onClick={discardLocal}>读取最新版本</Button>}
        />
      )}
      <Form form={form} layout="vertical" onValuesChange={formChanged} disabled={ro}>
        <section className="surface form-section">
          <Title level={5}>项目与权属</Title>
          <Row gutter={[tokens.layout.gap, 0]}>
            {['业务日期', '项目', '产品', '研发方式', '权属协议', '阶段'].map(k => formField(k, ro, true))}
          </Row>
        </section>
        <section className="surface form-section">
          <Title level={5}>试验方案与记录</Title>
          <Row gutter={[tokens.layout.gap, 0]}>{['试验版本', '设备'].map(k => formField(k, ro, true))}</Row>
          <div className="section-stack">
            {lines.map((line, index) => (
              <Card
                className="research-trial-card"
                key={line.id}
                title={`试验记录 ${index + 1} · ${line.name || '未命名'}`}
                extra={
                  editable(d) && (
                    <Button
                      type="text"
                      danger
                      aria-label={`删除试验记录 ${index + 1}`}
                      onClick={() => {
                        const next = lines.filter((_, i) => i !== index);
                        setLines(next);
                        cache(next);
                      }}
                    >
                      删除记录
                    </Button>
                  )
                }
              >
                <Row gutter={[tokens.layout.gap, tokens.layout.gap]}>
                  {[
                    ['name', '试验项目', 'text'],
                    ['input', '实际投料量 kg', 'number'],
                    ['output', '实际产出量 kg', 'number'],
                    ['result', '试验结论', 'text'],
                    ['deviation', '偏差与处理', 'text']
                  ].map(([key, label, type]) => (
                    <Col
                      xs={24}
                      sm={key === 'result' || key === 'deviation' ? 24 : 12}
                      xl={key === 'result' || key === 'deviation' ? 12 : 8}
                      key={key}
                    >
                      <div className="research-record-field">
                        <Text strong>{label}</Text>
                        {lineInput(line, key, label, type, index, ro)}
                      </div>
                    </Col>
                  ))}
                </Row>
              </Card>
            ))}
            {editable(d) && (
              <Button
                type="dashed"
                icon={<PlusOutlined />}
                onClick={() => {
                  const next = [...lines, {...lineDefaults('experiments', lines.length), id: 'L' + Date.now()}];
                  setLines(next);
                  cache(next);
                }}
              >
                添加试验记录
              </Button>
            )}
            {!lines.length && <Empty description="尚无试验记录，请添加试验项目" />}
          </div>
        </section>
        <section className="surface form-section supplementary">
          <Title level={5}>技术转移资料</Title>
          <Row gutter={[tokens.layout.gap, 0]}>{formField('转移包', ro)}</Row>
        </section>
      </Form>
      {d.status === '已退回' && <Alert type="warning" showIcon title="审核退回" description={d.reviewNote} />}
      <div className="action-bar research-actions">
        <span className="save-state">{dirty ? '有未保存的修改' : '修改已保存'}</span>
        <Space wrap>
          <Button onClick={() => go(c, 'D', d.id)}>返回项目详情</Button>
          {editableNow && (
            <Button onClick={saveDoc} loading={busy}>
              {editable(d) ? '保存项目草稿' : '保存试验执行记录'}
            </Button>
          )}
          {editable(d) && sameActor(d.maker, user.id) && (
            <Button type="primary" disabled={dirty} onClick={() => perform('submit')} loading={busy}>
              提交试验方案审核
            </Button>
          )}
          {d.status === '已批准' && (
            <Button
              type="primary"
              disabled={dirty || user.role !== '执行员'}
              onClick={() => perform('execute')}
              loading={busy}
            >
              建立技术转移评审
            </Button>
          )}
        </Space>
      </div>
    </>
  );
}
