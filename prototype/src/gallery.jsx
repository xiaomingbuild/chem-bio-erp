import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {
  App,
  Button,
  Space,
  Typography,
  Table,
  Input,
  Select,
  Form,
  InputNumber,
  Drawer,
  Modal,
  Steps,
  Tabs,
  Tree,
  Upload,
  Timeline,
  Empty,
  Skeleton,
  Alert,
  Segmented,
  Divider,
  Switch
} from 'antd';
import {UploadOutlined, PlusOutlined} from '@ant-design/icons';
import {Theme, Status, tokens} from '../../design-system/theme';
import './style.css';
function Gallery() {
  const {message, notification} = App.useApp();
  const [drawer, setDrawer] = useState(false),
    [modal, setModal] = useState(false),
    [density, setDensity] = useState('标准'),
    [scene, setScene] = useState('正常');
  return (
    <div className="gallery">
      <div className="eyebrow">CHEM-BIO ERP / DESIGN SYSTEM 1.0</div>
      <Typography.Title>岗位驱动，状态清楚。</Typography.Title>
      <p>Ant Design 正式组件 · 单一 token 源 · 所有示例均为模拟数据</p>
      <Space wrap>
        <Button type="primary" href="./index.html">
          进入业务原型
        </Button>
        <Segmented options={['标准', '紧凑']} value={density} onChange={setDensity} />
        <Button
          onClick={() =>
            notification.info({
              title: '交接任务已创建',
              description: '下一接收岗位：质量负责人；模拟通知，不发送外部消息。'
            })
          }
        >
          模拟通知
        </Button>
      </Space>
      <Divider />
      <Typography.Title level={3}>01 / 语义状态</Typography.Title>
      <div className="status-wall">
        {Object.keys(tokens.states).map(v => (
          <Status key={v} value={v} />
        ))}
      </div>
      <Alert
        type="warning"
        showIcon
        title="让步限制仍然有效"
        description="解除冻结不会改变限定客户、用途和有效期。状态由图标、文字和颜色共同表达。"
      />
      <Typography.Title level={3}>02 / 列表、筛选与反馈</Typography.Title>
      <Space wrap>
        <Input.Search
          aria-label="检索批次"
          placeholder="批次 / 订单 / 客户"
          onSearch={x => message.info(x ? '筛选关键词：' + x : '已清除筛选')}
        />
        <Select
          aria-label="质量筛选"
          defaultValue="全部质量"
          options={['全部质量', '待检', '可用'].map(value => ({value, label: value}))}
        />
        <Segmented options={['正常', '空状态', '加载', '错误']} onChange={setScene} />
      </Space>
      <div className="panel">
        {scene === '加载' ? (
          <Skeleton active />
        ) : scene === '空状态' ? (
          <Empty description="尚无待办。创建业务草稿后开始。" />
        ) : scene === '错误' ? (
          <Alert
            type="error"
            showIcon
            title="模拟接口超时，输入已保留"
            action={<Button onClick={() => setScene('正常')}>查询原事件并重试</Button>}
          />
        ) : (
          <Table
            size={density === '紧凑' ? 'small' : 'middle'}
            rowKey="id"
            dataSource={[
              {id: 'SIM-BT-001', name: '生物多糖A · 示例用途', quality: '待检', qty: 800},
              {id: 'SIM-BT-002', name: '植物甾醇 · 路线待确认', quality: '让步可用', qty: 120}
            ]}
            columns={[
              {title: '批次', dataIndex: 'id'},
              {title: '产品及用途', dataIndex: 'name'},
              {title: '质量', dataIndex: 'quality', render: v => <Status value={v} />},
              {title: '实物数量 / kg', dataIndex: 'qty', align: 'right'},
              {
                title: '操作',
                render: () => (
                  <Button type="link" onClick={() => setDrawer(true)}>
                    查看交接详情
                  </Button>
                )
              }
            ]}
            pagination={false}
          />
        )}
      </div>
      <Typography.Title level={3}>03 / 创建、审批与现场执行</Typography.Title>
      <Steps current={1} items={['选择来源', '补充当前字段', '提交校验', '岗位确认'].map(title => ({title}))} />
      <div className="split">
        <Form layout="vertical" onFinish={() => message.success('当前阶段校验通过，模拟草稿已保存')}>
          <Form.Item label="物料" name="material" rules={[{required: true, message: '请选择有效物料'}]}>
            <Select options={[{value: 'P01', label: 'P01 生物多糖A（模拟）'}]} />
          </Form.Item>
          <Form.Item
            label="申请数量 / kg"
            name="qty"
            rules={[
              {required: true, message: '请输入正数数量'},
              {type: 'number', min: 0.001, message: '数量必须大于零'}
            ]}
          >
            <InputNumber min={0.001} className="full-control" />
          </Form.Item>
          <Form.Item label="变更说明（草稿可空，例外提交必填）">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Space>
            <Button type="primary" htmlType="submit">
              校验并保存
            </Button>
            <Button onClick={() => setModal(true)}>驳回示例</Button>
            <Button onClick={() => setDrawer(true)}>抽屉详情</Button>
          </Space>
        </Form>
        <div>
          <Tabs
            items={[
              {
                key: 'trace',
                label: '谱系',
                children: (
                  <Tree
                    defaultExpandAll
                    treeData={[
                      {
                        title: 'SIM-供应商 → 原料批',
                        key: '0',
                        children: [
                          {title: 'SIM-罐批 → 提取批', key: '1', children: [{title: 'SIM-成品批 / 800 kg', key: '2'}]}
                        ]
                      }
                    ]}
                  />
                )
              },
              {
                key: 'audit',
                label: '审计',
                children: (
                  <Timeline
                    items={[
                      {content: '采购员提交版本2'},
                      {content: '规则引擎校验通过'},
                      {content: '采购负责人批准；待仓库执行'}
                    ]}
                  />
                )
              },
              {
                key: 'upload',
                label: '证据附件',
                children: (
                  <Upload beforeUpload={() => false} multiple>
                    <Button icon={<UploadOutlined />}>选择本地附件（不上传）</Button>
                  </Upload>
                )
              }
            ]}
          />
        </div>
      </div>
      <Drawer title="来源详情 · 仅一项上下文任务" open={drawer} onClose={() => setDrawer(false)}>
        <p>复杂跨模块任务使用完整页面；本抽屉用于不打断列表的只读摘要。</p>
        <Status value="待检" />
        <Timeline
          items={[
            {content: 'SIM-RCV-001 实收 800 kg'},
            {content: '暂估已生成；凭证待审核'},
            {content: '下一步：检验员录入模拟结果'}
          ]}
        />
      </Drawer>
      <Modal title="退回必须说明原因" open={modal} onCancel={() => setModal(false)} footer={null}>
        <Form
          onFinish={() => {
            setModal(false);
            message.success('已退回；原输入保留');
          }}
        >
          <Form.Item name="reason" rules={[{required: true, message: '请填写具体缺项及接收岗位'}]}>
            <Input.TextArea placeholder="例如：请采购员补齐供方资格附件" />
          </Form.Item>
          <Button type="primary" htmlType="submit">
            确认退回
          </Button>
        </Form>
      </Modal>
    </div>
  );
}
createRoot(document.getElementById('root')).render(
  <Theme>
    <Gallery />
  </Theme>
);
