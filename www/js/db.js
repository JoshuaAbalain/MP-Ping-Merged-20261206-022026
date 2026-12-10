const DB = (() => {
  let db;

  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open("mpping", 3);
    r.onupgradeneeded = () => {
    const d = r.result;

    if (!d.objectStoreNames.contains("clients")) {
        const c = d.createObjectStore("clients", {
            keyPath: "id",
            autoIncrement: true
        });

        c.createIndex("name", "name");
    }

    if (!d.objectStoreNames.contains("payments")) {
        const p = d.createObjectStore("payments", {
            keyPath: "id",
            autoIncrement: true
        });

        p.createIndex("cid_mk", ["cid", "mk"], {
            unique: true
        });

        p.createIndex("ts", "ts");
    }

    if (!d.objectStoreNames.contains("notes")) {
        d.createObjectStore("notes", {
            keyPath: "id",
            autoIncrement: true
        });
    }
    };
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = () => rej(r.error);
  });

  const run = (store, mode, fn) => new Promise((res, rej) => {
    const t = db.transaction(store, mode), req = fn(t.objectStore(store));
    t.oncomplete = () => res(req && req.result);
    t.onabort = t.onerror = () => rej(t.error || req.error);
  });

  return {
    open,
    all: s      => run(s, "readonly",  st => st.getAll()),
    add: (s, v) => run(s, "readwrite", st => st.add(v)),
    put: (s, v) => run(s, "readwrite", st => st.put(v)),
    del: (s, k) => run(s, "readwrite", st => st.delete(k)),
    clear: s    => run(s, "readwrite", st => st.clear())
  };
})();