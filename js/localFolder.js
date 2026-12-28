/**
 * Local folder persistence via File System Access API (Chrome/Edge desktop)
 * Falls back to manual file for other browsers.
 * File name: bourse-data.json inside the chosen folder.
 */

const LOCAL_FILE_NAME = 'bourse-data.json';
const HANDLE_DB = 'BourseFolderHandle';
const HANDLE_STORE = 'handles';

let dirHandle = null;
let autoSaveTimer = null;
let lastFolderSaveAt = null;

function supportsFolderAPI() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

async function openHandleDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB, 1);
    req.onupgradeneeded = (e) => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains(HANDLE_STORE)) {
        d.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveDirHandle(handle) {
  const d = await openHandleDB();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(HANDLE_STORE, 'readwrite');
    tx.objectStore(HANDLE_STORE).put(handle, 'dataFolder');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadDirHandle() {
  try {
    const d = await openHandleDB();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get('dataFolder');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function clearDirHandle() {
  dirHandle = null;
  try {
    const d = await openHandleDB();
    await new Promise((resolve, reject) => {
      const tx = d.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).delete('dataFolder');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {}
}

async function ensurePermission(handle, mode = 'readwrite') {
  if (!handle) return false;
  try {
    const opts = { mode };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if ((await handle.requestPermission(opts)) === 'granted') return true;
  } catch (e) {
    console.warn('permission', e);
  }
  return false;
}

/**
 * User picks a folder once. Permission is remembered (Chrome).
 */
async function pickDataFolder() {
  if (!supportsFolderAPI()) {
    throw new Error('مرورگر شما انتخاب پوشه را پشتیبانی نمی‌کند. از Chrome یا Edge در کامپیوتر استفاده کنید، یا از پشتیبان JSON استفاده کنید.');
  }
  const handle = await window.showDirectoryPicker({
    id: 'bourse-portfolio-data',
    mode: 'readwrite',
    startIn: 'documents'
  });
  dirHandle = handle;
  await saveDirHandle(handle);
  await writeDataFile();
  lastFolderSaveAt = Date.now();
  return handle.name || 'پوشه انتخاب‌شده';
}

async function reconnectDataFolder() {
  const handle = await loadDirHandle();
  if (!handle) return null;
  const ok = await ensurePermission(handle, 'readwrite');
  if (!ok) {
    dirHandle = null;
    return null;
  }
  dirHandle = handle;
  return handle.name || 'پوشه';
}

async function writeDataFile() {
  if (!dirHandle) return false;
  const ok = await ensurePermission(dirHandle, 'readwrite');
  if (!ok) return false;

  const data = await exportAllData();
  data.savedFrom = location.origin + location.pathname;
  data.savedAt = new Date().toISOString();

  const fileHandle = await dirHandle.getFileHandle(LOCAL_FILE_NAME, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(JSON.stringify(data, null, 2));
  await writable.close();
  lastFolderSaveAt = Date.now();
  updateFolderStatusUI();
  return true;
}

async function readDataFile() {
  if (!dirHandle) return null;
  const ok = await ensurePermission(dirHandle, 'read');
  if (!ok) return null;
  try {
    const fileHandle = await dirHandle.getFileHandle(LOCAL_FILE_NAME);
    const file = await fileHandle.getFile();
    const text = await file.text();
    return JSON.parse(text);
  } catch (e) {
    // file may not exist yet
    return null;
  }
}

/**
 * On startup: if IndexedDB is empty but folder has data → restore.
 * If both have data and folder is newer → ask user.
 */
async function syncFromFolderOnStartup() {
  try {
    const name = await reconnectDataFolder();
    if (!name) return { connected: false };

    const disk = await readDataFile();
    const localTx = await getAllTransactions();
    const localCount = (localTx || []).length;
    const diskCount = disk && Array.isArray(disk.transactions) ? disk.transactions.length : 0;

    if (diskCount === 0) {
      // nothing on disk — push current if any
      if (localCount > 0) await writeDataFile();
      return { connected: true, name, action: 'saved-local' };
    }

    if (localCount === 0 && diskCount > 0) {
      await importAllData(disk);
      return { connected: true, name, action: 'restored', count: diskCount };
    }

    // both have data — if disk exportedAt is newer, prefer disk after confirm
    if (disk.exportedAt || disk.savedAt) {
      const diskTime = new Date(disk.savedAt || disk.exportedAt).getTime();
      // Always ensure folder is up to date with current session after load
      // Don't auto-overwrite local with disk if local has data (avoid surprise)
      await writeDataFile();
      return { connected: true, name, action: 'synced', localCount, diskCount };
    }

    await writeDataFile();
    return { connected: true, name, action: 'synced' };
  } catch (e) {
    console.warn('folder sync', e);
    return { connected: false, error: e.message };
  }
}

function scheduleFolderAutoSave() {
  if (!dirHandle) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    try {
      await writeDataFile();
    } catch (e) {
      console.warn('auto-save folder', e);
    }
  }, 800);
}

function updateFolderStatusUI() {
  const el = document.getElementById('folder-status');
  if (!el) return;
  if (!supportsFolderAPI()) {
    el.textContent = 'این مرورگر انتخاب پوشه ندارد (موبایل/Safari). از پشتیبان JSON استفاده کنید یا در Chrome دسکتاپ پوشه وصل کنید.';
    return;
  }
  if (!dirHandle) {
    el.textContent = 'پوشه‌ای وصل نیست. با یک‌بار انتخاب پوشه، اطلاعات خودکار آنجا ذخیره می‌شود.';
    return;
  }
  const when = lastFolderSaveAt
    ? new Date(lastFolderSaveAt).toLocaleString('fa-IR')
    : '—';
  el.textContent = `وصل به پوشه «${dirHandle.name || 'داده'}» — آخرین ذخیره: ${when}`;
}
