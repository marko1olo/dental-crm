import crypto from "node:crypto";

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SAFE_PATH_SEGMENT_REGEX = /^[A-Za-z0-9._-]{1,128}$/;
export const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
export const TIME_REGEX = /^(\d{2}):(\d{2})$/;

const DEFAULT_BOOKING_DURATION_MINUTES = 30;
export const DEFAULT_CLINIC_TIMEZONE = (process.env.DEFAULT_CLINIC_TIMEZONE ?? "").trim() || "Europe/Moscow";

export function resolveDefaultClinicTimezone(env = process.env) {
  const configured = typeof env?.DEFAULT_CLINIC_TIMEZONE === "string"
    ? env.DEFAULT_CLINIC_TIMEZONE.trim()
    : "";
  return configured || DEFAULT_CLINIC_TIMEZONE;
}

const PROXY_TOKEN_CIDR_RE = /^(?:loopback|linklocal|uniquelocal|(?:\d{1,3}\.){3}\d{1,3}(?:\/(?:[0-9]|[12]\d|3[0-2]))?|[0-9a-fA-F:]+(?:\/(?:[0-9]|[1-9]\d|1[01]\d|12[0-8]))?)$/;

export function parseTrustProxySetting(rawValue, logWarn) {
  if (rawValue === undefined || rawValue === null) return false;
  if (typeof rawValue === "number") {
    return Number.isInteger(rawValue) && rawValue > 0 ? rawValue : false;
  }
  if (typeof rawValue === "boolean") {
    if (rawValue && typeof logWarn === "function") {
      logWarn("[BookingServer:Proxy] Boolean trustProxy=true is ignored (fail-closed); specify hop count or CIDR allowlist.");
    }
    return false;
  }
  const trimmed = String(rawValue).trim();
  if (!trimmed || trimmed === "0" || trimmed.toLowerCase() === "false") return false;
  if (trimmed.toLowerCase() === "true") {
    if (typeof logWarn === "function") {
      logWarn("[BookingServer:Proxy] BOOKING_TRUST_PROXY=true is unsafe (fail-closed); specify hop count (e.g. 1) or CIDR allowlist.");
    }
    return false;
  }
  if (/^[1-9]\d*$/.test(trimmed)) {
    const hops = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(hops) && hops > 0 && hops <= 10 ? hops : false;
  }
  const entries = trimmed.split(",").map((item) => item.trim()).filter(Boolean);
  if (entries.length === 0) return false;
  const valid = entries.filter((entry) => PROXY_TOKEN_CIDR_RE.test(entry));
  if (valid.length !== entries.length) {
    if (typeof logWarn === "function") {
      logWarn("[BookingServer:Proxy] BOOKING_TRUST_PROXY contains invalid CIDR/IP entry; failing closed.");
    }
    return false;
  }
  return valid;
}

// Standalone service has no workspace dependency on @dental/shared.
export function escapeHtml(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeSingleLine(raw, maxLen = 200) {
  return String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function timingSafeStringEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateSecureOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

const OTP_HKDF_INFO = "dente-booking-otp-hmac-v1";
const OTP_HKDF_SALT = Buffer.from("dente-booking-server:otp:salt:v1", "utf8");

export function deriveOtpHmacKey(options = {}) {
  const env = options?.env ?? process.env;
  const explicitOtpSecret = typeof options?.otpHmacSecret === "string"
    ? options.otpHmacSecret.trim()
    : typeof env?.OTP_HMAC_SECRET === "string"
      ? env.OTP_HMAC_SECRET.trim()
      : "";
  if (explicitOtpSecret) {
    if (explicitOtpSecret.length < 16) {
      throw new Error("OTP_HMAC_SECRET must be at least 16 characters long.");
    }
    return Buffer.from(
      crypto.hkdfSync(
        "sha256",
        Buffer.from(explicitOtpSecret, "utf8"),
        OTP_HKDF_SALT,
        Buffer.from(OTP_HKDF_INFO, "utf8"),
        32,
      ),
    );
  }
  const jwtSecret = typeof options?.jwtSecret === "string"
    ? options.jwtSecret.trim()
    : typeof env?.JWT_SECRET === "string"
      ? env.JWT_SECRET.trim()
      : "";
  if (!jwtSecret) {
    throw new Error("OTP_HMAC_SECRET or JWT_SECRET is required to derive OTP HMAC key.");
  }
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      Buffer.from(jwtSecret, "utf8"),
      OTP_HKDF_SALT,
      Buffer.from(OTP_HKDF_INFO, "utf8"),
      32,
    ),
  );
}

