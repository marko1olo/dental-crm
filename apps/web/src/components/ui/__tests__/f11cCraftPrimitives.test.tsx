import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CopyableValue } from "../CopyableValue";
import {
	computeContextMenuCoordinates,
	DenteContextMenu,
} from "../DenteContextMenu";
import {
	applyInputMask,
	DenteMaskedInput,
	formatRfPhoneMask,
	parseMoneyInputToKopecks,
	toRfPhoneE164,
} from "../DenteMaskedInput";
import { SoundFeedbackService } from "../../../services/audio/SoundFeedbackService";

describe("F11-C Craft Base UI Primitives", () => {
	afterEach(() => {
		SoundFeedbackService.resetInstance();
	});

	it("DenteMaskedInput formats RF phone numbers cleanly and computes exact integer kopecks", () => {
		assert.equal(formatRfPhoneMask("89161234567"), "+7 (916) 123-45-67");
		assert.equal(formatRfPhoneMask("+79161234567"), "+7 (916) 123-45-67");
		assert.equal(toRfPhoneE164("89161234567"), "+79161234567");
		assert.equal(applyInputMask("date", "05122026"), "05.12.2026");
		assert.equal(applyInputMask("snils", "11223344595"), "112-233-445 95");
		assert.equal(parseMoneyInputToKopecks("12 500.55"), 1250055);

		const html = renderToStaticMarkup(
			createElement(DenteMaskedInput, {
				mask: "phone",
				label: "Телефон",
				value: "89161234567",
				onValueChange: () => {},
			}),
		);
		assert.ok(html.includes("+7 (916) 123-45-67"));
		assert.ok(html.includes('type="tel"'));
	});

	it("CopyableValue renders accessible copy trigger and optional tel link", () => {
		const html = renderToStaticMarkup(
			createElement(CopyableValue, {
				value: "+7 (916) 123-45-67",
				copyText: "+79161234567",
				href: "tel:+79161234567",
				label: "Телефон",
			}),
		);
		assert.ok(html.includes("+7 (916) 123-45-67"));
		assert.ok(html.includes("Скопировать Телефон"));
		assert.ok(html.includes('href="tel:+79161234567"'));
	});

	it("DenteContextMenu auto-flips coordinates near viewport edges and renders menu items", () => {
		const flipped = computeContextMenuCoordinates(
			{ x: 1410, y: 880 },
			240,
			220,
			1440,
			900,
		);
		assert.ok(flipped.x <= 1440 - 240 - 8);
		assert.ok(flipped.y <= 900 - 220 - 8);
		assert.ok(flipped.x >= 8 && flipped.y >= 8);

		const closedHtml = renderToStaticMarkup(
			createElement(DenteContextMenu, {
				open: false,
				anchorPoint: { x: 100, y: 100 },
				items: [],
				onClose: () => {},
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			createElement(DenteContextMenu, {
				open: true,
				anchorPoint: { x: 120, y: 120 },
				title: "Пациент",
				onClose: () => {},
				items: [
					{
						id: "visit",
						label: "Открыть карту приёма",
						shortcutHint: "Enter",
						onSelect: () => {},
					},
				],
			}),
		);
		assert.ok(openHtml.includes('role="menu"'));
		assert.ok(openHtml.includes("Открыть карту приёма"));
		assert.ok(openHtml.includes("Enter"));
	});

	it("SoundFeedbackService notifies subscribers immediately when muted/unmuted", () => {
		const svc = SoundFeedbackService.getInstance();
		const events: boolean[] = [];
		const unsub = svc.subscribe(() => {
			events.push(svc.isEnabled());
		});

		svc.setEnabled(false);
		assert.equal(svc.isEnabled(), false);
		svc.setEnabled(true);
		assert.equal(svc.isEnabled(), true);
		assert.deepEqual(events, [false, true]);
		unsub();
	});
});
