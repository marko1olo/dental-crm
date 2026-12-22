import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeliveryChannelsStatus } from "../components/communications/deliveryConsole/DeliveryChannelsStatus.js";

describe("DeliveryChannelsStatus honest unverified state", () => {
	it("shows unverified/unavailable message instead of fake ready state when overallReady is false", () => {
		const html = renderToStaticMarkup(
			React.createElement(DeliveryChannelsStatus, {
				gateways: {
					channels: {
						sms: { configured: false, detail: "Статус шлюза недоступен" },
						whatsapp: { configured: false, detail: "Статус шлюза недоступен" },
						telegram: { configured: false, detail: "Статус шлюза недоступен" },
					},
					overallReady: false,
				},
				configuredChannels: [],
				uisQuota: null,
			}),
		);
		assert.match(html, /Не удалось проверить статус шлюзов/);
		assert.doesNotMatch(html, /настроен</);
	});
});
