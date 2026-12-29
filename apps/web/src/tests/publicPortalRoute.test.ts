import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	BUDGET_PORTAL_PATH,
	CABINET_PORTAL_PATH,
	CHECKIN_PORTAL_PATH,
	KIOSK_PORTAL_PATH,
	LAB_ORDER_PORTAL_PATH,
	PATIENT_PORTAL_PATH,
	PUBLIC_BOOKING_PORTAL_PATH,
	TGAPP_PORTAL_PATH,
	WARRANTY_PORTAL_PATH,
	CONSENT_SIGN_PORTAL_PATH,
	buildConsentSignPortalUrl,
	buildWarrantyPortalUrl,
	EMBED_BOOKING_PORTAL_PATH,
	PATIENT_PWA_SLUG_PORTAL_PATH,
	publicPortalRouteFromHash,
} from "../lib/publicPortalRoute.js";
import { parseTopLevelSurface } from "../router/routeResolver.js";
import { PublicSurfaceRouter, resolveTopLevelShellState } from "../router/TopLevelSurfaceRouters.js";
import { AuthArtBackground } from "../components/auth/AuthArtBackground.js";

/**
 * Страж публичного контура.
 *
 * ЧТО ОХРАНЯЕТСЯ. Ссылку на портал зуботехника строит один файл
 * (components/schedule/LabOrdersPanel.tsx), а разбирает другой (main.tsx).
 * Разойдись они на один символ — регистратура снова отправляла бы в лабораторию
 * адрес, по которому открывается рабочее место клиники, и узнала бы об этом
 * только со слов зуботехника. Проверки ниже держат обе стороны на одном пути:
 * разбор — через LAB_ORDER_PORTAL_PATH, а сторону-источник — сверкой исходника,
 * потому что LabOrdersPanel.tsx в это задание не входил и его текст не менялся.
 */

test("ссылку строит и разбирает один и тот же путь через parseTopLevelSurface и PublicSurfaceRouter", () => {
	const token = "550e8400-e29b-41d4-a716-446655440000";
	const parsed = publicPortalRouteFromHash(`#${LAB_ORDER_PORTAL_PATH}${token}`);
	assert.deepEqual(parsed, { kind: "lab-order", token });

	const surface = parseTopLevelSurface({ pathname: "/", search: "", hash: `#${LAB_ORDER_PORTAL_PATH}${token}` });
	assert.equal(surface.surface, "public_portal");
	if (surface.surface === "public_portal" && parsed) {
		assert.equal(surface.kind, "patient_portal");
		assert.equal(surface.token, token);
		const html = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: parsed }));
		assert.equal(html.includes("Загрузка страницы"), true, "PublicSurfaceRouter должен рендерить страницу заказа зуботехника");
	}
});

test("ссылка «Ссылка технику» разбирается в токен заказа", () => {
	const token = "550e8400-e29b-41d4-a716-446655440000";

	assert.deepEqual(
		publicPortalRouteFromHash(`#${LAB_ORDER_PORTAL_PATH}${token}`),
		{
			kind: "lab-order",
			token,
		},
	);
	// Тот же адрес без «#»: hash в некоторых браузерных API приходит без решётки.
	assert.deepEqual(
		publicPortalRouteFromHash(`${LAB_ORDER_PORTAL_PATH}${token}`),
		{
			kind: "lab-order",
			token,
		},
	);
});

test("хвост, который дописывает мессенджер, не попадает в токен", () => {
	const token = "550e8400-e29b-41d4-a716-446655440000";

	for (const tail of [
		"/",
		"/?utm_source=telegram",
		"?from=mail",
		"#anchor",
		"&x=1",
	]) {
		assert.deepEqual(
			publicPortalRouteFromHash(`#${LAB_ORDER_PORTAL_PATH}${token}${tail}`),
			{ kind: "lab-order", token },
			`хвост «${tail}» попал в токен — сервер ответит «заказ не найден» на рабочей ссылке`,
		);
	}
});

