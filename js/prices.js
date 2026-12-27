/**
 * Price fetching - nerkhy + best-effort tsetmc via CORS proxy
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

/**
 * Best-effort: tsetmc instrument search then closing price
 * Often blocked; works sometimes via proxy
 */
async function tryTsetmcPrice(symbol) {
  try {
    const searchUrl = `https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/${encodeURIComponent(symbol)}/1`;
    const res = await fetchWithCorsFallback(searchUrl);
    if (!res.ok) return null;
    const data = await res.json();
    const list = data.instrumentSearch || data.InstrumentSearch || data || [];
    const arr = Array.isArray(list) ? list : [];
    if (!arr.length) return null;

    // Find best match by symbol name
    const norm = (s) => String(s || '').replace(/ي/g,'ی').replace(/ك/g,'ک').trim();
    const target = norm(symbol);
    let item = arr.find(x => norm(x.lVal18AFC || x.lVal18 || x.instrumentID) === target)
      || arr.find(x => norm(x.lVal18AFC || '').includes(target) || norm(x.lVal30 || '').includes(target))
      || arr[0];

    const insCode = item.insCode || item.InsCode || item.instrumentID;
    if (!insCode) return null;

    // Last closing / trade price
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
      message: 'برای API باید از آدرس http (مثل localhost) باز شود، نه فایل مستقیم.',
      prices: await getPrices(symbols),
      isLive: false
    };
  }

  const apiKey = await getSetting('apiKey', '');
  let prices = {};
  let message = '';

  // 1) nerkhy
  if (apiKey) {
    try {
      const url = `https://nerkhy.ir/v1/quotes?symbols=${encodeURIComponent(symbols.join(','))}`;
      const res = await fetchWithCorsFallback(url, { headers: { 'x-api-key': apiKey } });
      if (res.ok) {
        const json = await res.json();
        prices = parseNerkhyResponse(json);
        for (const [sym, price] of Object.entries(prices)) {
          await setPriceCache(sym, { price, source: 'nerkhy' });
        }
        if (Object.keys(prices).length) {
          message = `نرخی: ${Object.keys(prices).length} نماد. `;
        }
      } else {
        message = `نرخی HTTP ${res.status}. `;
      }
    } catch (err) {
      message = 'نرخی در دسترس نیست. ';
      console.warn(err);
    }
  } else {
    message = 'کلید API نیست. ';
  }

  // 2) tsetmc for missing symbols (limited, sequential to avoid flood)
  const missing = symbols.filter(s => prices[s] == null);
  if (missing.length) {
    message += 'تلاش از tsetmc... ';
    let got = 0;
    for (const sym of missing.slice(0, 12)) {
      const p = await tryTsetmcPrice(sym);
      if (p) {
        prices[sym] = p;
        await setPriceCache(sym, { price: p, source: 'tsetmc' });
        got++;
      }
    }
    if (got) message += `${got} نماد از tsetmc. `;
    else message += 'tsetmc هم پاسخ نداد (محدودیت شبکه/CORS). ';
  }

  const all = await getPrices(symbols);
  const merged = { ...all, ...prices };

  if (!Object.keys(prices).length) {
    message += 'قیمت زنده‌ای نیامد — دستی وارد کنید یا از اکسل کارگزاری استفاده کنید.';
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
