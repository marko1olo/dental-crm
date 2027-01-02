import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  buildPublicBookingPayload,
  classifyQueueResponse,
  sanitizeSingleLine,
} from "./utils.js";

const MAX_QUEUE_ATTEMPTS = 200;
const MAX_DEAD_LETTER_ITEMS = 500;
const REDIS_QUEUE_KEY = "dente:booking_queue";

function fsyncParentDirBestEffort(dir) {
  let dirFd = null;
  try {
    dirFd = fs.openSync(dir, "r");
    fs.fsyncSync(dirFd);
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
    if (code !== "EINVAL" && code !== "EPERM" && code !== "EBADF" && code !== "EISDIR" && code !== "EACCES") {
      console.warn("[BookingServer] Parent directory fsync warning:", err instanceof Error ? err.message : String(err));
    }
  } finally {
    if (dirFd !== null) {
      try {
        fs.closeSync(dirFd);
      } catch (closeErr) {
        console.warn("[BookingServer] Parent directory fd close warning:", closeErr instanceof Error ? closeErr.message : String(closeErr));
      }
    }
  }
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  let fd = null;
  let renamed = false;
  try {
    fd = fs.openSync(tmpPath, "wx", 0o600);
    fs.writeFileSync(fd, payload, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, filePath);
    renamed = true;
    fsyncParentDirBestEffort(dir);
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (closeErr) {
        console.warn("[BookingServer] Temp queue fd close warning:", closeErr instanceof Error ? closeErr.message : String(closeErr));
      }
    }
    if (!renamed && fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch (unlinkErr) {
        console.warn("[BookingServer] Temp queue cleanup warning:", unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr));
      }
    }
  }
}

function readJsonArray(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (err) {
    console.error(`[BookingServer] Failed to read queue file ${path.basename(filePath)}:`, err instanceof Error ? err.message : String(err));
  }
  return [];
}