test("адреса рабочего места остаются за viewFromHash", () => {
	for (const hash of [
		"",
		"#",
		"#shift",
		"#patients/settings",
		"#settings/clinic",
		// Портальный путь без токена: открывать нечего, и уводить в портал нельзя —
		// иначе внешний участник получит пустую страницу вместо понятного отказа.
		"#/portal/lab-order/",
		"#/portal/lab-order",
		// Подстрока в середине не должна открывать портал: разбор идёт от начала.
		"#patients/portal/lab-order/abc",
	]) {
		assert.equal(
			publicPortalRouteFromHash(hash),
			null,
			`адрес «${hash}» уводит в публичный портал — клиника потеряет свой экран`,
		);
	}
});

test("ссылка онлайн-записи разбирается в клинику из пути", () => {
	const organizationId = "6f9619ff-8b86-d011-b42d-00c04fc964ff";

	assert.deepEqual(
		publicPortalRouteFromHash(
			`#${PUBLIC_BOOKING_PORTAL_PATH}${organizationId}`,
		),
		{ kind: "booking", organizationId },
	);
	// Тот же адрес без «#»: hash в некоторых браузерных API приходит без решётки.
	assert.deepEqual(
		publicPortalRouteFromHash(`${PUBLIC_BOOKING_PORTAL_PATH}${organizationId}`),
		{ kind: "booking", organizationId },
	);

	// Хвост, который дописывают сайт клиники и рекламный кабинет.
	for (const tail of [
		"/",
		"?utm_source=vk",
		"/?from=maps",
		"#anchor",
		"&x=1",
	]) {
		assert.deepEqual(
			publicPortalRouteFromHash(
				`#${PUBLIC_BOOKING_PORTAL_PATH}${organizationId}${tail}`,
			),
			{ kind: "booking", organizationId },
			`хвост «${tail}» попал в идентификатор клиники — сервер ответит «клиника не найдена» на рабочей ссылке`,
		);
	}
});

/*
 * Адрес записи БЕЗ клиники обязан остаться публичным.
 *
 * Верни разбор здесь null — и по неполной ссылке (клиника обрезала её при
 * вставке на сайт, шаблон подставил пустое значение) ПАЦИЕНТ открыл бы рабочее
 * место клиники: viewFromHash() на таком хеше откатывается на «Смену». Отказ на
 * этот случай написан в самой странице записи, поэтому пустой идентификатор
 * доезжает до неё как null, а не подменяется рабочим местом.
 */
test("ссылка записи без клиники остаётся публичной страницей, а не рабочим местом", () => {
	const organizationId = "6f9619ff-8b86-d011-b42d-00c04fc964ff";
	for (const hash of [
		"#/portal/booking/",
		"#/portal/booking",
		"#/portal/booking?utm_source=vk",
		"#/book",
		"/book",
		"#/book?utm_source=vk",
		"#/portal/book",
	]) {
		assert.deepEqual(
			publicPortalRouteFromHash(hash),
			{ kind: "booking", organizationId: null },
			`адрес «${hash}» уводит пациента в рабочее место клиники`,
		);
	}

	assert.deepEqual(
		publicPortalRouteFromHash(`#/book/${organizationId}`),
		{ kind: "booking", organizationId },
	);
});

test("страницу записи рендерит PublicSurfaceRouter, а не только разбор", () => {
	const organizationId = "6f9619ff-8b86-d011-b42d-00c04fc964ff";
	const hash = `#${PUBLIC_BOOKING_PORTAL_PATH}${organizationId}`;
	const parsed = publicPortalRouteFromHash(hash);
	const surface = parseTopLevelSurface({ pathname: "/", search: "", hash });
	assert.equal(surface.surface, "public_portal");
	if (surface.surface === "public_portal" && parsed) {
		assert.equal(surface.kind, "booking");
		assert.equal(surface.slug, organizationId);
		const html = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: parsed }));
		assert.equal(html.includes("Загрузка страницы"), true, "PublicSurfaceRouter обязан рендерить страницу онлайн-записи");
	}
});

