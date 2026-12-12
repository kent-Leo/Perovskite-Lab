/** Keep the legacy localStorage entry for small drafts. Photos are stored as a single IDB snapshot. */
const MARKER = '@perovskite-lab-indexed-draft-v1';
const STORE = 'workspaces';
let database: Promise<IDBDatabase> | undefined;

function openDraftDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('perovskite-lab-large-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function transaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDraftDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = operation(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? request.error ?? new Error('无法访问项目草稿'));
  });
}

export function hasLargeWorkspaceDraft(key: string): boolean {
  try {
    return localStorage.getItem(key) === MARKER;
  } catch {
    return false;
  }
}

export async function readLargeWorkspaceDraft(key: string): Promise<string> {
  const text: unknown = await transaction('readonly', (store) => store.get(key));
  if (typeof text !== 'string') throw new Error('未找到本地项目草稿');
  return text;
}

export function removeLargeWorkspaceDraft(key: string): void {
  void transaction('readwrite', (store) => store.delete(key)).catch(() => {});
}

export async function writeWorkspaceDraft(
  key: string,
  text: string,
  isCurrent: () => boolean,
): Promise<void> {
  // Each Latin-1 image string can approach localStorage's UTF-16 quota by itself.
  if (text.length <= 1_500_000) {
    const wasLarge = hasLargeWorkspaceDraft(key);
    localStorage.setItem(key, text);
    if (wasLarge) removeLargeWorkspaceDraft(key);
    return;
  }
  await transaction('readwrite', (store) => store.put(text, key));
  if (isCurrent()) localStorage.setItem(key, MARKER);
}
