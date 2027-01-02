import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyCors from "@fastify/cors";
import Redis from "ioredis";
import jwt from "jsonwebtoken";
import { createBookingQueue } from "./bookingQueue.js";
import { createRelayClient, sendRelayUnavailable } from "./relayClient.js";
import { createSmsSenderFromConfig } from "./smsClient.js";
import {
  buildPublicBookingPayload,
  classifyQueueResponse,
  deriveOtpHmacKey,
  escapeHtml,
  formatTelegramBookingText,
  generateSecureOtp,
  generateUuidV7,
  hashOtpForRedis,
  isValidWallDate,
  isValidWallTime,
  loadConfiguredDoctors,
  normalizePhoneDigits,
  normalizeRelayApiPath,
  normalizeRelayBaseUrl,
  parseTrustProxySetting,
  redactSecrets,
  renderLandingHtml,
  resolveDefaultClinicTimezone,
  SAFE_PATH_SEGMENT_REGEX,
  timingSafeStringEqual,
  UUID_REGEX,
} from "./utils.js";

export {
  buildPublicBookingPayload,
  classifyQueueResponse,
  escapeHtml,
  formatTelegramBookingText,
  normalizeRelayApiPath,
  normalizeRelayBaseUrl,
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const KNOWN_INSECURE_JWT_SECRET = "dente_insecure_jwt_secret_please_set_in_env";
const HTML_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const API_CONTENT_SECURITY_POLICY =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";
const OTP_ATTEMPT_WINDOW_SECONDS = 300;
const OTP_MAX_VERIFY_ATTEMPTS = 5;
const OTP_RESERVE_ATTEMPT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
end
if current > tonumber(ARGV[2]) then
  redis.call("DEL", KEYS[2])
  return { current, 1 }
end
return { current, 0 }
`;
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

export function resolveBookingServerConfig(env = process.env, overrides = {}) {
  const isProduction = String(env.NODE_ENV ?? "").trim().toLowerCase() === "production";
  const rawDomain = String(overrides.domain ?? env.DOMAIN ?? "").trim();
  if (!rawDomain && isProduction) {
    throw new Error("DOMAIN env is required in production.");
  }
  const domain = rawDomain || "dentecrm.ru";
  const jwtSecret = overrides.jwtSecret ?? env.JWT_SECRET;
  const otpHmacSecret = String(overrides.otpHmacSecret ?? env.OTP_HMAC_SECRET ?? "").trim();
  const clinicOrgId = (overrides.clinicOrgId ?? env.CLINIC_ORG_ID ?? "").trim();
  const relayClinicId = (overrides.relayClinicId ?? env.CLINIC_RELAY_CLINIC_ID ?? clinicOrgId).trim();
  const rawCloudRelayUrl = String(
    overrides.cloudRelayUrl ?? env.CLOUD_RELAY_URL ?? (isProduction ? "" : "http://cloud-relay:4050"),
  ).trim();
  const allowInternalHttpRaw = typeof overrides.allowInternalHttp === "boolean"
    ? (overrides.allowInternalHttp ? "1" : "0")
    : String(env.CLOUD_RELAY_ALLOW_INTERNAL_HTTP ?? "").trim().toLowerCase();
  const allowInternalHttp = allowInternalHttpRaw === "1" || allowInternalHttpRaw === "true";
  const allowedRelayHosts = overrides.allowedRelayHosts ?? env.CLOUD_RELAY_ALLOWED_HOSTS ?? "";
  const cloudRelayUrl = rawCloudRelayUrl
    ? normalizeRelayBaseUrl(rawCloudRelayUrl, {
        isProduction,
        allowInternalHttp,
        allowedHosts: allowedRelayHosts,
        env,
      })
    : "";
  if (rawCloudRelayUrl && !cloudRelayUrl) {
    console.error(
      "[BookingServer:FATAL] CLOUD_RELAY_URL was provided but rejected by normalizeRelayBaseUrl (use https://, or in private compose networks set CLOUD_RELAY_ALLOW_INTERNAL_HTTP=1 and CLOUD_RELAY_ALLOWED_HOSTS).",
    );
    throw new Error("Invalid CLOUD_RELAY_URL configuration: rejected by relay URL security policy.");
  }
  const defaultTz = resolveDefaultClinicTimezone(env);
  const rawTimezone = (overrides.clinicInfo?.timezone ?? env.CLINIC_TIMEZONE ?? defaultTz).trim() || defaultTz;
  try {
    Intl.DateTimeFormat("en-CA", { timeZone: rawTimezone }).format(new Date());
  } catch {
    throw new Error(`Invalid CLINIC_TIMEZONE "${rawTimezone}". Expected a valid IANA time zone (e.g. Asia/Vladivostok, Europe/Berlin).`);
  }
  const bookingIntakePath = normalizeRelayApiPath(
    overrides.bookingIntakePath ?? env.CLINIC_BOOKING_INTAKE_PATH ?? "/api/public/booking/create",
  );
  const portalDataPath = normalizeRelayApiPath(overrides.portalDataPath ?? env.CLINIC_PORTAL_DATA_PATH ?? "");
  const labOrdersPath = normalizeRelayApiPath(overrides.labOrdersPath ?? env.CLINIC_LAB_ORDERS_PATH ?? "");

  return {
    port: overrides.port ?? parseInt(env.PORT || "3000", 10),
    domain,
    jwtSecret,
    otpHmacSecret,
    relaySecret: overrides.relaySecret ?? env.RELAY_SECRET ?? "",
    labApiToken: overrides.labApiToken ?? env.LAB_API_TOKEN ?? "",
    redisUrl: overrides.redisUrl ?? env.REDIS_URL,
    cloudRelayUrl,
    clinicOrgId,
    relayClinicId,
    bookingIntakePath,
    portalDataPath,
    labOrdersPath,
    corsAllowedOriginsRaw: overrides.corsAllowedOriginsRaw ?? env.CORS_ALLOWED_ORIGINS ?? "",
    telegramBotToken: overrides.telegramBotToken ?? env.TELEGRAM_BOT_TOKEN ?? "",
    telegramChatId: overrides.telegramChatId ?? env.TELEGRAM_CHAT_ID ?? "",
    trustProxyRaw: overrides.trustProxy ?? env.BOOKING_TRUST_PROXY ?? env.TRUST_PROXY ?? "",
    smsGatewayProvider: (overrides.smsGatewayProvider ?? env.SMS_GATEWAY_PROVIDER ?? "").trim().toLowerCase(),
    smsGatewayApiKey: (overrides.smsGatewayApiKey ?? env.SMS_GATEWAY_API_KEY ?? env.DENTE_SMS_API_ID ?? "").trim(),
    smsGatewayLogin: (overrides.smsGatewayLogin ?? env.SMS_GATEWAY_LOGIN ?? env.DENTE_SMS_LOGIN ?? "").trim(),
    smsGatewayPassword: (overrides.smsGatewayPassword ?? env.SMS_GATEWAY_PASSWORD ?? env.DENTE_SMS_PASSWORD ?? "").trim(),
    smsGatewaySender: (overrides.smsGatewaySender ?? env.SMS_GATEWAY_SENDER ?? env.DENTE_SMS_SENDER ?? "").trim(),
    smsGatewayBaseUrl: (overrides.smsGatewayBaseUrl ?? env.SMS_GATEWAY_BASE_URL ?? env.DENTE_SMS_BASE_URL ?? "").trim(),
    isProduction,
    dataDir: overrides.dataDir ?? path.join(__dirname, "data"),
    flushIntervalMs: overrides.flushIntervalMs ?? 30_000,
    clinicInfo: overrides.clinicInfo ?? {
      name: env.CLINIC_NAME?.trim() || "",
      phone: env.CLINIC_PHONE?.trim() || "",
      address: env.CLINIC_ADDRESS?.trim() || "",
      workHours: env.CLINIC_WORK_HOURS?.trim() || "",
      timezone: rawTimezone,
      website: env.CLINIC_WEBSITE?.trim() || `https://${domain}`,
    },
    doctors: overrides.doctors ?? loadConfiguredDoctors(env.CLINIC_DOCTORS_JSON),
  };
}

