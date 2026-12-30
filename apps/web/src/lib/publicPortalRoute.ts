/**
 * publicPortalRoute.ts — разбор адресов ПУБЛИЧНОГО контура приложения.
 *
 * ЗАЧЕМ ЭТО НУЖНО. Почти каждый экран здесь открывает клиника: у него есть
 * раздел в реестре workspaceShell.appViews, и viewFromHash() (AppHelpers.tsx)
 * приводит адрес к разделу рабочего места. Портал зуботехнической лаборатории —
 * не раздел рабочего места: его открывает внешний участник по одноразовой
 * ссылке, у него нет ни навигации клиники, ни её токенов.
 *
 * ЧТО БЫЛО СЛОМАНО. Регистратура нажимала «Ссылка технику»
 * (components/schedule/LabOrdersPanel.tsx), получала подсказку «Ссылка для
 * зуботехника скопирована в буфер обмена» и отправляла в лабораторию адрес
 * вида #/portal/lab-order/<токен>. Разбора этого адреса в приложении не было
 * вовсе: viewFromHash() режет хеш по «/», первым элементом получает пустую
 * строку, в реестре её нет — и возвращает «shift». Зуботехник открывал рабочее
 * место клиники вместо своего заказа, а регистратура была уверена, что
 * отправила рабочую ссылку.
 *
 * ПОЧЕМУ РАЗБОР ЖИВЁТ ОТДЕЛЬНЫМ МОДУЛЕМ, А НЕ ВНУТРИ main.tsx. main.tsx
 * исполняет побочные действия при импорте (подстановка токенов, createRoot,
 * регистрация service worker), поэтому юнит-тестом он не берётся. Здесь чистая
 * функция, и она закрыта src/tests/publicPortalRoute.test.ts: ошибка в разборе
 * адреса не видна ни в типах, ни на экране клиники — она видна только у
 * внешнего участника, до которого некому дойти.
 */

import { clientLogger } from "../services/logging/clientLogger.js";

/** Публичный адрес: страница, которую открывает не клиника, а внешний участник. */
export type PublicPortalRoute =
	| {
			/** Портал зуботехнической лаборатории: один заказ по одному токену. */
			readonly kind: "lab-order";
			/** Токен заказа из ссылки. Клиника выдаёт его кнопкой «Ссылка технику». */
			readonly token: string;
	  }
	| {
			/** Онлайн-запись пациента: страница, которую клиника вешает на свой сайт. */
			readonly kind: "booking";
			/**
			 * Клиника из ссылки. null — в адресе её нет; страница записи покажет
			 * человеческий отказ, а не пустоту, поэтому такой адрес всё равно
			 * остаётся публичным (см. ниже).
			 */
			readonly organizationId: string | null;
	  }
	| {
			/** Изолированный виджет онлайн-записи для встраивания в iframe (/embed/:slug/booking). */
			readonly kind: "embed-booking";
			readonly organizationId: string | null;
	  }
	| {
			/** Терминал самообслуживания / планшет экспресс-чекина в клинике. */
			readonly kind: "kiosk";
			/** Идентификатор организации/клиники (опционален для автономного терминала). */
			readonly organizationId: string | null;
	  }
	| {
			/** Личный кабинет пациента (PWA / СБП / документы / планы лечения). */
			readonly kind: "cabinet";
			/** Идентификатор организации/клиники (опционален). */
			readonly organizationId: string | null;
	  }
	| {
			/** Портал согласования сметы пациентом: цифровая подпись ПЭП. */
			readonly kind: "budget";
			/** Токен сметы из ссылки. */
			readonly token: string;
	  }
	| {
			/** Telegram WebApp Mini App (Pocket Clinic). */
			readonly kind: "tgapp";
			/** Идентификатор организации/клиники (опционален). */
			readonly organizationId: string | null;
			/** Идентификатор пациента (опционален). */
			readonly patientId?: string | null;
	  }
	| {
			/** Публичная верификация гарантийного паспорта по QR-коду */
			readonly kind: "warranty";
			readonly certificateNumber: string | null;
			readonly cardNumber?: string | null;
	  }
	| {
			/** Мобильный QR-мост загрузки снимков со смартфона врача у кресла (PHO-01) */
			readonly kind: "photo-bridge";
			readonly token: string;
	  }
	| {
			/** Портал дистанционного подписания согласия пациентом (ИДС 1051н). */
			readonly kind: "consent-sign";
			readonly token: string;
			readonly patientId?: string | null | undefined;
			readonly consentKind?: string | null | undefined;
			readonly visitId?: string | null | undefined;
	  }
	| {
			/** Публичный цифровой паспорт имплантата по QR-коду (без персональных данных пациента). */
			readonly kind: "implant-passport";
			readonly token: string;
	  };

