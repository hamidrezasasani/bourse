/**
 * Main application logic
 * مدیریت سبد بورسی - Local-First PWA
 */

let currentSection = 'dashboard';
let transactions = [];
let summary = null;
let currentPrices = {};
let commissionBuy = 0.003712;
let commissionSell = 0.0088;

// ===================== Init =====================
document.addEventListener('DOMContentLoaded', async () => {
  registerServiceWorker();
  setupNetworkListeners();
  setupNavigation();
  setupForms();
  setupImportExport();
  setupBrokerImport();
  setupPortfolioImport();
  setupBulkChecks();
  setupEditTxForm();
  setupDeviceFileInput();
  await ensureDefaultSettings();

  await loadSettings();
  await refreshData();

  // Local folder: reconnect and restore if browser storage is empty
  if (typeof syncFromFolderOnStartup === 'function') {
    try {
      const folderResult = await syncFromFolderOnStartup();
      if (folderResult && folderResult.action === 'restored') {
        await refreshData();
        updateSymbolList();
        renderDashboard();
        renderTransactions();
        renderPrices();
        showToast('اطلاعات از پوشه محلی بازیابی شد (' + folderResult.count + ' تراکنش)', 'success');
      } else if (folderResult && folderResult.connected) {
        updateFolderStatusUI();
      }
    } catch (e) { console.warn('folder sync', e); }
  }
  updateFolderStatusUI && updateFolderStatusUI();

  updateSymbolList();
  initJalaliDatepicker();
  showSection('dashboard');
});

function initJalaliDatepicker() {
  if (typeof jalaliDatepicker === 'undefined') {
    console.warn('jalaliDatepicker not loaded');
    return;
  }
  jalaliDatepicker.startWatch({
    selector: 'input[data-jdp]',
    time: false,
    autoHide: true,
    hideAfterChange: true,
    showTodayBtn: true,
    showEmptyBtn: false,
    topSpace: 4,
    bottomSpace: 4,
    overflowSpace: 8,
    dayRendering: null,
    zIndex: 2000
  });
  // Set today as default
  setTodayShamsi();
}

/** Convert Gregorian to Jalali (simple algorithm) */
function gregorianToJalali(gy, gm, gd) {
  const g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  let jy = (gy <= 1600) ? 0 : 979;
  gy -= (gy <= 1600) ? 621 : 1600;
  const gy2 = (gm > 2) ? (gy + 1) : gy;
  let days = (365 * gy) + Math.floor((gy2 + 3) / 4) - Math.floor((gy2 + 99) / 100)
    + Math.floor((gy2 + 399) / 400) - 80 + gd + g_d_m[gm - 1];
  jy += 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  const jm = (days < 186) ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + ((days < 186) ? (days % 31) : ((days - 186) % 30));
  return [jy, jm, jd];
}

function setTodayShamsi() {
  const now = new Date();
  const [jy, jm, jd] = gregorianToJalali(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const pad = (n) => String(n).padStart(2, '0');
  const shamsi = jy + '/' + pad(jm) + '/' + pad(jd);
  const input = document.getElementById('input-date');
  if (input) input.value = shamsi;
}


function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(console.warn);
  }
}

function setupNetworkListeners() {
  const banner = document.getElementById('offline-banner');
  const status = document.getElementById('network-status');

  function updateStatus() {
    if (navigator.onLine) {
      banner.classList.remove('show');
      status.className = 'status-badge online';
      status.innerHTML = '<span class="status-dot"></span> آنلاین';
    } else {
      banner.classList.add('show');
      status.className = 'status-badge offline';
      status.innerHTML = '<span class="status-dot"></span> آفلاین';
    }
  }

  window.addEventListener('online', updateStatus);
  window.addEventListener('offline', updateStatus);
  updateStatus();
}

// ===================== Navigation =====================
function setupNavigation() {
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const section = btn.dataset.section;
      showSection(section);
    });
  });
}

function showSection(name) {
  currentSection = name;
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));

  const sectionEl = document.getElementById(`section-${name}`);
  const btnEl = document.querySelector(`.nav-btn[data-section="${name}"]`);
  if (sectionEl) sectionEl.classList.add('active');
  if (btnEl) btnEl.classList.add('active');

  if (name === 'dashboard') renderDashboard();
  if (name === 'transactions') renderTransactions();
  if (name === 'reports') renderReports();
  if (name === 'prices') renderPrices(); // async ok
  if (name === 'settings') renderSettings();
  if (name === 'prices') updateBrsApiOpenLink();
}

// ===================== Data =====================
async function loadSettings() {
  commissionBuy = await getSetting('commissionBuy', 0.003712);
  commissionSell = await getSetting('commissionSell', 0.0088);
}

async function refreshData() {
  // note: body continues below
  transactions = await getAllTransactions();
  const symbols = [...new Set(transactions.map(t => t.symbol))];
  currentPrices = await getPrices(symbols);
  summary = calculateSummary(transactions, currentPrices, commissionBuy, commissionSell);

  if (typeof scheduleFolderAutoSave === "function") scheduleFolderAutoSave();
}

// ===================== Dashboard =====================
function renderDashboard() {
  if (!summary) return;

  const { totalMarketValue, totalCost, totalRealizedPnL, totalUnrealizedPnL, totalPnL, positionCount } = summary;

  document.getElementById('stat-value').textContent = formatCurrency(totalMarketValue);
  document.getElementById('stat-cost').textContent = formatCurrency(totalCost);

  const realizedEl = document.getElementById('stat-realized');
  realizedEl.textContent = formatCurrency(totalRealizedPnL);
  realizedEl.className = 'stat-value ' + (totalRealizedPnL >= 0 ? 'positive' : 'negative');

  const unrealizedEl = document.getElementById('stat-unrealized');
  unrealizedEl.textContent = formatCurrency(totalUnrealizedPnL);
  unrealizedEl.className = 'stat-value ' + (totalUnrealizedPnL >= 0 ? 'positive' : 'negative');

  const totalEl = document.getElementById('stat-total-pnl');
  totalEl.textContent = formatCurrency(totalPnL);
  totalEl.className = 'stat-value ' + (totalPnL >= 0 ? 'positive' : 'negative');

  document.getElementById('stat-count').textContent = positionCount;

  renderPositionsTable();
  updatePriceTimestampUI();
}

/** Dashboard column definitions */
const DASH_COLS = [
  { id: 'symbol', label: 'نماد', always: true },
  { id: 'qty', label: 'تعداد', defaultOn: false },
  { id: 'avg', label: 'میانگین', defaultOn: false },
  { id: 'last', label: 'آخرین قیمت', defaultOn: true },
  { id: 'close', label: 'پایانی', defaultOn: true },
  { id: 'lastPct', label: '% آخرین', defaultOn: true },
  { id: 'closePct', label: '% پایانی', defaultOn: true },
  { id: 'bidPrice', label: 'قیمت تقاضا', defaultOn: false },
  { id: 'bidQty', label: 'حجم تقاضا', defaultOn: false },
  { id: 'askPrice', label: 'قیمت عرضه', defaultOn: false },
  { id: 'askQty', label: 'حجم عرضه', defaultOn: false },
  { id: 'value', label: 'ارزش', defaultOn: true },
  { id: 'upl', label: 'سود/زیان تحقق‌نیافته', defaultOn: false },
  { id: 'rpl', label: 'سود/زیان تحقق‌یافته', defaultOn: false }
];

let dashColVisible = null;

async function loadDashColPrefs() {
  const saved = await getSetting('dashCols', null);
  dashColVisible = {};
  for (const c of DASH_COLS) {
    if (c.always) dashColVisible[c.id] = true;
    else if (saved && typeof saved[c.id] === 'boolean') dashColVisible[c.id] = saved[c.id];
    else dashColVisible[c.id] = !!c.defaultOn;
  }
}

async function saveDashColPrefs() {
  await setSetting('dashCols', dashColVisible);
}

function toggleDashColumns() {
  const box = document.getElementById('dash-col-toggles');
  const button = document.getElementById('btn-dash-cols');
  if (!box || !button) return;
  const opening = box.hidden;
  box.hidden = !opening;
  button.setAttribute('aria-expanded', String(opening));
  button.textContent = opening ? '− بستن ستون‌ها' : '＋ نمایش ستون‌ها';
}

function setupDashColToggles() {
  const box = document.getElementById('dash-col-toggles');
  if (!box || box.dataset.ready) return;
  box.dataset.ready = '1';
  box.innerHTML = '';
  for (const c of DASH_COLS) {
    if (c.always) continue;
    const lab = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !dashColVisible || dashColVisible[c.id] !== false;
    cb.dataset.col = c.id;
    cb.addEventListener('change', async () => {
      if (!dashColVisible) await loadDashColPrefs();
      dashColVisible[c.id] = cb.checked;
      await saveDashColPrefs();
      renderPositionsTable();
    });
    lab.appendChild(cb);
    lab.appendChild(document.createTextNode(' ' + c.label));
    box.appendChild(lab);
  }
}

function fmtPct(v) {
  if (v == null || !isFinite(v)) return '—';
  const cls = v > 0 ? 'positive' : (v < 0 ? 'negative' : '');
  const sign = v > 0 ? '+' : '';
  return `<span class="${cls}">${sign}${Number(v).toFixed(2)}٪</span>`;
}

