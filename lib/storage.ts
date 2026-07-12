import Dexie, { type Table } from "dexie";
import type { DictionaryEntry, StoredBook } from "@/lib/types";

type AppMeta = {
  key: string;
  value: unknown;
};

class ReaderDatabase extends Dexie {
  books!: Table<StoredBook, string>;
  dictionaryEntries!: Table<DictionaryEntry, number>;
  meta!: Table<AppMeta, string>;

  constructor() {
    super("mandarin_reader");
    this.version(1).stores({
      books: "id, title, createdAt, updatedAt",
      dictionaryEntries: "++id, simplified, traditional, source",
      meta: "key",
    });
  }
}

const db = typeof window === "undefined" ? null : new ReaderDatabase();

export async function getBooks(): Promise<StoredBook[]> {
  return getDb().books.orderBy("updatedAt").reverse().toArray();
}

export async function saveBook(book: StoredBook): Promise<void> {
  await getDb().books.put(book);
}

export async function deleteBook(id: string): Promise<void> {
  await getDb().books.delete(id);
}

export async function getImportedDictionaryEntries(): Promise<DictionaryEntry[]> {
  return getDb().dictionaryEntries.toArray();
}

export async function replaceImportedDictionaryEntries(entries: DictionaryEntry[]): Promise<void> {
  const database = getDb();
  await database.transaction("rw", database.dictionaryEntries, database.meta, async () => {
    await database.dictionaryEntries.clear();
    if (entries.length) {
      await database.dictionaryEntries.bulkAdd(entries);
    }
    await database.meta.put({
      key: "dictionaryImportedAt",
      value: Date.now(),
    });
  });
}

export async function clearImportedDictionaryEntries(): Promise<void> {
  const database = getDb();
  await database.transaction("rw", database.dictionaryEntries, database.meta, async () => {
    await database.dictionaryEntries.clear();
    await database.meta.delete("dictionaryImportedAt");
  });
}

function getDb(): ReaderDatabase {
  if (!db) {
    throw new Error("Local storage is only available in the browser.");
  }
  return db;
}
