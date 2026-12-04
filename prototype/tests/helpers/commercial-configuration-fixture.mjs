import {save} from '../../src/erp-store.mjs';
import {hasCommercialConfigurationContract,previewPricePolicy} from '../../src/domain/commercial-configuration.mjs';

export function withCommercialConfigurationPreview(s,modules,id,user){
  const document=s.docs[id];
  if(!document||!['草稿','已退回'].includes(document.status)||!hasCommercialConfigurationContract(document)||!['PRC','SRC','PO','SO'].includes(document.code))return s;
  const preview=previewPricePolicy(s,document);
  return save(s,modules,id,{
    pricePolicyPreview:preview,
    ...(preview.evaluation.exceptionRequired?{commercialExceptionReason:'TEST：已核对价格或毛利例外依据'}:{})
  },user);
}