function togglePositionDetails(key) {
  const row = document.getElementById('position-details-' + key);
  const button = document.getElementById('position-expand-' + key);
  if (!row || !button) return;
  const opening = row.hidden;
  row.hidden = !opening;
  button.textContent = opening ? '−' : '+';
  button.setAttribute('aria-expanded', String(opening));
}

function openSymbolTransactions(symbol) {
  transactionSymbolFilter = String(symbol || '').trim().toUpperCase();
  showSection('transactions');
  renderTransactions();
}


function backToDashboardFromSymbol() {
  const sym = transactionSymbolFilter;
  clearTransactionSymbolFilter();
  showSection('dashboard');
  renderDashboard();
  if (sym) {
    setTimeout(() => {
      const rows = document.querySelectorAll('#positions-body tr');
      for (const row of rows) {
        if (row.textContent && row.textContent.includes(sym)) {
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          row.style.outline = '2px solid var(--accent)';
          setTimeout(() => { row.style.outline = ''; }, 2000);
          break;
        }
      }
    }, 250);
  }
}
window.backToDashboardFromSymbol = backToDashboardFromSymbol;

function clearTransactionSymbolFilter() {
  transactionSymbolFilter = '';
  renderTransactions();
}

let transactionSymbolFilter = '';

async function renderPositionsTable() {
  if (!dashColVisible) await loadDashColPrefs();
  setupDashColToggles();
  document.querySelectorAll('#dash-col-toggles input[data-col]').forEach(cb => {
    cb.checked = !!dashColVisible[cb.dataset.col];
  });

  const cols = DASH_COLS.filter(c => c.always || dashColVisible[c.id]);
  const head = document.getElementById('positions-head');
  const tbody = document.getElementById('positions-body');
  if (!head || !tbody) return;
  head.innerHTML = cols.map(c => `<th>${c.label}</th>`).join('');

  const showClosed = !!document.getElementById('show-closed-positions')?.checked;
  const positions = (summary?.positions || []).filter(p => showClosed || p.quantity > 0);
  if (!positions.length) {
    tbody.innerHTML = `<tr><td colspan="${cols.length}" class="empty-state">${showClosed ? 'هنوز نمادی ثبت نشده است' : 'موقعیت بازی وجود ندارد'}</td></tr>`;
    return;
  }

  const metas = {};
  for (const p of positions) metas[p.symbol] = await getPriceMeta(p.symbol);

  tbody.innerHTML = positions.map((p, index) => {
    const meta = metas[p.symbol] || {};
    const last = p.currentPrice != null ? p.currentPrice : meta.price;
    const close = meta.close != null ? meta.close : null;
    const key = 'p' + index;
    const encodedSymbol = encodeURIComponent(p.symbol);
    const cells = {
      symbol: `<td class="symbol-cell"><button type="button" class="expand-symbol-btn" id="position-expand-${key}" aria-expanded="false" onclick="togglePositionDetails('${key}')">+</button><button type="button" class="symbol-link" onclick="openSymbolTransactions(decodeURIComponent('${encodedSymbol}'))">${p.symbol}</button>${p.quantity <= 0 ? '<small class="closed-tag">بدون مانده</small>' : ''}</td>`,
      qty: `<td class="num">${formatNumber(p.quantity)}</td>`,
      avg: `<td class="num">${formatCurrency(p.avgPrice)}</td>`,
      last: `<td class="num">${last != null ? formatCurrency(last) : '—'}</td>`,
      close: `<td class="num">${close != null ? formatCurrency(close) : '—'}</td>`,
      lastPct: `<td class="num">${fmtPct(meta.lastPct)}</td>`,
      closePct: `<td class="num">${fmtPct(meta.closePct)}</td>`,
      bidPrice: `<td class="num">${meta.bidPrice != null ? formatCurrency(meta.bidPrice) : '—'}</td>`,
      bidQty: `<td class="num">${meta.bidQty != null ? formatNumber(meta.bidQty) : '—'}</td>`,
      askPrice: `<td class="num">${meta.askPrice != null ? formatCurrency(meta.askPrice) : '—'}</td>`,
      askQty: `<td class="num">${meta.askQty != null ? formatNumber(meta.askQty) : '—'}</td>`,
      value: `<td class="num">${p.marketValue != null ? formatCurrency(p.marketValue) : '—'}</td>`,
      upl: `<td class="num ${p.unrealizedPnL >= 0 ? 'positive' : 'negative'}">${p.unrealizedPnL != null ? formatCurrency(p.unrealizedPnL) : '—'}${p.unrealizedPercent != null ? `<br><small>${formatPercent(p.unrealizedPercent)}</small>` : ''}</td>`,
      rpl: `<td class="num ${p.realizedPnL >= 0 ? 'positive' : 'negative'}">${formatCurrency(p.realizedPnL)}</td>`
    };
    const main = '<tr>' + cols.map(c => cells[c.id]).join('') + '</tr>';
    const details = `<tr class="position-detail-row" id="position-details-${key}" hidden><td colspan="${cols.length}"><div class="position-details"><span>تعداد: <b>${formatNumber(p.quantity)}</b></span><span>قیمت میانگین: <b>${formatCurrency(p.avgPrice)}</b></span><span>سود تحقق‌یافته: <b class="${p.realizedPnL >= 0 ? 'positive' : 'negative'}">${formatCurrency(p.realizedPnL)}</b></span><span>سود تحقق‌نیافته: <b class="${(p.unrealizedPnL || 0) >= 0 ? 'positive' : 'negative'}">${p.unrealizedPnL == null ? '—' : formatCurrency(p.unrealizedPnL)}</b></span></div></td></tr>`;
    return main + details;
  }).join('');
}

// ===================== Transactions =====================
function isCashType(type) {
  return type === 'deposit' || type === 'withdraw';
}

function toggleTxFormFields() {
  const type = document.getElementById('select-type').value;
  const cash = isCashType(type);
  const show = (id, on) => {
    const el = document.getElementById(id);
    if (el) el.style.display = on ? '' : 'none';
  };
  show('grp-symbol', !cash);
  show('grp-quantity', !cash);
  show('grp-price', !cash);
  show('grp-amount', cash);
  const sym = document.getElementById('input-symbol');
  const qty = document.getElementById('input-quantity');
  const price = document.getElementById('input-price');
  const amount = document.getElementById('input-amount');
  if (sym) sym.required = !cash;
  if (qty) qty.required = !cash;
  if (price) price.required = !cash;
  if (amount) amount.required = cash;
  updateCommissionPreview();
}

function setupForms() {
  const form = document.getElementById('form-transaction');
  const typeEl = document.getElementById('select-type');
  if (typeEl) typeEl.addEventListener('change', toggleTxFormFields);
  toggleTxFormFields();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = document.getElementById('select-type').value;
    const date = document.getElementById('input-date').value;
    const noteEl = document.getElementById('input-note') || form.note;
    const note = noteEl ? noteEl.value.trim() : '';
    const cash = isCashType(type);

    if (!date) {
      showToast('تاریخ را وارد کنید', 'error');
      return;
    }

    let transaction;
    if (cash) {
      const amount = Number(document.getElementById('input-amount').value);
      if (!amount || amount <= 0) {
        showToast('مبلغ دریافت/پرداخت را وارد کنید', 'error');
        return;
      }
      transaction = {
        type,
        symbol: '-',
        quantity: 0,
        price: 0,
        commission: 0,
        amount,
        date,
        note: note || (type === 'deposit' ? 'دریافت' : 'پرداخت'),
        createdAt: new Date().toISOString()
      };
    } else {
      const symbol = document.getElementById('input-symbol').value.trim();
      const quantity = Number(document.getElementById('input-quantity').value);
      const price = Number(document.getElementById('input-price').value);
      if (!symbol || quantity <= 0 || price <= 0) {
        showToast('نماد، تعداد و قیمت را کامل وارد کنید', 'error');
        return;
      }
      const value = quantity * price;
      const commission = calcCommission(value, type, commissionBuy, commissionSell);
      transaction = {
        type,
        symbol,
        quantity,
        price,
        commission,
        date,
        note,
        createdAt: new Date().toISOString()
      };
    }

    try {
      await addTransaction(transaction);
      form.reset();
      setTodayShamsi();
      toggleTxFormFields();
      await refreshData();
      updateSymbolList();
      renderTransactions();
      renderDashboard();
      showToast('تراکنش با موفقیت ثبت شد', 'success');
    } catch (err) {
      showToast('خطا در ثبت تراکنش', 'error');
      console.error(err);
    }
  });

  ['input-quantity', 'input-price', 'select-type', 'input-amount'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', updateCommissionPreview);
  });
}


function updateCommissionPreview() {
  const type = document.getElementById('select-type')?.value;
  const el = document.getElementById('commission-preview');
  if (!el) return;
  if (type === 'deposit' || type === 'withdraw') {
    const amount = Number(document.getElementById('input-amount')?.value) || 0;
    el.textContent = amount > 0
      ? ((type === 'deposit' ? 'ورود پول: ' : 'خروج پول: ') + formatCurrency(amount) + ' ریال')
      : '';
    return;
  }
  const qty = Number(document.getElementById('input-quantity')?.value) || 0;
  const price = Number(document.getElementById('input-price')?.value) || 0;
  const value = qty * price;
  const commission = calcCommission(value, type, commissionBuy, commissionSell);
  el.textContent = value > 0 ? `کارمزد تقریبی: ${formatCurrency(commission)} ریال` : '';
}

