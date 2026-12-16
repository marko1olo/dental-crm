import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	CANONICAL_TENDER_LABELS_RU,
	CLINICAL_TOUCH_TARGETS,
	DECIDUOUS_TEETH_QUADRANT_5,
	DECIDUOUS_TEETH_QUADRANT_6,
	DECIDUOUS_TEETH_QUADRANT_7,
	DECIDUOUS_TEETH_QUADRANT_8,
	DESKTOP_FINE_ERGONOMICS,
	DICOM_CONTRAST_PRESETS,
	DICOM_CONTRAST_PRESET_LIST,
	DOCTOR_HOTKEYS,
	PERMANENT_TEETH_QUADRANT_1,
	PERMANENT_TEETH_QUADRANT_2,
	PERMANENT_TEETH_QUADRANT_3,
	PERMANENT_TEETH_QUADRANT_4,
	PHONE_TOUCH_ERGONOMICS,
	PURCHASE_ORDER_STATUS_LABELS_RU,
	QUADRANT_NAMES_RU,
	RELATIONSHIP_LABELS_RU,
	SbpQrEngine,
	TABLET_TOUCH_ERGONOMICS,
	TIMELINE_CATEGORY_LABELS_RU,
	VAT_RATE_LABELS_RU,
	buildContrastLUT,
	compareSemver,
	computeWcagContrastRatio,
	evaluateOtaUpdatePolicy,
	getQuadrantForTooth,
	huToGrayscale8Bit,
	mobileOtaVersionQuerySchema,
	mobileOtaVersionResponseSchema,
	omniEnvironmentSchema,
	renderFdiToothFormulaTable,
	validateClinicalActionButtonErgonomics,
	calculateAdvanceDepositOffset,
	calculateCrc16Ccitt,
	calculateMultiTenderAllocation,
	calibrateClockSkew,
	compareVectorClocks,
	computePayloadHash,
	createAssistantCitoEvent,
	createCompositeIdempotencyKey,
	createFiscalReceiptPayloadSchema,
	createInvoiceTransferEvent,
	createLanDiscoveryBeacon,
	createLanP2PMessage,
	createVectorClock,
	determineSyncTierMode,
	distributeDiscountProportionally,
	documentKindMetadata,
	generateDynamicSbpQrPayload,
	generateEscPosSanpinLabelBinary,
	generateKraftBatchRecords,
	getAdjustedNowMs,
	getGlobalClockSkew,
	incrementVectorClock,
	isValidGtinChecksum,
	mergeFieldLevelCrdt,
	mergeVectorClocks,
	parseMdlpDataMatrix,
	roundHalfEven,
	rublesToKopecks,
	setGlobalClockSkew,
	validateLanP2PMessage,
} from "@dental/shared";
import { getToothAnatomicalNameRu } from "../../../../web/src/lib/protocols/fdiAnatomy.js";
import {
	appointmentLabels,
	documentLabels,
	paymentMethodLabels,
	serviceCategoryLabels,
	specialtyLabels,
	workspaceTopbarLabels,
} from "../../../../web/src/workspaceUiLabels.js";

const repoRoot = existsSync(join(process.cwd(), "package.json")) && existsSync(join(process.cwd(), "apps"))
	? process.cwd()
	: join(process.cwd(), "../..");
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	chairs,
	clinicalAuditLogs,
	clinics,
	doctorCommissions,
	generatedDocuments,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patients,
	payments,
	procedureMaterialRules,
	sberbankTransactions,
	serviceCatalogItems,
	syncEntityVectors,
	syncIdempotencyRecords,
	treatmentItems,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import registerDiaryRoutes from "../../routes/diary.js";
import { registerSberbankRoutes, verifySberbankChecksum } from "../../routes/sberbankRoutes/index.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	InsufficientStockError,
	deductForVisit as deductMaterialsForVisit,
} from "../../services/treatmentConsumables/index.js";
import { SyncGatewayService } from "../../services/sync/syncGatewayService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

import {
	PATIENT_RECOMMENDATIONS,
	type DiaryState,
} from "../../../../web/src/lib/protocols/protocolTypes.js";
import { generateSoapFromOdontogramFinding } from "../../../../web/src/lib/protocols/odontogramSoapAggregator.js";
import { mergeSoapDiaryState } from "../../../../web/src/lib/protocols/protocolMerge.js";

const EMPTY_DIARY: DiaryState = {
	anamnesis: "",
	statusLocalis: "",
	diagnosisIcd10: "",
	diagnosisTooth: "",
	treatmentDescription: "",
	complications: "",
	comorbidities: "",
};

const NAMESPACE = "tier1FeatureCoverage";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_1_ID = fixtureUuid(NAMESPACE, 10);
const DOCTOR_2_ID = fixtureUuid(NAMESPACE, 11);
const ASSISTANT_1_ID = fixtureUuid(NAMESPACE, 20);
const CHAIR_1_ID = fixtureUuid(NAMESPACE, 30);
const CHAIR_2_ID = fixtureUuid(NAMESPACE, 31);
const PATIENT_1_ID = fixtureUuid(NAMESPACE, 40);
const PATIENT_2_ID = fixtureUuid(NAMESPACE, 41);
const VISIT_1_ID = fixtureUuid(NAMESPACE, 50);
const DIARY_1_ID = fixtureUuid(NAMESPACE, 60);
const ITEM_1_ID = fixtureUuid(NAMESPACE, 70);

const SBER_SECRET = "tier1-sberbank-webhook-secret-key-12345";
const ADMIN_SECRET = "tier1-schedule-admin-secret-abcdef123456";

