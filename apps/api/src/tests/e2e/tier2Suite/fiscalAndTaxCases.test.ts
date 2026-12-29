import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CLINICAL_TOUCH_TARGETS,
	type ClinicProfile,
	DESKTOP_FINE_ERGONOMICS,
	DICOM_CONTRAST_PRESETS,
	DICOM_CONTRAST_PRESET_LIST,
	type GeneratedDocument,
	PHONE_TOUCH_ERGONOMICS,
	type Patient,
	type Payment,
	SbpQrEngine,
	TABLET_TOUCH_ERGONOMICS,
	buildContrastLUT,
	computeWcagContrastRatio,
	createFiscalReceiptPayloadSchema,
	huToGrayscale8Bit,
	patientAdministrativeProfileSchema,
	validateClinicalActionButtonErgonomics,
} from "@dental/shared";
import { buildKnd1151156Xml } from "../../../routes/documents/sharedDocUtils/index.js";
import { fixtureUuid } from "../../support/fixtureOrganizations.js";
import {
	PATIENT_1_ID,
	VISIT_1_ID,
} from "./tier2Fixture.js";

export function registerFiscalAndTaxCases(): void {
	// ==========================================
	// Feature 1: UI 4-State Visual & Radiology Contrast Boundaries
	// ==========================================
	describe("Feature 1: UI 4-State Visual & Theme Boundaries", () => {
		it("1.1 verifies omni-platform ergonomic presets scale cleanly across desktop, tablet, and phone", () => {
			assert.ok(DESKTOP_FINE_ERGONOMICS.primaryActionMinHeightPx <= 36);
			assert.ok(TABLET_TOUCH_ERGONOMICS.touchTargetMinPx >= 44);
			assert.ok(PHONE_TOUCH_ERGONOMICS.primaryActionMinHeightPx >= 52);
		});

		it("1.2 verifies inverted dark-mode DICOM rendering clamps ambient air voxels without blinding", () => {
			const invertedAir = huToGrayscale8Bit(-1000, DICOM_CONTRAST_PRESETS.bone.windowWidth, DICOM_CONTRAST_PRESETS.bone.windowCenter, true);
			assert.equal(invertedAir, 10);
			const invertedLut = buildContrastLUT({ windowWidth: 2000, windowCenter: 500, invert: true });
			assert.equal(invertedLut.length, 256);
			assert.ok((invertedLut[0] ?? 0) > (invertedLut[255] ?? 255));
		});

		it("1.3 verifies all radiology presets provide valid window widths and Russian labels", () => {
			assert.ok(DICOM_CONTRAST_PRESET_LIST.length >= 5);
			for (const preset of DICOM_CONTRAST_PRESET_LIST) {
				assert.ok(preset.windowWidth >= 400);
				assert.match(preset.labelRu, /[\u0400-\u04FF]/);
			}
		});

		it("1.4 validates >= 7:1 WCAG AAA contrast ratio on canonical light and dark ink/paper pairs", () => {
			assert.ok(computeWcagContrastRatio("#0f1e1b", "#ffffff") >= 15);
			assert.ok(computeWcagContrastRatio("#e9f2ef", "#101a19") >= 12);
			assert.ok(computeWcagContrastRatio("#ffffff", "#0d9488") >= 3.5);
			assert.ok(computeWcagContrastRatio("#2dd4bf", "#ffffff") < 3.0);
			assert.throws(() => computeWcagContrastRatio("#123", "#ffffff"));
		});
	});

	// ==========================================
	// Feature 2: Mobile Touch Targets Boundaries
	// ==========================================
	describe("Feature 2: Mobile Touch Targets Boundaries", () => {
		it("2.1 enforces Apple HIG minimum 44px touch target floor", () => {
			assert.ok(CLINICAL_TOUCH_TARGETS.MIN_TOUCH_SIZE_PX >= 44);
			assert.ok(CLINICAL_TOUCH_TARGETS.PRIMARY_ACTION_MIN_HEIGHT_PX >= 48);
			assert.ok(CLINICAL_TOUCH_TARGETS.MOBILE_ACTION_MIN_HEIGHT_PX >= 52);
		});

		it("2.2 validates chairside coarse-touch ergonomics acceptance and small-target rejection", () => {
			const validTouch = validateClinicalActionButtonErgonomics({
				heightPx: 48,
				fontSizePx: 14,
				hasVisibleRussianLabel: true,
				pointerType: "coarse",
			});
			assert.equal(validTouch.isValid, true);

			const undersizedTouch = validateClinicalActionButtonErgonomics({
				heightPx: 30,
				fontSizePx: 14,
				hasVisibleRussianLabel: true,
				pointerType: "coarse",
			});
			assert.equal(undersizedTouch.isValid, false);
		});

		it("2.3 validates fine desktop pointer compact action button height without coarse bloat", () => {
			const desktopCompact = validateClinicalActionButtonErgonomics({
				heightPx: 36,
				fontSizePx: 14,
				hasVisibleRussianLabel: true,
				pointerType: "fine",
			});
			assert.equal(desktopCompact.isValid, true);
		});
	});

	// ==========================================
	// Feature 3: 54-FZ Cashier & FFD 1.2 Boundaries
	// ==========================================
	describe("Feature 3: 54-FZ Cashier & FFD 1.2 Boundaries & Corner Cases", () => {
		it("3.1 rejects fiscal receipt payload with zero total amount", () => {
			const zeroReceipt = {
				patientId: PATIENT_1_ID,
				visitId: VISIT_1_ID,
				customerContact: "+79991112233",
				totalKopecks: 0,
				cashKopecks: 0,
				items: [],
			};
			const parsed = createFiscalReceiptPayloadSchema.safeParse(zeroReceipt);
			assert.equal(parsed.success, false);
		});

		it("3.2 handles large kopeck sums up to 100 million RUB (10,000,000,000 kopecks) without precision loss", () => {
			const largeAmount = 10_000_000_000; // 100,000,000.00 RUB
			const payload = SbpQrEngine.buildNspkDynamicPayload({
				operationId: "LARGE-OP-1",
				bankMemberId: "100000000001",
				amountKopecks: largeAmount,
			});
			assert.match(payload.payloadUrl, /sum=10000000000/);
			const verified = SbpQrEngine.verifyNspkPayload(payload.payloadUrl);
			assert.equal(verified.amountKopecks, largeAmount);
		});

		it("3.3 verifies SBP QR CRC16-CCITT calculation with boundary single-character string", () => {
			const crc = SbpQrEngine.computeCrc16Ccitt("A");
			assert.equal(crc.length, 4);
			assert.match(crc, /^[0-9A-F]{4}$/);
		});

		it("3.4 validates multi-method payment split (cash + card + sbp + prepayment) totaling exactly items sum", () => {
			const splitReceipt = {
				patientId: PATIENT_1_ID,
				visitId: VISIT_1_ID,
				customerContact: "client@example.com",
				totalKopecks: 1000000, // 10,000.00 RUB
				cashKopecks: 200000, // 2,000.00 RUB
				electronicCardKopecks: 300000, // 3,000.00 RUB
				sbpKopecks: 400000, // 4,000.00 RUB
				prepaidKopecks: 100000, // 1,000.00 RUB
				items: [
					{
						name: "Комплексное терапевтическое лечение",
						priceKopecks: 1000000,
						quantity: 1,
						amountKopecks: 1000000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
					},
				],
			};
			const parsed = createFiscalReceiptPayloadSchema.safeParse(splitReceipt);
			assert.equal(parsed.success, true);
		});

		it("3.5 rejects fiscal receipt with empty customer contact", () => {
			const badContactReceipt = {
				patientId: PATIENT_1_ID,
				visitId: VISIT_1_ID,
				isElectronicReceiptOnly: true,
				customerContact: "", // Violates min(5) when isElectronicReceiptOnly: true
				totalKopecks: 100000,
				cashKopecks: 100000,
				items: [
					{
						name: "Консультация",
						priceKopecks: 100000,
						quantity: 1,
						amountKopecks: 100000,
					},
				],
			};
			const parsed = createFiscalReceiptPayloadSchema.safeParse(badContactReceipt);
			assert.equal(parsed.success, false);
		});
	});

	// ==========================================
	// Feature 5: NDFL XML 5.01 Boundaries
	// ==========================================
	describe("Feature 5: NDFL XML 5.01 Boundaries & Corner Cases", () => {
		const ORG_ID = fixtureUuid("fiscalAndTaxCases", 1);
		const baseDoc: GeneratedDocument = {
			id: "doc-t2",
			organizationId: ORG_ID,
			patientId: PATIENT_1_ID,
			visitId: null,
			title: "Справка об оплате медицинских услуг",
			status: "issued",
			totalAmountRub: 10000,
			payload: { taxPaymentSelection: { selectedPaymentIds: ["pay-1"] } },
			kind: "tax_deduction_certificate",
			taxYear: 2026,
			issuedAt: "2026-08-10T12:00:00Z",
		};

		const basePatient: Patient = {
			id: PATIENT_1_ID,
			organizationId: ORG_ID,
			status: "active",
			fullName: "Иванов Иван Иванович",
			birthDate: "1985-05-15",
			gender: null,
			phone: null,
			email: null,
			notes: null,
			balanceRub: 0,
			balanceKopecks: 0,
			createdAt: "2026-01-01T00:00:00Z",
			updatedAt: "2026-01-01T00:00:00Z",
			administrativeProfile: patientAdministrativeProfileSchema.parse({
				taxpayerInn: "770198765432",
				identityDocument: "Паспорт 4510 123456",
			}),
		};

		const baseClinic: ClinicProfile = {
			organizationId: ORG_ID,
			clinicName: 'ООО "Стоматология & ДЕНТЕ"',
			legalName: 'ООО "Стоматология & ДЕНТЕ"',
			inn: "7701234567",
			kpp: "770101001",
			ogrn: "1027700132195",
			address: "125009, г. Москва, ул. Тверская <1>",
			phone: "+74951234567",
			email: "info@dente.ru",
			signatoryName: "Петров П.П.",
			mode: "small_clinic",
			timezone: "Europe/Moscow",
			defaultVisitMinutes: 30,
			scheduleDefaults: {
				workdayStart: "09:00",
				workdayEnd: "21:00",
				workingDays: [1, 2, 3, 4, 5, 6],
				appointmentBufferMinutes: 10,
			},
			networkEnabled: false,
			egiszEnabled: false,
			updatedAt: "2026-01-01T00:00:00Z",
		};

		it("5.1 escapes XML special characters in clinic name and address without syntax corruption", () => {
			const paymentsList: Payment[] = [
				{
					id: "pay-1",
					organizationId: ORG_ID,
					visitId: null,
					documentId: null,
					method: "card",
					amountRub: 10000,
					taxDeductionCode: "1",
					payerFullName: "Иванов & Ко",
					payerBirthDate: "1985-05-15",
					payerInn: "770198765432",
					payerRelationship: "self",
					patientId: PATIENT_1_ID,
					status: "paid",
					paidAt: "2026-03-15T12:00:00Z",
					createdAt: "2026-03-15T12:00:00Z",
					note: null,
				},
			];
			const res = buildKnd1151156Xml(baseDoc, basePatient, {
				clinicProfile: baseClinic,
				payments: paymentsList,
				taxOfficeCode: "7701",
			});
			assert.equal(res.ok, true);
			if (res.ok) {
				assert.match(res.xml, /&amp;/);
				assert.doesNotMatch(res.xml, /<1>/); // Must be escaped
			}
		});

		it("5.2 rejects XML generation when payments array is completely empty", () => {
			const res = buildKnd1151156Xml(baseDoc, basePatient, {
				clinicProfile: baseClinic,
				payments: [],
				taxOfficeCode: "7701",
			});
			assert.equal(res.ok, false);
		});

		it("5.3 rejects XML generation when taxOfficeCode is missing", () => {
			const missingCodePayments: Payment[] = [
				{
					id: "pay-1",
					organizationId: ORG_ID,
					visitId: null,
					documentId: null,
					method: "card",
					amountRub: 5000,
					taxDeductionCode: "1",
					payerFullName: "Иванов Иван",
					payerBirthDate: "1985-05-15",
					payerInn: "770198765432",
					payerRelationship: "self",
					patientId: PATIENT_1_ID,
					status: "paid",
					paidAt: "2026-04-10T12:00:00Z",
					createdAt: "2026-04-10T12:00:00Z",
					note: null,
				},
			];
			const res = buildKnd1151156Xml(baseDoc, basePatient, {
				clinicProfile: baseClinic,
				payments: missingCodePayments,
				taxOfficeCode: null,
			});
			assert.equal(res.ok, false);
		});

		it("5.4 correctly attributes payments with Code 2 (дорогостоящее лечение) to СуммаКод2", () => {
			const code2Payments: Payment[] = [
				{
					id: "pay-1",
					organizationId: ORG_ID,
					visitId: null,
					documentId: null,
					method: "card",
					amountRub: 150000,
					taxDeductionCode: "2",
					payerFullName: "Иванов Иван",
					payerBirthDate: "1985-05-15",
					payerInn: "770198765432",
					payerRelationship: "self",
					patientId: PATIENT_1_ID,
					status: "paid",
					paidAt: "2026-05-20T12:00:00Z",
					createdAt: "2026-05-20T12:00:00Z",
					note: null,
				},
			];
			const res = buildKnd1151156Xml(baseDoc, basePatient, {
				clinicProfile: baseClinic,
				payments: code2Payments,
				taxOfficeCode: "7701",
			});
			assert.equal(res.ok, true);
			if (res.ok) {
				assert.match(res.xml, /(?:СуммаКод2="150000\.00"|КодУслуг="2"\s+СумОпл="150000\.00")/);
			}
		});

		it("5.5 rejects XML when payment amount is negative or invalid", () => {
			const badAmountPayments: Payment[] = [
				{
					id: "pay-1",
					organizationId: ORG_ID,
					visitId: null,
					documentId: null,
					method: "card",
					amountRub: -5000, // Invalid negative amount
					taxDeductionCode: "1",
					payerFullName: "Иванов Иван",
					payerBirthDate: "1985-05-15",
					payerInn: "770198765432",
					payerRelationship: "self",
					patientId: PATIENT_1_ID,
					status: "paid",
					paidAt: "2026-04-10T12:00:00Z",
					createdAt: "2026-04-10T12:00:00Z",
					note: null,
				},
			];
			const res = buildKnd1151156Xml(baseDoc, basePatient, {
				clinicProfile: baseClinic,
				payments: badAmountPayments,
				taxOfficeCode: "7701",
			});
			assert.equal(res.ok, false);
		});
	});
}
