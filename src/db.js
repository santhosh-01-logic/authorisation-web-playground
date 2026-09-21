import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSession } from "./seed.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.NEXORA_DATA_DIR
  ? path.resolve(process.env.NEXORA_DATA_DIR)
  : path.resolve(__dirname, "../data");
export const DATA_FILE = process.env.NEXORA_DATA_FILE
  ? path.resolve(process.env.NEXORA_DATA_FILE)
  : path.join(DATA_DIR, "session.json");

let memoryDb = null;

export function loadDb() {
  if (memoryDb) return memoryDb;
  if (!fs.existsSync(DATA_FILE)) {
    memoryDb = createSession();
    saveDb(memoryDb);
    return memoryDb;
  }
  memoryDb = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  return memoryDb;
}

export function saveDb(db = memoryDb) {
  if (!db) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
  memoryDb = db;
}

export function resetDb(options = {}) {
  memoryDb = createSession(options);
  saveDb(memoryDb);
  return memoryDb;
}

export function replaceDb(db) {
  memoryDb = db;
  saveDb(memoryDb);
  return memoryDb;
}

export function clearDbCache() {
  memoryDb = null;
}
