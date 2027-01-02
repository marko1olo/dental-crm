import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import vm from "node:vm";
import { createBookingServer } from "./server.js";

const VHOST_BY_SUBDIR = {
  booking: "booking.dentecrm.ru",
  patient: "my.dentecrm.ru",
  lab: "lab.dentecrm.ru",
};

const servedPages = new Map();

function loadPublicPage(subdir) {
  const cached = servedPages.get(subdir);
  assert.ok(cached, `Page ${subdir} must be served by createBookingServer before test`);
  return cached;
}

class FakeClassList {
  constructor(initial = "") {
    this._set = new Set(String(initial).split(/\s+/).filter(Boolean));
  }
  add(...names) {
    for (const n of names) if (n) this._set.add(n);
  }
  remove(...names) {
    for (const n of names) this._set.delete(n);
  }
  contains(name) {
    return this._set.has(name);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) {
        this._set.delete(name);
        return false;
      }
      this._set.add(name);
      return true;
    }
    if (force) this._set.add(name);
    else this._set.delete(name);
    return Boolean(force);
  }
  toString() {
    return [...this._set].join(" ");
  }
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this._textContent = "";
    this.value = "";
    this.type = "";
    this.disabled = false;
    this.selected = false;
    this.href = "";
    this.id = "";
    this.classList = new FakeClassList("");
  }

  get className() {
    return this.classList.toString();
  }
  set className(val) {
    this.classList = new FakeClassList(val);
  }
  get childElementCount() {
    return this.children.filter((c) => c instanceof FakeElement).length;
  }
  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this.children.map((c) => c.textContent).join("");
  }
  set textContent(val) {
    this.children = [];
    this._textContent = String(val ?? "");
  }
  set innerHTML(_val) {
    throw new Error("XSS_INNERHTML_FORBIDDEN: innerHTML assignment is banned in public booking-server pages");
  }
  get innerHTML() {
    return "";
  }
  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === "id") {
      this.id = str;
      this.ownerDocument._byId.set(str, this);
    } else if (name === "class") {
      this.className = str;
    } else if (name === "type") {
      this.type = str;
    } else if (name === "href") {
      this.href = str;
    }
  }
  getAttribute(name) {
    if (name === "id") return this.id || null;
    if (name === "class") return this.className || null;
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  appendChild(node) {
    this.children.push(node);
    if (node instanceof FakeElement && node.id) {
      this.ownerDocument._byId.set(node.id, node);
    }
    return node;
  }
  replaceChildren(...nodes) {
    this.children = [];
    this._textContent = "";
    for (const n of nodes) this.appendChild(n);
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  async dispatch(type, extraEvent = {}) {
    const list = this.listeners.get(type) ?? [];
    const event = {
      type,
      target: this,
      preventDefault() {},
      ...extraEvent,
    };
    for (const fn of list) {
      await fn(event);
    }
  }
  findAll(predicate, acc = []) {
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        if (predicate(child)) acc.push(child);
        child.findAll(predicate, acc);
      }
    }
    return acc;
  }
}

function createFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    _map: map,
  };
}

