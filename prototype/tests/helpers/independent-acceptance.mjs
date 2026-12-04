import {createHash} from 'node:crypto';

// WP-FIX GOV-03 / GOV-02: the single rule set that decides whether a U3 authorization layer (or the GOV-03 sign-off
// register) has been independently accepted. The U3 freeze gate (tests/u3-command-dispatch.test.mjs) and the WP-CORE
// status check (tests/wp-fix-f0-governance.test.mjs) both use it, so the ledger and docs can only say "signed off" when
// the freeze gate accepts the same layer (F0 review round 2).
// Names are compared after normalization, and every acceptance is bound to the content it accepted — a legacy row by
// the sha256 of the layer file, an in-layer acceptance by contentSha256 of the layer without that block, the register
// by contentSha256 of its rows. Editing an accepted record therefore reopens it for independent review.
export const party=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[\s/·._-]+/g,'');
export const digestText=value=>createHash('sha256').update(value).digest('hex');
export const layerContentSha256=layer=>digestText(JSON.stringify({...layer,independentAcceptance:undefined}));
export const registerContentSha256=register=>digestText(JSON.stringify({selfRecordedLayers:register.selfRecordedLayers,legacyLayers:register.legacyLayers}));
const registerPath='review-evidence/wp-fix/F0/u3-layer-acceptance.json';

export function layerAcceptanceErrors(path,layer,register,raw=JSON.stringify(layer)){
  const legacy=register.legacyLayers.find(row=>row.layer===path),own=layer?.independentAcceptance,errors=[];
  if(!own&&(!legacy||register.selfRecordedLayers.includes(path)))return [path+'：层文件没有 independentAcceptance，也不在 GOV-03 之前的签收登记中'];
  const acceptance={...(legacy||{}),...(own||{})};
  for(const key of ['implementer','reviewer'])if(own&&!legacy&&!String(own[key]||'').trim())errors.push(path+'：independentAcceptance 缺少 '+key);
  if(acceptance.decision!=='ACCEPTED')errors.push(path+'：independentAcceptance.decision 为 '+(acceptance.decision||'空')+'，尚未独立签收');
  const implementer=String(acceptance.implementer||'').trim(),reviewer=String(acceptance.reviewer||'').trim();
  if(!implementer||!reviewer)errors.push(path+'：未记录实施人或复核人');
  else if(party(implementer)===party(reviewer))errors.push(path+'：复核人与实施人相同（'+reviewer+'）');
  if(acceptance.decision==='ACCEPTED'){
    if(own&&!legacy&&!String(own.evidence||'').trim())errors.push(path+'：independentAcceptance 缺少 evidence');
    const bound=(legacy&&legacy.sha256===digestText(raw))||(own&&own.contentSha256===layerContentSha256(layer));
    if(!bound)errors.push(path+'：签收后被修改或签收未记录内容哈希（'+(legacy?'登记 sha256':'contentSha256')+' 与当前内容不符），须重新独立复核');
  }
  return errors;
}

export function registerErrors(register){
  const v=register.independentVerification||{},errors=[];
  if(v.decision!=='ACCEPTED')errors.push(registerPath+'：签收登记尚未经独立核对（'+(v.decision||'空')+'）');
  else if(!String(v.reviewer||'').trim()||party(v.reviewer)===party(register.recordedBy))errors.push(registerPath+'：核对人须不同于登记人');
  else if(v.contentSha256!==registerContentSha256(register))errors.push(registerPath+'：签收登记在核对后被修改（contentSha256 与当前登记不符），须重新核对');
  return errors;
}
