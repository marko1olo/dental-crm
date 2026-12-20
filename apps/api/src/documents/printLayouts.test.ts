import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import {
	type ClinicProfile,
	type GeneratedDocument,
	type Patient,
} from "@dental/shared";
import {
	buildDocumentPageLayoutCss,
	renderDocumentHtml,
	renderVectorCutLineHtml,
} from "./renderDocument.js";

const SAMPLE_PATIENT: Patient = {
	id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
	organizationId: "11111111-1111-4111-8111-111111111111",
	status: "active",
	fullName: "Соколова Мария Андреевна",
	birthDate: "1991-04-18",
	gender: "female",
	phone: "+7 (900) 555-12-34",
	email: null,
	notes: null,
	administrativeProfile: null,
	balanceRub: 0,
	balanceKopecks: 0,
	createdAt: "2026-09-01T10:00:00.000Z",
	updatedAt: "2026-09-01T10:00:00.000Z",
};

const SAMPLE_CLINIC: ClinicProfile = {
	organizationId: "11111111-1111-4111-8111-111111111111",
	clinicName: "Клиника Северная Стоматология",
	legalName: "ООО «Северная Стоматология»",
	inn: "7810001122",
	ogrn: "1207800011223",
	address: "г. Санкт-Петербург, Невский пр., д. 100",
	phone: "+7 (812) 300-00-01",
	mode: "small_clinic",
	timezone: "Europe/Moscow",
	defaultVisitMinutes: 30,
	scheduleDefaults: {
		workdayStart: "09:00",
		workdayEnd: "21:00",
		workingDays: [1, 2, 3, 4, 5, 6],
		appointmentBufferMinutes: 0,
	},
	networkEnabled: false,
	egiszEnabled: false,
	updatedAt: "2026-09-01T10:00:00.000Z",
};

function makePostVisitDoc(withPayload: boolean): GeneratedDocument {
	return {
		id: randomUUID(),
		organizationId: SAMPLE_CLINIC.organizationId,
		patientId: SAMPLE_PATIENT.id,
		visitId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
		kind: "post_visit_recommendations",
		title: "Рекомендации после приёма",
		status: "draft",
		totalAmountRub: null,
		issuedAt: null,
		payload: withPayload
			? {
					postVisitRecommendations: {
						careTopic: "extraction",
						procedureName: "Атравматичное удаление <script>alert('xss')</script>",
						toothOrArea: "Зуб 38",
						performedAt: "2026-09-10",
						doctorFullName: "Кузнецов Артём Сергеевич",
						allowedAfter: ["Прохладная мягкая пища через 2 часа"],
						temporaryRestrictions: ["Не греть щёку 48 часов"],
						medicationAndRinsePlan: ["Хлоргексидин ротовые ванночки с 2-го дня"],
						hygieneInstructions: ["Аккуратная чистка соседних зубов мягкой щёткой"],
						nutritionInstructions: ["Исключить острое и горячее в первые сутки"],
						urgentWarningSigns: ["Температура выше 38 °C или нарастающий отёк"],
						plannedFollowUpAt: "2026-09-13 10:00",
						clinicContactInstruction: "Позвонить по телефону клиники при вопросах",
						telegramSummary: "Памятка после удаления зуба 38: холод, покой, без полосканий в 1-й день.",
						patientReceivedPrintedCopy: true,
						patientUnderstandsUrgentSigns: true,
						safeForTelegramSending: true,
					},
				}
			: {},
	};
}

