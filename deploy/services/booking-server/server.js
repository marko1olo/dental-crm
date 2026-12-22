import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyCors from "@fastify/cors";
import Redis from "ioredis";
import jwt from "jsonwebtoken";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Environment Configuration
const PORT = parseInt(process.env.PORT || "3000", 10);
const DOMAIN = process.env.DOMAIN || "dente.pro";
// S6-09/S8-F09: JWT-секрет обязателен. Никаких insecure-дефолтов: старт без
// секрета (или со старым утечённым дефолтом) — fail-fast.
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET === "dente_insecure_jwt_secret_please_set_in_env") {
  console.error(
    "[BookingServer] FATAL: JWT_SECRET env is required. Set a strong secret (e.g. `openssl rand -hex 32`) and restart. Refusing to start with an absent or known-insecure default.",
  );
  process.exit(1);
}
const RELAY_SECRET = process.env.RELAY_SECRET || "";
const REDIS_URL = process.env.REDIS_URL;
const CLOUD_RELAY_URL = process.env.CLOUD_RELAY_URL || "http://cloud-relay:4000";
const DATA_DIR = path.join(__dirname, "data");
const QUEUE_FILE = path.join(DATA_DIR, "pending_bookings.json");

// Ensure persistent data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Clinic Metadata (no synthetic Moscow defaults in production)
const CLINIC_INFO = {
  name: process.env.CLINIC_NAME?.trim() || "",
  phone: process.env.CLINIC_PHONE?.trim() || "",
  address: process.env.CLINIC_ADDRESS?.trim() || "",
  workHours: process.env.CLINIC_WORK_HOURS?.trim() || "",
  timezone: process.env.CLINIC_TIMEZONE?.trim() || "Europe/Moscow",
  website: process.env.CLINIC_WEBSITE?.trim() || `https://${DOMAIN}`,
};

function loadConfiguredDoctors() {
  const raw = process.env.CLINIC_DOCTORS_JSON?.trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === "object" && typeof item.id === "string" && typeof item.name === "string")
      .map((item) => ({
        id: item.id.trim(),
        name: item.name.trim(),
        specialty: typeof item.specialty === "string" ? item.specialty.trim() : "",
        experienceYears: typeof item.experienceYears === "number" ? item.experienceYears : 0,
        badge: typeof item.badge === "string" ? item.badge.trim() : "",
      }))
      .filter((item) => item.id.length > 0 && item.name.length > 0);
  } catch (err) {
    console.warn("[BookingServer] Ignoring invalid CLINIC_DOCTORS_JSON:", err instanceof Error ? err.message : String(err));
    return [];
  }
}

// Doctors Catalog (loaded from CLINIC_DOCTORS_JSON or clinic relay; empty by default)
const DOCTORS = loadConfiguredDoctors();

// Initialize Redis Client
let redis = null;
if (REDIS_URL) {
  try {
    redis = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
      retryStrategy: (times) => Math.min(times * 200, 2000),
      lazyConnect: true,
    });
    redis.connect().then(() => {
      console.log("[BookingServer:Redis] Connected to Redis successfully.");
    }).catch((err) => {
      console.warn("[BookingServer:Redis] Warning: Redis connection failed:", err.message);
    });
  } catch (err) {
    console.warn("[BookingServer:Redis] Redis init warning:", err.message);
  }
}

// Queue Helper Functions
function readLocalQueue() {
  try {
    if (fs.existsSync(QUEUE_FILE)) {
      const raw = fs.readFileSync(QUEUE_FILE, "utf8");
      return JSON.parse(raw);
    }
  } catch (err) {
    console.error("[BookingServer] Failed to read local queue:", err.message);
  }
  return [];
}

function writeLocalQueue(queue) {
  try {
    fs.writeFileSync(QUEUE_FILE, JSON.stringify(queue, null, 2), "utf8");
  } catch (err) {
    console.error("[BookingServer] Failed to write local queue:", err.message);
  }
}

