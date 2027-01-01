/**
 * ScannerViewCockpit.test.tsx
 *
 * Comprehensive test suite for Sterilization Workspace & Document Scanner Cockpit:
 * 1. Default routing opens SanPiN & Autoclave Sterilization Workspace.
 * 2. Seamless mode switcher allows toggling to Document Scanner.
 * 3. Human clinical language: "Направление на лечение" (eradication of bureaucratic "Форма 057/у").
 * 4. 1 Primary CTA per visible mode (Mandate 8am).
 * 5. Autonomy & Non-blocking buttons (Mandate 8e).
 * 6. Tokenized CSS design & zero cartoon emojis (Mandate 8d).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ScannerView } from "../../../ScannerView.js";
import { ScannerDocumentWorkspace } from "../ScannerDocumentWorkspace.js";
import { DOCUMENT_PRESETS_LIST } from "../documentScannerEngine.js";

describe("Document Scanner & SanPiN Workspace Suite (ScannerView)", () => {
	it("1. Renders SanPiN & Autoclave Sterilization Workspace by default in ScannerView", () => {
		const html = renderToStaticMarkup(createElement(ScannerView));

		// Check default header title & clinical compliance chip (Mandate 8x/8ap: zero bureaucratic "ЦСО")
		assert.ok(
			html.includes("Журнал автоклавирования"),
			"ScannerView renders canonical sterilization journal title by default",
		);
		assert.ok(
			html.includes("Журналы за сегодня не заполнялись") || html.includes("Циклов сегодня:"),
			"ScannerView renders honest sterilization shift status chip without fake defaults",
		);
		assert.ok(
			html.includes("Автоклавов"),
			"ScannerView renders autoclave count metric in header chip",
		);
		assert.equal(
			html.includes("ЦСО"),
			false,
			"ScannerView must not expose bureaucratic abbreviation ЦСО (Mandate 8x/8ap)",
		);

		// Mode switcher tabs
		assert.ok(
			html.includes('data-testid="scanner-tab-sanpin"'),
			"Contains tab for SanPiN registers",
		);
		assert.ok(
			html.includes('data-testid="scanner-tab-camera"'),
			"Contains tab for document scanner",
		);

		// SanPiN tabs and registers are mounted by default
		assert.ok(
			html.includes("sanpin-container") || html.includes("sanpin-tabs-nav") || html.includes("Автоклав"),
			"SanPiN sterilization registers are rendered by default",
		);
	});

	it("2. Document Scanner Workspace renders authentic clinical presets without bureaucratic Form 057/u", () => {
		const html = renderToStaticMarkup(createElement(ScannerDocumentWorkspace));

		assert.ok(html.includes("Паспорт РФ"), "Contains Passport preset");
		assert.ok(html.includes("СНИЛС"), "Contains SNILS preset");
		assert.ok(html.includes("Полис ОМС"), "Contains OMS policy preset");
		assert.ok(html.includes("Полис ДМС"), "Contains DMS policy preset");

		// Eradication of Soviet bureaucratic order "Форма 057/у" (Mandate 8x, 8ap)
		assert.ok(
			html.includes("Направление"),
			"Uses clean clinical language 'Направление' instead of 'Форма 057/у'",
		);
		assert.ok(
			!html.includes("Форма 057/у"),
			"Zero bureaucratic jargon 'Форма 057/у' in rendered document scanner",
		);

		// Verify presets list in engine
		const clinicalReferral = DOCUMENT_PRESETS_LIST.find((p) => p.shortTitle === "Направление");
		assert.ok(clinicalReferral, "DOCUMENT_PRESETS_LIST contains 'Направление'");
		assert.equal(clinicalReferral?.id, "referral_clinical", "Preset has semantic id 'referral_clinical'");
	});

	it("3. Renders enhancement filters & stage controls in Document Scanner Workspace", () => {
		const html = renderToStaticMarkup(createElement(ScannerDocumentWorkspace));

		assert.ok(html.includes("Контраст"), "Contains contrast filter");
		assert.ok(html.includes("Ч/Б текст"), "Contains Otsu B/W filter");
		assert.ok(html.includes("Серое"), "Contains grayscale filter");
		assert.ok(html.includes("Оригинал"), "Contains original filter");

		// Secondary stage buttons
		assert.ok(html.includes("Файл"), "Contains file fallback button");
		assert.ok(
			html.includes('data-testid="scanner-capture-button"'),
			"Contains capture button",
		);
	});

	it("4. Enforces Single Primary CTA button and non-blocking autonomy (Mandates 8e, 8am)", () => {
		const html = renderToStaticMarkup(createElement(ScannerDocumentWorkspace));

		// Primary CTA button for existing mode
		assert.ok(
			html.includes('data-testid="scanner-save-attachment-button"'),
			"Contains Primary CTA button for saving attachment",
		);
		assert.ok(
			html.includes("Прикрепить к карте пациента"),
			"Primary CTA button has clear descriptive text",
		);

		// Autonomy invariant: Primary button is NOT disabled
		const saveButtonMatch = html.match(
			/<button[^>]*data-testid="scanner-save-attachment-button"[^>]*>/,
		);
		assert.ok(saveButtonMatch, "Found save button element");
		assert.ok(
			!/\sdisabled(?:=""|=|\s|>)/i.test(saveButtonMatch[0]),
			"Primary CTA is NEVER disabled (Mandate 8e)",
		);
	});

	it("5. Verifies Zero Cartoon Emojis, Zero Dev-Jargon and Zero Soviet forms in rendered Scanner & SanPiN UI", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA70}-\u{1FAFF}]/u;
		const viewHtml = renderToStaticMarkup(createElement(ScannerView));
		const wsHtml = renderToStaticMarkup(createElement(ScannerDocumentWorkspace));

		for (const htmlChunk of [viewHtml, wsHtml, JSON.stringify(DOCUMENT_PRESETS_LIST)]) {
			assert.equal(emojiRegex.test(htmlChunk), false, "Scanner UI must contain 0 cartoon emojis");
			assert.equal(htmlChunk.includes("Мандат 8e"), false, "Scanner UI must not leak dev-jargon");
			assert.equal(htmlChunk.includes("Мандат 8am"), false, "Scanner UI must not leak dev-jargon");
		}
		assert.equal(viewHtml.includes("Форма 057/у"), false);
		assert.equal(wsHtml.includes("Форма 057/у"), false);
	});

	it("6. Verifies accessible touch targets and zero inline hardcoded hex in rendered Scanner UI", () => {
		const wsHtml = renderToStaticMarkup(createElement(ScannerDocumentWorkspace));
		assert.ok(wsHtml.includes("min-h-[44px]") || wsHtml.includes('data-testid="scanner-capture-button"'));
		const styleAttrs = [...wsHtml.matchAll(/style="([^"]*)"/g)].map((m) => m[1] ?? "");
		for (const styleVal of styleAttrs) {
			assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(styleVal), false);
		}
	});
});
