/**
 * Price fetching - BrsApi (primary) + nerkhy + tsetmc fallbacks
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
    .replace(/\u200c/g, '')
    .trim();
}

function symbolKeys(s) {
  const n = normSym(s);
  const keys = [n];
  if (/\d$/.test(n)) keys.push(n.replace(/\d+$/, ''));
  else keys.push(n + '1');
  return [...new Set(keys)];
}

/**
 * BrsApi AllSymbols - returns all market quotes
 * Fields (tsetmc-style): l18 symbol, pl last, pc close, ...
 */
async function fetchBrsApiAll(apiKey) {
  const url = `https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=${encodeURIComponent(apiKey)}&type=1`;
  const res = await fetchWithCorsFallback(url);
  if (!res.ok) throw new Error('BrsApi HTTP ' + res.status);
  const json = await res.json();

  // Response may be array or {data:[]}
  let items = Array.isArray(json) ? json : (json.data || json.result || json.symbols || []);
  if (!Array.isArray(items) && typeof json === 'object') {
    // sometimes keyed object
    items = Object.values(json);
  }
  if (!Array.isArray(items)) items = [];

  const map = new Map(); // norm symbol -> price
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const sym = normSym(item.l18 || item.L18 || item.symbol || item.name || '');
    if (!sym) continue;
    const price = Number(
      item.pl ?? item.PL ?? item.last ?? item.pc ?? item.PC ?? item.close ?? item.price ?? 0
    );
    if (price > 0) {
      map.set(sym, price);
      // also without trailing digit
      if (/\d$/.test(sym)) map.set(sym.replace(/\d+$/, ''), price);
    }
  }
  return map;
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
      || arr.find(x => normSym(x.lVal18AFC || '').includes(target))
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
      message: 'برای API باید از آدرس http (مثل GitHub Pages) باز شود.',
      prices: await getPrices(symbols),
      isLive: false
    };
  }

  const prices = {};
  let message = '';

  // 1) BrsApi AllSymbols (best for portfolio batch update)
  const brsKey = await getSetting('brsApiKey', '') || await getSetting('apiKey', '');
  if (brsKey) {
    try {
      const map = await fetchBrsApiAll(brsKey);
      let hit = 0;
      for (const sym of symbols) {
        let found = null;
        for (const k of symbolKeys(sym)) {
          if (map.has(k)) { found = map.get(k); break; }
          if (map.has(normSym(k))) { found = map.get(normSym(k)); break; }
        }
        // also scan map keys for partial match
        if (found == null) {
          for (const [mk, mv] of map.entries()) {
            if (symbolKeys(sym).some(sk => mk === sk || mk.startsWith(sk) || sk.startsWith(mk))) {
              found = mv;
              break;
            }
          }
        }
        if (found != null) {
          prices[sym] = found;
          await setPriceCache(sym, { price: found, source: 'brsapi' });
          hit++;
        }
      }
      if (hit) message += `BrsApi: ${hit} نماد. `;
      else message += 'BrsApi پاسخ داد ولی نمادهای شما پیدا نشد. ';
    } catch (err) {
      console.warn('BrsApi failed', err);
      message += 'BrsApi در دسترس نیست. ';
    }
  } else {
    message += 'کلید BrsApi تنظیم نشده. ';
  }

  // 2) nerkhy for still missing (if separate key)
  const missing1 = symbols.filter(s => prices[s] == null);
  const nerkhyKey = await getSetting('nerkhyApiKey', '');
  if (missing1.length && nerkhyKey) {
    try {
      const url = `https://nerkhy.ir/v1/quotes?symbols=${encodeURIComponent(missing1.join(','))}`;
      const res = await fetchWithCorsFallback(url, { headers: { 'x-api-key': nerkhyKey } });
      if (res.ok) {
        const json = await res.json();
        const parsed = parseNerkhyResponse(json);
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

  // 3) tsetmc for remaining (limited)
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
    message += 'قیمت زنده‌ای نیامد — دستی یا از فایل پرتفوی وارد کنید.';
  }

  return {
    success: Object.keys(prices).length > 0,
    message: message.trim(),
    prices: merged,
    isLive: Object.keys(prices).length > 0
  };
}



/**
 * Apply raw BrsApi / AllSymbols JSON (from paste or fetch)
 * Returns { updated: number, map: Map }
 */
async function applyBrsApiPayload(json, symbols = []) {
  let items = Array.isArray(json) ? json : (json.data || json.result || json.symbols || []);
  if (!Array.isArray(items) && json && typeof json === 'object') {
    // single object or keyed
    if (json.l18 || json.L18) items = [json];
    else items = Object.values(json).filter(x => x && typeof x === 'object');
  }
  if (!Array.isArray(items)) items = [];

  const map = new Map();
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const sym = normSym(item.l18 || item.L18 || item.symbol || item.name || '');
    if (!sym) continue;
    const price = Number(
      item.pl ?? item.PL ?? item.last ?? item.pc ?? item.PC ?? item.close ?? item.price ?? 0
    );
    if (price > 0) {
      map.set(sym, price);
      if (/\d$/.test(sym)) map.set(sym.replace(/\d+$/, ''), price);
    }
  }

  const target = symbols.length ? symbols : [...map.keys()];
  let updated = 0;
  const pricesOut = {};
  for (const sym of target) {
    let found = null;
    for (const k of symbolKeys(sym)) {
      if (map.has(k)) { found = map.get(k); break; }
    }
    if (found == null) {
      for (const [mk, mv] of map.entries()) {
        if (symbolKeys(sym).some(sk => mk === sk || mk.startsWith(sk) || sk.startsWith(mk))) {
          found = mv; break;
        }
      }
    }
    if (found != null) {
      pricesOut[sym] = found;
      await setPriceCache(sym, { price: found, source: 'brsapi' });
      updated++;
    }
  }
  return { updated, prices: pricesOut, totalInFeed: map.size };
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