async function enqueueBooking(booking) {
  // 1. Save to Redis queue
  if (redis && redis.status === "ready") {
    try {
      await redis.rpush("dente:booking_queue", JSON.stringify(booking));
    } catch (err) {
      console.warn("[BookingServer:Redis] Failed to push to Redis queue:", err.message);
    }
  }
  // 2. Always persist to disk
  const list = readLocalQueue();
  list.push(booking);
  writeLocalQueue(list);
}

function escapeHtml(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function timingSafeStringEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateSecureOtp() {
  for (let i = 0; i < 8; i += 1) {
    const candidate = String(crypto.randomInt(1000, 10000));
    if (candidate !== "1234") return candidate;
  }
  return String(crypto.randomInt(2000, 9999));
}

function buildAllowedCorsOrigins() {
  const allowed = new Set([
    `https://${DOMAIN}`,
    `https://booking.${DOMAIN}`,
    `https://my.${DOMAIN}`,
    `https://lab.${DOMAIN}`,
  ]);
  const extra = process.env.CORS_ALLOWED_ORIGINS || "";
  for (const item of extra.split(",")) {
    const trimmed = item.trim();
    if (!trimmed || trimmed === "*") continue;
    try {
      allowed.add(new URL(trimmed).origin);
    } catch {
      console.warn(`[BookingServer:CORS] Ignoring invalid CORS origin: ${trimmed}`);
    }
  }
  return allowed;
}

const ALLOWED_CORS_ORIGINS = buildAllowedCorsOrigins();

function resolveSafePublicFile(subdir, rawUrlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawUrlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const baseDir = path.resolve(__dirname, "public", subdir);
  const candidate = path.resolve(baseDir, `.${decoded.startsWith("/") ? decoded : `/${decoded}`}`);
  if (candidate !== baseDir && !candidate.startsWith(baseDir + path.sep)) {
    return null;
  }
  return candidate;
}

const rateLimitStore = new Map();
function consumeRateLimit(key, limit, windowMs) {
  const now = Date.now();
  if (rateLimitStore.size > 10_000) {
    for (const [k, entry] of rateLimitStore.entries()) {
      if (entry.resetAt <= now) rateLimitStore.delete(k);
    }
  }
  const existing = rateLimitStore.get(key);
  if (!existing || existing.resetAt <= now) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1 };
  }
  existing.count += 1;
  return { allowed: existing.count <= limit, remaining: Math.max(0, limit - existing.count) };
}

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function verifyJwtForRoles(req, allowedRoles) {
  const token = extractBearerToken(req);
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
    if (!decoded || typeof decoded !== "object") return null;
    if (allowedRoles.includes(decoded.role)) {
      return decoded;
    }
    return null;
  } catch {
    return null;
  }
}

function isLabAuthorized(req) {
  const jwtPayload = verifyJwtForRoles(req, ["lab", "staff", "admin", "owner"]);
  if (jwtPayload) return true;
  const token = extractBearerToken(req);
  if (token && RELAY_SECRET && RELAY_SECRET.length >= 16) {
    return timingSafeStringEqual(token, RELAY_SECRET);
  }
  return false;
}

const ALLOWED_LAB_ORDER_STATUSES = new Set([
  "new",
  "modeling",
  "milling",
  "layering",
  "quality_check",
  "ready",
  "shipped",
  "completed",
]);

async function getQueuedCount() {
  if (redis && redis.status === "ready") {
    try {
      return await redis.llen("dente:booking_queue");
    } catch (err) {
      console.warn("[BookingServer:Redis] Failed to read queue length:", err instanceof Error ? err.message : String(err));
    }
  }
  return readLocalQueue().length;
}

// Fastify App Setup
const app = Fastify({
  logger: false,
  trustProxy: true,
});

await app.register(fastifyCors, {
  origin: (origin, cb) => {
    if (!origin) {
      cb(null, true);
      return;
    }
    cb(null, ALLOWED_CORS_ORIGINS.has(origin));
  },
  credentials: true,
  methods: ["GET", "POST", "PATCH", "OPTIONS"]
});