function renderTransactions() {
  const tbody = document.getElementById('transactions-body');
  const bulkBar = document.getElementById('bulk-bar');
  const filtered = transactionSymbolFilter ? transactions.filter(t => t.symbol && String(t.symbol).trim().toUpperCase() === transactionSymbolFilter) : transactions;
  const sorted = [...filtered].sort((a, b) => b.date.localeCompare(a.date) || (b.id || 0) - (a.id || 0));
  const filterBar = document.getElementById('transaction-symbol-filter');
  const filterLabel = document.getElementById('transaction-symbol-filter-label');
  if (filterBar) filterBar.hidden = !transactionSymbolFilter;
  if (filterLabel && transactionSymbolFilter) filterLabel.textContent = `تراکنش‌های نماد ${transactionSymbolFilter}`;

  if (bulkBar) {
    if (sorted.length > 0) bulkBar.classList.add('show');
    else bulkBar.classList.remove('show');
  }

  if (sorted.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state">${transactionSymbolFilter ? 'برای این نماد تراکنشی ثبت نشده است' : 'تراکنشی ثبت نشده'}</td></tr>`;
    return;
  }

  tbody.innerHTML = sorted.map(t => {
    const typeLabel = { buy: 'خرید', sell: 'فروش', deposit: 'دریافت', withdraw: 'پرداخت' }[t.type] || t.type;
    const typeClass = t.type === 'buy' || t.type === 'deposit' ? 'positive' : 'negative';
    const isCash = t.type === 'deposit' || t.type === 'withdraw';
    const qty = isCash ? '—' : formatNumber(t.quantity);
    const price = isCash ? '—' : formatCurrency(t.price);
    const commission = isCash ? '—' : formatCurrency(t.commission);
    const value = isCash
      ? formatCurrency(t.amount || 0)
      : formatCurrency(t.quantity * t.price);
    return `
    <tr>
      <td><input type="checkbox" class="tx-check tx-row-check" data-id="${t.id}"></td>
      <td>${t.date}</td>
      <td><strong>${isCash ? '—' : t.symbol}</strong></td>
      <td><span class="${typeClass}">${typeLabel}</span></td>
      <td class="num">${qty}</td>
      <td class="num">${price}</td>
      <td class="num">${commission}</td>
      <td class="num">${value}</td>
      <td style="white-space:nowrap">
        <button class="btn btn-sm btn-secondary" onclick="openEditTx(${t.id})">ویرایش</button>
        <button class="btn btn-sm btn-danger" onclick="deleteTx(${t.id})">حذف</button>
      </td>
    </tr>`;
  }).join('');

  updateSelectedCount();
}


function openEditTx(id) {
  const t = transactions.find(x => x.id === id);
  if (!t) return;
  document.getElementById('edit-tx-id').value = t.id;
  document.getElementById('edit-type').value = t.type || 'buy';
  document.getElementById('edit-symbol').value = t.symbol || '';
  document.getElementById('edit-quantity').value = t.quantity != null ? t.quantity : '';
  document.getElementById('edit-price').value = t.price != null ? t.price : '';
  document.getElementById('edit-commission').value = t.commission != null ? t.commission : '';
  document.getElementById('edit-amount').value = t.amount != null ? t.amount : '';
  document.getElementById('edit-date').value = t.date || '';
  document.getElementById('edit-note').value = t.note || '';
  const modal = document.getElementById('modal-edit-tx');
  modal.classList.add('open');
  // toggle cash fields
  toggleEditCashFields();
}

function closeEditTx() {
  const modal = document.getElementById('modal-edit-tx');
  if (modal) modal.classList.remove('open');
}

function toggleEditCashFields() {
  const type = document.getElementById('edit-type').value;
  const isCash = type === 'deposit' || type === 'withdraw';
  document.getElementById('edit-symbol').disabled = isCash;
  document.getElementById('edit-quantity').disabled = isCash;
  document.getElementById('edit-price').disabled = isCash;
  document.getElementById('edit-commission').disabled = isCash;
  document.getElementById('edit-amount').disabled = !isCash;
}

function setupEditTxForm() {
  const form = document.getElementById('form-edit-tx');
  if (!form || form.dataset.ready) return;
  form.dataset.ready = '1';
  document.getElementById('edit-type').addEventListener('change', toggleEditCashFields);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = Number(document.getElementById('edit-tx-id').value);
    const type = document.getElementById('edit-type').value;
    const isCash = type === 'deposit' || type === 'withdraw';
    const updated = {
      id,
      type,
      symbol: isCash ? '-' : document.getElementById('edit-symbol').value.trim(),
      quantity: isCash ? 0 : Number(document.getElementById('edit-quantity').value),
      price: isCash ? 0 : Number(document.getElementById('edit-price').value),
      commission: isCash ? 0 : Number(document.getElementById('edit-commission').value || 0),
      amount: isCash ? Number(document.getElementById('edit-amount').value || 0) : undefined,
      date: document.getElementById('edit-date').value.trim(),
      note: document.getElementById('edit-note').value.trim()
    };
    if (!updated.date) {
      showToast('تاریخ الزامی است', 'error');
      return;
    }
    if (!isCash && (!updated.symbol || updated.quantity <= 0 || updated.price <= 0)) {
      showToast('نماد، تعداد و قیمت را درست وارد کنید', 'error');
      return;
    }
    if (isCash && updated.amount <= 0) {
      showToast('مبلغ را وارد کنید', 'error');
      return;
    }
    try {
      // keep createdAt if exists
      const old = transactions.find(x => x.id === id);
      if (old && old.createdAt) updated.createdAt = old.createdAt;
      updated.updatedAt = new Date().toISOString();
      await updateTransaction(updated);
      closeEditTx();
      await refreshData();
      updateSymbolList();
      renderTransactions();
      renderDashboard();
      showToast('تراکنش ویرایش شد', 'success');
    } catch (err) {
      console.error(err);
      showToast('خطا در ذخیره ویرایش', 'error');
    }
  });
}

async function deleteTx(id) {
  if (!confirm('آیا از حذف این تراکنش مطمئن هستید؟')) return;
  try {
    await deleteTransaction(id);
    await refreshData();
    renderTransactions();
    renderDashboard();
    showToast('تراکنش حذف شد', 'success');
  } catch (err) {
    showToast('خطا در حذف', 'error');
  }
}

// ===================== Reports =====================
function renderReports() {
  if (!summary) return;

  // Performance by symbol
  const tbody = document.getElementById('report-symbols-body');
  if (summary.positions.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">داده‌ای وجود ندارد</td></tr>`;
  } else {
    tbody.innerHTML = summary.positions.map(p => {
      const totalPnL = (p.realizedPnL || 0) + (p.unrealizedPnL || 0);
      return `
        <tr>
          <td><strong>${p.symbol}</strong></td>
          <td class="num">${formatNumber(p.quantity)}</td>
          <td class="num">${formatCurrency(p.totalCost)}</td>
          <td class="num ${p.realizedPnL >= 0 ? 'positive' : 'negative'}">${formatCurrency(p.realizedPnL)}</td>
          <td class="num ${p.unrealizedPnL >= 0 ? 'positive' : 'negative'}">${p.unrealizedPnL != null ? formatCurrency(p.unrealizedPnL) : '—'}</td>
          <td class="num ${totalPnL >= 0 ? 'positive' : 'negative'}">${formatCurrency(totalPnL)}</td>
        </tr>
      `;
    }).join('');
  }

  // Monthly cash + trade summary
  const monthly = groupByMonth(transactions);
  const months = Object.keys(monthly).sort().reverse();
  const monthBody = document.getElementById('report-monthly-body');

  if (months.length === 0) {
    monthBody.innerHTML = `<tr><td colspan="7" class="empty-state">داده‌ای وجود ندارد</td></tr>`;
  } else {
    monthBody.innerHTML = months.map(m => {
      const list = monthly[m];
      const buys = list.filter(t => t.type === 'buy');
      const sells = list.filter(t => t.type === 'sell');
      const deposits = list.filter(t => t.type === 'deposit');
      const withdraws = list.filter(t => t.type === 'withdraw');
      const buyValue = buys.reduce((s, t) => s + (t.quantity * t.price) + (t.commission || 0), 0);
      const sellValue = sells.reduce((s, t) => s + (t.quantity * t.price) - (t.commission || 0), 0);
      const moneyIn = deposits.reduce((s, t) => s + (Number(t.amount) || 0), 0);
      const moneyOut = withdraws.reduce((s, t) => s + (Number(t.amount) || 0), 0);
      const netCash = moneyIn - moneyOut;
      const netTrade = sellValue - buyValue;
      return `
        <tr>
          <td>${m}</td>
          <td class="num positive">${formatCurrency(moneyIn)}</td>
          <td class="num">${formatCurrency(buyValue)}</td>
          <td class="num">${formatCurrency(sellValue)}</td>
          <td class="num negative">${formatCurrency(moneyOut)}</td>
          <td class="num ${netCash >= 0 ? 'positive' : 'negative'}">${formatCurrency(netCash)}</td>
          <td class="num ${netTrade >= 0 ? 'positive' : 'negative'}">${formatCurrency(netTrade)}</td>
        </tr>
      `;
    }).join('');
  }
}

