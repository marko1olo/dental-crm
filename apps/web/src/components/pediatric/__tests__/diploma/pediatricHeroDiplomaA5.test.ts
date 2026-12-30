import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { PediatricBraveryDiplomaModal as PediatricHeroDiplomaModal } from "../../PediatricBraveryDiplomaModal";
import { generateHeroDiplomaHtml } from "../../diploma/diplomaPrint";

describe("Bravery Diploma Generation (A4 Landscape Certificate)", () => {
	it("generates polygraphic Hero Diploma HTML with patient name, dative phrasing, clinic, doctor and A4 landscape page", () => {
		const html = generateHeroDiplomaHtml({
			heroName: "Артём Смирнов",
			patientAgeYears: 6,
			doctorName: "Д-р Иванов А.С.",
			clinicName: "Клиника DENTE",
			visitDate: "25 октября 2026",
			diplomaNumber: "042",
			themeId: "space",
		});

		assert.ok(html.includes("Диплом за храбрость"));
		assert.ok(html.includes("Артём Смирнов"));
		assert.ok(html.includes("Этим дипломом награждается"));
		assert.equal(html.includes("Настоящим дипломом награждается"), false);
		assert.ok(html.includes("Подпись врача"));
		assert.ok(html.includes("Клиника DENTE"));
		assert.ok(html.includes("Д-р Иванов А.С."));
		assert.ok(html.includes("size: A4 landscape"));
		assert.ok(html.includes("margin: 8mm"));
		assert.ok(html.includes("Космический герой"));
		assert.equal(html.includes("Герой: Артём Смирнов"), false);
		assert.equal(html.includes("window.open"), false);
		assert.ok(!html.includes("043/у"), "Diploma HTML must NOT contain 043/у (Mandate 8x)");
		assert.ok(!html.includes("804н"), "Diploma HTML must NOT contain 804н (Mandate 8x)");
	});

	it("renders PediatricHeroDiplomaModal with zero nested modals and accessible actions", () => {
		const html = renderToString(createElement(PediatricHeroDiplomaModal, {
			isOpen: true,
			onClose: () => {},
			patientName: "София Лебедева",
			patientAgeYears: 5,
			doctorName: "Д-р Петрова",
			clinicName: "Дентал Сити",
		}));

		assert.ok(html.includes('data-testid="pediatric-hero-diploma-modal"'));
		assert.ok(html.includes('data-testid="diploma-preview-card"'));
		assert.ok(html.includes("София Лебедева"));
		assert.ok(html.includes('data-testid="btn-modal-print-diploma"'));
		assert.ok(html.includes('data-testid="btn-copy-diploma-text"'));
		assert.ok(!/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html));
	});
});