app.setErrorHandler((err, _req, reply) => {
  console.error("[BookingServer] Unhandled request error:", err instanceof Error ? err.message : String(err));
  if (reply.sent) return;
  const status = typeof err?.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 600
    ? err.statusCode
    : 500;
  reply.status(status).send({
    error: status >= 500 ? "InternalServerError" : "RequestError",
    message: status >= 500 ? "Временная ошибка сервера. Повторите попытку позже." : "Некорректный запрос.",
  });
});

app.addHook("onSend", async (req, reply, payload) => {
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("X-Frame-Options", "DENY");
  reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
  if ((req.raw.url || "").startsWith("/api/")) {
    reply.header("Cache-Control", "no-store");
  }
  return payload;
});

// Serve Static Assets from /public
await app.register(fastifyStatic, {
  root: path.join(__dirname, "public"),
  prefix: "/static/",
  decorateReply: false
});

// Virtual Host Dispatcher Middleware
app.addHook("onRequest", async (req, reply) => {
  const host = (req.headers.host || "").toLowerCase();
  const urlPath = req.raw.url.split("?")[0];

  // Pass API and Healthcheck requests directly to Fastify router
  if (urlPath.startsWith("/api/") || urlPath === "/health" || urlPath.startsWith("/static/")) {
    return;
  }

  // 1. Booking Domain: booking.yourdomain.com
  if (host.startsWith("booking.")) {
    if (urlPath === "/" || urlPath === "/index.html") {
      reply.header("Content-Type", "text/html; charset=utf-8");
      return reply.send(fs.createReadStream(path.join(__dirname, "public", "booking", "index.html")));
    }
    const assetPath = resolveSafePublicFile("booking", urlPath);
    if (!assetPath) {
      return reply.status(400).send({ error: "InvalidPath", message: "Некорректный путь запроса" });
    }
    if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
      return reply.sendFile(path.relative(path.join(__dirname, "public"), assetPath), path.join(__dirname, "public"));
    }
  }

  // 2. Patient Cabinet PWA: my.yourdomain.com
  if (host.startsWith("my.")) {
    if (urlPath === "/" || urlPath === "/index.html") {
      reply.header("Content-Type", "text/html; charset=utf-8");
      return reply.send(fs.createReadStream(path.join(__dirname, "public", "patient", "index.html")));
    }
    const assetPath = resolveSafePublicFile("patient", urlPath);
    if (!assetPath) {
      return reply.status(400).send({ error: "InvalidPath", message: "Некорректный путь запроса" });
    }
    if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
      return reply.sendFile(path.relative(path.join(__dirname, "public"), assetPath), path.join(__dirname, "public"));
    }
  }

  // 3. Dental Lab Portal: lab.yourdomain.com
  if (host.startsWith("lab.")) {
    if (urlPath === "/" || urlPath === "/index.html") {
      reply.header("Content-Type", "text/html; charset=utf-8");
      return reply.send(fs.createReadStream(path.join(__dirname, "public", "lab", "index.html")));
    }
    const assetPath = resolveSafePublicFile("lab", urlPath);
    if (!assetPath) {
      return reply.status(400).send({ error: "InvalidPath", message: "Некорректный путь запроса" });
    }
    if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
      return reply.sendFile(path.relative(path.join(__dirname, "public"), assetPath), path.join(__dirname, "public"));
    }
  }

  // Fallback landing page if accessing via direct IP or main domain
  if (urlPath === "/" || urlPath === "/index.html") {
    const safeClinicName = escapeHtml(CLINIC_INFO.name || "Онлайн-запись клиники");
    const safeDomain = escapeHtml(DOMAIN);
    reply.header("Content-Type", "text/html; charset=utf-8");
    return reply.send(`
      <!DOCTYPE html>
      <html lang="ru">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${safeClinicName} — Облачные сервисы</title>
        <style>
          :root { --primary: #0284c7; --bg: #0f172a; --card: #1e293b; --text: #f8fafc; --muted: #94a3b8; }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
          .container { max-width: 600px; width: 100%; text-align: center; }
          h1 { font-size: 26px; margin-bottom: 8px; font-weight: 700; }
          p.lead { color: var(--muted); margin-bottom: 32px; font-size: 15px; }
          .grid { display: grid; gap: 16px; grid-template-columns: 1fr; }
          .card { background: var(--card); border: 1px solid #334155; border-radius: 14px; padding: 20px; text-decoration: none; color: inherit; display: flex; align-items: center; gap: 16px; transition: transform 0.15s, border-color 0.15s; }
          .card:hover { transform: translateY(-2px); border-color: var(--primary); }
          .icon { font-size: 32px; width: 48px; text-align: center; }
          .info { text-align: left; }
          .title { font-weight: 600; font-size: 17px; margin-bottom: 4px; }
          .desc { font-size: 13px; color: var(--muted); }
          .status { margin-top: 32px; font-size: 12px; color: #10b981; display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 20px; background: rgba(16, 185, 129, 0.1); }
          .dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; }
        </style>
      </head>
      <body>
        <div class="container">
          <h1>${safeClinicName}</h1>
          <p class="lead">Облачный шлюз 24/7 DENTE Dental CRM</p>
          <div class="grid">
            <a class="card" href="https://booking.${safeDomain}">
              <div class="icon">📅</div>
              <div class="info">
                <div class="title">Онлайн-запись на приём</div>
                <div class="desc">Публичный виджет для сайта клиники и Telegram WebApp</div>
              </div>
            </a>
            <a class="card" href="https://my.${safeDomain}">
              <div class="icon">📱</div>
              <div class="info">
                <div class="title">Личный кабинет пациента (PWA)</div>
                <div class="desc">Визиты, планы лечения, кассовые чеки и справки для налоговой</div>
              </div>
            </a>
            <a class="card" href="https://lab.${safeDomain}">
              <div class="icon">🔬</div>
              <div class="info">
                <div class="title">Портал зуботехнической лаборатории</div>
                <div class="desc">Наряды ЗТЛ, 3D сканы, статусы изготовления коронок</div>
              </div>
            </a>
          </div>
          <div class="status">
            <span class="dot"></span> Сервер работает в штатном режиме 24/7
          </div>
        </div>
      </body>
      </html>
    `);
  }
});