// ===================== Prices =====================
async function renderPrices() {
  const symbols = [...new Set(transactions.map(t => t.symbol).filter(Boolean))];
  const tbody = document.getElementById('prices-body');

  if (symbols.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">ابتدا تراکنش ثبت کنید</td></tr>`;
    return;
  }

  const rows = [];
  for (const s of symbols) {
    const meta = await getPriceMeta(s);
    const price = meta ? meta.price : (currentPrices[s] ?? null);
    const source = meta ? ((meta.source || '—') + (meta.matchedAs && meta.matchedAs !== s ? ' (' + meta.matchedAs + ')' : '')) : '—';
    const sourceLabel = {
      'nerkhy': 'نرخی',
      'manual': 'دستی',
      'tsetmc': 'tsetmc'
    }[source] || source;
    let timeStr = '—';
    if (meta && meta.updatedAt) {
      const d = new Date(meta.updatedAt);
      timeStr = d.toLocaleString('fa-IR');
    }
    rows.push(`
      <tr>
        <td><strong>${s}</strong></td>
        <td class="num">${price != null ? formatCurrency(price) : '—'}</td>
        <td>${sourceLabel}</td>
        <td class="text-sm text-muted">${timeStr}</td>
        <td>
          <input type="number" id="price-input-${s}" placeholder="قیمت جدید" style="width:120px" value="">
        </td>
        <td>
          <button class="btn btn-sm btn-primary" onclick="updatePrice('${s}')">ذخیره</button>
        </td>
      </tr>
    `);
  }
  tbody.innerHTML = rows.join('');

  const msg = document.getElementById('price-status');
  if (!navigator.onLine) {
    msg.textContent = 'آفلاین هستید. فقط قیمت‌های دستی و ذخیره‌شده در دسترس است.';
    msg.style.color = 'var(--warning)';
  } else {
    msg.textContent = 'دکمه «تلاش برای به‌روزرسانی» قیمت را از API می‌گیرد. در صورت نبود قیمت، دستی وارد کنید.';
    msg.style.color = 'var(--text-secondary)';
  }
}

async function updatePrice(symbol) {
  const input = document.getElementById(`price-input-${symbol}`);
  const price = Number(input.value);
  if (!price || price <= 0) {
    showToast('قیمت معتبر وارد کنید', 'error');
    return;
  }
  await setManualPrice(symbol, price);
  currentPrices[symbol] = price;
  summary = calculateSummary(transactions, currentPrices, commissionBuy, commissionSell);
  renderPrices();
  renderDashboard();
  showToast(`قیمت ${symbol} به‌روز شد`, 'success');
}

async function refreshLivePrices() {
  if (!navigator.onLine) {
    showToast('آفلاین هستید. قیمت لحظه‌ای در دسترس نیست.', 'error');
    return;
  }
  const symbols = [...new Set(transactions.map(t => t.symbol))];
  const result = await fetchLivePrices(symbols);
  currentPrices = { ...currentPrices, ...result.prices };
  summary = calculateSummary(transactions, currentPrices, commissionBuy, commissionSell);
  renderPrices();
  renderDashboard();
  showToast(result.message, result.success ? 'success' : 'error');
}

// ===================== Settings =====================
async function renderSettings() {
  document.getElementById('setting-buy-rate').value = (commissionBuy * 100).toFixed(4);
  document.getElementById('setting-sell-rate').value = (commissionSell * 100).toFixed(4);

  // API Key
  const apiKey = await getSetting('brsApiKey', '');
  const apiInput = document.getElementById('setting-brs-api-key');
  if (apiInput) apiInput.value = apiKey || DEFAULT_BRS_API_KEY || '';
  const proxyInput = document.getElementById('setting-price-proxy');
  if (proxyInput) proxyInput.value = (await getSetting('priceProxyUrl', '')) || DEFAULT_PRICE_PROXY || '';

  // Load saved Drive backup URL
  const savedUrl = await getSetting('backupDriveUrl', '');
  const urlInput = document.getElementById('backup-drive-url');
  if (urlInput) {
    urlInput.value = savedUrl || '';
  }
  updateBackupUrlStatus(savedUrl);
}

async function savePriceProxy() {
  const el = document.getElementById('setting-price-proxy');
  const v = el ? el.value.trim() : '';
  await setSetting('priceProxyUrl', v);
  showToast(v ? 'پروکسی ذخیره شد' : 'پروکسی پاک شد', 'success');
}

async function saveApiKey() {
  const key = document.getElementById('setting-brs-api-key').value.trim();
  await setSetting('brsApiKey', key);
  showToast(key ? 'کلید API ذخیره شد' : 'کلید API پاک شد', 'success');
}

function updateBackupUrlStatus(url) {
  const status = document.getElementById('backup-url-status');
  if (!status) return;
  if (url) {
    status.textContent = 'لینک ذخیره شده است. می‌توانید با دکمه «بازیابی از لینک درایو» داده‌ها را بارگذاری کنید.';
    status.style.color = 'var(--success)';
  } else {
    status.textContent = '';
  }
}

async function saveSettings() {
  const buy = Number(document.getElementById('setting-buy-rate').value) / 100;
  const sell = Number(document.getElementById('setting-sell-rate').value) / 100;

  if (isNaN(buy) || isNaN(sell) || buy < 0 || sell < 0) {
    showToast('نرخ کارمزد نامعتبر است', 'error');
    return;
  }

  commissionBuy = buy;
  commissionSell = sell;
  await setSetting('commissionBuy', buy);
  await setSetting('commissionSell', sell);

  summary = calculateSummary(transactions, currentPrices, commissionBuy, commissionSell);
  renderDashboard();
  showToast('تنظیمات ذخیره شد', 'success');
}

async function saveBackupUrl() {
  const url = document.getElementById('backup-drive-url').value.trim();
  if (!url) {
    showToast('لینک را وارد کنید', 'error');
    return;
  }
  if (!url.includes('drive.google.com') && !url.includes('docs.google.com')) {
    showToast('لینک باید مربوط به گوگل درایو باشد', 'error');
    return;
  }
  await setSetting('backupDriveUrl', url);
  updateBackupUrlStatus(url);
  showToast('لینک پشتیبان ذخیره شد', 'success');
}

/**
 * Convert a normal Google Drive share link to a direct download URL
 */
function toDirectDriveUrl(url) {
  // Already a direct link
  if (url.includes('uc?export=download') || url.includes('uc?id=')) {
    return url;
  }

  // Extract file ID from common formats
  // https://drive.google.com/file/d/FILE_ID/view?usp=sharing
  // https://drive.google.com/open?id=FILE_ID
  // https://drive.google.com/uc?id=FILE_ID&export=download
  let fileId = null;

  const match1 = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (match1) fileId = match1[1];

  if (!fileId) {
    const match2 = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (match2) fileId = match2[1];
  }

  if (fileId) {
    return `https://drive.google.com/uc?export=download&id=${fileId}`;
  }

  // Fallback: return original
  return url;
}

async function restoreFromDriveLink() {
  if (!navigator.onLine) {
    showToast('برای بازیابی از درایو باید آنلاین باشید', 'error');
    return;
  }

  let url = document.getElementById('backup-drive-url').value.trim();
  if (!url) {
    url = await getSetting('backupDriveUrl', '');
  }

  if (!url) {
    showToast('ابتدا لینک پشتیبان را وارد و ذخیره کنید', 'error');
    return;
  }

  const directUrl = toDirectDriveUrl(url);

  if (!confirm('با بازیابی، تمام اطلاعات فعلی (تراکنش‌ها، قیمت‌ها و تنظیمات مرتبط) پاک و با فایل پشتیبان جایگزین می‌شوند. ادامه می‌دهید؟')) {
    return;
  }

  showToast('در حال دانلود از گوگل درایو...', 'success');

  try {
    const response = await fetch(directUrl, { redirect: 'follow' });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const text = await response.text();

    // Sometimes Google returns an HTML confirmation page for large files
    if (text.trim().startsWith('<!DOCTYPE') || text.trim().startsWith('<html')) {
      showToast('گوگل صفحه تأیید نشان داد. لینک را دوباره Share کنید یا از روش ورود فایل استفاده کنید.', 'error');
      return;
    }

    const data = JSON.parse(text);

    if (!data.transactions || !Array.isArray(data.transactions)) {
      throw new Error('فرمت فایل نامعتبر');
    }

    await importAllData(data);
    await refreshData();
    updateSymbolList();
    renderDashboard();
    renderTransactions();
    renderPrices();
    renderSettings();
    const nTx = (data.transactions || []).length;
    const nPx = (data.prices || []).length;
    showToast(`بازیابی کامل از درایو: ${nTx} تراکنش، ${nPx} قیمت`, 'success');
  } catch (err) {
    console.error(err);
    showToast('خطا در بازیابی. مطمئن شوید لینک عمومی است و فایل JSON معتبر است.', 'error');
  }
}

