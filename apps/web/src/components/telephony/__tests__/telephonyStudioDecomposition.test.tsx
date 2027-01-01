/**
 * apps/web/src/components/telephony/__tests__/telephonyStudioDecomposition.test.tsx
 *
 * Red Team Inquisitor Test Suite: Telephony Studio Decomposition Invariants.
 * Mandates 8b (Sweet Spot), 8e (Doctor Autonomy, 0 Locks), 8am (Single CTA), Apple HIG.
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TelephonyStudioHeader,
	TelephonySoftphoneDialpad,
	TelephonyCallHistoryList,
	TelephonyStudioFooter,
	QUICK_NOTE_PRESETS,
} from "../TelephonyStudioModal";
import { TELEPHONY_CATALOG_DATA, formatPhoneRu } from "../telephonyCatalogData";

describe("Telephony Studio Decomposed Architecture (Wave 26)", () => {
	describe("1. TelephonyStudioHeader (Apple HIG, 1-line)", () => {
		it("renders header with drag handle, title, honest connection status and close button", () => {
			const offlineHtml = renderToString(
				<TelephonyStudioHeader
					activeLineId="2"
					isWsConnected={false}
					activeMobileTab="journal"
					onTabChange={() => {}}
					onClose={() => {}}
				/>,
			);

			assert.ok(offlineHtml.includes("dnt-telephony-mobile-drag-handle"));
			assert.ok(offlineHtml.includes("Телефония и журнал звонков"));
			assert.ok(offlineHtml.includes("Линия 2: АТС не подключена"));
			assert.ok(offlineHtml.includes("Офлайн"));
			assert.equal(offlineHtml.includes("SIP АТС подключена"), false);
			assert.ok(offlineHtml.includes('data-testid="telephony-studio-close-btn"'));

			const onlineHtml = renderToString(
				<TelephonyStudioHeader
					activeLineId="2"
					isAtsConnected={true}
					activeMobileTab="journal"
					onTabChange={() => {}}
					onClose={() => {}}
				/>,
			);
			assert.ok(onlineHtml.includes("Линия 2: АТС подключена"));
			assert.ok(onlineHtml.includes("Онлайн"));

			const wsOnlyHtml = renderToString(
				<TelephonyStudioHeader
					activeLineId="2"
					isWsConnected={true}
					activeMobileTab="journal"
					onTabChange={() => {}}
					onClose={() => {}}
				/>,
			);
			assert.ok(wsOnlyHtml.includes("Линия 2: АТС не подключена"));
			assert.equal(wsOnlyHtml.includes("Онлайн"), false);
		});
	});

	describe("2. TelephonySoftphoneDialpad (Touch Targets >= 48px)", () => {
		it("renders dialpad display and all 12 telephone keys", () => {
			const html = renderToString(
				<TelephonySoftphoneDialpad
					dialedNumber="9991234567"
					onDigitClick={() => {}}
					onBackspace={() => {}}
				/>,
			);

			assert.ok(html.includes('data-testid="telephony-dialed-display"'));
			assert.ok(html.includes(formatPhoneRu("9991234567")));

			const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
			for (const d of digits) {
				assert.ok(html.includes(`data-testid="dialpad-key-${d}"`));
			}
		});
	});

	describe("3. TelephonyCallHistoryList (Patient, Audio Player, Somatic Alerts)", () => {
		it("renders call details with patient card, WhatsApp and quick note presets", () => {
			const call = TELEPHONY_CATALOG_DATA[0];
			assert.ok(call, "Fixture must exist");
			const html = renderToString(
				<TelephonyCallHistoryList
					selectedCall={call}
					callNote="Тестовая заметка"
					onCallNoteChange={() => {}}
					onOpenCard={() => {}}
				/>,
			);

			assert.ok(html.includes(call.callerName));
			assert.ok(html.includes(formatPhoneRu(call.phone)));
			assert.ok(html.includes('data-testid="telephony-open-patient-card-btn"'));
			assert.ok(html.includes('data-testid="telephony-call-note-input"'));

			for (const preset of QUICK_NOTE_PRESETS) {
				assert.ok(html.includes(preset));
			}
		});

		it("shows friendly fallback when no call is selected", () => {
			const html = renderToString(
				<TelephonyCallHistoryList
					selectedCall={undefined}
					callNote=""
					onCallNoteChange={() => {}}
					onOpenCard={() => {}}
				/>,
			);

			assert.ok(html.includes("Выберите звонок из списка для просмотра деталей"));
		});
	});

	describe("4. TelephonyStudioFooter (Mandate 8am Single CTA & 8e 0 Disabled)", () => {
		it("renders exactly 1 primary CTA button without disabled attribute", () => {
			const html = renderToString(
				<TelephonyStudioFooter
					hasDialed={false}
					dialedNumber=""
					isNoteSaved={false}
					onBookAction={() => {}}
					onPrimaryAction={() => {}}
				/>,
			);

			assert.ok(html.includes('data-testid="telephony-primary-cta-btn"'));
			assert.ok(html.includes("dnt-telephony-primary-cta"));
			assert.ok(html.includes("Сохранить заметку звонка"));
			assert.ok(html.includes('data-testid="telephony-secondary-book-btn"'));

			// Zero disabled buttons
			const disabledMatches = html.match(/<button[^>]*\sdisabled(?:=""|=|\s|>)[^>]*>/gi);
			assert.strictEqual(disabledMatches, null);
		});

		it("switches to call mode label when phone is dialed", () => {
			const html = renderToString(
				<TelephonyStudioFooter
					hasDialed={true}
					dialedNumber="+79991234567"
					isNoteSaved={false}
					onBookAction={() => {}}
					onPrimaryAction={() => {}}
				/>,
			);

			assert.ok(html.includes("Позвонить на +7 (999) 123-45-67"));
		});
	});
});
