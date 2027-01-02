(function () {
  const STORAGE_KEY = "dente_patient_token";
  let authToken = safeGetStorage(STORAGE_KEY);
  let activeTab = "appointments";
  let isBusy = false;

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

  function formatRuPhone(rawValue) {
    let digits = String(rawValue || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("8") || digits.startsWith("7")) {
      digits = digits.slice(1);
    }
    digits = digits.slice(0, 10);
    if (!digits) return "+7";
    let out = "+7 (" + digits.slice(0, 3);
    if (digits.length > 3) out += ") " + digits.slice(3, 6);
    if (digits.length > 6) out += "-" + digits.slice(6, 8);
    if (digits.length > 8) out += "-" + digits.slice(8, 10);
    return out;
  }

  function formatRubles(rubValue, kopecksValue) {
    if (typeof kopecksValue === "number" && Number.isFinite(kopecksValue)) {
      const rub = Math.round(kopecksValue) / 100;
      return rub.toLocaleString("ru-RU", { minimumFractionDigits: rub % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 }) + " ₽";
    }
    if (typeof rubValue === "number" && Number.isFinite(rubValue)) {
      return rubValue.toLocaleString("ru-RU") + " ₽";
    }
    return "—";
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

      if (plan.totalRub !== undefined || plan.totalKopecks !== undefined) {
        const row = document.createElement("div");
        row.className = "item-row";
        const paidText = formatRubles(plan.paidRub, plan.paidKopecks);
        const totalText = formatRubles(plan.totalRub, plan.totalKopecks);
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
      sumSpan.textContent = formatRubles(inv.amountRub, inv.amountKopecks);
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
    if (phone.replace(/\D/g, "").length < 10) {
      showNotice(noticeEl, "Проверьте номер телефона: нужны 10–11 цифр, например +7 999 123-45-67.", "notice-error");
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

      const patient = data.patient && typeof data.patient === "object" ? data.patient : {};
      document.getElementById("userNameDisplay").textContent = patient.name ? String(patient.name) : "Карта пациента";
      document.getElementById("userCardDisplay").textContent = patient.cardNumber
        ? "Номер карты: " + String(patient.cardNumber)
        : (patient.phone ? "Телефон: " + String(patient.phone) : "");
      document.getElementById("userBalanceDisplay").textContent = formatRubles(patient.balanceRub, patient.balanceKopecks);
      document.getElementById("userCashbackDisplay").textContent = formatRubles(patient.cashbackRub, patient.cashbackKopecks);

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
    event.target.value = formatRuPhone(event.target.value);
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
