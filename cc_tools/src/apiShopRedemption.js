import { apiReadPost } from './apiRead.js';
const execution = { channel: 'api', label: 'API', fallbackUsed: false };
const fail = (code, message) => Object.assign(new Error(message), { code, execution });
const regionCode = value => String(value || 'ES').toLowerCase() === 'global' ? 'Global' : String(value || 'ES').toUpperCase();
export async function tryApiShopRedemption(goal, { userId, normalizeProduct, reservation, signal, post: transport = apiReadPost }) {
  const post = (endpoint, payload = {}) => transport(endpoint, payload, { signal, expectedUserId: userId });
  const profile = await post('/api/cxy/v3/user/getInfo', {});
  if (!profile.ok) return null;
  if (!userId || String(profile.result?.profileUserInfo?.base?.userId || '') !== String(userId)) throw fail('SHOP_ACCOUNT_CHANGED', 'La cuenta no coincide con la configurada.');
  const site = regionCode(goal.region);
  const regions = await post('/api/rest/lottery/eshop/dtc/getIntegratedSiteList', {});
  if (!regions.ok || !Array.isArray(regions.result) || !regions.result.some((item) => item.site === site)) return null;
  const selection = await post('/api/rest/lottery/eshop/dtc/getIntegratedUserSite', {});
  if (!selection.ok) return null;
  const selectedSite = selection.result?.otherSite?.site || selection.result?.dtcSite?.site;
  if (selectedSite !== site) {
    const saved = await post('/api/rest/lottery/eshop/dtc/saveUserSite', { site });
    if (!saved.ok) return null;
    const checked = await post('/api/rest/lottery/eshop/dtc/getIntegratedUserSite', {});
    if (!checked.ok || (checked.result?.otherSite?.site || checked.result?.dtcSite?.site) !== site) return null;
  }
  let listed = false;
  let complete = false;
  let checkedCount = 0;
  const pages = new Set();
  for (let page = 1; page <= 20; page++) {
    const response = await post('/api/rest/lottery/eshop/goods/list', { page, pageSize: 12, exchangeType: 1, isOnlyVip: false, site, classId: '' });
    if (!response.ok || !Array.isArray(response.result?.list)) return null;
    const signature = JSON.stringify(response.result.list);
    if (response.result.list.length && pages.has(signature)) return null;
    pages.add(signature);
    checkedCount += response.result.list.length;
    listed = response.result.list.some((item) => String(item?.id) === String(goal.productId));
    if (listed) break;
    const total = Number(response.result.totalCount ?? response.result.count);
    if (Number.isFinite(total) && (total < checkedCount || (checkedCount < total && response.result.list.length < 12))) return null;
    if (response.result.list.length < 12 || (Number.isFinite(total) && page * 12 >= total)) { complete = true; break; }
  }
  if (!listed) return complete ? { success: false, unavailable: true, product: { ...goal, id: goal.productId, available: false }, availablePoints: Number.NaN, execution } : null;
  const detail = await post('/api/rest/lottery/goodsCxy/clientDetail', { id: goal.productId });
  if (!detail.ok) return null;
  const product = normalizeProduct(detail.result);
  const balanceValue = detail.result?.userKwBeans ?? profile.result?.walletUserInfo?.kwbeans;
  let availablePoints = Number(balanceValue);
  if (!product || product.id !== String(goal.productId) || balanceValue == null || !Number.isFinite(availablePoints)) return null;
  if (!product.available) return { success: false, unavailable: true, product, availablePoints, execution };
  if (Number(detail.result.payMethod) === 2 || Number(detail.result.minQuantity || 1) !== 1 || ![1, 2].includes(product.type)) throw fail('SHOP_GOAL_UNSUPPORTED', 'Este objetivo requiere otra moneda, otra cantidad o un tipo de canje no compatible.');
  const payable = payablePoints(detail.result, profile.result);
  if (!Number.isFinite(payable) || payable <= 0) return null;
  product.points = payable;
  if (product.points !== Number(goal.points) || (goal.name && product.name !== goal.name)) throw fail('SHOP_GOAL_CHANGED', 'El producto o su precio ha cambiado. Revisa el objetivo antes de volver a programarlo.');
  if (availablePoints < product.points) return { success: false, insufficient: true, product, availablePoints, execution };
  let body = { id: product.id, buyNum: 1 };
  if (product.type === 2) {
    const addresses = await post('/api/cxy/v2/user/userAddressList', { page: 1, pageSize: 30, site });
    if (!addresses.ok || !Array.isArray(addresses.result?.list)) return null;
    if (addresses.result.count != null && Number(addresses.result.count) !== addresses.result.list.length) return null;
    const defaults = addresses.result.list.filter(item => Number(item?.isDefault) === 1);
    const address = defaults.length === 1 ? defaults[0] : defaults.length === 0 && addresses.result.list.length === 1 ? addresses.result.list[0] : null;
    if (!address || ['country', 'name', 'zipCode', 'province', 'phoneNumber', 'detail', 'city'].some((key) => !String(address[key] || '').trim())) throw fail('SHOP_ADDRESS_REQUIRED', 'Completa la dirección de envío de esta región en Creality Cloud.');
    const config = await post('/api/cxy/v2/common/getConfig', { types: [1, 7, 8, 9, 14, 15, 16, 17, 22, 24, 29, 30, 31, 40, 42, 44] });
    if (!config.ok || !config.result?.settings) return null;
    const taxCountries = config.result.settings.needTaxCountryList ?? [];
    if (!Array.isArray(taxCountries) || taxCountries.some((country) => typeof country !== 'string' && !Array.isArray(country))) return null;
    if (taxCountries.some((country) => country.includes(address.country)) && !String(address.taxNum || '').trim()) throw fail('SHOP_ADDRESS_REQUIRED', 'La dirección necesita el identificador fiscal requerido por Creality Cloud.');
    body = { id: product.id, address, remark: '', buyNum: 1 };
  }
  const current = await post('/api/cxy/v3/user/getInfo', {});
  if (!current.ok) return null;
  if (String(current.result?.profileUserInfo?.base?.userId || '') !== userId) throw fail('SHOP_ACCOUNT_CHANGED', 'La cuenta ha cambiado durante la preparación del canje. No se ha enviado el pedido.');
  if (current.result?.walletUserInfo?.kwbeans != null && Number.isFinite(Number(current.result.walletUserInfo.kwbeans))) availablePoints = Number(current.result.walletUserInfo.kwbeans);
  if (availablePoints < product.points) return { success: false, insufficient: true, product, availablePoints, execution };
  const finalDetail = await post('/api/rest/lottery/goodsCxy/clientDetail', { id: goal.productId });
  if (!finalDetail.ok) return null;
  const finalProduct = normalizeProduct(finalDetail.result);
  if (!finalProduct || finalProduct.id !== product.id || finalProduct.name !== product.name
    || payablePoints(finalDetail.result, current.result) !== product.points
    || finalProduct.type !== product.type || Number(finalDetail.result.payMethod) === 2
    || Number(finalDetail.result.minQuantity || 1) !== 1) throw fail('SHOP_GOAL_CHANGED', 'Las condiciones del canje han cambiado durante la preparación. Revisa el objetivo.');
  if (!finalProduct.available) return { success: false, unavailable: true, product: finalProduct, availablePoints, execution };
  const finalSite = await post('/api/rest/lottery/eshop/dtc/getIntegratedUserSite', {});
  if (!finalSite.ok) return null;
  if ((finalSite.result?.otherSite?.site || finalSite.result?.dtcSite?.site) !== site) throw fail('SHOP_REGION_UNVERIFIED', 'La región ha cambiado durante el canje. No se ha enviado el pedido.');
  signal?.throwIfAborted();
  await reservation.reserve();
  // No browser fallback is allowed after this point, even for a timeout or malformed response.
  const submitted = await post(product.type === 1 ? '/api/rest/lottery/goods/buy' : '/api/cxy/v2/goods/buy', body);
  if (!submitted.ok) {
    if (submitted.reason === 'LOGIN_REQUIRED') {
      await reservation.rejected();
      throw Object.assign(fail('LOGIN_REQUIRED', 'Creality Cloud rechazó el canje porque la sesión ha caducado.'), { systemic: true });
    }
    if (submitted.reason === 'API_ERROR' && submitted.code != null && Number(submitted.code) !== 0) {
      await reservation.rejected();
      throw fail('SHOP_REDEEM_REJECTED', `Creality Cloud rechazó el canje (código ${submitted.code}).`);
    }
    throw fail('SHOP_REDEEM_UNVERIFIED', 'No se confirmó el canje. Revisa los pedidos antes de liberar el intento; no se repetirá automáticamente.');
  }
  const orderNumber = String(submitted.result?.orderNo || '').trim();
  if (!orderNumber) throw fail('SHOP_REDEEM_UNVERIFIED', 'La respuesta del canje no incluye un número de pedido. No se repetirá la compra.');
  const accepted = { success: true, orderNumber, product, availablePoints, remainingPoints: Number.NaN };
  accepted.execution = execution;
  await reservation.accepted(accepted);
  const after = await post('/api/cxy/v3/user/getInfo', {}).catch(() => null);
  if (after?.ok && String(after.result?.profileUserInfo?.base?.userId || '') === userId && after.result?.walletUserInfo?.kwbeans != null && Number.isFinite(Number(after.result.walletUserInfo.kwbeans))) accepted.remainingPoints = Number(after.result.walletUserInfo.kwbeans);
  return { ...accepted, execution };
}

function payablePoints(detail, profile) {
  const memberProduct = Array.isArray(detail?.memberLevel) && detail.memberLevel.some(level => [2, 3].includes(Number(level)));
  const userIsMember = Number(profile?.memberUserInfo?.level) > 1;
  return detail?.promotionType === 'first_order_discount' ? Number(detail.firstOrderKwBeans || 0)
    : Number(memberProduct && !userIsMember ? detail?.vipPrice || detail?.kwBeans : detail?.kwBeans);
}
