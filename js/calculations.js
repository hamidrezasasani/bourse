/**
 * Portfolio calculation engine
 * Method: Weighted Average Cost
 * Commission rates (standard TSE - applies to all brokers including Tadbirgaran Farda):
 *   Buy  : 0.3712%
 *   Sell : 0.88%   (includes 0.5% transfer tax)
 */

const DEFAULT_COMMISSION_BUY = 0.003712;   // 0.3712%
const DEFAULT_COMMISSION_SELL = 0.0088;    // 0.88%

/**
 * Calculate commission for a transaction
 */
function calcCommission(amount, type, buyRate = DEFAULT_COMMISSION_BUY, sellRate = DEFAULT_COMMISSION_SELL) {
  const rate = type === 'buy' ? buyRate : sellRate;
  return Math.round(amount * rate);
}

/**
 * Build portfolio holdings from transaction list
 * Returns Map: symbol -> { quantity, totalCost, avgPrice, realizedPnL, transactions }
 */
function buildPortfolio(transactions, buyRate = DEFAULT_COMMISSION_BUY, sellRate = DEFAULT_COMMISSION_SELL) {
  // Sort by date ascending
  const sorted = [...transactions].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return (a.id || 0) - (b.id || 0);
  });

  const holdings = new Map();

  for (const t of sorted) {
    // Skip cash flows
    if (t.type === 'deposit' || t.type === 'withdraw') continue;
    if (!t.symbol || t.symbol === '-') continue;

    const symbol = t.symbol.trim().toUpperCase();
    if (!holdings.has(symbol)) {
      holdings.set(symbol, {
        symbol,
        quantity: 0,
        totalCost: 0,       // cost basis of remaining shares (including buy commissions)
        avgPrice: 0,
        realizedPnL: 0,
        buyCount: 0,
        sellCount: 0,
        totalBought: 0,
        totalSold: 0
      });
    }

    const h = holdings.get(symbol);
    const value = t.quantity * t.price;
    const commission = t.commission != null
      ? t.commission
      : calcCommission(value, t.type, buyRate, sellRate);

    if (t.type === 'buy') {
      // Cost basis includes commission
      const cost = value + commission;
      h.totalCost += cost;
      h.quantity += t.quantity;
      h.buyCount += 1;
      h.totalBought += t.quantity;
    } else if (t.type === 'sell') {
      if (h.quantity <= 0) continue; // skip invalid sells

      const sellQty = Math.min(t.quantity, h.quantity);
      const avgCost = h.quantity > 0 ? h.totalCost / h.quantity : 0;
      const costOfSold = avgCost * sellQty;

      // Proceeds after commission
      const proceeds = value - commission;
      const pnl = proceeds - costOfSold;

      h.realizedPnL += pnl;
      h.totalCost -= costOfSold;
      h.quantity -= sellQty;
      h.sellCount += 1;
      h.totalSold += sellQty;

      // Clean up floating point
      if (h.quantity < 0.0001) {
        h.quantity = 0;
        h.totalCost = 0;
      }
    }

    h.avgPrice = h.quantity > 0 ? h.totalCost / h.quantity : 0;
  }

  // Remove zero holdings for display if needed, but keep realized PnL history
  return holdings;
}

/**
 * Calculate portfolio summary with current prices
 * prices: { symbol: lastPrice }
 */
function calculateSummary(transactions, prices = {}, buyRate = DEFAULT_COMMISSION_BUY, sellRate = DEFAULT_COMMISSION_SELL) {
  const holdings = buildPortfolio(transactions, buyRate, sellRate);

  let totalCost = 0;          // cost of remaining positions
  let totalMarketValue = 0;
  let totalRealizedPnL = 0;
  let totalUnrealizedPnL = 0;
  const positions = [];

  for (const [symbol, h] of holdings) {
    totalRealizedPnL += h.realizedPnL;

    if (h.quantity > 0) {
      const currentPrice = prices[symbol] ?? null;
      const marketValue = currentPrice != null ? h.quantity * currentPrice : null;
      const unrealized = marketValue != null ? marketValue - h.totalCost : null;

      totalCost += h.totalCost;
      if (marketValue != null) {
        totalMarketValue += marketValue;
        totalUnrealizedPnL += unrealized;
      }

      positions.push({
        symbol,
        quantity: h.quantity,
        avgPrice: h.avgPrice,
        totalCost: h.totalCost,
        currentPrice,
        marketValue,
        unrealizedPnL: unrealized,
        unrealizedPercent: unrealized != null && h.totalCost > 0
          ? (unrealized / h.totalCost) * 100
          : null,
        realizedPnL: h.realizedPnL,
        buyCount: h.buyCount,
        sellCount: h.sellCount
      });
    } else {
      // Closed position retained in history, including zero realized PnL
      positions.push({
        symbol,
        quantity: 0,
        avgPrice: 0,
        totalCost: 0,
        currentPrice: prices[symbol] ?? null,
        marketValue: 0,
        unrealizedPnL: 0,
        unrealizedPercent: 0,
        realizedPnL: h.realizedPnL,
        buyCount: h.buyCount,
        sellCount: h.sellCount
      });
    }
  }

  // Sort by market value desc
  positions.sort((a, b) => (b.marketValue || 0) - (a.marketValue || 0));

  const totalPnL = totalRealizedPnL + totalUnrealizedPnL;
  const totalReturnPercent = totalCost > 0
    ? ((totalMarketValue + totalRealizedPnL - totalCost) / totalCost) * 100
    : 0;

  return {
    positions,
    totalCost,
    totalMarketValue,
    totalRealizedPnL,
    totalUnrealizedPnL,
    totalPnL,
    totalReturnPercent,
    positionCount: positions.filter(p => p.quantity > 0).length
  };
}