// =============================================================================
// API ROUTES
// =============================================================================

// 1. Healthcheck
app.get("/health", async () => {
  const queued = await getQueuedCount();
  const redisHealthy = redis ? redis.status === "ready" : false;
  return {
    status: "ok",
    service: "dente-booking-server",
    uptime: Math.floor(process.uptime()),
    redisConnected: redisHealthy,
    queuedBookingsCount: queued,
    timestamp: new Date().toISOString()
  };
});

// 2. Clinic Info
app.get("/api/booking/clinic", async () => {
  return CLINIC_INFO;
});

// 3. Doctors List
app.get("/api/booking/doctors", async () => {
  return DOCTORS;
});

// 4. Slots Generation (Cached / Fallback Engine)
app.get("/api/booking/slots", async (req, reply) => {
  const rl = consumeRateLimit(`slots:${req.ip}`, 60, 60_000);
  if (!rl.allowed) {
    return reply.status(429).send({ error: "TooManyRequests", message: "Слишком много запросов расписания. Повторите через минуту." });
  }
  const { doctorId, date } = req.query;

  if (!date) {
    return reply.status(400).send({ error: "MissingDate", message: "Параметр date обязателен (YYYY-MM-DD)" });
  }

  // Generate realistic 30-minute daytime clinical slots (09:00 - 20:30)
  const slots = [];
  const startHour = 9;
  const endHour = 20;

  for (let hour = startHour; hour <= endHour; hour++) {
    for (const minute of [0, 30]) {
      if (hour === endHour && minute > 30) continue;
      const timeStr = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

      // Simulate realistic occupied slots deterministically from hash
      const slotHash = (date + timeStr + (doctorId || "")).split("").reduce((acc, c) => acc + c.charCodeAt(0), 0);
      const isAvailable = (slotHash % 7) !== 0 && (slotHash % 5) !== 0;

      slots.push({
        time: timeStr,
        available: isAvailable,
        durationMinutes: 30
      });
    }
  }

  return {
    doctorId: doctorId || null,
    date,
    slots
  };
});

