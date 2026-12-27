/**
 * IndexedDB wrapper for local-first storage
 * Database: BoursePortfolio
 * Stores: transactions, settings, priceCache
 */

const DB_NAME = 'BoursePortfolio';
const DB_VERSION = 1;

let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    if (db) return resolve(db);

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (e) => {
      const database = e.target.result;

      if (!database.objectStoreNames.contains('transactions')) {
        const store = database.createObjectStore('transactions', {
          keyPath: 'id',
          autoIncrement: true
        });
        store.createIndex('symbol', 'symbol', { unique: false });
        store.createIndex('date', 'date', { unique: false });
        store.createIndex('type', 'type', { unique: false });
      }

      if (!database.objectStoreNames.contains('settings')) {
        database.createObjectStore('settings', { keyPath: 'key' });
      }

      if (!database.objectStoreNames.contains('priceCache')) {
        database.createObjectStore('priceCache', { keyPath: 'symbol' });
      }
    };

    request.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };

    request.onerror = (e) => reject(e.target.error);
  });
}

async function getAllTransactions() {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('transactions', 'readonly');
    const store = tx.objectStore('transactions');
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

async function addTransaction(transaction) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('transactions', 'readwrite');
    const store = tx.objectStore('transactions');
    const request = store.add(transaction);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function updateTransaction(transaction) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('transactions', 'readwrite');
    const store = tx.objectStore('transactions');
    const request = store.put(transaction);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function deleteTransaction(id) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('transactions', 'readwrite');
    const store = tx.objectStore('transactions');
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function clearAllTransactions() {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('transactions', 'readwrite');
    const store = tx.objectStore('transactions');
    const request = store.clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function getSetting(key, defaultValue = null) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('settings', 'readonly');
    const store = tx.objectStore('settings');
    const request = store.get(key);
    request.onsuccess = () => {
      resolve(request.result ? request.result.value : defaultValue);
    };
    request.onerror = () => reject(request.error);
  });
}

async function setSetting(key, value) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('settings', 'readwrite');
    const store = tx.objectStore('settings');
    const request = store.put({ key, value });
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function getPriceCache(symbol) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('priceCache', 'readonly');
    const store = tx.objectStore('priceCache');
    const request = store.get(symbol);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function setPriceCache(symbol, data) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('priceCache', 'readwrite');
    const store = tx.objectStore('priceCache');
    const request = store.put({ symbol, ...data, updatedAt: Date.now() });
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function getAllPriceCache() {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('priceCache', 'readonly');
    const store = tx.objectStore('priceCache');
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

async function exportAllData() {
  const transactions = await getAllTransactions();
  const settings = {};
  // Export common settings
  const keys = ['commissionBuy', 'commissionSell', 'apiKey'];
  for (const key of keys) {
    settings[key] = await getSetting(key);
  }
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    transactions,
    settings
  };
}

async function importAllData(data) {
  if (!data || !Array.isArray(data.transactions)) {
    throw new Error('فرمت داده نامعتبر است');
  }

  await clearAllTransactions();

  for (const t of data.transactions) {
    // Remove id so autoIncrement creates new ones
    const { id, ...rest } = t;
    await addTransaction(rest);
  }

  if (data.settings) {
    for (const [key, value] of Object.entries(data.settings)) {
      if (value !== null && value !== undefined) {
        await setSetting(key, value);
      }
    }
  }
}
