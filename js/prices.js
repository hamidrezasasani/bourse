/**
 * Live prices via BrsApi through CORS proxies / custom proxy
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

function normSym(s) {
  return String(s || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ۀ/g, 'ه')
    .replace(/\u200c/g, '')
    .replace(/\s+/g, '')
    .trim();
}

function baseSym(s) {
  return normSym(s).replace(/\d+$/, '');
}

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
  tryPush('pl', item.pl ?? item.PL);
  tryPush('pc', item.pc ?? item.PC);
  tryPush('pf', item.pf ?? item.PF);
  tryPush('py', item.py ?? item.PY);
  tryPush('last', item.last ?? item.Last);
  tryPush('close', item.close ?? item.Close);
  tryPush('price', item.price ?? item.Price);
  if (!candidates.length) return null;
  const order = ['pl', 'last', 'pc', 'close', 'price', 'pf', 'py'];
  candidates.sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field));
  return candidates[0];
}

function numField(item, ...keys) {
  for (const k of keys) {
    if (item[k] == null || item[k] === '') continue;
    let n = item[k];
    if (typeof n === 'string') n = n.replace(/,/g, '').replace(/٬/g, '').trim();
    n = Number(n);
    if (isFinite(n)) return n;
  }
  return null;
}

function buildBrsPriceIndex(items) {
  const exact = new Map();
  const byBase = new Map();
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const l18 = normSym(item.l18 || item.L18 || item.symbol || item.name || '');
    if (!l18) continue;
    const extracted = extractPriceFields(item);
    if (!extracted || extracted.price > 50_000_000) continue;
    const close = numField(item, 'pc', 'PC', 'close', 'Close');
    // plp = % change last, pcp = % change close (tsetmc naming)
    const lastPct = numField(item, 'plp', 'PLP');
    const closePct = numField(item, 'pcp', 'PCP');
    const lastChg = numField(item, 'plc', 'PLC');
    const closeChg = numField(item, 'pcc', 'PCC');
    // best bid/ask (تقاضا/عرضه) — tsetmc style pd1/po1/qd1/qo1
    const bidPrice = numField(item, 'pd1', 'PD1', 'bid', 'Bid');
    const askPrice = numField(item, 'po1', 'PO1', 'ask', 'Ask');
    const bidQty = numField(item, 'qd1', 'QD1', 'bidVol', 'bidqty');
    const askQty = numField(item, 'qo1', 'QO1', 'askVol', 'askqty');
    const entry = {
      price: extracted.price,
      field: extracted.field,
      l18,
      close: close != null && close > 0 ? close : null,
      lastPct,
      closePct,
      lastChg,
      closeChg,
      bidPrice: bidPrice != null && bidPrice > 0 ? bidPrice : null,
      askPrice: askPrice != null && askPrice > 0 ? askPrice : null,
      bidQty: bidQty != null && bidQty >= 0 ? bidQty : null,
      askQty: askQty != null && askQty >= 0 ? askQty : null
    };
    exact.set(l18, entry);
    const b = baseSym(l18);
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(entry);
  }
  return { exact, byBase, size: exact.size };
}

function matchSymbolPrice(symbol, index) {
  const n = normSym(symbol);
  if (index.exact.has(n)) return index.exact.get(n);
  const b = baseSym(symbol);
  for (const k of [b, b + '1', n + '1']) {
    if (index.exact.has(k)) return index.exact.get(k);
  }
  const list = index.byBase.get(b) || [];
  if (!list.length) return null;
  return list.find(e => e.l18 === n) ||
    list.find(e => e.l18 === b) ||
    list.find(e => e.l18 === b + '1') ||
    list[0];
}

async function applyBrsApiPayload(json, symbols = []) {
  let items = Array.isArray(json) ? json : (json.data || json.result || json.symbols || []);
  if (!Array.isArray(items) && json && typeof json === 'object') {
    if (json.l18 || json.L18) items = [json];
    else items = Object.values(json).filter(x => x && typeof x === 'object' && (x.l18 || x.L18 || x.pl != null || x.pc != null));
  }
  if (!Array.isArray(items)) items = [];

  const index = buildBrsPriceIndex(items);
  const target = symbols.length ? symbols : [...index.exact.keys()];
  let updated = 0;
  const pricesOut = {};
  const missed = [];
  const details = [];

  for (const sym of target) {
    const hit = matchSymbolPrice(sym, index);
    if (!hit) { missed.push(sym); continue; }
    const prev = await getPriceCache(sym);
    if (prev && prev.price > 0) {
      const ratio = hit.price / prev.price;
      if (ratio > 5 || ratio < 0.2) {
        details.push(sym + ': رد شد');
        continue;
      }
    }
    pricesOut[sym] = hit.price;
    await setPriceCache(sym, {
      price: hit.price,
      close: hit.close,
      lastPct: hit.lastPct,
      closePct: hit.closePct,
      lastChg: hit.lastChg,
      closeChg: hit.closeChg,
      bidPrice: hit.bidPrice,
      askPrice: hit.askPrice,
      bidQty: hit.bidQty,
      askQty: hit.askQty,
      source: 'brsapi',
      field: hit.field,
      matchedAs: hit.l18
    });
    updated++;
    details.push(sym + '<-' + hit.l18 + ' ' + hit.price);
  }
  return { updated, prices: pricesOut, totalInFeed: index.size, missed, details };
}

async function buildProxyUrlList(targetUrl) {
  const list = [];
  const custom = (await getSetting('priceProxyUrl', '')) || '';
  if (custom.trim()) {
    const base = custom.trim().replace(/\/$/, '');
    if (base.includes('{url}')) {
      list.push(base.replace('{url}', encodeURIComponent(targetUrl)));
    } else {
      list.push(base + '/?url=' + encodeURIComponent(targetUrl));
      list.push(base + '?url=' + encodeURIComponent(targetUrl));
    }
  }
  list.push('https://corsproxy.io/?' + encodeURIComponent(targetUrl));
  list.push('https://api.allorigins.win/raw?url=' + encodeURIComponent(targetUrl));
  list.push('https://cors.eu.org/' + targetUrl);
  list.push(targetUrl);
  return list;
}

async function fetchTextViaProxies(targetUrl) {
  const urls = await buildProxyUrlList(targetUrl);
  let lastErr = null;
  for (const u of urls) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      const res = await fetch(u, {
        signal: controller.signal,
        headers: { 'Accept': 'application/json,text/plain,*/*' }
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastErr = new Error('HTTP ' + res.status);
        continue;
      }
      const text = await res.text();
      if (!text || text.trim().startsWith('<!')) {
        lastErr = new Error('HTML instead of JSON');
        continue;
      }
      try {
        const j = JSON.parse(text);
        if (j && typeof j.contents === 'string') return j.contents;
      } catch (_) {}
      return text;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('all proxies failed');
}

