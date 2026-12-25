import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	generateCode128Svg,
	generateFnsFormKnd1151156BarcodeSvg,
	generateMedicalRecordPrintHtml,
	generateQrCodeSvg,
	renderFdiFormulaTableHtml,
	sanitizeSignatureSvg,
} from "@dental/shared";
import { fetchSbpDynamicQr, injectSbpCenterLogo } from "../components/billing/sbpQrEngine.js";
import {
	generateGostSignatureStampHtml,
	generateGostSignatureStampSvg,
} from "../components/egisz/cdaR2/gostSignatures.js";
import { generateBarcodeSvg } from "../components/lab/labBarcodeQr.js";
import {
	generateCareMemo,
	generateCareMemoPrintHtml,
} from "../components/portal/patientCabinet/patientCareInstructionsEngine.js";
import { buildSelfCheckinTouchSignatureSvg } from "../components/portal/selfCheckin/SelfCheckinSignatureCanvas.js";
import {
	buildSelfCheckinElectronicStampSvg,
	buildSelfCheckinPaperStampSvg,
} from "../components/portal/selfCheckin/useMobileSelfCheckinState.js";

const XSS_IMG = `<img src=x onerror=alert(1)>`;
const XSS_SCRIPT = `"><script>alert(1)</script>`;
const XSS_SVG_TEXT_BREAKOUT = `</text><script>alert(2)</script><svg/onload=alert(3)>`;

function extractOpeningTags(markup: string): string[] {
	const tags: string[] = [];
	const re = /<([a-zA-Z][a-zA-Z0-9:-]*)\b([^>]*)>/g;
	for (const match of markup.matchAll(re)) {
		tags.push(match[0]);
	}
	return tags;
}