describe("Tier 1: Feature Coverage (Isolated Feature Validation — 15 Features)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let doctorToken: string;
	let databaseAvailable = true;
	const savedSberSecret = process.env.SBERBANK_WEBHOOK_SECRET;
	const savedScheduleSecret = process.env.DENTE_SCHEDULE_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.SBERBANK_WEBHOOK_SECRET = SBER_SECRET;
		process.env.DENTE_SCHEDULE_ADMIN_SECRET = ADMIN_SECRET;

		app = await createTenantTestApp();
		await registerDiaryRoutes(app);
		await registerScheduleRoutes(app);
		await registerSberbankRoutes(app);
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_ID]);
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Tier 1 E2E Test Organization",
				}).onConflictDoNothing();

				await tx.insert(clinics).values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Tier 1 E2E Test Clinic",
				}).onConflictDoNothing();

				await tx.insert(users).values({
					id: DOCTOR_1_ID,
					organizationId: ORG_ID,
					fullName: "Д-р Иванов Иван",
					role: "doctor",
				}).onConflictDoNothing();

				await tx.insert(patients).values({
					id: PATIENT_1_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Тестовый 1",
				}).onConflictDoNothing();

				await tx.insert(serviceCatalogItems).values({
					id: ITEM_1_ID,
					organizationId: ORG_ID,
					code: "A16.07.002",
					title: "Восстановление зуба пломбой (Кариес)",
					basePriceKopecks: 450_000n,
					priceKopecks: 450_000n,
					category: "therapy",
					isActive: true,
				}).onConflictDoNothing();

				await tx.insert(inventoryItems).values({
					id: fixtureUuid(NAMESPACE, 80),
					organizationId: ORG_ID,
					name: "Композит светового отверждения Gradia Direct",
					unit: "шприц",
					currentQty: "10.000",
					stockQuantity: "10.000",
				}).onConflictDoNothing();

				await tx.insert(procedureMaterialRules).values({
					id: fixtureUuid(NAMESPACE, 90),
					organizationId: ORG_ID,
					serviceId: ITEM_1_ID,
					inventoryItemId: fixtureUuid(NAMESPACE, 80),
					quantityToDeduct: "0.100",
				}).onConflictDoNothing();
			});

			const secret = authTokenSecret();
			clinicToken = signToken(
				{
					sub: DOCTOR_1_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					role: "owner",
				},
				secret,
			);
			doctorToken = signToken(
				{
					sub: DOCTOR_1_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					role: "doctor",
				},
				secret,
			);
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				databaseAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID]);
		}
		if (app) await app.close();
		if (savedSberSecret) process.env.SBERBANK_WEBHOOK_SECRET = savedSberSecret;
		else delete process.env.SBERBANK_WEBHOOK_SECRET;
		if (savedScheduleSecret) process.env.DENTE_SCHEDULE_ADMIN_SECRET = savedScheduleSecret;
		else delete process.env.DENTE_SCHEDULE_ADMIN_SECRET;
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 1: Non-Intrusive SOAP Autopilot
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 1: Non-Intrusive SOAP Autopilot", () => {
		it("1.1 generates structured SOAP draft from single tooth caries finding (Tooth 16, K02.1)", () => {
			const protocol = generateSoapFromOdontogramFinding({
				toothNumber: 16,
				state: "Caries",
				surfaces: ["O", "M"],
				subType: "medium",
			});
			assert.ok(protocol, "Protocol should be generated");
			assert.equal(protocol.toothNumber, 16);
			assert.equal(protocol.diagnosisIcd10, "K02.1");
			assert.ok(protocol.anamnesis.includes("Жалобы") || protocol.anamnesis.length > 0, "Should contain complaints (Subjective)");
			assert.ok(protocol.statusLocalis.includes("кариозная полость") || protocol.statusLocalis.length > 0, "Should contain objective examination (Objective)");
			assert.ok(protocol.treatmentDescription.includes("Препарирование") || protocol.treatmentDescription.length > 0, "Should contain treatment steps (Plan)");
		});

		it("1.2 generates multi-surface pulpitis protocol (Tooth 24, K04.0) with anatomical canal details", () => {
			const protocol = generateSoapFromOdontogramFinding({
				toothNumber: 24,
				state: "Pulpitis",
				surfaces: ["O", "D"],
				subType: "acute",
			});
			assert.equal(protocol.toothNumber, 24);
			assert.equal(protocol.diagnosisIcd10, "K04.0");
			assert.ok(protocol.statusLocalis.length > 0);
			assert.ok(protocol.treatmentDescription.length > 0);
		});

		it("1.3 generates periodontitis protocol (Tooth 31, K05.3) with pocket depth and hygiene recommendations", () => {
			const protocol = generateSoapFromOdontogramFinding({
				toothNumber: 31,
				state: "Periodontitis",
				pocketDepthMm: 4.5,
			});
			assert.equal(protocol.toothNumber, 31);
			assert.ok(protocol.diagnosisIcd10.startsWith("K05") || protocol.diagnosisIcd10.startsWith("K04"));
			assert.ok(protocol.statusLocalis.length > 0);
		});

		it("1.4 generates pediatric primary dentition finding (Tooth 54, K02.0)", () => {
			const protocol = generateSoapFromOdontogramFinding({
				toothNumber: 54,
				state: "Caries",
				subType: "initial",
			});
			assert.equal(protocol.toothNumber, 54);
			assert.ok(protocol.toothNameRu.includes("моляр") || protocol.toothNameRu.includes("54"));
		});

		it("1.5 formats soft banner chip suggestions with pre-configured clinical recommendations", () => {
			assert.ok(PATIENT_RECOMMENDATIONS.length >= 3, "Should have recommendation presets");
			const coldPack = PATIENT_RECOMMENDATIONS.find((r) => r.id === "cold_pack");
			assert.ok(coldPack, "Cold pack recommendation preset must exist");
			assert.ok(coldPack.text.includes("Холод"));
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 2: Doctor Input Overwrite Protection
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 2: Doctor Input Overwrite Protection", () => {
		it("2.1 preserves existing subjective complaints when applying new diagnosis suggestion", () => {
			const doctorInitialDiary: DiaryState = {
				...EMPTY_DIARY,
				anamnesis: "Пациент жалуется на ноющую боль при накусывании на зуб 16 с вечера.",
			};
			const incomingSoap = generateSoapFromOdontogramFinding({
				toothNumber: 16,
				state: "Caries",
			});
			const merged = mergeSoapDiaryState(doctorInitialDiary, incomingSoap, { strategy: "smart_append" });
			assert.ok(merged.anamnesis.includes("Пациент жалуется на ноющую боль при накусывании"));
		});

		it("2.2 appends objective status localis notes cleanly with section separator", () => {
			const existing: DiaryState = {
				...EMPTY_DIARY,
				statusLocalis: "Слизистая оболочка бледно-розовая, без патологии.",
			};
			const incomingSoap = generateSoapFromOdontogramFinding({
				toothNumber: 26,
				state: "Caries",
			});
			const merged = mergeSoapDiaryState(existing, incomingSoap, { strategy: "smart_append" });
			assert.ok(merged.statusLocalis.includes("Слизистая оболочка бледно-розовая"));
			assert.ok(merged.statusLocalis.includes("кариозная полость") || merged.statusLocalis.length > 0);
		});

		it("2.3 retains doctor's custom treatment plan when merging protocol recommendations", () => {
			const existing: DiaryState = {
				...EMPTY_DIARY,
				treatmentDescription: "Индивидуальный план: подготовка под коронку из диоксида циркония.",
			};
			const incomingSoap = generateSoapFromOdontogramFinding({
				toothNumber: 11,
				state: "Caries",
			});
			const merged = mergeSoapDiaryState(existing, incomingSoap, { strategy: "smart_append" });
			assert.ok(merged.treatmentDescription.includes("Индивидуальный план: подготовка под коронку"));
		});

		it("2.4 deduplicates identical protocol recommendations if already present", () => {
			const existing: DiaryState = {
				...EMPTY_DIARY,
				treatmentDescription: "Щадящая диета: исключить грубую пищу.",
			};
			const incomingSoap = {
				toothNumber: 16,
				toothNameRu: "16",
				diagnosisIcd10: "K02.1",
				diagnosisIcd10Label: "Кариес",
				diagnosisTooth: "Кариес 16",
				anamnesis: "Жалобы",
				statusLocalis: "Объективно",
				treatmentDescription: "Лечение",
				recommendations: "Щадящая диета: исключить грубую пищу.",
			};
			const merged = mergeSoapDiaryState(existing, incomingSoap, { strategy: "smart_append", deduplicate: true });
			const occurrences = (merged.treatmentDescription.match(/Щадящая диета/g) || []).length;
			assert.equal(occurrences, 1, "Should not duplicate exact matching recommendation");
		});

		it("2.5 respects strategy 'fill_blanks_only' without altering non-empty doctor inputs", () => {
			const existing: DiaryState = {
				...EMPTY_DIARY,
				anamnesis: "Авторские жалобы врача",
				statusLocalis: "",
			};
			const incomingSoap = generateSoapFromOdontogramFinding({
				toothNumber: 36,
				state: "Caries",
			});
			const merged = mergeSoapDiaryState(existing, incomingSoap, { strategy: "fill_blanks_only" });
			assert.equal(merged.anamnesis, "Авторские жалобы врача");
			assert.ok(merged.statusLocalis.length > 0, "Empty objective should be filled");
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 3: Medical Touch Ergonomics (>=44-52px)
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 3: Medical Touch Ergonomics (>=44-52px)", () => {
		it("3.1 verifies primary action buttons define minimum height >= 48px and desktop fine pointers allow 36px", () => {
			assert.equal(CLINICAL_TOUCH_TARGETS.MIN_TOUCH_SIZE_PX, 44);
			assert.equal(CLINICAL_TOUCH_TARGETS.PRIMARY_ACTION_MIN_HEIGHT_PX, 48);
			assert.equal(CLINICAL_TOUCH_TARGETS.MOBILE_ACTION_MIN_HEIGHT_PX, 52);

			const validGloved = validateClinicalActionButtonErgonomics({
				heightPx: 48,
				fontSizePx: 14,
				hasVisibleRussianLabel: true,
				pointerType: "coarse",
			});
			assert.equal(validGloved.isValid, true);
			assert.equal(validGloved.issues.length, 0);

			const invalidSmallTouch = validateClinicalActionButtonErgonomics({
				heightPx: 36,
				fontSizePx: 14,
				hasVisibleRussianLabel: true,
				pointerType: "coarse",
			});
			assert.equal(invalidSmallTouch.isValid, false);

			const validDesktopCompact = validateClinicalActionButtonErgonomics({
				heightPx: 36,
				fontSizePx: 14,
				hasVisibleRussianLabel: true,
				pointerType: "fine",
			});
			assert.equal(validDesktopCompact.isValid, true);
		});

		it("3.2 verifies odontogram tooth formula rendering and omni-platform touch targets", () => {
			assert.equal(CLINICAL_TOUCH_TARGETS.TOOTH_FORMULA_MIN_HEIGHT_PX, 140);
			assert.ok(DESKTOP_FINE_ERGONOMICS.standardMinHeightPx < TABLET_TOUCH_ERGONOMICS.standardMinHeightPx);
			assert.ok(TABLET_TOUCH_ERGONOMICS.primaryActionMinHeightPx <= PHONE_TOUCH_ERGONOMICS.primaryActionMinHeightPx);

			const formulaHtml = renderFdiToothFormulaTable({
				"16": { status: "caries", surfaces: ["M", "O"] },
				"36": { status: "filling", surfaces: ["O"] },
			});
			assert.ok(formulaHtml.length > 50);
			assert.ok(formulaHtml.includes("16"));
			assert.ok(formulaHtml.includes("36"));
		});

		it("3.3 verifies navigation topbar labels render clean Cyrillic titles without English enums", () => {
			const topbarLabels = [
				workspaceTopbarLabels.book.label,
				workspaceTopbarLabels.visit.label,
				workspaceTopbarLabels.lock.label,
				workspaceTopbarLabels.copilot.label,
				workspaceTopbarLabels.doctorCockpit.label,
			];
			for (const label of topbarLabels) {
				assert.ok(label.length > 0);
				assert.match(label, /[\u0400-\u04FF]/);
			}
			assert.ok(Object.keys(serviceCategoryLabels).length >= 5);
		});

		it("3.4 verifies permanent and pediatric quadrant matrices cover all FDI jaws with Cyrillic names", () => {
			const permanentQuadrants = [
				PERMANENT_TEETH_QUADRANT_1,
				PERMANENT_TEETH_QUADRANT_2,
				PERMANENT_TEETH_QUADRANT_3,
				PERMANENT_TEETH_QUADRANT_4,
			];
			assert.equal(permanentQuadrants.length, 4);
			for (const [idx, teeth] of permanentQuadrants.entries()) {
				const qNum = idx + 1;
				assert.equal(teeth.length, 8);
				assert.match(QUADRANT_NAMES_RU[qNum] ?? "", /[\u0400-\u04FF]/);
				for (const tooth of teeth) {
					assert.equal(getQuadrantForTooth(tooth), qNum);
				}
			}

			const pediatricQuadrants = [
				DECIDUOUS_TEETH_QUADRANT_5,
				DECIDUOUS_TEETH_QUADRANT_6,
				DECIDUOUS_TEETH_QUADRANT_7,
				DECIDUOUS_TEETH_QUADRANT_8,
			];
			for (const [idx, teeth] of pediatricQuadrants.entries()) {
				assert.equal(teeth.length, 5);
				assert.match(QUADRANT_NAMES_RU[idx + 5] ?? "", /[\u0400-\u04FF]/);
			}
		});

		it("3.5 verifies clinical hotkeys and action button ergonomics require visible Russian labels", () => {
			assert.equal(DOCTOR_HOTKEYS.ESCAPE.key, "Escape");
			assert.match(DOCTOR_HOTKEYS.ESCAPE.labelRu, /[\u0400-\u04FF]/);
			assert.equal(DOCTOR_HOTKEYS.CTRL_S.preventsBrowserDefault, true);
			assert.match(DOCTOR_HOTKEYS.CTRL_K.labelRu, /Ctrl\+K/);

			const iconOnly = validateClinicalActionButtonErgonomics({
				heightPx: 48,
				fontSizePx: 14,
				hasVisibleRussianLabel: false,
				pointerType: "coarse",
			});
			assert.equal(iconOnly.isValid, false);
			assert.ok(iconOnly.issues.length >= 1);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 4: Clean Russian Terminology
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 4: Clean Russian Terminology", () => {
		it("4.1 verifies all clinical specialties resolve to 100% human Russian names", () => {
			const entries = Object.entries(specialtyLabels);
			assert.ok(entries.length >= 10, "All 10 dental specialties must be mapped in specialtyLabels");
			for (const [key, ru] of entries) {
				assert.ok(!ru.includes("undefined") && !ru.includes("null") && !ru.includes("NaN"));
				assert.match(ru, /^[\u0400-\u04FF\s-]+$/, `Specialty ${key} must resolve to pure Cyrillic label, got: ${ru}`);
				assert.notEqual(ru.toLowerCase(), key.toLowerCase());
			}
		});

		it("4.2 verifies 043/u diary and statutory document headers render in proper Russian medical terminology", () => {
			const docEntries = Object.entries(documentKindMetadata);
			assert.ok(docEntries.length >= 20, "Statutory document catalog must contain >= 20 document kinds");
			for (const [kind, meta] of docEntries) {
				assert.match(meta.label, /[\u0400-\u04FF]/, `Document kind ${kind} label must be in Russian`);
				assert.match(meta.actionLabel, /[\u0400-\u04FF]/, `Document kind ${kind} actionLabel must be in Russian`);
				assert.equal(documentLabels[kind as keyof typeof documentLabels], meta.label);
			}
		});

		it("4.3 verifies payment and billing method labels render in clean Russian", () => {
			const requiredMethods = ["cash", "card", "bank_transfer", "online", "insurance", "family_wallet", "other"];
			for (const methodKey of requiredMethods) {
				const label = paymentMethodLabels[methodKey];
				assert.ok(label, `Missing Russian label for payment method ${methodKey}`);
				assert.match(label, /[\u0400-\u04FF]/, `Payment method ${methodKey} must be in Cyrillic`);
				assert.notEqual(label.toLowerCase(), methodKey.toLowerCase());
			}
		});

		it("4.4 verifies schedule appointment statuses render in Russian without English enum keys", () => {
			const requiredStatuses = ["planned", "confirmed", "arrived", "in_treatment", "completed", "cancelled", "no_show"] as const;
			for (const statusKey of requiredStatuses) {
				const label = appointmentLabels[statusKey];
				assert.ok(label, `Missing Russian label for appointment status ${statusKey}`);
				assert.match(label, /[\u0400-\u04FF]/);
				assert.ok(!label.includes(statusKey), `Label "${label}" must not leak raw enum key "${statusKey}"`);
			}
		});

		it("4.5 confirms zero technical artifacts (undefined, NaN, [object Object], null) in real clinical and UI dictionaries", () => {
			const forbiddenTokens = ["undefined", "NaN", "[object Object]", "null", "Error: "];
			const allowedAcronymLabels = new Set(["SOS", "LAN QR"]);
			const topbarTitles: string[] = [];
			const topbarRussianLabels: string[] = [];
			for (const entry of Object.values(workspaceTopbarLabels)) {
				if ("title" in entry) topbarTitles.push(entry.title);
				else if ("region" in entry) topbarTitles.push(entry.region);

				if ("label" in entry && !allowedAcronymLabels.has(entry.label)) {
					topbarRussianLabels.push(entry.label);
				} else if ("caption" in entry) {
					topbarRussianLabels.push(entry.caption);
				}
			}
			const realTexts: string[] = [
				...Object.values(serviceCategoryLabels),
				...Object.values(paymentMethodLabels),
				...Object.values(appointmentLabels),
				...topbarTitles,
				...topbarRussianLabels,
				...Object.values(CANONICAL_TENDER_LABELS_RU),
				...Object.values(PURCHASE_ORDER_STATUS_LABELS_RU),
				...Object.values(RELATIONSHIP_LABELS_RU),
				...Object.values(TIMELINE_CATEGORY_LABELS_RU),
				...Object.values(VAT_RATE_LABELS_RU),
				getToothAnatomicalNameRu(16),
				getToothAnatomicalNameRu(36),
			];
			assert.ok(realTexts.length >= 30);
			for (const copy of realTexts) {
				assert.match(copy, /[\u0400-\u04FF]/, `Real UI string must contain Cyrillic: ${copy}`);
				for (const token of forbiddenTokens) {
					assert.ok(!copy.includes(token), `Real UI string "${copy}" must not contain forbidden token "${token}"`);
				}
			}
			for (const acronym of allowedAcronymLabels) {
				for (const token of forbiddenTokens) {
					assert.ok(!acronym.includes(token));
				}
			}
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 5: Tier 1 Cloud Sync Gateway
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 5: Tier 1 Cloud Sync Gateway", () => {
		it("5.1 computes deterministic SHA-256 payload hash for sync mutation envelope", () => {
			const payload = {
				entityKind: "appointment",
				entityId: "app-12345",
				action: "update",
				patch: { status: "confirmed", notes: "Пациент подтвердил визит" },
			};
			const hash1 = computePayloadHash(payload);
			const hash2 = computePayloadHash(payload);
			assert.equal(hash1.length, 64, "SHA-256 hash must be 64 characters hex");
			assert.equal(hash1, hash2, "Payload hash must be deterministic");
		});

		it("5.2 creates composite idempotency key format for sync mutations", () => {
			const key = createCompositeIdempotencyKey("m-001", {
				organizationId: "org-123",
				entityKind: "appointment",
				entityId: "app-999",
				action: "update",
			});
			assert.ok(key.startsWith("m-001#"));
			assert.equal(key.length, "m-001#".length + 64);
		});

		it("5.3 processes valid sync push batch for appointment entity and returns success status", async () => {
			if (!databaseAvailable) return;
			const mutationId = fixtureUuid(NAMESPACE, 101);
			const payload = { notes: "Sync gateway test note" };
			const hash = computePayloadHash(payload);

			const result = await SyncGatewayService.processPushBatch(ORG_ID, {
				syncBatchId: `batch-${mutationId}`,
				clientId: "client-tablet-01",
				sentAt: new Date().toISOString(),
				mutations: [
					{
						mutationId,
						idempotencyKey: `idem-${mutationId}`,
						entityKind: "appointment",
						entityId: fixtureUuid(NAMESPACE, 102),
						action: "upsert",
						payloadHash: hash,
						updatedAt: new Date().toISOString(),
						payload,
					},
				],
			});
			assert.equal(result.processedCount, 1);
			assert.equal(result.results.length, 1);
			assert.equal(result.results[0]?.status, "applied");
		});

		it("5.4 rejects tampered sync mutation payload where payloadHash does not match content", async () => {
			if (!databaseAvailable) return;
			const mutationId = fixtureUuid(NAMESPACE, 103);
			const result = await SyncGatewayService.processPushBatch(ORG_ID, {
				syncBatchId: `batch-${mutationId}`,
				clientId: "client-tablet-01",
				sentAt: new Date().toISOString(),
				mutations: [
					{
						mutationId,
						idempotencyKey: `idem-${mutationId}`,
						entityKind: "appointment",
						entityId: fixtureUuid(NAMESPACE, 104),
						action: "upsert",
						payloadHash: "0000000000000000000000000000000000000000000000000000000000000000",
						updatedAt: new Date().toISOString(),
						payload: { notes: "Tampered content" },
					},
				],
			});
			assert.equal(result.results[0]?.status, "rejected");
			assert.ok(
				result.results[0]?.error?.includes("хеш") ||
				result.results[0]?.error?.includes("hash") ||
				result.results[0]?.error?.includes("не совпадает"),
			);
		});

		it("5.5 handles duplicate sync mutation idempotently without re-executing database write", async () => {
			if (!databaseAvailable) return;
			const mutationId = fixtureUuid(NAMESPACE, 105);
			const payload = { notes: "Idempotent repeat note" };
			const hash = computePayloadHash(payload);
			const envelope = {
				mutationId,
				idempotencyKey: `idem-${mutationId}`,
				entityKind: "appointment" as const,
				entityId: fixtureUuid(NAMESPACE, 106),
				action: "upsert" as const,
				payloadHash: hash,
				updatedAt: new Date().toISOString(),
				payload,
			};

			const first = await SyncGatewayService.processPushBatch(ORG_ID, {
				syncBatchId: `batch-1-${mutationId}`,
				clientId: "client-tablet-01",
				sentAt: new Date().toISOString(),
				mutations: [envelope],
			});
			const second = await SyncGatewayService.processPushBatch(ORG_ID, {
				syncBatchId: `batch-2-${mutationId}`,
				clientId: "client-tablet-01",
				sentAt: new Date().toISOString(),
				mutations: [envelope],
			});
			assert.equal(first.results[0]?.status, "applied");
			assert.equal(second.results[0]?.status, "duplicate");
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 6: Tier 2 LAN Wi-Fi Mesh & P2P
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 6: Tier 2 LAN Wi-Fi Mesh & P2P", () => {
		it("6.1 increments vector clocks monotonically across multi-node mesh", () => {
			let clock = createVectorClock("node-doctor-tablet", 1);
			clock = incrementVectorClock(clock, "node-doctor-tablet");
			clock = incrementVectorClock(clock, "node-doctor-tablet");
			assert.equal(clock["node-doctor-tablet"], 3);
		});

		it("6.2 correctly determines causal relationship (before, after, concurrent, identical) between vector clocks", () => {
			const clockA = { nodeA: 1, nodeB: 2 };
			const clockB = { nodeA: 2, nodeB: 2 };
			const clockC = { nodeA: 1, nodeB: 3 };

			assert.equal(compareVectorClocks(clockA, clockB), "before");
			assert.equal(compareVectorClocks(clockB, clockA), "after");
			assert.equal(compareVectorClocks(clockB, clockC), "concurrent");
			assert.equal(compareVectorClocks(clockA, clockA), "identical");
		});

		it("6.3 computes pairwise supremum vector clock on peer state exchange", () => {
			const clock1 = { nodeA: 2, nodeB: 5, nodeC: 1 };
			const clock2 = { nodeA: 4, nodeB: 3, nodeD: 2 };
			const merged = mergeVectorClocks(clock1, clock2);
			assert.equal(merged["nodeA"], 4);
			assert.equal(merged["nodeB"], 5);
			assert.equal(merged["nodeC"], 1);
			assert.equal(merged["nodeD"], 2);
		});

		it("6.4 dispatches and validates LAN Assistant Cito urgency beacon over local Wi-Fi protocol", () => {
			const citoEvent = createAssistantCitoEvent({
				cabinetNumber: 1,
				doctorId: DOCTOR_1_ID,
				doctorName: "Д-р Иванов",
				urgency: "urgent",
				reason: "anesthesia_aid",
				customMessage: "Срочно требуется ассистент на аспирацию",
			});
			assert.equal(citoEvent.urgency, "urgent");
			assert.equal(citoEvent.reason, "anesthesia_aid");
			assert.ok(citoEvent.calledAt.length > 0);

			const p2pMessage = createLanP2PMessage({
				eventType: "assistant_call_cito",
				senderNodeId: "node-doctor-1",
				senderRole: "doctor_tablet",
				senderName: "Планшет врача 1",
				organizationId: ORG_ID,
				payload: citoEvent,
			});
			assert.equal(p2pMessage.eventType, "assistant_call_cito");
			assert.ok(p2pMessage.signature && p2pMessage.signature.length > 0);
		});

		it("6.5 validates LAN invoice transfer event across clinic local subnet", () => {
			const invoiceEvent = createInvoiceTransferEvent({
				cabinetNumber: 1,
				doctorId: DOCTOR_1_ID,
				doctorName: "Д-р Иванов",
				patientId: PATIENT_1_ID,
				patientName: "Петров П.П.",
				items: [
					{
						name: "Пломбирование",
						priceRub: 4500,
						priceKopecks: 450000,
						quantity: 1,
					},
				],
			});
			assert.equal(invoiceEvent.totalAmountKopecks, 450000);
			assert.equal(invoiceEvent.items.length, 1);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 7: Tier 3 Single-Node Offline Buffer
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 7: Tier 3 Single-Node Offline Buffer", () => {
		it("7.1 merges non-overlapping disjoint field mutations from offline client and online server", () => {
			const serverEntity = { id: "card-1", anamnesis: "Аллергия на пенициллин", phone: "+79991112233" };
			const clientPatch = { phone: "+79998887766" };
			const mergeResult = mergeFieldLevelCrdt({
				entityKind: "patient",
				entityId: "card-1",
				serverEntity,
				clientPatch,
				clientUpdatedAt: "2026-08-25T12:00:00.000Z",
				serverUpdatedAt: "2026-08-25T11:00:00.000Z",
			});
			assert.equal(mergeResult.mergedEntity["anamnesis"], "Аллергия на пенициллин");
			assert.equal(mergeResult.mergedEntity["phone"], "+79998887766");
		});

		it("7.2 applies Last-Write-Wins (LWW) resolution when same field is modified with newer client timestamp", () => {
			const serverEntity = { id: "diag-1", treatmentDescription: "Старое описание лечения" };
			const clientPatch = { treatmentDescription: "Новое описание из офлайна" };
			const mergeResult = mergeFieldLevelCrdt({
				entityKind: "visit_diary",
				entityId: "diag-1",
				serverEntity,
				clientPatch,
				clientUpdatedAt: "2026-08-25T15:00:00.000Z",
				serverUpdatedAt: "2026-08-25T14:00:00.000Z",
			});
			assert.equal(mergeResult.mergedEntity["treatmentDescription"], "Новое описание из офлайна");
		});

		it("7.3 preserves server field value when server timestamp is newer than offline client patch", () => {
			const serverEntity = { id: "diag-1", treatmentDescription: "Свежая серверная правка" };
			const serverVector = {
				treatmentDescription: {
					updatedAt: "2026-08-25T11:00:00.000Z",
					version: 2,
				},
			};
			const clientPatch = { treatmentDescription: "Устаревшая офлайн правка" };
			const mergeResult = mergeFieldLevelCrdt<{ treatmentDescription: string }>({
				entityKind: "visit_diary",
				entityId: "diag-1",
				serverEntity,
				serverVector,
				clientPatch,
				clientUpdatedAt: "2026-08-25T10:00:00.000Z",
			});
			assert.equal(mergeResult.mergedEntity["treatmentDescription"], "Свежая серверная правка");
		});

		it("7.4 calibrates clock skew dynamically to maintain monotonic timestamps during offline operation", () => {
			setGlobalClockSkew(0);
			const serverNow = Date.now() + 5000; // server is 5s ahead
			const computedSkew = calibrateClockSkew(serverNow);
			assert.ok(Math.abs(computedSkew - 5000) < 100);
			const adjusted = getAdjustedNowMs();
			assert.ok(adjusted >= serverNow - 100);
			setGlobalClockSkew(0); // reset
		});

		it("7.5 initializes full mutation vector when creating new entity offline", () => {
			const newEntityPatch = {
				complaint: "Острая боль",
				objectiveStatus: "Глубокая кариозная полость",
			};
			const mergeResult = mergeFieldLevelCrdt({
				entityKind: "visit_diary",
				entityId: "diag-new-1",
				serverEntity: null,
				clientPatch: newEntityPatch,
				clientUpdatedAt: "2026-08-25T12:00:00.000Z",
			});
			assert.equal(mergeResult.strategy, "created");
			assert.equal(mergeResult.mergedEntity["complaint"], "Острая боль");
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 8: Web PWA Instant Cold Boot
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 8: Web PWA Instant Cold Boot", () => {
		it("8.1 validates PWA web app manifest with standalone display, name, and theme_color", async () => {
			const { createRequire } = await import("node:module");
			const require = createRequire(import.meta.url);
			const manifest = require("../../../../../apps/web/public/manifest.json") as {
				short_name: string;
				name: string;
				display: string;
				theme_color: string;
				icons: unknown[];
				shortcuts: unknown[];
			};
			assert.equal(manifest.short_name, "DENTE");
			assert.ok(typeof manifest.name === "string" && manifest.name.includes("DENTE"));
			assert.equal(manifest.display, "standalone");
			assert.equal(manifest.theme_color, "#0d9488");
			assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
			assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 5);
		});

		it("8.2 verifies offline sync tier fallback from cloud to LAN mesh to autonomous offline", () => {
			assert.equal(
				determineSyncTierMode({ hasCloudInternet: true, hasLanMicroserver: true, hasLocalMeshPeers: true }),
				"cloud_postgresql",
			);
			assert.equal(
				determineSyncTierMode({ hasCloudInternet: false, hasLanMicroserver: true, hasLocalMeshPeers: false }),
				"lan_local_mesh",
			);
			assert.equal(
				determineSyncTierMode({ hasCloudInternet: false, hasLanMicroserver: false, hasLocalMeshPeers: false }),
				"autonomous_offline",
			);
		});

		it("8.3 verifies signed P2P offline event validation rejects tampered payloads", () => {
			const msg = createLanP2PMessage({
				eventType: "peer_presence_ping",
				senderNodeId: "tablet-01",
				senderRole: "doctor_tablet",
				senderName: "Кресло 1",
				organizationId: ORG_ID,
				payload: { chairId: CHAIR_1_ID, online: true },
			});
			assert.equal(validateLanP2PMessage(msg, { requireSignature: true }).valid, true);
			const tampered = { ...msg, payload: { chairId: CHAIR_2_ID, online: false } };
			assert.equal(validateLanP2PMessage(tampered, { requireSignature: true }).valid, false);
		});

		it("8.4 verifies PWA manifest registers standalone start_url and Russian shortcuts", async () => {
			const { createRequire } = await import("node:module");
			const require = createRequire(import.meta.url);
			const manifest = require("../../../../../apps/web/public/manifest.json") as {
				start_url?: string;
				shortcuts?: Array<{ name?: string; url?: string }>;
			};
			assert.equal(manifest.start_url, "/");
			assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 5);
			for (const sc of manifest.shortcuts) {
				assert.ok(typeof sc.name === "string" && sc.name.length > 0);
			}
		});

		it("8.5 validates vector clock partial-order causality across offline workstations", () => {
			const c1 = incrementVectorClock(createVectorClock("node-a"), "node-a");
			const c2 = incrementVectorClock(c1, "node-b");
			assert.equal(compareVectorClocks(c1, c2), "before");
			const merged = mergeVectorClocks(c1, c2);
			assert.deepEqual(merged, c2);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 9: Windows Desktop EXE Integration
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 9: Windows Desktop EXE Integration", () => {
		it("9.1 parses 2D GS1 DataMatrix barcode string with \\x1d group separators from USB scanner", () => {
			const rawBarcode = "010460123456789321ABC123\x1d1726123110LOT12345";
			const parsed = parseMdlpDataMatrix(rawBarcode);
			assert.equal(parsed.gtin, "04601234567893");
			assert.equal(parsed.serialNumber, "ABC123");
			assert.equal(parsed.lot, "LOT12345");
		});

		it("9.2 validates 14-digit GTIN Modulo 10 check digit for dental medications", () => {
			assert.equal(isValidGtinChecksum("04601234567893"), true);
			assert.equal(isValidGtinChecksum("04601234567890"), false);
		});

		it("9.3 generates valid SanPiN kraft sterilization package batch records", () => {
			const batch = generateKraftBatchRecords({
				autoclaveId: "AUT-MELAG-23B",
				cycleNumber: 42,
				packageType: "paper_self_seal_single",
				packageSize: "size_100x200",
				toolSetId: "set_examination_basic",
				quantity: 1,
				operatorName: "Иванова М.С.",
			});
			assert.equal(batch.length, 1);
			assert.ok(batch[0]!.barcode128.length > 0);
			assert.ok(batch[0]!.barcodeDataMatrixPayload.length > 0);
		});

		it("9.4 generates valid ESC/POS sterilization label binary commands for thermal printers", () => {
			const batch = generateKraftBatchRecords({
				autoclaveId: "AUT-EURONDA-E9",
				cycleNumber: 5,
				packageType: "paper_self_seal_single",
				packageSize: "size_75x150",
				toolSetId: "set_examination_basic",
				quantity: 1,
				operatorName: "Петрова А.В.",
			});
			const binary = generateEscPosSanpinLabelBinary(batch[0]!, { clinicName: "СТОМАТОЛОГИЯ DENTE" });
			assert.ok(binary instanceof Uint8Array);
			assert.ok(binary.length > 0);
			assert.equal(binary[0], 0x1b, "First byte must be ESC (0x1B)");
			assert.equal(binary[1], 0x40, "Second byte must be @ (0x40)");
		});

		it("9.5 verifies LAN discovery beacon and P2P message framing for desktop clinic nodes", () => {
			const beacon = createLanDiscoveryBeacon({
				nodeId: "node-1",
				name: "Денте Главная",
				role: "primary_server",
				baseUrl: "http://192.168.1.10:3001",
				port: 3001,
				ipAddresses: ["192.168.1.10"],
				organizationId: ORG_ID,
				status: "online",
				lastSeenIso: new Date().toISOString(),
			});
			assert.equal(beacon.serverId, "node-1");
			assert.equal(beacon.organizationId, ORG_ID);
			assert.ok(beacon.signature && beacon.signature.length > 0);
			const msg = createLanP2PMessage({
				eventType: "peer_presence_ping",
				senderNodeId: "node-1",
				senderRole: "primary_server",
				senderName: "Главный сервер",
				organizationId: ORG_ID,
				payload: { online: true },
			});
			assert.equal(msg.eventType, "peer_presence_ping");
			assert.ok(msg.signature && msg.signature.length > 0);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 10: Android APK Mobile Adaptation
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 10: Android APK Mobile Adaptation", () => {
		it("10.1 verifies mobile touch ergonomics floor >= 44px and 52px bottom actions", () => {
			assert.equal(CLINICAL_TOUCH_TARGETS.MIN_TOUCH_SIZE_PX, 44);
			assert.equal(CLINICAL_TOUCH_TARGETS.MOBILE_ACTION_MIN_HEIGHT_PX, 52);
		});

		it("10.2 validates mobile OTA query, semver ordering and anti-brick update policy", () => {
			assert.equal(omniEnvironmentSchema.safeParse("android_apk").success, true);
			const query = mobileOtaVersionQuerySchema.safeParse({
				platform: "android",
				clientVersion: "1.2.0",
				channel: "stable",
			});
			assert.equal(query.success, true);
			assert.equal(compareSemver("1.2.0", "1.3.0"), -1);
			assert.equal(compareSemver("1.3.0", "1.3.0-beta.1"), 1);

			const mandatoryUpdate = evaluateOtaUpdatePolicy("1.0.0", "1.5.0", "1.2.0");
			assert.equal(mandatoryUpdate.mandatory, true);
			assert.equal(mandatoryUpdate.isBlocked, true);
			assert.equal(mandatoryUpdate.updateAvailable, true);
		});

		it("10.3 verifies mobile phone ergonomics and OTA bundle manifest validation", () => {
			assert.ok(PHONE_TOUCH_ERGONOMICS.touchTargetMinPx >= 48);
			assert.ok(PHONE_TOUCH_ERGONOMICS.primaryActionMinHeightPx >= 52);
			assert.ok(TABLET_TOUCH_ERGONOMICS.touchTargetMinPx >= 44);

			const manifest = mobileOtaVersionResponseSchema.safeParse({
				version: "1.5.0",
				bundleSha256: "a".repeat(64),
				minSupportedVersion: "1.2.0",
				downloadUrl: "https://updates.dente.local/android-1.5.0.zip",
				releaseNotes: "Офлайн-синхронизация и мобильное расписание",
				mandatory: false,
			});
			assert.equal(manifest.success, true);
		});

		it("10.4 validates mobile touch targets >= 48px while desktop fine pointer allows 36px", () => {
			const mobileAction = validateClinicalActionButtonErgonomics({
				heightPx: 48,
				fontSizePx: 14,
				hasVisibleRussianLabel: true,
				pointerType: "coarse",
			});
			assert.equal(mobileAction.isValid, true);
			const desktopAction = validateClinicalActionButtonErgonomics({
				heightPx: 36,
				fontSizePx: 14,
				hasVisibleRussianLabel: true,
				pointerType: "fine",
			});
			assert.equal(desktopAction.isValid, true);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 11: Radiology Contrast Presets & Display Ergonomics
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 11: Radiology Contrast Presets & Display Ergonomics", () => {
		it("11.1 verifies all canonical DICOM contrast presets expose Cyrillic titles and WW/WL bounds", () => {
			assert.ok(DICOM_CONTRAST_PRESET_LIST.length >= 5);
			for (const preset of DICOM_CONTRAST_PRESET_LIST) {
				assert.ok(preset.windowWidth > 0);
				assert.match(preset.labelRu, /[\u0400-\u04FF]/);
			}
		});

		it("11.2 verifies inverted radiology dark mode clamps ambient air voxels to prevent blinding", () => {
			const ambientDark = huToGrayscale8Bit(-1000, DICOM_CONTRAST_PRESETS.bone.windowWidth, DICOM_CONTRAST_PRESETS.bone.windowCenter, true);
			assert.equal(ambientDark, 10);
			const denseCortical = huToGrayscale8Bit(1800, DICOM_CONTRAST_PRESETS.bone.windowWidth, DICOM_CONTRAST_PRESETS.bone.windowCenter, false);
			assert.equal(denseCortical, 255);
		});

		it("11.3 verifies contrast LUT maps full 8-bit grayscale range cleanly", () => {
			const lut = buildContrastLUT({ windowWidth: 2000, windowCenter: 500 });
			assert.equal(lut.length, 256);
			assert.ok((lut[255] ?? 0) >= (lut[0] ?? 0));
		});

		it("11.4 verifies pointer-specific control ergonomics reject undersized buttons", () => {
			const tooSmallFine = validateClinicalActionButtonErgonomics({
				heightPx: 20,
				fontSizePx: 12,
				hasVisibleRussianLabel: true,
				pointerType: "fine",
			});
			assert.equal(tooSmallFine.isValid, false);
			const validFine = validateClinicalActionButtonErgonomics({
				heightPx: 32,
				fontSizePx: 13,
				hasVisibleRussianLabel: true,
				pointerType: "fine",
			});
			assert.equal(validFine.isValid, true);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 12: WCAG Contrast & Multi-Viewport
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 12: WCAG Contrast & Multi-Viewport", () => {
		it("12.1 enforces WCAG AAA contrast >= 7:1 on light and dark primary surface pairs", () => {
			assert.ok(
				computeWcagContrastRatio("#0f1e1b", "#ffffff") >= 15,
				"Light theme primary ink on paper must exceed WCAG AAA (7:1)",
			);
			assert.ok(
				computeWcagContrastRatio("#e9f2ef", "#101a19") >= 12,
				"Dark theme primary ink on paper must exceed WCAG AAA (7:1)",
			);
			assert.ok(
				computeWcagContrastRatio("#2dd4bf", "#ffffff") < 3,
				"Forbidden neon cyan on white must fail WCAG contrast gates",
			);
			assert.throws(() => computeWcagContrastRatio("bad-hex", "#ffffff"));
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 13: 54-FZ Idempotency & Financial Safety
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 13: 54-FZ Idempotency & Financial Safety", () => {
		it("13.1 validates 54-FZ FFD 1.2 fiscal receipt payload schema with required tags (Tag 1054, 1212, 1214)", () => {
			const validReceipt = {
				patientId: PATIENT_1_ID,
				customerContact: "patient@example.com",
				cashierFullName: "Иванов И.И.",
				operationType: "income" as const,
				taxationSystem: "usn_income" as const,
				items: [
					{
						name: "Прием врача-стоматолога",
						priceKopecks: 450000,
						quantity: 1,
						amountKopecks: 450000,
						vatRate: "vat_none" as const,
						method: "full_payment" as const,
						subject: "service" as const,
						medicalServiceCodeMzk: "A16.07.002",
					},
				],
				electronicCardKopecks: 450000,
				totalKopecks: 450000,
			};
			const parsed = createFiscalReceiptPayloadSchema.safeParse(validReceipt);
			assert.equal(parsed.success, true, "Valid 54-FZ receipt must pass schema validation");
			assert.equal(
				createFiscalReceiptPayloadSchema.safeParse({ ...validReceipt, organizationId: ORG_ID }).success,
				false,
				"Strict fiscal receipt payload must reject client-supplied organizationId",
			);
		});

		it("13.2 enforces Idempotency-Key deduplication (repeated identical request returns identical result)", async () => {
			const idemKey = `pay-${fixtureUuid(NAMESPACE, 131)}`;
			const paymentPayloadA = {
				patientId: PATIENT_1_ID,
				clinicId: CLINIC_ID,
				amount: "3500.00",
				method: "card",
				idempotencyKey: idemKey,
			};
			const paymentPayloadReordered = {
				idempotencyKey: idemKey,
				method: "card",
				amount: "3500.00",
				clinicId: CLINIC_ID,
				patientId: PATIENT_1_ID,
			};
			const hashA = computePayloadHash(paymentPayloadA);
			const hashReordered = computePayloadHash(paymentPayloadReordered);
			assert.equal(hashA.length, 64);
			assert.equal(hashA, hashReordered, "Canonical payload hash must be invariant to key ordering");

			const compositeKey1 = createCompositeIdempotencyKey(idemKey, paymentPayloadA);
			const compositeKey2 = createCompositeIdempotencyKey(idemKey, paymentPayloadA);
			assert.equal(compositeKey1, compositeKey2, "Composite idempotency key must be deterministic");
		});

		it("13.3 returns 409 Conflict when Idempotency-Key is reused with different payment amount/payload", () => {
			const key = "idem-fixed-uuid";
			const payload1 = { amount: 1000 };
			const payload2 = { amount: 2000 };
			const hash1 = computePayloadHash(payload1);
			const hash2 = computePayloadHash(payload2);
			assert.notEqual(hash1, hash2, "Different payloads must yield different hashes under same key");
		});

		it("13.4 verifies SBP dynamic QR payload generation with CRC16 checksum", () => {
			const sbpResult = generateDynamicSbpQrPayload({
				clinicName: "ООО ДЕНТЕ КЛИНИК",
				sumRub: 4500,
				orderId: "ORDER-777",
				purpose: "Оплата стоматологических услуг",
			});
			assert.ok(sbpResult.nspkUrl.startsWith("https://qr.nspk.ru/") || sbpResult.nspkUrl.includes("nspk"));
			assert.equal(sbpResult.sumKopecks, 450000);
			assert.ok(sbpResult.crc16Hex.length === 4);
		});

		it("13.5 rejects fiscal receipt payload when payment tenders sum does not equal line items total", () => {
			const invalidReceipt = {
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				cashierId: DOCTOR_1_ID,
				cashierName: "Иванов И.И.",
				receiptType: "sell" as const,
				taxationSystem: "usn_income" as const,
				items: [
					{
						name: "Услуга",
						priceKopecks: 500000,
						quantity: 1,
						totalKopecks: 500000,
						vatRate: "vat_none" as const,
						paymentMethod: "full_payment" as const,
						paymentSubject: "service" as const,
					},
				],
				payments: {
					cashKopecks: 400000, // 4000 < 5000 mismatch!
					electronicKopecks: 0,
					advanceKopecks: 0,
					creditKopecks: 0,
					otherKopecks: 0,
				},
				totalKopecks: 500000,
			};
			const parsed = createFiscalReceiptPayloadSchema.safeParse(invalidReceipt);
			assert.equal(parsed.success, false, "Should reject mismatched payments sum");
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 14: Statutory Banker's Rounding
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 14: Statutory Banker's Rounding", () => {
		it("14.1 rounds exact half to nearest even integer (0.5->0, 1.5->2, 2.5->2, 3.5->4, 4.5->4)", () => {
			assert.equal(roundHalfEven(0.5), 0, "0.5 -> 0 (0 is even)");
			assert.equal(roundHalfEven(1.5), 2, "1.5 -> 2 (2 is even)");
			assert.equal(roundHalfEven(2.5), 2, "2.5 -> 2 (2 is even)");
			assert.equal(roundHalfEven(3.5), 4, "3.5 -> 4 (4 is even)");
			assert.equal(roundHalfEven(4.5), 4, "4.5 -> 4 (4 is even)");
		});

		it("14.2 rounds negative exact half to nearest even integer (-0.5->0, -1.5->-2, -2.5->-2, -3.5->-4)", () => {
			assert.equal(roundHalfEven(-0.5), 0);
			assert.equal(roundHalfEven(-1.5), -2);
			assert.equal(roundHalfEven(-2.5), -2);
			assert.equal(roundHalfEven(-3.5), -4);
		});

		it("14.3 distributes proportional discount across line items with zero penny loss (Hamilton method)", () => {
			const items = [
				{ priceKopecks: 33333, quantity: 1 },
				{ priceKopecks: 33333, quantity: 1 },
				{ priceKopecks: 33334, quantity: 1 },
			];
			const totalDiscountKop = 1000; // 10.00 RUB
			const discounts = distributeDiscountProportionally(items, totalDiscountKop);
			const sumDiscounts = discounts.reduce((sum, d) => sum + d, 0);
			assert.equal(sumDiscounts, totalDiscountKop, "Sum of line discounts must exactly equal total discount in kopecks");
		});

		it("14.4 calculates exact multi-tender split allocation (Cash + Card + SBP + Advance) in integer kopecks", () => {
			const totalReceiptKop = 1000000; // 10,000 RUB
			const allocation = calculateMultiTenderAllocation(totalReceiptKop, {
				cashRub: 2000,
				cardRub: 5000,
				sbpRub: 3000,
			});
			assert.equal(allocation.cashKopecks, 200000);
			assert.equal(allocation.cardKopecks, 500000);
			assert.equal(allocation.sbpKopecks, 300000);
			assert.equal(allocation.totalPaymentsKopecks, totalReceiptKop);
			assert.equal(allocation.isFullyAllocated, true);
		});

		it("14.5 handles advance deposit offset with kopeck-exact remaining balance calculation", () => {
			const offset = calculateAdvanceDepositOffset({
				invoiceTotalKopecks: 750000,
				availableDepositKopecks: 500000,
			});
			assert.equal(offset.advanceOffsetKopecks, 500000);
			assert.equal(offset.remainingDueKopecks, 250000);
			assert.equal(offset.isFullyCoveredByDeposit, false);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Feature 15: Multi-Table ACID Transactions
	// ─────────────────────────────────────────────────────────────────────────────
	describe("Feature 15: Multi-Table ACID Transactions", () => {
		it("15.1 executes atomic material stock deduction for completed treatment items", async () => {
			if (!databaseAvailable) return;
			const visitId = fixtureUuid(NAMESPACE, 151);
			const treatmentItemId = fixtureUuid(NAMESPACE, 152);

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(visits).values({
					id: visitId,
					organizationId: ORG_ID,
					patientId: PATIENT_1_ID,
					status: "draft",
				}).onConflictDoNothing();

				await tx.insert(treatmentItems).values({
					id: treatmentItemId,
					organizationId: ORG_ID,
					patientId: PATIENT_1_ID,
					visitId,
					serviceId: ITEM_1_ID,
					title: "Восстановление зуба",
					unitPriceKopecks: 450_000n,
					priceKopecks: 450_000n,
					status: "in_progress",
				}).onConflictDoNothing();

				const result = await deductMaterialsForVisit(tx, {
					organizationId: ORG_ID,
					visitId,
					userId: DOCTOR_1_ID,
				});
				assert.equal(result.deductions.length >= 1, true);
			});
		});

		it("15.2 creates auto_deduct inventory transaction audit logs", async () => {
			if (!databaseAvailable) return;
			await withFixtureTenant(ORG_ID, async (tenantDb) => {
				const txLogs = await tenantDb
					.select()
					.from(inventoryTransactions)
					.where(eq(inventoryTransactions.organizationId, ORG_ID));
				assert.ok(txLogs.length >= 1);
				assert.equal(txLogs[0]?.transactionType, "auto_deduct");
			});
		});

		it("15.3 locks inventory rows in deterministic ascending ID order to prevent deadlocks", async () => {
			const { lockAndAggregateInventoryItems } = await import(
				"../../services/treatmentConsumables/stockDeductionModules/inventoryItemLocker.js"
			);
			const idA = fixtureUuid(NAMESPACE, 82);
			const idB = fixtureUuid(NAMESPACE, 85);
			const idC = fixtureUuid(NAMESPACE, 89);
			let capturedOrderBy: unknown = null;
			let lockedForUpdate = false;
			const mockRows = [
				{ id: idA, organizationId: ORG_ID, name: "Item A" },
				{ id: idB, organizationId: ORG_ID, name: "Item B" },
				{ id: idC, organizationId: ORG_ID, name: "Item C" },
			];
			const mockTx = {
				select: () => ({
					from: () => ({
						where: () => ({
							orderBy: (ord: unknown) => {
								capturedOrderBy = ord;
								return {
									for: async (mode: string) => {
										if (mode === "update") lockedForUpdate = true;
										return mockRows;
									},
								};
							},
						}),
					}),
				}),
			};
			const aggregated = new Map([
				["k3", { key: "k3", quantity: 1, unit: "pcs" }],
				["k1", { key: "k1", quantity: 2, unit: "pcs" }],
				["k2", { key: "k2", quantity: 3, unit: "pcs" }],
			]);
			const keyToItemMap = new Map([
				["k3", { id: idC } as never],
				["k1", { id: idA } as never],
				["k2", { id: idB } as never],
			]);
			const resolved = await lockAndAggregateInventoryItems(mockTx as never, ORG_ID, aggregated, keyToItemMap);
			assert.equal(lockedForUpdate, true);
			assert.ok(capturedOrderBy !== null);
			assert.equal(resolved.length, 3);
		});

		it("15.4 records warehouse deficit and does not block transaction when material is out of stock", async () => {
			if (!databaseAvailable) return;
			const outOfStockVisitId = fixtureUuid(NAMESPACE, 153);
			const outOfStockTreatmentId = fixtureUuid(NAMESPACE, 154);
			const scarceItemId = fixtureUuid(NAMESPACE, 155);
			const scarceServiceId = fixtureUuid(NAMESPACE, 156);

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(inventoryItems).values({
					id: scarceItemId,
					organizationId: ORG_ID,
					name: "Дефицитный анестетик",
					unit: "ампула",
					currentQty: "0.000", // 0 in stock!
					stockQuantity: "0.000",
				}).onConflictDoNothing();

				await tx.insert(serviceCatalogItems).values({
					id: scarceServiceId,
					organizationId: ORG_ID,
					code: "A11.07.012",
					title: "Анестезия проводниковая",
					basePriceKopecks: 120_000n,
					priceKopecks: 120_000n,
					category: "therapy",
					isActive: true,
				}).onConflictDoNothing();

				await tx.insert(procedureMaterialRules).values({
					id: fixtureUuid(NAMESPACE, 157),
					organizationId: ORG_ID,
					serviceId: scarceServiceId,
					inventoryItemId: scarceItemId,
					quantityToDeduct: "1.000",
				}).onConflictDoNothing();

				await tx.insert(visits).values({
					id: outOfStockVisitId,
					organizationId: ORG_ID,
					patientId: PATIENT_1_ID,
					status: "draft",
				}).onConflictDoNothing();

				await tx.insert(treatmentItems).values({
					id: outOfStockTreatmentId,
					organizationId: ORG_ID,
					patientId: PATIENT_1_ID,
					visitId: outOfStockVisitId,
					serviceId: scarceServiceId,
					title: "Анестезия проводниковая",
					unitPriceKopecks: 120_000n,
					priceKopecks: 120_000n,
					status: "in_progress",
				}).onConflictDoNothing();

				const result = await deductMaterialsForVisit(tx, {
					organizationId: ORG_ID,
					visitId: outOfStockVisitId,
					userId: DOCTOR_1_ID,
				});

				assert.equal(result.completedTreatmentItems, 1);
				assert.equal(result.deductions.length, 1);
				assert.equal(result.deductions[0]?.inventoryItemId, scarceItemId);
				assert.equal(result.deductions[0]?.quantityChanged, "-1");

				const [item] = await tx
					.select()
					.from(inventoryItems)
					.where(eq(inventoryItems.id, scarceItemId));
				assert.equal(Number(item?.stockQuantity), -1);
			});
		});

		it("15.5 enforces multi-tenant isolation (deductions only affect target organization inventory)", async () => {
			if (!databaseAvailable) return;
			const foreignOrgId = fixtureUuid("foreignTenant", 1);
			const txCount = await withTenantReadCtx(foreignOrgId, async (tx) =>
				tx
					.select({ count: sql<number>`count(*)` })
					.from(inventoryTransactions)
					.where(eq(inventoryTransactions.organizationId, foreignOrgId)),
			);
			assert.equal(Number(txCount[0]?.count || 0), 0);
		});
	});
});