/**
 * Путь ссылки, которую строит LabOrdersPanel. Строка одна на весь клиент:
 * разойдись адрес в двух местах — ссылка снова открывала бы рабочее место.
 */
export const LAB_ORDER_PORTAL_PATH = "/portal/lab-order/";

/**
 * Путь согласования сметы пациентом: `#/portal/budget/<токен>`.
 */
export const BUDGET_PORTAL_PATH = "/portal/budget/";

/**
 * Путь страницы онлайн-записи: `#/portal/booking/<идентификатор клиники>`.
 *
 * ПОЧЕМУ КЛИНИКА В ПУТИ, А НЕ ПАРАМЕТРОМ. Живой серверный маршрут ждёт её
 * в ПУТИ — apps/api/src/server.ts регистрирует префикс /api/public/booking,
 * а обработчики стоят на «/:organizationId/doctors», «/:organizationId/slots/
 * :doctorId» и «/:organizationId/book». Ровно на этом уже сломалась удалённая
 * QrGatewayPanel: она печатала QR-код с «?clinicId=» параметром, и наклеенный
 * на стойку код вёл в никуда. Форма адреса теперь одна и совпадает с сервером.
 */
export const PUBLIC_BOOKING_PORTAL_PATH = "/portal/booking/";

/**
 * Пути терминала самочекина (киоск / планшет стойки регистрации):
 * `#/portal/kiosk/<идентификатор клиники>` или `#/portal/checkin/<идентификатор клиники>`.
 */
export const KIOSK_PORTAL_PATH = "/portal/kiosk/";
export const CHECKIN_PORTAL_PATH = "/portal/checkin/";

/**
 * Пути личного кабинета пациента:
 * `#/portal/cabinet/<идентификатор клиники>` или `#/portal/patient/<идентификатор клиники>`.
 */
export const CABINET_PORTAL_PATH = "/portal/cabinet/";
export const PATIENT_PORTAL_PATH = "/portal/patient/";
export const PATIENT_PWA_SLUG_PORTAL_PATH = "/p/";
export const EMBED_BOOKING_PORTAL_PATH = "/embed/";

/**
 * Пути Telegram WebApp Mini App:
 * `#/portal/tgapp/<идентификатор клиники>` или `#/tgapp`.
 */
export const TGAPP_PORTAL_PATH = "/portal/tgapp/";
export const TGAPP_SHORT_PATH = "/tgapp";

/**
 * Пути публичной проверки гарантийного паспорта по QR-коду:
 * `#/portal/warranty?cert=WAR-2026-XXXX` или `#/portal/warranty/WAR-2026-XXXX`.
 */
export const WARRANTY_PORTAL_PATH = "/portal/warranty/";

/**
 * Пути дистанционного подписания информированного согласия (ИДС 1051н):
 * `#/portal/consents/sign?token=<токен>`.
 */
export const CONSENT_SIGN_PORTAL_PATH = "/portal/consents/sign";

/**
 * Путь публичного цифрового паспорта имплантата (QR):
 * `#/portal/implant-passport/<код>` или `/implant-passport/<код>`.
 * Старый API-маршрут `/api/public/implant-passport/<код>` сохраняется без конфликта.
 */
export const IMPLANT_PASSPORT_PORTAL_PATH = "/portal/implant-passport/";
export const IMPLANT_PASSPORT_SHORT_PORTAL_PATH = "/implant-passport/";
export const PUBLIC_IMPLANT_PASSPORT_API_PREFIX = "/api/public/implant-passport/";

