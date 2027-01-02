(function () {
  const STORAGE_KEY = "dente_lab_token";
  const LAB_STATUS_OPTIONS = [
    { value: "new", label: "Новый наряд" },
    { value: "modeling", label: "3D-моделирование" },
    { value: "milling", label: "Фрезеровка" },
    { value: "layering", label: "Нанесение керамики" },
    { value: "quality_check", label: "Проверка качества" },
    { value: "ready", label: "Готово к примерке" },
    { value: "shipped", label: "Отправлено в клинику" },
    { value: "completed", label: "Выполнено" }
  ];

  let labToken = safeReadSession(STORAGE_KEY);

  function safeReadSession(key) {
    try {
      return window.sessionStorage.getItem(key) || "";
    } catch (err) {
      console.warn("[LabPortal] sessionStorage read failed:", err);
      return "";
    }
  }

  function safeWriteSession(key, value) {
    try {
      if (!value) {
        window.sessionStorage.removeItem(key);
      } else {
        window.sessionStorage.setItem(key, value);
      }
    } catch (err) {
      console.warn("[LabPortal] sessionStorage write failed:", err);
    }
  }

  function authHeaders(extraHeaders) {
    const headers = Object.assign({}, extraHeaders || {});
    headers["Authorization"] = "Bearer " + labToken;
    return headers;
  }

  async function readJsonSafe(res) {
    try {
      return await res.json();
    } catch (err) {
      console.warn("[LabPortal] Non-JSON response:", err);
      return null;
    }
  }

  function setGatewayBadge(text, stateClass) {
    const badge = document.getElementById("gatewayBadge");
    badge.textContent = text;
    badge.className = "status-badge" + (stateClass ? " " + stateClass : "");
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
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary-btn";
      btn.textContent = "Повторить";
      btn.addEventListener("click", retryHandler);
      actions.appendChild(btn);
      el.appendChild(actions);
    }
  }

  function hideNotice(el) {
    el.className = "notice hidden";
    el.replaceChildren();
  }

  function showAuthScreen(message) {
    labToken = "";
    safeWriteSession(STORAGE_KEY, "");
    document.getElementById("authSection").classList.remove("hidden");
    document.getElementById("portalSection").classList.add("hidden");
    document.getElementById("logoutBtn").classList.add("hidden");
    document.getElementById("ordersList").replaceChildren();
    setGatewayBadge("Требуется вход", "");
    hideNotice(document.getElementById("portalNotice"));
    if (message) {
      showNotice(document.getElementById("authNotice"), message, "notice-error");
    } else {
      hideNotice(document.getElementById("authNotice"));
    }
  }

  function createInfoBlock(labelText, valueText) {
    const wrap = document.createElement("div");
    const label = document.createElement("div");
    label.className = "info-label";
    label.textContent = labelText;
    const val = document.createElement("div");
    val.className = "info-val";
    val.textContent = valueText || "—";
    wrap.appendChild(label);
    wrap.appendChild(val);
    return wrap;
  }

  function renderOrders(orders) {
    const container = document.getElementById("ordersList");
    const summary = document.getElementById("ordersSummary");
    container.replaceChildren();

    if (!Array.isArray(orders) || orders.length === 0) {
      summary.textContent = "Активных нарядов: 0";
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const title = document.createElement("div");
      title.className = "empty-title";
      title.textContent = "Активных нарядов пока нет";
      const desc = document.createElement("div");
      desc.textContent = "Когда клиника отправит заказ в лабораторию, карточка наряда появится здесь.";
      const refresh = document.createElement("button");
      refresh.type = "button";
      refresh.className = "secondary-btn";
      refresh.textContent = "Обновить список";
      refresh.addEventListener("click", loadOrders);
      empty.appendChild(title);
      empty.appendChild(desc);
      empty.appendChild(refresh);
      container.appendChild(empty);
      return;
    }

    summary.textContent = "Активных нарядов: " + orders.length;

    for (const order of orders) {
      const orderId = String(order.id || "");
      const card = document.createElement("article");
      card.className = "order-card";

      const top = document.createElement("div");
      top.className = "order-top";

      const idWrap = document.createElement("div");
      const idSpan = document.createElement("span");
      idSpan.className = "order-id";
      idSpan.textContent = order.orderNumber ? String(order.orderNumber) : orderId;
      idWrap.appendChild(idSpan);

      if (order.patientCode) {
        const patientSpan = document.createElement("span");
        patientSpan.className = "order-patient";
        patientSpan.textContent = "Пациент: " + String(order.patientCode);
        idWrap.appendChild(patientSpan);
      }
      top.appendChild(idWrap);

      if (order.deadline) {
        const deadline = document.createElement("div");
        deadline.className = "order-deadline";
        deadline.textContent = "Срок: " + String(order.deadline);
        top.appendChild(deadline);
      }
      card.appendChild(top);

      const info = document.createElement("div");
      info.className = "order-info";
      info.appendChild(createInfoBlock("Врач", order.doctorName ? String(order.doctorName) : "—"));
      info.appendChild(createInfoBlock("Зубы", order.teeth ? String(order.teeth) : "—"));
      info.appendChild(createInfoBlock("Конструкция", order.type ? String(order.type) : "—"));
      info.appendChild(createInfoBlock("Цвет VITA", order.color ? String(order.color) : "—"));
      card.appendChild(info);

      const footer = document.createElement("div");
      footer.className = "order-footer";

      const statusLabel = document.createElement("label");
      statusLabel.className = "status-label";
      statusLabel.textContent = "Статус наряда";
      const selectId = "status-" + orderId.replace(/[^A-Za-z0-9_-]/g, "_");
      statusLabel.setAttribute("for", selectId);

      const select = document.createElement("select");
      select.className = "status-select";
      select.id = selectId;
      const currentStatus = String(order.status || "new");

      for (const opt of LAB_STATUS_OPTIONS) {
        const optionEl = document.createElement("option");
        optionEl.value = opt.value;
        optionEl.textContent = opt.label;
        if (opt.value === currentStatus) optionEl.selected = true;
        select.appendChild(optionEl);
      }

      let lastConfirmedStatus = currentStatus;
      select.addEventListener("change", function () {
        const nextStatus = select.value;
        updateStatus(orderId, nextStatus, select, lastConfirmedStatus, function (savedStatus) {
          lastConfirmedStatus = savedStatus;
        });
      });

      footer.appendChild(statusLabel);
      footer.appendChild(select);
      card.appendChild(footer);
      container.appendChild(card);
    }
  }

  async function loadOrders() {
    if (!labToken) {
      showAuthScreen("");
      return;
    }
    document.getElementById("authSection").classList.add("hidden");
    document.getElementById("portalSection").classList.remove("hidden");
    document.getElementById("logoutBtn").classList.remove("hidden");

    const noticeEl = document.getElementById("portalNotice");
    const container = document.getElementById("ordersList");
    hideNotice(noticeEl);
    document.getElementById("ordersSummary").textContent = "Загружаем наряды";
    container.replaceChildren();
    const loading = document.createElement("div");
    loading.className = "empty-state";
    loading.textContent = "Получаем список нарядов из клиники";
    container.appendChild(loading);

    try {
      const res = await fetch("/api/lab/orders", {
        method: "GET",
        headers: authHeaders()
      });
      const data = await readJsonSafe(res);

      if (res.status === 401) {
        showAuthScreen((data && data.message) || "Ключ доступа не подошёл или истёк. Введите действующий токен лаборатории.");
        return;
      }

      if (!res.ok) {
        setGatewayBadge("Нет связи с клиникой", "offline");
        container.replaceChildren();
        document.getElementById("ordersSummary").textContent = "Список недоступен";
        const msg = (data && data.message) || "Нет связи с базой клиники — наряды временно недоступны. Нажмите «Повторить».";
        showNotice(noticeEl, msg, res.status === 503 ? "notice-warning" : "notice-error", loadOrders);
        return;
      }

      setGatewayBadge("Связь с клиникой активна", "online");
      const orders = data && Array.isArray(data.orders) ? data.orders : [];
      renderOrders(orders);
    } catch (err) {
      console.warn("[LabPortal] loadOrders failed:", err);
      setGatewayBadge("Нет связи с клиникой", "offline");
      container.replaceChildren();
      document.getElementById("ordersSummary").textContent = "Список недоступен";
      showNotice(
        noticeEl,
        "Нет связи с сервером — не удалось загрузить наряды. Проверьте интернет и нажмите «Повторить».",
        "notice-error",
        loadOrders
      );
    }
  }

  async function updateStatus(orderId, nextStatus, selectEl, prevStatus, onSaved) {
    const noticeEl = document.getElementById("portalNotice");
    hideNotice(noticeEl);

    try {
      const res = await fetch("/api/lab/orders/" + encodeURIComponent(orderId), {
        method: "PATCH",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status: nextStatus })
      });
      const data = await readJsonSafe(res);

      if (res.status === 401) {
        showAuthScreen((data && data.message) || "Ключ доступа истёк. Войдите снова, чтобы менять статусы нарядов.");
        return;
      }

      if (!res.ok) {
        selectEl.value = prevStatus;
        const msg = (data && data.message) || "Статус наряда не сохранился. Проверьте связь и нажмите «Повторить».";
        showNotice(
          noticeEl,
          msg,
          res.status === 503 ? "notice-warning" : "notice-error",
          function () {
            selectEl.value = nextStatus;
            updateStatus(orderId, nextStatus, selectEl, prevStatus, onSaved);
          }
        );
        return;
      }

      onSaved(nextStatus);
      showNotice(
        noticeEl,
        "Статус наряда " + orderId + " обновлён. Клиника получила уведомление.",
        "notice-success"
      );
    } catch (err) {
      console.warn("[LabPortal] updateStatus failed:", err);
      selectEl.value = prevStatus;
      showNotice(
        noticeEl,
        "Нет связи с сервером — статус наряда не сохранился. Нажмите «Повторить».",
        "notice-error",
        function () {
          selectEl.value = nextStatus;
          updateStatus(orderId, nextStatus, selectEl, prevStatus, onSaved);
        }
      );
    }
  }

  document.getElementById("authForm").addEventListener("submit", function (event) {
    event.preventDefault();
    const input = document.getElementById("labTokenInput");
    const candidate = input.value.trim();
    if (!candidate) {
      showNotice(document.getElementById("authNotice"), "Вставьте токен доступа, который выдала клиника.", "notice-error");
      return;
    }
    labToken = candidate;
    safeWriteSession(STORAGE_KEY, labToken);
    input.value = "";
    loadOrders();
  });

  document.getElementById("toggleTokenBtn").addEventListener("click", function () {
    const input = document.getElementById("labTokenInput");
    const btn = document.getElementById("toggleTokenBtn");
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    btn.textContent = isHidden ? "Скрыть" : "Показать";
  });

  document.getElementById("logoutBtn").addEventListener("click", function () {
    showAuthScreen("");
  });

  document.getElementById("refreshOrdersBtn").addEventListener("click", loadOrders);

  if (labToken) {
    loadOrders();
  } else {
    showAuthScreen("");
  }
})();
