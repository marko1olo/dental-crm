import assert from "node:assert/strict";
import test, { describe } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WarrantyPassportModal } from "../../WarrantyPassportModal";
import {
	getAllWarrantyDefectTemplates,
	getAllWarrantyPresets,
	STAR_COMPOSITE_QUICK_PRESET,
} from "../../warrantyPresets";

describe("4a. Doctor Autonomy & Zero Emojis in Warranty Studio", () => {
	test("WarrantyPassportModal renders with ZERO disabled buttons and single modal root (Doctor Autonomy & Anti-Matryoshka)", () => {
		const html = renderToStaticMarkup(
			React.createElement(WarrantyPassportModal, {
				isOpen: true,
				onClose: () => {},
				patient: {
					id: "pat-w-1",
					fullName: "Тестовый Пациент",
					cardNumber: "МК-101",
				} as Parameters<typeof WarrantyPassportModal>[0]["patient"],
			}),
		);
		const disabledButtonMatches = html.match(/<button[^>]*\sdisabled(?:\s*=|[\s>])[^>]*>/gi);
		assert.equal(
			disabledButtonMatches,
			null,
			`WarrantyPassportModal must have 0 disabled buttons, found: ${disabledButtonMatches?.join(", ")}`,
		);
		const dialogCount = (html.match(/role="dialog"/g) ?? []).length;
		assert.equal(dialogCount, 1, "WarrantyPassportModal must render exactly 1 dialog root");
	});

	test("Zero cartoon emojis across rendered WarrantyPassportModal and warrantyPresets (Mandate 8d)", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]/u;
		const html = renderToStaticMarkup(
			React.createElement(WarrantyPassportModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(emojiRegex.test(html), false, "Rendered WarrantyPassportModal must contain 0 cartoon emojis");
		const presetsDump = JSON.stringify({
			presets: getAllWarrantyPresets(),
			defects: getAllWarrantyDefectTemplates(),
			quick: STAR_COMPOSITE_QUICK_PRESET,
		});
		assert.equal(
			emojiRegex.test(presetsDump),
			false,
			"Warranty presets must contain 0 cartoon emojis",
		);
	});

	test("WarrantyPassportModal returns empty markup when isOpen=false (closed state guard)", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(WarrantyPassportModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.equal(closedHtml, "");
	});

	test("detectCategoryFromServiceTitle maps prosthetic, therapy & implant titles deterministically", async () => {
		const { detectCategoryFromServiceTitle } = await import("../../WarrantyPassportModal");
		assert.equal(detectCategoryFromServiceTitle("Имплантация зуба"), "implant_fixture");
		assert.equal(detectCategoryFromServiceTitle("Коронка циркониевая"), "ceramic_crown_veneer");
	});
});