const UNSAFE_PASSPORT_TOKEN_CHARS_RE = /[\x00-\x1f\x7f\s<>'"`\\/?.#&]/;

function sanitizePublicImplantPassportSegment(rawSegment: string): string | null {
	if (!rawSegment) return null;
	if (/%(?:00|2e%2e|5c|2f|3c|3e|22|27)/i.test(rawSegment)) {
		return null;
	}
	let decoded: string;
	try {
		decoded = decodeURIComponent(rawSegment);
	} catch (err: unknown) {
		clientLogger.warn("[publicPortalRoute] Malformed URI encoding in implant passport segment", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
	const trimmed = decoded.trim();
	if (!trimmed || trimmed.length > 256) return null;
	if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) return null;
	if (UNSAFE_PASSPORT_TOKEN_CHARS_RE.test(trimmed)) return null;
	return trimmed;
}

/**
 * Проверяет, соответствует ли код публичного паспорта имплантата серверному контракту (12..256 символов, без XSS/traversal).
 */
export function isValidPublicImplantPassportToken(rawToken: string): boolean {
	if (typeof rawToken !== "string") return false;
	const clean = sanitizePublicImplantPassportSegment(rawToken);
	return clean !== null && clean.length >= 12 && clean.length <= 256;
}

/**
 * Единый SSOT выбора hash-кандидата для публичных порталов из location.
 * Не перехватывает `#implant-passport` (внутренний экран хирургии) и `/api/public/...`.
 */
export function resolvePublicPortalCandidateHash(location: {
	readonly pathname?: string | undefined;
	readonly search?: string | undefined;
	readonly hash?: string | undefined;
}): string {
	const pathname = location.pathname ?? "";
	const search = location.search ?? "";
	const hash = location.hash ?? "";
	if (
		hash.startsWith("#/portal") ||
		hash.startsWith("#/tgapp") ||
		hash === "#/p" ||
		hash.startsWith("#/p/") ||
		hash === "#/embed" ||
		hash.startsWith("#/embed/") ||
		hash.startsWith("#/implant-passport/")
	) {
		return hash;
	}
	if (
		pathname === "/p" ||
		pathname.startsWith("/p/") ||
		pathname === "/embed" ||
		pathname.startsWith("/embed/") ||
		pathname.startsWith("/portal") ||
		pathname.startsWith("/implant-passport/") ||
		pathname.startsWith("/booking/") ||
		pathname.startsWith("/consent-sign/")
	) {
		return `#${pathname}${search}`;
	}
	return hash;
}

/**
 * Снимает процентное кодирование с одного сегмента адреса.
 *
 * Битая последовательность (%zz) роняет decodeURIComponent через URIError.
 * Такая ссылка не откроет ни заказ, ни расписание ни при каком разборе, но и
 * уводить по ней в рабочее место клиники нельзя: адрес заведомо публичный, и
 * отказ должен прийти от сервера человеческим текстом, а не белым экраном от
 * необработанного throw. Помощник один на оба адреса — разойдись они, один из
 * двух внешних участников снова получил бы чужой экран.
 */
function decodeSegment(rawSegment: string): string {
	try {
		return decodeURIComponent(rawSegment).replace(/\0/g, "").trim();
	} catch {
		return rawSegment.replace(/\0/g, "").trim();
	}
}

/**
 * Проверяет, относится ли данный адрес к публичному контуру (гостевой портал или запись).
 */
export function isPublicPortalRoute(hash: string): boolean {
	return publicPortalRouteFromHash(hash) !== null;
}

/**
 * Разбор хеша страницы.
 *
 * Возвращает null для любого адреса рабочего места — тогда решает viewFromHash().
 *
 * Разбор СОЗНАТЕЛЬНО не проверяет формат токена. Сейчас сервер выдаёт UUID
 * (apps/api/src/routes/lab.ts, crypto.randomUUID()), но проверка формата здесь
 * была бы вторым источником истины: сменись формат — валидная ссылка молча
 * увела бы зуботехника в рабочее место клиники. Существование заказа проверяет
 * сервер, и на неизвестный токен портал показывает человеческую ошибку.
 */
export function publicPortalRouteFromHash(
	hash: string,
): PublicPortalRoute | null {
	if (typeof hash !== "string" || !hash) return null;
	const path = hash.startsWith("#") ? hash.slice(1) : hash;

	/*
	 * Онлайн-запись разбирается ПЕРВОЙ и, в отличие от портала зуботехника,
	 * остаётся публичным адресом даже без идентификатора клиники.
	 *
	 * ПОЧЕМУ РАЗНО. У портала зуботехника без токена показать нечего — он ушёл бы
	 * в пустую страницу, поэтому такой адрес отдаётся рабочему месту. У страницы
	 * записи отказ написан (pages/PublicBookingWidget.tsx: «В ссылке не указана
	 * клиника… позвоните в клинику»). Вернуть здесь null значило бы открыть
	 * ПАЦИЕНТУ рабочее место клиники — тот самый дефект, из-за которого эта
	 * развилка и появилась, только теперь с клинической частью наружу.
	 */
	const pathNoQuery = path.split(/[?#]/, 1)[0] ?? "";
	const rawCleanSlugSegment = (raw: string): string | null => {
		if (!raw) return null;
		const decoded = decodeSegment(raw);
		if (!decoded || decoded === "." || decoded === ".." || decoded.includes("\\") || decoded.includes("..")) {
			return null;
		}
		return decoded;
	};

	if (pathNoQuery === "/embed" || pathNoQuery.startsWith(EMBED_BOOKING_PORTAL_PATH)) {
		const rest = pathNoQuery.slice("/embed".length).replace(/^\/+/, "");
		const segments = rest ? rest.split("/").filter(Boolean) : [];
		const seg0 = rawCleanSlugSegment(segments[0] ?? "");
		const seg1 = rawCleanSlugSegment(segments[1] ?? "");
		if (seg0 === "booking") {
			return { kind: "embed-booking", organizationId: seg1 };
		}
		if (seg0 && seg1 === "booking") {
			return { kind: "embed-booking", organizationId: seg0 };
		}
		return { kind: "embed-booking", organizationId: null };
	}

	if (pathNoQuery === "/p" || pathNoQuery.startsWith(PATIENT_PWA_SLUG_PORTAL_PATH)) {
		const rest = pathNoQuery.slice("/p".length).replace(/^\/+/, "");
		const segments = rest ? rest.split("/").filter(Boolean) : [];
		const slug = rawCleanSlugSegment(segments[0] ?? "");
		const subPath = rawCleanSlugSegment(segments[1] ?? "");
		if (subPath === "booking" || subPath === "book") {
			return {
				kind: "booking",
				organizationId: slug,
			};
		}
		return {
			kind: "cabinet",
			organizationId: slug,
		};
	}

	const bookingPaths = [
		PUBLIC_BOOKING_PORTAL_PATH,
		"/booking/",
		"/book/",
		"/portal/book/",
		"/portal/booking/",
	];
	for (const bPath of bookingPaths) {
		const bookingBase = bPath.replace(/\/$/, "");
		if (
			path === bookingBase ||
			path.startsWith(`${bookingBase}/`) ||
			path.startsWith(`${bookingBase}?`)
		) {
			const rawOrganizationId =
				path
					.slice(bookingBase.length)
					.replace(/^\//, "")
					.split(/[/?#&]/)[0] ?? "";
			return {
				kind: "booking",
				organizationId: decodeSegment(rawOrganizationId) || null,
			};
		}
	}

	for (const kioskPath of [KIOSK_PORTAL_PATH, CHECKIN_PORTAL_PATH, "/kiosk/"]) {
		const kioskBase = kioskPath.replace(/\/$/, "");
		if (
			path === kioskBase ||
			path.startsWith(`${kioskBase}/`) ||
			path.startsWith(`${kioskBase}?`)
		) {
			const rawOrg =
				path
					.slice(kioskBase.length)
					.replace(/^\//, "")
					.split(/[/?#&]/)[0] ?? "";
			return {
				kind: "kiosk",
				organizationId: decodeSegment(rawOrg) || null,
			};
		}
	}

	for (const cabinetPath of [CABINET_PORTAL_PATH, PATIENT_PORTAL_PATH]) {
		const cabinetBase = cabinetPath.replace(/\/$/, "");
		if (
			path === cabinetBase ||
			path.startsWith(`${cabinetBase}/`) ||
			path.startsWith(`${cabinetBase}?`)
		) {
			const rawOrg =
				path
					.slice(cabinetBase.length)
					.replace(/^\//, "")
					.split(/[/?#&]/)[0] ?? "";
			return {
				kind: "cabinet",
				organizationId: decodeSegment(rawOrg) || null,
			};
		}
	}

	for (const tgPath of [TGAPP_PORTAL_PATH, "/portal/tgapp", "/tgapp"]) {
		const tgBase = tgPath.replace(/\/$/, "");
		if (
			path === tgBase ||
			path.startsWith(`${tgBase}/`) ||
			path.startsWith(`${tgBase}?`)
		) {
			const queryIndex = path.indexOf("?");
			let rawOrg: string | null = null;
			let rawPatient: string | null = null;
			if (queryIndex !== -1) {
				const params = new URLSearchParams(path.slice(queryIndex));
				rawOrg = params.get("org") || params.get("organizationId");
				rawPatient = params.get("patientId") || params.get("patient");
			}
			if (!rawOrg) {
				const segment = path.slice(tgBase.length).replace(/^\//, "").split(/[/?#&]/)[0] ?? "";
				rawOrg = segment || null;
			}
			return {
				kind: "tgapp",
				organizationId: rawOrg ? decodeSegment(rawOrg) : null,
				patientId: rawPatient ? decodeSegment(rawPatient) : null,
			};
		}
	}

	for (const bPath of [BUDGET_PORTAL_PATH, "/public/budget/", "/public/budgets/"]) {
		if (path.startsWith(bPath)) {
			const rawToken = path.slice(bPath.length).split(/[/?#&]/)[0] ?? "";
			if (!rawToken) return null;
			const token = decodeSegment(rawToken);
			return token ? { kind: "budget", token } : null;
		}
	}

	for (const wPath of [WARRANTY_PORTAL_PATH, "/portal/warranty", "/warranty"]) {
		const wBase = wPath.replace(/\/$/, "");
		if (
			path === wBase ||
			path.startsWith(`${wBase}/`) ||
			path.startsWith(`${wBase}?`)
		) {
			const queryIndex = path.indexOf("?");
			let certNum: string | null = null;
			let cardNum: string | null = null;
			if (queryIndex !== -1) {
				const params = new URLSearchParams(path.slice(queryIndex));
				certNum = params.get("cert") || params.get("certificateNumber") || params.get("c");
				cardNum = params.get("card");
			}
			if (!certNum) {
				const segment = path.slice(wBase.length).replace(/^\//, "").split(/[/?#&]/)[0] ?? "";
				certNum = segment || null;
			}
			return {
				kind: "warranty",
				certificateNumber: certNum ? decodeSegment(certNum) : null,
				cardNumber: cardNum ? decodeSegment(cardNum) : null,
			};
		}
	}

	for (const pPath of ["/portal/photo-bridge", "/photo-bridge", "photo-bridge"]) {
		const pBase = pPath.replace(/\/$/, "");
		if (
			path === pBase ||
			path.startsWith(`${pBase}/`) ||
			path.startsWith(`${pBase}?`)
		) {
			const queryIndex = path.indexOf("?");
			let token: string | null = null;
			if (queryIndex !== -1) {
				const params = new URLSearchParams(path.slice(queryIndex));
				token = params.get("token");
			}
			if (!token) {
				const segment = path.slice(pBase.length).replace(/^\//, "").split(/[/?#&]/)[0] ?? "";
				token = segment || null;
			}
			return token ? { kind: "photo-bridge", token: decodeSegment(token) } : null;
		}
	}

	for (const cPath of [CONSENT_SIGN_PORTAL_PATH, "/consents/sign", "/portal/consent/sign"]) {
		const cBase = cPath.replace(/\/$/, "");
		if (
			path === cBase ||
			path.startsWith(`${cBase}/`) ||
			path.startsWith(`${cBase}?`)
		) {
			const queryIndex = path.indexOf("?");
			let token: string | null = null;
			let patientId: string | null = null;
			let consentKind: string | null = null;
			let visitId: string | null = null;
			if (queryIndex !== -1) {
				const params = new URLSearchParams(path.slice(queryIndex));
				token = params.get("token") || params.get("t");
				patientId = params.get("patientId") || params.get("patient");
				consentKind = params.get("kind") || params.get("consentKind");
				visitId = params.get("visitId");
			}
			if (!token) {
				const segment = path.slice(cBase.length).replace(/^\//, "").split(/[/?#&]/)[0] ?? "";
				token = segment || null;
			}
			return token
				? {
						kind: "consent-sign",
						token: decodeSegment(token),
						patientId: patientId ? decodeSegment(patientId) : undefined,
						consentKind: consentKind ? decodeSegment(consentKind) : undefined,
						visitId: visitId ? decodeSegment(visitId) : undefined,
					}
				: null;
		}
	}

	for (const impPath of [IMPLANT_PASSPORT_PORTAL_PATH, IMPLANT_PASSPORT_SHORT_PORTAL_PATH]) {
		if (pathNoQuery.startsWith(impPath)) {
			const rest = pathNoQuery.slice(impPath.length);
			const rawToken = rest.split("/", 1)[0] ?? "";
			const token = sanitizePublicImplantPassportSegment(rawToken);
			return token ? { kind: "implant-passport", token } : null;
		}
	}

	if (!path.startsWith(LAB_ORDER_PORTAL_PATH)) return null;

	// Хвост после токена отбрасывается: ссылку копируют в мессенджер, и он умеет
	// дописать к ней и «/», и параметры. Токен — только первый сегмент.
	const rawToken =
		path.slice(LAB_ORDER_PORTAL_PATH.length).split(/[/?#&]/)[0] ?? "";
	if (!rawToken) return null;

	const token = decodeSegment(rawToken);

	return token ? { kind: "lab-order", token } : null;
}

/**
 * Полный URL страницы онлайн-записи для клиники.
 *
 * Единый строитель: LabOrdersPanel копирует lab-order так же
 * (`origin + # + path`). Без orgId — null (нельзя отдать битую ссылку).
 * origin опционален для тестов без window.
 */
export function buildPublicBookingPortalUrl(
	organizationId: string,
	origin: string = typeof window !== "undefined" ? window.location.origin : "",
): string | null {
	const org = organizationId.trim();
	const base = origin.trim().replace(/\/$/, "");
	if (!org || !base) return null;
	const path = `${PUBLIC_BOOKING_PORTAL_PATH.replace(/\/$/, "")}/${encodeURIComponent(org)}`;
	return `${base}/#${path}`;
}

/**
 * Полный URL терминала самообслуживания / планшета экспресс-чекина.
 */
export function buildKioskPortalUrl(
	organizationId?: string | null,
	origin: string = typeof window !== "undefined" ? window.location.origin : "",
): string {
	const base = origin.trim().replace(/\/$/, "");
	const org = (organizationId || "").trim();
	const path = org
		? `${KIOSK_PORTAL_PATH.replace(/\/$/, "")}/${encodeURIComponent(org)}`
		: KIOSK_PORTAL_PATH.replace(/\/$/, "");
	return `${base}/#${path}`;
}

/**
 * Полный URL личного кабинета пациента (PWA / СБП).
 */
export function buildPatientCabinetPortalUrl(
	organizationId?: string | null,
	origin: string = typeof window !== "undefined" ? window.location.origin : "",
): string {
	const base = origin.trim().replace(/\/$/, "");
	const org = (organizationId || "").trim();
	const path = org
		? `${CABINET_PORTAL_PATH.replace(/\/$/, "")}/${encodeURIComponent(org)}`
		: CABINET_PORTAL_PATH.replace(/\/$/, "");
	return `${base}/#${path}`;
}

/**
 * Полный URL страницы согласования сметы пациентом.
 */
export function buildBudgetPortalUrl(
	token: string,
	origin: string = typeof window !== "undefined" ? window.location.origin : "",
): string | null {
	const tok = token.trim();
	const base = origin.trim().replace(/\/$/, "");
	if (!tok || !base) return null;
	const path = `${BUDGET_PORTAL_PATH.replace(/\/$/, "")}/${encodeURIComponent(tok)}`;
	return `${base}/#${path}`;
}

/**
 * Полный URL публичной проверки гарантийного паспорта по QR-коду.
 */
export function buildWarrantyPortalUrl(
	certificateNumber?: string | null,
	origin: string = typeof window !== "undefined" ? window.location.origin : "",
	cardNumber?: string | null,
): string {
	const base = origin.trim().replace(/\/$/, "");
	const cert = (certificateNumber || "").trim();
	const card = (cardNumber || "").trim();
	const queryParts: string[] = [];
	if (cert) queryParts.push(`cert=${encodeURIComponent(cert)}`);
	if (card) queryParts.push(`card=${encodeURIComponent(card)}`);
	const qs = queryParts.length > 0 ? `?${queryParts.join("&")}` : "";
	const path = `${WARRANTY_PORTAL_PATH.replace(/\/$/, "")}${qs}`;
	return base ? `${base}/#${path}` : `/#${path}`;
}

/**
 * Полный URL страницы дистанционного подписания информированного согласия (ИДС).
 */
export function buildConsentSignPortalUrl(
	token: string,
	origin: string = typeof window !== "undefined" ? window.location.origin : "",
	patientId?: string | null,
	consentKind?: string | null,
): string {
	const base = origin.trim().replace(/\/$/, "");
	const params = new URLSearchParams({ token: token.trim() });
	if (patientId) params.set("patientId", patientId);
	if (consentKind) params.set("kind", consentKind);
	const path = `${CONSENT_SIGN_PORTAL_PATH}?${params.toString()}`;
	return base ? `${base}/#${path}` : `/#${path}`;
}

/**
 * Извлекает код паспорта имплантата из API-пути `qrPublicPath` (`/api/public/implant-passport/<код>`)
 * или из пути публичной страницы (`/portal/implant-passport/<код>`, `/implant-passport/<код>`).
 */
export function extractTokenFromQrPublicPath(qrPublicPath: string | null | undefined): string | null {
	if (typeof qrPublicPath !== "string") return null;
	const trimmed = qrPublicPath.trim();
	if (!trimmed) return null;

	let pathname = trimmed;
	if (/^https?:\/\//i.test(trimmed)) {
		try {
			pathname = new URL(trimmed).pathname;
		} catch (err: unknown) {
			clientLogger.warn("[publicPortalRoute] Malformed URL in qrPublicPath", {
				error: err instanceof Error ? err.message : String(err),
			});
			return null;
		}
	} else if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
		return null;
	} else {
		pathname = trimmed.split(/[?#]/, 1)[0] ?? "";
	}

	for (const prefix of [
		PUBLIC_IMPLANT_PASSPORT_API_PREFIX,
		IMPLANT_PASSPORT_PORTAL_PATH,
		IMPLANT_PASSPORT_SHORT_PORTAL_PATH,
	]) {
		if (pathname.startsWith(prefix)) {
			const rawToken = pathname.slice(prefix.length).split("/", 1)[0] ?? "";
			return sanitizePublicImplantPassportSegment(rawToken);
		}
	}
	return null;
}

/**
 * Полный URL публичной страницы паспорта имплантата по QR-коду.
 * Возвращает null для пустого или небезопасного кода.
 */
export function buildPublicImplantPassportUrl(
	token: string,
	origin: string = typeof window !== "undefined" ? window.location.origin : "",
): string | null {
	if (typeof token !== "string") return null;
	const cleanToken = sanitizePublicImplantPassportSegment(token);
	if (!cleanToken) return null;
	const cleanOrigin = origin.trim().replace(/\/$/, "");
	const base = cleanOrigin === "null" ? "" : cleanOrigin;
	const path = `${IMPLANT_PASSPORT_PORTAL_PATH}${encodeURIComponent(cleanToken)}`;
	return base ? `${base}/#${path}` : `/#${path}`;
}
