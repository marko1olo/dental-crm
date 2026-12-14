import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { safeJsonStringify, toSafeKopecksNumber } from "../../core/safeJson.js";
import { pool, requireDatabaseUrl } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	egiszAuditLogs,
	familyGroups,
	generatedDocuments,
	giftCertificates,
	imagingStudies,
	interBranchClearingEntries,
	labOrders,
	organizations,
	orthoTreatmentCourses,
	patientRelationships,
	patients,
	users,
	visits,
} from "../../db/schema.js";
import { addKopecks, toBigIntKopecks } from "../../lib/moneyBigint.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 1);
const CLINIC_A_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 2);
const CLINIC_B_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 3);
const DOCTOR_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 4);
const PATIENT_A_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 5);
const PATIENT_B_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 6);
const VISIT_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 7);
const FAMILY_GROUP_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 8);
const REL_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 9);
const CERT_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 10);
const CLEARING_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 11);
const ORTHO_COURSE_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 12);
const LAB_ORDER_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 13);
const GEN_DOC_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 14);
const IMAGING_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 15);
const EGISZ_AUDIT_ID = fixtureUuid("w15BigintPrecisionBatchCD6G", 16);

// Values strictly above Number.MAX_SAFE_INTEGER (9_007_199_254_740_991)
const HUGE_BASE = 9_600_000_000_000_000n;
const HUGE_PLUS_1 = 9_600_000_000_000_001n;
const HUGE_PLUS_3 = 9_600_000_000_000_003n;
const HUGE_PLUS_7 = 9_600_000_000_000_007n;

