import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PediatricBraveryDiplomaModal } from "../../PediatricBraveryDiplomaModal";
import { PediatricParentMemoModal } from "../../PediatricParentMemoModal";

const EMOJI_REGEX = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe("Bravery Diploma Verification & Care Memo", () => {
	it("renders bravery diploma with 'Диплом за храбрость' and zero tautology", () => {
		const html = renderToStaticMarkup(createElement(PediatricBraveryDiplomaModal, {
			isOpen: true, onClose: () => {}, patientName: "Артём", doctorName: "Д-р Смирнова Е. В.",
		}));
		assert.ok(html.includes("Диплом за храбрость"));
		assert.equal(html.includes("Диплом юного героя"), false);
		assert.ok(html.includes("Артём") && !html.includes("Герой: Артём"));
		assert.ok(!EMOJI_REGEX.test(html));
	});

	it("includes critical warning against biting numb lip and cheeks", () => {
		const html = renderToStaticMarkup(createElement(PediatricParentMemoModal, {
			isOpen: true, onClose: () => {}, patientName: "София", patientAgeYears: 5,
		}));
		assert.ok(html.includes("онемевш") || html.includes("губ") || html.includes("прикусыва"));
		assert.ok(!EMOJI_REGEX.test(html));
	});
});
