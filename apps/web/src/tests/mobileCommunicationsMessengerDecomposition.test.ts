import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	MessengerHeaderBar,
	MessageBubbleList,
	ChatTopBar,
	QuickReplyChipsBar,
	MessageInputFloatingBar,
	DialogsFeedView,
	FullscreenChatView,
	MobileMessengerView,
	useMobileMessengerLogic,
	formatLastMessageTime,
	renderChannelIcon,
} from "../components/communications/mobileMessenger";
import { MobileCommunicationsMessenger } from "../components/communications/MobileCommunicationsMessenger";
import { buildQuickTemplates } from "../components/chat/whatsAppChatTemplates";

describe("MobileCommunicationsMessenger safe monolith decomposition", () => {
	it("рендерит декомпозированные компоненты DialogsFeedView и QuickReplyChipsBar с корректными инвариантами", () => {
		const feedHtml = renderToStaticMarkup(
			React.createElement(DialogsFeedView, {
				isSearchOpen: true,
				setIsSearchOpen: () => {},
				onGoToSchedule: () => {},
				searchQuery: "Иванов",
				setSearchQuery: () => {},
				channelFilter: "whatsapp",
				setChannelFilter: () => {},
				filteredDialogs: [
					{
						patientId: "pat-1",
						patientName: "Иванов Алексей",
						phone: "+7 999 000-11-22",
						lastChannel: "whatsapp",
						lastMessage: "Подтверждаю визит",
						lastTimestamp: "2026-05-15T10:00:00.000Z",
						unreadCount: 1,
						events: [],
						tasks: [],
					},
				],
				onSelectDialog: () => {},
			}),
		);
		assert.equal(feedHtml.includes("Иванов Алексей"), true);
		assert.equal(feedHtml.includes("Подтверждаю визит"), true);
		assert.equal(feedHtml.includes('aria-label="Фильтр каналов"'), true);
		assert.ok(feedHtml.includes('data-testid="mobile-dialogs-content-toolbar"'));
		assert.ok(feedHtml.includes('data-testid="btn-mobile-messenger-search-toggle"'));
		assert.ok(feedHtml.includes('data-testid="btn-mobile-messenger-schedule"'));
		assert.ok(feedHtml.includes('aria-label="Поиск диалогов"'));

		const emptyFeedHtml = renderToStaticMarkup(
			React.createElement(DialogsFeedView, {
				isSearchOpen: false,
				setIsSearchOpen: () => {},
				onGoToSchedule: () => {},
				searchQuery: "",
				setSearchQuery: () => {},
				channelFilter: "all",
				setChannelFilter: () => {},
				filteredDialogs: [],
				onSelectDialog: () => {},
			}),
		);
		assert.ok(
			emptyFeedHtml.includes("Подключите Telegram, WhatsApp или SMS в настройках клиники — обращения пациентов появятся на этом экране."),
		);
		assert.equal(emptyFeedHtml.includes("обращения пациентов сюда"), false);

		const chipsHtml = renderToStaticMarkup(
			React.createElement(QuickReplyChipsBar, {
				quickTemplates: [
					{
						id: "tpl-confirm",
						label: "Напомнить",
						text: "Ждём вас завтра на приём",
						icon: React.createElement("span", null, "*"),
					},
				],
				onApplyTemplate: () => {},
			}),
		);
		assert.equal(chipsHtml.includes('data-testid="mobile-chat-templates-bar"'), true);
		assert.equal(chipsHtml.includes("Напомнить"), true);
		assert.equal(typeof MobileMessengerView, "function");
		assert.equal(typeof useMobileMessengerLogic, "function");
		assert.equal(typeof MessageBubbleList, "function");
		assert.equal(typeof ChatTopBar, "function");
		assert.equal(typeof MessageInputFloatingBar, "function");
		assert.equal(typeof FullscreenChatView, "function");
	});

	it("чистая утилита formatLastMessageTime корректно форматирует время сообщений", () => {
		const nowIso = new Date().toISOString();
		const formattedToday = formatLastMessageTime(nowIso);
		assert.match(formattedToday, /^\d{2}:\d{2}$/);

		const oldIso = new Date("2025-01-15T10:00:00Z").toISOString();
		const formattedPast = formatLastMessageTime(oldIso);
		assert.ok(formattedPast.length > 0);
	});

	it("чистая утилита renderChannelIcon генерирует бейджи каналов без ошибок", () => {
		const waHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, renderChannelIcon("whatsapp")));
		assert.ok(waHtml.includes("mobile-avatar-channel-badge channel-badge-whatsapp"));

		const tgHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, renderChannelIcon("telegram")));
		assert.ok(tgHtml.includes("mobile-avatar-channel-badge channel-badge-telegram"));

		const smsHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, renderChannelIcon("sms")));
		assert.ok(smsHtml.includes("mobile-avatar-channel-badge channel-badge-sms"));
	});

	it("рендерит MessengerHeaderBar и MobileCommunicationsMessenger с живыми якорями вкладок", () => {
		const headerHtml = renderToStaticMarkup(
			React.createElement(MessengerHeaderBar, {
				activeSection: "dialogs",
				setActiveSection: () => {},
				dialogsCount: 2,
				tasksCount: 1,
				eventsCount: 3,
			}),
		);
		for (const testId of [
			"tab-mobile-dialogs",
			"tab-mobile-tasks",
			"tab-mobile-notifications",
			"tab-mobile-autopilot",
			"tab-mobile-staff-chat",
			"tab-mobile-journal",
		]) {
			assert.ok(headerHtml.includes(`data-testid="${testId}"`), `Потерян testid: ${testId}`);
		}
		assert.ok(headerHtml.includes("mobile-messenger-segmented-bar"));
		assert.equal(
			headerHtml.includes('data-testid="btn-mobile-messenger-search-toggle"'),
			false,
			"Search button must live in content toolbar, not in the tab header bar",
		);
		assert.equal(
			headerHtml.includes('data-testid="btn-mobile-messenger-schedule"'),
			false,
			"Schedule button must live in content toolbar, not in the tab header bar",
		);
		assert.ok(headerHtml.includes('aria-label="Разделы коммуникаций"'));
		assert.equal(headerHtml.includes("Боты"), false);

		const notifHeaderHtml = renderToStaticMarkup(
			React.createElement(MessengerHeaderBar, {
				activeSection: "notifications",
				setActiveSection: () => {},
				dialogsCount: 1,
				tasksCount: 0,
				eventsCount: 0,
			}),
		);
		assert.match(notifHeaderHtml, /data-testid="tab-mobile-notifications"[^>]*data-active="true"|aria-selected="true"[^>]*data-testid="tab-mobile-notifications"/);
		assert.match(notifHeaderHtml, /data-testid="tab-mobile-dialogs"[^>]*data-active="false"|aria-selected="false"[^>]*data-testid="tab-mobile-dialogs"/);
	});

	it("рендерит MobileCommunicationsMessenger без падения при пустом dashboard", () => {
		const html = renderToStaticMarkup(
			React.createElement(MobileCommunicationsMessenger, { dashboard: null }),
		);
		assert.ok(html.includes('data-testid="mobile-communications-messenger"'));
		assert.equal(html.includes('aria-label="Фильтр каналов"'), false);
		assert.ok(html.includes("Диалогов пока нет"));
	});

	it("Batch629 F-15: debt_reminder template avoids fake '0 ₽' when balance is unknown or zero", () => {
		const unknownTemplates = buildQuickTemplates({
			clinicName: "Клиника Тест",
			clinicAddress: "",
			effectiveName: "Анна",
			upcomingAppointment: null,
			financialSummary: { formattedDebt: "", debtRub: null },
		});
		const unknownDebtText = unknownTemplates.find((t) => t.id === "debt_reminder")?.buildText() ?? "";
		assert.equal(unknownDebtText.includes("0 ₽"), false);
		assert.equal(unknownDebtText.includes("Уточняем баланс"), true);

		const zeroTemplates = buildQuickTemplates({
			clinicName: "Клиника Тест",
			clinicAddress: "",
			effectiveName: "Анна",
			upcomingAppointment: null,
			financialSummary: { formattedDebt: "", debtRub: 0 },
		});
		const zeroDebtText = zeroTemplates.find((t) => t.id === "debt_reminder")?.buildText() ?? "";
		assert.equal(zeroDebtText.includes("0 ₽"), false);
		assert.equal(zeroDebtText.includes("задолженности сейчас нет"), true);

		const positiveTemplates = buildQuickTemplates({
			clinicName: "Клиника Тест",
			clinicAddress: "",
			effectiveName: "Анна",
			upcomingAppointment: null,
			financialSummary: { formattedDebt: "120 €", debtRub: 120 },
			currencyCode: "EUR",
		});
		const positiveDebtText = positiveTemplates.find((t) => t.id === "debt_reminder")?.buildText() ?? "";
		assert.equal(positiveDebtText.includes("120 €"), true);
		assert.equal(positiveDebtText.includes("0 ₽"), false);
	});
});