describe("Wave W15 (H-53) — BigInt Precision Batch C+D PG18 6G Suite", () => {
	before(async () => {
		requireDatabaseUrl();
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "W15 BigInt Batch C+D Clinic",
					loginId: `w15cd-${ORG_ID.slice(0, 8)}`,
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values([
					{
						id: CLINIC_A_ID,
						organizationId: ORG_ID,
						name: "Филиал Альфа 64",
					},
					{
						id: CLINIC_B_ID,
						organizationId: ORG_ID,
						name: "Филиал Бета 64",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Бигинт СД",
					role: "doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_A_ID,
						organizationId: ORG_ID,
						fullName: "Пациент Первый СД",
						birthDate: "1990-05-15",
						phone: "+79005559601",
					},
					{
						id: PATIENT_B_ID,
						organizationId: ORG_ID,
						fullName: "Пациент Второй СД",
						birthDate: "1992-08-20",
						phone: "+79005559602",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					status: "signed",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Batch C PG18 round-trip preserves exact >MAX_SAFE_INTEGER kopecks in Family, Certificates & Clearing", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(familyGroups).values({
				id: FAMILY_GROUP_ID,
				organizationId: ORG_ID,
				name: "Семья Бигинт",
				groupName: "Семья Бигинт",
				headPatientId: PATIENT_A_ID,
				balanceKopecks: HUGE_PLUS_3,
			});
			await tx.insert(patientRelationships).values({
				id: REL_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				relatedPatientId: PATIENT_B_ID,
				relationshipType: "spouse",
				canSpendFamilyWallet: true,
				spendLimitKopecks: HUGE_PLUS_1,
			});
			await tx.insert(giftCertificates).values({
				id: CERT_ID,
				organizationId: ORG_ID,
				serialNumber: "CERT-CD-64-1",
				nominalKopecks: HUGE_PLUS_7,
				initialBalanceKopecks: HUGE_PLUS_7,
				currentBalanceKopecks: HUGE_PLUS_3,
				expiresAt: new Date("2028-12-31T23:59:59.000Z"),
			});
			await tx.insert(interBranchClearingEntries).values({
				id: CLEARING_ID,
				organizationId: ORG_ID,
				fromClinicId: CLINIC_A_ID,
				toClinicId: CLINIC_B_ID,
				patientId: PATIENT_A_ID,
				kind: "advance_transfer",
				amountKopecks: HUGE_PLUS_1,
				sourceLegalInn: "7701234567",
				targetLegalInn: "7701234567",
			});
		});

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [fg] = await tx.select().from(familyGroups).where(eq(familyGroups.id, FAMILY_GROUP_ID));
			const [rel] = await tx.select().from(patientRelationships).where(eq(patientRelationships.id, REL_ID));
			const [cert] = await tx.select().from(giftCertificates).where(eq(giftCertificates.id, CERT_ID));
			const [clr] = await tx.select().from(interBranchClearingEntries).where(eq(interBranchClearingEntries.id, CLEARING_ID));

			assert.equal(typeof fg?.balanceKopecks, "bigint");
			assert.equal(fg?.balanceKopecks, HUGE_PLUS_3);
			assert.notEqual(fg?.balanceKopecks, HUGE_BASE);

			assert.equal(rel?.spendLimitKopecks, HUGE_PLUS_1);
			assert.equal(cert?.nominalKopecks, HUGE_PLUS_7);
			assert.equal(cert?.currentBalanceKopecks, HUGE_PLUS_3);
			assert.equal(clr?.amountKopecks, HUGE_PLUS_1);
			assert.equal(addKopecks(clr.amountKopecks, 2n), HUGE_PLUS_3);
		});
	});

	test("2. Batch D PG18 round-trip preserves exact >MAX_SAFE_INTEGER bigint in Ortho, ZTL, Docs, Imaging & EGISZ", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(orthoTreatmentCourses).values({
				id: ORTHO_COURSE_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				doctorUserId: DOCTOR_ID,
				courseType: "aligners",
				paymentModel: "milestone_based",
				totalCoursePriceKopecks: HUGE_PLUS_7,
				totalPaidKopecks: HUGE_PLUS_3,
				recognizedRevenueKopecks: HUGE_PLUS_1,
			});
			await tx.insert(labOrders).values({
				id: LAB_ORDER_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				doctorId: DOCTOR_ID,
				doctorName: "Врач Бигинт СД",
				laboratoryName: "ЗТЛ Точность",
				orderNumber: "ZTL-CD-64-1",
				secureToken: `sec-cd-${ORG_ID.slice(0, 8)}`,
				toothFdi: "16",
				material: "zirconia_multilayer_gradient",
				colorVita: "A2",
				priceKopecks: HUGE_PLUS_7,
				labCostKopecks: HUGE_PLUS_1,
			});
			await tx.insert(generatedDocuments).values({
				id: GEN_DOC_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				visitId: VISIT_ID,
				kind: "tax_deduction_certificate",
				status: "issued",
				title: "Справка НДФЛ 64-бит",
				totalAmountKopecks: HUGE_PLUS_7,
				frozenPdfSizeBytes: HUGE_PLUS_3,
			});
			await tx.insert(imagingStudies).values({
				id: IMAGING_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				visitId: VISIT_ID,
				kind: "cbct",
				title: "КЛКТ 64-бит объём",
				capturedAt: new Date("2026-12-14T12:00:00.000Z"),
				sourceKind: "manual_upload",
				sourceName: "CT-Scanner",
				fileSizeBytes: HUGE_PLUS_7,
			});
			await tx.insert(egiszAuditLogs).values({
				id: EGISZ_AUDIT_ID,
				organizationId: ORG_ID,
				sequenceNumber: HUGE_PLUS_1,
				previousHash: "0".repeat(64),
				currentHash: "a".repeat(64),
				eventType: "document.signed",
				entityType: "generated_document",
				entityId: GEN_DOC_ID,
				payloadSha256: "b".repeat(64),
			});
		});

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [ortho] = await tx.select().from(orthoTreatmentCourses).where(eq(orthoTreatmentCourses.id, ORTHO_COURSE_ID));
			const [lab] = await tx.select().from(labOrders).where(eq(labOrders.id, LAB_ORDER_ID));
			const [doc] = await tx.select().from(generatedDocuments).where(eq(generatedDocuments.id, GEN_DOC_ID));
			const [img] = await tx.select().from(imagingStudies).where(eq(imagingStudies.id, IMAGING_ID));
			const [audit] = await tx.select().from(egiszAuditLogs).where(eq(egiszAuditLogs.id, EGISZ_AUDIT_ID));

			assert.equal(typeof ortho?.totalCoursePriceKopecks, "bigint");
			assert.equal(ortho?.totalCoursePriceKopecks, HUGE_PLUS_7);
			assert.equal(ortho?.totalPaidKopecks, HUGE_PLUS_3);
			assert.equal(ortho?.recognizedRevenueKopecks, HUGE_PLUS_1);

			assert.equal(lab?.priceKopecks, HUGE_PLUS_7);
			assert.equal(lab?.labCostKopecks, HUGE_PLUS_1);

			assert.equal(doc?.totalAmountKopecks, HUGE_PLUS_7);
			assert.equal(doc?.frozenPdfSizeBytes, HUGE_PLUS_3);

			assert.equal(img?.fileSizeBytes, HUGE_PLUS_7);
			assert.equal(audit?.sequenceNumber, HUGE_PLUS_1);
			assert.equal(toBigIntKopecks(safeJsonStringify({ v: HUGE_PLUS_7 }).match(/"(\d+)"/)?.[1] ?? "0"), HUGE_PLUS_7);
			assert.throws(() => toSafeKopecksNumber(HUGE_BASE), RangeError);
		});
	});

	test("3. PG18 catalog confirms sampled Batch C+D columns are native int8 (bigint)", async () => {
		const res = await pool.query<{ table_name: string; column_name: string; data_type: string }>(
			`SELECT table_name, column_name, data_type
			 FROM information_schema.columns
			 WHERE table_schema = 'public'
			   AND (table_name, column_name) IN (
			     ('family_groups', 'balance_kopecks'),
			     ('patient_relationships', 'spend_limit_kopecks'),
			     ('gift_certificates', 'nominal_kopecks'),
			     ('inter_branch_clearing_entries', 'amount_kopecks'),
			     ('ortho_treatment_courses', 'total_course_price_kopecks'),
			     ('lab_orders', 'price_kopecks'),
			     ('generated_documents', 'frozen_pdf_size_bytes'),
			     ('imaging_studies', 'file_size_bytes'),
			     ('egisz_audit_logs', 'sequence_number')
			   )`,
		);
		assert.equal(res.rows.length, 9);
		for (const row of res.rows) {
			assert.equal(row.data_type, "bigint", `${row.table_name}.${row.column_name} must be PG bigint`);
		}
	});
});
