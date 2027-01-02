(function () {
  const OFFLINE_TIME_PRESETS = ["09:00", "10:00", "11:00", "12:00", "14:00", "16:00", "18:00", "19:00"];
  const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

  function resolveBrowserTimezone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (typeof tz === "string" && tz.trim()) return tz.trim();
    } catch (err) {
      console.warn("[BookingWidget] Failed to read browser timezone:", err);
    }
    return "UTC";
  }

  function resolveWidgetLocale() {
    if (clinicInfo.locale && clinicInfo.locale.trim()) return clinicInfo.locale.trim();
    if (typeof document !== "undefined" && document.documentElement && document.documentElement.lang) {
      return document.documentElement.lang.trim();
    }
    if (typeof navigator !== "undefined" && navigator.language) {
      return navigator.language.trim();
    }
    return "en-US";
  }

  function capitalizeLabel(label) {
    const clean = String(label || "").trim().replace(/\.$/, "");
    if (!clean) return "";
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  function formatRelativeDayLabel(dayOffset, locale) {
    try {
      if (typeof Intl.RelativeTimeFormat === "function") {
        const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
        return capitalizeLabel(rtf.format(dayOffset, "day"));
      }
    } catch (err) {
      console.warn("[BookingWidget] Invalid locale for RelativeTimeFormat:", locale, err);
    }
    return "";
  }

  function getPhonePlaceholder(info) {
    if (info && typeof info.phonePlaceholder === "string" && info.phonePlaceholder.trim()) {
      return info.phonePlaceholder.trim();
    }
    const cc = info && typeof info.countryCode === "string" ? info.countryCode.trim().toUpperCase() : "";
    if (cc === "RU" || cc === "KZ") return "+7 999 123-45-67";
    return "+ код страны и номер";
  }

  let selectedDoctorId = null;
  let selectedDate = null;
  let selectedTime = null;
  let doctors = [];
  let clinicInfo = {
    name: "",
    phone: "",
    address: "",
    workHours: "",
    timezone: resolveBrowserTimezone(),
    countryCode: "",
    locale: "",
    phonePlaceholder: ""
  };
  let isSubmitting = false;

  function getClinicTodayYmd(timeZone, nowDate) {
    const tz = timeZone || resolveBrowserTimezone();
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(nowDate);
      const map = {};
      for (const part of parts) {
        if (part.type !== "literal") map[part.type] = part.value;
      }
      if (map.year && map.month && map.day) {
        return {
          year: Number(map.year),
          month: Number(map.month),
          day: Number(map.day)
        };
      }
    } catch (err) {
      console.warn("[BookingWidget] Invalid clinic timezone:", tz, err);
    }
    return {
      year: nowDate.getUTCFullYear(),
      month: nowDate.getUTCMonth() + 1,
      day: nowDate.getUTCDate()
    };
  }

  function getDaysList(referenceNow) {
    const days = [];
    const baseNow = referenceNow instanceof Date ? referenceNow : new Date();
    const today = getClinicTodayYmd(clinicInfo.timezone, baseNow);
    const locale = resolveWidgetLocale();
    let weekdayFormatter = null;
    try {
      weekdayFormatter = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
    } catch (err) {
      console.warn("[BookingWidget] Invalid locale for weekday format:", locale, err);
      weekdayFormatter = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
    }
    for (let i = 0; i < 14; i += 1) {
      const d = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(d.getUTCDate()).padStart(2, "0");
      const fallbackWeekday = capitalizeLabel(weekdayFormatter.format(d));
      const relativeLabel = (i === 0 || i === 1) ? formatRelativeDayLabel(i, locale) : "";
      days.push({
        dateStr: yyyy + "-" + mm + "-" + dd,
        dayName: relativeLabel || fallbackWeekday,
        dayNum: String(d.getUTCDate())
      });
    }
    return days;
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

  function toSafeTelHref(rawPhone) {
    const cleaned = String(rawPhone || "").replace(/[^\d+]/g, "");
    return cleaned.length >= 6 ? "tel:" + cleaned : "";
  }

  function initialsFromName(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "Вр";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function formatExperience(years) {
    const n = Number(years);
    if (!Number.isFinite(n) || n <= 0) return "";
    const mod100 = n % 100;
    const mod10 = n % 10;
    let suffix = "лет";
    if (mod100 < 11 || mod100 > 14) {
      if (mod10 === 1) suffix = "год";
      else if (mod10 >= 2 && mod10 <= 4) suffix = "года";
    }
    return "Стаж " + n + " " + suffix;
  }

  async function readJsonSafe(res) {
    try {
      return await res.json();
    } catch (err) {
      console.warn("[BookingWidget] Non-JSON response:", err);
      return null;
    }
  }

  function showNotice(el, message, variant, actionsConfig) {
    el.className = "notice " + variant;
    el.replaceChildren();
    const text = document.createElement("div");
    text.textContent = message;
    el.appendChild(text);

    if (actionsConfig && (actionsConfig.retry || actionsConfig.phone)) {
      const actions = document.createElement("div");
      actions.className = "notice-actions";
      if (typeof actionsConfig.retry === "function") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "secondary-btn";
        btn.textContent = actionsConfig.retryLabel || "Повторить";
        btn.addEventListener("click", actionsConfig.retry);
        actions.appendChild(btn);
      }
      if (actionsConfig.phone) {
        const telHref = toSafeTelHref(actionsConfig.phone);
        if (telHref) {
          const link = document.createElement("a");
          link.className = "secondary-btn";
          link.href = telHref;
          link.textContent = "Позвонить " + actionsConfig.phone;
          actions.appendChild(link);
        }
      }
      el.appendChild(actions);
    }
  }

  function hideNotice(el) {
    el.className = "notice hidden";
    el.replaceChildren();
  }

  function renderDoctors() {
    const container = document.getElementById("doctorsList");
    container.replaceChildren();

    if (!Array.isArray(doctors) || doctors.length === 0) {
      const info = document.createElement("div");
      info.className = "muted-state";
      info.textContent = "Администратор подберёт подходящего специалиста при подтверждении записи.";
      container.appendChild(info);
      return;
    }

    if (!selectedDoctorId && doctors[0] && doctors[0].id) {
      selectedDoctorId = String(doctors[0].id);
    }

    for (const doc of doctors) {
      const docId = String(doc.id || "");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "doctor-item" + (docId === selectedDoctorId ? " active" : "");

      const avatar = document.createElement("div");
      avatar.className = "doctor-avatar";
      avatar.textContent = initialsFromName(doc.name);

      const info = document.createElement("div");
      info.className = "doctor-info";

      const nameEl = document.createElement("div");
      nameEl.className = "doctor-name";
      nameEl.textContent = doc.name ? String(doc.name) : "Специалист клиники";

      const specParts = [];
      if (doc.specialty) specParts.push(String(doc.specialty));
      const expLabel = formatExperience(doc.experienceYears);
      if (expLabel) specParts.push(expLabel);

      info.appendChild(nameEl);
      if (specParts.length > 0) {
        const specEl = document.createElement("div");
        specEl.className = "doctor-spec";
        specEl.textContent = specParts.join(" · ");
        info.appendChild(specEl);
      }

      btn.appendChild(avatar);
      btn.appendChild(info);
      btn.addEventListener("click", function () {
        selectedDoctorId = docId;
        selectedTime = null;
        renderDoctors();
        if (selectedDate) loadSlots();
      });
      container.appendChild(btn);
    }
  }

  function renderDates() {
    const dates = getDaysList();
    const container = document.getElementById("datesContainer");
    container.replaceChildren();
    if (!selectedDate && dates[0]) {
      selectedDate = dates[0].dateStr;
    }

    for (const day of dates) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "date-chip" + (day.dateStr === selectedDate ? " active" : "");
      chip.setAttribute("data-date", day.dateStr);

      const nameEl = document.createElement("span");
      nameEl.className = "day-name";
      nameEl.textContent = day.dayName;

      const numEl = document.createElement("span");
      numEl.className = "day-num";
      numEl.textContent = day.dayNum;

      chip.appendChild(nameEl);
      chip.appendChild(numEl);
      chip.addEventListener("click", function () {
        selectedDate = day.dateStr;
        selectedTime = null;
        updateDateSelectionUi();
        loadSlots();
      });
      container.appendChild(chip);
    }
  }

  function updateDateSelectionUi() {
    document.querySelectorAll(".date-chip").forEach(function (chip) {
      chip.classList.toggle("active", chip.getAttribute("data-date") === selectedDate);
    });
  }

  function selectTime(timeStr) {
    selectedTime = timeStr;
    document.querySelectorAll(".slot-btn").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-time") === timeStr);
    });
    const customInput = document.getElementById("customTimeInput");
    if (customInput && TIME_REGEX.test(timeStr)) {
      customInput.value = timeStr;
    }
  }

  function showOfflineTimePicker(message) {
    const slotsNotice = document.getElementById("slotsNotice");
    const slotsContainer = document.getElementById("slotsContainer");
    const offlineBox = document.getElementById("offlineTimeBox");
    const presetsContainer = document.getElementById("offlinePresetSlots");

    slotsContainer.replaceChildren();
    showNotice(slotsNotice, message, "notice-warning", {
      retry: loadSlots,
      retryLabel: "Обновить расписание",
      phone: clinicInfo.phone
    });

    presetsContainer.replaceChildren();
    for (const timeStr of OFFLINE_TIME_PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "slot-btn" + (timeStr === selectedTime ? " active" : "");
      btn.setAttribute("data-time", timeStr);
      btn.textContent = timeStr;
      btn.addEventListener("click", function () {
        selectTime(timeStr);
      });
      presetsContainer.appendChild(btn);
    }

    offlineBox.classList.remove("hidden");
  }

  async function loadSlots() {
    const slotsNotice = document.getElementById("slotsNotice");
    const container = document.getElementById("slotsContainer");
    const offlineBox = document.getElementById("offlineTimeBox");

    hideNotice(slotsNotice);
    offlineBox.classList.add("hidden");
    container.replaceChildren();

    const loading = document.createElement("div");
    loading.className = "muted-state";
    loading.style.gridColumn = "1 / -1";
    loading.textContent = "Загружаем свободное время";
    container.appendChild(loading);

    const params = new URLSearchParams({ date: selectedDate || "" });
    if (selectedDoctorId) params.set("doctorId", selectedDoctorId);

    try {
      const res = await fetch("/api/booking/slots?" + params.toString());
      const data = await readJsonSafe(res);

      if (res.status === 503) {
        const offlineMsg = (data && data.message) || "Расписание клиники временно недоступно — выберите желаемое время и отправьте заявку или позвоните в клинику.";
        showOfflineTimePicker(offlineMsg);
        return;
      }

      if (!res.ok) {
        const errMsg = (data && data.message) || "Не удалось загрузить свободное время. Вы можете указать желаемое время для заявки или нажать «Обновить расписание».";
        showOfflineTimePicker(errMsg);
        return;
      }

      const rawSlots = Array.isArray(data)
        ? data
        : (data && Array.isArray(data.slots) ? data.slots : []);

      container.replaceChildren();
      if (rawSlots.length === 0) {
        const empty = document.createElement("div");
        empty.className = "muted-state";
        empty.style.gridColumn = "1 / -1";
        empty.textContent = "На выбранный день свободных окон нет. Выберите другую дату или оставьте заявку на желаемое время.";
        container.appendChild(empty);
        showOfflineTimePicker("На эту дату все окна заняты — выберите другой день или оставьте заявку, администратор предложит ближайшее время.");
        return;
      }

      for (const slot of rawSlots) {
        const timeStr = typeof slot === "string" ? slot : String(slot.time || "");
        if (!timeStr) continue;
        const available = typeof slot === "string" ? true : slot.available !== false;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "slot-btn" + (timeStr === selectedTime ? " active" : "");
        btn.setAttribute("data-time", timeStr);
        btn.textContent = timeStr;
        btn.disabled = !available;
        if (available) {
          btn.addEventListener("click", function () {
            selectTime(timeStr);
          });
        }
        container.appendChild(btn);
      }
    } catch (err) {
      console.warn("[BookingWidget] loadSlots failed:", err);
      showOfflineTimePicker("Нет связи с расписанием клиники — выберите желаемое время и отправьте заявку, администратор подтвердит запись.");
    }
  }

  async function loadClinicInfo() {
    try {
      const res = await fetch("/api/booking/clinic");
      if (!res.ok) return;
      const data = await readJsonSafe(res);
      if (!data || typeof data !== "object") return;
      clinicInfo = {
        name: typeof data.name === "string" ? data.name.trim() : "",
        phone: typeof data.phone === "string" ? data.phone.trim() : "",
        address: typeof data.address === "string" ? data.address.trim() : "",
        workHours: typeof data.workHours === "string" ? data.workHours.trim() : "",
        timezone: typeof data.timezone === "string" && data.timezone.trim() ? data.timezone.trim() : resolveBrowserTimezone(),
        countryCode: typeof data.countryCode === "string" ? data.countryCode.trim().toUpperCase() : "",
        locale: typeof data.locale === "string" ? data.locale.trim() : "",
        phonePlaceholder: typeof data.phonePlaceholder === "string" ? data.phonePlaceholder.trim() : ""
      };
      const phoneEl = document.getElementById("patientPhone");
      if (phoneEl) {
        phoneEl.placeholder = getPhonePlaceholder(clinicInfo);
      }
      if (clinicInfo.name) {
        document.getElementById("clinicName").textContent = clinicInfo.name;
      }
      const subtitleParts = [clinicInfo.workHours, clinicInfo.address].filter(Boolean);
      if (subtitleParts.length > 0) {
        document.getElementById("clinicHours").textContent = subtitleParts.join(" · ");
      }
      const telHref = toSafeTelHref(clinicInfo.phone);
      const phoneLink = document.getElementById("clinicPhoneLink");
      if (telHref) {
        phoneLink.href = telHref;
        phoneLink.textContent = "Позвонить: " + clinicInfo.phone;
        phoneLink.classList.remove("hidden");
      }
    } catch (err) {
      console.warn("[BookingWidget] Failed to load clinic info:", err);
    }
  }

  async function loadDoctors() {
    const noticeEl = document.getElementById("doctorsNotice");
    hideNotice(noticeEl);
    try {
      const res = await fetch("/api/booking/doctors");
      const data = await readJsonSafe(res);
      if (!res.ok || !Array.isArray(data)) {
        doctors = [];
        renderDoctors();
        showNotice(
          noticeEl,
          "Не удалось загрузить список врачей — вы всё равно можете отправить заявку, администратор подберёт специалиста.",
          "notice-warning",
          { retry: loadDoctors, retryLabel: "Обновить врачей" }
        );
        return;
      }
      doctors = data;
      renderDoctors();
    } catch (err) {
      console.warn("[BookingWidget] loadDoctors failed:", err);
      doctors = [];
      renderDoctors();
      showNotice(
        noticeEl,
        "Нет связи со списком врачей — заявку можно отправить без выбора врача, администратор поможет при подтверждении.",
        "notice-warning",
        { retry: loadDoctors, retryLabel: "Обновить врачей" }
      );
    }
  }

  async function submitBooking() {
    if (isSubmitting) return;
    const formNotice = document.getElementById("formNotice");
    hideNotice(formNotice);

    const name = document.getElementById("patientName").value.trim();
    const phone = document.getElementById("patientPhone").value.trim();
    const comment = document.getElementById("patientComment").value.trim();

    if (name.length < 2) {
      showNotice(formNotice, "Укажите имя и фамилию, чтобы администратор знал, как к вам обратиться.", "notice-error");
      document.getElementById("patientName").focus();
      return;
    }
    if (!isValidPhoneInput(phone)) {
      showNotice(formNotice, "Проверьте номер телефона: укажите от 8 до 15 цифр с кодом страны, начиная с «+».", "notice-error");
      document.getElementById("patientPhone").focus();
      return;
    }
    if (!selectedDate || !selectedTime || !TIME_REGEX.test(selectedTime)) {
      showNotice(formNotice, "Выберите дату и время приёма в шаге 2.", "notice-error");
      return;
    }

    isSubmitting = true;
    const btn = document.getElementById("submitBookingBtn");
    btn.setAttribute("aria-busy", "true");
    btn.textContent = "Отправляем заявку";

    try {
      const res = await fetch("/api/booking/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientName: name,
          phone: phone,
          doctorId: selectedDoctorId,
          date: selectedDate,
          time: selectedTime,
          comment: comment
        })
      });
      const result = await readJsonSafe(res);
      if (res.ok && result && result.success) {
        document.getElementById("bookingForm").classList.add("hidden");
        document.getElementById("successView").classList.remove("hidden");
        document.getElementById("bookedIdDisplay").textContent = result.bookingId ? String(result.bookingId) : "Заявка сохранена";
        document.getElementById("bookedMessageDisplay").textContent = result.message
          ? String(result.message)
          : "Заявка принята. Администратор подтвердит запись по телефону.";
      } else {
        const msg = (result && result.message) || "Не удалось оформить заявку. Проверьте выбранное время или позвоните в клинику.";
        showNotice(formNotice, msg, "notice-error", { phone: clinicInfo.phone });
      }
    } catch (err) {
      console.warn("[BookingWidget] submitBooking failed:", err);
      showNotice(
        formNotice,
        "Нет связи с сервером — заявка не ушла. Ваши данные остались в форме, нажмите «Записаться на приём» ещё раз.",
        "notice-error",
        { phone: clinicInfo.phone }
      );
    } finally {
      isSubmitting = false;
      btn.removeAttribute("aria-busy");
      btn.textContent = "Записаться на приём";
    }
  }

  document.getElementById("patientPhone").addEventListener("input", function (event) {
    event.target.value = formatPhoneInput(event.target.value, clinicInfo.countryCode);
  });
  document.getElementById("customTimeInput").addEventListener("change", function (event) {
    const val = String(event.target.value || "").trim();
    if (TIME_REGEX.test(val)) {
      selectTime(val);
    }
  });
  const contactFormEl = document.getElementById("contactForm");
  if (contactFormEl) {
    contactFormEl.addEventListener("submit", function (event) {
      event.preventDefault();
      void submitBooking();
    });
  }
  document.getElementById("newBookingBtn").addEventListener("click", function () {
    document.getElementById("patientName").value = "";
    document.getElementById("patientPhone").value = "";
    document.getElementById("patientComment").value = "";
    document.getElementById("customTimeInput").value = "";
    selectedTime = null;
    hideNotice(document.getElementById("formNotice"));
    hideNotice(document.getElementById("slotsNotice"));
    document.getElementById("successView").classList.add("hidden");
    document.getElementById("bookingForm").classList.remove("hidden");
    void loadSlots();
  });

  async function init() {
    await loadClinicInfo();
    await loadDoctors();
    renderDates();
    await loadSlots();
  }

  init();
})();
