/**
 * Batch610 — Behavioral tests for Audit58-RO F-21 (booking-server):
 *   1. Real SMS.RU HTTP contract (https://sms.ru/api/send): form params, status_code=100, per-recipient errors.
 *   2. Real SMSC.RU HTTP contract (https://smsc.ru/api/http/send/sms/): fmt=3, cost=3, numeric id in 1..2147483647, error_code handling.
 *   3. BOOKING_TRUST_PROXY CIDR/hop parsing (fails closed on blind true / invalid entries, trusts hop 1).
 *   4. Redis-down verify-otp returns honest 503 OtpStorageUnavailable (not false 400 InvalidCode).
 *   5. International E.164 phone numbers (+49..., +998...) preserved without forcing +7 prefix.
 *   6. Default clinic timezone resolved from DEFAULT_CLINIC_TIMEZONE env.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createBookingServer } from "./server.js";
import { createSmsSenderFromConfig, resolveSmsBaseUrl } from "./smsClient.js";
import {
  buildPublicBookingPayload,
  normalizePhoneDigits,
  parseTrustProxySetting,
  resolveDefaultClinicTimezone,
} from "./utils.js";

const JWT_SECRET = "batch610-booking-jwt-secret-0123456789abcdef";
const ORG_ID = "01945000-0000-7000-8000-000000000610";
const DOCTOR_ID = "01945000-0000-7000-8000-000000000611";

function createFakeRedis() {
  const store = new Map();
  return {
    status: "ready",
    store,
    async setex(key, _ttl, val) {
      store.set(key, String(val));
      return "OK";
    },
    async get(key) {
      return store.get(key) ?? null;
    },
    async del(key) {
      store.delete(key);
      return 1;
    },
    async eval(_script, _numKeys, failKey, otpKey, _windowSec, maxAttempts) {
      const next = (Number(store.get(failKey)) || 0) + 1;
      store.set(failKey, String(next));
      if (next > Number(maxAttempts)) {
        store.delete(otpKey);
        return [next, 1];
      }
      return [next, 0];
    },
    async quit() {
      return "OK";
    },
    disconnect() {},
  };
}

describe("Batch610 F-21 — SMS.RU/SMSC.RU WebTruth adapters, trustProxy, Redis 503 & E.164", () => {
  it("sends SMS.RU per official https://sms.ru/api/send contract and rejects per-recipient failure", async () => {
    const requests = [];
    let nextBody = {
      status: "OK",
      status_code: 100,
      sms: {
        "79255070602": { status: "OK", status_code: 100, sms_id: "000000-10000000" },
      },
      balance: 4122.56,
    };
    const sender = createSmsSenderFromConfig(
      { provider: "smsru", apiKey: "synthetic-smsru-api-id", sender: "DENTE" },
      {
        isProduction: true,
        fetchImpl: async (url, init = {}) => {
          requests.push({ url: String(url), method: init.method, body: String(init.body) });
          return new Response(JSON.stringify(nextBody), { status: 200 });
        },
      },
    );
    assert.ok(sender, "SMS.RU sender must be created");

    const okRes = await sender({ phone: "+79255070602", code: "482910" });
    assert.equal(okRes.provider, "smsru");
    assert.equal(okRes.providerMessageId, "000000-10000000");
    assert.equal(requests[0].url, "https://sms.ru/sms/send");
    assert.equal(requests[0].method, "POST");
    const params = new URLSearchParams(requests[0].body);
    assert.equal(params.get("api_id"), "synthetic-smsru-api-id");
    assert.equal(params.get("to"), "79255070602");
    assert.equal(params.get("json"), "1");
    assert.equal(params.get("from"), "DENTE");
    assert.equal(params.get("msg")?.includes("482910"), true);

    nextBody = {
      status: "OK",
      status_code: 100,
      sms: {
        "79255070602": { status: "ERROR", status_code: 202, status_text: "bad phone" },
      },
    };
    await assert.rejects(
      () => sender({ phone: "+79255070602", code: "482910" }),
      /status_code=202/,
    );
    assert.equal(resolveSmsBaseUrl("smsru", "http://sms.ru", { isProduction: true }), "");
  });

  it("sends SMSC.RU per official https://smsc.ru/api/http/send/sms/ contract and fails on error_code", async () => {
    const requests = [];
    let nextBody = { id: 12345, cnt: 1 };
    const sender = createSmsSenderFromConfig(
      { provider: "smsc", login: "clinic_login", password: "synthetic-smsc-password", sender: "DENTE" },
      {
        isProduction: true,
        fetchImpl: async (url, init = {}) => {
          requests.push({ url: String(url), method: init.method, body: String(init.body) });
          return new Response(JSON.stringify(nextBody), { status: 200 });
        },
      },
    );
    assert.ok(sender, "SMSC.RU sender must be created");

    const okRes = await sender({
      phone: "+998901234567",
      code: "739104",
      idempotencyKey: "01945000-0000-7000-8000-000000000999",
    });
    assert.equal(okRes.provider, "smsc");
    assert.equal(okRes.providerMessageId, "12345");
    assert.equal(requests[0].url, "https://smsc.ru/sys/send.php");
    const params = new URLSearchParams(requests[0].body);
    assert.equal(params.get("login"), "clinic_login");
    assert.equal(params.get("psw"), "synthetic-smsc-password");
    assert.equal(params.get("phones"), "998901234567");
    assert.equal(params.get("fmt"), "3");
    assert.equal(params.get("cost"), "3");
    assert.equal(params.get("charset"), "utf-8");
    const msgId = Number(params.get("id"));
    assert.equal(Number.isInteger(msgId) && msgId >= 1 && msgId <= 2_147_483_647, true);

    nextBody = { error: "insufficient funds", error_code: 3, id: 12346 };
    await assert.rejects(
      () => sender({ phone: "+998901234567", code: "739104" }),
      /error_code=3/,
    );
  });

  it("wires SMS.RU end-to-end in createBookingServer (request-otp -> verify-otp) with E.164 international phone", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b610-sms-"));
    const fakeRedis = createFakeRedis();
    const sentForms = [];
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      env: {
        NODE_ENV: "production",
        DOMAIN: "clinic.example",
        SMS_GATEWAY_PROVIDER: "smsru",
        SMS_GATEWAY_API_KEY: "synthetic-prod-smsru-key",
        DEFAULT_CLINIC_TIMEZONE: "Europe/Berlin",
        BOOKING_TRUST_PROXY: "127.0.0.1/32,172.16.0.0/12",
      },
      redisClient: fakeRedis,
      dataDir,
      flushIntervalMs: 0,
      fetchImpl: async (url, init = {}) => {
        if (String(url) === "https://sms.ru/sms/send") {
          sentForms.push(new URLSearchParams(String(init.body)));
          return new Response(
            JSON.stringify({
              status: "OK",
              status_code: 100,
              sms: { "4915123456789": { status: "OK", status_code: 100, sms_id: "de-1" } },
            }),
            { status: 200 },
          );
        }
        return new Response("unexpected", { status: 500 });
      },
    });
    try {
      assert.equal(server.config.clinicInfo.timezone, "Europe/Berlin");
      const reqOtp = await server.app.inject({
        method: "POST",
        url: "/api/portal/auth/request-otp",
        payload: { phone: "+49 151 23456789" },
      });
      assert.equal(reqOtp.statusCode, 200);
      assert.equal(sentForms.length, 1);
      assert.equal(sentForms[0].get("to"), "4915123456789");
      const msgText = sentForms[0].get("msg") ?? "";
      const codeMatch = /(\d{6})/.exec(msgText);
      assert.ok(codeMatch, "OTP message must include 6-digit code");

      const verifyRes = await server.app.inject({
        method: "POST",
        url: "/api/portal/auth/verify-otp",
        payload: { phone: "+4915123456789", code: codeMatch[1] },
      });
      assert.equal(verifyRes.statusCode, 200);
      assert.equal(verifyRes.json().patient.phone, "+4915123456789");
      assert.equal(typeof verifyRes.json().token, "string");

      // Oversized phone rejected consistently across request-otp and verify-otp
      const hugePhone = await server.app.inject({
        method: "POST",
        url: "/api/portal/auth/request-otp",
        payload: { phone: "+491234567890123456" },
      });
      assert.equal(hugePhone.statusCode, 400);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("fails closed on parseTrustProxySetting, returns 503 when Redis is down on verify-otp, and preserves E.164", async () => {
    const warnings = [];
    assert.equal(parseTrustProxySetting(undefined, (m) => warnings.push(m)), false);
    assert.equal(parseTrustProxySetting("", (m) => warnings.push(m)), false);
    assert.equal(parseTrustProxySetting("0", (m) => warnings.push(m)), false);
    assert.equal(parseTrustProxySetting("true", (m) => warnings.push(m)), false);
    assert.equal(parseTrustProxySetting(true, (m) => warnings.push(m)), false);
    assert.equal(parseTrustProxySetting("1", (m) => warnings.push(m)), 1);
    assert.deepEqual(
      parseTrustProxySetting("127.0.0.1/32, 172.16.0.0/12", (m) => warnings.push(m)),
      ["127.0.0.1/32", "172.16.0.0/12"],
    );
    assert.equal(parseTrustProxySetting("not-a-cidr", (m) => warnings.push(m)), false);
    assert.ok(warnings.length >= 3);

    // E.164 normalization: international + prefixes preserved; bare 10/11 RU still normalized; >15 rejected
    assert.equal(normalizePhoneDigits("+49 151 23456789"), "4915123456789");
    assert.equal(normalizePhoneDigits("+65 9123 4567"), "6591234567");
    assert.equal(normalizePhoneDigits("+7 (999) 111-22-33"), "79991112233");
    assert.equal(normalizePhoneDigits("8 999 111 22 33"), "79991112233");
    assert.equal(normalizePhoneDigits("9991112233"), "79991112233");
    assert.equal(normalizePhoneDigits("+4912345678901234"), "");
    assert.equal(normalizePhoneDigits("+1234567"), "");
    assert.equal(normalizePhoneDigits("+37612345"), "37612345");
    assert.equal(normalizePhoneDigits("+9715012345"), "9715012345");
    assert.equal(normalizePhoneDigits("+998901234567"), "998901234567");

    assert.equal(resolveDefaultClinicTimezone({ DEFAULT_CLINIC_TIMEZONE: "Asia/Almaty" }), "Asia/Almaty");

    const built = buildPublicBookingPayload(
      { id: "DNT-1", doctorId: DOCTOR_ID, date: "2026-12-26", time: "10:00", patientName: "Max Mustermann", phone: "+4915123456789" },
      { clinicOrgId: ORG_ID, timezone: "Europe/Berlin" },
    );
    assert.equal(built.ok, true);
    assert.equal(built.payload.patientPhone, "+4915123456789");
    assert.equal(built.payload.startsAt, "2026-12-26T10:00:00+01:00");

    // Redis down on verify-otp -> 503 OtpStorageUnavailable + Retry-After: 30
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b610-redisdown-"));
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
    });
    try {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/portal/auth/verify-otp",
        payload: { phone: "+79991112233", code: "123456" },
      });
      assert.equal(res.statusCode, 503);
      assert.equal(res.headers["retry-after"], "30");
      assert.equal(res.json().error, "OtpStorageUnavailable");
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }

    // Redis down on request-otp (with configured SMS provider) -> 503 + Retry-After: 30
    const reqDownDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b610-reqdown-"));
    const reqDownServer = await createBookingServer({
      jwtSecret: JWT_SECRET,
      env: {
        NODE_ENV: "production",
        DOMAIN: "clinic.example",
        SMS_GATEWAY_PROVIDER: "smsru",
        SMS_GATEWAY_API_KEY: "synthetic-prod-smsru-key",
      },
      dataDir: reqDownDir,
      flushIntervalMs: 0,
      redisUrl: "",
    });
    try {
      const reqRes = await reqDownServer.app.inject({
        method: "POST",
        url: "/api/portal/auth/request-otp",
        payload: { phone: "+79991112233" },
      });
      assert.equal(reqRes.statusCode, 503);
      assert.equal(reqRes.headers["retry-after"], "30");
      assert.equal(reqRes.json().error, "SmsGatewayUnavailable");
    } finally {
      await reqDownServer.close();
      fs.rmSync(reqDownDir, { recursive: true, force: true });
    }
  });
});