function assertZeroActiveXss(markup: string, label: string): void {
	assert.equal(/<script\b/i.test(markup), false, `${label}: raw <script tag detected`);
	assert.equal(/<img\b/i.test(markup), false, `${label}: unexpected raw <img tag detected`);
	assert.equal(/<iframe\b|<object\b|<embed\b|<foreignObject\b|<animate\b|<set\b|<handler\b/i.test(markup), false, `${label}: dangerous embedded element detected`);
	for (const tag of extractOpeningTags(markup)) {
		assert.equal(
			/(?:[\s/])on[a-z]+\s*=/i.test(tag),
			false,
			`${label}: active inline event handler inside HTML/SVG tag: ${tag}`,
		);
		assert.equal(
			/(?:href|xlink:href|src)\s*=\s*["']?\s*(?:javascript|vbscript|data:\s*text\/html|data:\s*image\/svg\+xml)/i.test(tag),
			false,
			`${label}: dangerous URI inside HTML/SVG tag attribute: ${tag}`,
		);
	}
}

describe("Portal, Print & SVG XSS Sanitization 6G (Red-Team Suite)", () => {
	it("escapes all untrusted fields and sanitizes QR SVG in generateCareMemoPrintHtml", () => {
		const memo = generateCareMemo({
			memoId: `memo-${XSS_SCRIPT}`,
			memoDateIso: `2026-12-24${XSS_IMG}`,
			patientName: `Иванов ${XSS_IMG} Петр`,
			doctorName: `Смирнов ${XSS_SCRIPT}`,
			doctorSpecialty: `Хирург ${XSS_IMG}`,
			clinicName: `Клиника ${XSS_SCRIPT}`,
			clinicPhone: `+7 999 ${XSS_IMG}`,
			clinicEmergencyPhone: `+7 800 ${XSS_SCRIPT}`,
			procedureName: `Удаление ${XSS_IMG}`,
			customRecommendations: [
				{
					id: "r1",
					icon: "snowflake",
					category: "cold",
					title: `Холод ${XSS_IMG}`,
					description: `Прикладывать лёд ${XSS_SCRIPT}`,
					badgeText: `ВАЖНО ${XSS_IMG}`,
					isUrgent: true,
				},
			],
			customMedications: [
				{
					id: "m1",
					icon: "pill",
					purposeRu: "Обезболивание",
					name: `Нимесил ${XSS_SCRIPT}`,
					formRu: `Порошок ${XSS_IMG}`,
					dosageRu: `100 мг ${XSS_IMG}`,
					frequencyRu: `2 раза ${XSS_SCRIPT}`,
					durationRu: `3 дня ${XSS_IMG}`,
				},
			],
			warningSigns: [`Температура ${XSS_IMG}`],
			nextVisitRecommendedText: `Осмотр через 3 дня ${XSS_SCRIPT}`,
		});

		assertZeroActiveXss(memo.printHtml, "generateCareMemo().printHtml");
		assert.ok(memo.printHtml.includes("&lt;img src=x onerror=alert(1)&gt;"), "Escaped patient/rec text preserved");
		assert.ok(memo.printHtml.includes("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"), "Escaped script text preserved");

		// Direct generateCareMemoPrintHtml call with poisoned qrCodeSvg must sanitize SVG too
		const poisonedHtml = generateCareMemoPrintHtml({
			...memo,
			qrCodeSvg: `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10"/></svg>`,
		});
		assertZeroActiveXss(poisonedHtml, "generateCareMemoPrintHtml poisoned qrCodeSvg");
		assert.ok(poisonedHtml.includes("<rect width=\"10\" height=\"10\"/>"), "Safe QR SVG geometry preserved");
	});

	it("escapes phone/date and uses clinicTimezone in self-checkin SVG stamps", () => {
		const midnightUtc = new Date("2026-12-24T22:30:00.000Z");

		const elecSvg = buildSelfCheckinElectronicStampSvg(XSS_SVG_TEXT_BREAKOUT, midnightUtc, "Asia/Vladivostok");
		assertZeroActiveXss(elecSvg, "buildSelfCheckinElectronicStampSvg");
		assert.ok(elecSvg.includes("&lt;/text&gt;&lt;script&gt;alert(2)&lt;/script&gt;"), "Escaped payload preserved as text");
		assert.ok(elecSvg.includes("25.12.2026 08:30"), "Must format timestamp in Asia/Vladivostok (UTC+10)");

		const paperSvg = buildSelfCheckinPaperStampSvg(midnightUtc, "Europe/Moscow");
		assertZeroActiveXss(paperSvg, "buildSelfCheckinPaperStampSvg");
		assert.ok(paperSvg.includes("25.12.2026 01:30"), "Must format timestamp in Europe/Moscow (UTC+3)");

		// Touch signature SVG: strict data:image/png;base64 whitelist + escaped phone
		const blockedJsSvg = buildSelfCheckinTouchSignatureSvg({
			signaturePng: `javascript:alert(1)" onload="alert(2)`,
			signerPhone: XSS_IMG,
			now: midnightUtc,
			clinicTimezone: "Asia/Vladivostok",
		});
		assertZeroActiveXss(blockedJsSvg, "buildSelfCheckinTouchSignatureSvg javascript URI");
		assert.equal(blockedJsSvg.includes("<image"), false, "Non-PNG href must not render <image>");

		const blockedSvgUri = buildSelfCheckinTouchSignatureSvg({
			signaturePng: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
			signerPhone: "+79991234567",
			now: midnightUtc,
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(blockedSvgUri.includes("<image"), false, "data:image/svg+xml must be rejected by PNG whitelist");

		const oversizedPng = `data:image/png;base64,${"A".repeat(600 * 1024)}`;
		const blockedOversizedSvg = buildSelfCheckinTouchSignatureSvg({
			signaturePng: oversizedPng,
			signerPhone: "+79991234567",
			now: midnightUtc,
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(blockedOversizedSvg.includes("<image"), false, "Oversized >512KB PNG data URL must be rejected");

		const whitespacePng = "data:image/png;base64,iVBOR\nw0KGgo=";
		const blockedWhitespaceSvg = buildSelfCheckinTouchSignatureSvg({
			signaturePng: whitespacePng,
			signerPhone: "+79991234567",
			now: midnightUtc,
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(blockedWhitespaceSvg.includes("<image"), false, "PNG data URL with whitespace/newlines must be rejected");

		const validPngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
		const validTouchSvg = buildSelfCheckinTouchSignatureSvg({
			signaturePng: validPngDataUrl,
			signerPhone: `99${XSS_IMG}`,
			now: midnightUtc,
			clinicTimezone: "Europe/Moscow",
		});
		assertZeroActiveXss(validTouchSvg, "buildSelfCheckinTouchSignatureSvg valid PNG");
		assert.ok(validTouchSvg.includes(`<image href="${validPngDataUrl}"`), "Valid PNG data URL must be preserved");
		assert.ok(validTouchSvg.includes("25.12.2026 01:30"), "Touch signature must use clinicTimezone");
	});

	it("escapes customText and sanitizes barColor in generateCode128Svg and FNS barcode SVG", () => {
		const implantBarcode = generateCode128Svg(`REF-${XSS_SVG_TEXT_BREAKOUT}`, {
			customText: `LOT ${XSS_IMG} ${XSS_SCRIPT}`,
			barColor: `"><script>alert(9)</script>`,
		});
		assertZeroActiveXss(implantBarcode, "generateCode128Svg");
		assert.ok(implantBarcode.includes(`fill="#000000"`), "Invalid barColor must fallback to #000000");
		assert.ok(implantBarcode.includes("&lt;img src=x onerror=alert(1)&gt;"), "Escaped label preserved");

		const fnsBarcode = generateFnsFormKnd1151156BarcodeSvg({
			certificateNumber: `123${XSS_SVG_TEXT_BREAKOUT}`,
		});
		assertZeroActiveXss(fnsBarcode, "generateFnsFormKnd1151156BarcodeSvg");
	});

	it("escapes malformed date fallbacks in GOST signature HTML & SVG stamps", () => {
		const params = {
			signerName: `Врач ${XSS_IMG}`,
			certificateNumber: `CERT-${XSS_SCRIPT}`,
			orgName: `ООО ${XSS_IMG}`,
			validFrom: `bad-date-${XSS_IMG}`,
			validTo: `bad-date-${XSS_SCRIPT}`,
		};
		const stampHtml = generateGostSignatureStampHtml(params);
		assertZeroActiveXss(stampHtml, "generateGostSignatureStampHtml");
		assert.ok(stampHtml.includes("&lt;img src=x onerror=alert(1)&gt;"));

		const stampSvg = generateGostSignatureStampSvg(params);
		assertZeroActiveXss(stampSvg, "generateGostSignatureStampSvg");
		assert.ok(stampSvg.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
	});

	it("escapes oralMucosaStatus.pathologicalElements and all fields in MedicalRecordPrintHtml", () => {
		const html = generateMedicalRecordPrintHtml({
			formNumber: "МК-001",
			formOrderName: "Медицинская карта стоматологического пациента",
			clinic: {
				clinicName: `Клиника ${XSS_IMG}`,
				clinicLegalName: `ООО ${XSS_SCRIPT}`,
				clinicAddress: `ул. Тестовая ${XSS_IMG}`,
				clinicPhone: `+7 495 111-22-33`,
				clinicOgrn: "1027700132195",
				clinicInn: "7701234567",
				clinicKpp: "770101001",
				licenseNumber: "ЛО-77-01-000001",
				licenseDate: "01.01.2024",
				licenseIssuer: "ДЗМ",
				chiefDoctorFullName: `Главврач ${XSS_IMG}`,
			},
			passport: {
				medicalCardNumber: `МК-${XSS_SCRIPT}`,
				cardOpenedDate: "2026-12-24",
				attendingDoctorFullName: `Д-р ${XSS_IMG}`,
				attendingDoctorSpecialty: "Терапевт",
				attendingDoctorSnils: "123-456-789 00",
				patientFullName: `Пациент ${XSS_SCRIPT}`,
				patientSex: "male",
				patientBirthDate: "1990-05-15",
				patientPhone: "+79990001122",
				patientEmail: "test@example.com",
				patientAddressRegistration: `ул. Регистрации ${XSS_IMG}`,
				patientAddressResidence: `ул. Проживания ${XSS_SCRIPT}`,
				patientIdentityDocument: "Паспорт РФ",
				patientSnils: "123-456-789 01",
				patientInsurancePolicy: "—",
				patientInsuranceCompany: "—",
				patientPrivilegeCategory: "—",
				primaryDiagnosisText: `Кариес ${XSS_IMG}`,
				primaryDiagnosisIcd10: `K02.1 ${XSS_SCRIPT}`,
			},
			anamnesis: {
				chiefComplaint: `Боль в зубе ${XSS_IMG}`,
				historyOfPresentIllness: `2 дня ${XSS_SCRIPT}`,
				medicalHistoryVitae: "Без особенностей",
				allergologicalHistory: "Нет",
				concomitantSomaticDiseases: "Нет",
				currentSystemicMedications: "Нет",
				pregnancyLactationStatus: "Не применимо",
				pastDentalInterventions: "Нет",
				occupationalHazardsAndHabits: "Нет",
			},
			dentalStatus: {
				odontogramTeeth: [],
				dmftIndex: {
					decayed: 0,
					filled: 0,
					missing: 0,
					totalDmft: 0,
					decayedSurfaces: 0,
					filledSurfaces: 0,
					totalDmfs: 0,
					deciduousDecayed: 0,
					deciduousFilled: 0,
					deciduousExtracted: 0,
					totalDft: 0,
					intensityLevel: "very_low",
				},
				cpitnIndex: {
					sextant18_14: "0_healthy",
					sextant13_23: "0_healthy",
					sextant24_28: "0_healthy",
					sextant48_44: "0_healthy",
					sextant43_33: "0_healthy",
					sextant34_38: "0_healthy",
					treatmentNeedCategory: "0_none",
				},
				hygieneIndexOhiS: {
					ratingText: "OHI-S = 0.6",
				},
				biteType: "orthognathic",
				biteDescription: "Ортогнатический",
				oralMucosaStatus: {
					color: "pale_pink_normal",
					moisture: "normal",
					bleedingPBI: "grade_0",
					pathologicalElements: `Афта ${XSS_IMG} ${XSS_SCRIPT}`,
					gingivalPapillae: "normal_pointed",
					tongueStatus: `Обложен ${XSS_IMG}`,
					regionalLymphNodes: `Норма ${XSS_SCRIPT}`,
					tmjFunction: "Норма",
				},
				xrayFindingsDescription: `ОПТГ ${XSS_IMG}`,
				xrayRadiationDoseMsv: 0.02,
			},
			visitDiaries: [],
			generalTreatmentPlan: `План ${XSS_SCRIPT}`,
			epicrisis: {
				treatmentSummary: `Санация ${XSS_IMG}`,
				treatmentOutcome: "cured_complete",
				treatmentOutcomeLabel: "Полное выздоровление",
				dispensaryGroup: "D_I_healthy",
				dispensaryGroupLabel: "Д-I",
				plannedRecallIntervalMonths: 6,
				preventivePlanRecommendations: `Гигиена ${XSS_SCRIPT}`,
				dateCompleted: "2026-12-24",
				headOfDepartmentFullName: "Зав. отд.",
				attendingDoctorFullName: `Д-р ${XSS_IMG}`,
			},
		});

		assertZeroActiveXss(html, "generateMedicalRecordPrintHtml");
		assert.ok(html.includes(`Афта &lt;img src=x onerror=alert(1)&gt;`), "Escaped pathologicalElements preserved");
	});

	it("sanitizes lab waybill barcode SVG, slash-prefixed SVG handlers, and poisoned server SBP QR SVG", async () => {
		const labBarcode = generateBarcodeSvg(`ЗТЛ-${XSS_SVG_TEXT_BREAKOUT}`);
		assertZeroActiveXss(labBarcode, "labBarcodeQr.generateBarcodeSvg");

		const sanitizedSlash = sanitizeSignatureSvg(
			`<svg/onload=alert(1) xmlns="http://www.w3.org/2000/svg"><animate onbegin=alert(2) /><a href="javascript:alert(3)"><rect width="10" height="10"/></a></svg>`,
		);
		assertZeroActiveXss(sanitizedSlash, "sanitizeSignatureSvg slash/animate/href");
		assert.ok(sanitizedSlash.includes(`<rect width="10" height="10"/>`));

		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					success: true,
					operationId: "01900000-0000-7000-8000-000000000099",
					payloadUrl: "https://qr.nspk.ru/AD1000XSSPROOF",
					qrSvg: `<svg/onload=alert(1) xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><script>alert(2)</script><rect width="160" height="160"/></svg>`,
					ttlSeconds: 300,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		try {
			const res = await fetchSbpDynamicQr({
				sumRub: 5000,
				operationId: "01900000-0000-7000-8000-000000000099",
			});
			assert.ok(res.qr, "SBP QR should still succeed after sanitizing server SVG");
			assertZeroActiveXss(res.qr.svg, "fetchSbpDynamicQr sanitized server SVG");
			assert.ok(res.qr.svg.includes(`aria-label="СБП"`), "SBP center badge preserved");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("preserves legitimate vector SVG geometry in SBP QR, Code128 barcode, GOST stamp, touch signature, and printed odontogram", () => {
		const validSbpQr = injectSbpCenterLogo(
			generateQrCodeSvg("https://qr.nspk.ru/AD1000VALID01", { size: 160, margin: 2 }),
			160,
		);
		const sanitizedSbpQr = sanitizeSignatureSvg(validSbpQr);
		assertZeroActiveXss(sanitizedSbpQr, "valid SBP QR after sanitizeSignatureSvg");
		assert.ok(sanitizedSbpQr.startsWith("<svg"), "SBP QR starts with <svg");
		assert.ok(sanitizedSbpQr.includes(`aria-label="СБП"`), "SBP center badge preserved");
		assert.ok(sanitizedSbpQr.includes("<path d="), "SBP QR matrix path preserved");
		assert.ok(sanitizedSbpQr.endsWith("</svg>"), "SBP QR closes cleanly");

		const validBarcode = generateCode128Svg("STR-4110-LOT99", { height: 32, showText: true });
		const sanitizedBarcode = sanitizeSignatureSvg(validBarcode);
		assertZeroActiveXss(sanitizedBarcode, "valid Code128 barcode after sanitizeSignatureSvg");
		assert.ok(sanitizedBarcode.includes("<rect "), "Code128 barcode bars preserved");
		assert.ok(sanitizedBarcode.includes(">STR-4110-LOT99</text>"), "Code128 barcode label preserved");

		const validGostSvg = generateGostSignatureStampSvg({
			signerName: "Иванов И. И.",
			certificateNumber: "00E103503B8F2026",
			orgName: "ООО «ДЕНТЕ»",
			validFrom: "2026-01-01",
			validTo: "2027-01-01",
		});
		const sanitizedGostSvg = sanitizeSignatureSvg(validGostSvg);
		assertZeroActiveXss(sanitizedGostSvg, "valid GOST SVG after sanitizeSignatureSvg");
		assert.ok(sanitizedGostSvg.includes("00E103503B8F2026"), "GOST certificate number preserved");
		assert.ok(sanitizedGostSvg.includes("Иванов И. И."), "GOST signer name preserved");

		const validTouchSvg = buildSelfCheckinTouchSignatureSvg({
			signaturePng: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
			signerPhone: "+79991234567",
			now: new Date("2026-12-24T12:00:00.000Z"),
			clinicTimezone: "Europe/Moscow",
		});
		const sanitizedTouchSvg = sanitizeSignatureSvg(validTouchSvg);
		assertZeroActiveXss(sanitizedTouchSvg, "valid touch signature SVG after sanitizeSignatureSvg");
		assert.ok(
			sanitizedTouchSvg.includes(`href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"`),
			"Valid PNG data URI preserved inside touch signature SVG",
		);

		const printedArchHtml = renderFdiFormulaTableHtml([
			{ toothNumber: 36, statusCode: "caries_media", surfaces: ["occlusal"], mobility: "none", furcationInvolvement: "none" },
		]);
		const svgMatch = printedArchHtml.match(/<svg[\s\S]*?<\/svg>/);
		assert.ok(svgMatch, "Printed odontogram contains inline vector SVG arch");
		const sanitizedArchSvg = sanitizeSignatureSvg(svgMatch[0]);
		assertZeroActiveXss(sanitizedArchSvg, "printed odontogram SVG after sanitizeSignatureSvg");
		assert.ok(sanitizedArchSvg.includes("Верхняя челюсть"), "Printed odontogram SVG labels preserved");
		assert.ok(sanitizedArchSvg.includes("<rect "), "Printed odontogram SVG geometry preserved");
	});
});