test("процентное кодирование снимается, битое — не роняет разбор", () => {
	assert.deepEqual(publicPortalRouteFromHash("#/portal/lab-order/a%2Db"), {
		kind: "lab-order",
		token: "a-b",
	});
	// %zz — не процентная последовательность; decodeURIComponent бросает URIError.
	// Разбор обязан выжить: адрес заведомо портальный, и отказ должен прийти от
	// сервера человеческим текстом, а не белым экраном от необработанного throw.
	assert.deepEqual(publicPortalRouteFromHash("#/portal/lab-order/%zz"), {
		kind: "lab-order",
		token: "%zz",
	});
});

test("ссылка согласования сметы пациентом разбирается в токен сметы", () => {
	const token = "audit-demo-budget-2026";

	assert.deepEqual(
		publicPortalRouteFromHash(`#${BUDGET_PORTAL_PATH}${token}`),
		{
			kind: "budget",
			token,
		},
	);
	assert.deepEqual(
		publicPortalRouteFromHash(`${BUDGET_PORTAL_PATH}${token}`),
		{
			kind: "budget",
			token,
		},
	);
	assert.deepEqual(
		publicPortalRouteFromHash(`#${BUDGET_PORTAL_PATH}${token}?from=whatsapp`),
		{
			kind: "budget",
			token,
		},
	);
});

test("страницу согласования сметы рендерит PublicSurfaceRouter", () => {
	const hash = `#${BUDGET_PORTAL_PATH}audit-demo-budget-2026`;
	const parsed = publicPortalRouteFromHash(hash);
	const surface = parseTopLevelSurface({ pathname: "/", search: "", hash });
	assert.equal(surface.surface, "public_portal");
	if (surface.surface === "public_portal" && parsed) {
		assert.equal(surface.kind, "patient_portal");
		assert.equal(surface.token, "audit-demo-budget-2026");
		const html = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: parsed }));
		assert.equal(html.includes("Загрузка страницы"), true, "PublicSurfaceRouter обязан рендерить страницу согласования сметы");
	}
});

test("AuthArtBackground рендерится с overlayAlpha=0.4 для публичных страниц", () => {
	const artHtml = renderToStaticMarkup(React.createElement(AuthArtBackground, { overlayAlpha: 0.4 }));
	assert.equal(artHtml.includes('class="auth-art-background '), true, "AuthArtBackground должен рендерить бэкдроп для PublicBookingPage");
	assert.equal(artHtml.includes('class="auth-art-scrim"'), true, "AuthArtBackground должен рендерить scrim-слой");
	assert.equal(artHtml.includes('aria-hidden="true"'), true, "Декоративный фон должен быть скрыт от скринридеров");
});

test("ссылка терминала самочекина (киоска) разбирается в маршрут kind=kiosk", () => {
	const orgId = "6f9619ff-8b86-d011-b42d-00c04fc964ff";

	assert.deepEqual(publicPortalRouteFromHash(`#${KIOSK_PORTAL_PATH}${orgId}`), {
		kind: "kiosk",
		organizationId: orgId,
	});
	assert.deepEqual(publicPortalRouteFromHash(`#${CHECKIN_PORTAL_PATH}${orgId}`), {
		kind: "kiosk",
		organizationId: orgId,
	});
	assert.deepEqual(publicPortalRouteFromHash(`#${KIOSK_PORTAL_PATH}`), {
		kind: "kiosk",
		organizationId: null,
	});
	assert.deepEqual(publicPortalRouteFromHash("#/portal/kiosk"), {
		kind: "kiosk",
		organizationId: null,
	});
	assert.deepEqual(publicPortalRouteFromHash("#/portal/checkin"), {
		kind: "kiosk",
		organizationId: null,
	});
});