// ===================== Import / Export =====================
function setupImportExport() {
  document.getElementById('btn-export-json').addEventListener('click', exportJSON);
  document.getElementById('btn-export-excel').addEventListener('click', exportExcel);
  document.getElementById('input-import').addEventListener('change', importFile);
}

function backupFileStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    + '_' + p(d.getHours()) + '-' + p(d.getMinutes()) + '-' + p(d.getSeconds());
}

async function exportJSON() {
  const data = await exportAllData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `bourse-portfolio-${backupFileStamp()}.json`);
  showToast('فایل JSON دانلود شد', 'success');
}

async function exportExcel() {
  // Build workbook with two sheets: سبد + تراکنش‌ها
  if (typeof XLSX === 'undefined') {
    showToast('کتابخانه اکسل بارگذاری نشده', 'error');
    return;
  }

  summary = calculateSummary(transactions, currentPrices, commissionBuy, commissionSell);

  // Sheet 1: current portfolio
  const portfolioRows = [
    ['نماد', 'تعداد', 'قیمت میانگین', 'قیمت فعلی', 'ارزش خرید', 'ارزش فعلی', 'سود/زیان', 'بازده %']
  ];
  for (const p of summary.positions) {
    if (p.quantity <= 0) continue;
    const cur = currentPrices[p.symbol] || 0;
    const cost = p.quantity * p.avgPrice;
    const value = p.quantity * cur;
    const pl = value - cost;
    const ret = cost > 0 ? (pl / cost) * 100 : 0;
    portfolioRows.push([
      p.symbol,
      p.quantity,
      Math.round(p.avgPrice),
      cur || '',
      Math.round(cost),
      Math.round(value),
      Math.round(pl),
      Math.round(ret * 100) / 100
    ]);
  }
  // totals row
  portfolioRows.push([]);
  portfolioRows.push([
    'جمع',
    '',
    '',
    '',
    Math.round(summary.totalCost || 0),
    Math.round(summary.totalValue || 0),
    Math.round(summary.unrealizedPL || 0),
    ''
  ]);
  portfolioRows.push([]);
  portfolioRows.push(['سود/زیان تحقق‌یافته', Math.round(summary.realizedPL || 0)]);
  portfolioRows.push(['تاریخ خروجی', new Date().toLocaleString('fa-IR')]);

  // Sheet 2: transactions
  const typeLabel = { buy: 'خرید', sell: 'فروش', deposit: 'دریافت', withdraw: 'پرداخت' };
  const txRows = [
    ['تاریخ', 'نماد', 'نوع', 'تعداد', 'قیمت', 'کارمزد', 'ارزش', 'مبلغ نقدی', 'یادداشت']
  ];
  const sorted = [...transactions].sort((a, b) => a.date.localeCompare(b.date));
  for (const t of sorted) {
    const isCash = t.type === 'deposit' || t.type === 'withdraw';
    txRows.push([
      t.date,
      isCash ? '' : t.symbol,
      typeLabel[t.type] || t.type,
      isCash ? '' : t.quantity,
      isCash ? '' : t.price,
      isCash ? '' : t.commission,
      isCash ? '' : Math.round(t.quantity * t.price),
      isCash ? (t.amount || 0) : '',
      t.note || ''
    ]);
  }

  // Sheet 3: prices
  const priceRows = [['نماد', 'قیمت', 'منبع', 'زمان به‌روزرسانی']];
  try {
    const prices = await getAllPriceCache();
    for (const p of prices) {
      priceRows.push([
        p.symbol,
        p.price || '',
        p.source || '',
        p.updatedAt || p.time || ''
      ]);
    }
  } catch (_) {}

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(portfolioRows), 'سبد');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(txRows), 'تراکنش‌ها');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(priceRows), 'قیمت‌ها');
  XLSX.writeFile(wb, `bourse-report-${backupFileStamp()}.xlsx`);
  showToast('فایل اکسل (سبد + تراکنش‌ها + قیمت‌ها) دانلود شد', 'success');
}

