(function () {
  const STORAGE_KEY = "dente_patient_token";
  let authToken = safeGetStorage(STORAGE_KEY);
  let activeTab = "appointments";
  let isBusy = false;
  let portalClinicConfig = {
    currencyCode: "",
    minorDigits: null,
    locale: "",
    countryCode: "",
    phonePlaceholder: ""
  };

  function safeGetStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (err) {
      console.warn("[PatientPortal] Storage read failed:", err);
      return null;
    }
  }

  function safeSetStorage(key, value) {
    try {
      if (value === null) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, value);
      }
    } catch (err) {
      console.warn("[PatientPortal] Storage write failed:", err);
    }
  }

  function formatRuSevenMask(digitsAfterSeven) {
    const national = digitsAfterSeven.slice(0, 10);
    if (!national) return "+7";
    let out = "+7 (" + national.slice(0, 3);
    if (national.length > 3) out += ") " + national.slice(3, 6);
    if (national.length > 6) out += "-" + national.slice(6, 8);
    if (national.length > 8) out += "-" + national.slice(8, 10);
    return out;
  }

  function formatPhoneInput(rawValue, countryCode) {
    const trimmed = String(rawValue || "").trim();
    if (!trimmed) return "";
    const hasExplicitPlus = trimmed.startsWith("+");
    const digits = trimmed.replace(/\D/g, "");
    const cc = String(countryCode || "").trim().toUpperCase();
    const isRuOrKzClinic = cc === "RU" || cc === "KZ";

    if (hasExplicitPlus) {
      if (!digits) return "+";
      if (digits.startsWith("7") && isRuOrKzClinic) {
        return formatRuSevenMask(digits.slice(1));
      }
      return "+" + digits.slice(0, 15);
    }

    if (!digits) return "";
    if (isRuOrKzClinic && (digits.startsWith("8") || digits.startsWith("7"))) {
      return formatRuSevenMask(digits.slice(1));
    }
    if (isRuOrKzClinic && digits.startsWith("9") && digits.length <= 10) {
      return formatRuSevenMask(digits);
    }
    return digits.slice(0, 15);
  }

  function isValidPhoneInput(rawValue) {
    const trimmed = String(rawValue || "").trim();
    const digits = trimmed.replace(/\D/g, "");
    if (trimmed.startsWith("+")) {
      return /^[1-9]\d{7,14}$/.test(digits);
    }
    return /^[1-9]\d{9,14}$/.test(digits);
  }

  function resolvePortalLocale(overrideLocale) {
    if (typeof overrideLocale === "string" && overrideLocale.trim()) return overrideLocale.trim();
    if (portalClinicConfig.locale) return portalClinicConfig.locale;
    if (typeof document !== "undefined" && document.documentElement && document.documentElement.lang) {
      return document.documentElement.lang.trim();
    }
    if (typeof navigator !== "undefined" && navigator.language) {
      return navigator.language.trim();
    }
    return "en-US";
  }

  function resolveCurrencyMinorDigits(currencyCode, explicitDigits) {
    if (explicitDigits === 0 || explicitDigits === 2 || explicitDigits === 3) {
      return explicitDigits;
    }
    if (currencyCode) {
      try {
        const resolved = new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: currencyCode
        }).resolvedOptions().maximumFractionDigits;
        if (resolved === 0 || resolved === 2 || resolved === 3) {
          return resolved;
        }
      } catch (err) {
        console.warn("[PatientPortal] Invalid currency code for minor digits:", currencyCode, err);
      }
    }
    return 2;
  }

  function parseIntegerMinorToBigInt(value) {
    if (typeof value === "bigint") return value;
    if (typeof value === "number" && Number.isFinite(value) && Number.isInteger(value)) {
      return BigInt(value);
    }
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (/^-?\d+$/.test(trimmed)) return BigInt(trimmed);
    }
    return null;
  }

  function formatBigIntMinorWithIntl(minorBigInt, locale, currencyCode, minorDigits) {
    const isNegative = minorBigInt < 0n;
    const absMinor = isNegative ? -minorBigInt : minorBigInt;
    const divisorNum = 10 ** minorDigits;
    const divisor = BigInt(divisorNum);
    const whole = absMinor / divisor;
    const frac = absMinor % divisor;
    const hasFrac = frac > 0n;
    const minFrac = minorDigits === 3 ? 3 : (hasFrac ? minorDigits : 0);
    const maxFrac = minorDigits;

    let formatter = null;
    try {
      formatter = currencyCode
        ? new Intl.NumberFormat(locale, {
            style: "currency",
            currency: currencyCode,
            minimumFractionDigits: minFrac,
            maximumFractionDigits: maxFrac
          })
        : new Intl.NumberFormat(locale, {
            minimumFractionDigits: minFrac,
            maximumFractionDigits: maxFrac
          });
    } catch (err) {
      console.warn("[PatientPortal] Intl.NumberFormat failed, using fallback:", locale, currencyCode, err);
      formatter = new Intl.NumberFormat("en-US", {
        minimumFractionDigits: minFrac,
        maximumFractionDigits: maxFrac
      });
    }

    if (absMinor <= BigInt(Number.MAX_SAFE_INTEGER)) {
      const numericMajor = minorDigits === 0
        ? Number(isNegative ? -absMinor : absMinor)
        : Number(isNegative ? -absMinor : absMinor) / divisorNum;
      return formatter.format(numericMajor === 0 ? 0 : numericMajor);
    }

    const intFmt = new Intl.NumberFormat(locale, { useGrouping: true });
    const wholeText = intFmt.format(isNegative ? -whole : whole).replace(/^-/, "");
    const fracText = maxFrac > 0 ? String(frac).padStart(maxFrac, "0") : "";
    const parts = formatter.formatToParts(isNegative ? -1 : 1);
    let out = "";
    for (const part of parts) {
      if (part.type === "integer") out += wholeText;
      else if (part.type === "fraction") out += fracText;
      else out += part.value;
    }
    return out;
  }

  function formatPortalMoney(majorValue, minorValue, moneyMeta, isLegacyRubField) {
    const rawCode = (moneyMeta && typeof moneyMeta.currencyCode === "string" && moneyMeta.currencyCode.trim())
      || portalClinicConfig.currencyCode
      || (isLegacyRubField ? "RUB" : "");
    const currencyCode = rawCode ? rawCode.trim().toUpperCase() : "";
    const explicitDigits = moneyMeta && (moneyMeta.minorDigits === 0 || moneyMeta.minorDigits === 2 || moneyMeta.minorDigits === 3)
      ? moneyMeta.minorDigits
      : portalClinicConfig.minorDigits;
    const minorDigits = resolveCurrencyMinorDigits(currencyCode, explicitDigits);
    const locale = resolvePortalLocale(moneyMeta && moneyMeta.locale);

    const minorBigInt = parseIntegerMinorToBigInt(minorValue);
    if (minorBigInt !== null) {
      return formatBigIntMinorWithIntl(minorBigInt, locale, currencyCode, minorDigits);
    }
    if (typeof majorValue === "number" && Number.isFinite(majorValue)) {
      const hasFrac = Math.abs(majorValue - Math.trunc(majorValue)) > 1e-9;
      const minFrac = minorDigits === 3 ? 3 : (hasFrac ? minorDigits : 0);
      try {
        const fmt = currencyCode
          ? new Intl.NumberFormat(locale, {
              style: "currency",
              currency: currencyCode,
              minimumFractionDigits: minFrac,
              maximumFractionDigits: minorDigits
            })
          : new Intl.NumberFormat(locale, {
              minimumFractionDigits: minFrac,
              maximumFractionDigits: minorDigits
            });
        return fmt.format(majorValue === 0 ? 0 : majorValue);
      } catch (err) {
        console.warn("[PatientPortal] Major money format failed:", locale, currencyCode, err);
        return new Intl.NumberFormat("en-US", {
          minimumFractionDigits: minFrac,
          maximumFractionDigits: minorDigits
        }).format(majorValue);
      }
    }
    return "—";
  }

  function applyClinicMoneyConfig(data) {
    const src = (data && typeof data.clinic === "object" && data.clinic)
      || (data && typeof data.clinicInfo === "object" && data.clinicInfo)
      || data
      || {};
    const cc = typeof src.currencyCode === "string" ? src.currencyCode.trim().toUpperCase()
      : (data && typeof data.currencyCode === "string" ? data.currencyCode.trim().toUpperCase() : "");
    const rawDigits = src.minorDigits !== undefined ? src.minorDigits : (data ? data.minorDigits : null);
    const minorDigits = (rawDigits === 0 || rawDigits === 2 || rawDigits === 3) ? rawDigits : null;
    const locale = typeof src.locale === "string" ? src.locale.trim()
      : (data && typeof data.locale === "string" ? data.locale.trim() : "");
    const countryCode = typeof src.countryCode === "string" ? src.countryCode.trim().toUpperCase()
      : (data && typeof data.countryCode === "string" ? data.countryCode.trim().toUpperCase() : "");
    const phonePlaceholder = typeof src.phonePlaceholder === "string" ? src.phonePlaceholder.trim() : "";

    portalClinicConfig = { currencyCode: cc, minorDigits, locale, countryCode, phonePlaceholder };
    const phoneEl = document.getElementById("loginPhone");
    if (phoneEl) {
      if (phonePlaceholder) {
        phoneEl.placeholder = phonePlaceholder;
      } else if (countryCode === "RU" || countryCode === "KZ") {
        phoneEl.placeholder = "+7 999 123-45-67";
      } else {
        phoneEl.placeholder = "+ код страны и номер";
      }
    }
  }

  async function readJsonSafe(res) {
    try {
      return await res.json();
    } catch (err) {
      console.warn("[PatientPortal] Non-JSON response:", err);
      return null;
    }
  }

  function showNotice(el, message, variant, retryHandler) {
    el.className = "notice " + variant;
    el.replaceChildren();
    const text = document.createElement("div");
    text.textContent = message;
    el.appendChild(text);
    if (typeof retryHandler === "function") {
      const actions = document.createElement("div");
      actions.className = "notice-actions";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "secondary-btn";
      retryBtn.textContent = "Повторить";
      retryBtn.addEventListener("click", retryHandler);
      actions.appendChild(retryBtn);
      el.appendChild(actions);
    }
  }

  function hideNotice(el) {
    el.className = "notice hidden";
    el.replaceChildren();
  }

  function createEmptyState(title, description) {
    const box = document.createElement("div");
    box.className = "empty-state";
    const h = document.createElement("div");
    h.className = "empty-title";
    h.textContent = title;
    const p = document.createElement("div");
    p.textContent = description;
    box.appendChild(h);
    box.appendChild(p);
    return box;
  }

  function renderAppointments(items) {
    const container = document.getElementById("tabAppointments");
    container.replaceChildren();
    if (!Array.isArray(items) || items.length === 0) {
      container.appendChild(
        createEmptyState(
          "Записей пока нет",
          "Здесь появятся ваши предстоящие и прошедшие приёмы в клинике."
        )
      );
      return;
    }
    for (const item of items) {
      const card = document.createElement("article");
      card.className = "item-card";

      const header = document.createElement("div");
      header.className = "item-header";
      const title = document.createElement("div");
      title.className = "item-title";
      title.textContent = item.title || item.serviceName || "Приём в клинике";
      header.appendChild(title);

      if (item.statusLabel || item.status) {
        const badge = document.createElement("span");
        badge.className = "item-badge";
        badge.textContent = String(item.statusLabel || item.status);
        header.appendChild(badge);
      }
      card.appendChild(header);

      if (item.dateTime || item.date) {
        const row = document.createElement("div");
        row.className = "item-row";
        row.textContent = "Время: " + String(item.dateTime || item.date);
        card.appendChild(row);
      }
      if (item.doctorName) {
        const row = document.createElement("div");
        row.className = "item-row";
        row.textContent = "Врач: " + String(item.doctorName);
        card.appendChild(row);
      }
      if (item.cabinet || item.chairName) {
        const row = document.createElement("div");
        row.className = "item-row";
        row.textContent = "Кабинет: " + String(item.cabinet || item.chairName);
        card.appendChild(row);
      }
      container.appendChild(card);
    }
  }

  function renderPlans(items) {
    const container = document.getElementById("tabPlans");
    container.replaceChildren();
    if (!Array.isArray(items) || items.length === 0) {
      container.appendChild(
        createEmptyState(
          "Планов лечения пока нет",
          "После осмотра врач добавит согласованный план лечения, и он появится здесь."
        )
      );
      return;
    }
    for (const plan of items) {
      const card = document.createElement("article");
      card.className = "item-card";

      const header = document.createElement("div");
      header.className = "item-header";
      const title = document.createElement("div");
      title.className = "item-title";
      title.textContent = plan.title || "План лечения";
      header.appendChild(title);
      if (plan.statusLabel || plan.status) {
        const badge = document.createElement("span");
        badge.className = "item-badge";
        badge.textContent = String(plan.statusLabel || plan.status);
        header.appendChild(badge);
      }
      card.appendChild(header);

      const progress = typeof plan.progressPercent === "number"
        ? Math.max(0, Math.min(100, plan.progressPercent))
        : null;
      if (progress !== null) {
        const bg = document.createElement("div");
        bg.className = "progress-bar-bg";
        const fill = document.createElement("div");
        fill.className = "progress-bar-fill";
        fill.style.width = progress + "%";
        bg.appendChild(fill);
        card.appendChild(bg);
      }

      if (
        plan.totalMinor !== undefined ||
        plan.totalRub !== undefined ||
        plan.totalKopecks !== undefined
      ) {
        const row = document.createElement("div");
        row.className = "item-row";
        const paidHasLegacy = plan.paidMinor === undefined && (plan.paidKopecks !== undefined || plan.paidRub !== undefined);
        const totalHasLegacy = plan.totalMinor === undefined && (plan.totalKopecks !== undefined || plan.totalRub !== undefined);
        const paidText = formatPortalMoney(
          plan.paidMajor !== undefined ? plan.paidMajor : plan.paidRub,
          plan.paidMinor !== undefined ? plan.paidMinor : plan.paidKopecks,
          plan,
          paidHasLegacy
        );
        const totalText = formatPortalMoney(
          plan.totalMajor !== undefined ? plan.totalMajor : plan.totalRub,
          plan.totalMinor !== undefined ? plan.totalMinor : plan.totalKopecks,
          plan,
          totalHasLegacy
        );
        row.textContent = "Оплачено: " + paidText + " · Итого: " + totalText;
        card.appendChild(row);
      }

      if (Array.isArray(plan.steps) && plan.steps.length > 0) {
        const ul = document.createElement("ul");
        ul.className = "plan-steps";
        for (const step of plan.steps) {
          const li = document.createElement("li");
          li.textContent = typeof step === "string" ? step : String(step.title || "");
          if (li.textContent) ul.appendChild(li);
        }
        if (ul.childElementCount > 0) card.appendChild(ul);
      }
      container.appendChild(card);
    }
  }

  function renderInvoices(items) {
    const container = document.getElementById("tabInvoices");
    container.replaceChildren();
    if (!Array.isArray(items) || items.length === 0) {
      container.appendChild(
        createEmptyState(
          "Счетов пока нет",
          "Здесь отображаются выставленные счета и оплаты по вашим приёмам."
        )
      );
      return;
    }
    for (const inv of items) {
      const card = document.createElement("article");
      card.className = "item-card";

      const header = document.createElement("div");
      header.className = "item-header";
      const title = document.createElement("div");
      title.className = "item-title";
      title.textContent = inv.number ? "Счёт №" + String(inv.number) : "Счёт на оплату";
      header.appendChild(title);
      if (inv.statusLabel || inv.status) {
        const badge = document.createElement("span");
        badge.className = "item-badge";
        badge.textContent = String(inv.statusLabel || inv.status);
        header.appendChild(badge);
      }
      card.appendChild(header);

      const row = document.createElement("div");
      row.className = "item-row";
      const sumSpan = document.createElement("span");
      sumSpan.className = "item-money";
      const invHasLegacy = inv.amountMinor === undefined && (inv.amountKopecks !== undefined || inv.amountRub !== undefined);
      sumSpan.textContent = formatPortalMoney(
        inv.amountMajor !== undefined ? inv.amountMajor : inv.amountRub,
        inv.amountMinor !== undefined ? inv.amountMinor : inv.amountKopecks,
        inv,
        invHasLegacy
      );
      row.appendChild(document.createTextNode("Сумма: "));
      row.appendChild(sumSpan);
      if (inv.date) {
        row.appendChild(document.createTextNode(" · Дата: " + String(inv.date)));
      }
      card.appendChild(row);
      container.appendChild(card);
    }
  }

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === tab);
    });
    document.getElementById("tabAppointments").classList.toggle("hidden", tab !== "appointments");
    document.getElementById("tabPlans").classList.toggle("hidden", tab !== "plans");
    document.getElementById("tabInvoices").classList.toggle("hidden", tab !== "invoices");
  }

  function resetToAuth(noticeMessage) {
    authToken = null;
    safeSetStorage(STORAGE_KEY, null);
    document.getElementById("authSection").classList.remove("hidden");
    document.getElementById("portalSection").classList.add("hidden");
    document.getElementById("logoutBtn").classList.add("hidden");
    document.getElementById("portalContent").classList.add("hidden");
    document.getElementById("portalLoadingCard").classList.add("hidden");
    document.getElementById("phoneStep").classList.remove("hidden");
    document.getElementById("codeStep").classList.add("hidden");
    document.getElementById("loginOtp").value = "";
    hideNotice(document.getElementById("portalNotice"));
    if (noticeMessage) {
      showNotice(document.getElementById("authNotice"), noticeMessage, "notice-warning");
    } else {
      hideNotice(document.getElementById("authNotice"));
    }
  }

  function checkAuth() {
    if (authToken) {
      document.getElementById("authSection").classList.add("hidden");
      document.getElementById("portalSection").classList.remove("hidden");
      document.getElementById("logoutBtn").classList.remove("hidden");
      loadPortalData();
    } else {
      resetToAuth("");
    }
  }

  async function sendOtp() {
    if (isBusy) return;
    const phoneInput = document.getElementById("loginPhone");
    const phone = phoneInput.value.trim();
    const noticeEl = document.getElementById("authNotice");
    if (!isValidPhoneInput(phone)) {
      showNotice(noticeEl, "Проверьте номер телефона: укажите от 8 до 15 цифр с кодом страны, начиная с «+».", "notice-error");
      return;
    }
    hideNotice(noticeEl);
    isBusy = true;
    const btn = document.getElementById("sendOtpBtn");
    btn.textContent = "Отправляем код";
    try {
      const res = await fetch("/api/portal/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone })
      });
      const data = await readJsonSafe(res);
      if (res.ok && data && data.success) {
        document.getElementById("phoneStep").classList.add("hidden");
        document.getElementById("codeStep").classList.remove("hidden");
        document.getElementById("loginOtp").focus();
        showNotice(
          noticeEl,
          data.message || "Код подтверждения отправлен в SMS.",
          "notice-info"
        );
      } else {
        const msg = (data && data.message) || "Не удалось отправить код. Повторите попытку через минуту или позвоните в клинику.";
        showNotice(noticeEl, msg, res.status === 503 ? "notice-warning" : "notice-error", sendOtp);
      }
    } catch (err) {
      console.warn("[PatientPortal] request-otp failed:", err);
      showNotice(noticeEl, "Нет связи с сервером — код не отправлен. Проверьте интернет и нажмите «Повторить».", "notice-error", sendOtp);
    } finally {
      isBusy = false;
      btn.textContent = "Получить код";
    }
  }

  async function verifyOtp() {
    if (isBusy) return;
    const phone = document.getElementById("loginPhone").value.trim();
    const code = document.getElementById("loginOtp").value.trim();
    const noticeEl = document.getElementById("authNotice");
    if (!code) {
      showNotice(noticeEl, "Введите код из SMS, чтобы открыть кабинет.", "notice-error");
      return;
    }
    hideNotice(noticeEl);
    isBusy = true;
    const btn = document.getElementById("verifyOtpBtn");
    btn.textContent = "Проверяем код";
    try {
      const res = await fetch("/api/portal/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone, code: code })
      });
      const data = await readJsonSafe(res);
      if (res.ok && data && data.success && typeof data.token === "string" && data.token) {
        authToken = data.token;
        safeSetStorage(STORAGE_KEY, authToken);
        checkAuth();
      } else {
        const msg = (data && data.message) || "Код не подошёл или истёк. Проверьте цифры или запросите новый код.";
        showNotice(noticeEl, msg, "notice-error");
      }
    } catch (err) {
      console.warn("[PatientPortal] verify-otp failed:", err);
      showNotice(noticeEl, "Нет связи с сервером — не удалось проверить код. Нажмите «Повторить».", "notice-error", verifyOtp);
    } finally {
      isBusy = false;
      btn.textContent = "Войти в кабинет";
    }
  }

  async function loadPortalData() {
    const noticeEl = document.getElementById("portalNotice");
    const loadingEl = document.getElementById("portalLoadingCard");
    const contentEl = document.getElementById("portalContent");
    hideNotice(noticeEl);
    contentEl.classList.add("hidden");
    loadingEl.classList.remove("hidden");

    try {
      const res = await fetch("/api/portal/data", {
        headers: { "Authorization": "Bearer " + authToken }
      });
      const data = await readJsonSafe(res);
      loadingEl.classList.add("hidden");

      if (res.status === 401) {
        resetToAuth((data && data.message) || "Сеанс завершился. Войдите снова по коду из SMS.");
        return;
      }
      if (!res.ok || !data || typeof data !== "object") {
        const msg = (data && data.message) || "Нет связи с базой клиники — данные карты временно недоступны. Нажмите «Повторить» чуть позже.";
        showNotice(noticeEl, msg, res.status === 503 ? "notice-warning" : "notice-error", loadPortalData);
        return;
      }

      applyClinicMoneyConfig(data);
      const patient = data.patient && typeof data.patient === "object" ? data.patient : {};
      document.getElementById("userNameDisplay").textContent = patient.name ? String(patient.name) : "Карта пациента";
      document.getElementById("userCardDisplay").textContent = patient.cardNumber
        ? "Номер карты: " + String(patient.cardNumber)
        : (patient.phone ? "Телефон: " + String(patient.phone) : "");
      const balHasLegacy = patient.balanceMinor === undefined && (patient.balanceKopecks !== undefined || patient.balanceRub !== undefined);
      const cbHasLegacy = patient.cashbackMinor === undefined && (patient.cashbackKopecks !== undefined || patient.cashbackRub !== undefined);
      document.getElementById("userBalanceDisplay").textContent = formatPortalMoney(
        patient.balanceMajor !== undefined ? patient.balanceMajor : patient.balanceRub,
        patient.balanceMinor !== undefined ? patient.balanceMinor : patient.balanceKopecks,
        patient,
        balHasLegacy
      );
      document.getElementById("userCashbackDisplay").textContent = formatPortalMoney(
        patient.cashbackMajor !== undefined ? patient.cashbackMajor : patient.cashbackRub,
        patient.cashbackMinor !== undefined ? patient.cashbackMinor : patient.cashbackKopecks,
        patient,
        cbHasLegacy
      );

      renderAppointments(data.appointments);
      renderPlans(data.plans);
      renderInvoices(data.invoices);
      switchTab(activeTab);
      contentEl.classList.remove("hidden");
    } catch (err) {
      console.warn("[PatientPortal] loadPortalData failed:", err);
      loadingEl.classList.add("hidden");
      showNotice(
        noticeEl,
        "Нет связи с сервером — не удалось загрузить данные карты. Проверьте интернет и нажмите «Повторить».",
        "notice-error",
        loadPortalData
      );
    }
  }

  document.getElementById("loginPhone").addEventListener("input", function (event) {
    event.target.value = formatPhoneInput(event.target.value, portalClinicConfig.countryCode);
  });
  document.getElementById("phoneStep").addEventListener("submit", function (event) {
    event.preventDefault();
    void sendOtp();
  });
  document.getElementById("codeStep").addEventListener("submit", function (event) {
    event.preventDefault();
    void verifyOtp();
  });
  document.getElementById("changePhoneBtn").addEventListener("click", function () {
    document.getElementById("codeStep").classList.add("hidden");
    document.getElementById("phoneStep").classList.remove("hidden");
    document.getElementById("loginOtp").value = "";
    hideNotice(document.getElementById("authNotice"));
  });
  document.getElementById("logoutBtn").addEventListener("click", async function () {
    const tokenToRevoke = authToken;
    if (tokenToRevoke) {
      try {
        await fetch("/api/portal/auth/logout", {
          method: "POST",
          headers: { "Authorization": "Bearer " + tokenToRevoke }
        });
      } catch (err) {
        console.warn("[PatientPortal] Server logout failed:", err);
      }
    }
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "CLEAR_PORTAL_CACHE" });
    }
    resetToAuth("");
  });
  document.querySelectorAll(".tab-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const targetTab = btn.getAttribute("data-tab");
      if (targetTab) switchTab(targetTab);
    });
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(function (err) {
      console.warn("[PatientPortal] Service worker registration skipped:", err);
    });
  }

  checkAuth();
})();