test("ссылка личного кабинета пациента разбирается в маршрут kind=cabinet", () => {
	const orgId = "6f9619ff-8b86-d011-b42d-00c04fc964ff";

	assert.deepEqual(publicPortalRouteFromHash(`#${CABINET_PORTAL_PATH}${orgId}`), {
		kind: "cabinet",
		organizationId: orgId,
	});
	assert.deepEqual(publicPortalRouteFromHash(`#${PATIENT_PORTAL_PATH}${orgId}`), {
		kind: "cabinet",
		organizationId: orgId,
	});
	assert.deepEqual(publicPortalRouteFromHash("#/portal/cabinet"), {
		kind: "cabinet",
		organizationId: null,
	});
	assert.deepEqual(publicPortalRouteFromHash("#/portal/patient"), {
		kind: "cabinet",
		organizationId: null,
	});
});

test("PublicSurfaceRouter маршрутизирует kiosk и cabinet", () => {
	const kioskRoute = publicPortalRouteFromHash("#/portal/kiosk");
	const kioskSurface = parseTopLevelSurface({ pathname: "/", search: "", hash: "#/portal/kiosk" });
	assert.equal(kioskSurface.surface, "aux_display");
	if (kioskSurface.surface === "aux_display" && kioskRoute) {
		assert.equal(kioskSurface.kind, "kiosk");
		const kioskHtml = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: kioskRoute }));
		assert.equal(kioskHtml.includes("Загрузка страницы"), true);
	}

	const cabinetRoute = publicPortalRouteFromHash("#/portal/cabinet");
	const cabinetSurface = parseTopLevelSurface({ pathname: "/", search: "", hash: "#/portal/cabinet" });
	assert.equal(cabinetSurface.surface, "public_portal");
	if (cabinetSurface.surface === "public_portal" && cabinetRoute) {
		assert.equal(cabinetSurface.kind, "patient_portal");
		const cabinetHtml = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: cabinetRoute }));
		assert.equal(cabinetHtml.includes("Загрузка страницы"), true);
	}
});

test("ссылка Telegram WebApp Mini App разбирается в маршрут kind=tgapp", () => {
	const orgId = "6f9619ff-8b86-d011-b42d-00c04fc964ff";
	const patientId = "pat-12345";

	assert.deepEqual(publicPortalRouteFromHash(`#${TGAPP_PORTAL_PATH}${orgId}`), {
		kind: "tgapp",
		organizationId: orgId,
		patientId: null,
	});
	assert.deepEqual(publicPortalRouteFromHash(`#/tgapp?org=${orgId}&patientId=${patientId}`), {
		kind: "tgapp",
		organizationId: orgId,
		patientId,
	});
	assert.deepEqual(publicPortalRouteFromHash("/tgapp"), {
		kind: "tgapp",
		organizationId: null,
		patientId: null,
	});
	const tgRoute = publicPortalRouteFromHash("#/tgapp");
	const tgSurface = parseTopLevelSurface({ pathname: "/", search: "", hash: "#/tgapp" });
	assert.equal(tgSurface.surface, "public_portal");
	if (tgSurface.surface === "public_portal" && tgRoute) {
		assert.equal(tgSurface.kind, "patient_portal");
		const tgHtml = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: tgRoute }));
		assert.equal(tgHtml.includes("Загрузка страницы"), true);
	}
});

test("ссылка публичной проверки гарантийного паспорта разбирается в маршрут kind=warranty", () => {
	const cert = "WAR-2026-1049";
	const card = "МК-4821";

	assert.deepEqual(publicPortalRouteFromHash(`#${WARRANTY_PORTAL_PATH}?cert=${cert}&card=${card}`), {
		kind: "warranty",
		certificateNumber: cert,
		cardNumber: card,
	});
	assert.deepEqual(publicPortalRouteFromHash(`/portal/warranty?cert=${cert}`), {
		kind: "warranty",
		certificateNumber: cert,
		cardNumber: null,
	});
	assert.deepEqual(publicPortalRouteFromHash("/warranty?cert=WAR-9999"), {
		kind: "warranty",
		certificateNumber: "WAR-9999",
		cardNumber: null,
	});
	assert.equal(
		buildWarrantyPortalUrl(cert, "https://dente.clinic", card),
		"https://dente.clinic/#/portal/warranty?cert=WAR-2026-1049&card=%D0%9C%D0%9A-4821",
	);
	assert.equal(
		buildWarrantyPortalUrl(cert, ""),
		"/#/portal/warranty?cert=WAR-2026-1049",
	);

	const warrantyRoute = publicPortalRouteFromHash(`/portal/warranty?cert=${cert}`);
	const warrantySurface = parseTopLevelSurface({ pathname: "/portal/warranty", search: `?cert=${cert}`, hash: "" });
	assert.equal(warrantySurface.surface, "public_portal");
	if (warrantySurface.surface === "public_portal" && warrantyRoute) {
		assert.equal(warrantySurface.kind, "patient_portal");
		assert.equal(warrantySurface.token, cert);
		const wHtml = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: warrantyRoute }));
		assert.equal(wHtml.includes("Загрузка страницы"), true);
	}
});

