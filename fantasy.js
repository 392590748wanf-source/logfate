window.addEventListener('load', async () => {
  const startupDesktopBridge = window.ff14Desktop;
  const clientPreview = startupDesktopBridge?.isDesktop && new URLSearchParams(location.search).get('preview') === '1';
  const previewPageKey = 'gilfate-preview-page';
  let externalDataBundle = null;
  try {
    externalDataBundle = (await startupDesktopBridge?.loadDataBundle())?.bundle || null;
  } catch (error) {
    console.warn('无法加载本机资料缓存，已使用内置资料。', error);
  }
  const externalDatasets = externalDataBundle?.datasets || {};
  const datasetGlobals = {
    baseMaterials: 'FF14_BASE_MATERIALS',
    submarineData: 'FF14_SUBMARINE_DATA',
    hqHelperFallback: 'FF14_HQHELPER_FALLBACK',
    retainerData: 'FF14_RETAINER_DATA',
    materialSources: 'FF14_MATERIAL_SOURCES',
    exchangeSources: 'FF14_EXCHANGE_SOURCES',
    craftScrips: 'FF14_CRAFT_SCRIPS',
    levequests: 'FF14_LEVEQUESTS',
    levequestCatalog: 'FF14_LEVEQUEST_CATALOG',
    fisherLeves: 'FF14_FISHER_LEVES',
    levequestRecipes: 'FF14_LEVEQUEST_RECIPES',
    levequestMaterialSources: 'FF14_LEVEQUEST_MATERIAL_SOURCES',
    recipeSynthesis: 'FF14_RECIPE_SYNTHESIS'
  };
  Object.entries(datasetGlobals).forEach(([key, globalName]) => {
    if (externalDatasets[key] && typeof externalDatasets[key] === 'object') window[globalName] = externalDatasets[key];
  });
  const state = { page: 'home', type: null, expanded: false, submarineExpanded: false, submarineView: 'summary', submarinePartsOpen: false, guideView: 'basic', guideExpanded: false, selectedMaterial: null, basicCategory: 'equipment', craftScripTicket: 'orange', craftScripManualEditingId: null, otherSearch: '', basicMaterialSearch: '', watchCategory: 'overview', watchEditingUid: null, watchRefreshing: false, watchError: '', watchCategoryDialogOpen: false, tradeView: 'inventory', tradeSearch: '', tradeGlobalSearch: '', tradeWarehouseSearch: '', tradeHidePrices: true, tradeEditingId: null, tradeSourceLoading: new Set(), tradeSourceFailures: new Map(), tradeSourceAudited: new Set(), leveView: 'ledger', leveSaleView: 'orders', leveJob: '刻木匠', leveStart: 20, leveTarget: 100, leveDouble: false, levePlanEditing: false, leveCatalogSearch: '', leveCatalogCollapsed: {}, leveSaleDraft: null, leveGuidePlan: '', leveGuideJob: '', leveGuideStart: '', leveGuideTarget: '', equipmentGroups: {}, equipmentSections: {}, guideCategories: {}, marketRefreshing: false, marketMessage: '', equipmentCombatTier: '770', equipmentGatheringTier: '750', equipmentSummaryTiers: { combat: '770', gathering: '750' }, submarineGroups: {}, itemIndexLoading: false, itemIconIndexLoading: false, garlandIconLoading: new Set() };
  state.watchSalePeriod = 'week';
  state.equipmentSummaryPeriods = { combat: 'all', gathering: 'all' };
  // 库存价格显示状态仅在当前页面会话生效，不写入账本或备份。
  const equipmentLedgerStorageKey = 'ff14-770';
  const materialStateStorageKey = 'ff14-material-state';
  const storedEquipmentLedger = JSON.parse(localStorage.getItem(equipmentLedgerStorageKey) || 'null');
  const data = { m: [], r: [], p: {}, l: [], ...storedEquipmentLedger };
  const materialStateForStorage = materials => materials.map(material => {
    if (!material.marketReferenceQuotes) return material;
    const compact = { ...material };
    for (const key of ['marketQualityPrices', 'marketQualitySamples', 'marketSampleQuantity', 'marketSampleTarget']) delete compact[key];
    return compact;
  });
  const saveEquipmentLedger = () => {
    const { m, ...ledger } = data;
    // 早期账本可能只有内嵌材料。在独立副本写入前保留这份资料。
    if (localStorage.getItem(materialStateStorageKey) === null) {
      const previous = JSON.parse(localStorage.getItem(equipmentLedgerStorageKey) || 'null');
      if (Array.isArray(previous?.m)) ledger.m = materialStateForStorage(previous.m);
    }
    localStorage.setItem(equipmentLedgerStorageKey, JSON.stringify(ledger));
  };
  const saveMaterialState = () => localStorage.setItem(materialStateStorageKey, JSON.stringify(materialStateForStorage(data.m)));
  const EQUIPMENT_QUALITY_MARKET_METHOD = 'hybrid-p25-weighted-v1';
  const mergeMaterials = (defaults, saved) => {
    const savedById = new Map((saved || []).map(item => [String(item.id), item]));
    const defaultIds = new Set((defaults || []).map(item => String(item.id)));
    return [
      ...(defaults || []).map(item => {
        const savedItem = savedById.get(String(item.id));
        return savedItem ? { ...item, ...savedItem, id: item.id, n: item.n, uid: item.uid } : item;
      }),
      ...(saved || []).filter(item => !defaultIds.has(String(item.id)))
    ];
  };
  // 旧版本曾以内部 id 合并材料，而理符递归材料会因资料更新生成不同的内部 id。
  // 游戏物品 uid 才是唯一键：启动时统一合并，避免同一物品在材料指导价出现两行。
  const deduplicateMaterialsByUid = materials => {
    const groups = new Map();
    (materials || []).forEach(material => {
      const uid = String(material?.uid || '').trim();
      const key = uid || `__id:${String(material?.id || '')}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(material);
    });
    const aliases = new Map(), unique = [];
    const snapshotTime = material => {
      const value = Number(material?.marketCheckedAt) || Date.parse(String(material?.u || ''));
      return Number.isFinite(value) ? value : 0;
    };
    groups.forEach(group => {
      const primary = { ...group[0] };
      const newest = group.reduce((latest, material) => snapshotTime(material) >= snapshotTime(latest) ? material : latest, group[0]);
      group.slice(1).forEach(material => {
        aliases.set(String(material.id), String(primary.id));
        Object.entries(material).forEach(([key, value]) => {
          if (key === 'id' || key === 'uid') return;
          if ((primary[key] === undefined || primary[key] === null || primary[key] === '') && value !== undefined && value !== null && value !== '') primary[key] = value;
        });
      });
      if (group.length > 1) {
        for (const key of ['marketStatus', 'marketCheckedAt', 'marketRefreshError', 'marketQuoteMissing']) {
          if (newest[key] === undefined) delete primary[key];
          else primary[key] = newest[key];
        }
        const quoteTime = (material, quality = 'any') => material.marketReferenceQuotes?.[quality]?.quotedAt ?? (Date.parse(material.u) || 0);
        const byQuoteTime = group.slice().sort((left, right) => quoteTime(right) - quoteTime(left));
        const verified = byQuoteTime.filter(material => material.marketQualityMethod === EQUIPMENT_QUALITY_MARKET_METHOD);
        const lastQuote = verified.find(material => material.marketReferenceQuotes?.any?.price > 0)
          || byQuoteTime.find(material => material.mp > 0) || newest;
        for (const key of ['mp', 'u', 'marketListings', 'marketQualityMethod', 'marketReferenceQuotes']) {
          if (lastQuote[key] === undefined) delete primary[key];
          else primary[key] = lastQuote[key];
        }
        if (lastQuote.marketQualityMethod === EQUIPMENT_QUALITY_MARKET_METHOD) {
          primary.marketReferenceQuotes = { ...lastQuote.marketReferenceQuotes };
          for (const quality of ['hq', 'nq']) {
            const entry = verified.filter(material => material.marketReferenceQuotes?.[quality]?.price > 0)
              .sort((left, right) => quoteTime(right, quality) - quoteTime(left, quality))[0];
            if (entry) primary.marketReferenceQuotes[quality] = entry.marketReferenceQuotes[quality];
          }
        }
        for (const key of ['marketDataCenters', 'marketNpcSnapshots']) {
          const latest = group.filter(material => material[key]).sort((left, right) => snapshotTime(right) - snapshotTime(left))[0];
          if (latest) primary[key] = latest[key];
        }
      }
      unique.push(primary);
    });
    return { materials: unique, aliases };
  };
  const externalPreset = externalDatasets.nbbPreset;
  if (externalPreset?.r && externalPreset?.m) {
    const remoteRecipeIds = new Set(externalPreset.r.map(row => String(row.id)));
    data.r = [...externalPreset.r, ...(data.r || []).filter(row => !remoteRecipeIds.has(String(row.id)))];
    data.m = mergeMaterials(externalPreset.m, data.m || []);
  } else if (window.nbbData) {
    if (!data.r?.length) data.r = window.nbbData.r;
    if (!data.m?.length) data.m = window.nbbData.m;
  }
  const savedMaterials = JSON.parse(localStorage.getItem(materialStateStorageKey) || 'null');
  if (savedMaterials) data.m = externalPreset?.m ? mergeMaterials(data.m, savedMaterials) : savedMaterials;
  const purchases = JSON.parse(localStorage.getItem('ff14-material-purchases') || '[]');
  const materialDeduplication = deduplicateMaterialsByUid(data.m);
  data.m = materialDeduplication.materials;
  // 采购账本仍以旧内部 id 关联；迁移到保留条目后，历史采购均价不会丢失。
  purchases.forEach(row => {
    const replacement = materialDeduplication.aliases.get(String(row?.materialId));
    if (replacement) row.materialId = replacement;
  });
  try {
    if (storedEquipmentLedger?.m && savedMaterials) saveEquipmentLedger();
    if (materialDeduplication.aliases.size) {
      localStorage.setItem('ff14-material-purchases', JSON.stringify(purchases));
      saveMaterialState();
      saveEquipmentLedger();
    }
  } catch (error) {
    console.warn('本地材料整理暂未写入储存空间', error);
  }
  const prices = JSON.parse(localStorage.getItem('ff14-fantasy-prices') || '{}');
  const submarineTicketSettings = JSON.parse(localStorage.getItem('ff14-submarine-ticket-settings') || '{"defaultUnitCost":80}');
  if (!(Number(submarineTicketSettings.defaultUnitCost) > 0)) submarineTicketSettings.defaultUnitCost = 80;
  const timeCostStorageKey = 'ff14-sale-time-settings';
  const savedTimeCostSettings = JSON.parse(localStorage.getItem(timeCostStorageKey) || 'null') || {};
  const timeCostDefaults = { enabled: false, hourlyRate: 0, equipmentScheme: 1, equipmentSchemes: { '770': 1, '750': 1 }, equipmentEnabled: true, submarineEnabled: true, craftScripEnabled: true, equipmentIntermediate: true, equipmentFinal: true, submarineIntermediate: true, submarineWorkshop: false, submarineWorkshopSeconds: 0 };
  const timeCostSettings = { ...timeCostDefaults, ...savedTimeCostSettings,
    equipmentSchemes: { ...timeCostDefaults.equipmentSchemes, ...(savedTimeCostSettings.equipmentSchemes || {}) } };
  if (!savedTimeCostSettings.equipmentSchemes) {
    timeCostSettings.equipmentSchemes['770'] = savedTimeCostSettings.equipmentScheme === 2 ? 2 : 1;
    timeCostSettings.equipmentSchemes['750'] = savedTimeCostSettings.equipmentScheme === 2 ? 2 : 1;
  }
  const otherMaterialIds = JSON.parse(localStorage.getItem('ff14-other-material-ids') || '[]');
  const watchStorageKey = 'ff14-market-watch';
  const watchSnapshotStorageKey = 'ff14-market-watch-snapshots';
  const watchWorldCatalogKey = 'ff14-watch-world-catalog';
  const watchSettings = window.MarketWatch.normalizeSettings(JSON.parse(localStorage.getItem(watchStorageKey) || 'null'), otherMaterialIds);
  let watchSnapshots = JSON.parse(localStorage.getItem(watchSnapshotStorageKey) || '{}');
  if (!watchSnapshots || typeof watchSnapshots !== 'object' || Array.isArray(watchSnapshots)) watchSnapshots = {};
  // 旧版无范围标识的快照只属于中国区；切换范围后绝不复用。
  if ((watchSnapshots.__scopeKey || window.MarketWatch.chinaScopeKey) !== window.MarketWatch.scopeKey(watchSettings.marketScope)) watchSnapshots = {};
  let watchWorldCatalog = [];
  try {
    const cached = JSON.parse(localStorage.getItem(watchWorldCatalogKey) || 'null');
    if (cached?.dataCenters && cached?.worlds) watchWorldCatalog = window.MarketWatch.normalizeWorldCatalog(cached.dataCenters, cached.worlds);
  } catch { /* 无有效目录时仍可选大区汇总。 */ }
  let watchWorldCatalogLoading = false;
  let watchWorldCatalogFetched = false;
  let watchRefreshGeneration = 0;
  const watchRefreshControllers = new Set();
  const pendingWatchIds = new Set();
  const tradeInventoryStorageKey = 'ff14-trade-inventory';
  let tradeInventory = JSON.parse(localStorage.getItem(tradeInventoryStorageKey) || '[]');
  if (!Array.isArray(tradeInventory)) tradeInventory = [];
  const tradeWarehouseStorageKey = 'ff14-trade-warehouses';
  const defaultTradeWarehouseId = 'warehouse-1';
  const tradeFixedLocations = [{ id: 'bag', name: '背包' }, { id: 'saddlebag', name: '陆行鸟囊' }, { id: 'fc-chest', name: '部队箱' }];
  const defaultTradeWarehouseSettings = () => ({
    warehouses: [1, 2, 3].map((number, index) => ({ id: `warehouse-${number}`, name: `角色${['一', '二', '三'][index]}` })),
    retainers: {}, customCategories: [], categoryNames: {}, deletedBuiltIns: [], activeWarehouseId: defaultTradeWarehouseId, activeLocationId: 'all', nextWarehouseNumber: 4
  });
  const normalizeTradeWarehouseSettings = value => {
    const defaults = defaultTradeWarehouseSettings();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
    const warehouses = Array.isArray(value.warehouses) ? value.warehouses.filter(entry =>
      typeof entry?.id === 'string' && entry.id.length > 0 && typeof entry.name === 'string' && entry.name.trim()
    ).map(entry => {
      const number = Number(/^warehouse-(\d+)$/.exec(entry.id)?.[1]);
      const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
      const suffix = number <= 9 ? digits[number] : number < 20 ? `十${number % 10 ? digits[number % 10] : ''}` : String(number);
      const name = entry.name.trim().slice(0, 24);
      return { id: entry.id, name: number > 0 && name === `仓库${suffix}` ? `角色${suffix}` : name };
    }) : [];
    const uniqueWarehouses = warehouses.filter((entry, index) => warehouses.findIndex(other => other.id === entry.id) === index);
    const customCategories = Array.isArray(value.customCategories) ? value.customCategories.filter(entry =>
      typeof entry?.id === 'string' && entry.id.startsWith('custom:') && typeof entry.name === 'string' && entry.name.trim()
    ).map(entry => ({ id: entry.id, name: entry.name.trim().slice(0, 24) })) : [];
    const uniqueCategories = customCategories.filter((entry, index) => customCategories.findIndex(other => other.id === entry.id) === index);
    // 首次使用才创建默认角色；已经保存的列表可以合法地删除其中任意一个默认角色。
    const restoredWarehouses = uniqueWarehouses.length ? uniqueWarehouses : defaults.warehouses;
    const largestNumber = Math.max(3, ...restoredWarehouses.map(entry => Number(/^warehouse-(\d+)$/.exec(entry.id)?.[1]) || 0));
    const retainers = {};
    for (const warehouse of restoredWarehouses) {
      const rows = Array.isArray(value.retainers?.[warehouse.id]) ? value.retainers[warehouse.id] : [];
      retainers[warehouse.id] = rows.filter(entry => typeof entry?.id === 'string' && entry.id.startsWith('retainer:') && typeof entry.name === 'string' && entry.name.trim())
        .map(entry => ({ id: entry.id, name: entry.name.trim().slice(0, 24) }))
        .filter((entry, index, list) => list.findIndex(other => other.id === entry.id) === index);
    }
    const categoryNames = Object.fromEntries(Object.entries(value.categoryNames || {}).filter(([id, name]) =>
      ['botanist', 'miner', 'combat', 'crystal', 'other'].includes(id) && typeof name === 'string' && name.trim()).map(([id, name]) => [id, name.trim().slice(0, 24)]));
    const deletedBuiltIns = [...new Set(Array.isArray(value.deletedBuiltIns) ? value.deletedBuiltIns.filter(id => ['botanist', 'miner', 'combat', 'crystal'].includes(id)) : [])];
    return {
      warehouses: restoredWarehouses,
      retainers, categoryNames, deletedBuiltIns,
      customCategories: uniqueCategories,
      activeWarehouseId: value.activeWarehouseId === 'overview' || restoredWarehouses.some(entry => entry.id === value.activeWarehouseId) ? value.activeWarehouseId : restoredWarehouses[0].id,
      activeLocationId: value.activeLocationId === 'all' || [...tradeFixedLocations, ...(retainers[value.activeWarehouseId] || [])].some(entry => entry.id === value.activeLocationId) ? value.activeLocationId : 'all',
      nextWarehouseNumber: Math.max(largestNumber + 1, Number(value.nextWarehouseNumber) || 4)
    };
  };
  let tradeWarehouseSettings;
  try { tradeWarehouseSettings = normalizeTradeWarehouseSettings(JSON.parse(localStorage.getItem(tradeWarehouseStorageKey) || 'null')); }
  catch { tradeWarehouseSettings = defaultTradeWarehouseSettings(); }
  if (tradeInventory.some(listing => !tradeWarehouseSettings.warehouses.some(warehouse => warehouse.id === listing.warehouseId))) {
    tradeInventory.forEach(listing => {
      if (!tradeWarehouseSettings.warehouses.some(warehouse => warehouse.id === listing.warehouseId)) listing.warehouseId = tradeWarehouseSettings.warehouses[0].id;
    });
    localStorage.setItem(tradeInventoryStorageKey, JSON.stringify(tradeInventory));
  }
  let migratedTradeLocations = false;
  tradeInventory.forEach(listing => {
    const locations = [...tradeFixedLocations, ...(tradeWarehouseSettings.retainers[listing.warehouseId] || [])];
    if (!locations.some(location => location.id === listing.locationId)) { listing.locationId = 'bag'; migratedTradeLocations = true; }
    if (!Number.isSafeInteger(listing.quantity) || listing.quantity <= 0) {
      const sourceMaterial = data.m.find(material => String(material.uid) === String(listing.itemId));
      const groupSize = Number(listing.groupSize || sourceMaterial?.groupSize) === 9999 || /之(碎晶|水晶|晶簇)$/.test(String(listing.name || sourceMaterial?.n || '')) ? 9999 : 999;
      const groups = Number(listing.groups);
      if (Number.isSafeInteger(groups) && groups > 0) {
        listing.quantity = groups * groupSize;
        listing.groupSize = groupSize;
        listing.priceMode = 'group';
        migratedTradeLocations = true;
      }
    }
    if (listing.priceMode !== 'group' && listing.priceMode !== 'item') { listing.priceMode = 'group'; migratedTradeLocations = true; }
  });
  if (migratedTradeLocations) localStorage.setItem(tradeInventoryStorageKey, JSON.stringify(tradeInventory));
  localStorage.setItem(tradeWarehouseStorageKey, JSON.stringify(tradeWarehouseSettings));
  const tradeSourceCacheStorageKey = 'ff14-trade-source-cache';
  let tradeSourceCache = JSON.parse(localStorage.getItem(tradeSourceCacheStorageKey) || '{}');
  if (!tradeSourceCache || Array.isArray(tradeSourceCache) || typeof tradeSourceCache !== 'object') tradeSourceCache = {};
  const garlandVentureCoreCacheStorageKey = 'ff14-garland-venture-core-cache';
  const garlandVentureCoreCacheVersion = 1;
  const garlandVentureCoreCacheTtl = 24 * 60 * 60 * 1000;
  let garlandVentureCoreCache = JSON.parse(localStorage.getItem(garlandVentureCoreCacheStorageKey) || 'null');
  if (!garlandVentureCoreCache || typeof garlandVentureCoreCache !== 'object' || Array.isArray(garlandVentureCoreCache)) garlandVentureCoreCache = null;
  let garlandVentureCoreRequest = null;
  const craftScripManualStorageKey = 'ff14-craft-scrip-manual-exchanges';
  let craftScripManualExchanges = JSON.parse(localStorage.getItem(craftScripManualStorageKey) || '[]');
  if (!Array.isArray(craftScripManualExchanges)) craftScripManualExchanges = [];
  const leveSalesStorageKey = 'ff14-leve-sales-ledger';
  let leveSales = JSON.parse(localStorage.getItem(leveSalesStorageKey) || '[]');
  if (!Array.isArray(leveSales)) leveSales = [];
  leveSales = leveSales.map(sale => sale?.planName === '方案一（系统推荐）' ? { ...sale, planName: '方案一（默认）' } : sale);
  const levePricePresetStorageKey = 'ff14-leve-sale-price-presets';
  let levePricePresets = JSON.parse(localStorage.getItem(levePricePresetStorageKey) || '{}');
  if (!levePricePresets || Array.isArray(levePricePresets) || typeof levePricePresets !== 'object') levePricePresets = {};
  const godstonePresetStorageKey = 'ff14-godstone-purchase-presets';
  let godstonePurchasePresets;
  try { godstonePurchasePresets = JSON.parse(localStorage.getItem(godstonePresetStorageKey) || '{}'); }
  catch (_) { godstonePurchasePresets = {}; }
  if (!godstonePurchasePresets || Array.isArray(godstonePurchasePresets) || typeof godstonePurchasePresets !== 'object') godstonePurchasePresets = {};
  const submarineStocks = JSON.parse(localStorage.getItem('ff14-submarine-stocks') || '{}');
  const submarineSales = JSON.parse(localStorage.getItem('ff14-submarine-sales') || '[]');
  const submarineSuiteSales = JSON.parse(localStorage.getItem('ff14-submarine-suite-sales') || '[]');
  const submarineOperations = JSON.parse(localStorage.getItem('ff14-submarine-operations') || '[]');
  const npcMaterialConfig = JSON.parse(localStorage.getItem('ff14-submarine-npc-materials') || '{"added":{},"disabled":[]}');
  const submarineSuites = JSON.parse(localStorage.getItem('ff14-submarine-suites') || 'null') || [
    { id: '1111', code: '1111', priceKey: 'submarine-suite-1111' },
    { id: '1121', code: '1121', priceKey: 'submarine-suite-1121' },
    { id: '3004', code: '3004', priceKey: 'submarine-suite-3004' },
    { id: '3024', code: '3024', priceKey: 'submarine-suite-3024' },
    { id: '3124', code: '3124', priceKey: 'submarine-suite-3124' },
    { id: '3124m', code: '3124', modified: true, label: '3124改', priceKey: 'submarine-suite-3124m' },
    { id: '4254m', code: '4254', modified: true, label: '4254改', priceKey: 'submarine-suite-4254m' },
    { id: '4224m', code: '4224', modified: true, label: '4224改', priceKey: 'submarine-suite-4224m' }
  ];
  const planCache = new Map();
  // 配方不会在运行时写入，建立首条配方索引以避免台账渲染时重复线性扫描。
  const recipeByItemIdIndex = new Map();
  data.r.forEach(row => {
    const itemId = Number(row.itemId);
    if (Number.isFinite(itemId) && !recipeByItemIdIndex.has(itemId)) recipeByItemIdIndex.set(itemId, row);
  });
  // 购买推荐保留实时最低来源；制作成本另外优先引用已入账的采购均价。
  const submarineSourceCache = new Map();
  const submarineCraftCostCache = new Map();
  const submarineTimedQuoteCache = new Map();
  // 理符分类会在每个折叠栏统计一次；缓存顶层来源选择，避免重复递归计算同一物品。
  const leveGuideChoiceCache = new Map();
  const leveGuideKindCache = new Map();
  const invalidatePlans = () => {
    planCache.clear();
    submarineSourceCache.clear();
    submarineCraftCostCache.clear();
    submarineTimedQuoteCache.clear();
    leveGuideChoiceCache.clear();
    leveGuideKindCache.clear();
  };
  const guideIndexCache = { equipment: new Map(), submarine: null, leve: new Map(), catalog: null, membership: new Map() };
  const invalidateGuideIndexes = () => { guideIndexCache.equipment.clear(); guideIndexCache.submarine = null; guideIndexCache.leve.clear(); guideIndexCache.catalog = null; guideIndexCache.membership.clear(); };
  const itemIndex = () => window.FF14_ITEM_INDEX || [];
  const loadItemIndex = () => {
    if (window.FF14_ITEM_INDEX || state.itemIndexLoading) return;
    state.itemIndexLoading = true;
    state.itemIndexFailed = false;
    const script = document.createElement('script');
    script.src = 'item-index.js';
    script.onload = () => {
      state.itemIndexLoading = false;
      state.itemIndexFailed = false;
      if (state.page === 'watch') { renderWatchSearchResults(); if (watchCraftDetail) renderWatchCraftDetail(); }
      else if (state.page === 'trade') {
        if (document.querySelector('#trade-listing-dialog[open]')) state.refreshTradeListingDialog?.();
        else renderTrade();
      }
      else if (state.page === 'leve') renderLeve();
    };
    script.onerror = () => {
      state.itemIndexLoading = false;
      state.itemIndexFailed = true;
      state.marketMessage = '道具索引加载失败，请稍后重试。';
      if (state.page === 'watch') renderWatchSearchResults();
      else if (state.page === 'trade') renderTrade();
      else if (state.page === 'leve') renderLeve();
      else renderGuide();
    };
    document.head.append(script);
  };
  // 完整 Garland 图标索引在价格监控搜索时按需载入；常用配方物品直接使用内置资料索引。
  const loadItemIconIndex = () => {
    if (window.FF14_ITEM_ICON_INDEX || state.itemIconIndexLoading) return;
    state.itemIconIndexLoading = true;
    const script = document.createElement('script');
    script.src = 'item-icon-index.js';
    script.onload = () => { state.itemIconIndexLoading = false; if (state.page === 'watch') renderWatchMarketState(); else if (state.page === 'guide' && (state.basicCategory === 'leve' || state.basicCategory === 'scrip')) renderGuide(); else if (state.page === 'trade') { if (document.querySelector('#trade-listing-dialog[open]')) state.refreshTradeListingDialog?.(); else renderTrade(); } else if (state.page === 'leve') renderLeve(); };
    script.onerror = () => { state.itemIconIndexLoading = false; /* 图标仅作展示，索引加载失败不影响搜索或账本。 */ };
    document.head.append(script);
  };
  const moneyFormatter = new Intl.NumberFormat('zh-CN');
  const chinaDateFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
  const money = n => moneyFormatter.format(Math.round(n || 0)) + ' G';
  // 市场参考价按交易税估算；制作时间补差仅供仍明确启用它的业务规则使用。
  // 历史采购记录的 total 已是用户实际入账合价，因此不会在这里重复计税。
  const MARKET_COMPARISON_TAX_RATE = 0.05;
  const SELF_CRAFT_TIME_SURCHARGE = 400;
  const MARKET_NPC_STOCK_THRESHOLD = 200;
  const CHINA_MARKET_DATA_CENTERS = ['陆行鸟', '莫古力', '猫小胖', '豆豆柴'];
  const marketComparisonCost = price => {
    const value = Number(price || 0);
    return value > 0 ? value * (1 + MARKET_COMPARISON_TAX_RATE) : 0;
  };
  const EQUIPMENT_QUALITY_MARKET_MIN_LISTINGS = 5;
  const validMarketListings = listings => (Array.isArray(listings) ? listings : [])
    .filter(listing => Number.isFinite(Number(listing?.pricePerUnit)) && Number(listing.pricePerUnit) > 0
      && Number.isFinite(Number(listing?.quantity)) && Number(listing.quantity) > 0)
    .sort((left, right) => Number(left.pricePerUnit) - Number(right.pricePerUnit));
  // 沿用现有“最多 999 个”加权价，以及中国区低库存时最多取前 50 条挂单的口径。
  const weightedListingPrice = (listings, limit = 999, useChinaFiftyListingRule = true) => {
    const valid = validMarketListings(listings);
    const firstFifty = valid.slice(0, 50);
    const firstFiftyQuantity = firstFifty.reduce((sum, listing) => sum + Number(listing.quantity), 0);
    const sampledListings = useChinaFiftyListingRule && valid.length > 50 && firstFiftyQuantity < limit ? firstFifty : valid;
    let remaining = limit, quantity = 0, total = 0;
    sampledListings.forEach(listing => {
      if (remaining <= 0) return;
      const used = Math.min(remaining, Number(listing.quantity));
      quantity += used;
      total += Number(listing.pricePerUnit) * used;
      remaining -= used;
    });
    return quantity > 0 ? { price: total / quantity, quantity, cappedAtFifty: sampledListings === firstFifty } : null;
  };
  // 按挂单单价取第 25 百分位；每条挂单一票，挂单数量不参与分位数计算。
  const equipmentQualityMarketPercentile = listings => {
    const prices = validMarketListings(listings).map(listing => Number(listing.pricePerUnit));
    const count = prices.length;
    if (count < EQUIPMENT_QUALITY_MARKET_MIN_LISTINGS) return { price: 0, count, minimum: prices[0] || 0 };
    const rank = (count - 1) * 0.25, lower = Math.floor(rank), fraction = rank - lower;
    return { price: prices[lower] + (prices[Math.ceil(rank)] - prices[lower]) * fraction, count, minimum: prices[0] };
  };
  const marketReferenceQuote = (listings, options = {}) => {
    const valid = validMarketListings(listings);
    const weighted = weightedListingPrice(valid, options.limit || 999, options.chinaFiftyListingRule !== false);
    const percentile = equipmentQualityMarketPercentile(valid);
    const useP25 = percentile.price > 0 && Number(weighted?.price || 0) > percentile.price * 1.5;
    return {
      price: useP25 ? percentile.price : Number(weighted?.price || 0),
      method: useP25 ? 'p25' : 'weighted',
      weightedPrice: Number(weighted?.price || 0), p25Price: percentile.price,
      count: percentile.count, quantity: Number(weighted?.quantity || 0),
      lowSample: percentile.count > 0 && percentile.count < EQUIPMENT_QUALITY_MARKET_MIN_LISTINGS,
      sampleTarget: weighted?.cappedAtFifty ? 50 : (options.limit || 999)
    };
  };
  const marketReferenceQuotesForListings = listings => ({
    any: marketReferenceQuote(listings),
    hq: marketReferenceQuote((listings || []).filter(listing => listing.hq)),
    nq: marketReferenceQuote((listings || []).filter(listing => !listing.hq))
  });
  const marketNpcSnapshot = (listings, npcPrice) => {
    const eligible = validMarketListings(listings).filter(listing => marketComparisonCost(listing.pricePerUnit) < npcPrice);
    const eligibleQuantity = eligible.reduce((sum, listing) => sum + Number(listing.quantity), 0);
    const quote = marketReferenceQuote(eligible, { chinaFiftyListingRule: false });
    return {
      eligibleQuantity,
      rawPrice: quote.price, comparisonPrice: marketComparisonCost(quote.price), method: quote.method,
      weightedPrice: quote.weightedPrice, p25Price: quote.p25Price, listingCount: quote.count, lowSample: quote.lowSample,
      status: quote.price > 0 ? 'checked' : 'no-listings'
    };
  };
  const marketReferencePrice = (material, quality = 'any') => !material?.marketExcluded
    && material?.marketQualityMethod === EQUIPMENT_QUALITY_MARKET_METHOD
    ? Number(material.marketReferenceQuotes?.[quality]?.price || 0) : 0;
  const accountInventoryMarketSnapshot = itemId => {
    const material = data.m.find(entry => Number(entry.uid) === itemId);
    if (material?.marketExcluded) return { status: 'untradeable' };
    const quote = material?.marketReferenceQuotes?.any;
    if (marketReferencePrice(material) > 0 && quote.weightedPrice > 0 && quote.quotedAt && material.marketListings?.length) {
      return { average: quote.weightedPrice, at: quote.quotedAt, listings: material.marketListings.slice(0, 3) };
    }
    return null;
  };
  const equipmentQualityMarketPrice = (material, quality) => marketReferencePrice(material, quality);
  const marketQuoteQualityLabel = quality => ({ any: 'HQ／NQ 通用', hq: '仅 HQ', nq: '仅 NQ' })[quality] || '品质通用';
  const marketQuoteTime = (material, quality = 'any') => {
    const quotedAt = material?.marketReferenceQuotes?.[quality]?.quotedAt;
    return quotedAt ? new Date(quotedAt).toLocaleString('zh-CN') : quotedAt === 0 ? '' : material?.u || '';
  };
  const marketQuoteRetained = (material, quality = 'any') => marketReferencePrice(material, quality) > 0
    && (material.marketStatus !== 'listing-weighted' || material.marketQuoteMissing?.includes(quality));
  const retainedQuoteNote = time => time ? `报价时间 ${time}` : '最近报价';
  const readAuxiliaryMarketQuotes = key => {
    try { return new Map(Object.entries(JSON.parse(localStorage.getItem(key) || '{}') || {})); }
    catch { return new Map(); }
  };
  const saveAuxiliaryMarketQuotes = (key, quotes) => {
    try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(quotes))); }
    catch { /* 本次会话仍可使用已取得的报价。 */ }
  };
  const marketQuoteExplanation = (material, quality = 'any') => {
    const quote = material?.marketReferenceQuotes?.[quality];
    if (!marketReferencePrice(material, quality)) return Number(material?.mp) > 0 && material?.marketQualityMethod !== EQUIPMENT_QUALITY_MARKET_METHOD ? '旧报价快照，刷新后按新规则计算' : '暂无有效报价';
    const retained = marketQuoteRetained(material, quality) ? `${retainedQuoteNote(marketQuoteTime(material, quality))} · ` : '';
    if (!Number.isFinite(quote.count) || !Number.isFinite(quote.quantity) || !(quote.weightedPrice > 0)) {
      return `${retained}${marketQuoteQualityLabel(quality)} · 市场参考价 ${money(quote.price)}`;
    }
    return `${retained}${marketQuoteQualityLabel(quality)} · ${quote.count} 条挂单 · 取样 ${quote.quantity} 个 · 市场参考价 ${money(quote.price)}${quote.lowSample ? '（样本较少）' : ''}`;
  };
  const craftedUnitComparisonCost = inputUnitCost => {
    const value = Number(inputUnitCost || 0);
    return value > 0 ? value + SELF_CRAFT_TIME_SURCHARGE : null;
  };
  const marketPriceLabel = (material, { showMethod = true } = {}) => {
    if (material?.marketExcluded) {
      return material.marketExcludedReason === 'collectable' ? '不可交易，不查询市场价' : '不查询市场价';
    }
    const quote = material?.marketReferenceQuotes?.any;
    const current = marketReferencePrice(material);
    if (current > 0) {
      const notes = showMethod && quote.lowSample ? ['样本少'] : [];
      return money(marketComparisonCost(current)) + (notes.length ? `（${notes.join('·')}）` : '');
    }
    if (Number(material?.mp) > 0) {
      if (material.marketStatus === 'no-listings') return money(marketComparisonCost(material.mp)) + '（暂无在售，最近快照）';
      if (material.marketStatus === 'stale') return money(marketComparisonCost(material.mp)) + '（最近快照）';
      return money(marketComparisonCost(material.mp)) + '（旧快照，待刷新）';
    }
    return '待补价';
  };
  // 销售定价参考展示市场原始挂牌均价，不把采购成本比较用的 5% 税率混入售价参考。
  const marketSaleReferenceLabel = material => {
    if (material?.marketExcluded) return material.marketExcludedReason === 'collectable' ? '不可交易' : '不查询市场价';
    const current = marketReferencePrice(material);
    if (current > 0) return money(current);
    if (Number(material?.mp) > 0) {
      if (material.marketStatus === 'no-listings') return money(material.mp) + '（暂无在售，最近快照）';
      if (material.marketStatus === 'stale') return money(material.mp) + '（最近快照）';
      return money(material.mp) + '（旧快照，待刷新）';
    }
    return '待补价';
  };
  const marketNpcSnapshotKey = price => String(Number(price || 0));
  // NPC 与市场比较时，不能因少量低价挂单误导采购建议；每个大区独立达到库存门槛后才允许市场参与比价。
  const marketPurchaseCandidate = (material, npc = npcCandidate(material)) => {
    const rawMarketPrice = marketReferencePrice(material);
    const npcPrice = Number(npc?.price || 0);
    if (!(rawMarketPrice > 0)) {
      return { key: 'direct-market', price: 0, unavailable: true, source: 'Universalis 市场挂单', formula: '等待 HQ／NQ 通用市场报价刷新' };
    }
    if (!(npcPrice > 0)) {
      const retained = marketQuoteRetained(material) ? retainedQuoteNote(marketQuoteTime(material)) : '';
      return { key: 'direct-market', price: marketComparisonCost(rawMarketPrice), source: 'Universalis 中国区 HQ／NQ 挂单', retained, formula: '市场参考价 × 1.05（含税）' };
    }
    const snapshot = material?.marketNpcSnapshots?.[marketNpcSnapshotKey(npcPrice)];
    if (snapshot?.status === 'not-required') {
      return {
        key: 'direct-market', price: marketComparisonCost(rawMarketPrice), source: 'Universalis 中国区 HQ／NQ 挂单',
        retained: marketQuoteRetained(material) ? retainedQuoteNote(marketQuoteTime(material)) : '',
        formula: '市场参考价 × 1.05（含税）'
      };
    }
    const candidates = Object.entries(snapshot?.dataCenters || {})
      .filter(([, entry]) => Number(entry?.eligibleQuantity || 0) >= MARKET_NPC_STOCK_THRESHOLD && Number(entry?.comparisonPrice || 0) < npcPrice)
      .map(([dataCenter, entry]) => ({ dataCenter, ...entry }))
      .sort((left, right) => Number(left.comparisonPrice) - Number(right.comparisonPrice));
    if (candidates.length) {
      const selected = candidates[0];
      const retained = selected.status === 'error' || material.marketStatus !== 'listing-weighted' ? retainedQuoteNote(selected.updatedAt) : '';
      return {
        key: 'direct-market', price: Number(selected.comparisonPrice), source: `Universalis ${selected.dataCenter}大区 HQ／NQ 挂单`, dataCenter: selected.dataCenter,
        eligibleQuantity: Number(selected.eligibleQuantity), rawPrice: Number(selected.rawPrice), retained,
        formula: `参考价 × 1.05（含税） · 低价库存 ${selected.eligibleQuantity} 个`
      };
    }
    const failed = Object.values(snapshot?.dataCenters || {}).some(entry => entry?.status === 'error');
    return {
      key: 'direct-market', price: 0, referencePrice: marketComparisonCost(rawMarketPrice), unavailable: true, source: 'Universalis 市场挂单',
      formula: failed ? '大区库存核验未完成' : `低价库存不足（单大区需 ${MARKET_NPC_STOCK_THRESHOLD} 个）`
    };
  };
  const sourceOptionPriceLabel = option => {
    const price = Number(option?.price || 0) || Number(option?.referencePrice || 0);
    return price > 0 ? money(price) + (option?.unavailable && Number(option?.referencePrice || 0) > 0 ? '（仅参考）' : '') : '—';
  };
  const sourceChoiceComparisonTable = (choice, { showDetails = true, dataCenterPrices = null } = {}) => {
    const dataCenterHeaders = dataCenterPrices ? CHINA_MARKET_DATA_CENTERS.map(name => `<th>${name}</th>`).join('') : '';
    const rows = (choice?.options || []).map(option => {
      const active = option.key === choice.key;
      const dataCenterCells = dataCenterPrices ? CHINA_MARKET_DATA_CENTERS.map(name => {
        const quote = dataCenterPrices[name];
        let label = '—';
        if (option.key === 'direct-market') {
          if (quote?.minimum > 0) {
            label = `<button type="button" class="watch-price-detail" data-submarine-regional-price="${name}" aria-label="${name}最低挂单价 ${money(quote.minimum)}，查看挂单明细">${money(quote.minimum)}</button>`;
          }
          else if (quote?.status === 'loading') label = '查询中…';
          else label = '待补价';
        }
        return `<td>${label}</td>`;
      }).join('') : '';
      const details = showDetails
        ? `<td class="label">${option.source}</td><td class="label"><small class="meta">${option.formula || '未获取有效价格'}</small></td>`
        : '';
      const quoteNote = !dataCenterPrices && option.retained ? `<br><small class="meta">${escapeTradeHtml(option.retained)}</small>` : '';
      return `<tr class="${active && option.key === 'npc' ? 'npc-row' : ''}"><td>${active ? recommendationTag(option, '当前推荐') : ''}${option.label}</td><td>${sourceOptionPriceLabel(option)}${quoteNote}</td>${dataCenterCells}${details}</tr>`;
    }).join('');
    const detailHeaders = showDetails ? '<th>数据来源</th><th>计算依据</th>' : '';
    const columnCount = 2 + (showDetails ? 2 : 0) + (dataCenterPrices ? CHINA_MARKET_DATA_CENTERS.length : 0);
    const emptyRow = `<tr><td colspan="${columnCount}" class="empty">暂无可用渠道</td></tr>`;
    return `<section class="sales-history${dataCenterPrices ? ' submarine-regional-comparison' : ''}"><h3>取得方式单价对比</h3><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>渠道</th><th>单价</th>${dataCenterHeaders}${detailHeaders}</tr></thead><tbody>${rows || emptyRow}</tbody></table></div></section>`;
  };
  // 库存门槛只用于阻止“少量低价挂单”成为推荐来源；市场价已不低于 NPC 或自制价时，它不会被选中，无需再校验库存。
  const waiveMarketStockGateWhenNotCompetitive = options => {
    const market = options.find(option => option.key === 'direct-market');
    if (!market?.unavailable || !(Number(market.referencePrice) > 0)) return options;
    const blocker = options.find(option => ['npc', 'craft'].includes(option.key) && Number(option.price) > 0 && Number(option.price) <= Number(market.referencePrice));
    if (!blocker) return options;
    market.price = Number(market.referencePrice);
    market.unavailable = false;
    market.formula = `市场参考价 × 1.05（含税） · ${blocker.label}更低或同价`;
    return options;
  };
  const marketNpcPriceLabel = (material, npc) => {
    const candidate = marketPurchaseCandidate(material, npc);
    const chinaReference = marketPriceLabel(material);
    if (!(Number(npc?.price) > 0)) return chinaReference;
    // 表格只保留一个可直接比较的金额：有合格大区则用实际可购价，否则用中国区税后参考价。
    return candidate.dataCenter && Number(candidate.price) > 0 ? money(candidate.price) : chinaReference;
  };
  const chinaDate = value => {
    const parts = chinaDateFormatter.formatToParts(value instanceof Date ? value : new Date(value));
    const find = type => parts.find(part => part.type === type)?.value;
    return `${find('year')}-${find('month')}-${find('day')}`;
  };
  const today = () => chinaDate(new Date());
  const shiftDate = (date, days) => { const [year, month, day] = String(date).split('-').map(Number); return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10); };
  const stock = id => data.p[id] || { q: 0, v: 0, made: 0, sold: 0 };
  const save = () => {
    saveEquipmentLedger();
    localStorage.setItem('ff14-fantasy-prices', JSON.stringify(prices));
    localStorage.setItem('ff14-submarine-ticket-settings', JSON.stringify(submarineTicketSettings));
    localStorage.setItem(timeCostStorageKey, JSON.stringify(timeCostSettings));
    saveMaterialState();
    localStorage.setItem('ff14-material-purchases', JSON.stringify(purchases));
    localStorage.setItem('ff14-other-material-ids', JSON.stringify(otherMaterialIds));
    localStorage.setItem(watchStorageKey, JSON.stringify(watchSettings));
    localStorage.setItem(tradeInventoryStorageKey, JSON.stringify(tradeInventory));
    localStorage.setItem(tradeWarehouseStorageKey, JSON.stringify(tradeWarehouseSettings));
    localStorage.setItem(tradeSourceCacheStorageKey, JSON.stringify(tradeSourceCache));
    if (garlandVentureCoreCache) localStorage.setItem(garlandVentureCoreCacheStorageKey, JSON.stringify(garlandVentureCoreCache));
    else localStorage.removeItem(garlandVentureCoreCacheStorageKey);
    localStorage.setItem(craftScripManualStorageKey, JSON.stringify(craftScripManualExchanges));
    localStorage.setItem(leveSalesStorageKey, JSON.stringify(leveSales));
    localStorage.setItem(levePricePresetStorageKey, JSON.stringify(levePricePresets));
    localStorage.setItem(godstonePresetStorageKey, JSON.stringify(godstonePurchasePresets));
    localStorage.setItem('ff14-submarine-stocks', JSON.stringify(submarineStocks));
    localStorage.setItem('ff14-submarine-sales', JSON.stringify(submarineSales));
    localStorage.setItem('ff14-submarine-suite-sales', JSON.stringify(submarineSuiteSales));
    localStorage.setItem('ff14-submarine-operations', JSON.stringify(submarineOperations));
    localStorage.setItem('ff14-submarine-npc-materials', JSON.stringify(npcMaterialConfig));
    localStorage.setItem('ff14-submarine-suites', JSON.stringify(submarineSuites));
  };
  const backupStorageKeys = [
    'ff14-account-item-counts-v1',
    'ff14-770', 'ff14-material-state', 'ff14-material-purchases', 'ff14-fantasy-prices',
    'ff14-submarine-ticket-settings', 'ff14-sale-time-settings', 'ff14-other-material-ids', watchStorageKey, 'ff14-submarine-stocks',
    'ff14-submarine-sales', 'ff14-submarine-suite-sales', 'ff14-submarine-operations',
    'ff14-submarine-npc-materials', 'ff14-submarine-suites', 'ff14-leve-plans', leveSalesStorageKey, levePricePresetStorageKey, godstonePresetStorageKey, craftScripManualStorageKey, tradeInventoryStorageKey, tradeWarehouseStorageKey, tradeSourceCacheStorageKey, garlandVentureCoreCacheStorageKey, 'ff14-market-refreshed-at'
  ];
  const backupFormat = 'ff14-fantasy-backup';
  const createBackup = () => ({
    format: backupFormat,
    version: 1,
    exportedAt: new Date().toISOString(),
    storage: Object.fromEntries(backupStorageKeys.map(key => [key, localStorage.getItem(key)]).filter(([, value]) => typeof value === 'string'))
  });
  const validateBackup = backup => {
    if (!backup || backup.format !== backupFormat || backup.version !== 1 || !backup.storage || Array.isArray(backup.storage)) {
      throw new Error('备份文件格式不正确，或版本不受支持。');
    }
    const storage = {};
    Object.entries(backup.storage).forEach(([key, value]) => {
      if (!backupStorageKeys.includes(key) || typeof value !== 'string') throw new Error('备份文件包含无效数据。');
      storage[key] = value;
    });
    if (!Object.keys(storage).length) throw new Error('备份文件中没有可恢复的账本数据。');
    return storage;
  };
  const restoreBackup = backup => {
    const storage = validateBackup(backup);
    if (!confirm('导入会覆盖本机当前账本数据。建议先导出备份，确认继续吗？')) return false;
    backupStorageKeys.forEach(key => localStorage.removeItem(key));
    Object.entries(storage).forEach(([key, value]) => localStorage.setItem(key, value));
    // 行情快照是可重建的本机缓存，不属于备份；导入后清除旧清单的缓存。
    localStorage.removeItem(watchSnapshotStorageKey);
    location.reload();
    return true;
  };
  const sales = () => data.l.filter(row => row.type === '出售');
  const jobNames = {
    '职业 38':'骑士', '职业 41':'武僧', '职业 44':'战士', '职业 47':'龙骑士',
    '职业 50':'诗人', '职业 53':'白魔法师', '职业 55':'黑魔法师', '职业 69':'学者',
    '职业 29':'召唤师', '职业 93':'忍者', '职业 98':'暗黑骑士', '职业 96':'机工士',
    '职业 99':'占星术士', '职业 111':'武士', '职业 112':'赤魔法师', '职业 149':'绝枪战士',
    '职业 150':'舞者', '职业 180':'钐镰客', '职业 181':'贤者', '职业 196':'蝰蛇剑士',
    '职业 197':'绘灵法师', '职业 9':'刻木匠', '职业 10':'锻铁匠', '职业 11':'铸甲匠',
    '职业 12':'雕金匠', '职业 13':'制革匠', '职业 14':'裁衣匠', '职业 15':'炼金术士',
    '职业 16':'烹饪师', '职业 17':'采矿工', '职业 18':'园艺工', '职业 19':'捕鱼人'
  };
  const jobIconPaths = {
    '职业 38':'pld.png', '职业 44':'war.png', '职业 98':'drk.png', '职业 149':'gnb.png',
    '职业 53':'whm.png', '职业 69':'sch.png', '职业 99':'ast.png', '职业 181':'sge.png',
    '职业 47':'drg.png', '职业 180':'rpr.png', '职业 41':'mnk.png', '职业 111':'sam.png',
    '职业 93':'nin.png', '职业 196':'vpr.png', '职业 50':'brd.png', '职业 96':'mch.png', '职业 150':'dnc.png',
    '职业 55':'blm.png', '职业 29':'smn.png', '职业 112':'rdm.png', '职业 197':'pct.png',
    '职业 9':'crp.png', '职业 10':'bsm.png', '职业 11':'arm.png', '职业 12':'gsm.png', '职业 13':'ltw.png', '职业 14':'wvr.png', '职业 15':'alc.png', '职业 16':'cul.png', '职业 17':'min.png', '职业 18':'btn.png', '职业 19':'fsh.png'
  };
  const groupIconPaths = { '防护职业':'role-icons/tank.png', '治疗职业':'role-icons/healer.png', '制敌 DPS':'role-icons/dps.png', '强袭 DPS':'role-icons/dps.png', '游击 DPS':'role-icons/dps.png', '远敏 DPS':'role-icons/ranged.png', '法系 DPS':'role-icons/magic.png', '大地使者':'role-icons/dol.png', '能工巧匠':'role-icons/doh.png' };
  // 职业名称与图标命名按 HqHelper 的职业映射核对；图标文件随本站静态发布，
  // 不在用户浏览时依赖外部图床。加载失败后才显示文字回退。
  const jobIconUrl = path => (path.startsWith('role-icons/') ? 'assets/' : 'assets/equipment-icons/') + path.split('/').map(encodeURIComponent).join('/');
  const iconMarkup = (path, label, kind = 'job') => `<span class="job-badge ${kind === 'role' ? 'role-badge' : ''}" title="${label}"><img src="${jobIconUrl(path)}" alt="${label}" loading="eager" decoding="async" onerror="this.parentElement.classList.add('icon-failed');this.remove()"><span aria-hidden="true">${label.slice(0, 1)}</span></span>`;
  const preloadJobIcons = () => [...new Set([...Object.values(jobIconPaths), ...Object.values(groupIconPaths)])].forEach(path => {
    const image = new Image();
    image.src = jobIconUrl(path);
  });
  const crystalSpecs = [
    ['火', 2, 8, 14], ['冰', 3, 9, 15], ['风', 4, 10, 16],
    ['土', 5, 11, 17], ['雷', 6, 12, 18], ['水', 7, 13, 19]
  ];
  const crystalElementIcons = { 火: 'fire', 冰: 'ice', 风: 'wind', 土: 'earth', 雷: 'lightning', 水: 'water' };
  const baseMaterials = window.FF14_BASE_MATERIALS || { n: {}, b: {}, d: {}, k: {}, meta: {} };
  const submarineData = window.FF14_SUBMARINE_DATA || { parts: [], g: {}, n: {}, leaves: [] };
  // HqHelper 仅作为版本固定的回退快照：主配方存在时绝不覆盖。
  const hqHelperFallback = window.FF14_HQHELPER_FALLBACK || { meta: {}, items: {}, recipes: {}, trades: {}, audit: {} };
  const hqHelperItems = hqHelperFallback.items || {};
  const hqHelperRecipes = hqHelperFallback.recipes || {};
  const garlandIconCacheKey = 'ff14-garland-icon-cache';
  const garlandIconCache = JSON.parse(localStorage.getItem(garlandIconCacheKey) || '{}');
  const garlandIconIndex = hqHelperFallback.icons || {};
  // 工房潜水艇部件为固定物品，图标随客户端打包，避免台账依赖外部图床或缓存。
  const localSubmarinePartIconIds = new Set((window.FF14_SUBMARINE_DATA?.parts || []).map(part => String(part.id)));
  const itemIconId = uid => {
    const key = String(uid);
    // 兑换凭证不一定会出现在配方或通用图标索引中；优先使用其随资料包登记的图标。
    const exchangeCarrierIcon = Number(exchangeSources?.carriers?.[key]?.icon || 0);
    const craftScripIcon = Number(window.FF14_CRAFT_SCRIP_EXCHANGE_ICONS?.[key] || window.FF14_CRAFT_SCRIPS?.items?.[key]?.i || window.FF14_CRAFT_SCRIP_DATA?.items?.[key]?.i || 0);
    const leveIcon = Number((window.FF14_LEVEQUEST_CATALOG?.routes || window.FF14_LEVEQUESTS?.routes || []).find(route => String(route.itemId) === key)?.itemIcon || 0);
    const leveRecipeIcon = Number(window.FF14_LEVEQUEST_RECIPES?.items?.[key]?.icon || 0);
    const direct = Number(garlandIconIndex[key] || garlandIconCache[key] || exchangeCarrierIcon || craftScripIcon || leveIcon || leveRecipeIcon || 0);
    const indexed = Number(window.FF14_ITEM_ICON_INDEX?.[key] || 0);
    return direct > 0 ? direct : indexed > 0 ? indexed : 0;
  };
  const rememberGarlandIcon = (uid, item) => {
    const icon = Number(item?.icon || 0);
    if (!Number.isInteger(icon) || icon <= 0 || itemIconId(uid)) return false;
    garlandIconCache[uid] = icon;
    try { localStorage.setItem(garlandIconCacheKey, JSON.stringify(garlandIconCache)); } catch {}
    return true;
  };
  const garlandIconRetryAt = new Map();
  const fetchGarlandIcon = uid => {
    const key = String(uid);
    if (!/^\d+$/.test(key) || localSubmarinePartIconIds.has(key) || itemIconId(key)
      || state.garlandIconLoading.has(key) || Date.now() < (garlandIconRetryAt.get(key) || 0)) return;
    state.garlandIconLoading.add(key);
    garlandIconRetryAt.set(key, Date.now() + 5 * 60 * 1000);
    fetch(garlandItemSourceUrl(key))
      .then(response => response.ok ? response.json() : null)
      .then(payload => {
        if (!rememberGarlandIcon(key, payload?.item)) return;
        garlandIconRetryAt.delete(key);
        renderWatchMarketState();
      })
      .catch(() => {})
      .finally(() => state.garlandIconLoading.delete(key));
  };
  const itemIconMarkup = (uid, options = {}) => {
    const key = String(uid);
    let source;
    if (localSubmarinePartIconIds.has(key)) {
      source = `assets/submarine-icons/${encodeURIComponent(key)}.png`;
    } else {
      const localMaterial = options.submarine && window.FF14_SUBMARINE_MATERIAL_ICON_PATHS?.[key];
      if (localMaterial) source = `assets/${localMaterial}`;
      else {
        const iconId = itemIconId(uid);
        if (!iconId) return '';
        source = `https://www.garlandtools.org/files/icons/item/${iconId}.png`;
      }
    }
    return `<img class="item-icon${options.hq ? ' levequest-item-icon' : ''}" src="${source}" alt="" aria-hidden="true" loading="${options.submarine ? 'eager' : 'lazy'}" decoding="async" onerror="this.remove()">`;
  };
  const itemLabelMarkup = (uid, name, options = {}) => `<span class="item-label">${itemIconMarkup(uid, options)}<span>${name}</span>${options.hq ? '<span class="hq-icon" role="img" title="高品质交付" aria-label="高品质交付">&#xE03C;</span>' : ''}</span>`;
  // 改级潜水艇的“骨架”只是在工房配方中承接旧部件的内部节点，
  // 不是真实的市场板物品，不能向 Universalis 查询价格。
  const submarineSkeletonNodeIds = new Set([
    '26508', '26509', '26510', '26511', '26512', '26513', '26514', '26515',
    '26516', '26517', '26518', '26519', '26520', '26521', '26522', '26523',
    '26524', '26525', '26526', '26527'
  ]);
  const isNonMarketSubmarineNode = materialOrUid => submarineSkeletonNodeIds.has(String(typeof materialOrUid === 'object' ? materialOrUid?.uid : materialOrUid));
  const retainerData = window.FF14_RETAINER_DATA || {};
  const materialSources = window.FF14_MATERIAL_SOURCES || {};
  const exchangeSources = window.FF14_EXCHANGE_SOURCES || { carriers: {}, routes: [] };
  const craftScrips = window.FF14_CRAFT_SCRIPS || { tickets: {}, exchanges: [], collectables: [], items: {}, recipes: {} };
  const levequests = window.FF14_LEVEQUESTS || { jobs: [], routes: [] };
  const leveCatalog = window.FF14_LEVEQUEST_CATALOG || { jobs: levequests.jobs || [], routes: levequests.routes || [], audit: {} };
  const fisherLeves = window.FF14_FISHER_LEVES || { jobs: [], routes: [], audit: {} };
  const allLeveRoutes = [...(leveCatalog.routes || []), ...(fisherLeves.routes || [])];
  const allLeveJobs = [...new Set([...(leveCatalog.jobs || levequests.jobs || []), ...(fisherLeves.jobs || [])])];
  const levePlanStorageKey = 'ff14-leve-plans';
  const leveCatalogKey = route => String(route?.leveId || '');
  // 版本 3：方案一清理 20 级以下的旧版本机路线。
  const systemLevePlanVersion = 4;
  const systemLevePlanEntries = () => {
    const variant = state.leveDouble ? 'double' : 'normal';
    return allLeveRoutes.filter(route => Number(route.systemPlan?.[variant] || 0) > 0)
      .map(route => ({ leveId: Number(route.leveId), allowances: Number(route.systemPlan[variant]), quantity: Number(route.systemQuantity?.[variant] || 0) || null }));
  };
  const normalizeLevePlan = plan => {
    const id = String(plan?.id || '');
    return {
      id, name: id === 'system-default' ? '方案一（默认）' : (String(plan?.name || '未命名方案').trim() || '未命名方案'), system: Boolean(plan?.system), planVersion: Number(plan?.planVersion || 0),
      entries: [...new Map((plan?.entries || []).map(entry => [String(entry?.leveId || ''), { leveId: Number(entry?.leveId || 0), allowances: Math.max(1, Number(entry?.allowances || 1)), quantity: Number(entry?.quantity || 0) || null }]))
        .values()].filter(entry => entry.leveId !== 0)
    };
  };
  const defaultLevePlans = () => [{ id: 'system-default', name: '方案一（默认）', system: true, planVersion: systemLevePlanVersion, entries: systemLevePlanEntries() }];
  const storedLevePlans = JSON.parse(localStorage.getItem(levePlanStorageKey) || 'null');
  let levePlans = Array.isArray(storedLevePlans?.plans) && storedLevePlans.plans.length
    ? storedLevePlans.plans.map(normalizeLevePlan)
    : defaultLevePlans();
  levePlans = levePlans.map(plan => plan.system && plan.planVersion !== systemLevePlanVersion
    ? { ...plan, planVersion: systemLevePlanVersion, entries: systemLevePlanEntries() } : plan);
  let activeLevePlanId = levePlans.some(plan => plan.id === storedLevePlans?.activeId) ? storedLevePlans.activeId : levePlans[0].id;
  const activeLevePlan = () => levePlans.find(plan => plan.id === activeLevePlanId) || levePlans[0];
  const selectedLeveGuidePlan = () => levePlans.find(plan => plan.id === state.leveGuidePlan) || activeLevePlan();
  const saveLevePlans = () => {
    localStorage.setItem(levePlanStorageKey, JSON.stringify({ schema: 1, activeId: activeLevePlanId, plans: levePlans.map(normalizeLevePlan) }));
    invalidateGuideIndexes();
  };
  const levequestRecipes = window.FF14_LEVEQUEST_RECIPES || { items: {}, recipes: {}, audit: {} };
  const levequestMaterialSources = window.FF14_LEVEQUEST_MATERIAL_SOURCES || { items: {}, audit: {} };
  const normalizeCraftScripExchange = (route, manual = false) => {
    const itemId = String(route?.itemId ?? route?.uid ?? '').trim();
    const ticket = String(route?.ticket || '');
    const ticketCost = Number(route?.ticketCost), outputQuantity = Number(route?.outputQuantity ?? 1);
    if (!/^\d+$/.test(itemId) || !['orange', 'purple'].includes(ticket) || !(ticketCost > 0) || !(outputQuantity > 0)) return null;
    return { ...route, itemId, ticket, ticketCost, outputQuantity, manual: Boolean(manual || route.manual), active: route.active !== false };
  };
  const craftScripExchanges = () => {
    const byRoute = new Map();
    (craftScrips.exchanges || []).map(route => normalizeCraftScripExchange(route)).filter(Boolean)
      .forEach(route => byRoute.set(`${route.itemId}:${route.ticket}`, route));
    craftScripManualExchanges.map(route => normalizeCraftScripExchange(route, true)).filter(Boolean)
      .forEach(route => byRoute.set(`${route.itemId}:${route.ticket}`, route));
    return [...byRoute.values()].filter(route => route.active);
  };
  const craftScripTicket = key => craftScrips.tickets?.[key] || { label: key };
  const craftScripTicketLabel = key => craftScripTicket(key).label || key;
  let npcMaterialIndex = null;
  let npcComparisonReady = false;
  const npcComparisonCache = new Map();
  const invalidateNpcMaterials = () => { npcMaterialIndex = null; npcComparisonCache.clear(); invalidateGuideIndexes(); invalidatePlans(); };
  const npcMaterialByUid = () => {
    if (npcMaterialIndex) return npcMaterialIndex;
    const disabled = new Set((npcMaterialConfig.disabled || []).map(String));
    const builtIn = Object.entries(materialSources)
      .filter(([uid, source]) => source.npc && submarineData.n?.[String(uid)] && !disabled.has(String(uid)))
      .map(([uid, source]) => [String(uid), { uid: String(uid), name: source.name, ...source.npc, builtIn: true }]);
    npcMaterialIndex = Object.fromEntries([...builtIn, ...Object.entries(npcMaterialConfig.added || {}).map(([uid, spec]) => [String(uid), { uid: String(uid), ...spec }])]);
    return npcMaterialIndex;
  };
  const npcCandidate = materialOrUid => npcMaterialByUid()[String(typeof materialOrUid === 'object' ? materialOrUid?.uid : materialOrUid)];
  const npcMaterial = materialOrUid => {
    const uid = String(typeof materialOrUid === 'object' ? materialOrUid?.uid : materialOrUid), candidate = npcCandidate(uid);
    if (!candidate || !npcComparisonReady) return candidate;
    return npcComparison(uid).recommendation === 'NPC' ? candidate : undefined;
  };
  const baseMaterialMeta = baseMaterials.meta || {};
  const isCrystal = material => /之(碎晶|水晶|晶簇)$/.test(material.n);
  const ensureCrystals = () => crystalSpecs.forEach(([element, shard, crystal, cluster]) => {
    [[shard, '碎晶'], [crystal, '水晶'], [cluster, '晶簇']].forEach(([uid, suffix]) => {
      if (!data.m.some(material => String(material.uid) === String(uid))) {
        data.m.push({ id: 'crystal-' + uid, n: element + '之' + suffix, uid: String(uid), c: 0, mp: 0, u: '' });
      }
    });
  });
  ensureCrystals();
  const ensureBaseMaterials = () => Object.entries(baseMaterials.n).forEach(([uid, name]) => {
    if (!data.m.some(material => String(material.uid) === String(uid))) {
      data.m.push({ id: 'base-' + uid, n: name, uid: String(uid), c: 0, mp: 0, u: '' });
    }
  });
  ensureBaseMaterials();
  const hqHelperInputIds = new Set(Object.values(hqHelperRecipes).flatMap(recipes => recipes.flatMap(recipe => recipe.a || []).filter((_, index) => index % 2 === 0).map(String)));
  const ensureHqHelperFallbackMaterials = () => hqHelperInputIds.forEach(uid => {
    const item = hqHelperItems[uid];
    if (item && !data.m.some(material => String(material.uid) === uid)) {
      data.m.push({ id: 'hqhelper-' + uid, n: item.n, uid, c: 0, mp: 0, u: '', hqHelperFallback: true });
    }
  });
  ensureHqHelperFallbackMaterials();
  const applyHqHelperMaterialMetadata = () => data.m.forEach(material => {
    const source = hqHelperItems[String(material.uid)];
    if (!source) return;
    material.hqHelperTradable = source.t;
    if (hqHelperFallback.trades?.[String(material.uid)]) material.hqHelperTrade = true;
  });
  applyHqHelperMaterialMetadata();
  const ensureSubmarineMaterials = () => Object.entries(submarineData.n || {}).forEach(([uid, name]) => {
    const fixed = npcMaterial(uid), material = data.m.find(item => String(item.uid) === String(uid));
    if (!material) data.m.push({ id: 'submarine-' + uid, n: name, uid: String(uid), c: fixed?.price || 0, mp: 0, u: '', fixedNpcPrice: fixed?.price, npcSource: fixed?.source, marketExcluded: isNonMarketSubmarineNode(uid) });
    else if (fixed) { material.fixedNpcPrice = fixed.price; material.npcSource = fixed.source; material.c = fixed.price; }
    else { delete material.fixedNpcPrice; delete material.npcSource; }
    if (isNonMarketSubmarineNode(uid)) {
      material && (material.marketExcluded = true);
      if (material) { material.mp = 0; material.u = ''; delete material.marketStatus; }
    }
  });
  ensureSubmarineMaterials();
  const ensureExchangeMaterials = () => Object.entries(exchangeSources.carriers || {}).forEach(([uid, spec]) => {
    if (!data.m.some(material => String(material.uid) === String(uid))) data.m.push({ id: 'exchange-' + uid, n: spec.name, uid: String(uid), c: 0, mp: 0, u: '', exchangeCarrier: true });
  });
  ensureExchangeMaterials();
  const craftScripItems = craftScrips.items || {};
  const craftScripCollectibleIds = new Set((craftScrips.collectables || []).map(spec => String(spec.itemId)));
  const ensureCraftScripMaterials = () => {
    const ids = new Set([
      ...Object.keys(craftScripItems),
      ...(craftScrips.collectables || []).map(spec => String(spec.itemId)),
      ...craftScripExchanges().map(route => String(route.itemId))
    ]);
    ids.forEach(uid => {
      const item = craftScripItems[uid] || hqHelperItems[uid];
      const route = craftScripExchanges().find(entry => String(entry.itemId) === uid);
      let material = data.m.find(row => String(row.uid) === uid);
      if (!material) {
        material = { id: 'craft-scrip-' + uid, n: item?.n || materialSources[uid]?.name || route?.name || `物品 ${uid}`, uid, c: 0, mp: 0, u: '', craftScripMaterial: true, iconId: item?.i || 0 };
        data.m.push(material);
      }
      if (craftScripCollectibleIds.has(uid)) {
        // 清理早期客户端留下的市场快照，避免不可交易收藏品被误当成可采购材料。
        material.marketExcluded = true;
        material.marketExcludedReason = 'collectable';
        material.mp = 0;
        material.u = '';
        delete material.marketStatus;
        delete material.marketSampleQuantity;
        delete material.marketSampleTarget;
      }
    });
  };
  ensureCraftScripMaterials();
  // 食药也使用普通采购账本和中国区市场快照；旧账本没有品质时不冒充 HQ 采购。
  [{ uid: 44091, name: '犎牛牛排' }, { uid: 44169, name: '魔匠药液' }, { uid: 36060, name: '高山茶' },
    { uid: 43976, name: '图拉尔玉米油' }, { uid: 43977, name: '高山食盐' },
    { uid: 44106, name: '犎牛肩肉' }, { uid: 4838, name: '龙息椒' },
    { uid: 43985, name: '亚斯拉尼蒜头' }, { uid: 27843, name: '黑夜醋' },
    { uid: 44071, name: '风滚蟹的枯草' }, { uid: 27836, name: '欧薄荷' }].forEach(food => {
    if (!data.m.some(material => String(material.uid) === String(food.uid))) data.m.push({ id: 'time-food-' + food.uid, uid: food.uid, n: food.name, c: 0, mp: 0, u: '', timeFood: true });
  });
  // 物品主数据由装备/潜水艇配方索引提供；来源索引不能单独注入推荐材料。
  const purchaseRows = material => purchases.filter(row => row.materialId === material.id);
  const purchaseAverage = material => {
    const rows = purchaseRows(material), quantity = rows.reduce((sum, row) => sum + row.quantity, 0);
    return quantity ? rows.reduce((sum, row) => sum + row.total, 0) / quantity : 0;
  };
  // 制作成本优先采用已经入账的实际采购均价；实时来源比价仍用于未来购买建议。
  const recordedPurchaseCostChoice = (material, kind = '常规采集品') => {
    const price = material ? purchaseAverage(material) : 0;
    return price > 0 ? { key: 'recorded-purchase', kind, label: '已购材料', source: '采购平均价', price, formula: '全部历史采购合价 ÷ 数量' } : null;
  };
  // 采购均价会合并历史兑换入账；来源比价中的“市场采购”只比较直接市场购买，避免
  // 已经按薰衣草 / 天穹票入账的成本被误标为市场采购。
  const directPurchaseAverage = material => {
    const rows = purchaseRows(material).filter(row => row.kind !== 'exchange');
    const quantity = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    return quantity ? rows.reduce((sum, row) => sum + Number(row.total || 0), 0) / quantity : 0;
  };
  // NPC 材料允许保留自有采购记录。仅比较有效的正数价格，始终采用较低成本。
  const npcCostChoice = (materialOrUid, spec = npcCandidate(materialOrUid)) => {
    const material = typeof materialOrUid === 'object'
      ? materialOrUid
      : data.m.find(item => String(item.uid) === String(materialOrUid));
    const npcPrice = Number(spec?.price || 0), purchasePrice = Number(material ? purchaseAverage(material) : 0);
    if (purchasePrice > 0 && (!npcPrice || purchasePrice < npcPrice)) return { price: purchasePrice, source: '采购平均价' };
    if (npcPrice > 0) return { price: npcPrice, source: 'NPC 采购价' };
    if (purchasePrice > 0) return { price: purchasePrice, source: '采购平均价' };
    return { price: 0, source: '—' };
  };
  const voucherCarrierIds = new Set(Object.keys(exchangeSources.carriers || {}).map(String));
  // 凭证仅用于记录某一笔兑换采购的约定成本，不维护囤货数量或持有成本。
  const exchangeRoutesFor = uid => (exchangeSources.routes || []).map((route, routeIndex) => ({ ...route, routeIndex, quantity: Number(route.outputs?.[String(uid)] || 0) }))
    .filter(route => route.quantity > 0);
  const directSourceChoice = (material, quality = 'any') => {
    if (!material) return { price: 0, source: '—' };
    const purchase = purchaseAverage(material);
    if (purchase > 0) return { price: purchase, source: '采购平均价', type: 'purchase' };
    const npc = npcCandidate(material), market = quality === 'any' ? marketPurchaseCandidate(material, npc)
      : { price: marketComparisonCost(marketReferencePrice(material, quality)), source: `Universalis 中国区${marketQuoteQualityLabel(quality)}挂单` };
    const choices = [];
    if (Number(npc?.price) > 0) choices.push({ price: Number(npc.price), source: npc.source || 'NPC 采购价', type: 'npc' });
    if (market.price > 0) choices.push({ price: market.price, source: market.source + '（含 5% 税费）', type: 'market' });
    return choices.sort((left, right) => left.price - right.price)[0] || { price: 0, source: '—' };
  };
  const syncPurchaseCosts = () => {
    data.m.forEach(material => {
      material.c = directSourceChoice(material).price || 0;
      delete material.q;
    });
    invalidatePlans();
    invalidateGuideIndexes();
  };
  syncPurchaseCosts();
  const recipeByItemId = itemId => recipeByItemIdIndex.get(Number(itemId));
  const componentList = entries => entries.map(([itemId, qty = 1]) => {
    const found = recipeByItemId(itemId);
    return { item: found || { id: 'item-' + itemId, itemId: Number(itemId), n: materialName(itemId) }, qty: Number(qty) || 1, itemId: Number(itemId) };
  });
  const row = (id, group, label, entries, priceKey, indent = false, pricePart = 'total', job = null) => ({
    id, group, label, components: componentList(entries), priceKey, indent, pricePart, job
  });
  const combatBlueprints = [
    ['防护职业', ['职业 38','职业 44','职业 98','职业 149'], [49271,49272,49273,49274,49275], [[49306,1],[49311,1],[49316,1],[49321,2]], { '职业 38':[49249,49270], '职业 44':[49251], '职业 98':[49259], '职业 149':[49264] }],
    ['治疗职业', ['职业 53','职业 69','职业 99','职业 181'], [49296,49297,49298,49299,49300], [[49309,1],[49314,1],[49319,1],[49324,2]], { '职业 53':[49254], '职业 69':[49256], '职业 99':[49261], '职业 181':[49267] }],
    ['制敌 DPS', ['职业 47','职业 180'], [49276,49277,49278,49279,49280], [[49307,1],[49312,1],[49317,1],[49322,2]], { '职业 47':[49252], '职业 180':[49266] }],
    ['强袭 DPS', ['职业 41','职业 111'], [49281,49282,49283,49284,49285], [[49307,1],[49312,1],[49317,1],[49322,2]], { '职业 41':[49250], '职业 111':[49262] }],
    ['游击 DPS', ['职业 93','职业 196'], [49291,49292,49293,49294,49295], [[49308,1],[49313,1],[49318,1],[49323,2]], { '职业 93':[49258], '职业 196':[49268] }],
    ['远敏 DPS', ['职业 50','职业 96','职业 150'], [49286,49287,49288,49289,49290], [[49308,1],[49313,1],[49318,1],[49323,2]], { '职业 50':[49253], '职业 96':[49260], '职业 150':[49265] }],
    ['法系 DPS', ['职业 55','职业 29','职业 112','职业 197'], [49301,49302,49303,49304,49305], [[49310,1],[49315,1],[49320,1],[49325,2]], { '职业 55':[49255], '职业 29':[49257], '职业 112':[49263], '职业 197':[49269] }]
  ];
  const gatheringBlueprints = [
    ['大地使者', ['职业 17','职业 18','职业 19'], [47189,47190,47191,47192,47193], [[47198,1],[47199,1],[47200,1],[47201,2]], { '职业 17':[47171,47182], '职业 18':[47172,47183], '职业 19':[47173] }],
    ['能工巧匠', ['职业 9','职业 10','职业 11','职业 12','职业 13','职业 14','职业 15','职业 16'], [47184,47185,47186,47187,47188], [[47194,1],[47195,1],[47196,1],[47197,2]], { '职业 9':[47163,47174], '职业 10':[47164,47175], '职业 11':[47165,47176], '职业 12':[47166,47177], '职业 13':[47167,47178], '职业 14':[47168,47179], '职业 15':[47169,47180], '职业 16':[47170,47181] }]
  ];
  const pairs = ids => ids.map(itemId => [itemId, 1]);
  const tableRows = type => {
    const all = [];
    if (type === '770') {
      combatBlueprints.forEach(([group, jobs, armor, accessory, weapons]) => {
        all.push({ header: group });
        jobs.forEach(job => {
          const weapon = pairs(weapons[job]);
          const jobRow = row('770-'+job, group, jobNames[job], [...pairs(armor), ...accessory, ...weapon], group+'-整套', true, 'total', job);
          jobRow.tool = row('770-'+job+'-weapon', group, jobNames[job]+'武器', weapon, group+'-'+job+'-武器', true, 'weapon', job);
          all.push(jobRow);
        });
        all.push(row('770-'+group+'-gear', group, '防具首饰', [...pairs(armor), ...accessory], group+'-防具首饰', false, 'gear'));
        all.push(row('770-'+group+'-armor', group, '防具', pairs(armor), group+'-防具', true, 'armor'));
        all.push(row('770-'+group+'-accessory', group, '首饰', accessory, group+'-首饰', true, 'accessory'));
      });
    } else {
      gatheringBlueprints.forEach(([group, jobs, armor, accessory, tools]) => {
        all.push({ header: group });
        jobs.forEach(job => {
          const tool = pairs(tools[job]);
          const jobRow = row('750-'+job, group, jobNames[job], [...pairs(armor), ...accessory, ...tool], group+'-全套', true, 'total', job);
          jobRow.tool = row('750-'+job+'-tool', group, jobNames[job]+'主副手', tool, group+'-'+job+'-主副手', true, 'weapon', job);
          all.push(jobRow);
        });
        all.push(row('750-'+group+'-gear', group, '防具首饰', [...pairs(armor), ...accessory], group+'-防具首饰', false, 'gear'));
        all.push(row('750-'+group+'-armor', group, group+'防具', pairs(armor), group+'-防具', true, 'armor'));
        all.push(row('750-'+group+'-accessory', group, group+'首饰', accessory, group+'-首饰', true, 'accessory'));
      });
    }
    return all.filter(item => item.header || item.components.some(component => component.item));
  };
  const equipmentGradeCatalog = [
    { id: '770', category: 'combat', label: '770 HQ' },
    { id: '750', category: 'gathering', label: '750 HQ' }
  ];
  const equipmentCategoryFor = type => equipmentGradeCatalog.find(item => item.id === String(type))?.category || 'combat';
  const availableEquipmentGrades = category => equipmentGradeCatalog.filter(item => item.category === category && tableRows(item.id).some(row => !row.header));
  const selectedEquipmentGrade = category => {
    const options = availableEquipmentGrades(category);
    const preferred = state.equipmentSummaryTiers[category];
    return options.find(option => option.id === preferred) || options[0];
  };
  const setSelectedEquipmentGrade = (category, gradeId) => {
    const grade = availableEquipmentGrades(category).find(option => option.id === String(gradeId));
    if (!grade) return;
    state.equipmentSummaryTiers[category] = grade.id;
    if (category === 'combat') state.equipmentCombatTier = grade.id;
    else state.equipmentGatheringTier = grade.id;
    if (state.type && equipmentCategoryFor(state.type) === category) state.type = grade.id;
  };
  const graphRecipes = { ...(baseMaterials.g || {}), ...(submarineData.g || {}), ...(craftScrips.recipes || {}) };
  const recipeCandidatesFor = uid => graphRecipes[String(uid)]?.length
    ? graphRecipes[String(uid)]
    : (hqHelperRecipes[String(uid)] || []);
  const craftSimulatorRecipeId = id => {
    const match = /^(?:garland-)?([1-9]\d*)$/.exec(String(id));
    const number = match ? Number(match[1]) : null;
    return Number.isSafeInteger(number) ? number : null;
  };
  const craftSimulatorLink = id => {
    const recipeId = craftSimulatorRecipeId(id);
    return recipeId ? `<button type="button" class="btn secondary" data-craft-simulator="${recipeId}">模拟制作</button>` : '';
  };
  document.addEventListener('click', async event => {
    const trigger = event.target.closest('[data-craft-simulator]');
    if (!trigger) return;
    const recipeId = craftSimulatorRecipeId(trigger.dataset.craftSimulator);
    if (!startupDesktopBridge?.openCraftSimulator) {
      const route = recipeId ? `recipe?recipeId=${recipeId}` : 'recipe';
      window.open(`https://tnze.yyyy.games/#/${route}`, '_blank', 'noopener,noreferrer');
      return;
    }
    trigger.disabled = true;
    try {
      const result = await startupDesktopBridge.openCraftSimulator(recipeId);
      if (!result?.ok) alert(result?.message || '无法打开制作模拟器。');
    } catch {
      alert('无法打开制作模拟器。');
    } finally {
      trigger.disabled = false;
    }
  });
  const recipeSourceFor = uid => graphRecipes[String(uid)]?.length ? (craftScrips.recipes?.[String(uid)]?.length ? 'garland' : 'primary') : (hqHelperRecipes[String(uid)]?.length ? 'hqhelper' : 'missing');
  const hqHelperAudit = hqHelperFallback.audit || {};
  window.FF14_HQHELPER_AUDIT = {
    ...hqHelperAudit,
    meta: hqHelperFallback.meta || {},
    activeFallbackRecipeGroups: Object.keys(hqHelperRecipes).filter(uid => !graphRecipes[uid]).map(Number)
  };
  if (hqHelperFallback.meta?.commit) console.info(`HqHelper 7.55 回退数据已加载：${hqHelperFallback.meta.commit.slice(0, 12)}；主配方冲突 ${Number(hqHelperAudit.conflicts?.length || 0)} 组。`);
  const DEFAULT_TICKET_UNIT_COST = 80;
  const ticketUnitCost = () => Number(submarineTicketSettings.defaultUnitCost) > 0
    ? Number(submarineTicketSettings.defaultUnitCost)
    : DEFAULT_TICKET_UNIT_COST;
  const sourceKindForRoute = route => route.kind === '天穹票兑换' ? '天穹票兑换' : '薰衣草/风茄兑换';
  const sourceLabelForRoute = route => {
    if (route.carrierId === '15857') return '薰衣草兑换';
    if (route.carrierId === '15858') return '风茄兑换';
    return /白钢/.test(route.label || '') ? '白钢兑换' : /黄铜/.test(route.label || '') ? '黄铜兑换' : '天穹票兑换';
  };
  const recommendationClass = choice => {
    if (!choice) return 'recommend-pending';
    if (choice.key === 'npc') return 'recommend-npc';
    if (choice.key === 'craft') return 'recommend-craft';
    if (choice.key === 'pending') return 'recommend-pending';
    if (choice.label === '薰衣草兑换') return 'recommend-lavender';
    if (choice.label === '风茄兑换') return 'recommend-pepper';
    if (choice.label === '白钢兑换') return 'recommend-white-steel';
    if (choice.label === '黄铜兑换') return 'recommend-yellow-brass';
    return 'recommend-market';
  };
  const recommendationTag = (choice, text = null) => `<span class="recommend-tag ${recommendationClass(choice)}">${text || `${choice?.key === 'recorded-purchase' ? '采用' : '推荐'}：${choice?.label || '待补价'}`}</span>`;
  const isExchangeChoice = choice => Boolean(choice?.key && choice.key.startsWith('exchange-'));
  const staticSubmarineKind = material => {
    const uid = String(material?.uid || '');
    if (voucherCarrierIds.has(uid)) return '薰衣草/风茄兑换';
    // 此函数在启动期就会被 NPC 成本初始化调用，不能依赖后面才声明的分类辅助函数。
    const source = materialSources[uid] || {}, kinds = [source.verified?.submarine, ...(source.nativeSubmarineKinds || source.submarineKinds || [])].filter(Boolean);
    const priority = ['NPC 购买材料', '常规采集品', '军票兑换', '薰衣草/风茄兑换', '天穹票兑换', '限时采集品', '怪物掉落', '潜水艇携带材料'];
    const baseKind = source.verified?.equipment || source.equipmentKinds?.[0] || baseMaterials.k?.[uid] || '常规采集品';
    const fallback = baseKind === '神典石材料' ? '军票兑换' : baseKind === '灵砂' ? '限时采集品' : baseKind;
    return priority.find(kind => kinds.includes(kind)) || fallback;
  };
  // 非自制取得方式：市场、NPC 与兑换均为成本终点，不继续展开配方。
  const submarineNonCraftSourceOptions = (material, npcSpec = npcCandidate(material), includeNpc = true) => {
    if (!material) return [];
    const uid = String(material.uid), options = [], directPurchase = directPurchaseAverage(material), market = marketPurchaseCandidate(material, npcSpec), nativeKind = staticSubmarineKind(material);
    if (directPurchase > 0) options.push({ key: 'direct-purchase', kind: nativeKind, label: '市场采购', source: '采购平均价', price: directPurchase, formula: '全部历史直接采购合价 ÷ 数量' });
    options.push({ key: 'direct-market', kind: nativeKind, label: '市场采购', source: market.source, price: Number(market.price || 0), unavailable: Boolean(market.unavailable), retained: market.retained, formula: market.formula });
    const npc = npcSpec;
    if (includeNpc && Number(npc?.price || 0) > 0) options.push({ key: 'npc', kind: 'NPC 购买材料', label: 'NPC 购买', source: npc.source || 'NPC 商店', price: Number(npc.price), formula: 'NPC 售卖价' });
    exchangeRoutesFor(uid).forEach(route => {
      if (route.carrierId) {
        const carrier = data.m.find(item => String(item.uid) === String(route.carrierId));
        const carrierPurchase = carrier ? purchaseAverage(carrier) : 0, carrierMarket = marketPurchaseCandidate(carrier, npcCandidate(carrier)).price, carrierPrice = carrierPurchase || carrierMarket;
        options.push({ key: 'exchange-' + route.routeIndex, kind: sourceKindForRoute(route), label: sourceLabelForRoute(route), source: carrier?.n || route.label, price: carrierPrice > 0 ? carrierPrice / route.quantity : 0, unavailable: !(carrierPrice > 0), formula: carrierPrice > 0 ? `${carrierPurchase > 0 ? '凭证采购均价' : '凭证市场参考价 × 1.05（含税比较）'} ${money(carrierPrice)} ÷ ${route.quantity}` : '等待凭证市场价 / 采购价' });
      } else {
        const unitCost = ticketUnitCost(), ticketCost = Number(route.ticketCost || 40) * unitCost;
        options.push({ key: 'exchange-' + route.routeIndex, kind: sourceKindForRoute(route), label: sourceLabelForRoute(route), source: route.label, price: ticketCost / route.quantity, formula: `${Number(route.ticketCost || 40)} 张 × ${money(unitCost)} ÷ ${route.quantity}` });
      }
    });
    return waiveMarketStockGateWhenNotCompetitive(options);
  };
  const lowestSubmarineOption = (options, fallbackKind) => {
    const valid = options.filter(option => Number(option.price) > 0);
    valid.sort((left, right) => Number(left.price) - Number(right.price) || (left.kind === fallbackKind ? -1 : 1));
    return valid[0] || { key: 'pending', kind: fallbackKind, label: '待补价', source: '未获取有效价格', price: 0, unavailable: true };
  };
  // 启用潜艇时间成本时，推荐来源与出售都以材料价 + 按产出分摊的简易制作人工比价。
  // 不把最终部件的工房交纳时间塞进任何材料的单价。
  const submarineTimedCraftQuote = (uid, trail = new Set(), preferRecorded = false) => {
    uid = String(uid);
    const cacheable = !trail.size && !preferRecorded;
    if (cacheable && submarineTimedQuoteCache.has(uid)) return submarineTimedQuoteCache.get(uid);
    if (trail.has(uid)) return { price: 0, missing: [(data.m.find(row => String(row.uid) === uid)?.n || uid) + '（配方循环）'] };
    const recipe = (submarineData.g?.[uid] || recipeCandidatesFor(uid))[0];
    if (!recipe?.a?.length) return null;
    const next = new Set(trail);
    next.add(uid);
    const inputs = [], missing = [];
    let batchMaterial = 0, batchLabor = 0;
    for (let index = 0; index < recipe.a.length; index += 2) {
      const child = String(recipe.a[index]), amount = Number(recipe.a[index + 1] || 0);
      if (!child || !(amount > 0)) continue;
      const material = data.m.find(row => String(row.uid) === child) || { uid: child, n: child };
      const kind = staticSubmarineKind(material);
      const recorded = recordedPurchaseCostChoice(material, kind);
      const purchase = preferRecorded ? recorded : null;
      const direct = purchase || lowestSubmarineOption(
        waiveMarketStockGateWhenNotCompetitive(submarineNonCraftSourceOptions(material).concat(recorded || []))
          .filter(option => !option.unavailable), kind);
      const crafted = purchase ? null : submarineTimedCraftQuote(child, next, preferRecorded);
      const useCraft = crafted && crafted.price > 0 && (!direct.price || crafted.price < direct.price);
      const selected = useCraft ? crafted : direct;
      if (!(selected.price > 0)) missing.push(...(crafted?.missing?.length ? crafted.missing : [material.n]));
      const materialUnit = useCraft ? crafted.material : Number(direct.price || 0);
      batchMaterial += amount * materialUnit;
      batchLabor += amount * (useCraft ? crafted.labor : 0);
      inputs.push({
        uid: Number(child), amount, materialUnit,
        choice: useCraft ? { key: 'craft', label: '自制配方' } : direct
      });
    }
    const output = Math.max(1, Number(recipe.y) || 1);
    const ownSeconds = timeCostSettings.submarineIntermediate ? 3600 / 999 / output : 0;
    const material = batchMaterial / output, labor = batchLabor / output + ownSeconds * Number(timeCostSettings.hourlyRate || 0) / 3600;
    const quote = { price: missing.length ? 0 : material + labor, material, labor, ownSeconds, output, inputs, missing };
    if (cacheable) submarineTimedQuoteCache.set(uid, quote);
    return quote;
  };
  // 制作本体时，下级材料优先使用已购成本；未采购才比较市场、NPC、兑换与自制。
  // trail 仅用于递归防环；顶层结果单独缓存，避免来源比价与配方递归相互污染。
  const submarineCraftInputChoice = (uid, trail = new Set()) => {
    uid = String(uid);
    const material = data.m.find(item => String(item.uid) === uid) || { uid, n: materialName(uid) };
    const recorded = recordedPurchaseCostChoice(material, staticSubmarineKind(material));
    if (recorded && !(typeof timeCostSettings !== 'undefined' && timeCostSettings.enabled && timeCostSettings.submarineEnabled !== false)) return recorded;
    const options = submarineNonCraftSourceOptions(material);
    if (recorded) options.push(recorded);
    if (!trail.has(uid) && recipeCandidatesFor(uid).length) {
      const craft = selfCraftUnitCost(uid, trail);
      options.push({ key: 'craft', kind: staticSubmarineKind(material), label: '自制配方', source: '递归制作配方', price: Number(craft || 0), unavailable: !(Number(craft) > 0), formula: craft ? (typeof timeCostSettings !== 'undefined' && timeCostSettings.enabled && timeCostSettings.submarineEnabled !== false ? '材料价 + 简易制作人工（按产出分摊）' : '递归制作配方的当前单价') : '等待下级材料价格' });
    }
    return lowestSubmarineOption(waiveMarketStockGateWhenNotCompetitive(options), staticSubmarineKind(material));
  };
  const submarineCraftInputBreakdown = (uid, trail = new Set()) => {
    uid = String(uid);
    const node = recipeCandidatesFor(uid)[0];
    if (!node || trail.has(uid)) return [];
    const next = new Set(trail); next.add(uid), output = Math.max(1, Number(node.y) || 1);
    const rows = [];
    for (let index = 0; index < node.a.length; index += 2) {
      const child = Number(node.a[index]), batchQuantity = Number(node.a[index + 1] || 0), quantity = batchQuantity / output;
      if (!child || !batchQuantity) continue;
      const choice = submarineCraftInputChoice(child, next);
      const unit = Number(choice.price || 0);
      rows.push({ uid: child, quantity, batchQuantity, choice, unit, total: unit * quantity, batchTotal: unit * batchQuantity });
    }
    return rows;
  };
  const selfCraftUnitCost = (uid, trail = new Set(), includeTimeSurcharge = false) => {
    uid = String(uid);
    if (trail.has(uid)) return null;
    if (typeof timeCostSettings !== 'undefined' && timeCostSettings.enabled && timeCostSettings.submarineEnabled !== false) {
      const quote = submarineTimedCraftQuote(uid, trail);
      return quote?.price > 0 ? quote.price : null;
    }
    if (!trail.size && submarineCraftCostCache.has(uid)) return submarineCraftCostCache.get(uid);
    const node = recipeCandidatesFor(uid)[0];
    if (!node) return null;
    const rows = submarineCraftInputBreakdown(uid, trail);
    const inputs = rows.length && rows.every(row => row.unit > 0) ? rows.reduce((sum, row) => sum + row.total, 0) : null;
    const value = inputs == null ? null : (includeTimeSurcharge ? craftedUnitComparisonCost(inputs) : inputs);
    if (!trail.size) submarineCraftCostCache.set(uid, value);
    return value;
  };
  // 装备与潜水艇均使用同一来源比较口径；装备节点同样可在直购与自制间选取较低有效成本。
  const equipmentCraftUnitCost = (uid, trail = new Set(), includeTimeSurcharge = true) => {
    uid = String(uid);
    if (trail.has(uid)) return null;
    if (includeTimeSurcharge && typeof timeCostSettings !== 'undefined' && timeCostSettings.enabled && timeCostSettings.equipmentEnabled !== false) {
      const grade = [45974, 45975, 45976, 45977, 45978, 46250, 46251].includes(Number(uid)) ? '750' : '770';
      const quoted = equipmentSaleCostSnapshot({ id: `${grade}-material`, components: [] }, {}, { targetItem: { uid, quality: 'nq' }, includeTrace: true, allowMissing: true });
      const chosen = quoted.finished?.[0]?.result;
      const crafted = chosen?.craftAlternative || chosen;
      if (!crafted || crafted.missing?.length) return Number(hqSaleDirectChoice(uid, 'nq').price) || null;
      const craft = crafted.material + crafted.labor + crafted.food;
      const direct = hqSaleDirectChoice(uid, 'nq');
      return direct.price > 0 ? Math.min(direct.price, craft) : craft;
    }
    const node = recipeCandidatesFor(uid)[0];
    const material = data.m.find(item => String(item.uid) === uid) || { uid, n: materialName(uid) };
    const direct = directSourceChoice(material);
    if (!node) return Number(direct.price) > 0 ? Number(direct.price) : null;
    const next = new Set(trail); next.add(uid);
    let total = 0;
    for (let index = 0; index < node.a.length; index += 2) {
      const child = Number(node.a[index]), quantity = Number(node.a[index + 1]);
      if (!child || !quantity) continue;
      const price = equipmentCraftUnitCost(child, next, true);
      if (price == null) return null;
      total += price * quantity;
    }
    const inputUnitCost = total / Math.max(1, Number(node.y) || 1);
    const craft = includeTimeSurcharge ? craftedUnitComparisonCost(inputUnitCost) : inputUnitCost;
    return Number(direct.price) > 0 ? Math.min(Number(direct.price), craft) : craft;
  };
  // 所有可用取得方式都在此处展开。0、缺价和无法递归的路线仅保留说明，不参与最低价选择。
  const submarineSourceOptions = material => {
    if (!material) return [];
    const uid = String(material.uid), options = submarineNonCraftSourceOptions(material);
    if (recipeCandidatesFor(uid).length) {
      const craft = selfCraftUnitCost(uid);
      options.push({ key: 'craft', kind: staticSubmarineKind(material), label: '自制配方', source: '递归制作配方', price: Number(craft || 0), unavailable: !(Number(craft) > 0), formula: craft ? (typeof timeCostSettings !== 'undefined' && timeCostSettings.enabled && timeCostSettings.submarineEnabled !== false ? '材料价 + 简易制作人工（按产出分摊）' : '递归制作配方的当前单价') : '等待下级材料价格' });
    }
    return waiveMarketStockGateWhenNotCompetitive(options);
  };
  const submarineSourceChoice = material => {
    const uid = String(material?.uid || '');
    if (submarineSourceCache.has(uid)) return submarineSourceCache.get(uid);
    const options = submarineSourceOptions(material), fallbackKind = staticSubmarineKind(material), valid = options.filter(option => Number(option.price) > 0);
    valid.sort((left, right) => Number(left.price) - Number(right.price) || (left.kind === fallbackKind ? -1 : 1));
    const choice = valid[0] || { key: 'pending', kind: fallbackKind, label: '待补价', source: '未获取有效价格', price: 0, unavailable: true };
    const result = { ...choice, fallbackKind, options };
    submarineSourceCache.set(uid, result);
    return result;
  };
  const submarineCostSourceChoice = material => recordedPurchaseCostChoice(material, staticSubmarineKind(material)) || submarineSourceChoice(material);
  const submarinePartIds = () => new Set((submarineData.parts || []).map(part => String(part.id)));
  // 推荐材料只列出原材料及仍有外部取得方式的半成品；纯自制半成品会在制作配方中展开，
  // 不占用材料指导价列表。部件本身不属于推荐材料的半成品。
  const isSubmarineIntermediate = material => {
    const uid = String(material?.uid || '');
    return Boolean(uid && !submarinePartIds().has(uid) && recipeCandidatesFor(uid).length);
  };
  const hasSubmarineExchangeRoute = material => exchangeRoutesFor(material?.uid).length > 0;
  const showSubmarineGuideMaterial = material => {
    if (!isSubmarineIntermediate(material)) return true;
    const choice = submarineSourceChoice(material);
    return choice.key !== 'craft' || hasSubmarineExchangeRoute(material);
  };
  const submarineGuideKind = material => {
    const uid = String(material?.uid || ''), choice = submarineSourceChoice(material);
    // 两种兑换凭证始终置顶显示，方便记录其市场价或采购均价。
    if (voucherCarrierIds.has(uid)) return '薰衣草/风茄兑换';
    // 与理符材料指导价一致：分类表达可用的取得方式，而不是当前最低成本。
    // NPC 可购买的材料即使市场更便宜，也保留在 NPC 名录并显示市场采购推荐。
    if (Number(npcCandidate(material)?.price || 0) > 0) return 'NPC 购买材料';
    if (isExchangeChoice(choice)) return choice.kind;
    // 只有可制作半成品推荐市场采购时才独立集中；原材料回到其客观来源分类。
    if (isSubmarineIntermediate(material) && choice.label === '市场采购') return '市场采购半成品';
    return staticSubmarineKind(material);
  };
  const showSubmarineRecommendationTag = material => {
    const choice = submarineSourceChoice(material);
    // 无制作配方的原材料推荐市场采购时，价格列已足够表达取得方式，无需重复标签。
    // 但若原材料当前推荐兑换、NPC 等非市场来源，仍必须显示对应推荐标签。
    return Boolean(isSubmarineIntermediate(material) || choice.label !== '市场采购');
  };
  const recommendedNpcMaterial = material => Number(npcCandidate(material)?.price || 0) > 0;
  const hasComparableSubmarineSources = material => submarineSourceChoice(material).options.filter(option => Number(option.price) > 0).length >= 2;
  const selfCraftLeafIds = (uid, leaves = new Set(), trail = new Set()) => {
    uid = String(uid); if (trail.has(uid)) return leaves;
    const node = recipeCandidatesFor(uid)[0];
    if (!node) { leaves.add(uid); return leaves; }
    const next = new Set(trail); next.add(uid);
    for (let index = 0; index < node.a.length; index += 2) { const child = Number(node.a[index]); if (child > 0) selfCraftLeafIds(child, leaves, next); }
    return leaves;
  };
  const npcComparison = uid => {
    uid = String(uid);
    if (npcComparisonCache.has(uid)) return npcComparisonCache.get(uid);
    const candidate = npcCandidate(uid);
    if (!candidate) return null;
    const manual = Boolean(candidate.manual), hasCraftRoute = Boolean(recipeCandidatesFor(uid).length);
    // NPC 直购基础材料没有自制配方。递归成本计算仍可将其作为固定价叶子，
    // 但材料列表和详情不能把该固定价误称为“自制价格”。
    const self = hasCraftRoute ? selfCraftUnitCost(uid) : null;
    // 不可自制的基础材料无需等待市场价：NPC 直购就是其固定成本。
    const recommendation = manual || candidate.force || !hasCraftRoute || self == null || candidate.price <= self ? 'NPC' : '自制';
    const value = { ...candidate, uid, self, hasCraftRoute, recommendation, difference: self == null ? null : candidate.price - self };
    npcComparisonCache.set(uid, value);
    return value;
  };
  npcComparisonReady = true;
  invalidateNpcMaterials();
  ensureSubmarineMaterials();
  syncPurchaseCosts();
  const refreshNpcRecommendations = () => { invalidateNpcMaterials(); ensureSubmarineMaterials(); syncPurchaseCosts(); };
  // 配方展示必须只由资料决定，不能因为当前市场价较低就截断下级材料。
  // 成本树仍可调用 recipeNodeFor，根据最低有效来源将节点作为外购终点。
  const recipeDisplayNodeFor = (uid, parentJob = null) => {
    const candidates = recipeCandidatesFor(uid);
    return candidates.find(row => parentJob != null && Number(row.j) === Number(parentJob)) || candidates[0] || null;
  };
  const equipmentBaseLeafIds = () => {
    const leaves = new Set(), visited = new Set();
    const visit = (uid, root = false) => {
      uid = Number(uid);
      if (!uid || visited.has(uid)) return;
      visited.add(uid);
      const recipe = recipeDisplayNodeFor(uid);
      if (!recipe) { if (!root) leaves.add(uid); return; }
      for (let index = 0; index < recipe.a.length; index += 2) visit(recipe.a[index]);
    };
    ['770', '750'].forEach(grade => tableRows(grade).forEach(bundle => bundle.components?.forEach(component => visit(component.item?.itemId, true))));
    return leaves;
  };
  const normalizeEquipmentBasePurchaseQuality = () => {
    const leafIds = equipmentBaseLeafIds();
    const materialIds = new Set(data.m.filter(material => leafIds.has(Number(material.uid))).map(material => String(material.id)));
    let changed = false;
    purchases.forEach(row => {
      if (!materialIds.has(String(row.materialId)) || row.quality === 'nq') return;
      row.quality = 'nq'; changed = true;
    });
    return changed;
  };
  const recipeNodeFor = (uid, parentJob = null, scope = 'equipment', isFinishedProduct = false) => {
    const node = recipeDisplayNodeFor(uid, parentJob);
    const material = data.m.find(item => String(item.uid) === String(uid));
    if (scope === 'submarine' && !isFinishedProduct && recordedPurchaseCostChoice(material)) return null;
    const direct = scope === 'submarine' ? submarineCostSourceChoice(material || { uid: String(uid) }) : directSourceChoice(material || { uid: String(uid) });
    const recipeCost = node ? (scope === 'submarine'
      ? selfCraftUnitCost(uid, new Set(), false)
      : equipmentCraftUnitCost(uid, new Set(), !isFinishedProduct)) : null;
    // 已购的下级材料直接作为成本叶子；未采购时仍比较外购、兑换与递归制作。
    // 潜水艇的“自制（制作配方）”推荐不等于外购：必须继续展开合建与下级配方。
    // 只有市场、NPC、兑换等非制作渠道才可以将该物品视为成本叶子。
    const isSelfCraftChoice = scope === 'submarine' && direct.key === 'craft';
    if (!isSelfCraftChoice && direct.price > 0 && (!node || recipeCost == null || direct.price <= recipeCost)) return null;
    return node;
  };
  const materialName = uid => data.m.find(item => String(item.uid) === String(uid))?.n || levequestRecipes.items?.[String(uid)]?.n || hqHelperItems[String(uid)]?.n || craftScripItems[String(uid)]?.n || baseMaterials.n?.[String(uid)] || submarineData.n?.[String(uid)] || `未知材料 ${uid}`;
  const leveRouteMatches = (route, filters = {}) => {
    const job = String(filters.job || '');
    const start = Number(filters.start || 0), target = Number(filters.target || 0);
    return (!job || route.job === job) && (!start || Number(route.level) >= start) && (!target || Number(route.level) < target);
  };
  const leveGuideRoutes = () => {
    const selected = selectedLeveGuidePlan();
    const entries = new Set((selected?.entries || []).map(entry => String(entry.leveId)));
    return allLeveRoutes.filter(route => entries.has(leveCatalogKey(route)) && leveRouteMatches(route, {
      job: state.leveGuideJob, start: state.leveGuideStart, target: state.leveGuideTarget
    }));
  };
  // 理符根物品必须有已核验 ID；此处仅将资料包已有的物品元数据投影到内存，
  // 不用中文名称反向猜测，也不把它们写入用户采购或库存台账。
  const leveKnownMaterial = row => {
    const uid = String(row?.itemId || '');
    if (!/^\d+$/.test(uid)) return null;
    const known = data.m.find(material => String(material.uid) === uid);
    if (known) return known;
    const source = levequestRecipes.items?.[uid] || hqHelperItems[uid] || craftScripItems[uid] || {};
    const material = { id: `leve-${uid}`, uid, n: source.n || row.item || materialName(uid), c: 0, mp: 0, u: '', leveMaterial: true };
    data.m.push(material);
    return material;
  };
  const leveMaterial = uid => {
    uid = String(uid || '');
    if (!/^\d+$/.test(uid)) return null;
    const current = data.m.find(material => String(material.uid) === uid);
    if (current) return current;
    const source = levequestRecipes.items?.[uid] || hqHelperItems[uid] || craftScripItems[uid] || {};
    const material = { id: `leve-ingredient-${uid}`, uid, n: source.n || materialName(uid), c: 0, mp: 0, u: '', leveMaterial: true };
    data.m.push(material);
    return material;
  };
  const leveRecipeNode = uid => levequestRecipes.recipes?.[String(uid)]?.[0] || null;
  const leveJobLabels = { 8: '刻木匠', 9: '锻铁匠', 10: '铸甲匠', 11: '雕金匠', 12: '制革匠', 13: '裁衣匠', 14: '炼金术士', 15: '烹饪师' };
  const leveSourceRecord = uid => levequestMaterialSources.items?.[String(uid)] || {};
  const leveNonCraftSourceOptions = uid => {
    const material = leveMaterial(uid);
    if (!material) return [];
    const record = leveSourceRecord(uid);
    const npc = Number(record.npc?.price || 0) > 0 ? record.npc : npcCandidate(material);
    // 理符 Garland 商店资料独立于潜水艇来源表，不能反向改变潜水艇成本。
    const options = submarineNonCraftSourceOptions(material, npc, false);
    if (Number(npc?.price || 0) > 0) options.push({ key: 'npc', kind: 'NPC 购买材料', label: 'NPC 购买', source: npc.source || 'Garland NPC 商店', price: Number(npc.price), formula: 'Garland NPC 售卖价' });
    return waiveMarketStockGateWhenNotCompetitive(options);
  };
  const leveNonCraftSourceChoice = uid => {
    const material = leveMaterial(uid);
    if (!material) return { key: 'pending', kind: '理符材料', label: '待补价', source: '未找到材料资料', price: 0, unavailable: true };
    const choices = leveNonCraftSourceOptions(uid).filter(choice => Number(choice.price) > 0);
    return { ...lowestSubmarineOption(choices, '理符材料'), options: choices };
  };
  const leveDirectUnitCost = uid => Number(recordedPurchaseCostChoice(leveMaterial(uid))?.price || leveNonCraftSourceChoice(uid).price) || null;
  // 交付成品本身不计时间补差；理符下级半成品有已购成本时先采用它。
  const leveRecipeUnitCost = (uid, trail = new Set(), allowDirect = true, includeTimeSurcharge = true) => {
    uid = String(uid || '');
    if (trail.has(uid)) return null;
    const recorded = allowDirect ? recordedPurchaseCostChoice(leveMaterial(uid)) : null;
    if (recorded) return recorded.price;
    const recipe = leveRecipeNode(uid);
    const direct = leveDirectUnitCost(uid);
    if (!recipe) return direct;
    const next = new Set(trail); next.add(uid);
    let craft = 0;
    for (let index = 0; index < recipe.a.length; index += 2) {
      const child = String(recipe.a[index] || ''), quantity = Number(recipe.a[index + 1] || 0);
      const childCost = leveRecipeUnitCost(child, next, true);
      if (!(quantity > 0) || !(Number(childCost) > 0)) { craft = null; break; }
      craft += childCost * quantity / Math.max(1, Number(recipe.y) || 1);
    }
    const craftWithTime = Number(craft) > 0
      ? (includeTimeSurcharge ? craftedUnitComparisonCost(craft) : craft)
      : null;
    if (!(Number(craftWithTime) > 0)) return allowDirect ? direct : null;
    return allowDirect && Number(direct) > 0 ? Math.min(direct, craftWithTime) : craftWithTime;
  };
  const leveCraftInputChoice = (uid, trail = new Set()) => {
    uid = String(uid || '');
    const material = leveMaterial(uid);
    const choices = material ? leveNonCraftSourceOptions(uid) : submarineNonCraftSourceOptions({ uid, n: materialName(uid) });
    if (!trail.has(uid) && leveRecipeNode(uid)) {
      const craft = leveRecipeUnitCost(uid, trail, false);
      choices.push({ key: 'craft', kind: '理符材料', label: '自制配方', source: '递归制作配方', price: Number(craft || 0), unavailable: !(Number(craft) > 0), formula: craft ? '递归制作配方的当前单价' : '等待下级材料价格' });
    }
    waiveMarketStockGateWhenNotCompetitive(choices);
    return { ...lowestSubmarineOption(choices, '理符材料'), options: choices };
  };
  const leveCostSourceChoice = (uid, trail = new Set()) => recordedPurchaseCostChoice(leveMaterial(uid), '理符材料') || leveCraftInputChoice(uid, trail);
  // 仅缓存无递归轨迹的顶层选择。带 trail 的调用必须保留独立上下文以正确防环。
  const leveGuideChoice = uid => {
    uid = String(uid || '');
    if (leveGuideChoiceCache.has(uid)) return leveGuideChoiceCache.get(uid);
    const choice = leveCraftInputChoice(uid);
    leveGuideChoiceCache.set(uid, choice);
    return choice;
  };
  const leveCraftInputBreakdown = (uid, trail = new Set()) => {
    const recipe = leveRecipeNode(uid);
    if (!recipe) return [];
    uid = String(uid || '');
    if (trail.has(uid)) return [];
    const next = new Set(trail); next.add(uid);
    const output = Math.max(1, Number(recipe.y) || 1);
    return Array.from({ length: recipe.a.length / 2 }, (_, index) => {
      const child = String(recipe.a[index * 2]), batchQuantity = Number(recipe.a[index * 2 + 1] || 0);
      const choice = leveCostSourceChoice(child, next), unit = Number(choice.price || 0), material = leveMaterial(child);
      return { uid: Number(child), name: material?.n || materialName(child), quantity: batchQuantity / output, batchQuantity, choice, unit, total: unit * batchQuantity / output, batchTotal: unit * batchQuantity };
    }).filter(row => row.uid && row.batchQuantity > 0);
  };
  const leveRecipeInputBreakdown = uid => leveCraftInputBreakdown(uid);
  const leveRecipeCost = row => {
    const uid = String(row?.itemId || '');
    const recipe = /^\d+$/.test(uid) ? leveRecipeNode(uid) : null;
    if (!recipe) {
      const unit = leveDirectUnitCost(uid);
      return Number(unit) > 0 ? { unit, reason: '' } : { unit: null, reason: row?.itemId ? '等待材料价格' : '待核验物品 ID' };
    }
    const rows = leveRecipeInputBreakdown(uid);
    if (!rows.length || rows.some(entry => !(Number(entry.unit) > 0))) return { unit: null, reason: '等待下级材料价格' };
    return { unit: leveRecipeUnitCost(uid, new Set(), false, false), reason: '' };
  };
  const leveGuideKindPriority = ['NPC 购买材料', '军票兑换', '薰衣草/风茄兑换', '天穹票兑换', '市场采购半成品', '常规采集品', '限时采集品', '灵砂', '怪物掉落'];
  const leveSourceKinds = material => (leveSourceRecord(material?.uid).kinds || []).filter(Boolean);
  // 资料只注明“市场采购半成品”的配方物品，本身不是采集叶子。
  // 若当前选择自制，就让递归展开出的真实下级材料承担材料指导价展示。
  const isLeveSelfCraftIntermediate = material => {
    const uid = String(material?.uid || ''), kinds = leveSourceKinds(material);
    return Boolean(uid && leveRecipeNode(uid) && kinds.length && kinds.every(kind => kind === '市场采购半成品') && leveGuideChoice(uid).key === 'craft');
  };
  const leveGuideKind = material => {
    const uid = String(material?.uid || '');
    if (leveGuideKindCache.has(uid)) return leveGuideKindCache.get(uid);
    const record = leveSourceRecord(uid), choice = leveGuideChoice(uid);
    const npc = Number(record.npc?.price || 0) > 0 ? record.npc : npcCandidate(material);
    let kind;
    // 兑换凭证本身也必须出现在理符指导价中，供兑换路线读取其市场价或采购均价。
    if (voucherCarrierIds.has(uid)) kind = '薰衣草/风茄兑换';
    // 分类表达可用的取得方式，不随当前最低成本改变；例如 NPC 可购的黑铁锭
    // 在市场更便宜时仍列在 NPC 分类下，并以“推荐：市场采购”提示当前建议。
    else if (Number(npc?.price || 0) > 0) kind = 'NPC 购买材料';
    else if (isExchangeChoice(choice)) kind = choice.kind;
    else if (leveRecipeNode(uid) && ['direct-purchase', 'direct-market'].includes(choice.key)) kind = '市场采购半成品';
    else {
      const eligibleKinds = (record.kinds || []).filter(item => item !== '市场采购半成品');
      if (leveGuideKindPriority.some(item => eligibleKinds.includes(item))) kind = leveGuideKindPriority.find(item => eligibleKinds.includes(item));
      // 有配方却没有可显示的真实来源，不能误称为采集品；交给资料审计补齐来源。
      else kind = leveRecipeNode(uid) || record.status === '待核验' ? '待核验' : '常规采集品';
    }
    leveGuideKindCache.set(uid, kind);
    return kind;
  };
  const isLeveGuideExcluded = material => {
    const uid = String(material?.uid || ''), record = leveSourceRecord(uid);
    return isCrystal(material) || record.kinds?.includes('潜水艇携带材料') || sourceKinds(material, 'submarine').includes('潜水艇携带材料');
  };
  const leveGuideClassificationAudit = materials => {
    const list = materials || [];
    const hiddenSelfCraftIntermediates = list.filter(isLeveSelfCraftIntermediate).map(material => ({ uid: String(material.uid), name: material.n }));
    const marketPurchaseIntermediates = list.filter(material => leveRecipeNode(material.uid) && leveSourceKinds(material).includes('市场采购半成品') && !isLeveSelfCraftIntermediate(material)).map(material => ({ uid: String(material.uid), name: material.n }));
    const pendingSourceRecipes = list.filter(material => leveRecipeNode(material.uid) && leveGuideKind(material) === '待核验').map(material => ({ uid: String(material.uid), name: material.n }));
    return { hiddenSelfCraftIntermediates, marketPurchaseIntermediates, pendingSourceRecipes };
  };
  const leveRecipeMarketMaterials = routes => {
    const required = new Map(), visited = new Set();
    const visit = (uid, include) => {
      if (!/^\d+$/.test(String(uid || ''))) return;
      uid = String(uid);
      if (include && !required.has(uid)) required.set(uid, leveMaterial(uid));
      if (visited.has(uid)) return;
      visited.add(uid);
      const recipe = leveRecipeNode(uid);
      if (!recipe) return;
      for (let index = 0; index < recipe.a.length; index += 2) visit(recipe.a[index], true);
    };
    routes.forEach(route => visit(route.itemId, !leveRecipeNode(route.itemId)));
    if (required.size) voucherCarrierIds.forEach(uid => visit(uid, true));
    return [...required.values()].filter(Boolean);
  };
  const leveBaseMaterials = () => {
    const filterKey = [selectedLeveGuidePlan()?.id || '', state.leveGuideJob, state.leveGuideStart, state.leveGuideTarget].join('|');
    const cached = guideIndexCache.leve.get(filterKey);
    if (cached) {
      voucherCarrierIds.forEach(uid => {
        const material = leveMaterial(uid);
        if (material && !isLeveGuideExcluded(material)) cached.add(String(uid));
      });
      const candidates = data.m.filter(material => cached.has(String(material.uid)) && !isLeveGuideExcluded(material));
      window.FF14_LEVE_GUIDE_CLASSIFICATION_AUDIT = leveGuideClassificationAudit(candidates);
      return candidates.filter(material => !isLeveSelfCraftIntermediate(material)).sort((left, right) => Number(left.uid) - Number(right.uid));
    }
    const required = new Set(leveRecipeMarketMaterials(leveGuideRoutes())
      .filter(material => !isLeveGuideExcluded(material)).map(material => String(material.uid)));
    voucherCarrierIds.forEach(uid => {
      const material = leveMaterial(uid);
      if (material && !isLeveGuideExcluded(material)) required.add(String(uid));
    });
    guideIndexCache.leve.set(filterKey, required);
    const candidates = data.m.filter(material => required.has(String(material.uid)) && !isLeveGuideExcluded(material));
    window.FF14_LEVE_GUIDE_CLASSIFICATION_AUDIT = leveGuideClassificationAudit(candidates);
    return candidates.filter(material => !isLeveSelfCraftIntermediate(material)).sort((left, right) => Number(left.uid) - Number(right.uid));
  };
  const nodeKey = (uid, node) => node ? `${uid}@${node.id || node.j}` : `leaf@${uid}`;
  // 装备始终按照完整配方自制到底：市场、采购和 NPC 价格只用于最终原料，
  // 不能将任何可制作半成品作为成本终点。
  function calculateEquipmentProductionPlan(bundle) {
    const nodes = new Map(), leaves = new Map(), roots = [];
    const addLeaf = (uid, quantity) => leaves.set(String(uid), (leaves.get(String(uid)) || 0) + Number(quantity || 0));
    const addNeed = (uid, quantity, parentJob = null) => {
      const node = recipeDisplayNodeFor(uid, parentJob);
      if (!node) { addLeaf(uid, quantity); return `leaf@${uid}`; }
      const key = nodeKey(uid, node);
      const entry = nodes.get(key) || { key, uid: Number(uid), node, needed: 0, batches: 0, processed: 0, inputs: [] };
      entry.needed += Number(quantity || 0);
      nodes.set(key, entry);
      return key;
    };
    bundle.components.filter(component => component.item).forEach(component => {
      const uid = component.item.itemId;
      const key = addNeed(uid, component.qty, baseMaterials.j?.[String(uid)] ?? null);
      roots.push({ key, uid: Number(uid), quantity: Number(component.qty), name: component.item.n });
    });
    const rootKeys = new Set(roots.map(root => root.key));
    let changed = true;
    while (changed) {
      changed = false;
      for (const entry of [...nodes.values()]) {
        const batches = Math.ceil(entry.needed / Math.max(1, Number(entry.node.y) || 1));
        const delta = batches - entry.processed;
        if (delta <= 0) continue;
        entry.processed = batches; entry.batches = batches; changed = true;
        for (let index = 0; index < entry.node.a.length; index += 2) {
          const uid = Number(entry.node.a[index]), quantity = Number(entry.node.a[index + 1] || 0) * delta;
          if (!uid || !quantity) continue;
          const key = addNeed(uid, quantity, entry.node.j);
          const input = entry.inputs.find(value => value.key === key);
          if (input) input.quantity += quantity;
          else entry.inputs.push({ key, uid, quantity });
        }
      }
    }
    const leafCost = uid => materialUnitPrice(data.m.find(item => String(item.uid) === String(uid)) || { uid: String(uid) });
    const allocation = (key, quantity, target, trail = new Set()) => {
      if (!quantity || trail.has(key)) return;
      const entry = nodes.get(key);
      if (!entry) {
        const uid = Number(String(key).replace('leaf@', ''));
        target.cost += leafCost(uid) * quantity;
        return;
      }
      const share = quantity / Math.max(1, Number(entry.needed || 0));
      const next = new Set(trail); next.add(key);
      entry.inputs.forEach(input => allocation(input.key, input.quantity * share, target, next));
    };
    const allocationCost = (key, quantity) => {
      const target = { cost: 0 };
      allocation(key, quantity, target);
      return target.cost;
    };
    const makeRows = (requests, nameFor) => {
      const rows = new Map();
      requests.forEach(request => {
        const key = String(request.uid), row = rows.get(key) || { uid: Number(request.uid), name: nameFor(request), quantity: 0, cost: 0 };
        row.quantity += Number(request.quantity || 0);
        row.cost += allocationCost(request.key, request.quantity);
        rows.set(key, row);
      });
      return [...rows.values()].sort((left, right) => left.uid - right.uid);
    };
    const finished = makeRows(roots, request => request.name);
    const directRequests = [];
    roots.forEach(root => {
      const entry = nodes.get(root.key);
      if (!entry) return;
      const share = root.quantity / Math.max(1, Number(entry.needed || 0));
      entry.inputs.forEach(input => directRequests.push({ ...input, quantity: input.quantity * share, name: materialName(input.uid) }));
    });
    const direct = makeRows(directRequests, request => request.name);
    const basic = [...leaves.entries()].map(([uid, quantity]) => ({ uid: Number(uid), name: materialName(uid), quantity, cost: leafCost(uid) * quantity })).sort((left, right) => left.uid - right.uid);
    const basicTotal = basic.reduce((sum, row) => sum + row.cost, 0);
    const craftedOutputs = [...nodes.entries()].filter(([key]) => !rootKeys.has(key)).reduce((sum, [, entry]) => sum + Number(entry.batches || 0) * Math.max(1, Number(entry.node.y) || 1), 0);
    // 装备制作成本只计算完整递归后的基础原料，不计制作时间补差。
    const timeCost = 0;
    const total = finished.reduce((sum, row) => sum + row.cost, 0);
    const missing = basic.filter(row => row.quantity > 0 && !(leafCost(row.uid) > 0)).map(row => row.name);
    return {
      roots, nodes, finished, direct, basic,
      basicTotal, total, timeCost, craftedOutputs,
      allocationCost, missing
    };
  }
  // 统一生产计划：同一半成品先合并需求，再按产出向上取整；每个视图都从该计划取数。
  function calculateProductionPlan(bundle) {
    const nodes = new Map(), leaves = new Map(), roots = [];
    const scope = bundle.partId ? 'submarine' : 'equipment';
    if (scope === 'equipment') return calculateEquipmentProductionPlan(bundle);
    const addLeaf = (uid, quantity) => leaves.set(String(uid), (leaves.get(String(uid)) || 0) + quantity);
    const addNeed = (uid, quantity, parentJob = null, isFinishedProduct = false) => {
      const node = recipeNodeFor(uid, parentJob, scope, isFinishedProduct);
      if (!node) { addLeaf(uid, quantity); return `leaf@${uid}`; }
      const key = nodeKey(uid, node);
      const entry = nodes.get(key) || { key, uid: Number(uid), node, needed: 0, batches: 0, processed: 0, inputs: [] };
      entry.needed += quantity;
      nodes.set(key, entry);
      return key;
    };
    bundle.components.filter(component => component.item).forEach(component => {
      const itemId = component.item.itemId;
      const key = addNeed(itemId, component.qty, baseMaterials.j?.[String(itemId)] ?? null, true);
      roots.push({ key, uid: Number(itemId), quantity: component.qty, name: component.item.n });
    });
    const rootKeys = new Set(roots.map(root => root.key));
    // 新增需求只补充因新批次产生的子素材，直到所有批次数稳定。
    let changed = true;
    while (changed) {
      changed = false;
      for (const entry of [...nodes.values()]) {
        const batches = Math.ceil(entry.needed / Math.max(1, Number(entry.node.y) || 1));
        const delta = batches - entry.processed;
        if (delta <= 0) continue;
        entry.processed = batches; entry.batches = batches; changed = true;
        for (let index = 0; index < entry.node.a.length; index += 2) {
          const uid = Number(entry.node.a[index]), quantity = Number(entry.node.a[index + 1] || 0) * delta;
          if (!uid || !quantity) continue;
          const childKey = addNeed(uid, quantity, entry.node.j);
          const input = entry.inputs.find(value => value.key === childKey);
          if (input) input.quantity += quantity;
          else entry.inputs.push({ key: childKey, uid, quantity });
        }
      }
    }
    const leafCost = uid => {
      const material = data.m.find(item => String(item.uid) === String(uid));
      return scope === 'submarine' ? submarineCostSourceChoice(material).price : materialUnitPrice(material);
    };
    const addAllocation = (target, key, quantity, trail = new Set()) => {
      if (trail.has(key) || !quantity) return;
      const entry = nodes.get(key);
      if (!entry) {
        const uid = Number(String(key).replace('leaf@', ''));
        target.cost += leafCost(uid) * quantity;
        return;
      }
      const share = quantity / Math.max(entry.needed, 1);
      const next = new Set(trail); next.add(key);
      entry.inputs.forEach(input => addAllocation(target, input.key, input.quantity * share, next));
    };
    const makeRows = (requests, nameFor) => {
      const map = new Map();
      requests.forEach((request, index) => {
        const allocation = { cost: 0 };
        addAllocation(allocation, request.key, request.quantity);
        const key = String(request.uid);
        const row = map.get(key) || { uid: Number(request.uid), name: nameFor(request), quantity: 0, cost: 0 };
        row.quantity += request.quantity; row.cost += allocation.cost; map.set(key, row);
      });
      return [...map.values()].sort((left, right) => left.uid - right.uid);
    };
    const finished = makeRows(roots, request => request.name);
    const directRequests = [];
    roots.forEach(root => {
      const entry = nodes.get(root.key);
      if (!entry) return;
      const share = root.quantity / Math.max(entry.needed, 1);
      entry.inputs.forEach(input => directRequests.push({ ...input, quantity: input.quantity * share, name: materialName(input.uid) }));
    });
    const direct = makeRows(directRequests, request => request.name);
    const basic = [...leaves.entries()].map(([uid, quantity]) => ({ uid: Number(uid), name: materialName(uid), quantity, cost: leafCost(uid) * quantity })).sort((left, right) => left.uid - right.uid);
    const craftedOutputs = [...nodes.entries()].filter(([key]) => !rootKeys.has(key)).reduce((sum, [, entry]) => sum + Number(entry.batches || 0) * Math.max(1, Number(entry.node.y) || 1), 0);
    const timeCost = 0;
    // 潜水艇与装备均按递归后的基础材料成本计算，不再计制作时间补差。
    const basicTotal = basic.reduce((sum, row) => sum + row.cost, 0);
    const total = finished.reduce((sum, row) => sum + row.cost, 0);
    const allocationCost = (key, quantity) => { const target = { cost: 0 }; addAllocation(target, key, quantity); return target.cost; };
    return { roots, nodes, finished, direct, basic, basicTotal, total, timeCost, craftedOutputs, allocationCost, missing: basic.filter(row => !leafCost(row.uid)).map(row => row.name) };
  }
  const productionPlan = bundle => {
    const key = bundle.id || JSON.stringify(bundle.components?.map(component => [component.itemId || component.item?.itemId, component.qty]));
    if (!planCache.has(key)) planCache.set(key, calculateProductionPlan(bundle));
    return planCache.get(key);
  };
  const saleTimeFoodIds = { steak: 44091, medicine: 44169, tea: 36060 };
  // 与攻略逐段对应；秒数和展示的宏共用同一条记录，避免说明与计价脱节。
  const equipmentMacros = {
    '770:1:98:hq': { seconds: 32, scripts: [`/ac 闲静 <wait.3>
/ac 崇敬 <wait.2>
/ac 掌握 <wait.2>
/ac 长期俭约 <wait.2>
/ac 坯料制作 <wait.3>
/ac 坯料加工 <wait.3>
/ac 改革 <wait.2>
/ac 坯料加工 <wait.3>
/ac 坯料加工 <wait.3>
/ac 坯料加工 <wait.3>
/ac 比尔格的祝福 <wait.3>
/ac 坯料制作 <wait.3>
/e 宏#1 已完成！ <se.1>`] },
    '770:2:98:hq': { seconds: 32, scripts: [`/ac 闲静 <wait.3>
/ac 精密制作 <wait.3>
/ac 掌握 <wait.2>
/ac 长期俭约 <wait.2>
/ac 坯料加工 <wait.3>
/ac 坯料制作 <wait.3>
/ac 改革 <wait.2>
/ac 坯料加工 <wait.3>
/ac 坯料加工 <wait.3>
/ac 阔步 <wait.2>
/ac 比尔格的祝福 <wait.3>
/ac 坯料制作 <wait.3>
/e 宏#1 已完成！ <se.1>`] },
    '770:1:semi:hq': { seconds: 59, scripts: [`/ac "闲静" <wait.3>
/ac "掌握" <wait.2>
/ac "崇敬" <wait.2>
/ac "俭约" <wait.2>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料加工" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "阔步" <wait.2>
/ac "掌握" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "精密制作" <wait.3>
/e 宏#1 已完成！ <se.1>`, `/ac "阔步" <wait.2>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "工匠的神技" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "制作" <wait.3>
/e 宏#2 已完成！ <se.1>`] },
    '770:2:semi:hq': { seconds: 55, scripts: [`/ac "坚信" <wait.3>
/ac "掌握" <wait.2>
/ac "崇敬" <wait.2>
/ac "长期俭约" <wait.2>
/ac "坯料制作" <wait.3>
/ac "坯料加工" <wait.3>
/ac "坯料制作" <wait.3>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "坯料加工" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "精修" <wait.3>
/e 宏#1 已完成！ <se.1>`, `/ac "阔步" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "制作" <wait.3>
/e 宏#2 已完成！ <se.1>`] },
    '770:1:semi:nq': { seconds: 16, scripts: [`/ac 坚信 <wait.3>
/ac 崇敬 <wait.2>
/ac 长期俭约 <wait.2>
/ac 坯料制作 <wait.3>
/ac 坯料制作 <wait.3>
/ac 模范制作 <wait.3>
/e 宏#1 已完成！ <se.1>`] },
    '770:2:semi:nq': { seconds: 16, scripts: [`/ac 坚信 <wait.3>
/ac 崇敬 <wait.2>
/ac 长期俭约 <wait.2>
/ac 坯料制作 <wait.3>
/ac 坯料制作 <wait.3>
/ac 模范制作 <wait.3>
/e 宏#1 已完成！ <se.1>`] },
    '770:1:final:hq': { seconds: 77, scripts: [`/ac "闲静" <wait.3>
/ac "崇敬" <wait.2>
/ac "坯料制作" <wait.3>
/ac "改革" <wait.2>
/ac "精密制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "俭约加工" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "模范制作" <wait.3>
/ac "改革" <wait.2>
/ac "俭约加工" <wait.3>
/ac "加工" <wait.3>
/ac "中级加工" <wait.3>
/ac "上级加工" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "阔步" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "精密制作" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "崇敬" <wait.2>
/ac "模范制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>`] },
    '770:2:final:hq': { seconds: 83, scripts: [`/ac "坚信" <wait.3>
/ac "加工" <wait.3>
/ac "精炼加工" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "崇敬" <wait.2>
/ac "坯料制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "俭约制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "改革" <wait.2>
/ac "俭约加工" <wait.3>
/ac "加工" <wait.3>
/ac "中级加工" <wait.3>
/ac "上级加工" <wait.3>
/ac "改革" <wait.2>
/ac "加工" <wait.3>
/ac "中级加工" <wait.3>
/ac "上级加工" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "阔步" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "俭约加工" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "崇敬" <wait.2>
/ac "模范制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "模范制作" <wait.3>`] },
    '750:1:740:hq': { seconds: 52, scripts: [`/ac "坚信" <wait.3>
/ac "崇敬" <wait.2>
/ac "掌握" <wait.2>
/ac "长期俭约" <wait.2>
/ac "坯料制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "坯料加工" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "阔步" <wait.2>
/e 宏#1 已完成！ <se.1>`, `/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "工匠的神技" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "精密制作" <wait.3>
/e 宏#2 已完成！ <se.1>`] },
    '750:2:740:hq': { seconds: 49, scripts: [`/ac "坚信" <wait.3>
/ac "崇敬" <wait.2>
/ac "掌握" <wait.2>
/ac "长期俭约" <wait.2>
/ac "坯料制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "坯料加工" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "阔步" <wait.2>
/e 宏#1 已完成！ <se.1>`, `/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "精密制作" <wait.3>
/e 宏#2 已完成！ <se.1>`] },
    '750:1:750:hq': { seconds: 54, scripts: [`/ac "闲静" <wait.3>
/ac "掌握" <wait.2>
/ac "俭约" <wait.2>
/ac "精密制作" <wait.3>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "掌握" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/e 宏#1 已完成！ <se.1>`, `/ac "比尔格的祝福" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "崇敬" <wait.2>
/ac "坯料制作" <wait.3>
/ac "俭约制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "精密制作" <wait.3>
/e 宏#2 已完成！ <se.1>`] },
    '750:1:final:hq': { seconds: 70, scripts: [`/ac "闲静" <wait.3>
/ac "改革" <wait.2>
/ac "崇敬" <wait.2>
/ac "精密制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "精密制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "阔步" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "俭约加工" <wait.3>
/ac "加工" <wait.3>
/ac "中级加工" <wait.3>
/e 宏#1 已完成！ <se.1>`, `/ac "阔步" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "崇敬" <wait.2>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/e 宏#2 已完成！ <se.1>`] },
    '750:2:final:hq': { seconds: 80, scripts: [`/ac "闲静" <wait.3>
/ac "崇敬" <wait.2>
/ac "精密制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "俭约制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "改革" <wait.2>
/ac "俭约加工" <wait.3>
/ac "加工" <wait.3>
/ac "中级加工" <wait.3>
/ac "上级加工" <wait.3>
/ac "改革" <wait.2>
/ac "加工" <wait.3>
/e 宏#1 已完成！ <se.1>`, `/ac "中级加工" <wait.3>
/ac "上级加工" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "工匠的绝技" <wait.3>
/ac "阔步" <wait.2>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "精密制作" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "崇敬" <wait.2>
/ac "俭约制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "模范制作" <wait.3>`] }
  };
  equipmentMacros['750:2:750:hq'] = equipmentMacros['750:1:750:hq'];
  const equipmentMacroFor = (grade, scheme, uid, quality, final = false) => {
    const kind = final ? 'final' : grade === '770' && [44001, 44012, 44023, 44033, 44062].includes(Number(uid)) ? '98'
      : grade === '770' && [49213, 49214, 49215, 49216, 49217, 49218, 49219, 49220, 49221, 49222].includes(Number(uid)) ? 'semi'
      : grade === '750' && [45974, 45975, 45976, 45977, 45978].includes(Number(uid)) ? '740'
      : grade === '750' && [46250, 46251].includes(Number(uid)) ? '750' : 'simple';
    return equipmentMacros[`${grade}:${scheme}:${kind}:${quality}`] || { seconds: 3600 / 999, scripts: [], simple: true };
  };
  const equipmentTimeEnabled = () => Boolean(timeCostSettings.enabled && timeCostSettings.equipmentEnabled !== false);
  const submarineTimeEnabled = () => Boolean(timeCostSettings.enabled && timeCostSettings.submarineEnabled !== false);
  const timeCostGuideUrl = 'https://docs.qq.com/aio/DYXFnWWJadHF6bHdK?p=EbFnpeWB6Ja6MObAz5DqPw';
  // 770 售后宏的两套方案均为 36 秒；全垫只涉及配方中可制成 HQ 的裸麦粉。
  const craftScripMacros = { orange: { 44232: {
    seconds: 36,
    hqIngredients: [36077],
    scripts: [`/ac "闲静" <wait.3>
/ac "精密制作" <wait.3>
/ac "改革" <wait.2>
/ac "坯料加工" <wait.3>
/ac "坯料加工" <wait.3>
/ac "阔步" <wait.2>
/ac "比尔格的祝福" <wait.3>
/ac "巧夺天工" <wait.3>
/ac "崇敬" <wait.2>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>
/ac "坯料制作" <wait.3>`]
  } } };
  const equipmentSchemeFor = grade => Number(timeCostSettings.equipmentSchemes?.[String(grade)] || timeCostSettings.equipmentScheme) === 2 ? 2 : 1;
  const timeSettingsSnapshot = () => JSON.parse(JSON.stringify(timeCostSettings));
  const foodPriceCandidates = (uid, quality = 'hq') => {
    const material = data.m.find(item => Number(item.uid) === uid);
    const rows = material ? purchaseRows(material).filter(row => row.quality === quality) : [];
    const quantity = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const purchase = quantity ? rows.reduce((sum, row) => sum + Number(row.total || 0), 0) / quantity : 0;
    const market = marketComparisonCost(equipmentQualityMarketPrice(material, quality));
    const recipe = recipeDisplayNodeFor(uid) || levequestRecipes.recipes?.[String(uid)]?.[0]
      || (uid === 44091 ? { y: 3, a: [43976, 1, 43977, 1, 44106, 1, 4838, 1, 43985, 2, 27843, 1, 8, 8, 13, 8] } : null);
    let craft = 0;
    if (recipe?.a?.length) {
      const inputs = [];
      for (let index = 0; index < recipe.a.length; index += 2) {
        const ingredient = data.m.find(row => Number(row.uid) === Number(recipe.a[index]));
        inputs.push(directSourceChoice(ingredient || { uid: String(recipe.a[index]) }).price * Number(recipe.a[index + 1] || 0));
      }
      if (inputs.every(price => price > 0)) craft = inputs.reduce((sum, price) => sum + price, 0) / Math.max(1, Number(recipe.y) || 1);
    }
    return { purchase, market, craft };
  };
  const chosenFoodPrice = (uid, override, quality = 'hq') => {
    const prices = foodPriceCandidates(uid, quality);
    if (Number(override) > 0) return { price: Number(override), source: '本次覆盖', candidates: prices };
    const choices = Object.entries(prices).filter(([, price]) => price > 0).sort((left, right) => left[1] - right[1]);
    return { price: choices[0]?.[1] || 0, source: { purchase: `${quality.toUpperCase()} 采购均价`, market: `${quality.toUpperCase()} 市场参考价（含税）`, craft: '自制材料价（不含食药制作时间）' }[choices[0]?.[0]] || '待补价', candidates: prices };
  };
  const hqSaleDirectChoice = (uid, quality) => {
    const material = data.m.find(item => Number(item.uid) === Number(uid));
    if (quality !== 'hq') return directSourceChoice(material || { uid: String(uid) }, 'nq');
    const rows = material ? purchaseRows(material).filter(row => row.quality === 'hq') : [];
    const quantity = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const purchase = quantity ? rows.reduce((sum, row) => sum + Number(row.total || 0), 0) / quantity : 0;
    const market = marketComparisonCost(equipmentQualityMarketPrice(material, 'hq'));
    if (purchase > 0 && (!market || purchase <= market)) return { price: purchase, source: 'HQ 采购均价' };
    return { price: market, source: market ? 'HQ 市场参考价（含税）' : '—' };
  };
  const equipmentSaleDirectCandidates = (uid, quality, hasRecipe) => {
    const material = data.m.find(item => Number(item.uid) === Number(uid));
    const rows = material ? purchaseRows(material).filter(row => row.quality === quality) : [];
    const quantity = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const recordedPrice = quantity ? rows.reduce((sum, row) => sum + Number(row.total || 0), 0) / quantity : 0;
    const marketRaw = equipmentQualityMarketPrice(material, quality);
    const marketPrice = marketComparisonCost(marketRaw);
    const recorded = { price: recordedPrice, source: `${quality.toUpperCase()} 已记录采购均价`, sourceKind: 'recorded' };
    const market = { price: marketPrice, source: `${quality.toUpperCase()} 市场价（含税）`, sourceKind: 'market' };
    // 原料没有自制路线：水晶等仍优先采用既有采购成本；只有可制作半成品才使用严格的品质记录优先规则。
    const leaf = hasRecipe ? null : quality === 'hq'
      ? (recordedPrice > 0 ? recorded : market)
      : directSourceChoice(material || { uid: String(uid) }, 'nq');
    return { recorded, market, leaf };
  };
  const equipmentSaleCostSnapshot = (bundle, overrides = {}, options = {}) => {
    const timed = equipmentTimeEnabled();
    const grade = String(bundle.id).split('-')[0];
    if (grade !== '770' && grade !== '750') throw new Error('该品级尚未配置装备制作与来源比价。');
    const scheme = equipmentSchemeFor(grade);
    const steak = timed ? chosenFoodPrice(saleTimeFoodIds.steak, overrides.steakPrice) : null;
    const medicine = timed ? chosenFoodPrice(saleTimeFoodIds.medicine, overrides.medicinePrice) : null;
    const tea = timed && grade === '750' ? chosenFoodPrice(saleTimeFoodIds.tea, overrides.teaPrice, 'nq') : null;
    const semi770 = new Set([49213, 49214, 49215, 49216, 49217]);
    const gemsaps = new Set([49218, 49219, 49220, 49221, 49222]);
    const semi98 = new Set([44001, 44012, 44023, 44033, 44062]);
    const semi740 = new Set([45974, 45975, 45976, 45977, 45978]);
    const semi750 = new Set([46250, 46251]);
    const keyGear = new Set(combatBlueprints.flatMap(([, , armor, , weapons]) => [armor[1], armor[3], ...Object.values(weapons).flat()]));
    const gatheringRows = typeof gatheringBlueprints === 'undefined' ? [] : gatheringBlueprints;
    const gatheringBodyPants = new Set(gatheringRows.flatMap(([, , armor]) => [armor[1], armor[3]]));
    const gatheringAccessories = new Set(gatheringRows.flatMap(([, , , accessories]) => accessories.map(([uid]) => uid)));
    const foodChoices = { steak, medicine, tea };
    const foodForStep = (uid, quality, final) => {
      if (final) return ['steak', 'medicine'];
      if (grade === '770') return (semi770.has(uid) || gemsaps.has(uid)) && quality === 'hq' ? ['steak'] : [];
      if (quality !== 'hq') return [];
      if (semi750.has(uid) || (semi740.has(uid) && scheme === 1)) return ['tea'];
      return [];
    };
    const evaluatedNodes = new Map();
    const evaluate = (uid, quality = 'nq', final = false, trail = new Set()) => {
      uid = Number(uid);
      if (trail.has(uid)) return { material: 0, labor: 0, food: 0, seconds: 0, sources: [], missing: [materialName(uid) + '（配方循环）'] };
      const cacheKey = `${uid}:${quality}:${final}`;
      if (evaluatedNodes.has(cacheKey)) return evaluatedNodes.get(cacheKey);
      const node = recipeDisplayNodeFor(uid);
      const candidates = equipmentSaleDirectCandidates(uid, quality, Boolean(node));
      const direct = candidates.leaf;
      if (!node && !final) {
        const leaf = { material: direct.price || 0, labor: 0, food: 0, seconds: 0, source: direct.source, sourceKind: 'leaf', quality, sources: [{ itemId: uid, quality, source: direct.source, price: direct.price || 0 }], missing: direct.price > 0 ? [] : [materialName(uid) + (quality === 'hq' ? ' HQ' : '')] };
        evaluatedNodes.set(cacheKey, leaf);
        return leaf;
      }
      if (!node) return { material: 0, labor: 0, food: 0, seconds: 0, sources: [], missing: [materialName(uid) + '（配方）'] };
      const next = new Set(trail); next.add(uid);
      const inputs = [];
      const hqCount = grade === '770' && final && keyGear.has(uid) ? (scheme === 1 ? 2 : 1) : grade === '770' && final && scheme === 1 ? 1 : 0;
      const gatheringHqCount = grade === '750' && final
        ? (gatheringBodyPants.has(uid) ? (scheme === 1 ? 6 : 4) : gatheringAccessories.has(uid) ? (scheme === 1 ? 3 : 2) : (scheme === 1 ? 4 : 3)) : 0;
      const gatheringCandidates = [];
      if (gatheringHqCount) {
        for (let index = 0; index < node.a.length; index += 2) {
          const child = Number(node.a[index]), amount = Number(node.a[index + 1] || 0);
          if (!semi740.has(child) && !semi750.has(child)) continue;
          const nq = evaluate(child, 'nq', false, next), hq = evaluate(child, 'hq', false, next);
          const price = result => result.material + result.labor + result.food;
          for (let unit = 0; unit < amount; unit++) gatheringCandidates.push({ child, index, delta: price(hq) - price(nq), missing: hq.missing, nqMissing: nq.missing });
        }
        gatheringCandidates.sort((left, right) => left.delta - right.delta || left.index - right.index);
      }
      const validGathering = gatheringCandidates.filter(entry => !entry.missing.length);
      const selectedGathering = validGathering.filter(entry => entry.nqMissing.length || entry.delta < 0);
      validGathering.filter(entry => !selectedGathering.includes(entry)).slice(0, Math.max(0, gatheringHqCount - selectedGathering.length)).forEach(entry => selectedGathering.push(entry));
      const selectedByIndex = new Map();
      selectedGathering.forEach(entry => selectedByIndex.set(entry.index, (selectedByIndex.get(entry.index) || 0) + 1));
      let assigned = 0;
      for (let index = 0; index < node.a.length; index += 2) {
        const child = Number(node.a[index]), amount = Number(node.a[index + 1] || 0);
        let hqAmount = 0;
        if (final && grade === '770' && semi770.has(child)) { hqAmount = Math.min(amount, Math.max(0, hqCount - assigned)); assigned += hqAmount; }
        else if (final && grade === '770' && (semi98.has(child) || gemsaps.has(child))) hqAmount = amount;
        else if (final && grade === '750') hqAmount = selectedByIndex.get(index) || 0;
        if (hqAmount) inputs.push({ uid: child, quality: 'hq', result: evaluate(child, 'hq', false, next), amount: hqAmount });
        if (amount > hqAmount) inputs.push({ uid: child, quality: 'nq', result: evaluate(child, 'nq', false, next), amount: amount - hqAmount });
      }
      const output = Math.max(1, Number(node.y) || 1);
      const sum = field => inputs.reduce((total, input) => total + input.result[field] * input.amount, 0) / output;
      const macro = equipmentMacroFor(grade, scheme, uid, quality, final);
      const macroSeconds = macro.seconds;
      const unknownHqMacro = !final && quality === 'hq' && macro.simple;
      const chargeTime = timed && (final ? timeCostSettings.equipmentFinal : timeCostSettings.equipmentIntermediate);
      const ownSeconds = chargeTime ? macroSeconds / output : 0;
      const ownLabor = ownSeconds * Number(timeCostSettings.hourlyRate || 0) / 3600;
      const requiredFood = chargeTime ? foodForStep(uid, quality, final) : [];
      const ownFood = requiredFood.reduce((total, kind) => total + ownSeconds * Number(foodChoices[kind]?.price || 0) / (kind === 'medicine' ? 900 : 1800), 0);
      const foodMissing = requiredFood.filter(kind => !(foodChoices[kind]?.price > 0)).map(kind => ({ steak: 'HQ 犎牛牛排', medicine: 'HQ 魔匠药液', tea: 'NQ 高山茶' })[kind]);
      const crafted = { material: sum('material'), labor: sum('labor') + ownLabor, food: sum('food') + ownFood, seconds: sum('seconds') + ownSeconds, source: '自制', sourceKind: 'craft', quality,
        ownSeconds, ownLabor, ownFood, output, inputs: inputs.map(input => ({ uid: input.uid, quality: input.quality, amount: input.amount, source: input.result.source, unitCost: input.result.material + input.result.labor + input.result.food })),
        foodCharges: requiredFood.map(kind => ({ kind, unitPrice: Number(foodChoices[kind]?.price || 0), source: foodChoices[kind]?.source || '待补价', quantity: macroSeconds / (kind === 'medicine' ? 900 : 1800) })),
        sources: [...inputs.flatMap(input => input.result.sources || []), ...(final ? [] : [{ itemId: uid, quality, source: '自制', price: (sum('material') + ownLabor + ownFood) }])],
        missing: [...inputs.flatMap(input => input.result.missing || []), ...foodMissing, ...(chargeTime && unknownHqMacro ? [materialName(uid) + ' HQ 宏时长未核验'] : []), ...(selectedGathering.length < gatheringHqCount ? ['该装备配方的 HQ 半成品数量不足'] : [])],
        hqPadding: final && grade === '750' ? selectedGathering.map(entry => {
          const result = evaluate(entry.child, 'hq', false, next);
          return { child: entry.child, source: result.source, unitCost: result.material + result.labor + result.food };
        }) : [] };
      const purchased = candidates.recorded.price > 0 ? candidates.recorded : candidates.market;
      if (!final && purchased.price > 0 && (candidates.recorded.price > 0 || crafted.missing.length || purchased.price < crafted.material + crafted.labor + crafted.food)) {
        const bought = { material: purchased.price, labor: 0, food: 0, seconds: 0, source: purchased.source, sourceKind: purchased.sourceKind, quality, sources: [{ itemId: uid, quality, source: purchased.source, price: purchased.price }], missing: [], craftAlternative: crafted };
        evaluatedNodes.set(cacheKey, bought);
        return bought;
      }
      evaluatedNodes.set(cacheKey, crafted);
      return crafted;
    };
    const totals = options.targetItem
      ? [{ itemId: Number(options.targetItem.uid), amount: 1, result: evaluate(options.targetItem.uid, options.targetItem.quality || 'nq', false) }]
      : bundle.components.filter(component => component.item).map(component => ({ itemId: component.item.itemId, amount: Number(component.qty || 1), result: evaluate(component.item.itemId, 'hq', true) }));
    const missing = [...new Set(totals.flatMap(entry => entry.result.missing || []))];
    if (missing.length && !options.allowMissing) throw new Error('缺少当前材料价格或制作资料：' + missing.join('、'));
    const sum = field => totals.reduce((total, entry) => total + entry.result[field] * entry.amount, 0);
    const materialCost = sum('material'), laborCost = sum('labor'), foodCost = sum('food');
    const hqPadding = totals.flatMap(entry => (entry.result.hqPadding || []).map(padding => ({ itemId: padding.child, name: materialName(padding.child), quantity: entry.amount, finalItemId: entry.itemId, source: padding.source, unitCost: padding.unitCost })));
    const selectedRows = { finished: [], direct: [], basic: [] };
    const appendRow = (section, uid, quality, quantity, selected) => {
      const unitCost = selected.material + selected.labor + selected.food;
      const key = `${uid}:${quality}:${selected.sourceKind || 'leaf'}`;
      let row = selectedRows[section].find(entry => entry.key === key);
      if (!row) {
        row = { key, uid, name: materialName(uid), quality, source: selected.source, sourceKind: selected.sourceKind || 'leaf', craftable: Boolean(recipeDisplayNodeFor(uid)), quantity: 0, cost: 0, materialCost: 0, laborCost: 0, foodCost: 0, unitCost };
        selectedRows[section].push(row);
      }
      row.quantity += quantity;
      row.cost += quantity * unitCost;
      row.materialCost += quantity * selected.material;
      row.laborCost += quantity * selected.labor;
      row.foodCost += quantity * selected.food;
    };
    const collectSelected = (uid, quality, quantity, selected) => {
      if (selected.sourceKind !== 'craft' || !selected.inputs?.length) {
        appendRow('basic', uid, quality, quantity, selected);
        return;
      }
      selected.inputs.forEach(input => {
        const child = evaluatedNodes.get(`${input.uid}:${input.quality}:false`);
        if (child) collectSelected(input.uid, input.quality, quantity * input.amount / selected.output, child);
      });
    };
    totals.forEach(entry => {
      const final = !options.targetItem;
      if (final) appendRow('finished', entry.itemId, 'hq', entry.amount, entry.result);
      if (entry.result.sourceKind === 'craft') entry.result.inputs.forEach(input => {
        const child = evaluatedNodes.get(`${input.uid}:${input.quality}:false`);
        if (!child) return;
        const quantity = entry.amount * input.amount / entry.result.output;
        appendRow('direct', input.uid, input.quality, quantity, child);
        collectSelected(input.uid, input.quality, quantity, child);
      });
      else if (!final) collectSelected(entry.itemId, entry.result.quality || 'nq', entry.amount, entry.result);
    });
    // 旧装备清单的三栏都按物品 ID 升序显示；来源拆分后仍沿用这一顺序，同一物品的 HQ 排在 NQ 前。
    Object.values(selectedRows).forEach(rows => rows.sort((left, right) =>
      left.uid - right.uid || (left.quality === right.quality ? 0 : left.quality === 'hq' ? -1 : 1)));
    const result = { materialCost, laborCost, foodCost, total: materialCost + laborCost + foodCost, seconds: sum('seconds'), missing,
      foodSources: { steak, medicine, tea }, hqPadding, settingsSnapshot: timeSettingsSnapshot(),
      routes: selectedRows.direct.map(row => ({ itemId: row.uid, quality: row.quality, source: row.source, sourceKind: row.sourceKind, quantity: row.quantity, unitCost: row.unitCost })),
      sources: selectedRows.basic.map(row => ({ itemId: row.uid, quality: row.quality, source: row.source, price: row.unitCost, quantity: row.quantity })) };
    if (options.includeTrace) {
      result.trace = Object.fromEntries(evaluatedNodes);
      result.finished = totals.map(entry => ({ itemId: entry.itemId, amount: entry.amount, result: entry.result }));
      result.selectedRows = selectedRows;
      result.finishedLaborCost = totals.reduce((sum, entry) => sum + Number(entry.result.ownLabor || 0) * entry.amount, 0);
    }
    return result;
  };
  // 台账预估在启用时间成本后显示出售时会采用的口径；缺价时保留材料参考价，最终出售仍严格校验。
  const unitCost = tableRow => {
    if (/^(770|750)-/.test(String(tableRow?.id || ''))) {
      try { return equipmentSaleCostSnapshot(tableRow).total; } catch (_) { return null; }
    }
    return productionPlan(tableRow).total;
  };
  const baseIngredients = item => {
    const recipeMaterials = baseMaterials.b?.[String(item.itemId)];
    // 打包数据以紧凑的 [物品ID, 数量, ...] 形式保存，旧配方则仍使用名称/数量对。
    const pairs = recipeMaterials
      ? (Array.isArray(recipeMaterials[0])
        ? recipeMaterials
        : recipeMaterials.filter((_, index) => index % 2 === 0).map((uid, index) => [uid, recipeMaterials[index * 2 + 1]]))
      : (item.a || []).map(([name, qty]) => {
        const material = data.m.find(row => row.n === name);
        return [Number(material?.uid || 0), qty];
      });
    return pairs.map(([uid, qty]) => {
    const material = data.m.find(row => String(row.uid) === String(uid));
    return { material, qty };
    });
  };
  const directIngredients = item => {
    const directMaterials = baseMaterials.d?.[String(item.itemId)];
    const pairs = directMaterials
      ? directMaterials.filter((_, index) => index % 2 === 0).map((uid, index) => [uid, directMaterials[index * 2 + 1]])
      : (item.a || []).map(([name, qty]) => [data.m.find(row => row.n === name)?.uid, qty]);
    return pairs.map(([uid, qty]) => ({ material: data.m.find(row => String(row.uid) === String(uid)), uid, qty }));
  };
  // 装备可制作性只取决于是否存在完整配方，不能被当前更低的市场价影响。
  const hasCompleteBaseRecipe = item => Boolean(recipeDisplayNodeFor(item.itemId)) && !baseMaterialMeta.cycles?.includes(String(item.itemId));
  const estimateRecipe = item => baseIngredients(item).reduce((sum, { material, qty }) => {
    return sum + qty * (material?.c || material?.mp || 0);
  }, 0);
  const inventory = tableRow => tableRow.components.length ? Math.min(...tableRow.components.filter(component => component.item).map(component => Math.floor(stock(component.item.id).q / component.qty))) : 0;
  const totalMade = tableRow => tableRow.components.length ? Math.min(...tableRow.components.filter(component => component.item).map(component => Math.floor((stock(component.item.id).made || 0) / component.qty))) : 0;
  const totalSold = tableRow => tableRow.components.length ? Math.min(...tableRow.components.filter(component => component.item).map(component => Math.floor((stock(component.item.id).sold || 0) / component.qty))) : 0;
  const priceFor = tableRow => tableRow.pricePart === 'gear'
    ? (prices[tableRow.priceKey] ?? ((prices[tableRow.group+'-防具'] || 0) + (prices[tableRow.group+'-首饰'] || 0)))
    : (prices[tableRow.priceKey] || 0);
  const salePriceInputValue = bundle => {
    const price = bundle ? Number(priceFor(bundle)) : 0;
    return Number.isFinite(price) && price > 0 ? String(price) : '';
  };
  const ledgerRows = type => tableRows(type).flatMap(item => item.header ? [] : [item, ...(item.tool ? [item.tool] : [])]);
  const isCraftLog = entry => entry.autoKind === 'craft' || entry.autoKind === 'legacy-craft';
  const automaticLogs = (kind, bundle) => {
    const row = typeof bundle === 'object' ? bundle : ['770', '750'].flatMap(ledgerRows).find(item => item.id === bundle);
    const bundleId = row?.id || bundle;
    return data.l.filter(entry => kind === 'craft'
      ? isCraftLog(entry) && (entry.bundleId === bundleId || (row && entry.legacyMigration && entry.recipeCosts?.some(cost => row.components.some(component => component.item?.id === cost.id))))
      : entry.autoKind === kind && entry.bundleId === bundleId);
  };

  document.body.innerHTML = `
    <style>
      *{box-sizing:border-box}body{margin:0;background:#eef4f6;color:#203545;font:14px "Microsoft YaHei",sans-serif}.app{display:grid;grid-template-columns:230px minmax(0,1fr);min-height:100vh}aside{background:#143752;color:#fff;padding:28px 16px}.brand{padding:0 10px 30px;color:#e5c369;font-size:22px;font-weight:700}nav{display:grid;gap:4px}nav button{width:100%;padding:12px;border:0;border-radius:7px;background:transparent;color:#cbdce3;text-align:left;font:inherit;cursor:pointer}nav button.active{background:#ffffff1e;color:#fff}.nav-group{display:grid;gap:4px}.subnav{display:none;gap:4px;padding-left:12px}.subnav.open{display:grid}.subnav button{padding-left:22px;font-size:13px}.nav-caret{float:right;opacity:.75}main{max-width:1600px;width:100%;margin:auto;padding:34px}.view{display:none}.view.active{display:block}.header{display:flex;justify-content:space-between;gap:16px;align-items:flex-start}.sub,.meta{color:#71818c}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:22px 0}.card{background:#fff;border-radius:10px;padding:16px;box-shadow:0 5px 17px #16364b12}.metric b{display:block;color:#147889;font-size:21px;margin-top:5px}.metric.clickable{border:0;text-align:left;width:100%;font:inherit;cursor:pointer}.metric.clickable:hover{outline:2px solid #75b9c3}.btn{border:1px solid #187a8b;border-radius:7px;padding:8px 11px;background:#187a8b;color:#fff;font:inherit;cursor:pointer}.btn.secondary{background:#eff5f6;color:#176d79}.table-wrap{overflow:auto;background:#fff;border:1px solid #cbd6da;border-radius:10px;margin-top:20px}.ledger{border-collapse:collapse;min-width:950px;width:100%;font-family:"Microsoft YaHei",sans-serif}.ledger th{background:#f5f7f7;font-weight:700}.ledger th,.ledger td{border:1px solid #cbd6da;padding:8px;text-align:center;white-space:nowrap}.ledger td.label{text-align:left}.ledger tr.group-row td{background:#e8f1f3;color:#124c59;font-weight:700;text-align:left;padding:0}.group-toggle{display:flex;align-items:center;gap:8px;width:100%;padding:9px 12px;border:0;background:transparent;color:inherit;font:inherit;font-weight:700;text-align:left;cursor:pointer}.group-toggle b{margin-left:auto}.ledger tr.detail td.label{padding-left:28px;color:#23658a}.ledger td.price{color:#176d79;font-weight:700;cursor:pointer}.ledger td.profit{color:#0d7b65;font-weight:700}.ledger td.margin{color:#986b19}.bundle-link{display:inline-flex;align-items:center;gap:7px;border:0;background:transparent;padding:0;color:inherit;font:inherit;font-weight:700;cursor:pointer;text-align:left}.bundle-link:hover{color:#0b8191;text-decoration:underline}.job-badge{display:inline-grid;place-items:center;width:23px;height:23px;flex:0 0 23px;border-radius:50%;background:#dcecf0;font-size:12px;overflow:hidden}.job-badge img{display:block;width:100%;height:100%;object-fit:contain}.job-badge img+span{display:none}.spin-actions{display:inline-flex;border:1px solid #b7c9ce;border-radius:5px;overflow:hidden}.spin-actions button{width:25px;height:25px;border:0;background:#fff;color:#1b6d7d;cursor:pointer;font-size:16px;line-height:1}.spin-actions button+button{border-left:1px solid #b7c9ce}.spin-actions button:disabled{color:#b9c6ca;cursor:not-allowed}.tool-strip td{padding:7px 14px;background:#f7fbfc;text-align:left}.tool-chip{display:inline-flex;align-items:center;gap:10px;padding:7px 10px;border:1px solid #bed4d9;border-radius:8px;background:#fff;box-shadow:0 2px 6px #1231}.tool-chip .meta{font-size:12px}.tool-chip .spin-actions{margin-left:4px}.note{margin-top:12px;color:#71818c;font-size:12px}.empty{padding:24px;color:#71818c;text-align:center}.crystal-grid{display:grid;grid-template-columns:repeat(3,minmax(270px,1fr));gap:16px;margin-top:20px}.crystal-card{overflow:hidden;border:1px solid #d7e2e6;border-radius:12px;background:#fff;box-shadow:0 5px 17px #16364b12}.crystal-card h2{display:flex;align-items:center;gap:10px;margin:0;padding:13px 16px;background:linear-gradient(90deg,color-mix(in srgb,var(--element) 16%,white),#fff);font-size:16px;color:#244554}.crystal-image{position:relative;display:inline-grid;place-items:center;width:32px;height:32px;flex:0 0 32px}.crystal-game-icon,.crystal-icon{width:100%;height:100%;object-fit:contain;filter:drop-shadow(0 2px 2px #0003)}.crystal-table{width:100%;border-collapse:collapse}.crystal-table td{padding:11px 12px;border-top:1px solid #edf1f3;vertical-align:middle}.crystal-table td:nth-child(2),.crystal-table td:nth-child(3){text-align:right;font-variant-numeric:tabular-nums}.crystal-name{display:flex;align-items:center;gap:8px;font-weight:700}.crystal-tier{color:#71818c;font-size:12px}.crystal-price{color:#176d79;font-weight:700}.crystal-action{display:flex;justify-content:flex-end;padding:0 12px 12px}.status{margin-top:10px;color:#a0524d;font-size:12px}.material-category{margin-top:16px;background:#fff;border:1px solid #cbd6da;border-radius:10px;overflow:hidden}.material-category summary{display:flex;justify-content:space-between;padding:13px 16px;color:#244554;font-weight:700;cursor:pointer}.material-category summary span{font-size:12px;color:#71818c;font-weight:400}.material-category .table-wrap{margin:0;border:0;border-radius:0}dialog{border:0;border-radius:12px;min-width:330px;box-shadow:0 18px 60px #1238}.modal{padding:20px}.modal label{display:block;margin:10px 0}.modal input,.modal select{display:block;width:100%;margin-top:4px;padding:8px}#other-material-search{flex:1;min-width:180px;border:1px solid #b7c9ce;border-radius:7px;padding:8px;font:inherit}.modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}.price-form{min-width:390px}#bundle-detail-dialog{width:min(1540px,calc(100vw - 32px));max-width:none;max-height:94vh;padding:0;overflow:hidden}#bundle-detail-dialog::backdrop{background:#17374a88}.detail-modal{width:100%;max-height:94vh;overflow-y:auto;overflow-x:hidden;padding:26px}.detail-columns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:18px}.detail-column{min-width:0;border:1px solid #d6e1e4;border-radius:8px;overflow:hidden}.detail-column h3{margin:0;padding:11px 13px;background:#eff6f7;font-size:14px}.material-list{margin:0;padding:0;list-style:none}.material-list li{display:flex;justify-content:space-between;gap:12px;padding:8px 12px;border-top:1px solid #edf1f3;white-space:normal;overflow-wrap:anywhere}.detail-cost{margin-top:16px;padding:12px;background:#eaf5f2;color:#126653;font-weight:700;border-radius:7px}.sales-history{margin-top:20px;border-top:1px solid #d6e1e4;padding-top:18px}.history-head h3{margin:0 0 5px}.history-form{display:grid;grid-template-columns:1fr 100px 1fr auto;gap:10px;align-items:end;margin-top:12px}.history-form label{display:grid;gap:4px;color:#71818c;font-size:12px}.history-form input{min-width:0;padding:8px;border:1px solid #b7c9ce;border-radius:6px;font:inherit}.history-table .ledger{min-width:0}.history-table{margin-top:12px}.equipment-summaries{display:grid;grid-template-columns:repeat(2,minmax(320px,1fr));gap:18px;margin-top:22px}.profit-summary{background:#fff;border:1px solid #cbd6da;border-radius:10px;padding:16px}.profit-summary h2{font-size:16px;margin:0 0 12px;color:#244554}.profit-summary .ledger{min-width:0}.profit-summary .ledger td:last-child{color:#d34c45;font-weight:700}.op-actions{display:flex;justify-content:center;gap:5px}.op-btn{border:1px solid;border-radius:5px;padding:5px 7px;background:#fff;font:12px "Microsoft YaHei",sans-serif;cursor:pointer;white-space:nowrap}.op-btn.craft{border-color:#32966e;color:#18724f;background:#f2fbf6}.op-btn.sale{border-color:#267fa5;color:#126784;background:#eff9fd}.op-btn.undo{border-color:#c7d1d4;color:#61737b}.op-btn:disabled{opacity:.42;cursor:not-allowed}.section-toggle{margin-left:8px;border:1px solid #b8ccd2;border-radius:12px;background:#fff;color:#176d79;padding:2px 8px;font:12px "Microsoft YaHei",sans-serif;cursor:pointer}.tool-strip .tool-chip{width:100%;flex-wrap:wrap}.detail-column .ledger{min-width:0;font-size:13px}.detail-column .ledger th,.detail-column .ledger td{white-space:normal;padding:7px}.refreshing{opacity:.78;cursor:wait}.refreshing::before{content:"↻";display:inline-block;margin-right:5px;animation:spin .7s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(max-width:1050px){.crystal-grid{grid-template-columns:repeat(2,minmax(270px,1fr))}}@media(max-width:800px){.app{grid-template-columns:1fr}aside{padding:16px}.brand{padding-bottom:14px}nav{display:flex;flex-wrap:wrap}.nav-group{flex:1;min-width:160px}.subnav{padding-left:8px}.cards{grid-template-columns:1fr 1fr}main{padding:20px}.crystal-grid,.detail-columns,.equipment-summaries{grid-template-columns:1fr}.history-form{grid-template-columns:1fr 1fr}.history-form button{grid-column:1/-1}}@media(max-width:520px){.cards{grid-template-columns:1fr}}
      #purchase-manager-dialog{width:min(1040px,calc(100vw - 32px));max-width:none;max-height:88vh;padding:0;overflow:hidden}#purchase-manager-dialog .modal{max-height:88vh;overflow:auto}.purchase-stats{display:grid;grid-template-columns:repeat(3,minmax(150px,1fr));gap:12px;margin:18px 0}.purchase-stats .card{box-shadow:none;border:1px solid #d8e4e7}.exchange-category-panel{padding:0 16px 16px}.exchange-category-panel .table-wrap{margin-top:12px;border:1px solid #d9e3e6;border-radius:7px}.exchange-category-panel .ledger{min-width:640px}.other-layout{display:grid;grid-template-columns:minmax(260px,.38fr) minmax(420px,1fr);gap:16px;margin-top:20px}.other-search-card{margin:0!important;align-self:start}.other-added-card{margin:0!important;min-height:360px}.grade-selects{display:inline-flex;gap:10px;margin:16px 0 0 16px;vertical-align:top}.grade-selects label{display:inline-grid;gap:5px}.grade-selects select{padding:7px;border:1px solid #b7c9ce;border-radius:6px;background:#fff;font:inherit}.material-tag{display:inline-block;margin:2px;padding:2px 6px;border-radius:10px;background:#e5f2f4;color:#176d79;font-size:11px}.recommend-tag{display:inline-block;margin-right:5px;padding:2px 6px;border-radius:10px;font-size:11px;font-weight:700;border:1px solid transparent}.recommend-market{background:#e1f0fb;color:#17648b;border-color:#b6d9ee}.recommend-npc{background:#fff0df;color:#b8611b;border-color:#f1c58e}.recommend-lavender{background:#eee7fb;color:#6f4ba0;border-color:#d0bce9}.recommend-pepper{background:#edf5d8;color:#627c20;border-color:#cbdca2}.recommend-white-steel{background:#e7eff5;color:#486d88;border-color:#bdcedb}.recommend-yellow-brass{background:#f9efd8;color:#9a681b;border-color:#e3c77e}.recommend-craft{background:#e1f3f4;color:#16727a;border-color:#a9d8db}.recommend-pending{background:#edf0f1;color:#65747a;border-color:#d3dbde}.npc-tag{display:inline-block;margin-right:5px;padding:2px 6px;border-radius:10px;background:#fff0df;color:#b8611b;font-size:11px;font-weight:700}.npc-row td{background:#fff9f1;color:#874d1c}.detail-section td{background:#f1f6f7!important;color:#365767!important;font-weight:700;text-align:left}.detail-section.exchange-section td{background:#f0f4f7!important;color:#4d687c!important}.detail-columns.four{grid-template-columns:repeat(4,minmax(0,1fr))}.overview-chart{margin-top:22px;padding:18px}.overview-chart h2{margin:0;font-size:16px}.chart-legend{display:flex;gap:14px;margin:10px 0;color:#60737d;font-size:12px}.chart-key{display:inline-flex;align-items:center;gap:5px}.chart-key i{display:inline-block;width:10px;height:10px;border-radius:2px}.chart-key .revenue{background:#247ea0}.chart-key .profit{background:#35a274}.chart-svg{width:100%;height:auto;display:block;overflow:visible}.chart-axis{stroke:#c8d5d9;stroke-width:1}.chart-label{fill:#71818c;font-size:11px}@media(max-width:1150px){.detail-columns.four{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:800px){.other-layout{grid-template-columns:1fr}.other-added-card{min-height:0}.purchase-stats{grid-template-columns:1fr}.grade-selects{display:flex;margin-left:0;width:100%}.detail-columns.four{grid-template-columns:1fr}}
    </style>
    <link rel="stylesheet" href="app.css">
    <div class="app desktop-ledger${startupDesktopBridge?.isDesktop ? ' desktop-client' : ''}">
      <header class="app-topbar">
        <div class="app-brand"><img class="app-brand-icon" src="assets/gil.svg" alt="" aria-hidden="true">GilFate <span>FF14 成本账本</span></div>
        <nav class="app-primary-nav" aria-label="主导航">
          <button data-page="home">总览</button>
          <button id="equipment-toggle" aria-expanded="false">装备售卖 <span class="nav-caret">⌄</span></button>
          <button id="submarine-toggle" aria-expanded="false">潜水艇售卖 <span class="nav-caret">⌄</span></button>
          <button data-page="leve">理符售卖</button>
          <button data-page="trade">交易市场</button>
          <button data-page="account-items">账号道具数量</button>
          <button data-page="watch">价格监控<span class="watch-nav-count" hidden></span></button>
          <button id="guide-toggle" aria-expanded="false">材料指导价 <span class="nav-caret">⌄</span></button>
        </nav>
        <div class="app-save-state">本地数据已保存</div><button id="time-cost-toggle" class="app-utility-button" type="button">时间成本设置</button><button id="backup-toggle" class="app-utility-button" type="button">数据与更新</button>
      </header>
      <div class="app-contextbar" aria-label="当前页面导航">
        <div id="equipment-subnav" class="context-nav subnav equipment-type-nav"><button data-equipment-category="combat">战职装备</button><button data-equipment-category="gathering">生产采集装备</button></div>
        <div id="submarine-subnav" class="context-nav subnav"><button data-submarine-view="summary">销售利润</button><button data-submarine-view="ledger">潜水艇台账</button></div>
        <div id="leve-subnav" class="context-nav subnav equipment-type-nav"><button data-leve-view="ledger">售卖台账</button><button data-leve-view="recommend">推荐售卖</button></div>
        <div id="trade-subnav" class="context-nav subnav equipment-type-nav"><button data-trade-view="inventory">我的库存材料</button><button data-trade-view="recruitment">招募市场</button></div>
      </div>
      <main>
      <section id="home" class="view"><h1>营业总览</h1><div class="sub">按装备与潜水艇实际售卖记录汇总净利润和近 30 天趋势。</div><div id="metrics"></div><div id="overview-chart"></div></section>
      <section id="equipment" class="view"></section>
      <section id="submarine" class="view"></section>
      <section id="leve" class="view"></section>
      <section id="trade" class="view"></section>
      <section id="account-items" class="view"></section>
      <section id="watch" class="view"></section>
      <section id="guide" class="view"></section>
      </main>
    </div>
    <div id="trade-market-popover" class="trade-market-popover" role="tooltip" hidden></div>
    <dialog id="time-cost-dialog" aria-labelledby="time-cost-title" aria-describedby="time-cost-description"><form id="time-cost-form" class="modal price-form" novalidate>
      <header class="time-cost-dialog-header">
        <div class="time-cost-dialog-heading"><h2 id="time-cost-title">时间成本设置</h2><button type="button" class="btn secondary" data-craft-simulator="">制作模拟器</button></div>
        <p id="time-cost-description" class="sub">关闭时间成本仍会在出售时按当前材料价锁定成本；理符暂不计时间。</p>
      </header>
      <div class="time-cost-dialog-body">
      <div class="time-cost-general">
        <div class="time-cost-top-row"><label for="time-cost-enabled">启用时间成本</label><input id="time-cost-enabled" class="time-cost-switch" type="checkbox" role="switch"></div>
        <div class="time-cost-hourly-row"><label for="time-cost-hourly">时薪（G／小时）</label><input id="time-cost-hourly" type="number" min="0" step="any" aria-describedby="time-cost-hourly-hint"><small id="time-cost-hourly-hint">输入后锁定；双击数值可重新编辑</small></div>
      </div>
      <section class="time-cost-section"><div class="time-cost-section-heading"><button type="button" class="time-cost-expand" data-time-section="equipment" aria-controls="time-cost-equipment-panel" aria-expanded="true">装备制作 <span aria-hidden="true">⌄</span></button><input id="time-cost-equipment-enabled" class="time-cost-switch" type="checkbox" role="switch" aria-label="启用装备制作时间成本"></div><div id="time-cost-equipment-panel" class="time-cost-panel"><div id="time-cost-equipment-schemes" class="time-cost-schemes"></div><div class="time-cost-options"><div class="time-cost-option"><span>制作半成品时间</span><input id="time-cost-equipment-intermediate" type="checkbox" aria-label="计算装备半成品时间"></div><div class="time-cost-option"><span>制作装备成品时间</span><input id="time-cost-equipment-final" type="checkbox" aria-label="计算装备成品时间"></div></div><div id="time-food-prices" class="time-cost-foods"></div></div></section>
      <section class="time-cost-section"><div class="time-cost-section-heading"><button type="button" class="time-cost-expand" data-time-section="submarine" aria-controls="time-cost-submarine-panel" aria-expanded="false">潜水艇制作 <span aria-hidden="true">⌄</span></button><input id="time-cost-submarine-enabled" class="time-cost-switch" type="checkbox" role="switch" aria-label="启用潜水艇制作时间成本"></div><div id="time-cost-submarine-panel" class="time-cost-panel" hidden><div class="time-cost-options"><div class="time-cost-option"><span>制作半成品时间（简易制作 999 次／小时）</span><input id="time-cost-submarine-intermediate" type="checkbox" aria-label="计算潜水艇半成品时间"></div><div class="time-cost-option"><span>工房交纳时间</span><input id="time-cost-submarine-workshop" type="checkbox" aria-label="计算潜水艇工房交纳时间"></div></div><label class="time-cost-workshop-row">每个部件交纳秒数 <input id="time-cost-submarine-workshop-seconds" type="number" min="0" step="any"></label></div></section>
      <section class="time-cost-section"><div class="time-cost-section-heading"><button type="button" class="time-cost-expand" data-time-section="leve" aria-controls="time-cost-leve-panel" aria-expanded="false">理符制作 <span aria-hidden="true">⌄</span></button><input class="time-cost-switch" type="checkbox" role="switch" aria-label="理符制作时间成本待定" disabled></div><div id="time-cost-leve-panel" class="time-cost-panel" hidden><p class="sub">待定。理符交易仍在保存时锁定当前材料成本。</p></div></section>
      <section class="time-cost-section">
        <div class="time-cost-section-heading"><button type="button" class="time-cost-expand" data-time-section="craft-scrip" aria-controls="time-cost-craft-scrip-panel" aria-expanded="false">工票制作 <span aria-hidden="true">⌄</span></button><input id="time-cost-craft-scrip-enabled" class="time-cost-switch" type="checkbox" role="switch" aria-label="启用工票制作时间成本"></div>
        <div id="time-cost-craft-scrip-panel" class="time-cost-panel" hidden>
          <div class="time-cost-scrip-row">
            <div><strong>收藏用烤牛肉夹饼</strong><div class="meta">巧手橙票 · ${craftScripMacros.orange[44232].seconds} 秒／批</div></div>
            <div class="time-cost-scrip-actions"><button type="button" id="time-cost-scrip-macro-toggle" class="btn secondary" aria-controls="time-cost-scrip-macro" aria-expanded="false">查看宏</button><a class="btn secondary time-cost-guide" href="${timeCostGuideUrl}" target="_blank" rel="noopener noreferrer">查看攻略</a></div>
          </div>
          <p class="sub">夹饼攻略宏需 2 份 HQ 裸麦粉，无需食药。进入工票材料页后，原料价格齐全的候选会按当前战职方案逐项后台求宏，达到最高档后计费。后台模拟按 NQ 原料、无食药计算。</p>
          <pre id="time-cost-scrip-macro" hidden></pre>
        </div>
      </section>
      </div>
      <footer class="modal-actions time-cost-dialog-footer"><button type="button" class="btn secondary" data-close="time-cost-dialog">取消</button><button class="btn">保存设置</button></footer>
    </form></dialog>
    <dialog id="custom-sale"><form id="custom-sale-form" class="modal"><h2>自定义成交价销售</h2><label>套装 / 分项<select id="custom-row"></select></label><label>成交单价<input id="custom-price" type="number" min="0" step="any" required></label><button class="btn">保存销售</button></form></dialog>
    <dialog id="price-template-dialog"><form id="price-template-form" class="modal price-form"><h2 id="price-template-title">统一调整套装价格</h2><div class="sub">保存后会同步更新当前装备类型的所有职业组；之后仍可点击单行套装价进行单独覆盖。</div><label id="price-total-label">套装总价<input id="price-template-total" type="number" min="0" step="1"></label><label>防具价格<input id="price-template-armor" type="number" min="0" step="1"></label><label>首饰价格<input id="price-template-accessory" type="number" min="0" step="1"></label><label id="price-weapon-label">武器价格<input id="price-template-weapon" type="number" min="0" step="1"></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="price-template-dialog">取消</button><button class="btn">保存统一价格</button></div></form></dialog>
    <dialog id="single-price-dialog"><form id="single-price-form" class="modal"><h2 id="single-price-title">调整套装价格</h2><label>套装价<input id="single-price-value" type="number" min="0" step="1"></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="single-price-dialog">取消</button><button class="btn">保存</button></div></form></dialog>
    <dialog id="sales-history-dialog"><div class="modal price-form"><div class="header"><div><h2 id="sales-history-title">销售记录</h2><div class="sub">仅显示当前装备类型的逐笔装备成交。</div></div><button class="btn secondary" data-close="sales-history-dialog">关闭</button></div><div id="sales-history-content"></div></div></dialog>
    <dialog id="equipment-stock-settings"><form class="modal equipment-stock-form"><div class="header"><h2>游戏库存设置</h2><button type="button" class="btn secondary" data-close="equipment-stock-settings">关闭</button></div><div data-stock-settings-fields></div><p class="status" data-stock-settings-error role="alert" hidden></p><div class="modal-actions"><button class="btn" type="submit">保存设置</button></div></form></dialog>
    <dialog id="equipment-stock-details"><div class="modal"><div class="header"><h2 data-stock-detail-title>游戏库存</h2><button type="button" class="btn secondary" data-close="equipment-stock-details">关闭</button></div><div data-stock-detail-content></div></div></dialog>
    <dialog id="overview-sales-dialog"><div class="modal price-form"><div class="header"><div><h2 id="overview-sales-title">销售明细</h2><div class="sub">已完成装备销售的实际成交记录。</div></div><button class="btn secondary" data-close="overview-sales-dialog">关闭</button></div><div id="overview-sales-content"></div></div></dialog>
    <dialog id="auto-sale-dialog"><form id="auto-sale-form" class="modal"><h2>确认装备出售</h2><div id="auto-sale-summary" class="card" style="box-shadow:none;background:#f3f8f9"></div><label>实际成交单价<input id="auto-sale-price" type="number" min="0" step="any" required></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="auto-sale-dialog">取消</button><button class="btn">确认售卖</button></div></form></dialog>
    <dialog id="bundle-detail-dialog"><div class="detail-modal"><div class="header"><div><div id="bundle-detail-meta" class="meta"></div><h2 id="bundle-detail-title">装备详情</h2><div class="sub">成品仅作为清单显示；成本仅统计递归展开后的基础制作素材。</div></div><button class="btn secondary" data-close="bundle-detail-dialog">关闭</button></div><div id="bundle-detail-content"></div></div></dialog>
    <dialog id="equipment-material-dialog"><div class="detail-modal"><div class="header"><div><div id="equipment-material-meta" class="meta"></div><h2 id="equipment-material-title">材料成本明细</h2></div><button type="button" class="btn secondary" data-close="equipment-material-dialog">关闭</button></div><div id="equipment-material-content"></div></div></dialog>
    <dialog id="recipe-reference-dialog"><div class="modal price-form"><div class="header"><div><div id="recipe-reference-meta" class="meta">潜水艇配方参考</div><h2 id="recipe-reference-title">制作配方</h2></div><button class="btn secondary" data-close="recipe-reference-dialog">关闭</button></div><div id="recipe-reference-content"></div></div><div id="submarine-regional-listings" class="trade-market-popover" popover="manual" role="tooltip"></div></dialog>
    <dialog id="purchase-dialog"><form id="purchase-form" class="modal price-form" novalidate><h2 id="purchase-title">记录采购</h2><label>日期<input id="purchase-date" type="date"></label><label>时间（可选）<input id="purchase-time" type="time"></label><div id="purchase-voucher-summary" class="card" style="box-shadow:none;background:#f3f8f9" hidden></div><label id="purchase-kind-label">采购方式<select id="purchase-kind"></select></label><div id="purchase-kind-hint" class="sub" style="margin:-4px 0 10px" hidden></div><div id="purchase-direct-fields"><label>购买数量<input id="purchase-quantity" type="number" min="0" step="any"></label><label>税率<select id="purchase-tax"><option value="0.05">5%</option><option value="0">0%</option></select></label><label>单价<input id="purchase-unit" type="text" inputmode="decimal" autocomplete="off"></label><label>合价（含税）<input id="purchase-total" type="text" inputmode="decimal" autocomplete="off"></label><div class="purchase-image-actions"><button id="purchase-select-image" type="button" class="btn secondary">选择图片识别</button><button id="purchase-paste-image" type="button" class="btn secondary">粘贴图片</button><div id="purchase-capture-controls" hidden><button id="purchase-capture-image" type="button" class="btn secondary">截图识别</button><label class="purchase-capture-hide"><input id="purchase-hide-window" type="checkbox" checked>截图时隐藏当前窗口</label><label>显示器 <select id="purchase-capture-display"></select></label></div></div><input id="purchase-image-file" type="file" accept="image/png,image/jpeg,image/webp" hidden></div><div id="purchase-exchange-fields" hidden><div id="purchase-exchange-note" class="sub"></div><label>兑换次数<input id="purchase-exchange-turns" type="number" min="0" step="any"></label><label id="purchase-source-price-label">凭证单价<input id="purchase-source-price" type="text" inputmode="decimal" autocomplete="off"></label><div id="purchase-exchange-summary" class="card" style="box-shadow:none;background:#f3f8f9"></div></div><p id="purchase-error" role="alert" style="margin:12px 0 0;color:#b5423a" hidden></p><div class="modal-actions"><button type="button" class="btn secondary" data-close="purchase-dialog">取消</button><button class="btn">保存采购</button></div></form></dialog>
    <dialog id="purchase-ocr-dialog"><div class="modal purchase-ocr-modal"><div class="header"><div><div class="meta">采购图片识别 · 仅在本机处理</div><h2 id="purchase-ocr-title">核对识别结果</h2><div class="sub">当前材料固定；每行独立入账。截图中的单价按 5% 税率计算合价。</div></div><button type="button" id="purchase-ocr-close" class="btn secondary">关闭</button></div><p id="purchase-ocr-status" class="sub" role="status"></p><div class="purchase-ocr-preview"><img id="purchase-ocr-image" alt="待识别的采购记录截图"></div><div class="table-wrap purchase-ocr-table-wrap"><table class="ledger purchase-ocr-table"><colgroup><col class="purchase-ocr-col-select"><col class="purchase-ocr-col-date"><col class="purchase-ocr-col-time"><col class="purchase-ocr-col-unit"><col class="purchase-ocr-col-quantity"><col class="purchase-ocr-col-total"><col></colgroup><thead><tr><th><label class="purchase-ocr-select-all"><input type="checkbox" id="purchase-ocr-select-all" aria-label="全选录入记录" disabled>全选</label></th><th>日期</th><th>时间</th><th>单价</th><th>数量</th><th>合价（含税）</th><th>核对提示</th></tr></thead><tbody id="purchase-ocr-rows"></tbody></table></div><p id="purchase-ocr-error" role="alert" class="status" hidden></p><div class="modal-actions"><button type="button" id="purchase-ocr-retry" class="btn secondary">换一张图片</button><button type="button" id="purchase-ocr-add" class="btn secondary">补一行</button><button type="button" id="purchase-ocr-save" class="btn">确认录入所选记录</button></div></div></dialog>
    <dialog id="purchase-manager-dialog"><div class="modal"><div class="header"><div><div id="purchase-manager-meta" class="meta">材料采购</div><h2 id="purchase-manager-title">采购价格</h2><div id="purchase-manager-average" class="sub"></div></div><div><button id="purchase-manager-add" class="btn">+ 记录采购</button> <button class="btn secondary" data-close="purchase-manager-dialog">关闭</button></div></div><div id="purchase-manager-content"></div></div></dialog>
    <dialog id="godstone-preset-dialog"><form id="godstone-preset-form" class="modal price-form" novalidate><div class="header"><div><div class="meta">装备推荐材料 &gt; 神典石材料</div><h2>编辑一键采购预设</h2></div><button type="button" class="btn secondary" data-close="godstone-preset-dialog">关闭</button></div><label>装备类型<select id="godstone-preset-tier"><option value="770">战职 770</option><option value="750">生产采集 750</option></select></label><label>统一采购单价（G / 个）<input id="godstone-preset-unit" type="number" min="1" step="1" required></label><label>每种材料采购数量（个）<input id="godstone-preset-quantity" type="number" min="1" step="1" required></label><p id="godstone-preset-error" class="status" role="alert" hidden></p><div class="modal-actions"><button type="button" class="btn secondary" data-close="godstone-preset-dialog">取消</button><button class="btn">保存预设</button></div></form></dialog>
    <dialog id="godstone-bulk-dialog"><div class="modal godstone-bulk-modal"><div class="header"><div><div class="meta">装备推荐材料 &gt; 神典石材料</div><h2>确认一键采购</h2></div><button type="button" class="btn secondary" data-close="godstone-bulk-dialog">关闭</button></div><label class="godstone-tier-label">装备类型<select id="godstone-bulk-tier"><option value="770">战职 770</option><option value="750">生产采集 750</option></select></label><p id="godstone-bulk-summary" class="sub"></p><div id="godstone-bulk-content"></div><p id="godstone-bulk-error" class="status" role="alert" hidden></p><div class="modal-actions"><button type="button" class="btn secondary" id="godstone-bulk-edit">编辑预设</button><button type="button" class="btn" id="godstone-bulk-confirm">确认录入所选材料</button></div></div></dialog>
    <dialog id="trade-listing-dialog"><form id="trade-listing-form" class="modal price-form" novalidate>
      <div class="header"><div><div class="meta">交易市场 · 我的库存材料</div><h2 id="trade-listing-title">添加材料</h2><div class="sub">本机待售清单，不会变更采购、制作或潜水艇库存。</div></div><button type="button" class="btn secondary" data-close="trade-listing-dialog">关闭</button></div>
      <input id="trade-listing-item-id" type="hidden"><input id="trade-listing-item-name" type="hidden">
      <label for="trade-listing-search">搜索材料名称或物品 ID</label><div class="trade-search-control"><input id="trade-listing-search" autocomplete="off" placeholder="输入名称或物品 ID"><button id="trade-listing-search-button" type="button" class="btn secondary">搜索</button></div>
      <div id="trade-listing-results" class="trade-search-results"></div><div id="trade-listing-selected" class="trade-selected-item">请先从搜索结果中选择材料。</div>
      <label>所在角色<select id="trade-listing-warehouse"></select></label><label>存放位置<select id="trade-listing-location"></select></label>
      <label id="trade-listing-category-label">来源分类<select id="trade-listing-category"></select></label><button id="trade-listing-manage-categories" type="button" class="btn secondary trade-manage-category">＋ 新建或管理分类</button>
      <div id="trade-listing-category-note" class="trade-input-reference">来源仅作建议，分类可自行选择。</div>
      <label>库存数量（个）<input id="trade-listing-quantity" type="number" min="1" step="1" value="1" required></label><div id="trade-listing-quantity-preview" class="trade-input-reference"></div><label>计价方式<select id="trade-listing-price-mode"><option value="group">按组计算（默认）</option><option value="item">按实际个数计算</option></select></label><div class="trade-input-reference">按组计算：普通材料每满 999 个按 1000 个计价，水晶每满 9999 个按 10000 个计价；余数按实际个数计价。</div><label>单价（G / 个，可不填）<input id="trade-listing-unit-price" type="number" min="0" step="any" placeholder="未设置价格"></label>
      <div id="trade-listing-market-reference" class="trade-input-reference">市场参考价：请先选择材料。</div><label>备注<textarea id="trade-listing-note" rows="3" placeholder="填写材料备注，可换行"></textarea></label><div class="trade-total-preview"><span>合价</span><b id="trade-listing-total">—</b><small id="trade-listing-total-formula">填写单价后计算</small></div><p id="trade-listing-error" role="alert" class="status" hidden></p>
      <div class="modal-actions"><button id="trade-listing-delete" type="button" class="btn danger-button" hidden>删除材料</button><button class="btn">保存本机库存材料</button></div>
    </form></dialog>
    <dialog id="trade-category-dialog"><div class="modal price-form"><div class="header"><div><div class="meta">交易市场 · 我的库存材料</div><h2>管理分类</h2></div><button type="button" class="btn secondary" data-close="trade-category-dialog">关闭</button></div><p class="sub">点击选择分类；双击、右键或按 F2 重命名。“其他”始终保留并排在最后。</p><div class="trade-category-actions"><button id="trade-category-create" type="button" class="btn">＋ 新建分类</button><button id="trade-category-delete-selected" type="button" class="btn secondary danger-button" disabled>删除分类</button></div><form id="trade-category-create-form" novalidate hidden><label>新分类名称<input id="trade-category-new-name" maxlength="24" autocomplete="off" placeholder="例如：待上架"></label><div class="modal-actions"><button type="button" class="btn secondary" id="trade-category-create-cancel">取消</button><button class="btn" type="submit">保存新分类</button></div></form><p id="trade-category-error" class="status" role="alert" hidden></p><div id="trade-category-list" class="trade-category-list"></div></div></dialog>
    <dialog id="trade-warehouse-dialog"><div class="modal price-form"><div class="header"><div><div class="meta">交易市场 · 我的库存材料</div><h2>管理角色</h2></div><button type="button" class="btn secondary" data-close="trade-warehouse-dialog">关闭</button></div><p class="sub">角色名称可修改；删除有材料的角色时可选择转移或连同本机库存记录删除。</p><p id="trade-warehouse-error" class="status" role="alert" hidden></p><div id="trade-warehouse-manage-list" class="trade-warehouse-manage-list"></div><div class="modal-actions"><button id="trade-warehouse-create" type="button" class="btn">＋ 添加角色</button></div></div></dialog>
    <dialog id="trade-location-dialog"><div class="modal price-form"><div class="header"><div><div class="meta">交易市场 · 我的库存材料</div><h2>管理存放位置</h2></div><button type="button" class="btn secondary" data-close="trade-location-dialog">关闭</button></div><p class="sub">背包、陆行鸟囊和部队箱各保留一个；可新增多个雇员。</p><p id="trade-location-error" class="status" role="alert" hidden></p><div id="trade-location-manage-list" class="trade-warehouse-manage-list"></div><div class="modal-actions"><button id="trade-location-create" type="button" class="btn">＋ 添加雇员</button></div></div></dialog>
    <dialog id="trade-delete-dialog"><div class="modal price-form"><div class="header"><div><div class="meta">交易市场 · 本机库存</div><h2 id="trade-delete-title">删除</h2></div><button type="button" class="btn secondary" data-close="trade-delete-dialog">关闭</button></div><p id="trade-delete-summary" class="sub"></p><label class="trade-delete-option"><input type="radio" name="trade-delete-choice" value="transfer" checked>转移材料</label><label id="trade-delete-target-label">接收位置<select id="trade-delete-target"></select></label><label class="trade-delete-option"><input type="radio" name="trade-delete-choice" value="remove">连同这些本机库存材料一起删除</label><p id="trade-delete-error" class="status" role="alert" hidden></p><div class="modal-actions"><button id="trade-delete-cancel" type="button" class="btn secondary">取消</button><button id="trade-delete-confirm" type="button" class="btn danger-button">确认删除</button></div></div></dialog>
    <dialog id="trade-quantity-dialog"><form id="trade-quantity-form" class="modal price-form" novalidate><div class="header"><div><div class="meta">交易市场 · 我的库存材料</div><h2>修改库存数量</h2><div id="trade-quantity-material" class="sub"></div></div><button type="button" class="btn secondary" data-close="trade-quantity-dialog">关闭</button></div><input id="trade-quantity-id" type="hidden"><label>库存数量（个）<input id="trade-quantity-value" type="number" min="1" step="1" required></label><p id="trade-quantity-error" role="alert" class="status" hidden></p><div class="modal-actions"><button class="btn">保存数量</button></div></form></dialog>
    <dialog id="trade-unit-price-dialog"><form id="trade-unit-price-form" class="modal price-form" novalidate><div class="header"><div><div class="meta">交易市场 · 我的库存材料</div><h2>修改单价</h2><div id="trade-unit-price-material" class="sub"></div></div><button type="button" class="btn secondary" data-close="trade-unit-price-dialog">关闭</button></div><input id="trade-unit-price-id" type="hidden"><label>单价（G / 个，可不填）<input id="trade-unit-price-value" type="number" min="0" step="any" placeholder="未设置价格"></label><p id="trade-unit-price-error" role="alert" class="status" hidden></p><div class="modal-actions"><button class="btn">保存单价</button></div></form></dialog>
    <div id="trade-context-menu" class="trade-context-menu" role="menu" hidden></div>
    <dialog id="craft-scrip-manual-dialog"><form id="craft-scrip-manual-form" class="modal price-form" novalidate><div class="header"><div><div class="meta">材料指导价 &gt; 工票材料</div><h2 id="craft-scrip-manual-title">维护本机工票兑换材料</h2><div class="sub">仅保存到本机配置，不会写入共享资料包，也不会影响其他用户。</div></div><button type="button" class="btn secondary" data-close="craft-scrip-manual-dialog">关闭</button></div><input id="craft-scrip-manual-id" type="hidden"><label>材料名称或物品 ID<input id="craft-scrip-manual-material" autocomplete="off" placeholder="例如 高浓缩炼金药 或 44848" required></label><div id="craft-scrip-manual-resolved" class="sub"></div><label>票种<select id="craft-scrip-manual-ticket"><option value="orange">巧手橙票</option><option value="purple">巧手紫票</option></select></label><label>所需工票<input id="craft-scrip-manual-cost" type="number" min="1" step="1" required></label><label>每次获得数量<input id="craft-scrip-manual-output" type="number" min="1" step="1" value="1" required></label><label>来源说明<input id="craft-scrip-manual-source" placeholder="例如 NPC 兑换 / 资料链接"></label><p id="craft-scrip-manual-error" role="alert" style="margin:12px 0 0;color:#b5423a" hidden></p><div class="modal-actions"><button type="button" class="btn secondary" data-close="craft-scrip-manual-dialog">取消</button><button class="btn">保存本机配置</button></div></form></dialog>
    <dialog id="submarine-sale-dialog"><form id="submarine-sale-form" class="modal"><h2 id="submarine-sale-title">确认潜水艇部件售卖</h2><div id="submarine-sale-summary" class="card" style="box-shadow:none;background:#f3f8f9"></div><label>出售数量<input id="submarine-sale-quantity" type="number" min="1" step="1" value="1"></label><label>实际单价<input id="submarine-sale-price" type="number" min="1" step="any" required></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="submarine-sale-dialog">取消</button><button class="btn">确认售卖</button></div></form></dialog>
    <dialog id="submarine-suite-sale-dialog"><form id="submarine-suite-sale-form" class="modal"><h2 id="submarine-suite-sale-title">确认整套售卖</h2><div id="submarine-suite-sale-summary" class="card" style="box-shadow:none;background:#f3f8f9"></div><label>出售套数<input id="submarine-suite-sale-quantity" type="number" min="1" step="1" value="1"></label><label>实际单套成交价<input id="submarine-suite-sale-price" type="number" min="1" step="any" required></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="submarine-suite-sale-dialog">取消</button><button class="btn">确认整套售卖</button></div></form></dialog>
    <dialog id="submarine-craft-dialog"><form id="submarine-craft-form" class="modal"><h2 id="submarine-craft-title">制作入库</h2><div id="submarine-craft-summary" class="card" style="box-shadow:none;background:#f3f8f9"></div><label id="submarine-craft-quantity-label">制作数量<input id="submarine-craft-quantity" type="number" min="1" step="1" value="1"></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="submarine-craft-dialog">取消</button><button class="btn">确认制作入库</button></div></form></dialog>
<dialog id="submarine-suite-dialog"><div class="modal price-form"><div class="header"><h2 id="submarine-suite-title">新增潜水艇整套</h2><button type="button" class="btn secondary" data-close="submarine-suite-dialog">关闭</button></div><div id="submarine-suite-tabs" class="suite-editor-tabs" hidden><button type="button" class="btn secondary" data-suite-tab="settings">套装设置</button><button type="button" class="btn secondary" data-suite-tab="sales">销售记录</button><button type="button" class="btn secondary" data-suite-tab="crafts">入库记录</button></div><section data-suite-panel="settings"><form id="submarine-suite-form"><label>套装简称（船体、船尾、船首、舰桥；0 表示不含）<input id="submarine-suite-code" pattern="[0-5]{4}" maxlength="4" placeholder="例如 3124" required></label><label><input id="submarine-suite-modified" type="checkbox" style="display:inline;width:auto;margin-right:6px">使用改级部件</label><label>建议售价<input id="submarine-suite-price" type="number" min="0" step="1"></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="submarine-suite-dialog">取消</button><button class="btn">保存套装</button></div></form></section><section data-suite-panel="sales" hidden><div id="submarine-suite-sales-editor"></div></section><section data-suite-panel="crafts" hidden><div id="submarine-suite-crafts-editor"></div></section><p id="submarine-suite-editor-status" class="sub" role="status"></p><div id="submarine-suite-delete-area" class="suite-delete-area" hidden><small class="meta">删除套装配置会保留部件库存和历史记录。</small><button type="button" id="submarine-suite-delete" class="btn secondary danger-button">删除套装</button></div></div></dialog>
    <dialog id="submarine-part-dialog" class="suite-editor-expanded"><div class="modal price-form"><div class="header"><h2 id="submarine-part-title">编辑潜水艇部件</h2><button type="button" class="btn secondary" data-close="submarine-part-dialog">关闭</button></div><div class="suite-editor-tabs"><button type="button" class="btn secondary" data-suite-tab="settings">部件设置</button><button type="button" class="btn secondary" data-suite-tab="sales">销售记录</button><button type="button" class="btn secondary" data-suite-tab="crafts">入库记录</button></div><section data-suite-panel="settings"><form id="submarine-part-form" novalidate><label>建议售价<input id="submarine-part-price" type="number" min="0" step="any" required></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="submarine-part-dialog">取消</button><button class="btn">保存设置</button></div></form></section><section data-suite-panel="sales" hidden><div id="submarine-part-sales-editor"></div></section><section data-suite-panel="crafts" hidden><div id="submarine-part-crafts-editor"></div></section><p id="submarine-part-editor-status" class="sub" role="status"></p></div></dialog>
    <dialog id="submarine-record-dialog"><form id="submarine-record-form" class="modal price-form" novalidate><div class="header"><h2 id="submarine-record-title">编辑历史记录</h2><button type="button" class="btn secondary" data-close="submarine-record-dialog">关闭</button></div><p class="sub">同种部件共用库存；保存后同步重算相关销售成本和利润。</p><div id="submarine-record-parts" class="sub"></div><label>记录日期<input id="submarine-record-date" type="date" required></label><label id="submarine-record-quantity-label">套数<input id="submarine-record-quantity" type="number" min="1" step="1" required></label><div id="submarine-record-costs"></div><p id="submarine-record-total" class="suite-record-total" aria-live="polite"></p><p id="submarine-record-error" role="alert" class="status" hidden></p><div class="modal-actions"><button type="button" id="submarine-record-delete" class="btn secondary danger-button" hidden>删除销售记录</button><button type="button" class="btn secondary" data-close="submarine-record-dialog">取消</button><button class="btn">保存记录</button></div></form></dialog>
    <dialog id="npc-material-dialog"><div class="modal price-form"><div class="header"><div><h2>管理 NPC 购买材料</h2><div class="sub">仅能添加潜水艇推荐材料名录中的材料；加入后会从其他潜水艇分类中排除。</div></div><button class="btn secondary" data-close="npc-material-dialog">关闭</button></div><div id="npc-material-list"></div><hr style="border:0;border-top:1px solid #d6e1e4;margin:18px 0"><h3>添加 NPC 购买材料</h3><label>搜索潜水艇推荐材料<input id="npc-material-search" placeholder="输入名称或物品 ID"></label><div id="npc-material-results"></div><form id="npc-material-form"><input id="npc-material-id" type="hidden"><input id="npc-material-name" type="hidden"><label>NPC 采购价<input id="npc-material-price" type="number" min="0" required></label><label>购买来源<input id="npc-material-source" placeholder="例如 NPC 名称或商店" required></label><div class="modal-actions"><button class="btn">加入 NPC 分类</button></div></form></div></dialog>
    <dialog id="report-reconcile-dialog"><form id="report-reconcile-form" class="modal price-form"><h2>补全销售记录来源</h2><div id="report-reconcile-summary" class="card" style="box-shadow:none;background:#f3f8f9"></div><label>销售日期<input id="report-reconcile-date" type="date" required></label><label>记录名称<input id="report-reconcile-item" required></label><label>销售额<input id="report-reconcile-amount" type="number" min="0" step="1" required></label><label>销售成本<input id="report-reconcile-cost" type="number" min="0" step="1" required></label><label>利润<input id="report-reconcile-profit" type="number" step="1" required></label><label>归属类型<select id="report-reconcile-kind"><option value="equipment">装备销售</option><option value="part">潜水艇单件</option><option value="suite">潜水艇整套</option></select></label><label>对应项目<select id="report-reconcile-target"></select></label><div class="modal-actions"><button type="button" class="btn secondary" data-close="report-reconcile-dialog">取消</button><button class="btn">保存归属</button></div></form></dialog>
    <dialog id="backup-dialog"><div class="modal price-form"><div class="header"><div><h2>数据与更新</h2><div id="backup-status" class="sub">导出可保存本机账本；导入会覆盖当前数据。</div></div><button class="btn secondary" data-close="backup-dialog">关闭</button></div><div class="backup-actions"><button id="backup-export" class="btn secondary" type="button">导出账本 JSON</button><button id="backup-import" class="btn secondary" type="button">导入账本 JSON</button></div><div id="desktop-update-panels" class="update-panels" hidden><section class="update-panel"><div><h3>资料版本</h3><p id="data-update-current" class="sub">正在读取本机资料版本…</p><p id="data-update-latest" class="sub">手动检查后显示最新版本。</p></div><div class="backup-actions"><button id="data-update-check" class="btn secondary" type="button">重新检测</button><button id="data-update-apply" class="btn" type="button" hidden>下载并应用资料</button></div></section><section class="update-panel"><div><h3>客户端版本</h3><p id="desktop-update-current" class="sub">正在读取客户端版本…</p><p id="desktop-update-latest" class="sub">手动检查后显示最新版本。</p></div><div class="backup-actions"><button id="desktop-update-check" class="btn secondary" type="button">重新检测</button><button id="desktop-update-restart" class="btn" type="button" hidden>确认安装更新</button></div></section></div><input id="backup-import-input" type="file" accept="application/json,.json" hidden></div></dialog>
    <dialog id="desktop-install-dialog"><div class="modal price-form"><h2>确认安装客户端更新</h2><p id="desktop-install-version" class="sub"></p><p>确认后客户端将关闭，在后台安装更新，安装完成后自动打开新版。无需重启电脑；系统如需权限确认，请按提示允许。</p><p id="desktop-install-status" class="sub" role="status">选择“稍后”可继续使用，普通退出不会安装更新。</p><div class="modal-actions"><button id="desktop-install-later" class="btn secondary" type="button">稍后</button><button id="desktop-install-confirm" class="btn" type="button">确认安装</button></div></div></dialog>
  `;

  const reportFieldsValid = row => Boolean(row?.date && row?.item && Number.isFinite(Number(row.amount)) && Number.isFinite(Number(row.cost)) && Number.isFinite(Number(row.profit)));
  const reportSales = () => {
    const equipmentIds = new Set([...ledgerRows('770'), ...ledgerRows('750')].map(row => String(row.id)));
    const partIds = new Set((submarineData.parts || []).map(part => String(part.id)));
    const suiteIds = new Set(submarineSuites.map(suite => String(suite.id)));
    const make = (row, store, index, source, valid, reason) => ({ ...row, source: valid ? source : '待核对', sourceStatus: valid ? '已核对' : '待核对', reason: valid ? '' : reason, q: Number(row.q) || 1, reportKey: `${store}:${row.id || index}`, store, storeIndex: index });
    return [
      ...data.l.map((row, index) => ({ row, index })).filter(({ row }) => row.type === '出售').map(({ row, index }) => make(row, 'equipment', index, '装备销售', reportFieldsValid(row) && Boolean(row.bundleId) && equipmentIds.has(String(row.bundleId)), !row.bundleId ? '缺少装备分项标识' : !equipmentIds.has(String(row.bundleId)) ? '装备分项已不存在' : '销售字段不完整')),
      ...submarineSales.map((row, index) => make(row, 'part', index, '潜水艇单件', reportFieldsValid(row) && partIds.has(String(row.partId)), !row.partId ? '缺少潜水艇部件标识' : !partIds.has(String(row.partId)) ? '潜水艇部件已不存在' : '销售字段不完整')),
      ...submarineSuiteSales.map((row, index) => make(row, 'suite', index, '潜水艇整套', reportFieldsValid(row) && suiteIds.has(String(row.suiteId)), !row.suiteId ? '缺少潜水艇套装标识' : !suiteIds.has(String(row.suiteId)) ? '潜水艇套装已不存在' : '销售字段不完整'))
    ].sort((left, right) => String(right.date || '').localeCompare(String(left.date || '')));
  };
  const findReportSale = key => reportSales().find(row => row.reportKey === key);

  function renderHome() {
    const all = reportSales(), day = today(), week = shiftDate(day, -6);
    const periods = [
      ['日', all.filter(row => row.date === day)],
      ['周', all.filter(row => row.date >= week && row.date <= day)],
      ['月', all.filter(row => row.date?.slice(0, 7) === day.slice(0, 7))],
      ['年', all.filter(row => row.date?.slice(0, 4) === day.slice(0, 4))]
    ];
    const sums = rows => rows.reduce((result, row) => ({
      amount: result.amount + (+row.amount || 0), cost: result.cost + (+row.cost || 0), profit: result.profit + (+row.profit || 0)
    }), { amount: 0, cost: 0, profit: 0 });
    document.querySelector('#metrics').className = 'cards';
    document.querySelector('#metrics').innerHTML = periods.map(([name, rows]) => {
      const value = sums(rows);
      return `<button class="card metric clickable" data-overview-period="${name}"><small>${name}净利润 · 查看销售明细</small><b>${money(value.profit)}</b></button>`;
    }).join('');
    const categoryOf = row => {
      if (row.source === '潜水艇单件' || row.source === '潜水艇整套') return '潜水艇售卖';
      if (String(row.bundleId || '').startsWith('770-')) return '战职装备 770 HQ';
      if (String(row.bundleId || '').startsWith('750-')) return '生产采集装备 750 HQ';
      return '装备售卖';
    };
    const categories = [...new Set(all.map(categoryOf))];
    const activeCategories = categories.length ? categories : ['战职装备 770 HQ', '生产采集装备 750 HQ', '潜水艇售卖'];
    const colors = ['#247ea0', '#35a274', '#9a6fcd', '#df8c43', '#d35d66'];
    const days = Array.from({ length: 30 }, (_, index) => {
      const key = shiftDate(day, -29 + index), values = Object.fromEntries(activeCategories.map(category => [category, 0]));
      all.filter(entry => entry.date === key).forEach(entry => { values[categoryOf(entry)] = (values[categoryOf(entry)] || 0) + Number(entry.profit || 0); });
      return { key, values };
    });
    days.forEach(entry => { entry.total = Object.values(entry.values).reduce((sum, value) => sum + Number(value || 0), 0); });
    const figures = days.flatMap(entry => [...Object.values(entry.values), entry.total]), hasChartData = figures.some(value => Math.abs(Number(value || 0)) > 0), minValue = Math.min(0, ...figures), maxValue = Math.max(1, ...figures);
    const width = 1440, height = 250, left = 58, right = 22, top = 24, bottom = 38, plotHeight = height - top - bottom, plotWidth = width - left - right;
    const y = value => top + (maxValue - value) / Math.max(maxValue - minValue, 1) * plotHeight;
    const zero = y(0), slot = plotWidth / days.length, barWidth = Math.max(2, slot * .68 / activeCategories.length);
    const gridValues = hasChartData ? Array.from({ length: 4 }, (_, index) => maxValue - (maxValue - minValue) * index / 3) : [];
    const grid = gridValues.map(value => `<g><line x1="${left}" y1="${y(value)}" x2="${width - right}" y2="${y(value)}" class="chart-grid"/><text x="${left - 8}" y="${y(value) + 4}" text-anchor="end" class="chart-label">${money(value)}</text></g>`).join('');
    const bars = days.map((entry, index) => {
      const x = left + index * slot + slot * .16, label = `${entry.key}\n${activeCategories.map(category => `${category}：${money(entry.values[category])}`).join('\n')}\n总净利润：${money(entry.total)}`;
      return `<g><title>${label}</title>${activeCategories.map((category, categoryIndex) => { const value = entry.values[category], valueY = y(value); return `<rect x="${x + categoryIndex * barWidth}" y="${Math.min(zero, valueY)}" width="${barWidth - .5}" height="${Math.abs(zero - valueY)}" fill="${colors[categoryIndex % colors.length]}" rx="2"/>`; }).join('')}${index % 5 === 0 || index === days.length - 1 ? `<text x="${x + slot * .32}" y="${height - 18}" text-anchor="middle" class="chart-label">${entry.key.slice(5)}</text>` : ''}</g>`;
    }).join('');
    const linePoints = days.map((entry, index) => `${left + index * slot + slot / 2},${y(entry.total)}`).join(' ');
    const dots = days.map((entry, index) => `<circle cx="${left + index * slot + slot / 2}" cy="${y(entry.total)}" r="2.6" class="chart-total-dot"><title>${entry.key}\n总净利润：${money(entry.total)}</title></circle>`).join('');
    document.querySelector('#overview-chart').innerHTML = `<section class="overview-chart dashboard-chart"><div class="dashboard-chart-head"><div><h2>近 30 天净利润趋势</h2><p>柱状为各业务来源每日净利润，折线为当日总净利润。</p></div><span class="meta">装备品级按实际售卖记录自动识别</span></div><div class="chart-legend">${activeCategories.map((category, index) => `<span class="chart-key"><i style="background:${colors[index % colors.length]}"></i>${category}</span>`).join('')}<span class="chart-key chart-total-key"><i></i>总净利润</span></div><svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="近30天分类净利润柱状图和总净利润折线图">${grid}<line x1="${left}" y1="${zero}" x2="${width - right}" y2="${zero}" class="chart-axis"/>${bars}<polyline points="${linePoints}" class="chart-total-line"/>${dots}</svg></section>`;
    document.querySelectorAll('[data-overview-period]').forEach(button => button.onclick = () => openOverviewSales(button.dataset.overviewPeriod));
  }

  const monthKey = date => String(date || '').slice(0, 7);
  const salesTotals = rows => rows.reduce((result, entry) => ({ amount: result.amount + (+entry.amount || 0), cost: result.cost + (+entry.cost || 0), profit: result.profit + (+entry.profit || 0) }), { amount: 0, cost: 0, profit: 0 });
  const salesTable = (rows, interactive = false) => {
    const totals = rows.reduce((result, entry) => ({ amount: result.amount + (+entry.amount || 0), cost: result.cost + (+entry.cost || 0), profit: result.profit + (+entry.profit || 0) }), { amount: 0, cost: 0, profit: 0 });
    return `<div class="table-wrap history-table"><table class="ledger"><thead><tr><th>日期</th><th>来源状态</th><th>装备 / 潜水艇</th><th>数量</th><th>销售额</th><th>销售成本</th><th>利润</th>${interactive ? '<th>追溯</th>' : ''}</tr></thead><tbody>${rows.map(entry => `<tr class="${entry.sourceStatus === '待核对' ? 'npc-row' : ''}"><td>${entry.date || '—'}</td><td><span class="material-tag">${entry.source || '待核对'}</span>${entry.reason ? `<small class="meta"> · ${entry.reason}</small>` : ''}</td><td class="label">${entry.item || '未命名销售'}</td><td>${entry.q || 1}</td><td>${money(entry.amount)}</td><td>${money(entry.cost)}</td><td class="profit">${money(entry.profit)}</td>${interactive ? `<td>${entry.sourceStatus === '待核对' ? `<button class="btn secondary" data-report-reconcile="${entry.reportKey}">补全来源</button> <button class="btn secondary" data-report-delete="${entry.reportKey}">删除</button>` : `<button class="btn secondary" data-report-view="${entry.reportKey}">查看原记录</button>`}</td>` : ''}</tr>`).join('') || `<tr><td colspan="${interactive ? 8 : 7}" class="empty">该期间暂无销售记录</td></tr>`}</tbody><tfoot><tr><th colspan="4">合计</th><th>${money(totals.amount)}</th><th>${money(totals.cost)}</th><th class="profit">${money(totals.profit)}</th>${interactive ? '<th></th>' : ''}</tr></tfoot></table></div>`;
  };
  function openOverviewSales(period, selectedMonth = '') {
    state.overviewPeriod = period; state.overviewSelectedMonth = selectedMonth;
    const day = today(), week = shiftDate(day, -6);
    const all = reportSales();
    const years = [...new Set(all.map(entry => String(entry.date || '').slice(0, 4)).filter(Boolean).concat(day.slice(0, 4)))].sort().reverse();
    const rows = period === '日' ? all.filter(entry => entry.date === day)
      : period === '周' ? all.filter(entry => entry.date >= week && entry.date <= day)
      : selectedMonth ? all.filter(entry => monthKey(entry.date) === selectedMonth) : [];
    document.querySelector('#overview-sales-title').textContent = selectedMonth ? `${selectedMonth} 销售流水明细` : period + '销售流水明细';
    if (period === '月' && !selectedMonth) {
      document.querySelector('#overview-sales-content').innerHTML = `<label>选择月份<input id="overview-month-picker" type="month" value="${day.slice(0, 7)}"></label><div class="modal-actions"><button id="open-month-detail" class="btn">查看该月明细</button></div>`;
      document.querySelector('#open-month-detail').onclick = () => openOverviewSales('月', document.querySelector('#overview-month-picker').value);
    } else if (period === '年' && !selectedMonth) {
      const defaultYear = state.overviewYear || day.slice(0, 4);
      const monthly = Array.from({ length: 12 }, (_, index) => `${defaultYear}-${String(index + 1).padStart(2, '0')}`).map(month => [month, all.filter(entry => monthKey(entry.date) === month)]);
      document.querySelector('#overview-sales-content').innerHTML = `<label>选择年份<select id="overview-year-picker">${years.map(year => `<option value="${year}" ${year === defaultYear ? 'selected' : ''}>${year} 年</option>`).join('')}</select></label><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>月份</th><th>销售额</th><th>销售成本</th><th>利润</th><th></th></tr></thead><tbody>${monthly.map(([month, entries]) => { const total = salesTotals(entries); return `<tr><td>${month}</td><td>${money(total.amount)}</td><td>${money(total.cost)}</td><td class="profit">${money(total.profit)}</td><td><button class="btn secondary" data-year-month="${month}">查看明细</button></td></tr>`; }).join('')}</tbody></table></div>`;
      document.querySelector('#overview-year-picker').onchange = event => { state.overviewYear = event.target.value; openOverviewSales('年'); };
      document.querySelectorAll('[data-year-month]').forEach(button => button.onclick = () => openOverviewSales('年', button.dataset.yearMonth));
    } else {
      const pending = rows.filter(entry => entry.sourceStatus === '待核对');
      document.querySelector('#overview-sales-content').innerHTML = `${salesTable(rows, true)}${pending.length ? `<section class="sales-history"><h3>待核对销售记录</h3><div class="sub">这些记录仍计入总览；请补全来源或删除错误数据。</div>${salesTable(pending, true)}</section>` : ''}`;
      bindOverviewReportActions();
    }
    const dialog = document.querySelector('#overview-sales-dialog');
    if (!dialog.open) dialog.showModal();
  }
  function reportStore(entry) {
    return entry.store === 'equipment' ? data.l : entry.store === 'part' ? submarineSales : submarineSuiteSales;
  }
  function removeReportSale(entry) {
    const list = reportStore(entry), index = list.findIndex((row, rowIndex) => String(row.id || rowIndex) === entry.reportKey.split(':').slice(1).join(':'));
    if (index < 0) throw new Error('未找到原始销售记录。');
    list.splice(index, 1);
  }
  function openReportRecord(entry) {
    document.querySelector('#overview-sales-dialog').close();
    if (entry.store === 'equipment') {
      const bundle = [...ledgerRows('770'), ...ledgerRows('750')].find(row => String(row.id) === String(entry.bundleId));
      if (!bundle) return alert('对应装备分项已不存在，请先补全来源。');
      state.page = 'equipment'; state.type = String(bundle.id).startsWith('770-') ? '770' : '750'; state.expanded = true; render(); openBundleDetail(bundle);
    } else if (entry.store === 'part') {
      const part = submarineData.parts.find(item => String(item.id) === String(entry.partId));
      if (!part) return alert('对应潜水艇部件已不存在，请先补全来源。');
      state.page = 'submarine'; state.submarineView = 'ledger'; state.submarineExpanded = true; render(); openSubmarineDetail(part);
    } else {
      const suite = submarineSuites.find(item => String(item.id) === String(entry.suiteId));
      if (!suite) return alert('对应潜水艇套装已不存在，请先补全来源。');
      state.page = 'submarine'; state.submarineView = 'ledger'; state.submarineExpanded = true; render(); openSubmarineSuiteDetail(suite);
    }
  }
  function reconcileOptions(kind) {
    if (kind === 'equipment') return [...ledgerRows('770'), ...ledgerRows('750')].map(row => ({ id: row.id, label: `${row.group} · ${row.label}` }));
    if (kind === 'part') return submarineData.parts.map(part => ({ id: part.id, label: part.n }));
    return submarineSuites.map(suite => ({ id: suite.id, label: suiteLabel(suite) }));
  }
  function updateReconcileTargets() {
    const kind = document.querySelector('#report-reconcile-kind').value, select = document.querySelector('#report-reconcile-target'), options = reconcileOptions(kind);
    select.innerHTML = options.map(option => `<option value="${option.id}">${option.label}</option>`).join('');
  }
  function openReportReconcile(entry) {
    state.pendingReportKey = entry.reportKey;
    document.querySelector('#report-reconcile-summary').innerHTML = `<b>${entry.item || '未命名销售'}</b><div class="meta" style="margin-top:8px">${entry.date || '未填写日期'} · 销售额 ${money(entry.amount)} · 成本 ${money(entry.cost)} · ${entry.reason}</div>`;
    document.querySelector('#report-reconcile-date').value = entry.date || today();
    document.querySelector('#report-reconcile-item').value = entry.item || '';
    document.querySelector('#report-reconcile-amount').value = Number(entry.amount || 0);
    document.querySelector('#report-reconcile-cost').value = Number(entry.cost || 0);
    document.querySelector('#report-reconcile-profit').value = Number(entry.profit || 0);
    document.querySelector('#report-reconcile-kind').value = 'equipment';
    updateReconcileTargets();
    document.querySelector('#report-reconcile-dialog').showModal();
  }
  function reconcileReportSale(entry, kind, targetId, patch = {}) {
    const raw = { ...entry, ...patch };
    ['source', 'sourceStatus', 'reason', 'reportKey', 'store', 'storeIndex'].forEach(key => delete raw[key]);
    removeReportSale(entry);
    if (kind === 'equipment') {
      const bundle = reconcileOptions(kind).find(option => String(option.id) === String(targetId));
      if (!bundle) throw new Error('未找到选择的装备分项。');
      data.l.unshift({ ...raw, type: '出售', bundleId: bundle.id, autoKind: 'reconciled-sale' });
    } else if (kind === 'part') {
      const part = submarineData.parts.find(item => String(item.id) === String(targetId));
      if (!part) throw new Error('未找到选择的潜水艇部件。');
      submarineSales.unshift({ ...raw, partId: part.id, item: part.n });
    } else {
      const suite = submarineSuites.find(item => String(item.id) === String(targetId));
      if (!suite) throw new Error('未找到选择的潜水艇套装。');
      submarineSuiteSales.unshift({ ...raw, suiteId: suite.id, item: '潜水艇整套 ' + suiteLabel(suite) });
    }
  }
  function bindOverviewReportActions() {
    document.querySelectorAll('[data-report-view]').forEach(button => button.onclick = () => {
      const entry = findReportSale(button.dataset.reportView); if (entry) openReportRecord(entry);
    });
    document.querySelectorAll('[data-report-reconcile]').forEach(button => button.onclick = () => {
      const entry = findReportSale(button.dataset.reportReconcile); if (entry) openReportReconcile(entry);
    });
    document.querySelectorAll('[data-report-delete]').forEach(button => button.onclick = () => {
      const entry = findReportSale(button.dataset.reportDelete); if (!entry || !confirm('删除这条待核对销售记录？此操作会影响总览统计。')) return;
      try { removeReportSale(entry); save(); openOverviewSales(state.overviewPeriod, state.overviewSelectedMonth); renderHome(); } catch (error) { alert(error.message || '删除失败。'); }
    });
  }

  const guideMaterials = () => {
    if (state.basicCategory === 'crystals') return data.m.filter(isCrystal);
    if (state.basicCategory === 'equipment') return equipmentBaseMaterials();
    if (state.basicCategory === 'submarine') return submarineBaseMaterials().filter(showSubmarineGuideMaterial);
    if (state.basicCategory === 'leve') return leveBaseMaterials();
    if (state.basicCategory === 'scrip') return craftScripExchangeMaterials();
    return [];
  };
  const craftScripRoutesFor = (uid, ticket = null) => craftScripExchanges().filter(route => String(route.itemId) === String(uid) && (!ticket || route.ticket === ticket));
  const craftScripExchangeMaterials = ticket => {
    const ids = new Set(craftScripExchanges().filter(route => !ticket || route.ticket === ticket).map(route => String(route.itemId)));
    return data.m.filter(material => ids.has(String(material.uid))).sort((left, right) => Number(left.uid) - Number(right.uid));
  };
  const craftScripManualRoutes = () => craftScripManualExchanges.map(route => normalizeCraftScripExchange(route, true)).filter(Boolean);
  const findCraftScripMaterial = value => {
    const query = String(value || '').trim();
    if (!query) return null;
    const lower = query.toLowerCase();
    const material = data.m.find(item => String(item.uid) === query || item.n.toLowerCase() === lower);
    if (material) return material;
    const indexed = itemIndex().find(([uid, name]) => String(uid) === query || String(name).toLowerCase() === lower);
    return indexed ? { uid: String(indexed[0]), n: indexed[1] } : null;
  };
  const refreshCraftScripConfig = () => {
    ensureCraftScripMaterials();
    invalidatePlans();
    invalidateGuideIndexes();
    save();
  };
  const craftJobName = recipe => {
    const raw = Number(recipe?.j);
    const key = Number.isFinite(raw) && raw < 9 ? raw + 9 : raw;
    return jobNames['职业 ' + key] || '待核验职业';
  };
  const craftScripCollectibleCandidates = ticket => {
    const minimumLevel = Number(craftScrips.tickets?.[ticket]?.minimumCollectableLevel || 0);
    return (craftScrips.collectables || []).filter(spec => spec.ticket === ticket && spec.active !== false &&
      (!minimumLevel || Number(spec.level || 0) >= minimumLevel) && (!spec.scope || spec.scope === 'regular' || spec.scope === '常规'));
  };
  const craftScripCandidateTickets = ['orange', 'purple'];
  const craftScripCandidateCosts = ticket => craftScripCollectibleCandidates(ticket).map(craftScripCollectibleCost);
  const craftScripSimulations = window.CraftScripSimulator.readCache(localStorage);
  let activeCraftScripSimulations = 0;
  let craftScripSimulationTimer = null;
  let craftScripQueueStarted = false;
  let craftScripGuideFocusedField = null;
  const craftScripSimulationRequest = (spec, recipe) => {
    const recipeId = craftSimulatorRecipeId(recipe?.id);
    const ratings = (spec.ratings || []).map(Number);
    const target = Math.min(...ratings.filter((rating, index) =>
      rating > 0 && Number(spec.payouts?.[index]) === Number(spec.maxPayout)));
    const output = Number(recipe?.y || 1);
    const job = Number(recipe?.j) - 8;
    if (!recipeId || !Number.isInteger(target) || target <= 0 || job < 0 || job > 7 || !Number.isInteger(job)) return null;
    const scheme = equipmentSchemeFor('770');
    const attributes = scheme === 2
      ? { level: 100, craftsmanship: 5690, control: 5418, craft_points: 649 }
      : { level: 100, craftsmanship: 5620, control: 5080, craft_points: 649 };
    return { recipeId, itemId: Number(spec.itemId), job, output, target, attributes };
  };
  const craftScripSimulationKey = request => JSON.stringify(request);
  const craftScripCollectibleCost = spec => {
    const recipe = recipeCandidatesFor(spec.itemId)[0];
    const timed = timeCostSettings.enabled && timeCostSettings.craftScripEnabled;
    const guideMacro = timed ? craftScripMacros[spec.ticket]?.[spec.itemId] : null;
    const request = timed && !guideMacro ? craftScripSimulationRequest(spec, recipe) : null;
    const simulation = request ? craftScripSimulations.get(craftScripSimulationKey(request)) : null;
    const baseRows = recipe ? submarineCraftInputBreakdown(spec.itemId) : [];
    const hourlyRate = Number(timeCostSettings.hourlyRate || 0);
    const getQualityPrice = (uid, quality) => {
      const { recorded, market } = equipmentSaleDirectCandidates(uid, quality, true);
      const adopted = recorded.price > 0 ? recorded : market;
      const name = quality.toUpperCase();
      return { unit: adopted.price, choice: {
        key: recorded.price > 0 ? 'recorded-purchase' : adopted.price > 0 ? 'market' : 'pending',
        label: recorded.price > 0 ? `${name} 采购记录` : adopted.price > 0 ? `${name} 市场采购` : `待补 ${name} 价格`
      } };
    };
    const availablePlan = simulation?.plan;
    const plan = availablePlan?.ingredients.every(item => baseRows.reduce((count, row) =>
      count + (Number(row.uid) === item.uid ? row.batchQuantity : 0), 0) === item.amount) ? availablePlan : null;
    const quotes = new Map((plan?.ingredients || []).map(({ uid }) => [uid, {
      hq: getQualityPrice(uid, 'hq'), nq: getQualityPrice(uid, 'nq')
    }]));
    const selected = plan && window.CraftScripSimulator.cheapestPlan(plan,
      new Map([...quotes].map(([uid, { hq, nq }]) => [uid, { hq: hq.unit, nq: nq.unit }])), hourlyRate);
    const macro = guideMacro || selected?.macro;
    const makeRow = (row, quality, count, { unit, choice }) => {
      const quantity = row.quantity * count / row.batchQuantity;
      return { ...row, quality, choice, unit, quantity, batchQuantity: count, total: unit * quantity, batchTotal: unit * count };
    };
    const remainingHq = new Map(selected?.hqCounts);
    const rows = baseRows.flatMap(row => {
      if (guideMacro?.hqIngredients.includes(row.uid)) {
        return [makeRow(row, 'hq', row.batchQuantity, getQualityPrice(row.uid, 'hq'))];
      }
      if (!selected || !quotes.has(row.uid)) return [row];
      const unused = remainingHq.get(row.uid) || 0;
      const count = Math.min(unused, row.batchQuantity);
      remainingHq.set(row.uid, unused - count);
      const parts = [];
      if (count) parts.push(makeRow(row, 'hq', count, quotes.get(row.uid).hq));
      if (row.batchQuantity > count) parts.push(makeRow(row, 'nq', row.batchQuantity - count, quotes.get(row.uid).nq));
      return parts;
    });
    const missing = [];
    if (!recipe) missing.push('缺少配方');
    if (!Number(spec.maxPayout || 0)) missing.push('缺少最高档回报');
    if (recipe && !rows.length) missing.push('缺少制作素材');
    rows.filter(row => row.quality === 'hq' && !(row.unit > 0))
      .forEach(row => missing.push(`等待 HQ ${materialName(row.uid)}价格`));
    if (rows.some(row => !row.quality && !(row.unit > 0))) missing.push('等待材料价格');
    const batchMaterial = rows.length && rows.every(row => row.unit > 0)
      ? rows.reduce((sum, row) => sum + row.batchTotal, 0) : null;
    const simulationStatus = !timed || macro ? '' : simulation?.error || (!request ? '缺少模拟资料'
      : plan ? '已有达标宏，等待 HQ 垫料或 NQ 配料报价' : availablePlan ? '配方用量与模拟资料不一致'
        : simulation ? '正在后台模拟' : '等待后台模拟');
    if (simulationStatus) missing.push(simulationStatus);
    const seconds = macro?.seconds || 0;
    const batchLabor = seconds * hourlyRate / 3600;
    const batchCost = !missing.length ? batchMaterial + batchLabor : null;
    const yieldCount = Math.max(1, Number(spec.outputQuantity || spec.yield || recipe?.y || 1));
    const payout = Number(spec.maxPayout || 0);
    const unitCost = batchCost == null ? null : timed ? batchCost / yieldCount : craftedUnitComparisonCost(batchCost / yieldCount);
    return { ...spec, recipe, rows, timed, seconds, request, simulation, simulationStatus, macro, initialQuality: selected?.initialQuality,
      batchMaterial, batchLabor, batchCost, yieldCount, unitCost, payout, perScrip: unitCost != null && payout > 0 ? unitCost / payout : null, ready: !missing.length, reason: missing.join('；'), job: spec.job || craftJobName(recipe) };
  };
  const viewingCraftScripGuide = () => state.page === 'guide' && state.guideView !== 'detail' && state.basicCategory === 'scrip';
  function refreshCraftScripSimulationGuide() {
    if (!viewingCraftScripGuide()) return;
    const root = document.querySelector('#guide');
    const active = document.activeElement;
    if (active && root.contains(active) && active.matches('input, textarea, select')) {
      if (active !== craftScripGuideFocusedField) {
        craftScripGuideFocusedField = active;
        active.addEventListener('blur', () => {
          if (craftScripGuideFocusedField === active) craftScripGuideFocusedField = null;
          setTimeout(refreshCraftScripSimulationGuide, 0);
        }, { once: true });
      }
      return;
    }
    const open = ['.craft-scrip-catalog', '.craft-scrip-manual-panel'].filter(selector => root.querySelector(selector)?.open);
    renderGuide();
    for (const selector of open) {
      const details = root.querySelector(selector);
      if (details) details.open = true;
    }
  }
  function startCraftScripSimulation(itemId, request) {
    const key = craftScripSimulationKey(request);
    if (craftScripSimulations.has(key)) return;
    const pending = { running: true };
    craftScripSimulations.set(key, pending);
    activeCraftScripSimulations++;
    const refresh = () => {
      if (document.querySelector('#bundle-detail-dialog')?.open &&
          document.querySelector('[data-scrip-simulation-item]')?.dataset.scripSimulationItem === String(itemId)) {
        openCraftScripCollectibleDetail(itemId);
      }
      refreshCraftScripSimulationGuide();
    };
    const recordPlan = plan => {
      if (!window.CraftScripSimulator.validPlan(plan, request.target)) return;
      pending.plan = plan;
      window.CraftScripSimulator.writeCache(localStorage, key, { plan });
    };
    Promise.resolve().then(() => window.CraftScripSimulator.solve(request, plan => {
      recordPlan(plan);
      refresh();
    })).then(recordPlan, error => {
      if (!pending.plan) pending.error = String(error?.message || '后台模拟失败').slice(0, 240);
    }).finally(() => {
      pending.running = false;
      if (!pending.plan && !pending.error) pending.error = '后台模拟未取得可计费的达标宏';
      if (pending.error) window.CraftScripSimulator.writeCache(localStorage, key, { error: pending.error });
      activeCraftScripSimulations--;
      refresh();
      scheduleCraftScripSimulation();
    });
  }
  function scheduleCraftScripSimulation() {
    if (!timeCostSettings.enabled || !timeCostSettings.craftScripEnabled) {
      craftScripQueueStarted = false;
      return;
    }
    if (viewingCraftScripGuide()) craftScripQueueStarted = true;
    if (!craftScripQueueStarted || activeCraftScripSimulations || craftScripSimulationTimer != null) return;
    craftScripSimulationTimer = setTimeout(() => {
      craftScripSimulationTimer = null;
      if (!timeCostSettings.enabled || !timeCostSettings.craftScripEnabled || activeCraftScripSimulations) return;
      const groups = craftScripCandidateTickets.map(craftScripCandidateCosts);
      // Give both tickets an initial result, then try the lowest material-cost candidates first.
      const candidates = groups.flatMap(group => group
        .filter(detail => detail.request && !detail.simulation)
        .map(detail => ({ detail, hasQuote: group.some(row => row.ready) })));
      candidates.sort((a, b) => Number(a.hasQuote) - Number(b.hasQuote)
        || (a.detail.batchMaterial ?? Infinity) / a.detail.yieldCount / a.detail.payout
          - (b.detail.batchMaterial ?? Infinity) / b.detail.yieldCount / b.detail.payout);
      const next = candidates[0]?.detail;
      if (!next) {
        craftScripQueueStarted = false;
        return;
      }
      startCraftScripSimulation(next.itemId, next.request);
      refreshCraftScripSimulationGuide();
    }, 150);
  }
  const lowestCraftScripCollectible = candidates => candidates
    .filter(spec => spec.ready && Number(spec.perScrip) > 0)
    .sort((left, right) => left.perScrip - right.perScrip)[0] || null;
  // 工票兑换价不是市场价：由该票种当前最低成本收藏品换算为 Gil。
  const equipmentBaseMaterials = () => {
    const cacheKey = [state.equipmentCombatTier, state.equipmentGatheringTier].join('|');
    const cached = guideIndexCache.equipment.get(cacheKey);
    if (cached) return data.m.filter(material => cached.has(String(material.uid)));
    const required = new Set();
    const activeTypes = new Set([state.equipmentCombatTier, state.equipmentGatheringTier].filter(Boolean));
    data.r.filter(item => activeTypes.has(item.t)).forEach(item => {
      baseIngredients(item).forEach(({ material }) => { if (material && !isCrystal(material)) required.add(String(material.uid)); });
    });
    guideIndexCache.equipment.set(cacheKey, required);
    return data.m.filter(material => required.has(String(material.uid))).sort((left, right) => Number(left.uid) - Number(right.uid));
  };
  const submarineCatalogIds = () => {
    if (guideIndexCache.catalog) return guideIndexCache.catalog;
    const ids = new Set(), visiting = new Set();
    const visit = uid => {
      uid = String(uid); if (visiting.has(uid)) return;
      visiting.add(uid);
      const node = recipeCandidatesFor(uid)[0];
      if (node) for (let index = 0; index < node.a.length; index += 2) { const child = Number(node.a[index]); if (child > 0) { ids.add(String(child)); visit(child); } }
      visiting.delete(uid);
    };
    (submarineData.parts || []).forEach(part => visit(part.id));
    guideIndexCache.catalog = ids;
    return ids;
  };
  const equipmentCatalogIds = () => {
    const ids = new Set();
    Object.values(baseMaterials.b || {}).forEach(inputs => {
      for (let index = 0; index < inputs.length; index += 2) {
        const uid = Number(inputs[index]); if (uid > 0) ids.add(String(uid));
      }
    });
    return ids;
  };
  // 索引声明超出实际配方范围时只记录待维护项，绝不据此扩充推荐材料目录。
  const sourceScopeAudit = () => {
    const equipment = equipmentCatalogIds(), submarine = submarineCatalogIds(), warnings = [];
    Object.entries(materialSources).forEach(([uid, source]) => {
      if (source.equipmentKinds?.length && !equipment.has(String(uid))) warnings.push({ uid: String(uid), name: source.name, scope: 'equipment' });
      if ((source.nativeSubmarineKinds?.length || source.submarineKinds?.length || source.npc) && !submarine.has(String(uid))) warnings.push({ uid: String(uid), name: source.name, scope: 'submarine' });
    });
    return warnings;
  };
  const materialSourceAudit = sourceScopeAudit();
  const verifiedClassificationAudit = () => {
    const equipment = equipmentCatalogIds(), submarine = submarineCatalogIds();
    const entries = [...new Set([...equipment, ...submarine])].map(uid => {
      const source = materialSources[uid] || {}, fallback = baseMaterials.k?.[uid] || '常规采集品';
      const equipmentKind = source.verified?.equipment || source.equipmentKinds?.[0] || fallback;
      const submarineKind = source.verified?.submarine || source.nativeSubmarineKinds?.[0] || source.submarineKinds?.[0] || (equipmentKind === '神典石材料' ? '军票兑换' : equipmentKind === '灵砂' ? '限时采集品' : equipmentKind);
      return { uid, name: source.name || data.m.find(item => String(item.uid) === uid)?.n || uid, equipment: equipment.has(uid) ? equipmentKind : null, submarine: submarine.has(uid) ? submarineKind : null, verified: Boolean(source.verified), sources: source.verified?.sources || [], status: source.verified ? '已核验' : '待核验' };
    });
    return { scopeWarnings: materialSourceAudit, verified: entries.filter(entry => entry.verified), pending: entries.filter(entry => !entry.verified) };
  };
  window.FF14_MATERIAL_SOURCE_AUDIT = verifiedClassificationAudit();
  if (materialSourceAudit.length) console.warn('材料来源索引存在未被配方引用的待维护项：', materialSourceAudit);
  const submarineBaseMaterials = () => {
    const cached = guideIndexCache.submarine;
    if (cached) return data.m.filter(material => cached.has(String(material.uid)) && !isCrystal(material)).sort((left, right) => Number(left.uid) - Number(right.uid));
    const parts = new Set((submarineData.parts || []).map(part => String(part.id)));
    const required = new Set([...submarineCatalogIds()].filter(uid => {
      if (parts.has(String(uid))) return false;
      const material = data.m.find(item => String(item.uid) === String(uid));
      const isMarketableIntermediate = Boolean(
        material && recipeCandidatesFor(uid).length &&
        (marketReferencePrice(material) > 0 || directPurchaseAverage(material) > 0)
      );
      // 配方叶子、已有来源分类的半成品，以及实际被潜水艇配方使用且可市场采购的半成品均可进入推荐名录。
      // 不能遍历全部来源索引，否则会把装备专用材料错误加入潜水艇。
      return Boolean(npcCandidate(uid) || materialSources[String(uid)]?.nativeSubmarineKinds?.length || materialSources[String(uid)]?.submarineKinds?.length || exchangeRoutesFor(uid).length || !recipeNodeFor(uid) || isMarketableIntermediate);
    }));
    // 薰衣草与风茄虽不是船体配方的叶子材料，却是兑换采购的必要凭证。
    // 将它们纳入同一名录，用户可从材料行记录当次凭证价格。
    voucherCarrierIds.forEach(uid => required.add(String(uid)));
    guideIndexCache.submarine = required;
    return data.m.filter(material => required.has(String(material.uid)) && !isCrystal(material)).sort((left, right) => Number(left.uid) - Number(right.uid));
  };
  const submarineNpcMaterials = () => Object.values(npcMaterialByUid())
    .map(spec => data.m.find(material => String(material.uid) === spec.uid))
    .filter(material => material && recommendedNpcMaterial(material))
    .sort((left, right) => Number(left.uid) - Number(right.uid));
  const submarineNpcComparisons = () => Object.values(npcMaterialByUid()).map(spec => npcComparison(spec.uid)).filter(Boolean).sort((left, right) => Number(left.uid) - Number(right.uid));
  const materialMembership = material => {
    const uid = String(material.uid), cached = guideIndexCache.membership.get(uid);
    if (cached) return cached;
    const labels = [];
    if (equipmentBaseMaterials().some(item => String(item.uid) === String(material.uid))) labels.push('装备推荐材料');
    if (submarineBaseMaterials().some(item => String(item.uid) === String(material.uid)) || npcCandidate(material)) labels.push('潜水艇推荐材料');
    if (leveBaseMaterials().some(item => String(item.uid) === String(material.uid))) labels.push('理符推荐材料');
    if (craftScripRoutesFor(material.uid).length) labels.push('工票材料');
    guideIndexCache.membership.set(uid, labels);
    return labels;
  };
  const sourceKinds = (material, scope) => {
    const source = materialSources[String(material.uid)] || {};
    const verified = source.verified?.[scope];
    const kinds = scope === 'equipment' ? source.equipmentKinds || [] : source.nativeSubmarineKinds || source.submarineKinds || [];
    return [verified, ...kinds].filter(Boolean);
  };
  // 分类由同步后的基础素材索引明确给出；旧数据或外部新增材料才回退到常规采集品。
  const basicKind = material => craftScripRoutesFor(material.uid).length
    ? '能工巧匠工票兑换'
    : sourceKinds(material, 'equipment')[0] || baseMaterials.k?.[String(material.uid)] || '常规采集品';
  const godstoneMaterialsForTier = tier => {
    if (!['770', '750'].includes(String(tier))) return [];
    const ids = new Set();
    data.r.filter(recipe => String(recipe.t) === String(tier)).forEach(recipe => {
      baseIngredients(recipe).forEach(({ material }) => {
        if (material && basicKind(material) === '神典石材料') ids.add(String(material.uid));
      });
    });
    return data.m.filter(material => ids.has(String(material.uid))).sort((left, right) => Number(left.uid) - Number(right.uid));
  };
  // 潜水艇推荐材料按业务约定的单一主分类显示；同一物品的其它获取途径保留为备注。
  const submarineKindPriority = ['NPC 购买材料', '常规采集品', '军票兑换', '薰衣草/风茄兑换', '天穹票兑换', '限时采集品', '怪物掉落', '潜水艇携带材料'];
  const submarineKind = material => {
    return submarineSourceChoice(material).kind;
  };
  const submarineSourceStatus = material => npcCandidate(material) || sourceKinds(material, 'submarine').length || baseMaterials.k?.[String(material.uid)] || material.hqHelperTrade ? '已确认来源' : '待确认来源';
  const otherSearchResults = query => {
    const value = String(query || '').trim().toLowerCase();
    if (!value) return [];
    const current = data.m.filter(material => String(material.uid).includes(value) || String(material.n || '').toLowerCase().includes(value));
    const indexed = itemIndex()
      .filter(([uid, name]) => String(uid).includes(value) || String(name).toLowerCase().includes(value))
      .slice(0, 100)
      .map(([uid, n]) => data.m.find(material => String(material.uid) === String(uid)) || { id: 'other-' + uid, uid: String(uid), n, c: 0, mp: 0, u: '' });
    return [...new Map([...current, ...indexed].map(material => [String(material.uid), material])).values()];
  };
  const watchEscape = window.MarketWatch.escapeHtml;
  const watchCategories = () => [...window.MarketWatch.builtInCategories, ...watchSettings.customCategories];
  const watchScopeKey = () => window.MarketWatch.scopeKey(watchSettings.marketScope);
  const watchScopeLabel = () => window.MarketWatch.scopeLabel(watchSettings.marketScope, watchWorldCatalog);
  const watchWorlds = () => watchWorldCatalog.find(row => row.name === watchSettings.marketScope.dataCenter)?.worlds || [];
  let watchCraftDetail = null;
  let watchCraftRequest = null;
  let watchCraftGeneration = 0;
  const watchCraftJobs = { 8: '刻木匠', 9: '锻铁匠', 10: '铸甲匠', 11: '雕金匠', 12: '制革匠', 13: '裁衣匠', 14: '炼金术士', 15: '烹饪师' };
  const watchCraftName = uid => {
    const known = materialName(uid);
    return known.startsWith('未知材料 ') ? itemIndex().find(row => String(row[0]) === String(uid))?.[1] || `物品 ID ${uid}` : known;
  };
  const watchCraftCache = new Map(), watchCraftQueue = [], watchCraftQueued = new Set(), watchCraftInFlight = new Set(), watchCraftListControllers = new Set();
  const watchCraftMarketQuoteKey = 'ff14-watch-craft-market-quotes';
  const watchCraftMarketQuotes = readAuxiliaryMarketQuotes(watchCraftMarketQuoteKey);
  let watchCraftListGeneration = 0, watchCraftActive = 0;
  const watchCraftIngredientIds = recipes => [...new Set(recipes.flatMap(recipe => recipe.ingredients.filter((_, index) => index % 2 === 0).map(String)))];
  function watchCraftEffectivePrices(ingredientIds) {
    const prices = {};
    for (const uid of ingredientIds) {
      const material = data.m.find(row => String(row.uid) === uid);
      const purchase = material ? purchaseAverage(material) : 0;
      const quote = watchCraftMarketQuotes.get(uid);
      if (purchase > 0) prices[uid] = { price: purchase, source: '采购均价' };
      else if (quote?.price > 0) prices[uid] = { price: quote.price, source: quote.status === 'ok' ? '市场均价（含税）'
        : retainedQuoteNote(new Date(quote.quotedAt).toLocaleString('zh-CN')) };
    }
    return prices;
  }
  const watchCraftPrices = () => watchCraftEffectivePrices(watchCraftDetail.ingredientIds);
  function watchCraftEntry(uid) {
    uid = String(uid);
    if (!watchCraftCache.has(uid)) {
      const local = recipeCandidatesFor(uid).concat(levequestRecipes.recipes?.[uid] || []);
      const recipes = window.MarketWatch.normalizeCraftRecipes(local);
      watchCraftCache.set(uid, { recipes: recipes.length ? recipes : null, recipeChecked: Boolean(recipes.length), status: 'pending' });
    }
    return watchCraftCache.get(uid);
  }
  function watchCraftListQuote(entry) {
    if (!entry?.recipes?.length) return null;
    const prices = watchCraftEffectivePrices(watchCraftIngredientIds(entry.recipes));
    const index = window.MarketWatch.cheapestCraftRecipeIndex(entry.recipes, prices);
    return window.MarketWatch.quoteCraftRecipe(entry.recipes[index], prices);
  }
  const watchSubmarinePart = uid => (submarineData.parts || []).find(part => String(part.id) === String(uid));
  const watchCraftMarketUrl = ids => `https://universalis.app/api/v2/China/${ids.join(',')}?listings=999&entries=0`;
  async function refreshWatchCraftMarketPrices(ingredientIds, signal, isCurrent) {
    const needsMarket = ingredientIds.filter(uid => {
      const material = data.m.find(row => String(row.uid) === uid);
      return !(material && purchaseAverage(material) > 0);
    });
    let failed = false;
    for (let index = 0; index < needsMarket.length && isCurrent(); index += 50) {
      const ids = needsMarket.slice(index, index + 50), checkedAt = Date.now();
      let items = {};
      try {
        const response = await fetch(watchCraftMarketUrl(ids), { signal });
        if (!response.ok) throw new Error(`原料行情 HTTP ${response.status}`);
        const payload = await response.json();
        items = payload.items || (payload.itemID ? { [String(payload.itemID)]: payload } : {});
      } catch { failed = true; }
      if (signal.aborted || !isCurrent()) break;
      for (const uid of ids) {
        const previous = watchCraftMarketQuotes.get(uid);
        if (Number(previous?.checkedAt || 0) > checkedAt) continue;
        const listings = items[uid]?.listings;
        const average = window.MarketWatch.summarizeListings(validMarketListings(listings)).average;
        if (average > 0) watchCraftMarketQuotes.set(uid, { price: marketComparisonCost(average), status: 'ok', quotedAt: Date.now(), checkedAt });
        else {
          if (!Array.isArray(listings)) failed = true;
          if (previous) watchCraftMarketQuotes.set(uid, { ...previous, status: Array.isArray(listings) ? 'no-listings' : 'error', checkedAt });
        }
      }
      saveAuxiliaryMarketQuotes(watchCraftMarketQuoteKey, watchCraftMarketQuotes);
    }
    return failed;
  }
  function queueWatchCraftQuotes(uids) {
    for (const uid of uids) {
      if (watchSubmarinePart(uid)) continue;
      const entry = watchCraftEntry(uid);
      if ((entry.recipeChecked && !entry.recipes?.length || entry.status !== 'pending') || watchCraftQueued.has(uid) || watchCraftInFlight.has(uid)) continue;
      watchCraftQueued.add(uid); watchCraftQueue.push(String(uid));
    }
    pumpWatchCraftQuotes();
  }
  function pumpWatchCraftQuotes() {
    while (watchCraftActive < 3 && watchCraftQueue.length) {
      const uid = watchCraftQueue.shift(), entry = watchCraftEntry(uid);
      watchCraftQueued.delete(uid);
      if (!watchSettings.items[uid] || entry.status !== 'pending') continue;
      watchCraftActive++; watchCraftInFlight.add(uid);
      loadWatchCraftQuote(uid, entry).finally(() => {
        watchCraftActive--; watchCraftInFlight.delete(uid);
        if (state.page === 'watch') queueWatchCraftQuotes(watchSortedItems().map(([itemUid]) => itemUid));
        else pumpWatchCraftQuotes();
      });
    }
  }
  async function loadWatchCraftQuote(uid, entry) {
    const controller = new AbortController(), generation = watchCraftListGeneration;
    watchCraftListControllers.add(controller);
    try {
      if (!entry.recipeChecked) {
        const response = await fetch(garlandItemSourceUrl(uid), { signal: controller.signal });
        if (!response.ok) throw new Error(`配方 HTTP ${response.status}`);
        const item = (await response.json())?.item;
        const recipes = window.MarketWatch.normalizeCraftRecipes(item?.craft);
        if (generation !== watchCraftListGeneration) return;
        entry.recipes = recipes; entry.recipeChecked = true;
        if (rememberGarlandIcon(uid, item)) renderWatchMarketState();
      }
      const failed = entry.recipes?.length && await refreshWatchCraftMarketPrices(watchCraftIngredientIds(entry.recipes),
        controller.signal, () => generation === watchCraftListGeneration && Boolean(watchSettings.items[uid]));
      if (generation !== watchCraftListGeneration || !watchSettings.items[uid]) return;
      entry.status = failed ? 'error' : 'ok';
      renderWatchMarketState();
    } catch (error) {
      if (controller.signal.aborted || generation !== watchCraftListGeneration) return;
      entry.status = 'error';
      renderWatchMarketState();
    } finally { watchCraftListControllers.delete(controller); }
  }
  function invalidateWatchCraftQuotes() {
    watchCraftListGeneration++;
    watchCraftListControllers.forEach(controller => controller.abort());
    watchCraftQueue.length = 0; watchCraftQueued.clear();
    watchCraftCache.forEach(entry => { entry.status = 'pending'; });
  }
  function renderWatchCraftDetail() {
    const detail = watchCraftDetail, dialog = document.querySelector('#watch-craft-dialog');
    if (!detail || !dialog?.open) return;
    const body = dialog.querySelector('#watch-craft-body'), recipes = detail.recipes || [];
    dialog.querySelector('#watch-craft-title').textContent = `${watchCraftName(detail.uid)}制作配方`;
    if (detail.loading) { body.innerHTML = '<p class="sub">正在读取配方与中国区汇总原料行情…</p>'; return; }
    if (!recipes.length) {
      body.innerHTML = `<p class="status">${watchEscape(detail.error || '未找到该物品的制作配方。')}</p><button type="button" class="btn secondary" id="watch-craft-retry">重新查询配方</button>`;
      body.querySelector('#watch-craft-retry').onclick = () => refreshWatchCraftDetail();
      return;
    }
    const prices = watchCraftPrices();
    if (detail.recipeIndex == null) detail.recipeIndex = window.MarketWatch.cheapestCraftRecipeIndex(recipes, prices);
    const recipe = recipes[detail.recipeIndex] || recipes[0];
    const quote = window.MarketWatch.quoteCraftRecipe(recipe, prices);
    const recipeLabel = row => `${watchCraftJobs[row.job] || '制作职业待核对'} · ${row.level ? row.level + ' 级' : '等级待核对'} · 产出 ${row.yield} 个`;
    body.innerHTML = `<p class="sub">制作价按中国区四大区汇总的原料行情计算。原料品质通用，成品 HQ 品质不保证。优先使用采购均价，否则从低价起取最多 999 个单位的挂单计算市场均价，加计 5% 比较税费。</p>
      ${recipes.length > 1 ? `<label class="watch-craft-selector">制作配方<select id="watch-craft-recipe">${recipes.map((row, index) => `<option value="${index}" ${index === detail.recipeIndex ? 'selected' : ''}>${watchEscape(recipeLabel(row))}</option>`).join('')}</select></label>` : `<p class="meta">${watchEscape(recipeLabel(recipe))}</p>`}
      <div class="table-wrap watch-craft-table"><table class="ledger"><thead><tr><th>原料</th><th>每批用量</th><th>采用单价</th><th>来源</th><th>合价</th></tr></thead><tbody>${quote.rows.map(row => `<tr><td class="label">${itemLabelMarkup(row.uid, watchEscape(watchCraftName(row.uid)))}</td><td>${row.quantity}</td><td>${row.unitPrice === null ? '待补价' : money(row.unitPrice)}</td><td>${watchEscape(row.source)}</td><td>${row.total === null ? '—' : money(row.total)}</td></tr>`).join('')}</tbody><tfoot><tr><th colspan="4">每批材料总价（产出 ${recipe.yield} 个）</th><th>${quote.batchTotal === null ? '待补价' : money(quote.batchTotal)}</th></tr><tr><th colspan="4">每件材料制作价</th><th>${quote.unitTotal === null ? '待补价' : money(quote.unitTotal)}</th></tr></tfoot></table></div>
      ${quote.missing.length ? `<p class="status">缺少原料价格：${watchEscape(quote.missing.map(watchCraftName).join('、'))}。${detail.marketFailed ? '中国区原料行情请求失败，请稍后重试。' : '中国区暂无有效挂单。'}</p>` : ''}
      <div class="modal-actions">${craftSimulatorLink(recipe.id)}<button type="button" class="btn secondary" id="watch-craft-refresh">重新查询原料行情</button></div>`;
    body.querySelector('#watch-craft-recipe')?.addEventListener('change', event => { detail.recipeIndex = Number(event.target.value); renderWatchCraftDetail(); });
    body.querySelector('#watch-craft-refresh').onclick = () => refreshWatchCraftDetail();
  }
  async function refreshWatchCraftDetail() {
    const detail = watchCraftDetail, dialog = document.querySelector('#watch-craft-dialog');
    if (!detail || !dialog?.open) return;
    watchCraftRequest?.abort();
    const controller = new AbortController(), generation = ++watchCraftGeneration;
    watchCraftRequest = controller;
    detail.loading = true; detail.marketFailed = false; detail.error = null; detail.recipeIndex = null;
    renderWatchCraftDetail();
    try {
      let recipes = detail.recipes;
      if (!recipes) {
        const local = recipeCandidatesFor(detail.uid).concat(levequestRecipes.recipes?.[detail.uid] || []);
        if (local.length) recipes = window.MarketWatch.normalizeCraftRecipes(local);
        if (!recipes?.length) {
          const response = await fetch(`https://www.garlandtools.org/db/doc/item/en/3/${encodeURIComponent(detail.uid)}.json`, { signal: controller.signal });
          if (!response.ok) throw new Error(`配方查询失败（HTTP ${response.status}）。`);
          recipes = window.MarketWatch.normalizeCraftRecipes((await response.json())?.item?.craft);
        }
      }
      if (generation !== watchCraftGeneration || !dialog.open) return;
      detail.recipes = recipes;
      if (!recipes.length) { detail.recipes = null; detail.error = '未找到该物品的制作配方。'; detail.loading = false; renderWatchCraftDetail(); return; }
      detail.ingredientIds = watchCraftIngredientIds(recipes);
      detail.marketFailed = await refreshWatchCraftMarketPrices(detail.ingredientIds, controller.signal,
        () => generation === watchCraftGeneration && dialog.open);
      if (generation !== watchCraftGeneration || !dialog.open) return;
      detail.loading = false; renderWatchCraftDetail(); renderWatchMarketState();
    } catch (error) {
      if (generation !== watchCraftGeneration || !dialog.open) return;
      detail.loading = false; detail.error = error.message || '配方查询失败。'; renderWatchCraftDetail();
    }
  }
  function openWatchCraftDetail(uid) {
    const part = watchSubmarinePart(uid);
    if (part) return openSubmarineDetail(part);
    if (!window.FF14_ITEM_INDEX) loadItemIndex();
    let dialog = document.querySelector('#watch-craft-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog'); dialog.id = 'watch-craft-dialog';
      dialog.innerHTML = '<div class="modal"><div class="header"><div><div class="meta">价格监控 · 制作详情</div><h2 id="watch-craft-title"></h2></div><button type="button" class="btn secondary" id="watch-craft-close">关闭</button></div><div id="watch-craft-body"></div></div>';
      document.body.append(dialog);
      dialog.querySelector('#watch-craft-close').onclick = () => dialog.close();
      dialog.addEventListener('close', () => { watchCraftGeneration++; watchCraftRequest?.abort(); watchCraftRequest = null; watchCraftDetail = null; });
    }
    watchCraftDetail = { uid: String(uid), recipes: null, recipeIndex: null, ingredientIds: [] };
    if (!dialog.open) dialog.showModal();
    refreshWatchCraftDetail();
  }
  async function loadWatchWorldCatalog() {
    if (watchWorldCatalogLoading || watchWorldCatalogFetched) return;
    watchWorldCatalogLoading = true;
    try {
      const [dataCentersResponse, worldsResponse] = await Promise.all([
        fetch('https://universalis.app/api/v2/data-centers'),
        fetch('https://universalis.app/api/v2/worlds')
      ]);
      if (!dataCentersResponse.ok || !worldsResponse.ok) throw new Error('服务器目录获取失败');
      const dataCenters = await dataCentersResponse.json(), worlds = await worldsResponse.json();
      const catalog = window.MarketWatch.normalizeWorldCatalog(dataCenters, worlds);
      if (!catalog.some(row => row.worlds.length)) throw new Error('服务器目录为空');
      watchWorldCatalog = catalog;
      localStorage.setItem(watchWorldCatalogKey, JSON.stringify({ dataCenters, worlds }));
      watchWorldCatalogFetched = true;
      if (watchSettings.marketScope.worldId && !watchWorlds().some(row => row.id === watchSettings.marketScope.worldId)) {
        changeWatchScope({ dataCenter: watchSettings.marketScope.dataCenter, worldId: null });
      } else renderWatchMarketState();
    } catch {
      watchWorldCatalogFetched = true;
      renderWatchMarketState();
    } finally { watchWorldCatalogLoading = false; }
  }
  function changeWatchScope(scope) {
    const next = window.MarketWatch.normalizeScope(scope);
    if (window.MarketWatch.scopeKey(next) === watchScopeKey()) return;
    watchSettings.marketScope = next;
    watchRefreshGeneration += 1;
    watchRefreshControllers.forEach(controller => controller.abort());
    pendingWatchIds.clear();
    state.watchPendingScopeRefresh = Boolean(state.watchRefreshing);
    state.watchError = '';
    watchSnapshots = {};
    watchPersistSettings();
    renderWatch();
    if (!state.watchRefreshing) return refreshWatchMarket(false);
  }
  const watchCategoryName = id => watchCategories().find(category => category.id === id)?.name || '其他';
  const watchMaterial = uid => data.m.find(material => String(material.uid) === String(uid));
  const watchPriorityRank = { high: 0, medium: 1, low: 2 };
  const watchPriorityLabel = { high: '高', medium: '中', low: '低' };
  const watchQualityLabel = { all: '全部', hq: 'HQ', nq: 'NQ' };
  const watchTrendLabel = { up: '上升', down: '下降', flat: '持平', insufficient: '数据不足' };
  const watchSortedItems = () => Object.entries(watchSettings.items)
    .filter(([, item]) => state.watchCategory === 'overview' || item.categoryId === state.watchCategory)
    .sort(([leftUid, left], [rightUid, right]) => watchPriorityRank[left.priority] - watchPriorityRank[right.priority] || left.order - right.order || Number(leftUid) - Number(rightUid));
  const watchSave = () => { localStorage.setItem(watchStorageKey, JSON.stringify(watchSettings)); save(); };
  const watchPersistSettings = () => {
    try {
      localStorage.setItem(watchStorageKey, JSON.stringify(watchSettings));
      state.watchSettingsSaveError = false;
    } catch {
      state.watchSettingsSaveError = true;
    }
  };
  const updateWatchBadge = () => {
    const badge = document.querySelector('.watch-nav-count');
    if (!badge) return;
    const unread = watchSettings.alerts.filter(item => !item.read).length;
    badge.hidden = unread === 0;
    badge.textContent = unread > 99 ? '99+' : String(unread);
  };
  const showWatchToast = alerts => {
    if (!alerts.length) return;
    let toast = document.querySelector('#watch-toast');
    if (!toast) { toast = document.createElement('div'); toast.id = 'watch-toast'; toast.className = 'watch-toast'; toast.setAttribute('role', 'alert'); document.body.append(toast); }
    const first = alerts[0], name = watchMaterial(first.uid)?.n || first.uid;
    toast.innerHTML = '<strong>价格监控提醒</strong><span></span><button type="button" class="btn secondary">查看</button>';
    toast.querySelector('span').textContent = `${first.scopeLabel || '中国区汇总'} · ${name} ${first.kind === 'below' ? '低于' : '高于'}阈值：${money(first.price)}${alerts.length > 1 ? `；另有 ${alerts.length - 1} 项` : ''}`;
    toast.querySelector('button').onclick = () => { state.page = 'watch'; render(); toast.remove(); };
    clearTimeout(state.watchToastTimer);
    state.watchToastTimer = setTimeout(() => toast.remove(), 10000);
  };
  const watchPersistSnapshots = () => {
    try { watchSnapshots.__scopeKey = watchScopeKey(); localStorage.setItem(watchSnapshotStorageKey, JSON.stringify(watchSnapshots)); }
    catch { /* 行情缓存不属于账本；存储空间不足时仍保留本次会话结果。 */ }
  };
  const watchSnapshotFresh = snapshot => snapshot?.status === 'ok' && Number(snapshot.sourceUpdatedAt) > 0 && Date.now() - snapshot.sourceUpdatedAt >= -5 * 60 * 1000 && Date.now() - snapshot.sourceUpdatedAt < 24 * 60 * 60 * 1000;
  const watchPeriodNames = { week: '近 7 天', month: '近一个月', today: '当天', yesterday: '昨天' };
  const watchPeriodSales = snapshot => window.MarketWatch.salesForPeriod(snapshot?.history, state.watchSalePeriod);
  const watchSparkline = (periodSales, direction) => {
    const coordinates = window.MarketWatch.sparkline(periodSales?.complete ? periodSales.points.map(point => point.price) : []);
    if (!coordinates) return '<span class="watch-no-chart">成交不足</span>';
    const stroke = direction === 'up' ? '#b5423a' : direction === 'down' ? '#187453' : '#80929c';
    return `<svg class="watch-sparkline" viewBox="0 0 112 28" role="img" aria-label="${watchPeriodNames[state.watchSalePeriod]}成交价走势"><polyline points="${coordinates}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  };
  const marketListingRowsMarkup = (rows, scope = null) => {
    const listings = rows.length ? rows.map(row => {
      const name = window.MarketWatch.listingWorldName(row, watchWorldCatalog, scope);
      return `<div><span>${watchEscape(name)} · ${row.hq ? 'HQ' : 'NQ'} · ${watchEscape(row.retainerName || '雇员')}</span><b>${money(row.pricePerUnit)} × ${row.quantity}</b></div>`;
    }).join('') : '<span>当前品质暂无挂单</span>';
    return `<div class="watch-market-detail-list">${listings}</div>`;
  };
  const watchMarketDetails = snapshot => {
    return `<strong>当前挂单明细 · ${watchEscape(watchScopeLabel())}</strong>${watchSnapshotFresh(snapshot) ? '' : '<div class="watch-error">以下是过期或刷新失败前的快照，请勿据此交易。</div>'}${marketListingRowsMarkup(snapshot?.listings || [], watchSettings.marketScope)}<small>最低价为挂单原价，均价按最低价起最多 999 个单位加权，不含税。</small>`;
  };
  const watchSalesChart = (uid, periodSales) => {
    const title = `${watchEscape(watchMaterial(uid)?.n || uid)} · ${watchEscape(watchScopeLabel())} · ${watchPeriodNames[state.watchSalePeriod]}成交历史`;
    if (!periodSales) return `<strong>${title}</strong><p>成交历史待刷新。</p>`;
    if (!periodSales.complete) return `<strong>${title}</strong><p class="watch-error">历史不完整，无法准确计算该时段的成交价和数量。</p>`;
    const points = periodSales.points, prices = points.map(point => point.price).filter(value => value !== null);
    if (!prices.length) return `<strong>${title}</strong><p>该时段暂无成交记录。</p>`;
    const left = 54, right = 474, top = 25, bottom = 177, width = right - left, height = bottom - top;
    const low = Math.min(...prices), high = Math.max(...prices), spread = high - low || 1;
    const maxUnits = Math.max(1, ...points.map(point => point.units));
    const x = index => left + index * width / Math.max(1, points.length - 1);
    const priceY = value => high === low ? top + height / 2 : bottom - (value - low) / spread * height;
    const unitsY = value => bottom - value / maxUnits * height;
    const priceSegments = [], current = [];
    points.forEach((point, index) => {
      if (point.price === null) { if (current.length) priceSegments.push(current.splice(0)); }
      else current.push(`${x(index).toFixed(1)},${priceY(point.price).toFixed(1)}`);
    });
    if (current.length) priceSegments.push(current);
    const priceLines = priceSegments.map(segment => segment.length > 1 ? `<polyline points="${segment.join(' ')}"/>` : '').join('');
    const priceDots = points.map((point, index) => point.price === null ? '' : `<circle cx="${x(index).toFixed(1)}" cy="${priceY(point.price).toFixed(1)}" r="2.8"/>`).join('');
    const unitsLine = points.map((point, index) => `${x(index).toFixed(1)},${unitsY(point.units).toFixed(1)}`).join(' ');
    const tickIndexes = [...new Set([0, Math.floor((points.length - 1) / 4), Math.floor((points.length - 1) / 2), Math.floor((points.length - 1) * 3 / 4), points.length - 1])];
    const ticks = tickIndexes.map(index => `<text x="${x(index).toFixed(1)}" y="201" text-anchor="middle">${watchEscape(points[index].label)}</text>`).join('');
    const hitWidth = width / points.length;
    const hits = points.map((point, index) => `<rect x="${(x(index) - hitWidth / 2).toFixed(1)}" y="${top}" width="${hitWidth.toFixed(1)}" height="${height}" fill="transparent"><title>${watchEscape(point.key)} · 成交价 ${point.price === null ? '—' : money(point.price)} · 成交数量 ${moneyFormatter.format(point.units)} 件</title></rect>`).join('');
    return `<strong>${title}</strong><div class="watch-chart-summary"><span>成交均价 ${money(periodSales.averageSalePrice)}</span><span>成交数量 ${moneyFormatter.format(periodSales.units)} 件</span></div><div class="watch-chart-legend"><span class="price">成交价（G／件）</span><span class="units">成交数量（件）</span></div><svg class="watch-chart" viewBox="0 0 528 214" role="img" aria-label="${title}，蓝线为成交价，橙线为成交数量">` +
      `<line class="watch-chart-grid" x1="${left}" x2="${right}" y1="${top}" y2="${top}"/><line class="watch-chart-grid" x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}"/>` +
      `<text x="4" y="${top + 4}">${moneyFormatter.format(Math.round(high))}</text><text x="4" y="${bottom + 4}">${moneyFormatter.format(Math.round(low))}</text><text x="482" y="${top + 4}">${moneyFormatter.format(maxUnits)}</text><text x="482" y="${bottom + 4}">0</text>` +
      `<g class="watch-chart-price">${priceLines}${priceDots}</g><polyline class="watch-chart-units" points="${unitsLine}"/>${points.map((point, index) => `<circle class="watch-chart-unit-dot" cx="${x(index).toFixed(1)}" cy="${unitsY(point.units).toFixed(1)}" r="2.6"/>`).join('')}${ticks}${hits}</svg><small>悬停图中时间点可查看成交价与数量；无成交时价格线留空。</small>`;
  };
  function renderWatch() {
    const root = document.querySelector('#watch');
    if (!root) return;
    if (!watchWorldCatalogFetched && !watchWorldCatalogLoading) loadWatchWorldCatalog();
    state.watchDeferredRender = false;
    state.watchComposing = false;
    if (Object.keys(watchSettings.items).length && !window.FF14_ITEM_ICON_INDEX) loadItemIconIndex();
    const categories = watchCategories();
    if (state.watchCategory !== 'overview' && !categories.some(category => category.id === state.watchCategory)) state.watchCategory = 'overview';
    if (state.watchAddCategory && !categories.some(category => category.id === state.watchAddCategory)) state.watchAddCategory = 'other';
    const itemRows = watchSortedItems();
    const pending = watchSettings.alerts.filter(alert => !alert.read);
    root.innerHTML = `<div class="header watch-header"><div><div class="meta">${watchEscape(watchScopeLabel())} · 本机监控</div><div class="guide-help-heading"><h1>价格监控</h1>${guideHelpMarkup('watch-page-help', '查看价格监控说明', ['最低价与均价为当前挂单原价；成交数据按所选时段展示，市场走向仍依据近 7 天成交历史，不是价格预测。应用打开期间每 30 分钟检查一次。'])}</div></div><div class="watch-header-actions"><button class="btn secondary" id="watch-refresh" ${state.watchRefreshing ? 'disabled' : ''}>${state.watchRefreshing ? '刷新中…' : '刷新行情'}</button><button class="btn secondary" id="watch-manage-categories">管理分类</button></div></div>
      <div class="watch-category-tabs" role="tablist" aria-label="监控分类"><button class="btn secondary ${state.watchCategory === 'overview' ? 'active' : ''}" data-watch-category="overview">全部总览 <small>${Object.keys(watchSettings.items).length}</small></button>${categories.map(category => `<button class="btn secondary ${state.watchCategory === category.id ? 'active' : ''}" data-watch-category="${watchEscape(category.id)}">${watchEscape(category.name)} <small>${Object.values(watchSettings.items).filter(item => item.categoryId === category.id).length}</small></button>`).join('')}</div>
      ${pending.length ? `<div class="watch-alerts" role="status"><b>价格提醒 · ${pending.length}</b><span>${pending.slice(-3).reverse().map(alert => `${watchEscape(alert.scopeLabel || '中国区汇总')} · ${watchEscape(watchMaterial(alert.uid)?.n || alert.uid)} ${alert.kind === 'below' ? '低于' : '高于'}阈值：${money(alert.price)}`).join('；')}</span><button type="button" class="btn secondary" id="watch-read-alerts">标记已读</button></div>` : ''}
      ${state.watchError ? `<p class="watch-error" role="status">${watchEscape(state.watchError)}</p>` : ''}
      ${state.watchSettingsSaveError ? '<p class="watch-error" role="status">监控设置未能保存，当前页面仍会按所选范围刷新。</p>' : ''}
      <div class="watch-layout"><aside class="watch-search"><h2>添加监控物品</h2><label for="watch-add-category">加入分类</label><select id="watch-add-category">${categories.map(category => `<option value="${watchEscape(category.id)}" ${category.id === (state.watchAddCategory || (state.watchCategory === 'overview' ? 'other' : state.watchCategory)) ? 'selected' : ''}>${watchEscape(category.name)}</option>`).join('')}</select><label for="watch-search-input">搜索物品名称或 ID</label><input id="watch-search-input" type="search" autocomplete="off" value="${watchEscape(state.otherSearch)}" placeholder="输入物品名称或 ID"><div id="watch-search-results" class="watch-search-results"></div></aside>
      <section class="watch-list" aria-label="监控列表"><div class="watch-list-heading"><strong>${state.watchCategory === 'overview' ? '全部监控' : watchEscape(watchCategoryName(state.watchCategory))}</strong><div class="watch-heading-controls"><span>${itemRows.length} 项 · 重要程度高到低</span><label for="watch-data-center">大区</label><select id="watch-data-center" aria-label="大区"><option value="China" ${watchSettings.marketScope.dataCenter === 'China' ? 'selected' : ''}>中国区汇总</option>${window.MarketWatch.chinaDataCenters.map(name => `<option value="${watchEscape(name)}" ${watchSettings.marketScope.dataCenter === name ? 'selected' : ''}>${watchEscape(name)}</option>`).join('')}</select><label for="watch-world">服务器</label><select id="watch-world" aria-label="服务器" ${watchSettings.marketScope.dataCenter === 'China' || !watchWorlds().length ? 'disabled' : ''}><option value="" ${!watchSettings.marketScope.worldId ? 'selected' : ''}>${watchSettings.marketScope.dataCenter === 'China' ? '全部服务器' : '全大区'}</option>${watchWorlds().map(world => `<option value="${world.id}" ${watchSettings.marketScope.worldId === world.id ? 'selected' : ''}>${watchEscape(world.name)}</option>`).join('')}</select><label for="watch-sale-period">成交时段</label><select id="watch-sale-period" aria-label="成交时段">${Object.entries(watchPeriodNames).map(([value, name]) => `<option value="${value}" ${state.watchSalePeriod === value ? 'selected' : ''}>${name}</option>`).join('')}</select>${!watchWorlds().length && watchSettings.marketScope.dataCenter !== 'China' ? '<button type="button" class="btn secondary watch-retry-worlds" id="watch-retry-worlds">重试服务器目录</button>' : ''}</div></div>${itemRows.map(([uid, item]) => {
        const material = watchMaterial(uid), snapshot = watchSnapshots[uid], fresh = watchSnapshotFresh(snapshot);
        const part = watchSubmarinePart(uid);
        const craftEntry = part ? null : watchCraftEntry(uid);
        if (craftEntry?.recipeChecked || craftEntry?.status === 'error') fetchGarlandIcon(uid);
        const craftable = Boolean(part || craftEntry?.recipes?.length);
        const craftCost = part
          ? submarineCostPreview([part]).total
          : watchCraftListQuote(craftEntry)?.unitTotal;
        const craftPriceLabel = craftCost > 0 ? money(craftCost) : craftEntry?.status === 'pending' ? '计算中…' : '待补价';
        const minimum = snapshot?.minimum, average = snapshot?.average;
        const status = !snapshot ? (state.watchRefreshing ? '刷新中…' : '待刷新') : snapshot.status === 'error' ? '刷新失败' : !fresh ? '数据已过期' : minimum ? '' : '暂无挂单';
        const threshold = [item.below ? `低于 ${money(item.below)}` : '', item.above ? `高于 ${money(item.above)}` : ''].filter(Boolean).join(' ／ ');
        const sale = snapshot?.sales, periodSales = watchPeriodSales(snapshot);
        const salesAvailable = periodSales?.complete;
        return `<article class="watch-row" data-watch-row="${uid}"><div class="watch-identity">${craftable ? `<button type="button" class="watch-item-link" data-watch-craft="${uid}" aria-label="查看${watchEscape(material?.n || uid)}制作配方和价格">${itemLabelMarkup(uid, watchEscape(material?.n || uid))}</button>` : `<span class="watch-item-name">${itemLabelMarkup(uid, watchEscape(material?.n || uid))}</span>`}<div><span class="watch-priority watch-priority-${item.priority}">${watchPriorityLabel[item.priority]}重要</span> ${state.watchCategory === 'overview' ? `<span class="watch-category-tag">${watchEscape(watchCategoryName(item.categoryId))}</span>` : ''} <span class="watch-quality-tag">${watchQualityLabel[item.quality]}</span></div></div>
          <div class="watch-price watch-craft-price">${craftable ? `<small>${part && !submarineTimeEnabled() ? '材料成本' : '制作价'}</small><b>${craftPriceLabel}</b>` : ''}</div>
          <div class="watch-price"><small>最低挂单价</small><button type="button" class="watch-price-detail" data-watch-detail="${uid}" ${minimum ? '' : 'disabled'}>${minimum ? money(minimum) : '—'}</button></div><div class="watch-price"><small>挂单均价</small><button type="button" class="watch-price-detail" data-watch-detail="${uid}" ${average ? '' : 'disabled'}>${average ? money(average) : '—'}</button></div>
          <div class="watch-trend"><small>${watchPeriodNames[state.watchSalePeriod]}成交</small><div class="watch-sale-summary"><div class="watch-sale-values"><button type="button" data-watch-sales="${uid}" ${salesAvailable ? '' : 'disabled'} aria-label="${watchPeriodNames[state.watchSalePeriod]}成交均价"><span>均价 </span>${salesAvailable ? periodSales.averageSalePrice ? money(periodSales.averageSalePrice) : '—' : periodSales ? '历史不完整' : '待刷新'}</button><button type="button" data-watch-sales="${uid}" ${salesAvailable ? '' : 'disabled'} aria-label="${watchPeriodNames[state.watchSalePeriod]}成交数量"><span>数量 </span>${salesAvailable ? `${moneyFormatter.format(periodSales.units)} 件` : '—'}</button></div>${watchSparkline(periodSales, sale?.direction)}</div></div><div class="watch-direction"><small>近 7 天市场走向</small><span>价格 ${watchTrendLabel[sale?.direction] || '数据不足'} · 成交量 ${watchTrendLabel[sale?.salesDirection] || '数据不足'}</span><em>${status || (snapshot?.historyStatus === 'error' ? '成交历史刷新失败' : fresh ? '数据已更新' : '数据已过期')}</em></div>
          <div class="watch-actions"><span>${threshold ? `提醒：${threshold}` : '未设置提醒'}</span><small>采购均价：${material && purchaseAverage(material) ? money(purchaseAverage(material)) : '未采购'}</small><div><button type="button" class="btn secondary" data-watch-purchase="${uid}">记录采购</button><button type="button" class="btn secondary" data-watch-edit="${uid}">设置</button></div></div></article>`;
      }).join('') || '<div class="empty watch-empty">这个分类还没有监控物品。可在左侧搜索添加。</div>'}</section></div>`;
    root.querySelectorAll('[data-watch-category]').forEach(button => button.onclick = () => { state.watchCategory = button.dataset.watchCategory; state.watchAddCategory = state.watchCategory === 'overview' ? 'other' : state.watchCategory; renderWatch(); });
    root.querySelector('#watch-sale-period').onchange = event => { state.watchSalePeriod = event.target.value; renderWatch(); root.querySelector('#watch-sale-period')?.focus(); };
    root.querySelector('#watch-data-center').onchange = event => changeWatchScope({ dataCenter: event.target.value, worldId: null });
    root.querySelector('#watch-world').onchange = event => changeWatchScope({ dataCenter: watchSettings.marketScope.dataCenter, worldId: event.target.value || null });
    root.querySelector('#watch-retry-worlds')?.addEventListener('click', () => { watchWorldCatalogFetched = false; loadWatchWorldCatalog(); });
    root.querySelector('#watch-refresh').onclick = () => { invalidateWatchCraftQuotes(); renderWatch(); refreshWatchMarket(true); };
    root.querySelector('#watch-manage-categories').onclick = openWatchCategoryManager;
    root.querySelector('#watch-read-alerts')?.addEventListener('click', () => { watchSettings.alerts.forEach(alert => { alert.read = true; }); watchSave(); renderWatch(); updateWatchBadge(); });
    root.querySelector('#watch-add-category').onchange = event => { state.watchAddCategory = event.target.value; };
    const searchInput = root.querySelector('#watch-search-input');
    searchInput.oncompositionstart = () => { state.watchComposing = true; };
    searchInput.oncompositionend = event => { state.watchComposing = false; state.otherSearch = event.target.value; renderWatchSearchResults(); };
    // 只更新结果容器，不重建输入框；即使 Windows 输入法未送出 compositionend，也继续搜索。
    searchInput.oninput = event => { state.otherSearch = event.target.value; renderWatchSearchResults(); };
    searchInput.onblur = event => {
      state.watchComposing = false;
      // 从输入框移向搜索结果时，等结果按钮自己的点击处理完再重绘。
      if (event.relatedTarget?.closest?.('#watch-search-results')) return;
      if (!state.watchDeferredRender) return;
      state.watchDeferredRender = false;
      setTimeout(() => { if (state.page === 'watch' && document.activeElement?.id !== 'watch-search-input') renderWatch(); }, 0);
    };
    root.querySelectorAll('[data-watch-purchase]').forEach(button => button.onclick = () => { const material = watchMaterial(button.dataset.watchPurchase); if (material) openPurchaseManager(material); });
    root.querySelectorAll('[data-watch-craft]').forEach(button => button.onclick = () => openWatchCraftDetail(button.dataset.watchCraft));
    root.querySelectorAll('[data-watch-edit]').forEach(button => button.onclick = () => openWatchItemEditor(button.dataset.watchEdit));
    root.querySelectorAll('[data-watch-detail]').forEach(button => {
      const snapshot = watchSnapshots[button.dataset.watchDetail];
      const show = () => { clearTimeout(tradePopoverHideTimer); activeTradePopover = { anchor: button }; const popover = document.querySelector('#trade-market-popover'); popover.classList.remove('watch-chart-popover'); popover.innerHTML = watchMarketDetails(snapshot); popover.hidden = false; positionTradeMarketPopover(); };
      button.addEventListener('mouseenter', show); button.addEventListener('focus', show);
      button.addEventListener('mouseleave', () => hideTradeMarketPopover(true)); button.addEventListener('blur', () => hideTradeMarketPopover(true));
    });
    root.querySelectorAll('[data-watch-sales]').forEach(button => {
      const periodSales = watchPeriodSales(watchSnapshots[button.dataset.watchSales]);
      const show = () => { clearTimeout(tradePopoverHideTimer); activeTradePopover = { anchor: button }; const popover = document.querySelector('#trade-market-popover'); popover.classList.add('watch-chart-popover'); popover.innerHTML = watchSalesChart(button.dataset.watchSales, periodSales); popover.hidden = false; positionTradeMarketPopover(); };
      button.addEventListener('mouseenter', show); button.addEventListener('focus', show);
      button.addEventListener('mouseleave', () => hideTradeMarketPopover(true)); button.addEventListener('blur', () => hideTradeMarketPopover(true));
    });
    bindPageHelp(root);
    renderWatchSearchResults(); updateWatchBadge(); queueWatchCraftQuotes(itemRows.map(([uid]) => uid));
  }
  function renderWatchMarketState() {
    if (state.page !== 'watch') return;
    // 行情和图标异步回调不要替换正被输入法使用的搜索框。
    if (document.activeElement?.id === 'watch-search-input') { state.watchDeferredRender = true; return; }
    renderWatch();
  }
  function renderWatchSearchResults() {
    const container = document.querySelector('#watch-search-results');
    if (!container) return;
    const query = state.otherSearch.trim();
    if (query && !window.FF14_ITEM_INDEX && !state.itemIndexFailed) loadItemIndex();
    const results = otherSearchResults(query).slice(0, 30);
    container.innerHTML = query ? results.map(material => {
      const uid = String(material.uid), added = Boolean(watchSettings.items[uid]);
      return `<button type="button" class="watch-search-result" data-watch-add="${uid}" ${added ? 'disabled' : ''}>${itemLabelMarkup(uid, watchEscape(material.n))}<small>ID ${uid}${added ? ' · 已监控' : ''}</small></button>`;
    }).join('') || (state.itemIndexFailed ? '<div class="empty">道具索引加载失败。<button type="button" class="btn secondary" id="watch-retry-index">重试加载</button></div>' : `<div class="empty">${state.itemIndexLoading ? '正在加载物品索引…' : '未找到匹配物品'}</div>`) : '<p class="sub">搜索后点选物品加入监控清单。</p>';
    container.querySelector('#watch-retry-index')?.addEventListener('click', () => { state.itemIndexFailed = false; loadItemIndex(); renderWatchSearchResults(); });
    container.querySelectorAll('[data-watch-add]').forEach(button => button.onclick = () => {
      const uid = button.dataset.watchAdd, candidate = otherSearchResults(state.otherSearch).find(material => String(material.uid) === uid);
      if (!candidate || watchSettings.items[uid]) return;
      ensureTradeMaterial(candidate);
      watchSettings.items[uid] = { categoryId: document.querySelector('#watch-add-category')?.value || 'other', priority: 'medium', quality: 'all', below: null, above: null, order: Math.max(0, ...Object.values(watchSettings.items).map(item => item.order || 0)) + 1, alertStates: {} };
      if (!otherMaterialIds.map(String).includes(uid)) otherMaterialIds.push(uid);
      watchSave(); renderWatch(); refreshWatchMarket(false, [uid]);
    });
    if (query && !window.FF14_ITEM_ICON_INDEX) loadItemIconIndex();
  }
  function openWatchItemEditor(uid) {
    const item = watchSettings.items[uid];
    if (!item) return;
    const material = watchMaterial(uid);
    let dialog = document.querySelector('#watch-item-dialog');
    if (!dialog) { dialog = document.createElement('dialog'); dialog.id = 'watch-item-dialog'; document.body.append(dialog); }
    dialog.innerHTML = `<form class="modal watch-editor" id="watch-item-form" novalidate><div class="header"><div><div class="meta">价格监控 · ${watchEscape(material?.n || uid)}</div><h2>监控设置</h2></div><button type="button" class="btn secondary" data-watch-close>关闭</button></div>
      <label>分类<select id="watch-item-category">${watchCategories().map(category => `<option value="${watchEscape(category.id)}" ${category.id === item.categoryId ? 'selected' : ''}>${watchEscape(category.name)}</option>`).join('')}</select></label>
      <label>重要程度<select id="watch-item-priority"><option value="high" ${item.priority === 'high' ? 'selected' : ''}>高</option><option value="medium" ${item.priority === 'medium' ? 'selected' : ''}>中</option><option value="low" ${item.priority === 'low' ? 'selected' : ''}>低</option></select></label>
      <label>监控品质<select id="watch-item-quality"><option value="all" ${item.quality === 'all' ? 'selected' : ''}>全部</option><option value="hq" ${item.quality === 'hq' ? 'selected' : ''}>HQ</option><option value="nq" ${item.quality === 'nq' ? 'selected' : ''}>NQ</option></select></label>
      <div class="watch-threshold-fields"><label>低于此最低挂单价提醒（G）<input id="watch-item-below" type="number" min="1" step="1" value="${item.below || ''}" placeholder="不设置"></label><label>高于此最低挂单价提醒（G）<input id="watch-item-above" type="number" min="1" step="1" value="${item.above || ''}" placeholder="不设置"></label></div>
      <p class="sub">严格低于或高于才提醒；同一越界状态只提醒一次，回到范围内后可再次提醒。</p><p id="watch-item-error" class="status" role="alert" hidden></p>
      <div class="modal-actions"><button type="button" class="btn danger-button" id="watch-item-remove">移出监控</button><button type="submit" class="btn">保存设置</button></div></form>`;
    dialog.querySelector('[data-watch-close]').onclick = () => dialog.close();
    dialog.querySelector('#watch-item-remove').onclick = () => {
      if (!confirm(`把“${material?.n || uid}”移出价格监控？采购记录不会删除。`)) return;
      delete watchSettings.items[uid]; delete watchSnapshots[uid];
      watchSettings.alerts = watchSettings.alerts.filter(alert => alert.uid !== uid);
      const legacyIndex = otherMaterialIds.map(String).indexOf(uid);
      if (legacyIndex >= 0) otherMaterialIds.splice(legacyIndex, 1);
      watchPersistSnapshots(); watchSave(); dialog.close(); renderWatch();
    };
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      const rawBelow = dialog.querySelector('#watch-item-below').value.trim(), rawAbove = dialog.querySelector('#watch-item-above').value.trim();
      const below = rawBelow ? Number(rawBelow) : null, above = rawAbove ? Number(rawAbove) : null;
      const valid = value => value === null || Number.isSafeInteger(value) && value > 0;
      const error = dialog.querySelector('#watch-item-error');
      if (!valid(below) || !valid(above) || below && above && below >= above) { error.textContent = '阈值须为正整数，且低于阈值必须小于高于阈值。'; error.hidden = false; return; }
      const quality = dialog.querySelector('#watch-item-quality').value;
      const alertDefinitionChanged = item.quality !== quality || item.below !== below || item.above !== above;
      item.categoryId = dialog.querySelector('#watch-item-category').value;
      item.priority = dialog.querySelector('#watch-item-priority').value;
      item.quality = quality; item.below = below; item.above = above;
      if (alertDefinitionChanged) item.alertStates = {};
      if (watchSnapshots[uid]?.quality !== quality) delete watchSnapshots[uid];
      watchPersistSnapshots(); watchSave(); dialog.close(); renderWatch();
      if (!watchSnapshots[uid] || alertDefinitionChanged) refreshWatchMarket(false, [uid]);
    };
    dialog.showModal();
  }
  function openWatchCategoryManager() {
    let dialog = document.querySelector('#watch-category-dialog');
    if (!dialog) { dialog = document.createElement('dialog'); dialog.id = 'watch-category-dialog'; document.body.append(dialog); }
    const redraw = () => {
      dialog.innerHTML = `<div class="modal watch-editor"><div class="header"><div><div class="meta">价格监控</div><h2>管理分类</h2></div><button type="button" class="btn secondary" data-watch-close>关闭</button></div><p class="sub">内置分类不能改名或删除。自建分类在全部监控物品中共用。</p>
        <div class="watch-category-manager">${watchCategories().map(category => `<div class="watch-category-manager-row"><span>${watchEscape(category.name)} <small>${Object.values(watchSettings.items).filter(item => item.categoryId === category.id).length} 项</small></span>${category.id.startsWith('custom-') ? `<button type="button" class="btn secondary" data-watch-rename="${watchEscape(category.id)}">改名</button><button type="button" class="btn danger-button" data-watch-delete-category="${watchEscape(category.id)}">删除</button>` : '<small>内置</small>'}</div>`).join('')}</div>
        <form id="watch-category-add" class="watch-category-add"><label>新分类名称<input id="watch-category-name" maxlength="24" autocomplete="off" placeholder="例如：家具原料"></label><button class="btn">新增分类</button></form><p id="watch-category-error" class="status" role="alert" hidden></p></div>`;
      dialog.querySelector('[data-watch-close]').onclick = () => dialog.close();
      const error = message => { const node = dialog.querySelector('#watch-category-error'); node.textContent = message; node.hidden = false; };
      const unique = (name, excludeId = null) => !watchCategories().some(category => category.name === name && category.id !== excludeId);
      dialog.querySelector('#watch-category-add').onsubmit = event => {
        event.preventDefault(); const name = dialog.querySelector('#watch-category-name').value.trim();
        if (!name || !unique(name)) return error('请输入不重复的分类名称。');
        watchSettings.customCategories.push({ id: 'custom-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), name });
        watchSave(); redraw(); renderWatch();
      };
      dialog.querySelectorAll('[data-watch-rename]').forEach(button => button.onclick = () => {
        const category = watchSettings.customCategories.find(row => row.id === button.dataset.watchRename);
        const name = prompt('修改分类名称', category?.name)?.trim().slice(0, 24);
        if (name === undefined) return;
        if (!name || !unique(name, category.id)) return error('请输入不重复的分类名称。');
        category.name = name; watchSave(); redraw(); renderWatch();
      });
      dialog.querySelectorAll('[data-watch-delete-category]').forEach(button => button.onclick = () => {
        const category = watchSettings.customCategories.find(row => row.id === button.dataset.watchDeleteCategory);
        if (!category || !confirm(`删除分类“${category.name}”？该分类中的物品会转入“其他”，监控阈值、重要程度和采购记录保留。`)) return;
        watchSettings.customCategories.splice(watchSettings.customCategories.indexOf(category), 1);
        Object.values(watchSettings.items).forEach(item => { if (item.categoryId === category.id) item.categoryId = 'other'; });
        if (state.watchCategory === category.id) state.watchCategory = 'other';
        watchSave(); redraw(); renderWatch();
      });
    };
    redraw(); dialog.showModal();
  }
  async function refreshWatchMarket(manual = false, requestedIds = null) {
    const ids = (requestedIds || Object.keys(watchSettings.items)).filter(uid => watchSettings.items[uid]);
    if (!ids.length) { if (manual) { state.watchError = '请先添加监控物品。'; renderWatchMarketState(); } return; }
    if (state.watchRefreshing) { if (requestedIds) requestedIds.forEach(uid => pendingWatchIds.add(uid)); return; }
    const generation = watchRefreshGeneration;
    const marketKey = watchScopeKey(), marketLabel = watchScopeLabel();
    const marketPath = encodeURIComponent(window.MarketWatch.scopePath(watchSettings.marketScope));
    state.watchRefreshing = true; state.watchError = '';
    renderWatchMarketState();
    const failures = [], newAlerts = [];
    const request = async (url, timeoutMs = 15000) => {
      let lastError;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (generation !== watchRefreshGeneration) throw new Error('行情范围已切换');
        const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), timeoutMs);
        watchRefreshControllers.add(controller);
        try { const response = await fetch(url, { signal: controller.signal }); if (!response.ok) throw new Error(`HTTP ${response.status}`); return await response.json(); }
        catch (error) { lastError = error; if (generation !== watchRefreshGeneration) throw error; if (!attempt) await new Promise(resolve => setTimeout(resolve, 450)); }
        finally { clearTimeout(timeout); watchRefreshControllers.delete(controller); }
      }
      throw lastError;
    };
    try {
      for (let index = 0; index < ids.length; index += 20) {
        if (generation !== watchRefreshGeneration) return;
        const batch = ids.slice(index, index + 20), path = batch.join(',');
        let current = null;
        try { current = await request(`https://universalis.app/api/v2/${marketPath}/${path}?listings=999&entries=0`); }
        catch { if (generation !== watchRefreshGeneration) return; failures.push(...batch); batch.forEach(uid => { if (watchSnapshots[uid]) watchSnapshots[uid].status = 'error'; }); continue; }
        if (generation !== watchRefreshGeneration) return;
        const historyItems = {};
        for (let historyIndex = 0; historyIndex < batch.length; historyIndex += 5) {
          const historyBatch = batch.slice(historyIndex, historyIndex + 5);
          try {
            const history = await request(`https://universalis.app/api/v2/history/${marketPath}/${historyBatch.join(',')}?entriesWithin=2678400&entriesToReturn=10000`, 30000);
            Object.assign(historyItems, history.items || (history.itemID ? { [String(history.itemID)]: history } : {}));
          } catch { /* 保留有效挂单；成交历史沿用旧快照并标记刷新失败。 */ }
          if (generation !== watchRefreshGeneration) return;
        }
        const currentItems = current.items || (current.itemID ? { [String(current.itemID)]: current } : {});
        for (const uid of batch) {
          const body = currentItems[uid], item = watchSettings.items[uid];
          if (!item) continue;
          if (!body) { failures.push(uid); if (watchSnapshots[uid]) watchSnapshots[uid].status = 'error'; continue; }
          const now = Date.now(), listing = window.MarketWatch.summarizeListings((body.listings || []).map(row => ({ ...row,
            worldID: row.worldID || body.worldID || watchSettings.marketScope.worldId,
            worldName: row.worldName || body.worldName || ''
          })), item.quality);
          const historyBody = historyItems[uid], entries = historyBody?.entries || [];
          const history = historyBody ? window.MarketWatch.aggregateSalesHistory(entries, item.quality, now, entries.length >= 10000) : (watchSnapshots[uid]?.quality === item.quality ? watchSnapshots[uid]?.history : null);
          const trendStart = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000 - 13 * 86400000;
          const trendTruncated = historyBody && entries.length >= 10000 && history.oldestTimestamp > trendStart;
          const sales = historyBody ? window.MarketWatch.summarizeSales(entries, item.quality, now, trendTruncated) : (watchSnapshots[uid]?.sales || window.MarketWatch.summarizeSales([], item.quality, now, true));
          const worldTimes = Object.values(body.worldUploadTimes || {}).map(Number).filter(Number.isFinite);
          const sourceUpdatedAt = Number(body.lastUploadTime) || (worldTimes.length ? Math.max(...worldTimes) : 0);
          watchSnapshots[uid] = { ...listing, sales, history, quality: item.quality, updatedAt: now, sourceUpdatedAt, status: 'ok', historyStatus: historyBody ? 'ok' : 'error' };
          if (historyBody && listing.minimum && watchSnapshotFresh(watchSnapshots[uid])) {
            const transition = window.MarketWatch.alertTransition(item, listing.minimum, marketKey);
            (item.alertStates ||= {})[marketKey] = transition.state;
            if (transition.alert) {
              const alert = { uid, kind: transition.alert, price: listing.minimum, at: now, read: false, scopeKey: marketKey, scopeLabel: marketLabel };
              watchSettings.alerts.push(alert); newAlerts.push(alert);
            }
          }
        }
      }
      if (generation !== watchRefreshGeneration) return;
      watchSettings.alerts = watchSettings.alerts.slice(-100);
      state.watchError = failures.length ? `${failures.length} 项行情刷新失败，已保留原快照：${failures.map(uid => watchMaterial(uid)?.n || uid).slice(0, 8).join('、')}${failures.length > 8 ? '等' : ''}` : '';
      watchPersistSettings(); watchPersistSnapshots(); updateWatchBadge(); showWatchToast(newAlerts);
    } finally {
      state.watchRefreshing = false;
      renderWatchMarketState();
      if (state.watchPendingScopeRefresh || generation !== watchRefreshGeneration) {
        state.watchPendingScopeRefresh = false;
        pendingWatchIds.clear();
        setTimeout(() => refreshWatchMarket(false), 0);
      } else if (pendingWatchIds.size) {
        const queued = [...pendingWatchIds]; pendingWatchIds.clear();
        setTimeout(() => refreshWatchMarket(false, queued), 0);
      }
    }
  }
  const basicMaterialSearchResults = query => {
    const value = String(query || '').trim().toLowerCase();
    if (!value) return [];
    const ranges = [
      { key: 'equipment', label: '装备推荐材料', materials: equipmentBaseMaterials(), kind: basicKind },
      { key: 'submarine', label: '潜水艇推荐材料', materials: submarineBaseMaterials().filter(showSubmarineGuideMaterial), kind: submarineGuideKind },
      { key: 'leve', label: '理符推荐材料', materials: leveBaseMaterials(), kind: leveGuideKind },
      { key: 'scrip', label: '工票材料', materials: craftScripExchangeMaterials(), kind: material => craftScripRoutesFor(material.uid).map(route => craftScripTicketLabel(route.ticket)).join('／') }
    ];
    return ranges.flatMap(range => range.materials
      .filter(material => String(material.uid).includes(value) || String(material.n || '').toLowerCase().includes(value))
      .map(material => ({ material, scope: range.key, scopeLabel: range.label, kind: range.kind(material) })))
      .sort((left, right) => Number(left.material.uid) - Number(right.material.uid));
  };
  const basicSearchCategoryKey = result => {
    if (result.scope === 'scrip') return '';
    if (result.scope === 'submarine' && result.kind === 'NPC 购买材料') return 'submarine-npc';
    return result.scope + '-' + result.kind;
  };
  let guideSearchHit = null;
  const guideSearchRow = (root, hit) => root.querySelector(`[data-guide-material-row="${hit.scope}:${hit.uid}"]`);
  const jumpToBasicMaterial = result => {
    state.basicCategory = result.scope;
    if (result.scope === 'scrip') state.craftScripTicket = craftScripRoutesFor(result.material.uid)[0]?.ticket || state.craftScripTicket;
    const categoryKey = basicSearchCategoryKey(result);
    if (categoryKey) state.guideCategories[categoryKey] = true;
    state.basicMaterialSearch = '';
    const hit = { scope: result.scope, uid: String(result.material.uid), expiresAt: Date.now() + 4000 };
    guideSearchHit = hit;
    renderGuide();
    requestAnimationFrame(() => {
      if (guideSearchHit !== hit) return;
      const row = guideSearchRow(document, hit);
      if (!row) return;
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    window.setTimeout(() => {
      if (guideSearchHit !== hit) return;
      guideSearchHit = null;
      guideSearchRow(document, hit)?.classList.remove('material-search-hit');
    }, 4000);
  };
  const recentlyRefreshedFood = new Map();
  const keepTargetedFoodQuote = uid => Date.now() - Number(recentlyRefreshedFood.get(String(uid)) || 0) < 5 * 60 * 1000;
  const canRefreshMarketMaterial = material => Boolean(material?.uid && !material.exchangeTicket
    && !material.marketExcluded && !isNonMarketSubmarineNode(material));
  const applyChinaMarketListings = (material, info, refreshedAt) => {
    const checkedAt = Date.now();
    material.marketCheckedAt = checkedAt;
    delete material.marketRefreshError;
    const previous = material.marketQualityMethod === EQUIPMENT_QUALITY_MARKET_METHOD ? material.marketReferenceQuotes : null;
    const quotes = marketReferenceQuotesForListings(info?.listings);
    if (quotes.any.price > 0) {
      const previousQuotedAt = Date.parse(material.u || '') || 0;
      const missing = [];
      for (const quality of ['any', 'hq', 'nq']) {
        if (quotes[quality].price > 0) quotes[quality].quotedAt = checkedAt;
        else if (previous?.[quality]?.price > 0) {
          missing.push(quality);
          quotes[quality] = { ...previous[quality], quotedAt: previous[quality].quotedAt || previousQuotedAt };
        }
      }
      material.marketQuoteMissing = missing;
      material.marketReferenceQuotes = quotes;
      material.marketQualityMethod = EQUIPMENT_QUALITY_MARKET_METHOD;
      material.mp = quotes.any.price;
      material.u = refreshedAt;
      material.marketStatus = 'listing-weighted';
      material.marketListings = validMarketListings(info.listings).slice(0, 10).map(listing => ({
        pricePerUnit: Number(listing.pricePerUnit), quantity: Number(listing.quantity), hq: Boolean(listing.hq),
        retainerName: String(listing.retainerName || ''), worldName: String(listing.worldName || '')
      }));
      return true;
    }
    material.marketStatus = info ? 'no-listings' : 'not-found';
    return false;
  };
  const recordMarketRefreshFailure = (material, reason) => {
    material.marketCheckedAt = Date.now();
    material.marketRefreshError = reason;
    material.marketStatus = 'stale';
  };
  const marketRefreshButtonLabel = idle => {
    if (!state.marketRefreshing) return idle;
    const progress = state.marketRetryProgress;
    if (progress) return `自动补刷 ${progress.done}/${progress.total}…`;
    return state.marketCheckingDataCenters ? '核验大区库存…' : '刷新中…';
  };
  function updateMarketRefreshButtons() {
    const buttons = [['#refresh-market', '统一刷新市场价'], ['#leve-refresh-market', '刷新材料价格'],
      ['#trade-refresh-market', '刷新市场参考'], ['[data-suite-market-refresh]', '刷新部件市场价']];
    for (const [selector, label] of buttons) {
      const button = document.querySelector(selector);
      if (!button) continue;
      button.disabled = state.marketRefreshing;
      button.textContent = marketRefreshButtonLabel(label);
      if (selector === '#refresh-market') button.classList.toggle('refreshing', state.marketRefreshing);
    }
  }
  let activeMarketRefresh = null;
  async function refreshMarket(manual = false, requestedMaterials = null) {
    if (activeMarketRefresh) {
      await activeMarketRefresh;
      if (!manual && !requestedMaterials) return;
      return refreshMarket(manual, requestedMaterials);
    }
    activeMarketRefresh = Promise.resolve().then(() => runMarketRefresh(requestedMaterials));
    try {
      await activeMarketRefresh;
    } finally {
      activeMarketRefresh = null;
    }
  }
  async function runMarketRefresh(requestedMaterials) {
    // 理符材料仅由当前方案或当前理符页显式传入，避免旧理符库遗留项继续参与全局市场请求。
    // NPC 材料也保留市场快照，才能在来源比价中与市场采购公平比较。
    const priorityFoodIds = new Set(Object.values(saleTimeFoodIds).map(String));
    const materials = [...new Map((requestedMaterials || data.m)
      .filter(material => canRefreshMarketMaterial(material) && (requestedMaterials || !material.leveMaterial))
      .map(material => [String(material.uid), material])).values()]
      .sort((left, right) => Number(priorityFoodIds.has(String(right.uid))) - Number(priorityFoodIds.has(String(left.uid))));
    if (!materials.length) return;
    window.materialRefreshRunning = true;
    state.marketRefreshing = true;
    state.marketRetryProgress = null;
    state.marketCheckingDataCenters = false;
    state.marketMessage = '';
    const refreshPage = state.page;
    try {
      updateMarketRefreshButtons();
      // HQ 与 NQ 都可作为通用品质材料来源；仅可能成为最低成本的材料才读取单独大区库存。
      const requestMarket = async (url, attempts = 2, timeoutMs = 15000) => {
        let lastError = null;
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          let timeout = null;
          try {
            const controller = new AbortController();
            timeout = setTimeout(() => controller.abort(), timeoutMs);
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) throw new Error(`市场请求失败（${response.status}）`);
            return await response.json();
          } catch (error) {
            lastError = error;
            if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 450));
          } finally {
            if (timeout) clearTimeout(timeout);
          }
        }
        throw lastError;
      };
      let activeChinaRequests = 0;
      const chinaWaiters = [];
      const requestChinaMarket = async (url, attempts, timeoutMs) => {
        if (activeChinaRequests >= 4) await new Promise(resolve => chinaWaiters.push(resolve));
        else activeChinaRequests++;
        try { return await requestMarket(url, attempts, timeoutMs); }
        finally {
          const next = chinaWaiters.shift();
          if (next) next();
          else activeChinaRequests--;
        }
      };
      const requestChinaBatch = async (batch, retry = false) => {
        if (batch.length > (retry ? 5 : 10)) {
          const middle = Math.ceil(batch.length / 2);
          const [left, right] = await Promise.all([requestChinaBatch(batch.slice(0, middle), retry), requestChinaBatch(batch.slice(middle), retry)]);
          return { items: { ...left.items, ...right.items }, failures: { ...left.failures, ...right.failures } };
        }
        try {
          const url = 'https://universalis.app/api/v2/China/' + batch.map(item => item.uid).join(',') + '?listings=999&entries=0';
          const body = await requestChinaMarket(url, !retry && batch.length === 1 ? 2 : 1, retry ? 8000 : 15000);
          const items = body.items || (body.itemID ? { [String(body.itemID)]: body } : {});
          const failures = Object.fromEntries((body.unresolvedItems || []).map(uid => [String(uid), '市场接口未识别该物品 ID']));
          batch.forEach(item => {
            const uid = String(item.uid);
            if (!items[uid] && !failures[uid]) failures[uid] = '市场接口未返回该物品';
            else if (items[uid] && !Array.isArray(items[uid].listings)) failures[uid] = '市场接口返回的挂单格式无效';
          });
          return { items, failures };
        } catch (error) {
          const reason = error.name === 'AbortError' ? '请求超时' : error.message || '请求失败';
          if (retry || batch.length === 1 || !/请求超时|\b(?:413|414|502|504)\b/.test(reason)) {
            return { items: {}, failures: Object.fromEntries(batch.map(item => [String(item.uid), reason])) };
          }
          const middle = Math.ceil(batch.length / 2);
          const [left, right] = await Promise.all([requestChinaBatch(batch.slice(0, middle)), requestChinaBatch(batch.slice(middle))]);
          return { items: { ...left.items, ...right.items }, failures: { ...left.failures, ...right.failures } };
        }
      };
      const quotedMaterials = new Map();
      const refreshMarketBatch = async (batch, retry) => {
        const { items: chinaItems, failures: chinaFailures } = await requestChinaBatch(batch, retry);
        const needsRetry = [];
        const refreshedAt = new Date().toLocaleString('zh-CN');
        batch.forEach(material => {
          if (keepTargetedFoodQuote(material.uid) && material.marketStatus === 'listing-weighted') return;
          if (chinaFailures[String(material.uid)]) {
            recordMarketRefreshFailure(material, chinaFailures[String(material.uid)]);
            needsRetry.push(material);
            return;
          }
          const info = chinaItems[String(material.uid)];
          if (applyChinaMarketListings(material, info, refreshedAt)) quotedMaterials.set(String(material.uid), material);
          if (material.marketStatus !== 'listing-weighted' || material.marketQuoteMissing?.length) needsRetry.push(material);
        });
        return needsRetry;
      };
      const checkMarketBatchDataCenters = async quotedBatch => {
        const refreshedAt = new Date().toLocaleString('zh-CN');
        const needsDataCenterCheck = (material, npcPrice) => {
          const reference = marketReferencePrice(material);
          const market = marketComparisonCost(reference);
          if (!(market > 0) || market >= npcPrice) return { required: false, reason: `中国区税后市场参考价 ${money(reference)} × 1.05 不低于 NPC ${money(npcPrice)}` };
          const costs = [];
          if (recipeCandidatesFor(material.uid).length) costs.push(Number(selfCraftUnitCost(material.uid) || 0));
          if (leveRecipeNode(material.uid)) costs.push(Number(leveRecipeUnitCost(material.uid, new Set(), false) || 0));
          const self = Math.min(...costs.filter(cost => cost > 0));
          if (Number.isFinite(self) && market >= self) return { required: false, reason: `中国区税后市场参考价 ${money(reference)} × 1.05 不低于自制配方 ${money(self)}` };
          return { required: true };
        };
        const candidateMaterials = quotedBatch.filter(material => {
          const npcPrices = [...new Set([
            Number(npcCandidate(material)?.price || 0),
            Number(leveSourceRecord(material.uid)?.npc?.price || 0)
          ].filter(price => price > 0))];
          const previous = material.marketNpcSnapshots;
          material.marketNpcSnapshots = Object.fromEntries(npcPrices.map(npcPrice => {
            const check = needsDataCenterCheck(material, npcPrice);
            const key = marketNpcSnapshotKey(npcPrice);
            const dataCenters = previous?.[key]?.dataCenters;
            return [key, check.required ? { status: 'pending-data-center', checkedAt: refreshedAt, dataCenters } : { status: 'not-required', checkedAt: refreshedAt, reason: check.reason, dataCenters }];
          }));
          return Object.values(material.marketNpcSnapshots).some(snapshot => snapshot.status === 'pending-data-center');
        });
        const candidateIds = candidateMaterials.map(material => material.uid).join(',');
        const dataCenters = candidateIds ? await Promise.all(CHINA_MARKET_DATA_CENTERS.map(async name => {
          try {
            const url = 'https://universalis.app/api/v2/' + encodeURIComponent(name) + '/' + candidateIds + '?listings=999&entries=0';
            const body = await requestMarket(url);
            const items = body.items || (body.itemID ? { [String(body.itemID)]: body } : {});
            // 只保留每件材料的计算结果，不同时持有四个大区的完整挂单响应。
            const summaries = Object.fromEntries(candidateMaterials.map(material => {
              const info = items[String(material.uid)];
              const quote = marketReferenceQuote(info?.listings, { chinaFiftyListingRule: false });
              const market = !info || !Array.isArray(info.listings) ? { status: 'error', reason: '市场接口未返回有效挂单数据', updatedAt: refreshedAt }
                : quote.price > 0
                ? { status: 'listing-weighted', price: quote.price, method: quote.method, weightedPrice: quote.weightedPrice, p25Price: quote.p25Price, quantity: quote.quantity, listingCount: quote.count, lowSample: quote.lowSample, updatedAt: refreshedAt }
                : { status: 'no-listings', quantity: 0, updatedAt: refreshedAt };
              const npc = Object.fromEntries(Object.entries(material.marketNpcSnapshots)
                .filter(([, snapshot]) => snapshot.status === 'pending-data-center')
                .map(([key]) => [key, { ...marketNpcSnapshot(info?.listings, Number(key)), updatedAt: refreshedAt }]));
              return [String(material.uid), { market, npc }];
            }));
            return { name, summaries };
          } catch (error) { return { name, error }; }
        })) : [];
        candidateMaterials.forEach(material => {
          const perDataCenter = {};
          dataCenters.forEach(dataCenter => {
            if (dataCenter.error) {
              const reason = dataCenter.error.name === 'AbortError' ? '请求超时' : dataCenter.error.message || '请求失败';
              const previous = material.marketDataCenters?.[dataCenter.name];
              perDataCenter[dataCenter.name] = { ...previous, status: 'error', reason, checkedAt: refreshedAt };
              return;
            }
            const market = dataCenter.summaries[String(material.uid)].market;
            const previous = material.marketDataCenters?.[dataCenter.name];
            perDataCenter[dataCenter.name] = previous?.price > 0 && market.status !== 'listing-weighted'
              ? { ...previous, status: market.status, reason: market.reason, checkedAt: refreshedAt } : market;
          });
          material.marketDataCenters = perDataCenter;
          Object.entries(material.marketNpcSnapshots).forEach(([key, snapshot]) => {
            if (snapshot.status !== 'pending-data-center') return;
            const npcPrice = Number(key);
            snapshot.status = 'checked';
            snapshot.dataCenters = Object.fromEntries(CHINA_MARKET_DATA_CENTERS.map(name => {
              const entry = perDataCenter[name];
              if (entry?.status === 'error') return [name, { eligibleQuantity: 0, ...snapshot.dataCenters?.[name], status: 'error', checkedAt: refreshedAt }];
              const summary = dataCenters.find(dataCenter => dataCenter.name === name)?.summaries?.[String(material.uid)];
              return [name, summary?.npc[key] || { ...marketNpcSnapshot(null, npcPrice), updatedAt: refreshedAt }];
            }));
          });
        });
      };
      let pending = materials;
      for (let round = 0; round < 2 && pending.length; round++) {
        const retry = round === 1;
        const batchSize = retry ? 20 : 30;
        const missing = [];
        if (retry) {
          state.marketRetryProgress = { done: 0, total: pending.length };
          updateMarketRefreshButtons();
        }
        for (let index = 0; index < pending.length; index += batchSize) {
          const batch = pending.slice(index, index + batchSize);
          missing.push(...await refreshMarketBatch(batch, retry));
          if (retry) {
            state.marketRetryProgress.done += batch.length;
            updateMarketRefreshButtons();
          }
          if (index + batchSize < pending.length) await new Promise(resolve => setTimeout(resolve, retry ? 250 : 140));
        }
        if (!retry) {
          pending = missing;
          if (pending.length) await new Promise(resolve => setTimeout(resolve, 450));
        }
      }
      state.marketRetryProgress = null;
      state.marketCheckingDataCenters = true;
      updateMarketRefreshButtons();
      invalidatePlans();
      const quoted = [...quotedMaterials.values()];
      for (let index = 0; index < quoted.length; index += 30) {
        await checkMarketBatchDataCenters(quoted.slice(index, index + 30));
      }
      invalidateNpcMaterials();
      ensureSubmarineMaterials();
      syncPurchaseCosts();
    } catch (error) {
      console.error('行情处理未完成', error);
      state.marketMessage = state.marketCheckingDataCenters ? '材料报价已更新，大区库存核验或成本更新未完成。' : '行情处理未完成，请重新刷新。';
    } finally {
      try {
        saveMaterialState();
      } catch (error) {
        console.error('材料行情保存失败', error);
        state.marketMessage = '本次报价仅在当前页面可用，未能保存到本地。';
      }
      if (!requestedMaterials) {
        try { localStorage.setItem('ff14-market-refreshed-at', String(Date.now())); }
        catch { /* 报价缓存和逐项刷新时间已单独保存。 */ }
      }
      window.materialRefreshRunning = false;
      state.marketRefreshing = false;
      state.marketRetryProgress = null;
      state.marketCheckingDataCenters = false;
      updateMarketRefreshButtons();
      if (state.page === 'guide' && state.guideView !== 'detail') renderGuide();
      else if (state.page === 'leve' && state.leveView !== 'ledger') renderLeve();
      else if (state.page === 'watch') renderWatchMarketState();
      else if (state.page === refreshPage && state.page === 'trade') renderTrade();
      else if (state.page === refreshPage && state.page === 'equipment') refreshOpenEquipmentDetailFromMarket();
    }
  }
  async function refreshEquipmentFoodMarket(missingNames) {
    if (state.foodRefreshing) return;
    const foodEntries = [
      ['HQ 魔匠药液', saleTimeFoodIds.medicine, 'hq'],
      ['HQ 犎牛牛排', saleTimeFoodIds.steak, 'hq'],
      ['NQ 高山茶', saleTimeFoodIds.tea, 'nq']
    ].filter(([name]) => missingNames.includes(name));
    if (!foodEntries.length) return;
    state.foodRefreshing = true;
    state.foodRefreshError = '';
    refreshOpenEquipmentDetailFromMarket();
    const failures = [];
    try {
      for (const [name, uid, quality] of foodEntries) {
        const material = data.m.find(item => Number(item.uid) === uid);
        if (!material) { failures.push(`${name}：本地物品资料缺失`); continue; }
        let lastError = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 20000);
          try {
            // 单独查询缺价食药，不受正在运行的全量刷新锁影响。
            const response = await fetch(`https://universalis.app/api/v2/China/${uid}?listings=999&entries=0`, { signal: controller.signal });
            if (!response.ok) throw new Error(`市场接口 HTTP ${response.status}`);
            const body = await response.json();
            if (Number(body.itemID) !== uid) throw new Error('市场接口未返回该物品');
            if (!Array.isArray(body.listings)) throw new Error('市场接口返回的挂单格式无效');
            if (applyChinaMarketListings(material, body, new Date().toLocaleString('zh-CN')) && !marketQuoteRetained(material, quality)
                && marketReferencePrice(material, quality) > 0) recentlyRefreshedFood.set(String(uid), Date.now());
            else {
              recentlyRefreshedFood.delete(String(uid));
              failures.push(`${name}：当前没有${quality.toUpperCase()}挂单`);
            }
            lastError = null;
            break;
          } catch (error) {
            lastError = error;
          } finally {
            clearTimeout(timeout);
          }
        }
        if (lastError) {
          const reason = lastError.name === 'AbortError' ? '请求超时' : lastError.message || '刷新失败';
          recentlyRefreshedFood.delete(String(uid));
          recordMarketRefreshFailure(material, reason);
          failures.push(`${name}：${reason}`);
        }
      }
      invalidatePlans(); invalidateNpcMaterials(); syncPurchaseCosts(); save();
    } finally {
      state.foodRefreshError = failures.join('；');
      state.foodRefreshing = false;
      refreshOpenEquipmentDetailFromMarket();
      if (document.querySelector('#time-cost-dialog')?.open) renderTimeFoodPrices();
    }
  }
  function marketRefreshWarning(materials = data.m) {
    const failed = [], unavailable = [], incomplete = [];
    const label = material => `${escapeTradeHtml(material.n || '未知物品')}（ID ${escapeTradeHtml(material.uid)}）`;
    const seen = new Set();
    for (const material of materials) {
      if (!canRefreshMarketMaterial(material) || seen.has(String(material.uid))) continue;
      seen.add(String(material.uid));
      if (material.marketRefreshError || material.marketStatus === 'stale') {
        failed.push(`${label(material)}：${escapeTradeHtml(material.marketRefreshError || '刷新失败')}`);
      } else if (['no-listings', 'not-found'].includes(material.marketStatus)) {
        unavailable.push(label(material));
      } else if (material.marketStatus === 'listing-weighted') {
        if (material.marketQuoteMissing?.length) unavailable.push(`${label(material)} · ${material.marketQuoteMissing.map(quality => quality.toUpperCase()).join('／')}`);
        const errors = Object.entries(material.marketDataCenters || {}).filter(([, result]) => result?.status === 'error');
        if (errors.length) incomplete.push(`${label(material)}：${errors.map(([name, result]) => `${escapeTradeHtml(name)}（${escapeTradeHtml(result.reason || '请求失败')}）`).join('、')}`);
      }
    }
    const count = failed.length + unavailable.length + incomplete.length;
    if (!count) return '';
    const group = (title, items) => items.length
      ? `<span>${title} ${items.length} 件</span><span class="market-refresh-warning-list">${items.join('<br>')}</span>` : '';
    return `<span class="market-refresh-warning"><button type="button" class="market-refresh-warning-icon" aria-label="${count} 件物品的市场刷新提示" aria-describedby="market-refresh-warning-tip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 1.5 21h21L12 2Z" fill="currentColor"/><path d="M12 8v6.5M12 18v.1" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg></button><span id="market-refresh-warning-tip" class="market-refresh-warning-tip" role="tooltip"><strong>市场刷新提示</strong>${group('报价请求失败', failed)}${group('暂无有效挂单', unavailable)}${group('已有报价，大区库存核验未完成', incomplete)}</span></span>`;
  }
  function visibleGuideMarketMaterials() {
    if (state.basicCategory === 'crystals') return data.m.filter(material => isCrystal(material));
    if (state.basicCategory === 'leve') return leveRecipeMarketMaterials(leveGuideRoutes());
    const materials = guideMaterials();
    if (state.basicCategory === 'scrip') {
      if (!timeCostSettings.enabled || !timeCostSettings.craftScripEnabled) return materials;
      const ingredientIds = new Set();
      const visit = uid => {
        uid = String(uid);
        if (ingredientIds.has(uid)) return;
        ingredientIds.add(uid);
        const inputs = recipeCandidatesFor(uid)[0]?.a || [];
        for (let index = 0; index < inputs.length; index += 2) visit(inputs[index]);
      };
      craftScripCandidateTickets.flatMap(craftScripCollectibleCandidates).forEach(spec => visit(spec.itemId));
      return data.m.filter(material => ingredientIds.has(String(material.uid)) || materials.includes(material));
    }
    const prefix = state.basicCategory + '-';
    const openKinds = Object.entries(state.guideCategories).filter(([key, open]) => open && key.startsWith(prefix)).map(([key]) => key.slice(prefix.length));
    const visible = !openKinds.length ? [] : materials.filter(material => {
      if (state.basicCategory !== 'submarine') return openKinds.includes(basicKind(material));
      const kind = submarineGuideKind(material);
      return openKinds.includes(kind) ||
        (state.basicCategory === 'submarine' && state.guideCategories['submarine-npc'] && kind === 'NPC 购买材料');
    });
    const carriers = state.basicCategory === 'submarine'
      ? Object.keys(exchangeSources.carriers || {}).map(uid => data.m.find(material => String(material.uid) === uid)).filter(Boolean)
      : [];
    return [...new Map([...visible, ...carriers].map(material => [String(material.uid), material])).values()];
  }
  const marketRefreshInterval = 3 * 60 * 60 * 1000;
  const materialsDueForMarketRefresh = materials => materials.filter(material => {
    if (!canRefreshMarketMaterial(material)) return false;
    const checkedAt = Number(material.marketCheckedAt) || Date.parse(material.u || '') || 0;
    return Date.now() - checkedAt >= marketRefreshInterval;
  });
  function maybeRefreshMarket() {
    if (state.marketRefreshing || state.marketRefreshTimer) return;
    state.marketRefreshTimer = setTimeout(() => {
      state.marketRefreshTimer = null;
      if (state.marketRefreshing) return;
      let materials = [];
      if (state.page === 'guide' && state.guideView !== 'detail') materials = visibleGuideMarketMaterials();
      else if (state.page === 'leve' && document.querySelector('#leve-refresh-market')) materials = leveRecommendationMarketMaterials();
      const due = materialsDueForMarketRefresh(materials);
      if (due.length) refreshMarket(false, due);
    }, 350);
  }
  const retainerInfo = materialOrUid => retainerData[String(typeof materialOrUid === 'object' ? materialOrUid?.uid : materialOrUid)];
  const retainerSummary = info => {
    const [ability, quantity] = info.quantities.at(-1) || [];
    const [level, minutes] = info.times.at(-1) || [];
    return `雇员：鉴别力 ${ability} · ${quantity}个 / ${level}级 · ${minutes}分钟`;
  };
  function decorateRetainerNotes(root) {
    const knownMaterials = [...data.m].sort((left, right) => right.n.length - left.n.length);
    root.querySelectorAll('table.ledger').forEach(table => {
      if (!table.tHead?.textContent.includes('市场参考价')) return;
      table.tBodies[0]?.querySelectorAll('tr').forEach(row => {
        const cell = row.querySelector('td.label');
        const material = cell && knownMaterials.find(item => cell.textContent.includes(item.n));
        const info = material && retainerInfo(material);
        if (!info || cell.querySelector('[data-retainer]')) return;
        const note = document.createElement('small');
        note.className = 'meta'; note.textContent = ' · ' + retainerSummary(info);
        const button = document.createElement('button');
        button.className = 'section-toggle'; button.dataset.retainer = material.uid; button.textContent = '雇员探险';
        button.onclick = () => openRetainerDetail(material.uid);
        cell.append(note, button);
      });
    });
  }
  function decorateSourceNotes(root) {
    if (state.basicCategory !== 'submarine') return;
    const knownMaterials = [...data.m].sort((left, right) => right.n.length - left.n.length);
    root.querySelectorAll('table.ledger').forEach(table => {
      if (!table.tHead?.textContent.includes('市场参考价')) return;
      table.tBodies[0]?.querySelectorAll('tr').forEach(row => {
        const material = knownMaterials.find(item => row.querySelector('td.label')?.textContent.includes(item.n));
        const choice = material && submarineSourceChoice(material);
        if (!choice?.options?.length || row.children[1]?.querySelector('.source-note')) return;
        const alternatives = [...new Set(choice.options.filter(option => option.key !== choice.key && Number(option.price) > 0).map(option => option.label))];
        if (!alternatives.length) return;
        const note = document.createElement('small');
        note.className = 'meta source-note'; note.textContent = ' · 可比价：' + alternatives.join('、');
        row.children[1].append(note);
      });
    });
  }
  function openRetainerDetail(uid) {
    const material = data.m.find(item => String(item.uid) === String(uid)), info = retainerInfo(uid);
    if (!material || !info) return;
    const quantityRows = info.quantities.map(([ability, quantity], index) => `<tr><td>${index ? '鉴别力' : '获得力'}</td><td>${ability}</td><td>${quantity} 个</td></tr>`).join('');
    const timeRows = info.times.map(([level, minutes]) => `<tr><td>${level} 级</td><td>${minutes} 分钟</td></tr>`).join('');
    document.querySelector('#bundle-detail-meta').textContent = '材料指导价 > 雇员探险';
    document.querySelector('#bundle-detail-title').textContent = material.n + '雇员探险';
    document.querySelector('#bundle-detail-content').innerHTML = `<div class="cards"><div class="card"><small>雇员职业</small><b>${info.job}</b></div><div class="card"><small>探险类型</small><b>${info.venture}</b></div></div><div class="detail-columns"><section class="detail-column"><h3>能力与筹集数量</h3><div class="note">第一项为获得力；后续档位为鉴别力。</div><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>能力类型</th><th>所需能力</th><th>筹集数量</th></tr></thead><tbody>${quantityRows}</tbody></table></div></section><section class="detail-column"><h3>雇员等级与筹集时间</h3><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>雇员等级</th><th>筹集时间</th></tr></thead><tbody>${timeRows}</tbody></table></div></section></div>`;
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  const guideMarketHelpText = '市场参考价按中国区 HQ／NQ 通用挂单从低价起最多 999 个单位计算；均价高于低价参考超过 50% 时采用低价参考。少于 5 条挂单时沿用均价，并计入 5% 市场税。';
  const guideHelpMarkup = (id, label, paragraphs) => `<span class="guide-help">
    <button type="button" aria-label="${escapeTradeHtml(label)}" aria-controls="${id}" aria-describedby="${id}" aria-expanded="false">!</button>
    <span class="guide-help-tip" id="${id}" role="tooltip" hidden>${paragraphs.map(paragraph => `<span>${escapeTradeHtml(paragraph)}</span>`).join('')}</span>
  </span>`;
  let pageHelp = null;
  function clearPageHelp(page) {
    if (pageHelp?.page !== page) return;
    pageHelp.controller.abort();
    pageHelp = null;
  }
  function bindPageHelp(root) {
    if (root.id !== state.page) return;
    clearPageHelp(root.id);
    const controller = new AbortController();
    pageHelp = { page: root.id, controller };
    const { signal } = controller;
    const reposition = [];
    root.querySelectorAll('.guide-help').forEach(help => {
      const button = help.querySelector('button');
      const tip = help.querySelector('.guide-help-tip');
      const positionTip = () => {
        if (tip.hidden) return;
        const rect = button.getBoundingClientRect();
        const margin = 12, gap = 6;
        const below = rect.bottom + gap;
        const top = below + tip.offsetHeight <= window.innerHeight - margin
          ? below : Math.max(margin, rect.top - tip.offsetHeight - gap);
        tip.style.left = Math.max(margin, Math.min(rect.left, window.innerWidth - tip.offsetWidth - margin)) + 'px';
        tip.style.top = top + 'px';
      };
      bindHeadingHelp(help, button, tip, signal, positionTip);
      reposition.push(positionTip);
    });
    const positionVisibleTips = () => reposition.forEach(positionTip => positionTip());
    window.addEventListener('scroll', positionVisibleTips, { signal, passive: true });
    window.addEventListener('resize', positionVisibleTips, { signal });
  }
  function renderGuide() {
    const root = document.querySelector('#guide');
    clearPageHelp(root.id);
    if (state.guideView === 'detail') return renderPurchaseDetail();
    if (state.basicCategory === 'leve') loadItemIndex();
    if (state.basicCategory === 'leve' || state.basicCategory === 'scrip') loadItemIconIndex();
    const crystals = state.basicCategory === 'crystals';
    const colors = { 火:'#df675c', 冰:'#62b9d7', 风:'#53ae72', 土:'#a98252', 雷:'#9672ce', 水:'#4a8bd8' };
    const fallbackCrystalIcon = element => `<svg class="crystal-icon" viewBox="0 0 32 38" aria-hidden="true"><path fill="${colors[element]}" d="M16 1 29 14 22 35H10L3 14Z"/><path fill="#fff8" d="m16 1 8 13-8 5z"/><path fill="#0002" d="m16 19 6 16H10z"/></svg>`;
    // 水晶与其他物品共用 HqHelper 的 NBB 图标机制；SVG 仅作 CDN 不可用时回退。
    const crystalIcon = (material, element) => {
      const gameIcon = `<img class="item-icon crystal-game-icon" src="assets/crystal-icons/${Number(material.uid)}.png" alt="" loading="eager" decoding="async" onerror="this.hidden=true;this.nextElementSibling.hidden=false">`;
      const fallback = fallbackCrystalIcon(element).replace('aria-hidden="true"', 'aria-hidden="true" hidden');
      return `<span class="crystal-image">${gameIcon}${fallback}</span>`;
    };
    const crystalTitleIcon = (material, element) => `<span class="crystal-title-image"><img class="crystal-element-icon" src="assets/element-icons/${crystalElementIcons[element]}.png" alt="" loading="eager" decoding="async" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="crystal-title-fallback" hidden>${crystalIcon(material, element)}</span></span>`;
    if (crystals) {
      const crystalCards = crystalSpecs.map(([element, shard, crystal, cluster]) => {
        const materialsById = new Map(data.m.map(material => [String(material.uid), material]));
        // 不依赖材料主数据的插入顺序；每种属性固定为碎晶、水晶、晶簇。
        const list = [shard, crystal, cluster].map(uid => materialsById.get(String(uid))).filter(Boolean);
        const titleMaterial = list[1] || list[0];
        return `<article class="crystal-card" style="--element:${colors[element]}"><h2>${crystalTitleIcon(titleMaterial, element)}${element}属性水晶</h2><table class="crystal-table"><tbody>${list.map(material => `<tr><td><div class="crystal-name">${crystalIcon(material, element)}<span>${material.n}<small class="crystal-tier"> · ${material.n.replace(element + '之','')}</small></span></div></td><td><small class="crystal-tier">市场参考价</small><br><span class="crystal-price" title="${escapeTradeHtml(marketQuoteExplanation(material))}">${marketPriceLabel(material)}</span></td><td><small class="crystal-tier">采购均价</small><br><b>${purchaseAverage(material) ? money(purchaseAverage(material)) : '未采购'}</b></td><td><button class="btn secondary" data-purchase="${material.id}">采购</button></td></tr>`).join('')}</tbody></table></article>`;
      }).join('');
      const crystalTabs = `<div class="basic-range-toolbar"><div class="basic-range-tabs" role="tablist" aria-label="材料范围"><button type="button" role="tab" data-basic-category="equipment">装备推荐材料</button><button type="button" role="tab" data-basic-category="submarine">潜水艇推荐材料</button><button type="button" role="tab" data-basic-category="leve">理符推荐材料</button><button type="button" role="tab" data-basic-category="crystals" class="active" aria-selected="true">水晶价格</button><button type="button" role="tab" data-basic-category="scrip">工票材料</button></div></div>`;
      root.innerHTML = `<div class="header"><div class="guide-help-heading"><h1>水晶价格</h1>${guideHelpMarkup('crystal-price-help', '查看水晶报价说明', [guideMarketHelpText])}</div><div class="market-refresh-controls"><button id="refresh-market" class="btn${state.marketRefreshing ? ' refreshing' : ''}" ${state.marketRefreshing ? 'disabled' : ''}>${marketRefreshButtonLabel('统一刷新市场价')}</button>${marketRefreshWarning()}</div></div>${state.marketMessage ? '<div class="status">'+state.marketMessage+'</div>' : ''}${crystalTabs}<div class="crystal-grid">${crystalCards}</div>`;
      bindPageHelp(root);
      root.querySelector('#refresh-market').onclick = () => refreshMarket(true);
      root.querySelectorAll('[data-purchase]').forEach(button => button.onclick = () => { const material = data.m.find(item => item.id === button.dataset.purchase); if (material) openPurchaseManager(material); });
      root.querySelectorAll('[data-basic-category]').forEach(button => button.onclick = () => { state.basicCategory = button.dataset.basicCategory; renderGuide(); });
      maybeRefreshMarket();
      return;
    }
    const materials = guideMaterials();
    const materialTable = (list, allowRemove = false) => `<div class="guide-material-grid">${list.map(material => {
      const sourceAware = state.basicCategory === 'submarine' || state.basicCategory === 'leve';
      const choice = state.basicCategory === 'leve' ? leveGuideChoice(material.uid) : sourceAware ? submarineSourceChoice(material) : null;
      const recommendation = sourceAware && (state.basicCategory === 'leve'
        ? leveGuideKind(material) !== '常规采集品' && !voucherCarrierIds.has(String(material.uid))
        : showSubmarineRecommendationTag(material)) ? recommendationTag(choice) : '';
      const scripTags = state.basicCategory === 'equipment'
        ? craftScripRoutesFor(material.uid).map(route => `<span class="scrip-ticket ${route.ticket}">${route.ticket === 'orange' ? '橙票兑换' : '紫票兑换'}</span>`).join('')
        : '';
      const name = itemLabelMarkup(material.uid, material.n) + scripTags;
      const comparable = state.basicCategory === 'leve' ? choice.options?.filter(option => Number(option.price) > 0).length >= 2 : hasComparableSubmarineSources(material);
      const detailAttribute = state.basicCategory === 'leve' ? 'data-leve-source-detail' : 'data-source-detail';
      const label = sourceAware && (comparable || recipeCandidatesFor(material.uid).length || leveRecipeNode(material.uid))
        ? `<button class="bundle-link" ${detailAttribute}="${material.uid}">${name}${recommendation}</button>`
        : `${name}${recommendation}`;
      return `<article class="guide-material-card" data-guide-material-row="${state.basicCategory}:${material.uid}"><div class="guide-material-card-title">${label}</div><dl class="guide-material-prices"><div><dt>市场价格参考</dt><dd>${marketPriceMarkup(material)}</dd></div><div><dt>采购平均价</dt><dd>${purchaseAverage(material) ? money(purchaseAverage(material)) : '未采购'}</dd></div></dl><button class="btn secondary guide-material-purchase" data-purchase="${material.id}">采购价格</button>${allowRemove ? `<button type="button" class="btn secondary guide-material-remove" data-remove-other="${material.uid}" aria-label="从其他材料移除 ID ${material.uid}">移除</button>` : ''}</article>`;
    }).join('') || '<div class="empty">暂无材料</div>'}</div>`;
    // “其他材料”搜索结果仍需要显示已有归属；普通分类卡片不再计算或展示该信息。
    const npcTable = (list, scope = 'submarine') => `<div class="table-wrap"><table class="ledger npc-material-table"><thead><tr><th>材料</th><th>NPC 售卖价</th><th>市场价格参考</th><th>采购平均价</th><th>自制价</th><th>购买渠道</th><th>记录采购</th></tr></thead><tbody>${list.map(material => {
      const leve = scope === 'leve', record = leve ? leveSourceRecord(material.uid) : null;
      const spec = leve ? record?.npc : npcCandidate(material), comparison = leve ? null : npcComparison(material.uid);
      const purchase = purchaseAverage(material), craftable = leve ? Boolean(leveRecipeNode(material.uid)) : comparison?.hasCraftRoute;
      const self = leve ? (craftable ? leveRecipeUnitCost(material.uid, new Set(), false) : null) : comparison?.self;
      const choice = leve ? leveGuideChoice(material.uid) : submarineSourceChoice(material);
      const recommendation = recommendationTag(choice), name = itemLabelMarkup(material.uid, material.n);
      const comparable = leve ? choice.options?.filter(option => Number(option.price) > 0).length >= 2 : hasComparableSubmarineSources(material);
      const label = comparable
        ? `<button class="bundle-link" ${leve ? `data-leve-source-detail="${material.uid}"` : `data-source-detail="${material.uid}"`}>${name}${recommendation}</button>`
        : `${name}${recommendation}`;
      const source = spec?.source || '—';
      return `<tr class="npc-row" data-guide-material-row="${scope}:${material.uid}"><td class="label">${label}</td><td>${Number(spec?.price) > 0 ? money(spec.price) : '待核验'}</td><td title="${escapeTradeHtml(marketQuoteExplanation(material))}">${marketNpcPriceLabel(material, spec)}</td><td>${purchase > 0 ? money(purchase) : '未采购'}</td><td>${craftable ? (self == null ? '等待市场价' : money(self)) : '—'}</td><td class="label">${source}</td><td><button class="btn secondary" data-purchase="${material.id}">记录采购</button></td></tr>`;
    }).join('') || '<tr><td colspan="7" class="empty">暂无 NPC 固定材料</td></tr>'}</tbody></table></div>`;
    const categoryTables = state.basicCategory === 'equipment' ? ['常规采集品', '限时采集品', '灵砂', '神典石材料', '怪物掉落', '能工巧匠工票兑换'].map(kind => {
      const list = materials.filter(material => basicKind(material) === kind), key = 'equipment-' + kind;
      const godstoneAction = kind === '神典石材料' ? `<span class="material-category-actions"><label class="godstone-card-tier-label" for="godstone-card-tier">装备类型<select id="godstone-card-tier"><option value="770" ${godstoneActiveTier === '770' ? 'selected' : ''}>战职 770</option><option value="750" ${godstoneActiveTier === '750' ? 'selected' : ''}>生产采集 750</option></select></label><button type="button" class="btn secondary" id="godstone-edit-preset">编辑预设</button><button type="button" class="btn" id="godstone-open-bulk">一键采购</button></span>` : '';
      return `<details class="material-category" data-material-category="${key}" ${state.guideCategories[key] ? 'open' : ''}><summary${godstoneAction ? ' class="material-category-heading"' : ''}>${kind}${godstoneAction}<span class="material-category-count">${list.length} 项 · 点击展开</span></summary>${state.guideCategories[key] ? materialTable(list) : ''}</details>`;
    }).join('') : '';
    const ticketCosts = state.basicCategory === 'scrip' ? Object.fromEntries(craftScripCandidateTickets.map(ticket => {
      const candidates = craftScripCandidateCosts(ticket);
      return [ticket, { candidates, recommendation: lowestCraftScripCollectible(candidates) }];
    })) : {};
    const craftScripMaterialTable = (ticket, list = craftScripExchangeMaterials(ticket), emptyText = '此票种暂无已收录兑换材料。') => {
      return `<div class="table-wrap craft-scrip-material-table"><table class="ledger"><thead><tr><th>材料</th><th>兑换比例</th><th>兑换价</th><th>市场参考价</th><th>采购平均价</th></tr></thead><tbody>${list.map(material => {
        const routes = craftScripRoutesFor(material.uid, ticket);
        const ratio = routes.map(route => `${craftScripTicketLabel(route.ticket)} ×${route.ticketCost} → ${material.n} ×${route.outputQuantity || 1}`).join('<br>');
        const costs = routes.map(route => {
          const perTicket = ticketCosts[route.ticket]?.recommendation?.perScrip;
          return perTicket == null ? '待计算' : money(perTicket * Number(route.ticketCost) / Math.max(1, Number(route.outputQuantity || 1)));
        }).join('<br>');
        return `<tr data-guide-material-row="scrip:${material.uid}"><td class="label">${itemLabelMarkup(material.uid, material.n)}</td><td class="craft-scrip-ratio">${ratio}</td><td>${costs}</td><td>${marketPriceMarkup(material)}</td><td>${purchaseAverage(material) ? money(purchaseAverage(material)) : '未采购'}</td></tr>`;
      }).join('') || `<tr><td colspan="5" class="empty">${emptyText}</td></tr>`}</tbody></table></div>`;
    };
    const craftScripRecommendation = ticket => {
      const label = craftScripTicketLabel(ticket);
      const { candidates, recommendation } = ticketCosts[ticket];
      const awaiting = candidates.filter(row => row.request && !row.simulation);
      const running = candidates.filter(row => row.simulation?.running);
      const failed = candidates.filter(row => row.simulation?.error);
      const missingPrices = candidates.filter(row => row.batchMaterial == null || (row.simulation?.plan && !row.macro)).length;
      const incomplete = awaiting.length || running.length || failed.length || candidates.some(row => !row.ready);
      const progress = [
        running.length ? `正在模拟 ${running.length} 项` : '',
        awaiting.length ? `尚未模拟 ${awaiting.length} 项` : '',
        missingPrices ? `缺少原料价格 ${missingPrices} 项` : '',
        failed.length ? `模拟失败 ${failed.length} 项` : ''
      ].filter(Boolean).join(' · ');
      const retry = failed.length ? ` <button type="button" class="btn secondary" data-craft-scrip-retry="${ticket}">重试失败项</button>` : '';
      const progressMarkup = progress ? `<p role="status">${progress}</p>${retry}` : '';
      if (!recommendation) {
        const reasons = failed.map(row => row.simulation.error);
        const scope = craftScripTicket(ticket).scope || '常规收藏品';
        const title = running.length ? '正在后台计算制作成本' : awaiting.length ? '等待后台计算制作成本'
          : failed.length ? '暂未取得可计费的制作宏' : candidates.length ? '等待补价或资料补充' : '等待补充收藏品回报资料';
        return `<article class="craft-scrip-recommendation ${ticket} pending"><div class="meta">${label}最低成本收藏品 · ${scope}</div><strong>${title}</strong>${progressMarkup}${reasons.length ? `<p>${escapeTradeHtml([...new Set(reasons)].join('；'))}</p>` : ''}</article>`;
      }
      const material = data.m.find(item => String(item.uid) === String(recommendation.itemId));
      const formula = `每张票成本 = ${money(recommendation.batchCost)} ÷ ${recommendation.yieldCount} 个 ÷ ${recommendation.payout} 张`;
      return `<article class="craft-scrip-recommendation ${ticket}"><div class="meta">${label}${incomplete ? '当前最低成本收藏品' : '最低成本收藏品'}</div><button class="bundle-link" data-craft-collectible-detail="${recommendation.itemId}">${itemLabelMarkup(recommendation.itemId, material?.n || recommendation.name || recommendation.itemId)}</button><dl><div><dt>制作职业</dt><dd>${recommendation.job}</dd></div><div><dt>单件制作成本</dt><dd>${money(recommendation.unitCost)}</dd></div><div><dt>最高档回报</dt><dd>${recommendation.payout} 张</dd></div><div><dt class="guide-help-heading">每张票成本${guideHelpMarkup(`scrip-recommendation-help-${ticket}`, '查看每张票的成本计算', [formula])}</dt><dd>${money(recommendation.perScrip)}</dd></div></dl>${progressMarkup}</article>`;
    };
    const craftScripCatalog = () => {
      const grouped = new Map();
      Object.values(ticketCosts).flatMap(ticket => ticket.candidates).forEach(spec => {
        const entries = grouped.get(spec.job) || [];
        entries.push(spec); grouped.set(spec.job, entries);
      });
      const rows = [...grouped.entries()].map(([job, entries]) => `<tr class="craft-scrip-job-row"><th colspan="7">${job}</th></tr>${entries.sort((left, right) => left.level - right.level).map(spec => {
        const status = (spec.simulationStatus === '等待后台模拟' ? '尚未模拟' : spec.simulationStatus)
          || (spec.timed && spec.seconds && spec.ready ? (spec.simulation?.running ? '可计费 · 正在比较其他方案' : '可计费')
          : spec.verified && spec.recipe ? (spec.ready ? '已核验' : '等待补价') : '待核验');
        return `<tr><td class="label"><button class="bundle-link" data-craft-collectible-detail="${spec.itemId}">${itemLabelMarkup(spec.itemId, spec.name)}</button></td><td><span class="scrip-ticket ${spec.ticket}">${craftScripTicketLabel(spec.ticket)}</span></td><td>${spec.level}</td><td>${spec.payout || '—'} 张</td><td>${spec.unitCost == null ? (spec.batchMaterial == null ? '等待补价' : '—') : money(spec.unitCost)}</td><td>${spec.perScrip == null ? '—' : money(spec.perScrip)}</td><td><span class="craft-scrip-status ${status === '已核验' ? 'verified' : 'pending'}">${escapeTradeHtml(status)}</span></td></tr>`;
      }).join('')}`).join('');
      return `<details class="material-category craft-scrip-catalog"><summary>完整收藏品名录<span>八职业 · 56 项 · 点击展开</span></summary><div class="table-wrap"><table class="ledger"><thead><tr><th>收藏品</th><th>票种</th><th>等级</th><th>最高档回报</th><th>单件制作成本</th><th>每张票成本</th><th>资料状态</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="empty">暂无收藏品资料。</td></tr>'}</tbody></table></div></details>`;
    };
    const craftScripManualRows = craftScripManualRoutes();
    const craftScripManualPanel = craftScripManualRows.length ? `<details class="material-category craft-scrip-manual-panel"><summary>本机维护的兑换材料<span>${craftScripManualRows.length} 项 · 点击展开</span></summary><div class="table-wrap"><table class="ledger"><thead><tr><th>材料</th><th>票种</th><th>兑换比例</th><th>来源说明</th><th>状态</th><th>操作</th></tr></thead><tbody>${craftScripManualRows.map(route => `<tr><td class="label">${itemLabelMarkup(route.itemId, data.m.find(item => String(item.uid) === route.itemId)?.n || route.name || route.itemId)}</td><td><span class="scrip-ticket ${route.ticket}">${craftScripTicketLabel(route.ticket)}</span></td><td>${craftScripTicketLabel(route.ticket)} ×${route.ticketCost} → ${Number(route.outputQuantity)} 个</td><td class="label">${route.source || '未填写'}</td><td>${route.active ? '启用' : '停用'}</td><td><button class="btn secondary" data-craft-scrip-manual-edit="${route.id}">编辑</button> <button class="btn secondary" data-craft-scrip-manual-toggle="${route.id}">${route.active ? '停用' : '启用'}</button> <button class="btn secondary" data-craft-scrip-manual-delete="${route.id}">删除</button></td></tr>`).join('')}</tbody></table></div></details>` : '';
    const craftScripExchangeSection = ticket => {
      const all = craftScripExchangeMaterials(ticket);
      const equipmentIds = new Set(equipmentBaseMaterials().map(material => String(material.uid)));
      const used = all.filter(material => equipmentIds.has(String(material.uid)));
      const other = all.filter(material => !equipmentIds.has(String(material.uid)));
      const otherKey = `scrip-other-${ticket}`;
      return `<section class="material-category craft-scrip-exchanges"><div class="craft-scrip-exchange-heading"><div><span class="guide-help-heading"><b>${craftScripTicketLabel(ticket)}兑换材料</b>${guideHelpMarkup(`scrip-exchange-help-${ticket}`, '查看工票兑换价说明', ['Gil 兑换价按最低成本收藏品实时换算。'])}</span><span>${used.length} 项当前装备可用 · ${other.length} 项其他材料</span></div><button class="btn secondary" type="button" data-craft-scrip-manual-add="${ticket}">+ 添加${craftScripTicketLabel(ticket)}兑换材料</button></div><div class="craft-scrip-equipment-group"><div class="craft-scrip-group-label"><span class="guide-help-heading"><b>当前装备可用</b>${guideHelpMarkup(`scrip-equipment-help-${ticket}`, '查看装备材料筛选说明', ['当前 770／750 装备配方实际引用。'])}</span></div>${craftScripMaterialTable(ticket, used, '当前选择的 770／750 装备未使用该票种兑换材料。')}</div>${other.length ? `<details class="craft-scrip-subcategory" data-material-category="${otherKey}" ${state.guideCategories[otherKey] ? 'open' : ''}><summary>其他可兑换材料<span>${other.length} 项 · 点击展开</span></summary>${state.guideCategories[otherKey] ? craftScripMaterialTable(ticket, other) : ''}</details>` : ''}</section>`;
    };
    const craftScripContent = state.basicCategory === 'scrip' ? `<section class="craft-scrip-guide"><div class="craft-scrip-exchange-grid">${craftScripExchangeSection('orange')}${craftScripExchangeSection('purple')}</div><div class="craft-scrip-recommendations">${['orange', 'purple'].map(craftScripRecommendation).join('')}</div>${craftScripCatalog()}${craftScripManualPanel}</section>` : '';
    const submarineKinds = ['市场采购半成品', '常规采集品', '军票兑换', '薰衣草/风茄兑换', '天穹票兑换', '限时采集品', '怪物掉落', '潜水艇携带材料'];
    const submarineGroups = state.basicCategory === 'submarine'
      ? materials.reduce((groups, material) => {
        const kind = submarineGuideKind(material);
        if (!groups.has(kind)) groups.set(kind, []);
        groups.get(kind).push(material);
        return groups;
      }, new Map(submarineKinds.map(kind => [kind, []])))
      : null;
    const submarineTables = state.basicCategory === 'submarine' ? submarineKinds.map(kind => {
      const list = (submarineGroups.get(kind) || []).sort((left, right) => {
        if (kind === '薰衣草/风茄兑换') {
          const leftVoucher = voucherCarrierIds.has(String(left.uid)), rightVoucher = voucherCarrierIds.has(String(right.uid));
          if (leftVoucher !== rightVoucher) return leftVoucher ? -1 : 1;
        }
        return Number(left.uid) - Number(right.uid);
      }), key = 'submarine-' + kind;
      const ticketSettingsPanel = kind === '天穹票兑换' ? `<form id="ticket-unit-cost-form" class="exchange-category-panel"><div style="display:inline-grid;gap:5px;margin-top:10px"><div class="guide-help-heading"><label for="ticket-unit-cost">默认天穹票价格（G / 张）</label>${guideHelpMarkup('guide-ticket-cost-help', '查看天穹票默认价格说明', ['用于后续白钢、黄铜兑换成本预估；历史采购记录保留各自填写的票价快照。'])}</div><input id="ticket-unit-cost" type="number" min="0.01" step="0.01" value="${ticketUnitCost()}"></div><div class="modal-actions" style="justify-content:flex-start;margin-top:10px"><button class="btn">保存默认价格</button><button type="button" id="reset-ticket-unit-cost" class="btn secondary">恢复 80 G / 张</button></div></form>` : '';
      return `<details class="material-category" data-material-category="${key}" ${state.guideCategories[key] ? 'open' : ''}><summary>${kind}<span>${list.length} 项 · 点击展开</span></summary>${state.guideCategories[key] ? ticketSettingsPanel + materialTable(list) : ''}</details>`;
    }).join('') : '';
    const npcCategoryKey = 'submarine-npc', npcOpen = state.guideCategories[npcCategoryKey] ?? true;
    const submarineContent = state.basicCategory === 'submarine' ? `<details class="material-category" data-material-category="${npcCategoryKey}" ${npcOpen ? 'open' : ''}><summary class="material-category-heading">NPC 购买材料<button id="manage-npc-materials" type="button" class="btn secondary">管理 NPC 材料</button><span class="material-category-count">${submarineNpcMaterials().length} 项 · 固定价格</span></summary>${npcTable(submarineNpcMaterials())}</details>${submarineTables}` : '';
    const leveKinds = ['NPC 购买材料', '市场采购半成品', '常规采集品', '限时采集品', '灵砂', '军票兑换', '薰衣草/风茄兑换', '天穹票兑换', '怪物掉落', '待核验'];
    const leveGroups = state.basicCategory === 'leve'
      ? materials.reduce((groups, material) => {
        const kind = leveGuideKind(material);
        if (!groups.has(kind)) groups.set(kind, []);
        groups.get(kind).push(material);
        return groups;
      }, new Map(leveKinds.map(kind => [kind, []])))
      : null;
    const leveTables = state.basicCategory === 'leve' ? leveKinds.map(kind => {
      const list = (leveGroups.get(kind) || []).sort((left, right) => Number(left.uid) - Number(right.uid));
      const key = 'leve-' + kind;
      return `<details class="material-category" data-material-category="${key}" ${state.guideCategories[key] ? 'open' : ''}><summary>${kind}<span>${list.length} 项 · 点击展开</span></summary>${state.guideCategories[key] ? (kind === 'NPC 购买材料' ? npcTable(list, 'leve') : materialTable(list)) : ''}</details>`;
    }).join('') : '';
    const basicContent = state.basicCategory === 'submarine'
      ? submarineContent
      : state.basicCategory === 'leve' ? leveTables
      : state.basicCategory === 'scrip' ? craftScripContent : categoryTables;
    const gradeSelects = state.basicCategory === 'equipment' ? `<div class="grade-selects"><label class="meta">战职装备品级<select id="combat-grade"><option value="770">770 HQ</option><option value="">无</option></select></label><label class="meta">生产采集装备品级<select id="gathering-grade"><option value="750">750 HQ</option><option value="">无</option></select></label></div>` : '';
    const leveGuidePlanValue = levePlans.some(plan => plan.id === state.leveGuidePlan) ? state.leveGuidePlan : '';
    const leveGuideSelects = state.basicCategory === 'leve' ? `<section class="leve-controls leve-guide-controls"><label>职业<select id="leve-guide-job"><option value="">全部职业</option>${(levequests.jobs || []).map(job => `<option value="${job}" ${job === state.leveGuideJob ? 'selected' : ''}>${job}</option>`).join('')}</select></label><label>方案<select id="leve-guide-plan"><option value="" ${!leveGuidePlanValue ? 'selected' : ''}>当前理符方案（${activeLevePlan().name}）</option>${levePlans.map(plan => `<option value="${plan.id}" ${plan.id === leveGuidePlanValue ? 'selected' : ''}>${plan.name}</option>`).join('')}</select></label><label>当前等级<input id="leve-guide-start" type="number" min="1" max="99" step="1" placeholder="不限" value="${state.leveGuideStart}"></label><label>目标等级<input id="leve-guide-target" type="number" min="2" max="100" step="1" placeholder="不限" value="${state.leveGuideTarget}"></label></section>` : '';
    const basicSearchResults = basicMaterialSearchResults(state.basicMaterialSearch);
    const basicSearchValue = String(state.basicMaterialSearch).replace(/[&<>"]/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[character]));
    const basicSearch = `<form id="basic-material-search-form" class="basic-material-search" role="search"><input id="basic-material-search" value="${basicSearchValue}" placeholder="搜索材料名称或 ID" aria-label="搜索基础材料"><button class="btn secondary">搜索</button></form>`;
    const basicSelect = `<div class="basic-range-toolbar"><div class="basic-range-tabs" role="tablist" aria-label="材料范围"><button type="button" role="tab" data-basic-category="equipment" aria-selected="${state.basicCategory === 'equipment'}" class="${state.basicCategory === 'equipment' ? 'active' : ''}">装备推荐材料</button><button type="button" role="tab" data-basic-category="submarine" aria-selected="${state.basicCategory === 'submarine'}" class="${state.basicCategory === 'submarine' ? 'active' : ''}">潜水艇推荐材料</button><button type="button" role="tab" data-basic-category="leve" aria-selected="${state.basicCategory === 'leve'}" class="${state.basicCategory === 'leve' ? 'active' : ''}">理符推荐材料</button><button type="button" role="tab" data-basic-category="crystals" aria-selected="false">水晶价格</button><button type="button" role="tab" data-basic-category="scrip" aria-selected="${state.basicCategory === 'scrip'}" class="${state.basicCategory === 'scrip' ? 'active' : ''}">工票材料</button></div>${basicSearch}</div>${state.basicMaterialSearch ? `<div class="basic-material-search-results" aria-live="polite"><div class="meta">搜索结果 ${basicSearchResults.length} 项</div>${basicSearchResults.length ? `<div class="basic-material-search-list">${basicSearchResults.map((result, index) => `<button type="button" class="basic-material-search-result" data-basic-search-result="${index}"><b>${result.material.n}</b><span>ID ${result.material.uid}</span><em>${result.scopeLabel} · ${result.kind}</em></button>`).join('')}</div>` : '<div class="empty">未在材料指导价目录中找到相符材料。</div>'}</div>` : ''}${gradeSelects}${leveGuideSelects}`;
    const coverage = baseMaterialMeta.coverage || {};
    const source = baseMaterialMeta.sources || {};
    const helpParagraphs = [`${guideMarketHelpText}当它可能低于 NPC 与自制价时，才检查任一单个大区是否有至少 ${MARKET_NPC_STOCK_THRESHOLD} 个合格挂单。`];
    if (state.basicCategory === 'equipment') {
      helpParagraphs.push(`基础素材索引：770 ${coverage['770'] || 0}/77 · 750 ${coverage['750'] || 0}/39 · 非水晶基础材料 ${baseMaterialMeta.nonCrystalLeafCount || 0} 项；灰机 ${source.huiji || 0} 件 · nbb 回退 ${source.nbb || 0} 件。`);
    }
    if (state.basicCategory === 'leve') {
      helpParagraphs.push('仅按所选方案中已加入理符的交付物配方递归汇总。交付成品不按市场价计入成本；下级材料采用当前最低有效来源。');
    }
    const missingMaterials = state.basicCategory === 'equipment' && baseMaterialMeta.missing?.length
      ? `<div class="status">基础素材索引未覆盖：${escapeTradeHtml(baseMaterialMeta.missing.join('、'))}</div>` : '';
    const requestedMarketMaterials = state.basicCategory === 'leve' ? leveRecipeMarketMaterials(leveGuideRoutes())
      : state.basicCategory === 'scrip' && timeCostSettings.enabled && timeCostSettings.craftScripEnabled ? visibleGuideMarketMaterials() : null;
    root.innerHTML = `<div class="header"><div class="guide-help-heading"><h1>材料指导价</h1>${guideHelpMarkup('guide-market-help', '查看材料指导价说明', helpParagraphs)}</div><div class="market-refresh-controls"><button id="refresh-market" class="btn${state.marketRefreshing ? ' refreshing' : ''}" ${state.marketRefreshing ? 'disabled' : ''}>${marketRefreshButtonLabel('统一刷新市场价')}</button>${marketRefreshWarning(requestedMarketMaterials || data.m.filter(material => !material.leveMaterial))}</div></div>${state.marketMessage ? '<div class="status">'+state.marketMessage+'</div>' : ''}${basicSelect + missingMaterials + basicContent}`;
    bindPageHelp(root);
    if (guideSearchHit && guideSearchHit.scope === state.basicCategory && guideSearchHit.expiresAt > Date.now()) {
      guideSearchRow(root, guideSearchHit)?.classList.add('material-search-hit');
    }
    const renderedCategory = state.basicCategory;
    requestAnimationFrame(() => {
      if (state.page !== 'guide' || state.guideView === 'detail' || state.basicCategory !== renderedCategory) return;
      decorateRetainerNotes(root);
      decorateSourceNotes(root);
    });
    root.querySelector('#refresh-market').onclick = () => refreshMarket(true, requestedMarketMaterials);
    root.querySelectorAll('[data-purchase]').forEach(button => button.onclick = () => {
      const material = data.m.find(item => item.id === button.dataset.purchase);
      if (material) openPurchaseManager(material);
    });
    const godstoneCardTier = root.querySelector('#godstone-card-tier');
    if (godstoneCardTier) godstoneCardTier.onchange = () => selectGodstoneTier(godstoneCardTier.value);
    const godstoneEditPreset = root.querySelector('#godstone-edit-preset');
    if (godstoneEditPreset) godstoneEditPreset.onclick = event => { event.preventDefault(); openGodstonePresetDialog(godstoneCardTier.value); };
    const godstoneOpenBulk = root.querySelector('#godstone-open-bulk');
    if (godstoneOpenBulk) godstoneOpenBulk.onclick = event => { event.preventDefault(); openGodstoneBulkDialog(godstoneCardTier.value); };
    root.querySelectorAll('[data-basic-category]').forEach(button => {
      button.onclick = () => {
        const category = button.dataset.basicCategory;
        if (!category || category === state.basicCategory) return;
        state.basicCategory = category;
        renderGuide();
      };
    });
    root.querySelectorAll('[data-craft-scrip-ticket]').forEach(button => button.onclick = () => {
      state.craftScripTicket = button.dataset.craftScripTicket;
      renderGuide();
    });
    root.querySelectorAll('[data-craft-scrip-manual-add]').forEach(button => button.addEventListener('click', () => openCraftScripManualDialog(null, button.dataset.craftScripManualAdd)));
    root.querySelectorAll('[data-craft-scrip-manual-edit]').forEach(button => button.onclick = () => openCraftScripManualDialog(button.dataset.craftScripManualEdit));
    root.querySelectorAll('[data-craft-scrip-manual-toggle]').forEach(button => button.onclick = () => {
      const route = craftScripManualExchanges.find(item => String(item.id) === button.dataset.craftScripManualToggle);
      if (!route) return;
      route.active = route.active === false;
      refreshCraftScripConfig();
      renderGuide();
    });
    root.querySelectorAll('[data-craft-scrip-manual-delete]').forEach(button => button.onclick = () => {
      const route = craftScripManualExchanges.find(item => String(item.id) === button.dataset.craftScripManualDelete);
      if (!route || !confirm(`删除本机维护项“${route.name || route.itemId}”？`)) return;
      craftScripManualExchanges = craftScripManualExchanges.filter(item => String(item.id) !== String(route.id));
      refreshCraftScripConfig();
      renderGuide();
    });
    const basicMaterialSearch = root.querySelector('#basic-material-search-form');
    if (basicMaterialSearch) basicMaterialSearch.onsubmit = event => {
      event.preventDefault();
      state.basicMaterialSearch = root.querySelector('#basic-material-search').value.trim();
      renderGuide();
    };
    root.querySelectorAll('[data-basic-search-result]').forEach(button => button.onclick = () => {
      const result = basicSearchResults[Number(button.dataset.basicSearchResult)];
      if (result) jumpToBasicMaterial(result);
    });
    const combatGrade = root.querySelector('#combat-grade'), gatheringGrade = root.querySelector('#gathering-grade');
    if (combatGrade) { combatGrade.value = state.equipmentCombatTier; combatGrade.onchange = () => { state.equipmentCombatTier = combatGrade.value; renderGuide(); }; }
    if (gatheringGrade) { gatheringGrade.value = state.equipmentGatheringTier; gatheringGrade.onchange = () => { state.equipmentGatheringTier = gatheringGrade.value; renderGuide(); }; }
    root.querySelectorAll('#leve-guide-job,#leve-guide-plan,#leve-guide-start,#leve-guide-target').forEach(input => input.onchange = () => {
      state.leveGuideJob = root.querySelector('#leve-guide-job').value;
      state.leveGuidePlan = root.querySelector('#leve-guide-plan').value;
      state.leveGuideStart = root.querySelector('#leve-guide-start').value;
      state.leveGuideTarget = root.querySelector('#leve-guide-target').value;
      const start = Number(state.leveGuideStart || 0), target = Number(state.leveGuideTarget || 0);
      if ((start && (start < 1 || start > 99)) || (target && (target < 2 || target > 100)) || (start && target && target <= start)) return alert('等级范围须在 1–100 级内，且目标等级高于当前等级。');
      invalidateGuideIndexes();
      renderGuide();
    });
    root.querySelectorAll('[data-material-category]').forEach(details => details.ontoggle = () => {
      if (state.guideCategories[details.dataset.materialCategory] === details.open) return;
      state.guideCategories[details.dataset.materialCategory] = details.open;
      if (details.open) renderGuide();
    });
    const manageNpc = root.querySelector('#manage-npc-materials');
    if (manageNpc) manageNpc.onclick = event => { event.preventDefault(); openNpcMaterialManager(); };
    const ticketCostForm = root.querySelector('#ticket-unit-cost-form');
    if (ticketCostForm) ticketCostForm.onsubmit = event => {
      event.preventDefault();
      const value = Number(root.querySelector('#ticket-unit-cost').value || 0);
      if (!(value > 0)) return alert('请输入大于 0 的天穹票默认价格。');
      submarineTicketSettings.defaultUnitCost = value;
      invalidatePlans(); invalidateGuideIndexes(); save(); renderGuide();
    };
    const resetTicketCost = root.querySelector('#reset-ticket-unit-cost');
    if (resetTicketCost) resetTicketCost.onclick = () => {
      submarineTicketSettings.defaultUnitCost = DEFAULT_TICKET_UNIT_COST;
      invalidatePlans(); invalidateGuideIndexes(); save(); renderGuide();
    };
    root.querySelectorAll('[data-npc-detail]').forEach(button => button.onclick = () => openNpcMaterialDetail(button.dataset.npcDetail));
    root.querySelectorAll('[data-source-detail]').forEach(button => button.onclick = () => openSubmarineMaterialSourceDetail(button.dataset.sourceDetail));
    root.querySelectorAll('[data-leve-source-detail]').forEach(button => button.onclick = () => openLeveMaterialSourceDetail(button.dataset.leveSourceDetail));
    root.querySelectorAll('[data-craft-scrip-detail]').forEach(button => button.onclick = () => openCraftScripExchangeDetail(button.dataset.craftScripDetail));
    root.querySelectorAll('[data-craft-collectible-detail]').forEach(button => button.onclick = () => openCraftScripCollectibleDetail(button.dataset.craftCollectibleDetail));
    root.querySelectorAll('[data-craft-scrip-retry]').forEach(button => button.onclick = () => {
      for (const detail of craftScripCandidateCosts(button.dataset.craftScripRetry)) {
        if (detail.simulation?.error) craftScripSimulations.delete(craftScripSimulationKey(detail.request));
      }
      refreshCraftScripSimulationGuide();
    });
    scheduleCraftScripSimulation();
    maybeRefreshMarket();
  }
  let godstoneActiveTier = '770';
  let godstoneReturnToBulk = false;
  let godstoneBulkSelections = {};
  let godstoneBulkSaving = false;
  function selectGodstoneTier(tier) {
    godstoneActiveTier = ['770', '750'].includes(String(tier)) ? String(tier) : '770';
    const cardTier = document.querySelector('#godstone-card-tier');
    if (cardTier) cardTier.value = godstoneActiveTier;
  }
  const validGodstonePreset = preset => Number.isSafeInteger(Number(preset?.unitPrice)) && Number(preset.unitPrice) > 0
    && Number.isSafeInteger(Number(preset?.quantity)) && Number(preset.quantity) > 0;
  function saveGodstonePreset(tier, unitPrice, quantity) {
    if (!['770', '750'].includes(String(tier)) || !validGodstonePreset({ unitPrice, quantity })) throw new Error('单价和数量都必须是大于 0 的整数。');
    if (!Number.isSafeInteger(unitPrice * quantity)) throw new Error('单种材料合价过大，请调低单价或数量。');
    const next = { ...godstonePurchasePresets, [tier]: { unitPrice, quantity } };
    localStorage.setItem(godstonePresetStorageKey, JSON.stringify(next));
    godstonePurchasePresets = next;
  }
  function showGodstoneError(id, message) {
    const error = document.querySelector(id);
    error.textContent = message;
    error.hidden = !message;
  }
  function fillGodstonePresetEditor() {
    const preset = godstonePurchasePresets[godstoneActiveTier];
    document.querySelector('#godstone-preset-tier').value = godstoneActiveTier;
    document.querySelector('#godstone-preset-unit').value = preset?.unitPrice ?? '';
    document.querySelector('#godstone-preset-quantity').value = preset?.quantity ?? '';
    showGodstoneError('#godstone-preset-error', '');
  }
  function openGodstonePresetDialog(tier = godstoneActiveTier, returnToBulk = false) {
    selectGodstoneTier(tier);
    godstoneReturnToBulk = returnToBulk;
    fillGodstonePresetEditor();
    document.querySelector('#godstone-preset-dialog').showModal();
  }
  function renderGodstoneBulkDialog() {
    const tier = godstoneActiveTier;
    const materials = godstoneMaterialsForTier(tier);
    const preset = godstonePurchasePresets[tier];
    const ready = validGodstonePreset(preset);
    if (!godstoneBulkSelections[tier]) godstoneBulkSelections[tier] = new Set(materials.map(material => String(material.uid)));
    const selected = godstoneBulkSelections[tier];
    document.querySelector('#godstone-bulk-tier').value = tier;
    document.querySelector('#godstone-bulk-summary').textContent = ready
      ? `每种材料 ${preset.quantity} 个 × ${preset.unitPrice} G / 个；只读市场价供参考，实际入账不额外加税。`
      : `尚未设置 ${tier} 材料的统一采购单价与数量，请先编辑预设。`;
    document.querySelector('#godstone-bulk-content').innerHTML = materials.length
      ? `<div class="table-wrap godstone-bulk-table-wrap"><table class="ledger godstone-bulk-table"><thead><tr><th>录入</th><th>材料</th><th>市场参考价</th><th>预设单价</th><th>数量</th><th>合价</th></tr></thead><tbody>${materials.map(material => `<tr><td><input type="checkbox" data-godstone-select="${material.uid}" aria-label="录入材料 ${material.uid}" ${selected.has(String(material.uid)) ? 'checked' : ''}></td><td class="label">${itemLabelMarkup(material.uid, material.n)}</td><td>${marketPriceMarkup(material)}</td><td>${ready ? money(preset.unitPrice) : '未设置'}</td><td>${ready ? preset.quantity : '—'}</td><td>${ready ? money(Number(preset.quantity) * Number(preset.unitPrice)) : '—'}</td></tr>`).join('')}</tbody></table></div><p class="godstone-bulk-total">已选 ${materials.filter(material => selected.has(String(material.uid))).length} 项 · 合计 <b>${ready ? money(materials.filter(material => selected.has(String(material.uid))).length * Number(preset.quantity) * Number(preset.unitPrice)) : '—'}</b></p>`
      : `<p class="status">${tier} 档位没有可采购的神典石材料，请检查当前装备配方资料。</p>`;
    document.querySelector('#godstone-bulk-confirm').disabled = !ready || !materials.length;
    document.querySelectorAll('[data-godstone-select]').forEach(input => input.onchange = () => {
      if (input.checked) selected.add(input.dataset.godstoneSelect);
      else selected.delete(input.dataset.godstoneSelect);
      showGodstoneError('#godstone-bulk-error', '');
      const count = materials.filter(material => selected.has(String(material.uid))).length;
      document.querySelector('.godstone-bulk-total').innerHTML = `已选 ${count} 项 · 合计 <b>${ready ? money(count * Number(preset.quantity) * Number(preset.unitPrice)) : '—'}</b>`;
    });
    showGodstoneError('#godstone-bulk-error', '');
  }
  function openGodstoneBulkDialog(tier = godstoneActiveTier) {
    selectGodstoneTier(tier);
    godstoneBulkSelections = {};
    renderGodstoneBulkDialog();
    document.querySelector('#godstone-bulk-dialog').showModal();
  }
  function confirmGodstoneBulkPurchase() {
    const dialog = document.querySelector('#godstone-bulk-dialog');
    if (!dialog.open || godstoneBulkSaving) return;
    const tier = godstoneActiveTier, preset = godstonePurchasePresets[tier];
    const materials = godstoneMaterialsForTier(tier);
    const selected = materials.filter(material => godstoneBulkSelections[tier]?.has(String(material.uid)));
    const fail = message => showGodstoneError('#godstone-bulk-error', message);
    if (!validGodstonePreset(preset)) return fail('请先保存当前档位的有效预设。');
    if (!selected.length) return fail('请至少勾选一种材料。');
    const unitPrice = Number(preset.unitPrice), quantity = Number(preset.quantity), total = unitPrice * quantity;
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(total * selected.length)) return fail('采购合价过大，请调低单价或数量。');
    if (selected.some(material => !data.m.some(item => item.id === material.id))) return fail('所选材料已不存在，请重新打开一键采购。');
    const stamp = Date.now();
    const entries = selected.map((material, index) => ({
      id: `godstone-purchase-${stamp}-${index}-${Math.random().toString(16).slice(2)}`,
      materialId: material.id, date: today(), quantity, unitPrice, total, tax: 0
    }));
    const previousStorage = new Map(backupStorageKeys.map(key => [key, localStorage.getItem(key)]));
    godstoneBulkSaving = true;
    document.querySelector('#godstone-bulk-confirm').disabled = true;
    purchases.unshift(...entries);
    try { refreshNpcRecommendations(); save(); }
    catch (error) {
      purchases.splice(0, entries.length);
      godstoneBulkSaving = false;
      document.querySelector('#godstone-bulk-confirm').disabled = false;
      try {
        previousStorage.forEach((value, key) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value));
        refreshNpcRecommendations();
      } catch (restoreError) { return fail(`保存失败，自动恢复账本也失败：${restoreError.message || restoreError}。请先不要继续录入，并导出账本核对。`); }
      return fail(`保存失败，原账本已保留：${error.message || error}`);
    }
    godstoneBulkSaving = false;
    dialog.close();
    renderGuide();
  }
  function openCraftScripExchangeDetail(uid) {
    const material = data.m.find(item => String(item.uid) === String(uid));
    const routes = craftScripRoutesFor(uid);
    if (!material || !routes.length) return;
    document.querySelector('#bundle-detail-meta').textContent = '材料指导价 > 工票材料';
    document.querySelector('#bundle-detail-title').textContent = material.n + '工票兑换详情';
    const rows = routes.map(route => `<tr><td><span class="scrip-ticket ${route.ticket}">${craftScripTicketLabel(route.ticket)}</span></td><td>${route.ticketCost} 张</td><td>${route.outputQuantity || 1} 个</td><td>${route.source || '工票兑换'}</td></tr>`).join('');
    document.querySelector('#bundle-detail-content').innerHTML = `<div class="cards"><div class="card"><small>市场参考价</small><b>${marketPriceMarkup(material)}</b><div class="meta">仅作市场采购参考</div></div><div class="card"><small>采购平均价</small><b>${purchaseAverage(material) ? money(purchaseAverage(material)) : '未采购'}</b><div class="meta">历史采购均价</div></div></div><section class="sales-history"><h3>兑换比例</h3><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>票种</th><th>所需工票</th><th>获得数量</th><th>来源说明</th></tr></thead><tbody>${rows}</tbody></table></div><div class="note">工票仅代表取得方式，不会被虚构为金币固定价，也不改变市场价、采购均价或历史成本。</div></section>`;
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  function openCraftScripManualDialog(id = null, ticketPreset = null) {
    loadItemIndex();
    const dialog = document.querySelector('#craft-scrip-manual-dialog');
    const route = id ? craftScripManualExchanges.find(item => String(item.id) === String(id)) : null;
    state.craftScripManualEditingId = route?.id || null;
    document.querySelector('#craft-scrip-manual-title').textContent = route ? '编辑本机工票兑换材料' : '添加本机工票兑换材料';
    document.querySelector('#craft-scrip-manual-id').value = route?.id || '';
    document.querySelector('#craft-scrip-manual-material').value = route?.name || route?.itemId || '';
    document.querySelector('#craft-scrip-manual-ticket').value = route?.ticket || ticketPreset || 'orange';
    document.querySelector('#craft-scrip-manual-cost').value = route?.ticketCost || '';
    document.querySelector('#craft-scrip-manual-output').value = route?.outputQuantity || 1;
    document.querySelector('#craft-scrip-manual-source').value = route?.source || '';
    document.querySelector('#craft-scrip-manual-resolved').textContent = route ? `当前物品 ID：${route.itemId}` : '可填写已收录材料的中文名或物品 ID；未收录名称可稍后在道具索引加载完成后再试。';
    const error = document.querySelector('#craft-scrip-manual-error'); error.hidden = true; error.textContent = '';
    if (!dialog.open) dialog.showModal();
  }
  function saveCraftScripManualDialog(event) {
    event.preventDefault();
    const materialInput = document.querySelector('#craft-scrip-manual-material');
    const material = findCraftScripMaterial(materialInput.value);
    const ticket = document.querySelector('#craft-scrip-manual-ticket').value;
    const ticketCost = Number(document.querySelector('#craft-scrip-manual-cost').value || 0);
    const outputQuantity = Number(document.querySelector('#craft-scrip-manual-output').value || 0);
    const source = document.querySelector('#craft-scrip-manual-source').value.trim();
    const error = document.querySelector('#craft-scrip-manual-error');
    const fail = (message, input) => { error.textContent = message; error.hidden = false; input?.focus(); };
    if (!material) return fail('未找到材料。请填写已收录的中文名或物品 ID；道具索引仍在加载时可稍后重试。', materialInput);
    if (!(ticketCost > 0)) return fail('请填写大于 0 的所需工票。', document.querySelector('#craft-scrip-manual-cost'));
    if (!(outputQuantity > 0)) return fail('请填写大于 0 的获得数量。', document.querySelector('#craft-scrip-manual-output'));
    const id = state.craftScripManualEditingId || `manual-scrip-${Date.now()}`;
    const route = { id, itemId: String(material.uid), name: material.n, ticket, ticketCost, outputQuantity, source, manual: true, active: true, verified: false, scope: '本机手动维护' };
    const index = craftScripManualExchanges.findIndex(item => String(item.id) === String(id));
    if (index >= 0) craftScripManualExchanges[index] = { ...craftScripManualExchanges[index], ...route };
    else craftScripManualExchanges.push(route);
    refreshCraftScripConfig();
    document.querySelector('#craft-scrip-manual-dialog').close();
    renderGuide();
  }
  function openCraftScripCollectibleDetail(uid) {
    const spec = (craftScrips.collectables || []).find(item => String(item.itemId) === String(uid));
    if (!spec) return;
    let detail = craftScripCollectibleCost(spec);
    const material = data.m.find(item => String(item.uid) === String(uid));
    const dialog = document.querySelector('#bundle-detail-dialog');
    const request = detail.request;
    if (request && !detail.simulation) {
      startCraftScripSimulation(uid, request);
      detail = craftScripCollectibleCost(spec);
    }
    document.querySelector('#bundle-detail-meta').textContent = '材料指导价 > 工票材料 > 收藏品成本';
    document.querySelector('#bundle-detail-title').textContent = (material?.n || spec.name || uid) + '收藏品成本';
    const macroLabel = detail.request
      ? `后台模拟宏 · ${detail.seconds} 秒 · 初期品质 ${detail.initialQuality} · 稳定收藏价值至少 ${detail.macro?.collectability}`
      : `攻略宏 · ${detail.seconds} 秒 · 需 2 份 HQ 裸麦粉`;
    const simulationNotice = detail.macro?.scripts
      ? `<details><summary>${macroLabel}</summary>${detail.macro.scripts.map(script => `<pre>${escapeTradeHtml(script)}</pre>`).join('')}</details>`
      : detail.simulation?.error ? '<button type="button" class="btn secondary" data-scrip-simulation-retry>重试后台模拟</button>' : '';
    const rows = detail.rows.map(row => {
      const label = itemLabelMarkup(row.uid, materialName(row.uid), { hq: row.quality === 'hq' });
      const ingredient = `<button type="button" class="bundle-link" data-craft-scrip-ingredient="${row.uid}"${row.quality === 'hq' ? ' data-craft-scrip-quality="hq"' : ''}>${label}</button>`;
      return `<tr><td class="label">${ingredient}</td><td>${row.batchQuantity}</td><td>${recommendationTag(row.choice, row.choice.label)}</td><td>${row.unit > 0 ? money(row.unit) : '—'}</td><td>${row.unit > 0 ? money(row.batchTotal) : '—'}</td></tr>`;
    }).join('');
    const footer = detail.timed
      ? `<tr><th colspan="4">批次材料成本</th><th>${detail.batchMaterial == null ? '—' : money(detail.batchMaterial)}</th></tr>
         <tr><th colspan="3">时间成本</th><td>${detail.macro?.scripts ? `${detail.seconds} 秒` : detail.seconds ? `<a href="${timeCostGuideUrl}" target="_blank" rel="noopener noreferrer" aria-label="查看 ${detail.seconds} 秒制作宏">${detail.seconds} 秒</a>` : '—'}</td><th>${detail.seconds ? money(detail.batchLabor) : '—'}</th></tr>
         <tr><th colspan="4">批次总成本</th><th>${detail.batchCost == null ? '—' : money(detail.batchCost)}</th></tr>`
      : `<tr><th colspan="4">每件材料成本</th><th>${detail.batchMaterial == null ? '等待补价' : money(detail.batchMaterial / detail.yieldCount)}</th></tr>${detail.unitCost == null ? '' : `<tr><th colspan="4">每件估算加工费</th><th>${money(detail.unitCost - detail.batchMaterial / detail.yieldCount)}</th></tr><tr><th colspan="4">每张票成本（每件成本 ÷ ${detail.payout} 张）</th><th>${money(detail.perScrip)}</th></tr>`}`;
    const timeNote = detail.timed ? '' : `<p class="meta">${timeCostSettings.enabled ? '工票制作时间成本已关闭，可在「时间成本设置」中开启。' : '时间成本总开关已关闭。'}</p>`;
    document.querySelector('#bundle-detail-content').innerHTML = `${craftSimulatorLink(detail.recipe?.id)}${simulationNotice}${timeNote}<div class="cards" data-scrip-simulation-item="${Number(spec.itemId)}"><div class="card"><small>制作职业</small><b>${detail.job}</b></div><div class="card"><small>每批产出</small><b>${detail.yieldCount} 个</b></div><div class="card"><small>最高档回报</small><b>${detail.payout || '待补充'} ${detail.payout ? `张 ${craftScripTicketLabel(detail.ticket)}` : ''}</b></div><div class="card"><small>每张票成本</small><b>${detail.perScrip == null ? '—' : money(detail.perScrip)}</b></div></div>${detail.reason ? `<div class="note">${escapeTradeHtml(detail.reason)}，该收藏品暂不参与最低成本推荐。</div>` : ''}<section class="sales-history"><h3>制作材料与成本</h3><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>材料</th><th>批次数量</th><th>采用方式</th><th>单价</th><th>批次合价</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">暂无可用配方</td></tr>'}</tbody><tfoot>${footer}</tfoot></table></div></section>`;
    dialog.querySelector('[data-scrip-simulation-retry]')?.addEventListener('click', () => {
      craftScripSimulations.delete(craftScripSimulationKey(request));
      openCraftScripCollectibleDetail(uid);
    });
    dialog.querySelectorAll('[data-craft-scrip-ingredient]').forEach(button => button.onclick = () => openCraftScripIngredientDetail(
      button.dataset.craftScripIngredient, spec.itemId, new Set([String(spec.itemId)]), button.dataset.craftScripQuality));
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  function openCraftScripIngredientDetail(uid, rootId, trail = new Set(), quality) {
    uid = String(uid);
    const material = data.m.find(item => String(item.uid) === uid) || { id: 'craft-scrip-' + uid, uid, n: materialName(uid) };
    const hq = quality === 'hq';
    const recipe = hq ? null : recipeCandidatesFor(uid)[0];
    const nextTrail = new Set(trail); nextTrail.add(uid);
    const yieldCount = Math.max(1, Number(recipe?.y || 1));
    const rows = (recipe?.a || []).reduce((result, _, index, list) => {
      if (index % 2) return result;
      const child = String(list[index]), quantity = Number(list[index + 1] || 0);
      if (!child || !(quantity > 0)) return result;
      const childMaterial = data.m.find(item => String(item.uid) === child) || { id: 'craft-scrip-' + child, uid: child, n: materialName(child) };
      const choice = submarineCraftInputChoice(child, nextTrail), hasRecipe = recipeCandidatesFor(child).length > 0 && !nextTrail.has(child);
      result.push(`<tr><td class="label">${hasRecipe ? `<button type="button" class="bundle-link" data-craft-scrip-ingredient="${child}">${itemLabelMarkup(child, childMaterial.n)}</button>` : itemLabelMarkup(child, childMaterial.n)}</td><td>${quantity}</td><td>${choice.price > 0 ? money(choice.price) : '等待补价'}</td><td>${choice.price > 0 ? money(choice.price * quantity / yieldCount) : '—'}</td><td><button class="btn secondary" data-craft-scrip-purchase="${child}">记录采购</button></td></tr>`);
      return result;
    }, []).join('');
    const root = (craftScrips.collectables || []).find(item => String(item.itemId) === String(rootId));
    const hqPrices = hq ? equipmentSaleDirectCandidates(uid, 'hq', true) : null;
    const marketLabel = hq ? 'HQ 市场参考价（含税）' : '市场参考价';
    const marketPrice = hqPrices ? (hqPrices.market.price > 0 ? money(hqPrices.market.price) : '待补价') : marketPriceMarkup(material);
    const boughtPrice = hqPrices ? hqPrices.recorded.price : purchaseAverage(material);
    document.querySelector('#bundle-detail-meta').textContent = `材料指导价 > 工票材料 > ${root?.name || '收藏品'} > 下级材料`;
    document.querySelector('#bundle-detail-title').textContent = material.n + (hq ? ' HQ 采购详情' : recipe ? '制作配方' : '基础材料');
    document.querySelector('#bundle-detail-content').innerHTML = `<div class="modal-actions" style="justify-content:flex-start"><button class="btn secondary" data-craft-scrip-back="${rootId}">返回收藏品成本</button><button class="btn" data-craft-scrip-purchase="${uid}">记录采购</button></div><div class="cards"><div class="card"><small>${marketLabel}</small><b>${marketPrice}</b></div><div class="card"><small>${hq ? 'HQ 采购平均价' : '采购平均价'}</small><b>${boughtPrice > 0 ? money(boughtPrice) : '未采购'}</b></div>${recipe ? `<div class="card"><small>每批产出</small><b>${yieldCount} 个</b></div>` : ''}</div>${recipe ? `<section class="sales-history"><h3>直接制作素材</h3><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>材料</th><th>数量</th><th>当前单价</th><th>分摊合价</th><th>采购</th></tr></thead><tbody>${rows}</tbody></table></div></section>` : hq ? '' : '<div class="note">该物品没有已收录制作配方，可直接记录采购价格。</div>'}`;
    document.querySelectorAll('[data-craft-scrip-ingredient]').forEach(button => button.onclick = () => openCraftScripIngredientDetail(button.dataset.craftScripIngredient, rootId, nextTrail));
    document.querySelectorAll('[data-craft-scrip-purchase]').forEach(button => button.onclick = () => {
      const target = data.m.find(item => String(item.uid) === String(button.dataset.craftScripPurchase));
      if (!target) return;
      if (hq) {
        state.purchaseDetailReturn = () => openCraftScripIngredientDetail(uid, rootId, trail, quality);
        openPurchase(target, null, { fixedQuality: 'hq' });
      } else openPurchaseManager(target);
    });
    document.querySelector('[data-craft-scrip-back]')?.addEventListener('click', () => openCraftScripCollectibleDetail(rootId));
    document.querySelector('#bundle-detail-dialog .detail-modal').scrollTop = 0;
  }
  function openSubmarineMaterialSourceDetail(uid, history = []) {
    const material = data.m.find(item => String(item.uid) === String(uid));
    if (!material) return;
    const choice = submarineSourceChoice(material);
    const craftRows = submarineCraftInputBreakdown(material.uid);
    const craftRecipe = recipeCandidatesFor(material.uid)[0], craftYield = Math.max(1, Number(craftRecipe?.y) || 1);
    const craftBatchTotal = craftRows.reduce((sum, row) => sum + row.batchTotal, 0);
    const timedCraft = submarineTimeEnabled() ? submarineTimedCraftQuote(material.uid) : null;
    const craftTotal = timedCraft ? timedCraft.price : craftBatchTotal / craftYield;
    const craftMissing = craftRows.some(row => !(row.unit > 0)) || Boolean(timedCraft?.missing?.length);
    const ownCraftLabor = timedCraft ? timedCraft.ownSeconds * Number(timeCostSettings.hourlyRate || 0) / 3600 : 0;
    const craftFooter = craftYield > 1
      ? `下级来源批次合价 ${craftMissing ? '部分未获取' : money(craftBatchTotal)} ÷ 每批产出 ${craftYield} 个${timedCraft ? ` + 本步人工 ${money(ownCraftLabor)}` : ''}`
      : `按当前来源制作成本${timedCraft ? ` + 本步人工 ${money(ownCraftLabor)}` : ''}`;
    const craftTable = craftRows.length ? `<section class="sales-history"><h3>自制成本采用的下级来源${craftYield > 1 ? ` · 每批产出 ${craftYield} 个` : ''}</h3><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>下级材料</th><th>数量</th><th>采用方式</th><th>单价</th><th>${craftYield > 1 ? '批次合价' : '合价'}</th><th>操作</th></tr></thead><tbody>${craftRows.map(row => `<tr><td class="label"><button type="button" class="bundle-link" data-source-detail-ingredient="${row.uid}">${itemLabelMarkup(row.uid, materialName(row.uid))}</button></td><td>${Number(row.batchQuantity.toFixed(4))}</td><td>${recommendationTag(row.choice, row.choice.label)}</td><td>${row.unit > 0 ? money(row.unit) : '未获取'}</td><td>${row.unit > 0 ? money(row.batchTotal) : '—'}</td><td><button type="button" class="btn secondary" data-source-detail-purchase="${row.uid}">记录采购</button></td></tr>`).join('')}</tbody><tfoot><tr><th colspan="5">${craftFooter}</th><th>${craftMissing ? '部分未获取' : money(craftTotal)}</th></tr></tfoot></table></div></section>` : '';
    const previousUid = history[history.length - 1], previousMaterial = previousUid ? data.m.find(item => String(item.uid) === String(previousUid)) : null;
    const actions = `<div class="modal-actions" style="justify-content:flex-start">${previousMaterial ? `<button type="button" class="btn secondary" data-source-detail-back>返回${previousMaterial.n}来源比价</button>` : ''}<button type="button" class="btn" data-source-detail-purchase="${material.uid}">记录采购</button></div>`;
    document.querySelector('#bundle-detail-meta').textContent = '材料指导价 > 潜水艇推荐材料 > 来源比价';
    document.querySelector('#bundle-detail-title').textContent = material.n + '来源比价';
    const recordedCost = recordedPurchaseCostChoice(material);
    document.querySelector('#bundle-detail-content').innerHTML = `${actions}<div class="cards"><div class="card"><small>推荐方式</small><b>${choice.label}</b><div class="meta">${choice.source}</div></div><div class="card"><small>当前最低有效单价</small><b>${choice.price > 0 ? money(choice.price) : '待补价'}</b><div class="meta">仅比较有效的正数价格</div></div></div>${recordedCost ? `<p class="meta">已录入采购均价 ${money(recordedCost.price)}：制作成本优先采用采购价；推荐方式仅供后续购买参考。</p>` : ''}${sourceChoiceComparisonTable(choice)}${craftTable}`;
    document.querySelectorAll('[data-source-detail-ingredient]').forEach(button => button.onclick = () => openSubmarineMaterialSourceDetail(button.dataset.sourceDetailIngredient, [...history, String(material.uid)]));
    document.querySelectorAll('[data-source-detail-purchase]').forEach(button => button.onclick = () => {
      const target = data.m.find(item => String(item.uid) === String(button.dataset.sourceDetailPurchase));
      if (!target) return;
      state.purchaseDetailReturn = () => openSubmarineMaterialSourceDetail(uid, history);
      document.querySelector('#bundle-detail-dialog').close();
      openPurchase(target, null, { detailQuality: 'nq' });
    });
    document.querySelector('[data-source-detail-back]')?.addEventListener('click', () => openSubmarineMaterialSourceDetail(previousUid, history.slice(0, -1)));
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  function openNpcMaterialDetail(uid) {
    const material = data.m.find(item => String(item.uid) === String(uid)), comparison = npcComparison(uid), leaves = [...selfCraftLeafIds(uid)].map(leafId => {
      const leaf = data.m.find(item => String(item.uid) === String(leafId)), unit = materialUnitPrice(leaf);
      return { name: materialName(leafId), quantity: 1, cost: unit, uid: Number(leafId) };
    }).sort((left, right) => left.uid - right.uid);
    if (!material || !comparison || !comparison.hasCraftRoute) return;
    document.querySelector('#bundle-detail-meta').textContent = '材料指导价 > 潜水艇推荐材料 > NPC 购买材料';
    document.querySelector('#bundle-detail-title').textContent = material.n + ' 采购与自制详情';
    const choice = npcCostChoice(material, comparison), purchase = purchaseAverage(material);
    document.querySelector('#bundle-detail-content').innerHTML = `<div class="cards"><div class="card"><small>NPC 采购价</small><b>${money(comparison.price)}</b><div class="meta">${comparison.source}</div></div><div class="card"><small>采购平均价</small><b>${purchase > 0 ? money(purchase) : '未采购'}</b><div class="meta">全历史含税采购均价</div></div><div class="card"><small>当前采用成本</small><b>${money(choice.price)}</b><div class="meta">${choice.source}较低</div></div><div class="card"><small>自制价格</small><b>${comparison.self == null ? '等待市场价' : money(comparison.self)}</b><div class="meta">按当前采购均价 / 市场参考价递归估算</div></div></div><section class="sales-history"><h3>自制基础素材参考</h3>${costTable(leaves, '参考成本', comparison.self || 0)}</section>`;
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  function openNpcMaterialManager() {
    const dialog = document.querySelector('#npc-material-dialog');
    const catalog = submarineCatalogIds();
    const entries = submarineNpcMaterials();
    document.querySelector('#npc-material-list').innerHTML = `<div class="table-wrap history-table"><table class="ledger"><thead><tr><th>材料</th><th>NPC 售卖价</th><th>采购平均价</th><th>自制价</th><th>购买来源</th><th>记录采购</th><th>操作</th></tr></thead><tbody>${entries.map(material => { const spec = npcMaterial(material), comparison = npcComparison(material.uid), purchase = purchaseAverage(material), craftable = comparison?.hasCraftRoute, name = itemLabelMarkup(material.uid, material.n); return `<tr class="npc-row"><td class="label">${craftable ? `<button class="bundle-link" data-npc-detail="${material.uid}">${name}</button>` : name}</td><td>${money(spec.price)}</td><td>${purchase > 0 ? money(purchase) : '未采购'}</td><td>${craftable ? (comparison.self == null ? '等待市场价' : money(comparison.self)) : '—'}</td><td>${spec.source}</td><td><button class="btn secondary" data-purchase="${material.id}">记录采购</button></td><td><button class="btn secondary" data-npc-remove="${material.uid}">移出 NPC 分类</button></td></tr>`; }).join('') || '<tr><td colspan="7" class="empty">暂无 NPC 固定材料</td></tr>'}</tbody></table></div>`;
    document.querySelector('#npc-material-search').oninput = event => {
      const query = event.target.value.trim().toLowerCase();
      const results = otherSearchResults(query).filter(material => catalog.has(String(material.uid))).slice(0, 30);
      document.querySelector('#npc-material-results').innerHTML = !query ? '' : `<div class="table-wrap history-table"><table class="ledger"><thead><tr><th>材料</th><th>物品 ID</th><th></th></tr></thead><tbody>${results.map(material => `<tr><td class="label">${itemLabelMarkup(material.uid, material.n)}</td><td>${material.uid}</td><td><button class="btn secondary" data-npc-select="${material.uid}">设为 NPC 材料</button></td></tr>`).join('') || '<tr><td colspan="3" class="empty">未找到潜水艇推荐材料名录内的匹配材料。</td></tr>'}</tbody></table></div>`;
      document.querySelectorAll('[data-npc-select]').forEach(button => button.onclick = () => {
        const material = results.find(row => String(row.uid) === button.dataset.npcSelect);
        if (!material) return;
        document.querySelector('#npc-material-id').value = material.uid;
        document.querySelector('#npc-material-name').value = material.n;
        document.querySelector('#npc-material-price').focus();
      });
    };
    document.querySelectorAll('[data-npc-remove]').forEach(button => button.onclick = () => {
      const uid = String(button.dataset.npcRemove), builtIn = Boolean(materialSources[uid]?.npc);
      if (builtIn) npcMaterialConfig.disabled = [...new Set([...(npcMaterialConfig.disabled || []), uid])];
      else delete npcMaterialConfig.added?.[uid];
      invalidateNpcMaterials(); ensureSubmarineMaterials(); syncPurchaseCosts(); save(); openNpcMaterialManager(); renderGuide();
    });
    document.querySelectorAll('[data-purchase]').forEach(button => button.onclick = () => {
      const material = data.m.find(item => item.id === button.dataset.purchase);
      if (material) openPurchaseManager(material);
    });
    document.querySelectorAll('[data-npc-detail]').forEach(button => button.onclick = () => openNpcMaterialDetail(button.dataset.npcDetail));
    if (!dialog.open) dialog.showModal();
  }
  function periodPurchases(material) {
    const now = new Date(), mode = state.purchasePeriod || 'month', start = new Date(now);
    if (mode === 'week') start.setDate(now.getDate() - 6);
    if (mode === 'month') start.setMonth(now.getMonth(), 1);
    if (mode === 'year') start.setMonth(0, 1);
    start.setHours(0, 0, 0, 0);
    return purchaseRows(material).filter(row => new Date(row.date) >= start);
  }
  function openPurchaseManager(material) {
    state.purchaseManagerMaterialId = material.id;
    renderPurchaseManager();
  }
  const purchaseSourceLabel = row => row?.kind === 'exchange'
    ? `兑换采购 · ${row.exchangeSource || '兑换'}`
    : '直接采购';
  const purchaseDateLabel = row => `${row.date}${window.PurchaseOcr.validTime(row.time) ? ` ${row.time}` : ''}`;
  function renderPurchaseManager() {
    const material = data.m.find(item => item.id === state.purchaseManagerMaterialId);
    const dialog = document.querySelector('#purchase-manager-dialog');
    if (!material) { if (dialog.open) dialog.close(); return; }
    const visible = periodPurchases(material);
    const values = visible.map(row => Number(row.unitPrice || 0)).filter(Boolean);
    const quantity = visible.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const average = purchaseAverage(material);
    document.querySelector('#purchase-manager-meta').textContent = isCrystal(material) ? '材料指导价 > 水晶价格' : '材料指导价';
    document.querySelector('#purchase-manager-title').textContent = material.n + '采购价格';
    document.querySelector('#purchase-manager-average').textContent = `全历史采购均价：${purchaseAverage(material) ? money(purchaseAverage(material)) : '暂无采购记录'}`;
    document.querySelector('#purchase-manager-content').innerHTML = `<div class="purchase-stats"><div class="card metric"><small>本期最高单价</small><b>${values.length ? money(Math.max(...values)) : '—'}</b></div><div class="card metric"><small>本期最低单价</small><b>${values.length ? money(Math.min(...values)) : '—'}</b></div><div class="card metric"><small>采购平均单价</small><b>${average ? money(average) : '—'}</b></div></div><div class="filter"><button class="btn secondary" data-manager-period="week">周</button><button class="btn secondary" data-manager-period="month">月</button><button class="btn secondary" data-manager-period="year">年</button></div><div class="table-wrap"><table class="ledger"><thead><tr><th>日期／时间</th><th>来源</th><th>购买数量</th><th>单价</th><th>税率</th><th>合价（含税）</th><th>操作</th></tr></thead><tbody>${visible.map(row => `<tr><td>${purchaseDateLabel(row)}</td><td>${purchaseSourceLabel(row)}</td><td>${row.quantity}</td><td>${money(row.unitPrice)}</td><td>${Math.round(row.tax * 100)}%</td><td>${money(row.total)}</td><td><button class="btn secondary" data-manager-edit="${row.id}">编辑</button> <button class="btn secondary" data-manager-delete="${row.id}">删除</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">本期暂无采购记录</td></tr>'}</tbody></table></div>`;
    document.querySelector('#purchase-manager-add').onclick = () => openPurchase(material);
    document.querySelectorAll('[data-manager-period]').forEach(button => {
      button.classList.toggle('active', button.dataset.managerPeriod === (state.purchasePeriod || 'month'));
      button.setAttribute('aria-pressed', String(button.classList.contains('active')));
      button.onclick = () => { state.purchasePeriod = button.dataset.managerPeriod; renderPurchaseManager(); };
    });
    document.querySelectorAll('[data-manager-edit]').forEach(button => button.onclick = () => { const entry = purchases.find(row => row.id === button.dataset.managerEdit); if (entry) openPurchase(material, entry); });
    document.querySelectorAll('[data-manager-delete]').forEach(button => button.onclick = () => {
      const index = purchases.findIndex(row => row.id === button.dataset.managerDelete);
      if (index < 0 || !confirm('删除这条采购记录？删除后会重算采购均价。')) return;
      purchases.splice(index, 1); refreshNpcRecommendations(); save(); invalidateWatchCraftQuotes(); renderPurchaseManager(); if (state.page === 'watch') renderWatch(); else renderGuide(); if (watchCraftDetail) refreshWatchCraftDetail();
    });
    if (!dialog.open) dialog.showModal();
  }
  function renderPurchaseDetail() {
    const material = data.m.find(item => item.id === state.selectedMaterial);
    if (!material) { state.guideView = 'basic'; state.basicCategory = 'equipment'; return renderGuide(); }
    const visible = periodPurchases(material);
    const values = visible.map(row => row.unitPrice);
    const quantity = visible.reduce((sum, row) => sum + row.quantity, 0);
    const average = quantity ? visible.reduce((sum, row) => sum + row.total, 0) / quantity : 0;
    const title = isCrystal(material) ? '水晶价格' : '材料指导价';
    document.querySelector('#guide').innerHTML = `<div class="header"><div><div class="meta">材料指导价 &gt; ${title} &gt; ${material.n}</div><h1>${material.n}采购价格</h1><div class="sub">采购均价 ${purchaseAverage(material) ? money(purchaseAverage(material)) : '未采购'}</div></div><div><button id="back-guide" class="btn secondary">← 返回材料价格</button> <button id="add-purchase" class="btn">+ 记录采购</button></div></div><div class="cards"><div class="card metric"><small>本期最高单价</small><b>${values.length ? money(Math.max(...values)) : '—'}</b></div><div class="card metric"><small>本期最低单价</small><b>${values.length ? money(Math.min(...values)) : '—'}</b></div><div class="card metric"><small>本期平均单价</small><b>${values.length ? money(average) : '—'}</b></div></div><div class="filter"><button class="btn secondary" data-period="week">周</button><button class="btn secondary" data-period="month">月</button><button class="btn secondary" data-period="year">年</button></div><div class="table-wrap"><table class="ledger"><thead><tr><th>日期／时间</th><th>购买数量</th><th>单价</th><th>税率</th><th>合价（含税）</th><th>操作</th></tr></thead><tbody>${visible.map(row => `<tr><td>${purchaseDateLabel(row)}</td><td>${row.quantity}</td><td>${money(row.unitPrice)}</td><td>${Math.round(row.tax * 100)}%</td><td>${money(row.total)}</td><td><button class="btn secondary" data-edit-purchase="${row.id}">编辑</button> <button class="btn secondary" data-delete-purchase="${row.id}">删除</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">本期暂无采购记录</td></tr>'}</tbody></table></div>`;
    document.querySelector('#back-guide').onclick = () => { state.guideView = 'basic'; state.basicCategory = isCrystal(material) ? 'crystals' : state.basicCategory; state.selectedMaterial = null; render(); };
    document.querySelector('#add-purchase').onclick = () => openPurchase(material);
    document.querySelectorAll('[data-edit-purchase]').forEach(button => button.onclick = () => openPurchase(material, purchases.find(row => row.id === button.dataset.editPurchase)));
    document.querySelectorAll('[data-delete-purchase]').forEach(button => button.onclick = () => {
      const index = purchases.findIndex(row => row.id === button.dataset.deletePurchase);
      if (index < 0 || !confirm('删除这条采购记录？删除后会重算采购均价。')) return;
      purchases.splice(index, 1); refreshNpcRecommendations(); save(); renderPurchaseDetail();
    });
    document.querySelectorAll('[data-period]').forEach(button => {
      button.classList.toggle('active', button.dataset.period === (state.purchasePeriod || 'month'));
      button.setAttribute('aria-pressed', String(button.classList.contains('active')));
      button.onclick = () => { state.purchasePeriod = button.dataset.period; renderPurchaseDetail(); };
    });
  }
  function openPurchase(material, purchase = null, options = {}) {
    if (!document.querySelector('#purchase-quality')) document.querySelector('#purchase-direct-fields').insertAdjacentHTML('afterbegin', '<label>品质<select id="purchase-quality"><option value="unknown">未记录品质</option><option value="hq">HQ</option><option value="nq">NQ</option></select></label>');
    const qualitySelect = document.querySelector('#purchase-quality');
    qualitySelect.value = options.fixedQuality || purchase?.quality || options.detailQuality || 'unknown';
    document.querySelector('#purchase-detail-hq')?.remove();
    qualitySelect.closest('label').hidden = Boolean(options.fixedQuality || (options.detailQuality && !purchase));
    if (options.detailQuality && !options.fixedQuality && !purchase) {
      qualitySelect.closest('label').insertAdjacentHTML('afterend', `<label id="purchase-detail-hq" style="display:flex;align-items:center;gap:8px">是否 HQ <input type="checkbox" style="width:auto" ${options.detailQuality === 'hq' ? 'checked' : ''}></label>`);
      document.querySelector('#purchase-detail-hq input').onchange = event => { qualitySelect.value = event.currentTarget.checked ? 'hq' : 'nq'; };
    }
    const matchingRoutes = exchangeRoutesFor(material.uid).map(route => ({ ...route, index: route.routeIndex }));
    const kind = document.querySelector('#purchase-kind');
    const kindHint = document.querySelector('#purchase-kind-hint');
    const purchaseError = document.querySelector('#purchase-error');
    kind.innerHTML = `<option value="direct">直接市场购买</option>${matchingRoutes.map(route => `<option value="exchange:${route.index}">${route.kind} · ${route.label}</option>`).join('')}`;
    kind.value = purchase?.kind === 'exchange' ? `exchange:${purchase.exchangeRoute}` : 'direct';
    document.querySelector('#purchase-kind-label').hidden = matchingRoutes.length === 0;
    kindHint.hidden = matchingRoutes.length === 0;
    kindHint.textContent = matchingRoutes.length ? `可选：市场购买、${matchingRoutes.map(route => route.kind).filter((value, index, values) => values.indexOf(value) === index).join('、')}` : '';
    purchaseError.hidden = true;
    purchaseError.textContent = '';
    document.querySelector('#purchase-voucher-summary').hidden = true;
    document.querySelector('#purchase-title').textContent = (purchase ? '编辑采购 ' : '采购 ') + material.n;
    document.querySelector('.purchase-image-actions').hidden = Boolean(purchase);
    document.querySelector('#purchase-capture-controls').hidden = !desktopBridge;
    if (desktopBridge) refreshPurchaseCaptureDisplays();
    document.querySelector('#purchase-date').value = purchase?.date || today();
    document.querySelector('#purchase-time').value = purchase?.time || '';
    document.querySelector('#purchase-quantity').value = purchase?.kind === 'exchange' ? '' : (purchase?.quantity || '');
    document.querySelector('#purchase-tax').value = String(purchase?.tax ?? 0.05);
    document.querySelector('#purchase-unit').value = purchase?.kind === 'exchange' ? '' : moneyInputValue(purchase?.unitPrice);
    document.querySelector('#purchase-total').value = purchase?.kind === 'exchange' ? '' : moneyInputValue(purchase?.total);
    document.querySelector('#purchase-exchange-turns').value = purchase?.exchangeTurns || 1;
    document.querySelector('#purchase-source-price').value = moneyInputValue(purchase?.exchangeSourceUnitPrice);
    state.purchaseEditMode = 'unit'; state.selectedMaterial = material.id;
    state.editingPurchaseId = purchase?.id || null;
    const syncMode = (applyDefault = false) => {
      const routeIndex = kind.value.startsWith('exchange:') ? Number(kind.value.slice(9)) : null;
      const route = routeIndex == null ? null : exchangeSources.routes?.[routeIndex];
      const exchangeFields = document.querySelector('#purchase-exchange-fields'), directFields = document.querySelector('#purchase-direct-fields');
      exchangeFields.hidden = !route; directFields.hidden = Boolean(route);
      document.querySelector('#purchase-time').closest('label').hidden = Boolean(route);
      if (!route) return;
      const sourceMaterial = route.carrierId ? data.m.find(item => String(item.uid) === String(route.carrierId)) : null;
      const sourceField = document.querySelector('#purchase-source-price');
      const defaultPrice = route.carrierId ? directSourceChoice(sourceMaterial).price : ticketUnitCost();
      if (applyDefault && sourceField.value === '') sourceField.value = moneyInputValue(defaultPrice);
      sourceField.readOnly = false;
      document.querySelector('#purchase-source-price-label').firstChild.textContent = route.carrierId ? `${sourceMaterial?.n || '凭证'}单价（G / 个）` : '天穹票单价（G / 张）';
      document.querySelector('#purchase-exchange-note').textContent = route.carrierId
        ? `不维护凭证库存；本次兑换按填写的 ${sourceMaterial?.n || '凭证'} 单价结转。`
        : `天穹票不可囤货；每次使用 ${route.ticketCost} 张，默认 ${money(ticketUnitCost())} / 张。`;
      const turns = Math.max(0, Number(document.querySelector('#purchase-exchange-turns').value || 0));
      const outputQuantity = Number(route.outputs?.[String(material.uid)] || 0) * turns;
      const sourceQuantity = route.carrierId ? turns : turns * Number(route.ticketCost || 0);
      const total = nonNegativeNumber(document.querySelector('#purchase-source-price').value) * sourceQuantity;
      document.querySelector('#purchase-exchange-summary').innerHTML = `获得数量：<b>${outputQuantity}</b> · 合价：<b>${money(total)}</b> · 换算单价：<b>${outputQuantity ? money(total / outputQuantity) : '—'}</b>`;
    };
    state.syncPurchaseMode = syncMode;
    kind.onchange = () => {
      normalizePurchaseMoneyInputs();
      clearPurchaseError();
      document.querySelector('#purchase-source-price').value = '';
      syncMode(true);
    };
    document.querySelector('#purchase-exchange-turns').oninput = () => syncMode(false);
    document.querySelector('#purchase-source-price').oninput = () => syncMode(false);
    syncMode(true);
    document.querySelector('#purchase-dialog').showModal();
  }

  const equipmentSummaryPeriodLabels = { day: '当日', week: '本周', month: '本月', year: '本年', all: '全部' };
  const equipmentSummaryStart = (period, date) => {
    if (period === 'day') return date;
    if (period === 'month') return date.slice(0, 7) + '-01';
    if (period === 'year') return date.slice(0, 4) + '-01-01';
    if (period === 'week') {
      const weekDay = new Date(date + 'T00:00:00Z').getUTCDay();
      return shiftDate(date, -((weekDay + 6) % 7));
    }
    return '';
  };
  const equipmentProfitSummary = category => {
    const options = availableEquipmentGrades(category);
    const selected = selectedEquipmentGrade(category);
    if (!selected) return '';
    const period = state.equipmentSummaryPeriods[category], date = today();
    const start = equipmentSummaryStart(period, date), profitByBundle = new Map();
    for (const entry of sales()) {
      if (start && !(entry.date >= start && entry.date <= date)) continue;
      profitByBundle.set(entry.bundleId, (profitByBundle.get(entry.bundleId) || 0) + (Number(entry.profit) || 0));
    }
    const groupStats = new Map();
    for (const item of ledgerRows(selected.id)) {
      groupStats.set(item.group, (groupStats.get(item.group) || 0) + (profitByBundle.get(item.id) || 0));
    }
    const groups = [...groupStats];
    const totalProfit = groups.reduce((sum, [, profit]) => sum + profit, 0);
    const label = category === 'combat' ? '战职装备' : '生产采集装备';
    const periodOptions = Object.entries(equipmentSummaryPeriodLabels).map(([value, text]) => `<option value="${value}"${value === period ? ' selected' : ''}>${text}</option>`).join('');
    return `<section class="profit-summary equipment-profit-summary"><div class="profit-summary-header"><h2>${label}</h2><div class="equipment-summary-filters"><label><span>统计时间</span><select data-equipment-summary-period="${category}">${periodOptions}</select></label><label><span>装备品级</span><select data-equipment-summary-tier="${category}">${options.map(option => `<option value="${option.id}" ${option.id === selected.id ? 'selected' : ''}>${option.label}</option>`).join('')}</select></label></div></div><table class="ledger"><tbody><tr><th>合计利润</th><td>${money(totalProfit)}</td></tr>${groups.map(([group, profit]) => `<tr><td>${group}</td><td>${money(profit)}</td></tr>`).join('')}</tbody></table><div class="note">统计已完成装备销售的实际净利润。</div></section>`;
  };
  function openSalesHistory() {
    const prefix = state.type + '-';
    const rows = sales().filter(entry => String(entry.bundleId || '').startsWith(prefix));
    document.querySelector('#sales-history-title').textContent = state.type === '770' ? '战职装备销售记录' : '生产采集装备销售记录';
    document.querySelector('#sales-history-content').innerHTML = `<div class="table-wrap history-table"><table class="ledger"><thead><tr><th>日期</th><th>职业 / 分项</th><th>数量</th><th>成交额</th><th>销售成本</th><th>利润</th></tr></thead><tbody>${rows.map(entry => `<tr><td>${entry.date}</td><td class="label">${entry.item}</td><td>${entry.q}</td><td>${money(entry.amount)}</td><td>${money(entry.cost)}</td><td class="profit">${money(entry.profit)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">暂无销售记录</td></tr>'}</tbody></table></div>`;
    document.querySelector('#sales-history-dialog').showModal();
  }
  const equipmentStock = startupDesktopBridge?.getInventorySyncStatus ? window.AccountItems : null;
  let stopEquipmentStock, equipmentStockRows = new Map(), stockDetailId, stockDetailMarkup, updateStockRoleChoices;
  const equipmentStockNumber = value => moneyFormatter.format(value);
  const stockRoleLabel = role => [role.world, role.character].filter(Boolean).join(' · ');
  const equipmentStockConfigured = settings => settings.roleIds.length && settings.sources.length &&
    (!settings.sources.includes('company') || settings.companyRoleId);
  const equipmentStockLabel = result => result.complete ? `${equipmentStockNumber(result.sets)} 套`
    : result.hasData ? `${result.sets ? equipmentStockNumber(result.sets) + ' 套 · ' : ''}部分待同步` : '待同步';
  function renderEquipmentStockDetail(result) {
    const number = equipmentStockNumber;
    const roleMarkup = ({ role, sources, sets, parts, complete }) => {
      const status = sources.length ? equipmentStockLabel({sets,complete,hasData:sources.some(source=>source.at || source.complete)}) : '—';
      const sourceMarkup = sources.map(({key,at,live,complete})=>{
        const date = at ? new Date(at).toLocaleString('zh-CN') : '';
        const label = live ? '游戏内' : date ? `上次同步 ${date}` : '待同步';
        return `<li>${equipmentStock.stockSources[key]} · ${label}${at && !complete ? ' · 部分待同步' : ''}</li>`;
      }).join('');
      const items = parts.map(({ name,required,available })=>{
        const missing = Math.max(0,required*(sets+1)-available);
        return `<tr><td class="label">${escapeTradeHtml(name)}</td><td>${number(required)}</td><td>${number(available)}</td><td>${!sources.length || !missing ? '—' : complete ? number(missing) : '待核对'}</td></tr>`;
      }).join('');
      return `<section class="equipment-stock-role"><h3>${escapeTradeHtml(stockRoleLabel(role))}<span>${status}</span></h3>${sourceMarkup ? `<ul class="sub">${sourceMarkup}</ul>` : '<p class="sub">未为此角色选存放位置</p>'}<div class="table-wrap history-table"><table class="ledger"><thead><tr><th>装备</th><th>每套需要</th><th>已同步 HQ</th><th>凑下一套还缺</th></tr></thead><tbody>${items}</tbody></table></div></section>`;
    };
    const content = document.querySelector('[data-stock-detail-content]');
    const markup = result ? result.roles.map(roleMarkup).join('') : '<p class="sub">请先在游戏库存设置中选择角色和存放位置。</p>';
    if (stockDetailMarkup !== markup) {
      content.innerHTML = markup;
      stockDetailMarkup = markup;
    }
  }
  function updateEquipmentStock() {
    const view = equipmentStock.getEquipmentStock();
    const {settings,characters,error} = view;
    if (document.querySelector('#equipment-stock-settings').open) updateStockRoleChoices?.(view);
    const configured = equipmentStockConfigured(settings);
    const results = new Map();
    for (const button of document.querySelectorAll('#equipment [data-equipment-stock-row]')) {
      const result = configured ? equipmentStock.equipmentStockTotals(equipmentStockRows.get(button.dataset.equipmentStockRow).components,characters) : null;
      results.set(button.dataset.equipmentStockRow,result);
      const label = error ? '待同步' : result ? equipmentStockLabel(result) : '未配置';
      if (button.textContent !== label) button.textContent = label;
      button.classList.toggle('sub', !result?.complete);
    }
    if (document.querySelector('#equipment-stock-details').open) renderEquipmentStockDetail(results.get(stockDetailId));
  }
  function openEquipmentStockSettings() {
    const dialog = document.querySelector('#equipment-stock-settings');
    const form = dialog.querySelector('form');
    const view = equipmentStock.getEquipmentStock();
    const {settings,error} = view;
    const message = form.querySelector('[data-stock-settings-error]');
    message.textContent = error || '';
    message.hidden = !error;
    form.querySelector('[data-stock-settings-fields]').innerHTML = `<fieldset><legend>核对角色</legend><div class="equipment-stock-options" data-stock-role-choices></div></fieldset>
      <fieldset><legend>存放位置</legend><div class="equipment-stock-options">${Object.entries(equipmentStock.stockSources).map(([key,label])=>
      `<label><input type="checkbox" name="source" value="${key}"${settings.sources.includes(key) ? ' checked' : ''}>${label}</label>`).join('')}</div></fieldset>
      <label data-stock-company-label>部队箱计入角色<select name="companyRole"></select></label>`;
    const companyRole = form.elements.companyRole;
    let roles = [], roleChoicesKey;
    const updateCompanyOptions = (preferred = companyRole.value) => {
      const selections = new FormData(form);
      const companyEnabled = selections.getAll('source').includes('company');
      const selected = selections.getAll('role');
      companyRole.replaceChildren(new Option('选择一个角色', ''), ...roles.filter(role=>selected.includes(role.id)).map(role=>new Option(stockRoleLabel(role), role.id)));
      companyRole.value = selected.includes(preferred) ? preferred : '';
      companyRole.disabled = !companyEnabled;
      companyRole.required = companyEnabled;
      form.querySelector('[data-stock-company-label]').hidden = !companyEnabled;
    };
    updateStockRoleChoices = ({roles:nextRoles,currentRoleId}) => {
      const choicesKey = JSON.stringify([nextRoles,currentRoleId]);
      if (choicesKey === roleChoicesKey) return;
      const firstRender = roleChoicesKey === undefined;
      const selected = firstRender ? settings.roleIds : new FormData(form).getAll('role');
      roleChoicesKey = choicesKey;
      roles = nextRoles;
      form.querySelector('[data-stock-role-choices]').innerHTML = roles.map(role=>
        `<label><input type="checkbox" name="role" value="${escapeTradeHtml(role.id)}"${selected.includes(role.id) ? ' checked' : ''}>${escapeTradeHtml(stockRoleLabel(role))}${role.id===currentRoleId ? ' · 当前登录' : ''}</label>`
      ).join('') || '<p class="sub">登录游戏后可选择当前角色，也可在「账号道具数量」添加其他角色。</p>';
      updateCompanyOptions(firstRender ? settings.companyRoleId : companyRole.value);
    };
    updateStockRoleChoices(view);
    form.onchange = event => {
      if (event.target.name !== 'companyRole') updateCompanyOptions();
    };
    const saveButton = form.querySelector('[type="submit"]');
    saveButton.disabled = Boolean(error);
    form.onsubmit = async event => {
      event.preventDefault();
      const values = new FormData(form);
      const roleIds = values.getAll('role'), sources = values.getAll('source');
      if (roleIds.length && !sources.length) {
        message.textContent = '请至少选择一个存放位置。';
        message.hidden = false;
        return;
      }
      saveButton.disabled = true;
      try {
        await equipmentStock.saveEquipmentStock({roleIds,sources,companyRoleId:values.get('companyRole')});
        dialog.close();
      } catch (error) {
        message.textContent = error.message;
        message.hidden = false;
      } finally { saveButton.disabled = false; }
    };
    dialog.showModal();
  }
  function renderEquipment() {
    const root = document.querySelector('#equipment');
    const showGameStock = equipmentStock?.isSyncEnabled();
    if (!showGameStock && stopEquipmentStock) {
      stopEquipmentStock();
      stopEquipmentStock = null;
      equipmentStockRows.clear();
    }
    if (!state.type) {
      stopEquipmentStock?.();
      stopEquipmentStock = null;
      root.innerHTML = `<div class="header"><div><div class="meta">装备售卖 · 7.5</div><h1>装备销售利润统计</h1></div></div><div class="equipment-summaries">${equipmentProfitSummary('combat')}${equipmentProfitSummary('gathering')}</div>`;
      root.querySelectorAll('[data-equipment-summary-tier]').forEach(select => select.onchange = event => {
        const category = event.currentTarget.dataset.equipmentSummaryTier;
        setSelectedEquipmentGrade(category, event.currentTarget.value);
        renderEquipment();
      });
      root.querySelectorAll('[data-equipment-summary-period]').forEach(select => select.onchange = () => {
        const category = select.dataset.equipmentSummaryPeriod;
        state.equipmentSummaryPeriods[category] = select.value;
        renderEquipment();
        root.querySelector(`[data-equipment-summary-period="${category}"]`).focus({ preventScroll: true });
      });
      return;
    }
    const combat = state.type === '770';
    const rows = tableRows(state.type);
    const gradeCategory = equipmentCategoryFor(state.type);
    const gradeOptions = availableEquipmentGrades(gradeCategory);
    const tier = gradeOptions.find(option => option.id === state.type)?.label || (combat ? '770 HQ' : '750 HQ');
    const stockColumnCount = showGameStock ? 9 : 8;
    const gameStockButton = item => `<button type="button" class="bundle-link equipment-stock-link" data-equipment-stock-row="${escapeTradeHtml(item.id)}">未配置</button>`;
    const actionMarkup = (item, kind) => kind === 'craft'
      ? `<div class="op-actions"><button class="op-btn craft" data-action="craft-plus" data-row="${item.id}">制作入库 +1</button><button class="op-btn undo" data-action="craft-minus" data-row="${item.id}" ${automaticLogs('craft', item.id).length ? '' : 'disabled'}>撤销</button></div>`
      : `<div class="op-actions"><button class="op-btn sale" data-action="sale-plus" data-row="${item.id}" ${inventory(item) ? '' : 'disabled'}>售卖 +1</button><button class="op-btn undo" data-action="sale-minus" data-row="${item.id}" ${automaticLogs('sale', item.id).length ? '' : 'disabled'}>撤销</button></div>`;
    const toolLabel = combat ? '武器' : '工具';
    root.innerHTML = `<div class="header"><div><div class="meta">装备售卖 &gt; ${combat ? '战职装备' : '生产采集装备'} &gt; 7.5</div><h1>${combat ? '战职装备售卖台账' : '生产采集装备售卖台账'}</h1><div class="sub">7.5 · ${tier} · 点击职业组可展开；防具、首饰和${toolLabel}默认收起。</div></div><div class="equipment-page-actions"><label class="equipment-grade-picker"><span>装备品级</span><select id="equipment-tier">${gradeOptions.map(option => `<option value="${option.id}" ${option.id === state.type ? 'selected' : ''}>${option.label}</option>`).join('')}</select></label><button id="back" class="btn secondary">← 返回装备售卖</button> <button id="open-history" class="btn secondary">销售记录</button> <button id="open-template" class="btn secondary">统一调整套装价格</button> <button id="open-custom" class="btn">自定义成交价</button>${showGameStock ? '<button id="open-equipment-stock-settings" class="btn secondary">游戏库存设置</button>' : ''}</div></div><div class="table-wrap"><table class="ledger"><thead><tr><th>职业 / 分项</th><th>库存数量</th>${showGameStock ? '<th>游戏库存</th>' : ''}<th>制作</th><th>售卖</th><th>成本价</th><th>套装价</th><th>利润</th><th>利润比</th></tr></thead><tbody>${rows.map(item => {
      if (item.header) return `<tr class="group-row"><td colspan="${stockColumnCount}"><button class="group-toggle" data-group="${item.header}">${iconMarkup(groupIconPaths[item.header], item.header, 'role')}<span>${item.header}</span><b>${state.equipmentGroups[item.header] ? '⌃' : '⌄'}</b></button></td></tr>`;
      if (!state.equipmentGroups[item.group]) return '';
      const partsKey = item.group + '-parts';
      if ((item.pricePart === 'armor' || item.pricePart === 'accessory') && !state.equipmentSections[partsKey]) return '';
      const cost = unitCost(item), price = priceFor(item), profit = cost == null ? null : price - cost, inventoryCount = inventory(item);
      const icon = item.job ? iconMarkup(jobIconPaths[item.job], item.label) : iconMarkup(groupIconPaths[item.group], item.label, 'role');
      const tool = item.tool;
      const toolKey = item.id + '-tool';
      const toolCost = tool ? unitCost(tool) : null;
      const toolMarkup = tool && state.equipmentSections[toolKey] ? `<tr class="tool-strip"><td colspan="${showGameStock ? 2 : stockColumnCount}"><div class="tool-chip"><button class="bundle-link" data-detail="${tool.id}">${iconMarkup(jobIconPaths[item.job], tool.label)}${tool.label}</button><span class="meta">成本 ${toolCost == null ? '待补价' : money(toolCost)} · 售价 ${money(priceFor(tool))} · 库存 ${inventory(tool)}</span>${showGameStock ? `</div></td><td class="equipment-stock-cell">${gameStockButton(tool)}</td><td colspan="6"><div class="tool-chip">` : ''}${actionMarkup(tool, 'craft')}${actionMarkup(tool, 'sale')}</div></td></tr>` : '';
      const partsToggle = item.pricePart === 'gear' ? `<button class="section-toggle" data-section="${partsKey}">${state.equipmentSections[partsKey] ? '收起防具 / 首饰' : '展开防具 / 首饰'}</button>` : '';
      const toolToggle = tool ? `<button class="section-toggle" data-section="${toolKey}">${state.equipmentSections[toolKey] ? '收起' + toolLabel : '展开' + toolLabel}</button>` : '';
      return `<tr class="${item.indent ? 'detail' : ''}"><td class="label"><button class="bundle-link" data-detail="${item.id}">${icon}${item.label}</button>${partsToggle}${toolToggle}</td><td><b>${inventoryCount}</b></td>${showGameStock ? `<td class="equipment-stock-cell">${gameStockButton(item)}</td>` : ''}<td>${actionMarkup(item, 'craft')}</td><td>${actionMarkup(item, 'sale')}</td><td>${cost == null ? '待补价' : money(cost)}</td><td class="price" data-price="${item.id}">${money(price)}</td><td class="profit">${profit == null ? '—' : money(profit)}</td><td class="margin">${cost ? Math.round(profit / cost * 100) + '%' : '—'}</td></tr>${toolMarkup}`;
    }).join('')}</tbody></table></div><div class="note">制作与售卖数量不显示；库存数量自动按“制作 − 售卖”计算。售卖 + 按当前套装价自动入账。</div>`;
    root.querySelector('#back').onclick = () => { state.type = null; state.expanded = true; render(); };
    root.querySelector('#equipment-tier').onchange = event => { setSelectedEquipmentGrade(gradeCategory, event.currentTarget.value); render(); };
    root.querySelector('#open-history').onclick = openSalesHistory;
    root.querySelector('#open-template').onclick = openPriceTemplate;
    root.querySelector('#open-custom').onclick = openCustomSale;
    root.querySelectorAll('[data-group]').forEach(button => button.onclick = () => { state.equipmentGroups[button.dataset.group] = !state.equipmentGroups[button.dataset.group]; renderEquipment(); });
    root.querySelectorAll('[data-section]').forEach(button => button.onclick = () => { state.equipmentSections[button.dataset.section] = !state.equipmentSections[button.dataset.section]; renderEquipment(); });
    const allRows = ledgerRows(state.type);
    if (showGameStock) {
      equipmentStockRows = new Map(allRows.map(row=>[row.id,row]));
      root.querySelector('#open-equipment-stock-settings').onclick = openEquipmentStockSettings;
      root.querySelectorAll('[data-equipment-stock-row]').forEach(button => button.onclick = () => {
        if (!equipmentStockConfigured(equipmentStock.getEquipmentStock().settings)) return openEquipmentStockSettings();
        stockDetailId = button.dataset.equipmentStockRow;
        const dialog = document.querySelector('#equipment-stock-details');
        const row = equipmentStockRows.get(stockDetailId);
        dialog.querySelector('[data-stock-detail-title]').textContent = `${row.group} · ${row.label}游戏库存`;
        dialog.showModal();
        updateEquipmentStock();
      });
      updateEquipmentStock();
      stopEquipmentStock ||= equipmentStock.watchEquipmentStock(updateEquipmentStock);
    }
    root.querySelectorAll('[data-action]').forEach(button => button.onclick = () => changeBundle(button.dataset.action, allRows.find(item => item.id === button.dataset.row)));
    root.querySelectorAll('[data-price]').forEach(cell => cell.onclick = () => editPrice(allRows.find(item => item.id === cell.dataset.price)));
    root.querySelectorAll('[data-detail]').forEach(button => button.onclick = () => openBundleDetail(allRows.find(item => item.id === button.dataset.detail)));
  }

  const submarineRow = part => ({ id: 'submarine-' + part.id, partId: part.id, group: part.n.replace(/(船体|船尾|船首|舰桥)$/, ''), label: part.n, priceKey: 'submarine-price-' + part.id, components: componentList([[part.id, 1]]) });
  const submarineRows = () => (submarineData.parts || []).map(submarineRow);
  const submarineStock = part => submarineStocks[part.id] || { q: 0, v: 0, made: 0, sold: 0 };
  const setSubmarineStock = (part, value) => { submarineStocks[part.id] = value; };
  const submarinePrice = part => prices['submarine-price-' + part.id] || 0;
  const submarineHistory = part => submarineSales.filter(sale => Number(sale.partId) === Number(part.id));
  const submarineSlots = ['船体', '船尾', '船首', '舰桥'];
  const suiteLabel = suite => suite.label || (suite.code + (suite.modified ? '改' : ''));
  const suiteParts = suite => suite.code.split('').map((digit, index) => {
    const level = Number(digit), slot = submarineSlots[index];
    if (!level) return null;
    return submarineData.parts.find(part => part.part === slot && (suite.modified ? /改级/.test(part.n) : !/改级/.test(part.n)) && new RegExp('^' + ['','鲨鱼','甲鲎','须鲸','腔棘鱼','希尔德拉'][level]).test(part.n)) || null;
  });
  const suitePrice = suite => prices[suite.priceKey] || 0;
  const suiteStock = suite => {
    const parts = suiteParts(suite).filter(Boolean);
    return parts.length ? Math.min(...parts.map(part => submarineStock(part).q)) : 0;
  };
  const submarineCurrentPlan = part => productionPlan(submarineRow(part));
  const submarineSaleCostSnapshot = parts => {
    let materialCost, sources;
    let intermediateSeconds = 0, workshopSeconds = 0;
    const timed = submarineTimeEnabled();
    if (!timed) {
      const plans = parts.map(submarineCurrentPlan);
      const missing = [...new Set(plans.flatMap(plan => plan.missing))];
      if (missing.length) throw new Error('缺少当前材料价格：' + missing.join('、'));
      materialCost = plans.reduce((sum, plan) => sum + Number(plan.total || 0), 0);
      sources = plans.flatMap(plan => plan.basic.map(row => {
        const material = data.m.find(item => Number(item.uid) === Number(row.uid));
        const choice = submarineCostSourceChoice(material || { uid: String(row.uid) });
        return { itemId: row.uid, quantity: row.quantity, price: choice.price, source: choice.source || choice.label || '当前材料价' };
      }));
    } else {
      const evaluate = (uid, root = false, trail = new Set()) => {
        uid = Number(uid);
        if (trail.has(uid)) return { material: 0, seconds: 0, sources: [], missing: [materialName(uid) + '（配方循环）'] };
        const material = data.m.find(row => Number(row.uid) === uid) || { uid: String(uid) };
        const choices = root ? [] : submarineNonCraftSourceOptions(material).filter(choice => Number(choice.price) > 0 && !choice.unavailable);
        const fallback = submarineCostSourceChoice(material);
        if (!root && fallback.key !== 'craft' && Number(fallback.price) > 0) choices.push(fallback);
        choices.sort((left, right) => Number(left.price) - Number(right.price));
        const direct = choices[0];
        const recipe = (submarineData.g?.[String(uid)] || recipeCandidatesFor(uid))[0];
        if (!recipe?.a?.length) return direct
          ? { material: Number(direct.price), seconds: 0, sources: [{ itemId: uid, quantity: 1, price: Number(direct.price), source: direct.source || direct.label || '外购' }], missing: [] }
          : { material: 0, seconds: 0, sources: [], missing: [materialName(uid)] };
        const next = new Set(trail); next.add(uid);
        const inputs = [];
        for (let index = 0; index < recipe.a.length; index += 2) inputs.push({ quantity: Number(recipe.a[index + 1] || 0), result: evaluate(recipe.a[index], false, next) });
        const output = Math.max(1, Number(recipe.y) || 1);
        const materialCost = inputs.reduce((sum, input) => sum + input.quantity * input.result.material, 0) / output;
        const seconds = inputs.reduce((sum, input) => sum + input.quantity * input.result.seconds, 0) / output
          + (!root && timeCostSettings.submarineIntermediate ? 3600 / 999 / output : 0);
        const crafted = { material: materialCost, seconds,
          sources: inputs.flatMap(input => input.result.sources).concat(root ? [] : [{ itemId: uid, quantity: 1, price: materialCost + seconds * Number(timeCostSettings.hourlyRate || 0) / 3600, source: '自制' }]),
          missing: inputs.flatMap(input => input.result.missing) };
        if (direct && (crafted.missing.length || Number(direct.price) < crafted.material + crafted.seconds * Number(timeCostSettings.hourlyRate || 0) / 3600))
          return { material: Number(direct.price), seconds: 0, sources: [{ itemId: uid, quantity: 1, price: Number(direct.price), source: direct.source || direct.label || '外购' }], missing: [] };
        return crafted;
      };
      const evaluated = parts.map(part => evaluate(part.id, true));
      const missing = [...new Set(evaluated.flatMap(item => item.missing))];
      if (missing.length) throw new Error('缺少当前材料价格：' + missing.join('、'));
      materialCost = evaluated.reduce((sum, item) => sum + item.material, 0);
      intermediateSeconds = evaluated.reduce((sum, item) => sum + item.seconds, 0);
      sources = evaluated.flatMap(item => item.sources);
    }
    if (!(materialCost > 0) || !Number.isFinite(materialCost)) throw new Error('当前材料成本无效，不能出售。');
    if (timed && timeCostSettings.submarineWorkshop) {
      if (!(Number(timeCostSettings.submarineWorkshopSeconds) > 0)) throw new Error('请先设置大于 0 的工房交纳秒数。');
      workshopSeconds = parts.length * Number(timeCostSettings.submarineWorkshopSeconds);
    }
    const laborCost = (intermediateSeconds + workshopSeconds) * Number(timeCostSettings.hourlyRate || 0) / 3600;
    return { materialCost, laborCost, foodCost: 0, total: materialCost + laborCost, intermediateSeconds, workshopSeconds, sources,
      settingsSnapshot: timeSettingsSnapshot() };
  };
  const submarineSuiteCurrentPlan = suite => {
    const plans = suiteParts(suite).filter(Boolean).map(submarineCurrentPlan);
    return { total: plans.reduce((sum, plan) => sum + plan.total, 0), missing: [...new Set(plans.flatMap(plan => plan.missing))] };
  };
  const suiteCost = suite => submarineSuiteCurrentPlan(suite).total;
  const submarineCostPreview = parts => {
    try { return submarineSaleCostSnapshot(parts); }
    catch (error) { return { total: null, error: error.message }; }
  };
  const submarineCostSummary = preview => {
    if (preview.total == null) return `<p class="status">${escapeTradeHtml(preview.error)}</p>`;
    const seconds = preview.intermediateSeconds + preview.workshopSeconds;
    return `<div class="cards"><div class="card"><small>材料成本</small><b>${money(preview.materialCost)}</b></div><div class="card"><small>时间成本 · ${Number(seconds.toFixed(2))} 秒</small><b>${money(preview.laborCost)}</b></div><div class="card"><small>总成本</small><b>${money(preview.total)}</b></div></div>`;
  };
  const requireSubmarineSaleCost = (plan, label) => {
    if (plan.missing.length) throw new Error('缺少当前材料价格：' + plan.missing.join('、'));
    if (!(Number(plan.total) > 0) || !Number.isFinite(Number(plan.total))) throw new Error(label + '的当前材料成本无效，不能出售。');
    return Number(plan.total);
  };
  const suiteHistory = suite => submarineSuiteSales.filter(sale => sale.suiteId === suite.id);
  const lastSubmarineOperation = (kind, targetId) => submarineOperations.find(entry => entry.kind === kind && String(entry.targetId) === String(targetId));
  const submarineOperation = (kind, targetId, quantity, deltas, saleId = null) => {
    submarineOperations.unshift({ id: 'sub-op-' + Date.now() + '-' + Math.random().toString(16).slice(2), kind, targetId: String(targetId), quantity, deltas, saleId, date: today() });
  };
  function submarineSellSuite(suite, price, date = today(), quantity = 1) {
    quantity = Math.max(1, Number(quantity) || 1);
    price = Math.ceil(Number(price || 0));
    if (!(price > 0)) throw new Error('请填写大于 0 的实际成交单价。');
    const parts = suiteParts(suite).filter(Boolean);
    if (!parts.length || suiteStock(suite) < quantity) throw new Error('该整套库存不足，不能售卖。');
    const costSnapshot = submarineSaleCostSnapshot(parts), unitCostSnapshot = costSnapshot.total;
    const recipeCosts = parts.map(part => { const value = submarineStock(part), cost = value.v / value.q * quantity; return { partId: part.id, qty: quantity, cost }; });
    recipeCosts.forEach(entry => { const part = submarineData.parts.find(item => Number(item.id) === Number(entry.partId)); const value = submarineStock(part); value.q -= entry.qty; value.v -= entry.cost; value.sold = (value.sold || 0) + entry.qty; setSubmarineStock(part, value); });
    const cost = unitCostSnapshot * quantity, amount = price * quantity;
    const sale = { id: 'sub-suite-sale-' + Date.now(), suiteId: suite.id, item: '潜水艇整套 ' + suiteLabel(suite), date, q: quantity, amount, cost, profit: amount - cost, costBasis: 'sale-time-current', unitCostSnapshot,
      materialCost: costSnapshot.materialCost * quantity, laborCost: costSnapshot.laborCost * quantity, foodCost: 0, costSnapshot, recipeCosts };
    submarineSuiteSales.unshift(sale);
    submarineOperation('suite-sale', suite.id, quantity, recipeCosts.map(entry => ({ ...entry })), sale.id);
  }
  function openSubmarineSuiteSale(suite) {
    state.pendingSubmarineSuite = suite.id;
    const parts = suiteParts(suite).filter(Boolean), stockCount = suiteStock(suite), price = suitePrice(suite);
    const preview = submarineCostPreview(parts);
    document.querySelector('#submarine-suite-sale-title').textContent = '确认整套售卖 · ' + suiteLabel(suite);
    document.querySelector('#submarine-suite-sale-price').value = price > 0 ? Math.ceil(price) : '';
    document.querySelector('#submarine-suite-sale-price').placeholder = '请填写实际成交单价';
    document.querySelector('#submarine-suite-sale-quantity').value = 1;
    document.querySelector('#submarine-suite-sale-quantity').max = stockCount;
    document.querySelector('#submarine-suite-sale-summary').innerHTML = `<div>当前可售 ${stockCount} 套 · ${parts.map(part => part.n).join('、')}</div>${submarineCostSummary(preview)}<div>建议售价 ${money(price)} · 每套预计利润 ${preview.total == null ? '—' : money(price - preview.total)}</div>`;
    document.querySelector('#submarine-suite-sale-dialog').showModal();
  }
  function openSubmarineSuiteEditor(suite = null) {
    state.editingSubmarinePart = null;
    state.editingSubmarineSuite = suite?.id || null;
    document.querySelector('#submarine-suite-title').textContent = suite ? '编辑潜水艇整套 · ' + suiteLabel(suite) : '新增潜水艇整套';
    document.querySelector('#submarine-suite-code').value = suite?.code || '';
    document.querySelector('#submarine-suite-modified').checked = Boolean(suite?.modified);
    document.querySelector('#submarine-suite-price').value = suite ? suitePrice(suite) : '';
    const dialog = document.querySelector('#submarine-suite-dialog');
    dialog.classList.toggle('suite-editor-expanded', Boolean(suite));
    document.querySelector('#submarine-suite-tabs').hidden = !suite;
    document.querySelector('#submarine-suite-delete-area').hidden = !suite;
    document.querySelector('#submarine-suite-editor-status').textContent = '';
    setSubmarineSuiteTab('settings');
    if (suite) renderSubmarineSuiteRecords(suite);
    if (!dialog.open) dialog.showModal();
  }
  function openSubmarinePartEditor(part) {
    if (!part) return;
    state.editingSubmarineSuite = null;
    state.editingSubmarinePart = part.id;
    document.querySelector('#submarine-part-title').textContent = '编辑潜水艇部件 · ' + part.n;
    document.querySelector('#submarine-part-price').value = submarinePrice(part);
    document.querySelector('#submarine-part-editor-status').textContent = '';
    setSubmarineSuiteTab('settings', true);
    renderSubmarineSuiteRecords(part, true);
    const dialog = document.querySelector('#submarine-part-dialog');
    if (!dialog.open) dialog.showModal();
  }
  const suiteEditorEscape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const submarineLedgerSnapshot = () => ({ stocks: submarineStocks, operations: submarineOperations, suiteSales: submarineSuiteSales, partSales: submarineSales, parts: submarineData.parts });
  function setSubmarineSuiteTab(name, single = false) {
    const dialog = document.querySelector(single ? '#submarine-part-dialog' : '#submarine-suite-dialog');
    dialog.querySelectorAll('[data-suite-tab]').forEach(button => {
      const selected = button.dataset.suiteTab === name;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
      button.onclick = () => setSubmarineSuiteTab(button.dataset.suiteTab, single);
    });
    dialog.querySelectorAll('[data-suite-panel]').forEach(panel => { panel.hidden = panel.dataset.suitePanel !== name; });
  }
  function submarineRecordIssue(operation) {
    if (!operation) return '缺少关联的库存操作，历史记录只能查看。';
    try { window.FF14_SUBMARINE_LEDGER.edit(submarineLedgerSnapshot(), { operationId: operation.id }); return ''; }
    catch (error) { return error.message || '历史记录无法可靠恢复。'; }
  }
  const submarineRecordParts = operation => (operation?.deltas || []).map(delta => {
    const part = submarineData.parts.find(part => String(part.id) === String(delta.partId));
    return part?.n || ('未知部件 ' + delta.partId);
  }).join('、');
  function renderSubmarineSuiteRecords(target, single = false) {
    const prefix = single ? 'submarine-part' : 'submarine-suite', kind = single ? 'part' : 'suite';
    const label = single ? '单件' : '整套', countLabel = single ? '件数' : '套数';
    const sales = single ? submarineSales.filter(sale => String(sale.partId) === String(target.id)) : suiteHistory(target);
    const crafts = submarineOperations.filter(operation => operation.kind === kind + '-craft' && String(operation.targetId) === String(target.id));
    const operationForSale = sale => submarineOperations.find(operation => operation.kind === kind + '-sale' && operation.saleId === sale.id);
    const actions = operation => {
      const issue = submarineRecordIssue(operation), id = suiteEditorEscape(operation?.id);
      return issue ? `<span class="suite-readonly-reason">${suiteEditorEscape(issue)}</span>` : `<button type="button" class="btn secondary" data-suite-record-edit="${id}">编辑</button> <button type="button" class="btn secondary danger-button" data-suite-record-delete="${id}">删除</button>`;
    };
    document.querySelector('#' + prefix + '-sales-editor').innerHTML = `<h3>${label}销售记录</h3><p class="sub">修改数量按出售时锁定的当前材料成本单价计算；修改日期或成交价不改变成本。${single ? '这里只列出单件销售；整套销售请在对应套装中管理。' : ''}</p><div class="table-wrap suite-history-table"><table class="ledger"><thead><tr><th>日期／部件</th><th>${countLabel}</th><th>${single ? '单件' : '单套'}成交价</th><th>销售额／成本／利润</th><th>操作</th></tr></thead><tbody>${sales.map(sale => {
      const operation = operationForSale(sale);
      return `<tr><td class="label">${suiteEditorEscape(sale.date)}<small>${suiteEditorEscape(submarineRecordParts(operation || { deltas: sale.recipeCosts }) || sale.item)}</small></td><td>${Number(sale.q)}</td><td>${money(Number(sale.amount) / Number(sale.q))}</td><td>${money(sale.amount)}<small>成本 ${money(sale.cost)} · 利润 ${money(sale.profit)}</small></td><td>${actions(operation)}</td></tr>`;
    }).join('') || `<tr><td colspan="5" class="empty">暂无${label}销售记录</td></tr>`}</tbody></table></div>`;
    document.querySelector('#' + prefix + '-crafts-editor').innerHTML = `<h3>历史入库记录</h3><p class="sub">显示入库时的部件组合；修改或删除后，会重算共享库存的入库账面成本，已保存的销售成本与利润不变。若造成库存不足，则无法删除。${single ? '这里只列出单件入库；来自整套的入库请在对应套装中管理。' : ''}</p><div class="table-wrap suite-history-table"><table class="ledger"><thead><tr><th>日期／部件</th><th>入库${countLabel}</th><th>入库总成本</th><th>操作</th></tr></thead><tbody>${crafts.map(operation => `<tr><td class="label">${suiteEditorEscape(operation.date)}<small>${suiteEditorEscape(submarineRecordParts(operation))}</small></td><td>${Number(operation.quantity)}</td><td>${money((operation.deltas || []).reduce((sum, delta) => sum + Number(delta.cost || 0), 0))}</td><td>${actions(operation)}</td></tr>`).join('') || `<tr><td colspan="4" class="empty">暂无${label}入库记录</td></tr>`}</tbody></table></div>`;
    document.querySelectorAll('[data-suite-record-edit]').forEach(button => { button.onclick = () => openSubmarineRecordEditor(button.dataset.suiteRecordEdit); });
    document.querySelectorAll('[data-suite-record-delete]').forEach(button => { button.onclick = () => deleteSubmarineRecord(button.dataset.suiteRecordDelete); });
  }
  function submarineEditorStatus() {
    return document.querySelector(state.editingSubmarinePart != null ? '#submarine-part-editor-status' : '#submarine-suite-editor-status');
  }
  function commitSubmarineLedger(next) {
    const updates = {
      'ff14-submarine-stocks': next.stocks, 'ff14-submarine-operations': next.operations,
      'ff14-submarine-suite-sales': next.suiteSales, 'ff14-submarine-sales': next.partSales
    };
    const previous = Object.fromEntries(Object.keys(updates).map(key => [key, localStorage.getItem(key)]));
    try { Object.entries(updates).forEach(([key, value]) => localStorage.setItem(key, JSON.stringify(value))); }
    catch (error) {
      Object.entries(previous).forEach(([key, value]) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (_) {} });
      throw new Error('本机账本保存失败，请导出备份并检查磁盘空间。');
    }
    Object.keys(submarineStocks).forEach(key => delete submarineStocks[key]);
    Object.assign(submarineStocks, next.stocks);
    submarineOperations.splice(0, submarineOperations.length, ...next.operations);
    submarineSuiteSales.splice(0, submarineSuiteSales.length, ...next.suiteSales);
    submarineSales.splice(0, submarineSales.length, ...next.partSales);
    renderHome(); renderSubmarine();
    const suite = submarineSuites.find(item => item.id === state.editingSubmarineSuite);
    if (suite) renderSubmarineSuiteRecords(suite);
    const part = submarineData.parts.find(item => String(item.id) === String(state.editingSubmarinePart));
    if (part) renderSubmarineSuiteRecords(part, true);
    const detail = document.querySelector('#bundle-detail-dialog');
    if (detail.open && suite) openSubmarineSuiteDetail(suite);
    if (detail.open && part) openSubmarineDetail(part);
    submarineEditorStatus().textContent = '已保存，库存账面成本已同步更新；历史销售成本与利润保持原记录。';
  }
  function showSubmarineRecordError(message) {
    const error = document.querySelector('#submarine-record-error');
    error.textContent = message; error.hidden = false;
  }
  function deleteSubmarineRecord(operationId) {
    const operation = submarineOperations.find(row => row.id === operationId);
    if (!operation) { submarineEditorStatus().textContent = '未找到待删除的历史记录。'; return; }
    const message = operation.kind.endsWith('-craft')
      ? '删除这条入库记录？将扣除该次入库的部件数量，并重算共享库存账面成本；已售成本与利润不变。若导致库存不足，将保留原账目。'
      : '删除这条销售记录？对应部件将按原入库账面成本恢复库存，其他销售的成本与利润不变。';
    if (!confirm(message)) return;
    try {
      const next = window.FF14_SUBMARINE_LEDGER.edit(submarineLedgerSnapshot(), { operationId, deleteRecord: true });
      commitSubmarineLedger(next);
      document.querySelector('#submarine-record-dialog').close();
      state.editingSubmarineRecord = null;
    } catch (error) {
      if (document.querySelector('#submarine-record-dialog').open) showSubmarineRecordError(error.message);
      else submarineEditorStatus().textContent = error.message;
    }
  }
  function openSubmarineRecordEditor(operationId) {
    const operation = submarineOperations.find(row => row.id === operationId), issue = submarineRecordIssue(operation);
    if (issue) { submarineEditorStatus().textContent = issue; return; }
    state.editingSubmarineRecord = operationId;
    const craft = operation.kind.endsWith('-craft'), single = operation.kind.startsWith('part-');
    const sale = craft ? null : (single ? submarineSales : submarineSuiteSales).find(sale => sale.id === operation.saleId);
    document.querySelector('#submarine-record-title').textContent = craft ? '编辑历史入库' : '编辑销售记录';
    document.querySelector('#submarine-record-parts').textContent = submarineRecordParts(operation);
    document.querySelector('#submarine-record-date').value = sale?.date || operation.date;
    document.querySelector('#submarine-record-quantity').value = operation.quantity;
    document.querySelector('#submarine-record-quantity-label').firstChild.textContent = (craft ? '入库' : '出售') + (single ? '件数' : '套数');
    const costs = document.querySelector('#submarine-record-costs');
    costs.innerHTML = craft ? operation.deltas.map(delta => {
      const part = submarineData.parts.find(item => String(item.id) === String(delta.partId));
      return `<label>${suiteEditorEscape(part.n)} · 单件入库成本<input data-suite-record-unit="${suiteEditorEscape(delta.partId)}" type="number" min="0" step="any" value="${Number(delta.cost) / Number(delta.qty)}" required></label>`;
    }).join('') : `<label>实际${single ? '单件' : '单套'}成交价<input id="submarine-record-sale-price" type="number" min="1" step="any" value="${Number(sale.amount) / Number(sale.q)}" required></label>`;
    document.querySelector('#submarine-record-error').hidden = true;
    const deleteButton = document.querySelector('#submarine-record-delete');
    deleteButton.hidden = false;
    deleteButton.textContent = craft ? '删除入库记录' : '删除销售记录';
    deleteButton.onclick = () => deleteSubmarineRecord(operationId);
    const total = () => {
      const qty = Number(document.querySelector('#submarine-record-quantity').value);
      const unit = craft ? [...costs.querySelectorAll('[data-suite-record-unit]')].reduce((sum, input) => sum + Number(input.value), 0) : Math.ceil(Number(document.querySelector('#submarine-record-sale-price').value));
      document.querySelector('#submarine-record-total').textContent = (craft ? '入库总成本：' : '销售总额：') + (Number.isFinite(unit * qty) && qty > 0 && unit >= 0 ? money(unit * qty) : '请填写有效数量和单价');
    };
    const price = document.querySelector('#submarine-record-sale-price');
    if (price) price.onchange = () => { if (Number(price.value) > 0) price.value = Math.ceil(Number(price.value)); total(); };
    document.querySelector('#submarine-record-quantity').oninput = total;
    costs.querySelectorAll('input').forEach(input => { input.oninput = total; });
    total(); document.querySelector('#submarine-record-dialog').showModal();
  }
  function submarineCraft(part, quantity = 1) {
    quantity = Math.max(1, Number(quantity) || 1);
    const bundle = submarineRow(part), plan = productionPlan(bundle);
    if (plan.missing.length) throw new Error('缺少成本：' + plan.missing.join('、'));
    const value = submarineStock(part);
    const cost = plan.total * quantity;
    value.q += quantity; value.v += cost; value.made = (value.made || 0) + quantity;
    setSubmarineStock(part, value);
    submarineOperation('part-craft', part.id, quantity, [{ partId: part.id, qty: quantity, cost }]);
  }
  function submarineCraftSuite(suite, quantity = 1) {
    quantity = Math.max(1, Number(quantity) || 1);
    const parts = suiteParts(suite).filter(Boolean);
    if (!parts.length) throw new Error('该整套未包含可制作部件。');
    const deltas = parts.map(part => { const plan = productionPlan(submarineRow(part)); if (plan.missing.length) throw new Error('缺少成本：' + plan.missing.join('、')); return { partId: part.id, qty: quantity, cost: plan.total * quantity }; });
    deltas.forEach(entry => { const part = submarineData.parts.find(item => Number(item.id) === Number(entry.partId)); const value = submarineStock(part); value.q += entry.qty; value.v += entry.cost; value.made = (value.made || 0) + entry.qty; setSubmarineStock(part, value); });
    submarineOperation('suite-craft', suite.id, quantity, deltas);
  }
  function submarineSell(part, price, date = today(), quantity = 1) {
    quantity = Math.max(1, Number(quantity) || 1);
    price = Math.ceil(Number(price || 0));
    if (!(price > 0)) throw new Error('请填写大于 0 的实际成交单价。');
    const value = submarineStock(part);
    if (value.q < quantity) throw new Error('部件库存不足，不能售卖。');
    const costSnapshot = submarineSaleCostSnapshot([part]), unitCostSnapshot = costSnapshot.total;
    const bookCost = value.v / value.q * quantity;
    value.q -= quantity; value.v -= bookCost; value.sold = (value.sold || 0) + quantity;
    setSubmarineStock(part, value);
    const amount = price * quantity, cost = unitCostSnapshot * quantity;
    const sale = { id: 'sub-sale-' + Date.now(), partId: part.id, item: part.n, date, q: quantity, amount, cost, profit: amount - cost, costBasis: 'sale-time-current', unitCostSnapshot,
      materialCost: costSnapshot.materialCost * quantity, laborCost: costSnapshot.laborCost * quantity, foodCost: 0, costSnapshot };
    submarineSales.unshift(sale);
    submarineOperation('part-sale', part.id, quantity, [{ partId: part.id, qty: quantity, cost: bookCost }], sale.id);
  }
  function undoSubmarineOperation(kind, targetId) {
    const index = submarineOperations.findIndex(entry => entry.kind === kind && String(entry.targetId) === String(targetId));
    if (index < 0) throw new Error('没有可撤销的最近操作。');
    const next = window.FF14_SUBMARINE_LEDGER.undo(submarineLedgerSnapshot(), submarineOperations[index].id);
    commitSubmarineLedger(next);
  }
  const netDeltas = (entries, deltasFor, signFor, idKey) => entries.reduce((totals, entry) => {
    const sign = signFor(entry);
    deltasFor(entry).forEach(delta => {
      const id = String(delta[idKey]);
      if (!id || !Number(delta.qty)) return;
      const value = totals.get(id) || { q: 0, v: 0 };
      value.q += sign * Number(delta.qty);
      value.v += sign * Number(delta.cost || 0);
      totals.set(id, value);
    });
    return totals;
  }, new Map());
  function migrateLegacyInventories() {
    let changed = false;
    const submarineNet = netDeltas(submarineOperations, entry => entry.deltas || [], entry => /craft$/.test(entry.kind) ? 1 : -1, 'partId');
    submarineData.parts.forEach(part => {
      const current = submarineStock(part), tracked = submarineNet.get(String(part.id)) || { q: 0, v: 0 };
      const quantity = Math.max(0, Number(current.q || 0) - tracked.q);
      if (!quantity) return;
      submarineOperations.unshift({ id: 'legacy-sub-op-' + part.id, kind: 'part-craft', targetId: String(part.id), quantity, deltas: [{ partId: part.id, qty: quantity, cost: Math.max(0, Number(current.v || 0) - tracked.v) }], date: today(), legacyMigration: true });
      changed = true;
    });
    const equipmentNet = netDeltas(data.l.filter(entry => entry.type === '制作' || entry.type === '出售'), entry => entry.recipeCosts || [], entry => entry.type === '制作' ? 1 : -1, 'id');
    const activeItems = new Map(['770', '750'].flatMap(ledgerRows).flatMap(bundle => bundle.components).filter(component => component.item).map(component => [String(component.item.id), component.item]));
    activeItems.forEach((item, id) => {
      const current = stock(id), tracked = equipmentNet.get(id) || { q: 0, v: 0 };
      const quantity = Math.max(0, Number(current.q || 0) - tracked.q);
      if (!quantity) return;
      const cost = Math.max(0, Number(current.v || 0) - tracked.v);
      data.l.unshift({ id: 'legacy-craft-' + id, date: today(), type: '制作', item: '历史入库 · ' + item.n, q: quantity, amount: cost, cost, autoKind: 'legacy-craft', bundleId: 'legacy-stock-' + id, recipeCosts: [{ id: item.id, qty: quantity, cost }], legacyMigration: true });
      changed = true;
    });
    return changed;
  }
  function openSubmarineCraft(target, isSuite = false) {
    state.pendingSubmarineCraft = { id: target.id, isSuite };
    document.querySelector('#submarine-craft-title').textContent = '制作入库 · ' + (isSuite ? suiteLabel(target) : target.n);
    document.querySelector('#submarine-craft-quantity-label').firstChild.textContent = isSuite ? '制作套数' : '制作数量';
    document.querySelector('#submarine-craft-quantity').value = 1;
    document.querySelector('#submarine-craft-summary').innerHTML = isSuite ? `<div>${suiteParts(target).filter(Boolean).map(part => part.n).join('、')}</div><div class="meta" style="margin-top:8px">每套当前材料成本 ${money(suiteCost(target))}</div>` : `<div>${target.n}</div><div class="meta" style="margin-top:8px">每件当前材料成本 ${money(submarineCurrentPlan(target).total)}</div>`;
    document.querySelector('#submarine-craft-dialog').showModal();
  }
  function openSubmarineSale(part) {
    const stockValue = submarineStock(part), price = submarinePrice(part), preview = submarineCostPreview([part]);
    state.pendingSubmarineSale = part.id;
    document.querySelector('#submarine-sale-quantity').value = 1;
    document.querySelector('#submarine-sale-quantity').max = stockValue.q;
    document.querySelector('#submarine-sale-price').value = price > 0 ? Math.ceil(price) : '';
    document.querySelector('#submarine-sale-price').placeholder = '请填写实际成交单价';
    document.querySelector('#submarine-sale-title').textContent = '确认售卖 · ' + part.n;
    document.querySelector('#submarine-sale-summary').innerHTML = `<div>当前库存 ${stockValue.q}</div>${submarineCostSummary(preview)}<div>建议售价 ${money(price)} · 每件预计利润 ${preview.total == null ? '—' : money(price - preview.total)}</div>`;
    document.querySelector('#submarine-sale-dialog').showModal();
  }
  const submarineRawRecipe = (uid, parentJob = null) => {
    const recipes = submarineData.g?.[String(uid)] || recipeCandidatesFor(uid);
    return recipes.find(recipe => parentJob != null && Number(recipe.j) === Number(parentJob)) || recipes[0] || null;
  };
  const submarineRawInputs = (recipe, quantity = 1) => {
    if (!recipe) return [];
    const yieldCount = Math.max(1, Number(recipe.y) || 1), inputs = [];
    for (let index = 0; index < recipe.a.length; index += 2) {
      const uid = Number(recipe.a[index]), amount = Number(recipe.a[index + 1] || 0);
      if (uid > 0 && amount > 0) inputs.push({ uid, quantity: quantity * amount / yieldCount, parentJob: recipe.j });
    }
    return inputs;
  };
  const submarineRegionalQuoteKey = 'ff14-submarine-regional-quotes';
  const submarineRegionalQuoteCache = readAuxiliaryMarketQuotes(submarineRegionalQuoteKey);
  let activeSubmarineRegionalRequest;
  let submarineRegionalPopoverAnchor, submarineRegionalHideTimer;
  const hideSubmarineRegionalListings = () => {
    clearTimeout(submarineRegionalHideTimer);
    submarineRegionalPopoverAnchor?.removeAttribute('aria-describedby');
    submarineRegionalPopoverAnchor = null;
    const popover = document.querySelector('#submarine-regional-listings');
    if (popover.matches(':popover-open')) popover.hidePopover();
  };
  const scheduleHideSubmarineRegionalListings = () => {
    clearTimeout(submarineRegionalHideTimer);
    submarineRegionalHideTimer = setTimeout(hideSubmarineRegionalListings, 180);
  };
  const bindSubmarineRegionalListings = (comparison, prices) => {
    const popover = document.querySelector('#submarine-regional-listings');
    comparison.querySelectorAll('[data-submarine-regional-price]').forEach(button => {
      const scope = button.dataset.submarineRegionalPrice;
      const show = () => {
        clearTimeout(submarineRegionalHideTimer);
        submarineRegionalPopoverAnchor?.removeAttribute('aria-describedby');
        submarineRegionalPopoverAnchor = button;
        const quote = prices[scope];
        popover.innerHTML = `<strong>挂单明细 · ${scope}</strong>${marketListingRowsMarkup(quote.listings)}<small>按单价从低到高排列，显示挂单原价，不含税。</small>`;
        if (!popover.matches(':popover-open')) popover.showPopover();
        button.setAttribute('aria-describedby', popover.id);
        positionMarketPopover(popover, button);
      };
      button.addEventListener('mouseenter', show);
      button.addEventListener('focus', show);
      button.addEventListener('click', show);
      button.addEventListener('mouseleave', scheduleHideSubmarineRegionalListings);
      button.addEventListener('blur', scheduleHideSubmarineRegionalListings);
    });
  };
  const submarineMaterialSourceMarkup = (material, dataCenterPrices = {}) => {
    const choice = submarineSourceChoice(material);
    const npc = npcCandidate(material);
    const recorded = recordedPurchaseCostChoice(material);
    return `<div class="cards"><div class="card"><small>当前推荐方式</small><b>${choice.label}</b></div><div class="card"><small>当前参考单价</small><b>${choice.price > 0 ? money(choice.price) : '待补价'}</b></div>${recorded ? `<div class="card"><small>采购平均价</small><b>${money(recorded.price)}</b></div>` : ''}${npc ? `<div class="card"><small>NPC 购买来源</small><b>${money(npc.price)}</b><div class="meta">${npc.source || 'NPC 商店'}</div></div>` : ''}</div>${sourceChoiceComparisonTable(choice, { showDetails: false, dataCenterPrices })}`;
  };
  const refreshSubmarineRegionalPrices = async (material, dialog) => {
    activeSubmarineRegionalRequest?.abort();
    activeSubmarineRegionalRequest = null;
    if (!canRefreshMarketMaterial(material)) return;
    const controller = new AbortController();
    activeSubmarineRegionalRequest = controller;
    const onClose = () => { if (!dialog.open) controller.abort(); };
    dialog.addEventListener('close', onClose, { once: true });
    const comparison = dialog.querySelector('.submarine-regional-comparison');
    const prices = {};
    const cacheKey = String(material.uid);
    const cached = { ...submarineRegionalQuoteCache.get(cacheKey) };
    const now = Date.now(), maxQuoteAge = 5 * 60 * 1000;
    const pending = [];
    for (const name of CHINA_MARKET_DATA_CENTERS) {
      const freshQuote = cached[name];
      if (freshQuote?.status === 'listing-weighted' && now - freshQuote.checkedAt < maxQuoteAge && freshQuote.checkedAt >= (Number(material.marketCheckedAt) || 0)) {
        prices[name] = freshQuote;
      } else {
        prices[name] = { ...freshQuote, status: 'loading' };
        pending.push(name);
      }
    }
    const update = () => {
      if (!dialog.open || !comparison?.isConnected || activeSubmarineRegionalRequest !== controller) return;
      hideSubmarineRegionalListings();
      const template = document.createElement('template');
      template.innerHTML = sourceChoiceComparisonTable(submarineSourceChoice(material), { showDetails: false, dataCenterPrices: prices });
      comparison.replaceChildren(...template.content.firstElementChild.childNodes);
      bindSubmarineRegionalListings(comparison, prices);
    };
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      update();
      await Promise.all(pending.map(async name => {
        try {
          const response = await fetch(`https://universalis.app/api/v2/${encodeURIComponent(name)}/${encodeURIComponent(cacheKey)}?listings=999&entries=0`, { signal: controller.signal });
          if (!response.ok) throw new Error('市场请求失败');
          const item = await response.json();
          if (String(item.itemID) !== cacheKey || !Array.isArray(item.listings)) throw new Error('未取得有效挂单数据');
          const { minimum, listings } = window.MarketWatch.summarizeListings(validMarketListings(item.listings));
          const checkedAt = Date.now();
          prices[name] = minimum > 0 ? { minimum, listings, status: 'listing-weighted', checkedAt, quotedAt: checkedAt }
            : { ...cached[name], status: 'no-listings', checkedAt };
        } catch (_) {
          prices[name] = { ...cached[name], status: 'error', checkedAt: Date.now() };
        }
      }));
      if (activeSubmarineRegionalRequest !== controller || !dialog.open) return;
      if (pending.length) {
        submarineRegionalQuoteCache.set(cacheKey, prices);
        saveAuxiliaryMarketQuotes(submarineRegionalQuoteKey, submarineRegionalQuoteCache);
      }
      if (pending.length) update();
    } finally {
      clearTimeout(timeout);
      dialog.removeEventListener('close', onClose);
      if (activeSubmarineRegionalRequest === controller) activeSubmarineRegionalRequest = null;
    }
  };
  const submarineMaterialLink = (uid, label) => `<button type="button" class="submarine-material-link" data-submarine-material-detail="${uid}">${label}</button>`;
  function openSubmarineMaterialDetail(uid, history = []) {
    uid = String(uid);
    const material = data.m.find(item => String(item.uid) === uid) || { uid, n: materialName(uid) };
    const recipe = submarineRawRecipe(uid);
    const dialog = document.querySelector('#recipe-reference-dialog');
    const content = document.querySelector('#recipe-reference-content');
    const back = history.length ? '<div class="modal-actions" style="justify-content:flex-start"><button type="button" class="btn secondary" data-submarine-material-back>返回上一级材料</button></div>' : '';
    hideSubmarineRegionalListings();
    document.querySelector('#recipe-reference-meta').textContent = '潜水艇售卖 > 材料详情';
    document.querySelector('#recipe-reference-title').textContent = material.n + '材料详情';
    content.innerHTML = `${back}${recipe ? craftSimulatorLink(recipe.id) : ''}${submarineMaterialSourceMarkup(material)}${recipe ? submarineRecipeCostMarkup(uid, recipe) : ''}`;
    content.onclick = event => {
      const link = event.target.closest('[data-submarine-material-detail]');
      if (link) openSubmarineMaterialDetail(link.dataset.submarineMaterialDetail, [...history, uid]);
      if (event.target.closest('[data-submarine-material-back]')) openSubmarineMaterialDetail(history.at(-1), history.slice(0, -1));
    };
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('.modal').scrollTop = 0;
    refreshSubmarineRegionalPrices(material, dialog);
  }
  const sameSubmarineMaterialRows = (left, right) => {
    const quantities = rows => {
      const totals = new Map();
      for (const row of rows) {
        const key = JSON.stringify([row.uid, row.unit, row.choice.key, row.choice.label]);
        totals.set(key, (totals.get(key) || 0) + row.quantity);
      }
      return totals;
    };
    const leftTotals = quantities(left), rightTotals = quantities(right);
    return leftTotals.size === rightTotals.size && [...leftTotals].every(([key, quantity]) =>
      rightTotals.has(key) && Math.abs(quantity - rightTotals.get(key)) < 1e-8);
  };
  function submarineRecipeCostMarkup(uid, recipe) {
    const yieldCount = Math.max(1, Number(recipe.y) || 1);
    // 参考窗口按一整批配方展示；成本表尾再除以产出量得到单件成本。
    const direct = submarineRawInputs(recipe, yieldCount);
    const leaves = new Map();
    const expand = (itemId, quantity, parentJob = null, trail = new Set()) => {
      const node = submarineRawRecipe(itemId, parentJob), key = `${itemId}@${node?.id || node?.j || 'leaf'}`;
      if (!node || trail.has(key)) {
        leaves.set(String(itemId), (leaves.get(String(itemId)) || 0) + quantity);
        return;
      }
      const next = new Set(trail); next.add(key);
      submarineRawInputs(node, quantity).forEach(input => expand(input.uid, input.quantity, input.parentJob, next));
    };
    expand(uid, yieldCount);
    const referenceRows = rows => rows.map(row => {
      const material = data.m.find(item => String(item.uid) === String(row.uid)) || { uid: String(row.uid), n: materialName(row.uid) };
      const choice = submarineSourceChoice(material);
      return { ...row, choice, unit: Number(choice.price || 0) };
    });
    const priceRow = (label, value) => `<tr><th colspan="3">${label}</th><th>${value}</th></tr>`;
    const materialRows = rows => rows.map(row => `<tr><td class="label">${recommendationTag(row.choice)}${submarineMaterialLink(row.uid, itemLabelMarkup(row.uid, materialName(row.uid), { submarine: true }))}</td><td>${Number(row.quantity.toFixed(4))}</td><td>${row.unit > 0 ? money(row.unit) : '未获取'}</td><td>${row.unit > 0 ? money(row.quantity * row.unit) : '—'}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">暂无配方数据</td></tr>';
    const costTable = (rows, label, timed = null) => {
      const materials = rows.reduce((sum, row) => sum + row.quantity * row.unit, 0) / yieldCount;
      const missing = !rows.length || rows.some(row => !(row.unit > 0)) || Boolean(timed?.missing.length);
      const cost = value => missing ? '部分未获取' : money(value);
      const footer = timed && timeCostSettings.submarineIntermediate
        ? priceRow('单件材料费', cost(timed.material))
          + priceRow('单件制作时间成本', cost(timed.labor))
          + priceRow('单件制作总成本', cost(timed.price))
        : priceRow(yieldCount > 1 ? `${label}（单件，批次合价 ÷ ${yieldCount}）` : label, cost(materials));
      return `<div class="table-wrap history-table"><table class="ledger"><thead><tr><th>材料</th><th>${yieldCount > 1 ? '批次用量' : '数量'}</th><th>${timed ? '材料单价' : '参考单价'}</th><th>${yieldCount > 1 ? '批次合价' : '参考合价'}</th></tr></thead><tbody>${materialRows(rows)}</tbody><tfoot>${footer}</tfoot></table></div>`;
    };
    const directRows = referenceRows(direct);
    const leafRows = referenceRows([...leaves.entries()].map(([itemId, quantity]) => ({ uid: Number(itemId), quantity })).sort((left, right) => left.uid - right.uid));
    const timed = submarineTimeEnabled() ? submarineTimedCraftQuote(uid, new Set(), true) : null;
    const chosenRows = timed
      ? timed.inputs.map(input => ({ uid: input.uid, quantity: input.amount, choice: input.choice, unit: input.materialUnit }))
      : direct.map(row => {
        const material = data.m.find(item => String(item.uid) === String(row.uid));
        const recorded = material && recordedPurchaseCostChoice(material, staticSubmarineKind(material));
        const choice = recorded || submarineCraftInputChoice(row.uid, new Set([String(uid)]));
        return { ...row, choice, unit: Number(choice.price || 0) };
      });
    const renderSection = (heading, rows, label, quote) => `<section class="sales-history"><h3>${heading}</h3>${costTable(rows, label, quote)}</section>`;
    const sameDirectAndLeaves = sameSubmarineMaterialRows(directRows, leafRows);
    const directSection = !sameSubmarineMaterialRows(directRows, chosenRows)
      ? renderSection('直接制作素材', directRows, '直接素材参考成本') : '';
    const chosenSection = renderSection('当前采购优先制作成本', chosenRows, '按当前来源制作成本', timed);
    const leavesSection = !sameDirectAndLeaves && !sameSubmarineMaterialRows(leafRows, chosenRows)
      ? renderSection('递归基础素材参考', leafRows, '基础素材参考成本') : '';
    return directSection + chosenSection + leavesSection;
  }
  function openLeveMaterialSourceDetail(uid, history = []) {
    uid = String(uid || '');
    const material = leveMaterial(uid);
    if (!material) return;
    const choice = leveCraftInputChoice(uid);
    const craftRows = leveCraftInputBreakdown(uid);
    const recipe = leveRecipeNode(uid), yieldCount = Math.max(1, Number(recipe?.y || 1));
    const craftBatchTotal = craftRows.reduce((sum, row) => sum + Number(row.batchTotal || 0), 0);
    const craftMissing = craftRows.some(row => !(Number(row.unit) > 0));
    const craftUnit = leveRecipeUnitCost(uid, new Set(), false);
    const craftTable = craftRows.length ? `<section class="sales-history"><h3>自制成本采用的下级来源${yieldCount > 1 ? ` · 每批产出 ${yieldCount} 个` : ''}</h3><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>下级材料</th><th>数量</th><th>采用方式</th><th>单价</th><th>${yieldCount > 1 ? '批次合价' : '合价'}</th><th>操作</th></tr></thead><tbody>${craftRows.map(row => `<tr><td class="label">${leveRecipeNode(row.uid) ? `<button type="button" class="bundle-link" data-leve-source-detail-ingredient="${row.uid}">${itemLabelMarkup(row.uid, row.name)}</button>` : itemLabelMarkup(row.uid, row.name)}</td><td>${Number(row.batchQuantity.toFixed(4))}</td><td>${recommendationTag(row.choice, row.choice.label)}</td><td>${row.unit > 0 ? money(row.unit) : '未获取'}</td><td>${row.unit > 0 ? money(row.batchTotal) : '—'}</td><td><button type="button" class="btn secondary" data-leve-source-detail-purchase="${row.uid}">记录采购</button></td></tr>`).join('')}</tbody><tfoot><tr><th colspan="5">${yieldCount > 1 ? `批次合价 ${craftMissing ? '部分未获取' : money(craftBatchTotal)} ÷ 每批产出 ${yieldCount} 个` : '按当前来源制作成本'}</th><th>${craftMissing ? '部分未获取' : money(craftUnit || 0)}</th></tr></tfoot></table></div></section>` : '';
    const previousUid = history[history.length - 1], previousMaterial = previousUid ? leveMaterial(previousUid) : null;
    const actions = `<div class="modal-actions" style="justify-content:flex-start">${previousMaterial ? `<button type="button" class="btn secondary" data-leve-source-detail-back>返回${previousMaterial.n}来源比价</button>` : ''}<button type="button" class="btn" data-leve-source-detail-purchase="${material.uid}">记录采购</button></div>`;
    document.querySelector('#bundle-detail-meta').textContent = '材料指导价 > 理符推荐材料 > 来源比价';
    document.querySelector('#bundle-detail-title').textContent = material.n + '来源比价';
    const recordedCost = recordedPurchaseCostChoice(material);
    document.querySelector('#bundle-detail-content').innerHTML = `${actions}<div class="cards"><div class="card"><small>推荐方式</small><b>${choice.label}</b><div class="meta">${choice.source}</div></div><div class="card"><small>当前最低有效单价</small><b>${choice.price > 0 ? money(choice.price) : '待补价'}</b><div class="meta">仅比较有效的正数价格</div></div></div>${recordedCost ? `<p class="meta">已录入采购均价 ${money(recordedCost.price)}：制作成本优先采用采购价；推荐方式仅供后续购买参考。</p>` : ''}${sourceChoiceComparisonTable(choice)}${craftTable}`;
    document.querySelectorAll('[data-leve-source-detail-ingredient]').forEach(button => button.onclick = () => openLeveMaterialSourceDetail(button.dataset.leveSourceDetailIngredient, [...history, String(material.uid)]));
    document.querySelectorAll('[data-leve-source-detail-purchase]').forEach(button => button.onclick = () => {
      const target = leveMaterial(button.dataset.leveSourceDetailPurchase);
      if (!target) return;
      document.querySelector('#bundle-detail-dialog').close();
      openPurchaseManager(target);
    });
    document.querySelector('[data-leve-source-detail-back]')?.addEventListener('click', () => openLeveMaterialSourceDetail(previousUid, history.slice(0, -1)));
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  function openLeveRecipeReference(uid, isDelivery = false) {
    uid = String(uid || '');
    const recipe = leveRecipeNode(uid), material = leveMaterial(uid);
    document.querySelector('#bundle-detail-meta').textContent = '理符售卖 > 交付物制作成本';
    document.querySelector('#bundle-detail-title').textContent = (material?.n || materialName(uid)) + '详情';
    if (!recipe) {
      document.querySelector('#bundle-detail-content').innerHTML = `<div class="note">Garland Tools 未导入该交付物的制作配方；该物品不能作为制作流程或递归成本计算依据。</div>`;
      document.querySelector('#bundle-detail-dialog').showModal();
      return;
    }
    const yieldCount = Math.max(1, Number(recipe.y) || 1);
    const sourceChoiceFor = itemId => leveCostSourceChoice(itemId);
    const isNpcTerminal = itemId => sourceChoiceFor(itemId).key === 'npc';
    const isExchangeTerminal = itemId => isExchangeChoice(sourceChoiceFor(itemId));
    const isMarketTerminal = itemId => ['direct-purchase', 'direct-market'].includes(sourceChoiceFor(itemId).key);
    const isMarketIntermediate = itemId => isMarketTerminal(itemId) && Boolean(leveRecipeNode(itemId));
    const isTerminal = itemId => sourceChoiceFor(itemId).key !== 'craft';
    const makeRequest = (itemId, quantity) => {
      const choice = sourceChoiceFor(itemId), unit = Number(choice.price || 0);
      return { uid: Number(itemId), name: leveMaterial(itemId)?.n || materialName(itemId), quantity: Number(quantity || 0), cost: unit * Number(quantity || 0), sourceChoice: choice };
    };
    const merge = requests => {
      const rows = new Map();
      requests.forEach(request => {
        const key = String(request.uid), previous = rows.get(key) || { ...request, quantity: 0, cost: 0, pinnedNpc: isNpcTerminal(request.uid), pinnedExchange: isExchangeTerminal(request.uid), pinnedMarket: isMarketIntermediate(request.uid) };
        previous.quantity += Number(request.quantity || 0);
        previous.cost += Number(request.cost || 0);
        rows.set(key, previous);
      });
      return [...rows.values()].sort((left, right) => Number(right.pinnedNpc) - Number(left.pinnedNpc) || Number(right.pinnedExchange) - Number(left.pinnedExchange) || Number(right.pinnedMarket) - Number(left.pinnedMarket) || left.uid - right.uid);
    };
    const recipeInputs = (itemId, quantity) => {
      const node = leveRecipeNode(itemId);
      if (!node) return [];
      const unitQuantity = Number(quantity || 0) / Math.max(1, Number(node.y) || 1);
      return Array.from({ length: node.a.length / 2 }, (_, index) => makeRequest(node.a[index * 2], unitQuantity * Number(node.a[index * 2 + 1] || 0))).filter(row => row.uid && row.quantity > 0);
    };
    // 一个交付物为成本单位：根物品固定按 Garland 配方展开，后续节点才比较最低有效来源。
    const direct = merge(recipeInputs(uid, 1));
    const basicRequests = [], expandBasic = (request, trail = new Set()) => {
      const key = `${request.uid}@${leveRecipeNode(request.uid)?.id || 'base'}`;
      if (trail.has(key) || isTerminal(request.uid) || !leveRecipeNode(request.uid)) { basicRequests.push(request); return; }
      const next = new Set(trail); next.add(key);
      recipeInputs(request.uid, request.quantity).forEach(child => expandBasic(child, next));
    };
    direct.forEach(request => expandBasic(request));
    const basic = merge(basicRequests), unitCost = leveRecipeUnitCost(uid, new Set(), false, !isDelivery);
    const missing = basic.filter(row => !(Number(row.sourceChoice?.price) > 0)).map(row => row.name);
    const finished = [{ uid: Number(uid), name: material?.n || materialName(uid), quantity: 1, cost: Number(unitCost || 0), hq: isDelivery }];
    const leveCostTable = (rows, label, total, grouped = false) => {
      const visibleRows = rows;
      const rowHtml = row => {
        const missingCost = !(Number(row.cost) > 0) && Number(row.quantity) > 0;
        const unit = Number(row.quantity) ? Number(row.cost || 0) / Number(row.quantity) : 0;
        const tag = grouped && row.sourceChoice && (row.pinnedNpc || row.pinnedExchange || row.pinnedMarket) ? recommendationTag(row.sourceChoice) : '';
        const canOpenSourceDetail = !row.timeSurcharge && String(row.uid) !== uid && Boolean(leveRecipeNode(row.uid));
        const name = row.timeSurcharge ? `<span class="item-label"><span>${row.name}</span></span>` : canOpenSourceDetail
          ? `<button class="submarine-material-link" data-leve-recipe-source-detail="${row.uid}">${itemLabelMarkup(row.uid, row.name, row.hq ? { hq: true } : {})}</button>`
          : `<button class="submarine-material-link" data-leve-recipe-purchase="${row.uid}">${itemLabelMarkup(row.uid, row.name, row.hq ? { hq: true } : {})}</button>`;
        return `<tr><td class="label">${tag}${name}</td><td>${Number(row.quantity.toFixed(4))}</td><td>${missingCost ? '未获取' : money(unit)}</td><td>${missingCost ? '—' : money(row.cost)}</td></tr>`;
      };
      const sections = grouped ? [
        ['NPC 固定价材料', visibleRows.filter(row => row.pinnedNpc)],
        ['兑换推荐材料', visibleRows.filter(row => !row.pinnedNpc && row.pinnedExchange)],
        ['市场采购材料', visibleRows.filter(row => !row.pinnedNpc && !row.pinnedExchange && row.pinnedMarket)],
        ['其余材料', visibleRows.filter(row => !row.pinnedNpc && !row.pinnedExchange && !row.pinnedMarket)]
      ].filter(([, entries]) => entries.length).map(([title, entries]) => `<tr class="detail-section"><td colspan="4">${title}</td></tr>${entries.map(rowHtml).join('')}`).join('') : rows.map(rowHtml).join('');
      const incomplete = visibleRows.some(row => !(Number(row.cost) > 0) && Number(row.quantity) > 0);
      return `<div class="table-wrap history-table"><table class="ledger"><thead><tr><th>材料 / 成品</th><th>数量</th><th>单价</th><th>合价</th></tr></thead><tbody>${sections || '<tr><td colspan="4" class="empty">暂无配方数据</td></tr>'}</tbody><tfoot><tr><th colspan="3">${label}</th><th>${incomplete ? '部分未获取' : money(total)}</th></tr></tfoot></table></div>`;
    };
    const source = recipe.sourceUrl ? `<a href="${recipe.sourceUrl}" target="_blank" rel="noreferrer">查看 Garland 配方</a>` : 'Garland 来源未记录';
    document.querySelector('#bundle-detail-content').innerHTML = `${craftSimulatorLink(recipe.id)}${missing.length ? `<div class="status">以下基础材料未获取单价：${[...new Set(missing)].join('、')}。</div>` : ''}<div class="detail-columns three"><section class="detail-column"><h3>成品清单</h3>${leveCostTable(finished, '成品清单总成本', unitCost || 0)}</section><section class="detail-column"><h3>直接素材</h3>${leveCostTable(direct, '直接素材总成本', unitCost || 0, true)}</section><section class="detail-column"><h3>基础素材</h3>${leveCostTable(basic, '基础素材总成本', unitCost || 0, true)}</section></div><p class="meta" style="margin-top:14px">${source} · 以制作 1 个${isDelivery ? ' HQ 交付物' : '材料'}为成本口径；每批产出 ${yieldCount} 个。</p>`;
    document.querySelectorAll('[data-leve-recipe-source-detail]').forEach(button => button.onclick = () => openLeveMaterialSourceDetail(button.dataset.leveRecipeSourceDetail));
    document.querySelectorAll('[data-leve-recipe-purchase]').forEach(button => button.onclick = () => { const target = leveMaterial(button.dataset.leveRecipePurchase); if (target) openPurchaseManager(target); });
    document.querySelector('#bundle-detail-dialog').showModal();
  }
  // 潜水艇详情的合建层保持工房根配方；下层只沿统一生产计划实际展开的节点展示。
  // 这样 NPC、市场与兑换成本终点不会泄漏下级素材，且每一栏都能复用同一份批次成本分摊。
  function submarineDetailLayers(plan, part) {
    const rawRecipe = submarineRawRecipe;
    const rawInputs = submarineRawInputs;
    const materialFor = uid => data.m.find(material => String(material.uid) === String(uid)) || { uid: String(uid), n: materialName(uid) };
    const sourceChoiceFor = uid => submarineCostSourceChoice(materialFor(uid));
    const isNpcTerminal = uid => sourceChoiceFor(uid).key === 'npc';
    const isExchangeTerminal = uid => isExchangeChoice(sourceChoiceFor(uid));
    const isMarketTerminal = uid => ['direct-purchase', 'direct-market'].includes(sourceChoiceFor(uid).key);
    // 仅可制作的非潜水艇部件半成品才进入“市场采购材料”分区；
    // 矿石、水晶等市场原材料仍是成本终点，但保留在“其余材料”。
    const isMarketIntermediateTerminal = uid => isMarketTerminal(uid) && Boolean(rawRecipe(uid)) && !submarinePartIds().has(String(uid));
    // 市场、NPC 与兑换均为实际取得成本终点；只有推荐自制的半成品才继续展开配方。
    const isCostTerminal = uid => sourceChoiceFor(uid).key === 'recorded-purchase' || isNpcTerminal(uid) || isExchangeTerminal(uid) || isMarketTerminal(uid);
    const planKeyFor = (uid, parentJob = null) => {
      const node = recipeNodeFor(uid, parentJob, 'submarine');
      return node ? nodeKey(uid, node) : `leaf@${uid}`;
    };
    // 原始配方用于展示层级；当前采用 NPC / 兑换渠道的子项保留其渠道单价，
    // 其余成本再在可制作子项间分摊，避免详情出现不属于任何取得方式的混合单价。
    const distributeCost = (requests, totalCost) => {
      if (!requests.length) return requests;
      const weighted = requests.map(request => {
        const choice = sourceChoiceFor(request.uid), terminal = isCostTerminal(request.uid);
        return { ...request, choice, terminal, weight: Number(choice.price || 0) * Number(request.quantity || 0) };
      });
      const fixedCost = weighted.filter(request => request.terminal).reduce((sum, request) => sum + request.weight, 0);
      const flexible = weighted.filter(request => !request.terminal);
      const distributable = Math.max(0, Number(totalCost || 0) - fixedCost);
      const totalWeight = flexible.reduce((sum, request) => sum + request.weight, 0) || flexible.reduce((sum, request) => sum + Number(request.quantity || 0), 0) || 1;
      let allocated = 0;
      return weighted.map((request, index) => {
        if (request.terminal) return { ...request, cost: request.weight };
        const remainingFlexible = flexible.at(-1) === request;
        const cost = remainingFlexible ? distributable - allocated : distributable * ((request.weight || request.quantity || 0) / totalWeight);
        allocated += cost;
        return { ...request, cost };
      });
    };
    const merge = (requests, pinnedNpcIds = new Set(), pinnedExchangeIds = new Set(), pinnedMarketIds = new Set()) => {
      const rows = new Map();
      requests.forEach(request => {
        const key = String(request.uid), sourceChoice = sourceChoiceFor(request.uid), existing = rows.get(key) || {
          uid: Number(request.uid), name: materialName(request.uid), quantity: 0, cost: 0,
          pinnedNpc: pinnedNpcIds.has(key), pinnedExchange: pinnedExchangeIds.has(key),
          pinnedMarket: pinnedMarketIds.has(key),
          sourceChoice
        };
        existing.quantity += Number(request.quantity || 0);
        existing.cost += request.cost ?? plan.allocationCost(request.key || planKeyFor(request.uid, request.parentJob), Number(request.quantity || 0));
        rows.set(key, existing);
      });
      // 仅“由合建层直接下放”的 NPC 终点置顶；原本属于直接/基础层的 NPC 材料保留原排序。
      return [...rows.values()].sort((left, right) => Number(right.pinnedNpc) - Number(left.pinnedNpc) || Number(right.pinnedExchange) - Number(left.pinnedExchange) || Number(right.pinnedMarket) - Number(left.pinnedMarket) || left.uid - right.uid);
    };
    const rootRecipe = rawRecipe(part.id);
    const root = plan.roots.find(entry => Number(entry.uid) === Number(part.id));
    const rootEntry = root && plan.nodes.get(root.key);
    // 优先使用计划中的根节点输入（包含配方产出批次），异常时才回退到原始工房配方。
    const assemblyRequests = rootEntry
      ? rootEntry.inputs.map(input => ({ ...input, quantity: input.quantity * root.quantity / Math.max(rootEntry.needed, 1), parentJob: rootEntry.node.j }))
      : rawInputs(rootRecipe, 1).map(request => ({ ...request, key: planKeyFor(request.uid, request.parentJob) }));
    const requestCost = request => request.cost ?? plan.allocationCost(request.key || planKeyFor(request.uid, request.parentJob), Number(request.quantity || 0));
    const childRequests = request => {
      const requestKey = request.key || planKeyFor(request.uid, request.parentJob);
      // 生产计划已经把外购、NPC、兑换材料作为叶子时，详情也必须在此终止，
      // 不能继续展开后再人为分摊成本。
      if (requestKey.startsWith('leaf@') || isCostTerminal(request.uid)) return [{ ...request, key: requestKey, cost: requestCost(request) }];
      const recipe = rawRecipe(request.uid, request.parentJob);
      if (!recipe) return [{ ...request, key: requestKey, cost: requestCost(request) }];
      return distributeCost(rawInputs(recipe, request.quantity), requestCost(request));
    };
    // 合建材料为 NPC / 兑换终点时，本身作为直接素材终点，并在各自分区中标记。
    const directRequests = assemblyRequests.flatMap(childRequests);
    // 直接素材的顶部来源分区只收纳由合建层直接下放的终点；下级材料仍保留原配方位置。
    const directPinnedNpcIds = new Set(assemblyRequests.filter(request => isNpcTerminal(request.uid)).map(request => String(request.uid)));
    const directPinnedExchangeIds = new Set(assemblyRequests.filter(request => isExchangeTerminal(request.uid)).map(request => String(request.uid)));
    const directPinnedMarketIds = new Set(assemblyRequests.filter(request => isMarketIntermediateTerminal(request.uid)).map(request => String(request.uid)));
    const basicRequests = [];
    const expandBasic = (request, trail = new Set()) => {
      const requestKey = request.key || planKeyFor(request.uid, request.parentJob);
      if (trail.has(requestKey) || requestKey.startsWith('leaf@') || isCostTerminal(request.uid)) { basicRequests.push({ ...request, key: requestKey }); return; }
      const recipe = rawRecipe(request.uid, request.parentJob);
      if (!recipe) { basicRequests.push({ ...request, key: requestKey }); return; }
      const next = new Set(trail); next.add(requestKey);
      distributeCost(rawInputs(recipe, request.quantity), requestCost(request)).forEach(child => expandBasic(child, next));
    };
    directRequests.forEach(request => expandBasic(request));
    // 基础素材将实际采用 NPC / 兑换成本、因而停止递归的材料置顶。
    const basicPinnedNpcIds = new Set(basicRequests.filter(request => isNpcTerminal(request.uid)).map(request => String(request.uid)));
    const basicPinnedExchangeIds = new Set(basicRequests.filter(request => isExchangeTerminal(request.uid)).map(request => String(request.uid)));
    const basicPinnedMarketIds = new Set(basicRequests.filter(request => isMarketIntermediateTerminal(request.uid)).map(request => String(request.uid)));
    return { assembly: merge(assemblyRequests), direct: merge(directRequests, directPinnedNpcIds, directPinnedExchangeIds, directPinnedMarketIds), basic: merge(basicRequests, basicPinnedNpcIds, basicPinnedExchangeIds, basicPinnedMarketIds) };
  }
  function openSubmarineDetail(part, showBasicNpc = true) {
    const plan = productionPlan(submarineRow(part)), layers = submarineDetailLayers(plan, part), history = submarineHistory(part);
    document.querySelector('#bundle-detail-meta').textContent = '潜水艇售卖 > ' + part.n;
    document.querySelector('#bundle-detail-title').textContent = part.n + '详情';
    const direct = layers.direct;
    const basic = showBasicNpc ? layers.basic : layers.basic.filter(row => !row.pinnedNpc);
    const timeSummary = submarineTimeEnabled() ? `<section class="sales-history"><h3>当前出售成本预估</h3>${submarineCostSummary(submarineCostPreview([part]))}</section>`
      : timeCostSettings.enabled ? '<p class="meta">潜水艇制作时间成本已关闭。</p>' : '';
    const costOptions = { timeCost: plan.timeCost, craftedOutputs: plan.craftedOutputs };
    document.querySelector('#bundle-detail-content').innerHTML = `${plan.missing.length ? `<div class="status">以下基础材料未获取单价：${plan.missing.join('、')}。</div>` : ''}<div class="detail-columns four"><section class="detail-column"><h3>成品清单</h3>${costTable(plan.finished, '成品清单总成本', plan.total, { ...costOptions, submarine: true })}</section><section class="detail-column"><h3>合建制作材料</h3>${costTable(layers.assembly, '合建制作材料总成本', plan.total, { ...costOptions, submarine: true })}</section><section class="detail-column"><h3>直接素材</h3>${costTable(direct, '直接素材总成本', plan.total, { ...costOptions, npcSection: true, sourceSections: true, submarine: true })}</section><section class="detail-column"><h3>基础素材 <button class="section-toggle" data-sub-detail-basic>${showBasicNpc ? '隐藏 NPC 材料' : '显示 NPC 材料'}</button></h3>${costTable(basic, '基础素材总成本', plan.basicTotal, { ...costOptions, reconcile: false, npcSection: showBasicNpc, sourceSections: true, submarine: true })}</section></div>${timeSummary}<section class="sales-history"><div class="history-head"><h3>历史销售记录</h3></div><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>日期</th><th>销售额</th><th>销售成本</th><th>利润</th></tr></thead><tbody>${history.map(entry => `<tr><td>${entry.date}</td><td>${money(entry.amount)}</td><td>${money(entry.cost)}</td><td class="profit">${money(entry.profit)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">暂无销售记录</td></tr>'}</tbody></table></div></section>`;
    document.querySelector('[data-sub-detail-basic]').onclick = () => openSubmarineDetail(part, !showBasicNpc);
    document.querySelectorAll('#bundle-detail-content [data-submarine-material-detail]').forEach(button => button.onclick = () => openSubmarineMaterialDetail(button.dataset.submarineMaterialDetail));
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  const submarineSalesTotals = rows => rows.reduce((total, row) => ({ amount: total.amount + Number(row.amount || 0), cost: total.cost + Number(row.cost || 0), profit: total.profit + Number(row.profit || 0), quantity: total.quantity + Number(row.q || 1) }), { amount: 0, cost: 0, profit: 0, quantity: 0 });
  function openSubmarineReport(title, records) {
    document.querySelector('#overview-sales-title').textContent = title;
    document.querySelector('#overview-sales-content').innerHTML = salesTable(records.map(row => ({ ...row, source: row.suiteId ? '潜水艇整套' : '潜水艇单件', q: Number(row.q) || 1 })));
    document.querySelector('#overview-sales-dialog').showModal();
  }
  function openSubmarineSuiteDetail(suite) {
    const parts = suiteParts(suite).filter(Boolean), history = suiteHistory(suite), preview = submarineCostPreview(parts), cost = preview.total, price = suitePrice(suite);
    const partMaterials = parts.map(part => data.m.find(material => String(material.uid) === String(part.id))).filter(Boolean);
    document.querySelector('#bundle-detail-meta').textContent = '潜水艇售卖 > 整套 ' + suiteLabel(suite);
    document.querySelector('#bundle-detail-title').textContent = suiteLabel(suite) + ' 套装详情';
    document.querySelector('#bundle-detail-content').innerHTML = `<div class="cards"><div class="card"><small>剩余套数</small><b>${suiteStock(suite)}</b></div><div class="card"><small>建议售价</small><b>${money(price)}</b></div><div class="card"><small>预计利润</small><b>${cost == null ? '—' : money(price - cost)}</b></div></div>${submarineCostSummary(preview)}<div class="modal-actions" style="justify-content:flex-start"><button type="button" class="btn secondary" data-suite-market-refresh ${state.marketRefreshing ? 'disabled' : ''}>${marketRefreshButtonLabel('刷新部件市场价')}</button><small class="meta">中国区品质通用市场参考价，未含税。</small></div><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>部位</th><th>部件</th><th>库存</th><th>${submarineTimeEnabled() ? '单件当前总成本' : '单件当前材料成本'}</th><th>市场参考价</th></tr></thead><tbody>${parts.map(part => { const marketMaterial = data.m.find(material => String(material.uid) === String(part.id)); const partCost = submarineCostPreview([part]).total; return `<tr><td>${part.part}</td><td class="label"><button class="bundle-link" data-suite-part-detail="${part.id}">${itemLabelMarkup(part.id, part.n)}</button></td><td>${submarineStock(part).q}</td><td>${partCost == null ? '待补价' : money(partCost)}</td><td>${marketSaleReferenceLabel(marketMaterial)}</td></tr>`; }).join('')}</tbody></table></div><section class="sales-history"><h3>整套销售历史</h3>${salesTable(history.map(row => ({ ...row, source: '潜水艇整套' })))}</section>`;
    document.querySelectorAll('[data-suite-part-detail]').forEach(button => button.onclick = () => openSubmarineDetail(submarineData.parts.find(part => String(part.id) === button.dataset.suitePartDetail)));
    document.querySelector('[data-suite-market-refresh]').onclick = async () => {
      await refreshMarket(true, partMaterials);
      openSubmarineSuiteDetail(suite);
    };
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  const tradeMaterial = itemId => data.m.find(material => String(material.uid) === String(itemId));
  const tradeCategoryOrder = ['botanist', 'miner', 'combat', 'crystal', 'other'];
  const tradeCategoryLabels = { botanist: '园艺', miner: '采矿', combat: '战职', crystal: '水晶', other: '其他' };
  const escapeTradeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const marketPriceMarkup = material => `<span title="${escapeTradeHtml(marketQuoteExplanation(material))}">${marketPriceLabel(material)}</span>`;
  const tradeCategoryIds = () => [...tradeCategoryOrder.filter(id => id !== 'other' && !tradeWarehouseSettings.deletedBuiltIns.includes(id)), ...tradeWarehouseSettings.customCategories.map(category => category.id), 'other'];
  const tradeCategoryLabel = id => tradeWarehouseSettings.categoryNames[id] || tradeCategoryLabels[id] || tradeWarehouseSettings.customCategories.find(category => category.id === id)?.name || '其他';
  const tradeWarehouseId = listing => tradeWarehouseSettings.warehouses.some(warehouse => warehouse.id === listing?.warehouseId) ? listing.warehouseId : tradeWarehouseSettings.warehouses[0].id;
  const tradeLocations = warehouseId => [...tradeFixedLocations, ...(tradeWarehouseSettings.retainers[warehouseId] || [])];
  const tradeLocationId = listing => tradeLocations(tradeWarehouseId(listing)).some(location => location.id === listing?.locationId) ? listing.locationId : 'bag';
  const tradeLocationLabel = (warehouseId, locationId) => tradeLocations(warehouseId).find(location => location.id === locationId)?.name || '背包';
  const tradeWarehouseNumberLabel = number => {
    const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    if (number <= 9) return digits[number];
    if (number < 20) return `十${number % 10 ? digits[number % 10] : ''}`;
    if (number < 100) return `${digits[Math.floor(number / 10)]}十${number % 10 ? digits[number % 10] : ''}`;
    return String(number);
  };
  const validTradeName = (raw, entries, currentId = null) => {
    const name = String(raw || '').trim();
    if (!name || name.length > 24) throw new Error('名称须为 1–24 个字符。');
    if (entries.some(entry => entry.id !== currentId && entry.name.toLocaleLowerCase('zh-CN') === name.toLocaleLowerCase('zh-CN'))) throw new Error('名称已存在，请换一个名称。');
    return name;
  };
  const tradeDisplayName = material => material?.n || material?.name || '';
  const isTradeCrystal = material => isCrystal({ n: tradeDisplayName(material) });
  // 物品 44043 的采集记录与园艺工雇员任务均确认是园艺；保留这条已核验的修正。
  const verifiedTradeGatheringJobs = { '44043': 'botanist' };
  const staticTradeCategoryCandidates = material => {
    if (isTradeCrystal(material)) return ['crystal'];
    const uid = String(material?.uid || material?.itemId || '');
    if (verifiedTradeGatheringJobs[uid]) return [verifiedTradeGatheringJobs[uid]];
    const source = materialSources[uid] || {};
    const categories = new Set((source.tradeCategories || []).filter(category => tradeCategoryOrder.includes(category)));
    if (retainerData[uid]?.job === '园艺工') categories.add('botanist');
    if (retainerData[uid]?.job === '采矿工') categories.add('miner');
    const kinds = [...(source.nativeSubmarineKinds || []), ...(source.submarineKinds || []), ...(source.equipmentKinds || [])];
    if (kinds.includes('怪物掉落')) categories.add('combat');
    return [...categories].sort((left, right) => tradeCategoryOrder.indexOf(left) - tradeCategoryOrder.indexOf(right));
  };
  const sortTradeCategories = categories => [...new Set(categories || [])]
    .filter(category => tradeCategoryOrder.includes(category))
    .sort((left, right) => tradeCategoryOrder.indexOf(left) - tradeCategoryOrder.indexOf(right));
  // v3 将 Garland 的职业编号错位解释（16=采矿工、17=园艺工）；旧缓存必须重验。
  const tradeSourceParserVersion = 4;
  const legacyTradeVentureCategory = material => {
    const cached = tradeSourceCache[String(material?.uid || material?.itemId || '')];
    if (cached?.parserVersion !== 3 || !cached.verified || cached.categories?.length !== 1) return null;
    const evidence = cached.evidence || [];
    if (evidence.some(note => /^Garland 雇员探险：BTN(?:\b|（)/.test(note)) && cached.categories[0] === 'miner') return 'botanist';
    if (evidence.some(note => /^Garland 雇员探险：MIN(?:\b|（)/.test(note)) && cached.categories[0] === 'botanist') return 'miner';
    return null;
  };
  const garlandItemSourceUrl = uid => `https://www.garlandtools.org/db/doc/item/en/3/${encodeURIComponent(uid)}.json`;
  const garlandNodeSourceUrl = uid => `https://www.garlandtools.org/db/doc/node/en/3/${encodeURIComponent(uid)}.json`;
  const garlandCoreSourceUrl = 'https://www.garlandtools.org/db/doc/core/en/3/data.json';
  const garlandCoreCacheIsFresh = cache => cache?.version === garlandVentureCoreCacheVersion
    && cache?.ventureIndex && cache?.jobCategories
    && Date.now() - Date.parse(cache.fetchedAt || '') < garlandVentureCoreCacheTtl;
  const compactGarlandVentureCore = core => ({
    version: garlandVentureCoreCacheVersion,
    fetchedAt: new Date().toISOString(),
    ventureIndex: Object.fromEntries(Object.entries(core?.ventureIndex || {}).map(([id, venture]) => [id, {
      id: Number(venture?.id || id), jobs: Number(venture?.jobs), lvl: Number(venture?.lvl)
    }])),
    jobCategories: Object.fromEntries(Object.entries(core?.jobCategories || {}).map(([id, category]) => [id, {
      id: Number(category?.id || id), name: String(category?.name || ''), jobs: Array.isArray(category?.jobs) ? category.jobs.map(Number) : []
    }]))
  });
  const loadGarlandVentureCore = ({ force = false } = {}) => {
    if (!force && garlandCoreCacheIsFresh(garlandVentureCoreCache)) {
      const cacheAge = Date.now() - Date.parse(garlandVentureCoreCache.fetchedAt);
      if (cacheAge > garlandVentureCoreCacheTtl / 2 && !garlandVentureCoreRequest) loadGarlandVentureCore({ force: true }).catch(() => {});
      return Promise.resolve(garlandVentureCoreCache);
    }
    if (garlandVentureCoreRequest) return garlandVentureCoreRequest;
    garlandVentureCoreRequest = fetch(garlandCoreSourceUrl, { cache: 'no-store' })
      .then(response => response.ok ? response.json() : Promise.reject(new Error(`Garland 核心资料返回 ${response.status}`)))
      .then(core => {
        const compact = compactGarlandVentureCore(core);
        if (!Object.keys(compact.ventureIndex).length || !Object.keys(compact.jobCategories).length) throw new Error('Garland 核心资料缺少雇员职业索引');
        garlandVentureCoreCache = compact;
        save();
        return compact;
      })
      .finally(() => { garlandVentureCoreRequest = null; });
    return garlandVentureCoreRequest;
  };
  const garlandVentureCategories = (ventureId, core) => {
    const venture = core?.ventureIndex?.[String(ventureId)];
    const jobCategory = venture ? core?.jobCategories?.[String(venture.jobs)] : null;
    if (!venture || !jobCategory) return { categories: [], evidence: null };
    const jobs = new Set((jobCategory.jobs || []).map(Number));
    const categories = [];
    if (jobs.has(16)) categories.push('miner');
    if (jobs.has(17)) categories.push('botanist');
    if (/disciple(?:s)? of (?:war|magic)|war or magic/i.test(jobCategory.name || '')) categories.push('combat');
    const resolved = sortTradeCategories(categories);
    return {
      categories: resolved,
      evidence: resolved.length ? `Garland 雇员探险：${jobCategory.name || resolved.map(category => tradeCategoryLabels[category]).join('／')}（Lv.${venture.lvl || '—'}）` : null
    };
  };
  // item 文档给出节点、怪物和雇员编号；雇员职业则由 Garland 核心资料的 ventureIndex / jobCategories 实时解析。
  const garlandSourceCategories = (payload, core, nodes = []) => {
    const item = payload?.item || {};
    const categories = [];
    const evidence = [];
    // item.category 是物品展示类型，不代表采矿／园艺职业；只能根据采集节点的 type 判定。
    nodes.forEach(node => {
      if (node?.type == null) return;
      const type = Number(node?.type);
      if (type === 0 || type === 1) categories.push('miner');
      if (type === 2 || type === 3) categories.push('botanist');
    });
    if (categories.length) evidence.push('Garland 采集节点职业');
    if (Array.isArray(item.mobs) && item.mobs.length) { categories.push('combat'); evidence.push('怪物掉落'); }
    (item.ventures || []).forEach(ventureId => {
      const resolved = garlandVentureCategories(ventureId, core);
      categories.push(...resolved.categories);
      if (resolved.evidence) evidence.push(resolved.evidence);
    });
    return { categories: sortTradeCategories(categories), evidence };
  };
  const tradeSourceEvidence = (material, cached = null) => {
    const source = materialSources[String(material?.uid || material?.itemId || '')] || {};
    const verified = source?.verified?.evidence || [];
    return [...new Set([...(cached?.evidence || []), ...verified])];
  };
  const tradeSourceResolution = material => {
    if (!material) return { ready: false, categories: [], status: 'empty' };
    if (isTradeCrystal(material)) return { ready: true, categories: ['crystal'], status: 'local' };
    const uid = String(material.uid || material.itemId || '');
    const staticCategories = staticTradeCategoryCandidates(material);
    const cached = tradeSourceCache[uid];
    // 已核验覆盖层可修正早期“无分类”缓存；缓存只能补充，不能覆盖资料包中的明确结论。
    if (staticCategories.length) return { ready: true, categories: staticCategories, status: 'static', cached };
    if (cached?.verified && cached.parserVersion === tradeSourceParserVersion) return { ready: true, categories: sortTradeCategories(cached.categories), status: 'cached', cached };
    if (state.tradeSourceLoading.has(uid)) return { ready: false, categories: [], status: 'loading' };
    if (state.tradeSourceFailures.has(uid)) return { ready: false, categories: [], status: 'failed' };
    return { ready: false, categories: [], status: 'pending' };
  };
  const tradeCategoryCandidates = material => tradeSourceResolution(material).categories;
  const fetchTradeSource = async (material, { refresh = true } = {}) => {
    const uid = String(material?.uid || material?.itemId || '');
    if (!/^\d+$/.test(uid) || isTradeCrystal(material) || state.tradeSourceLoading.has(uid)) return tradeSourceResolution(material);
    state.tradeSourceLoading.add(uid);
    state.tradeSourceFailures.delete(uid);
    try {
      const payload = await fetch(garlandItemSourceUrl(uid), { cache: 'no-store' })
        .then(response => response.ok ? response.json() : Promise.reject(new Error(`Garland 返回 ${response.status}`)));
      const garlandItem = payload?.item;
      if (!garlandItem || Number(garlandItem.id) !== Number(uid)) throw new Error('Garland 未返回匹配的物品资料');
      const core = Array.isArray(garlandItem.ventures) && garlandItem.ventures.length ? await loadGarlandVentureCore().catch(() => null) : null;
      const ventureSource = garlandSourceCategories(payload, core);
      const hasGatheringJob = [...ventureSource.categories, ...staticTradeCategoryCandidates(material)].some(category => category === 'miner' || category === 'botanist');
      const nodeIds = Array.isArray(garlandItem.nodes) ? garlandItem.nodes.filter(id => /^\d+$/.test(String(id))).slice(0, 4) : [];
      const nodes = hasGatheringJob ? [] : await Promise.all(nodeIds.map(async id => {
        try {
          const response = await fetch(garlandNodeSourceUrl(id), { cache: 'no-store' });
          if (!response.ok) return null;
          return (await response.json())?.node || null;
        } catch { return null; }
      }));
      if (!hasGatheringJob && Array.isArray(garlandItem.nodes) && garlandItem.nodes.length && !nodes.some(node => node?.type != null && [0, 1, 2, 3].includes(Number(node.type)))) {
        throw new Error('采集节点职业查询失败，不能按物品类型猜测来源');
      }
      if (!core && Array.isArray(garlandItem.ventures) && garlandItem.ventures.length && !hasGatheringJob && !nodeIds.length) {
        throw new Error('雇员职业资料暂不可用，不能猜测来源');
      }
      const garlandSource = garlandSourceCategories(payload, core, nodes);
      const categories = sortTradeCategories([...garlandSource.categories, ...staticTradeCategoryCandidates(material)]);
      const icon = Number(garlandItem?.icon || 0);
      if (icon > 0) {
        garlandIconCache[uid] = icon;
        localStorage.setItem(garlandIconCacheKey, JSON.stringify(garlandIconCache));
      }
      tradeSourceCache[uid] = {
        itemId: uid,
        name: material.n || material.name || garlandItem?.name || uid,
        categories,
        evidence: [...new Set([...garlandSource.evidence, ...tradeSourceEvidence(material)])],
        sourceUrl: garlandItemSourceUrl(uid),
        garlandUrl: garlandItemSourceUrl(uid),
        queriedAt: new Date().toISOString(),
        verified: true,
        garlandVerified: true,
        parserVersion: tradeSourceParserVersion
      };
      // 来源缓存不是账本；逐项核验时不必反复序列化所有本机账目。
      localStorage.setItem(tradeSourceCacheStorageKey, JSON.stringify(tradeSourceCache));
      return tradeSourceResolution(material);
    } catch (error) {
      state.tradeSourceFailures.set(uid, error?.message || '来源查询失败');
      return tradeSourceResolution(material);
    } finally {
      state.tradeSourceLoading.delete(uid);
      if (refresh && document.querySelector('#trade-listing-dialog[open] #trade-listing-item-id')?.value === uid) {
        state.refreshTradeListingDialog?.();
      }
    }
  };
  const tradeListingCategory = listing => {
    const material = tradeMaterial(listing?.itemId) || listing;
    if (listing?.categoryOrigin === 'manual' && tradeCategoryIds().includes(listing.category)) return listing.category;
    const verified = verifiedTradeGatheringJobs[String(listing?.itemId || '')];
    if (verified && tradeCategoryIds().includes(verified) && listing?.category !== verified) return verified;
    const legacy = listing?.categoryOrigin === 'auto' ? legacyTradeVentureCategory(material) : null;
    if (legacy && tradeCategoryIds().includes(legacy) && listing?.category !== legacy) return legacy;
    if (tradeCategoryIds().includes(listing?.category)) return listing.category;
    const categories = tradeCategoryCandidates(material);
    return categories.length === 1 && tradeCategoryIds().includes(categories[0]) ? categories[0] : 'other';
  };
  const tradeGroupSize = material => isTradeCrystal(material) || Number(material?.groupSize) === 9999 ? 9999 : 999;
  const tradePriceMultiplier = material => isTradeCrystal(material) || Number(material?.groupSize) === 9999 ? 10000 : 1000;
  const tradeQuantity = listing => Number.isSafeInteger(Number(listing?.quantity)) && Number(listing.quantity) > 0
    ? Number(listing.quantity) : Number(listing?.groups || 0) * tradeGroupSize(tradeMaterial(listing?.itemId) || listing);
  const tradeQuantityLabel = listing => {
    const quantity = tradeQuantity(listing), size = tradeGroupSize(tradeMaterial(listing.itemId) || listing);
    const groups = Math.floor(quantity / size), remainder = quantity % size;
    return groups && remainder ? `${groups} 组 ${remainder} 个` : groups ? `${groups} 组` : `${remainder} 个`;
  };
  const tradeBillableQuantity = (quantity, material, mode) => mode === 'item' ? quantity
    : Math.floor(quantity / tradeGroupSize(material)) * tradePriceMultiplier(material) + quantity % tradeGroupSize(material);
  const tradeTotal = listing => {
    const price = Number(listing?.unitPrice);
    if (!Number.isFinite(price) || price <= 0) return null;
    const material = tradeMaterial(listing.itemId) || listing;
    const total = tradeBillableQuantity(tradeQuantity(listing), material, listing.priceMode) * price;
    return Number.isFinite(total) ? total : null;
  };
  const tradeTotalLabel = listing => { const total = tradeTotal(listing); return total === null ? '—' : money(total); };
  let activeTradePopover = null, tradePopoverHideTimer = null;
  const tradeMarketPopoverContent = material => {
    const listings = Array.isArray(material?.marketListings) ? material.marketListings : [];
    const quoteDetail = `<p>${escapeTradeHtml(marketQuoteExplanation(material))}</p>`;
    const details = listings.length
      ? `<div class="trade-market-listings">${listings.map(listing => `<div><span>[${listing.hq ? 'HQ' : 'NQ'}] ${money(listing.pricePerUnit)} × ${moneyFormatter.format(listing.quantity)} = ${money(listing.pricePerUnit * listing.quantity)}</span><small>${listing.retainerName || '匿名雇员'}${listing.worldName ? `（${listing.worldName}）` : ''}</small></div>`).join('')}</div>`
      : `<p>${material?.marketStatus === 'no-listings' ? '当前没有 HQ／NQ 挂单。' : material?.marketStatus === 'stale' ? '市场刷新失败，暂无可展示的最近挂单。' : '尚未缓存挂单；请刷新市场参考。'}</p>`;
    return `<b>中国区 HQ／NQ 挂单</b><em>${material?.u ? `报价取得于 ${escapeTradeHtml(material.u)}` : '待补价'}</em>${quoteDetail}${details}`;
  };
  const hideTradeMarketPopover = (delayed = false) => {
    clearTimeout(tradePopoverHideTimer);
    const hide = () => { activeTradePopover = null; document.querySelector('#trade-market-popover').hidden = true; };
    if (delayed) tradePopoverHideTimer = setTimeout(hide, 120); else hide();
  };
  const positionMarketPopover = (popover, anchor) => {
    const rect = anchor.getBoundingClientRect();
    const gap = 9, margin = 12, width = popover.getBoundingClientRect().width;
    popover.style.left = Math.max(margin, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - margin)) + 'px';
    popover.style.top = (rect.bottom + gap) + 'px';
    const height = popover.getBoundingClientRect().height;
    const top = rect.bottom + gap + height <= window.innerHeight - margin ? rect.bottom + gap : Math.max(margin, rect.top - height - gap);
    popover.style.top = top + 'px';
  };
  const positionTradeMarketPopover = () => {
    if (!activeTradePopover?.anchor?.isConnected) return hideTradeMarketPopover();
    positionMarketPopover(document.querySelector('#trade-market-popover'), activeTradePopover.anchor);
  };
  const showTradeMarketPopover = (anchor, material) => {
    clearTimeout(tradePopoverHideTimer);
    const popover = document.querySelector('#trade-market-popover');
    activeTradePopover = { anchor };
    popover.classList.remove('watch-chart-popover');
    popover.innerHTML = tradeMarketPopoverContent(material);
    popover.hidden = false;
    positionTradeMarketPopover();
  };
  const tradeMarketReference = material => {
    if (!material) return '未获取';
    if (material.marketExcluded) return '不查询市场价';
    return `<button type="button" class="trade-market-reference" data-trade-market-reference="${material.uid}" title="${escapeTradeHtml(marketQuoteExplanation(material))}">${marketPriceLabel(material, { showMethod: false })}</button>`;
  };
  const ensureTradeMaterial = candidate => {
    const uid = String(candidate?.uid || '').trim();
    if (!uid) return null;
    let material = tradeMaterial(uid);
    if (!material) {
      material = { id: 'trade-' + uid, uid, n: String(candidate.n || uid), c: 0, mp: 0, u: '' };
      data.m.push(material);
    }
    return material;
  };
  const renderTradeCategorySelect = (material, selectedCategory, editingListing = null) => {
    const select = document.querySelector('#trade-listing-category'), note = document.querySelector('#trade-listing-category-note');
    const resolution = tradeSourceResolution(material);
    const categories = resolution.categories;
    const sameItem = editingListing && String(editingListing.itemId) === String(material?.uid);
    const originalCategory = sameItem ? tradeListingCategory(editingListing) : null;
    const options = tradeCategoryIds();
    const proposed = state.tradeCategoryTouched ? selectedCategory : originalCategory || categories[0] || 'other';
    const value = options.includes(proposed) ? proposed : 'other';
    select.innerHTML = options.map(category => `<option value="${escapeTradeHtml(category)}">${escapeTradeHtml(tradeCategoryLabel(category))}</option>`).join('');
    select.value = value;
    select.disabled = !material;
    const noteText = !material ? '选择材料后可自行选择分类。'
      : resolution.status === 'loading' ? '来源建议正在查询；不影响自行分类或保存。'
      : categories.length ? `来源建议：${categories.map(tradeCategoryLabel).join('／')}。实际分类以你的选择为准。`
      : '暂无来源建议；可自行选择分类或新建分类。';
    note.textContent = noteText;
  };
  const updateTradeListingLocations = (warehouseId, selectedId = '', requireSelection = false) => {
    const select = document.querySelector('#trade-listing-location');
    const locations = tradeWarehouseSettings.warehouses.some(warehouse => warehouse.id === warehouseId) ? tradeLocations(warehouseId) : [];
    select.innerHTML = '<option value="">请选择存放位置</option>' + locations.map(location => `<option value="${escapeTradeHtml(location.id)}">${escapeTradeHtml(location.name)}</option>`).join('');
    select.value = locations.some(location => location.id === selectedId) ? selectedId : requireSelection ? '' : locations.length ? 'bag' : '';
  };
  function openTradeListingDialog(listing = null) {
    hideTradeContextMenu();
    state.tradeEditingId = listing?.id || null;
    state.tradeSearch = '';
    state.tradeCategoryTouched = false;
    const material = listing ? (tradeMaterial(listing.itemId) || { uid: listing.itemId, n: listing.name || String(listing.itemId), groupSize: listing.groupSize }) : null;
    document.querySelector('#trade-listing-title').textContent = listing ? '编辑本机库存材料' : '添加本机库存材料';
    document.querySelector('#trade-listing-item-id').value = listing?.itemId || '';
    document.querySelector('#trade-listing-item-name').value = listing?.name || material?.n || '';
    document.querySelector('#trade-listing-search').value = listing?.name || material?.n || '';
    document.querySelector('#trade-listing-quantity').value = listing ? tradeQuantity(listing) : 1;
    document.querySelector('#trade-listing-price-mode').value = listing?.priceMode === 'item' ? 'item' : 'group';
    document.querySelector('#trade-listing-unit-price').value = Number(listing?.unitPrice) > 0 ? listing.unitPrice : '';
    document.querySelector('#trade-listing-note').value = listing?.note || '';
    const warehouseSelect = document.querySelector('#trade-listing-warehouse');
    warehouseSelect.innerHTML = '<option value="">请选择角色</option>' + tradeWarehouseSettings.warehouses.map(warehouse => `<option value="${escapeTradeHtml(warehouse.id)}">${escapeTradeHtml(warehouse.name)}</option>`).join('');
    warehouseSelect.value = listing ? tradeWarehouseId(listing) : tradeWarehouseSettings.activeWarehouseId === 'overview' ? '' : tradeWarehouseSettings.activeWarehouseId;
    updateTradeListingLocations(warehouseSelect.value, listing ? tradeLocationId(listing) : tradeWarehouseSettings.activeWarehouseId === 'overview' ? '' : tradeWarehouseSettings.activeLocationId === 'all' ? 'bag' : tradeWarehouseSettings.activeLocationId, !listing && tradeWarehouseSettings.activeWarehouseId === 'overview');
    warehouseSelect.onchange = () => updateTradeListingLocations(warehouseSelect.value, '', !listing && tradeWarehouseSettings.activeWarehouseId === 'overview');
    document.querySelector('#trade-listing-error').hidden = true;
    const deleteButton = document.querySelector('#trade-listing-delete');
    deleteButton.hidden = !listing;
    deleteButton.onclick = listing ? () => { if (removeTradeListing(listing.id)) { const dialog = document.querySelector('#trade-listing-dialog'); if (dialog.open) dialog.close(); } } : null;
    const refresh = () => {
      const selectedId = document.querySelector('#trade-listing-item-id').value;
      const selected = tradeMaterial(selectedId) || (listing && String(listing.itemId) === String(selectedId) ? material : null);
      const quantity = Number(document.querySelector('#trade-listing-quantity').value || 0);
      const priceText = document.querySelector('#trade-listing-unit-price').value.trim();
      const unitPrice = priceText ? Number(priceText) : null;
      const mode = document.querySelector('#trade-listing-price-mode').value;
      const billable = selected && quantity > 0 ? tradeBillableQuantity(quantity, selected, mode) : 0;
      document.querySelector('#trade-listing-total').textContent = unitPrice > 0 && billable > 0 ? money(billable * unitPrice) : '—';
      document.querySelector('#trade-listing-total-formula').textContent = selected && quantity > 0
        ? `${tradeQuantityLabel({ itemId: selected.uid, quantity, groupSize: tradeGroupSize(selected) })} · ${mode === 'item' ? '按实际个数' : '按整组及余数'}计价`
        : '填写数量与单价后计算';
      document.querySelector('#trade-listing-quantity-preview').textContent = selected && quantity > 0 ? `换算：${tradeQuantityLabel({ itemId: selected.uid, quantity, groupSize: tradeGroupSize(selected) })}` : '';
      document.querySelector('#trade-listing-selected').innerHTML = selected ? `${itemLabelMarkup(selected.uid, selected.n)}<span>${tradeGroupSize(selected)} 个 / 组</span>` : '请先从搜索结果中选择材料。';
      document.querySelector('#trade-listing-market-reference').textContent = selected ? `市场参考价（单价）：${marketPriceLabel(selected)}` : '市场参考价：请先选择材料。';
      renderTradeCategorySelect(selected, document.querySelector('#trade-listing-category').value || (listing && tradeListingCategory(listing)), listing);
      const query = state.tradeSearch.trim();
      const results = query ? otherSearchResults(query).slice(0, 20) : [];
      document.querySelector('#trade-listing-results').innerHTML = results.length ? results.map(item => `<button type="button" class="trade-search-result" data-trade-select="${item.uid}">${itemLabelMarkup(item.uid, item.n)}<small>ID ${item.uid}</small></button>`).join('') : query ? '<div class="meta">未找到匹配材料；道具索引加载后请重试。</div>' : '';
      document.querySelectorAll('[data-trade-select]').forEach(button => button.onclick = () => {
        const chosen = otherSearchResults(state.tradeSearch).find(item => String(item.uid) === button.dataset.tradeSelect);
        const selectedMaterial = ensureTradeMaterial(chosen);
        if (!selectedMaterial) return;
        document.querySelector('#trade-listing-item-id').value = selectedMaterial.uid;
        document.querySelector('#trade-listing-item-name').value = selectedMaterial.n;
        document.querySelector('#trade-listing-search').value = selectedMaterial.n;
        state.tradeSearch = '';
        state.tradeCategoryTouched = false;
        fetchGarlandIcon(selectedMaterial.uid);
        refresh();
        fetchTradeSource(selectedMaterial);
      });
    };
    state.refreshTradeListingDialog = refresh;
    const search = document.querySelector('#trade-listing-search');
    document.querySelector('#trade-listing-category').onchange = () => { state.tradeCategoryTouched = true; };
    document.querySelector('#trade-listing-manage-categories').onclick = () => openTradeCategoryDialog(true);
    const runSearch = () => { state.tradeSearch = search.value.trim(); if (state.tradeSearch) { loadItemIndex(); loadItemIconIndex(); } refresh(); };
    search.oninput = () => {
      state.tradeSearch = '';
      if (search.value !== document.querySelector('#trade-listing-item-name').value) document.querySelector('#trade-listing-item-id').value = '';
      refresh();
    };
    search.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); runSearch(); } };
    document.querySelector('#trade-listing-search-button').onclick = runSearch;
    document.querySelector('#trade-listing-quantity').oninput = refresh;
    document.querySelector('#trade-listing-price-mode').onchange = refresh;
    document.querySelector('#trade-listing-unit-price').oninput = refresh;
    refresh();
    if (material) fetchTradeSource(material);
    document.querySelector('#trade-listing-dialog').showModal();
    search.focus();
  }
  const tradeCategoryNameEntries = () => tradeCategoryIds().map(id => ({ id, name: tradeCategoryLabel(id) }));
  let selectedTradeCategoryId = null;
  const openTradeContainerDelete = ({ title, count, targets, onConfirm, onDone }) => {
    if (!count) {
      if (!confirm(`删除${title}？此操作不影响采购等独立账本。`)) return;
      onConfirm('remove', ''); save(); renderTrade(); onDone?.(); return;
    }
    const dialog = document.querySelector('#trade-delete-dialog');
    document.querySelector('#trade-delete-title').textContent = `删除${title}`;
    document.querySelector('#trade-delete-summary').textContent = `${title}中有 ${count} 条本机库存材料。请选择转移至其他位置，或连同这些材料一起删除。采购等独立账本不受影响。`;
    const target = document.querySelector('#trade-delete-target');
    target.innerHTML = targets.map(entry => `<option value="${escapeTradeHtml(entry.id)}">${escapeTradeHtml(entry.name)}</option>`).join('');
    dialog.querySelector('[name="trade-delete-choice"][value="transfer"]').checked = true;
    document.querySelector('#trade-delete-target-label').hidden = false;
    document.querySelector('#trade-delete-error').hidden = true;
    dialog.querySelectorAll('[name="trade-delete-choice"]').forEach(input => input.onchange = () => {
      document.querySelector('#trade-delete-target-label').hidden = dialog.querySelector('[name="trade-delete-choice"]:checked').value !== 'transfer';
    });
    document.querySelector('#trade-delete-cancel').onclick = () => dialog.close();
    document.querySelector('#trade-delete-confirm').onclick = () => {
      const mode = dialog.querySelector('[name="trade-delete-choice"]:checked').value;
      if (mode === 'transfer' && !targets.some(entry => entry.id === target.value)) {
        const error = document.querySelector('#trade-delete-error'); error.textContent = '请选择有效的接收位置。'; error.hidden = false; return;
      }
      if (mode === 'remove' && !confirm(`再次确认：永久删除${title}中的 ${count} 条本机库存材料？此操作不能在页面内撤销。`)) return;
      onConfirm(mode, target.value); save(); dialog.close(); renderTrade(); onDone?.();
    };
    dialog.showModal();
  };
  const renderTradeCategoryDialog = () => {
    const root = document.querySelector('#trade-category-list');
    if (!tradeCategoryIds().includes(selectedTradeCategoryId)) selectedTradeCategoryId = null;
    root.innerHTML = tradeCategoryIds().map(id => {
      const name = tradeCategoryLabel(id);
      const count = tradeInventory.filter(listing => tradeListingCategory(listing) === id).length;
      return `<div role="button" tabindex="0" class="trade-category-manage-row${id === selectedTradeCategoryId ? ' selected' : ''}" data-trade-category-row="${escapeTradeHtml(id)}" aria-pressed="${id === selectedTradeCategoryId}" title="单击选择；双击、右键或按 F2 重命名"><span>${escapeTradeHtml(name)}</span><small>${id.startsWith('custom:') ? '自建' : '内置'} · ${count} 条</small></div>`;
    }).join('');
    const deleteButton = document.querySelector('#trade-category-delete-selected');
    deleteButton.disabled = !selectedTradeCategoryId || selectedTradeCategoryId === 'other';
    const rename = (button, id) => {
      if (button.querySelector('input')) return;
      selectedTradeCategoryId = id;
      const name = tradeCategoryLabel(id);
      const input = document.createElement('input');
      input.value = name; input.maxLength = 24; input.setAttribute('aria-label', '修改分类名称');
      button.querySelector('span').replaceWith(input);
      let finished = false;
      const commit = () => {
        if (finished) return;
        try {
          const next = validTradeName(input.value, tradeCategoryNameEntries(), id);
          finished = true;
          if (id.startsWith('custom:')) tradeWarehouseSettings.customCategories.find(entry => entry.id === id).name = next;
          else tradeWarehouseSettings.categoryNames[id] = next;
          save(); renderTrade(); renderTradeCategoryDialog();
          if (document.querySelector('#trade-listing-dialog').open) state.refreshTradeListingDialog?.();
        } catch (error) {
          const message = document.querySelector('#trade-category-error'); message.textContent = error.message; message.hidden = false; input.focus();
        }
      };
      input.onkeydown = event => {
        if (event.key === 'Enter') { event.preventDefault(); commit(); }
        if (event.key === 'Escape') { event.preventDefault(); finished = true; renderTradeCategoryDialog(); }
      };
      input.onblur = commit;
      input.focus(); input.select();
    };
    root.querySelectorAll('[data-trade-category-row]').forEach(button => {
      const id = button.dataset.tradeCategoryRow;
      button.onclick = () => {
        if (button.querySelector('input')) return;
        selectedTradeCategoryId = id;
        root.querySelectorAll('[data-trade-category-row]').forEach(row => {
          row.classList.toggle('selected', row === button);
          row.setAttribute('aria-pressed', String(row === button));
        });
        deleteButton.disabled = id === 'other';
      };
      button.ondblclick = () => rename(button, id);
      button.oncontextmenu = event => { event.preventDefault(); rename(button, id); };
      button.onkeydown = event => {
        if (event.target !== button) return;
        if (event.key === 'F2') { event.preventDefault(); rename(button, id); }
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); button.click(); }
      };
    });
  };
  const openTradeCategoryDialog = (selectNew = false) => {
    const dialog = document.querySelector('#trade-category-dialog');
    const input = document.querySelector('#trade-category-new-name');
    const error = document.querySelector('#trade-category-error');
    input.value = '';
    error.hidden = true;
    selectedTradeCategoryId = null;
    const form = document.querySelector('#trade-category-create-form');
    form.hidden = true;
    renderTradeCategoryDialog();
    document.querySelector('#trade-category-create').onclick = () => { form.hidden = false; input.focus(); };
    document.querySelector('#trade-category-create-cancel').onclick = () => { form.hidden = true; input.value = ''; error.hidden = true; };
    document.querySelector('#trade-category-delete-selected').onclick = () => {
      const id = selectedTradeCategoryId;
      if (!id || id === 'other') return;
      const name = tradeCategoryLabel(id);
      const count = tradeInventory.filter(listing => tradeListingCategory(listing) === id).length;
      openTradeContainerDelete({ title: `分类“${name}”`, count, targets: tradeCategoryIds().filter(other => other !== id).map(other => ({ id: other, name: tradeCategoryLabel(other) })),
        onConfirm: (mode, target) => {
          if (mode === 'remove') tradeInventory = tradeInventory.filter(listing => tradeListingCategory(listing) !== id);
          else tradeInventory.forEach(listing => { if (tradeListingCategory(listing) === id) { listing.category = target; listing.categoryOrigin = 'manual'; } });
          if (id.startsWith('custom:')) tradeWarehouseSettings.customCategories = tradeWarehouseSettings.customCategories.filter(entry => entry.id !== id);
          else tradeWarehouseSettings.deletedBuiltIns.push(id);
          selectedTradeCategoryId = null;
          if (document.querySelector('#trade-listing-dialog').open) {
            const select = document.querySelector('#trade-listing-category');
            if (select.value === id) { select.value = target || 'other'; state.tradeCategoryTouched = true; }
          }
        }, onDone: () => { renderTradeCategoryDialog(); if (document.querySelector('#trade-listing-dialog').open) state.refreshTradeListingDialog?.(); } });
    };
    form.onsubmit = event => {
      event.preventDefault();
      try {
        const name = validTradeName(input.value, tradeCategoryNameEntries());
        const id = `custom:${Date.now()}-${Math.random().toString(16).slice(2)}`;
        tradeWarehouseSettings.customCategories.push({ id, name });
        error.hidden = true;
        selectedTradeCategoryId = id;
        save(); renderTrade(); renderTradeCategoryDialog();
        if (selectNew && document.querySelector('#trade-listing-dialog').open) {
          state.tradeCategoryTouched = true;
          const listing = tradeInventory.find(entry => entry.id === state.tradeEditingId);
          const selectedId = document.querySelector('#trade-listing-item-id').value;
          const material = tradeMaterial(selectedId) || (listing && String(listing.itemId) === String(selectedId)
            ? { uid: listing.itemId, n: listing.name || String(listing.itemId), groupSize: listing.groupSize }
            : null);
          renderTradeCategorySelect(material, id, listing);
          dialog.close();
        } else { input.value = ''; form.hidden = true; }
      } catch (cause) {
        error.textContent = cause.message; error.hidden = false; input.focus();
      }
    };
    if (!dialog.open) dialog.showModal();
  };
  const hideTradeContextMenu = () => {
    const menu = document.querySelector('#trade-context-menu');
    menu.hidden = true;
    menu.innerHTML = '';
  };
  const removeTradeListing = listingId => {
    hideTradeContextMenu();
    const index = tradeInventory.findIndex(entry => entry.id === listingId);
    if (index < 0) return false;
    const listing = tradeInventory[index];
    const material = tradeMaterial(listing.itemId) || listing;
    if (!confirm(`删除“${tradeDisplayName(material)}”的本机库存材料？此操作仅移除交易市场清单，不会删除采购等账本记录。`)) return false;
    const dialog = document.querySelector('#trade-listing-dialog');
    if (dialog.open && state.tradeEditingId === listingId) dialog.close();
    tradeInventory.splice(index, 1);
    save();
    renderTrade();
    return true;
  };
  const showTradeContextMenu = (event, listing, mode) => {
    event.preventDefault();
    const menu = document.querySelector('#trade-context-menu');
    menu.innerHTML = mode === 'quantity'
      ? `<button type="button" data-trade-context-quantity="${listing.id}">修改库存数量</button>`
      : mode === 'unit-price'
        ? `<button type="button" data-trade-context-unit-price="${listing.id}">修改单价</button>`
      : `<button type="button" data-trade-context-edit="${listing.id}">编辑材料</button><button type="button" class="danger" data-trade-context-delete="${listing.id}">删除材料</button>`;
    const margin = 8, width = 142;
    menu.style.left = Math.min(event.clientX, window.innerWidth - width - margin) + 'px';
    menu.style.top = Math.min(event.clientY, window.innerHeight - 100 - margin) + 'px';
    menu.hidden = false;
    menu.querySelector('[data-trade-context-quantity]')?.addEventListener('click', () => openTradeQuantityDialog(listing));
    menu.querySelector('[data-trade-context-unit-price]')?.addEventListener('click', () => openTradeUnitPriceDialog(listing));
    menu.querySelector('[data-trade-context-edit]')?.addEventListener('click', () => openTradeListingDialog(listing));
    menu.querySelector('[data-trade-context-delete]')?.addEventListener('click', () => removeTradeListing(listing.id));
  };
  function openTradeQuantityDialog(listing) {
    hideTradeContextMenu();
    const material = tradeMaterial(listing.itemId) || listing;
    document.querySelector('#trade-quantity-id').value = listing.id;
    document.querySelector('#trade-quantity-value').value = tradeQuantity(listing);
    document.querySelector('#trade-quantity-material').textContent = `${tradeDisplayName(material)} · ${tradeGroupSize(material)} 个 / 组`;
    document.querySelector('#trade-quantity-error').hidden = true;
    document.querySelector('#trade-quantity-dialog').showModal();
  }
  function openTradeUnitPriceDialog(listing) {
    hideTradeContextMenu();
    const material = tradeMaterial(listing.itemId) || listing;
    document.querySelector('#trade-unit-price-id').value = listing.id;
    document.querySelector('#trade-unit-price-value').value = Number(listing.unitPrice) > 0 ? listing.unitPrice : '';
    document.querySelector('#trade-unit-price-material').textContent = `${tradeDisplayName(material)} · 当前合价 ${tradeTotalLabel(listing)}`;
    document.querySelector('#trade-unit-price-error').hidden = true;
    document.querySelector('#trade-unit-price-dialog').showModal();
  }
  const editTradeCell = (target, listing, field) => {
    if (target.querySelector('input')) return;
    hideTradeContextMenu();
    const isQuantity = field === 'quantity';
    const previousText = target.textContent;
    const previousValue = isQuantity ? tradeQuantity(listing) : listing.unitPrice == null ? null : Number(listing.unitPrice);
    const input = document.createElement('input');
    input.type = 'number';
    input.min = isQuantity ? '1' : '0';
    input.step = isQuantity ? '1' : 'any';
    input.value = previousValue === null ? '' : String(previousValue);
    input.className = 'trade-inline-input';
    input.setAttribute('aria-label', isQuantity ? '库存数量（个）' : '单价');
    target.textContent = '';
    target.classList.add('editing');
    target.append(input);
    let finished = false;
    const restore = () => {
      finished = true;
      target.textContent = previousText;
      target.classList.remove('editing');
    };
    const validValue = () => {
      const raw = input.value.trim();
      if (!raw) return !isQuantity;
      const value = Number(raw);
      if (!Number.isFinite(value) || value <= 0 || (isQuantity && !Number.isSafeInteger(value))) return false;
      const material = tradeMaterial(listing.itemId) || listing;
      const quantity = isQuantity ? value : tradeQuantity(listing);
      const price = isQuantity ? Number(listing.unitPrice) : value;
      return !(price > 0) || Number.isFinite(tradeBillableQuantity(quantity, material, listing.priceMode) * price);
    };
    const commit = () => {
      if (finished) return;
      if (!validValue()) {
        input.setCustomValidity(isQuantity ? '库存数量必须是大于 0 的整数。' : '单价可留空，填写时必须大于 0。');
        input.reportValidity();
        input.focus();
        return;
      }
      const value = !isQuantity && !input.value.trim() ? null : Number(input.value);
      if (value === previousValue) { restore(); return; }
      finished = true;
      listing[field] = value;
      if (isQuantity) {
        listing.groupSize = tradeGroupSize(tradeMaterial(listing.itemId) || listing);
        listing.groups = Math.floor(value / listing.groupSize);
      }
      listing.total = tradeTotal(listing);
      listing.updatedAt = new Date().toLocaleString('zh-CN');
      save();
      renderTrade();
    };
    input.addEventListener('input', () => input.setCustomValidity(''));
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); restore(); target.focus(); }
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); commit(); }
    });
    input.addEventListener('blur', () => {
      if (finished) return;
      if (validValue()) commit();
      else restore();
    });
    input.focus();
    input.select();
  };
  const revalidateTradeInventorySources = () => {
    const targets = new Map();
    tradeInventory.forEach(listing => {
      const uid = String(listing.itemId || '');
      if (!/^\d+$/.test(uid) || isTradeCrystal(tradeMaterial(uid) || listing) || state.tradeSourceAudited.has(uid)) return;
      if (!targets.has(uid)) targets.set(uid, []);
      targets.get(uid).push(listing);
    });
    if (!targets.size) return;
    let repairedLegacy = false;
    targets.forEach((listings, uid) => {
      state.tradeSourceAudited.add(uid);
      const legacy = legacyTradeVentureCategory(tradeMaterial(uid) || listings[0]);
      if (!legacy || !tradeCategoryIds().includes(legacy)) return;
      listings.forEach(listing => {
        if (listing.categoryOrigin !== 'auto' || listing.category === legacy) return;
        listing.category = legacy;
        listing.updatedAt = new Date().toLocaleString('zh-CN');
        repairedLegacy = true;
      });
    });
    if (repairedLegacy) save();
    Promise.all([...targets.entries()].map(async ([uid, listings]) => {
      const material = tradeMaterial(uid) || listings[0];
      const resolution = await fetchTradeSource(material, { refresh: false });
      if (resolution.categories.length !== 1 || !tradeCategoryIds().includes(resolution.categories[0])) return false;
      const category = resolution.categories[0];
      let changed = false;
      listings.forEach(listing => {
        if (listing.categoryOrigin === 'manual') return;
        if (listing.category === category) return;
        listing.category = category;
        listing.categoryOrigin = 'auto';
        listing.updatedAt = new Date().toLocaleString('zh-CN');
        changed = true;
      });
      return changed;
    })).then(changed => {
      if (!changed.some(Boolean)) return;
      save();
      if (state.page === 'trade' && state.tradeView === 'inventory') renderTrade();
    });
  };
  let tradeInventoryHelpListeners = null;
  const tradeInventoryHelpText = '独立的待售材料清单，不影响采购、制作或潜水艇库存。普通材料 999 个 / 组，水晶 9999 个 / 组；输入实际数量后自动显示组数及余数。按组计价时完整组沿用 1000／10000 个的计价口径，余数按实际个数计价；也可选择全部按个计价。库存价格可不填，默认在列表中隐藏。点击材料名称可编辑详情与备注；双击库存数量可直接修改。';
  function bindHeadingHelp(help, button, tip, signal, positionTip) {
    let hovered = false, keyboardFocused = false, pinned = false, dismissed = false;
    const update = () => {
      tip.hidden = dismissed || !(hovered || keyboardFocused || pinned);
      button.setAttribute('aria-expanded', String(!tip.hidden));
      if (!tip.hidden) positionTip?.();
    };
    const close = () => {
      hovered = false; keyboardFocused = false; pinned = false; dismissed = true;
      update(); button.blur();
    };
    help.addEventListener('mouseenter', () => { hovered = true; dismissed = false; update(); }, { signal });
    help.addEventListener('mouseleave', () => { hovered = false; update(); }, { signal });
    button.addEventListener('focus', () => { keyboardFocused = button.matches(':focus-visible'); dismissed = false; update(); }, { signal });
    button.addEventListener('blur', () => { keyboardFocused = false; update(); }, { signal });
    button.addEventListener('click', () => { pinned = !pinned; dismissed = false; update(); }, { signal });
    document.addEventListener('pointerdown', event => { if (!help.contains(event.target)) close(); }, { signal });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && !tip.hidden) close(); }, { signal });
  }
  const bindTradeInventoryHelp = root => {
    const help = root.querySelector('#trade-inventory-help');
    const button = root.querySelector('#trade-inventory-help-button');
    const tip = root.querySelector('#trade-inventory-help-tip');
    if (!help || !button || !tip) return;
    tradeInventoryHelpListeners = new AbortController();
    bindHeadingHelp(help, button, tip, tradeInventoryHelpListeners.signal);
  };
  const tradeWarehouseError = message => {
    const error = document.querySelector('#trade-warehouse-error');
    error.textContent = message;
    error.hidden = !message;
  };
  const renderTradeWarehouseDialog = () => {
    tradeWarehouseError('');
    const root = document.querySelector('#trade-warehouse-manage-list');
    root.innerHTML = tradeWarehouseSettings.warehouses.map(warehouse => {
      const count = tradeInventory.filter(listing => tradeWarehouseId(listing) === warehouse.id).length;
      return `<div class="trade-warehouse-manage-row"><input data-trade-warehouse-name="${escapeTradeHtml(warehouse.id)}" aria-label="${escapeTradeHtml(warehouse.name)}的新名称" maxlength="24" value="${escapeTradeHtml(warehouse.name)}"><small>${count} 条材料</small><button type="button" class="btn secondary" data-trade-warehouse-rename="${escapeTradeHtml(warehouse.id)}">保存名称</button><button type="button" class="btn secondary danger-button" data-trade-warehouse-delete="${escapeTradeHtml(warehouse.id)}" ${tradeWarehouseSettings.warehouses.length <= 1 ? 'disabled title="至少保留一个角色"' : ''}>删除</button></div>`;
    }).join('');
    root.querySelectorAll('[data-trade-warehouse-rename]').forEach(button => button.onclick = () => {
      const warehouse = tradeWarehouseSettings.warehouses.find(entry => entry.id === button.dataset.tradeWarehouseRename);
      const input = root.querySelector(`[data-trade-warehouse-name="${button.dataset.tradeWarehouseRename}"]`);
      if (!warehouse || !input) return;
      try {
        warehouse.name = validTradeName(input.value, tradeWarehouseSettings.warehouses, warehouse.id);
        save(); renderTrade(); renderTradeWarehouseDialog();
      } catch (error) { tradeWarehouseError(error.message); input.focus(); }
    });
    root.querySelectorAll('[data-trade-warehouse-delete]').forEach(button => button.onclick = () => {
      if (tradeWarehouseSettings.warehouses.length <= 1) return;
      const source = tradeWarehouseSettings.warehouses.find(entry => entry.id === button.dataset.tradeWarehouseDelete);
      if (!source) return;
      const count = tradeInventory.filter(listing => tradeWarehouseId(listing) === source.id).length;
      const destinations = tradeWarehouseSettings.warehouses.filter(entry => entry.id !== source.id);
      openTradeContainerDelete({ title: `角色“${source.name}”`, count,
        targets: destinations.map(entry => ({ id: entry.id, name: entry.name })),
        onConfirm: (mode, targetId) => {
          if (mode === 'transfer') {
            const destinationRetainers = tradeWarehouseSettings.retainers[targetId] || [];
            const retainerMap = new Map();
            (tradeWarehouseSettings.retainers[source.id] || []).forEach(retainer => {
              let name = retainer.name;
              if (destinationRetainers.some(entry => entry.name === name)) {
                const base = `${name}（${source.name}）`;
                name = base.slice(0, 24);
                let suffix = 2;
                while (destinationRetainers.some(entry => entry.name === name)) name = `${base.slice(0, 20)}${suffix++}`;
              }
              let id = retainer.id;
              if (destinationRetainers.some(entry => entry.id === id)) id = `retainer:${Date.now()}-${Math.random().toString(16).slice(2)}`;
              destinationRetainers.push({ id, name });
              retainerMap.set(retainer.id, id);
            });
            tradeWarehouseSettings.retainers[targetId] = destinationRetainers;
            tradeInventory.forEach(listing => {
              if (tradeWarehouseId(listing) !== source.id) return;
              const oldLocationId = tradeLocationId(listing);
              listing.warehouseId = targetId;
              listing.locationId = retainerMap.get(oldLocationId) || oldLocationId;
            });
          } else tradeInventory = tradeInventory.filter(listing => tradeWarehouseId(listing) !== source.id);
          tradeWarehouseSettings.warehouses = tradeWarehouseSettings.warehouses.filter(entry => entry.id !== source.id);
          delete tradeWarehouseSettings.retainers[source.id];
          if (tradeWarehouseSettings.activeWarehouseId === source.id) {
            tradeWarehouseSettings.activeWarehouseId = mode === 'transfer' ? targetId : destinations[0].id;
            tradeWarehouseSettings.activeLocationId = 'all';
          }
        }, onDone: renderTradeWarehouseDialog });
    });
  };
  const openTradeWarehouseDialog = () => {
    const dialog = document.querySelector('#trade-warehouse-dialog');
    renderTradeWarehouseDialog();
    document.querySelector('#trade-warehouse-create').onclick = () => {
      let number = tradeWarehouseSettings.nextWarehouseNumber;
      while (tradeWarehouseSettings.warehouses.some(warehouse => warehouse.id === `warehouse-${number}` || warehouse.name === `角色${tradeWarehouseNumberLabel(number)}`)) number += 1;
      const name = `角色${tradeWarehouseNumberLabel(number)}`;
      tradeWarehouseSettings.nextWarehouseNumber = number + 1;
      const warehouse = { id: `warehouse-${number}`, name };
      tradeWarehouseSettings.warehouses.push(warehouse);
      tradeWarehouseSettings.retainers[warehouse.id] = [];
      tradeWarehouseSettings.activeWarehouseId = warehouse.id;
      tradeWarehouseSettings.activeLocationId = 'all';
      state.tradeGlobalSearch = '';
      save(); renderTrade(); renderTradeWarehouseDialog();
    };
    if (!dialog.open) dialog.showModal();
  };
  const renderTradeLocationDialog = () => {
    const warehouseId = tradeWarehouseSettings.activeWarehouseId;
    const root = document.querySelector('#trade-location-manage-list');
    const locations = tradeLocations(warehouseId);
    root.innerHTML = locations.map(location => {
      const count = tradeInventory.filter(listing => tradeWarehouseId(listing) === warehouseId && tradeLocationId(listing) === location.id).length;
      const fixed = tradeFixedLocations.some(entry => entry.id === location.id);
      return `<div class="trade-warehouse-manage-row">${fixed ? `<strong class="trade-fixed-location">${escapeTradeHtml(location.name)}</strong>` : `<input data-trade-location-name="${escapeTradeHtml(location.id)}" aria-label="${escapeTradeHtml(location.name)}的新名称" maxlength="24" value="${escapeTradeHtml(location.name)}">`}<small>${count} 条材料</small>${fixed ? '<span class="meta">固定位置</span>' : `<button type="button" class="btn secondary" data-trade-location-rename="${escapeTradeHtml(location.id)}">保存名称</button><button type="button" class="btn secondary danger-button" data-trade-location-delete="${escapeTradeHtml(location.id)}">删除</button>`}</div>`;
    }).join('');
    const error = document.querySelector('#trade-location-error'); error.hidden = true;
    root.querySelectorAll('[data-trade-location-rename]').forEach(button => button.onclick = () => {
      const retainer = tradeWarehouseSettings.retainers[warehouseId]?.find(entry => entry.id === button.dataset.tradeLocationRename);
      const input = root.querySelector(`[data-trade-location-name="${button.dataset.tradeLocationRename}"]`);
      if (!retainer || !input) return;
      try {
        retainer.name = validTradeName(input.value, tradeLocations(warehouseId), retainer.id);
        save(); renderTrade(); renderTradeLocationDialog();
      } catch (caught) { error.textContent = caught.message; error.hidden = false; input.focus(); }
    });
    root.querySelectorAll('[data-trade-location-delete]').forEach(button => button.onclick = () => {
      const retainer = tradeWarehouseSettings.retainers[warehouseId]?.find(entry => entry.id === button.dataset.tradeLocationDelete);
      if (!retainer) return;
      const count = tradeInventory.filter(listing => tradeWarehouseId(listing) === warehouseId && tradeLocationId(listing) === retainer.id).length;
      openTradeContainerDelete({ title: `雇员“${retainer.name}”`, count,
        targets: tradeLocations(warehouseId).filter(entry => entry.id !== retainer.id),
        onConfirm: (mode, targetId) => {
          if (mode === 'transfer') tradeInventory.forEach(listing => { if (tradeWarehouseId(listing) === warehouseId && tradeLocationId(listing) === retainer.id) listing.locationId = targetId; });
          else tradeInventory = tradeInventory.filter(listing => !(tradeWarehouseId(listing) === warehouseId && tradeLocationId(listing) === retainer.id));
          tradeWarehouseSettings.retainers[warehouseId] = tradeWarehouseSettings.retainers[warehouseId].filter(entry => entry.id !== retainer.id);
          if (tradeWarehouseSettings.activeLocationId === retainer.id) tradeWarehouseSettings.activeLocationId = 'all';
        }, onDone: renderTradeLocationDialog });
    });
  };
  const openTradeLocationDialog = () => {
    if (tradeWarehouseSettings.activeWarehouseId === 'overview') return;
    const dialog = document.querySelector('#trade-location-dialog');
    renderTradeLocationDialog();
    document.querySelector('#trade-location-create').onclick = () => {
      const warehouseId = tradeWarehouseSettings.activeWarehouseId;
      const retainers = tradeWarehouseSettings.retainers[warehouseId] || (tradeWarehouseSettings.retainers[warehouseId] = []);
      let number = 1;
      while (retainers.some(entry => entry.name === `雇员${tradeWarehouseNumberLabel(number)}`)) number += 1;
      retainers.push({ id: `retainer:${Date.now()}-${Math.random().toString(16).slice(2)}`, name: `雇员${tradeWarehouseNumberLabel(number)}` });
      save(); renderTrade(); renderTradeLocationDialog();
    };
    if (!dialog.open) dialog.showModal();
  };
  const tradeSearchMatches = (listing, query) => {
    const term = String(query || '').trim().toLocaleLowerCase('zh-CN');
    if (!term) return true;
    const material = tradeMaterial(listing.itemId);
    return `${material?.n || listing.name || ''} ${listing.note || ''}`.toLocaleLowerCase('zh-CN').includes(term);
  };
  function renderTrade() {
    tradeInventoryHelpListeners?.abort();
    tradeInventoryHelpListeners = null;
    if (activeTradePopover) hideTradeMarketPopover();
    const root = document.querySelector('#trade');
    const showPrices = !state.tradeHidePrices;
    const overview = tradeWarehouseSettings.activeWarehouseId === 'overview';
    const locationId = overview ? 'all' : tradeWarehouseSettings.activeLocationId;
    const showLocation = overview || locationId === 'all';
    const query = overview ? (state.tradeGlobalSearch || state.tradeWarehouseSearch) : state.tradeWarehouseSearch;
    const currentListings = tradeInventory.filter(listing => (overview || (tradeWarehouseId(listing) === tradeWarehouseSettings.activeWarehouseId && (locationId === 'all' || tradeLocationId(listing) === locationId))) && tradeSearchMatches(listing, query));
    const warehouseOrder = new Map(tradeWarehouseSettings.warehouses.map((warehouse, index) => [warehouse.id, index]));
    const categories = tradeCategoryIds().filter(category => currentListings.some(listing => tradeListingCategory(listing) === category));
    const categorySections = categories.map(category => {
      const rows = currentListings.filter(listing => tradeListingCategory(listing) === category).sort((left, right) => Number(left.itemId) - Number(right.itemId) || (warehouseOrder.get(tradeWarehouseId(left)) || 0) - (warehouseOrder.get(tradeWarehouseId(right)) || 0) || String(left.id).localeCompare(String(right.id)));
      return `<section class="trade-category-section"><h2>${escapeTradeHtml(tradeCategoryLabel(category))}</h2><div class="table-wrap"><table class="ledger trade-ledger${showPrices ? ' trade-ledger-with-prices' : ' trade-ledger-no-prices'}${showLocation ? ' trade-ledger-overview' : ''}"><colgroup><col class="trade-col-material"><col class="trade-col-quantity">${showLocation ? '<col class="trade-col-warehouse">' : ''}<col class="trade-col-market">${showPrices ? '<col class="trade-col-unit"><col class="trade-col-total">' : ''}</colgroup><thead><tr><th>材料</th><th>库存数量</th>${showLocation ? `<th>${overview ? '角色 · 位置' : '存放位置'}</th>` : ''}<th>市场参考价</th>${showPrices ? '<th>单价</th><th>合价</th>' : ''}</tr></thead><tbody>${rows.map(listing => {
        const material = tradeMaterial(listing.itemId) || { uid: listing.itemId, n: listing.name || listing.itemId, groupSize: listing.groupSize };
        const warehouse = tradeWarehouseSettings.warehouses.find(entry => entry.id === tradeWarehouseId(listing));
        return `<tr><td class="label"><button type="button" class="trade-context-target trade-name-edit" data-trade-name-context="${escapeTradeHtml(listing.id)}" title="点击编辑材料与备注；右键编辑或删除">${itemLabelMarkup(material.uid, material.n)}</button></td><td><span class="trade-context-target trade-cell-edit trade-quantity-text" tabindex="0" title="双击直接修改实际数量；右键打开编辑窗口" data-trade-quantity-context="${escapeTradeHtml(listing.id)}">${tradeQuantityLabel(listing)}</span></td>${showLocation ? `<td class="trade-location-cell">${escapeTradeHtml(overview ? `${warehouse?.name || ''} · ${tradeLocationLabel(tradeWarehouseId(listing), tradeLocationId(listing))}` : tradeLocationLabel(tradeWarehouseId(listing), tradeLocationId(listing)))}</td>` : ''}<td>${tradeMarketReference(material)}</td>${showPrices ? `<td><span class="trade-context-target trade-cell-edit" tabindex="0" title="双击修改单价；留空可清除" data-trade-unit-price-context="${escapeTradeHtml(listing.id)}">${Number(listing.unitPrice) > 0 ? money(listing.unitPrice) : '未设置'}</span></td><td class="price">${tradeTotalLabel(listing)}</td>` : ''}</tr>`;
      }).join('')}</tbody></table></div></section>`;
    }).join('');
    const warehouseTabs = `<button type="button" role="tab" class="trade-warehouse-tab${overview ? ' active' : ''}" aria-selected="${overview}" data-trade-warehouse="overview">总览</button>` + tradeWarehouseSettings.warehouses.map(warehouse => `<button type="button" role="tab" class="trade-warehouse-tab${warehouse.id === tradeWarehouseSettings.activeWarehouseId ? ' active' : ''}" aria-selected="${warehouse.id === tradeWarehouseSettings.activeWarehouseId}" data-trade-warehouse="${escapeTradeHtml(warehouse.id)}">${escapeTradeHtml(warehouse.name)}</button>`).join('');
    const locationTabs = overview ? '' : `<div class="trade-location-nav"><div class="trade-location-tabs" role="tablist" aria-label="存放位置"><button type="button" class="trade-location-tab${locationId === 'all' ? ' active' : ''}" data-trade-location="all" aria-selected="${locationId === 'all'}">全部位置</button>${tradeLocations(tradeWarehouseSettings.activeWarehouseId).map(location => `<button type="button" class="trade-location-tab${locationId === location.id ? ' active' : ''}" data-trade-location="${escapeTradeHtml(location.id)}" aria-selected="${locationId === location.id}">${escapeTradeHtml(location.name)}</button>`).join('')}</div><button id="trade-manage-locations" type="button" class="btn secondary">管理存放位置</button></div>`;
    const emptyMessage = query.trim() ? '没有匹配的材料或备注。' : overview ? '所有角色均尚未添加材料。' : '当前角色或位置尚未添加材料。';
    const inventoryContent = `<div class="header"><div><div class="meta">交易市场 · 本机数据</div><div class="trade-inventory-heading"><h1>我的库存材料</h1><span id="trade-inventory-help" class="trade-inventory-help"><button id="trade-inventory-help-button" type="button" aria-label="查看库存材料说明" aria-controls="trade-inventory-help-tip" aria-describedby="trade-inventory-help-tip" aria-expanded="false">!</button><span id="trade-inventory-help-tip" class="trade-inventory-help-tip" role="tooltip" hidden>${escapeTradeHtml(tradeInventoryHelpText)}</span></span></div></div><div class="trade-actions"><button id="trade-toggle-prices" type="button" class="btn secondary" aria-pressed="${showPrices}">${showPrices ? '隐藏价格' : '显示价格'}</button><span class="market-refresh-controls"><button id="trade-refresh-market" class="btn secondary" ${state.marketRefreshing ? 'disabled' : ''}>${marketRefreshButtonLabel('刷新市场参考')}</button>${marketRefreshWarning()}</span><button id="trade-manage-categories" type="button" class="btn secondary">管理分类</button><input id="trade-global-search" class="trade-filter-input" type="search" aria-label="搜索所有角色的材料或备注" placeholder="搜索所有角色的材料或备注" value="${escapeTradeHtml(state.tradeGlobalSearch)}"><button id="trade-add-listing" class="btn">+ 添加材料</button></div></div>${state.marketMessage ? `<div class="status">${escapeTradeHtml(state.marketMessage)}</div>` : ''}<div class="trade-warehouse-nav"><div class="trade-warehouse-tabs" role="tablist" aria-label="库存角色">${warehouseTabs}</div><input id="trade-warehouse-search" class="trade-filter-input" type="search" aria-label="${overview ? '搜索总览中的材料或备注' : '搜索当前角色或位置的材料或备注'}" placeholder="${overview ? '搜索总览材料或备注' : '搜索当前角色或位置'}" value="${escapeTradeHtml(state.tradeWarehouseSearch)}"><button id="trade-manage-warehouses" type="button" class="btn secondary trade-warehouse-manage">管理角色</button></div>${locationTabs}${categorySections ? `<div class="trade-category-sections">${categorySections}</div>` : `<div class="empty trade-empty">${emptyMessage}</div>`}`;
    const recruitmentContent = `<div class="trade-unavailable"><div class="meta">交易市场 · 招募市场</div><h1>招募市场准备中</h1><p>当前版本仅保存你的本机待售材料，不会上传任何库存、采购、成本或销售数据。</p><p>开放前将接入账号、公开上架、服务器筛选、分页浏览、下架与举报机制；届时仅同步你主动公开的材料报价。</p></div>`;
    root.innerHTML = state.tradeView === 'inventory' ? inventoryContent : recruitmentContent;
    bindTradeInventoryHelp(root);
    root.querySelector('#trade-toggle-prices')?.addEventListener('click', () => { state.tradeHidePrices = !state.tradeHidePrices; renderTrade(); });
    root.querySelector('#trade-add-listing')?.addEventListener('click', () => openTradeListingDialog());
    root.querySelector('#trade-manage-categories')?.addEventListener('click', () => openTradeCategoryDialog());
    root.querySelector('#trade-refresh-market')?.addEventListener('click', () => refreshMarket(true, currentListings.map(listing => tradeMaterial(listing.itemId)).filter(Boolean)));
    root.querySelector('#trade-manage-warehouses')?.addEventListener('click', openTradeWarehouseDialog);
    root.querySelector('#trade-manage-locations')?.addEventListener('click', openTradeLocationDialog);
    const bindTradeSearch = (selector, stateKey, global) => {
      const input = root.querySelector(selector);
      if (!input) return;
      let composing = false;
      let awaitingCompositionCommit = false;
      const applySearch = () => {
        const cursor = input.selectionStart;
        state[stateKey] = input.value;
        if (global) {
          state.tradeWarehouseSearch = '';
          if (input.value.trim()) tradeWarehouseSettings.activeWarehouseId = 'overview';
        } else state.tradeGlobalSearch = '';
        renderTrade();
        const next = document.querySelector(selector);
        next?.focus();
        if (cursor !== null) next?.setSelectionRange?.(cursor, cursor);
      };
      input.addEventListener('compositionstart', () => { composing = true; awaitingCompositionCommit = false; });
      input.addEventListener('compositionend', () => {
        composing = false;
        awaitingCompositionCommit = true;
        setTimeout(() => {
          if (!awaitingCompositionCommit || document.querySelector(selector) !== input) return;
          awaitingCompositionCommit = false;
          applySearch();
        }, 0);
      });
      input.addEventListener('input', event => { if (!composing && !event.isComposing && !awaitingCompositionCommit) applySearch(); });
    };
    bindTradeSearch('#trade-global-search', 'tradeGlobalSearch', true);
    bindTradeSearch('#trade-warehouse-search', 'tradeWarehouseSearch', false);
    root.querySelectorAll('[data-trade-warehouse]').forEach(button => {
      button.addEventListener('click', () => {
        const id = button.dataset.tradeWarehouse;
        if (id === tradeWarehouseSettings.activeWarehouseId) return;
        if (id !== 'overview' && !tradeWarehouseSettings.warehouses.some(entry => entry.id === id)) return;
        tradeWarehouseSettings.activeWarehouseId = id;
        tradeWarehouseSettings.activeLocationId = 'all';
        if (id !== 'overview') state.tradeGlobalSearch = '';
        save(); renderTrade();
      });
    });
    root.querySelectorAll('[data-trade-location]').forEach(button => button.addEventListener('click', () => {
      const id = button.dataset.tradeLocation;
      if (id !== 'all' && !tradeLocations(tradeWarehouseSettings.activeWarehouseId).some(entry => entry.id === id)) return;
      tradeWarehouseSettings.activeLocationId = id;
      save(); renderTrade();
    }));
    root.querySelectorAll('[data-trade-name-context]').forEach(target => {
      const listing = tradeInventory.find(entry => entry.id === target.dataset.tradeNameContext);
      target.onclick = () => { if (listing) openTradeListingDialog(listing); };
      target.oncontextmenu = event => listing && showTradeContextMenu(event, listing, 'name');
    });
    root.querySelectorAll('[data-trade-quantity-context]').forEach(target => {
      const listing = tradeInventory.find(entry => entry.id === target.dataset.tradeQuantityContext);
      target.ondblclick = () => { if (listing) editTradeCell(target, listing, 'quantity'); };
      target.onkeydown = event => { if (event.target === target && (event.key === 'Enter' || event.key === 'F2')) { event.preventDefault(); if (listing) editTradeCell(target, listing, 'quantity'); } };
      target.oncontextmenu = event => event.target === target && listing && showTradeContextMenu(event, listing, 'quantity');
    });
    root.querySelectorAll('[data-trade-unit-price-context]').forEach(target => {
      const listing = tradeInventory.find(entry => entry.id === target.dataset.tradeUnitPriceContext);
      target.ondblclick = () => { if (listing) editTradeCell(target, listing, 'unitPrice'); };
      target.onkeydown = event => { if (event.target === target && (event.key === 'Enter' || event.key === 'F2')) { event.preventDefault(); if (listing) editTradeCell(target, listing, 'unitPrice'); } };
      target.oncontextmenu = event => event.target === target && listing && showTradeContextMenu(event, listing, 'unit-price');
    });
    root.querySelectorAll('[data-trade-market-reference]').forEach(button => {
      const material = tradeMaterial(button.dataset.tradeMarketReference);
      button.addEventListener('mouseenter', () => showTradeMarketPopover(button, material));
      button.addEventListener('mouseleave', () => hideTradeMarketPopover(true));
      button.addEventListener('focus', () => showTradeMarketPopover(button, material));
      button.addEventListener('blur', () => hideTradeMarketPopover());
    });
    if (state.tradeView === 'inventory') revalidateTradeInventorySources();
  }
  // 默认方案一沿用 20–100 级攻略；自定义方案可从完整生产理符库选择 1–100 级任务。
  const leveGuideStartLevel = 1;
  const levePlanRoutes = () => {
    const planEntries = new Map((activeLevePlan()?.entries || []).map(entry => [String(entry.leveId), entry]));
    return allLeveRoutes.flatMap(route => {
      const entry = planEntries.get(leveCatalogKey(route));
      const submissions = Math.max(1, Number(route.submissionsPerAllowance || 1));
      const unitQuantity = Math.max(1, Number(route.itemsPerAllowance || 1)) * submissions;
      return entry ? [{ ...route, routeAllowances: entry.allowances, routeQuantity: Number(entry.quantity || 0) || entry.allowances * unitQuantity }] : [];
    });
  };
  const leveRouteRows = () => levePlanRoutes().filter(row => row.job === state.leveJob
    && Number(row.level) >= Number(state.leveStart)
    && Number(row.level) < Number(state.leveTarget));
  const leveRecommendationMarketMaterials = () => leveRecipeMarketMaterials(leveRouteRows());
  const leveExperiencePlan = (routes, start, target, hqMultiplier, serverDouble) => {
    const levelExperience = levequests.levelExperience || [];
    const requiredExperience = levelExperience.slice(start, target).reduce((sum, value) => sum + Number(value || 0), 0);
    let currentLevel = start, currentLevelExperience = 0, plannedExperience = 0, theoreticalExperience = 0, level90LostExperience = 0, targetOverflowExperience = 0;
    const gainUntilLevel = (experience, stopLevel) => {
      let remaining = Math.max(0, Number(experience || 0)), received = 0;
      while (remaining > 0 && currentLevel < stopLevel) {
        const levelRequirement = Math.max(0, Number(levelExperience[currentLevel] || 0));
        const needed = Math.max(0, levelRequirement - currentLevelExperience);
        if (!(needed > 0)) { currentLevel += 1; currentLevelExperience = 0; continue; }
        const used = Math.min(remaining, needed);
        currentLevelExperience += used;
        remaining -= used;
        received += used;
        if (currentLevelExperience >= levelRequirement) { currentLevel += 1; currentLevelExperience = 0; }
      }
      return { received, overflow: remaining };
    };
    const rows = routes.map(row => {
      const allowances = Math.max(0, Number(row.routeAllowances || 0));
      const submissions = Math.max(1, Number(row.submissionsPerAllowance || 1));
      const experiencePerSubmission = Math.max(0, Number(row.experiencePerSubmission || 0));
      const baseExperiencePerAllowance = experiencePerSubmission * submissions * hqMultiplier;
      let routeTheoreticalExperience = 0, routeExperience = 0, routeLevel90LostExperience = 0, routeTargetOverflowExperience = 0;
      let serverDoubleAllowances = 0;
      let reachesLevel90 = false, reachesLevel90Allowance = null, reachesLevel100 = false, reachesLevel100Allowance = null;
      // 额度、交付物与成本始终固定；只有低于 90 级的理符经验会在升到 90 时停止。
      if (Number(row.level) < 90) {
        for (let allowance = 1; allowance <= allowances; allowance += 1) {
          const serverMultiplier = serverDouble && currentLevel < 90 ? 2 : 1;
          const experiencePerAllowance = baseExperiencePerAllowance * serverMultiplier;
          routeTheoreticalExperience += experiencePerAllowance;
          if (serverMultiplier > 1) serverDoubleAllowances += 1;
          if (currentLevel >= 90) { routeLevel90LostExperience += experiencePerAllowance; continue; }
          const beforeLevel = currentLevel;
          const gain = gainUntilLevel(experiencePerAllowance, 90);
          routeExperience += gain.received;
          routeLevel90LostExperience += gain.overflow;
          if (beforeLevel < 90 && currentLevel >= 90) {
            reachesLevel90 = true;
            reachesLevel90Allowance = allowance;
          }
        }
      } else if (target === 100) {
        for (let allowance = 1; allowance <= allowances; allowance += 1) {
          // 服务器双倍经验在角色达到 90 级后立即失效；90 级及以上理符仍按 HQ 倍率获得经验。
          const serverMultiplier = serverDouble && currentLevel < 90 ? 2 : 1;
          const experiencePerAllowance = baseExperiencePerAllowance * serverMultiplier;
          routeTheoreticalExperience += experiencePerAllowance;
          if (serverMultiplier > 1) serverDoubleAllowances += 1;
          if (currentLevel >= 100) { routeTargetOverflowExperience += experiencePerAllowance; continue; }
          const beforeLevel = currentLevel;
          const gain = gainUntilLevel(experiencePerAllowance, 100);
          routeExperience += gain.received;
          routeTargetOverflowExperience += gain.overflow;
          if (beforeLevel < 100 && currentLevel >= 100) {
            reachesLevel100 = true;
            reachesLevel100Allowance = allowance;
          }
        }
      } else {
        for (let allowance = 1; allowance <= allowances; allowance += 1) {
          const serverMultiplier = serverDouble && currentLevel < 90 ? 2 : 1;
          const experiencePerAllowance = baseExperiencePerAllowance * serverMultiplier;
          routeTheoreticalExperience += experiencePerAllowance;
          if (serverMultiplier > 1) serverDoubleAllowances += 1;
          routeExperience += experiencePerAllowance;
        }
      }
      theoreticalExperience += routeTheoreticalExperience;
      plannedExperience += routeExperience;
      level90LostExperience += routeLevel90LostExperience;
      targetOverflowExperience += routeTargetOverflowExperience;
      return {
        ...row,
        submissions,
        experiencePerSubmission,
        experiencePerAllowance: baseExperiencePerAllowance,
        serverDoubleAllowances,
        serverBaseAllowances: allowances - serverDoubleAllowances,
        plannedAllowances: allowances,
        plannedQuantity: Number(row.routeQuantity || 0) || allowances * submissions * Math.max(1, Number(row.itemsPerAllowance || 1)),
        plannedExperience: routeExperience,
        theoreticalExperience: routeTheoreticalExperience,
        level90LostExperience: routeLevel90LostExperience,
        targetOverflowExperience: routeTargetOverflowExperience,
        reachesLevel90,
        reachesLevel90Allowance,
        reachesLevel100,
        reachesLevel100Allowance
      };
    });
    return {
      rows,
      requiredExperience,
      plannedExperience,
      theoreticalExperience,
      level90LostExperience,
      targetOverflowExperience,
      lostExperience: level90LostExperience + targetOverflowExperience,
      overflowExperience: targetOverflowExperience,
      shortfallExperience: Math.max(0, requiredExperience - plannedExperience),
      endingLevel: start
    };
  };
  const levePlanById = id => levePlans.find(plan => plan.id === id) || activeLevePlan();
  const leveSaleLines = spec => {
    const plan = levePlanById(spec.planId), start = Number(spec.start), target = Number(spec.target);
    const matched = route => route.job === spec.job && Number(route.level) >= start && Number(route.level) < target;
    const unitQuantity = route => Math.max(1, Number(route.itemsPerAllowance || 1)) * Math.max(1, Number(route.submissionsPerAllowance || 1));
    if (plan.system) {
      const variant = spec.double ? 'double' : 'normal';
      return allLeveRoutes.filter(route => matched(route) && Number(route.systemPlan?.[variant] || 0) > 0).map(route => ({
        leveId: Number(route.leveId), allowances: Number(route.systemPlan[variant]), quantity: Number(route.systemQuantity?.[variant] || 0) || Number(route.systemPlan[variant]) * unitQuantity(route), route
      }));
    }
    const entries = new Map((plan.entries || []).map(entry => [String(entry.leveId), entry]));
    return allLeveRoutes.filter(route => matched(route) && entries.has(leveCatalogKey(route))).map(route => {
      const entry = entries.get(leveCatalogKey(route)), allowances = Math.max(1, Number(entry.allowances || 1));
      return { leveId: Number(route.leveId), allowances, quantity: Number(entry.quantity || 0) || allowances * unitQuantity(route), route };
    });
  };
  const leveSaleDraft = spec => ({
    spec: { ...spec },
    lines: leveSaleLines(spec).map(line => {
      const material = leveKnownMaterial(line.route), cost = leveRecipeCost(line.route);
      return { leveId: line.leveId, level: line.route.level, quest: line.route.quest, item: line.route.item, itemId: line.route.itemId, itemIcon: line.route.itemIcon,
        allowances: line.allowances, quantity: line.quantity, hq: line.route.job !== '捕鱼人', unitCost: Number(cost.unit || 0), costReason: cost.reason || '' };
    })
  });
  const leveSaleTotals = draft => (draft?.lines || []).reduce((total, line) => {
    const quantity = Math.max(0, Number(line.quantity || 0)), unitCost = Number(line.unitCost || 0);
    total.quantity += quantity;
    if (!(unitCost > 0) && quantity > 0) total.pending += 1;
    total.cost += quantity * unitCost;
    return total;
  }, { quantity: 0, cost: 0, pending: 0 });
  const leveSaleLabel = sale => `${sale.job} · ${sale.start}–${sale.target} 级`;
  const levePricePresetKey = (job, start, target, double) => [job, Number(start), Number(target), double ? 'double' : 'normal'].join('|');
  const levePriceRanges = job => {
    const firstLevel = job === '捕鱼人' ? 15 : 20;
    const segments = [[firstLevel, 30], [30, 40], [40, 50], [50, 60], [60, 70], [70, 80], [80, 90], [90, 100]];
    return [...segments, [firstLevel, 90], [firstLevel, 100]];
  };
  const levePresetPrice = (job, start, target, double) => {
    const price = Number(levePricePresets[levePricePresetKey(job, start, target, double)] || 0);
    return price > 0 ? price : null;
  };
  const leveSuggestedPrice = ({ job, start, target, double }) => {
    const exact = levePresetPrice(job, start, target, double);
    if (exact != null) return { price: exact, source: '精确套餐预设' };
    let cursor = Number(start), total = 0;
    while (cursor < Number(target)) {
      const segment = levePriceRanges(job).find(([from, to]) => from === cursor && to <= Number(target) && to - from <= 15);
      if (!segment) return null;
      const price = levePresetPrice(job, segment[0], segment[1], double);
      if (price == null) return null;
      total += price; cursor = segment[1];
    }
    return total > 0 ? { price: total, source: '分段预设合计' } : null;
  };
  const saveLevePresetPrice = (job, start, target, double, value) => {
    const key = levePricePresetKey(job, start, target, double), price = Math.round(Number(value || 0));
    if (price > 0) levePricePresets[key] = price;
    else delete levePricePresets[key];
    save();
  };
  const saveLevePresetPrices = updates => {
    updates.forEach(({ job, start, target, double, value }) => {
      const key = levePricePresetKey(job, start, target, double), price = Math.round(Number(value || 0));
      if (price > 0) levePricePresets[key] = price;
      else delete levePricePresets[key];
    });
    if (updates.length) save();
  };
  const leveRangeSupportedByJob = (job, start, target) => Number(start) >= (job === '捕鱼人' ? 15 : 20) && Number(target) <= 100 && Number(target) > Number(start);
  function renderLevePricePresets() {
    const root = document.querySelector('#leve');
    const standardKeys = new Set();
    const cards = allLeveJobs.map(job => {
      const rows = levePriceRanges(job).map(([start, target]) => {
        const normalKey = levePricePresetKey(job, start, target, false), doubleKey = levePricePresetKey(job, start, target, true);
        standardKeys.add(normalKey); standardKeys.add(doubleKey);
        return `<tr><td>${start}–${target}</td><td><input type="number" min="0" step="1" placeholder="未设置" value="${levePresetPrice(job, start, target, false) || ''}" data-leve-preset-price="${normalKey}" data-job="${job}" data-start="${start}" data-target="${target}" data-double="0"></td><td><input type="number" min="0" step="1" placeholder="未设置" value="${levePresetPrice(job, start, target, true) || ''}" data-leve-preset-price="${doubleKey}" data-job="${job}" data-start="${start}" data-target="${target}" data-double="1"></td></tr>`;
      }).join('');
      return `<section class="leve-price-card"><h2>${job}</h2><table class="leve-price-table"><thead><tr><th>等级区间</th><th>无优待</th><th>优待</th></tr></thead><tbody>${rows}</tbody></table></section>`;
    }).join('');
    const customGroups = new Map();
    Object.entries(levePricePresets).forEach(([key, value]) => {
      const [job, start, target, variant] = key.split('|');
      if (standardKeys.has(key) || !(Number(value) > 0)) return;
      const groupKey = [job, start, target].join('|');
      const group = customGroups.get(groupKey) || { job, start: Number(start), target: Number(target), normal: null, double: null };
      group[variant] = Number(value); customGroups.set(groupKey, group);
    });
    const customRows = [...customGroups.values()].sort((left, right) => left.job.localeCompare(right.job, 'zh-CN') || left.start - right.start || left.target - right.target)
      .map(row => `<tr><td>${row.job}</td><td>${row.start}–${row.target}</td><td>${row.normal ? money(row.normal) : '—'}</td><td>${row.double ? money(row.double) : '—'}</td><td><button class="btn secondary" data-leve-preset-delete="${row.job}|${row.start}|${row.target}">删除</button></td></tr>`).join('');
    const allStandardRanges = [...new Map(allLeveJobs.flatMap(job => levePriceRanges(job)).map(([start, target]) => [`${start}|${target}`, [start, target]])).values()]
      .sort((left, right) => left[0] - right[0] || left[1] - right[1]);
    const batchPanel = `<section class="leve-price-batch"><form id="leve-batch-preset-form" class="leve-batch-preset-form"><fieldset class="leve-job-fieldset"><legend>适用职业</legend><div class="leve-job-checks">${allLeveJobs.map(job => `<label><input type="checkbox" value="${job}" data-leve-batch-job> ${job}</label>`).join('')}</div><div class="leve-job-actions"><button class="btn secondary" type="button" data-leve-batch-select-all>全选</button><button class="btn secondary" type="button" data-leve-batch-clear-all>取消</button></div></fieldset><label>等级区间<select id="leve-batch-preset-range"><option value="">请先选择职业</option>${allStandardRanges.map(([start, target]) => `<option value="${start}|${target}" hidden disabled>${start}–${target}</option>`).join('')}</select><small id="leve-batch-range-hint">只显示所选职业共同支持的区间。</small></label><label>无优待价格<input id="leve-batch-preset-normal" type="number" min="0" step="1" placeholder="留空不修改"></label><label>优待价格<input id="leve-batch-preset-double" type="number" min="0" step="1" placeholder="留空不修改"></label><button class="btn">批量保存</button></form></section>`;
    root.innerHTML = `<div class="header"><div><div class="guide-help-heading"><h1>批量理符预设价格</h1>${guideHelpMarkup('leve-presets-help', '查看批量理符预设价格说明', ['价格为一整套理符交付物的总售价；优待表示服务器双倍经验。留空即不设置，创建订单时会优先使用精确套餐价。'])}</div></div><div class="leve-view-tabs"><button class="btn secondary" data-leve-view="planner">升级规划</button><button class="btn secondary" data-leve-sale-view="orders">售卖台账</button><button class="btn" disabled>价格预设</button></div></div>${batchPanel}<section class="leve-price-grid">${cards}</section><section class="sales-history leve-custom-price"><div class="header"><div><h2>自定义套餐价</h2><div class="sub">用于 30–100、60–100 等标准表外区间；精确套餐价会优先于分段价格。</div></div></div><form id="leve-custom-preset-form" class="leve-custom-price-form"><label>职业<select id="leve-custom-preset-job">${allLeveJobs.map(job => `<option value="${job}">${job}</option>`).join('')}</select></label><label>起始等级<input id="leve-custom-preset-start" type="number" min="15" max="99" step="1" value="20"></label><label>目标等级<input id="leve-custom-preset-target" type="number" min="16" max="100" step="1" value="100"></label><label>无优待价格<input id="leve-custom-preset-normal" type="number" min="0" step="1" placeholder="可留空"></label><label>优待价格<input id="leve-custom-preset-double" type="number" min="0" step="1" placeholder="可留空"></label><button class="btn">保存套餐价</button></form><div class="table-wrap"><table class="ledger"><thead><tr><th>职业</th><th>等级区间</th><th>无优待</th><th>优待</th><th>操作</th></tr></thead><tbody>${customRows || '<tr><td colspan="5" class="empty">暂无自定义套餐价。</td></tr>'}</tbody></table></div></section>`;
    bindPageHelp(root);
    root.querySelector('.leve-view-tabs')?.remove();
    const ledgerTabs = document.createElement('div');
    ledgerTabs.className = 'leve-ledger-tabs';
    ledgerTabs.innerHTML = '<button class="btn secondary" data-leve-sale-view="orders">订单台账</button><button class="btn" disabled>价格预设</button>';
    root.querySelector('.leve-price-batch').before(ledgerTabs);
    root.querySelectorAll('[data-leve-sale-view]').forEach(button => button.onclick = () => { state.leveSaleView = button.dataset.leveSaleView; renderLeveSales(); });
    const batchRange = root.querySelector('#leve-batch-preset-range'), batchHint = root.querySelector('#leve-batch-range-hint');
    const updateBatchRanges = () => {
      const jobs = [...root.querySelectorAll('[data-leve-batch-job]:checked')].map(input => input.value);
      [...batchRange.options].forEach(option => {
        if (!option.value) return;
        const [start, target] = option.value.split('|').map(Number), supported = jobs.length && jobs.every(job => leveRangeSupportedByJob(job, start, target));
        option.hidden = !supported; option.disabled = !supported;
        if (!supported && option.selected) batchRange.value = '';
      });
      batchHint.textContent = jobs.length ? '只显示所选职业共同支持的区间。' : '请至少选择一个职业。';
    };
    root.querySelectorAll('[data-leve-batch-job]').forEach(input => input.onchange = updateBatchRanges);
    root.querySelector('[data-leve-batch-select-all]').onclick = () => {
      root.querySelectorAll('[data-leve-batch-job]').forEach(input => { input.checked = true; });
      updateBatchRanges();
    };
    root.querySelector('[data-leve-batch-clear-all]').onclick = () => {
      root.querySelectorAll('[data-leve-batch-job]').forEach(input => { input.checked = false; });
      updateBatchRanges();
    };
    root.querySelector('#leve-batch-preset-form').onsubmit = event => {
      event.preventDefault();
      const jobs = [...root.querySelectorAll('[data-leve-batch-job]:checked')].map(input => input.value), [start, target] = batchRange.value.split('|').map(Number);
      const normal = root.querySelector('#leve-batch-preset-normal').value.trim(), double = root.querySelector('#leve-batch-preset-double').value.trim();
      if (!jobs.length) return alert('请先选择至少一个职业。');
      if (!(start && target)) return alert('请选择所有已选职业均支持的等级区间。');
      if (!normal && !double) return alert('请至少填写无优待或优待其中一项价格。');
      const updates = jobs.flatMap(job => [normal ? { job, start, target, double: false, value: normal } : null, double ? { job, start, target, double: true, value: double } : null].filter(Boolean));
      saveLevePresetPrices(updates); renderLevePricePresets();
    };
    root.querySelectorAll('[data-leve-preset-price]').forEach(input => input.onchange = event => {
      const field = event.currentTarget;
      saveLevePresetPrice(field.dataset.job, field.dataset.start, field.dataset.target, field.dataset.double === '1', field.value);
    });
    root.querySelector('#leve-custom-preset-form').onsubmit = event => {
      event.preventDefault();
      const job = root.querySelector('#leve-custom-preset-job').value, start = Number(root.querySelector('#leve-custom-preset-start').value || 0), target = Number(root.querySelector('#leve-custom-preset-target').value || 0);
      const minimum = job === '捕鱼人' ? 15 : 20;
      if (start < minimum || target <= start || target > 100) return alert(`${job} 的等级范围必须在 ${minimum}–100 级内，且目标等级高于起始等级。`);
      saveLevePresetPrice(job, start, target, false, root.querySelector('#leve-custom-preset-normal').value);
      saveLevePresetPrice(job, start, target, true, root.querySelector('#leve-custom-preset-double').value);
      renderLevePricePresets();
    };
    root.querySelectorAll('[data-leve-preset-delete]').forEach(button => button.onclick = () => {
      const [job, start, target] = button.dataset.levePresetDelete.split('|');
      if (!confirm(`删除 ${job} ${start}–${target} 的自定义套餐价？`)) return;
      saveLevePresetPrice(job, start, target, false, 0); saveLevePresetPrice(job, start, target, true, 0);
      renderLevePricePresets();
    });
  }
  function renderLeveSales() {
    if (state.leveSaleView === 'prices') return renderLevePricePresets();
    loadItemIconIndex();
    const root = document.querySelector('#leve'), draft = state.leveSaleDraft;
    const initialSpec = { planId: activeLevePlanId, job: state.leveJob, start: state.leveJob === '捕鱼人' ? Math.max(15, Number(state.leveStart || 15)) : Number(state.leveStart), target: Number(state.leveTarget), double: Boolean(state.leveDouble) };
    const initialQuote = leveSuggestedPrice(initialSpec);
    const defaults = draft?.spec || { ...initialSpec, salePrice: initialQuote?.price || '' };
    const totals = leveSaleTotals(draft), salePrice = Math.max(0, Number(draft?.spec?.salePrice || 0)), profit = salePrice - totals.cost;
    const optionJobs = allLeveJobs.map(job => `<option value="${job}" ${job === defaults.job ? 'selected' : ''}>${job}</option>`).join('');
    const orders = [...leveSales].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    root.innerHTML = `<div class="header"><div><div class="guide-help-heading"><h1>理符售卖台账</h1>${guideHelpMarkup('leve-sales-help', '查看理符售卖台账说明', ['按方案生成整套交付物；保存后数量与成本固定，不受后续价格或方案调整影响。'])}</div></div><div class="leve-view-tabs"><button class="btn secondary" data-leve-view="planner">升级规划</button><button class="btn" disabled>售卖台账</button><button class="btn secondary" data-leve-sale-view="prices">价格预设</button></div></div><section class="leve-controls leve-sale-controls"><label>理符方案<select id="leve-sale-plan">${levePlans.map(plan => `<option value="${plan.id}" ${plan.id === defaults.planId ? 'selected' : ''}>${plan.name}</option>`).join('')}</select></label><label>职业<select id="leve-sale-job">${optionJobs}</select></label><label>起始等级<input id="leve-sale-start" type="number" min="${defaults.job === '捕鱼人' ? 15 : 1}" max="99" value="${defaults.start}"></label><label>目标等级<input id="leve-sale-target" type="number" min="${defaults.job === '捕鱼人' ? 16 : 2}" max="100" value="${defaults.target}"></label><label class="leve-double"><input id="leve-sale-double" type="checkbox" ${defaults.double ? 'checked' : ''}>服务器优待（双倍经验）</label><label>订单总售价<input id="leve-sale-price" type="number" min="0" step="1" value="${defaults.salePrice || ''}" placeholder="G">${draft ? '' : `<small id="leve-sale-price-hint" ${initialQuote ? '' : 'hidden'}>${initialQuote ? `已带入：${initialQuote.source}` : ''}</small>`}</label><button class="btn" id="leve-sale-generate">生成交付清单</button></section>${draft ? `<section class="sales-history leve-sale-preview"><div class="header"><div><h2>待保存交易 · ${leveSaleLabel(draft.spec)}</h2><div class="sub">${levePlanById(draft.spec.planId).name} · ${draft.spec.double ? '服务器优待（双倍经验）' : '无优待'}</div></div><div class="leve-sale-totals"><span>交付物 ${totals.quantity}</span><span>锁定成本 ${money(totals.cost)}</span><span class="profit">预计利润 ${money(profit)}</span></div></div><div class="table-wrap"><table class="ledger"><thead><tr><th>等级</th><th>理符任务</th><th>所需道具</th><th>数量</th><th>锁定单价</th><th>锁定成本</th><th>操作</th></tr></thead><tbody>${draft.lines.map((line, index) => `<tr><td>${line.level}</td><td class="label">${line.quest}</td><td class="label">${itemLabelMarkup(line.itemId, line.item, { hq: line.hq })}</td><td><input class="leve-sale-quantity" type="number" min="0" step="1" value="${line.quantity}" data-leve-sale-line="${index}"></td><td>${line.unitCost > 0 ? money(line.unitCost) : line.costReason || '等待补价'}</td><td>${line.unitCost > 0 ? money(line.unitCost * line.quantity) : '—'}</td><td><button class="btn secondary" data-leve-sale-remove="${index}">移除</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">所选方案在该职业与等级区间没有理符任务。</td></tr>'}</tbody></table></div>${totals.pending ? `<p class="status">有 ${totals.pending} 项交付物尚未补价；请在材料指导价中补齐成本后再保存订单。</p>` : ''}<div class="modal-actions"><button class="btn" id="leve-sale-save" ${totals.pending || !draft.lines.length || !(salePrice > 0) ? 'disabled' : ''}>保存交易</button></div></section>` : ''}<section class="sales-history"><h2>已保存交易</h2><div class="table-wrap"><table class="ledger"><thead><tr><th>日期</th><th>职业／等级</th><th>方案</th><th>经验环境</th><th>总售价</th><th>总成本</th><th>利润</th><th><th>利润率</th><th></th></tr></thead><tbody>${orders.map(order => { const margin = order.cost > 0 ? `${Math.round(order.profit / order.cost * 100)}%` : '—'; return `<tr><td>${order.date}</td><td class="label">${leveSaleLabel(order)}</td><td>${order.planName}</td><td>${order.double ? '服务器优待' : '无优待'}</td><td>${money(order.salePrice)}</td><td>${money(order.cost)}</td><td class="profit">${money(order.profit)}</td><td>${margin}</td><td><button class="btn secondary" data-leve-sale-detail="${order.id}">详情</button> <button class="btn secondary" data-leve-sale-delete="${order.id}">删除</button></td></tr>`; }).join('') || '<tr><td colspan="9" class="empty">暂无已保存交易。</td></tr>'}</tbody></table></div></section>`;
    bindPageHelp(root);
    const ordersHeader = [...root.querySelectorAll('.sales-history .ledger thead tr')].find(row => row.children.length === 10);
    ordersHeader?.children[7]?.remove();
    document.querySelector('#leve-sale-draft-dialog')?.remove();
    const preview = root.querySelector('.leve-sale-preview');
    let draftRoot = root;
    if (preview) {
      const dialog = document.createElement('dialog');
      dialog.id = 'leve-sale-draft-dialog'; dialog.className = 'leve-sale-draft-dialog';
      const blockedReason = totals.pending ? `有 ${totals.pending} 项交付物尚未补价，暂不能保存交易。`
        : !draft.lines.length ? '交付清单为空，暂不能保存交易。'
          : !(salePrice > 0) ? '请先填写大于 0 的订单总售价，才能保存交易。' : '';
      dialog.innerHTML = `<div class="modal leve-sale-draft-modal"><div class="header"><div><h2>交付清单</h2><div class="sub">保存后任务、数量、售价与成本将冻结。</div></div><button class="btn secondary" type="button" data-leve-sale-cancel>取消本次交易</button></div><label class="leve-sale-draft-price">订单总售价<input id="leve-sale-draft-price" type="number" min="0" step="1" value="${draft.spec.salePrice || ''}" placeholder="G"></label>${preview.innerHTML}${blockedReason ? `<p class="status">${blockedReason}</p>` : ''}</div>`;
      preview.remove(); document.body.append(dialog); dialog.showModal(); draftRoot = dialog;
      dialog.querySelector('[data-leve-sale-cancel]').onclick = () => { state.leveSaleDraft = null; dialog.close(); renderLeveSales(); };
      dialog.querySelector('#leve-sale-draft-price').onchange = event => { draft.spec.salePrice = Math.max(0, Number(event.currentTarget.value || 0)); renderLeveSales(); };
    }
    root.querySelector('.leve-view-tabs')?.remove();
    const ledgerTabs = document.createElement('div');
    ledgerTabs.className = 'leve-ledger-tabs';
    ledgerTabs.innerHTML = '<button class="btn" disabled>订单台账</button><button class="btn secondary" data-leve-sale-view="prices">价格预设</button>';
    root.querySelector('.leve-sale-controls').before(ledgerTabs);
    root.querySelectorAll('[data-leve-sale-view]').forEach(button => button.onclick = () => { state.leveSaleView = button.dataset.leveSaleView; state.leveSaleDraft = null; renderLeveSales(); });
    const refreshSuggestedSalePrice = () => {
      const job = root.querySelector('#leve-sale-job').value, start = Number(root.querySelector('#leve-sale-start').value || 0), target = Number(root.querySelector('#leve-sale-target').value || 0), double = root.querySelector('#leve-sale-double').checked;
      const minimum = job === '捕鱼人' ? 15 : 20, quote = leveSuggestedPrice({ job, start, target, double });
      root.querySelector('#leve-sale-start').min = String(minimum);
      root.querySelector('#leve-sale-target').min = String(minimum + 1);
      root.querySelector('#leve-sale-price').value = quote?.price || '';
      const priceHint = root.querySelector('#leve-sale-price-hint');
      if (priceHint) { priceHint.hidden = !quote; priceHint.textContent = quote ? `已带入：${quote.source}` : ''; }
    };
    root.querySelectorAll('#leve-sale-job,#leve-sale-start,#leve-sale-target,#leve-sale-double').forEach(input => input.onchange = refreshSuggestedSalePrice);
    root.querySelector('#leve-sale-generate').onclick = () => {
      const job = root.querySelector('#leve-sale-job').value, start = Number(root.querySelector('#leve-sale-start').value || 0), target = Number(root.querySelector('#leve-sale-target').value || 0);
      if (target <= start || start < (job === '捕鱼人' ? 15 : 1) || target > 100) return alert(job === '捕鱼人' ? '捕鱼人支持 15–100 级，目标等级必须高于起始等级。' : '请填写有效的等级区间。');
      state.leveSaleDraft = leveSaleDraft({ planId: root.querySelector('#leve-sale-plan').value, job, start, target, double: root.querySelector('#leve-sale-double').checked, salePrice: root.querySelector('#leve-sale-price').value });
      renderLeveSales();
    };
    draftRoot.querySelectorAll('.leve-sale-quantity').forEach(input => input.onchange = event => { const line = draft?.lines[Number(event.currentTarget.dataset.leveSaleLine)]; if (!line) return; line.quantity = Math.max(0, Number(event.currentTarget.value || 0)); renderLeveSales(); });
    draftRoot.querySelectorAll('[data-leve-sale-remove]').forEach(button => button.onclick = () => { draft.lines.splice(Number(button.dataset.leveSaleRemove), 1); renderLeveSales(); });
    draftRoot.querySelector('#leve-sale-save')?.addEventListener('click', () => {
      const current = state.leveSaleDraft;
      if (!current) return;
      let repriced = false;
      current.lines.forEach(line => {
        const now = leveRecipeCost({ itemId: line.itemId });
        const nextCost = Number(now.unit || 0);
        if (Math.abs(nextCost - Number(line.unitCost || 0)) > 0.001 || (now.reason || '') !== (line.costReason || '')) repriced = true;
        line.unitCost = nextCost; line.costReason = now.reason || '';
      });
      if (repriced) { renderLeveSales(); alert('材料价格已变化，已更新成本预览。请核对后再次点击保存。'); return; }
      const currentTotals = leveSaleTotals(current), value = Number(current.spec?.salePrice || 0);
      if (!current || currentTotals.pending || !(value > 0)) return;
      leveSales.unshift({ id: `leve-sale-${Date.now()}`, date: today(), createdAt: new Date().toISOString(), planId: current.spec.planId, planName: levePlanById(current.spec.planId).name, job: current.spec.job, start: current.spec.start, target: current.spec.target, double: current.spec.double, salePrice: value, cost: currentTotals.cost, profit: value - currentTotals.cost, costBasis: 'sale-time-current', materialCost: currentTotals.cost, laborCost: 0, foodCost: 0, costSnapshot: { materialCost: currentTotals.cost, laborCost: 0, foodCost: 0 }, lines: current.lines.map(line => ({ ...line })) });
      save(); state.leveSaleDraft = null; renderLeveSales();
    });
    root.querySelectorAll('[data-leve-sale-delete]').forEach(button => button.onclick = () => { const order = leveSales.find(item => item.id === button.dataset.leveSaleDelete); if (!order || !confirm(`确认删除 ${leveSaleLabel(order)} 的售卖记录？`)) return; leveSales = leveSales.filter(item => item.id !== order.id); save(); renderLeveSales(); });
    root.querySelectorAll('[data-leve-sale-detail]').forEach(button => button.onclick = () => { const order = leveSales.find(item => item.id === button.dataset.leveSaleDetail); if (!order) return; const rows = order.lines.map(line => `<tr><td>${line.level}</td><td class="label">${line.quest}</td><td class="label">${itemLabelMarkup(line.itemId, line.item, { hq: line.hq })}</td><td>${line.quantity}</td><td>${money(line.unitCost)}</td><td>${money(line.unitCost * line.quantity)}</td></tr>`).join(''); document.querySelector('#bundle-detail-content').innerHTML = `<div class="header"><div><h2>${leveSaleLabel(order)} 售卖明细</h2><div class="sub">${order.date} · ${order.planName} · ${order.double ? '服务器优待' : '无优待'}</div></div></div><div class="cards"><article class="card"><small>订单总售价</small><b>${money(order.salePrice)}</b></article><article class="card"><small>锁定成本</small><b>${money(order.cost)}</b></article><article class="card"><small>利润</small><b class="profit">${money(order.profit)}</b></article></div><div class="table-wrap"><table class="ledger"><thead><tr><th>等级</th><th>理符任务</th><th>所需道具</th><th>数量</th><th>锁定单价</th><th>锁定成本</th></tr></thead><tbody>${rows}</tbody></table></div>`; document.querySelector('#bundle-detail-dialog').showModal(); });
  }
  function updateLeveMarketRefreshControls() {
    const button = document.querySelector('#leve-refresh-market');
    if (!button) return;
    button.disabled = state.marketRefreshing;
    button.textContent = marketRefreshButtonLabel('刷新材料价格');
  }
  function renderLeve() {
    if (state.leveView === 'ledger') return renderLeveSales();
    loadItemIconIndex();
    const start = Number(state.leveStart), target = Number(state.leveTarget);
    const minimumLevel = state.leveJob === '捕鱼人' ? 15 : leveGuideStartLevel;
    const validRange = Number.isInteger(start) && Number.isInteger(target) && start >= minimumLevel && target <= 100 && target > start;
    const routes = validRange ? leveRouteRows() : [];
    const hqMultiplier = state.leveJob === '捕鱼人' ? 1 : 2;
    const plan = validRange ? leveExperiencePlan(routes, start, target, hqMultiplier, state.leveDouble) : { rows: [], requiredExperience: 0, plannedExperience: 0, theoreticalExperience: 0, lostExperience: 0, overflowExperience: 0, shortfallExperience: 0, endingLevel: start };
    const summary = plan.rows.reduce((total, row) => {
      const cost = leveRecipeCost(row), quantity = Number(row.plannedQuantity || 0);
      total.allowances += Number(row.plannedAllowances || 0);
      total.quantity += quantity;
      if (quantity > 0 && Number(cost.unit) > 0) total.cost += cost.unit * quantity;
      else if (quantity > 0) total.pending += 1;
      if (!(Number(row.experiencePerSubmission) > 0)) total.unverified += 1;
      return total;
    }, { allowances: 0, quantity: 0, cost: 0, pending: 0, unverified: 0 });
    const rows = plan.rows.map((row, index) => {
      const material = leveKnownMaterial(row), cost = leveRecipeCost(row), submissions = Number(row.submissions || 1), xp = Number(row.experiencePerSubmission || 0);
      const allowances = Number(row.plannedAllowances || 0);
      const baseFactors = [`经验 ${moneyFormatter.format(xp)}`, `物品数量 ${submissions}`, `额度 ${allowances}`, ...(hqMultiplier > 1 ? ['HQ 2'] : [])];
      const itemLabel = material ? itemLabelMarkup(material.uid, row.item, { hq: hqMultiplier > 1 }) : `${row.item} <span class="meta">（待核验物品 ID）</span>`;
      const plannedQuantity = Number(row.plannedQuantity || 0);
      const totalCost = cost.unit * plannedQuantity;
      const costFormula = `单件当前成本 ${money(cost.unit)} × 物品数量 ${plannedQuantity} = ${money(totalCost)}`;
      const doubleAllowances = Number(row.serverDoubleAllowances || 0), normalAllowances = Number(row.serverBaseAllowances || 0);
      const baseExperienceFormula = doubleAllowances === allowances && allowances > 0
        ? `${baseFactors.join(' × ')} × 服务器双倍经验 2 = ${moneyFormatter.format(row.theoreticalExperience)}`
        : doubleAllowances > 0
          ? `经验 ${moneyFormatter.format(xp)} × 物品数量 ${submissions}${hqMultiplier > 1 ? ' × HQ 2' : ''} ×（额度 ${doubleAllowances} × 服务器双倍经验 2 + 额度 ${normalAllowances}）= ${moneyFormatter.format(row.theoreticalExperience)}`
          : `${baseFactors.join(' × ')} = ${moneyFormatter.format(row.theoreticalExperience)}`;
      const experienceFormula = row.reachesLevel90
        ? `${baseExperienceFormula}；第 ${row.reachesLevel90Allowance} 额度达到 90 级，实际获得 ${moneyFormatter.format(row.plannedExperience)}，90级失效 ${moneyFormatter.format(row.level90LostExperience)}`
        : row.reachesLevel100
          ? `${baseExperienceFormula}；第 ${row.reachesLevel100Allowance} 额度达到 100 级，实际获得 ${moneyFormatter.format(row.plannedExperience)}，溢出 ${moneyFormatter.format(row.targetOverflowExperience)}`
          : row.level90LostExperience > 0
            ? `${baseExperienceFormula}；已达到 90 级，实际获得 ${moneyFormatter.format(row.plannedExperience)}，90级失效 ${moneyFormatter.format(row.level90LostExperience)}`
            : row.targetOverflowExperience > 0
              ? `${baseExperienceFormula}；已达到 100 级，实际获得 ${moneyFormatter.format(row.plannedExperience)}，溢出 ${moneyFormatter.format(row.targetOverflowExperience)}`
              : baseExperienceFormula;
      const costLabel = allowances > 0
        ? cost.unit > 0 ? `<span class="leve-metric" tabindex="0" data-tooltip="${costFormula}">${money(totalCost)}</span>` : cost.reason
        : '—';
      const experience = !(xp > 0) ? '等待任务匹配' : allowances > 0
        ? `<span class="leve-metric" tabindex="0" data-tooltip="${experienceFormula}">${moneyFormatter.format(row.plannedExperience)}</span>` : '—';
      const levelMarker = row.reachesLevel90 ? '<span class="leve-level-marker">达到90级</span>' : row.reachesLevel100 ? '<span class="leve-level-marker leve-100-marker">达到100级</span>' : '';
      return `<tr data-leve-plan-row="${row.leveId}"><td>${row.level}</td><td class="label"><b>${row.quest}</b>${levelMarker}</td><td class="label">${material ? `<button class="bundle-link" data-leve-detail="${material.uid}">${itemLabel}</button>` : itemLabel}</td><td>${plannedQuantity}</td><td>${allowances}</td><td>${experience}</td><td>${costLabel}</td><td class="label">${row.place || '待补充地点'}${row.note ? `<br><small>${row.note}</small>` : ''}</td></tr>`;
    }).join('');
    const root = document.querySelector('#leve');
    const leveLedgerEditing = state.levePlanEditing && Boolean(rows);
    const leveLedgerColumns = `<colgroup><col class="leve-col-level"><col class="leve-col-quest"><col class="leve-col-item"><col class="leve-col-quantity"><col class="leve-col-allowance"><col class="leve-col-experience"><col class="leve-col-cost"><col class="leve-col-place">${leveLedgerEditing ? '<col class="leve-col-edit">' : ''}</colgroup>`;
    const leveHelp = state.leveJob === '捕鱼人'
      ? '捕鱼人支持 15–100 级，普通品质交付；服务器优待开启时使用对应额度，达到 90 级后双倍经验失效。'
      : '默认方案一使用 7.0 的 20–100 级推荐路线；自定义方案可从完整生产理符库添加 1–100 级任务。全部按高品质交付计算；达到 90 级后，服务器双倍经验与 90 以下理符经验均失效。';
    root.innerHTML = `<div class="header"><div><div class="meta">理符售卖 · 生产职业升级规划</div><div class="guide-help-heading"><h1>理符售卖推荐</h1>${guideHelpMarkup('leve-planner-help', '查看理符售卖推荐说明', [leveHelp])}</div></div></div><section class="leve-controls"><label>职业<select id="leve-job">${(levequests.jobs || []).map(job => `<option value="${job}" ${job === state.leveJob ? 'selected' : ''}>${job}</option>`).join('')}</select></label><label>当前等级<input id="leve-start" type="number" min="20" max="99" step="1" value="${start}"></label><label>目标等级<input id="leve-target" type="number" min="21" max="100" step="1" value="${target}"></label><label class="leve-double"><input id="leve-double" type="checkbox" ${state.leveDouble ? 'checked' : ''}>服务器双倍经验</label></section>${validRange ? '' : '<p class="status">攻略范围为 20–100 级，目标等级必须高于当前等级。</p>'}<div class="cards leve-summary"><article class="card"><small>升级所需经验</small><b>${moneyFormatter.format(plan.requiredExperience)}</b><div class="meta">${start} → ${target} 级</div></article><section class="leve-experience-summary"><article class="card"><small>实际获得经验</small><b>${moneyFormatter.format(plan.plannedExperience)}</b></article><article class="card"><small>理论获得经验</small><b>${moneyFormatter.format(plan.theoreticalExperience)}</b><div class="meta">到达90级溢出 ${moneyFormatter.format(plan.level90LostExperience)} 经验 · 到达100级溢出 ${moneyFormatter.format(plan.targetOverflowExperience)} 经验</div></article></section><article class="card leve-plan-volume"><div class="leve-summary-pair"><div><small>理符额度</small><b>${summary.allowances}</b></div><div><small>交付物总数</small><b>${summary.quantity}</b></div></div></article><article class="card leve-cost-summary"><small>预计交付成本</small><b>${summary.pending ? '等待补价' : money(summary.cost)}</b>${summary.pending ? `<div class="meta">${summary.pending} 项等待补价，未计入总计</div>` : ''}</article></div><div class="table-wrap"><table class="ledger leve-ledger${leveLedgerEditing ? ' is-editing' : ''}">${leveLedgerColumns}<thead><tr><th>等级</th><th>理符任务</th><th>所需道具</th><th>物品数量</th><th>理符额度</th><th>经验</th><th>当前成本</th><th>接取地点</th></tr></thead><tbody>${rows || `<tr><td colspan="8" class="empty">${validRange ? '该等级范围暂无已导入路线。' : '请先填写有效等级范围。'}</td></tr>`}</tbody></table></div>`;
    // 完整生产理符库与当前方案分离：默认方案可恢复，自定义方案只保存在本机。
    root.querySelector('#leve-start').min = String(minimumLevel);
    root.querySelector('#leve-target').min = String(minimumLevel + 1);
    const leveJobSelector = root.querySelector('#leve-job');
    leveJobSelector.innerHTML = allLeveJobs.map(job => `<option value="${job}" ${job === state.leveJob ? 'selected' : ''}>${job}</option>`).join('');
    bindPageHelp(root);
    if (plan.rows.length) {
      const materials = leveRecipeMarketMaterials(plan.rows);
      const refreshControls = document.createElement('div');
      refreshControls.className = 'market-refresh-controls';
      refreshControls.innerHTML = `<button type="button" id="leve-refresh-market" class="btn secondary">刷新材料价格</button>${marketRefreshWarning(materials)}`;
      root.querySelector('.header').append(refreshControls);
      updateLeveMarketRefreshControls();
      refreshControls.querySelector('button').onclick = () => refreshMarket(true, materials);
      maybeRefreshMarket();
    }
    if (state.marketMessage) {
      const message = document.createElement('p');
      message.className = 'status';
      message.textContent = state.marketMessage;
      root.querySelector('.header').after(message);
    }
    const activePlan = activeLevePlan();
    const controls = root.querySelector('.leve-controls');
    const planSelector = document.createElement('label');
    planSelector.className = 'leve-plan-selector';
    planSelector.innerHTML = `理符方案<select id="leve-plan">${levePlans.map(plan => `<option value="${plan.id}" ${plan.id === activePlan.id ? 'selected' : ''}>${plan.name}</option>`).join('')}</select>`;
    controls.prepend(planSelector);
    const planActions = document.createElement('div');
    planActions.className = 'leve-plan-actions';
    planActions.innerHTML = `<button class="btn secondary" id="leve-plan-edit">${state.levePlanEditing ? '完成编辑' : '编辑方案'}</button><button class="btn secondary" id="leve-plan-create">+ 新建方案</button>${activePlan.system ? '<button class="btn secondary" id="leve-plan-restore">恢复默认方案</button>' : '<button class="btn secondary" id="leve-plan-delete">删除方案</button>'}`;
    controls.append(planActions);
    if (state.levePlanEditing) {
      const search = state.leveCatalogSearch.trim().toLocaleLowerCase('zh-CN');
      const selectedIds = new Set(activePlan.entries.map(entry => String(entry.leveId)));
      const versionGroups = [
        ['2.0', '重生之境'], ['3.0', '苍穹之禁城'], ['4.0', '红莲之狂潮'],
        ['5.0', '暗影之逆焰'], ['6.0', '晓月之终途'], ['7.0', '金曦之遗辉'], ['unverified', '待核验']
      ];
      const catalogRoutes = allLeveRoutes.filter(route => route.job === state.leveJob
        && (!search || `${route.quest} ${route.item}`.toLocaleLowerCase('zh-CN').includes(search)))
        .sort((left, right) => versionGroups.findIndex(([key]) => key === left.expansion) - versionGroups.findIndex(([key]) => key === right.expansion) || left.level - right.level || left.leveId - right.leveId);
      const editor = document.createElement('section');
      editor.className = 'leve-plan-catalog';
      editor.innerHTML = `<div class="header"><div><h2>理符库 · ${state.leveJob}</h2><div class="sub">按版本分类；已加入当前方案的理符会高亮显示。</div></div><b>${catalogRoutes.length} 条</b></div><input id="leve-catalog-search" placeholder="搜索理符任务或所需道具" value="${state.leveCatalogSearch}"><div class="leve-plan-list"><div class="leve-plan-columns"><span></span><span>理符任务</span><span>所需道具</span><span>经验值</span></div>${versionGroups.map(([key, title]) => {
        const routes = catalogRoutes.filter(route => (route.expansion || 'unverified') === key);
        const open = Boolean(search) || state.leveCatalogCollapsed[key] === false;
        return routes.length ? `<details class="leve-plan-version" data-leve-version="${key}" ${open ? 'open' : ''}><summary>${title}<small>${routes.length} 条</small></summary>${routes.map(route => {
          const selected = selectedIds.has(leveCatalogKey(route));
          const itemIcon = Number(route.itemIcon || 0) > 0 ? `<img class="item-icon leve-plan-item-icon" src="https://www.garlandtools.org/files/icons/item/${Number(route.itemIcon)}.png" alt="" aria-hidden="true" loading="lazy" decoding="async" onerror="this.remove()">` : '';
          return `<div class="leve-plan-row ${selected ? 'is-selected' : ''}" ${selected ? `data-leve-plan-locate="${route.leveId}" role="button" tabindex="0" title="定位到左侧理符列表中的 ${route.quest}"` : ''}><button class="leve-plan-dot ${selected ? 'selected' : 'add'}" ${selected ? 'disabled' : `data-leve-plan-toggle="${route.leveId}"`} title="${selected ? '已加入当前方案，点击任务可定位左侧列表' : `添加 ${route.item}`}" aria-label="${selected ? '已加入当前方案，点击任务可定位左侧列表' : `添加 ${route.item}`}">${selected ? '✓' : '+'}</button><span class="leve-plan-task"><b>${route.quest}</b><small>Lv.${route.level} · ${route.submissionsPerAllowance} 次 / 额度</small></span><span class="leve-plan-item">${itemIcon}<span>${route.item}</span></span><b class="leve-plan-xp">${moneyFormatter.format(route.experiencePerSubmission || 0)}</b></div>`;
        }).join('')}</details>` : '';
      }).join('') || '<p class="empty">没有匹配的理符。</p>'}</div>`;
      const tableWrap = root.querySelector('.leve-ledger')?.closest('.table-wrap');
      if (tableWrap) {
        const layout = document.createElement('section');
        layout.className = 'leve-plan-edit-layout';
        tableWrap.replaceWith(layout); layout.append(tableWrap, editor);
        const ledger = layout.querySelector('.leve-ledger');
        const rows = leveRouteRows();
        if (rows.length) {
          ledger.tHead.rows[0].insertCell().outerHTML = '<th>编辑</th>';
          Array.from(ledger.tBodies[0].rows).forEach((row, index) => {
            const route = rows[index];
            if (!route) return;
            const cell = row.insertCell();
            cell.innerHTML = `<label class="leve-plan-allowance">额度<input type="number" min="1" step="1" value="${route.routeAllowances}" data-leve-plan-allowance="${route.leveId}"></label><button class="leve-plan-remove" data-leve-plan-remove="${route.leveId}" title="移除 ${route.quest}" aria-label="移除 ${route.quest}">移除</button>`;
          });
        }
      }
      const updateCatalogSearch = input => {
        const value = input.value, selectionStart = input.selectionStart, selectionEnd = input.selectionEnd;
        state.leveCatalogSearch = value;
        renderLeve();
        const nextInput = root.querySelector('#leve-catalog-search');
        if (!nextInput) return;
        nextInput.focus({ preventScroll: true });
        nextInput.setSelectionRange(selectionStart, selectionEnd);
      };
      const catalogSearchInput = editor.querySelector('#leve-catalog-search');
      catalogSearchInput.oninput = event => {
        // 中文输入法在候选组词期间会连续触发 input；此时重绘会中断组词。
        if (!event.isComposing) updateCatalogSearch(event.currentTarget);
      };
      catalogSearchInput.oncompositionend = event => updateCatalogSearch(event.currentTarget);
      editor.querySelectorAll('[data-leve-version]').forEach(group => group.ontoggle = event => {
        state.leveCatalogCollapsed[event.currentTarget.dataset.leveVersion] = !event.currentTarget.open;
      });
      root.querySelectorAll('[data-leve-plan-toggle]').forEach(button => button.onclick = () => {
        const leveId = Number(button.dataset.levePlanToggle);
        const catalogScrollTop = editor.querySelector('.leve-plan-list')?.scrollTop || 0;
        activePlan.entries = selectedIds.has(String(leveId)) ? activePlan.entries.filter(entry => Number(entry.leveId) !== leveId) : [...activePlan.entries, { leveId, allowances: 1 }];
        saveLevePlans(); renderLeve();
        const nextCatalogList = root.querySelector('.leve-plan-list');
        if (nextCatalogList) nextCatalogList.scrollTop = catalogScrollTop;
      });
      const locateLevePlanRow = leveId => {
        const target = root.querySelector(`[data-leve-plan-row="${leveId}"]`);
        if (!target) return;
        target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        target.classList.remove('leve-plan-locate-target');
        void target.offsetWidth;
        target.classList.add('leve-plan-locate-target');
        window.setTimeout(() => target.classList.remove('leve-plan-locate-target'), 1800);
      };
      root.querySelectorAll('[data-leve-plan-locate]').forEach(row => {
        row.onclick = () => locateLevePlanRow(row.dataset.levePlanLocate);
        row.onkeydown = event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          locateLevePlanRow(row.dataset.levePlanLocate);
        };
      });
      root.querySelectorAll('[data-leve-plan-remove]').forEach(button => button.onclick = () => {
        const route = allLeveRoutes.find(item => Number(item.leveId) === Number(button.dataset.levePlanRemove));
        if (!route || !confirm(`确认从“${activePlan.name}”移除理符？\n\n${route.quest}\n所需道具：${route.item}`)) return;
        activePlan.entries = activePlan.entries.filter(entry => Number(entry.leveId) !== Number(button.dataset.levePlanRemove)); saveLevePlans(); renderLeve();
      });
      root.querySelectorAll('[data-leve-plan-allowance]').forEach(input => input.onchange = event => {
        const entry = activePlan.entries.find(item => Number(item.leveId) === Number(event.currentTarget.dataset.levePlanAllowance));
        if (entry) entry.allowances = Math.max(1, Number(event.currentTarget.value || 1)); saveLevePlans(); renderLeve();
      });
    }
    root.querySelector('#leve-plan').onchange = event => { activeLevePlanId = event.currentTarget.value; state.leveCatalogSearch = ''; saveLevePlans(); renderLeve(); };
    root.querySelector('#leve-plan-edit').onclick = () => { state.levePlanEditing = !state.levePlanEditing; state.leveCatalogSearch = ''; renderLeve(); };
    root.querySelector('#leve-plan-create').onclick = () => {
      const name = prompt('新方案名称', `方案${levePlans.length + 1}`)?.trim();
      if (!name) return;
      const id = `custom-${Date.now()}`;
      levePlans.push({ id, name, system: false, entries: activePlan.entries.map(entry => ({ ...entry })) }); activeLevePlanId = id; state.levePlanEditing = true; saveLevePlans(); renderLeve();
    };
    root.querySelector('#leve-plan-restore')?.addEventListener('click', () => {
      if (!confirm('恢复方案一的默认路线？当前对方案一的调整会被覆盖。')) return;
      activePlan.entries = systemLevePlanEntries(); saveLevePlans(); renderLeve();
    });
    root.querySelector('#leve-plan-delete')?.addEventListener('click', () => {
      if (!confirm(`删除“${activePlan.name}”？此操作不可恢复。`)) return;
      levePlans = levePlans.filter(plan => plan.id !== activePlan.id); activeLevePlanId = levePlans[0].id; state.levePlanEditing = false; saveLevePlans(); renderLeve();
    });
    root.querySelectorAll('#leve-job,#leve-start,#leve-target,#leve-double').forEach(input => input.onchange = () => {
      const previousDouble = state.leveDouble;
      state.leveJob = root.querySelector('#leve-job').value; state.leveStart = Number(root.querySelector('#leve-start').value || 0); state.leveTarget = Number(root.querySelector('#leve-target').value || 0); state.leveDouble = root.querySelector('#leve-double').checked;
      if (state.leveJob === '捕鱼人') {
        state.leveStart = Math.max(15, state.leveStart);
        state.leveTarget = Math.max(16, state.leveTarget);
      }
      if (previousDouble !== state.leveDouble && activeLevePlan()?.system) { activeLevePlan().entries = systemLevePlanEntries(); activeLevePlan().planVersion = systemLevePlanVersion; saveLevePlans(); }
      renderLeve();
    });
    root.querySelectorAll('[data-leve-detail]').forEach(button => button.onclick = () => openLeveRecipeReference(button.dataset.leveDetail, true));
  }
  function renderSubmarineSummary() {
    {
      const root = document.querySelector('#submarine');
      const suiteRows = submarineSuites.map(suite => { const total = submarineSalesTotals(suiteHistory(suite)); return `<tr><td class="label"><button class="bundle-link" data-summary-suite="${suite.id}">${suiteLabel(suite)}</button></td><td>${total.quantity}</td><td class="profit">${money(total.profit)}</td><td class="margin">${total.cost ? Math.round(total.profit / total.cost * 100) + '%' : '—'}</td></tr>`; }).join('') || '<tr><td colspan="4" class="empty">暂无整套销售记录</td></tr>';
      const slots = ['船体', '船尾', '船首', '舰桥'];
      const levelNames = [...new Set(submarineData.parts.map(part => part.n.replace(/(船体|船尾|船首|舰桥)$/, '')))];
      const partRows = levelNames.map(level => `<tr><td class="label">${level}</td>${slots.map(slot => { const part = submarineData.parts.find(item => item.part === slot && item.n.replace(/(船体|船尾|船首|舰桥)$/, '') === level); if (!part) return '<td>—</td>'; const total = submarineSalesTotals(submarineHistory(part)); return `<td><button class="bundle-link" data-summary-part="${part.id}" title="${part.n}">${total.quantity ? money(total.profit) : '—'}</button></td>`; }).join('')}</tr>`).join('');
      root.innerHTML = `<div class="header"><div><h1>潜水艇销售利润统计</h1></div><button id="go-submarine-ledger" class="btn">进入潜水艇台账</button></div><section class="profit-summary" style="margin-top:20px"><h2>整套利润</h2><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>套装简称</th><th>已售套数</th><th>利润</th><th>利润率</th></tr></thead><tbody>${suiteRows}</tbody></table></div></section><section class="profit-summary" style="margin-top:20px"><h2>单件售卖总利润</h2><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>潜水艇名称</th>${slots.map(slot => `<th>${slot}</th>`).join('')}</tr></thead><tbody>${partRows || `<tr><td colspan="${slots.length + 1}" class="empty">暂无单件部件</td></tr>`}</tbody></table></div></section>`;
      const suiteProfit = submarineSalesTotals(submarineSuiteSales).profit;
      const partProfit = submarineSalesTotals(submarineSales).profit;
      const totalProfit = suiteProfit + partProfit;
      const primaryTotal = document.createElement('section');
      primaryTotal.className = 'submarine-total-profit';
      primaryTotal.innerHTML = `<div><small>潜水艇销售合计利润</small><b class="profit">${money(totalProfit)}</b></div><div class="submarine-total-breakdown"><span>整套利润 <b class="profit">${money(suiteProfit)}</b></span><span>单件利润 <b class="profit">${money(partProfit)}</b></span></div>`;
      const profitBoard = document.createElement('section');
      profitBoard.className = 'submarine-profit-board';
      profitBoard.innerHTML = `<div class="submarine-profit-board-title"><b>利润分项</b><span>整套利润与单件售卖利润</span></div><div class="submarine-profit-columns"></div>`;
      const [suiteSection, partSection] = root.querySelectorAll('section.profit-summary');
      suiteSection.classList.add('submarine-profit-pane');
      partSection.classList.add('submarine-profit-pane');
      profitBoard.querySelector('.submarine-profit-columns').append(suiteSection, partSection);
      root.querySelector('.header').after(primaryTotal);
      primaryTotal.after(profitBoard);
      root.querySelector('#go-submarine-ledger').onclick = () => { state.submarineView = 'ledger'; renderSubmarine(); };
      root.querySelectorAll('[data-summary-suite]').forEach(button => button.onclick = () => openSubmarineSuiteDetail(submarineSuites.find(item => item.id === button.dataset.summarySuite)));
      root.querySelectorAll('[data-summary-part]').forEach(button => button.onclick = () => { const part = submarineData.parts.find(item => String(item.id) === button.dataset.summaryPart); if (part) openSubmarineReport(part.n + ' 销售明细', submarineHistory(part)); });
      return;
    }
    const root = document.querySelector('#submarine'), suite = submarineSalesTotals(submarineSuiteSales), part = submarineSalesTotals(submarineSales), stockValue = Object.values(submarineStocks).reduce((sum, value) => sum + Number(value.v || 0), 0), stockCount = Object.values(submarineStocks).reduce((sum, value) => sum + Number(value.q || 0), 0);
    root.innerHTML = `<div class="header"><div><h1>潜水艇销售利润</h1><div class="sub">整套与单件销售独立统计，并同步计入总览销售流水。</div></div><button id="go-submarine-ledger" class="btn">进入潜水艇台账</button></div><div class="cards"><button class="card metric clickable" data-sub-report="suite"><small>整套销售 · 查看明细</small><b>${money(suite.amount)}</b><div class="meta">${suite.quantity} 套 · 已售锁定成本 ${money(suite.cost)} · 利润 ${money(suite.profit)}</div></button><button class="card metric clickable" data-sub-report="part"><small>单件销售 · 查看明细</small><b>${money(part.amount)}</b><div class="meta">${part.quantity} 件 · 已售锁定成本 ${money(part.cost)} · 利润 ${money(part.profit)}</div></button><div class="card metric"><small>潜水艇销售合计</small><b>${money(suite.amount + part.amount)}</b><div class="meta">已售锁定成本 ${money(suite.cost + part.cost)} · 利润 ${money(suite.profit + part.profit)}</div></div><div class="card metric"><small>当前部件库存</small><b>${stockCount}</b><div class="meta">入库账面成本 ${money(stockValue)}</div></div></div><section class="profit-summary"><h2>整套销售利润</h2><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>套装</th><th>销售套数</th><th>销售额</th><th>成本</th><th>利润</th><th>利润率</th></tr></thead><tbody>${submarineSuites.map(item => { const total = submarineSalesTotals(suiteHistory(item)); return `<tr data-sub-suite-report="${item.id}"><td class="label"><button class="bundle-link" data-suite-detail="${item.id}">${suiteLabel(item)}</button></td><td>${total.quantity}</td><td>${money(total.amount)}</td><td>${money(total.cost)}</td><td class="profit">${money(total.profit)}</td><td class="margin">${total.cost ? Math.round(total.profit / total.cost * 100) + '%' : '—'}</td></tr>`; }).join('') || '<tr><td colspan="6" class="empty">暂无整套配置</td></tr>'}</tbody></table></div></section><section class="profit-summary"><h2>单件销售利润</h2><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>部件</th><th>销售数量</th><th>销售额</th><th>成本</th><th>利润</th><th>利润率</th></tr></thead><tbody>${submarineData.parts.map(item => { const total = submarineSalesTotals(submarineHistory(item)); return `<tr data-sub-part-report="${item.id}"><td class="label"><button class="bundle-link" data-submarine-detail="${item.id}">${itemLabelMarkup(item.id, item.n)}</button></td><td>${total.quantity}</td><td>${money(total.amount)}</td><td>${money(total.cost)}</td><td class="profit">${money(total.profit)}</td><td class="margin">${total.cost ? Math.round(total.profit / total.cost * 100) + '%' : '—'}</td></tr>`; }).join('')}</tbody></table></div></section>`;
    root.querySelector('#go-submarine-ledger').onclick = () => { state.submarineView = 'ledger'; renderSubmarine(); };
    root.querySelectorAll('[data-sub-report]').forEach(button => button.onclick = () => openSubmarineReport(button.dataset.subReport === 'suite' ? '潜水艇整套销售明细' : '潜水艇单件销售明细', button.dataset.subReport === 'suite' ? submarineSuiteSales : submarineSales));
    root.querySelectorAll('[data-suite-detail]').forEach(button => button.onclick = () => openSubmarineSuiteDetail(submarineSuites.find(item => item.id === button.dataset.suiteDetail)));
    root.querySelectorAll('[data-sub-suite-report]').forEach(row => row.onclick = event => { if (!event.target.closest('button')) openSubmarineReport('整套 ' + suiteLabel(submarineSuites.find(item => item.id === row.dataset.subSuiteReport)) + ' 销售明细', suiteHistory(submarineSuites.find(item => item.id === row.dataset.subSuiteReport))); });
    root.querySelectorAll('[data-sub-part-report]').forEach(row => row.onclick = event => { if (!event.target.closest('button')) { const part = submarineData.parts.find(item => String(item.id) === row.dataset.subPartReport); openSubmarineReport(part.n + ' 销售明细', submarineHistory(part)); } });
    root.querySelectorAll('[data-submarine-detail]').forEach(button => button.onclick = () => openSubmarineDetail(submarineData.parts.find(part => String(part.id) === button.dataset.submarineDetail)));
  }
  function renderSubmarine() {
    if (state.submarineView !== 'ledger') return renderSubmarineSummary();
    const root = document.querySelector('#submarine'), rows = submarineRows(), groups = [...new Set(rows.map(row => row.group))];
    // 兼容旧台账模板；统计区会在挂载后移除，利润仅在父级页面呈现。
    const statisticRows = [];
    const suiteRows = submarineSuites.map(suite => { const parts = suiteParts(suite), cost = submarineCostPreview(parts.filter(Boolean)).total, price = suitePrice(suite), profit = price - cost; return `<tr><td class="label suite-code"><button class="bundle-link" data-suite-detail="${suite.id}">${suiteLabel(suite)}</button></td><td><b>${suiteStock(suite)}</b></td><td><button class="op-btn craft" data-suite-craft="${suite.id}">制作入库</button><button class="op-btn undo" data-suite-undo-craft="${suite.id}" ${lastSubmarineOperation('suite-craft', suite.id) ? '' : 'disabled'}>撤销</button></td><td><button class="op-btn sale" data-suite-sell="${suite.id}" ${suiteStock(suite) ? '' : 'disabled'}>整套出售</button><button class="op-btn undo" data-suite-undo-sale="${suite.id}" ${lastSubmarineOperation('suite-sale', suite.id) ? '' : 'disabled'}>撤销</button></td><td class="price" data-suite-price="${suite.id}">${money(price)}</td><td>${cost == null ? '待补价' : money(cost)}</td><td class="profit">${cost == null ? '—' : money(profit)}</td><td class="margin">${cost > 0 ? Math.round(profit / cost * 100) + '%' : '—'}</td>${parts.map(part => `<td>${part ? `<span title="库存 ${submarineStock(part).q}">${part.n.replace(/级(船体|船尾|船首|舰桥)$/, '')} <small class="meta">${submarineStock(part).q}</small></span>` : '0'}</td>`).join('')}<td class="compact-actions"><button class="btn secondary" data-suite-edit="${suite.id}">编辑</button></td></tr>`; }).join('');
    root.innerHTML = `<div class="header"><div><h1>潜水艇售卖台账</h1></div><button id="add-submarine-suite" class="btn">+ 新增整套</button></div><section class="profit-summary" style="margin-top:20px"><h2>潜水艇销售利润统计</h2><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>类别</th><th>套装 / 部件</th><th>已售数量</th><th>利润</th><th>利润率</th><th>明细</th></tr></thead><tbody>${statisticRows.map(row => `<tr><td>${row.type}</td><td class="label">${row.detail === 'suite' ? `<button class="bundle-link" data-suite-detail="${row.id}">${row.label}</button>` : `<button class="bundle-link" data-submarine-detail="${row.id}">${itemLabelMarkup(row.id, row.label)}</button>`}</td><td>${row.total.quantity}</td><td class="profit">${money(row.total.profit)}</td><td class="margin">${row.total.cost ? Math.round(row.total.profit / row.total.cost * 100) + '%' : '—'}</td><td><button class="btn secondary" data-submarine-stat-detail="${row.detail}:${row.id}">查看销售明细</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">暂无潜水艇销售记录</td></tr>'}</tbody></table></div></section><div class="table-wrap"><table class="ledger"><thead><tr><th>套装简称</th><th>剩余套数</th><th>制作入库</th><th>整套出售</th><th>建议售价</th><th>${submarineTimeEnabled() ? '当前总成本' : '当前材料成本'}</th><th>利润</th><th>利润率</th><th>船体</th><th>船尾</th><th>船首</th><th>舰桥</th><th>操作</th></tr></thead><tbody>${suiteRows || '<tr><td colspan="13" class="empty">暂无潜水艇整套</td></tr>'}</tbody></table></div><details id="submarine-parts-details" class="material-category" style="margin-top:20px" ${state.submarinePartsOpen ? 'open' : ''}><summary>单部件制作与售卖<span>按等级展开</span></summary><div class="table-wrap"><table class="ledger"><thead><tr><th>潜水艇等级 / 部件</th><th>库存</th><th>制作</th><th>售卖</th><th>建议售价</th><th>${submarineTimeEnabled() ? '当前总成本' : '当前材料成本'}</th><th>利润</th><th>利润率</th><th>操作</th></tr></thead><tbody>${groups.map(group => { const expanded = state.submarineGroups[group]; return `<tr class="group-row"><td colspan="9"><button class="group-toggle" data-submarine-group="${group}"><span>${group}</span><b>${expanded ? '⌃' : '⌄'}</b></button></td></tr>${expanded ? rows.filter(row => row.group === group).map(row => { const part = submarineData.parts.find(item => item.id === row.partId), value = submarineStock(part), cost = submarineCostPreview([part]).total, price = submarinePrice(part), profit = price - cost; return `<tr class="detail"><td class="label"><button class="bundle-link" data-submarine-detail="${part.id}">${itemLabelMarkup(part.id, part.n)}</button></td><td><b>${value.q}</b></td><td><button class="op-btn craft" data-submarine-craft="${part.id}">制作入库</button><button class="op-btn undo" data-submarine-undo-craft="${part.id}" ${lastSubmarineOperation('part-craft', part.id) ? '' : 'disabled'}>撤销</button></td><td><button class="op-btn sale" data-submarine-sell="${part.id}" ${value.q ? '' : 'disabled'}>出售</button><button class="op-btn undo" data-submarine-undo-sale="${part.id}" ${lastSubmarineOperation('part-sale', part.id) ? '' : 'disabled'}>撤销</button></td><td class="price" data-submarine-price="${part.id}">${money(price)}</td><td>${cost == null ? '待补价' : money(cost)}</td><td class="profit">${cost == null ? '—' : money(profit)}</td><td class="margin">${cost > 0 ? Math.round(profit / cost * 100) + '%' : '—'}</td><td><button class="btn secondary" data-submarine-part-edit="${part.id}">编辑</button></td></tr>`; }).join('') : ''}`; }).join('')}</tbody></table></div></details>`;
    if (submarineTimeEnabled()) root.querySelector('.header')?.insertAdjacentHTML('afterend', '<p class="note">当前总成本已计入已启用的制作和工房时间。确认出售时按成交时的成本锁定。</p>');
    // 利润统计只在“潜水艇售卖”父级页面展示，台账保持为纯操作区。
    root.querySelector('section.profit-summary')?.remove();
    root.querySelector('#submarine-parts-details').ontoggle = event => { state.submarinePartsOpen = event.currentTarget.open; };
    root.querySelectorAll('[data-submarine-group]').forEach(button => button.onclick = () => { state.submarineGroups[button.dataset.submarineGroup] = !state.submarineGroups[button.dataset.submarineGroup]; renderSubmarine(); });
    root.querySelectorAll('[data-submarine-craft]').forEach(button => button.onclick = () => openSubmarineCraft(submarineData.parts.find(part => String(part.id) === button.dataset.submarineCraft)));
    root.querySelectorAll('[data-suite-craft]').forEach(button => button.onclick = () => openSubmarineCraft(submarineSuites.find(suite => suite.id === button.dataset.suiteCraft), true));
    root.querySelectorAll('[data-submarine-sell]').forEach(button => button.onclick = () => openSubmarineSale(submarineData.parts.find(part => String(part.id) === button.dataset.submarineSell)));
    root.querySelectorAll('[data-submarine-undo-craft],[data-submarine-undo-sale],[data-suite-undo-craft],[data-suite-undo-sale]').forEach(button => button.onclick = () => { const isSuite = button.hasAttribute('data-suite-undo-craft') || button.hasAttribute('data-suite-undo-sale'); const sale = button.hasAttribute('data-submarine-undo-sale') || button.hasAttribute('data-suite-undo-sale'); const targetId = button.dataset.submarineUndoCraft || button.dataset.submarineUndoSale || button.dataset.suiteUndoCraft || button.dataset.suiteUndoSale; try { undoSubmarineOperation((isSuite ? 'suite' : 'part') + '-' + (sale ? 'sale' : 'craft'), targetId); } catch (error) { alert(error.message || '撤销失败。'); } });
    root.querySelectorAll('[data-submarine-detail]').forEach(button => button.onclick = () => openSubmarineDetail(submarineData.parts.find(part => String(part.id) === button.dataset.submarineDetail)));
    root.querySelectorAll('[data-suite-detail]').forEach(button => button.onclick = () => openSubmarineSuiteDetail(submarineSuites.find(suite => suite.id === button.dataset.suiteDetail)));
    root.querySelectorAll('[data-submarine-price]').forEach(cell => { cell.onclick = () => { const part = submarineData.parts.find(item => String(item.id) === cell.dataset.submarinePrice); state.editingPriceKey = 'submarine-price-' + part.id; document.querySelector('#single-price-title').textContent = '调整' + part.n + '建议售价'; document.querySelector('#single-price-value').value = submarinePrice(part) || ''; document.querySelector('#single-price-dialog').showModal(); }; });
    root.querySelector('#add-submarine-suite').onclick = () => openSubmarineSuiteEditor();
    root.querySelectorAll('[data-suite-sell]').forEach(button => button.onclick = () => openSubmarineSuiteSale(submarineSuites.find(suite => suite.id === button.dataset.suiteSell)));
    root.querySelectorAll('[data-suite-edit]').forEach(button => button.onclick = () => openSubmarineSuiteEditor(submarineSuites.find(suite => suite.id === button.dataset.suiteEdit)));
    root.querySelectorAll('[data-submarine-part-edit]').forEach(button => button.onclick = () => openSubmarinePartEditor(submarineData.parts.find(part => String(part.id) === button.dataset.submarinePartEdit)));
    root.querySelectorAll('[data-suite-price]').forEach(cell => cell.onclick = () => { const suite = submarineSuites.find(item => item.id === cell.dataset.suitePrice); state.editingPriceKey = suite.priceKey; document.querySelector('#single-price-title').textContent = '调整整套 ' + suiteLabel(suite) + '建议售价'; document.querySelector('#single-price-value').value = suitePrice(suite) || ''; document.querySelector('#single-price-dialog').showModal(); });
  }

  const aggregate = pairs => Object.values(pairs.reduce((result, [name, quantity, uid]) => {
    const key = String(uid || name);
    result[key] = result[key] || { name, uid: Number(uid) || 0, quantity: 0 };
    result[key].quantity += Number(quantity || 0);
    return result;
  }, {})).sort((left, right) => (left.uid || Number.MAX_SAFE_INTEGER) - (right.uid || Number.MAX_SAFE_INTEGER) || left.name.localeCompare(right.name, 'zh-CN'));
  const materialUnitPrice = material => {
    if (!material) return 0;
    const direct = directSourceChoice(material);
    return direct.price || marketComparisonCost(marketReferencePrice(material)) || 0;
  };
  const roundedEquipmentFooterCosts = (parts, total) => {
    const values = [parts.materialCost, parts.laborCost, parts.foodCost].map(value => Math.max(0, Number(value) || 0));
    const amounts = values.map(Math.floor);
    const target = Math.round(Number(total) || 0);
    const order = [0, 1, 2].sort((left, right) => (values[right] - Math.floor(values[right])) - (values[left] - Math.floor(values[left])) || left - right);
    let remaining = target - amounts.reduce((sum, value) => sum + value, 0);
    for (let index = 0; remaining > 0; index += 1, remaining -= 1) amounts[order[index % order.length]] += 1;
    for (let index = order.length - 1; remaining < 0; index = (index + order.length - 1) % order.length, remaining += 1) amounts[order[index]] -= 1;
    return { materialCost: amounts[0], laborCost: amounts[1], foodCost: amounts[2], total: target };
  };
  const costTable = (rows, totalLabel, total, options = {}) => {
    const withTimeCost = rows;
    const priced = withTimeCost.map(entry => {
      const choice = entry.timeSurcharge ? null : (options.submarine ? (entry.sourceChoice || submarineCostSourceChoice(data.m.find(material => String(material.uid) === String(entry.uid)) || { uid: String(entry.uid) })) : null);
      return { ...entry, missing: !entry.cost && entry.quantity > 0, npc: choice?.key === 'npc' ? npcMaterial(entry.uid) : undefined, sourceChoice: choice };
    });
    // 金币显示按整数取整。完整展示时将舍入尾差附加到最后一行，保证用户看到的行合价之和等于表尾总价。
    if (options.reconcile !== false && options.npcSection !== false && priced.length) {
      const displayedTotal = Math.round(total || 0);
      const displayedRows = priced.reduce((sum, entry) => sum + Math.round(entry.cost || 0), 0);
      const target = priced.filter(entry => !entry.missing).at(-1);
      if (target) target.displayCost = Math.max(0, Math.round(target.cost || 0) + displayedTotal - displayedRows);
    }
    priced.forEach(entry => {
      entry.displayCost = entry.displayCost ?? Math.round(entry.cost || 0);
      entry.unit = options.equipmentRoute ? entry.unitCost : entry.quantity ? entry.displayCost / entry.quantity : 0;
    });
    const sourceSections = options.sourceSections ?? options.npcSection;
    const npcHeader = sourceSections && priced.some(entry => entry.pinnedNpc) ? '<tr class="detail-section"><td colspan="4">NPC 固定价材料</td></tr>' : '';
    const exchangeHeader = sourceSections && priced.some(entry => entry.pinnedExchange) ? '<tr class="detail-section exchange-section"><td colspan="4">兑换推荐材料</td></tr>' : '';
    const marketHeader = sourceSections && priced.some(entry => entry.pinnedMarket) ? '<tr class="detail-section market-section"><td colspan="4">市场采购材料</td></tr>' : '';
    const regularHeader = sourceSections && priced.some(entry => !entry.pinnedNpc && !entry.pinnedExchange && !entry.pinnedMarket) ? '<tr class="detail-section"><td colspan="4">其余材料</td></tr>' : '';
    const rowHtml = entry => {
      const hasRecipe = !entry.timeSurcharge && Boolean(submarineRawRecipe(entry.uid));
      const isTerminal = entry.sourceChoice?.key && entry.sourceChoice.key !== 'craft' && entry.sourceChoice.key !== 'pending';
      const sourceTag = options.submarine && (entry.sourceChoice?.key === 'npc' || isExchangeChoice(entry.sourceChoice) || (hasRecipe && isTerminal)) ? recommendationTag(entry.sourceChoice) : '';
      const canOpenDetail = options.submarine && !entry.timeSurcharge;
      const label = entry.timeSurcharge ? `<span class="item-label"><span>${entry.name}</span></span>` : itemLabelMarkup(entry.uid, entry.name, { submarine: options.submarine, hq: options.equipmentRoute && entry.quality === 'hq' });
      const equipmentDetail = options.equipmentDrilldown && !entry.timeSurcharge && Boolean(recipeCandidatesFor(entry.uid).length);
      const equipmentTag = options.equipmentRoute && entry.craftable && (entry.sourceKind === 'recorded' || entry.sourceKind === 'market')
        ? `<span class="recommend-tag recommend-market">${entry.sourceKind === 'recorded' ? '市场采购（已记录）' : '推荐市场采购'}</span>` : '';
      const name = canOpenDetail ? submarineMaterialLink(entry.uid, label)
        : equipmentDetail ? `<button type="button" class="bundle-link" data-equipment-cost-detail="${entry.uid}" data-equipment-cost-quality="${entry.quality || (options.finished ? 'hq' : 'nq')}">${label}</button>` : label;
      const source = entry.source && !options.equipmentRoute ? `<small class="meta">采用：${entry.source}</small>` : '';
      const quantity = options.equipmentRoute ? Number(entry.quantity.toFixed(4)) : entry.quantity;
      return `<tr class="${entry.npc ? 'npc-row ' : ''}${options.equipmentRoute ? 'equipment-route-row' : ''}"><td class="label">${sourceTag}${equipmentTag}${name}${source}</td><td>${quantity}</td><td>${entry.missing ? '未获取' : money(entry.unit)}</td><td>${entry.missing ? '—' : money(entry.displayCost)}</td></tr>`;
    };
    const npcRows = priced.filter(entry => entry.pinnedNpc).map(rowHtml).join('');
    const exchangeRows = priced.filter(entry => !entry.pinnedNpc && entry.pinnedExchange).map(rowHtml).join('');
    const marketRows = priced.filter(entry => !entry.pinnedNpc && !entry.pinnedExchange && entry.pinnedMarket).map(rowHtml).join('');
    const regularRows = priced.filter(entry => !entry.pinnedNpc && !entry.pinnedExchange && !entry.pinnedMarket).map(rowHtml).join('');
    const body = priced.length
      ? (sourceSections ? `${npcHeader}${npcRows}${exchangeHeader}${exchangeRows}${marketHeader}${marketRows}${regularHeader}${regularRows}` : priced.map(rowHtml).join(''))
      : '<tr><td colspan="4" class="empty">暂无数据</td></tr>';
    const breakdown = options.equipmentFooter;
    let footer = `<tr><th colspan="3">${totalLabel}</th><th>${money(total)}</th></tr>`;
    if (breakdown) {
      const raw = rows.reduce((sum, row) => {
        sum.materialCost += Number(row.materialCost || 0);
        sum.laborCost += Number(row.laborCost || 0);
        sum.foodCost += Number(row.foodCost || 0);
        return sum;
      }, { materialCost: 0, laborCost: 0, foodCost: 0 });
      const shown = roundedEquipmentFooterCosts(raw, total);
      const status = breakdown.status;
      const estimate = !status.complete && status.canEstimate ? '（暂估）' : '';
      const partialValue = key => status.canEstimate ? money(shown[key]) : '待补价';
      footer = `<tr class="equipment-cost-footer"><th colspan="3">材料成本${estimate}</th><th>${partialValue('materialCost')}</th></tr><tr class="equipment-cost-footer"><th colspan="3">时间成本${estimate}</th><th>${partialValue('laborCost')}</th></tr><tr class="equipment-cost-footer"><th colspan="3">食药成本</th><th>${status.complete ? money(shown.foodCost) : '待补价'}</th></tr><tr class="equipment-cost-footer equipment-cost-footer-total"><th colspan="3">总成本</th><th>${status.complete ? money(shown.total) : '待补价'}</th></tr>`;
    }
    return `<div class="table-wrap history-table"><table class="ledger"><thead><tr><th>材料 / 成品</th><th>数量</th><th>单价</th><th>合价</th></tr></thead><tbody>${body}</tbody><tfoot>${footer}</tfoot></table></div>`;
  };
  const equipmentSourceShortLabel = source => {
    const value = String(source || '');
    if (value === '自制') return '自制';
    if (/采购|已记录/.test(value)) return '采购记录';
    if (/NPC/.test(value)) return 'NPC';
    if (/市场|Universalis/.test(value)) return '市场';
    return value && value !== '—' ? '其他' : '待补价';
  };
  function openEquipmentBaseMaterialDetail(bundle, uid, history = []) {
    const dialog = document.querySelector('#equipment-material-dialog');
    const content = document.querySelector('#equipment-material-content');
    const material = data.m.find(item => Number(item.uid) === Number(uid));
    if (!material) return;
    const market = marketComparisonCost(equipmentQualityMarketPrice(material, 'nq'));
    const marketNote = marketQuoteRetained(material, 'nq') ? retainedQuoteNote(marketQuoteTime(material, 'nq')) : '';
    const purchase = purchaseAverage(material);
    const records = purchaseRows(material);
    const previous = history.at(-1);
    const refresh = () => {
      const parent = document.querySelector('#bundle-detail-dialog'), scroll = parent.scrollTop;
      openBundleDetail(bundle); parent.scrollTop = scroll;
      openEquipmentBaseMaterialDetail(bundle, uid, history);
    };
    const openEntry = entry => {
      state.purchaseDetailReturn = refresh;
      dialog.close();
      openPurchase(material, entry, { fixedQuality: 'nq' });
    };
    document.querySelector('#equipment-material-meta').textContent = `装备售卖 > ${bundle.label} > 基础材料`;
    document.querySelector('#equipment-material-title').textContent = material.n;
    content.innerHTML = `<div class="modal-actions" style="justify-content:flex-start"><button type="button" class="btn secondary" data-equipment-base-back>${previous ? `返回${escapeTradeHtml(materialName(previous.uid))}明细` : '返回装备详情'}</button><button type="button" class="btn secondary" data-equipment-base-add>记录采购</button></div><div class="cards equipment-price-compare"><div class="card"><small>NQ 市场价（含税）</small><b>${market > 0 ? money(market) : '待补价'}</b>${marketNote ? `<small class="meta">${escapeTradeHtml(marketNote)}</small>` : ''}</div>${purchase > 0 ? `<div class="card"><small>采购均价</small><b>${money(purchase)}</b></div>` : ''}</div><section class="sales-history"><h3>采购记录</h3><div class="table-wrap history-table"><table class="ledger equipment-purchase-table"><thead><tr><th>日期／时间</th><th>来源</th><th>数量</th><th>单价</th><th>合价（含税）</th><th>操作</th></tr></thead><tbody>${records.map((entry, index) => `<tr><td>${escapeTradeHtml(purchaseDateLabel(entry))}</td><td>${escapeTradeHtml(purchaseSourceLabel(entry))}</td><td>${Number(entry.quantity || 0)}</td><td>${money(entry.unitPrice)}</td><td>${money(entry.total)}</td><td><button type="button" class="btn secondary" data-equipment-base-edit="${index}">编辑</button> <button type="button" class="btn secondary" data-equipment-base-delete="${index}">删除</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">暂无采购记录</td></tr>'}</tbody></table></div></section>`;
    content.querySelector('[data-equipment-base-back]').onclick = () => previous ? openEquipmentCostNode(bundle, previous.uid, previous.quality, history.slice(0, -1)) : dialog.close();
    content.querySelector('[data-equipment-base-add]').onclick = () => openEntry(null);
    content.querySelectorAll('[data-equipment-base-edit]').forEach(button => button.onclick = () => openEntry(records[Number(button.dataset.equipmentBaseEdit)]));
    content.querySelectorAll('[data-equipment-base-delete]').forEach(button => button.onclick = () => {
      const entry = records[Number(button.dataset.equipmentBaseDelete)];
      const index = purchases.indexOf(entry);
      if (index < 0 || !confirm('删除这条采购记录？删除后会重算采购均价。')) return;
      purchases.splice(index, 1); refreshNpcRecommendations(); save(); refresh();
    });
    if (!dialog.open) dialog.showModal();
  }
  function openEquipmentCostNode(bundle, uid, quality = 'nq', history = []) {
    const dialog = document.querySelector('#equipment-material-dialog');
    const content = document.querySelector('#equipment-material-content');
    const timed = equipmentTimeEnabled();
    const final = bundle.components.some(component => Number(component.item?.itemId) === Number(uid));
    if (!final && !recipeDisplayNodeFor(uid)) return openEquipmentBaseMaterialDetail(bundle, uid, history);
    let snapshot, quote;
    try {
      snapshot = equipmentSaleCostSnapshot(bundle, {}, { includeTrace: true, allowMissing: true });
      if (!final && quality === 'nq' && !snapshot.trace?.[`${uid}:nq:false`] && snapshot.trace?.[`${uid}:hq:false`]) quality = 'hq';
      quote = snapshot.trace?.[`${uid}:${quality}:${final}`];
      if (!quote && !final) quote = equipmentSaleCostSnapshot(bundle, {}, { includeTrace: true, allowMissing: true, targetItem: { uid, quality } }).finished?.[0]?.result;
    } catch (error) {
      content.innerHTML = `<button type="button" class="btn secondary" data-equipment-cost-back>返回装备详情</button><div class="status">${escapeTradeHtml(error.message || '制作明细暂不可用。')}</div>`;
      content.querySelector('[data-equipment-cost-back]').onclick = () => dialog.close();
      if (!dialog.open) dialog.showModal();
      return;
    }
    const craft = quote?.craftAlternative || quote;
    const material = data.m.find(item => Number(item.uid) === Number(uid));
    const purchases = material ? purchaseRows(material).filter(row => row.quality === quality) : [];
    const boughtCount = purchases.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const purchase = boughtCount ? purchases.reduce((sum, row) => sum + Number(row.total || 0), 0) / boughtCount : 0;
    const market = marketComparisonCost(equipmentQualityMarketPrice(material, quality));
    const marketNote = marketQuoteRetained(material, quality) ? retainedQuoteNote(marketQuoteTime(material, quality)) : '';
    const validCraft = craft && !craft.missing?.length;
    const craftTotal = (craft?.material || 0) + (craft?.labor || 0) + (craft?.food || 0);
    const previous = history.at(-1);
    const back = previous ? `返回${escapeTradeHtml(materialName(previous.uid))}明细` : '返回装备详情';
    document.querySelector('#equipment-material-meta').textContent = `装备售卖 > ${bundle.label} > 制作明细`;
    document.querySelector('#equipment-material-title').textContent = `${materialName(uid)} ${quality.toUpperCase()} 成本明细`;
    const grade = String(bundle.id).split('-')[0], scheme = equipmentSchemeFor(grade);
    const macro = equipmentMacroFor(grade, scheme, uid, quality, final);
    const output = Math.max(1, Number(craft?.output || 1));
    const batchSeconds = Number(craft?.ownSeconds || 0) * output;
    const batchMaterials = (craft?.inputs || []).reduce((sum, input) => sum + input.amount * input.unitCost, 0);
    const batchLabor = Number(craft?.ownLabor || 0) * output;
    const batchFood = Number(craft?.ownFood || 0) * output;
    const batchTotal = batchMaterials + batchLabor + batchFood;
    const sourceCell = source => `<span title="${escapeTradeHtml(source || '待补价')}">${equipmentSourceShortLabel(source)}</span>`;
    const ingredientRows = (craft?.inputs || []).map(input => `<tr><td class="label"><button type="button" class="bundle-link" data-equipment-child="${input.uid}" data-equipment-quality="${input.quality}">${itemLabelMarkup(input.uid, materialName(input.uid), { hq: input.quality === 'hq' })}</button></td><td>${input.quality.toUpperCase()}</td><td>${input.amount}</td><td>${input.unitCost > 0 ? money(input.unitCost) : '待补价'}</td><td>${input.unitCost > 0 ? money(input.amount * input.unitCost) : '—'}</td><td>${sourceCell(input.source)}</td></tr>`).join('');
    const timeRow = timed && batchSeconds > 0 ? `<tr><td class="label">时间成本</td><td>—</td><td><button type="button" class="bundle-link" data-equipment-macro-toggle aria-expanded="false" aria-label="${Number(batchSeconds.toFixed(3))} 秒，点击查看制作宏" title="点击查看制作宏">${Number(batchSeconds.toFixed(3))} 秒</button></td><td title="合价按时薪 ${money(timeCostSettings.hourlyRate)}／小时精确计算">${money(Number(timeCostSettings.hourlyRate || 0) / 3600)}／秒</td><td>${money(batchLabor)}</td><td>人工</td></tr>` : '';
    const foodNames = { steak: 'HQ 犎牛牛排', medicine: 'HQ 魔匠药液', tea: 'NQ 高山茶' };
    const foodRows = timed ? (craft?.foodCharges || []).map(charge => `<tr><td class="label">${foodNames[charge.kind] || '食药'}</td><td>—</td><td>${Number(charge.quantity.toFixed(4))} 份</td><td>${charge.unitPrice > 0 ? money(charge.unitPrice) : '待补价'}</td><td>${charge.unitPrice > 0 ? money(charge.quantity * charge.unitPrice) : '—'}</td><td>${sourceCell(charge.source)}</td></tr>`).join('') : '';
    const macroDetails = macro.scripts.length
      ? macro.scripts.map((script, index) => `<section><strong>宏 ${index + 1}</strong><pre>${escapeTradeHtml(script)}</pre></section>`).join('')
      : macro.simple && quality === 'nq' ? '<p>简易制作：按每小时 999 次计时，每次约 3.604 秒；没有专用宏。</p>' : '<p>该品质的专用宏尚未收录。</p>';
    const chosen = kind => quote?.sourceKind === kind ? '<small class="meta">本次采用</small>' : '';
    content.innerHTML = `<div class="modal-actions" style="justify-content:flex-start"><button type="button" class="btn secondary" data-equipment-cost-back>${back}</button>${!final ? `<button type="button" class="btn secondary" data-equipment-cost-switch="${quality === 'hq' ? 'nq' : 'hq'}">查看${quality === 'hq' ? 'NQ' : 'HQ'} 方案</button><button type="button" class="btn secondary" data-equipment-cost-purchase>记录采购</button>` : ''}${craftSimulatorLink(recipeDisplayNodeFor(uid)?.id)}</div><div class="cards equipment-price-compare"><div class="card"><small title="${escapeTradeHtml(marketQuoteExplanation(material, quality))}">${quality.toUpperCase()} 市场参考价（含税）</small><b>${market > 0 ? money(market) : '待补价'}</b>${marketNote ? `<small class="meta">${escapeTradeHtml(marketNote)}</small>` : ''}${chosen('market')}</div><div class="card"><small>每件自制总价</small><b>${validCraft ? money(craftTotal) : '待补价'}</b>${chosen('craft')}</div>${purchase > 0 ? `<div class="card"><small>${quality.toUpperCase()} 采购均价</small><b>${money(purchase)}</b>${chosen('recorded')}</div>` : ''}</div>${craft?.missing?.length ? `<div class="status">自制缺项：${escapeTradeHtml([...new Set(craft.missing)].join('、'))}。</div>` : ''}${craft?.inputs?.length ? `<section class="sales-history"><h3>本批制作明细 · 产出 ${output} 个</h3><div class="table-wrap history-table"><table class="ledger equipment-craft-table"><colgroup><col><col style="width:65px"><col style="width:95px"><col style="width:110px"><col style="width:110px"><col style="width:92px"></colgroup><thead><tr><th>材料／费用</th><th>品质</th><th>用量</th><th>单价</th><th>合价</th><th>来源</th></tr></thead><tbody>${ingredientRows}${timeRow}${foodRows}</tbody><tfoot><tr><th colspan="4">本批合价（产出 ${output} 个）</th><th>${validCraft ? money(batchTotal) : '待补价'}</th><th></th></tr><tr><th colspan="4">每件自制总价</th><th>${validCraft ? money(craftTotal) : '待补价'}</th><th></th></tr></tfoot></table></div>${timeRow ? `<div class="equipment-macro-details" data-equipment-macro-details hidden>${macroDetails}</div>` : ''}</section>` : '<div class="note">该物品没有可展示的制作配方。</div>'}`;
    content.querySelector('[data-equipment-macro-toggle]')?.addEventListener('click', event => {
      const details = content.querySelector('[data-equipment-macro-details]');
      details.hidden = !details.hidden;
      event.currentTarget.setAttribute('aria-expanded', String(!details.hidden));
    });
    content.querySelector('[data-equipment-cost-back]').onclick = () => previous ? openEquipmentCostNode(bundle, previous.uid, previous.quality, history.slice(0, -1)) : dialog.close();
    content.querySelector('[data-equipment-cost-switch]')?.addEventListener('click', event => openEquipmentCostNode(bundle, uid, event.currentTarget.dataset.equipmentCostSwitch, history));
    content.querySelector('[data-equipment-cost-purchase]')?.addEventListener('click', () => {
      if (!material) return;
      const parent = document.querySelector('#bundle-detail-dialog');
      const parentScroll = parent.scrollTop;
      state.purchaseDetailReturn = () => {
        openBundleDetail(bundle);
        parent.scrollTop = parentScroll;
        openEquipmentCostNode(bundle, uid, quality, history);
      };
      dialog.close();
      openPurchase(material, null, { detailQuality: 'hq' });
    });
    content.querySelectorAll('[data-equipment-child]').forEach(button => button.onclick = () => openEquipmentCostNode(bundle, Number(button.dataset.equipmentChild), button.dataset.equipmentQuality, [...history, { uid, quality }]));
    if (!dialog.open) dialog.showModal();
  }
  const equipmentCostSummaryState = snapshot => {
    const missing = snapshot?.missing || [];
    const foodNames = new Set(['HQ 犎牛牛排', 'HQ 魔匠药液', 'NQ 高山茶']);
    const foodMissing = missing.filter(name => foodNames.has(name));
    const complete = Boolean(snapshot && !missing.length);
    return { missing, foodMissing, complete, canEstimate: complete || Boolean(snapshot && missing.length && missing.length === foodMissing.length) };
  };
  function openBundleDetail(bundle) {
    state.openEquipmentBundle = bundle;
    const timed = equipmentTimeEnabled();
    let snapshot = null, snapshotError = '';
    try { snapshot = equipmentSaleCostSnapshot(bundle, {}, { includeTrace: true, allowMissing: true }); }
    catch (error) { snapshotError = error.message || '无法计算当前装备成本。'; }
    const history = data.l.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.type === '出售' && entry.bundleId === bundle.id);
    document.querySelector('#bundle-detail-meta').textContent = `装备售卖 > ${bundle.group} > ${bundle.label}`;
    document.querySelector('#bundle-detail-title').textContent = `${bundle.label}装备详情`;
    const incomplete = bundle.components.filter(component => component.item && !hasCompleteBaseRecipe(component.item)).map(component => component.item.n);
    const rows = snapshot?.selectedRows || { finished: [], direct: [], basic: [] };
    const costOptions = { reconcile: true, equipmentDrilldown: true, equipmentRoute: true };
    const summaryState = equipmentCostSummaryState(snapshot);
    const costValue = value => summaryState.canEstimate ? money(value) : '待补价';
    const estimateLabel = summaryState.complete ? '' : summaryState.canEstimate ? '（暂估）' : '';
    const summaryIssue = snapshotError || (summaryState.missing.length ? `缺项：${summaryState.missing.join('、')}。${summaryState.canEstimate ? '材料与人工为当前路线的暂估，补价后会重新选择来源。' : '补齐后才能计算完整成本。'}` : '');
    const issueMarkup = summaryIssue ? `<div class="status">${escapeTradeHtml(summaryIssue)}${state.foodRefreshError ? ` ${escapeTradeHtml(state.foodRefreshError)}。` : ''}${summaryState.foodMissing.length ? ` <button type="button" class="btn secondary" data-equipment-food-refresh ${state.foodRefreshing ? 'disabled' : ''}>${state.foodRefreshing ? '正在刷新食药…' : '刷新缺价食药'}</button>` : ''}</div>` : '';
    const costSummary = timed
      ? `<section class="sales-history equipment-cost-summary"><h3>装备制作成本构成</h3><div class="sub">按本次实际采用的来源估算；与出售确认使用同一计算结果。</div>${issueMarkup}<div class="cards"><div class="card"><small>本次采用材料成本${estimateLabel}</small><b>${costValue(snapshot?.materialCost)}</b></div><div class="card"><small>半成品人工${estimateLabel}</small><b>${costValue((snapshot?.laborCost || 0) - (snapshot?.finishedLaborCost || 0))}</b></div><div class="card"><small>成品人工${estimateLabel}</small><b>${costValue(snapshot?.finishedLaborCost)}</b></div><div class="card"><small>食药</small><b>${summaryState.complete ? money(snapshot.foodCost) : '待补价'}</b></div><div class="card"><small>预计总成本</small><b>${summaryState.complete ? money(snapshot.total) : '待补价'}</b></div></div></section>`
      : `<section class="sales-history equipment-cost-summary"><h3>装备制作成本构成</h3>${issueMarkup}<div class="cards"><div class="card"><small>本次采用材料成本${estimateLabel}</small><b>${costValue(snapshot?.materialCost)}</b></div></div></section>`;
    const rowTotal = section => rows[section].reduce((sum, row) => sum + row.cost, 0);
    const footerOptions = timed ? { equipmentFooter: { status: summaryState } } : {};
    document.querySelector('#bundle-detail-content').innerHTML = `${incomplete.length ? `<div class="status">基础配方不完整：${incomplete.join('、')}。出售前需补齐配方。</div>` : ''}${snapshotError || snapshot?.missing?.length ? `<div class="status">${escapeTradeHtml(snapshotError || '缺少当前材料价格或制作资料：' + snapshot.missing.join('、'))}；补齐后才可出售。</div>` : ''}<div class="detail-columns"><section class="detail-column"><h3>成品清单</h3>${costTable(rows.finished, '成品预计总成本', snapshot?.total || 0, { ...costOptions, ...footerOptions, finished: true })}</section><section class="detail-column"><h3>制作素材：直接</h3>${costTable(rows.direct, '直接素材采用成本', rowTotal('direct'), { ...costOptions, ...footerOptions })}</section><section class="detail-column"><h3>制作素材：基础</h3>${costTable(rows.basic, '终端材料成本', rowTotal('basic'), costOptions)}</section></div>${costSummary}<section class="sales-history"><div class="history-head"><div><h3>历史销售记录</h3><div class="sub">新增与删除记录都会同步回写该职业 / 分项的成品库存。</div></div></div><form id="detail-sale-form" class="history-form"><label>销售日期<input id="detail-sale-date" type="date" value="${today()}"></label><label>数量<input id="detail-sale-quantity" type="number" min="1" max="${inventory(bundle)}" value="1"></label><label>成交单价<input id="detail-sale-price" type="number" min="0" step="any" value="${salePriceInputValue(bundle)}" placeholder="请填写实际成交单价" required></label><button class="btn" ${inventory(bundle) ? '' : 'disabled'}>+ 新增销售记录</button></form><div class="table-wrap history-table"><table class="ledger"><thead><tr><th>日期</th><th>数量</th><th>成交额</th><th>销售成本</th><th>利润</th><th></th></tr></thead><tbody>${history.map(({ entry, index }) => `<tr><td>${entry.date}</td><td>${entry.q}</td><td>${money(entry.amount)}</td><td>${money(entry.cost)}</td><td class="profit">${money(entry.profit)}</td><td><button class="btn secondary" data-delete-sale="${index}">删除</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">暂无销售记录</td></tr>'}</tbody></table></div></section>`;
    document.querySelectorAll('[data-equipment-cost-detail]').forEach(button => button.onclick = () => openEquipmentCostNode(bundle, Number(button.dataset.equipmentCostDetail), button.dataset.equipmentCostQuality, []));
    document.querySelector('[data-equipment-food-refresh]')?.addEventListener('click', async event => {
      event.currentTarget.disabled = true;
      await refreshEquipmentFoodMarket(summaryState.foodMissing);
    });
    document.querySelectorAll('#bundle-detail-content .status').forEach(status => {
      if (status.textContent.includes('不可制作入账')) status.textContent = status.textContent.replace('该套装不可制作入账。', '入库仅记录数量；出售前仍需补齐配方。');
      if (status.textContent.includes('后再制作')) status.textContent = status.textContent.replace('后再制作。', '后再出售。');
    });
    document.querySelector('#detail-sale-form').onsubmit = event => {
      event.preventDefault();
      try {
        commitEquipmentLedgerChange(() => sell(bundle, Number(document.querySelector('#detail-sale-price').value || 0), document.querySelector('#detail-sale-date').value || today(), Number(document.querySelector('#detail-sale-quantity').value || 1), 'manual-sale', saleFoodOverrides(event.currentTarget)));
        refreshBundleDetail(bundle);
      } catch (error) { alert(error.message || '新增销售记录失败。'); }
    };
    prepareEquipmentSaleForm(document.querySelector('#detail-sale-form'), bundle);
    document.querySelectorAll('[data-delete-sale]').forEach(button => button.onclick = () => {
      const log = data.l[Number(button.dataset.deleteSale)];
      if (!log || log.bundleId !== bundle.id) return;
      try {
        commitEquipmentLedgerChange(() => {
          restoreSaleLog(log);
          data.l.splice(Number(button.dataset.deleteSale), 1);
        });
        refreshBundleDetail(bundle);
      } catch (error) { alert(error.message || '删除销售记录失败。'); }
    });
    if (!document.querySelector('#bundle-detail-dialog').open) document.querySelector('#bundle-detail-dialog').showModal();
  }
  function refreshOpenEquipmentDetailFromMarket() {
    const dialog = document.querySelector('#bundle-detail-dialog'), bundle = state.openEquipmentBundle;
    if (state.page !== 'equipment' || !dialog?.open || !bundle) return;
    const scrollTop = dialog.scrollTop;
    const selectors = ['#detail-sale-date', '#detail-sale-quantity', '#detail-sale-price', '.sale-steak-override', '.sale-medicine-override', '.sale-tea-override'];
    const values = selectors.map(selector => [selector, document.querySelector(`#detail-sale-form ${selector}`)?.value]);
    openBundleDetail(bundle);
    values.forEach(([selector, value]) => { const input = document.querySelector(`#detail-sale-form ${selector}`); if (input && value !== undefined) input.value = value; });
    dialog.scrollTop = scrollTop;
  }
  const refreshBundleDetail = bundle => {
    document.querySelector('#bundle-detail-dialog').close();
    render();
    openBundleDetail(bundle);
  };

  function commitEquipmentLedgerChange(applyChange) {
    const previousStock = data.p, previousLogs = data.l;
    data.p = structuredClone(previousStock);
    data.l = previousLogs.slice();
    try {
      applyChange();
      saveEquipmentLedger();
    } catch (error) {
      data.p = previousStock;
      data.l = previousLogs;
      if (error.name === 'QuotaExceededError') throw new Error('浏览器本地存储空间不足，本次库存和流水未写入。可在「数据与更新」导出账本。');
      throw error;
    }
  }
  function craftPlan(bundle) {
    const recipeCosts = bundle.components.filter(component => component.item).map(component => ({ id: component.item.id, qty: Number(component.qty || 1), cost: 0 }));
    if (!recipeCosts.length) throw new Error('套装中没有可入库的成品。');
    return { recipeCosts, cost: 0 };
  }
  function craft(bundle) {
    const plan = craftPlan(bundle);
    plan.recipeCosts.forEach(entry => {
      const value = stock(entry.id);
      value.q += entry.qty; value.v += entry.cost; value.made = (value.made || 0) + entry.qty;
      data.p[entry.id] = value;
    });
    data.l.unshift({ date: today(), type: '制作', item: bundle.label, q: 1, amount: 0, cost: 0, autoKind: 'craft', bundleId: bundle.id, recipeCosts: plan.recipeCosts, costBasis: 'quantity-only' });
  }
  function undoCraft(bundle) {
    const logIndex = data.l.findIndex(entry => isCraftLog(entry) && (entry.bundleId === bundle.id || (entry.legacyMigration && entry.recipeCosts?.some(cost => bundle.components.some(component => component.item?.id === cost.id)))));
    if (logIndex < 0) throw new Error('没有可撤销的自动制作记录。');
    const log = data.l[logIndex];
    if (log.recipeCosts.some(entry => stock(entry.id).q < (entry.qty || 1))) throw new Error('已有成品售出，不能撤销这次制作。');
    log.recipeCosts.forEach(entry => {
      const value = stock(entry.id);
      const entryQty = entry.qty || 1;
      value.q -= entryQty; value.v -= entry.cost; value.made = Math.max(0, (value.made || 0) - entryQty);
      data.p[entry.id] = value;
    });
    data.l.splice(logIndex, 1);
  }
  function sell(bundle, customPrice, saleDate = today(), quantity = 1, autoKind = 'sale', overrides = {}) {
    quantity = Math.max(1, Number(quantity) || 1);
    customPrice = Number(customPrice || 0);
    if (!(customPrice > 0)) throw new Error('请填写大于 0 的实际成交单价。');
    if (inventory(bundle) < quantity) throw new Error('库存不足，不能售卖。');
    const costSnapshot = equipmentSaleCostSnapshot(bundle, overrides);
    const recipeCosts = bundle.components.map(component => {
      const value = stock(component.item.id), componentQty = component.qty * quantity;
      return { id: component.item.id, qty: componentQty, cost: value.v / value.q * componentQty };
    });
    const cost = costSnapshot.total * quantity, amount = customPrice * quantity;
    recipeCosts.forEach(entry => {
      const value = stock(entry.id);
      value.q -= entry.qty; value.v -= entry.cost; value.sold = (value.sold || 0) + entry.qty;
      data.p[entry.id] = value;
    });
    data.l.unshift({ date: saleDate, type: '出售', item: bundle.label, q: quantity, amount, cost, profit: amount - cost, autoKind, bundleId: bundle.id, recipeCosts,
      costBasis: 'sale-time-current', unitCostSnapshot: costSnapshot.total, materialCost: costSnapshot.materialCost * quantity,
      laborCost: costSnapshot.laborCost * quantity, foodCost: costSnapshot.foodCost * quantity, costSnapshot });
  }
  function prepareEquipmentSaleForm(form, bundle) {
    form.querySelector('.sale-food-fields')?.remove();
    if (!equipmentTimeEnabled()) return;
    const grade = String(bundle?.id || state.type).split('-')[0];
    const scheme = equipmentSchemeFor(grade);
    const steak = foodPriceCandidates(saleTimeFoodIds.steak), medicine = foodPriceCandidates(saleTimeFoodIds.medicine);
    const tea = grade === '750' ? foodPriceCandidates(saleTimeFoodIds.tea, 'nq') : null;
    const details = (prices, quality = 'HQ') => `${quality} 采购 ${prices.purchase ? money(prices.purchase) : '—'} · ${quality} 市场 ${prices.market ? money(prices.market) : '—'} · 自制材料 ${prices.craft ? money(prices.craft) : '—'}`;
    let padding = '';
    if (bundle && grade === '750') {
      try {
        const snapshot = equipmentSaleCostSnapshot(bundle);
        const names = new Map();
        snapshot.hqPadding.forEach(item => {
          const key = `${item.itemId}:${item.source}:${item.unitCost}`;
          const current = names.get(key) || { ...item, quantity: 0 };
          current.quantity += item.quantity; names.set(key, current);
        });
        padding = `<div class="sub">本次 HQ 垫料（按有效总成本择低）：${[...names.values()].map(item => `${escapeTradeHtml(item.name)} × ${item.quantity}（${escapeTradeHtml(item.source)}，${money(item.unitCost)}／个）`).join('、') || '无'}</div>`;
      } catch (_) { padding = '<div class="sub">HQ 垫料明细将在材料与食药价格补齐后显示。</div>'; }
    }
    const target = form.querySelector('.modal-actions') || form.querySelector('button[type="submit"]') || form.lastElementChild;
    target.insertAdjacentHTML('beforebegin', `<div class="sale-food-fields"><div class="sub">${grade} 使用${scheme === 2 ? '方案二·（半）豪华' : '方案一·丐版'}；食药自动择低。自制价仅含配方材料，不含食药制作时间。</div>${padding}<label>HQ 犎牛牛排本次覆盖价（可留空）<input class="sale-steak-override" type="number" min="0" step="any" placeholder="自动择低"><small>${details(steak)}</small></label><label>HQ 魔匠药液本次覆盖价（可留空）<input class="sale-medicine-override" type="number" min="0" step="any" placeholder="自动择低"><small>${details(medicine)}</small></label>${tea ? `<label>NQ 高山茶本次覆盖价（可留空）<input class="sale-tea-override" type="number" min="0" step="any" placeholder="自动择低"><small>${details(tea, 'NQ')}</small></label>` : ''}</div>`);
  }
  const saleFoodOverrides = form => ({ steakPrice: Number(form.querySelector('.sale-steak-override')?.value || 0), medicinePrice: Number(form.querySelector('.sale-medicine-override')?.value || 0), teaPrice: Number(form.querySelector('.sale-tea-override')?.value || 0) });
  function restoreSaleLog(log) {
    (log.recipeCosts || []).forEach(entry => {
      const value = stock(entry.id);
      const entryQty = entry.qty || Number(log.q) || 1;
      value.q += entryQty; value.v += entry.cost; value.sold = Math.max(0, (value.sold || 0) - entryQty);
      data.p[entry.id] = value;
    });
  }
  function undoSale(bundle) {
    const logIndex = data.l.findIndex(entry => entry.autoKind === 'sale' && entry.bundleId === bundle.id);
    if (logIndex < 0) throw new Error('没有可撤销的自动售卖记录。');
    const log = data.l[logIndex];
    restoreSaleLog(log);
    data.l.splice(logIndex, 1);
  }
  function openAutoSaleConfirm(bundle) {
    state.pendingAutoSale = bundle.id;
    const price = priceFor(bundle);
    let preview, previewError = ''; try { preview = equipmentSaleCostSnapshot(bundle); } catch (error) { previewError = error.message || '成本暂不可计算'; }
    const cost = preview?.total ?? unitCost(bundle);
    document.querySelector('#auto-sale-price').value = salePriceInputValue(bundle);
    document.querySelector('#auto-sale-price').placeholder = '请填写实际成交单价';
    document.querySelector('#auto-sale-summary').innerHTML = `<b>${bundle.label}</b><div class="meta" style="margin-top:8px">出售 1 套；${Number(price) > 0 ? '已填入套装价，确认前可以修改成交价。' : '套装价为 0，请填写实际成交单价。'}</div><div style="margin-top:10px">建议售价 ${money(price)} · ${equipmentTimeEnabled() ? '材料、人工与食药预计成本' : '当前材料成本'} ${preview ? money(cost) : '待补价'} · 预计利润（按建议售价）${preview ? money(price - cost) : '—'} · 当前库存 ${inventory(bundle)}</div>${equipmentTimeEnabled() && previewError ? `<div class="status">${escapeTradeHtml(previewError)}</div>` : ''}`;
    prepareEquipmentSaleForm(document.querySelector('#auto-sale-form'), bundle);
    document.querySelector('#auto-sale-dialog').showModal();
  }
  function changeBundle(action, bundle) {
    try {
      if (action === 'sale-plus') return openAutoSaleConfirm(bundle);
      commitEquipmentLedgerChange(() => {
        if (action === 'craft-plus') craft(bundle);
        if (action === 'craft-minus') undoCraft(bundle);
        if (action === 'sale-minus') undoSale(bundle);
      });
      render();
    } catch (error) { alert(error.message || '操作失败。'); }
  }
  function editPrice(bundle) {
    state.editingPriceKey = bundle.priceKey;
    document.querySelector('#single-price-title').textContent = '调整' + bundle.label + '价格';
    document.querySelector('#single-price-value').value = priceFor(bundle) || '';
    document.querySelector('#single-price-dialog').showModal();
  }
  // 普通账本保存也会落盘默认时间设置；只有用户保存过此表单才锁定时薪。
  let hourlyHasBeenSaved = savedTimeCostSettings.hourlyRateLocked === true
    || (savedTimeCostSettings.hourlyRateLocked == null && Number(savedTimeCostSettings.hourlyRate) > 0);
  let hourlyBeforeEdit = Number(timeCostSettings.hourlyRate) || 0;
  let timeCostSchemeDraft = {};
  let timeCostGradeDraft = {};
  const renderTimeFoodPrices = () => {
    const root = document.querySelector('#time-food-prices');
    const foods = [[44091, 'HQ 犎牛牛排', 'hq'], [44169, 'HQ 魔匠药液', 'hq'], [36060, 'NQ 高山茶', 'nq']];
    root.innerHTML = '<div class="time-cost-food-heading">食药自动选择最低有效价 <small>悬停查看价格 · 右击记录采购</small></div>' + foods.map(([uid, name, quality]) => {
      const prices = foodPriceCandidates(uid, quality), chosen = chosenFoodPrice(uid, 0, quality);
      return `<button type="button" class="time-cost-food" data-time-food-purchase="${uid}" data-time-food-quality="${quality}" aria-label="${name}，悬停查看价格，右击记录采购">${itemIconMarkup(uid)}<span>${name}</span><span class="time-cost-food-tooltip" role="tooltip">采购均价：${prices.purchase ? money(prices.purchase) : '—'}<br>市场参考价：${prices.market ? money(prices.market) : '—'}<br>制作价：${prices.craft ? money(prices.craft) : '—'}<br>自动采用：${chosen.price ? `${money(chosen.price)}（${chosen.source}）` : '待补价'}</span></button>`;
    }).join('');
    root.querySelectorAll('[data-time-food-purchase]').forEach(button => {
      const openFoodPurchase = event => {
        event.preventDefault();
        const material = data.m.find(row => Number(row.uid) === Number(button.dataset.timeFoodPurchase));
        if (!material) return alert('未找到该食药，请重新打开设置。');
        openPurchase(material);
        document.querySelector('#purchase-quality').value = button.dataset.timeFoodQuality;
      };
      button.oncontextmenu = openFoodPurchase;
      button.onkeydown = event => { if (event.key === 'F10' && event.shiftKey) openFoodPurchase(event); };
    });
  };
  const renderTimeCostSchemeRows = () => {
    const root = document.querySelector('#time-cost-equipment-schemes');
    root.innerHTML = [['combat', '战职装备'], ['gathering', '生产采集装备']].map(([category, label]) => {
      const grades = availableEquipmentGrades(category), selectedId = timeCostGradeDraft[category];
      return `<div class="time-cost-scheme-row"><strong>${label}</strong><select data-time-grade="${category}" aria-label="${label}品级">${grades.map(grade => `<option value="${grade.id}" ${selectedId === grade.id ? 'selected' : ''}>${grade.label}</option>`).join('')}</select><select data-time-scheme="${category}" aria-label="${label}装备方案"><option value="1">丐版</option><option value="2">半豪华</option></select><a class="btn secondary time-cost-guide" href="${timeCostGuideUrl}" target="_blank" rel="noopener noreferrer">查看攻略</a></div>`;
    }).join('');
    root.querySelectorAll('[data-time-grade]').forEach(select => select.onchange = () => {
      const category = select.dataset.timeGrade;
      const schemeSelect = root.querySelector(`[data-time-scheme="${category}"]`);
      const previous = timeCostGradeDraft[category];
      if (previous) timeCostSchemeDraft[previous] = Number(schemeSelect.value) === 2 ? 2 : 1;
      timeCostGradeDraft[category] = select.value;
      schemeSelect.value = String(Number(timeCostSchemeDraft[select.value]) === 2 ? 2 : 1);
    });
    root.querySelectorAll('[data-time-scheme]').forEach(select => {
      const grade = timeCostGradeDraft[select.dataset.timeScheme];
      select.value = String(Number(timeCostSchemeDraft[grade]) === 2 ? 2 : 1);
      select.onchange = () => { const active = timeCostGradeDraft[select.dataset.timeScheme]; if (active) timeCostSchemeDraft[active] = Number(select.value) === 2 ? 2 : 1; };
    });
  };
  const lockHourlyRate = (restore = false) => {
    const input = document.querySelector('#time-cost-hourly');
    if (restore) input.value = String(hourlyBeforeEdit);
    const value = Number(input.value);
    if (!restore && (input.value.trim() === '' || !Number.isFinite(value) || value < 0)) {
      input.setCustomValidity('时薪必须为非负数。'); input.reportValidity(); input.focus(); return false;
    }
    input.setCustomValidity(''); input.value = String(value); input.readOnly = true;
    input.classList.add('is-locked');
    document.querySelector('#time-cost-hourly-hint').textContent = '已锁定；双击数值可重新编辑';
    return true;
  };
  const renderTimeCostSettings = () => {
    const form = document.querySelector('#time-cost-form');
    form.querySelector('#time-cost-enabled').checked = Boolean(timeCostSettings.enabled);
    form.querySelector('#time-cost-equipment-enabled').checked = timeCostSettings.equipmentEnabled !== false;
    form.querySelector('#time-cost-submarine-enabled').checked = timeCostSettings.submarineEnabled !== false;
    form.querySelector('#time-cost-craft-scrip-enabled').checked = Boolean(timeCostSettings.craftScripEnabled);
    const hourly = form.querySelector('#time-cost-hourly');
    hourly.value = String(Number(timeCostSettings.hourlyRate) || 0);
    hourlyBeforeEdit = Number(hourly.value);
    hourly.readOnly = hourlyHasBeenSaved;
    hourly.classList.toggle('is-locked', hourlyHasBeenSaved);
    form.querySelector('#time-cost-hourly-hint').textContent = hourlyHasBeenSaved ? '已锁定；双击数值可重新编辑' : '输入后锁定；双击数值可重新编辑';
    hourly.ondblclick = () => { hourlyBeforeEdit = Number(hourly.value); hourly.readOnly = false; hourly.classList.remove('is-locked'); hourly.select(); form.querySelector('#time-cost-hourly-hint').textContent = '编辑中：按 Enter 或离开输入框锁定，Esc 取消'; };
    hourly.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); lockHourlyRate(); } else if (event.key === 'Escape' && !hourly.readOnly) { event.preventDefault(); lockHourlyRate(true); } };
    hourly.onblur = () => { if (!hourly.readOnly) lockHourlyRate(); };
    form.querySelector('#time-cost-equipment-intermediate').checked = Boolean(timeCostSettings.equipmentIntermediate);
    form.querySelector('#time-cost-equipment-final').checked = Boolean(timeCostSettings.equipmentFinal);
    form.querySelector('#time-cost-submarine-intermediate').checked = Boolean(timeCostSettings.submarineIntermediate);
    form.querySelector('#time-cost-submarine-workshop').checked = Boolean(timeCostSettings.submarineWorkshop);
    form.querySelector('#time-cost-submarine-workshop-seconds').value = Number(timeCostSettings.submarineWorkshopSeconds) || 0;
    form.querySelector('#time-cost-submarine-workshop').onchange = event => { form.querySelector('.time-cost-workshop-row').hidden = !event.currentTarget.checked; };
    form.querySelector('.time-cost-workshop-row').hidden = !timeCostSettings.submarineWorkshop;
    timeCostSchemeDraft = { ...timeCostSettings.equipmentSchemes };
    timeCostGradeDraft = { combat: selectedEquipmentGrade('combat')?.id, gathering: selectedEquipmentGrade('gathering')?.id };
    renderTimeCostSchemeRows(); renderTimeFoodPrices();
    form.querySelector('.time-cost-dialog-body').scrollTop = 0;
    const macroToggle = form.querySelector('#time-cost-scrip-macro-toggle');
    const macroPanel = form.querySelector('#time-cost-scrip-macro');
    macroPanel.textContent = craftScripMacros.orange[44232].scripts.join('\n\n');
    const setMacroExpanded = expanded => {
      macroPanel.hidden = !expanded;
      macroToggle.textContent = expanded ? '收起宏' : '查看宏';
      macroToggle.setAttribute('aria-expanded', String(expanded));
    };
    setMacroExpanded(false);
    macroToggle.onclick = () => {
      setMacroExpanded(macroPanel.hidden);
      if (!macroPanel.hidden) macroPanel.scrollIntoView({ block: 'nearest' });
    };
    form.querySelectorAll('[data-time-section]').forEach(button => {
      const panel = form.querySelector(`#time-cost-${button.dataset.timeSection}-panel`);
      const expanded = button.dataset.timeSection === 'equipment';
      panel.hidden = !expanded; button.setAttribute('aria-expanded', String(expanded));
      button.onclick = () => { panel.hidden = !panel.hidden; button.setAttribute('aria-expanded', String(!panel.hidden)); };
    });
  };
  document.querySelector('#purchase-dialog').addEventListener('close', () => {
    if (document.querySelector('#time-cost-dialog').open) renderTimeFoodPrices();
    const returnToDetail = state.purchaseDetailReturn;
    state.purchaseDetailReturn = null;
    if (returnToDetail) returnToDetail();
  });
  document.querySelector('#time-cost-toggle').onclick = () => { renderTimeCostSettings(); document.querySelector('#time-cost-dialog').showModal(); };
  document.querySelector('#time-cost-form').onsubmit = event => {
    event.preventDefault();
    const hourly = document.querySelector('#time-cost-hourly');
    if (!hourly.readOnly && !lockHourlyRate()) return;
    const hourlyRate = Number(hourly.value);
    const workshopSeconds = Number(document.querySelector('#time-cost-submarine-workshop-seconds').value);
    const workshop = document.querySelector('#time-cost-submarine-workshop').checked;
    if (!Number.isFinite(hourlyRate) || hourlyRate < 0) return alert('时薪必须为非负数。');
    if (!Number.isFinite(workshopSeconds) || workshopSeconds < 0 || (workshop && !(workshopSeconds > 0))) return alert('启用工房交纳时间时，请填写大于 0 的每部件秒数。');
    document.querySelectorAll('[data-time-scheme]').forEach(select => { const grade = timeCostGradeDraft[select.dataset.timeScheme]; if (grade) timeCostSchemeDraft[grade] = Number(select.value) === 2 ? 2 : 1; });
    const nextSettings = { ...timeCostSettings,
      enabled: document.querySelector('#time-cost-enabled').checked, hourlyRate, hourlyRateLocked: true,
      equipmentEnabled: document.querySelector('#time-cost-equipment-enabled').checked,
      submarineEnabled: document.querySelector('#time-cost-submarine-enabled').checked,
      craftScripEnabled: document.querySelector('#time-cost-craft-scrip-enabled').checked,
      equipmentSchemes: { ...timeCostSchemeDraft }, equipmentScheme: Number(timeCostSchemeDraft['770']) === 2 ? 2 : 1,
      equipmentIntermediate: document.querySelector('#time-cost-equipment-intermediate').checked,
      equipmentFinal: document.querySelector('#time-cost-equipment-final').checked,
      submarineIntermediate: document.querySelector('#time-cost-submarine-intermediate').checked,
      submarineWorkshop: workshop, submarineWorkshopSeconds: workshopSeconds
    };
    try { localStorage.setItem(timeCostStorageKey, JSON.stringify(nextSettings)); }
    catch { alert('时间成本设置未保存，浏览器无法写入本地存储。'); return; }
    Object.entries(timeCostGradeDraft).forEach(([category, grade]) => setSelectedEquipmentGrade(category, grade));
    Object.assign(timeCostSettings, nextSettings);
    hourlyHasBeenSaved = true;
    invalidatePlans(); invalidateNpcMaterials();
    document.querySelector('#time-cost-dialog').close(); render();
  };
  function openPriceTemplate() {
    const rows = ledgerRows(state.type);
    const current = part => priceFor(rows.find(item => item.pricePart === part) || { priceKey: '' });
    const combat = state.type === '770';
    document.querySelector('#price-template-title').textContent = combat ? '统一调整战职套装价格' : '统一调整生产采集套装价格';
    document.querySelector('#price-total-label').firstChild.textContent = combat ? '套装总价（含武器）' : '套装总价（含主副手）';
    document.querySelector('#price-weapon-label').firstChild.textContent = combat ? '武器价格' : '主副手价格';
    document.querySelector('#price-template-total').value = current('total') || '';
    document.querySelector('#price-template-armor').value = current('armor') || '';
    document.querySelector('#price-template-accessory').value = current('accessory') || '';
    document.querySelector('#price-template-weapon').value = prices[`${state.type}-template-weapon`] || '';
    document.querySelector('#price-template-dialog').showModal();
  }
  document.querySelector('#price-template-form').onsubmit = event => {
    event.preventDefault();
    const values = {
      total: Math.max(0, Number(document.querySelector('#price-template-total').value || 0)),
      armor: Math.max(0, Number(document.querySelector('#price-template-armor').value || 0)),
      accessory: Math.max(0, Number(document.querySelector('#price-template-accessory').value || 0)),
      weapon: Math.max(0, Number(document.querySelector('#price-template-weapon').value || 0))
    };
    ledgerRows(state.type).forEach(item => {
      if (item.pricePart === 'gear') delete prices[item.priceKey];
      else prices[item.priceKey] = values[item.pricePart] || 0;
    });
    prices[`${state.type}-template-weapon`] = values.weapon;
    save(); document.querySelector('#price-template-dialog').close(); renderEquipment();
  };
  function openCustomSale() {
    const rows = ledgerRows(state.type);
    const select = document.querySelector('#custom-row');
    select.innerHTML = rows.map(item => `<option value="${item.id}">${item.group} · ${item.label}（库存 ${inventory(item)}）</option>`).join('');
    const update = () => {
      const active = rows.find(item => item.id === select.value);
      document.querySelector('#custom-price').value = salePriceInputValue(active);
      prepareEquipmentSaleForm(document.querySelector('#custom-sale-form'), active);
    };
    select.onchange = update; update();
    document.querySelector('#custom-sale').showModal();
  }
  document.querySelector('#custom-sale-form').onsubmit = event => {
    event.preventDefault();
    const bundle = ledgerRows(state.type).find(item => item.id === document.querySelector('#custom-row').value);
    try {
      commitEquipmentLedgerChange(() => sell(bundle, Number(document.querySelector('#custom-price').value || 0), today(), 1, 'custom-sale', saleFoodOverrides(event.currentTarget)));
      document.querySelector('#custom-sale').close();
      render();
    } catch (error) { alert(error.message || '操作失败。'); }
  };
  document.querySelector('#auto-sale-form').onsubmit = event => {
    event.preventDefault();
    const bundle = ledgerRows(state.type).find(item => item.id === state.pendingAutoSale);
    try {
      if (!bundle) throw new Error('未找到待售套装。');
      commitEquipmentLedgerChange(() => sell(bundle, Number(document.querySelector('#auto-sale-price').value || 0), today(), 1, 'sale', saleFoodOverrides(event.currentTarget)));
      document.querySelector('#auto-sale-dialog').close(); state.pendingAutoSale = null; render();
    } catch (error) { alert(error.message || '售卖失败。'); }
  };
  document.querySelector('#single-price-form').onsubmit = event => {
    event.preventDefault();
    if (!state.editingPriceKey) return;
    prices[state.editingPriceKey] = Math.max(0, Number(document.querySelector('#single-price-value').value || 0));
    save(); document.querySelector('#single-price-dialog').close();
    if (state.page === 'submarine') renderSubmarine(); else renderEquipment();
  };
  document.querySelector('#trade-listing-form').onsubmit = async event => {
    event.preventDefault();
    const itemId = document.querySelector('#trade-listing-item-id').value, quantity = Number(document.querySelector('#trade-listing-quantity').value || 0), priceInput = document.querySelector('#trade-listing-unit-price').value.trim(), unitPrice = priceInput ? Number(priceInput) : null, priceMode = document.querySelector('#trade-listing-price-mode').value, category = document.querySelector('#trade-listing-category').value, warehouseId = document.querySelector('#trade-listing-warehouse').value, locationId = document.querySelector('#trade-listing-location').value, error = document.querySelector('#trade-listing-error');
    const fail = (message, input) => { error.textContent = message; error.hidden = false; input?.focus(); };
    const previous = tradeInventory.find(row => row.id === state.tradeEditingId);
    const sameItem = previous && String(previous.itemId) === String(itemId);
    const material = tradeMaterial(itemId) || (sameItem ? { uid: previous.itemId, n: previous.name || String(previous.itemId), groupSize: previous.groupSize } : null);
    if (!material) return fail('请先从搜索结果中选择材料。', document.querySelector('#trade-listing-search'));
    if (!(quantity > 0) || !Number.isSafeInteger(quantity)) return fail('库存数量必须是大于 0 的整数。', document.querySelector('#trade-listing-quantity'));
    if (priceInput && (!Number.isFinite(unitPrice) || unitPrice <= 0)) return fail('单价可留空，填写时必须大于 0。', document.querySelector('#trade-listing-unit-price'));
    if (priceMode !== 'group' && priceMode !== 'item') return fail('请选择有效的计价方式。', document.querySelector('#trade-listing-price-mode'));
    if (!tradeWarehouseSettings.warehouses.some(warehouse => warehouse.id === warehouseId)) return fail('请选择有效的角色。', document.querySelector('#trade-listing-warehouse'));
    if (!tradeLocations(warehouseId).some(location => location.id === locationId)) return fail('请选择有效的存放位置。', document.querySelector('#trade-listing-location'));
    if (!tradeCategoryIds().includes(category)) return fail('请选择有效的来源分类。', document.querySelector('#trade-listing-category'));
    const billedQuantity = tradeBillableQuantity(quantity, material, priceMode);
    if (unitPrice !== null && !Number.isFinite(billedQuantity * unitPrice)) return fail('库存合价过大，请检查数量或单价。', document.querySelector('#trade-listing-unit-price'));
    const timestamp = new Date().toLocaleString('zh-CN');
    const groupSize = tradeGroupSize(material);
    const entry = { id: state.tradeEditingId || 'trade-' + Date.now() + '-' + Math.random().toString(16).slice(2), itemId: String(material.uid), name: material.n, warehouseId, locationId, category, categoryOrigin: 'manual', quantity, groups: Math.floor(quantity / groupSize), groupSize, priceMode, unitPrice, note: document.querySelector('#trade-listing-note').value, total: unitPrice === null ? null : billedQuantity * unitPrice, createdAt: previous?.createdAt || timestamp, updatedAt: timestamp, visibility: 'local', remoteId: null, syncStatus: 'local' };
    const index = tradeInventory.findIndex(row => row.id === state.tradeEditingId);
    if (index >= 0) tradeInventory[index] = entry;
    else tradeInventory.unshift(entry);
    if (tradeWarehouseSettings.activeWarehouseId !== 'overview') {
      tradeWarehouseSettings.activeWarehouseId = warehouseId;
      tradeWarehouseSettings.activeLocationId = locationId;
    }
    save();
    document.querySelector('#trade-listing-dialog').close();
    state.tradeEditingId = null;
    renderTrade();
    await refreshMarket(false, [material]);
  };
  document.querySelector('#trade-quantity-form').onsubmit = event => {
    event.preventDefault();
    const id = document.querySelector('#trade-quantity-id').value, quantity = Number(document.querySelector('#trade-quantity-value').value || 0), error = document.querySelector('#trade-quantity-error');
    const listing = tradeInventory.find(entry => entry.id === id);
    if (!listing) { error.textContent = '未找到该库存材料，请关闭后重试。'; error.hidden = false; return; }
    if (!(quantity > 0) || !Number.isSafeInteger(quantity)) { error.textContent = '库存数量必须是大于 0 的整数。'; error.hidden = false; document.querySelector('#trade-quantity-value').focus(); return; }
    const material = tradeMaterial(listing.itemId) || listing;
    if (Number(listing.unitPrice) > 0 && !Number.isFinite(tradeBillableQuantity(quantity, material, listing.priceMode) * Number(listing.unitPrice))) { error.textContent = '库存合价过大，请检查数量。'; error.hidden = false; return; }
    listing.quantity = quantity;
    listing.groupSize = tradeGroupSize(material);
    listing.groups = Math.floor(quantity / listing.groupSize);
    listing.total = tradeTotal(listing);
    listing.updatedAt = new Date().toLocaleString('zh-CN');
    save();
    document.querySelector('#trade-quantity-dialog').close();
    renderTrade();
  };
  document.querySelector('#trade-unit-price-form').onsubmit = event => {
    event.preventDefault();
    const id = document.querySelector('#trade-unit-price-id').value, priceInput = document.querySelector('#trade-unit-price-value').value.trim(), unitPrice = priceInput ? Number(priceInput) : null, error = document.querySelector('#trade-unit-price-error');
    const listing = tradeInventory.find(entry => entry.id === id);
    if (!listing) { error.textContent = '未找到该库存材料，请关闭后重试。'; error.hidden = false; return; }
    if (priceInput && (!Number.isFinite(unitPrice) || unitPrice <= 0)) { error.textContent = '单价可留空，填写时必须大于 0。'; error.hidden = false; document.querySelector('#trade-unit-price-value').focus(); return; }
    if (unitPrice !== null && !Number.isFinite(tradeBillableQuantity(tradeQuantity(listing), tradeMaterial(listing.itemId) || listing, listing.priceMode) * unitPrice)) { error.textContent = '库存合价过大，请检查单价。'; error.hidden = false; return; }
    listing.unitPrice = unitPrice;
    listing.total = tradeTotal(listing);
    listing.updatedAt = new Date().toLocaleString('zh-CN');
    save();
    document.querySelector('#trade-unit-price-dialog').close();
    renderTrade();
  };
  const normalizeSubmarineSalePrice = input => {
    const value = Number(input.value);
    if (Number.isFinite(value) && value > 0) input.value = Math.ceil(value);
  };
  ['#submarine-sale-price', '#submarine-suite-sale-price'].forEach(selector => {
    const input = document.querySelector(selector);
    input.addEventListener('change', () => normalizeSubmarineSalePrice(input));
    input.addEventListener('blur', () => normalizeSubmarineSalePrice(input));
  });
  document.querySelector('#submarine-sale-form').onsubmit = event => {
    event.preventDefault();
    const part = submarineData.parts.find(item => Number(item.id) === Number(state.pendingSubmarineSale));
    try { if (!part) throw new Error('未找到待售潜水艇部件。'); const priceInput = document.querySelector('#submarine-sale-price'); normalizeSubmarineSalePrice(priceInput); submarineSell(part, Number(priceInput.value || 0), today(), Number(document.querySelector('#submarine-sale-quantity').value || 1)); save(); document.querySelector('#submarine-sale-dialog').close(); state.pendingSubmarineSale = null; renderSubmarine(); }
    catch (error) { alert(error.message || '售卖失败。'); }
  };
  document.querySelector('#submarine-suite-sale-form').onsubmit = event => {
    event.preventDefault();
    const suite = submarineSuites.find(item => item.id === state.pendingSubmarineSuite);
    try { if (!suite) throw new Error('未找到待售潜水艇整套。'); const priceInput = document.querySelector('#submarine-suite-sale-price'); normalizeSubmarineSalePrice(priceInput); submarineSellSuite(suite, Number(priceInput.value || 0), today(), Number(document.querySelector('#submarine-suite-sale-quantity').value || 1)); save(); document.querySelector('#submarine-suite-sale-dialog').close(); state.pendingSubmarineSuite = null; renderSubmarine(); }
    catch (error) { alert(error.message || '整套售卖失败。'); }
  };
  document.querySelector('#submarine-craft-form').onsubmit = event => {
    event.preventDefault();
    const pending = state.pendingSubmarineCraft, quantity = Number(document.querySelector('#submarine-craft-quantity').value || 1);
    try {
      if (!pending) throw new Error('未找到待制作项目。');
      if (pending.isSuite) submarineCraftSuite(submarineSuites.find(item => item.id === pending.id), quantity);
      else submarineCraft(submarineData.parts.find(item => Number(item.id) === Number(pending.id)), quantity);
      save(); document.querySelector('#submarine-craft-dialog').close(); state.pendingSubmarineCraft = null; renderSubmarine();
    } catch (error) { alert(error.message || '制作失败。'); }
  };
  document.querySelector('#report-reconcile-kind').onchange = updateReconcileTargets;
  document.querySelector('#report-reconcile-form').onsubmit = event => {
    event.preventDefault();
    const entry = findReportSale(state.pendingReportKey), kind = document.querySelector('#report-reconcile-kind').value, targetId = document.querySelector('#report-reconcile-target').value;
    try {
      if (!entry || !targetId) throw new Error('未找到待补全的销售记录或归属项目。');
      const patch = {
        date: document.querySelector('#report-reconcile-date').value || today(),
        item: document.querySelector('#report-reconcile-item').value.trim(),
        amount: Number(document.querySelector('#report-reconcile-amount').value || 0),
        cost: Number(document.querySelector('#report-reconcile-cost').value || 0),
        profit: Number(document.querySelector('#report-reconcile-profit').value || 0)
      };
      if (!patch.item) throw new Error('请填写销售记录名称。');
      reconcileReportSale(entry, kind, targetId, patch); save(); document.querySelector('#report-reconcile-dialog').close(); state.pendingReportKey = null;
      openOverviewSales(state.overviewPeriod, state.overviewSelectedMonth); renderHome();
    } catch (error) { alert(error.message || '补全来源失败。'); }
  };
  document.querySelector('#submarine-record-form').onsubmit = event => {
    event.preventDefault();
    const operationId = state.editingSubmarineRecord, operation = submarineOperations.find(row => row.id === operationId);
    try {
      if (!operation) throw new Error('未找到待编辑的历史记录。');
      const patch = { operationId, date: document.querySelector('#submarine-record-date').value, quantity: Number(document.querySelector('#submarine-record-quantity').value) };
      if (operation.kind.endsWith('-craft')) {
        patch.unitCosts = Object.fromEntries([...document.querySelectorAll('[data-suite-record-unit]')].map(input => {
          if (input.value.trim() === '') throw new Error('请填写各部件单件入库成本。');
          return [input.dataset.suiteRecordUnit, Number(input.value)];
        }));
      } else {
        const price = document.querySelector('#submarine-record-sale-price');
        patch.unitPrice = Number(price.value);
        if (patch.unitPrice > 0) price.value = Math.ceil(patch.unitPrice);
      }
      const next = window.FF14_SUBMARINE_LEDGER.edit(submarineLedgerSnapshot(), patch);
      commitSubmarineLedger(next);
      document.querySelector('#submarine-record-dialog').close();
      state.editingSubmarineRecord = null;
    } catch (error) { showSubmarineRecordError(error.message || '历史记录保存失败。'); }
  };
  document.querySelector('#submarine-suite-delete').onclick = () => {
    const suite = submarineSuites.find(item => item.id === state.editingSubmarineSuite);
    if (!suite || !confirm('删除该整套配置？部件库存、入库及历史销售记录会保留。')) return;
    try {
      const next = submarineSuites.filter(item => item !== suite);
      localStorage.setItem('ff14-submarine-suites', JSON.stringify(next));
      submarineSuites.splice(0, submarineSuites.length, ...next);
      document.querySelector('#submarine-suite-dialog').close();
      state.editingSubmarineSuite = null;
      renderHome(); renderSubmarine();
    } catch (error) { document.querySelector('#submarine-suite-editor-status').textContent = '删除配置保存失败，请重试。'; }
  };
  document.querySelector('#submarine-part-form').onsubmit = event => {
    event.preventDefault();
    const part = submarineData.parts.find(item => String(item.id) === String(state.editingSubmarinePart));
    try {
      if (!part) throw new Error('未找到待编辑的部件。');
      const input = document.querySelector('#submarine-part-price'), rawPrice = Number(input.value), price = Math.ceil(rawPrice);
      if (input.value.trim() === '' || rawPrice < 0 || !Number.isSafeInteger(price)) throw new Error('建议售价必须是有效的非负整数。');
      const key = 'submarine-price-' + part.id;
      localStorage.setItem('ff14-fantasy-prices', JSON.stringify({ ...prices, [key]: price }));
      prices[key] = price; input.value = price;
      renderHome(); renderSubmarine();
      submarineEditorStatus().textContent = '部件设置已保存。';
    } catch (error) { submarineEditorStatus().textContent = error.message || '部件设置保存失败。'; }
  };
  document.querySelector('#submarine-suite-form').onsubmit = event => {
    event.preventDefault();
    const code = document.querySelector('#submarine-suite-code').value.trim();
    const modified = document.querySelector('#submarine-suite-modified').checked;
    if (!/^[0-5]{4}$/.test(code) || !/[1-5]/.test(code)) return alert('套装简称必须为四位 0–5 数字，且至少包含一个部件。');
    const existing = submarineSuites.find(item => item.id === state.editingSubmarineSuite);
    const id = existing?.id || ('suite-' + Date.now());
    const suite = { id, code, modified, label: code + (modified ? '改' : ''), priceKey: existing?.priceKey || ('submarine-suite-' + id) };
    if (existing) Object.assign(existing, suite); else submarineSuites.push(suite);
    prices[suite.priceKey] = Math.max(0, Number(document.querySelector('#submarine-suite-price').value || 0));
    save(); renderHome(); renderSubmarine();
    if (existing) {
      document.querySelector('#submarine-suite-title').textContent = '编辑潜水艇整套 · ' + suiteLabel(existing);
      renderSubmarineSuiteRecords(existing);
      document.querySelector('#submarine-suite-editor-status').textContent = '套装设置已保存。';
    } else document.querySelector('#submarine-suite-dialog').close();
  };
  document.querySelector('#npc-material-form').onsubmit = event => {
    event.preventDefault();
    const uid = String(document.querySelector('#npc-material-id').value || '');
    const name = document.querySelector('#npc-material-name').value || materialName(uid);
    const price = Number(document.querySelector('#npc-material-price').value || 0);
    const source = document.querySelector('#npc-material-source').value.trim();
    if (!submarineCatalogIds().has(uid) || !price || !source) return alert('请选择潜水艇推荐材料名录内的材料，并填写 NPC 采购价和购买来源。');
    npcMaterialConfig.added = npcMaterialConfig.added || {};
    npcMaterialConfig.added[uid] = { name, price, source, manual: true };
    npcMaterialConfig.disabled = (npcMaterialConfig.disabled || []).filter(value => String(value) !== uid);
    invalidateNpcMaterials(); ensureSubmarineMaterials(); syncPurchaseCosts(); save();
    document.querySelector('#npc-material-price').value = '';
    document.querySelector('#npc-material-source').value = '';
    document.querySelector('#npc-material-search').value = '';
    openNpcMaterialManager(); renderGuide();
  };
  const backupDialog = document.querySelector('#backup-dialog');
  const backupStatus = document.querySelector('#backup-status');
  const setBackupStatus = message => { backupStatus.textContent = message; };
  const downloadBackup = backup => {
    const file = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file), link = document.createElement('a');
    link.href = url;
    link.download = `gilfate-backup-${today()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const desktopBridge = window.ff14Desktop;
  const desktopUpdatePanels = document.querySelector('#desktop-update-panels');
  const dataUpdateCurrent = document.querySelector('#data-update-current');
  const dataUpdateLatest = document.querySelector('#data-update-latest');
  const dataUpdateApply = document.querySelector('#data-update-apply');
  const desktopUpdateCurrent = document.querySelector('#desktop-update-current');
  const desktopUpdateLatest = document.querySelector('#desktop-update-latest');
  const formatDataVersion = info => info?.version ? String(info.version) : '未读取到资料版本';
  const refreshDataStatus = async () => {
    const result = await desktopBridge?.getDataStatus();
    if (!result?.available) {
      dataUpdateCurrent.textContent = result?.message || '无法读取本机资料版本。';
      return;
    }
    dataUpdateCurrent.textContent = `当前资料：${formatDataVersion(result.current)}${result.source === 'cache' ? '（已下载）' : '（内置）'}`;
    desktopUpdateCurrent.textContent = `当前版本：v${result.clientVersion || '—'}`;
  };
  document.querySelector('#backup-toggle').onclick = () => {
    setBackupStatus(desktopBridge ? '客户端数据保存在本机。导入会覆盖当前账本。' : '导出可保存浏览器账本；导入会覆盖当前数据。');
    desktopUpdatePanels.hidden = !desktopBridge;
    if (desktopBridge) refreshDataStatus();
    if (!backupDialog.open) backupDialog.showModal();
  };
  document.querySelector('#backup-export').onclick = async () => {
    try {
      const backup = createBackup();
      if (!desktopBridge) { downloadBackup(backup); setBackupStatus('账本备份已开始下载。'); return; }
      const result = await desktopBridge.exportBackup(backup);
      setBackupStatus(result.canceled ? '已取消导出。' : `备份已保存：${result.filePath}`);
    } catch (error) { setBackupStatus(error.message || '导出备份失败。'); }
  };
  const importBackup = async backup => {
    try { restoreBackup(backup); } catch (error) { setBackupStatus(error.message || '导入备份失败。'); }
  };
  const backupImportInput = document.querySelector('#backup-import-input');
  document.querySelector('#backup-import').onclick = async () => {
    if (!desktopBridge) { backupImportInput.value = ''; backupImportInput.click(); return; }
    const result = await desktopBridge.importBackup();
    if (result.canceled) return setBackupStatus('已取消导入。');
    if (result.error) return setBackupStatus(result.error);
    await importBackup(result.backup);
  };
  backupImportInput.onchange = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try { await importBackup(JSON.parse(await file.text())); } catch (error) { setBackupStatus(error.message || '无法读取备份文件。'); }
  };
  document.querySelector('#desktop-update-check').onclick = async () => {
    const result = await desktopBridge?.checkForUpdates();
    if (result?.message) desktopUpdateLatest.textContent = result.message;
  };
  document.querySelector('#data-update-check').onclick = async () => {
    dataUpdateLatest.textContent = '正在检查资料更新…';
    dataUpdateApply.hidden = true;
    const result = await desktopBridge?.checkDataUpdates();
    if (!result?.available) {
      dataUpdateLatest.textContent = result?.message || '资料更新检查失败。';
      return;
    }
    dataUpdateLatest.textContent = result.updateAvailable
      ? `最新资料：${formatDataVersion(result.latest)}`
      : '当前资料已是最新版本。';
    dataUpdateApply.hidden = !result.updateAvailable;
  };
  document.querySelector('#data-update-apply').onclick = async () => {
    if (!confirm('下载并应用最新资料？已完成的采购、制作与销售历史不会被修改。')) return;
    dataUpdateApply.disabled = true;
    dataUpdateApply.textContent = '正在下载…';
    const result = await desktopBridge?.applyDataUpdate();
    dataUpdateApply.disabled = false;
    dataUpdateApply.textContent = '下载并应用资料';
    if (!result?.available) {
      dataUpdateLatest.textContent = result?.message || '资料更新失败，已保留当前资料。';
      return;
    }
    dataUpdateLatest.textContent = result.message;
    dataUpdateApply.hidden = true;
    await refreshDataStatus();
    if (result.updated && confirm('资料已下载，立即重载以使用新资料吗？')) location.reload();
  };
  const desktopInstallDialog = document.querySelector('#desktop-install-dialog');
  const desktopInstallStatus = document.querySelector('#desktop-install-status');
  const desktopInstallConfirm = document.querySelector('#desktop-install-confirm');
  const desktopInstallLater = document.querySelector('#desktop-install-later');
  const desktopUpdateRestart = document.querySelector('#desktop-update-restart');
  const desktopUpdateCheck = document.querySelector('#desktop-update-check');
  let desktopInstallReady = false;
  let desktopInstallBusy = false;
  let desktopInstallVersion = '';
  let desktopInstallPromptedVersion = null;
  const setDesktopInstallBusy = busy => {
    desktopInstallBusy = busy;
    desktopInstallConfirm.disabled = busy || !desktopInstallReady;
    desktopInstallLater.disabled = busy;
    desktopUpdateRestart.disabled = busy;
    desktopUpdateCheck.disabled = busy;
    desktopInstallConfirm.textContent = busy ? '正在安装…' : '确认安装';
    desktopUpdateRestart.textContent = busy ? '正在安装…' : '确认安装更新';
  };
  const openDesktopInstallConfirmation = () => {
    if (!desktopBridge || !desktopInstallReady || desktopInstallBusy) return;
    document.querySelector('#desktop-install-version').textContent = desktopInstallVersion ? `新版本：${desktopInstallVersion}` : '新版本已下载完成。';
    desktopInstallStatus.textContent = '选择“稍后”可继续使用，普通退出不会安装更新。';
    if (!desktopInstallDialog.open) desktopInstallDialog.showModal();
  };
  desktopUpdateRestart.onclick = openDesktopInstallConfirmation;
  desktopInstallLater.onclick = () => { if (!desktopInstallBusy) desktopInstallDialog.close(); };
  desktopInstallDialog.addEventListener('cancel', event => { if (desktopInstallBusy) event.preventDefault(); });
  desktopInstallConfirm.onclick = async () => {
    if (!desktopBridge || !desktopInstallReady || desktopInstallBusy) return;
    setDesktopInstallBusy(true);
    desktopInstallStatus.textContent = '正在保存账目…';
    try {
      try { save(); } catch (error) { throw new Error(`账目保存失败，未启动安装：${error.message || '无法写入本地存储。'}`); }
      desktopInstallStatus.textContent = '正在启动安装，客户端将关闭，安装完成后自动打开。';
      const result = await desktopBridge.restartToUpdate();
      if (!result?.started && !result?.installing) throw new Error(result?.message || '无法启动安装，请稍后重试。');
      if (!desktopInstallBusy) return; // 已收到异步失败状态时，不用较晚的 IPC 成功响应覆盖错误。
      // 安装启动不是安装完成；真正的退出、安装及重新打开由 Electron 更新器负责。
      desktopInstallStatus.textContent = result.message || '正在安装更新…';
    } catch (error) {
      setDesktopInstallBusy(false);
      desktopInstallStatus.textContent = error.message || '无法启动安装，请稍后重试。';
      desktopUpdateLatest.textContent = desktopInstallStatus.textContent;
    }
  };
  if (desktopBridge) desktopBridge.onUpdateStatus(status => {
    desktopUpdateLatest.textContent = status.message || '客户端更新状态已更新。';
    desktopInstallReady = status.readyToInstall ?? (status.state === 'downloaded' || desktopInstallReady);
    if (status.version) desktopInstallVersion = status.version;
    desktopUpdateRestart.hidden = !desktopInstallReady;
    setDesktopInstallBusy(Boolean(status.installing || status.state === 'installing'));
    if (status.state === 'installing' || (status.state === 'error' && desktopInstallDialog.open)) desktopInstallStatus.textContent = desktopUpdateLatest.textContent;
    if (status.state === 'downloaded' && desktopInstallPromptedVersion !== desktopInstallVersion) {
      desktopInstallPromptedVersion = desktopInstallVersion;
      openDesktopInstallConfirmation();
    }
  });
  document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => document.querySelector('#' + button.dataset.close).close());
  document.querySelector('#godstone-preset-tier').onchange = event => {
    selectGodstoneTier(event.target.value);
    fillGodstonePresetEditor();
  };
  document.querySelector('#godstone-preset-form').onsubmit = event => {
    event.preventDefault();
    const unitPrice = Number(document.querySelector('#godstone-preset-unit').value);
    const quantity = Number(document.querySelector('#godstone-preset-quantity').value);
    try { saveGodstonePreset(godstoneActiveTier, unitPrice, quantity); }
    catch (error) { return showGodstoneError('#godstone-preset-error', error.message || '预设保存失败。'); }
    document.querySelector('#godstone-preset-dialog').close();
    if (godstoneReturnToBulk) openGodstoneBulkDialog(godstoneActiveTier);
    godstoneReturnToBulk = false;
  };
  document.querySelector('#godstone-bulk-tier').onchange = event => {
    selectGodstoneTier(event.target.value);
    renderGodstoneBulkDialog();
  };
  document.querySelector('#godstone-bulk-edit').onclick = () => {
    document.querySelector('#godstone-bulk-dialog').close();
    openGodstonePresetDialog(godstoneActiveTier, true);
  };
  document.querySelector('#godstone-bulk-confirm').onclick = confirmGodstoneBulkPurchase;
  document.querySelector('#craft-scrip-manual-form').onsubmit = saveCraftScripManualDialog;
  document.querySelector('#craft-scrip-manual-material').addEventListener('input', event => {
    const material = findCraftScripMaterial(event.target.value);
    document.querySelector('#craft-scrip-manual-resolved').textContent = material ? `已识别：${material.n}（ID ${material.uid}）` : '未识别为当前已加载物品；可继续输入物品 ID，或等待道具索引加载完成。';
    document.querySelector('#craft-scrip-manual-error').hidden = true;
  });
  document.querySelectorAll('dialog').forEach(dialog => {
    let beganOnBackdrop = false;
    const outsideDialog = event => {
      const rect = dialog.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    };
    dialog.addEventListener('pointerdown', event => { beganOnBackdrop = event.target === dialog && outsideDialog(event); });
    dialog.addEventListener('pointercancel', () => { beganOnBackdrop = false; });
    dialog.addEventListener('click', event => {
      if (beganOnBackdrop && event.target === dialog && outsideDialog(event) && !(dialog === desktopInstallDialog && desktopInstallBusy)) dialog.close();
      beganOnBackdrop = false;
    });
  });
  const purchaseOcrDialog = document.querySelector('#purchase-ocr-dialog');
  const purchaseOcrStatus = document.querySelector('#purchase-ocr-status');
  const purchaseOcrError = document.querySelector('#purchase-ocr-error');
  const purchaseOcrBody = document.querySelector('#purchase-ocr-rows');
  const purchaseOcrSelectAll = document.querySelector('#purchase-ocr-select-all');
  const purchaseImageFile = document.querySelector('#purchase-image-file');
  let purchaseOcrPreviewUrl = null;
  let purchaseOcrGeneration = 0;
  const refreshPurchaseCaptureDisplays = async () => {
    if (!desktopBridge?.getCaptureDisplays) return;
    const select = document.querySelector('#purchase-capture-display');
    const captureButton = document.querySelector('#purchase-capture-image');
    captureButton.disabled = true;
    try {
      const result = await desktopBridge.getCaptureDisplays();
      select.replaceChildren(...result.displays.map(display => {
        const option = document.createElement('option');
        option.value = display.id;
        option.textContent = `${display.label}（${display.width}×${display.height}）`;
        return option;
      }));
      select.value = result.currentId;
      captureButton.disabled = !select.value;
    } catch (error) {
      showPurchaseError(`读取显示器失败：${error.message || error}`);
    }
  };
  const releasePurchaseOcrPreview = () => {
    if (purchaseOcrPreviewUrl) URL.revokeObjectURL(purchaseOcrPreviewUrl);
    purchaseOcrPreviewUrl = null;
    document.querySelector('#purchase-ocr-image').removeAttribute('src');
  };
  const purchaseOcrKey = row => [row.materialId, row.date, row.time || '', Number(row.quantity), Number(row.unitPrice)].join('|');
  const updatePurchaseOcrSelectAll = () => {
    const checkboxes = [...purchaseOcrBody.querySelectorAll('[data-ocr-select]')];
    const selected = checkboxes.filter(checkbox => checkbox.checked).length;
    purchaseOcrSelectAll.disabled = !checkboxes.length;
    purchaseOcrSelectAll.checked = Boolean(checkboxes.length && selected === checkboxes.length);
    purchaseOcrSelectAll.indeterminate = selected > 0 && selected < checkboxes.length;
  };
  const renderPurchaseOcrRows = rows => {
    const existing = new Set(purchases.map(purchaseOcrKey));
    const seen = new Set();
    purchaseOcrBody.innerHTML = rows.map((row, index) => {
      const key = purchaseOcrKey({ ...row, materialId: state.selectedMaterial });
      const duplicate = existing.has(key) || seen.has(key);
      seen.add(key);
      const selected = row.selected ?? window.PurchaseOcr.defaultSelected(row, duplicate);
      return `<tr data-ocr-row="${index}" class="${row.needsReview ? 'needs-review' : ''}"><td><input type="checkbox" data-ocr-select aria-label="录入第 ${index + 1} 笔" ${selected ? 'checked' : ''}></td><td><input type="date" data-ocr-date aria-label="第 ${index + 1} 笔日期"></td><td><input type="time" data-ocr-time aria-label="第 ${index + 1} 笔时间"></td><td><input type="number" min="0.01" step="any" data-ocr-unit aria-label="第 ${index + 1} 笔单价"></td><td><input type="number" min="1" step="1" data-ocr-quantity aria-label="第 ${index + 1} 笔数量"></td><td data-ocr-total>—</td><td data-ocr-note></td></tr>`;
    }).join('');
    [...purchaseOcrBody.querySelectorAll('tr')].forEach((element, index) => {
      const row = rows[index];
      element.querySelector('[data-ocr-date]').value = row.date || '';
      element.querySelector('[data-ocr-time]').value = row.time || '';
      element.querySelector('[data-ocr-unit]').value = row.unitPrice || '';
      element.querySelector('[data-ocr-quantity]').value = row.quantity || '';
      element.dataset.lowConfidence = row.needsReview ? 'true' : 'false';
      element.dataset.columnCorrected = row.columnCorrected ? 'true' : 'false';
      element.dataset.columnDisagrees = row.columnDisagrees ? 'true' : 'false';
    });
    updatePurchaseOcrReview();
  };
  const currentPurchaseOcrRows = () => [...purchaseOcrBody.querySelectorAll('tr')].map(element => ({
    selected: element.querySelector('[data-ocr-select]').checked,
    date: element.querySelector('[data-ocr-date]').value,
    time: element.querySelector('[data-ocr-time]').value,
    unitPrice: element.querySelector('[data-ocr-unit]').value,
    quantity: element.querySelector('[data-ocr-quantity]').value
  }));
  const updatePurchaseOcrReview = () => {
    const material = data.m.find(item => item.id === state.selectedMaterial);
    const existing = new Set(purchases.map(purchaseOcrKey));
    const seen = new Set();
    [...purchaseOcrBody.querySelectorAll('tr')].forEach(element => {
      element.classList.remove('has-error');
      const row = {
        materialId: material?.id,
        date: element.querySelector('[data-ocr-date]').value,
        time: element.querySelector('[data-ocr-time]').value,
        unitPrice: element.querySelector('[data-ocr-unit]').value,
        quantity: element.querySelector('[data-ocr-quantity]').value
      };
      const quantity = Number(row.quantity), unitPrice = Number(row.unitPrice);
      element.querySelector('[data-ocr-total]').textContent = quantity > 0 && unitPrice > 0 ? money(Number((quantity * unitPrice * 1.05).toFixed(2))) : '—';
      const key = purchaseOcrKey(row);
      const note = element.querySelector('[data-ocr-note]');
      const duplicate = existing.has(key) || seen.has(key);
      const incomplete = !row.date || !row.time || !row.unitPrice || !row.quantity;
      note.textContent = duplicate ? '可能重复；仍可录入'
        : incomplete ? '字段未识别，请手动补全'
        : element.dataset.columnDisagrees === 'true' ? '单价二次识别不一致，请核对'
        : element.dataset.columnCorrected === 'true' ? '已排除货币符号，请核对单价'
        : element.dataset.lowConfidence === 'true' ? '识别不确定，请核对' : '请核对截图';
      seen.add(key);
    });
    purchaseOcrError.hidden = true;
    updatePurchaseOcrSelectAll();
  };
  purchaseOcrBody.addEventListener('input', updatePurchaseOcrReview);
  purchaseOcrBody.addEventListener('change', updatePurchaseOcrReview);
  purchaseOcrSelectAll.addEventListener('change', () => {
    purchaseOcrBody.querySelectorAll('[data-ocr-select]').forEach(checkbox => { checkbox.checked = purchaseOcrSelectAll.checked; });
    updatePurchaseOcrReview();
  });
  const startPurchaseImageRecognition = async source => {
    if (!source) return;
    if (source instanceof Blob && (!/^image\/(png|jpeg|webp)$/.test(source.type) || source.size > 12 * 1024 * 1024)) {
      return showPurchaseError('请选择不超过 12 MB 的 PNG、JPEG 或 WebP 图片。');
    }
    const generation = ++purchaseOcrGeneration;
    releasePurchaseOcrPreview();
    purchaseOcrPreviewUrl = source instanceof Blob ? URL.createObjectURL(source) : null;
    document.querySelector('#purchase-ocr-image').src = purchaseOcrPreviewUrl || source;
    const material = data.m.find(item => item.id === state.selectedMaterial);
    document.querySelector('#purchase-ocr-title').textContent = `核对 ${material?.n || '材料'} 的采购记录`;
    purchaseOcrBody.replaceChildren();
    updatePurchaseOcrSelectAll();
    purchaseOcrError.hidden = true;
    purchaseOcrStatus.textContent = '正在本机识别图片…';
    document.querySelector('#purchase-ocr-save').disabled = true;
    if (!purchaseOcrDialog.open) purchaseOcrDialog.showModal();
    try {
      const result = await window.PurchaseOcr.recognize(source, progress => {
        if (generation === purchaseOcrGeneration && progress.status === 'recognizing text') purchaseOcrStatus.textContent = `正在识别：${Math.round((progress.progress || 0) * 100)}%`;
      });
      if (generation !== purchaseOcrGeneration || !purchaseOcrDialog.open) return;
      renderPurchaseOcrRows(result.rows);
      purchaseOcrStatus.textContent = result.rows.length
        ? `识别到 ${result.rows.length} 笔；请逐行核对。可能重复及已排除货币符号的记录默认勾选，其他不确定的记录默认不勾选。`
        : '未识别到完整的“单价、数量、月/日 时:分”记录，请重新框选表格或换一张图片。';
      document.querySelector('#purchase-ocr-save').disabled = !result.rows.length;
    } catch (error) {
      if (generation !== purchaseOcrGeneration) return;
      purchaseOcrStatus.textContent = `图片识别失败：${error.message || error}。可重新选图或手动录入。`;
    }
  };
  purchaseOcrDialog.addEventListener('close', () => {
    purchaseOcrGeneration += 1;
    window.PurchaseOcr.cancel().catch(() => {});
    releasePurchaseOcrPreview();
    purchaseOcrBody.replaceChildren();
    updatePurchaseOcrSelectAll();
  });
  document.querySelector('#purchase-ocr-close').onclick = () => purchaseOcrDialog.close();
  document.querySelector('#purchase-ocr-retry').onclick = () => { purchaseOcrDialog.close(); purchaseImageFile.click(); };
  document.querySelector('#purchase-ocr-add').onclick = () => {
    const rows = currentPurchaseOcrRows().map(row => ({ ...row, needsReview: false }));
    rows.push({ date: today(), time: '', unitPrice: '', quantity: '', needsReview: true });
    renderPurchaseOcrRows(rows);
    document.querySelector('#purchase-ocr-save').disabled = false;
    purchaseOcrBody.querySelector('tr:last-child [data-ocr-time]')?.focus();
  };
  document.querySelector('#purchase-select-image').onclick = () => purchaseImageFile.click();
  purchaseImageFile.onchange = () => {
    const file = purchaseImageFile.files?.[0];
    purchaseImageFile.value = '';
    if (file) startPurchaseImageRecognition(file);
  };
  document.querySelector('#purchase-dialog').addEventListener('paste', event => {
    const file = [...(event.clipboardData?.files || [])].find(item => item.type.startsWith('image/')) ||
      [...(event.clipboardData?.items || [])].find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
    if (file && !document.querySelector('#purchase-direct-fields').hidden) {
      event.preventDefault();
      startPurchaseImageRecognition(file);
    }
  });
  document.querySelector('#purchase-paste-image').onclick = async () => {
    try {
      if (!navigator.clipboard?.read) throw new Error('剪贴板图片读取不可用，请在采购窗口按 Ctrl+V。');
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const mime = item.types.find(type => type.startsWith('image/'));
        if (mime) return startPurchaseImageRecognition(await item.getType(mime));
      }
      showPurchaseError('剪贴板里没有图片。');
    } catch (error) { showPurchaseError(error.message || '无法读取剪贴板，请使用 Ctrl+V。'); }
  };
  document.querySelector('#purchase-capture-image').onclick = async event => {
    if (!desktopBridge?.capturePurchaseArea) return;
    event.currentTarget.disabled = true;
    try {
      const result = await desktopBridge.capturePurchaseArea({
        displayId: document.querySelector('#purchase-capture-display').value,
        hideWindow: document.querySelector('#purchase-hide-window').checked
      });
      if (!result?.canceled && result?.dataUrl) await startPurchaseImageRecognition(result.dataUrl);
    } catch (error) { showPurchaseError(`截图失败：${error.message || error}`); }
    finally { event.currentTarget.disabled = false; }
  };
  document.querySelector('#purchase-ocr-save').onclick = () => {
    const material = data.m.find(item => item.id === state.selectedMaterial);
    if (!material) { purchaseOcrError.textContent = '当前材料已不存在，请关闭后重新选择。'; purchaseOcrError.hidden = false; return; }
    const { entries, errors } = window.PurchaseOcr.validateRows(currentPurchaseOcrRows());
    [...purchaseOcrBody.querySelectorAll('tr')].forEach(row => row.classList.remove('has-error'));
    if (errors.length) {
      errors.forEach(error => purchaseOcrBody.querySelectorAll('tr')[error.index]?.classList.add('has-error'));
      purchaseOcrError.textContent = errors.map(error => error.index < 0 ? error.message : `第 ${error.index + 1} 笔：${error.message}`).join('；');
      purchaseOcrError.hidden = false;
      return;
    }
    const stamp = Date.now();
    const previousPurchases = JSON.stringify(purchases);
    purchases.unshift(...entries.map((entry, index) => ({ id: `purchase-image-${stamp}-${index}`, materialId: material.id, ...entry })));
    try { refreshNpcRecommendations(); save(); }
    catch (error) {
      purchases.splice(0, entries.length);
      try { localStorage.setItem('ff14-material-purchases', previousPurchases); refreshNpcRecommendations(); } catch (_) {}
      purchaseOcrError.textContent = `保存失败，原采购记录已保留：${error.message || error}`;
      purchaseOcrError.hidden = false;
      return;
    }
    purchaseOcrDialog.close();
    document.querySelector('#purchase-dialog').close();
    invalidateWatchCraftQuotes();
    if (document.querySelector('#purchase-manager-dialog').open) { renderPurchaseManager(); if (state.page === 'watch') renderWatch(); else renderGuide(); }
    else if (state.page === 'watch') renderWatch();
    else if (state.guideView === 'detail') renderPurchaseDetail();
    else renderGuide();
    if (watchCraftDetail) refreshWatchCraftDetail();
  };
  const purchaseQuantity = document.querySelector('#purchase-quantity');
  const purchaseTax = document.querySelector('#purchase-tax');
  const purchaseUnit = document.querySelector('#purchase-unit');
  const purchaseTotal = document.querySelector('#purchase-total');
  const purchaseSourcePrice = document.querySelector('#purchase-source-price');
  const purchaseExchangeTurns = document.querySelector('#purchase-exchange-turns');
  const purchaseError = document.querySelector('#purchase-error');
  const nonNegativeNumber = value => {
    const number = Number(String(value ?? '').trim());
    return Number.isFinite(number) && number >= 0 ? number : 0;
  };
  const moneyInputValue = value => {
    const number = nonNegativeNumber(value);
    return Number(value) > 0 ? number.toFixed(2) : '';
  };
  const normalizeMoneyInput = input => {
    const text = String(input.value ?? '').trim();
    if (!text) return 0;
    const value = nonNegativeNumber(text);
    input.value = value.toFixed(2);
    return value;
  };
  const normalizePurchaseMoneyInputs = () => [purchaseUnit, purchaseTotal, purchaseSourcePrice].forEach(normalizeMoneyInput);
  const clearPurchaseError = () => { purchaseError.hidden = true; purchaseError.textContent = ''; };
  const showPurchaseError = (message, input) => {
    purchaseError.textContent = message;
    purchaseError.hidden = false;
    input?.focus();
  };
  const syncPurchaseForm = () => {
    const quantity = nonNegativeNumber(purchaseQuantity.value), tax = nonNegativeNumber(purchaseTax.value);
    if (!(quantity > 0)) return;
    if (state.purchaseEditMode === 'total') {
      purchaseUnit.value = (nonNegativeNumber(purchaseTotal.value) / quantity / (1 + tax)).toFixed(2);
    } else {
      purchaseTotal.value = (quantity * nonNegativeNumber(purchaseUnit.value) * (1 + tax)).toFixed(2);
    }
  };
  [purchaseQuantity, purchaseUnit, purchaseTotal, purchaseSourcePrice, purchaseExchangeTurns].forEach(input => {
    input.addEventListener('click', () => input.select());
    input.addEventListener('input', clearPurchaseError);
  });
  [purchaseUnit, purchaseTotal, purchaseSourcePrice].forEach(input => input.addEventListener('blur', () => {
    normalizeMoneyInput(input);
    if (input !== purchaseSourcePrice) syncPurchaseForm();
    else state.syncPurchaseMode?.(false);
  }));
  purchaseUnit.oninput = () => { state.purchaseEditMode = 'unit'; syncPurchaseForm(); };
  purchaseTotal.oninput = () => { state.purchaseEditMode = 'total'; syncPurchaseForm(); };
  purchaseQuantity.oninput = syncPurchaseForm;
  purchaseTax.onchange = syncPurchaseForm;
  document.querySelector('#purchase-form').onsubmit = event => {
    event.preventDefault();
    const material = data.m.find(item => item.id === state.selectedMaterial);
    const mode = document.querySelector('#purchase-kind').value;
    let entry;
    if (mode.startsWith('exchange:')) {
      const routeIndex = Number(mode.slice(9)), route = exchangeSources.routes?.[routeIndex];
      normalizeMoneyInput(purchaseSourcePrice);
      const turns = nonNegativeNumber(document.querySelector('#purchase-exchange-turns').value);
      const sourceUnitPrice = nonNegativeNumber(purchaseSourcePrice.value);
      const outputPerTurn = Number(route?.outputs?.[String(material?.uid)] || 0);
      const sourceQuantity = route?.carrierId ? turns : turns * Number(route?.ticketCost || 0);
      const quantity = turns * outputPerTurn, total = sourceQuantity * sourceUnitPrice;
      if (!material || !route || !(turns > 0) || !(quantity > 0)) return showPurchaseError('请填写大于 0 的兑换次数。', document.querySelector('#purchase-exchange-turns'));
      if (!(sourceUnitPrice > 0) || !(total > 0)) return showPurchaseError('请填写大于 0 的凭证单价。', purchaseSourcePrice);
      entry = {
        id: state.editingPurchaseId || 'exchange-' + Date.now(), kind: 'exchange', materialId: material.id,
        date: document.querySelector('#purchase-date').value || today(), quality: document.querySelector('#purchase-quality')?.value || 'unknown', quantity, unitPrice: total / quantity, total, tax: 0,
        exchangeRoute: routeIndex, exchangeSource: route.label, exchangeOutputUid: String(material.uid),
        exchangeTurns: turns, exchangeSourceUnitPrice: sourceUnitPrice, exchangeSourceQuantity: sourceQuantity
      };
    } else {
      normalizeMoneyInput(purchaseUnit); normalizeMoneyInput(purchaseTotal); syncPurchaseForm();
      const quantity = nonNegativeNumber(purchaseQuantity.value), tax = nonNegativeNumber(purchaseTax.value), unitPrice = nonNegativeNumber(purchaseUnit.value), total = nonNegativeNumber(purchaseTotal.value);
      if (!material || !(quantity > 0)) return showPurchaseError('请填写大于 0 的购买数量。', purchaseQuantity);
      if (!(unitPrice > 0) && !(total > 0)) return showPurchaseError('请填写大于 0 的单价或合价。', state.purchaseEditMode === 'total' ? purchaseTotal : purchaseUnit);
      const time = document.querySelector('#purchase-time').value;
      if (time && !window.PurchaseOcr.validTime(time)) return showPurchaseError('采购时间无效。', document.querySelector('#purchase-time'));
      entry = { id: state.editingPurchaseId || 'purchase-' + Date.now(), materialId: material.id, date: document.querySelector('#purchase-date').value || today(), ...(time ? { time } : {}), quality: document.querySelector('#purchase-quality')?.value || 'unknown', quantity, unitPrice, total, tax };
    }
    const index = purchases.findIndex(row => row.id === state.editingPurchaseId);
    if (index >= 0) purchases[index] = entry;
    else purchases.unshift(entry);
    refreshNpcRecommendations(); save(); invalidateWatchCraftQuotes(); document.querySelector('#purchase-dialog').close();
    if (document.querySelector('#purchase-manager-dialog').open) { renderPurchaseManager(); renderGuide(); }
    else if (state.page === 'watch') renderWatch();
    else if (state.guideView === 'detail') renderPurchaseDetail();
    else renderGuide();
    if (watchCraftDetail) refreshWatchCraftDetail();
  };
  document.querySelectorAll('.app-primary-nav button[data-page]').forEach(button => button.onclick = () => {
    state.page = button.dataset.page; state.expanded = false; state.guideExpanded = false; state.submarineExpanded = false; render();
  });
  document.querySelector('#equipment-toggle').onclick = () => { state.page = 'equipment'; state.type = null; state.expanded = true; state.submarineExpanded = false; state.guideExpanded = false; render(); };
  document.querySelectorAll('[data-equipment-category]').forEach(button => button.onclick = () => {
    const grade = selectedEquipmentGrade(button.dataset.equipmentCategory);
    if (!grade) return alert('该装备类型暂无可用的品级数据。');
    state.page = 'equipment'; state.type = grade.id; state.expanded = true; state.submarineExpanded = false; state.guideExpanded = false; render();
  });
  document.querySelector('#submarine-toggle').onclick = () => { state.page = 'submarine'; state.submarineView = 'summary'; state.submarineExpanded = true; state.expanded = false; state.guideExpanded = false; render(); };
  document.querySelectorAll('[data-submarine-view]').forEach(button => button.onclick = () => { state.page = 'submarine'; state.submarineView = button.dataset.submarineView; state.submarineExpanded = true; state.expanded = false; state.guideExpanded = false; render(); });
  document.querySelector('.app-primary-nav button[data-page="leve"]').onclick = () => { state.page = 'leve'; state.leveView = 'ledger'; state.leveSaleView = 'orders'; state.leveSaleDraft = null; state.expanded = false; state.submarineExpanded = false; state.guideExpanded = false; render(); };
  document.querySelectorAll('#leve-subnav [data-leve-view]').forEach(button => button.onclick = () => {
    state.page = 'leve'; state.leveView = button.dataset.leveView;
    if (state.leveView === 'ledger') { state.leveSaleView = 'orders'; state.leveSaleDraft = null; }
    state.expanded = false; state.submarineExpanded = false; state.guideExpanded = false; render();
  });
  document.querySelector('.app-primary-nav button[data-page="trade"]').onclick = () => { state.page = 'trade'; state.tradeView = 'inventory'; state.tradeHidePrices = true; state.expanded = false; state.submarineExpanded = false; state.guideExpanded = false; render(); };
  document.querySelectorAll('[data-trade-view]').forEach(button => button.onclick = () => { if (button.dataset.tradeView === 'inventory' && (state.page !== 'trade' || state.tradeView !== 'inventory')) state.tradeHidePrices = true; state.page = 'trade'; state.tradeView = button.dataset.tradeView; state.expanded = false; state.submarineExpanded = false; state.guideExpanded = false; render(); });
  document.querySelector('#guide-toggle').onclick = () => { state.page = 'guide'; state.guideView = 'basic'; state.selectedMaterial = null; state.guideExpanded = true; state.expanded = false; state.submarineExpanded = false; render(); };
  document.querySelector('#trade-market-popover').addEventListener('mouseenter', () => clearTimeout(tradePopoverHideTimer));
  document.querySelector('#trade-market-popover').addEventListener('mouseleave', () => hideTradeMarketPopover(true));
  const submarineRegionalPopover = document.querySelector('#submarine-regional-listings');
  submarineRegionalPopover.addEventListener('mouseenter', () => clearTimeout(submarineRegionalHideTimer));
  submarineRegionalPopover.addEventListener('mouseleave', scheduleHideSubmarineRegionalListings);
  submarineRegionalPopover.closest('dialog').addEventListener('close', hideSubmarineRegionalListings);
  window.addEventListener('resize', positionTradeMarketPopover);
  window.addEventListener('resize', () => {
    if (submarineRegionalPopoverAnchor) positionMarketPopover(submarineRegionalPopover, submarineRegionalPopoverAnchor);
  });
  document.addEventListener('scroll', event => {
    if (activeTradePopover) hideTradeMarketPopover();
    if (submarineRegionalPopoverAnchor && !submarineRegionalPopover.contains(event.target)) hideSubmarineRegionalListings();
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !submarineRegionalPopoverAnchor) return;
    event.preventDefault();
    hideSubmarineRegionalListings();
  });
  document.addEventListener('click', event => { if (!event.target.closest('#trade-context-menu')) hideTradeContextMenu(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideTradeContextMenu(); });
  function render() {
    if (clientPreview) sessionStorage.setItem(previewPageKey, state.page);
    if (state.page !== 'equipment' && stopEquipmentStock) {
      stopEquipmentStock();
      stopEquipmentStock = null;
    }
    if (pageHelp && pageHelp.page !== state.page) clearPageHelp(pageHelp.page);
    document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === state.page));
    document.querySelectorAll('.app-primary-nav button[data-page]').forEach(button => button.classList.toggle('active', button.dataset.page === state.page));
    const equipmentOpen = state.page === 'equipment', submarineOpen = state.page === 'submarine', guideOpen = state.page === 'guide', tradeOpen = state.page === 'trade', leveOpen = state.page === 'leve';
    document.querySelector('#equipment-toggle').classList.toggle('active', equipmentOpen);
    document.querySelector('#equipment-toggle').setAttribute('aria-expanded', String(equipmentOpen));
    document.querySelector('#equipment-toggle .nav-caret').textContent = equipmentOpen ? '⌃' : '⌄';
    document.querySelector('#equipment-subnav').classList.toggle('open', equipmentOpen);
    document.querySelectorAll('[data-equipment-category]').forEach(button => button.classList.toggle('active', state.page === 'equipment' && Boolean(state.type) && button.dataset.equipmentCategory === equipmentCategoryFor(state.type)));
    document.querySelector('#submarine-toggle').classList.toggle('active', submarineOpen);
    document.querySelector('#submarine-toggle').setAttribute('aria-expanded', String(submarineOpen));
    document.querySelector('#submarine-toggle .nav-caret').textContent = submarineOpen ? '⌃' : '⌄';
    document.querySelector('#submarine-subnav').classList.toggle('open', submarineOpen);
    document.querySelectorAll('[data-submarine-view]').forEach(button => button.classList.toggle('active', state.page === 'submarine' && button.dataset.submarineView === state.submarineView));
    document.querySelector('#guide-toggle').classList.toggle('active', guideOpen);
    document.querySelector('#guide-toggle').setAttribute('aria-expanded', String(guideOpen));
    document.querySelector('#guide-toggle .nav-caret').textContent = guideOpen ? '⌃' : '⌄';
    document.querySelector('.app-contextbar').classList.toggle('has-open-nav', equipmentOpen || submarineOpen || leveOpen || tradeOpen);
    document.querySelector('#leve-subnav').classList.toggle('open', leveOpen);
    document.querySelectorAll('#leve-subnav [data-leve-view]').forEach(button => button.classList.toggle('active', leveOpen && button.dataset.leveView === state.leveView));
    document.querySelector('#trade-subnav').classList.toggle('open', tradeOpen);
    document.querySelectorAll('[data-trade-view]').forEach(button => button.classList.toggle('active', state.page === 'trade' && button.dataset.tradeView === state.tradeView));
    if (state.page === 'home') renderHome();
    else if (state.page === 'equipment') renderEquipment();
    else if (state.page === 'submarine') renderSubmarine();
    else if (state.page === 'leve') renderLeve();
    else if (state.page === 'trade') renderTrade();
    else if (state.page === 'account-items') window.AccountItems.open(document.getElementById('account-items'), { marketSnapshot: accountInventoryMarketSnapshot });
    else if (state.page === 'watch') renderWatch();
    else if (state.page === 'guide') renderGuide();
    updateWatchBadge();
  }
  equipmentStock?.onSyncChange(enabled=>{
    if (!enabled) {
      document.querySelector('#equipment-stock-settings').close();
      document.querySelector('#equipment-stock-details').close();
      updateStockRoleChoices = null;
    }
    if (state.page==='equipment') renderEquipment();
  });
  const migratedInventories = migrateLegacyInventories();
  const migratedBasePurchases = normalizeEquipmentBasePurchaseQuality();
  if (migratedInventories || migratedBasePurchases) { if (migratedBasePurchases) refreshNpcRecommendations(); save(); }
  if (clientPreview) {
    const previousPage = sessionStorage.getItem(previewPageKey);
    if (Array.from(document.querySelectorAll('.view')).some(view => view.id === previousPage)) state.page = previousPage;
  }
  render();
  const desktopMigrationNoticeKey = 'ff14-desktop-migration-notice-seen';
  const hasDesktopLedgerData = backupStorageKeys.some(key => localStorage.getItem(key) !== null);
  if (desktopBridge && !clientPreview && !hasDesktopLedgerData && !localStorage.getItem(desktopMigrationNoticeKey)) {
    localStorage.setItem(desktopMigrationNoticeKey, '1');
    setTimeout(() => {
      setBackupStatus('首次使用客户端：网页版本的数据不会自动带入。请先在网页导出账本 JSON，再在这里导入。');
      if (!backupDialog.open) backupDialog.showModal();
    }, 300);
  }
  // 首屏先完成渲染；完整材料市场价在后台分批刷新，避免启动时阻塞导航与台账操作。
  preloadJobIcons();
  setTimeout(() => refreshMarket(false), 450);
  setTimeout(() => {
    if (!equipmentTimeEnabled()) return;
    const missingFood = [
      ['HQ 魔匠药液', saleTimeFoodIds.medicine, 'hq'],
      ['HQ 犎牛牛排', saleTimeFoodIds.steak, 'hq'],
      ['NQ 高山茶', saleTimeFoodIds.tea, 'nq']
    ].filter(([, uid, quality]) => !(chosenFoodPrice(uid, 0, quality).price > 0)).map(([name]) => name);
    if (missingFood.length) refreshEquipmentFoodMarket(missingFood);
  }, 1200);
  setTimeout(() => refreshWatchMarket(false), 1800);
  setInterval(() => refreshWatchMarket(false), 30 * 60 * 1000);
  setInterval(maybeRefreshMarket, marketRefreshInterval);
});
