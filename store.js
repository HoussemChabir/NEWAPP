// Takes live in IndexedDB: one metadata row per take, plus one row per recorded second.
// Writing as we record means a crash costs a second or two, not the take.

const opened = new Promise((resolve, reject) => {
  const request = indexedDB.open('cue', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('takes', { keyPath: 'id' });
    request.result.createObjectStore('chunks', { keyPath: ['take', 'n'] });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
opened.catch(() => {}); // Each call below reports the failure itself.

async function run(mode, work) {
  const db = await opened;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['takes', 'chunks'], mode);
    const request = work(tx.objectStore('takes'), tx.objectStore('chunks'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error ?? request.error);
  });
}

const chunksOf = id => IDBKeyRange.bound([id, 0], [id, Infinity]);

export const putTake = take => run('readwrite', takes => takes.put(take));
export const listTakes = async () => (await run('readonly', takes => takes.getAll())).reverse();
// ArrayBuffers, because some Safari versions fail to store Blobs.
export const addChunk = (take, n, data) => run('readwrite', (_, chunks) => chunks.put({ take, n, data }));

export const deleteTake = id =>
  run('readwrite', (takes, chunks) => { chunks.delete(chunksOf(id)); return takes.delete(id); });

// ponytail: the whole take is loaded in memory to play or share it. Fine for short videos;
// move to OPFS files if takes of ten minutes and more become common.
export async function readTake(take) {
  const rows = await run('readonly', (_, chunks) => chunks.getAll(chunksOf(take.id)));
  return new Blob(rows.map(row => row.data), { type: take.type });
}

// Takes left unfinished by a crash or a killed tab. Returns how many were saved.
export async function recoverTakes() {
  let saved = 0;
  for (const take of await listTakes()) {
    if (take.done) continue;
    const { size } = await readTake(take);
    if (!size) { await deleteTake(take.id); continue; }
    await putTake({ ...take, bytes: size, done: true, recovered: true });
    saved++;
  }
  return saved;
}
