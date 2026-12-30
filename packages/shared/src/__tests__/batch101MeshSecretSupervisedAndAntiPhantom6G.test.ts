import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createMasterLeaseHeartbeat,
	MissingMeshLeaseSecretError,
	verifyMasterLeaseHeartbeat,
} from "../sync/lanMeshSync/leaseSecurity.js";
import { LanMeshTopologyManager } from "../sync/lanMeshSync/topologyManager.js";
import { omnichannelAppointmentContextSchema } from "../messaging/omnichannel/types.js";
import {
	buildAppointmentReminder24h,
	buildAppointmentReminder2h,
	buildBirthdayGreeting,
	buildClinicMapLinks,
	buildHygieneRecall6m,
	findAvailableOmnichannelSlots,
} from "../messaging/omnichannel/appointmentSlotMatcher.js";
import {
	buildTelegramNpsSurveyPayload,
	buildWhatsappNpsSurveyPayload,
	createNpsDetractorAlert,
} from "../messaging/npsSurveyEngine.js";
import { generateSbpPaymentQrModel } from "../messaging/sbpPaymentEngine.js";
import { generateZReportTape } from "../fiscal/offlineBatch/zReportExtractor.js";
import { generateAccountantExecutiveSummary } from "../finance/commerceMl209/catalogBuilder.js";
import type { OneCCommerceMlPackage } from "../finance/commerceMl209/types.js";

const EMOJI_RE = /\p{Extended_Pictographic}/u;

const BASE_Z_REPORT = {
	shiftNumber: 7,
	openedAtIso: "2026-12-30T08:00:00.000Z",
	closedAtIso: "2026-12-30T18:00:00.000Z",
	durationHours: 10,
	totalReceiptsCount: 1,
	incomeCount: 1,
	incomeTotalKopecks: 150000,
	incomeTotalRub: 1500,
	incomeCashKopecks: 150000,
	incomeCashRub: 1500,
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
	netRevenueKopecks: 150000,
	netRevenueRub: 1500,
	cashInDrawerKopecks: 150000,
	cashInDrawerRub: 1500,
	isBalanced: true,
	zReportDocNumber: 42,
	zReportFiscalSign: "1234567890",
} as const;