export async function createBookingServer(options = {}) {
  const config = resolveBookingServerConfig(options.env ?? process.env, options);
  if (!config.jwtSecret || config.jwtSecret === KNOWN_INSECURE_JWT_SECRET) {
    throw new Error(
      "JWT_SECRET env is required. Set a strong secret (e.g. `openssl rand -hex 32`) and restart.",
    );
  }

  if (
    config.labApiToken &&
    config.relaySecret &&
    timingSafeStringEqual(config.labApiToken, config.relaySecret)
  ) {
    throw new Error("LAB_API_TOKEN must be distinct from RELAY_SECRET.");
  }

  if (
    config.otpHmacSecret &&
    timingSafeStringEqual(config.otpHmacSecret, config.jwtSecret)
  ) {
    throw new Error("OTP_HMAC_SECRET must be distinct from JWT_SECRET.");
  }

  const otpHmacKey = deriveOtpHmacKey({
    otpHmacSecret: config.otpHmacSecret,
    jwtSecret: config.jwtSecret,
  });

  const secretValues = [
    config.jwtSecret,
    config.otpHmacSecret,
    config.relaySecret,
    config.labApiToken,
    config.telegramBotToken,
    config.smsGatewayApiKey,
    config.smsGatewayPassword,
  ];
  const logInfo = (message) => {
    process.stdout.write(`${redactSecrets(String(message ?? ""), secretValues)}\n`);
  };
  const logWarn = (label, err) => {
    const raw = err instanceof Error ? err.message : String(err ?? "");
    console.warn(label, redactSecrets(raw, secretValues));
  };
  const logError = (label, err) => {
    const raw = err instanceof Error ? err.message : String(err ?? "");
    console.error(label, redactSecrets(raw, secretValues));
  };

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const configuredSmsSender = createSmsSenderFromConfig(
    {
      provider: config.smsGatewayProvider,
      apiKey: config.smsGatewayApiKey,
      login: config.smsGatewayLogin,
      password: config.smsGatewayPassword,
      sender: config.smsGatewaySender,
      baseUrl: config.smsGatewayBaseUrl,
    },
    { fetchImpl, isProduction: config.isProduction },
  );
  const smsSender = typeof options.smsSender === "function" ? options.smsSender : configuredSmsSender;
  const hasAnySmsCredential = Boolean(
    config.smsGatewayApiKey || (config.smsGatewayLogin && config.smsGatewayPassword),
  );
  const trustProxySetting = parseTrustProxySetting(config.trustProxyRaw, (msg) => logWarn(msg, ""));
  let redis = options.redisClient ?? null;
  let ownsRedis = false;
  if (!redis && config.redisUrl) {
    try {
      redis = new Redis(config.redisUrl, {
        maxRetriesPerRequest: 3,
        retryStrategy: (times) => Math.min(times * 200, 2000),
        lazyConnect: true,
      });
      ownsRedis = true;
      redis.connect().then(() => {
        logInfo("[BookingServer:Redis] Connected to Redis successfully.");
      }).catch((err) => logWarn("[BookingServer:Redis] Warning: Redis connection failed:", err));
    } catch (err) {
      logWarn("[BookingServer:Redis] Redis init warning:", err);
    }
  }

  const relayClient = createRelayClient({ config, fetchImpl, logWarn });
  const queue = createBookingQueue({ config, getRedis: () => redis, relayClient, logInfo, logError });

  const allowedCorsOrigins = new Set([
    `https://${config.domain}`,
    `https://booking.${config.domain}`,
    `https://my.${config.domain}`,
    `https://lab.${config.domain}`,
  ]);
  for (const item of config.corsAllowedOriginsRaw.split(",")) {
    const trimmed = item.trim();
    if (!trimmed || trimmed === "*") continue;
    try {
      allowedCorsOrigins.add(new URL(trimmed).origin);
    } catch {
      logWarn("[BookingServer:CORS] Ignoring invalid CORS origin:", trimmed);
    }
  }

  const resolveSafePublicFile = (subdir, rawUrlPath) => {
    let decoded;
    try {
      decoded = decodeURIComponent(rawUrlPath);
    } catch {
      return null;
    }
    if (decoded.includes("\0")) return null;
    const baseDir = path.resolve(__dirname, "public", subdir);
    const candidate = path.resolve(baseDir, `.${decoded.startsWith("/") ? decoded : `/${decoded}`}`);
    return candidate === baseDir || candidate.startsWith(baseDir + path.sep) ? candidate : null;
  };

  const rateLimitStore = new Map();
  const consumeRateLimit = (key, limit, windowMs) => {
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
  };

  const extractBearerToken = (req) => {
    const header = req.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
    const token = header.slice(7).trim();
    return token.length > 0 ? token : null;
  };

  const JWT_ISSUER = "dente-booking-server";
  const JWT_AUDIENCE = "dente-portal";
  const revokedTokensMem = new Map();
  const inFlightAlerts = new Set();

  const isTokenRevoked = async (jti) => {
    if (!jti) return false;
    const now = Date.now();
    const memExp = revokedTokensMem.get(jti);
    if (memExp && memExp > now) return true;
    if (memExp) revokedTokensMem.delete(jti);
    if (redis && redis.status === "ready") {
      try {
        const hit = await redis.get(`dente:jwt:revoked:${jti}`);
        if (hit) return true;
      } catch (err) {
        logWarn("[BookingServer:Redis] Revocation check failed:", err);
      }
    }
    return false;
  };

  const revokeToken = async (decoded) => {
    if (!decoded || typeof decoded !== "object" || typeof decoded.jti !== "string" || !decoded.jti) return;
    const expSec = typeof decoded.exp === "number" ? decoded.exp : Math.floor(Date.now() / 1000) + 30 * 86400;
    const ttlSec = Math.max(1, expSec - Math.floor(Date.now() / 1000));
    revokedTokensMem.set(decoded.jti, Date.now() + ttlSec * 1000);
    if (revokedTokensMem.size > 10_000) {
      const now = Date.now();
      for (const [k, expMs] of revokedTokensMem.entries()) {
        if (expMs <= now) revokedTokensMem.delete(k);
      }
    }
    if (redis && redis.status === "ready") {
      try {
        await redis.setex(`dente:jwt:revoked:${decoded.jti}`, ttlSec, "1");
      } catch (err) {
        logWarn("[BookingServer:Redis] Revocation write failed:", err);
      }
    }
  };

  const verifyJwtForRoles = (req, allowedRoles) => {
    const token = extractBearerToken(req);
    if (!token) return null;
    try {
      const decoded = jwt.verify(token, config.jwtSecret, {
        algorithms: ["HS256"],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      });
      if (decoded && typeof decoded === "object" && allowedRoles.includes(decoded.role)) {
        return decoded;
      }
      return null;
    } catch {
      return null;
    }
  };

  const isLabAuthorized = (req) => {
    if (verifyJwtForRoles(req, ["lab", "staff", "admin", "owner"])) return true;
    const token = extractBearerToken(req);
    return Boolean(
      token &&
      config.labApiToken &&
      config.labApiToken.length >= 16 &&
      (!config.relaySecret || !timingSafeStringEqual(config.labApiToken, config.relaySecret)) &&
      timingSafeStringEqual(token, config.labApiToken),
    );
  };

  const app = Fastify({ logger: false, trustProxy: trustProxySetting });

  await app.register(fastifyCors, {
    origin: (origin, cb) => cb(null, !origin || allowedCorsOrigins.has(origin)),
    credentials: true,
    methods: ["GET", "POST", "PATCH", "OPTIONS"],
  });

  app.setErrorHandler((err, _req, reply) => {
    logError("[BookingServer] Unhandled request error:", err);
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
    const reqUrl = req.raw.url || "";
    const contentType = String(reply.getHeader("content-type") || "").toLowerCase();
    if (reqUrl.startsWith("/api/")) {
      reply.header("Cache-Control", "no-store");
      reply.header("Content-Security-Policy", API_CONTENT_SECURITY_POLICY);
    } else if (contentType.includes("text/html")) {
      reply.header("Content-Security-Policy", HTML_CONTENT_SECURITY_POLICY);
    }
    return payload;
  });

  await app.register(fastifyStatic, {
    root: path.join(__dirname, "public"),
    prefix: "/static/",
    decorateReply: false,
  });

  const vhostSubdirs = [
    ["booking.", "booking"],
    ["my.", "patient"],
    ["lab.", "lab"],
  ];

  const STATIC_MIME_TYPES = new Map([
    [".js", "application/javascript; charset=utf-8"],
    [".mjs", "application/javascript; charset=utf-8"],
    [".css", "text/css; charset=utf-8"],
    [".html", "text/html; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".webmanifest", "application/manifest+json; charset=utf-8"],
    [".png", "image/png"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".webp", "image/webp"],
    [".svg", "image/svg+xml"],
    [".ico", "image/x-icon"],
    [".woff2", "font/woff2"],
  ]);

  app.addHook("onRequest", async (req, reply) => {
    const host = (req.headers.host || "").toLowerCase();
    const urlPath = (req.raw.url || "/").split("?")[0];
    if (urlPath.startsWith("/api/") || urlPath === "/health" || urlPath.startsWith("/static/")) return;

    for (const [prefix, subdir] of vhostSubdirs) {
      if (!host.startsWith(prefix)) continue;
      if (urlPath === "/" || urlPath === "/index.html") {
        reply.header("Content-Type", "text/html; charset=utf-8");
        return reply.send(fs.createReadStream(path.join(__dirname, "public", subdir, "index.html")));
      }
      const assetPath = resolveSafePublicFile(subdir, urlPath);
      if (!assetPath) {
        return reply.status(400).send({ error: "InvalidPath", message: "Некорректный путь запроса" });
      }
      try {
        const assetStat = await fs.promises.stat(assetPath);
        if (assetStat.isFile()) {
          const ext = path.extname(assetPath).toLowerCase();
          reply.header("Content-Type", STATIC_MIME_TYPES.get(ext) ?? "application/octet-stream");
          reply.header("X-Content-Type-Options", "nosniff");
          return reply.send(fs.createReadStream(assetPath));
        }
      } catch (statErr) {
        if (statErr?.code !== "ENOENT" && statErr?.code !== "ENOTDIR") {
          logWarn("[BookingServer:Static] Unexpected stat error:", statErr);
        }
      }
    }

    if (urlPath === "/" || urlPath === "/index.html") {
      reply.header("Content-Type", "text/html; charset=utf-8");
      return reply.send(renderLandingHtml(config.clinicInfo.name, config.domain));
    }
  });

  app.get("/health", async () => ({
    status: "ok",
    service: "dente-booking-server",
    uptime: Math.floor(process.uptime()),
    redisConnected: redis ? redis.status === "ready" : false,
    queuedBookingsCount: await queue.getQueuedCount(),
    deadLetterBookingsCount: queue.readDeadLetterQueue().length,
    timestamp: new Date().toISOString(),
  }));

  app.get("/api/booking/clinic", async () => config.clinicInfo);
  app.get("/api/booking/doctors", async () => config.doctors);

  app.get("/api/booking/slots", async (req, reply) => {
    if (!consumeRateLimit(`slots:${req.ip}`, 60, 60_000).allowed) {
      return reply.status(429).send({ error: "TooManyRequests", message: "Слишком много запросов расписания. Повторите через минуту." });
    }
    const rawQuery = req.query && typeof req.query === "object" ? req.query : {};
    const date = typeof rawQuery.date === "string" ? rawQuery.date.trim() : "";
    const doctorId = typeof rawQuery.doctorId === "string" ? rawQuery.doctorId.trim() : "";
    if (!isValidWallDate(date)) {
      return reply.status(400).send({ error: "InvalidDate", message: "Укажите корректную дату приёма в формате ГГГГ-ММ-ДД." });
    }
    if (!relayClient.canUseRelay() || !UUID_REGEX.test(config.clinicOrgId)) {
      return sendRelayUnavailable(
        reply,
        "Расписание клиники временно недоступно — выберите день и оставьте заявку или позвоните в клинику.",
      );
    }
    const qs = new URLSearchParams({
      organizationId: config.clinicOrgId,
      date,
      ...(doctorId ? { doctorId } : {}),
    });
    return relayClient.proxyJsonViaRelay({
      pathSuffix: `/api/public/booking/available-slots?${qs.toString()}`,
      method: "GET",
      unavailableMessage: "Расписание клиники временно недоступно — выберите день и оставьте заявку или позвоните в клинику.",
      reply,
    });
  });

  app.post("/api/booking/book", async (req, reply) => {
    if (!consumeRateLimit(`book:${req.ip}`, 20, 60_000).allowed) {
      return reply.status(429).send({ error: "TooManyRequests", message: "Слишком много попыток записи. Повторите через минуту." });
    }
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const patientNameRaw = typeof body.patientName === "string" ? body.patientName.trim() : "";
    const phoneDigits = normalizePhoneDigits(body.phone);
    const date = typeof body.date === "string" ? body.date.trim() : "";
    const time = typeof body.time === "string" ? body.time.trim() : "";
    const comment = typeof body.comment === "string" ? body.comment.trim() : "";

    if (patientNameRaw.length < 2) {
      return reply.status(400).send({ error: "InvalidName", message: "Укажите имя и фамилию пациента." });
    }
    if (!phoneDigits) {
      return reply.status(400).send({ error: "InvalidPhone", message: "Укажите корректный номер телефона в международном формате (от 8 до 15 цифр)." });
    }
    if (!isValidWallDate(date) || !isValidWallTime(time)) {
      return reply.status(400).send({ error: "InvalidSlot", message: "Выберите корректные дату и время приёма." });
    }

    const requestedDoctorId = typeof body.doctorId === "string" && body.doctorId.trim() ? body.doctorId.trim() : null;
    if (!requestedDoctorId && config.doctors.length > 1) {
      return reply.status(400).send({ error: "DoctorRequired", message: "Выберите врача для записи на приём." });
    }
    const doctor = requestedDoctorId
      ? config.doctors.find((d) => d.id === requestedDoctorId) ?? null
      : config.doctors.length === 1
        ? config.doctors[0] ?? null
        : null;
    if (requestedDoctorId && config.doctors.length > 0 && !doctor) {
      return reply.status(400).send({ error: "InvalidDoctor", message: "Выбранный врач не найден в списке клиники." });
    }
    const resolvedDoctorId = doctor ? doctor.id : requestedDoctorId;
    if (!resolvedDoctorId || !UUID_REGEX.test(resolvedDoctorId)) {
      return reply.status(503).send({
        error: "DoctorNotConfigured",
        message: "Онлайн-запись временно недоступна — расписание врачей ещё не настроено. Позвоните в клинику для записи.",
      });
    }

    const bookingRecord = {
      id: `DNT-${date.replace(/-/g, "")}-${crypto.randomInt(100000, 1000000)}`,
      idempotencyKey: generateUuidV7(),
      patientName: patientNameRaw.slice(0, 120),
      phone: phoneDigits,
      doctorId: resolvedDoctorId,
      doctorName: doctor ? doctor.name : "",
      specialty: doctor ? doctor.specialty : "",
      date,
      time,
      comment: comment.slice(0, 500),
      createdAt: new Date().toISOString(),
      status: "pending_confirmation",
      attempts: 0,
    };

    let forwardedDirectly = false;
    try {
      const forwardResult = await relayClient.forwardBookingToClinic(bookingRecord);
      if (forwardResult.outcome === "synced") {
        forwardedDirectly = true;
        bookingRecord.status = "confirmed_by_clinic";
      } else if (
        forwardResult.outcome === "dead_letter" &&
        (forwardResult.statusCode === 400 || forwardResult.statusCode === 409 || forwardResult.statusCode === 422)
      ) {
        return reply.status(forwardResult.statusCode).send({
          error: "BookingRejected",
          message: "Клиника не смогла принять эту заявку. Проверьте время приёма или позвоните в клинику.",
        });
      } else if (
        forwardResult.outcome === "dead_letter" &&
        (forwardResult.statusCode === 401 || forwardResult.statusCode === 403)
      ) {
        logError(
          `[BookingServer] Clinic relay authorization failed for booking ${bookingRecord.id} (statusCode=${forwardResult.statusCode}). Check RELAY_SECRET and clinic auth configuration.`,
          `statusCode=${forwardResult.statusCode}`,
        );
        return reply.status(502).send({
          error: "ClinicRelayAuthError",
          message: "Онлайн-запись временно недоступна — не удалось передать заявку в клинику. Данные не сохранились; позвоните администратору, чтобы выбрать время.",
        });
      } else if (forwardResult.outcome === "dead_letter") {
        logError(
          `[BookingServer] Clinic relay rejected booking ${bookingRecord.id} with HTTP ${forwardResult.statusCode}; enqueueing safely.`,
          "check relay auth/path config",
        );
      }
    } catch (err) {
      logWarn("[BookingServer] Clinic relay offline or busy; enqueueing to night queue:", err);
    }

    if (!forwardedDirectly) {
      await queue.enqueueBooking(bookingRecord);
    }

    if (config.telegramBotToken && config.telegramChatId) {
      const text = formatTelegramBookingText(bookingRecord, forwardedDirectly);
      const alertController = new AbortController();
      const alertEntry = { controller: alertController };
      inFlightAlerts.add(alertEntry);
      fetchImpl(`https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: config.telegramChatId, text }),
        signal: AbortSignal.any([alertController.signal, AbortSignal.timeout(5000)]),
      })
        .then((tgRes) => {
          if (!tgRes.ok) logWarn("[TelegramAlert] Failed to send booking notification:", `HTTP ${tgRes.status}`);
        })
        .catch((tgErr) => {
          if (tgErr?.name !== "AbortError" && tgErr?.name !== "TimeoutError") {
            logWarn("[TelegramAlert] Failed to send:", tgErr);
          }
        })
        .finally(() => {
          inFlightAlerts.delete(alertEntry);
        });
    }

    return {
      success: true,
      bookingId: bookingRecord.id,
      status: forwardedDirectly ? "confirmed" : "queued",
      message: forwardedDirectly
        ? (doctor
            ? `Вы записаны на приём к ${doctor.name} на ${date} в ${time}.`
            : `Вы записаны на приём на ${date} в ${time}.`)
        : `Заявка №${bookingRecord.id} принята. Клиника подтвердит запись в начале рабочего дня.`,
    };
  });

  app.post("/api/portal/auth/request-otp", async (req, reply) => {
    if (!consumeRateLimit(`otp-req:${req.ip}`, 10, 60_000).allowed) {
      return reply.status(429).send({ error: "TooManyRequests", message: "Слишком много запросов кода. Повторите через минуту." });
    }
    const { phone } = req.body && typeof req.body === "object" ? req.body : {};
    const clean = normalizePhoneDigits(typeof phone === "string" ? phone : "");
    if (!clean) {
      return reply.status(400).send({ error: "InvalidPhone", message: "Укажите корректный номер телефона в международном формате (от 8 до 15 цифр)." });
    }
    if (!smsSender) {
      // Never guess an SMS provider from a bare API key without explicit SMS_GATEWAY_PROVIDER.
      if (hasAnySmsCredential && !config.smsGatewayProvider) {
        return reply.status(501).send({
          error: "SmsGatewayNotImplemented",
          message: "Укажите провайдера SMS (SMS_GATEWAY_PROVIDER=smsru|smsc). Позвоните в клинику, чтобы получить доступ к кабинету пациента.",
        });
      }
      return reply.status(503).send({
        error: "SmsGatewayUnavailable",
        message: "Сервис отправки SMS временно недоступен. Позвоните в клинику, чтобы получить доступ к кабинету пациента.",
      });
    }
    if (!redis || redis.status !== "ready") {
      reply.header("Retry-After", "30");
      return reply.status(503).send({
        error: "SmsGatewayUnavailable",
        message: "Сервис отправки SMS временно недоступен. Позвоните в клинику, чтобы получить доступ к кабинету пациента.",
      });
    }
    const otpCode = generateSecureOtp();
    await redis.setex(`dente:otp:${clean}`, 300, hashOtpForRedis(clean, otpCode, { key: otpHmacKey }));
    try {
      await smsSender({ phone: `+${clean}`, code: otpCode, idempotencyKey: generateUuidV7() });
    } catch (smsErr) {
      await redis.del(`dente:otp:${clean}`);
      logWarn("[BookingServer:SMS] Failed to send OTP:", smsErr);
      return reply.status(502).send({
        error: "SmsGatewayError",
        message: "Не удалось отправить SMS-код. Повторите попытку позже или позвоните в клинику.",
      });
    }
    return { success: true, message: "Код подтверждения отправлен по SMS", expiresInSeconds: 300 };
  });

  app.post("/api/portal/auth/verify-otp", async (req, reply) => {
    if (!consumeRateLimit(`otp-verify-ip:${req.ip}`, 20, 60_000).allowed) {
      return reply.status(429).send({ error: "TooManyAttempts", message: "Слишком много попыток входа. Повторите через минуту." });
    }
    const { phone, code } = req.body && typeof req.body === "object" ? req.body : {};
    const clean = normalizePhoneDigits(typeof phone === "string" ? phone : "");
    if (!clean) {
      return reply.status(400).send({ error: "InvalidPhone", message: "Укажите корректный номер телефона в международном формате (от 8 до 15 цифр)." });
    }
    const verifyFailKey = `otp-verify-fail:${clean}`;
    const verifyFailRedisKey = `dente:otp:fail:${clean}`;
    const otpRedisKey = `dente:otp:${clean}`;
    let valid = false;
    let attemptCount = 0;

    if (!redis || redis.status !== "ready") {
      reply.header("Retry-After", "30");
      return reply.status(503).send({
        error: "OtpStorageUnavailable",
        message: "Сервис проверки SMS-кодов временно недоступен. Повторите попытку позже или позвоните в клинику.",
      });
    }

    // A40-18: reserve attempt atomically in Redis Lua (INCR + EXPIRE) BEFORE comparing OTP to prevent TOCTOU brute-force.
    const reserveRes = await redis.eval(
      OTP_RESERVE_ATTEMPT_LUA,
      2,
      verifyFailRedisKey,
      otpRedisKey,
      String(OTP_ATTEMPT_WINDOW_SECONDS),
      String(OTP_MAX_VERIFY_ATTEMPTS),
    );
    attemptCount = Array.isArray(reserveRes) ? Number(reserveRes[0]) : Number.POSITIVE_INFINITY;
    const lockedOut = Array.isArray(reserveRes) ? Number(reserveRes[1]) === 1 : true;
    if (lockedOut || !Number.isFinite(attemptCount)) {
      return reply.status(429).send({
        error: "TooManyAttempts",
        message: "Превышено число неверных попыток. Запросите новый код из SMS.",
      });
    }
    const savedHash = await redis.get(otpRedisKey);
    const submittedHash = hashOtpForRedis(clean, String(code ?? "").trim(), { key: otpHmacKey });
    if (savedHash && timingSafeStringEqual(savedHash, submittedHash)) {
      valid = true;
      await redis.del(otpRedisKey);
      await redis.del(verifyFailRedisKey);
      rateLimitStore.delete(verifyFailKey);
    } else if (attemptCount >= OTP_MAX_VERIFY_ATTEMPTS) {
      await redis.del(otpRedisKey);
    }
    if (!valid) {
      return reply.status(400).send({ error: "InvalidCode", message: "Неверный или просроченный код из SMS" });
    }

    const token = jwt.sign(
      { phone: clean, role: "patient", jti: crypto.randomUUID() },
      config.jwtSecret,
      {
        algorithm: "HS256",
        expiresIn: "30d",
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
    );
    return { success: true, token, patient: { phone: `+${clean}`, name: "" } };
  });

  app.post("/api/portal/auth/logout", async (req, reply) => {
    const decoded = verifyJwtForRoles(req, ["patient"]);
    if (decoded) {
      await revokeToken(decoded);
    }
    return reply.send({ success: true });
  });

  app.get("/api/portal/data", async (req, reply) => {
    const decoded = verifyJwtForRoles(req, ["patient"]);
    if (!decoded || (await isTokenRevoked(decoded.jti))) {
      return reply.status(401).send({ error: "Unauthorized", message: "Требуется авторизация пациента по SMS-коду." });
    }
    return relayClient.proxyJsonViaRelay({
      pathSuffix: config.portalDataPath,
      method: "GET",
      authHeader: req.headers.authorization,
      unavailableMessage: "Нет связи с базой клиники — данные карты временно недоступны. Повторите попытку через минуту или позвоните в клинику.",
      reply,
    });
  });

  app.get("/api/lab/orders", async (req, reply) => {
    if (!isLabAuthorized(req)) {
      return reply.status(401).send({ error: "Unauthorized", message: "Требуется авторизация зуботехнической лаборатории." });
    }
    return relayClient.proxyJsonViaRelay({
      pathSuffix: config.labOrdersPath,
      method: "GET",
      authHeader: req.headers.authorization,
      unavailableMessage: "Нет связи с базой клиники — наряды лаборатории временно недоступны. Повторите попытку через минуту.",
      reply,
    });
  });

  app.patch("/api/lab/orders/:id", async (req, reply) => {
    if (!isLabAuthorized(req)) {
      return reply.status(401).send({ error: "Unauthorized", message: "Требуется авторизация зуботехнической лаборатории." });
    }
    const rawId = req.params && typeof req.params === "object" ? req.params.id : "";
    const id = typeof rawId === "string" ? rawId.trim() : "";
    if (!SAFE_PATH_SEGMENT_REGEX.test(id)) {
      return reply.status(400).send({ error: "InvalidOrderId", message: "Некорректный номер наряда лаборатории." });
    }
    const rawStatus = req.body && typeof req.body === "object" ? req.body.status : "";
    const nextStatus = typeof rawStatus === "string" ? rawStatus.trim() : "";
    if (!nextStatus || !ALLOWED_LAB_ORDER_STATUSES.has(nextStatus)) {
      return reply.status(400).send({
        error: "InvalidStatus",
        message: nextStatus ? "Недопустимый статус наряда лаборатории." : "Укажите новый статус наряда лаборатории.",
      });
    }
    return relayClient.proxyJsonViaRelay({
      pathSuffix: config.labOrdersPath ? `${config.labOrdersPath}/${encodeURIComponent(id)}` : "",
      method: "PATCH",
      authHeader: req.headers.authorization,
      body: { status: nextStatus },
      unavailableMessage: "Нет связи с базой клиники — статус наряда не сохранён. Повторите попытку через минуту.",
      reply,
    });
  });

  const queueFlusherTimer = config.flushIntervalMs > 0
    ? setInterval(() => void queue.flushPendingQueue(), config.flushIntervalMs)
    : null;
  queueFlusherTimer?.unref?.();

  async function close() {
    if (queueFlusherTimer) clearInterval(queueFlusherTimer);
    for (const entry of inFlightAlerts) {
      entry.controller.abort();
    }
    inFlightAlerts.clear();
    try {
      await app.close();
    } catch (err) {
      logError("[BookingServer] Error closing Fastify:", err);
    }
    if (ownsRedis && redis) {
      try {
        await redis.quit();
      } catch (redisErr) {
        logWarn("[BookingServer] Redis quit failed, forcing disconnect:", redisErr);
        redis.disconnect();
      }
    }
  }

  return {
    app,
    config,
    flushPendingQueue: queue.flushPendingQueue,
    readLocalQueue: queue.readLocalQueue,
    readDeadLetterQueue: queue.readDeadLetterQueue,
    close,
  };
}

const isDirectMainExecution = Boolean(
  process.argv[1] && path.resolve(process.argv[1]) === __filename,
);

if (isDirectMainExecution) {
  let instance;
  try {
    instance = await createBookingServer();
  } catch (err) {
    console.error("[BookingServer] FATAL:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  let shuttingDown = false;
  const gracefulShutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write(`[BookingServer] Received ${signal}, shutting down cleanly...\n`);
    await instance.close();
    process.exit(0);
  };
  process.once("SIGTERM", () => void gracefulShutdown("SIGTERM"));
  process.once("SIGINT", () => void gracefulShutdown("SIGINT"));

  instance.app.listen({ port: instance.config.port, host: "0.0.0.0" }, (err, address) => {
    if (err) {
      console.error("[BookingServer] Fatal startup error:", err);
      process.exit(1);
    }
    process.stdout.write(`[DENTE Booking & PWA Server] Listening on ${address}\n`);
    process.stdout.write(`[DENTE Booking & PWA Server] Base domain configured: ${instance.config.domain}\n`);
  });
}
