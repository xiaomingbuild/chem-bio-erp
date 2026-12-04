// WP-04 R0-pre (dependency cycles): production route templates of production.mjs, below production-route.
// Declarations moved verbatim; the original module re-exports every public name, so imports and results
// are unchanged.

export const productionRoutes = [
  {
    key: '发酵制造',
    code: 'R1',
    steps: ['种子准备', '配料', '灭菌', '发酵', '提取', '干燥', '包装'],
    needsSeed: true,
    needsEquipment: true
  },
  {
    key: '提取与精制',
    code: 'R3',
    steps: ['配料', '提取', '精制', '干燥', '包装'],
    needsSeed: false,
    needsEquipment: true
  },
  {key: '复配加工', code: 'R4', steps: ['称量', '混合', '包装'], needsSeed: false, needsEquipment: false},
  {key: '连续装置', steps: ['边界计量', '期间报产', '质量确认'], needsSeed: false, needsEquipment: true},
  // WP-FIX MD-04 (§3.2, Q03): the supported nodes of R2 and R5. Which products follow them, the actual steps and any strain
  // requirement are enterprise decisions configured as productionRoute records; a template never assumes a fermentation batch.
  {
    key: '生物质加工',
    code: 'R2',
    steps: ['外购中间物接收', '生物过程', '收获分离', '加工', '干燥', '包装'],
    needsSeed: false,
    needsEquipment: true
  },
  {
    key: '农业产品加工',
    code: 'R5',
    steps: ['来源物接收', '加工', '生物过程', '检验', '包装'],
    needsSeed: false,
    needsEquipment: true
  }
];
// Older published recipes use the display label 发酵工艺; every new template is a route key.
export function routeForRecipeTemplate(template) {
  const key = template === '发酵工艺' ? '发酵制造' : template;
  return productionRoutes.find(route => route.key === key) || null;
}