describe("Batch101 6G: Mesh Lease Secret Fail-Closed & Anti-Phantom Defaults", () => {
	it("1. createMasterLeaseHeartbeat & verifyMasterLeaseHeartbeat fail closed without secret (no predictable clinicId fallback)", () => {
		const baseParams = {
			masterNodeId: "reception-pc",
			clinicId: "clinic-alpha-101",
			term: 1,
			schemaVersion: 364,
			appVersion: "2.4.0",
			issuedAt: 1_767_000_000_000,
		};

		// Missing / empty / whitespace secret MUST throw MissingMeshLeaseSecretError
		for (const badSecret of [undefined, "", "   "]) {
			assert.throws(
				() => createMasterLeaseHeartbeat({ ...baseParams, secret: badSecret }),
				(err: unknown) => {
					assert.ok(err instanceof MissingMeshLeaseSecretError);
					assert.equal(err.code, "MISSING_MESH_LEASE_SECRET");
					return true;
				},
			);
		}

		// Forged lease signed with the old predictable secret `dente-mesh-secret-${clinicId}`
		const forgedLease = createMasterLeaseHeartbeat({
			...baseParams,
			secret: `dente-mesh-secret-${baseParams.clinicId}`,
		});

		// verify without secret or blank secret MUST return valid: false (fail-closed)
		for (const badSecret of [undefined, "", "   "]) {
			const res = verifyMasterLeaseHeartbeat(forgedLease, {
				secret: badSecret,
				expectedClinicId: baseParams.clinicId,
				now: baseParams.issuedAt + 1000,
			});
			assert.equal(res.valid, false);
			assert.match(res.reason ?? "", /Missing lease signing secret/i);
		}

		// Real CSPRNG/vault secret rejects forged predictable-secret lease
		const realSecret = "vault-mesh-secret-9f8e7d6c5b4a3210";
		const rejectForged = verifyMasterLeaseHeartbeat(forgedLease, {
			secret: realSecret,
			expectedClinicId: baseParams.clinicId,
			now: baseParams.issuedAt + 1000,
		});
		assert.equal(rejectForged.valid, false);

		// Valid secret succeeds on both create and verify (and whitespace is trimmed consistently)
		const realLease = createMasterLeaseHeartbeat({
			...baseParams,
			secret: `  ${realSecret}  `,
		});
		const acceptReal = verifyMasterLeaseHeartbeat(realLease, {
			secret: realSecret,
			expectedClinicId: baseParams.clinicId,
			now: baseParams.issuedAt + 1000,
		});
		assert.equal(acceptReal.valid, true);

		// LanMeshTopologyManager also fails closed when leaseSecret is omitted
		const topoNoSecret = new LanMeshTopologyManager({
			nodeId: "node-no-secret",
			clinicId: baseParams.clinicId,
			role: "master",
			ip: "127.0.0.1",
			port: 4100,
			appVersion: "2.4.0",
			schemaVersion: 364,
		});
		assert.throws(() => topoNoSecret.createLeaseHeartbeat(baseParams.issuedAt), MissingMeshLeaseSecretError);
		assert.equal(topoNoSecret.processMasterLeaseHeartbeat(forgedLease).accepted, false);
	});

	it("2. omnichannelAppointmentContextSchema drops fake Arbat address & Moscow coordinates defaults", () => {
		const parsed = omnichannelAppointmentContextSchema.parse({
			appointmentId: "appt-101",
			organizationId: "org-101",
			patientId: "pat-101",
			patientFullName: "Иванова Мария",
			patientPhone: "+79991112233",
			doctorFullName: "Петров Олег",
			appointmentDateTime: "2026-12-30T10:00:00.000Z",
		});

		assert.equal(parsed.clinicAddress, "");
		assert.equal(parsed.clinicCoordinates, null);
		assert.equal(buildClinicMapLinks(parsed.clinicCoordinates).yandexMapsUrl, "https://yandex.ru/maps");

		const rem24Tg = buildAppointmentReminder24h(parsed, "telegram");
		assert.ok(rem24Tg.telegramPayload && "text" in rem24Tg.telegramPayload);
		assert.equal(rem24Tg.telegramPayload.text.includes("Арбат"), false);
		assert.equal(rem24Tg.telegramPayload.text.includes("Адрес:"), false);
		assert.equal(EMOJI_RE.test(rem24Tg.telegramPayload.text), false);
		for (const row of rem24Tg.telegramPayload.reply_markup?.inline_keyboard ?? []) {
			for (const btn of row) {
				assert.equal(EMOJI_RE.test(btn.text), false, `Emoji leak in button: ${btn.text}`);
			}
		}

		const rem2Wa = buildAppointmentReminder2h(parsed, "whatsapp");
		assert.equal(rem2Wa.plainText.includes("Арбат"), false);
		assert.equal(rem2Wa.plainText.includes("55.751244"), false);
		assert.equal(rem2Wa.plainText.includes("37.618423"), false);
		assert.equal(rem2Wa.plainText.includes("Адрес:"), false);
		assert.equal(rem2Wa.plainText.includes("Яндекс.Карты:"), false);
		assert.equal(rem2Wa.plainText.includes("Парковка"), false);
		assert.equal(rem2Wa.plainText.includes("Телефон для связи:"), false);
		assert.equal(EMOJI_RE.test(rem2Wa.plainText), false);
		assert.equal(EMOJI_RE.test(rem2Wa.whatsappPayload?.interactive.header?.text ?? ""), false);

		const rem2Tg = buildAppointmentReminder2h(parsed, "telegram");
		assert.ok(rem2Tg.telegramPayload && "text" in rem2Tg.telegramPayload);
		assert.equal(EMOJI_RE.test(rem2Tg.telegramPayload.text), false);
		assert.equal(
			rem2Tg.telegramPayload.reply_markup?.inline_keyboard.length,
			1,
			"Empty coordinates must omit map URL buttons row",
		);
		for (const row of rem2Tg.telegramPayload.reply_markup?.inline_keyboard ?? []) {
			for (const btn of row) {
				assert.equal(EMOJI_RE.test(btn.text), false, `Emoji leak in 2h button: ${btn.text}`);
			}
		}

		const rem2Sms = buildAppointmentReminder2h(parsed, "sms");
		assert.equal(rem2Sms.smsPayload?.text.includes("Адрес:"), false);
		assert.equal(rem2Sms.smsPayload?.text.includes("Карты:"), false);
		assert.equal(rem2Sms.smsPayload?.text.includes("Тел:"), false);

		const bday = buildBirthdayGreeting(parsed, { bonusAmountRubles: 500 }, "telegram");
		assert.ok(bday.telegramPayload && "text" in bday.telegramPayload);
		assert.equal(EMOJI_RE.test(bday.plainText), false);
		assert.equal(EMOJI_RE.test(bday.telegramPayload.text), false);
		for (const row of bday.telegramPayload.reply_markup?.inline_keyboard ?? []) {
			for (const btn of row) {
				assert.equal(EMOJI_RE.test(btn.text), false);
			}
		}

		const hygiene = buildHygieneRecall6m(parsed, { lastVisitMonthsAgo: 6 }, "telegram");
		assert.ok(hygiene.telegramPayload && "text" in hygiene.telegramPayload);
		assert.equal(EMOJI_RE.test(hygiene.telegramPayload.text), false);
		for (const row of hygiene.telegramPayload.reply_markup?.inline_keyboard ?? []) {
			for (const btn of row) {
				assert.equal(EMOJI_RE.test(btn.text), false);
			}
		}

		// Slot matcher empty & non-empty buttons have zero emojis
		const emptySlots = findAvailableOmnichannelSlots([], {});
		for (const row of emptySlots.suggestedButtons) {
			for (const btn of row) {
				assert.equal(EMOJI_RE.test(btn.text), false);
			}
		}
		const nonEmptySlots = findAvailableOmnichannelSlots(
			[
				{
					slotId: "s1",
					doctorId: "d1",
					doctorName: "Петров Олег",
					specialty: "Терапевт",
					startDateTime: "2026-12-31T10:00:00.000Z",
					endDateTime: "2026-12-31T10:30:00.000Z",
					dateFormatted: "31 декабря",
					timeFormatted: "10:00",
					isFree: true,
				},
			],
			{},
		);
		for (const row of nonEmptySlots.suggestedButtons) {
			for (const btn of row) {
				assert.equal(EMOJI_RE.test(btn.text), false);
			}
		}
	});

	it("3. NPS Telegram/WhatsApp survey payloads & detractor alerts contain zero emojis", () => {
		const tg = buildTelegramNpsSurveyPayload({
			visitId: "visit-101",
			patientId: "pat-101",
			patientFullName: "Смирнова Анна",
			patientPhone: "+79991112233",
			doctorFullName: "Петров Олег",
			visitCompletedAt: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(EMOJI_RE.test(tg.text), false);
		for (const row of tg.reply_markup.inline_keyboard) {
			for (const btn of row) {
				assert.equal(EMOJI_RE.test(btn.text), false, `Emoji leak in NPS button: ${btn.text}`);
			}
		}

		const wa = buildWhatsappNpsSurveyPayload({
			visitId: "visit-101",
			patientId: "pat-101",
			patientFullName: "Смирнова Анна",
			patientPhone: "+79991112233",
			doctorFullName: "Петров Олег",
			visitCompletedAt: "2026-12-30T10:00:00.000Z",
		});
		for (const btn of wa.interactive.action.buttons) {
			assert.equal(EMOJI_RE.test(btn.reply.title), false, `Emoji leak in WA NPS button: ${btn.reply.title}`);
		}

		const alert = createNpsDetractorAlert({
			visitId: "visit-101",
			patientId: "pat-101",
			patientFullName: "Смирнова Анна",
			patientPhone: "+79991112233",
			doctorFullName: "Петров Олег",
			score: 2,
			now: new Date("2026-12-30T12:00:00.000Z"),
		});
		assert.equal(EMOJI_RE.test(alert.telegramAlertText), false);
	});

	it("4. generateSbpPaymentQrModel omits fake bank account & BIC when unset and preserves explicit ones", () => {
		const bare = generateSbpPaymentQrModel({
			sumKopecks: 250000,
			orderId: "ORD-101",
		});
		assert.equal(bare.recipientAccount, "");
		assert.equal(bare.bankBic, "");
		assert.equal(bare.paymentPurpose.includes("(ИНН )"), false);
		assert.equal(bare.paymentPurpose, "Оплата стоматологических услуг по заказу №ORD-101");

		const explicit = generateSbpPaymentQrModel({
			sumKopecks: 250000,
			orderId: "ORD-102",
			clinicInn: "7701234567",
			clinicAccount: "40702810000000000099",
			bankBic: "044525974",
		});
		assert.equal(explicit.recipientAccount, "40702810000000000099");
		assert.equal(explicit.bankBic, "044525974");
		assert.equal(explicit.paymentPurpose, "Оплата стоматологических услуг по заказу №ORD-102 (ИНН 7701234567)");
	});

	it("5. generateZReportTape omits fake kktReg/fnSerial lines when unset and prints explicit values", () => {
		const bareTape = generateZReportTape(BASE_Z_REPORT, { clinicLegalName: "Север-Дент" }, "58mm");
		assert.equal(bareTape.includes("0005423891047123"), false);
		assert.equal(bareTape.includes("9960440301849210"), false);
		assert.equal(bareTape.includes("ЗН ККТ:"), false);
		assert.equal(bareTape.includes("ФН:"), false);
		assert.ok(bareTape.includes("ФД:"));

		const fullTape = generateZReportTape(
			BASE_Z_REPORT,
			{
				clinicLegalName: "Север-Дент",
				kktRegNumber: "0001112223334445",
				fnSerial: "7380440801234567",
			},
			"80mm",
		);
		assert.ok(fullTape.includes("ЗН ККТ:"));
		assert.ok(fullTape.includes("0001112223334445"));
		assert.ok(fullTape.includes("ФН:"));
		assert.ok(fullTape.includes("7380440801234567"));
	});

	it("6. generateAccountantExecutiveSummary handles blank fullName/inn gracefully with fallback to name and em-dash", () => {
		const basePkg: OneCCommerceMlPackage = {
			packageId: "pkg-101",
			generatedAtIso: "2026-12-30T12:00:00.000Z",
			exportPeriodStartIso: "2026-12-01",
			exportPeriodEndIso: "2026-12-30",
			clinic: {
				id: "clinic-1",
				name: "Север-Дент",
				fullName: "   ",
				inn: "   ",
				kpp: null,
				ogrn: null,
				address: "",
				phone: "",
				email: null,
				bankAccount: null,
				bankBik: null,
				bankName: null,
				bankCorrAccount: null,
				chiefDoctorName: null,
				chiefAccountantName: null,
				defaultWarehouseName: "Основной склад",
				defaultCashRegisterName: "Касса №1",
				prefix1C: "SD",
			},
			chartOfAccounts: {
				accountSalesRevenue: "90.01.1",
				accountSalesCost: "90.02.1",
				accountMaterials: "10.01",
				accountConsumables: "10.06",
				accountProductionCost: "20.01",
				accountGeneralExpense: "26",
				accountCashDesk: "50.01",
				accountBankCurrent: "51",
				accountAcquiringTransit: "57.03",
				accountBuyersSettlement: "62.01",
				accountAdvancesReceived: "62.02",
				accountRetailBuyers: "62.Р",
				accountPayroll: "70",
				accountNdfl: "68.01",
				accountSocialTaxes: "69.01",
			},
			retailSalesDocument: {
				id: "rs-1",
				documentNumber: "РП-1",
				documentDateIso: "2026-12-30",
				documentTime: "18:00:00",
				periodLabelRu: "Декабрь 2026",
				cashRegisterName: "Касса №1",
				warehouseName: "Основной склад",
				items: [],
				payments: [],
				totalRevenueKopecks: 0,
				totalDiscountKopecks: 0,
				totalVatKopecks: 0,
			},
			medicalActs: [],
			materialWriteoffDocument: {
				id: "mw-1",
				documentNumber: "ТН-1",
				documentDateIso: "2026-12-30",
				documentTime: "19:00:00",
				periodLabelRu: "Декабрь 2026",
				senderWarehouseName: "Основной склад",
				recipientDepartmentName: "Лечебное отделение",
				items: [],
				totalCostKopecks: 0,
				reasonRu: "Списание по техкарте",
			},
			payrollDocument: null,
		};

		const withNameFallback = generateAccountantExecutiveSummary(basePkg);
		assert.ok(withNameFallback.includes("Организация: Север-Дент (ИНН: —, КПП: —)"));

		const withBlankBoth = generateAccountantExecutiveSummary({
			...basePkg,
			clinic: { ...basePkg.clinic, name: "   ", fullName: "" },
		});
		assert.ok(withBlankBoth.includes("Организация: — (ИНН: —, КПП: —)"));
	});
});