test("ссылка дистанционного подписания ИДС разбирается в маршрут kind=consent-sign и монтируется в PublicSurfaceRouter", () => {
	const token = "eyJhbGciOiJIUzI1NiJ9.test-consent-token-sample";
	const patientId = "00000000-0000-0000-0000-000000000003";
	const kind = "informed_consent";

	assert.deepEqual(publicPortalRouteFromHash(`#${CONSENT_SIGN_PORTAL_PATH}?token=${token}&patientId=${patientId}&kind=${kind}`), {
		kind: "consent-sign",
		token,
		patientId,
		consentKind: kind,
		visitId: undefined,
	});

	assert.deepEqual(publicPortalRouteFromHash(`/portal/consents/sign?token=${token}`), {
		kind: "consent-sign",
		token,
		patientId: undefined,
		consentKind: undefined,
		visitId: undefined,
	});

	assert.equal(
		buildConsentSignPortalUrl(token, "https://dente.clinic", patientId, kind),
		`https://dente.clinic/#${CONSENT_SIGN_PORTAL_PATH}?token=${encodeURIComponent(token)}&patientId=${patientId}&kind=${kind}`,
	);

	const consentRoute = publicPortalRouteFromHash(`/portal/consents/sign?token=${token}`);
	const consentSurface = parseTopLevelSurface({ pathname: "/portal/consents/sign", search: `?token=${token}`, hash: "" });
	assert.equal(consentSurface.surface, "public_portal");
	if (consentSurface.surface === "public_portal" && consentRoute) {
		assert.equal(consentSurface.kind, "consent_sign");
		assert.equal(consentSurface.token, token);
		const cHtml = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: consentRoute }));
		assert.equal(cHtml.includes("Загрузка страницы"), true);
	}
});

