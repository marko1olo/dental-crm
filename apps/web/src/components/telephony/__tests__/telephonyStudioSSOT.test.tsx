/**
 * apps/web/src/components/telephony/__tests__/telephonyStudioSSOT.test.tsx
 *
 * DENTE Dental CRM — Telephony Studio SSOT Red Team Verification Suite.
 * Mandates 8b (Sweet Spot), 8e (Doctor Autonomy, 0 Disabled Locks), 8am (Single CTA var(--teal)), 8x (Domain Purity).
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "node:test";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { TelephonyStudioModal } from "../TelephonyStudioModal";
import { WorkspaceStudioOverlayHost } from "../../appLayout/WorkspaceStudioOverlayHost";
import { setRuntimeDemoMode } from "../../../lib/demoMode.js";
import {
	TELEPHONY_CATALOG_DATA,
	formatPhoneRu,
	normalizePhoneRu,
	maskPhoneRu,
	formatCallDuration,
	fuzzyMatchPhoneRu,
	getWhatsAppUrl,
	getSmsUrl,
	playSafeWebAudioTone,
} from "../telephonyCatalogData";

describe("TelephonyStudioModal & SSOT Architecture", () => {
	it("renders telephony studio modal markup with exact header, status and elements", () => {
		const html = renderToString(<TelephonyStudioModal isOpen={true} onClose={() => {}} />);

		assert.ok(html.includes('data-testid="telephony-studio-modal-root"'));
		assert.ok(html.includes("Журнал звонков"));
		assert.ok(html.includes("АТС не подключена") || html.includes("АТС подключена"));
		assert.equal(html.includes("онлайн — АТС подключена"), false, "Must NOT fabricate online ATS status from local WS");
		assert.equal(html.includes("SIP АТС подключена"), false);
		assert.ok(html.includes('data-testid="telephony-studio-close-btn"'));
		assert.ok(html.includes('data-testid="telephony-search-input"'));
		assert.ok(html.includes('data-testid="telephony-empty-connect-ats-btn"') || html.includes('data-testid="telephony-dialpad-call-btn"'));
		assert.equal(html.includes('data-testid="telephony-secondary-book-btn"'), false, "Empty disconnected journal must NOT show non-contextual Book button");
	});

	it("returns empty string when isOpen is false", () => {
		const html = renderToString(<TelephonyStudioModal isOpen={false} onClose={() => {}} />);
		assert.strictEqual(html, "");
	});

	it("MANDATE 8e (Doctor Autonomy): ZERO disabled buttons on active studio view", () => {
		const html = renderToString(<TelephonyStudioModal isOpen={true} onClose={() => {}} />);

		// Parses real boolean disabled attribute outside quoted attribute values (e.g., Tailwind disabled:opacity-45)
		assert.strictEqual(hasDisabledButtonAttr(html), false);
	});

	it("MANDATE 8am (Single CTA Law): Exactly ONE primary CTA button without hanging note CTA on empty journal", () => {
		const emptyHtml = renderToString(<TelephonyStudioModal isOpen={true} onClose={() => {}} />);
		assert.equal(emptyHtml.includes("Сохранить заметку звонка"), false, "Empty journal must NOT show hanging note save CTA");
		assert.ok(emptyHtml.includes('data-testid="telephony-empty-connect-ats-btn"'), "Disconnected empty studio must offer single Connect ATS CTA in empty state");
		assert.ok(emptyHtml.includes('data-testid="telephony-dialpad-ats-notice"'), "Disconnected empty studio must show calm notice instead of active fake keypad");
		assert.equal(emptyHtml.includes('data-testid="dialpad-key-1"'), false, "Empty disconnected studio must collapse fake dialpad keys");
		assert.equal(emptyHtml.includes('data-testid="telephony-mobile-connect-ats-btn"'), false, "Must NOT duplicate Connect ATS button in mobile footer");
		assert.equal(emptyHtml.includes('data-testid="telephony-secondary-book-btn"'), false, "Empty disconnected studio must hide non-contextual Book button");

		setRuntimeDemoMode(true);
		try {
			const populatedHtml = renderToString(<TelephonyStudioModal isOpen={true} onClose={() => {}} />);
			assert.ok(populatedHtml.includes('data-testid="telephony-primary-cta-btn"'));
			assert.ok(populatedHtml.includes("Сохранить заметку звонка"));
			assert.ok(populatedHtml.includes("dnt-telephony-primary-cta"));
			assert.ok(populatedHtml.includes('data-testid="telephony-secondary-book-btn"'));
			assert.ok(populatedHtml.includes("Записать на приём"));
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("MANDATE 8x (Domain Purity): Zero raw bureaucratic codes (043/у, 804н, 54-ФЗ) in telephony studio", () => {
		const html = renderToString(<TelephonyStudioModal isOpen={true} onClose={() => {}} />);

		assert.equal(html.includes("043/у"), false);
		assert.equal(html.includes("804н"), false);
		assert.equal(html.includes("54-ФЗ"), false);
		assert.equal(html.includes("ФФД"), false);
	});

	it("renders call log items, dialpad grid and quick note presets", () => {
		setRuntimeDemoMode(true);
		try {
			const html = renderToString(<TelephonyStudioModal isOpen={true} onClose={() => {}} />);

			// Call records from SSOT catalog
			const firstCall = TELEPHONY_CATALOG_DATA[0];
			assert.ok(firstCall, "First call fixture must exist");
			assert.ok(html.includes(firstCall.callerName));
			assert.ok(html.includes(formatPhoneRu(firstCall.phone)));

			// Dialpad keys
			assert.ok(html.includes('data-testid="dialpad-key-1"'));
			assert.ok(html.includes('data-testid="dialpad-key-5"'));
			assert.ok(html.includes('data-testid="dialpad-key-9"'));
			assert.ok(html.includes('data-testid="dialpad-key-0"'));

			// Note presets
			assert.ok(html.includes("Записан на приём"));
			assert.ok(html.includes("Уточнение стоимости"));
			assert.ok(html.includes("Острая боль"));
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("validates Russian phone normalizers, masks and duration formatters", () => {
		assert.strictEqual(normalizePhoneRu("8 (999) 123-45-67"), "+79991234567");
		assert.strictEqual(normalizePhoneRu("9991234567"), "+79991234567");
		assert.strictEqual(normalizePhoneRu("+7 (916) 555-43-21"), "+79165554321");

		assert.strictEqual(formatPhoneRu("+79991234567"), "+7 (999) 123-45-67");
		assert.strictEqual(maskPhoneRu("+79991234567"), "+7 (999) ***-45-67");

		assert.strictEqual(fuzzyMatchPhoneRu("+7 (999) 123-45-67", "8 999 123-45-67"), true);
		assert.strictEqual(fuzzyMatchPhoneRu("+79991234567", "+79160000000"), false);

		assert.strictEqual(formatCallDuration(165), "02:45");
		assert.strictEqual(formatCallDuration(0), "00:00");
		assert.strictEqual(formatCallDuration(75), "01:15");

		assert.ok(getWhatsAppUrl("+7 (999) 123-45-67").includes("https://wa.me/79991234567"));
		assert.ok(getSmsUrl("+7 (999) 123-45-67").includes("sms:+79991234567"));

		// Audio helper does not throw even if Web Audio is mocked/unavailable
		assert.strictEqual(typeof playSafeWebAudioTone, "function");
		playSafeWebAudioTone(500, 100);
	});

	it("WorkspaceStudioOverlayHost renders without error and returns empty markup when idle", () => {
		const html = renderToString(<WorkspaceStudioOverlayHost />);
		assert.strictEqual(html, "");
	});
});
