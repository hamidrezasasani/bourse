/**
 * Price fetching - BrsApi (primary) + paste + nerkhy + tsetmc fallbacks
 */

async function getPrices(symbols = []) {
  const result = {};
  for (const symbol of symbols) {
    const cached = await getPriceCache(symbol);
    if (cached && cached.price != null) result[symbol] = cached.price;
  }
  return result;
}

async function getPriceMeta(symbol) {
  return await getPriceCache(symbol);
}

async function fetchWithCorsFallback(url, options = {}) {
  try {
    const res = await fetch(url, { ...options, mode: 'cors' });
    return res;
  } catch (err) {
    const proxies = [
      (u) => `https://corsproxy.io/?${encodeURIComponent(u)}`,
      (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`
    ];
    let lastErr = err;
    for (const make of proxies) {
      try {
        const res = await fetch(make(url), { headers: options.headers || {} });
        if (res.ok) return res;
        lastErr = new Error('proxy HTTP ' + res.status);
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }
}

function normSym(s) {
  return String(s || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ۀ/g, 'ه')
    .replace(/\u200c/g, '')
    .replace(/\s+/g, '')
    .trim();
}

/** base symbol without trailing market digits: زرین1 → زرین */
function baseSym(s) {
  return normSym(s).replace(/\d+$/, '');
}

function symbolKeys(s) {
  const n = normSym(s);
  const b = baseSym(s);
  return [...new Set([n, b, b + '1'])];
}

/**
 * Extract a plausible last/close price from BrsApi row.
 * Prefer pl (آخرین) then pc (پایانی). Ignore volume/value fields.
 */
function extractPriceFields(item) {
  if (!item || typeof item !== 'object') return null;

  const candidates = [];
  const tryPush = (field, val) => {
    if (val == null || val === '') return;
    let n = val;
    if (typeof n === 'string') n = n.replace(/,/g, '').replace(/٬/g, '').trim();
    n = Number(n);
    if (!isFinite(n) || n <= 0) return;
    candidates.push({ field, price: n });
  };

  // Only known price fields (tsetmc filter names)
  tryPush('pl', item.pl ?? item.PL);
  tryPush('pc', item.pc ?? item.PC);
  tryPush('pf', item.pf ?? item.PF); // first
  tryPush('py', item.py ?? item.PY); // yesterday
  tryPush('last', item.last ?? item.Last);
  tryPush('close', item.close ?? item.Close);
  tryPush('price', item.price ?? item.Price);

  if (!candidates.length) return null;

  // Prefer last trade (pl), then close (pc)
  const order = ['pl', 'last', 'pc', 'close', 'price', 'pf', 'py'];
  candidates.sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field));
  return candidates[0];
}

/**
 * Build map: exact l18 → {price, field}
 * Also index by base symbol for fallback.
 */
function buildBrsPriceIndex(items) {
  const exact = new Map(); // norm l18 -> {price, field, l18}
  const byBase = new Map(); // base -> array of entries

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const l18 = normSym(item.l18 || item.L18 || item.symbol || item.name || '');
    if (!l18) continue;

    const extracted = extractPriceFields(item);
    if (!extracted) continue;

    // Sanity: stock/ETF prices in Iran rarely exceed ~50_000_000 for unit price
    // but gold funds can be hundreds of thousands. Cap absurd values (> 50e6)
    if (extracted.price > 50_000_000) continue;

    const entry = { price: extracted.price, field: extracted.field, l18 };
    exact.set(l18, entry);

    const b = baseSym(l18);
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(entry);
  }
  return { exact, byBase, size: exact.size };
}

/**
 * Match portfolio symbol to feed entry — exact first, then same base preferring *1 or shortest.
 */
function matchSymbolPrice(symbol, index) {
  const n = normSym(symbol);
  if (index.exact.has(n)) return index.exact.get(n);

  const b = baseSym(symbol);
  // try base, base+1
  for (const k of [b, b + '1', n + '1']) {
    if (index.exact.has(k)) return index.exact.get(k);
  }

  const list = index.byBase.get(b) || [];
  if (!list.length) return null;

  // Prefer exact length match to portfolio symbol form
  const prefer = list.find(e => e.l18 === n) ||
    list.find(e => e.l18 === b) ||
    list.find(e => e.l18 === b + '1') ||
    list[0];
  return prefer || null;
}

async function applyBrsApiPayload(json, symbols = []) {
  let items = Array.isArray(json) ? json : (json.data || json.result || json.symbols || []);
  if (!Array.isArray(items) && json && typeof json === 'object') {
    if (json.l18 || json.L18) items = [json];
    else items = Object.values(json).filter(x => x && typeof x === 'object' && (x.l18 || x.L18 || x.pl != null || x.pc != null));
  }
  if (!Array.isArray(items)) items = [];

  const index = buildBrsPriceIndex(items);
  const target = symbols.length
    ? symbols
    : [...index.exact.keys()];

  let updated = 0;
  const pricesOut = {};
  const missed = [];
  const details = [];

  for (const sym of target) {
    const hit = matchSymbolPrice(sym, index);
    if (!hit) {
      missed.push(sym);
      continue;
    }

    // Guard: if we already have a price and new one is wildly different (>5x), skip
    const prev = await getPriceCache(sym);
    if (prev && prev.price > 0) {
      const ratio = hit.price / prev.price;
      if (ratio > 5 || ratio < 0.2) {
        details.push(`${sym}: رد شد (قبلی ${prev.price} → جدید ${hit.price} غیرمحتمل)`);
        continue;
      }
    }

    pricesOut[sym] = hit.price;
    await setPriceCache(sym, {
      price: hit.price,
      source: 'brsapi',
      field: hit.field,
      matchedAs: hit.l18
    });
    updated++;
    details.push(`${sym}←${hit.l18} ${hit.price} (${hit.field})`);
  }

  return {
    updated,
    prices: pricesOut,
    totalInFeed: index.size,
    missed,
    details
  };
}

async function fetchBrsApiAll(apiKey) {
  const url = `https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=${encodeURIComponent(apiKey)}&type=1`;
  const res = await fetchWithCorsFallback(url);
  if (!res.ok) throw new Error('BrsApi HTTP ' + res.status);
  const json = await res.json();
  return json;
}

function parseNerkhyResponse(json) {
  const prices = {};
  const items = json.data || json.quotes || (Array.isArray(json) ? json : []);
  if (Array.isArray(items)) {
    for (const item of items) {
      let sym = (item.symbol || item.name || item.id || '').toString().replace(/^tse:/i, '').trim();
      const price = item.price ?? item.last ?? item.close ?? item.value ?? item.lastPrice ?? item.pl;
      if (sym && price != null && Number(price) > 0) prices[sym] = Number(price);
    }
  } else if (items && typeof items === 'object') {
    for (const [key, val] of Object.entries(items)) {
      const price = typeof val === 'object' ? (val.price ?? val.last ?? val.pl) : val;
      if (price != null && Number(price) > 0) prices[key.replace(/^tse:/i, '')] = Number(price);
    }
  }
  return prices;
}

async function tryTsetmcPrice(symbol) {
  try {
    const searchUrl = `https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/${encodeURIComponent(symbol)}/1`;
    const res = await fetchWithCorsFallback(searchUrl);
    if (!res.ok) return null;
    const data = await res.json();
    const list = data.instrumentSearch || data.InstrumentSearch || data || [];
    const arr = Array.isArray(list) ? list : [];
    if (!arr.length) return null;
    const target = normSym(symbol);
    let item = arr.find(x => normSym(x.lVal18AFC || x.lVal18 || '') === target)
      || arr.find(x => baseSym(x.lVal18AFC || '') === baseSym(symbol))
      || arr[0];
    const insCode = item.insCode || item.InsCode || item.instrumentID;
    if (!insCode) return null;
    const priceUrl = `https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceInfo/${insCode}`;
    const res2 = await fetchWithCorsFallback(priceUrl);
    if (!res2.ok) return null;
    const info = await res2.json();
    const cp = info.closingPriceInfo || info.ClosingPriceInfo || info;
    const price = cp.pDrCotVal || cp.pClosing || cp.last || cp.price;
    if (price != null && Number(price) > 0) return Number(price);
  } catch (e) {
    console.warn('tsetmc fail', symbol, e);
  }
  return null;
}

async function fetchLivePrices(symbols = []) {
  if (!navigator.onLine) {
    return {
      success: false,
      message: 'آفلاین هستید. از قیمت‌های ذخیره‌شده استفاده می‌شود.',
      prices: await getPrices(symbols),
      isLive: false
    };
  }

  if (!symbols.length) {
    return { success: true, message: 'نمادی برای به‌روزرسانی وجود ندارد', prices: {}, isLive: false };
  }

  if (location.protocol === 'file:') {
    return {
      success: false,
      message: 'برای API باید از آدرس http باز شود.',
      prices: await getPrices(symbols),
      isLive: false
    };
  }

  const prices = {};
  let message = '';

  const brsKey = await getSetting('brsApiKey', '') || await getSetting('apiKey', '');
  if (brsKey) {
    try {
      const json = await fetchBrsApiAll(brsKey);
      const result = await applyBrsApiPayload(json, symbols);
      Object.assign(prices, result.prices);
      if (result.updated) message += `BrsApi: ${result.updated} نماد. `;
      else message += 'BrsApi نمادها را پیدا نکرد. ';
      if (result.missed.length) message += `بدون قیمت: ${result.missed.join('، ')}. `;
    } catch (err) {
      console.warn('BrsApi failed', err);
      message += 'BrsApi در دسترس نیست (CORS). از چسباندن JSON استفاده کنید. ';
    }
  } else {
    message += 'کلید BrsApi تنظیم نشده. ';
  }

  const missing1 = symbols.filter(s => prices[s] == null);
  const nerkhyKey = await getSetting('nerkhyApiKey', '');
  if (missing1.length && nerkhyKey) {
    try {
      const url = `https://nerkhy.ir/v1/quotes?symbols=${encodeURIComponent(missing1.join(','))}`;
      const res = await fetchWithCorsFallback(url, { headers: { 'x-api-key': nerkhyKey } });
      if (res.ok) {
        const parsed = parseNerkhyResponse(await res.json());
        for (const [sym, price] of Object.entries(parsed)) {
          prices[sym] = price;
          await setPriceCache(sym, { price, source: 'nerkhy' });
        }
        if (Object.keys(parsed).length) message += `نرخی: ${Object.keys(parsed).length}. `;
      }
    } catch (err) {
      console.warn('nerkhy', err);
    }
  }

  const missing2 = symbols.filter(s => prices[s] == null);
  if (missing2.length) {
    let got = 0;
    for (const sym of missing2.slice(0, 8)) {
      const p = await tryTsetmcPrice(sym);
      if (p) {
        prices[sym] = p;
        await setPriceCache(sym, { price: p, source: 'tsetmc' });
        got++;
      }
    }
    if (got) message += `tsetmc: ${got}. `;
  }

  const all = await getPrices(symbols);
  const merged = { ...all, ...prices };

  if (!Object.keys(prices).length) {
    message += 'قیمت زنده‌ای نیامد — JSON بچسبانید یا دستی وارد کنید.';
  }

  return {
    success: Object.keys(prices).length > 0,
    message: message.trim(),
    prices: merged,
    isLive: Object.keys(prices).length > 0
  };
}

async function setManualPrice(symbol, price) {
  await setPriceCache(symbol.trim(), { price: Number(price), source: 'manual' });
  return true;
}

async function setMultiplePrices(priceMap) {
  for (const [symbol, price] of Object.entries(priceMap)) {
    await setManualPrice(symbol, price);
  }
}