function createDomFromHtml(html) {
  const doc = {
    _byId: new Map(),
    _root: null,
    activeElement: null,
    createElement(tag) {
      return new FakeElement(tag, doc);
    },
    createTextNode(text) {
      return { textContent: String(text ?? "") };
    },
    getElementById(id) {
      return doc._byId.get(id) ?? null;
    },
    querySelectorAll(selector) {
      if (selector.startsWith(".")) {
        const cls = selector.slice(1);
        return doc._root.findAll((el) => el.classList.contains(cls));
      }
      return [];
    },
  };
  doc._root = new FakeElement("body", doc);

  const tagRegex = /<([a-zA-Z0-9]+)([^>]*)>/g;
  for (const match of html.matchAll(tagRegex)) {
    const tag = match[1].toLowerCase();
    if (["html", "head", "meta", "title", "link", "style", "script", "body"].includes(tag)) continue;
    const attrs = match[2];
    const el = new FakeElement(tag, doc);
    for (const attrMatch of attrs.matchAll(/([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/g)) {
      el.setAttribute(attrMatch[1], attrMatch[2]);
    }
    doc._root.appendChild(el);
  }
  return doc;
}

function createJsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
  };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function runPageScript(subdir, options = {}) {
  const { html, scriptCode } = loadPublicPage(subdir);
  const document = createDomFromHtml(html);
  const localStorage = createFakeStorage(options.localStorage);
  const sessionStorage = createFakeStorage(options.sessionStorage);
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (options.fetchHandler) {
      return options.fetchHandler(String(url), init);
    }
    return createJsonResponse(200, {});
  };

  let reloaded = false;
  const windowObj = {
    localStorage,
    sessionStorage,
    location: {
      reload() {
        reloaded = true;
      },
    },
  };

  const sandbox = {
    window: windowObj,
    document,
    fetch: fetchImpl,
    URLSearchParams,
    navigator: {},
    console: { warn() {}, error() {}, log() {} },
    Date,
    Number,
    String,
    Array,
    Object,
    Boolean,
    Math,
    RegExp,
    JSON,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
  };
  const compiled = new vm.Script(scriptCode, { filename: `${subdir}/index.html` });
  compiled.runInNewContext(sandbox);

  return {
    html,
    scriptCode,
    document,
    localStorage,
    sessionStorage,
    calls,
    wasReloaded: () => reloaded,
  };
}