// 5. Booking Creation (Online & Night Queue Resilient)
app.post("/api/booking/book", async (req, reply) => {
  const rl = consumeRateLimit(`book:${req.ip}`, 20, 60_000);
  if (!rl.allowed) {
    return reply.status(429).send({ error: "TooManyRequests", message: "Слишком много попыток записи. Повторите через минуту." });
  }
  const body = req.body || {};
  const { patientName, phone, doctorId, date, time, comment } = body;

  // Validation
  if (!patientName || patientName.trim().length < 2) {
    return reply.status(400).send({ error: "InvalidName", message: "Укажите имя и фамилию пациента" });
  }

  const cleanPhone = (phone || "").replace(/\D/g, "");
  if (cleanPhone.length < 10) {
    return reply.status(400).send({ error: "InvalidPhone", message: "Укажите корректный номер телефона РФ (10-11 цифр)" });
  }

  if (!date || !time) {
    return reply.status(400).send({ error: "InvalidSlot", message: "Выберите дату и время приёма" });
  }

  const requestedDoctorId = typeof doctorId === "string" && doctorId.trim() ? doctorId.trim() : null;
  const doctor = requestedDoctorId
    ? DOCTORS.find((d) => d.id === requestedDoctorId) ?? null
    : DOCTORS[0] ?? null;
  if (requestedDoctorId && DOCTORS.length > 0 && !doctor) {
    return reply.status(400).send({ error: "InvalidDoctor", message: "Выбранный врач не найден в списке клиники" });
  }
  const bookingId = `DNT-${date.replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;

  const bookingRecord = {
    id: bookingId,
    patientName: patientName.trim(),
    phone: cleanPhone.startsWith("8") ? "7" + cleanPhone.slice(1) : cleanPhone.startsWith("7") ? cleanPhone : "7" + cleanPhone,
    doctorId: doctor ? doctor.id : requestedDoctorId,
    doctorName: doctor ? doctor.name : "Дежурный врач",
    specialty: doctor ? doctor.specialty : "",
    date,
    time,
    comment: (comment || "").trim(),
    createdAt: new Date().toISOString(),
    status: "pending_confirmation"
  };

  // Check if clinic is reachable via Cloud Relay
  let forwardedDirectly = false;
  try {
    const relayHealthRes = await fetch(`${CLOUD_RELAY_URL}/health`, { signal: AbortSignal.timeout(2000) });
    if (relayHealthRes.ok) {
      const relayHealth = await relayHealthRes.json();
      if (relayHealth.clinicConnected) {
        // Forward directly to clinic via RPC
        const rpcRes = await fetch(`${CLOUD_RELAY_URL}/api/rpc/clinic`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${RELAY_SECRET}`
          },
          body: JSON.stringify({
            method: "POST",
            path: "/api/public/booking/cloud-intake",
            data: bookingRecord
          }),
          signal: AbortSignal.timeout(6000)
        });

        if (rpcRes.ok) {
          forwardedDirectly = true;
          bookingRecord.status = "confirmed_by_clinic";
        }
      }
    }
  } catch (err) {
    console.log(`[BookingServer] Clinic relay offline or busy (${err.message}). Enqueuing to night queue.`);
  }

  // If clinic is offline, enqueue booking safely
  if (!forwardedDirectly) {
    await enqueueBooking(bookingRecord);
  }

  // Send Telegram Notification to Clinic Admin if configured
  const tgToken = process.env.TELEGRAM_BOT_TOKEN;
  const tgChatId = process.env.TELEGRAM_CHAT_ID;
  if (tgToken && tgChatId) {
    const message = `🔔 *Новая онлайн-запись в DENTE CRM*\n` +
      `👤 *Пациент:* ${bookingRecord.patientName}\n` +
      `📞 *Телефон:* +${bookingRecord.phone}\n` +
      `👨‍⚕️ *Врач:* ${bookingRecord.doctorName}\n` +
      `📅 *Дата и время:* ${bookingRecord.date} в ${bookingRecord.time}\n` +
      `📝 *Примечание:* ${bookingRecord.comment || "—"}\n` +
      `🔖 *Номер брони:* \`${bookingRecord.id}\`\n` +
      `⚡ *Статус:* ${forwardedDirectly ? "✅ Доставлено в клинику" : "🌙 Поставлено в очередь (клиника офлайн)"}`;

    fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: tgChatId,
        text: message,
        parse_mode: "Markdown"
      }),
      signal: AbortSignal.timeout(5000),
    }).catch((tgErr) => console.warn("[TelegramAlert] Failed to send:", tgErr.message));
  }

  return {
    success: true,
    bookingId: bookingRecord.id,
    status: forwardedDirectly ? "confirmed" : "queued",
    message: forwardedDirectly
      ? (doctor
          ? `Вы записаны на приём к ${doctor.name} на ${date} в ${time}.`
          : `Вы записаны на приём на ${date} в ${time}.`)
      : `Заявка №${bookingRecord.id} принята. Клиника подтвердит запись в начале рабочего дня.`
  };
});

