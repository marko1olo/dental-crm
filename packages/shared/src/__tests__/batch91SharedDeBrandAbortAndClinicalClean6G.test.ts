import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculatePediatricFissureSealingProtocol,
	generatePediatricParentRecommendations,
} from "../clinical/pediatric/clinicalProcedures.js";
import { createDeterministicGostCmsTestSignature } from "../crypto/cadespluginFacade.js";
import {
	calculateSoloDoctorChairCost,
	formatClinicExpensesAndChairCostA4Report,
} from "../finance/clinicExpensesEngine.js";
import {
	DEFAULT_CLINIC_PROFILE_1C,
	oneCClinicProfileSchema,
} from "../finance/commerceMl209/types.js";
import { calculateManagerialPnl } from "../finance/managerialPnlEngine.js";
import { generateZReportTape } from "../fiscal/offlineBatch/zReportExtractor.js";
import {
	decodeCp866,
} from "../hardware/escposGenerator.js";
import {
	buildEscPosAppointmentTicketBuffer,
	buildEscPosSbpPaymentBuffer,
} from "../hardware/escpos/receiptFormatter.js";
import {
	generateExocadConstructionInfoJson,
	generateExocadDentalProjectXml,
} from "../hardware/exocadProjectGenerator.js";
import {
	buildTelegramNpsSurveyPayload,
	buildWhatsappNpsSurveyPayload,
	npsSurveyContextSchema,
} from "../messaging/npsSurveyEngine.js";
import {
	buildAppointmentReminder24h,
	buildAppointmentReminder2h,
	buildBirthdayGreeting,
	buildHygieneRecall6m,
} from "../messaging/omnichannel/appointmentSlotMatcher.js";
import { BotDialogManager } from "../messaging/omnichannel/botDialogManager.js";
import {
	classifyDetailedIntent,
	classifyTextIntent,
	parseTelegramWebhook,
	parseWhatsappWebhook,
} from "../messaging/omnichannel/intentClassifier.js";
import { omnichannelAppointmentContextSchema } from "../messaging/omnichannel/types.js";
import {
	buildEmvCoSbpQrString,
	generateDynamicSbpQrPayload,
	generateSbpDynamicQrSchema,
	generateSbpPaymentQrModel,
	parseEmvCoTlv,
} from "../messaging/sbpPaymentEngine.js";
import {
	createAnnotationMeasure,
	formatAnnotationReportForm043A4,
} from "../radiology/cbctAnnotationEngine.js";
import { formatImplantPlanningReportA4 } from "../radiology/implantGeometry/planningReport.js";
import { formatMeasureStatsA4Report } from "../radiology/measureStatsEngine.js";
import {
	createVolume3DStyleConfig,
	formatVolume3DVisualizationA4Report,
	volumePatientInfoSchema,
} from "../radiology/volume3DPresetEngine.js";
import { formatRecallMessage } from "../recalls/recallCandidates.js";
import { TASK_CALL_BY_TYPE } from "../patients/tagsModules/timelineEventLabels.js";
import { formatClinicalMaterialWriteoffAct } from "../warehouse/clinicalMaterialWriteoffEngine.js";
import { formatConsumablesDeductionReceipt } from "../warehouse/consumableModules/consumableRegistry.js";
import { icalCalendarOptionsSchema } from "../schedule/calDavTypes.js";
import {
	generateDoctorIcsFeed,
	generateIcsCalendar,
	validateIcsRFC5545,
} from "../schedule/iCalGenerator.js";
import { findPreventiveInspectionCandidates } from "../schedule/preventiveInspectionEngine.js";
import { isAbortError } from "../utils/abortError.js";

const BRAND_RE = /DENTE|ДЕНТЕ|dente-clinic|dente\.clinic/i;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

