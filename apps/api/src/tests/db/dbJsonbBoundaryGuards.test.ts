import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import {
	createPaymentInDb,
	IdempotencyKeyRequiredError,
} from "../../db/billing/cashboxPaymentAdapter.js";
import {
	ClinicalTaskOwnershipError,
	getClinicalTasksFromDb,
	insertClinicalTaskInDb,
	setClinicalTaskStatusInDb,
} from "../../db/clinicalTasksQuery.js";
import { getImagingAnnotationsForStudy } from "../../db/imagingMeasurementsQuery.js";
import { queryPatientDuplicateCandidates } from "../../db/patientsQueryModules/patientMergeAndArchiveQuery.js";
import {
	getPatientByIdFromDb,
	rowToPatient,
	updatePatientAdministrativeProfileInDb,
	updatePatientInDb,
} from "../../db/patientsQueryModules/patientSearchCore.js";
import { getServiceCatalogForOrganization } from "../../db/pricelistModules/pricelistReadQueries.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { updateStaffCredentialsInDb } from "../../db/settings/staffQueries.js";
import { projectVisitRow } from "../../db/visitsProjection.js";
import { getVisitDraftAutosaveFromDb } from "../../db/visitsQueryModules/protocol/visitSoapQueries.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("dbJsonbBoundary", 1);
const FOREIGN_ORG_ID = fixtureUuid("dbJsonbBoundary", 2);
const CLINIC_ID = fixtureUuid("dbJsonbBoundary", 3);
const PATIENT_ID = fixtureUuid("dbJsonbBoundary", 4);
const FOREIGN_PATIENT_ID = fixtureUuid("dbJsonbBoundary", 5);
const STAFF_ID = fixtureUuid("dbJsonbBoundary", 6);
const STUDY_ID = fixtureUuid("dbJsonbBoundary", 7);
const VISIT_ID = fixtureUuid("dbJsonbBoundary", 8);
const SERVICE_ID_MIXED_TIER = fixtureUuid("dbJsonbBoundary", 9);
const SERVICE_ID_ARRAY_TIER = fixtureUuid("dbJsonbBoundary", 10);
const ANNOTATION_CORRUPT_ID = fixtureUuid("dbJsonbBoundary", 11);
const ANNOTATION_VALID_ID = fixtureUuid("dbJsonbBoundary", 12);

const createdClinicalTaskIds: string[] = [];