export function createBookingQueue({ config, getRedis, relayClient, logInfo, logError }) {
  const queueFile = path.join(config.dataDir, "pending_bookings.json");
  const deadLetterFile = path.join(config.dataDir, "dead_letter_bookings.json");
  if (!fs.existsSync(config.dataDir)) {
    fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  }

  // Serializes local queue read-modify-write ops so concurrent enqueueBooking cannot lose writes.
  let queueLock = Promise.resolve();
  const withQueueLock = (fn) => {
    const next = queueLock.then(fn, fn);
    queueLock = next.catch((lockErr) => {
      logError("[BookingServer] Queue operation failed:", lockErr);
    });
    return next;
  };

  function readLocalQueue() {
    return readJsonArray(queueFile);
  }

  function writeLocalQueue(queue) {
    try {
      atomicWriteJson(queueFile, queue);
    } catch (err) {
      logError("[BookingServer] Failed to write local queue:", err);
    }
  }

  function readDeadLetterQueue() {
    return readJsonArray(deadLetterFile);
  }

  function appendDeadLetter(entries) {
    if (entries.length === 0) return;
    try {
      const existing = readDeadLetterQueue();
      const merged = existing.concat(entries).slice(-MAX_DEAD_LETTER_ITEMS);
      atomicWriteJson(deadLetterFile, merged);
    } catch (err) {
      logError("[BookingServer] Failed to write dead-letter queue:", err);
    }
  }

  async function syncRedisQueue(items) {
    const redis = getRedis();
    if (!redis || redis.status !== "ready") return;
    if (items.length === 0) {
      await redis.del(REDIS_QUEUE_KEY);
      return;
    }
    if (typeof redis.multi !== "function") {
      throw new Error("Redis client does not support atomic multi() queue sync");
    }
    const tmpKey = `${REDIS_QUEUE_KEY}:tmp:${process.pid}:${crypto.randomBytes(6).toString("hex")}`;
    const serialized = items.map((r) => JSON.stringify(r));
    try {
      const multi = redis.multi();
      multi.del(tmpKey);
      multi.rpush(tmpKey, ...serialized);
      multi.rename(tmpKey, REDIS_QUEUE_KEY);
      const execResults = await multi.exec();
      if (!Array.isArray(execResults)) {
        throw new Error("Redis atomic queue sync transaction aborted");
      }
      for (const entry of execResults) {
        if (Array.isArray(entry) && entry[0]) {
          throw entry[0];
        }
      }
    } catch (err) {
      if (typeof redis.del === "function") {
        try {
          await redis.del(tmpKey);
        } catch (cleanupErr) {
          logError("[BookingServer:Redis] Failed to clean up temporary Redis queue key:", cleanupErr);
        }
      }
      throw err;
    }
  }

  function queueEntryIdentity(item) {
    if (item && typeof item.idempotencyKey === "string" && item.idempotencyKey.trim()) {
      return `ik:${item.idempotencyKey.trim()}`;
    }
    if (item && typeof item.id === "string" && item.id.trim()) {
      return `id:${item.id.trim()}`;
    }
    return `raw:${JSON.stringify(item)}`;
  }

  function mergeQueueItems(localItems, redisItems) {
    const merged = [];
    const indexByKey = new Map();
    const upsert = (item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return;
      const key = queueEntryIdentity(item);
      const existingIdx = indexByKey.get(key);
      if (existingIdx === undefined) {
        indexByKey.set(key, merged.length);
        merged.push(item);
        return;
      }
      const existing = merged[existingIdx];
      const existingAttempts = Number.isInteger(existing?.attempts) ? existing.attempts : 0;
      const nextAttempts = Number.isInteger(item?.attempts) ? item.attempts : 0;
      if (nextAttempts > existingAttempts) {
        merged[existingIdx] = item;
      }
    };
    for (const item of localItems) upsert(item);
    for (const item of redisItems) upsert(item);
    return merged;
  }

  async function readRedisQueueItems() {
    const redis = getRedis();
    if (!redis || redis.status !== "ready" || typeof redis.lrange !== "function") {
      return { ready: false, items: [] };
    }
    try {
      const rawEntries = await redis.lrange(REDIS_QUEUE_KEY, 0, -1);
      if (!Array.isArray(rawEntries)) {
        return { ready: true, items: [] };
      }
      const items = [];
      for (const raw of rawEntries) {
        if (typeof raw !== "string") continue;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            items.push(parsed);
          }
        } catch (parseErr) {
          logError("[BookingServer:Redis] Skipping corrupt Redis queue entry:", parseErr);
        }
      }
      return { ready: true, items };
    } catch (err) {
      logError("[BookingServer:Redis] Failed to read Redis queue entries:", err);
      return { ready: false, items: [] };
    }
  }

  async function reconcileQueuesLocked() {
    const localItems = readLocalQueue();
    const redisState = await readRedisQueueItems();
    if (!redisState.ready) {
      return localItems;
    }
    const merged = mergeQueueItems(localItems, redisState.items);
    const localKeys = new Set(localItems.map(queueEntryIdentity));
    const redisKeys = new Set(redisState.items.map(queueEntryIdentity));
    const localNeedsUpdate =
      merged.length !== localItems.length ||
      merged.some((item) => !localKeys.has(queueEntryIdentity(item)));
    const redisNeedsUpdate =
      merged.length !== redisState.items.length ||
      merged.some((item) => !redisKeys.has(queueEntryIdentity(item)));

    if (localNeedsUpdate) {
      writeLocalQueue(merged);
      logInfo(`[QueueReconcile] Restored ${merged.length - localItems.length >= 0 ? merged.length - localItems.length : 0} queue item(s) from Redis into pending_bookings.json.`);
    }
    if (redisNeedsUpdate) {
      try {
        await syncRedisQueue(merged);
      } catch (err) {
        logError("[QueueReconcile] Failed to sync reconciled queue back to Redis:", err);
      }
    }
    return merged;
  }

  async function enqueueBooking(booking) {
    return withQueueLock(async () => {
      const redis = getRedis();
      if (redis && redis.status === "ready") {
        try {
          await redis.rpush(REDIS_QUEUE_KEY, JSON.stringify(booking));
        } catch (err) {
          logError("[BookingServer:Redis] Failed to push to Redis queue:", err);
        }
      }
      const list = readLocalQueue();
      list.push(booking);
      writeLocalQueue(list);
    });
  }

  async function getQueuedCount() {
    return withQueueLock(async () => {
      const localItems = readLocalQueue();
      const redisState = await readRedisQueueItems();
      if (!redisState.ready) {
        return localItems.length;
      }
      return mergeQueueItems(localItems, redisState.items).length;
    });
  }

  let isFlushingQueue = false;
  async function flushPendingQueue() {
    if (isFlushingQueue) {
      return { skipped: true, synced: 0, deadLettered: 0, remaining: await getQueuedCount() };
    }
    const pending = await withQueueLock(async () => reconcileQueuesLocked());
    if (pending.length === 0) {
      return { skipped: false, synced: 0, deadLettered: 0, remaining: 0 };
    }
    if (!relayClient.canUseRelay() || !config.bookingIntakePath) {
      return { skipped: true, synced: 0, deadLettered: 0, remaining: pending.length };
    }

    isFlushingQueue = true;
    let synced = 0;
    const deadLettered = [];
    const remaining = [];

    try {
      const online = await relayClient.isClinicOnline();
      if (!online.online) {
        return { skipped: true, synced: 0, deadLettered: 0, remaining: pending.length };
      }

      logInfo(`[QueueFlusher] Clinic online! Flushing ${pending.length} pending bookings...`);

      for (const item of pending) {
        const built = buildPublicBookingPayload(item, {
          clinicOrgId: config.clinicOrgId,
          timezone: config.clinicInfo.timezone,
        });
        if (!built.ok) {
          const invalidAttempts = Number.isInteger(item?.attempts) ? item.attempts + 1 : 1;
          const invalidReason = sanitizeSingleLine(built.reason || "invalid_booking_payload", 240);
          logError(`[QueueFlusher] Moving unbuildable booking ${item?.id ?? "unknown"} to dead-letter (reason=${invalidReason}, attempts=${invalidAttempts}).`);
          deadLettered.push({
            ...item,
            attempts: invalidAttempts,
            lastStatus: null,
            lastError: invalidReason,
            deadLetteredAt: new Date().toISOString(),
          });
          continue;
        }
        const attempts = Number.isInteger(item?.attempts) ? item.attempts + 1 : 1;
        try {
          const res = await relayClient.postBooking(built);
          const outcome = classifyQueueResponse(res.status);
          if (outcome === "synced") {
            synced += 1;
            logInfo(`[QueueFlusher] Successfully synced booking ${item.id} to clinic.`);
          } else if (outcome === "dead_letter" || attempts >= MAX_QUEUE_ATTEMPTS) {
            let rawErrText = "";
            try {
              rawErrText = await res.text();
            } catch (readErr) {
              logError(`[QueueFlusher] Failed to read rejection body for booking ${item.id}:`, readErr);
            }
            const errPreview = sanitizeSingleLine(rawErrText, 240);
            console.warn(`[QueueFlusher] Moving booking ${item.id} to dead-letter (status=${res.status}, attempts=${attempts}).`);
            deadLettered.push({
              ...item,
              attempts,
              lastStatus: res.status,
              lastError: errPreview || `HTTP ${res.status}`,
              deadLetteredAt: new Date().toISOString(),
            });
          } else {
            remaining.push({ ...item, attempts, lastStatus: res.status });
          }
        } catch (flushErr) {
          const errMsg = flushErr instanceof Error ? flushErr.message : String(flushErr);
          logError(`[QueueFlusher] Sync error for booking ${item.id}:`, errMsg);
          if (attempts >= MAX_QUEUE_ATTEMPTS) {
            deadLettered.push({
              ...item,
              attempts,
              lastStatus: null,
              lastError: sanitizeSingleLine(errMsg, 240),
              deadLetteredAt: new Date().toISOString(),
            });
          } else {
            remaining.push({ ...item, attempts, lastError: sanitizeSingleLine(errMsg, 240) });
          }
        }
      }

      const flushedKeys = new Set(pending.map(queueEntryIdentity));
      const mergedRemaining = await withQueueLock(async () => {
        const latestLocal = readLocalQueue();
        const redisState = await readRedisQueueItems();
        const latestUnion = redisState.ready ? mergeQueueItems(latestLocal, redisState.items) : latestLocal;
        const newlyArrived = latestUnion.filter((item) => !flushedKeys.has(queueEntryIdentity(item)));
        const merged = remaining.concat(newlyArrived);
        writeLocalQueue(merged);
        appendDeadLetter(deadLettered);
        try {
          await syncRedisQueue(merged);
        } catch (syncErr) {
          logError("[QueueFlusher] Failed to sync Redis queue after flush:", syncErr);
        }
        return merged;
      });
      return { skipped: false, synced, deadLettered: deadLettered.length, remaining: mergedRemaining.length };
    } catch (err) {
      logError("[QueueFlusher] Relay poll warning:", err);
      return { skipped: true, synced, deadLettered: deadLettered.length, remaining: pending.length };
    } finally {
      isFlushingQueue = false;
    }
  }

  return {
    readLocalQueue,
    readDeadLetterQueue,
    enqueueBooking,
    getQueuedCount,
    flushPendingQueue,
  };
}