describe("Batch91: Multi-tenant de-branding (21 shared files) & isAbortError SSOT", () => {
	it("1. Radiology A4 reports omit foreign DENTE brand when clinicName is missing/whitespace and keep explicit clinicName", () => {
		const ann = createAnnotationMeasure({
			id: "ann-b91",
			toolType: "Length",
			points: [[0, 0, 0], [10, 0, 0]],
			sliceView: "Axial",
		});

		const annEmpty = formatAnnotationReportForm043A4({ clinicName: "   ", annotations: [ann] });
		assert.equal(BRAND_RE.test(annEmpty), false);
		assert.ok(annEmpty.includes("Медицинская организация : —"));
		assert.ok(
			formatAnnotationReportForm043A4({ clinicName: "Север-Дент", annotations: [ann] }).includes("Север-Дент"),
		);

		const planEmpty = formatImplantPlanningReportA4({
			clinicName: "  ",
			dimensions: {
				lengthMm: 10,
				diameterMm: 4.1,
				platformDiameterMm: 4.1,
				apexDiameterMm: 3.5,
				threadPitchMm: 0.8,
			},
			placement: { position: [0, 0, 0], direction: [0, 0, -1], rollDeg: 0 },
			safetyCheck: {
				isSafe: true,
				minCanalDistanceMm: 4,
				minAdjacentDistanceMm: 2.5,
				corticalClearanceMm: 1.5,
				violations: [],
			},
		});
		assert.equal(BRAND_RE.test(planEmpty), false);
		assert.ok(planEmpty.includes("Медицинская организация            : —"));

		const statsEmpty = formatMeasureStatsA4Report({ clinicName: "" });
		assert.equal(BRAND_RE.test(statsEmpty), false);
		assert.ok(statsEmpty.includes("Медицинская организация : —"));
		assert.ok(formatMeasureStatsA4Report({ clinicName: "Север-Дент" }).includes("Север-Дент"));

		assert.equal(volumePatientInfoSchema.parse({}).clinicName, "");
		const volEmpty = formatVolume3DVisualizationA4Report(
			createVolume3DStyleConfig("ct-bone", "medium"),
			{ clinicName: "   " },
		);
		assert.equal(/Стоматологическая клиника ДЕНТЕ/i.test(volEmpty), false);
		assert.ok(volEmpty.includes("Медицинская организация: —"));
		assert.ok(
			formatVolume3DVisualizationA4Report(
				createVolume3DStyleConfig("ct-bone", "medium"),
				{ clinicName: "Клиника Восток" },
			).includes("Клиника Восток"),
		);
	});

	it("2. Hardware ESC/POS tickets/SBP slips and Exocad XML/JSON omit foreign clinic brand when unset", () => {
		const ticketEmpty = decodeCp866(
			buildEscPosAppointmentTicketBuffer({
				clinicName: "   ",
				ticketNumber: "B-10",
				patientFullName: "Пациент Тестов",
				doctorFullName: "Доктор Тестов",
				cabinetName: "Кабинет 2",
				appointmentDateRu: "10.01.2027",
				appointmentTimeRu: "11:00",
				checkInQrPayload: "CHECKIN:B-10",
			}),
		);
		assert.equal(BRAND_RE.test(ticketEmpty), false);
		assert.ok(ticketEmpty.includes("Стоматологическая клиника"));

		const sbpEmpty = decodeCp866(
			buildEscPosSbpPaymentBuffer({
				clinicName: "",
				totalKopecks: 150000,
				sbpQrUrl: "https://qr.nspk.ru/TEST123",
			}),
		);
		assert.equal(BRAND_RE.test(sbpEmpty), false);
		assert.ok(sbpEmpty.includes("Стоматологическая клиника"));

		const ticketNamed = decodeCp866(
			buildEscPosAppointmentTicketBuffer({
				clinicName: "Клиника Север",
				ticketNumber: "B-11",
				patientFullName: "Пациент Тестов",
				doctorFullName: "Доктор Тестов",
				cabinetName: "Кабинет 2",
				appointmentDateRu: "10.01.2027",
				appointmentTimeRu: "12:00",
			}),
		);
		assert.ok(ticketNamed.includes("Клиника Север"));

		const exocadOpts = {
			projectId: "EXO-B91",
			patientFullName: "Иванов Иван",
			teeth: [{ toothFdi: 16, restorationType: "anatomic_crown" as const }],
		};
		const exocadXml = generateExocadDentalProjectXml(exocadOpts);
		assert.ok(exocadXml.includes('<Practice Name="" Doctor="" />'));
		const exocadJson = JSON.parse(generateExocadConstructionInfoJson(exocadOpts)) as {
			clinicName: string;
		};
		assert.equal(exocadJson.clinicName, "");
		assert.ok(
			generateExocadDentalProjectXml({ ...exocadOpts, clinicName: "Север-Дент" }).includes(
				'<Practice Name="Север-Дент" Doctor="" />',
			),
		);
	});

	it("3. NPS surveys & omnichannel reminders handle empty clinicName grammatically without DENTE or HTML XSS", () => {
		const parsedNps = npsSurveyContextSchema.parse({
			visitId: "v-1",
			patientId: "p-1",
			patientFullName: "Иванова Анна",
			patientPhone: "+79991112233",
			doctorFullName: "Петров Олег",
			visitCompletedAt: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(parsedNps.clinicName, "");

		const tgNps = buildTelegramNpsSurveyPayload({
			visitId: "v-1",
			patientId: "p-1",
			patientFullName: "Иванова Анна",
			patientPhone: "+79991112233",
			doctorFullName: "<b>Петров</b>",
			clinicName: "  ",
			visitCompletedAt: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(BRAND_RE.test(tgNps.text), false);
		assert.equal(EMOJI_RE.test(tgNps.text), false);
		assert.equal(tgNps.text.includes("<b>Петров</b></b>"), false);
		assert.ok(tgNps.text.includes("&lt;b&gt;Петров&lt;/b&gt;"));

		const waNps = buildWhatsappNpsSurveyPayload({
			visitId: "v-1",
			patientId: "p-1",
			patientFullName: "Иванова Анна",
			patientPhone: "+79991112233",
			doctorFullName: "Петров Олег",
			visitCompletedAt: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(BRAND_RE.test(waNps.interactive.body.text), false);
		assert.equal(waNps.interactive.header.text, "Оценка качества визита");

		const parsedOmni = omnichannelAppointmentContextSchema.parse({
			appointmentId: "a-1",
			organizationId: "org-1",
			patientId: "p-1",
			patientFullName: "Иванова Анна",
			patientPhone: "+79991112233",
			doctorFullName: "Петров Олег",
			appointmentDateTime: "2026-12-31T10:00:00.000Z",
		});
		assert.equal(parsedOmni.clinicName, "");

		for (const builder of [
			(ch: "whatsapp" | "telegram" | "sms") => buildAppointmentReminder24h(parsedOmni, ch),
			(ch: "whatsapp" | "telegram" | "sms") => buildAppointmentReminder2h(parsedOmni, ch),
			(ch: "whatsapp" | "telegram" | "sms") => buildBirthdayGreeting(parsedOmni, {}, ch),
			(ch: "whatsapp" | "telegram" | "sms") => buildHygieneRecall6m(parsedOmni, {}, ch),
		]) {
			for (const ch of ["whatsapp", "telegram", "sms"] as const) {
				const pkg = builder(ch);
				assert.equal(BRAND_RE.test(pkg.plainText), false);
				if (pkg.smsPayload) {
					assert.equal(pkg.smsPayload.text.startsWith(":"), false);
					assert.equal(BRAND_RE.test(pkg.smsPayload.text), false);
				}
			}
		}
	});

	it("4. BotDialogManager & intentClassifier emit zero DENTE, zero fake prices, zero emojis, and support explicit clinicName", () => {
		const bot = new BotDialogManager();
		const greeting = bot.handleMessage({ channel: "telegram", senderId: "u1", text: "Привет" });
		assert.equal(BRAND_RE.test(greeting.text), false);

		const price = bot.handleMessage({ channel: "telegram", senderId: "u2", text: "Сколько стоит?" });
		assert.equal(BRAND_RE.test(price.text), false);
		assert.equal(/0\s*₽|4\s*500|3\s*800|35\s*000/.test(price.text), false);

		const confirm = bot.handleMessage({ channel: "telegram", senderId: "u3", text: "Да, приду" });
		assert.equal(BRAND_RE.test(confirm.text), false);
		assert.ok(confirm.text.includes("подтверждён"));

		const booked = bot.handleMessage({ channel: "telegram", senderId: "u4", payload: "book:confirm:s1", text: "" });
		assert.equal(BRAND_RE.test(booked.text), false);
		assert.equal(booked.text.includes("успешно"), false);

		const namedBot = new BotDialogManager(60_000, "Север-Дент");
		assert.ok(
			namedBot.handleMessage({ channel: "telegram", senderId: "u5", text: "Привет" }).text.includes("Север-Дент"),
		);

		const replies = [
			classifyTextIntent("Да", "s1", "a1", "whatsapp").autoReplyText,
			classifyTextIntent("Отмена", "s1", "a1", "whatsapp").autoReplyText,
			classifyTextIntent("Перенос", "s1", "a1", "whatsapp").autoReplyText,
			classifyDetailedIntent("Острая боль").triageAdvice ?? "",
			parseTelegramWebhook({ callback_query: { from: { id: 1 }, data: "appt:confirm:a1" } }).autoReplyText,
			parseTelegramWebhook({ callback_query: { from: { id: 1 }, data: "appt:on_the_way:a1" } }).autoReplyText,
			parseTelegramWebhook({ callback_query: { from: { id: 1 }, data: "nps:rate:v1:10" } }).autoReplyText,
			parseWhatsappWebhook({
				messages: [{ from: "7999", type: "interactive", interactive: { button_reply: { id: "btn_confirm_a1" } } }],
			}).autoReplyText,
			parseWhatsappWebhook({
				messages: [{ from: "7999", type: "interactive", interactive: { button_reply: { id: "btn_bday_bonus_a1" } } }],
			}).autoReplyText,
		];
		for (const reply of replies) {
			assert.equal(BRAND_RE.test(reply), false, `Unexpected brand leak in: ${reply}`);
			assert.equal(EMOJI_RE.test(reply), false, `Unexpected emoji leak in: ${reply}`);
		}
		assert.ok(
			classifyTextIntent("Да", "s1", "a1", "whatsapp", "Альфа-Стом").autoReplyText.includes("Альфа-Стом"),
		);
	});

	it("5. SBP EMVCo payloads omit tag 59 and DENTE defaults when merchant/clinicName is unset", () => {
		assert.equal(generateSbpDynamicQrSchema.parse({ operationId: "OP1", amountKopecks: 1000 }).merchantName, "");

		const tlvEmpty = buildEmvCoSbpQrString({
			operationId: "OP-EMPTY",
			bankMemberId: "100000000111",
			amountKopecks: 250000,
			merchantName: "   ",
		});
		const parsedEmpty = parseEmvCoTlv(tlvEmpty);
		assert.equal(parsedEmpty.isValid, true);
		assert.equal(parsedEmpty.merchantName, undefined);
		assert.equal(BRAND_RE.test(tlvEmpty), false);

		const dynEmpty = generateDynamicSbpQrPayload({
			sumRub: 2500,
			orderId: "ORD-1",
			clinicName: "   ",
		});
		assert.equal(BRAND_RE.test(dynEmpty.purpose), false);
		assert.equal(BRAND_RE.test(dynEmpty.emvPayload), false);
		assert.equal(parseEmvCoTlv(dynEmpty.emvPayload).merchantName, undefined);

		const modelEmpty = generateSbpPaymentQrModel({
			sumKopecks: 250000,
			orderId: "ORD-2",
			clinicLegalName: "  ",
		});
		assert.equal(modelEmpty.recipientLegalName, "");
		assert.equal(BRAND_RE.test(modelEmpty.emvPayload), false);
		assert.equal(parseEmvCoTlv(modelEmpty.emvPayload).merchantName, undefined);

		const modelNamed = generateSbpPaymentQrModel({
			sumKopecks: 250000,
			orderId: "ORD-3",
			clinicLegalName: "ООО Альфа-Стом",
		});
		assert.equal(parseEmvCoTlv(modelNamed.emvPayload).merchantName, "ООО Альфа-Стом");
	});

	it("6. Schedule, Finance, CommerceML, Fiscal Z-report, Pediatric, Crypto, and Recalls omit foreign DENTE brand", () => {
		const calOpts = icalCalendarOptionsSchema.parse({
			doctorName: "Петров Олег",
			appointments: [],
		});
		assert.equal(calOpts.clinicName, "");

		const ics = generateDoctorIcsFeed({
			doctorName: "Петров Олег",
			appointments: [
				{
					id: "11111111-1111-4111-8111-111111111111",
					startsAt: "2026-12-30T09:00:00.000Z",
					endsAt: "2026-12-30T10:00:00.000Z",
					status: "confirmed",
					reason: "Осмотр",
					chairName: "Кабинет 2",
				},
			],
		});
		assert.equal(validateIcsRFC5545(ics).isValid, true);
		assert.equal(ics.includes("Клиника:"), false);
		assert.ok(ics.includes("LOCATION:Кабинет 2"));
		assert.equal(ics.includes("Стоматологическая клиника DENTE"), false);
		assert.equal(
			generateIcsCalendar({ doctorName: "Петров Олег", appointments: [] }).includes("Стоматология DENTE"),
			false,
		);

		const candidates = findPreventiveInspectionCandidates({
			patients: [{ id: "p1", fullName: "Иванов Пётр" }],
			appointments: [
				{
					id: "a1",
					patientId: "p1",
					status: "completed",
					startsAt: "2026-06-01T10:00:00.000Z",
					reason: "Гигиена",
				},
			],
			referenceDate: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(candidates.length, 1);
		assert.equal(BRAND_RE.test(candidates[0]!.suggestedChannelMessage), false);
		assert.ok(candidates[0]!.suggestedChannelMessage.includes("в нашей клинике"));

		const expReport = formatClinicExpensesAndChairCostA4Report({
			clinicName: "  ",
			chairCostResult: calculateSoloDoctorChairCost(5_000_000, 1_000_000),
		});
		assert.equal(BRAND_RE.test(expReport), false);
		assert.ok(expReport.includes("Клиника: —"));

		const pnl = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [],
			expenses: [],
		});
		assert.equal(pnl.clinicName, "");

		const parsed1c = oneCClinicProfileSchema.parse(DEFAULT_CLINIC_PROFILE_1C);
		assert.equal(parsed1c.id, "clinic-default");
		assert.equal(parsed1c.ogrn, "");
		assert.equal(parsed1c.address, "");
		assert.equal(parsed1c.email, null);
		assert.equal(parsed1c.bankAccount, null);
		assert.equal(BRAND_RE.test(JSON.stringify(parsed1c)), false);

		const tape = generateZReportTape(
			{
				shiftNumber: 1,
				openedAtIso: "2026-12-30T08:00:00.000Z",
				closedAtIso: "2026-12-30T18:00:00.000Z",
				durationHours: 10,
				totalReceiptsCount: 0,
				incomeCount: 0,
				incomeTotalKopecks: 0,
				incomeTotalRub: 0,
				incomeCashKopecks: 0,
				incomeCashRub: 0,
				incomeElectronicKopecks: 0,
				incomeElectronicRub: 0,
				incomeCardKopecks: 0,
				incomeCardRub: 0,
				incomeSbpKopecks: 0,
				incomeSbpRub: 0,
				incomeAdvanceOffsetKopecks: 0,
				incomeAdvanceOffsetRub: 0,
				incomeReturnCount: 0,
				incomeReturnTotalKopecks: 0,
				incomeReturnTotalRub: 0,
				incomeReturnCashKopecks: 0,
				incomeReturnCashRub: 0,
				incomeReturnElectronicKopecks: 0,
				incomeReturnElectronicRub: 0,
				incomeReturnAdvanceOffsetKopecks: 0,
				incomeReturnAdvanceOffsetRub: 0,
				netRevenueKopecks: 0,
				netRevenueRub: 0,
				cashInDrawerKopecks: 0,
				cashInDrawerRub: 0,
				isBalanced: true,
				zReportDocNumber: 1,
				zReportFiscalSign: "1234567890",
			},
			{ cashierFullName: "Кассир Тест" },
			"58mm",
		);
		assert.equal(BRAND_RE.test(tape), false);

		assert.ok(calculatePediatricFissureSealingProtocol({ teethNumbers: [16] }).teethNumbers.length === 1);
		const memo = generatePediatricParentRecommendations({ clinicName: "  " });
		assert.equal(BRAND_RE.test(memo), false);

		const sig = createDeterministicGostCmsTestSignature({
			documentId: "d-1",
			documentKind: "informed_consent",
			documentHashHex: "a".repeat(64),
			doctorFullName: "Врач Тест",
			clinicName: "   ",
		});
		assert.equal(BRAND_RE.test(sig.certificateSubject), false);
		assert.equal(sig.certificateSubject, "CN=Врач Тест, C=RU");
		assert.ok(
			createDeterministicGostCmsTestSignature({
				documentId: "d-2",
				documentKind: "informed_consent",
				documentHashHex: "b".repeat(64),
				doctorFullName: "Врач Тест",
				clinicName: "Север-Дент",
			}).certificateSubject.includes("O=Север-Дент"),
		);

		const recallMsg = formatRecallMessage({
			organizationId: "00000000-0000-4000-8000-000000000001",
			patientId: "00000000-0000-4000-8000-000000000002",
			patientFullName: "Иванов Пётр",
			recallType: "hygiene_recall",
			dueDate: "2026-12-30",
			priority: "normal",
			status: "pending",
			contactAttemptCount: 0,
		});
		assert.equal(BRAND_RE.test(recallMsg.bodyRu), false);
		assert.ok(recallMsg.bodyRu.includes("В нашей клинике подошёл"));
		assert.ok(recallMsg.bodyRu.includes("дёсен"));
	});

	it("7. isAbortError SSOT enforces strict mode by default and opt-in matchMessage for transport layers", () => {
		const abortByName = new Error("canceled by caller");
		abortByName.name = "AbortError";
		assert.equal(isAbortError(abortByName), true);

		const canceledByName = new Error("cancelled");
		canceledByName.name = "CanceledError";
		assert.equal(isAbortError(canceledByName), true);

		assert.equal(isAbortError({ name: "AbortError" }), true);

		const abortedCtrl = new AbortController();
		abortedCtrl.abort();
		assert.equal(isAbortError(new TypeError("network"), abortedCtrl.signal), true);

		// Strict default: domain errors mentioning "aborted" must NOT be swallowed by UI
		const domainErr = new Error("Transaction aborted due to conflict");
		assert.equal(isAbortError(domainErr), false);
		assert.equal(isAbortError(domainErr, undefined, { matchMessage: true }), true);
		assert.equal(isAbortError({ message: "Socket Aborted" }), false);
		assert.equal(isAbortError({ message: "Socket Aborted" }, undefined, { matchMessage: true }), true);

		assert.equal(isAbortError(new Error("boom"), undefined, { matchMessage: true }), false);
		assert.equal(isAbortError(null, undefined, { matchMessage: true }), false);
		assert.equal(isAbortError("aborted", undefined, { matchMessage: true }), false);
	});

	it("8. Extra 3 shared clinic-brand leaks (writeoff act, consumables receipt, call scripts) omit DENTE and preserve explicit clinicName", () => {
		const writeoffResult = {
			visitId: "v-91",
			treatmentServiceId: "s-91",
			treatmentServiceTitle: "Пломбирование",
			timestampIso: "2026-12-30T10:00:00.000Z",
			clinicalItems: [],
			overheadItems: [],
			clinicalTotalCostKopecks: 0,
			overheadTotalCostKopecks: 0,
			totalDoctorDeductibleCostKopecks: 0,
			hasOverdraft: false,
		};
		const actBare = formatClinicalMaterialWriteoffAct(writeoffResult);
		assert.equal(BRAND_RE.test(actBare), false);
		assert.ok(formatClinicalMaterialWriteoffAct(writeoffResult, "—", "—", "Север-Дент").includes("Север-Дент"));

		const receiptBare = formatConsumablesDeductionReceipt({
			treatmentReferenceId: "tr-91",
			catalogItemId: "cat-91",
			deductionTimestamp: "2026-12-30T10:00:00.000Z",
			items: [],
			hasOverdraft: false,
			warnings: [],
		});
		assert.equal(BRAND_RE.test(receiptBare), false);
		assert.ok(receiptBare.includes("Складской учёт расходных материалов"));
		assert.ok(
			formatConsumablesDeductionReceipt(
				{
					treatmentReferenceId: "tr-91",
					catalogItemId: "cat-91",
					deductionTimestamp: "2026-12-30T10:00:00.000Z",
					items: [],
					hasOverdraft: false,
					warnings: [],
				},
				"Доктор",
				"Пациент",
				"Север-Дент",
			).includes("Север-Дент / Складской учёт расходных материалов"),
		);

		assert.equal(BRAND_RE.test(TASK_CALL_BY_TYPE.learn_health.defaultScriptRu), false);
		assert.ok(TASK_CALL_BY_TYPE.learn_health.defaultScriptRu.includes("[Название]"));
		assert.equal(BRAND_RE.test(TASK_CALL_BY_TYPE.birthday.defaultScriptRu), false);
		assert.ok(TASK_CALL_BY_TYPE.birthday.defaultScriptRu.includes("[Название]"));
	});
});
