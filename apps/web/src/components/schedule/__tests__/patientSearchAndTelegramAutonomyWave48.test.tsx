/**
 * patientSearchAndTelegramAutonomyWave48.test.tsx
 *
 * Targeted Unit Tests for Wave 48 (Feature 231):
 * Eliminating gray disabled buttons and preview barriers (Mandates 8e item 2, 8k, 8n).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../tests/helpers/htmlButtonAssertions.js";

import { PatientSearchModal } from "../PatientSearchModal";
import { triggerPatientQuickWhatsApp } from "../patientSearch/PatientSearchResultCard";
import {
	SettingsTelegramTab,
	DEFAULT_TELEGRAM_PREVIEW_PATIENT,
	buildDefaultTelegramPreview,
} from "../../settings/SettingsTelegramTab";

const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function hasCartoonEmojis(text: string): boolean {
	return CARTOON_EMOJI_REGEX.test(text);
}

const mockPatientWithPhone: Patient = {
	id: "pat-w48-phone",
	organizationId: "00000000-0000-0000-0000-000000000000",
	status: "active",
	fullName: "Иванов Иван Иванович",
	phone: "+7 (916) 123-45-67",
	email: null,
	notes: null,
	gender: null,
	administrativeProfile: null,
	birthDate: "1988-04-12",
	balanceRub: 0,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

const mockPatientNoPhone: Patient = {
	id: "pat-w48-no-phone",
	organizationId: "00000000-0000-0000-0000-000000000000",
	status: "active",
	fullName: "Сидоров Сидор Сидорович",
	phone: null,
	email: null,
	notes: null,
	gender: null,
	administrativeProfile: null,
	birthDate: "1980-01-01",
	balanceRub: -1500,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("Wave 48 (Feature 231): Zero-Disabled Buttons & Template Preview Autonomy", () => {
	describe("1. PatientSearchModal: WhatsApp Button Autonomy", () => {
		it("1.1. WhatsApp button renders without disabled attribute when phone is null", () => {
			const html = renderToString(
				<PatientSearchModal
					isOpen={true}
					patients={[mockPatientNoPhone]}
					onClose={() => {}}
				/>,
			);
			const waTags = findButtonTags(html).filter((tag) =>
				tag.includes('data-testid="quick-wa-patient-pat-w48-no-phone"'),
			);
			assert.equal(waTags.length, 1, "WhatsApp button must render");
			assert.equal(hasDisabledAttrOnTag(waTags[0] ?? ""), false, "Must not render disabled attribute");
		});

		it("1.2. WhatsApp button does not render cursor-not-allowed or opacity-50 classes", () => {
			const html = renderToString(
				<PatientSearchModal
					isOpen={true}
					patients={[mockPatientNoPhone]}
					onClose={() => {}}
				/>,
			);
			const waMatch = html.match(/<button[^>]*data-testid="quick-wa-patient-pat-w48-no-phone"[^>]*>/);
			assert.ok(waMatch);
			const classAttr = waMatch[0].match(/\bclass="([^"]*)"/)?.[1] ?? "";
			const tokens = classAttr.split(/\s+/);
			assert.equal(tokens.includes("cursor-not-allowed"), false);
			assert.equal(tokens.includes("opacity-50"), false);
			assert.equal(tokens.includes("cursor-pointer"), true);
		});

		it("1.3. WhatsApp button satisfies touch target >= 44x44px in rendered markup", () => {
			const html = renderToString(
				<PatientSearchModal
					isOpen={true}
					patients={[mockPatientNoPhone]}
					onClose={() => {}}
				/>,
			);
			const waMatch = html.match(/<button[^>]*data-testid="quick-wa-patient-pat-w48-no-phone"[^>]*>/);
			assert.ok(waMatch);
			assert.equal(waMatch[0].includes("min-h-[44px]"), true);
			assert.equal(waMatch[0].includes("min-w-[44px]"), true);
		});

		it("1.4. WhatsApp button renders active semantic ok accent when phone is present", () => {
			const html = renderToString(
				<PatientSearchModal
					isOpen={true}
					patients={[mockPatientWithPhone]}
					onClose={() => {}}
				/>,
			);
			const waMatch = html.match(/<button[^>]*data-testid="quick-wa-patient-pat-w48-phone"[^>]*>/);
			assert.ok(waMatch);
			assert.equal(waMatch[0].includes("bg-[var(--ok-bg)]"), true);
		});

		it("1.5. triggering WhatsApp action without phone invokes showToastFn with warning guidance", () => {
			let capturedToastText = "";
			let capturedToastType = "";

			const html = renderToString(
				<PatientSearchModal
					isOpen={true}
					patients={[mockPatientNoPhone]}
					onClose={() => {}}
				/>,
			);
			assert.ok(html.includes('data-testid="quick-wa-patient-pat-w48-no-phone"'));

			triggerPatientQuickWhatsApp(mockPatientNoPhone, (text, type) => {
				capturedToastText = text;
				capturedToastType = type || "";
			});

			assert.equal(
				capturedToastText,
				"У пациента не указан номер телефона. Заполните телефон в карточке пациента.",
			);
			assert.equal(capturedToastType, "warning");
		});
	});

	describe("2. SettingsTelegramTab: Template Preview Autonomy", () => {
		it("2.1. SettingsTelegramTab hides when settingsTab !== 'telegram' and renders hub when active", () => {
			const hiddenHtml = renderToString(
				<SettingsTelegramTab props={{}} settingsTab="general" />,
			);
			assert.equal(hiddenHtml, "");

			const activeHtml = renderToString(
				<SettingsTelegramTab
					props={{ isTelegramLoading: false, activePatient: null }}
					settingsTab="telegram"
				/>,
			);
			assert.ok(activeHtml.includes('data-testid="telegram-integration-hub"'));
			assert.ok(activeHtml.includes("Бот Telegram"));
			assert.ok(activeHtml.includes("Личный аккаунт Telegram"));
		});

		it("2.2. hub buttons are never blocked by disabled even when isTelegramLoading is true", () => {
			const html = renderToString(
				<SettingsTelegramTab
					props={{ isTelegramLoading: true, activePatient: null }}
					settingsTab="telegram"
				/>,
			);
			const buttons = findButtonTags(html);
			assert.ok(buttons.length >= 4, "Must render Telegram hub buttons");
			for (const btn of buttons) {
				assert.equal(hasDisabledAttrOnTag(btn), false, `Button must not be disabled: ${btn}`);
			}
		});

		it("2.3. exports DEFAULT_TELEGRAM_PREVIEW_PATIENT without phantom doctor actor names", () => {
			assert.equal(DEFAULT_TELEGRAM_PREVIEW_PATIENT.fullName, "");
			assert.equal(DEFAULT_TELEGRAM_PREVIEW_PATIENT.doctorName, "");
			assert.equal(DEFAULT_TELEGRAM_PREVIEW_PATIENT.appointmentTime, "завтра 14:00");
			assert.equal(DEFAULT_TELEGRAM_PREVIEW_PATIENT.amountRub, 4500);
			assert.equal(DEFAULT_TELEGRAM_PREVIEW_PATIENT.amountFormatted, "4 500 ₽");
			const preview = buildDefaultTelegramPreview("appointment_confirmation");
			assert.equal(preview.text.includes("Лечащий врач"), false);
			assert.ok(preview.text.includes("на приём"));
			assert.equal(preview.text.includes("  "), false);
		});

		it("2.4. buildDefaultTelegramPreview creates complete preview across all 7 template kinds", () => {
			const templates = [
				"appointment_confirmation",
				"document_ready_notice",
				"payment_reminder_notice",
				"recall_notice",
				"review_request",
				"post_visit_instruction_link",
				"post_visit_checkup",
			] as const;

			for (const template of templates) {
				const preview = buildDefaultTelegramPreview(template);
				assert.equal(preview.templateKind, template);
				assert.equal(preview.allowedByDefault, true);
				assert.equal(preview.classification, "limited_admin");
				assert.ok(preview.text.length > 20, "Preview text must not be empty");
				assert.equal(preview.blockedReason, null);
				assert.ok(preview.variablesUsed.length > 0);
				assert.ok(preview.warnings.some((w) => w.includes("демонстрационные данные")));
			}
		});
	});

	describe("3. Constitutional Mandates: Zero Cartoon Emojis in Rendered Output", () => {
		it("3.1. renders 0 cartoon emojis in PatientSearchModal HTML", () => {
			const html = renderToString(
				<PatientSearchModal
					isOpen={true}
					patients={[mockPatientWithPhone, mockPatientNoPhone]}
					onClose={() => {}}
				/>,
			);
			assert.equal(hasCartoonEmojis(html), false);
		});

		it("3.2. renders 0 cartoon emojis in SettingsTelegramTab HTML and preview text", () => {
			const html = renderToString(
				<SettingsTelegramTab props={{}} settingsTab="telegram" />,
			);
			assert.equal(hasCartoonEmojis(html), false);
			const preview = buildDefaultTelegramPreview("appointment_confirmation");
			assert.equal(hasCartoonEmojis(preview.text), false);
		});
	});
});
