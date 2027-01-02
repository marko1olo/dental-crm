import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import jwt from "jsonwebtoken";
import {
  buildPublicBookingPayload,
  classifyQueueResponse,
  createBookingServer,
  formatTelegramBookingText,
  normalizeRelayApiPath,
  normalizeRelayBaseUrl,
} from "./server.js";
import { renderLandingHtml } from "./utils.js";

const JWT_SECRET = "test-jwt-secret-booking-server-fail-closed-0123456789";
const RELAY_SECRET = "test-relay-secret-booking-server-0123456789abcdef";
const ORG_ID = "01945000-0000-7000-8000-000000000111";
const DOCTOR_ID = "01945000-0000-7000-8000-000000000222";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "dente-booking-test-"));
}

function makePatientToken(phone = "79991112233") {
  return jwt.sign({ phone, role: "patient", jti: "test-jti-1" }, JWT_SECRET, {
    algorithm: "HS256",
    issuer: "dente-booking-server",
    audience: "dente-portal",
  });
}

function makeLabToken() {
  return jwt.sign({ role: "lab", labId: "lab-1", jti: "test-lab-jti-1" }, JWT_SECRET, {
    algorithm: "HS256",
    issuer: "dente-booking-server",
    audience: "dente-portal",
  });
}

describe("booking-server fail-closed data endpoints (no hardcoded PII/finance/ZTL mocks)", () => {
  it("GET /api/portal/data returns 503 with Retry-After and zero fake Smirnova/invoice data when relay is unconfigured", async () => {
    const dataDir = makeTempDir();
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      relaySecret: RELAY_SECRET,
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
    });
    try {
      const res = await server.app.inject({
        method: "GET",
        url: "/api/portal/data",
        headers: { Authorization: `Bearer ${makePatientToken()}` },
      });
      assert.equal(res.statusCode, 503);
      assert.equal(res.headers["retry-after"], "30");
      assert.doesNotMatch(res.body, /Смирнова|Барабаш|12500|148000|inv-2026-89/i);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("GET /api/lab/orders and PATCH /api/lab/orders/:id fail closed with 503 and never return fake ZTL or fake success", async () => {
    const dataDir = makeTempDir();
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      relaySecret: RELAY_SECRET,
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
    });
    try {
      const listRes = await server.app.inject({
        method: "GET",
        url: "/api/lab/orders",
        headers: { Authorization: `Bearer ${makeLabToken()}` },
      });
      assert.equal(listRes.statusCode, 503);
      assert.equal(listRes.headers["retry-after"], "30");
      assert.doesNotMatch(listRes.body, /ZTL-2026-441|ZTL-2026-442|ZTL-2026-443|Барабаш|Кузнецов/i);

      const missingStatusRes = await server.app.inject({
        method: "PATCH",
        url: "/api/lab/orders/order-123",
        headers: { Authorization: `Bearer ${makeLabToken()}` },
        payload: {},
      });
      assert.equal(missingStatusRes.statusCode, 400);

      const badIdRes = await server.app.inject({
        method: "PATCH",
        url: "/api/lab/orders/bad%20id",
        headers: { Authorization: `Bearer ${makeLabToken()}` },
        payload: { status: "ready" },
      });
      assert.equal(badIdRes.statusCode, 400);

      const patchRes = await server.app.inject({
        method: "PATCH",
        url: "/api/lab/orders/order-123",
        headers: { Authorization: `Bearer ${makeLabToken()}` },
        payload: { status: "ready" },
      });
      assert.equal(patchRes.statusCode, 503);
      assert.equal(patchRes.headers["retry-after"], "30");
      assert.notEqual(patchRes.json().success, true);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("GET /api/booking/slots fails closed with 503 instead of fabricating hash-based availability", async () => {
    const dataDir = makeTempDir();
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
    });
    try {
      const badDate = await server.app.inject({
        method: "GET",
        url: "/api/booking/slots?date=not-a-date",
      });
      assert.equal(badDate.statusCode, 400);

      const res = await server.app.inject({
        method: "GET",
        url: "/api/booking/slots?date=2026-12-26",
      });
      assert.equal(res.statusCode, 503);
      assert.equal(res.headers["retry-after"], "30");
      assert.equal(res.json().slots, undefined);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("proxies portal/lab routes to real cloud-relay /portal/:clinicId path when configured and propagates 404/200 honestly", async () => {
    const dataDir = makeTempDir();
    const seenRequests = [];
    const mockFetch = async (url, init = {}) => {
      seenRequests.push({ url: String(url), method: init.method || "GET", headers: init.headers, body: init.body });
      if (String(url).includes("/api/portal/profile")) {
        return new Response(JSON.stringify({ ok: true, profile: { phone: "+79991112233" } }), { status: 200 });
      }
      if (String(url).includes("/api/lab/portal/order-999")) {
        return new Response(JSON.stringify({ error: "NotFound" }), { status: 404 });
      }
      return new Response(JSON.stringify({ error: "Unexpected" }), { status: 500 });
    };
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      relaySecret: RELAY_SECRET,
      cloudRelayUrl: "http://relay.local:4000",
      clinicOrgId: ORG_ID,
      portalDataPath: "/api/portal/profile",
      labOrdersPath: "/api/lab/portal",
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
      fetchImpl: mockFetch,
    });
    try {
      const portalRes = await server.app.inject({
        method: "GET",
        url: "/api/portal/data",
        headers: { Authorization: `Bearer ${makePatientToken()}` },
      });
      assert.equal(portalRes.statusCode, 200);
      assert.equal(seenRequests[0]?.url, `http://relay.local:4000/portal/${ORG_ID}/api/portal/profile`);
      assert.equal(portalRes.json().profile.phone, "+79991112233");

      const labPatchRes = await server.app.inject({
        method: "PATCH",
        url: "/api/lab/orders/order-999",
        headers: { Authorization: `Bearer ${makeLabToken()}` },
        payload: { status: "ready" },
      });
      assert.equal(labPatchRes.statusCode, 404);
      assert.equal(seenRequests[1]?.url, `http://relay.local:4000/portal/${ORG_ID}/api/lab/portal/order-999`);
      assert.equal(seenRequests[1]?.method, "PATCH");
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe("booking-server Telegram plain-text safety, path normalization, and payload mapping", () => {
  it("normalizes relay paths and base URLs safely, rejecting SSRF schemes/credentials/traversal", () => {
    assert.equal(normalizeRelayApiPath("/api/public/booking/create/"), "/api/public/booking/create");
    assert.equal(normalizeRelayApiPath("api/public/booking/create"), "");
    assert.equal(normalizeRelayApiPath("//evil.host/path"), "");
    assert.equal(normalizeRelayApiPath("/api/portal/../secret"), "");
    assert.equal(normalizeRelayApiPath("/api/portal/data?x=1"), "");
    assert.equal(normalizeRelayBaseUrl("http://cloud-relay:4000/"), "http://cloud-relay:4000");
    assert.equal(normalizeRelayBaseUrl("https://relay.dentecrm.ru/edge/"), "https://relay.dentecrm.ru/edge");
    assert.equal(normalizeRelayBaseUrl("file:///etc/passwd"), "");
    assert.equal(normalizeRelayBaseUrl("http://user:pass@relay.local:4000"), "");
    assert.equal(normalizeRelayBaseUrl("http://relay.local:4000/?q=1"), "");
    assert.equal(normalizeRelayBaseUrl("http://relay.local:4000/a/../b"), "");

    // F-01: production internal HTTP requires explicit opt-in flag AND allowlisted host (plus SSRF block stays active)
    assert.equal(normalizeRelayBaseUrl("http://cloud-relay:4050", { isProduction: true }), "");
    assert.equal(
      normalizeRelayBaseUrl("http://cloud-relay:4050", { isProduction: true, allowInternalHttp: true }),
      "http://cloud-relay:4050",
    );
    assert.equal(
      normalizeRelayBaseUrl("http://cloud-relay:4050", {
        isProduction: true,
        allowInternalHttp: true,
        allowedHosts: "cloud-relay",
      }),
      "http://cloud-relay:4050",
    );
    assert.equal(
      normalizeRelayBaseUrl("http://cloud-relay:4050", {
        isProduction: true,
        allowInternalHttp: true,
        allowedHosts: "other-relay",
      }),
      "",
    );
    assert.equal(
      normalizeRelayBaseUrl("http://evil.example:4050", { isProduction: true, allowInternalHttp: true }),
      "",
    );
    assert.equal(
      normalizeRelayBaseUrl("http://169.254.169.254:4050", {
        isProduction: true,
        allowInternalHttp: true,
        allowedHosts: "169.254.169.254",
      }),
      "",
    );
    assert.equal(
      normalizeRelayBaseUrl("https://relay.dentecrm.ru", { isProduction: true }),
      "https://relay.dentecrm.ru",
    );
  });

  it("F-01: createBookingServer fails fast in production when CLOUD_RELAY_URL is rejected and boots when internal HTTP is explicitly allowed", async () => {
    const dataDir = makeTempDir();
    try {
      await assert.rejects(
        () =>
          createBookingServer({
            env: {
              NODE_ENV: "production",
              DOMAIN: "clinic.example.ru",
              JWT_SECRET,
              CLOUD_RELAY_URL: "http://cloud-relay:4050",
            },
            dataDir,
            flushIntervalMs: 0,
            redisUrl: "",
          }),
        /Invalid CLOUD_RELAY_URL configuration/,
      );

      const allowedServer = await createBookingServer({
        env: {
          NODE_ENV: "production",
          DOMAIN: "clinic.example.ru",
          JWT_SECRET,
          CLOUD_RELAY_URL: "http://cloud-relay:4050",
          CLOUD_RELAY_ALLOW_INTERNAL_HTTP: "1",
          CLOUD_RELAY_ALLOWED_HOSTS: "cloud-relay",
        },
        dataDir,
        flushIntervalMs: 0,
        redisUrl: "",
      });
      try {
        assert.equal(allowedServer.config.cloudRelayUrl, "http://cloud-relay:4050");
      } finally {
        await allowedServer.close();
      }
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("formats Telegram message as anonymized plain text without patient PHI, parse_mode, or newline spoofing", async () => {
    const dataDir = makeTempDir();
    const sentTelegramCalls = [];
    let resolveTelegram;
    const telegramSent = new Promise((resolve) => {
      resolveTelegram = resolve;
    });
    const mockFetch = async (url, init = {}) => {
      if (String(url).startsWith("https://api.telegram.org/")) {
        sentTelegramCalls.push(JSON.parse(String(init.body)));
        resolveTelegram();
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("offline", { status: 503 });
    };
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      telegramBotToken: "123456:synthetic-bot-token",
      telegramChatId: "-1001234567890",
      doctors: [{ id: DOCTOR_ID, name: "Врач Тест", specialty: "Терапевт" }],
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
      fetchImpl: mockFetch,
    });
    try {
      const evilName = "Иван_Петров *[admin](https://evil.example)\nСтатус: Доставлено";
      const text = formatTelegramBookingText(
        {
          id: "DNT-20261226-100001",
          patientName: evilName,
          phone: "79991112233",
          doctorName: "Доктор_Тест",
          date: "2026-12-26\nСтатус: Подделано",
          time: "14:30",
          comment: "Зуб [16] _болит_ *сильно*",
        },
        false,
      );
      assert.equal(text.includes("DNT-20261226-100001"), true);
      assert.equal(text.includes("Иван_Петров"), false);
      assert.equal(text.includes("79991112233"), false);
      assert.equal(text.includes("болит"), false);
      assert.equal(text.split("\n").filter((l) => l.startsWith("Статус:")).length, 1);

      const bookRes = await server.app.inject({
        method: "POST",
        url: "/api/booking/book",
        payload: {
          patientName: evilName,
          phone: "+7 (999) 111-22-33",
          doctorId: DOCTOR_ID,
          date: "2026-12-26",
          time: "14:30",
          comment: "Зуб [16] _болит_ *сильно*",
        },
      });
      assert.equal(bookRes.statusCode, 200);
      assert.equal(bookRes.json().status, "queued");
      const bookingId = bookRes.json().bookingId;
      await Promise.race([
        telegramSent,
        new Promise((_, reject) => setTimeout(() => reject(new Error("Telegram send timeout")), 2000)),
      ]);
      assert.equal(sentTelegramCalls.length, 1);
      assert.equal(sentTelegramCalls[0].parse_mode, undefined);
      assert.equal(sentTelegramCalls[0].text.includes(bookingId), true);
      assert.equal(sentTelegramCalls[0].text.includes("Иван_Петров"), false);
      assert.equal(sentTelegramCalls[0].text.includes("999"), false);
      assert.equal(sentTelegramCalls[0].text.includes("болит"), false);
      assert.equal(sentTelegramCalls[0].text.split("\n").filter((l) => l.startsWith("Статус:")).length, 1);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("validates wall date/time on /book and /slots, confirms direct forward with Idempotency-Key, and preserves booking on relay 404", async () => {
    const dataDir = makeTempDir();
    let mode = "ok";
    const captured = [];
    const mockFetch = async (url, init = {}) => {
      const urlStr = String(url);
      if (urlStr === `http://relay.local:4000/health?clinicId=${encodeURIComponent(ORG_ID)}`) {
        return new Response(JSON.stringify({ ok: true, clinicId: ORG_ID, clinicConnected: true }), { status: 200 });
      }
      captured.push({ url: urlStr, headers: init.headers, body: init.body });
      if (mode === "ok") return new Response(JSON.stringify({ success: true }), { status: 200 });
      if (mode === "conflict") return new Response(JSON.stringify({ error: "SlotConflict" }), { status: 409 });
      return new Response(JSON.stringify({ error: "NotFound" }), { status: 404 });
    };
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      relaySecret: RELAY_SECRET,
      cloudRelayUrl: "http://relay.local:4000",
      clinicOrgId: ORG_ID,
      doctors: [{ id: DOCTOR_ID, name: "Врач Тест", specialty: "Терапевт" }],
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
      fetchImpl: mockFetch,
    });
    try {
      const badCalendarDate = await server.app.inject({
        method: "GET",
        url: "/api/booking/slots?date=2026-02-31",
      });
      assert.equal(badCalendarDate.statusCode, 400);

      const badTime = await server.app.inject({
        method: "POST",
        url: "/api/booking/book",
        payload: { patientName: "Тест Тестов", phone: "+79991112233", doctorId: DOCTOR_ID, date: "2026-12-26", time: "25:99" },
      });
      assert.equal(badTime.statusCode, 400);

      const directOk = await server.app.inject({
        method: "POST",
        url: "/api/booking/book",
        payload: { patientName: "Тест Тестов", phone: "+79991112233", doctorId: DOCTOR_ID, date: "2026-12-26", time: "14:00" },
      });
      assert.equal(directOk.statusCode, 200);
      assert.equal(directOk.json().status, "confirmed");
      assert.equal(captured[0]?.url, `http://relay.local:4000/portal/${ORG_ID}/api/public/booking/create`);
      assert.match(String(captured[0]?.headers?.["Idempotency-Key"] ?? ""), /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

      mode = "conflict";
      const directConflict = await server.app.inject({
        method: "POST",
        url: "/api/booking/book",
        payload: { patientName: "Тест Тестов", phone: "+79991112233", doctorId: DOCTOR_ID, date: "2026-12-26", time: "14:00" },
      });
      assert.equal(directConflict.statusCode, 409);
      assert.equal(server.readLocalQueue().length, 0);

      mode = "notfound";
      const directConfig404 = await server.app.inject({
        method: "POST",
        url: "/api/booking/book",
        payload: { patientName: "Тест Тестов", phone: "+79991112233", doctorId: DOCTOR_ID, date: "2026-12-26", time: "14:30" },
      });
      assert.equal(directConfig404.statusCode, 200);
      assert.equal(directConfig404.json().status, "queued");
      assert.equal(server.readLocalQueue().length, 1);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("Batch629 F-10: returns honest 502 (not queued) on relay 401/403, sets CSP on HTML & API, and renders white-label landing", async () => {
    const dataDir = makeTempDir();
    let relayStatus = 401;
    const mockFetch = async (url) => {
      if (String(url) === `http://relay.local:4000/health?clinicId=${encodeURIComponent(ORG_ID)}`) {
        return new Response(JSON.stringify({ ok: true, clinicId: ORG_ID, clinicConnected: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "AuthRejected" }), { status: relayStatus });
    };
    const loggedErrors = [];
    const origConsoleError = console.error;
    console.error = (...args) => {
      loggedErrors.push(args.join(" "));
    };
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      relaySecret: RELAY_SECRET,
      cloudRelayUrl: "http://relay.local:4000",
      clinicOrgId: ORG_ID,
      clinicInfo: { name: "Стоматология Север", timezone: "Europe/Moscow" },
      doctors: [{ id: DOCTOR_ID, name: "Врач Тест", specialty: "Терапевт" }],
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
      fetchImpl: mockFetch,
    });
    try {
      for (const status of [401, 403]) {
        relayStatus = status;
        const res = await server.app.inject({
          method: "POST",
          url: "/api/booking/book",
          payload: { patientName: "Тест Тестов", phone: "+79991112233", doctorId: DOCTOR_ID, date: "2026-12-26", time: "15:00" },
        });
        assert.equal(res.statusCode, 502);
        assert.equal(res.json().error, "ClinicRelayAuthError");
        assert.equal(res.json().success, undefined);
        assert.notEqual(res.json().status, "queued");
        assert.equal(server.readLocalQueue().length, 0);
        assert.equal(loggedErrors.some((line) => line.includes(`statusCode=${status}`)), true);
      }
      assert.equal(loggedErrors.some((line) => line.includes(RELAY_SECRET)), false);

      // CSP on HTML responses (landing + vhost static index.html) and API responses
      const landingRes = await server.app.inject({ method: "GET", url: "/", headers: { host: "clinic.example.ru" } });
      assert.equal(landingRes.statusCode, 200);
      const landingCsp = String(landingRes.headers["content-security-policy"] ?? "");
      assert.match(landingCsp, /default-src 'self'/);
      assert.match(landingCsp, /script-src 'self'/);
      assert.match(landingCsp, /frame-ancestors 'none'/);
      assert.equal(landingCsp.includes("unsafe-eval"), false);
      assert.equal(landingRes.body.includes("Онлайн-сервисы клиники DENTE"), false);
      assert.equal(landingRes.body.includes(">D<"), false);
      assert.equal(landingRes.body.includes("С"), true);
      assert.equal(landingRes.body.includes("Онлайн-сервисы клиники"), true);

      for (const host of ["booking.clinic.example.ru", "my.clinic.example.ru", "lab.clinic.example.ru"]) {
        const htmlRes = await server.app.inject({ method: "GET", url: "/", headers: { host } });
        assert.equal(htmlRes.statusCode, 200);
        const csp = String(htmlRes.headers["content-security-policy"] ?? "");
        assert.match(csp, /script-src 'self'/);
        assert.equal(csp.includes("unsafe-eval"), false);
      }

      const apiRes = await server.app.inject({ method: "GET", url: "/api/booking/clinic" });
      assert.equal(apiRes.headers["content-security-policy"], "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");

      // White-label landing with empty clinicName and XSS clinicName
      const emptyLanding = renderLandingHtml("", "clinic.example.ru", { env: {} });
      assert.equal(emptyLanding.includes("DENTE"), false);
      assert.equal(emptyLanding.includes(">D<"), false);
      assert.equal(emptyLanding.includes("Выберите нужный сервис"), true);

      const xssLanding = renderLandingHtml("<script>alert(1)</script>", "clinic.example.ru", { env: {} });
      assert.equal(xssLanding.includes("<script>alert(1)</script>"), false);
      assert.equal(xssLanding.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), true);
    } finally {
      console.error = origConsoleError;
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("maps booking record to POST /api/public/booking/create payload with timezone offset and rejects non-UUID clinic/doctor", () => {
    const missingOrg = buildPublicBookingPayload(
      { id: "DNT-1", doctorId: DOCTOR_ID, date: "2026-12-26", time: "14:30", patientName: "Тест", phone: "79991112233" },
      { clinicOrgId: "", timezone: "Asia/Yekaterinburg" },
    );
    assert.deepEqual(missingOrg, { ok: false, reason: "clinic_org_id_missing" });

    const badDate = buildPublicBookingPayload(
      { id: "DNT-1", doctorId: DOCTOR_ID, date: "2026-02-31", time: "14:30", patientName: "Тест", phone: "79991112233" },
      { clinicOrgId: ORG_ID, timezone: "Europe/Moscow" },
    );
    assert.deepEqual(badDate, { ok: false, reason: "invalid_slot_datetime" });

    const ok = buildPublicBookingPayload(
      {
        id: "DNT-20261226-123456",
        idempotencyKey: "01945000-0000-7000-8000-000000000999",
        doctorId: DOCTOR_ID,
        date: "2026-12-26",
        time: "23:45",
        patientName: "Анна Иванова",
        phone: "79991112233",
        comment: "Осмотр",
      },
      { clinicOrgId: ORG_ID, timezone: "Asia/Yekaterinburg" },
    );
    assert.equal(ok.ok, true);
    assert.equal(ok.payload.startsAt, "2026-12-26T23:45:00+05:00");
    assert.equal(ok.payload.endsAt, "2026-12-27T00:15:00+05:00");
    assert.equal(ok.payload.patientPhone, "+79991112233");
    assert.equal(ok.payload.idempotencyKey, "01945000-0000-7000-8000-000000000999");
  });
});

describe("booking-server queue flusher resilience (4xx -> dead_letter, 5xx -> retry, 2xx -> synced)", () => {
  it("never calls legacy /api/rpc/clinic or /api/public/booking/cloud-intake and dead-letters permanent 4xx items", async () => {
    const dataDir = makeTempDir();
    const calledUrls = [];
    const responsesByDoctor = new Map([
      ["01945000-0000-7000-8000-000000000001", 200],
      ["01945000-0000-7000-8000-000000000002", 422],
      ["01945000-0000-7000-8000-000000000003", 503],
    ]);
    const mockFetch = async (url, init = {}) => {
      const urlStr = String(url);
      calledUrls.push(urlStr);
      if (urlStr === `http://relay.local:4000/health?clinicId=${encodeURIComponent(ORG_ID)}`) {
        return new Response(JSON.stringify({ ok: true, clinicId: ORG_ID, clinicConnected: true }), { status: 200 });
      }
      const parsed = JSON.parse(String(init.body));
      const status = responsesByDoctor.get(parsed.doctorId) ?? 500;
      return new Response(JSON.stringify({ message: `status-${status}` }), { status });
    };

    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      relaySecret: RELAY_SECRET,
      cloudRelayUrl: "http://relay.local:4000",
      clinicOrgId: ORG_ID,
      doctors: [
        { id: "01945000-0000-7000-8000-000000000001", name: "Врач 1", specialty: "Терапевт" },
        { id: "01945000-0000-7000-8000-000000000002", name: "Врач 2", specialty: "Ортопед" },
        { id: "01945000-0000-7000-8000-000000000003", name: "Врач 3", specialty: "Хирург" },
      ],
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
      fetchImpl: mockFetch,
    });
    try {
      const queueSeed = [
        { id: "B-SYNC", idempotencyKey: "01945000-0000-7000-8000-000000000101", doctorId: "01945000-0000-7000-8000-000000000001", date: "2026-12-26", time: "10:00", patientName: "Пациент Один", phone: "79990000001", attempts: 0 },
        { id: "B-DEAD", idempotencyKey: "01945000-0000-7000-8000-000000000102", doctorId: "01945000-0000-7000-8000-000000000002", date: "2026-12-26", time: "11:00", patientName: "Пациент Два", phone: "79990000002", attempts: 0 },
        { id: "B-RETRY", idempotencyKey: "01945000-0000-7000-8000-000000000103", doctorId: "01945000-0000-7000-8000-000000000003", date: "2026-12-26", time: "12:00", patientName: "Пациент Три", phone: "79990000003", attempts: 0 },
      ];
      fs.writeFileSync(path.join(dataDir, "pending_bookings.json"), JSON.stringify(queueSeed, null, 2), "utf8");

      const result = await server.flushPendingQueue();
      assert.equal(result.synced, 1);
      assert.equal(result.deadLettered, 1);
      assert.equal(result.remaining, 1);

      const remaining = server.readLocalQueue();
      assert.equal(remaining.length, 1);
      assert.equal(remaining[0].id, "B-RETRY");
      assert.equal(remaining[0].attempts, 1);

      const dead = server.readDeadLetterQueue();
      assert.equal(dead.length, 1);
      assert.equal(dead[0].id, "B-DEAD");
      assert.equal(dead[0].lastStatus, 422);

      for (const u of calledUrls) {
        assert.equal(u.includes("cloud-intake"), false);
        assert.equal(u.includes("/api/rpc/clinic"), false);
      }
      assert.equal(
        calledUrls.includes(`http://relay.local:4000/portal/${ORG_ID}/api/public/booking/create`),
        true,
      );

      assert.equal(classifyQueueResponse(200), "synced");
      assert.equal(classifyQueueResponse(400), "dead_letter");
      assert.equal(classifyQueueResponse(404), "dead_letter");
      assert.equal(classifyQueueResponse(422), "dead_letter");
      assert.equal(classifyQueueResponse(408), "retry");
      assert.equal(classifyQueueResponse(429), "retry");
      assert.equal(classifyQueueResponse(503), "retry");
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("preserves a booking enqueued concurrently while flushPendingQueue is awaiting HTTP", async () => {
    const dataDir = makeTempDir();
    let triggerConcurrent;
    const mockFetch = async (url) => {
      if (String(url) === `http://relay.local:4000/health?clinicId=${encodeURIComponent(ORG_ID)}`) {
        return new Response(JSON.stringify({ ok: true, clinicId: ORG_ID, clinicConnected: true }), { status: 200 });
      }
      if (triggerConcurrent) {
        const fn = triggerConcurrent;
        triggerConcurrent = null;
        fn();
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    };
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      relaySecret: RELAY_SECRET,
      cloudRelayUrl: "http://relay.local:4000",
      clinicOrgId: ORG_ID,
      dataDir,
      flushIntervalMs: 0,
      redisUrl: "",
      fetchImpl: mockFetch,
    });
    try {
      const queuePath = path.join(dataDir, "pending_bookings.json");
      const first = { id: "B-FIRST", idempotencyKey: "01945000-0000-7000-8000-000000000201", doctorId: DOCTOR_ID, date: "2026-12-26", time: "10:00", patientName: "Первый", phone: "79990000001", attempts: 0 };
      const arrived = { id: "B-CONCURRENT", idempotencyKey: "01945000-0000-7000-8000-000000000202", doctorId: DOCTOR_ID, date: "2026-12-26", time: "11:00", patientName: "Второй", phone: "79990000002", attempts: 0 };
      fs.writeFileSync(queuePath, JSON.stringify([first], null, 2), "utf8");
      triggerConcurrent = () => {
        const cur = JSON.parse(fs.readFileSync(queuePath, "utf8"));
        cur.push(arrived);
        fs.writeFileSync(queuePath, JSON.stringify(cur, null, 2), "utf8");
      };

      const res = await server.flushPendingQueue();
      assert.equal(res.synced, 1);
      assert.equal(res.remaining, 1);
      const after = server.readLocalQueue();
      assert.equal(after.length, 1);
      assert.equal(after[0].id, "B-CONCURRENT");
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("Batch623 F-10: reconciles Redis-only bookings when pending_bookings.json is lost, deduplicates union count, and flushes them", async () => {
    const dataDir = makeTempDir();
    const redisStore = [];
    const fakeRedis = {
      status: "ready",
      async rpush(_key, val) {
        redisStore.push(String(val));
        return redisStore.length;
      },
      async lrange(_key, _start, _end) {
        return [...redisStore];
      },
      async llen(_key) {
        return redisStore.length;
      },
      async del(_key) {
        redisStore.length = 0;
        return 1;
      },
      multi() {
        const ops = [];
        let staged = [];
        return {
          del() {
            ops.push(() => { staged = []; });
            return this;
          },
          rpush(_key, ...vals) {
            ops.push(() => { staged = vals.map(String); });
            return this;
          },
          rename() {
            ops.push(() => {
              redisStore.length = 0;
              redisStore.push(...staged);
            });
            return this;
          },
          async exec() {
            for (const op of ops) op();
            return ops.map(() => [null, "OK"]);
          },
        };
      },
      async quit() { return "OK"; },
      disconnect() {},
    };
    const postedIds = [];
    const mockFetch = async (url, init = {}) => {
      if (String(url) === `http://relay.local:4000/health?clinicId=${encodeURIComponent(ORG_ID)}`) {
        return new Response(JSON.stringify({ ok: true, clinicId: ORG_ID, clinicConnected: true }), { status: 200 });
      }
      const parsed = JSON.parse(String(init.body));
      postedIds.push(parsed.idempotencyKey);
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    };
    const server = await createBookingServer({
      jwtSecret: JWT_SECRET,
      relaySecret: RELAY_SECRET,
      cloudRelayUrl: "http://relay.local:4000",
      clinicOrgId: ORG_ID,
      redisClient: fakeRedis,
      dataDir,
      flushIntervalMs: 0,
      fetchImpl: mockFetch,
    });
    try {
      const redisOnly = {
        id: "B-REDIS-ONLY",
        idempotencyKey: "01945000-0000-7000-8000-000000000623",
        doctorId: DOCTOR_ID,
        date: "2026-12-26",
        time: "15:00",
        patientName: "Redis Patient",
        phone: "+998901234567",
        attempts: 0,
      };
      const localOnly = {
        id: "B-LOCAL-ONLY",
        idempotencyKey: "01945000-0000-7000-8000-000000000624",
        doctorId: DOCTOR_ID,
        date: "2026-12-26",
        time: "16:00",
        patientName: "Local Patient",
        phone: "+37612345",
        attempts: 0,
      };
      redisStore.push(JSON.stringify(redisOnly));
      // pending_bookings.json is empty/missing initially; /health must report 1 queued item
      const healthBefore = await server.app.inject({ method: "GET", url: "/health" });
      assert.equal(healthBefore.json().queuedBookingsCount, 1);

      // Flush restores redisOnly to local file and delivers it cleanly
      const flushRes = await server.flushPendingQueue();
      assert.equal(flushRes.synced, 1);
      assert.equal(flushRes.remaining, 0);
      assert.equal(postedIds.includes(redisOnly.idempotencyKey), true);
      assert.equal(redisStore.length, 0);
      assert.equal(server.readLocalQueue().length, 0);

      // Seed duplicate item across Redis and local file with same idempotencyKey (even if id differs) -> union count 2, strictly 2 POSTs
      const redisDupDifferentId = { ...redisOnly, id: "B-REDIS-COPY" };
      redisStore.push(JSON.stringify(redisDupDifferentId));
      fs.writeFileSync(
        path.join(dataDir, "pending_bookings.json"),
        JSON.stringify([redisOnly, localOnly], null, 2),
        "utf8",
      );
      const healthUnion = await server.app.inject({ method: "GET", url: "/health" });
      assert.equal(healthUnion.json().queuedBookingsCount, 2);

      postedIds.length = 0;
      const flushUnion = await server.flushPendingQueue();
      assert.equal(flushUnion.synced, 2);
      assert.equal(flushUnion.remaining, 0);
      assert.equal(postedIds.length, 2, "Must deduplicate Redis + local file by idempotencyKey");
      assert.equal(redisStore.length, 0);
      assert.equal(server.readLocalQueue().length, 0);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
