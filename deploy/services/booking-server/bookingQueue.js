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

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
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
    fs.mkdirSync(config.dataDir, { recursive: true });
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
    await redis.del(REDIS_QUEUE_KEY);
    if (items.length > 0) {
      await redis.rpush(REDIS_QUEUE_KEY, ...items.map((r) => JSON.stringify(r)));
    }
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
    const redis = getRedis();
    if (redis && redis.status === "ready") {
      try {
        return await redis.llen(REDIS_QUEUE_KEY);
      } catch (err) {
        logError("[BookingServer:Redis] Failed to read queue length:", err);
      }
    }
    return readLocalQueue().length;
  }

  let isFlushingQueue = false;
  async function flushPendingQueue() {
    if (isFlushingQueue) {
      return { skipped: true, synced: 0, deadLettered: 0, remaining: readLocalQueue().length };
    }
    const pending = await withQueueLock(async () => readLocalQueue());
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
          remaining.push(item);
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

      const flushedIds = new Set(pending.map((item) => item?.id).filter(Boolean));
      const mergedRemaining = await withQueueLock(async () => {
        const latestQueue = readLocalQueue();
        const newlyArrived = latestQueue.filter((item) => !item?.id || !flushedIds.has(item.id));
        const merged = remaining.concat(newlyArrived);
        writeLocalQueue(merged);
        appendDeadLetter(deadLettered);
        await syncRedisQueue(merged);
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