describe("Server Print Page Layouts: A5 Portrait & A4 Landscape 2xA5 (Vector Cut Line, Zero Emoji)", () => {
	test("renderVectorCutLineHtml produces clean SVG + CSS dashed separator without Unicode scissors emoji", () => {
		const verticalHtml = renderVectorCutLineHtml({
			orientation: "vertical",
			label: 'Линия <img src=x onerror="alert(1)">',
		});
		const horizontalHtml = renderVectorCutLineHtml({ orientation: "horizontal" });

		assert.ok(verticalHtml.includes('class="cut-line-vertical"'));
		assert.ok(verticalHtml.includes("<svg"));
		assert.ok(verticalHtml.includes("&lt;img src=x"));
		assert.equal(verticalHtml.includes("<img src=x"), false);
		assert.ok(horizontalHtml.includes('class="cut-line-horizontal"'));
		assert.ok(horizontalHtml.includes("<svg"));

		for (const html of [verticalHtml, horizontalHtml]) {
			assert.equal(html.includes("\u2702"), false, "Must never emit Unicode scissors emoji");
			assert.equal(/Segoe\s*UI\s*Emoji/i.test(html), false, "Must never reference Segoe UI Emoji");
		}
	});

	test("buildDocumentPageLayoutCss emits proper @page dimensions for A4, A5 portrait, and A4 landscape 2xA5", () => {
		const a4Css = buildDocumentPageLayoutCss("a4_portrait");
		const a5Css = buildDocumentPageLayoutCss("a5_portrait");
		const twoUpCss = buildDocumentPageLayoutCss("a4_landscape_2xa5");

		assert.match(a4Css, /size:\s*A4 portrait/);
		assert.match(a5Css, /size:\s*A5 portrait/);
		assert.match(a5Css, /max-width:\s*128mm/);
		assert.match(twoUpCss, /size:\s*A4 landscape/);
		assert.match(twoUpCss, /\.two-up-a5-sheet/);
		assert.match(twoUpCss, /box-sizing:\s*border-box/);
		assert.match(twoUpCss, /overflow-wrap:\s*anywhere/);
		assert.match(twoUpCss, /border-left:\s*1px dashed/);
	});

	test("renderDocumentHtml renders post_visit_recommendations in A5 portrait and 2xA5 landscape without emoji bloat or XSS", () => {
		const doc = makePostVisitDoc(true);

		const a5Html = renderDocumentHtml(doc, SAMPLE_PATIENT, {
			clinicProfile: SAMPLE_CLINIC,
			pageLayout: "a5_portrait",
		});
		assert.match(a5Html, /@page\s*\{\s*size:\s*A5 portrait/);
		assert.ok(a5Html.includes("Атравматичное удаление &lt;script&gt;"));
		assert.equal(a5Html.includes("<script>alert('xss')</script>"), false);
		assert.equal(a5Html.includes("\u2702"), false);

		const twoUpHtml = renderDocumentHtml(doc, SAMPLE_PATIENT, {
			clinicProfile: SAMPLE_CLINIC,
			pageLayout: "a4_landscape_2xa5",
		});
		assert.match(twoUpHtml, /@page\s*\{\s*size:\s*A4 landscape/);
		assert.ok(twoUpHtml.includes('class="two-up-a5-sheet"'));
		assert.equal((twoUpHtml.match(/class="two-up-a5-half"/g) ?? []).length, 2);
		assert.ok(twoUpHtml.includes('class="cut-line-vertical"'));
		assert.ok(twoUpHtml.includes("<svg"));
		assert.equal(twoUpHtml.includes("\u2702"), false);
		assert.equal(/Segoe\s*UI\s*Emoji/i.test(twoUpHtml), false);
		assert.equal(/Сидоркин|Тверск/i.test(twoUpHtml), false);
	});

	test("renderDocumentHtml renders blank post_visit_recommendations and completed_works_act in A5 / 2xA5", () => {
		const blankMemo = makePostVisitDoc(false);
		const blankTwoUp = renderDocumentHtml(blankMemo, SAMPLE_PATIENT, {
			clinicProfile: SAMPLE_CLINIC,
			pageLayout: "a4_landscape_2xa5",
		});
		assert.match(blankTwoUp, /@page\s*\{\s*size:\s*A4 landscape/);
		assert.equal((blankTwoUp.match(/class="two-up-a5-half"/g) ?? []).length, 2);
		assert.ok(blankTwoUp.includes('class="cut-line-vertical"'));
		assert.equal(blankTwoUp.includes("\u2702"), false);

		const actDoc: GeneratedDocument = {
			id: randomUUID(),
			organizationId: SAMPLE_CLINIC.organizationId,
			patientId: SAMPLE_PATIENT.id,
			visitId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
			kind: "completed_works_act",
			title: "Акт выполненных услуг",
			status: "draft",
			totalAmountRub: 3500,
			issuedAt: null,
			payload: {},
		};
		const actA5Html = renderDocumentHtml(actDoc, SAMPLE_PATIENT, {
			clinicProfile: SAMPLE_CLINIC,
			pageLayout: "a5_portrait",
			treatmentPlanItems: [],
		});
		assert.match(actA5Html, /@page\s*\{\s*size:\s*A5 portrait/);
		assert.ok(actA5Html.includes("Акт выполненных работ"));
		assert.ok(actA5Html.includes("ООО «Северная Стоматология»"));
		assert.equal(actA5Html.includes("\u2702"), false);
	});
});
