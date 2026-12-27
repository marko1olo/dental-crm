import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CHANNEL_CONFIGS,
	CLINICAL_QUICK_REPLIES,
	ChannelConversationList,
	OmnichannelOperatorDesk,
	QuickRepliesDrawer,
	SOURCE_BADGE_CONFIG,
	getSourceBadgeInfo,
} from "../components/chat/OmnichannelOperatorDesk";
import type { InboxConversation } from "../components/chat/OmnichannelOperatorDesk";

describe("OmnichannelOperatorDesk Safe Monolith Decomposition", () => {
	it("renders OmnichannelOperatorDesk, ChannelConversationList, and QuickRepliesDrawer with canonical controls", () => {
		const deskHtml = renderToStaticMarkup(React.createElement(OmnichannelOperatorDesk));
		assert.equal(deskHtml.length > 0, true);
		assert.equal(deskHtml.includes("NaN"), false);

		const drawerHtml = renderToStaticMarkup(
			React.createElement(QuickRepliesDrawer, { onSelectReply: () => {} }),
		);
		assert.equal(drawerHtml.includes("Ждём на приём"), true);
		assert.equal(drawerHtml.includes("Схема проезда"), true);

		const convListHtml = renderToStaticMarkup(
			React.createElement(ChannelConversationList, {
				conversations: [],
				filteredConversations: [],
				selectedKey: null,
				isLoadingList: false,
				channelFilter: "all",
				statusFilter: "all",
				searchQuery: "",
				isMobileThreadOpen: false,
				onSelectConversation: () => {},
				onRefresh: () => {},
				onSetChannelFilter: () => {},
				onSetStatusFilter: () => {},
				onSetSearchQuery: () => {},
			}),
		);
		assert.equal(convListHtml.length > 0, true);
		assert.equal(Object.keys(SOURCE_BADGE_CONFIG).length > 0, true);
		assert.equal(SOURCE_BADGE_CONFIG.max_bot?.name, "MAX");
		assert.equal(Object.keys(CHANNEL_CONFIGS).length > 0, true);
		assert.equal(Array.isArray(CLINICAL_QUICK_REPLIES), true);
	});

	it("correctly identifies channel badges and source metadata in getSourceBadgeInfo", () => {
		const tgConv: InboxConversation = {
			key: "tg:123",
			channel: "telegram",
			senderId: "123",
			senderName: "Иван",
			patientId: null,
			patientName: "Иван Иванов",
			phone: "+79991112233",
			lastMessage: "Здравствуйте",
			lastMessageAt: new Date().toISOString(),
			lastMessageDirection: "inbound",
			unreadCount: 1,
			isIntercepted: false,
			interceptedBy: null,
			leadId: null,
			leadStatus: null,
		};

		const info = getSourceBadgeInfo(tgConv);
		assert.equal(info.badge, "TG Бот");
		assert.equal(info.color, "#0284c7");

		const waConv: InboxConversation = {
			...tgConv,
			channel: "whatsapp",
			sourceType: "wa_waba",
		};
		const waInfo = getSourceBadgeInfo(waConv);
		assert.equal(waInfo.badge, "WA WABA");
		assert.equal(waInfo.color, "#16a34a");

		const maxConv: InboxConversation = {
			...tgConv,
			channel: "max",
		};
		const maxInfo = getSourceBadgeInfo(maxConv);
		assert.equal(maxInfo.badge, "MAX");
	});

	it("contains 5 verified clinical quick replies", () => {
		assert.equal(CLINICAL_QUICK_REPLIES.length, 5);
		const labels = CLINICAL_QUICK_REPLIES.map((r) => r.label);
		assert.ok(labels.includes("Ждём на приём"));
		assert.ok(labels.includes("Схема проезда"));
		assert.ok(labels.includes("Прайс на приём"));
		assert.ok(labels.includes("Перенос записи"));
		assert.ok(labels.includes("Подтверждение"));
	});
});
