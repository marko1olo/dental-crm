import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
	imagingStudies,
	invoiceItems,
	labItems,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	staffSessions,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
	warrantyCertificates,
	xrayScans,
} from "../../../db/schema.js";
import { invalidateStaffSessionCache } from "../../../security/identity.js";
import { signTokenWithKeyRing } from "../../../security/keyRing.js";
import {
	hashSessionToken,
	issueStaffSession,
} from "../../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../../../tests/support/rlsTesterRole.js";
import { createTenantTestApp } from "../../../tests/support/tenantTestApp.js";
import { registerOdontogramRoutes } from "../index.js";
import { fetchToothConnectionsAndTimeline } from "../toothHistoryTimeline.js";

const FIXTURE = "toothConnectionsAndTimeline6G";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE, 777);
const PATIENT_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const PLAIN_CURATOR_ID = fixtureUuid(FIXTURE, 91);
const CLINICAL_CURATOR_ID = fixtureUuid(FIXTURE, 92);
const SIGNING_CURATOR_ID = fixtureUuid(FIXTURE, 93);
const NON_MED_OWNER_ID = fixtureUuid(FIXTURE, 94);
const SOLO_OWNER_ID = fixtureUuid(FIXTURE, 95);
const ASSISTANT_ID = fixtureUuid(FIXTURE, 96);
const RECEPTIONIST_ID = fixtureUuid(FIXTURE, 97);
const ACCOUNTANT_ID = fixtureUuid(FIXTURE, 98);
const MARKETER_ID = fixtureUuid(FIXTURE, 99);
const SERVICE_ID = fixtureUuid(FIXTURE, 4);
const PLAN_ID = fixtureUuid(FIXTURE, 5);
const PLAN_ITEM_ID = fixtureUuid(FIXTURE, 6);
const VISIT_16_ID = fixtureUuid(FIXTURE, 7);
const VISIT_17_ID = fixtureUuid(FIXTURE, 8);
const DIARY_16_ID = fixtureUuid(FIXTURE, 9);
const DIARY_17_ID = fixtureUuid(FIXTURE, 10);
const INVOICE_PARTIAL_ID = fixtureUuid(FIXTURE, 11);
const INVOICE_REFUND_ID = fixtureUuid(FIXTURE, 12);
const LAB_ORDER_ID = fixtureUuid(FIXTURE, 13);
const STUDY_16_ID = fixtureUuid(FIXTURE, 14);
const STUDY_17_ID = fixtureUuid(FIXTURE, 15);
const XRAY_16_ID = fixtureUuid(FIXTURE, 16);
const WARRANTY_CERT_ID = fixtureUuid(FIXTURE, 17);
const TREATMENT_ITEM_16_COMPLETED = fixtureUuid(FIXTURE, 18);
const TREATMENT_ITEM_16_PROPOSED = fixtureUuid(FIXTURE, 19);
const TREATMENT_ITEM_17_COMPLETED = fixtureUuid(FIXTURE, 20);

