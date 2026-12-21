import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VisitPediatricProtocolWidget } from "../../VisitPediatricProtocolWidget";
import { PatientCardModal } from "../../../patients/PatientCardModal";
import { PediatricBraveryDiplomaModal } from "../../PediatricBraveryDiplomaModal";
import { PediatricBraveryDiplomaPreview } from "../../diploma/PediatricBraveryDiplomaPreview";
import {
	BRAVERY_DIPLOMA_THEME_LIST,
	BRAVERY_PRAISE_PRESETS,
	declineRussianChildNameToDative,
} from "../../diploma/diplomaThemes";
import { generateBraveryDiplomaHtml, printBraveryDiploma } from "../../diploma/diplomaPrint";
import { resolveBraveryDiplomaRequisites } from "../../../../utils/pediatric/braveryDiplomaGenerator";

const EMOJI_REGEX = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function collectSvgIds(markup: string): string[] {
	const ids: string[] = [];
	const re = /<(?:pattern|linearGradient|radialGradient|clipPath|path)\b[^>]*\bid="([^"]+)"/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(markup)) !== null) {
		if (m[1]) ids.push(m[1]);
	}
	return ids;
}

describe("Bravery Diploma Polygraphic Redesign & Pediatric Workspace", () => {
	it("renders prominent diploma button in VisitPediatricProtocolWidget top toolbar", () => {
		const html = renderToStaticMarkup(createElement(VisitPediatricProtocolWidget, {
			activeTooth: 54, initialFranklRating: 3,
		}));
		assert.ok(html.includes('data-testid="pediatric-toolbar-diploma-btn"'));
		assert.ok(html.includes("Диплом за храбрость"));
		assert.ok(!EMOJI_REGEX.test(html));
	});

	it("renders PatientCardModal header menu trigger without cartoon emojis and resolves pediatric diploma requisites", () => {
		const html = renderToStaticMarkup(createElement(PatientCardModal, {
			isOpen: true, onClose: () => {},
			patientData: { fullName: "Ваня Смирнов", birthDate: "2018-06-10", representativeType: "Мать" },
		}));
		assert.ok(html.includes('data-testid="btn-patient-header-more"'));
		assert.ok(!EMOJI_REGEX.test(html));

		const req = resolveBraveryDiplomaRequisites({
			patientName: "Ваня Смирнов",
			patientAgeYears: 8,
			doctorName: "Иванов А. С.",
			clinicName: "Клиника Улыбка",
		});
		assert.equal(req.patientName, "Ваня Смирнов");
		assert.equal(req.patientAgeYears, 8);
		assert.equal(req.doctorName, "Иванов А. С.");
		assert.equal(req.clinicName, "Клиника Улыбка");
		assert.ok(req.diplomaNumber.length > 0);
	});

	it("renders PediatricBraveryDiplomaModal with noble typography, zero tautology, zero font-mono stamps, and zero dashed boxes", () => {
		const closedHtml = renderToStaticMarkup(createElement(PediatricBraveryDiplomaModal, {
			isOpen: false, onClose: () => {}, patientName: "Ваня", doctorName: "Иванов А. С.",
		}));
		assert.equal(closedHtml, "");

		const html = renderToStaticMarkup(createElement(PediatricBraveryDiplomaModal, {
			isOpen: true,
			onClose: () => {},
			patientName: "Ваня Смирнов",
			patientAgeYears: 6,
			doctorName: "Иванов А. С.",
			clinicName: "Клиника Улыбка",
		}));

		assert.ok(html.includes('data-testid="btn-modal-print-diploma"'));
		assert.ok(html.includes("Распечатать диплом"));
		assert.equal(html.includes("(Enter)"), false);
		assert.ok(html.includes("Отмена"));
		assert.ok(html.includes("Диплом за храбрость"));
		assert.ok(html.includes("Ваня Смирнов"));
		assert.ok(html.includes("Этим дипломом награждается"));
		assert.equal(html.includes("Настоящим дипломом награждается"), false);
		assert.ok(html.includes("Иванов А. С."));
		assert.ok(html.includes("Подпись врача"));
		assert.ok(html.includes("Дата награждения"));
		assert.ok(html.includes('data-testid="diploma-certificate-preview"'));

		// Destroyed legacy blemishes
		assert.equal(html.includes("Диплом юного героя"), false);
		assert.equal(html.includes("Герой: Ваня"), false);
		assert.equal(html.includes("Доктор: Иванов А. С."), false);
		assert.equal(html.includes("font-mono"), false);
		assert.equal(html.includes("border-dashed"), false);
		assert.ok(!EMOJI_REGEX.test(html));

		// Lazy-doctor presets rendered
		for (const theme of BRAVERY_DIPLOMA_THEME_LIST) {
			assert.ok(html.includes(`data-testid="diploma-theme-btn-${theme.id}"`));
		}
		for (const preset of BRAVERY_PRAISE_PRESETS) {
			assert.ok(html.includes(`data-testid="diploma-praise-btn-${preset.id}"`));
		}
	});

	it("declines Russian child names to dative case accurately while preserving age suffix", () => {
		assert.equal(declineRussianChildNameToDative("Миша"), "Мише");
		assert.equal(declineRussianChildNameToDative("Артём Смирнов"), "Артёму Смирнову");
		assert.equal(declineRussianChildNameToDative("София Лебедева"), "Софии Лебедевой");
		assert.equal(declineRussianChildNameToDative("Даниил (6 лет)"), "Даниилу (6 лет)");
		assert.equal(declineRussianChildNameToDative("Герой: Ваня"), "Ване");
	});

	it("generates unique SVG #id / url(#...) across multiple mounted previews via useId()", () => {
		const html = renderToStaticMarkup(
			createElement(
				"div",
				null,
				createElement(PediatricBraveryDiplomaPreview, {
					effectiveClinicName: "Клиника А",
					heroName: "Алиса",
					praiseText: "Молодец!",
					doctorName: "Врач А",
					effectiveDate: "6 декабря 2026 г.",
					themeId: "fairy",
				}),
				createElement(PediatricBraveryDiplomaPreview, {
					effectiveClinicName: "Клиника Б",
					heroName: "Максим",
					praiseText: "Супер!",
					doctorName: "Врач Б",
					effectiveDate: "6 декабря 2026 г.",
					themeId: "space",
				}),
			),
		);

		const ids = collectSvgIds(html);
		assert.ok(ids.length >= 6, `Expected multiple SVG IDs, got ${ids.length}`);
		assert.equal(new Set(ids).size, ids.length, `Duplicate SVG IDs detected: ${ids.join(", ")}`);
	});

	it("renders all 3 themes in print HTML and invokes DentePrintEngine safely with HTML escaping", () => {
		for (const theme of BRAVERY_DIPLOMA_THEME_LIST) {
			const html = generateBraveryDiplomaHtml({
				heroName: "Егор <script>alert(1)</script>",
				doctorName: "Д-р Смирнова Е. В.",
				clinicName: "Клиника «Радуга»",
				visitDate: "6 декабря 2026 г.",
				diplomaNumber: "Диплом-2026-1001",
				themeId: theme.id,
			});
			assert.ok(html.includes(theme.subtitleRu));
			assert.ok(html.includes(theme.badgeRu));
			assert.ok(html.includes("Этим дипломом награждается"));
			assert.equal(html.includes("Настоящим дипломом награждается"), false);
			assert.ok(html.includes("ОТВАГА • УЛЫБКА"));
			assert.equal(html.includes("<script>alert(1)</script>"), false);
			assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
			assert.equal(html.includes("Герой:"), false);
			assert.equal(html.includes("border-dashed"), false);
		}

		// Calling printBraveryDiploma in SSR must safely return without throwing
		assert.doesNotThrow(() => {
			printBraveryDiploma({ heroName: "Миша", themeId: "lion" });
		});
	});
});