async function importFile(e) {
  const file = e.target.files[0];
  if (!file) return;

  if (!confirm('همه اطلاعات فعلی پاک و با این پشتیبان جایگزین می‌شود. ادامه می‌دهید؟')) {
    e.target.value = '';
    return;
  }

  try {
    const text = await file.text();
    const data = JSON.parse(text);
    await importAllData(data);
    await refreshData();
    updateSymbolList();
    renderDashboard();
    renderTransactions();
    renderPrices();
    renderSettings();
    const nTx = (data.transactions || []).length;
    const nPx = (data.prices || []).length;
    showToast(`بازیابی کامل: ${nTx} تراکنش، ${nPx} قیمت`, 'success');
  } catch (err) {
    showToast('خطا در خواندن فایل. فقط فایل JSON خروجی همین برنامه را وارد کنید.', 'error');
    console.error(err);
  }
  e.target.value = '';
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ===================== Toast =====================
function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

// ===================== Symbol autocomplete =====================
function updateSymbolList() {
  const list = document.getElementById('symbol-list');
  if (!list) return;
  const symbols = [...new Set(transactions.map(t => t.symbol).filter(Boolean))].sort();
  // Add some common ones
  const common = ['فولاد', 'فملی', 'شپنا', 'وبملت', 'خودرو', 'پارند', 'مهرگان', 'ذزرين', 'كاردان'];
  const all = [...new Set([...symbols, ...common])];
  list.innerHTML = all.map(s => `<option value="${s}">`).join('');
}

// ===================== Broker Excel Import =====================
function setupBrokerImport() {
  const input = document.getElementById('input-broker-excel');
  if (!input) return;
  input.addEventListener('change', handleBrokerExcel);
}

async function handleBrokerExcel(e) {
  const file = e.target.files[0];
  if (!file) return;

  const status = document.getElementById('broker-import-status');
  status.textContent = 'در حال خواندن فایل...';

  try {
    const data = await readExcelFile(file);
    const parsed = parseBrokerTurnover(data);

    if (parsed.length === 0) {
      const preview = (data || []).slice(0, 3).map(r => (r || []).slice(0, 4).join(' | ')).join(' \n ');
      status.textContent = 'هیچ خرید/فروشی پیدا نشد. نمونه ردیف‌ها: ' + preview;
      showToast('تراکنشی استخراج نشد — فرمت فایل را بررسی کنید', 'error');
      e.target.value = '';
      return;
    }

    const msg = `${parsed.length} تراکنش پیدا شد. آیا اضافه شوند؟\n(تراکنش‌های تکراری ممکن است دوباره ثبت شوند)`;
    if (!confirm(msg)) {
      status.textContent = 'لغو شد.';
      e.target.value = '';
      return;
    }

    let added = 0;
    for (const t of parsed) {
      await addTransaction(t);
      added++;
    }

    await refreshData();
    updateSymbolList();
    renderDashboard();
    renderTransactions();
    status.textContent = `${added} تراکنش با موفقیت اضافه شد.`;
    showToast(`${added} تراکنش از گزارش کارگزاری وارد شد`, 'success');
  } catch (err) {
    console.error(err);
    status.textContent = 'خطا در خواندن فایل: ' + (err.message || '');
    showToast('خطا در خواندن فایل اکسل', 'error');
  }
  e.target.value = '';
}

/**
 * Read xlsx/csv using SheetJS from CDN if available, or basic CSV parse
 */
function readExcelFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = async (ev) => {
      try {
        // Try SheetJS if loaded
        if (typeof XLSX !== 'undefined') {
          const wb = XLSX.read(ev.target.result, { type: 'array' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
          resolve(rows);
          return;
        }

        // Fallback: treat as text (CSV or simple)
        const text = new TextDecoder('utf-8').decode(ev.target.result);
        if (file.name.endsWith('.csv') || text.includes(',')) {
          const lines = text.split(/\r?\n/).filter(l => l.trim());
          const rows = lines.map(line => {
            // simple CSV split respecting quotes
            const cells = [];
            let cur = '', inQ = false;
            for (let i = 0; i < line.length; i++) {
              const c = line[i];
              if (c === '"') { inQ = !inQ; continue; }
              if (c === ',' && !inQ) { cells.push(cur); cur = ''; continue; }
              cur += c;
            }
            cells.push(cur);
            return cells;
          });
          resolve(rows);
          return;
        }

        reject(new Error('برای فایل اکسل، کتابخانه SheetJS لازم است. صفحه را رفرش کنید.'));
      } catch (err) {
        reject(err);
      }
    };

    reader.onerror = () => reject(new Error('خطا در خواندن فایل'));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Parse Tadbirgaran / Exir account turnover format
 * Columns: تاریخ | نوع | نماد | شرح | تعداد | قیمت | بدهکار | بستانکار | مانده | شعبه
 */
function parseBrokerTurnover(rows) {
  if (!rows || rows.length < 2) return [];

  const norm = (s) => String(s ?? '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, '')
    .replace(/,/g, '')
    .trim();

  const toNum = (v) => {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return v;
    const s = String(v).replace(/,/g, '').replace(/٬/g, '').replace(/[^\d.-]/g, '');
    const n = Number(s);
    return isNaN(n) ? 0 : n;
  };

  // Find header
  let headerIdx = 0;
  let header = (rows[0] || []).map(c => norm(c));
  for (let i = 0; i < Math.min(8, rows.length); i++) {
    const row = (rows[i] || []).map(c => norm(c));
    const j = row.join('|');
    if (j.includes('نماد') && (j.includes('نوع') || j.includes('وضعیت') || j.includes('تاریخ'))) {
      headerIdx = i;
      header = row;
      break;
    }
  }

  const joinedHeader = header.join('|');

  // Detect format
  const isOrdersFormat = joinedHeader.includes('تعداد معامله') ||
    joinedHeader.includes('وضعیت') ||
    joinedHeader.includes('ارزش خالص') ||
    joinedHeader.includes('قیمت میانگین');

  const isCashOnlyFormat =
    (joinedHeader.includes('بدهکار') || joinedHeader.includes('بدهكار') ||
     joinedHeader.includes('بستانکار') || joinedHeader.includes('بستانكار')) &&
    joinedHeader.includes('شرح') &&
    !joinedHeader.includes('نماد') &&
    !joinedHeader.includes('تعداد معامله');

  if (isOrdersFormat) {
    return parseOrdersReport(rows, headerIdx, header, norm, toNum);
  }
  if (isCashOnlyFormat) {
    return parseCashFlowReport(rows, headerIdx, header, norm, toNum);
  }
  return parseAccountTurnover(rows, headerIdx, header, norm, toNum);
}

/** گزارش دریافت/پرداخت (تاریخ، شرح، بدهکار، بستانکار) */
function parseCashFlowReport(rows, headerIdx, header, norm, toNum) {
  const col = (...names) => {
    for (const name of names) {
      const idx = header.findIndex(h => h.includes(name));
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const iDate = col('تاریخ') >= 0 ? col('تاریخ') : 0;
  const iDesc = col('شرح') >= 0 ? col('شرح') : 1;
  const iDebit = col('بدهکار', 'بدهكار');
  const iCredit = col('بستانکار', 'بستانكار');
  const result = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length < 2) continue;
    const date = norm(row[iDate]);
    if (!date || date === '-' || date.includes('از تاریخ')) continue;
    const desc = norm(row[iDesc >= 0 ? iDesc : 1]);
    const debit = toNum(row[iDebit >= 0 ? iDebit : 3]);
    const credit = toNum(row[iCredit >= 0 ? iCredit : 4]);
    let type = null;
    let amount = 0;
    if (credit > 0 && debit <= 0) { type = 'deposit'; amount = credit; }
    else if (debit > 0 && credit <= 0) { type = 'withdraw'; amount = debit; }
    else if (desc.includes('دریافت') || desc.includes('دريافت') || desc.includes('واریز') || desc.includes('واريز')) {
      type = 'deposit'; amount = credit > 0 ? credit : debit;
    } else if (desc.includes('پرداخت') || desc.includes('برداشت') || desc.includes('چک') || desc.includes('چك')) {
      type = 'withdraw'; amount = debit > 0 ? debit : credit;
    }
    if (!type || amount <= 0) continue;
    result.push({
      type, symbol: '-', quantity: 0, price: 0, commission: 0, amount, date,
      note: desc || (type === 'deposit' ? 'دریافت' : 'پرداخت'),
      createdAt: new Date().toISOString()
    });
  }
  return result;
}

/** گزارش سفارشات اکسیر */
function parseOrdersReport(rows, headerIdx, header, norm, toNum) {
  const col = (...names) => {
    for (const name of names) {
      const idx = header.findIndex(h => h.includes(name));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  // Fixed positions from Exir export if needed
  let iSymbol = col('نماد');
  let iType = col('نوع');
  let iFilled = col('تعداد معامله');
  let iAvgPrice = col('قیمت میانگین');
  let iNet = col('ارزش خالص');
  let iGross = col('ارزش ناخالص');
  let iStatus = col('وضعیت');
  let iDateTime = col('تاریخ/زمان', 'تاریخ');
  let iOrderPrice = col('قیمت'); // order price - careful not to grab میانگین
  // If "قیمت" matches میانگین first, find exact
  const priceIdxs = header.map((h, i) => h === 'قیمت' || (h.includes('قیمت') && !h.includes('میانگین') && !h.includes('معامله')) ? i : -1).filter(i => i >= 0);
  if (priceIdxs.length) iOrderPrice = priceIdxs[0];

  if (iSymbol < 0) iSymbol = 5;
  if (iType < 0) iType = 11;
  if (iFilled < 0) iFilled = 14;
  if (iAvgPrice < 0) iAvgPrice = 15;
  if (iNet < 0) iNet = 16;
  if (iGross < 0) iGross = 17;
  if (iStatus < 0) iStatus = 18;
  if (iDateTime < 0) iDateTime = 19;

  const result = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length < 5) continue;

    const status = norm(row[iStatus]);
    // Only executed (full or partial)
    if (!status.includes('انجام')) continue;

    const filled = toNum(row[iFilled]);
    if (filled <= 0) continue;

    const symbol = norm(row[iSymbol]);
    if (!symbol || symbol === '-') continue;

    const typeRaw = norm(row[iType]);
    const isBuy = typeRaw.includes('خرید') || typeRaw.includes('خريد');
    const isSell = typeRaw.includes('فروش');
    if (!isBuy && !isSell) continue;

    let price = toNum(row[iAvgPrice]);
    if (price <= 0) price = toNum(row[iOrderPrice]);
    if (price <= 0) continue;

    const net = toNum(row[iNet]);
    const gross = toNum(row[iGross]);
    const value = filled * price;
    let commission = 0;
    if (net > 0 && gross > 0) {
      commission = Math.abs(gross - net);
    }
    if (commission <= 0 || commission > value * 0.05) {
      commission = calcCommission(value, isBuy ? 'buy' : 'sell', commissionBuy, commissionSell);
    }

    let date = norm(row[iDateTime]);
    // 1405/10/06-11:17:42 → 1405/10/06
    if (date.includes('-')) date = date.split('-')[0].trim();
    if (date.includes(' ')) date = date.split(' ')[0].trim();

    result.push({
      type: isBuy ? 'buy' : 'sell',
      symbol,
      quantity: filled,
      price,
      commission: Math.round(commission),
      date,
      note: 'از گزارش سفارشات',
      createdAt: new Date().toISOString()
    });
  }
  return result;
}

/** گردش حساب */
function parseAccountTurnover(rows, headerIdx, header, norm, toNum) {
  const col = (...names) => {
    for (const name of names) {
      const idx = header.findIndex(h => h.includes(name));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const iDate = col('تاریخ');
  const iType = col('نوع');
  const iSymbol = col('نماد');
  const iQty = col('تعداد');
  const iPrice = col('قیمت', 'قيمت');
  const iDebit = col('بدهکار', 'بدهكار');
  const iCredit = col('بستانکار', 'بستانكار');
  const iDesc = col('شرح');

  const useFixed = (iDate < 0 || iType < 0);
  const cDate = useFixed ? 0 : iDate;
  const cType = useFixed ? 1 : iType;
  const cSymbol = useFixed ? 2 : (iSymbol >= 0 ? iSymbol : 2);
  const cDesc = useFixed ? 3 : (iDesc >= 0 ? iDesc : 3);
  const cQty = useFixed ? 4 : (iQty >= 0 ? iQty : 4);
  const cPrice = useFixed ? 5 : (iPrice >= 0 ? iPrice : 5);
  const cDebit = useFixed ? 6 : (iDebit >= 0 ? iDebit : 6);
  const cCredit = useFixed ? 7 : (iCredit >= 0 ? iCredit : 7);

  const result = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length < 2) continue;

    const typeRaw = norm(row[cType]);
    const symbol = norm(row[cSymbol]);
    const date = norm(row[cDate]);
    const desc = norm(row[cDesc]);

    if (!typeRaw || typeRaw === '-' || typeRaw.includes('صفحه') || typeRaw.includes('نقل از قبل')) continue;
    if (!date || date === '-' || date.includes('از تاریخ')) continue;

    const isBuy = typeRaw.includes('خرید') || typeRaw.includes('خريد');
    const isSell = typeRaw.includes('فروش');
    const isDeposit = typeRaw.includes('دریافت') || typeRaw.includes('دريافت');
    const isWithdraw = typeRaw.includes('پرداخت');

    if (isDeposit || isWithdraw) {
      const credit = toNum(row[cCredit]);
      const debit = toNum(row[cDebit]);
      const amount = isDeposit ? credit : debit;
      if (amount <= 0) continue;
      result.push({
        type: isDeposit ? 'deposit' : 'withdraw',
        symbol: '-', quantity: 0, price: 0, commission: 0,
        amount, date, note: desc || (isDeposit ? 'دریافت' : 'پرداخت'),
        createdAt: new Date().toISOString()
      });
      continue;
    }

    if (!isBuy && !isSell) continue;
    if (!symbol || symbol === '-') continue;

    const quantity = toNum(row[cQty]);
    const price = toNum(row[cPrice]);
    if (quantity <= 0 || price <= 0) continue;

    const value = quantity * price;
    let commission = 0;
    if (isBuy) commission = Math.max(0, toNum(row[cDebit]) - value);
    else commission = Math.max(0, value - toNum(row[cCredit]));
    if (commission <= 0 || commission > value * 0.05) {
      commission = calcCommission(value, isBuy ? 'buy' : 'sell', commissionBuy, commissionSell);
    }

    result.push({
      type: isBuy ? 'buy' : 'sell',
      symbol, quantity, price,
      commission: Math.round(commission),
      date, note: 'از گزارش کارگزاری',
      createdAt: new Date().toISOString()
    });
  }
  return result;
}


// ===================== Bulk delete =====================
function setupBulkChecks() {
  const head = document.getElementById('check-all-tx-head');
  const all = document.getElementById('check-all-tx');
  const sync = (checked) => {
    document.querySelectorAll('.tx-row-check').forEach(c => { c.checked = checked; });
    if (head) head.checked = checked;
    if (all) all.checked = checked;
    updateSelectedCount();
  };
  if (head) head.addEventListener('change', () => sync(head.checked));
  if (all) all.addEventListener('change', () => sync(all.checked));
  document.addEventListener('change', (e) => {
    if (e.target.classList.contains('tx-row-check')) updateSelectedCount();
  });
}

function updateSelectedCount() {
  const n = document.querySelectorAll('.tx-row-check:checked').length;
  const el = document.getElementById('selected-count');
  if (el) el.textContent = n ? n + ' مورد انتخاب شده' : '';
}

async function deleteSelectedTx() {
  const ids = [...document.querySelectorAll('.tx-row-check:checked')].map(c => Number(c.dataset.id));
  if (!ids.length) {
    showToast('موردی انتخاب نشده', 'error');
    return;
  }
  if (!confirm(ids.length + ' تراکنش حذف شود؟')) return;
  for (const id of ids) await deleteTransaction(id);
  await refreshData();
  updateSymbolList();
  renderTransactions();
  renderDashboard();
  showToast(ids.length + ' تراکنش حذف شد', 'success');
}

async function deleteAllTx() {
  if (!transactions.length) return;
  if (!confirm('همه تراکنش‌ها (' + transactions.length + ' مورد) حذف شوند؟ این عمل برگشت‌ناپذیر است.')) return;
  await clearAllTransactions();
  await refreshData();
  updateSymbolList();
  renderTransactions();
  renderDashboard();
  showToast('همه تراکنش‌ها پاک شد', 'success');
}

// ===================== Portfolio Excel (holdings + prices) =====================
function setupPortfolioImport() {
  const input = document.getElementById('input-portfolio-excel');
  if (!input) return;
  input.addEventListener('change', handlePortfolioExcel);
}

function normalizeSymbol(s) {
  return String(s || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, '')
    .trim();
}

/** Strip trailing market digit like شپنا1 → try match شپنا */
function symbolVariants(s) {
  const n = normalizeSymbol(s);
  const variants = [n];
  if (/\d$/.test(n)) variants.push(n.replace(/\d+$/, ''));
  else variants.push(n + '1');
  return [...new Set(variants)];
}

async function handlePortfolioExcel(e) {
  const file = e.target.files[0];
  if (!file) return;
  const status = document.getElementById('portfolio-import-status');
  status.textContent = 'در حال خواندن...';

  try {
    const data = await readExcelFile(file);
    const holdings = parseHoldingsFile(data);
    if (!holdings.length) {
      status.textContent = 'نمادی در فایل پیدا نشد. ستون‌های «نماد» و «دارایی» لازم است.';
      showToast('فایل پرتفوی خوانده نشد', 'error');
      e.target.value = '';
      return;
    }

    // 1) Update prices
    let priceCount = 0;
    for (const h of holdings) {
      const px = h.lastPrice || h.closePrice;
      if (px > 0) {
        for (const v of symbolVariants(h.symbol)) {
          await setManualPrice(v, px);
          currentPrices[v] = px;
        }
        priceCount++;
      }
    }

    // 2) Reconcile quantities
    summary = calculateSummary(transactions, currentPrices, commissionBuy, commissionSell);
    const calcMap = new Map();
    for (const p of summary.positions) {
      if (p.quantity > 0) calcMap.set(normalizeSymbol(p.symbol), p.quantity);
    }

    const adjustments = [];
    for (const h of holdings) {
      const variants = symbolVariants(h.symbol);
      let calcQty = 0;
      let matchedKey = null;
      for (const v of variants) {
        if (calcMap.has(v)) {
          calcQty = calcMap.get(v);
          matchedKey = v;
          break;
        }
      }
      // also check raw
      if (matchedKey == null && calcMap.has(h.symbol)) {
        calcQty = calcMap.get(h.symbol);
        matchedKey = h.symbol;
      }

      const fileQty = h.quantity;
      const diff = fileQty - calcQty;
      if (Math.abs(diff) < 0.0001) continue;

      const useSymbol = matchedKey || normalizeSymbol(h.symbol);
      const priceHint = h.lastPrice || h.closePrice || 0;
      adjustments.push({
        type: diff > 0 ? 'buy' : 'sell',
        symbol: useSymbol,
        quantity: Math.abs(diff),
        price: priceHint,
        commission: 0,
        date: h.date || new Date().toLocaleDateString('fa-IR').replace(/-/g, '/'),
        note: 'تعدیل موجودی از فایل پرتفوی (قیمت را در صورت نیاز ویرایش کنید)',
        createdAt: new Date().toISOString()
      });
    }

    let adjCount = 0;
    if (adjustments.length) {
      const msg = adjustments.length + ' اختلاف موجودی پیدا شد. ردیف تعدیل با قیمت آخرین معامله ساخته شود؟\n(بعداً می‌توانید قیمت/تاریخ را ویرایش یا حذف کنید)';
      if (confirm(msg)) {
        for (const t of adjustments) {
          // commission estimate
          const value = t.quantity * t.price;
          if (t.price > 0) {
            t.commission = Math.round(calcCommission(value, t.type, commissionBuy, commissionSell));
          }
          await addTransaction(t);
          adjCount++;
        }
      }
    }

    await refreshData();
    updateSymbolList();
    renderDashboard();
    renderTransactions();
    renderPrices();

    status.textContent = `قیمت ${priceCount} نماد به‌روز شد. ${adjCount} ردیف تعدیل اضافه شد.`;
    showToast(status.textContent, 'success');
  } catch (err) {
    console.error(err);
    status.textContent = 'خطا: ' + (err.message || '');
    showToast('خطا در خواندن فایل پرتفوی', 'error');
  }
  e.target.value = '';
}

function parseHoldingsFile(rows) {
  if (!rows || rows.length < 2) return [];
  const norm = (s) => String(s ?? '').replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/\u200c/g,'').trim();
  const toNum = (v) => {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return v;
    const n = Number(String(v).replace(/,/g,'').replace(/٬/g,'').replace(/[^\d.-]/g,''));
    return isNaN(n) ? 0 : n;
  };

  let headerIdx = 0;
  let header = (rows[0] || []).map(norm);
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const row = (rows[i] || []).map(norm);
    if (row.some(c => c.includes('نماد')) && row.some(c => c.includes('دارایی') || c.includes('تعداد'))) {
      headerIdx = i;
      header = row;
      break;
    }
  }

  const col = (...names) => {
    for (const name of names) {
      const idx = header.findIndex(h => h.includes(name));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const iSymbol = col('نماد') >= 0 ? col('نماد') : 0;
  const iQty = col('دارایی', 'تعداد', 'مانده') >= 0 ? col('دارایی', 'تعداد', 'مانده') : 1;
  const iClose = col('قیمت پایانی');
  const iLast = col('آخرین معامله', 'قیمت آخرین');
  const iDate = col('تاریخ');

  // Prefer last trade price column; if header has both پایانی and آخرین
  let iLastPrice = iLast;
  let iClosePrice = iClose;
  // fixed fallback from user file: 0 نماد, 1 دارایی, 3 پایانی, 5 آخرین
  const result = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    const symbol = norm(row[iSymbol]);
    if (!symbol || symbol === '-' || symbol.includes('جمع')) continue;
    const quantity = toNum(row[iQty >= 0 ? iQty : 1]);
    if (quantity <= 0) continue;

    const closePrice = toNum(row[iClosePrice >= 0 ? iClosePrice : 3]);
    const lastPrice = toNum(row[iLastPrice >= 0 ? iLastPrice : 5]);
    let date = '';
    if (iDate >= 0) {
      date = norm(row[iDate]);
      // "12:10:17 - 1405/10/06" → 1405/10/06
      const m = date.match(/(\d{4}\/\d{1,2}\/\d{1,2})/);
      if (m) date = m[1];
    }

    result.push({ symbol, quantity, closePrice, lastPrice, date });
  }
  return result;
}

// Expose some functions to global for onclick handlers


// ===================== Local data folder =====================
async function connectDataFolder() {
  try {
    const name = await pickDataFolder();
    updateFolderStatusUI();
    showToast('پوشه «' + name + '» وصل شد. از این به بعد ذخیره خودکار است.', 'success');
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    showToast(e.message || 'انتخاب پوشه ممکن نشد', 'error');
  }
}

async function forceSaveToFolder() {
  if (!dirHandle) {
    showToast('ابتدا پوشه را وصل کنید', 'error');
    return;
  }
  try {
    const ok = await writeDataFile();
    showToast(ok ? 'در پوشه ذخیره شد' : 'ذخیره نشد — مجوز پوشه را بررسی کنید', ok ? 'success' : 'error');
    updateFolderStatusUI();
  } catch (e) {
    showToast('خطا در ذخیره: ' + (e.message || ''), 'error');
  }
}

async function forceLoadFromFolder() {
  if (!dirHandle) {
    try {
      await reconnectDataFolder();
    } catch (_) {}
  }
  if (!dirHandle) {
    showToast('ابتدا پوشه را وصل کنید', 'error');
    return;
  }
  if (!confirm('اطلاعات فعلی برنامه با فایل داخل پوشه جایگزین شود؟')) return;
  try {
    const data = await readDataFile();
    if (!data || !Array.isArray(data.transactions)) {
      showToast('فایل bourse-data.json در پوشه پیدا نشد یا خالی است', 'error');
      return;
    }
    await importAllData(data);
    await refreshData();
    updateSymbolList();
    renderDashboard();
    renderTransactions();
    renderPrices();
    renderSettings();
    showToast('از پوشه بارگذاری شد: ' + data.transactions.length + ' تراکنش', 'success');
  } catch (e) {
    showToast('خطا در بارگذاری: ' + (e.message || ''), 'error');
  }
}

async function disconnectDataFolder() {
  await clearDirHandle();
  updateFolderStatusUI();
  showToast('اتصال پوشه قطع شد', 'success');
}



async function applyPastedBrsApi() {
  const ta = document.getElementById('brsapi-json-paste');
  const status = document.getElementById('brsapi-paste-status');
  const raw = (ta && ta.value || '').trim();
  if (!raw) {
    showToast('ابتدا JSON را بچسبانید', 'error');
    return;
  }
  try {
    const json = JSON.parse(raw);
    const symbols = summary && summary.positions
      ? summary.positions.filter(p => p.quantity > 0).map(p => p.symbol)
      : [...new Set(transactions.map(t => t.symbol).filter(s => s && s !== '-'))];
    const result = await applyBrsApiPayload(json, symbols.length ? symbols : []);
    if (!symbols.length && result.totalInFeed) {
      status.textContent = `فید شامل ${result.totalInFeed} نماد بود. ابتدا تراکنش یا پرتفوی وارد کنید.`;
      showToast(status.textContent, 'error');
      return;
    }
    await refreshData();
    renderPrices();
    renderDashboard();
    let msg = `${result.updated} نماد به‌روز شد (فید: ${result.totalInFeed})`;
    if (result.missed && result.missed.length) {
      msg += ` — پیدا نشد: ${result.missed.join('، ')}`;
    }
    status.textContent = msg;
    if (result.details && result.details.length) {
      console.log('BrsApi match details:', result.details);
    }
    showToast(msg, result.updated ? 'success' : 'error');
    if (ta) ta.value = '';
  } catch (e) {
    console.error(e);
    status.textContent = 'JSON نامعتبر است';
    showToast('متن باید JSON معتبر باشد (همان خروجی صفحهٔ API)', 'error');
  }
}

async function updateBrsApiOpenLink() {
  const a = document.getElementById('brsapi-open-link');
  if (!a) return;
  const key = (await getSetting('brsApiKey', '')) || 'FreeSV0E1LSgB9RDjuf0QorSLViX8pPG';
  a.href = `https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=${encodeURIComponent(key)}&type=1`;
}

window.applyPastedBrsApi = applyPastedBrsApi;



async function saveDataToDeviceFile() {
  try {
    const data = await exportAllData();
    data.savedFrom = location.origin + location.pathname;
    data.savedAt = new Date().toISOString();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const name = 'bourse-data-' + backupFileStamp() + '.json';
    // Prefer File System Access save picker when available (Chrome)
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        showToast('فایل روی دستگاه ذخیره شد', 'success');
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        // fall through to download
      }
    }
    downloadBlob(blob, name);
    showToast('فایل bourse-data.json دانلود شد — آن را در پوشه امن نگه دارید', 'success');
  } catch (e) {
    showToast('خطا در ذخیره: ' + (e.message || ''), 'error');
  }
}

async function loadDataFromDeviceFile(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (!confirm('همه اطلاعات فعلی پاک و با این فایل جایگزین می‌شود. ادامه؟')) {
    e.target.value = '';
    return;
  }
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data.transactions || !Array.isArray(data.transactions)) {
      throw new Error('فرمت نامعتبر');
    }
    await importAllData(data);
    await refreshData();
    updateSymbolList();
    renderDashboard();
    renderTransactions();
    renderPrices();
    renderSettings();
    showToast(`بارگذاری شد: ${data.transactions.length} تراکنش، ${(data.prices||[]).length} قیمت`, 'success');
  } catch (err) {
    console.error(err);
    showToast('خواندن فایل ممکن نشد. فقط bourse-data.json همین برنامه را انتخاب کنید.', 'error');
  }
  e.target.value = '';
}

