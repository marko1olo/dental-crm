import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { PublicBookingLinkPanel } from "../PublicBookingLinkPanel";
import {
	BotMessagePreviewCard,
	CLINICAL_BOT_PRESETS,
	MessageTemplatesPanel,
	ReminderCadencePanel,
} from "../../../features/settings-onboarding/sections/integrations";

const EMOJI_REGEX =
	/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA00}-\u{1FAFF}]/u;

const MOCK_APP_LOGIC = {
	auth: {
		denteClinicalReadHeaders: () => ({}),
		denteClinicalMutationHeaders: () => ({}),
	},
	dashboard: {
		clinicSettings: {
			profile: {
				organizationId: "00000000-0000-4000-8000-000000000001",
				clinicName: "Клиника ДЕНТЕ",
			},
		},
	},
};

test("Message Templates & Messengers Runtime Render & Zero Cartoon Emoji Inquisition", async (t) => {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const templatesHtml = renderToString(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(
				AppLogicProvider,
				{ value: MOCK_APP_LOGIC as never },
				React.createElement(MessageTemplatesPanel),
			),
		),
	);
	const previewHtml = renderToString(
		React.createElement(BotMessagePreviewCard, {
			preset: CLINICAL_BOT_PRESETS.standard_clinic,
			clinicName: "Клиника ДЕНТЕ",
			channel: "whatsapp",
		}),
	);
	const cadenceHtml = renderToString(React.createElement(ReminderCadencePanel));
	const bookingHtml = renderToString(
		React.createElement(
			AppLogicProvider,
			{ value: MOCK_APP_LOGIC as never },
			React.createElement(PublicBookingLinkPanel),
		),
	);

	await t.test("1. MessageTemplatesPanel renders consolidated editor layout cleanly", () => {
		assert.ok(templatesHtml.includes('data-testid="message-templates-panel"'));
		assert.ok(templatesHtml.includes("Шаблоны сообщений пациентам"));
	});

	await t.test("2. MessageTemplatesPanel rendered markup contains 0 raw cartoon emojis", () => {
		assert.equal(EMOJI_REGEX.test(templatesHtml), false);
	});

	await t.test("3. MessageTemplatesPanel renders 0 emoji bars or emoji pickers", () => {
		assert.equal(templatesHtml.includes("emoji-bar"), false);
	});

	await t.test("4. BotMessagePreviewCard & panel render vector Lucide SVG icons", () => {
		assert.ok(templatesHtml.includes("<svg"));
		assert.ok(previewHtml.includes("<svg"));
		assert.ok(previewHtml.includes("Клиника ДЕНТЕ"));
	});

	await t.test("5. BotMessagePreviewCard rendered markup contains 0 raw cartoon emojis", () => {
		assert.equal(EMOJI_REGEX.test(previewHtml), false);
	});

	await t.test("6. MessageTemplatesPanel renders macro placeholders {patient_name}, {doctor_name}, {appointment_time}", () => {
		assert.ok(templatesHtml.includes("{patient_name}"));
		assert.ok(templatesHtml.includes("{doctor_name}"));
		assert.ok(templatesHtml.includes("{appointment_time}"));
	});

	await t.test("7. ReminderCadencePanel and PublicBookingLinkPanel render cleanly with 0 cartoon emojis", () => {
		assert.ok(cadenceHtml.includes('data-testid="reminder-cadence-panel"'));
		assert.ok(bookingHtml.includes('data-testid="public-booking-panel"'));
		assert.equal(EMOJI_REGEX.test(cadenceHtml), false);
		assert.equal(EMOJI_REGEX.test(bookingHtml), false);
	});
});
