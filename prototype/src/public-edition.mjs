// 公开版：哪些模块换成"联系获取完整版"引导页。被拦截模块的页面代码不在公开版里。
import {documentOwners} from './navigation.mjs';

export const project = {
  repo: 'chem-bio-erp',
  email: 'xiaomingbuilds@gmail.com'
};

export const gated = {
  REC: '配方版本、工艺路线和会签放行，配方变更自动评估对在制批次的影响。',
  SEED: '菌种从入库、传代、复苏到报废的全程台账，传代次数和活性检验自动卡控。',
  PLAN: 'MRP 运算：按订单、库存和配方展开需求，生成采购与生产建议。',
  TRACE: '按批次正反向追溯原料、工序和客户，一键发起召回并跟踪处置。',
  CMP: '采购合规审查：受控物料资质、监管类别和证照有效期自动校验。',
  COSTRUN: '归集材料与加工费用，核算在制和完工成本，办理联副产品分配、损耗及成本调整。',
  CLOSE: '期末结账：数量截止、单据审批、检查阻断，按岗位逐项关账。'
};

// 拦截模块自己的单据（例如成本核算下的费用分配）也进同一个引导页。
export const gatedCode = code => (gated[code] ? code : gated[documentOwners[code]] ? documentOwners[code] : null);

export const offers = [
  {title: '在线演示', text: '远程带你走一遍完整业务链路，从采购到结账。'},
  {title: '按行业定制', text: '按你的工艺、单据和审批流程调整模块与字段。'},
  {title: '私有化部署', text: '部署到你自己的服务器，对接现有财务或 MES 系统。'},
  {title: '商业授权', text: '源码以 AGPL-3.0 开源，需要闭源使用可购买商业授权。'}
];

export function mailto(name) {
  const subject = `GitHub + ${project.repo}：咨询${name ? '「' + name + '」' : '完整版'}`;
  return `mailto:${project.email}?subject=${encodeURIComponent(subject)}`;
}

export const disclaimer =
  '本项目中的原型和功能，是个人学习 AI 与行业知识时所做的模拟和练习，不代表任何真实业务。所有背景信息均来自网上公开资料，仅用于产品化练习。如与任何公司的业务有重合，纯属巧合；如有需要，请联系本人删除。';