function setupDeviceFileInput() {
  const input = document.getElementById('input-device-data-file');
  if (input) input.addEventListener('change', loadDataFromDeviceFile);
}

window.saveDataToDeviceFile = saveDataToDeviceFile;

window.connectDataFolder = connectDataFolder;
window.forceSaveToFolder = forceSaveToFolder;
window.forceLoadFromFolder = forceLoadFromFolder;
window.disconnectDataFolder = disconnectDataFolder;

window.savePriceProxy = savePriceProxy;


// ===================== Defaults + auto price refresh =====================
const DEFAULT_BRS_API_KEY = 'BpZtF4q4vpDaHww6PKKKrhPMVKeANTR5';
const DEFAULT_PRICE_PROXY = 'https://bourse-proxy2.hamidrezasasani.workers.dev';
const PRICE_AUTO_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

let priceAutoTimer = null;

async function ensureDefaultSettings() {
  const key = await getSetting('brsApiKey', '');
  if (!key) await setSetting('brsApiKey', DEFAULT_BRS_API_KEY);
  const proxy = await getSetting('priceProxyUrl', '');
  if (!proxy) await setSetting('priceProxyUrl', DEFAULT_PRICE_PROXY);
}

async function updatePriceTimestampUI() {
  const el = document.getElementById('price-updated-at');
  if (!el) return;
  const ts = await getSetting('pricesUpdatedAt', null);
  if (!ts) {
    el.textContent = 'زمان قیمت: هنوز به‌روز نشده';
    return;
  }
  try {
    const d = new Date(ts);
    el.textContent = 'زمان قیمت: ' + d.toLocaleString('fa-IR');
  } catch {
    el.textContent = 'زمان قیمت: ' + ts;
  }
}

