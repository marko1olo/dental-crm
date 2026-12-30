/**
 * chatMessagingAutonomy.test.tsx
 *
 * Unit tests for Chat & Omnichannel Messaging Autonomy:
 * - Mandate 8e: Doctor & Staff Autonomy (Send buttons are NEVER disabled on empty text; instant clinical templates).
 * - Mandate 8d & Apple HIG: Touch targets strictly >= 44x44px, mobile rounded-t-[24px], drag handle, 0px drift.
 * - Mandate 8k: CRM != Reality Simulator (Friction-Killer Law; instant clinical preset populates without blocking).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty (No bureaucracy, unblocked communication).
 * - Mandate 8wx: Fast, lightweight node:test execution with renderToString (0 recursive mock-DOM).
 */

import assert from "node:assert/strict";
import test, { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { AppLogicProvider, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import { OmnichannelOperatorDesk } from "../OmnichannelOperatorDesk";
import { WhatsAppChatPanel } from "../WhatsAppChatPanel";
import { OperatorInputBar } from "../operatorDesk/OperatorInputBar";

const mockAppLogicContext = {
	dashboard: {
		patients: [
			{
				id: "pat-101",
				fullName: "Смирнов Алексей Викторович",
				phone: "+7 (999) 111-22-33",
			},
		],
		patientInsights: [],
		insuranceContracts: [],
		appointments: [],
		clinicSettings: {
			name: "ДЕНТЕ",
			staff: [],
		},
		todayIso: "2026-09-07",
	},
} as unknown as AppLogicContextType;

describe("Chat & Omnichannel Messaging Autonomy Suite (Mandates 8e, 8d, 8k, 8n, 8wx)", () => {
	describe("1. WhatsAppChatPanel Autonomy & Apple HIG Ergonomics", () => {
		it("send button is NOT disabled when input text is empty (disabled === false)", () => {
			const html = renderToString(
				<AppLogicProvider value={mockAppLogicContext}>
					<WhatsAppChatPanel
						patientId="pat-101"
						patientName="Смирнов Алексей Викторович"
						patientPhone="+7 (999) 111-22-33"
					/>
				</AppLogicProvider>,
			);

			// Assert send button exists and has aria-label
			assert.ok(html.includes('aria-label="Отправить сообщение"'), "Send button must have aria-label");

			// Assert send button is active and does NOT have disabled attribute in initial state
			const sendBtnMatch = html.match(/<button[^>]*aria-label="Отправить сообщение"[^>]*>/);
			assert.ok(sendBtnMatch, "Send button markup must be present");
			assert.ok(!/\sdisabled(?:[=>\s]|$)/.test(sendBtnMatch[0]), "Send button must NOT have disabled attribute on empty text (Mandate 8e)");
			assert.ok(!/(?:^|[\s"])pointer-events-none/.test(sendBtnMatch[0]), "Send button must not disable pointer-events");
		});

		it("touch targets meet >= 44x44px ergonomic law (Mandate 8d & Apple HIG)", () => {
			const html = renderToString(
				<AppLogicProvider value={mockAppLogicContext}>
					<WhatsAppChatPanel
						patientId="pat-101"
						patientName="Смирнов Алексей Викторович"
						patientPhone="+7 (999) 111-22-33"
						onClose={() => {}}
					/>
				</AppLogicProvider>,
			);

			// Check send button touch targets
			const sendBtnMatch = html.match(/<button[^>]*aria-label="Отправить сообщение"[^>]*>/);
			assert.ok(sendBtnMatch, "Send button markup must be present");
			assert.ok(sendBtnMatch[0].includes("min-h-[44px]") && sendBtnMatch[0].includes("min-w-[44px]"), "Send button touch target must be >= 44x44px");

			// Check close button touch targets
			const closeBtnMatch = html.match(/<button[^>]*aria-label="Назад \/ Закрыть чат"[^>]*>/);
			assert.ok(closeBtnMatch, "Close button markup must be present");
			assert.ok(closeBtnMatch[0].includes("min-h-[44px]") && closeBtnMatch[0].includes("min-w-[44px]"), "Close button touch target must be >= 44x44px");
			assert.ok(closeBtnMatch[0].includes("dente-ui-btn--icon-only"), "Close button must use icon-only leftIcon slot");

			for (const label of ["Обновить переписку", "Поиск по сообщениям", "Позвонить пациенту"]) {
				const iconBtnMatch = html.match(new RegExp(`<button[^>]*aria-label="${label}[^"]*"[^>]*>`));
				assert.ok(iconBtnMatch, `Missing header icon button ${label}`);
				assert.ok(iconBtnMatch[0].includes("dente-ui-btn--icon-only"), `Expected dente-ui-btn--icon-only on ${label}`);
			}

			// Check attachment button touch targets
			const attachBtnMatch = html.match(/<button[^>]*data-testid="whatsapp-attach-file-btn"[^>]*>/);
			assert.ok(attachBtnMatch, "Attachment button markup must be present");
			assert.ok(attachBtnMatch[0].includes("min-h-[44px]") && attachBtnMatch[0].includes("min-w-[44px]"), "Attachment button touch target must be >= 44x44px");
		});

		it("renders multichannel selector (WhatsApp, Telegram, SMS) and Apple HIG mobile layout", () => {
			const html = renderToString(
				<AppLogicProvider value={mockAppLogicContext}>
					<WhatsAppChatPanel
						patientId="pat-101"
						patientName="Смирнов Алексей Викторович"
						patientPhone="+7 (999) 111-22-33"
						onClose={() => {}}
					/>
				</AppLogicProvider>,
			);

			// Multichannel selector
			assert.ok(html.includes('data-testid="channel-select-whatsapp"'), "Must provide WhatsApp channel selector");
			assert.ok(html.includes('data-testid="channel-select-telegram"'), "Must provide Telegram channel selector");
			assert.ok(html.includes('data-testid="channel-select-sms"'), "Must provide SMS channel selector");

			// Quick preset buttons for clinical autonomy
			assert.ok(html.includes('data-testid="quick-send-appt_reminder"'), "Must provide 1-click appointment reminder preset");
			assert.ok(html.includes('data-testid="quick-send-treatment_plan"'), "Must provide 1-click treatment plan preset");
			assert.ok(html.includes('data-testid="quick-send-sbp_payment"'), "Must provide 1-click SBP payment link preset");

			// Apple HIG mobile classes
			assert.ok(html.includes("max-sm:rounded-t-[24px]"), "Must support iOS Bottom Sheet radius max-sm:rounded-t-[24px]");
			assert.ok(html.includes("overflow-x-clip"), "Must enforce overflow-x-clip to eliminate horizontal drift");
		});
	});

	describe("2. OmnichannelOperatorDesk Autonomy & Ergonomics (SSOT)", () => {
		it("renders canonical operator desk container without blocking", () => {
			const html = renderToString(
				<AppLogicProvider value={mockAppLogicContext}>
					<OmnichannelOperatorDesk className="w-full h-full" />
				</AppLogicProvider>,
			);

			assert.ok(
				html.includes("data-testid=\"omnichannel-operator-desk\"") ||
				html.includes("data-testid=\"operator-send-btn\"") ||
				html.includes("operator-message-feed"),
				"Omnichannel operator desk must render canonical UI",
			);
		});
	});

	describe("3. WhatsAppChatPanel Canonical Reception & Patient Chat Layout", () => {
		it("renders patient context and chat panel with formatted phone", () => {
			const html = renderToString(
				<AppLogicProvider value={mockAppLogicContext}>
					<WhatsAppChatPanel
						patientId="pat-101"
						patientName="Смирнов Алексей Викторович"
						patientPhone="+7 (999) 111-22-33"
					/>
				</AppLogicProvider>,
			);

			assert.ok(html.includes('data-testid="whatsapp-chat-panel"'), "Must render canonical WhatsApp chat panel container");
			assert.ok(html.includes("Смирнов Алексей Викторович"), "Must display active patient name");
			assert.ok(html.includes("+7 (999) 111-22-33"), "Must display patient phone");
		});
	});



	describe("5. OperatorInputBar Doctor & Staff Autonomy & Clean Clinical Russian", () => {
		it("send button is NOT disabled on empty input and meets >= 44x44px", () => {
			const html = renderToString(
				<OperatorInputBar
					inputText=""
					isSending={false}
					operatorName="Администратор"
					onInputChange={() => {}}
					onOperatorNameChange={() => {}}
					onSendMessage={() => {}}
				/>,
			);

			const sendBtnMatch = html.match(/<button[^>]*data-testid="operator-send-btn"[^>]*>/);
			assert.ok(sendBtnMatch, "Operator send button markup must be present");
			assert.ok(!/\sdisabled(?:[=>\s]|$)/.test(sendBtnMatch[0]), "Operator send button must NOT have disabled attribute on empty text (Mandate 8e)");
			assert.ok(sendBtnMatch[0].includes("min-h-[44px]") && sendBtnMatch[0].includes("min-w-[44px]"), "Operator send button must be >= 44x44px");
		});

		it("contains no raw regulatory codes (152-ФЗ, 323-ФЗ), dev jargon, or ellipsis and preserves clean composer copy", () => {
			const html = renderToString(
				<OperatorInputBar
					inputText=""
					isSending={false}
					operatorName="Администратор"
					onInputChange={() => {}}
					onOperatorNameChange={() => {}}
					onSendMessage={() => {}}
				/>,
			);

			assert.ok(!html.includes("152-ФЗ"), "Must NOT contain raw 152-ФЗ code");
			assert.ok(!html.includes("323-ФЗ"), "Must NOT contain raw 323-ФЗ code");
			assert.ok(!html.includes("WebSocket"), "Must NOT expose WebSocket jargon");
			assert.ok(!html.includes("UUID"), "Must NOT expose UUID jargon");
			assert.ok(!html.includes("..."), "Must NOT truncate UI copy with ellipsis");
			assert.ok(html.includes("Напишите ответ пациенту"), "Must keep clean composer placeholder");
			assert.ok(html.includes("Отправить"), "Must render clear send action label");
			assert.ok(html.includes("Оператор:"), "Must label operator signature field");
			assert.ok(html.includes('aria-label="Имя оператора"'), "Must expose accessible operator name label");
			// Decorative footer badge "Медицинская тайна и диалоги защищены" was intentionally removed in commit 94bc55320bf (ACCEPT 9.6/9.5)
			assert.ok(!html.includes("Медицинская тайна"), "Must not reintroduce decluttered footer badge");
		});
	});
});
