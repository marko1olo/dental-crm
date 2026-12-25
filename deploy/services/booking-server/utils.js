import crypto from "node:crypto";

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SAFE_PATH_SEGMENT_REGEX = /^[A-Za-z0-9._-]{1,128}$/;
export const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
export const TIME_REGEX = /^(\d{2}):(\d{2})$/;

const DEFAULT_BOOKING_DURATION_MINUTES = 30;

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
  for (let i = 0; i < 8; i += 1) {
    const candidate = String(crypto.randomInt(1000, 10000));
    if (candidate !== "1234") return candidate;
  }
  return String(crypto.randomInt(2000, 9999));
}

export function normalizePhoneDigits(rawPhone) {
  if (typeof rawPhone !== "string") return "";
  const digits = rawPhone.replace(/\D/g, "");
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

export function normalizeRelayBaseUrl(rawUrl) {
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
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return "";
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
    : "Europe/Moscow";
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

// Plain text without parse_mode: user strings containing _ * [ ] < > cannot inject markup or trigger Telegram 400.
export function formatTelegramBookingText(bookingRecord, forwardedDirectly) {
  const patientName = sanitizeSingleLine(bookingRecord?.patientName, 120) || "—";
  const phoneDigits = normalizePhoneDigits(String(bookingRecord?.phone ?? ""));
  const phoneLabel = phoneDigits ? `+${phoneDigits}` : "—";
  const doctorName = sanitizeSingleLine(bookingRecord?.doctorName, 120) || "Не выбран";
  const dateLabel = sanitizeSingleLine(bookingRecord?.date, 32) || "—";
  const timeLabel = sanitizeSingleLine(bookingRecord?.time, 16) || "—";
  const comment = sanitizeSingleLine(bookingRecord?.comment, 500) || "—";
  const bookingId = sanitizeSingleLine(bookingRecord?.id, 64) || "—";
  const statusLabel = forwardedDirectly
    ? "Доставлено в клинику"
    : "В очереди — клиника сейчас недоступна";

  return [
    "Новая онлайн-запись",
    `Пациент: ${patientName}`,
    `Телефон: ${phoneLabel}`,
    `Врач: ${doctorName}`,
    `Дата и время: ${dateLabel} в ${timeLabel}`,
    `Примечание: ${comment}`,
    `Номер заявки: ${bookingId}`,
    `Статус: ${statusLabel}`,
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

export function renderLandingHtml(clinicName, domain) {
  const safeClinicName = escapeHtml(clinicName || "Онлайн-запись клиники");
  const safeDomain = escapeHtml(domain);
  return `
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
    `;
}