describe("booking-server public HTML pages: syntax, XSS safety, auth & 503 resilience", () => {
  let serverInstance = null;
  let tmpDataDir = null;

  before(async () => {
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-public-html-"));
    serverInstance = await createBookingServer({
      jwtSecret: "test-public-html-secret-0123456789abcdef",
      domain: "dentecrm.ru",
      dataDir: tmpDataDir,
      flushIntervalMs: 0,
    });
    for (const [subdir, host] of Object.entries(VHOST_BY_SUBDIR)) {
      const res = await serverInstance.app.inject({
        method: "GET",
        url: "/",
        headers: { host },
      });
      assert.equal(res.statusCode, 200, `GET / for ${host} must return 200`);
      const html = res.body;
      const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
      assert.ok(scriptMatches.length >= 1, `${subdir}/index.html must load an external <script src="/app.js">`);
      const scriptSources = [];
      for (const m of scriptMatches) {
        assert.equal(m[2].trim(), "", `${subdir}/index.html must NOT contain inline <script> bodies (strict script-src 'self')`);
        const srcMatch = /\bsrc\s*=\s*"([^"]+)"/i.exec(m[1]);
        assert.ok(srcMatch && srcMatch[1].startsWith("/"), `${subdir}/index.html script must use a local same-origin src`);
        const jsRes = await serverInstance.app.inject({
          method: "GET",
          url: srcMatch[1],
          headers: { host },
        });
        assert.equal(jsRes.statusCode, 200, `GET ${srcMatch[1]} for ${host} must return 200`);
        assert.match(String(jsRes.headers["content-type"] ?? ""), /javascript/i);
        scriptSources.push(jsRes.body);
      }
      if (subdir === "patient") {
        const swRes = await serverInstance.app.inject({ method: "GET", url: "/sw.js", headers: { host } });
        assert.equal(swRes.statusCode, 200, "GET /sw.js for patient portal must return 200 (fixes decorateReply:false 404)");
        const manifestRes = await serverInstance.app.inject({ method: "GET", url: "/manifest.json", headers: { host } });
        assert.equal(manifestRes.statusCode, 200, "GET /manifest.json for patient portal must return 200");
      }
      servedPages.set(subdir, {
        html,
        scriptCode: scriptSources.join("\n"),
      });
    }
  });

  after(async () => {
    if (serverInstance) {
      await serverInstance.close();
      serverInstance = null;
    }
    if (tmpDataDir) {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
      tmpDataDir = null;
    }
  });

  it("compiles all 3 inline scripts cleanly and enforces clean UI/CSS hygiene", () => {
    for (const subdir of ["booking", "patient", "lab"]) {
      const { html, scriptCode } = loadPublicPage(subdir);
      assert.doesNotThrow(() => new vm.Script(scriptCode, { filename: `${subdir}.js` }));
      assert.equal(scriptCode.includes("innerHTML"), false, `${subdir} must not use innerHTML`);
      assert.equal(html.includes("text-transform: uppercase"), false, `${subdir} must not use uppercase transform`);
      assert.equal(html.includes("maximum-scale=1.0"), false, `${subdir} must not lock viewport zoom`);
      assert.equal(html.includes("interactive-widget=resizes-content"), true, `${subdir} must configure mobile keyboard viewport`);
      assert.equal(html.includes("#0d9488"), true, `${subdir} must use DENTE primary color #0d9488`);
      assert.equal(html.includes("..."), false, `${subdir} must not contain ellipsis placeholders/buttons`);
    }
  });

  it("patient/index.html has zero demo hardcodes, handles 503 honestly, clears token on 401, and blocks XSS", async () => {
    const { html } = loadPublicPage("patient");
    for (const forbidden of [
      "Барабаш",
      "12 500",
      "1 800",
      "98 000",
      "148 000",
      "14 500",
      "043-у",
      "043/у",
      "1234",
      "devCodeHint",
      "Счёт №2026-89",
    ]) {
      assert.equal(html.includes(forbidden), false, `patient/index.html leaked demo string: ${forbidden}`);
    }

    // 1. 503 on /api/portal/data -> shows clinic offline banner with retry and hides fake portal content
    const offlineRun = runPageScript("patient", {
      localStorage: { dente_patient_token: "patient-jwt-token" },
      fetchHandler: async (url, init) => {
        if (url === "/api/portal/data") {
          assert.equal(init.headers?.Authorization, "Bearer patient-jwt-token");
          return createJsonResponse(503, {
            error: "ClinicOffline",
            message: "Нет связи с базой клиники — данные карты временно недоступны.",
          });
        }
        return createJsonResponse(404, {});
      },
    });
    await flushMicrotasks();

    assert.equal(offlineRun.document.getElementById("portalContent").classList.contains("hidden"), true);
    const noticeText = offlineRun.document.getElementById("portalNotice").textContent;
    assert.equal(noticeText.includes("Нет связи с базой клиники"), true);
    assert.equal(noticeText.includes("Повторить"), true);

    // 2. 401 on /api/portal/data -> clears stored token and returns to login screen
    const unauthRun = runPageScript("patient", {
      localStorage: { dente_patient_token: "expired-jwt" },
      fetchHandler: async () => createJsonResponse(401, { message: "Требуется авторизация пациента по SMS-коду." }),
    });
    await flushMicrotasks();

    assert.equal(unauthRun.localStorage.getItem("dente_patient_token"), null);
    assert.equal(unauthRun.document.getElementById("authSection").classList.contains("hidden"), false);
    assert.equal(unauthRun.document.getElementById("portalSection").classList.contains("hidden"), true);

    // 3. 200 OK renders escaped/textContent data safely (XSS payload does not trigger innerHTML)
    const xssPayload = "<img src=x onerror=alert(1)>";
    const okRun = runPageScript("patient", {
      localStorage: { dente_patient_token: "valid-jwt" },
      fetchHandler: async () =>
        createJsonResponse(200, {
          patient: {
            name: `Иван ${xssPayload}`,
            cardNumber: "К-42",
            balanceKopecks: 350000,
            cashbackKopecks: 15000,
          },
          appointments: [
            { title: "Осмотр", doctorName: `Петров ${xssPayload}`, dateTime: "2026-12-28 11:00" },
          ],
          plans: [],
          invoices: [],
        }),
    });
    await flushMicrotasks();

    assert.equal(okRun.document.getElementById("portalContent").classList.contains("hidden"), false);
    assert.equal(okRun.document.getElementById("userNameDisplay").textContent, `Иван ${xssPayload}`);
    assert.equal(okRun.document.getElementById("userBalanceDisplay").textContent.includes("3"), true);
    assert.equal(okRun.document.getElementById("tabAppointments").textContent.includes(xssPayload), true);
    assert.equal(okRun.document.getElementById("tabPlans").textContent.includes("Планов лечения пока нет"), true);
    assert.equal(okRun.document.getElementById("tabInvoices").textContent.includes("Счетов пока нет"), true);
  });

  it("lab/index.html stores token in sessionStorage, sends Authorization Bearer on GET/PATCH, and handles 401/503 + rollback", async () => {
    const xssOrderId = "LAB-101";
    const xssDoctor = "<script>evil()</script>Сидоров";
    let patchStatusCode = 503;
    const seenAuthHeaders = [];

    const run = runPageScript("lab", {
      fetchHandler: async (url, init) => {
        seenAuthHeaders.push({ method: init.method || "GET", url, auth: init.headers?.Authorization });
        if (url === "/api/lab/orders") {
          if (init.headers?.Authorization !== "Bearer secret-lab-token") {
            return createJsonResponse(401, { message: "Требуется авторизация зуботехнической лаборатории." });
          }
          return createJsonResponse(200, {
            orders: [
              {
                id: xssOrderId,
                patientCode: "P-09",
                deadline: "2026-12-30",
                doctorName: xssDoctor,
                teeth: "16",
                type: "Коронка цирконий",
                color: "A2",
                status: "modeling",
              },
            ],
          });
        }
        if (url === `/api/lab/orders/${encodeURIComponent(xssOrderId)}` && init.method === "PATCH") {
          if (patchStatusCode === 503) {
            return createJsonResponse(503, { message: "Нет связи с базой клиники — статус наряда не сохранён." });
          }
          return createJsonResponse(200, { success: true });
        }
        return createJsonResponse(404, {});
      },
    });
    await flushMicrotasks();

    // Without token: stays on auth screen, makes 0 unauthenticated API calls
    assert.equal(seenAuthHeaders.length, 0);
    assert.equal(run.document.getElementById("authSection").classList.contains("hidden"), false);

    // Submit token -> saved strictly to sessionStorage (not localStorage)
    run.document.getElementById("labTokenInput").value = "secret-lab-token";
    await run.document.getElementById("authForm").dispatch("submit");
    await flushMicrotasks();

    assert.equal(run.sessionStorage.getItem("dente_lab_token"), "secret-lab-token");
    assert.equal(run.localStorage.getItem("dente_lab_token"), null);
    assert.equal(seenAuthHeaders[0]?.auth, "Bearer secret-lab-token");
    assert.equal(run.document.getElementById("portalSection").classList.contains("hidden"), false);
    assert.equal(run.document.getElementById("ordersList").textContent.includes(xssDoctor), true);

    // Trigger PATCH with 503 -> must send Bearer header AND rollback select to previous status "modeling"
    const selects = run.document.querySelectorAll(".status-select");
    assert.equal(selects.length, 1);
    const statusSelect = selects[0];
    assert.equal(statusSelect.children.length, 8, "Lab status dropdown must support all 8 server.js statuses");
    statusSelect.value = "ready";
    await statusSelect.dispatch("change");
    await flushMicrotasks();

    assert.equal(seenAuthHeaders[1]?.method, "PATCH");
    assert.equal(seenAuthHeaders[1]?.auth, "Bearer secret-lab-token");
    assert.equal(statusSelect.value, "modeling", "Select must rollback to previous confirmed status on 503");
    assert.equal(
      run.document.getElementById("portalNotice").textContent.includes("статус наряда не сохранён"),
      true,
    );

    // Logout clears sessionStorage and returns to auth screen
    await run.document.getElementById("logoutBtn").dispatch("click");
    assert.equal(run.sessionStorage.getItem("dente_lab_token"), null);
    assert.equal(run.document.getElementById("authSection").classList.contains("hidden"), false);

    // 401 on GET clears invalid token and shows auth form
    const badAuthRun = runPageScript("lab", {
      sessionStorage: { dente_lab_token: "bad-token" },
      fetchHandler: async () => createJsonResponse(401, { message: "Неверный токен лаборатории." }),
    });
    await flushMicrotasks();
    assert.equal(badAuthRun.sessionStorage.getItem("dente_lab_token"), null);
    assert.equal(badAuthRun.document.getElementById("authSection").classList.contains("hidden"), false);
    assert.equal(badAuthRun.document.getElementById("authNotice").textContent.includes("Неверный токен"), true);
  });

  it("booking/index.html blocks DOM XSS and allows night-queue booking when /api/booking/slots returns 503", async () => {
    const xssName = "<img src=x onerror=alert(1)>Орлов А.В.";
    let submittedPayload = null;

    const run = runPageScript("booking", {
      fetchHandler: async (url, init) => {
        if (url === "/api/booking/clinic") {
          return createJsonResponse(200, {
            name: "Клиника Улыбка",
            phone: "+7 (495) 555-01-99",
            address: "ул. Мира, 10",
            workHours: "09:00–21:00",
            countryCode: "RU",
            locale: "ru-RU",
          });
        }
        if (url === "/api/booking/doctors") {
          return createJsonResponse(200, [
            { id: "doc-1", name: xssName, specialty: "Терапевт", experienceYears: 8 },
          ]);
        }
        if (url.startsWith("/api/booking/slots")) {
          return createJsonResponse(503, {
            error: "ClinicOffline",
            message: "Расписание клиники временно недоступно — выберите день и оставьте заявку или позвоните в клинику.",
          });
        }
        if (url === "/api/booking/book" && init.method === "POST") {
          submittedPayload = JSON.parse(init.body);
          return createJsonResponse(200, {
            success: true,
            bookingId: "DNT-20261226-123456",
            status: "queued",
            message: "Заявка принята в ночную очередь.",
          });
        }
        return createJsonResponse(404, {});
      },
    });
    await flushMicrotasks();

    // XSS doctor name rendered via textContent without innerHTML
    assert.equal(run.document.getElementById("doctorsList").textContent.includes(xssName), true);
    assert.equal(run.document.getElementById("clinicPhoneLink").href, "tel:+74955550199");

    // 503 fallback exposes offline time picker + clinic phone + non-blocked CTA
    assert.equal(run.document.getElementById("offlineTimeBox").classList.contains("hidden"), false);
    assert.equal(
      run.document.getElementById("slotsNotice").textContent.includes("Расписание клиники временно недоступно"),
      true,
    );

    // Phone formatter handles raw 10-digit input starting with 9 for RU clinic
    const phoneInput = run.document.getElementById("patientPhone");
    phoneInput.value = "9991234567";
    await phoneInput.dispatch("input");
    assert.equal(phoneInput.value, "+7 (999) 123-45-67");

    // 503 offline picker must NOT silently preselect "10:00"
    run.document.getElementById("patientName").value = "Анна Смирнова";
    const presetSlotBtn = run.document.getElementById("offlinePresetSlots").findAll((el) => el.getAttribute("data-time") === "14:00")[0];
    assert.ok(presetSlotBtn, "Offline preset slot 14:00 must exist");
    await run.document.getElementById("contactForm").dispatch("submit");
    await flushMicrotasks();
    assert.equal(submittedPayload, null, "Submit without choosing time must show notice instead of auto-booking 10:00");
    assert.equal(run.document.getElementById("formNotice").classList.contains("hidden"), false);

    await presetSlotBtn.dispatch("click");
    await run.document.getElementById("contactForm").dispatch("submit");
    await flushMicrotasks();

    assert.ok(submittedPayload, "Booking must be submitted to /api/booking/book even when slots returned 503");
    assert.equal(submittedPayload.patientName, "Анна Смирнова");
    assert.equal(submittedPayload.doctorId, "doc-1");
    assert.equal(submittedPayload.time, "14:00");
    assert.equal(run.document.getElementById("successView").classList.contains("hidden"), false);
    assert.equal(run.document.getElementById("bookedIdDisplay").textContent, "DNT-20261226-123456");

    // Clicking #newBookingBtn must NOT throw ReferenceError (clearNotice) and must reset notices/view
    await run.document.getElementById("newBookingBtn").dispatch("click");
    await flushMicrotasks();
    assert.equal(run.document.getElementById("successView").classList.contains("hidden"), true);
    assert.equal(run.document.getElementById("bookingForm").classList.contains("hidden"), false);
    assert.equal(run.document.getElementById("formNotice").classList.contains("hidden"), true);
  });

  it("booking/index.html getDaysList uses clinicInfo.timezone (20:00 MSK = next day in Asia/Vladivostok) and sw.js skips /api/* PHI", async () => {
    const RealDate = Date;
    const FixedInstant = new RealDate("2026-12-31T17:00:00.000Z"); // 20:00 MSK (Dec 31), 03:00 VVO (Jan 1 2027)
    function FakeDate(...args) {
      if (args.length === 0) return new RealDate(FixedInstant.getTime());
      return new RealDate(...args);
    }
    FakeDate.UTC = RealDate.UTC.bind(RealDate);
    FakeDate.parse = RealDate.parse.bind(RealDate);
    FakeDate.now = () => FixedInstant.getTime();
    FakeDate.prototype = RealDate.prototype;

    const origDate = globalThis.Date;
    globalThis.Date = FakeDate;
    try {
      const vvoRun = runPageScript("booking", {
        fetchHandler: async (url) => {
          if (url === "/api/booking/clinic") {
            return createJsonResponse(200, {
              name: "Клиника Владивосток",
              timezone: "Asia/Vladivostok",
            });
          }
          if (url === "/api/booking/doctors") return createJsonResponse(200, []);
          return createJsonResponse(200, { slots: [] });
        },
      });
      await flushMicrotasks();
      const firstDateChip = vvoRun.document.getElementById("datesContainer").children[0];
      assert.ok(firstDateChip, "Date chips must render");
      assert.equal(firstDateChip.getAttribute("data-date"), "2027-01-01");
    } finally {
      globalThis.Date = origDate;
    }

    // Verify patient/sw.js NEVER caches /api/portal/data PHI
    const swCode = fs.readFileSync(new URL("./public/patient/sw.js", import.meta.url), "utf8");
    const handlers = new Map();
    const putCalls = [];
    const deletedKeys = [];
    const fakeCache = {
      async addAll() {},
      async put(req) { putCalls.push(req.url); },
      async keys() { return [{ url: "https://my.dentecrm.ru/api/portal/data" }, { url: "https://my.dentecrm.ru/" }]; },
      async delete(req) { deletedKeys.push(typeof req === "string" ? req : req.url); },
    };
    const swSandbox = {
      URL,
      self: {
        location: { origin: "https://my.dentecrm.ru" },
        skipWaiting() {},
        clients: { claim() {} },
        addEventListener(name, fn) { handlers.set(name, fn); },
      },
      caches: {
        async open() { return fakeCache; },
        async keys() { return ["dente-patient-cache-v1", "dente-patient-cache-v2"]; },
        async delete(k) { deletedKeys.push(k); },
        async match() { return null; },
      },
      fetch: async (req) => ({ ok: true, type: "basic", clone() { return { url: req.url }; } }),
    };
    new vm.Script(swCode, { filename: "patient/sw.js" }).runInNewContext(swSandbox);

    let apiResponded = false;
    await handlers.get("fetch")({
      request: { method: "GET", url: "https://my.dentecrm.ru/api/portal/data" },
      respondWith() { apiResponded = true; },
    });
    assert.equal(apiResponded, false, "sw.js must NOT intercept/cache /api/portal/data");
    assert.equal(putCalls.length, 0);

    let activatePromise = null;
    handlers.get("activate")({ waitUntil(p) { activatePromise = p; } });
    await activatePromise;
    assert.equal(deletedKeys.includes("dente-patient-cache-v1"), true, "sw.js activate must purge old v1 cache");
    assert.equal(deletedKeys.includes("https://my.dentecrm.ru/api/portal/data"), true, "sw.js activate must purge /api/* entries");
  });

  it("Batch623 F-14: booking/app.js & patient/app.js preserve international E.164 (8..15), format JPY/UZS/RUB/KWD via Intl, and localize days without Europe/Moscow fallback", async () => {
    const RealDate = Date;
    const FixedInstant = new RealDate("2026-12-31T22:00:00.000Z"); // UTC=Dec 31, Berlin=Dec 31 23:00, Tokyo=Jan 1 07:00
    function FakeDate(...args) {
      if (args.length === 0) return new RealDate(FixedInstant.getTime());
      return new RealDate(...args);
    }
    FakeDate.UTC = RealDate.UTC.bind(RealDate);
    FakeDate.parse = RealDate.parse.bind(RealDate);
    FakeDate.now = () => FixedInstant.getTime();
    FakeDate.prototype = RealDate.prototype;

    const origDate = globalThis.Date;
    globalThis.Date = FakeDate;
    try {
      let capturedBookingBody = null;
      const intlBooking = runPageScript("booking", {
        fetchHandler: async (url, init) => {
          if (url === "/api/booking/clinic") {
            return createJsonResponse(200, {
              name: "Berlin Dental",
              countryCode: "DE",
              locale: "en-US",
            });
          }
          if (url === "/api/booking/doctors") {
            return createJsonResponse(200, [
              { id: "doc-de", name: "Dr. Weber", specialty: "Dentist" },
            ]);
          }
          if (url.startsWith("/api/booking/slots")) {
            return createJsonResponse(200, ["10:00"]);
          }
          if (url === "/api/booking/book" && init.method === "POST") {
            capturedBookingBody = JSON.parse(init.body);
            return createJsonResponse(200, { success: true, bookingId: "DNT-INTL-1" });
          }
          return createJsonResponse(404, {});
        },
      });
      await flushMicrotasks();

      const phoneEl = intlBooking.document.getElementById("patientPhone");
      assert.equal(phoneEl.placeholder, "+ код страны и номер");

      // Non-RU phones MUST preserve leading + and country code (never rewrite to +7 ()
      for (const sample of ["+998901234567", "+9715012345", "+4915123456789", "+37612345", "+79991234567"]) {
        phoneEl.value = sample;
        await phoneEl.dispatch("input");
        assert.equal(phoneEl.value, sample, `Non-RU booking widget must keep ${sample} intact`);
      }

      // First date chip uses English relative label from Intl (not hardcoded Russian "Сегодня")
      const firstDayName = intlBooking.document.getElementById("datesContainer").children[0].children[0].textContent;
      assert.equal(firstDayName, "Today");

      // Too-short 7-digit E.164 (+1234567) must be rejected on client before POST
      intlBooking.document.getElementById("patientName").value = "Max Mustermann";
      const slotBtn = intlBooking.document.getElementById("slotsContainer").children[0];
      await slotBtn.dispatch("click");
      phoneEl.value = "+1234567";
      await intlBooking.document.getElementById("contactForm").dispatch("submit");
      await flushMicrotasks();
      assert.equal(capturedBookingBody, null, "7-digit +1234567 must be rejected");
      assert.equal(intlBooking.document.getElementById("formNotice").classList.contains("hidden"), false);

      // Valid 8-digit E.164 (+37612345) must pass client check and submit verbatim
      phoneEl.value = "+37612345";
      await intlBooking.document.getElementById("contactForm").dispatch("submit");
      await flushMicrotasks();
      assert.ok(capturedBookingBody, "8-digit +37612345 must submit");
      assert.equal(capturedBookingBody.phone, "+37612345");
      assert.equal(intlBooking.scriptCode.includes("Europe/Moscow"), false, "booking/app.js must not hardcode Europe/Moscow");
    } finally {
      globalThis.Date = origDate;
    }

    // Patient portal: verify E.164 input + JPY (0 decimals), UZS (0 decimals), KWD (3 decimals), RUB (2 decimals)
    const moneyCases = [
      { currencyCode: "JPY", minorDigits: 0, locale: "ja-JP", balanceMinor: 1500, cashbackMinor: 250, invMinor: 5000, expectBalRe: /1,500/, expectNoDot: true },
      { currencyCode: "JPY", minorDigits: null, locale: "ja-JP", balanceMinor: 2500, cashbackMinor: 0, invMinor: 7000, expectBalRe: /2,500/, expectNoDot: true },
      { currencyCode: "UZS", minorDigits: 0, locale: "en-US", balanceMinor: 250000, cashbackMinor: 0, invMinor: 120000, expectBalRe: /250,000/, expectNoDot: true },
      { currencyCode: "KWD", minorDigits: 3, locale: "en-US", balanceMinor: 12345, cashbackMinor: 1000, invMinor: 25050, expectBalRe: /12\.345/, expectInvRe: /25\.050/ },
      { currencyCode: "KWD", minorDigits: null, locale: "en-US", balanceMinor: 12345, cashbackMinor: 0, invMinor: 25050, expectBalRe: /12\.345/, expectInvRe: /25\.050/ },
      { currencyCode: "RUB", minorDigits: 2, locale: "ru-RU", balanceMinor: 350050, cashbackMinor: 15000, invMinor: 100000, expectBalRe: /3[\s\u00a0]500,50/ },
    ];
    for (const tc of moneyCases) {
      const portalRun = runPageScript("patient", {
        localStorage: { dente_patient_token: "intl-jwt" },
        fetchHandler: async (url) => {
          if (url === "/api/portal/data") {
            return createJsonResponse(200, {
              clinic: {
                currencyCode: tc.currencyCode,
                minorDigits: tc.minorDigits,
                locale: tc.locale,
                countryCode: tc.currencyCode === "RUB" ? "RU" : "AE",
              },
              patient: {
                name: "Test Patient",
                balanceMinor: tc.balanceMinor,
                cashbackMinor: tc.cashbackMinor,
              },
              appointments: [],
              plans: [],
              invoices: [{ number: "101", amountMinor: tc.invMinor, status: "paid" }],
            });
          }
          return createJsonResponse(404, {});
        },
      });
      await flushMicrotasks();

      const balText = portalRun.document.getElementById("userBalanceDisplay").textContent;
      assert.match(balText, tc.expectBalRe, `${tc.currencyCode} balance format mismatch: ${balText}`);
      if (tc.expectNoDot) {
        assert.equal(/[.,]\d{2}(?:\D|$)/.test(balText), false, `${tc.currencyCode} must not show 2 decimals: ${balText}`);
      }
      if (tc.expectInvRe) {
        const invText = portalRun.document.getElementById("tabInvoices").textContent;
        assert.match(invText, tc.expectInvRe, `${tc.currencyCode} invoice format mismatch: ${invText}`);
      }

      const loginPhone = portalRun.document.getElementById("loginPhone");
      loginPhone.value = "+9715012345";
      await loginPhone.dispatch("input");
      assert.equal(loginPhone.value, "+9715012345");
    }

    // Patient portal OTP validation: reject 7 digits, accept 8-digit E.164
    let otpCalls = 0;
    const otpRun = runPageScript("patient", {
      fetchHandler: async (url) => {
        if (url === "/api/portal/auth/request-otp") {
          otpCalls += 1;
          return createJsonResponse(200, { success: true, message: "sent" });
        }
        return createJsonResponse(404, {});
      },
    });
    await flushMicrotasks();
    const loginPhone = otpRun.document.getElementById("loginPhone");
    loginPhone.value = "+1234567";
    await loginPhone.dispatch("input");
    await otpRun.document.getElementById("phoneStep").dispatch("submit");
    await flushMicrotasks();
    assert.equal(otpCalls, 0, "patient/app.js must reject 7-digit +1234567");

    loginPhone.value = "+37612345";
    await loginPhone.dispatch("input");
    assert.equal(loginPhone.value, "+37612345");
    await otpRun.document.getElementById("phoneStep").dispatch("submit");
    await flushMicrotasks();
    assert.equal(otpCalls, 1, "patient/app.js must accept 8-digit +37612345");
  });
});