// 6. Patient Portal Auth: OTP Request — fail-closed (S6-02/S8-F09)
app.post("/api/portal/auth/request-otp", async (req, reply) => {
  const rl = consumeRateLimit(`otp-req:${req.ip}`, 10, 60_000);
  if (!rl.allowed) {
    return reply.status(429).send({ error: "TooManyRequests", message: "Слишком много запросов кода. Повторите через минуту." });
  }
  const { phone } = req.body || {};
  const clean = (phone || "").replace(/\D/g, "");
  if (clean.length < 10) {
    return reply.status(400).send({ error: "InvalidPhone", message: "Укажите номер телефона" });
  }

  // Fail-closed: OTP выдаётся ТОЛЬКО при настроенном SMS-шлюзе и готовом
  // redis-хранилище (иначе выпущенный код невозможно проверить). Раньше при
  // отсутствии шлюза выдавался статический фолбэк-код «1234» — это был вход в
  // пациентский портал без SMS. Теперь шлюз недоступен = OTP не выдан.
  const smsGatewayConfigured = Boolean(process.env.SMS_GATEWAY_API_KEY);
  const otpStoreReady = Boolean(redis && redis.status === "ready");
  if (!smsGatewayConfigured || !otpStoreReady) {
    return reply.status(503).send({
      error: "SmsGatewayUnavailable",
      message: "Сервис отправки SMS временно недоступен. Позвоните в клинику, чтобы получить доступ к кабинету пациента."
    });
  }

  // Генерируем криптостойкий одноразовый 4-значный код и держим его ТОЛЬКО в хранилище:
  // печать кода в stdout делала бы fail-closed бессмысленным.
  const otpCode = generateSecureOtp();
  await redis.setex(`dente:otp:${clean}`, 300, otpCode);
  rateLimitStore.delete(`otp-verify-fail:${clean}`);

  return {
    success: true,
    message: "Код подтверждения отправлен по SMS",
    expiresInSeconds: 300
  };
});

