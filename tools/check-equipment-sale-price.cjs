// 在内存中验证装备售价输入与出售记账，不读取或修改用户账本。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'fantasy.js'), 'utf8');
for (const id of ['auto-sale-price', 'custom-price', 'detail-sale-price']) {
  assert.match(source, new RegExp(`id="${id}" type="number" min="0" step="any"`), `${id} 不应再触发整数步长偏移`);
}
assert.match(source, /document\.querySelector\('#auto-sale-price'\)\.value = salePriceInputValue\(bundle\)/);
assert.match(source, /document\.querySelector\('#custom-price'\)\.value = salePriceInputValue\(active\)/);
assert.match(source, /id="detail-sale-price"[^>]+value="\$\{salePriceInputValue\(bundle\)\}"/);

const prices = { knight: 1200000 };
const data = { p: { armor: { q: 2, v: 400000, sold: 0 } }, l: [] };
const bundle = { id: 'knight', label: '骑士', priceKey: 'knight', pricePart: 'total', components: [{ item: { id: 'armor' }, qty: 1 }] };
const context = {
  prices, data, today: () => '2026-10-09',
  stock: id => data.p[id],
  equipmentSaleCostSnapshot: () => ({ materialCost: 123, laborCost: 0, foodCost: 0, total: 123 }),
  inventory: row => Math.min(...row.components.map(component => Math.floor(data.p[component.item.id].q / component.qty)))
};
const priceStart = source.indexOf('  const priceFor = tableRow =>');
const priceEnd = source.indexOf('  const ledgerRows =', priceStart);
const saleStart = source.indexOf('  function sell(bundle, customPrice,');
const saleEnd = source.indexOf('  function restoreSaleLog(log)', saleStart);
assert.ok(priceStart > 0 && priceEnd > priceStart && saleStart > 0 && saleEnd > saleStart);
vm.runInNewContext(source.slice(priceStart, priceEnd) + source.slice(saleStart, saleEnd) + '\nthis.api = { salePriceInputValue, sell };', context);
const { api } = context;

assert.equal(api.salePriceInputValue(bundle), '1200000', '正的套装价直接作为默认成交价');
prices.knight = 0;
assert.equal(api.salePriceInputValue(bundle), '', '套装价为 0 时必须手动填写');
prices.knight = 1200000;
for (const invalid of ['', 0, -1]) {
  assert.throws(() => api.sell(bundle, invalid), /大于 0/);
  assert.equal(data.l.length, 0, '无效售价不写账');
  assert.equal(data.p.armor.q, 2, '无效售价不扣库存');
}

api.sell(bundle, 111);
assert.equal(data.l[0].amount, 111, '任意正价按实际成交价记账');
assert.equal(data.l[0].cost, 123, '销售利润使用出售时材料成本快照');
assert.equal(data.l[0].profit, -12, '利润为成交额减锁定成本');
assert.equal(data.l[0].recipeCosts[0].cost, 200000, '库存账面扣减与销售成本分开保存');
assert.equal(data.p.armor.q, 1, '只扣除对应库存');
api.sell(bundle, 111.25);
assert.equal(data.l[0].amount, 111.25, '允许非整数正价，不受 HTML 步长限制');

const previousQuote = { uid: '9', mp: 80, u: '2026-10-09', marketReferenceQuotes: {
  any: { price: 80, quotedAt: 100 }, hq: { price: 120, quotedAt: 90 }, nq: { price: 75, quotedAt: 95 }
}, marketQualitySamples: { hq: { price: 120 } }, marketQualityPrices: { hq: 120 }, marketListings: [{ pricePerUnit: 80, quantity: 500 }],
marketNpcSnapshots: { '100': { dataCenters: { 陆行鸟: { eligibleQuantity: 240 } } } } };
const stored = new Map([
  ['ff14-770', JSON.stringify({ m: [previousQuote], r: [], p: { armor: { q: 2, v: 400000 } }, l: [] })],
  ['ff14-material-state', JSON.stringify([previousQuote])]
]);
let full = false;
const storageContext = vm.createContext({ structuredClone, localStorage: {
  getItem: key => stored.get(key) ?? null,
  setItem(key, value) {
    if (full || (key === 'ff14-770' && value.length > stored.get(key).length)) {
      throw Object.assign(new Error('Storage quota exceeded.'), { name: 'QuotaExceededError' });
    }
    stored.set(key, value);
  }
} });
const readSection = (first, last) => source.slice(source.indexOf(first), source.indexOf(last, source.indexOf(first)));
vm.runInContext(readSection('  const equipmentLedgerStorageKey', '  const EQUIPMENT_QUALITY_MARKET_METHOD')
  + readSection('  function commitEquipmentLedgerChange', '  function craftPlan'), storageContext);
