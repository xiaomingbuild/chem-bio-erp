import {receiveSupplierRenewal} from '../domain/supplier-renewal.mjs';

export function handleReceiveSupplierRenewal(context, services) {
  const {state, s, d, user, values} = context,
    {ensure} = services;
  const changed = receiveSupplierRenewal(s, d, values, user);
  if (!changed) return state;
  d.result = `供应商续证任务已接收：${d.renewalTask.supplier} · ${d.renewalTask.expiry}`;
}
