import { BacktestRecord } from '../types/backtest';

const DB_NAME = 'apexflow_backtest_queue_v1';
const DB_VERSION = 1;
const STORE_NAME = 'pending_ops';

export interface QueuedBacktestOp {
  opKey: string; // `${userId}::${recordKey}`
  userId: string;
  recordKey: string; // `${date}::${symbol}`
  date: string;
  symbol: string;
  kind: 'upsert' | 'delete';
  record?: BacktestRecord;
  deletedAttemptIds: string[];
  deletedTradeIds: string[];
  baseServerUpdatedAt?: string | null;
  queuedAt: string;
  revision: number;
}

// In-memory fallback if IndexedDB is blocked in a restricted browser context
const memoryFallback = new Map<string, QueuedBacktestOp>();

function hasIndexedDB(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'opKey' });
        store.createIndex('userId', 'userId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

export function makeQueueOpKey(userId: string, recordKey: string): string {
  return `${userId}::${recordKey}`;
}

export async function getAllQueuedBacktestOps(
  userId: string
): Promise<QueuedBacktestOp[]> {
  if (!userId) return [];
  if (!hasIndexedDB()) {
    return Array.from(memoryFallback.values()).filter(
      (op) => op.userId === userId
    );
  }

  try {
    const db = await openQueueDb();
    return await new Promise<QueuedBacktestOp[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('userId');
      const req = index.getAll(IDBKeyRange.only(userId));
      req.onsuccess = () => {
        db.close();
        resolve((req.result || []) as QueuedBacktestOp[]);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('IndexedDB read failed'));
      };
    });
  } catch {
    return Array.from(memoryFallback.values()).filter(
      (op) => op.userId === userId
    );
  }
}

export async function getQueuedBacktestOp(
  userId: string,
  recordKey: string
): Promise<QueuedBacktestOp | null> {
  const opKey = makeQueueOpKey(userId, recordKey);
  if (!hasIndexedDB()) {
    return memoryFallback.get(opKey) || null;
  }
  try {
    const db = await openQueueDb();
    return await new Promise<QueuedBacktestOp | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(opKey);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as QueuedBacktestOp | undefined) || null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('IndexedDB get failed'));
      };
    });
  } catch {
    return memoryFallback.get(opKey) || null;
  }
}

export async function putQueuedBacktestOp(
  op: QueuedBacktestOp
): Promise<void> {
  memoryFallback.set(op.opKey, op);
  if (!hasIndexedDB()) return;

  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(op);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB write failed'));
      };
    });
  } catch {
    // Kept in memoryFallback
  }
}

export async function removeQueuedBacktestOpIfRevisionMatches(
  userId: string,
  recordKey: string,
  expectedRevision: number
): Promise<boolean> {
  const opKey = makeQueueOpKey(userId, recordKey);
  const mem = memoryFallback.get(opKey);
  if (mem && mem.revision === expectedRevision) {
    memoryFallback.delete(opKey);
  }
  if (!hasIndexedDB()) {
    return true;
  }

  try {
    const db = await openQueueDb();
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(opKey);
      let removed = false;
      getReq.onsuccess = () => {
        const cur = getReq.result as QueuedBacktestOp | undefined;
        if (!cur || cur.revision === expectedRevision) {
          store.delete(opKey);
          removed = true;
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(removed);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB delete failed'));
      };
    });
  } catch {
    return false;
  }
}