async function refreshPricesFromDashboard() {
  const btn = document.getElementById('btn-dash-refresh');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'در حال به‌روزرسانی...';
  }
  try {
    if (!navigator.onLine) {
      showToast('آفلاین هستید', 'error');
      return;
    }
    const symbols = summary && summary.positions
      ? summary.positions.filter(p => p.quantity > 0).map(p => p.symbol)
      : [...new Set(transactions.map(t => t.symbol).filter(s => s && s !== '-'))];
    if (!symbols.length) {
      showToast('نمادی برای به‌روزرسانی نیست', 'error');
      return;
    }
    const result = await fetchLivePrices(symbols);
    await setSetting('pricesUpdatedAt', new Date().toISOString());
    await refreshData();
    renderDashboard();
    renderPrices();
    await updatePriceTimestampUI();
    showToast(result.message || (result.success ? 'قیمت‌ها به‌روز شد' : 'به‌روزرسانی کامل نشد'), result.success ? 'success' : 'error');
  } catch (e) {
    console.error(e);
    showToast('خطا در به‌روزرسانی قیمت', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'به‌روزرسانی قیمت';
    }
  }
}

function startPriceAutoRefresh() {
  stopPriceAutoRefresh();
  priceAutoTimer = setInterval(async () => {
    if (!navigator.onLine) return;
    if (document.hidden) return; // skip when tab not visible
    try {
      const symbols = summary && summary.positions
        ? summary.positions.filter(p => p.quantity > 0).map(p => p.symbol)
        : [];
      if (!symbols.length) return;
      const result = await fetchLivePrices(symbols);
      if (result && result.success) {
        await setSetting('pricesUpdatedAt', new Date().toISOString());
        await refreshData();
        if (currentSection === 'dashboard') renderDashboard();
        if (currentSection === 'prices') renderPrices();
        await updatePriceTimestampUI();
      }
    } catch (e) {
      console.warn('auto price refresh', e);
    }
  }, PRICE_AUTO_INTERVAL_MS);
}

function stopPriceAutoRefresh() {
  if (priceAutoTimer) {
    clearInterval(priceAutoTimer);
    priceAutoTimer = null;
  }
}

window.refreshPricesFromDashboard = refreshPricesFromDashboard;

window.openEditTx = openEditTx;
window.closeEditTx = closeEditTx;
window.deleteTx = deleteTx;
window.deleteSelectedTx = deleteSelectedTx;
window.deleteAllTx = deleteAllTx;
window.updatePrice = updatePrice;
window.refreshLivePrices = refreshLivePrices;
window.saveSettings = saveSettings;
window.saveApiKey = saveApiKey;
window.saveBackupUrl = saveBackupUrl;
window.restoreFromDriveLink = restoreFromDriveLink;
window.showSection = showSection;
