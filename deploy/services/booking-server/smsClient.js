/**
 * smsClient.js — Real HTTP SMS OTP transport for standalone booking-server.
 *
 * Official provider API contracts (WebTruth-verified):
 *   - SMS.RU:  POST https://sms.ru/sms/send
 *              https://sms.ru/api/send
 *              Params: api_id, to, msg, json=1, optional from. Success: status_code === 100.
 *   - SMSC.RU: POST https://smsc.ru/sys/send.php
 *              https://smsc.ru/api/http/send/sms/
 *              Params: login, psw, phones, mes, charset=utf-8, fmt=3, cost=3, optional sender, id (1..2147483647).
 *              Error when payload.error !== undefined || typeof payload.error_code === "number".
 *
 * Mirrors apps/api/src/smsTransport.ts without workspace imports (standalone Docker image).
 */

import { normalizeRelayBaseUrl } from "./utils.js";

const DEFAULT_SMS_BASE_URLS = {
  smsru: "https://sms.ru",
  smsc: "https://smsc.ru",
};

const SMS_REQUEST_TIMEOUT_MS = 8000;

function isPlainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function numericSmscIdFromKey(key) {
  let hash = 0;
  const text = String(key ?? "");
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return String(((hash >>> 0) % 2_147_483_647) + 1);
}

export function resolveSmsBaseUrl(provider, rawBaseUrl, options = {}) {
  const fallback = DEFAULT_SMS_BASE_URLS[provider];
  if (!fallback) return "";
  const candidate = typeof rawBaseUrl === "string" ? rawBaseUrl.trim() : "";
  if (!candidate) return fallback;
  const normalized = normalizeRelayBaseUrl(candidate, options);
  return normalized || "";
}

async function parseJsonSafe(response) {
  try {
    const raw = await response.json();
    return isPlainRecord(raw) ? raw : {};
  } catch {
    return {};
  }
}

export function createSmsSenderFromConfig(smsConfig, options = {}) {
  const provider = typeof smsConfig?.provider === "string" ? smsConfig.provider.trim().toLowerCase() : "";
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs >= 500
    ? Math.min(options.timeoutMs, 30_000)
    : SMS_REQUEST_TIMEOUT_MS;
  const isProduction = typeof options.isProduction === "boolean"
    ? options.isProduction
    : String(process.env.NODE_ENV ?? "").trim().toLowerCase() === "production";

  if (provider === "smsru") {
    const apiId = typeof smsConfig.apiKey === "string" ? smsConfig.apiKey.trim() : "";
    const sender = typeof smsConfig.sender === "string" ? smsConfig.sender.trim() : "";
    const baseUrl = resolveSmsBaseUrl("smsru", smsConfig.baseUrl, { isProduction });
    if (!apiId || !baseUrl) return null;

    return async function sendViaSmsRu({ phone, code }) {
      const msisdn = String(phone ?? "").replace(/\D/g, "");
      if (msisdn.length < 8 || msisdn.length > 15) {
        throw new Error("SMS.RU rejected recipient phone format");
      }
      const form = new URLSearchParams({
        api_id: apiId,
        to: msisdn,
        msg: `Код подтверждения для входа в личный кабинет: ${code}`,
        json: "1",
      });
      if (sender) form.set("from", sender);

      const response = await fetchImpl(`${baseUrl}/sms/send`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: form.toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`SMS.RU returned HTTP ${response.status}`);
      }
      const payload = await parseJsonSafe(response);
      const smsMap = isPlainRecord(payload.sms) ? payload.sms : null;
      const perRecipient = smsMap && isPlainRecord(smsMap[msisdn]) ? smsMap[msisdn] : null;
      const statusCode =
        typeof perRecipient?.status_code === "number"
          ? perRecipient.status_code
          : typeof payload.status_code === "number"
            ? payload.status_code
            : null;
      if (statusCode !== 100) {
        throw new Error(`SMS.RU rejected message (status_code=${statusCode ?? "unknown"})`);
      }
      return {
        provider: "smsru",
        providerMessageId: typeof perRecipient?.sms_id === "string" ? perRecipient.sms_id : null,
      };
    };
  }

  if (provider === "smsc") {
    const login = typeof smsConfig.login === "string" ? smsConfig.login.trim() : "";
    const password = typeof smsConfig.password === "string" ? smsConfig.password.trim() : "";
    const sender = typeof smsConfig.sender === "string" ? smsConfig.sender.trim() : "";
    const baseUrl = resolveSmsBaseUrl("smsc", smsConfig.baseUrl, { isProduction });
    if (!login || !password || !baseUrl) return null;

    return async function sendViaSmsc({ phone, code, idempotencyKey }) {
      const msisdn = String(phone ?? "").replace(/\D/g, "");
      if (msisdn.length < 8 || msisdn.length > 15) {
        throw new Error("SMSC.RU rejected recipient phone format");
      }
      const form = new URLSearchParams({
        login,
        psw: password,
        phones: msisdn,
        mes: `Код подтверждения для входа в личный кабинет: ${code}`,
        charset: "utf-8",
        fmt: "3",
        cost: "3",
      });
      if (sender) form.set("sender", sender);
      if (idempotencyKey) form.set("id", numericSmscIdFromKey(idempotencyKey));

      const response = await fetchImpl(`${baseUrl}/sys/send.php`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: form.toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`SMSC.RU returned HTTP ${response.status}`);
      }
      const payload = await parseJsonSafe(response);
      if (payload.error !== undefined || typeof payload.error_code === "number") {
        const errCode = typeof payload.error_code === "number" ? payload.error_code : "unknown";
        throw new Error(`SMSC.RU rejected message (error_code=${errCode})`);
      }
      return {
        provider: "smsc",
        providerMessageId:
          payload.id === undefined || payload.id === null ? null : String(payload.id),
      };
    };
  }

  return null;
}
