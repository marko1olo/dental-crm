import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { ToothContextDrawer, TOOTH_EXPRESS_ANESTHESIA_OPTIONS } from "../ToothContextDrawer.js";
import { BLACK_MACROS } from "../toothSurfacesConstants.js";
import { ToothDrawerSurfacesAccordion } from "../toothDrawer/ToothDrawerSurfacesAccordion.js";
import { ToothRvgThumbnail } from "../ToothRvgThumbnail.js";
import { ToothPediatricContext, RESORPTION_STAGES } from "../ToothPediatricContext.js";
import { buildParentMemoHtml } from "../../pediatric/parentMemo/parentMemoPrint.js";

describe("Tier 2 Warm Context & Tooth Drawer Tools", () => {
	it("ToothContextDrawer renders clean side-sheet with all warm accordions when open", () => {
		const html = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
				toothData={{
					toothNumber: 16,
					state: "Caries",
					surfaces: ["M", "O", "D"],
				}}
				patient={{
					id: "pat-123",
					fullName: "Иванов Иван Иванович",
					ageYears: 34,
					weightKg: 75,
				}}
			/>,
		);

		assert.ok(html.includes("dente-tooth-drawer-container"), "Drawer container should render");
		assert.ok(html.includes("FDI"), "FDI badge should be present");
		assert.ok(html.includes("16"), "Tooth number 16 should be displayed");
		assert.ok(html.includes("MOD &amp; Каналы") || html.includes("MOD & Каналы"), "MOD tab should be present");
		assert.ok(html.includes("2. Экспресс-анестезия"), "Anesthesia quick tab should be present");
		assert.ok(!html.includes("Крафт СанПиН"), "SanPiN Kraft quick tab must NOT be present (Mandate 8v, 8k)");
		assert.ok(html.includes("3. Снимок RVG"), "RVG quick tab should be present");
		assert.ok(!html.includes("Депозит &amp; Бонусы") && !html.includes("Депозит & Бонусы"), "Family deposit must NOT be bound to individual tooth (billing SSOT)");
	});

	it("ToothContextDrawer returns null when closed (zero DOM bloat on Tier 1)", () => {
		const html = renderToString(
			<ToothContextDrawer
				isOpen={false}
				onClose={() => {}}
				toothNumber={16}
			/>,
		);

		assert.equal(html, "", "Closed drawer should render empty string without polluting Tier 1");
	});

	it("ToothDrawerSurfacesAccordion renders 5-surface cross diagram and Black classification macros", () => {
		const html = renderToString(
			<ToothDrawerSurfacesAccordion
				activeSection="surfaces_endo"
				toggleSection={() => {}}
				toothNumber={16}
				toothData={{
					toothNumber: 16,
					state: "Caries",
					surfaces: ["M", "O", "D"],
				}}
			/>,
		);

		assert.ok(html.includes("tooth-surfaces-endo-matrix"), "Surfaces component should render");
		assert.ok(html.includes("surface-btn-V"), "Vestibular button should render");
		assert.ok(html.includes("surface-btn-M"), "Mesial button should render");
		assert.ok(html.includes("surface-btn-O"), "Occlusal button should render");
		assert.ok(html.includes("surface-btn-D"), "Distal button should render");
		assert.ok(html.includes("surface-btn-L"), "Lingual button should render");
		assert.ok(html.includes("Класс II (MOD)"), "Black macro MOD should be present");
		assert.ok(html.includes("ИРОПЗ"), "IROPZ destruction index should be computed");
	});

	it("ToothDrawerSurfacesAccordion renders express endo presets (ProTaper, Calasept, Revision) and MOD quick combo buttons", () => {
		const html = renderToString(
			<ToothDrawerSurfacesAccordion
				activeSection="surfaces_endo"
				toggleSection={() => {}}
				toothNumber={16}
				toothData={{
					toothNumber: 16,
					state: "Pulpitis",
					surfaces: ["M", "O", "D"],
				}}
			/>,
		);

		assert.ok(html.includes("chairside-endo-quickbar"), "Chairside endo quickbar should render");
		assert.ok(html.includes("btn-quick-pulpitis-1visit") || html.includes("Пульпит (1 визит)"), "Express pulpitis preset button should be present");
		assert.ok(html.includes("btn-quick-caoh2") || html.includes("Ca(OH)2"), "Calasept Ca(OH)2 preset button should be present");
		assert.ok(html.includes("dente-surface-quick-combo-btn"), "Quick combo buttons (MOD/MO/OD) should be present");
		assert.ok(html.includes("btn-endo-transfer-to-diary") || html.includes("Перенести в дневник"), "Endo protocol transfer to diary action should be present");
	});

	it("ToothContextDrawer contains NO per-tooth Kraft package binding bloat (Mandates 8v, 8k, 8s)", () => {
		const html = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
			/>,
		);

		assert.ok(!html.includes("tooth-sanpin-kraft-binding"), "Kraft binding component must NOT be rendered in tooth drawer");
		assert.ok(!html.includes("Привязка крафт-пакета автоклава"), "Kraft accordion title must NOT be present");
		assert.ok(!html.includes("Крафт СанПиН"), "Kraft tab must NOT be present in drawer");
	});

	it("ToothRvgThumbnail renders 200x200 periapical viewport with contrast and negative controls", () => {
		const html = renderToString(
			<ToothRvgThumbnail
				toothNumber={16}
			/>,
		);

		assert.ok(html.includes("tooth-rvg-thumbnail"), "RVG thumbnail tool should render");
		assert.ok(html.includes("dente-rvg-viewport-frame"), "200x200 frame should be rendered");
		assert.ok(html.includes("Негатив"), "Invert filter button should be available");
		assert.ok(html.includes("Зум апекса"), "Apex zoom button should be available");
		assert.ok(html.includes("attach-rvg-scan-btn"), "1-click RVG scan attachment button should be present");
		assert.ok(html.includes("rvg-file-input"), "Hidden RVG file input should be present");
	});

	it("ToothPediatricContext renders Frankl behavioral scale and resorption stages for primary teeth", () => {
		const html = renderToString(
			<ToothPediatricContext
				toothNumber={54}
				initialFrankl={3}
			/>,
		);

		assert.ok(html.includes("tooth-pediatric-context"), "Pediatric context tool should render");
		assert.ok(html.includes("Шкала Франкла"), "Frankl scale badge should be present");
		assert.ok(html.includes("Резорбция"), "Resorption section should be present");
		assert.ok(html.includes("Печать памятки для родителей"), "Parent memo button should be available");
		assert.equal(/Metapex|ZOE/i.test(html), false, "Must not leak Metapex or ZOE brands in pediatric button");
		assert.ok(html.includes("Каналы (паста для молочных зубов)") || !html.includes("Каналы ("), "Pediatric endo button label must be brand-neutral when rendered");
	});

	it("ToothPediatricContext renders brand-neutral endo button when onOpenEndo is provided", () => {
		const html = renderToString(
			<ToothPediatricContext
				toothNumber={54}
				initialFrankl={3}
				onOpenEndo={() => {}}
			/>,
		);
		assert.ok(html.includes("Каналы (паста для молочных зубов)"));
		assert.equal(/Metapex|ZOE/i.test(html), false);
	});

	it("ToothContextDrawer renders clinical INN express anesthesia presets without commercial brands or weight sliders", () => {
		assert.equal(TOOTH_EXPRESS_ANESTHESIA_OPTIONS.length, 5);
		const ids = TOOTH_EXPRESS_ANESTHESIA_OPTIONS.map((o) => o.id);
		assert.ok(ids.includes("articaine_1_200k"));
		assert.ok(ids.includes("articaine_1_100k"));
		assert.ok(ids.includes("mepivacaine_plain"));
		assert.ok(ids.includes("lidocaine_topical"));
		assert.ok(ids.includes("none"));

		const html = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
			/>,
		);

		assert.ok(html.includes("2. Экспресс-анестезия"), "Express anesthesia title should be present");
		assert.ok(html.includes("Артикаин · Мепивакаин · Гель"), "Clinical INN summary should be present");
		assert.equal(html.includes("Ультракаин"), false, "Commercial brands must be excluded");
		assert.equal(html.includes("Скандонест"), false, "Commercial brands must be excluded");
	});

	it("ToothSomaticStatusBanner returns 0px (null) for healthy patient without risks (Mandates 8y, 8ba)", () => {
		const html = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
				initialSection="anesthesia"
				patient={{
					id: "pat-norm",
					fullName: "Петров Петр Петрович",
					hasCardioRisk: false,
					hasSulfiteAllergy: false,
					hasAsthma: false,
					isPregnant: false,
				}}
			/>,
		);

		assert.equal(html.includes("tooth-somatic-norm-strip"), false, "0px noise for healthy patient");
		assert.equal(html.includes("tooth-somatic-risk-alert"), false, "No risk banner for healthy patient");
	});

	it("ToothContextDrawer renders calm somatic risk alert when patient has cardiovascular risk", () => {
		const html = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
				initialSection="anesthesia"
				patient={{
					id: "pat-cardio",
					fullName: "Сидоров Сидор Сидорович",
					hasCardioRisk: true,
				}}
			/>,
		);

		assert.ok(html.includes("tooth-somatic-risk-alert"), "Somatic risk alert should render for cardio patient");
		assert.ok(html.includes("Особенности здоровья в карте"), "Calm alert title should be present");
		assert.ok(html.includes("Кардиориск"), "Cardio risk label should be present");
	});

	it("ToothSomaticStatusBanner handles readonly string arrays, plain strings, allergyHistory, and negative statements", () => {
		const arrayHtml = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
				initialSection="anesthesia"
				patient={{
					id: "pat-arr",
					fullName: "Тестовый Пациент",
					allergies: ["Лидокаин", "Пенициллин"] as readonly string[],
					allergyHistory: ["Йод"] as readonly string[],
				}}
			/>,
		);
		assert.ok(arrayHtml.includes("tooth-somatic-risk-alert"));
		assert.ok(arrayHtml.includes("Лидокаин, Пенициллин, Йод"));

		const stringHtml = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
				initialSection="anesthesia"
				patient={{
					id: "pat-str",
					fullName: "Тестовый Пациент",
					allergies: "Артикаин",
				}}
			/>,
		);
		assert.ok(stringHtml.includes("Артикаин"));

		const negHtml = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
				initialSection="anesthesia"
				patient={{
					id: "pat-neg",
					fullName: "Тестовый Пациент",
					allergies: ["Нет аллергий"] as readonly string[],
				}}
			/>,
		);
		assert.equal(negHtml.includes("tooth-somatic-risk-alert"), false);
	});

	it("ToothDrawerSurfacesAccordion renders permanent obturation preset and anatomical length button", () => {
		const html = renderToString(
			<ToothDrawerSurfacesAccordion
				activeSection="surfaces_endo"
				toggleSection={() => {}}
				toothNumber={21}
				toothData={{
					toothNumber: 21,
					state: "Pulpitis",
				}}
			/>,
		);

		assert.ok(html.includes("chairside-endo-quickbar"), "Chairside endo quickbar should render");
		assert.ok(html.includes("btn-quick-periodontitis-ahplus") || html.includes("Периодонтит (AH Plus)"), "Permanent obturation label should be present");
		assert.ok(html.includes("btn-quick-norm") || html.includes("Норма"), "Anatomical norm button should render");
		assert.ok(html.includes("Apex 0.0"), "Apex locator reading should be present");
	});

	it("ToothContextDrawer renders periodontal accordion with probing depth and mobility", () => {
		const html = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={16}
				initialSection="perio"
				patient={{
					id: "pat-perio",
					fullName: "Пародонтологический Пациент",
				}}
			/>,
		);

		assert.ok(html.includes("tooth-perio-accordion"), "Perio accordion should render in tooth context drawer");
		assert.ok(html.includes("4. Пародонтология"), "Perio accordion title should be present");
		assert.ok(html.includes("perio-probing-depth-section"), "Probing depth section should be present");
		assert.ok(html.includes("perio-mobility-section"), "Tooth mobility section should be present");
		assert.ok(html.includes("perio-bop-toggle-btn"), "BOP toggle button should be present");
		assert.ok(html.includes("perio-set-norm-btn"), "1-click norm button should be present");
		assert.ok(html.includes("perio-open-studio-btn"), "Perio studio link button should be present");
		assert.ok(html.includes("perio-insert-diary-btn"), "Insert to diary button should be present");
	});

	it("ToothContextDrawer avoids phantom 'Лечащий врач-стоматолог' default and surfaces notes-only allergy calmly", () => {
		const html = renderToString(
			<ToothContextDrawer
				isOpen={true}
				onClose={() => {}}
				toothNumber={54}
				initialSection="anesthesia"
				patient={{
					id: "pat-notes-allergy",
					fullName: "Тестов Ребёнок",
					notes: "Постоянный пациент. Аллергия на Лидокаин!",
				}}
			/>,
		);
		assert.equal(html.includes("Лечащий врач-стоматолог"), false, "Must not inject phantom doctor actor fallback");
		assert.equal(html.includes("Детский врач-стоматолог"), false, "Must not inject phantom pediatric doctor fallback");
		assert.ok(html.includes('data-testid="tooth-somatic-risk-alert"'));
		assert.ok(html.includes("Лидокаин"));

		const emptyDocHtml = buildParentMemoHtml({
			patientName: "Тестов Ребёнок",
			memoText: "Текст памятки",
			clinicName: "Клиника",
			doctorName: "",
		});
		assert.equal(emptyDocHtml.includes("Лечащий врач:"), false, "Empty doctorName must not render dangling 'Лечащий врач:' label");
		const filledDocHtml = buildParentMemoHtml({
			patientName: "Тестов Ребёнок",
			memoText: "Текст памятки",
			clinicName: "Клиника",
			doctorName: "Иванова О.П.",
		});
		assert.ok(filledDocHtml.includes("Лечащий врач: Иванова О.П."));
	});
});

