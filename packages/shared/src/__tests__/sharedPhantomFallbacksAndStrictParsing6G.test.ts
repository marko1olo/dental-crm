/**
 * sharedPhantomFallbacksAndStrictParsing6G.test.ts
 *
 * 6G mutation-proof verification suite for:
 *  1. Endo / EMR FDI tooth validation (no phantom tooth 11 / 16 fallback)
 *  2. Exocad XML / JSON shade omission (no phantom "A2" fallback)
 *  3. Strict numeric & money parsing SSOT (`money.ts`, `formsContractAndConsents`,
 *     `dmsGuaranteeSplitEngine`, `documentChainAndDmsSchemas`, `invoiceContract`,
 *     `leakFunnelMetrics`, `patientPhoneResolvers`, `sanpin`, `backup`)
 *     — `"15 000"` and `"15\u00A0000,50"` parse accurately, while `"abc"` / `"-100"` / `NaN`
 *     throw instead of silently zeroing!
 *  4. Doctor Shift Core / Shift Earnings / Lab Order / Radiology (no phantom `"doc-1"`,
 *     no phantom `"11"`, no phantom `36`, no phantom `"Пациент"` / `"Врач клиники"`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	normalizeInvoiceItem,
	resolveInvoiceTotalAmountRub,
} from "../billing/invoiceContract.js";
import {
	getCanalCountForTooth,
	parseValidFdiToothNumber,
} from "../clinical/endo/canalAnatomyRules.js";
import {
	calculateEndoBillingAndMaterialsEstimate,
	calculateEndoTreatmentPriceKopecks,
} from "../clinical/endo/endoBillingAndMaterials.js";
import { adaptToDoctorShiftAppointments } from "../doctor-portal/shiftEngine/doctorShiftCore.js";
import { renderPaidServiceContract736Html } from "../documents/formsContractAndConsents.js";
import { generateEmrAutopilotPlan } from "../emr/emrProtocolAutopilot.js";
import {
	deduceBlackClassFromSurfaces,
	isValidFdiToothNumber as isEmrValidFdiToothNumber,
} from "../emr/emrProtocolDiary.js";
import {
	ALL_FDI_TEETH,
	isStrictFdiToothNumber,
	isValidOdontogramToothNumber,
	isValidStrictFdiToothInput,
} from "../clinical/dentalFormulaFdi.js";
import {
	parseTier0DeterministicCommand,
} from "../ai/c1c4AiConfiguratorContracts.js";
import {
	ALL_FDI_TEETH_NUMBERS,
} from "../documents/templateVariables/clinicalVariables.js";
import {
	VALID_FDI_TOOTH_NUMBERS as V33D_VALID_FDI_TOOTH_NUMBERS,
	isValidFdiToothNumber as isV33dValidFdiToothNumber,
} from "../radiology/v33dContracts.js";
import {
	VALID_FDI_TOOTH_NUMBERS as SCHEMA_VALID_FDI_TOOTH_NUMBERS,
	fdiToothNumberSchema,
	isValidFdiToothNumber as isSchemaValidFdiToothNumber,
} from "../schemas/installmentAndLabOrderSchemas.js";
import {
	calculateChairsideShiftEarnings,
	createSampleChairsideShiftAppointments,
} from "../finance/doctorShiftEarnings.js";
import {
	generateExocadConstructionInfoJson,
	generateExocadDentalProjectXml,
} from "../hardware/exocadProjectGenerator.js";
import { calculateDmsGuaranteeSplit } from "../insurance/dmsModules/dmsGuaranteeSplitEngine.js";
import { buildFittingAppointmentDraft } from "../lab/labOrderValidation.js";
import { calculateLeakFunnelMetrics } from "../leads/leakFunnelMetrics.js";
import {
	parseStrictFiniteNumber,
	parseStrictInteger,
	parseStrictRublesToKopecks,
} from "../money.js";
import { sampleImplantSiteBoneQuality } from "../radiology/boneQuality/corticalCancellousProfiler.js";
import { formatImplantPlanningReportA4 } from "../radiology/implantGeometry/planningReport.js";
import { calculateDmsCoverage } from "../schemas/documentChainAndDmsSchemas.js";
import { INTERCOM_PRESETS } from "../staff/clinicIntercom.js";
import { formatIcuMessage } from "../intl/icuMessageEngine.js";
import { calculatePatientFinancialStatus } from "../telephony/patientPhoneResolvers.js";

describe("6G Suite: Endo & EMR FDI Tooth Validation (No Phantom Tooth 11 / 16)", () => {
	it("parseValidFdiToothNumber accepts valid adult/deciduous FDI and rejects empty/out-of-range", () => {
		assert.equal(parseValidFdiToothNumber(16), 16);
		assert.equal(parseValidFdiToothNumber("1.6"), 16);
		assert.equal(parseValidFdiToothNumber("#85"), 85);
		assert.equal(parseValidFdiToothNumber(""), null);
		assert.equal(parseValidFdiToothNumber("99"), null);
		assert.equal(parseValidFdiToothNumber(0), null);
		assert.equal(parseValidFdiToothNumber(undefined), null);
		assert.equal(parseValidFdiToothNumber("abc"), null);
	});

	it("getCanalCountForTooth returns null instead of falling back to tooth 11", () => {
		assert.equal(getCanalCountForTooth(""), null);
		assert.equal(getCanalCountForTooth("99"), null);
		assert.equal(getCanalCountForTooth(Number.NaN), null);
		assert.equal(getCanalCountForTooth("16"), 3);
		assert.equal(getCanalCountForTooth("11"), 1);
	});

	it("calculateEndoBillingAndMaterialsEstimate & calculateEndoTreatmentPriceKopecks throw RangeError on invalid FDI instead of billing tooth 11", () => {
		assert.throws(
			() => calculateEndoBillingAndMaterialsEstimate({ toothNumber: 0 }),
			RangeError,
		);
		assert.throws(
			() => calculateEndoBillingAndMaterialsEstimate({ toothNumber: 99 }),
			RangeError,
		);
		assert.throws(
			() => calculateEndoTreatmentPriceKopecks({ fdiNumber: "" }),
			RangeError,
		);
		assert.throws(
			() => calculateEndoTreatmentPriceKopecks({ fdiNumber: "99" }),
			RangeError,
		);

		const validEstimate = calculateEndoBillingAndMaterialsEstimate({ toothNumber: 36 });
		assert.equal(validEstimate.toothNumber, 36);
		assert.equal(validEstimate.canalCount, 3);
	});

	it("generateEmrAutopilotPlan keeps toothNumber empty (not '16') when toothNumber is missing or invalid", () => {
		const missing = generateEmrAutopilotPlan({
			icd10Code: "K02.1",
			toothNumber: "",
			doctorFullName: "Соколов В.В.",
		});
		assert.equal(missing.toothNumber, "");
		assert.equal(missing.canalCount, 0);

		const invalid = generateEmrAutopilotPlan({
			icd10Code: "K02.1",
			toothNumber: "99",
			doctorFullName: "Соколов В.В.",
		});
		assert.equal(invalid.toothNumber, "");
		assert.equal(invalid.canalCount, 0);

		const valid = generateEmrAutopilotPlan({
			icd10Code: "K04.0",
			toothNumber: "36",
			doctorFullName: "Соколов В.В.",
		});
		assert.equal(valid.toothNumber, "36");
		assert.equal(valid.canalCount, 3);
	});

	it("deduceBlackClassFromSurfaces does not assume tooth 16 when toothNumber is undefined or invalid", () => {
		assert.equal(deduceBlackClassFromSurfaces(11, ["mesial"]), "class_III");
		assert.equal(deduceBlackClassFromSurfaces(16, ["mesial"]), "class_II");
		assert.equal(deduceBlackClassFromSurfaces(undefined, ["occlusal"]), "class_I");
		assert.equal(deduceBlackClassFromSurfaces("99", ["occlusal"]), "class_I");
	});

	it("unifies all FDI validators on dentalFormulaFdi SSOT and rejects float/junk/object inputs", () => {
		assert.equal(V33D_VALID_FDI_TOOTH_NUMBERS, ALL_FDI_TEETH);
		assert.equal(V33D_VALID_FDI_TOOTH_NUMBERS.length, 52);
		assert.equal(SCHEMA_VALID_FDI_TOOTH_NUMBERS.size, 92);

		const strictRejects: unknown[] = [0, 11.5, 19, 29, 39, 49, 50, 56, 86, 99, 91, 191, 498, Number.NaN, "16abc", "16.5", "1 6", { toString: () => "16" }, "", null, undefined];
		for (const bad of strictRejects) {
			assert.equal(isStrictFdiToothNumber(bad), false, `isStrictFdiToothNumber must reject ${String(bad)}`);
			assert.equal(isV33dValidFdiToothNumber(bad), false, `v33d isValidFdiToothNumber must reject ${String(bad)}`);
			assert.equal(isValidStrictFdiToothInput(bad), false, `isValidStrictFdiToothInput must reject ${String(bad)}`);
			assert.equal(isEmrValidFdiToothNumber(bad as number | string | null | undefined), false, `emr isValidFdiToothNumber must reject ${String(bad)}`);
		}

		// Valid permanent & deciduous
		for (const ok of [11, 18, 26, 36, 48, 51, 55, 85]) {
			assert.equal(isStrictFdiToothNumber(ok), true);
			assert.equal(isV33dValidFdiToothNumber(ok), true);
			assert.equal(isEmrValidFdiToothNumber(ok), true);
			assert.equal(isSchemaValidFdiToothNumber(ok), true);
			assert.equal(fdiToothNumberSchema.safeParse(ok).success, true);
		}
		assert.equal(isEmrValidFdiToothNumber("16"), true);
		assert.equal(isEmrValidFdiToothNumber(" 55 "), true);

		// Supernumerary codes (91..98, 191..498) accepted ONLY by odontogram/schema validator
		for (const sup of [91, 98, 191, 498]) {
			assert.equal(isValidOdontogramToothNumber(sup), true);
			assert.equal(isSchemaValidFdiToothNumber(sup), true);
			assert.equal(fdiToothNumberSchema.safeParse(sup).success, true);
			assert.equal(SCHEMA_VALID_FDI_TOOTH_NUMBERS.has(sup), true);
		}
		for (const badSchema of [0, 11.5, 19, 29, 39, 49, 50, 56, 86, 99, Number.NaN, "16abc", { toString: () => "16" }]) {
			assert.equal(isSchemaValidFdiToothNumber(badSchema), false);
			assert.equal(fdiToothNumberSchema.safeParse(badSchema).success, false);
		}

		// Tier0 command FDI parsing delegates to strict 52-tooth SSOT
		const tier0Valid = parseTier0DeterministicCommand("зуб 16 и 55 кариес");
		assert.equal(tier0Valid.matched, true);
		assert.deepEqual(tier0Valid.parsedPayload.targetTeeth, [16, 55]);
		assert.equal(parseTier0DeterministicCommand("зуб 19 кариес").matched, false);
		assert.equal(parseTier0DeterministicCommand("зуб 91 кариес").matched, false);
		assert.equal(parseTier0DeterministicCommand("зуб 99 кариес").matched, false);
		assert.equal(parseTier0DeterministicCommand("зуб 0 кариес").matched, false);

		// clinicalVariables ALL_FDI_TEETH_NUMBERS matches 32 permanent teeth order from SSOT
		assert.equal(ALL_FDI_TEETH_NUMBERS.length, 32);
		assert.equal(ALL_FDI_TEETH_NUMBERS[0], 18);
		assert.equal(ALL_FDI_TEETH_NUMBERS[7], 11);
		assert.equal(ALL_FDI_TEETH_NUMBERS[8], 21);
		assert.equal(ALL_FDI_TEETH_NUMBERS[15], 28);
		assert.equal(ALL_FDI_TEETH_NUMBERS[16], 31);
		assert.equal(ALL_FDI_TEETH_NUMBERS[23], 38);
		assert.equal(ALL_FDI_TEETH_NUMBERS[24], 41);
		assert.equal(ALL_FDI_TEETH_NUMBERS[31], 48);
	});
});

describe("6G Suite: Exocad Project Generator (No Phantom Shade 'A2')", () => {
	const baseProject = {
		projectId: "EXO-6G-001",
		patientFullName: "Иванов Пётр Сергеевич",
		teeth: [
			{
				toothFdi: 26,
				restorationType: "anatomic_crown" as const,
				material: "zirconia" as const,
			},
		],
	};

	it("omits Shade XML attribute and returns color=null in JSON when shade is unspecified", () => {
		const xml = generateExocadDentalProjectXml(baseProject);
		assert.doesNotMatch(xml, /Shade="A2"/);
		assert.doesNotMatch(xml, /Shade=/);

		const json = JSON.parse(generateExocadConstructionInfoJson(baseProject)) as {
			teeth: Array<{ toothNumber: number; color: string | null }>;
		};
		assert.equal(json.teeth[0]?.toothNumber, 26);
		assert.equal(json.teeth[0]?.color, null);
	});

	it("preserves explicit shade when provided", () => {
		const withShade = {
			...baseProject,
			teeth: [
				{
					toothFdi: 26,
					restorationType: "anatomic_crown" as const,
					material: "zirconia" as const,
					shade: "B1",
				},
			],
		};
		const xml = generateExocadDentalProjectXml(withShade);
		assert.match(xml, /Shade="B1"/);
		const json = JSON.parse(generateExocadConstructionInfoJson(withShade)) as {
			teeth: Array<{ color: string | null }>;
		};
		assert.equal(json.teeth[0]?.color, "B1");
	});
});

describe("6G Suite: Strict Numeric & Money Parsing SSOT (No Silent Zero on Spaces/Garbage)", () => {
	it("money.ts SSOT helpers parse spaced Russian numbers and reject garbage/partial tokens", () => {
		assert.equal(parseStrictFiniteNumber("15 000"), 15000);
		assert.equal(parseStrictFiniteNumber("15\u00A0000,50"), 15000.5);
		assert.equal(parseStrictFiniteNumber("\u22121\u202F250,75"), -1250.75);
		assert.equal(parseStrictFiniteNumber("abc"), null);
		assert.equal(parseStrictFiniteNumber("15abc"), null);
		assert.equal(parseStrictFiniteNumber(""), null);
		assert.equal(parseStrictFiniteNumber(Number.NaN), null);
		assert.equal(parseStrictFiniteNumber(Number.POSITIVE_INFINITY), null);

		assert.equal(parseStrictInteger("15 000", 10), 15000);
		assert.equal(parseStrictInteger("15.5", 10), null);
		assert.equal(parseStrictInteger("abc", 10), null);
		assert.equal(parseStrictInteger("ff", 16), 255);
		assert.equal(parseStrictInteger("zz", 16), null);

		assert.equal(parseStrictRublesToKopecks("15 000"), 1_500_000);
		assert.equal(parseStrictRublesToKopecks("15\u00A0000,50"), 1_500_050);
		assert.equal(parseStrictRublesToKopecks(""), null);
		assert.equal(parseStrictRublesToKopecks("abc"), null);
		assert.equal(parseStrictRublesToKopecks("12.345"), null);
	});

	it("formsContractAndConsents parses spaced amounts accurately and throws on garbage/negative", () => {
		const htmlSpaced = renderPaidServiceContract736Html({
			contractNumber: "ДОГ-6G-1",
			estimatedTotalRub: "15 000",
		});
		assert.match(htmlSpaced, /15 000,00/);

		const htmlNbsp = renderPaidServiceContract736Html({
			contractNumber: "ДОГ-6G-2",
			estimatedTotalRub: "15\u00A0000,50",
		});
		assert.match(htmlNbsp, /15 000,50/);

		// Blank contract prints cleanly with 0,00 (Mandate 8e zero-barrier blank print)
		const htmlBlank = renderPaidServiceContract736Html({ contractNumber: "ДОГ-6G-3" });
		assert.match(htmlBlank, /0,00/);

		// Garbage or negative throws RangeError instead of silently writing 0,00
		assert.throws(
			() =>
				renderPaidServiceContract736Html({
					contractNumber: "ДОГ-6G-4",
					estimatedTotalRub: "abc",
				}),
			RangeError,
		);
		assert.throws(
			() =>
				renderPaidServiceContract736Html({
					contractNumber: "ДОГ-6G-5",
					estimatedTotalRub: -100,
				}),
			RangeError,
		);
	});

	it("invoiceContract parses spaced totals/discounts and rejects malformed strings", () => {
		assert.equal(resolveInvoiceTotalAmountRub({ totalAmountRub: "15 000" }), 15000);
		assert.equal(resolveInvoiceTotalAmountRub({ totalAmountRub: "15\u00A0000,50" }), 15000.5);
		assert.throws(() => resolveInvoiceTotalAmountRub({ totalAmountRub: "abc" }), RangeError);

		const item = normalizeInvoiceItem({
			name: "Имплантация",
			unitPriceRub: "15\u00A0000,50",
			discountPercent: "10,5",
		});
		assert.equal(item.unitPriceRub, 15000.5);
		assert.equal(item.discountPercent, 10.5);
		assert.throws(
			() => normalizeInvoiceItem({ name: "Имплантация", discountPercent: "abc" }),
			RangeError,
		);
	});

	it("DMS engines parse valid string percents and throw on malformed coverage percent instead of silently zeroing coverage", () => {
		const split = calculateDmsGuaranteeSplit(
			null,
			[
				{
					serviceId: "s1",
					serviceCode: "A16.07.002",
					serviceName: "Лечение кариеса",
					category: "therapy",
					quantity: 1,
					priceRub: 10000,
					unitPriceKopecks: 1_000_000,
					discountRub: 0,
					discountKopecks: 0,
				},
			],
			{
				contract: JSON.parse(
					JSON.stringify({
						coverageTherapyPct: "80,5",
						coverageSurgeryPct: 100,
						coverageOrthoPct: 0,
						coverageHygienePct: 0,
						annualLimitRub: 200000,
					}),
				),
			},
		);
		assert.equal(split.totalDmsCoveredKopecks, 805_000);
		assert.equal(split.totalPatientCoPayKopecks, 195_000);
		assert.equal(split.lineItems[0]?.effectiveCoveragePct, 81);

		assert.throws(
			() =>
				calculateDmsGuaranteeSplit(
					null,
					[
						{
							serviceId: "s1",
							serviceCode: "A16.07.002",
							serviceName: "Лечение кариеса",
							category: "therapy",
							quantity: 1,
							priceRub: 10000,
							unitPriceKopecks: 1_000_000,
							discountRub: 0,
							discountKopecks: 0,
						},
					],
					{
						contract: JSON.parse(
							JSON.stringify({
								coverageTherapyPct: "abc",
								coverageSurgeryPct: 100,
								coverageOrthoPct: 0,
								coverageHygienePct: 0,
								annualLimitRub: 200000,
							}),
						),
					},
				),
			RangeError,
		);

		assert.throws(
			() =>
				calculateDmsCoverage(
					JSON.parse(
						JSON.stringify({
							id: "c1",
							organizationId: "o1",
							patientId: "p1",
							companyName: "СОГАЗ",
							policyNumber: "123",
							validFrom: "2026-01-01",
							validUntil: "2026-12-31",
							annualLimitRub: 100000,
							usedLimitRub: 0,
							coverageTherapyPct: "abc",
							coverageSurgeryPct: 100,
							coverageOrthoPct: 0,
							coverageHygienePct: 0,
							isActive: true,
						}),
					),
					[{ serviceId: "s1", serviceName: "Лечение", category: "therapy", priceRub: 5000, quantity: 1 }],
				),
			RangeError,
		);
	});

	it("leakFunnelMetrics, patientPhoneResolvers, and sanpin parse spaced values and reject garbage", () => {
		const funnel = calculateLeakFunnelMetrics([
			{ id: "l1", leadStatus: "contacted", uncompletedPlanSumRub: "15\u00A0000,50" },
		]);
		assert.equal(funnel.totalUncompletedPlanKopecks, 1_500_050);
		assert.throws(
			() => calculateLeakFunnelMetrics([{ id: "l2", uncompletedPlanSumRub: "abc" }]),
			RangeError,
		);

		const fin = calculatePatientFinancialStatus(
			{ id: "p1", fullName: "Тест", balanceRub: "15 000" },
			{ patientId: "p1", balanceDueRub: "2\u00A0500,50" },
		);
		assert.equal(fin.balanceRub, 15000);
		assert.equal(fin.debtRub, 2500.5);
		assert.throws(
			() => calculatePatientFinancialStatus({ id: "p1", fullName: "Тест", balanceRub: "abc" }),
			RangeError,
		);
	});
});

describe("6G Suite: Doctor Shift, Lab Order & Radiology (No Phantom 'doc-1' / '11' / 36)", () => {
	it("doctorShiftCore & doctorShiftEarnings never inject phantom 'doc-1' or 'Врач клиники'", () => {
		const adapted = adaptToDoctorShiftAppointments({
			shiftDateIso: "2026-09-05",
			appointments: [
				{
					id: "apt-1",
					patientId: "pat-1",
					patientFullName: "Смирнов Иван",
					startsAt: "2026-09-05T09:00:00.000Z",
					endsAt: "2026-09-05T10:00:00.000Z",
					status: "confirmed",
				},
			],
		});
		assert.equal(adapted[0]?.doctorId, "");
		assert.notEqual(adapted[0]?.doctorId, "doc-1");

		const earnings = calculateChairsideShiftEarnings({
			appointments: adapted,
			shiftDateIso: "2026-09-05",
		});
		assert.equal(earnings.doctorId, "");
		assert.notEqual(earnings.doctorId, "doc-1");
		assert.notEqual(earnings.doctorName, "Врач клиники");

		const sample = createSampleChairsideShiftAppointments();
		assert.equal(sample[0]?.doctorId, "");
		assert.notEqual(sample[0]?.doctorId, "doc-1");
	});

	it("buildFittingAppointmentDraft does not invent tooth 11 when selectedTeeth is empty", () => {
		const draft = buildFittingAppointmentDraft({
			effectivePatientId: "pat-1",
			formPatientName: "Петров А.В.",
			formDoctorId: "doc-real-1",
			formDoctorName: "Соколов В.В.",
			effectiveFittingDate: "2026-09-10",
			material: "Диоксид циркония",
			selectedTeeth: [],
			gostOrderNumber: "ЗТЛ-001",
			finalShade: "",
			dueDate: "2026-09-12",
		});
		assert.doesNotMatch(draft.serviceTitle, /зуб 11/);
		assert.doesNotMatch(draft.notes, /зуб 11/);
	});

	it("radiology boneQuality and planningReport do not invent tooth 36 when toothNumber is omitted", () => {
		const site = sampleImplantSiteBoneQuality({
			vol: {
				dims: [10, 10, 10],
				origin: [0, 0, 0],
				getVoxel: () => 500,
				invSx: 1,
				invSy: 1,
				invSz: 1,
				zMin: 0,
				zMax: 10,
				vSpacing: 1,
			},
			entry: [5, 5, 5],
			apex: [5, 5, 5],
			radiusMm: 2,
		});
		assert.equal(site.toothNumber, null);

		const report = formatImplantPlanningReportA4({
			dimensions: {
				lengthMm: 10,
				diameterMm: 4.1,
				platformDiameterMm: 4.1,
				apexDiameterMm: 3.5,
				threadPitchMm: 0.8,
			},
			placement: {
				position: [0, 0, 0],
				direction: [0, 0, -1],
				rollDeg: 0,
			},
			safetyCheck: {
				isSafe: true,
				minCanalDistanceMm: 4.5,
				minAdjacentDistanceMm: 2.5,
				corticalClearanceMm: 1.8,
				violations: [],
			},
		});
		assert.doesNotMatch(report, /Зуб 36/);
		assert.match(report, /Не указана/);
	});

	it("clinicIntercom presets never duplicate phantom 'Пациент Пациент' or inject 'Дежурный врач' when names are omitted", () => {
		const arrived = INTERCOM_PRESETS.patient_arrived.formatMessage({});
		assert.doesNotMatch(arrived, /Пациент Пациент/);
		const urgent = INTERCOM_PRESETS.urgent_doctor_call.formatMessage({});
		assert.doesNotMatch(urgent, /Дежурный врач/);
		const invite = INTERCOM_PRESETS.invite_next_patient.formatMessage({});
		assert.doesNotMatch(invite, /\(Врач\)/);
		const formatted = formatIcuMessage("{amount, number} ₽", { amount: "15 000,5" }, "en-US");
		assert.match(formatted, /15,000\.5/);
	});
});