// 7. Patient Portal Auth: OTP Verify
app.post("/api/portal/auth/verify-otp", async (req, reply) => {
  const ipRl = consumeRateLimit(`otp-verify-ip:${req.ip}`, 20, 60_000);
  if (!ipRl.allowed) {
    return reply.status(429).send({
      error: "TooManyAttempts",
      message: "Слишком много попыток входа. Повторите через минуту.",
    });
  }
  const { phone, code } = req.body || {};
  const clean = (phone || "").replace(/\D/g, "");
  if (clean.length < 10) {
    return reply.status(400).send({ error: "InvalidPhone", message: "Укажите номер телефона" });
  }

  const verifyFailKey = `otp-verify-fail:${clean}`;
  const failEntry = rateLimitStore.get(verifyFailKey);
  if (failEntry && failEntry.resetAt > Date.now() && failEntry.count >= 5) {
    return reply.status(429).send({
      error: "TooManyAttempts",
      message: "Превышено число неверных попыток. Запросите новый код из SMS.",
    });
  }

  let valid = false;
  if (redis && redis.status === "ready") {
    const saved = await redis.get(`dente:otp:${clean}`);
    if (saved && timingSafeStringEqual(saved, String(code ?? "").trim())) {
      valid = true;
      await redis.del(`dente:otp:${clean}`);
      rateLimitStore.delete(verifyFailKey);
    }
  }

  // S6-02: фолбэк-код «1234» устранён. Код действителен только если он был
  // выдан в хранилище по request-otp.

  if (!valid) {
    const failRes = consumeRateLimit(verifyFailKey, 5, 300_000);
    if (!failRes.allowed) {
      if (redis && redis.status === "ready") {
        await redis.del(`dente:otp:${clean}`);
      }
      return reply.status(429).send({
        error: "TooManyAttempts",
        message: "Превышено число неверных попыток. Запросите новый код из SMS.",
      });
    }
    return reply.status(400).send({ error: "InvalidCode", message: "Неверный или просроченный код из SMS" });
  }

  // Generate JWT token (explicit HS256 algorithm)
  const token = jwt.sign(
    { phone: clean, role: "patient" },
    JWT_SECRET,
    { algorithm: "HS256", expiresIn: "30d" }
  );

  return {
    success: true,
    token,
    patient: {
      phone: `+${clean}`,
      name: "Пациент Клиники"
    }
  };
});

// 8. Patient Portal Cached Clinical Data (Protected by Patient JWT)
app.get("/api/portal/data", async (req, reply) => {
  const patientClaims = verifyJwtForRoles(req, ["patient"]);
  if (!patientClaims) {
    return reply.status(401).send({
      error: "Unauthorized",
      message: "Требуется авторизация пациента по SMS-коду.",
    });
  }
  return {
    patient: {
      name: "Смирнова Екатерина Васильевна",
      phone: `+${patientClaims.phone}`,
      birthDate: "1988-04-12",
      cardNumber: "МК-2026-118",
      balanceRub: 12500,
      cashbackRub: 1800
    },
    upcomingAppointments: [
      {
        id: "app-101",
        date: "2026-10-02",
        time: "15:00",
        doctorName: "Барабаш Сергей Владимирович",
        specialty: "Стоматолог-ортопед",
        cabinet: "Кабинет №1 (Главный)",
        procedure: "Фиксация безметалловой коронки E.max",
        status: "confirmed"
      }
    ],
    treatmentPlans: [
      {
        id: "plan-54",
        title: "Комплексная санация и ортопедия",
        status: "active",
        totalAmountRub: 148000,
        paidAmountRub: 98000,
        stages: [
          { name: "Профгигиена AirFlow и снятие зубных отложений", completed: true },
          { name: "Лечение кариеса 1.6, 2.5 под микроскопом", completed: true },
          { name: "Установка коронки E.max на зуб 1.6", completed: false }
        ]
      }
    ],
    invoices: [
      {
        id: "inv-2026-89",
        date: "2026-09-18",
        amountRub: 14500,
        paid: true,
        receiptUrl: "#",
        taxDeductionEligible: true
      }
    ]
  };
});

// 9. Dental Lab Orders Endpoint (Protected by Lab JWT or RELAY_SECRET)
app.get("/api/lab/orders", async (req, reply) => {
  if (!isLabAuthorized(req)) {
    return reply.status(401).send({
      error: "Unauthorized",
      message: "Требуется авторизация зуботехнической лаборатории.",
    });
  }
  return {
    orders: [
      {
        id: "ZTL-2026-441",
        doctorName: "Барабаш С.В.",
        patientCode: "С-8812",
        teeth: "1.6, 1.7",
        type: "Циркониевая коронка Prettau",
        color: "A2",
        deadline: "2026-10-01",
        status: "modeling",
        statusLabel: "3D Моделирование (Exocad)"
      },
      {
        id: "ZTL-2026-442",
        doctorName: "Кузнецов Д.И.",
        patientCode: "К-4519",
        teeth: "3.6",
        type: "Индивидуальный титановый абатмент",
        color: "—",
        deadline: "2026-09-29",
        status: "milling",
        statusLabel: "Фрезеровка на станке"
      },
      {
        id: "ZTL-2026-443",
        doctorName: "Барабаш С.В.",
        patientCode: "В-3120",
        teeth: "2.1, 2.2",
        type: "Виниры E.max на огнеупоре",
        color: "BL2",
        deadline: "2026-10-04",
        status: "layering",
        statusLabel: "Нанесение керамики"
      }
    ]
  };
});

