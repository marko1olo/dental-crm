import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SanpinRegisters } from "../SanpinRegisters";
import { SterilizationBatchCycleModal } from "../SterilizationBatchCycleModal";
import { SanPinSterilizationJournal } from "../SanPinSterilizationJournal";

const BANNED_SYNTHETIC_NAMES = [
	"Иванова О.С.",
	"Иванова М. П.",
	"Смирнова Анна Викторовна",
	"Петрова Елена Сергеевна",
	"Иванова Ольга Николаевна",
	"Смирнова О. И.",
	"Иванова Е. С.",
	"Иванова Е.С.",
];

describe("SanPiN Registers — Synthetic Names Elimination & Regulatory Roles Verification (Wave 105)", () => {
	it("verifies rendered SanPiN screens contain zero banned synthetic names", () => {
		const renderedScreens = [
			renderToStaticMarkup(React.createElement(SanpinRegisters)),
			renderToStaticMarkup(React.createElement(SterilizationBatchCycleModal, { isOpen: true, onClose: () => {} })),
			renderToStaticMarkup(React.createElement(SanPinSterilizationJournal)),
		];

		for (const html of renderedScreens) {
			for (const banned of BANNED_SYNTHETIC_NAMES) {
				assert.equal(html.includes(banned), false, `Rendered output must not contain banned synthetic name "${banned}"`);
			}
		}
	});
});
