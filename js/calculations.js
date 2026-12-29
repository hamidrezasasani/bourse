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
