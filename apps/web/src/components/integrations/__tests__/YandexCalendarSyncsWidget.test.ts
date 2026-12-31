import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	classifyHttp,
	parseYandexNotConfiguredPayload,
	readSyncItems,
	resolveYandexExternalSubscriptionUrl,
	sanitizeCalendarUrl,
	stateCopy,
	syncStatusBadge,
	YandexCalendarSyncsWidget,
	type YandexLoadState,
} from "../YandexCalendarSyncsWidget";
import {
	DoctorCalendarSyncLinks,
	resolveSafeCalendarSubscriptionLinks,
} from "../../schedule/calendarSync/DoctorCalendarSyncLinks";
import { SettingsProfileYandexSection } from "../../settings/SettingsProfileYandexSection";

test("YandexCalendarSyncsWidget — classifyHttp accurately resolves status codes including 501", () => {
	assert.deepEqual(classifyHttp(404), { kind: "missing" });
	assert.deepEqual(classifyHttp(401), { kind: "unauthorized" });
	assert.deepEqual(classifyHttp(403), { kind: "unauthorized" });
	assert.equal(classifyHttp(501).kind, "not_configured");
	assert.deepEqual(classifyHttp(500), { kind: "server_error", status: 500 });
	assert.deepEqual(classifyHttp(502), { kind: "server_error", status: 502 });
});

test("YandexCalendarSyncsWidget — readSyncItems handles empty, valid, and unreadable payloads with 8-day horizon", () => {
	assert.deepEqual(readSyncItems([]), { kind: "empty" });
	assert.deepEqual(readSyncItems("invalid string"), { kind: "unreadable" });
	assert.deepEqual(readSyncItems(null), { kind: "unreadable" });
	assert.deepEqual(readSyncItems([{ broken: true }]), { kind: "unreadable" });

	const validPayload = [
		{
			id: "sync-1",
			organizationId: "org-1",
			doctorName: "Барабаш С.В.",
			yandexCalendarId: "cal-101",
			syncStatus: "synced",
			lastSyncedAt: "2026-09-24T12:00:00Z",
		},
	];

	const parsed = readSyncItems(validPayload);
	assert.equal(parsed.kind, "ok");
	if (parsed.kind === "ok") {
		assert.equal(parsed.items.length, 1);
		assert.equal(parsed.items[0]?.doctorName, "Барабаш С.В.");
		assert.equal(parsed.items[0]?.yandexCalendarId, "cal-101");
		assert.equal(parsed.items[0]?.syncHorizonDays, 8);
		assert.equal(parsed.items[0]?.timezone, "MSK");
		assert.equal(parsed.items[0]?.overlapCount, 0);
	}
});