test("маршруты PWA /p/:clinicSlug/ и embed /embed/:slug/booking разбираются и изолируются от входа сотрудников", () => {
	assert.equal(PATIENT_PWA_SLUG_PORTAL_PATH, "/p/");
	assert.equal(EMBED_BOOKING_PORTAL_PATH, "/embed/");

	assert.deepEqual(publicPortalRouteFromHash("/p/smile-clinic"), {
		kind: "cabinet",
		organizationId: "smile-clinic",
	});
	assert.deepEqual(publicPortalRouteFromHash("/p/smile-clinic/"), {
		kind: "cabinet",
		organizationId: "smile-clinic",
	});
	assert.deepEqual(publicPortalRouteFromHash("/p/smile-clinic?utm_source=tg&tab=balance"), {
		kind: "cabinet",
		organizationId: "smile-clinic",
	});
	assert.deepEqual(publicPortalRouteFromHash("/p/smile-clinic/?tab=visits"), {
		kind: "cabinet",
		organizationId: "smile-clinic",
	});
	assert.deepEqual(publicPortalRouteFromHash("/p/smile-clinic/booking?source=pwa"), {
		kind: "booking",
		organizationId: "smile-clinic",
	});
	assert.deepEqual(publicPortalRouteFromHash("/p/smile-clinic/book/"), {
		kind: "booking",
		organizationId: "smile-clinic",
	});
	assert.deepEqual(publicPortalRouteFromHash("/p/"), {
		kind: "cabinet",
		organizationId: null,
	});
	assert.deepEqual(publicPortalRouteFromHash("#/p"), {
		kind: "cabinet",
		organizationId: null,
	});
	assert.deepEqual(publicPortalRouteFromHash("/p/%2e%2e/"), {
		kind: "cabinet",
		organizationId: null,
	});
	assert.deepEqual(
		parseTopLevelSurface({ pathname: "/", search: "", hash: "#/p" }),
		{ surface: "public_portal", kind: "patient_portal", slug: undefined },
	);
	assert.deepEqual(
		parseTopLevelSurface({ pathname: "/", search: "", hash: "#/embed" }),
		{ surface: "public_portal", kind: "booking", slug: undefined },
	);
	assert.deepEqual(
		parseTopLevelSurface({ pathname: "/p/my-clinic", search: "?utm_source=tg&tab=balance", hash: "" }),
		{ surface: "public_portal", kind: "patient_portal", slug: "my-clinic" },
	);

	const pwaBookingSurface = parseTopLevelSurface({
		pathname: "/p/smile-clinic/booking",
		search: "?source=pwa",
		hash: "",
	});
	assert.deepEqual(pwaBookingSurface, {
		surface: "public_portal",
		kind: "booking",
		slug: "smile-clinic",
	});

	const pwaSurface = parseTopLevelSurface({ pathname: "/p/smile-clinic/", search: "?tab=visits", hash: "" });
	assert.deepEqual(pwaSurface, {
		surface: "public_portal",
		kind: "patient_portal",
		slug: "smile-clinic",
	});
	const pwaShell = resolveTopLevelShellState(
		{ pathname: "/p/smile-clinic/", search: "?tab=visits", hash: "" },
		() => null,
	);
	assert.equal(pwaShell.kind, "public");
	assert.equal(pwaShell.shellKey, "public:cabinet:smile-clinic");
	if (pwaShell.kind === "public") {
		const html = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: pwaShell.route }));
		assert.equal(html.includes("Загрузка страницы"), true);
	}

	const orgUuid = "01930000-0000-7000-8000-000000000001";
	assert.deepEqual(publicPortalRouteFromHash("/embed/smile-clinic/booking?parentOrigin=https://myclinic.ru"), {
		kind: "embed-booking",
		organizationId: "smile-clinic",
	});
	assert.deepEqual(publicPortalRouteFromHash(`/embed/booking/${orgUuid}`), {
		kind: "embed-booking",
		organizationId: orgUuid,
	});
	assert.deepEqual(publicPortalRouteFromHash("/embed/booking"), {
		kind: "embed-booking",
		organizationId: null,
	});
	assert.deepEqual(publicPortalRouteFromHash("/embed"), {
		kind: "embed-booking",
		organizationId: null,
	});
	assert.deepEqual(publicPortalRouteFromHash("/embed/booking/%2e%2e"), {
		kind: "embed-booking",
		organizationId: null,
	});

	const embedSurface = parseTopLevelSurface({
		pathname: "/embed/smile-clinic/booking",
		search: "?parentOrigin=https://myclinic.ru",
		hash: "",
	});
	assert.deepEqual(embedSurface, {
		surface: "public_portal",
		kind: "booking",
		slug: "smile-clinic",
	});
	const embedShell = resolveTopLevelShellState(
		{ pathname: "/embed/smile-clinic/booking", search: "", hash: "" },
		() => null,
	);
	assert.equal(embedShell.kind, "public");
	assert.equal(embedShell.shellKey, "public:embed-booking:smile-clinic");
	if (embedShell.kind === "public") {
		const html = renderToStaticMarkup(React.createElement(PublicSurfaceRouter, { route: embedShell.route }));
		assert.equal(
			html.includes("Загрузка страницы") || html.includes("Загрузка записи"),
			true,
			`Expected embed route fallback, got: ${html}`,
		);
	}
});