let allSymbolsCache = { at: 0, data: null };
const ALL_SYMBOLS_TTL_MS = 3 * 60 * 1000; // 3 minutes

async function fetchBrsApiJson(apiKey) {
  const now = Date.now();
  if (allSymbolsCache.data && (now - allSymbolsCache.at) < ALL_SYMBOLS_TTL_MS) {
    return allSymbolsCache.data;
  }
  const target = 'https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=' + encodeURIComponent(apiKey) + '&type=1';
  const text = await fetchTextViaProxies(target);
  const json = JSON.parse(text);
  allSymbolsCache = { at: now, data: json };
  return json;
}

/** Faster for small portfolios: one Symbol.php per symbol (parallel batches) */
async function fetchBrsApiBySymbols(apiKey, symbols) {
  const results = [];
  const batchSize = 6;
  for (let i = 0; i < symbols.length; i += batchSize) {
    const batch = symbols.slice(i, i + batchSize);
    const parts = await Promise.all(batch.map(async (sym) => {
      const names = [...new Set([sym, baseSym(sym), baseSym(sym) + '1'])];
      for (const name of names) {
        try {
          const target = 'https://Api.BrsApi.ir/Tsetmc/Symbol.php?key=' + encodeURIComponent(apiKey)
            + '&l18=' + encodeURIComponent(name);
          const text = await fetchTextViaProxies(target);
          const json = JSON.parse(text);
          let item = null;
          if (Array.isArray(json)) item = json[0] || null;
          else if (json && (json.l18 || json.pl != null || json.pc != null)) item = json;
          else if (json && json.data) item = Array.isArray(json.data) ? json.data[0] : json.data;
          if (item) {
            // keep portfolio symbol for matching
            if (!item.l18) item.l18 = sym;
            return item;
          }
        } catch (e) {
          console.warn('symbol fetch', name, e);
        }
      }
      return null;
    }));
    for (const p of parts) if (p) results.push(p);
  }
  return results;
}

async function fetchLivePrices(symbols = []) {
  if (!navigator.onLine) {
    return { success: false, message: 'آفلاین هستید.', prices: await getPrices(symbols), isLive: false };
  }
  if (!symbols.length) {
    return { success: true, message: 'نمادی نیست', prices: {}, isLive: false };
  }
  if (location.protocol === 'file:') {
    return {
      success: false,
      message: 'از GitHub Pages یا localhost استفاده کنید.',
      prices: await getPrices(symbols),
      isLive: false
    };
  }

  const prices = {};
  let message = '';
  const brsKey = (await getSetting('brsApiKey', '')) || (await getSetting('apiKey', ''));

  if (brsKey) {
    try {
      let result;
      // Small portfolios: per-symbol is much faster than full AllSymbols (~1MB)
      const uniq = [...new Set(symbols.filter(s => s && s !== '-'))];
      if (uniq.length > 0 && uniq.length <= 40) {
        const items = await fetchBrsApiBySymbols(brsKey, uniq);
        result = await applyBrsApiPayload(items, uniq);
        // fill misses via AllSymbols once
        if (result.missed && result.missed.length) {
          try {
            const all = await fetchBrsApiJson(brsKey);
            const extra = await applyBrsApiPayload(all, result.missed);
            Object.assign(result.prices, extra.prices);
            result.updated += extra.updated;
            result.missed = extra.missed;
          } catch (_) {}
        }
      } else {
        const json = await fetchBrsApiJson(brsKey);
        result = await applyBrsApiPayload(json, symbols);
      }
      Object.assign(prices, result.prices);
      if (result.updated) message += 'آنلاین: ' + result.updated + ' نماد از BrsApi. ';
      else message += 'BrsApi وصل شد ولی نماد سبد پیدا نشد. ';
      if (result.missed && result.missed.length) {
        message += 'بدون قیمت: ' + result.missed.join('، ') + '. ';
      }
    } catch (err) {
      console.warn('live BrsApi failed', err);
      message += 'دریافت آنلاین ناموفق بود. ';
      const custom = await getSetting('priceProxyUrl', '');
      if (!custom) {
        message += 'در تنظیمات پروکسی بگذارید یا JSON بچسبانید. ';
      }
    }
  } else {
    message += 'کلید BrsApi تنظیم نشده. ';
  }

  const all = await getPrices(symbols);
  const merged = Object.assign({}, all, prices);
  if (!Object.keys(prices).length) message += 'قیمت زنده‌ای نیامد.';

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