/**
 * Format number with Persian/English digits and thousand separators
 */
function formatNumber(num, decimals = 0) {
  if (num == null || isNaN(num)) return '—';
  const fixed = Number(num).toFixed(decimals);
  const parts = fixed.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.join('.');
}

function formatCurrency(num) {
  return formatNumber(num, 0);
}

function formatPercent(num) {
  if (num == null || isNaN(num)) return '—';
  const sign = num > 0 ? '+' : '';
  return sign + formatNumber(num, 2) + '%';
}

/**
 * Group transactions by month for reports
 */
function groupByMonth(transactions) {
  const groups = {};
  for (const t of transactions) {
    const month = t.date.slice(0, 7); // YYYY-MM
    if (!groups[month]) groups[month] = [];
    groups[month].push(t);
  }
  return groups;
}


/**
 * Monthly cashflow + book/market value + P&L series
 * months sorted ascending for cumulative; caller may reverse for display
 */
function buildMonthlyPerformance(transactions, currentPrices = {}, buyRate = DEFAULT_COMMISSION_BUY, sellRate = DEFAULT_COMMISSION_SELL) {
  const sorted = [...transactions].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return (a.id || 0) - (b.id || 0);
  });

  const byMonth = {};
  for (const t of sorted) {
    if (!t.date || t.date.length < 7) continue;
    const m = t.date.slice(0, 7); // 1405/10
    if (!byMonth[m]) byMonth[m] = [];
    byMonth[m].push(t);
  }
  const months = Object.keys(byMonth).sort(); // ascending
  if (!months.length) return [];

  // holdings: symbol -> { qty, cost }
  const holdings = new Map();
  // last trade price seen per symbol (for approximate past MV)
  const lastPx = new Map();

  const bookValue = () => {
    let s = 0;
    for (const h of holdings.values()) {
      if (h.qty > 0) s += h.cost;
    }
    return s;
  };

  const marketValue = (preferCurrent) => {
    let s = 0;
    for (const [sym, h] of holdings.entries()) {
      if (h.qty <= 0) continue;
      let px = null;
      if (preferCurrent && currentPrices && currentPrices[sym] != null) px = currentPrices[sym];
      if (px == null && lastPx.has(sym)) px = lastPx.get(sym);
      if (px == null && h.qty > 0) px = h.cost / h.qty; // fallback avg
      s += h.qty * (px || 0);
    }
    return s;
  };

  const applyTx = (t) => {
    if (t.type === 'deposit' || t.type === 'withdraw') return 0;
    if (!t.symbol || t.symbol === '-') return 0;
    const sym = String(t.symbol).trim();
    if (!holdings.has(sym)) holdings.set(sym, { qty: 0, cost: 0 });
    const h = holdings.get(sym);
    const value = (t.quantity || 0) * (t.price || 0);
    const commission = t.commission != null ? t.commission : calcCommission(value, t.type, buyRate, sellRate);
    let realized = 0;

    if (t.type === 'buy') {
      h.cost += value + commission;
      h.qty += t.quantity;
      if (t.price > 0) lastPx.set(sym, t.price);
    } else if (t.type === 'sell') {
      if (h.qty <= 0) return 0;
      const sellQty = Math.min(t.quantity, h.qty);
      const avg = h.qty > 0 ? h.cost / h.qty : 0;
      const costSold = avg * sellQty;
      const proceeds = sellQty * t.price - (commission * (sellQty / (t.quantity || sellQty)));
      realized = proceeds - costSold;
      h.cost -= costSold;
      h.qty -= sellQty;
      if (h.qty <= 1e-9) { h.qty = 0; h.cost = 0; }
      if (t.price > 0) lastPx.set(sym, t.price);
    }
    return realized;
  };

  const rows = [];
  let cumulativePnL = 0;
  const latestMonth = months[months.length - 1];

  for (const m of months) {
    const startBook = bookValue();
    const startMV = marketValue(false);

    let moneyIn = 0, moneyOut = 0, buyValue = 0, sellValue = 0, realized = 0;
    for (const t of byMonth[m]) {
      if (t.type === 'deposit') moneyIn += Number(t.amount) || 0;
      else if (t.type === 'withdraw') moneyOut += Number(t.amount) || 0;
      else if (t.type === 'buy') {
        buyValue += (t.quantity * t.price) + (t.commission || 0);
        realized += applyTx(t);
      } else if (t.type === 'sell') {
        sellValue += (t.quantity * t.price) - (t.commission || 0);
        realized += applyTx(t);
      }
    }

    const endBook = bookValue();
    const isLatest = m === latestMonth;
    const endMV = marketValue(isLatest);
    const netCash = moneyIn - moneyOut;
    const netTrade = sellValue - buyValue;
    // Book at END of month = previous end + buys - cost of shares sold (tracked in applyTx)
    // Unrealized = end market value - end book value (same month)
    const unrealizedPnL = endMV - endBook;
    // Month P&L = realized only (from sells this month)
    const monthPnL = realized;
    cumulativePnL += monthPnL;

    rows.push({
      month: m,
      moneyIn,
      moneyOut,
      buyValue,
      sellValue,
      netCash,
      netTrade,
      startBook,
      endBook,
      startMV,
      endMV,
      unrealizedPnL,
      realizedPnL: realized,
      monthPnL,
      cumulativePnL,
      isLatest
    });
  }
  return rows;
}