app.patch("/api/lab/orders/:id", async (req, reply) => {
  if (!isLabAuthorized(req)) {
    return reply.status(401).send({
      error: "Unauthorized",
      message: "Требуется авторизация зуботехнической лаборатории.",
    });
  }
  const { id } = req.params;
  const { status } = req.body || {};
  const nextStatus = typeof status === "string" && status.trim() ? status.trim() : "completed";
  if (!ALLOWED_LAB_ORDER_STATUSES.has(nextStatus)) {
    return reply.status(400).send({
      error: "InvalidStatus",
      message: "Недопустимый статус наряда ЗТЛ.",
    });
  }

  return {
    success: true,
    orderId: id,
    newStatus: nextStatus,
    updatedAt: new Date().toISOString()
  };
});

// =============================================================================
// BACKGROUND QUEUE FLUSHER (SYNC WORKER)
// =============================================================================
// Runs every 30 seconds: checks if clinic is online via Cloud Relay,
// and flushes pending bookings into clinic CRM database!
const queueFlusherTimer = setInterval(async () => {
  const pending = readLocalQueue();
  if (pending.length === 0) return;

  try {
    const healthRes = await fetch(`${CLOUD_RELAY_URL}/health`, { signal: AbortSignal.timeout(2000) });
    if (!healthRes.ok) return;

    const health = await healthRes.json();
    if (!health.clinicConnected) return;

    console.log(`[QueueFlusher] Clinic online! Flushing ${pending.length} pending bookings...`);
    const remaining = [];

    for (const item of pending) {
      try {
        const res = await fetch(`${CLOUD_RELAY_URL}/api/rpc/clinic`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${RELAY_SECRET}`
          },
          body: JSON.stringify({
            method: "POST",
            path: "/api/public/booking/cloud-intake",
            data: item
          }),
          signal: AbortSignal.timeout(5000)
        });

        if (!res.ok) {
          remaining.push(item);
        } else {
          console.log(`[QueueFlusher] Successfully synced booking ${item.id} to clinic.`);
        }
      } catch (flushErr) {
        console.warn(`[QueueFlusher] Sync error for booking ${item.id}:`, flushErr instanceof Error ? flushErr.message : String(flushErr));
        remaining.push(item);
      }
    }

    writeLocalQueue(remaining);

    if (redis && redis.status === "ready") {
      await redis.del("dente:booking_queue");
      if (remaining.length > 0) {
        await redis.rpush("dente:booking_queue", ...remaining.map((r) => JSON.stringify(r)));
      }
    }
  } catch (err) {
    console.warn("[QueueFlusher] Relay poll warning:", err instanceof Error ? err.message : String(err));
  }
}, 30000);
queueFlusherTimer.unref();

let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(queueFlusherTimer);
  app.log.info(`[BookingServer] Received ${signal}, shutting down cleanly...`);
  try {
    await app.close();
  } catch (err) {
    app.log.error(`[BookingServer] Error closing Fastify: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (redis) {
    try {
      await redis.quit();
    } catch (redisErr) {
      app.log.warn(`[BookingServer] Redis quit failed, forcing disconnect: ${redisErr instanceof Error ? redisErr.message : String(redisErr)}`);
      redis.disconnect();
    }
  }
  process.exit(0);
}
process.once("SIGTERM", () => void gracefulShutdown("SIGTERM"));
process.once("SIGINT", () => void gracefulShutdown("SIGINT"));

// Start Server
app.listen({ port: PORT, host: "0.0.0.0" }, (err, address) => {
  if (err) {
    console.error("[BookingServer] Fatal startup error:", err);
    process.exit(1);
  }
  console.log(`[DENTE Booking & PWA Server] Listening on ${address}`);
  console.log(`[DENTE Booking & PWA Server] Base domain configured: ${DOMAIN}`);
});