const saveQuantity = () => vm.runInContext('commitEquipmentLedgerChange(() => { data.p.armor.q++; data.l.unshift({ q: 1, type: "制作" }); })', storageContext);
saveQuantity();
const savedLedger = JSON.parse(stored.get('ff14-770'));
assert.equal(savedLedger.p.armor.q, 3);
assert.equal(savedLedger.l.length, 1);
assert.equal(savedLedger.m, undefined, '有独立行情时入库只保存精简账本');
assert.deepEqual(JSON.parse(stored.get('ff14-material-state')), [previousQuote], '入库不重写报价');
full = true;
assert.throws(saveQuantity, /库存和流水未写入/);
assert.equal(vm.runInContext('data.p.armor.q', storageContext), 3);
assert.equal(vm.runInContext('data.l.length', storageContext), 1);
assert.deepEqual(JSON.parse(stored.get('ff14-770')), savedLedger, '空间仍不足时保留原库存和流水');

full = false;
stored.delete('ff14-material-state');
stored.set('ff14-770', JSON.stringify({ ...savedLedger, m: [previousQuote] }));
vm.runInContext('saveEquipmentLedger()', storageContext);
const embedded = JSON.parse(stored.get('ff14-770')).m[0];
assert.equal(embedded.marketQualitySamples, undefined);
assert.deepEqual(embedded.marketReferenceQuotes, previousQuote.marketReferenceQuotes, '只有旧内嵌报价时保留各品质的原价格和时间');
assert.deepEqual(embedded.marketNpcSnapshots, previousQuote.marketNpcSnapshots);
assert.deepEqual(embedded.marketListings, previousQuote.marketListings);

const summaryState = { equipmentSummaryPeriods: { combat: 'all', gathering: 'all' } };
const saleRows = [
  ['2026-01-02', 10], ['2026-01-01', 20], ['2025-12-29', -5],
  ['2025-12-28', 40], ['2024-12-01', 80], ['2026-01-03', 160]
].map(([date, profit]) => ({ date, profit, bundleId: 'combat' }));
saleRows.push({ date: '2026-01-01', profit: 70, bundleId: 'gathering' });
const summaryContext = vm.createContext({
  state: summaryState, today: () => '2026-01-02', money: value => String(value), sales: () => saleRows,
  selectedEquipmentGrade: id => ({ id }), availableEquipmentGrades: id => [{ id, label: id }],
  ledgerRows: id => [{ id, group: '测试分项' }]
});
vm.runInContext(readSection('  const shiftDate = ', '  const stock = ') + readSection('  const equipmentSummaryPeriodLabels', '  function openSalesHistory'), summaryContext);
for (const [period, expected] of Object.entries({ day: 10, week: 25, month: 30, year: 30, all: 305 })) {
  summaryState.equipmentSummaryPeriods.combat = period;
  const summary = vm.runInContext('equipmentProfitSummary("combat")', summaryContext);
  assert.match(summary, new RegExp(`<th>合计利润</th><td>${expected}</td>`));
  assert.match(summary, new RegExp(`value="${period}" selected`));
}
assert.match(vm.runInContext('equipmentProfitSummary("gathering")', summaryContext), /<th>合计利润<\/th><td>70<\/td>/);
assert.equal(vm.runInContext('equipmentSummaryStart("week", "2026-01-04")', summaryContext), '2025-12-29', '周日仍属于从上年周一开始的本周');
console.log('Equipment sale price checks passed (in-memory only).');