describe("Odontogram 3.0 H-49: Tooth Connections, Timeline & SQL Filtering (6G)", () => {
	let clinicToken = "";
	let doctorToken = "";
	let marketerToken = "";
	let plainCuratorToken = "";
	let clinicalCuratorToken = "";
	let signingCuratorToken = "";
	let nonMedicalOwnerToken = "";
	let soloOwnerToken = "";
	let assistantToken = "";
	let receptionistToken = "";
	let accountantToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Сквозных Связей H-49",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Соколова Анна Викторовна",
						email: "sokolova.h49@test.local",
						role: "doctor",
						isActive: true,
					},
					{
						id: MARKETER_ID,
						organizationId: ORG_ID,
						fullName: "Маркетолог Петров",
						email: "marketer.h49@test.local",
						role: "marketer",
						isActive: true,
					},
					{
						id: PLAIN_CURATOR_ID,
						organizationId: ORG_ID,
						fullName: "Куратор без медквалификации",
						email: "curator.plain.h49@test.local",
						role: "curator",
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: CLINICAL_CURATOR_ID,
						organizationId: ORG_ID,
						fullName: "Куратор-врач",
						email: "curator.clinical.h49@test.local",
						role: "curator",
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: SIGNING_CURATOR_ID,
						organizationId: ORG_ID,
						fullName: "Куратор с правом подписи ЭМК",
						email: "curator.signer.h49@test.local",
						role: "curator",
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: NON_MED_OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец-инвестор",
						email: "owner.investor.h49@test.local",
						role: "owner",
						isMedicalWorker: false,
						isActive: true,
					},
					{
						id: SOLO_OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Соло-врач владелец",
						email: "owner.solo.h49@test.local",
						role: "owner",
						isMedicalWorker: true,
						isActive: true,
					},
					{
						id: ASSISTANT_ID,
						organizationId: ORG_ID,
						fullName: "Ассистент стоматолога",
						email: "assistant.h49@test.local",
						role: "assistant",
						isActive: true,
					},
					{
						id: RECEPTIONIST_ID,
						organizationId: ORG_ID,
						fullName: "Администратор ресепшена",
						email: "receptionist.h49@test.local",
						role: "receptionist",
						isActive: true,
					},
					{
						id: ACCOUNTANT_ID,
						organizationId: ORG_ID,
						fullName: "Бухгалтер клиники",
						email: "accountant.h49@test.local",
						role: "accountant",
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Орлов Михаил Сергеевич",
					phone: "+79001112233",
				})
				.onConflictDoNothing();

			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_ID,
				code: "SRV-CER-16",
				title: "Коронка из диоксида циркония (полная анатомия)",
				priceKopecks: 3_200_000n,
			});

			await tx.insert(toothStates).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				toothNumber: 16,
				state: "Crown",
				surfaces: ["O", "M", "D"],
				clinicalData: { isExternalWork: false },
			});

			await tx.insert(toothStates).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				toothNumber: 36,
				state: "Crown",
				surfaces: ["O"],
				clinicalData: { isExternalWork: true },
			});

			const tBase = new Date("2026-08-01T09:00:00Z");
			const t2 = new Date("2026-08-05T10:00:00Z");
			const t3 = new Date("2026-08-10T11:00:00Z");
			const t4 = new Date("2026-08-12T12:00:00Z");

			await tx.insert(visits).values([
				{
					id: VISIT_16_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "signed",
					createdAt: tBase,
					updatedAt: tBase,
				},
				{
					id: VISIT_17_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "signed",
					createdAt: tBase,
					updatedAt: tBase,
				},
			]);

			await tx.insert(visitDiaries).values([
				{
					id: DIARY_16_ID,
					organizationId: ORG_ID,
					visitId: VISIT_16_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					diagnosisTooth: "16",
					diagnosisIcd10: "K02.1",
					treatmentDescription: "Препарирование под циркониевую коронку зуба 16",
					createdAt: tBase,
					updatedAt: tBase,
				},
				{
					id: DIARY_17_ID,
					organizationId: ORG_ID,
					visitId: VISIT_17_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					diagnosisTooth: "17",
					diagnosisIcd10: "K02.0",
					treatmentDescription: "Профилактический осмотр зуба 17",
					createdAt: tBase,
					updatedAt: tBase,
				},
			]);

			await tx.insert(treatmentPlans).values({
				id: PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				name: "Ортопедическое восстановление 16",
				title: "Восстановление жевательной эффективности",
				status: "Active",
				totalPriceKopecks: 3_200_000n,
				totalPrice: "32000.00",
				createdAt: tBase,
			});

			await tx.insert(treatmentPlanItemsNew).values({
				id: PLAN_ITEM_ID,
				organizationId: ORG_ID,
				planId: PLAN_ID,
				toothNumber: 16,
				priceId: SERVICE_ID,
				quantity: 1,
				price: "32000.00",
				discount: "0.00",
				phase: 2,
				isBundle: false,
				createdAt: tBase,
			});

			await tx.insert(treatmentItems).values([
				{
					id: TREATMENT_ITEM_16_COMPLETED,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_16_ID,
					treatmentPlanId: PLAN_ID,
					serviceId: SERVICE_ID,
					toothCode: "16",
					title: "Фиксация постоянной коронки",
					quantity: "1",
					priceKopecks: 3_200_000n,
					unitPriceKopecks: 3_200_000n,
					status: "completed",
				},
				{
					id: TREATMENT_ITEM_16_PROPOSED,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_16_ID,
					treatmentPlanId: PLAN_ID,
					serviceId: SERVICE_ID,
					toothCode: "16",
					title: "Полировка окклюзионной поверхности",
					quantity: "1",
					priceKopecks: 150_000n,
					unitPriceKopecks: 150_000n,
					status: "proposed",
				},
				{
					id: TREATMENT_ITEM_17_COMPLETED,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_17_ID,
					treatmentPlanId: PLAN_ID,
					serviceId: SERVICE_ID,
					toothCode: "17",
					title: "Полировка зуба 17 (не должен попасть в выборку 16)",
					quantity: "1",
					priceKopecks: 100_000n,
					unitPriceKopecks: 100_000n,
					status: "completed",
				},
			]);

			await tx.insert(patientInvoices).values([
				{
					id: INVOICE_PARTIAL_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					treatmentPlanId: PLAN_ID,
					visitId: VISIT_16_ID,
					totalPriceKopecks: 3_200_000n,
					status: "issued",
					issuedAt: t2,
					createdAt: t2,
				},
				{
					id: INVOICE_REFUND_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					treatmentPlanId: PLAN_ID,
					visitId: VISIT_16_ID,
					totalPriceKopecks: 500_000n,
					status: "refunded",
					issuedAt: t3,
					createdAt: t3,
				},
			]);

			await tx.insert(invoiceItems).values([
				{
					organizationId: ORG_ID,
					invoiceId: INVOICE_PARTIAL_ID,
					name: "Коронка циркониевая на зуб 16",
					quantity: "1",
					unitPriceKopecks: 3_200_000n,
					totalPriceKopecks: 3_200_000n,
					toothCode: "16",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INVOICE_REFUND_ID,
					name: "Временная пластмассовая коронка 16 (возврат)",
					quantity: "1",
					unitPriceKopecks: 500_000n,
					totalPriceKopecks: 500_000n,
					toothCode: "16",
				},
			]);

			await tx.insert(payments).values([
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_16_ID,
					invoiceId: INVOICE_PARTIAL_ID,
					amountKopecks: 1_500_000n,
					method: "card",
					status: "paid",
					paidAt: t2,
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_16_ID,
					invoiceId: INVOICE_REFUND_ID,
					amountKopecks: 500_000n,
					method: "cash",
					status: "refunded",
					paidAt: t3,
				},
			]);

			await tx.insert(labOrders).values({
				id: LAB_ORDER_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				treatmentPlanId: PLAN_ID,
				doctorId: DOCTOR_ID,
				doctorName: "Соколова А.В.",
				laboratoryName: "Лаборатория ДентАрт",
				orderNumber: "ZTL-2026-160",
				secureToken: `sec-h49-${ORG_ID.slice(0, 8)}`,
				toothFdi: "16",
				material: "zirconia_multilayer_gradient",
				colorVita: "A2",
				status: "in_progress",
				dueDate: t4,
				priceKopecks: 950_000n,
				createdAt: t2,
			});

			await tx.insert(labItems).values({
				organizationId: ORG_ID,
				labOrderId: LAB_ORDER_ID,
				toothFdi: 16,
				restorationType: "crown_monolithic",
				material: "zirconia_multilayer_gradient",
				shadeFinal: "A2",
			});

			await tx.insert(imagingStudies).values([
				{
					id: STUDY_16_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_16_ID,
					doctorId: DOCTOR_ID,
					kind: "periapical",
					title: "Контрольный снимок зуба 16",
					toothCode: "16",
					capturedAt: t3,
					sourceKind: "manual_upload",
					sourceName: "Vatech RVG",
					modality: "IO",
				},
				{
					id: STUDY_17_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_17_ID,
					doctorId: DOCTOR_ID,
					kind: "periapical",
					title: "Контрольный снимок зуба 17 (чужой зуб)",
					toothCode: "17",
					capturedAt: t3,
					sourceKind: "manual_upload",
					sourceName: "Vatech RVG",
					modality: "IO",
				},
			]);

			await tx.insert(xrayScans).values({
				id: XRAY_16_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_16_ID,
				kind: "periapical",
				toothCode: "16",
				originalFilename: "tooth16-post.png",
				status: "done",
				capturedAt: t4,
			});

			await tx.insert(warrantyCertificates).values([
				{
					id: WARRANTY_CERT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_16_ID,
					certificateNumber: "GAR-2026-016",
					status: "active",
					itemsJson: [{ toothNumber: 16, serviceTitle: "Коронка циркониевая" }],
					warrantyMonths: 24,
					serviceLifeMonths: 120,
					issuedAt: t3,
					expiresAt: new Date("2028-08-10T11:00:00Z"),
					integritySha256: "sha256-h49-test-16",
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_16_ID,
					certificateNumber: "GAR-2026-036-EXT",
					status: "active",
					itemsJson: [{ toothNumber: 36, serviceTitle: "Коронка внешняя" }],
					warrantyMonths: 24,
					serviceLifeMonths: 120,
					issuedAt: t3,
					expiresAt: new Date("2028-08-10T11:00:00Z"),
					integritySha256: "sha256-h49-test-36",
				},
			]);
		});

		clinicToken = signTokenWithKeyRing({ organizationId: ORG_ID, type: "clinic" }, 3600).token;
		doctorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, role: "doctor", fullName: "Доктор Соколова Анна" },
			})
		).staffToken;
		marketerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: MARKETER_ID, role: "marketer", fullName: "Маркетолог Петров" },
			})
		).staffToken;
		plainCuratorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: PLAIN_CURATOR_ID, role: "curator", fullName: "Куратор без медквалификации" },
			})
		).staffToken;
		signingCuratorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: SIGNING_CURATOR_ID,
					role: "curator",
					canSignMedicalRecords: true,
					fullName: "Куратор с правом подписи ЭМК",
				},
			})
		).staffToken;
		nonMedicalOwnerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: NON_MED_OWNER_ID,
					role: "owner",
					isMedicalWorker: false,
					fullName: "Владелец-инвестор",
				},
			})
		).staffToken;
		soloOwnerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: SOLO_OWNER_ID,
					role: "owner",
					isMedicalWorker: true,
					fullName: "Соло-врач владелец",
				},
			})
		).staffToken;
		assistantToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: ASSISTANT_ID, role: "assistant", fullName: "Ассистент стоматолога" },
			})
		).staffToken;
		receptionistToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: RECEPTIONIST_ID, role: "receptionist", fullName: "Администратор ресепшена" },
			})
		).staffToken;
		accountantToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: ACCOUNTANT_ID, role: "accountant", fullName: "Бухгалтер клиники" },
			})
		).staffToken;

		// issueStaffSession does not emit the legacy clinicalRole claim; seed a live PG18
		// staff_sessions row so verifyActiveStaffSession passes while testing clinicalRole=doctor.
		const clinicalCuratorSessionId = crypto.randomUUID();
		const signedClinicalCurator = signTokenWithKeyRing(
			{
				organizationId: ORG_ID,
				userId: CLINICAL_CURATOR_ID,
				role: "curator",
				clinicalRole: "doctor",
				fullName: "Куратор-врач",
				sessionId: clinicalCuratorSessionId,
			},
			3600,
		);
		const now = new Date();
		const expiresAt = new Date(now.getTime() + 3600 * 1000);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(staffSessions)
				.values({
					organizationId: ORG_ID,
					userId: CLINICAL_CURATOR_ID,
					sessionKey: clinicalCuratorSessionId,
					tokenHash: hashSessionToken(signedClinicalCurator.token),
					keyId: signedClinicalCurator.keyId,
					expiresAt,
					lastSeenAt: now,
				});
		});
		invalidateStaffSessionCache(CLINICAL_CURATOR_ID, ORG_ID);
		clinicalCuratorToken = signedClinicalCurator.token;
	});

	after(async () => {
		invalidateStaffSessionCache(null, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("Bug #1/#2/#3 fixes & full connections payload for tooth 16 (without raw UUID or English status leaks)", async () => {
		const res = await fetchToothConnectionsAndTimeline(
			ORG_ID,
			PATIENT_ID,
			16,
			undefined,
			undefined,
			{ limit: 50, offset: 0 },
		);

		assert.equal(res.patientId, PATIENT_ID);
		assert.equal(res.toothNumber, 16);
		assert.equal(res.toothState.stateRu, "коронка");
		assert.equal(res.toothState.isExternalWork, false);

		// Bug #1: raw service UUID must NEVER leak into timeline descriptions; catalog title must appear
		const serialized = JSON.stringify(res);
		assert.ok(
			!serialized.includes(`- ${SERVICE_ID}`),
			"Raw priceId UUID leaked into timeline description",
		);
		const planEvent = res.events.find((e) => e.type === "plan");
		assert.ok(planEvent, "Plan event must exist");
		assert.ok(
			planEvent.description.includes("Коронка из диоксида циркония"),
			`Expected resolved service catalog title, got: ${planEvent.description}`,
		);

		// Bug #2: procedure status must be Russian, never [Статус: completed] or [Статус: proposed]
		const procEvents = res.events.filter((e) => e.type === "treatment_procedure");
		assert.equal(procEvents.length, 2, "Only 2 procedures for tooth 16 expected (17 filtered out)");
		assert.ok(
			procEvents.every((e) => !/\[Статус:\s*(completed|proposed|in_progress)/i.test(e.description)),
			"English raw status leaked into treatment_procedure description",
		);
		assert.ok(procEvents.some((e) => e.description.includes("(Выполнена)")));
		assert.ok(procEvents.some((e) => e.description.includes("(Запланирована)")));

		// Bug #3: SQL filtering excludes tooth 17 diaries, procedures, and studies
		assert.equal(res.connections.diaries.length, 1);
		assert.equal(res.connections.diaries[0]?.diaryId, DIARY_16_ID);
		assert.equal(res.connections.scans.length, 2);
		assert.ok(res.connections.scans.every((s) => s.studyId !== STUDY_17_ID));

		// Invoices + payments (*Kopecks & partial / refunded)
		assert.equal(res.connections.invoices.length, 2);
		const partialInv = res.connections.invoices.find(
			(i) => i.invoiceId === INVOICE_PARTIAL_ID,
		);
		assert.ok(partialInv);
		assert.equal(partialInv.paymentStatus, "partial");
		assert.equal(partialInv.paymentStatusRu, "Частично");
		assert.equal(partialInv.totalKopecks, 3_200_000);
		assert.equal(partialInv.paidKopecks, 1_500_000);
		assert.equal(partialInv.debtKopecks, 1_700_000);
		assert.equal(partialInv.totalKopecksStr, "3200000");

		const refundInv = res.connections.invoices.find(
			(i) => i.invoiceId === INVOICE_REFUND_ID,
		);
		assert.ok(refundInv);
		assert.equal(refundInv.paymentStatus, "refunded");
		assert.equal(refundInv.paymentStatusRu, "Возврат");

		// Lab order
		assert.equal(res.connections.labOrders.length, 1);
		assert.equal(res.connections.labOrders[0]?.orderNumber, "ZTL-2026-160");
		assert.equal(res.connections.labOrders[0]?.statusRu, "В работе у техника");

		// Warranty
		assert.equal(res.connections.warranty.hasActiveWarranty, true);
		assert.equal(res.connections.warranty.status, "active");
		assert.equal(res.connections.warranty.certificateNumber, "GAR-2026-016");

		// Deep-links
		assert.equal(res.links.latestPlanId, PLAN_ID);
		assert.equal(res.links.latestLabOrderId, LAB_ORDER_ID);
		assert.equal(res.links.latestCertificateId, WARRANTY_CERT_ID);
		assert.ok(res.links.latestInvoiceId !== null);
		assert.ok(res.links.latestVisitId !== null);
		assert.ok(res.links.latestStudyId !== null);
	});

	test("isExternalWork tooth (36) excludes clinic warranty even if a certificate exists", async () => {
		const res = await fetchToothConnectionsAndTimeline(ORG_ID, PATIENT_ID, 36);
		assert.equal(res.toothState.isExternalWork, true);
		assert.equal(res.connections.warranty.isExternalWork, true);
		assert.equal(res.connections.warranty.hasActiveWarranty, false);
		assert.equal(res.connections.warranty.status, "external_no_warranty");
		assert.equal(res.connections.warranty.certificates.length, 0);
	});

	test("Pagination limit/offset works accurately without losing total count", async () => {
		const page1 = await fetchToothConnectionsAndTimeline(
			ORG_ID,
			PATIENT_ID,
			16,
			undefined,
			undefined,
			{ limit: 2, offset: 0 },
		);
		const page2 = await fetchToothConnectionsAndTimeline(
			ORG_ID,
			PATIENT_ID,
			16,
			undefined,
			undefined,
			{ limit: 2, offset: 2 },
		);

		assert.ok(page1.pagination.total >= 5);
		assert.equal(page1.events.length, 2);
		assert.equal(page1.pagination.hasMore, true);
		assert.equal(page2.events.length, 2);
		assert.notEqual(
			`${page1.events[0]?.type}:${page1.events[0]?.description}`,
			`${page2.events[0]?.type}:${page2.events[0]?.description}`,
		);
	});

	test("HTTP GET /api/odontogram/tooth-connections/:patientId/:toothId enforces 152-FZ RBAC, FDI validation & returns 200", async () => {
		const app = createTenantTestApp();
		await registerOdontogramRoutes(app);
		await app.ready();

		try {
			// Marketer denied
			const forbiddenRes = await app.inject({
				method: "GET",
				url: `/api/odontogram/tooth-connections/${PATIENT_ID}/16`,
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": marketerToken,
				},
			});
			assert.equal(forbiddenRes.statusCode, 403);

			// Invalid FDI tooth 99 rejected by Zod
			const badToothRes = await app.inject({
				method: "GET",
				url: `/api/odontogram/tooth-connections/${PATIENT_ID}/99`,
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": doctorToken,
				},
			});
			assert.equal(badToothRes.statusCode, 400);

			// Missing patient -> 404
			const missingPatientRes = await app.inject({
				method: "GET",
				url: `/api/odontogram/tooth-connections/${fixtureUuid(FIXTURE, 404)}/16`,
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": doctorToken,
				},
			});
			assert.equal(missingPatientRes.statusCode, 404);

			// Valid doctor request
			const okRes = await app.inject({
				method: "GET",
				url: `/api/odontogram/tooth-connections/${PATIENT_ID}/16?limit=3&offset=0`,
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": doctorToken,
				},
			});
			assert.equal(okRes.statusCode, 200);
			const body = JSON.parse(okRes.payload);
			assert.equal(body.success, true);
			assert.equal(body.toothNumber, 16);
			assert.equal(body.events.length, 3);
			assert.equal(body.pagination.hasMore, true);
			assert.equal(body.summary.invoicesCount, 2);
			assert.equal(body.summary.labOrdersCount, 1);
			assert.equal(body.summary.hasActiveWarranty, true);
			assert.equal(body.summary.totalInvoicedKopecks, 3_200_000);
			assert.equal(body.summary.totalPaidKopecks, 1_500_000);
			assert.equal(body.summary.totalDebtKopecks, 1_700_000);
		} finally {
			await app.close();
		}
	});

	test("HTTP historyRoutes enforce clinicalRole, canSignMedicalRecords & isMedicalWorker on all 3 history endpoints", async () => {
		const endpoints = [
			`/api/patients/${PATIENT_ID}/tooth-states/16/history`,
			`/api/patients/${PATIENT_ID}/tooth-states/history`,
			`/api/odontogram/tooth-history/${PATIENT_ID}/16`,
		];

		const app = createTenantTestApp();
		await registerOdontogramRoutes(app);
		await app.ready();

		try {
			for (const url of endpoints) {
				const deniedCases = [
					["marketer", marketerToken],
					["plain curator", plainCuratorToken],
					["non-medical owner", nonMedicalOwnerToken],
					["receptionist", receptionistToken],
					["accountant", accountantToken],
				] as const;
				for (const [label, token] of deniedCases) {
					const res = await app.inject({
						method: "GET",
						url,
						headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": token },
					});
					assert.equal(res.statusCode, 403, `${label} must get 403 on ${url}`);
				}

				const allowedCases = [
					["clinicalRole=doctor curator", clinicalCuratorToken],
					["canSignMedicalRecords curator", signingCuratorToken],
					["solo owner", soloOwnerToken],
					["assistant", assistantToken],
					["doctor", doctorToken],
				] as const;
				for (const [label, token] of allowedCases) {
					const res = await app.inject({
						method: "GET",
						url,
						headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": token },
					});
					assert.equal(res.statusCode, 200, `${label} must get 200 on ${url}`);
				}
			}
		} finally {
			await app.close();
		}
	});

	test("FORCE RLS isolates tooth connections under NOSUPERUSER NOBYPASSRLS role", async () => {
		const crossTenant = await withTxLocalRlsTesterRole(
			{ tenantId: FOREIGN_ORG_ID },
			(tx) => fetchToothConnectionsAndTimeline(ORG_ID, PATIENT_ID, 16, undefined, tx),
		);
		assert.equal(crossTenant.connections.diaries.length, 0);
		assert.equal(crossTenant.connections.invoices.length, 0);
		assert.equal(crossTenant.connections.scans.length, 0);
		assert.equal(crossTenant.connections.labOrders.length, 0);
		assert.equal(crossTenant.connections.warranty.hasActiveWarranty, false);

		const ownTenant = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID },
			(tx) => fetchToothConnectionsAndTimeline(ORG_ID, PATIENT_ID, 16, undefined, tx),
		);
		assert.equal(ownTenant.connections.diaries.length, 1);
		assert.equal(ownTenant.connections.invoices.length, 2);
		assert.equal(ownTenant.connections.scans.length, 2);
		assert.equal(ownTenant.connections.labOrders.length, 1);
		assert.equal(ownTenant.connections.warranty.hasActiveWarranty, true);
	});
});