test("YandexCalendarSyncsWidget — syncStatusBadge maps statuses with design tokens and zero raw hex", () => {
	const synced = syncStatusBadge("synced");
	assert.equal(synced.label, "Синхронизировано");
	assert.ok(synced.className.includes("var(--ok-bg)"));
	assert.ok(synced.className.includes("var(--ok-fg)"));
	assert.ok(synced.className.includes("var(--ok-border)"));
	assert.equal(/emerald|rose|amber/.test(synced.className), false);

	const error = syncStatusBadge("error");
	assert.equal(error.label, "Ошибка синхронизации");
	assert.ok(error.className.includes("var(--bad-bg)"));
	assert.ok(error.className.includes("var(--bad-fg)"));
	assert.ok(error.className.includes("var(--bad-line)"));
	assert.equal(/emerald|rose|amber/.test(error.className), false);

	const pending = syncStatusBadge("pending");
	assert.equal(pending.label, "Ожидает синхронизации");
	assert.ok(pending.className.includes("var(--warn-bg)"));
	assert.ok(pending.className.includes("var(--warn-fg)"));
	assert.ok(pending.className.includes("var(--warn-border)"));
	assert.equal(/emerald|rose|amber/.test(pending.className), false);

	const unknown = syncStatusBadge("wat");
	assert.equal(unknown.label, "Статус неизвестен");
	assert.equal(/var\(--[\w-]+\s*,/.test(unknown.className), false);

	const notConfigured = syncStatusBadge("not_configured");
	assert.equal(notConfigured.label, "Не настроено");
	assert.equal(notConfigured.className.includes("var(--ok-bg)"), false);
	assert.equal(notConfigured.className.includes("var(--bad-bg)"), false);
	assert.equal(/emerald|rose|amber/.test(notConfigured.className), false);
});

test("YandexCalendarSyncsWidget — parseYandexNotConfiguredPayload parses 501 auth/sync responses and scrubs env names", () => {
	const authPayload = {
		error: "YandexCalendarNotConfigured",
		configured: false,
		connected: false,
		icsFeedAvailable: true,
		message:
			"Подключение Яндекс Календаря не настроено: укажите YANDEX_CALENDAR_CLIENT_ID. Сейчас доступна подписка на расписание по ссылке .ics.",
	};
	const parsedAuth = parseYandexNotConfiguredPayload(501, authPayload);
	assert.ok(parsedAuth);
	assert.equal(parsedAuth.icsFeedAvailable, true);
	assert.equal(parsedAuth.icsFeedUrl, null);
	assert.equal(parsedAuth.message.includes("YANDEX_CALENDAR_CLIENT_ID"), false);
	assert.equal(parsedAuth.message.includes("501"), false);

	const syncPayload = {
		error: "YandexCalendarSyncNotConfigured",
		status: "not_configured",
		needsReauth: false,
		connected: false,
		icsFeedUrl: "/api/schedule/ical/doctor/tok-abc.ics",
		message:
			"Прямая синхронизация с Яндекс Календарём не подключена. Используйте подписку на расписание по ссылке .ics или CalDAV.",
	};
	const parsedSync = parseYandexNotConfiguredPayload(501, syncPayload);
	assert.ok(parsedSync);
	assert.equal(parsedSync.icsFeedAvailable, true);
	assert.equal(parsedSync.icsFeedUrl, "/api/schedule/ical/doctor/tok-abc.ics");
	assert.equal(parsedSync.message.includes("CalDAV"), false);

	assert.equal(parseYandexNotConfiguredPayload(500, { error: "InternalServerError" }), null);
	assert.equal(parseYandexNotConfiguredPayload(200, { authUrl: "https://oauth.yandex.ru/authorize" }), null);
});

test("YandexCalendarSyncsWidget — sanitizeCalendarUrl blocks unsafe protocols", () => {
	assert.equal(sanitizeCalendarUrl("/api/schedule/ical/doctor/test.ics"), "/api/schedule/ical/doctor/test.ics");
	assert.equal(sanitizeCalendarUrl("https://oauth.yandex.ru/authorize?x=1"), "https://oauth.yandex.ru/authorize?x=1");
	assert.equal(sanitizeCalendarUrl("webcal://clinic.example/feed.ics"), "webcal://clinic.example/feed.ics");
	assert.equal(sanitizeCalendarUrl("javascript:alert(1)"), null);
	assert.equal(sanitizeCalendarUrl("//evil.example/feed.ics"), null);
});

test("YandexCalendarSyncsWidget — renders calm .ics subscription UX for 501 and not_configured rows", () => {
	const widgetHtml = renderToStaticMarkup(
		React.createElement(YandexCalendarSyncsWidget, {
			initialState: {
				kind: "not_configured",
				icsFeedAvailable: true,
				icsFeedUrl: "/api/schedule/ical/doctor/sample.ics",
			},
		}),
	);
	assert.ok(widgetHtml.includes("Синхронизация с Яндекс Календарём"));
	assert.equal(widgetHtml.includes("Двусторонняя"), false);
	assert.ok(widgetHtml.includes("Расписание на 8 дней вперёд"));
	assert.ok(widgetHtml.includes("Прямая синхронизация не подключена"));
	assert.ok(widgetHtml.includes("Только выгрузка из DENTE"));
	assert.equal(widgetHtml.includes("Без наложений визитов"), false);
	assert.equal(widgetHtml.includes("yandex-calendar-timezone-chip"), false);
	assert.equal(widgetHtml.includes("каждые 15 минут"), false);
	assert.ok(widgetHtml.includes("Проверить связь"));
	assert.ok(widgetHtml.includes("scroll-mt-24 sm:scroll-mt-48"));
	assert.ok(widgetHtml.includes("Время устройства"));
	assert.equal(widgetHtml.includes("На устройстве"), false);
	assert.equal(widgetHtml.includes("Локальное"), false);
	assert.equal(widgetHtml.includes("подтягиваться"), false);
	assert.ok(widgetHtml.includes("Подписка по ссылке"));
	assert.ok(widgetHtml.includes("Скопировать ссылку"));
	assert.ok(widgetHtml.includes("Скачать файл (.ics)"));
	assert.ok(widgetHtml.includes("yandex-calendar-ics-banner"));
	assert.ok(widgetHtml.includes("yandex-calendar-ics-download-link"));
	assert.ok(widgetHtml.includes("yandex-calendar-ics-copy-btn"));
	assert.equal(widgetHtml.includes("Ошибка 501"), false);
	assert.equal(widgetHtml.includes("Синхронизировано"), false);
	assert.equal(widgetHtml.includes("YANDEX_CALENDAR_CLIENT_ID"), false);
	assert.equal(widgetHtml.includes("yandex-calendar-sync-btn"), false);

	const notConfiguredRowState: YandexLoadState = {
		kind: "ok",
		items: [
			{
				id: "sync-nc-1",
				organizationId: "org-1",
				doctorName: "Иванов И.И.",
				yandexCalendarId: "cal-1",
				syncStatus: "not_configured",
				lastSyncedAt: null,
			},
		],
	};
	const rowCopy = stateCopy(notConfiguredRowState);
	assert.equal(rowCopy.tone, "info");
	assert.ok(rowCopy.headline.includes("не подключена"));
	assert.equal(rowCopy.headline.includes("Подключено"), false);

	const profileHtml = renderToStaticMarkup(
		React.createElement(SettingsProfileYandexSection, {
			profile: { id: "doc-1", fullName: "Иванов И.И.", role: "doctor" },
			initialNotConfigured: {
				message: "Прямая синхронизация пока не подключена. Используйте подписку по ссылке .ics.",
				icsFeedUrl: "/api/schedule/ical/doctor/sample.ics",
			},
		}),
	);
	assert.ok(profileHtml.includes("settings-yandex-ics-info"));
	assert.ok(profileHtml.includes("Подписка по ссылке"));
	assert.ok(profileHtml.includes("Скопировать ссылку"));
	assert.ok(profileHtml.includes("Скачать файл (.ics)"));
	assert.ok(profileHtml.includes("settings-yandex-ics-download-link"));
	assert.ok(profileHtml.includes("settings-yandex-ics-copy-btn"));
	assert.equal(profileHtml.includes("Ошибка 501"), false);
	assert.equal(profileHtml.includes("Синхронизировано"), false);
});

test("YandexCalendarSyncsWidget — stateCopy delivers accurate Russian text without Latin leakage", () => {
	const states: YandexLoadState[] = [
		{ kind: "loading" },
		{ kind: "missing" },
		{ kind: "unauthorized" },
		{ kind: "not_configured", icsFeedAvailable: true },
		{ kind: "server_error", status: 500 },
		{ kind: "network" },
		{ kind: "unreadable" },
		{ kind: "empty" },
		{
			kind: "ok",
			items: [
				{
					id: "1",
					organizationId: "org",
					doctorName: "Смирнова Е.А.",
					yandexCalendarId: "c-1",
					syncStatus: "active",
					lastSyncedAt: null,
					syncHorizonDays: 8,
				},
			],
		},
	];

	for (const s of states) {
		const copy = stateCopy(s);
		assert.ok(copy.headline.length > 0);
		assert.ok(copy.detail.length > 0);
		// Check that headline has Russian characters
		assert.ok(/[А-Яа-яЁё]/.test(copy.headline));
	}
});

test("Batch330 — DoctorCalendarSyncLinks & YandexCalendarSyncsWidget handle webcalUrl: null without bogus webcal://", () => {
	// 1. Server returned webcalUrl: null -> no webcal:// / external deep-links minted from localhost or spoofed origin
	const nullLinks = resolveSafeCalendarSubscriptionLinks(
		{
			feedUrl: "/api/schedule/ical/doctor/tok-330.ics",
			webcalUrl: null,
		},
		"http://localhost:5173",
	);
	assert.equal(nullLinks.webcalUrl, null);
	assert.equal(nullLinks.yandexUrl, null);
	assert.equal(nullLinks.googleUrl, null);
	assert.equal(nullLinks.usesRelativeFallback, true);
	assert.equal(nullLinks.fullFeedUrl, "http://localhost:5173/api/schedule/ical/doctor/tok-330.ics");

	const nullHtml = renderToStaticMarkup(
		React.createElement(DoctorCalendarSyncLinks, {
			feedData: {
				doctorId: "doc-330",
				doctorName: "Тестовый врач",
				feedUrl: "/api/schedule/ical/doctor/tok-330.ics",
				webcalUrl: null,
				tokenVersion: 2,
			},
			copiedKey: null,
			onCopy: () => {},
		}),
	);
	assert.equal(nullHtml.includes("webcal://"), false);
	assert.equal(nullHtml.includes("calendar.yandex.ru"), false);
	assert.equal(nullHtml.includes("calendar.google.com"), false);
	assert.ok(nullHtml.includes("calendar-public-origin-hint"));
	assert.ok(nullHtml.includes("copy-calendar-link-btn"));

	// 2. Server returned trusted webcalUrl -> deep-links derive from server origin (NOT browserOrigin)
	const trustedLinks = resolveSafeCalendarSubscriptionLinks(
		{
			feedUrl: "/api/schedule/ical/doctor/tok-330.ics",
			webcalUrl: "webcal://official.clinic.example/api/schedule/ical/doctor/tok-330.ics",
		},
		"https://spoofed.evil.example",
	);
	assert.equal(
		trustedLinks.webcalUrl,
		"webcal://official.clinic.example/api/schedule/ical/doctor/tok-330.ics",
	);
	assert.equal(
		trustedLinks.yandexUrl?.includes("official.clinic.example"),
		true,
	);
	assert.equal(trustedLinks.yandexUrl?.includes("evil.example"), false);
	assert.equal(
		trustedLinks.googleUrl?.includes("official.clinic.example"),
		true,
	);
	assert.equal(trustedLinks.usesRelativeFallback, false);

	// 3. Yandex external link rejects localhost/http browserOrigin when serverWebcalUrl is null
	assert.equal(
		resolveYandexExternalSubscriptionUrl("/api/schedule/ical/doctor/t.ics", null, "http://localhost:5173"),
		null,
	);
	assert.equal(
		resolveYandexExternalSubscriptionUrl("/api/schedule/ical/doctor/t.ics", null, "https://127.0.0.1:5173"),
		null,
	);
	assert.equal(
		resolveYandexExternalSubscriptionUrl("/api/schedule/ical/doctor/t.ics", null, "http://clinic.example"),
		null,
	);
	assert.ok(
		resolveYandexExternalSubscriptionUrl(
			"/api/schedule/ical/doctor/t.ics",
			"webcal://official.clinic.example/api/schedule/ical/doctor/t.ics",
			"http://localhost:5173",
		)?.includes("https%3A%2F%2Fofficial.clinic.example"),
	);
	assert.ok(
		resolveYandexExternalSubscriptionUrl(
			"/api/schedule/ical/doctor/t.ics",
			null,
			"https://clinic.example",
		)?.includes("https%3A%2F%2Fclinic.example"),
	);
});
