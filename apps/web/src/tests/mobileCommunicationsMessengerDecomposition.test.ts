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

describe("MobileCommunicationsMessenger safe monolith decomposition", () => {
	it("рендерит декомпозированные компоненты DialogsFeedView и QuickReplyChipsBar с корректными инвариантами", () => {
		const feedHtml = renderToStaticMarkup(
			React.createElement(DialogsFeedView, {
				isSearchOpen: true,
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
				isSearchOpen: false,
				setIsSearchOpen: () => {},
			}),
		);
		for (const testId of [
			"btn-mobile-messenger-search-toggle",
			"tab-mobile-dialogs",
			"tab-mobile-tasks",
			"tab-mobile-notifications",
			"tab-mobile-autopilot",
			"tab-mobile-staff-chat",
			"tab-mobile-journal",
		]) {
			assert.ok(headerHtml.includes(`data-testid="${testId}"`), `Потерян testid: ${testId}`);
		}
		assert.ok(headerHtml.includes('aria-label="Поиск диалогов"'));
		assert.ok(headerHtml.includes('aria-label="Разделы коммуникаций"'));
		assert.equal(headerHtml.includes("Боты"), false);

		const notifHeaderHtml = renderToStaticMarkup(
			React.createElement(MessengerHeaderBar, {
				activeSection: "notifications",
				setActiveSection: () => {},
				dialogsCount: 1,
				tasksCount: 0,
				eventsCount: 0,
				isSearchOpen: false,
				setIsSearchOpen: () => {},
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
		assert.ok(html.includes('aria-label="Фильтр каналов"'));
	});
});