export function hashOtpForRedis(cleanPhone, otpCode, options = {}) {
  const key = Buffer.isBuffer(options?.key)
    ? options.key
    : options?.key instanceof Uint8Array
      ? Buffer.from(options.key)
      : deriveOtpHmacKey(typeof options === "string" ? { otpHmacSecret: options } : options);
  return crypto
    .createHmac("sha256", key)
    .update(`${String(cleanPhone ?? "")}:${String(otpCode ?? "").trim()}`)
    .digest("hex");
}

export function generateUuidV7() {
  const bytes = crypto.randomBytes(16);
  const now = BigInt(Date.now());
  bytes[0] = Number((now >> 40n) & 0xffn);
  bytes[1] = Number((now >> 32n) & 0xffn);
  bytes[2] = Number((now >> 24n) & 0xffn);
  bytes[3] = Number((now >> 16n) & 0xffn);
  bytes[4] = Number((now >> 8n) & 0xffn);
  bytes[5] = Number(now & 0xffn);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function normalizePhoneDigits(rawPhone) {
  if (typeof rawPhone !== "string") return "";
  const trimmed = rawPhone.trim();
  const hasExplicitPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (hasExplicitPlus) {
    // Explicit international E.164 input (+<country><national>): preserve country code as-is (8..15 digits).
    return digits.length >= 8 && digits.length <= 15 ? digits : "";
  }
  if (digits.length < 10 || digits.length > 15) return "";
  if (digits.length === 11 && digits.startsWith("8")) {
    return `7${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `7${digits}`;
  }
  return digits;
}

export function normalizeRelayApiPath(rawPath) {
  if (typeof rawPath !== "string") return "";
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "";
  if (trimmed.includes("..") || trimmed.includes("\\") || trimmed.includes("?") || trimmed.includes("#")) return "";
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return "";
  return trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
}

function parseIpv4Octets(rawHost) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(rawHost);
  if (!match) return null;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  return octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? octets : null;
}

function extractIpv4FromHost(hostname) {
  const direct = parseIpv4Octets(hostname);
  if (direct) return direct;
  if (!hostname.startsWith("::ffff:")) return null;
  const tail = hostname.slice(7);
  const dotted = parseIpv4Octets(tail);
  if (dotted) return dotted;
  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (!hexMatch) return null;
  const high = Number.parseInt(hexMatch[1], 16);
  const low = Number.parseInt(hexMatch[2], 16);
  return [(high >> 8) & 255, high & 255, (low >> 8) & 255, low & 255];
}

function isLoopbackHostname(hostname) {
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "::1") {
    return true;
  }
  const octets = extractIpv4FromHost(hostname);
  return Boolean(octets && octets[0] === 127);
}

function isForbiddenSsrfHostname(hostname) {
  if (!hostname) return true;
  if (
    hostname === "metadata.google.internal" ||
    hostname === "metadata.goog" ||
    hostname === "metadata" ||
    hostname === "::"
  ) {
    return true;
  }
  const ipv4 = extractIpv4FromHost(hostname);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 127) return false;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (hostname.includes(":")) {
    if (hostname === "::1") return false;
    if (hostname.startsWith("fe8") || hostname.startsWith("fe9") || hostname.startsWith("fea") || hostname.startsWith("feb")) {
      return true;
    }
    if (hostname.startsWith("fc") || hostname.startsWith("fd")) {
      return true;
    }
  }
  return false;
}

export function normalizeRelayBaseUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (trimmed.includes("..") || trimmed.includes("\\") || trimmed.includes("?") || trimmed.includes("#")) return "";
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  const isProduction = typeof options.isProduction === "boolean"
    ? options.isProduction
    : process.env.NODE_ENV?.trim().toLowerCase() === "production";
  const envSource = options.env ?? process.env;
  const allowInternalHttpRaw = typeof options.allowInternalHttp === "boolean"
    ? (options.allowInternalHttp ? "1" : "0")
    : String(envSource.CLOUD_RELAY_ALLOW_INTERNAL_HTTP ?? "").trim().toLowerCase();
  const allowInternalHttp = allowInternalHttpRaw === "1" || allowInternalHttpRaw === "true";
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return "";
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const allowedHostsRaw = options.allowedHosts ?? envSource.CLOUD_RELAY_ALLOWED_HOSTS ?? "";
  const explicitAllowedSet = typeof allowedHostsRaw === "string" && allowedHostsRaw.trim()
    ? new Set(allowedHostsRaw.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean))
    : null;
  if (isProduction && parsed.protocol !== "https:") {
    if (!allowInternalHttp) return "";
    const httpAllowedSet = explicitAllowedSet && explicitAllowedSet.size > 0
      ? explicitAllowedSet
      : new Set(["localhost", "127.0.0.1", "::1", "cloud-relay"]);
    if (!httpAllowedSet.has(hostname)) return "";
  }
  if (explicitAllowedSet && explicitAllowedSet.size > 0 && !explicitAllowedSet.has(hostname)) {
    return "";
  }
  if (!isLoopbackHostname(hostname) && isForbiddenSsrfHostname(hostname)) {
    return "";
  }
  if (hostname === "0.0.0.0" || hostname === "::") return "";
  const pathname = parsed.pathname && parsed.pathname !== "/"
    ? normalizeRelayApiPath(parsed.pathname)
    : "";
  if (parsed.pathname && parsed.pathname !== "/" && !pathname) return "";
  return `${parsed.origin}${pathname}`;
}

export function isValidWallDate(dateStr) {
  const dateMatch = DATE_REGEX.exec(String(dateStr ?? ""));
  if (!dateMatch) return false;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const baseCheck = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  return (
    baseCheck.getUTCFullYear() === year &&
    baseCheck.getUTCMonth() + 1 === month &&
    baseCheck.getUTCDate() === day
  );
}

export function isValidWallTime(timeStr) {
  const timeMatch = TIME_REGEX.exec(String(timeStr ?? ""));
  if (!timeMatch) return false;
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  return hour <= 23 && minute <= 59;
}

export function formatLocalIsoWithOffset(dateStr, timeStr, timeZone, addMinutes = 0) {
  if (!isValidWallDate(dateStr) || !isValidWallTime(timeStr)) return null;
  const dateMatch = DATE_REGEX.exec(String(dateStr));
  const timeMatch = TIME_REGEX.exec(String(timeStr));
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  let formatter;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return null;
  }

  const shifted = new Date(Date.UTC(year, month - 1, day, hour, minute + addMinutes, 0));
  const utcMs = shifted.getTime();
  const toWallMs = (ms) => {
    const parts = formatter.formatToParts(new Date(ms));
    const get = (type) => Number(parts.find((p) => p.type === type)?.value ?? "0");
    const h = get("hour") === 24 ? 0 : get("hour");
    return Date.UTC(get("year"), get("month") - 1, get("day"), h, get("minute"), get("second"));
  };
  const offsetMin = Math.round((toWallMs(utcMs) - utcMs) / 60_000);
  const realUtcMs = utcMs - offsetMin * 60_000;
  const finalOffsetMin = Math.round((toWallMs(realUtcMs) - realUtcMs) / 60_000);
  const sign = finalOffsetMin >= 0 ? "+" : "-";
  const absOff = Math.abs(finalOffsetMin);
  const offH = String(Math.floor(absOff / 60)).padStart(2, "0");
  const offM = String(absOff % 60).padStart(2, "0");

  const wallYear = shifted.getUTCFullYear();
  const wallMonth = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const wallDay = String(shifted.getUTCDate()).padStart(2, "0");
  const wallHour = String(shifted.getUTCHours()).padStart(2, "0");
  const wallMinute = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${wallYear}-${wallMonth}-${wallDay}T${wallHour}:${wallMinute}:00${sign}${offH}:${offM}`;
}

export function buildPublicBookingPayload(bookingRecord, config = {}) {
  const organizationId = typeof config.clinicOrgId === "string" ? config.clinicOrgId.trim() : "";
  if (!UUID_REGEX.test(organizationId)) {
    return { ok: false, reason: "clinic_org_id_missing" };
  }
  const doctorId = typeof bookingRecord?.doctorId === "string" ? bookingRecord.doctorId.trim() : "";
  if (!UUID_REGEX.test(doctorId)) {
    return { ok: false, reason: "doctor_id_not_uuid" };
  }
  const timeZone = typeof config.timezone === "string" && config.timezone.trim()
    ? config.timezone.trim()
    : DEFAULT_CLINIC_TIMEZONE;
  const durationMinutes = Number.isInteger(config.slotDurationMinutes) && config.slotDurationMinutes > 0
    ? config.slotDurationMinutes
    : DEFAULT_BOOKING_DURATION_MINUTES;

  const startsAt = formatLocalIsoWithOffset(bookingRecord.date, bookingRecord.time, timeZone, 0);
  const endsAt = formatLocalIsoWithOffset(bookingRecord.date, bookingRecord.time, timeZone, durationMinutes);
  if (!startsAt || !endsAt) {
    return { ok: false, reason: "invalid_slot_datetime" };
  }

  const digits = normalizePhoneDigits(String(bookingRecord.phone ?? ""));
  if (!digits) {
    return { ok: false, reason: "invalid_phone" };
  }

  const idempotencyKey = typeof bookingRecord.idempotencyKey === "string" && UUID_REGEX.test(bookingRecord.idempotencyKey)
    ? bookingRecord.idempotencyKey
    : typeof bookingRecord.id === "string" && bookingRecord.id.trim()
      ? bookingRecord.id.trim()
      : undefined;

  const payload = {
    organizationId,
    doctorId,
    startsAt,
    endsAt,
    patientName: String(bookingRecord.patientName ?? "").trim().slice(0, 120),
    patientPhone: `+${digits}`,
    source: "booking_server",
    ...(bookingRecord.comment ? { comment: String(bookingRecord.comment).trim().slice(0, 500) } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
  };

  return { ok: true, payload, idempotencyKey };
}

export function classifyQueueResponse(statusCode) {
  if (statusCode >= 200 && statusCode < 300) return "synced";
  if (statusCode === 408 || statusCode === 429 || statusCode >= 500) return "retry";
  if (statusCode >= 400 && statusCode < 500) return "dead_letter";
  return "retry";
}

// Plain text without parse_mode and ZERO patient PHI (152-FZ: no name, phone, or comment to api.telegram.org).
export function formatTelegramBookingText(bookingRecord, forwardedDirectly) {
  const dateLabel = sanitizeSingleLine(bookingRecord?.date, 32) || "—";
  const timeLabel = sanitizeSingleLine(bookingRecord?.time, 16) || "—";
  const bookingId = sanitizeSingleLine(bookingRecord?.id, 64) || "—";
  const statusLabel = forwardedDirectly
    ? "Доставлено в клинику"
    : "В очереди — клиника сейчас недоступна";

  return [
    "Новая онлайн-запись",
    `Номер заявки: ${bookingId}`,
    `Дата и время: ${dateLabel} в ${timeLabel}`,
    `Статус: ${statusLabel}`,
    "Откройте заявку в CRM, чтобы посмотреть контакты пациента.",
  ].join("\n");
}

export function loadConfiguredDoctors(rawEnv) {
  const raw = typeof rawEnv === "string" ? rawEnv.trim() : "";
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

export function redactSecrets(raw, secrets = []) {
  let out = String(raw ?? "");
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 6) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

function normalizePublicServiceUrl(rawUrl, fallbackSubdomain, safeDomainHost) {
  const candidate = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
      if (
        (parsed.protocol === "https:" || (parsed.protocol === "http:" && isLoopbackHostname(host))) &&
        !parsed.username &&
        !parsed.password
      ) {
        return parsed.toString().replace(/\/+$/, "");
      }
    } catch {
      return "";
    }
    return "";
  }
  if (!safeDomainHost) return "";
  return `https://${fallbackSubdomain}.${safeDomainHost}`;
}

export function renderLandingHtml(clinicName, domain, options = {}) {
  const env = options.env ?? process.env;
  const trimmedClinicName = typeof clinicName === "string" ? clinicName.trim() : "";
  const safeClinicName = escapeHtml(trimmedClinicName || "Онлайн-запись клиники");
  const brandLetterRaw = trimmedClinicName
    ? Array.from(trimmedClinicName).find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? ""
    : "";
  const brandMarkHtml = brandLetterRaw
    ? escapeHtml(brandLetterRaw.toLocaleUpperCase())
    : `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`;
  const leadText = trimmedClinicName ? "Онлайн-сервисы клиники" : "Выберите нужный сервис";
  const rawDomain = typeof domain === "string" ? domain.trim().toLowerCase() : "";
  const safeDomainHost = /^[a-z0-9.-]+$/.test(rawDomain) && rawDomain.includes(".") && !rawDomain.includes("..")
    ? rawDomain
    : "";

  const bookingHref = normalizePublicServiceUrl(
    options.bookingUrl ?? env.BOOKING_PUBLIC_URL,
    "booking",
    safeDomainHost,
  );
  const patientHref = normalizePublicServiceUrl(
    options.patientUrl ?? env.PATIENT_PORTAL_PUBLIC_URL,
    "my",
    safeDomainHost,
  );
  const labHref = normalizePublicServiceUrl(
    options.labUrl ?? env.LAB_PORTAL_PUBLIC_URL,
    "lab",
    safeDomainHost,
  );

  const calendarIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="m9 16 2 2 4-4"/></svg>`;
  const portalIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/></svg>`;
  const labIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18h8"/><path d="M3 22h18"/><path d="M14 22a7 7 0 1 0 0-14h-1"/><path d="M9 14h2"/><path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2Z"/></svg>`;

  const cards = [
    bookingHref
      ? {
          href: bookingHref,
          icon: calendarIcon,
          title: "Онлайн-запись на приём",
          desc: "Выбор врача, даты и удобного времени визита",
        }
      : null,
    patientHref
      ? {
          href: patientHref,
          icon: portalIcon,
          title: "Личный кабинет пациента",
          desc: "Визиты, планы лечения, кассовые чеки и справки для налогового вычета",
        }
      : null,
    labHref
      ? {
          href: labHref,
          icon: labIcon,
          title: "Портал зуботехнической лаборатории",
          desc: "Наряды, 3D-сканы и статусы изготовления работ",
        }
      : null,
  ].filter(Boolean);

  const cardsHtml = cards
    .map(
      (card) => `
            <a class="card" href="${escapeHtml(card.href)}">
              <div class="icon">${card.icon}</div>
              <div class="info">
                <div class="title">${escapeHtml(card.title)}</div>
                <div class="desc">${escapeHtml(card.desc)}</div>
              </div>
            </a>`,
    )
    .join("");

  return `
      <!DOCTYPE html>
      <html lang="ru">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0, interactive-widget=resizes-content">
        <title>${safeClinicName} — Онлайн-сервисы</title>
        <style>
          :root {
            color-scheme: light dark;
            --primary: #0d9488;
            --primary-hover: #0f766e;
            --bg: #f4f7f6;
            --card: #ffffff;
            --card-soft: #f0f5f3;
            --border: #dbe5e1;
            --text: #0f1e1b;
            --muted: #526762;
            --accent-text: #0f766e;
            --ok-fg: #15803d;
            --ok-bg: #dcfce7;
          }
          @media (prefers-color-scheme: dark) {
            :root {
              --bg: #0b1110;
              --card: #111918;
              --card-soft: #172220;
              --border: #243531;
              --text: #e9f2ef;
              --muted: #9eb3ad;
              --accent-text: #5eead4;
              --ok-fg: #4ade80;
              --ok-bg: rgba(34, 197, 94, 0.16);
            }
          }
          * { box-sizing: border-box; }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); display: flex; align-items: center; justify-content: center; min-height: 100dvh; margin: 0; padding: 20px; overflow-x: clip; }
          .container { max-width: 560px; width: 100%; text-align: center; }
          .brand-mark { width: 44px; height: 44px; border-radius: 12px; background: var(--primary); color: #ffffff; font-weight: 700; font-size: 20px; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 12px; }
          h1 { font-size: 24px; line-height: 1.25; margin: 0 0 6px; font-weight: 700; }
          p.lead { color: var(--muted); margin: 0 0 28px; font-size: 14px; }
          .grid { display: grid; gap: 12px; grid-template-columns: 1fr; }
          .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; min-height: 68px; text-decoration: none; color: inherit; display: flex; align-items: center; gap: 14px; transition: border-color 0.15s ease, background-color 0.15s ease; }
          .card:hover, .card:focus-visible { border-color: var(--primary); background: var(--card-soft); outline: none; }
          .icon { width: 40px; height: 40px; border-radius: 10px; background: var(--card-soft); border: 1px solid var(--border); color: var(--accent-text); display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
          .info { text-align: left; min-width: 0; }
          .title { font-weight: 600; font-size: 15px; margin-bottom: 2px; }
          .desc { font-size: 13px; color: var(--muted); line-height: 1.4; }
          .empty { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 18px; font-size: 14px; color: var(--muted); }
          .status { margin-top: 24px; font-size: 12px; color: var(--ok-fg); display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 9999px; background: var(--ok-bg); }
          .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok-fg); }
        </style>
      </head>
      <body>
        <main class="container">
          <div class="brand-mark" aria-hidden="true">${brandMarkHtml}</div>
          <h1>${safeClinicName}</h1>
          <p class="lead">${escapeHtml(leadText)}</p>
          <div class="grid">
            ${cardsHtml || `<div class="empty">Адреса онлайн-сервисов ещё не настроены. Обратитесь в клинику для записи на приём.</div>`}
          </div>
          <div class="status">
            <span class="dot" aria-hidden="true"></span> Шлюз работает
          </div>
        </main>
      </body>
      </html>
    `;
}