describe("PG18 DB JSONB & Type-Guard Boundary Suite (6G)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Клиника Чужая JSONB" })
				.onConflictDoNothing();
			await tx
				.insert(schema.patients)
				.values({
					id: FOREIGN_PATIENT_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Пациент Тестович",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: ORG_ID, name: "Клиника Граничных Типов" })
				.onConflictDoNothing();

			await tx
				.insert(schema.clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Основное отделение",
				})
				.onConflictDoNothing();

			await tx
				.insert(schema.users)
				.values({
					id: STAFF_ID,
					organizationId: ORG_ID,
					fullName: "Врач Граничный Тест",
					role: "doctor",
					email: "boundary-doc@dente.local",
				})
				.onConflictDoNothing();

			await tx
				.insert(schema.patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациентов Границ Типович",
					phone: "+79001112233",
					birthDate: "1990-05-15",
				})
				.onConflictDoNothing();

			await tx
				.insert(schema.imagingStudies)
				.values({
					id: STUDY_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "periapical",
					title: "Снимок для проверки JSONB границ",
					toothCode: "36",
					status: "available",
					capturedAt: new Date(),
					sourceKind: "manual_upload",
					sourceName: "RVG",
				})
				.onConflictDoNothing();

			await tx
				.insert(schema.visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
					complaint: "Боль от холодного",
				})
				.onConflictDoNothing();

			await ensureOrganizationCashBoxes(tx, ORG_ID);
		});
	});

	after(async () => {
		if (createdClinicalTaskIds.length > 0) {
			await withFixtureTenant(ORG_ID, async (tx) => {
				for (const taskId of createdClinicalTaskIds) {
					await tx.execute(
						sql`DELETE FROM clinical_tasks WHERE id = ${taskId}::uuid AND organization_id = ${ORG_ID}::uuid`,
					);
				}
			});
		}
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
	});

	it("1. imagingMeasurementsQuery safely normalizes corrupted non-object coordinates/measurements JSONB from PG18", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.execute(sql`
				INSERT INTO imaging_annotations (
					id, organization_id, study_id, patient_id, tooth_code, annotation_type, coordinates, measurements, notes
				) VALUES
				(
					${ANNOTATION_CORRUPT_ID}::uuid,
					${ORG_ID}::uuid,
					${STUDY_ID}::uuid,
					${PATIENT_ID}::uuid,
					'36',
					'distance',
					'["corrupted-array"]'::jsonb,
					'"corrupted-string"'::jsonb,
					'corrupt-row'
				),
				(
					${ANNOTATION_VALID_ID}::uuid,
					${ORG_ID}::uuid,
					${STUDY_ID}::uuid,
					${PATIENT_ID}::uuid,
					'36',
					'distance',
					'{"startX": 10, "startY": 20, "endX": 30, "endY": 40}'::jsonb,
					'{"lengthMm": 11.4}'::jsonb,
					'valid-row'
				)
			`);
		});

		const rows = await getImagingAnnotationsForStudy(ORG_ID, STUDY_ID);
		assert.equal(rows.length, 2);

		const corrupt = rows.find((r) => r.id === ANNOTATION_CORRUPT_ID);
		assert.ok(corrupt, "Corrupted annotation row must be returned safely");
		assert.deepEqual(corrupt.coordinates, {});
		assert.equal(corrupt.measurements, null);

		const valid = rows.find((r) => r.id === ANNOTATION_VALID_ID);
		assert.ok(valid, "Valid annotation row must keep coordinates and measurements");
		assert.equal(valid.coordinates.startX, 10);
		assert.equal(valid.measurements?.lengthMm, 11.4);
	});

	it("2. pricelistReadQueries drops invalid tierPrices entries without rejecting valid PG18 service rows", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.execute(sql`
				INSERT INTO service_catalog_items (
					id, organization_id, code, title, category, specialty,
					price_kopecks, base_price_kopecks, duration_minutes, tax_deductible, tier_prices, is_active
				) VALUES
				(
					${SERVICE_ID_MIXED_TIER}::uuid,
					${ORG_ID}::uuid,
					'B01.065.901',
					'Услуга со смешанным tier_prices',
					'therapy',
					'therapist',
					250000,
					250000,
					30,
					true,
					'{"vip": 3200, "broken": "invalid", "nanVal": null}'::jsonb,
					true
				),
				(
					${SERVICE_ID_ARRAY_TIER}::uuid,
					${ORG_ID}::uuid,
					'B01.065.902',
					'Услуга с массивом в tier_prices',
					'therapy',
					'therapist',
					180000,
					180000,
					20,
					true,
					'["not-an-object"]'::jsonb,
					true
				)
			`);
		});

		const catalog = await getServiceCatalogForOrganization(ORG_ID);
		const mixedItem = catalog.find((item) => item.id === SERVICE_ID_MIXED_TIER);
		assert.ok(mixedItem, "Service with partially corrupted tierPrices must remain readable");
		assert.deepEqual(mixedItem.tierPrices, { vip: 3200 });

		const arrayItem = catalog.find((item) => item.id === SERVICE_ID_ARRAY_TIER);
		assert.ok(arrayItem, "Service with array tierPrices must fall back to empty {}");
		assert.deepEqual(arrayItem.tierPrices, {});
	});

	it("3. staffQueries.updateStaffCredentialsInDb recovers from corrupted ui_preferences JSONB in PG18", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.execute(sql`
				UPDATE users
				SET ui_preferences = '"corrupted-string-value"'::jsonb
				WHERE id = ${STAFF_ID}::uuid AND organization_id = ${ORG_ID}::uuid
			`);
		});

		await updateStaffCredentialsInDb(ORG_ID, STAFF_ID, { passwordEntropyBits: 72 });

		const afterCorrupt = await withTenantReadCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select({ uiPreferences: schema.users.uiPreferences })
				.from(schema.users)
				.where(eq(schema.users.id, STAFF_ID));
			return row;
		});
		assert.ok(afterCorrupt && isPlainRecord(afterCorrupt.uiPreferences));
		assert.ok(isPlainRecord(afterCorrupt.uiPreferences.hrProfile));
		assert.equal(afterCorrupt.uiPreferences.hrProfile.passwordEntropyBits, 72);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.execute(sql`
				UPDATE users
				SET ui_preferences = '{"uiLanguage": "ru", "hrProfile": "corrupted-hr"}'::jsonb
				WHERE id = ${STAFF_ID}::uuid AND organization_id = ${ORG_ID}::uuid
			`);
		});

		await updateStaffCredentialsInDb(ORG_ID, STAFF_ID, { passwordEntropyBits: 96 });

		const afterNestedCorrupt = await withTenantReadCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select({ uiPreferences: schema.users.uiPreferences })
				.from(schema.users)
				.where(eq(schema.users.id, STAFF_ID));
			return row;
		});
		assert.ok(afterNestedCorrupt && isPlainRecord(afterNestedCorrupt.uiPreferences));
		assert.equal(afterNestedCorrupt.uiPreferences.uiLanguage, "ru");
		assert.ok(isPlainRecord(afterNestedCorrupt.uiPreferences.hrProfile));
		assert.equal(afterNestedCorrupt.uiPreferences.hrProfile.passwordEntropyBits, 96);
	});

	it("4. patientsQueryModules handles corrupted nested clinicalSafetyProfile and array JSONB safely in PG18", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.execute(sql`
				UPDATE patients
				SET administrative_profile = '{"snils": "111-222-333 44", "clinicalSafetyProfile": ["corrupted-array"]}'::jsonb
				WHERE id = ${PATIENT_ID}::uuid AND organization_id = ${ORG_ID}::uuid
			`);
		});

		const candidates = await withTenantReadCtx(ORG_ID, (tx) =>
			queryPatientDuplicateCandidates(
				ORG_ID,
				{
					fullName: "Пациентов Границ Типович",
					administrativeProfile: {
						identityDocument: null,
						taxpayerInn: null,
						registrationAddress: null,
						residentialAddress: null,
						insurancePolicyNumber: null,
						snils: "111-222-333 44",
						legalRepresentativeFullName: null,
						legalRepresentativeRelationship: null,
						legalRepresentativeIdentityDocument: null,
						legalRepresentativePhone: null,
						preferredDocumentRecipient: null,
						preferredAppointmentWeekdays: [],
						preferredAppointmentStart: null,
						preferredAppointmentEnd: null,
						preferredAppointmentNote: null,
						dataProcessingBasisNote: null,
					},
				},
				tx,
			),
		);
		assert.equal(candidates.length, 1);
		assert.equal(candidates[0]?.id, PATIENT_ID);

		const loaded = await withTenantReadCtx(ORG_ID, () => getPatientByIdFromDb(ORG_ID, PATIENT_ID));
		assert.ok(loaded, "Patient with corrupted nested clinicalSafetyProfile must still load");
		assert.equal(loaded.allergies, null);
		assert.equal(loaded.somaticNotes, null);

		const updated = await withTenantWriteCtx(ORG_ID, () =>
			updatePatientInDb(ORG_ID, PATIENT_ID, {
				somaticNotes: "Стабильное АД 120/80",
				allergies: ["Лидокаин"],
			}),
		);
		assert.ok(updated);
		assert.equal(updated.somaticNotes, "Стабильное АД 120/80");
		assert.equal(updated.allergies, "Лидокаин");

		const updatedAdmin = await withTenantWriteCtx(ORG_ID, () =>
			updatePatientAdministrativeProfileInDb(ORG_ID, PATIENT_ID, {
				registrationAddress: "г. Самара, ул. Полевая, 1",
			}),
		);
		assert.ok(updatedAdmin);
		assert.equal(
			updatedAdmin.administrativeProfile?.registrationAddress,
			"г. Самара, ул. Полевая, 1",
		);

		// Verify rowToPatient gracefully handles non-object clinicalSafetyProfile without crashing
		const rawDbRow = await withTenantReadCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select()
				.from(schema.patients)
				.where(eq(schema.patients.id, PATIENT_ID));
			return row;
		});
		assert.ok(rawDbRow);
		const projected = rowToPatient(rawDbRow, 0);
		assert.equal(projected.id, PATIENT_ID);
		assert.equal(projected.balanceRub, 0);
	});

	it("5. clinicalTasksQuery persists, transitions status, rejects cross-tenant patient, and returns null for missing taskId", async () => {
		const taskTitle = `Граничная задача ${Date.now()}`;
		const created = await insertClinicalTaskInDb(ORG_ID, {
			patientId: PATIENT_ID,
			taskType: "prosthetics_handoff",
			title: taskTitle,
			description: "Проверка типобезопасного маппинга строки",
		});
		createdClinicalTaskIds.push(created.id);
		assert.equal(created.status, "pending");

		const list = await getClinicalTasksFromDb(ORG_ID, PATIENT_ID);
		assert.ok(list.some((t) => t.id === created.id));

		const completed = await setClinicalTaskStatusInDb(ORG_ID, created.id, "completed");
		assert.ok(completed);
		assert.equal(completed.status, "completed");

		const missing = await setClinicalTaskStatusInDb(ORG_ID, randomUUID(), "completed");
		assert.equal(missing, null);

		await assert.rejects(
			() =>
				insertClinicalTaskInDb(ORG_ID, {
					patientId: FOREIGN_PATIENT_ID,
					taskType: "prosthetics_handoff",
					title: "Чужая клиника",
				}),
			(err: unknown) => err instanceof ClinicalTaskOwnershipError && err.field === "patientId",
		);
	});

	it("6. cashboxPaymentAdapter enforces IdempotencyKeyRequiredError and performs real PG18 payment + replay", async () => {
		await assert.rejects(
			() =>
				createPaymentInDb(ORG_ID, {
					patientId: PATIENT_ID,
					amountRub: 1000,
					method: "cash",
				}),
			(err: unknown) =>
				err instanceof IdempotencyKeyRequiredError &&
				err.code === "IdempotencyKeyRequired" &&
				err.statusCode === 400,
		);

		const mutationId = randomUUID();
		const first = await createPaymentInDb(ORG_ID, {
			patientId: PATIENT_ID,
			amountRub: 1500,
			method: "cash",
			clientMutationId: mutationId,
			note: "Тест 6Г cashboxPaymentAdapter",
		});
		assert.ok(first.id);
		assert.equal(first.organizationId, ORG_ID);
		assert.equal(first.patientId, PATIENT_ID);
		assert.equal(first.method, "cash");
		assert.equal(first.status, "paid");
		assert.equal(first.amountRub, 1500);
		assert.equal(first.clientMutationId, mutationId);

		const replay = await createPaymentInDb(ORG_ID, {
			patientId: PATIENT_ID,
			amountRub: 1500,
			method: "cash",
			clientMutationId: mutationId,
			note: "Тест 6Г cashboxPaymentAdapter",
		});
		assert.equal(replay.id, first.id);
		assert.equal(replay.isReplay, true);
	});

	it("7. visitsProjection and visitSoapQueries safely ignore corrupted JSONB in draft_autosave and hygiene_indices", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.execute(sql`
				UPDATE visits
				SET draft_autosave = '"corrupted-draft"'::jsonb,
				    hygiene_indices = '["corrupted-hygiene"]'::jsonb
				WHERE id = ${VISIT_ID}::uuid AND organization_id = ${ORG_ID}::uuid
			`);
		});

		const visitRow = await withTenantReadCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select()
				.from(schema.visits)
				.where(and(eq(schema.visits.id, VISIT_ID), eq(schema.visits.organizationId, ORG_ID)));
			return row;
		});
		assert.ok(visitRow);

		const projected = projectVisitRow(visitRow);
		assert.equal(projected.hygieneIndices, null);

		const lookup = await getVisitDraftAutosaveFromDb(ORG_ID, VISIT_ID);
		assert.equal(lookup.outcome, "draft");
		assert.equal(lookup.serverDraft.visitId, VISIT_ID);
		assert.equal(lookup.serverDraft.draft.complaint, "Боль от холодного");
	});
});
