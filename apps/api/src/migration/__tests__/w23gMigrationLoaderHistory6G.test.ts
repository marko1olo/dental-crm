import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { encodeBooleanTimestampIdCursor } from "../../db/keysetPagination.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	egiszMultipleDiagnoses,
	migrationQuarantineRecords,
	organizations,
	patients,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../tests/support/fixtureOrganizations.js";
import {
	formatRollbackAuditReason,
	formatRollbackResultMessage,
	groupLinksForRollback,
	summaryFrom,
} from "../engineModules/historyModules/historyMappers.pure.js";
import {
	listQuarantine,
	listRuns,
	rollbackRun,
} from "../engineModules/migrationHistory.js";
import {
	buildVisitDiaryInsert,
	linkKeyOf,
	normalizeAppointmentStatus,
	prepareAppointmentsRows,
} from "../loader/appointmentsModules/appointmentsTransform.pure.js";
import type { AppointmentLookupResolver } from "../loader/appointmentsModules/appointmentsTypes.js";
import { loadAppointments, loadVisits } from "../loader/entityLoaderAppointments.js";
import { loadClinics, loadDoctors } from "../loader/entityLoaderClinicsAndDoctors.js";
import { loadPatients } from "../loader/entityLoaderPatients.js";
import { MigrationLinkResolver } from "../loader/linkResolver.js";
import {
	applyHydratedSnapshotToIndexes,
	registerAppointmentInIndexes,
	registerInvoiceInIndexes,
	registerPaymentInIndexes,
	registerTreatmentPlanInIndexes,
	registerVisitInIndexes,
} from "../loader/linkResolverModules/linkResolverIndexing.pure.js";
import {
	matchAppointmentIdInIndexes,
	matchChairIdInIndexes,
	matchClinicIdInIndexes,
	matchDoctorInIndexes,
	matchInvoiceIdInIndexes,
	matchPatientInIndexes,
	matchPaymentIdInIndexes,
	matchServiceIdInIndexes,
	matchTreatmentPlanIdInIndexes,
	matchVisitIdInIndexes,
} from "../loader/linkResolverModules/linkResolverMatchers.pure.js";
import {
	addUniqueIndex,
	createEmptyLinkGraphIndexes,
	normalizeLookupText,
	normalizeSnilsDigits,
	normalizeSortedWords,
} from "../loader/linkResolverModules/linkResolverNormalization.pure.js";
import { fetchKeysetById } from "../loader/linkResolverModules/linkResolverQueries.js";
import { registerPatientInIndexes } from "../loader/linkResolverModules/linkResolverRegisterCore.pure.js";
import { stageRows } from "../loader/stagingStore.js";
import type { LoadOutcome, StagedRow } from "../loader/types.js";
import { createRun, updateRun } from "../runStore.js";

const NS = "w23gMigrationLoaderHistory6G";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

function makeStagedRow(overrides: {
	stagingId?: string;
	sourceRowNumber?: number;
	values: Record<string, unknown>;
	naturalKey?: string | null;
}): StagedRow {
	return {
		stagingId: overrides.stagingId ?? "stg-1",
		sourceRowNumber: overrides.sourceRowNumber ?? 2,
		sourceTable: "appointments",
		raw: {},
		rawHash: "hash-1",
		transformed: {
			entityKind: "appointment",
			values: overrides.values,
			lineage: [],
			issues: [],
			confidence: 1,
		},
		naturalKey: overrides.naturalKey ?? null,
		issues: [],
	};
}

async function createWritableRun(organizationId: string, sourceName: string) {
	const created = await createRun({
		organizationId,
		startedByUserId: null,
		sourceName,
		sourceKind: "delimited",
		sourceFingerprint: `${sourceName}-${organizationId.slice(-6)}`,
		sourceBytes: 256,
		uploadPath: `/tmp/${sourceName}.csv`,
		uploadFileName: `${sourceName}.csv`,
		detectedEncoding: "utf-8",
		encodingConfidence: 1,
		syncMode: "initial",
	});
	await updateRun(created.id, organizationId, { dryRun: false });
	return created;
}

describe("W23-G Pure: historyMappers, appointmentsTransform, linkResolver indexes & matchers", () => {
	test("groupLinksForRollback, summaryFrom, and rollback message formatters classify all entity kinds and prefixes", () => {
		const grouped = groupLinksForRollback([
			{ id: "1", entityKind: "patient", sourceEntityId: "id:P-1", targetEntityId: "pat-1" },
			{ id: "2", entityKind: "visit", sourceEntityId: "id:V-1", targetEntityId: "vis-1" },
			{ id: "3", entityKind: "unknown", sourceEntityId: "imaging_study:IMG-1", targetEntityId: "img-1" },
			{ id: "4", entityKind: "unknown", sourceEntityId: "inventory_item:INV-1", targetEntityId: "inv-1" },
			{ id: "5", entityKind: "unknown", sourceEntityId: "invoice:BIL-1", targetEntityId: "bill-1" },
			{ id: "6", entityKind: "unknown", sourceEntityId: "family_group:FAM-1", targetEntityId: "fam-1" },
			{ id: "7", entityKind: "unknown", sourceEntityId: "clinic:CL-1", targetEntityId: "cl-1" },
			{ id: "8", entityKind: "unknown", sourceEntityId: "branch:BR-1", targetEntityId: "br-1" },
			{ id: "9", entityKind: "unknown", sourceEntityId: "misc:X-1", targetEntityId: "oth-1" },
		]);

		assert.deepEqual(grouped.byKind.get("patient"), ["pat-1"]);
		assert.deepEqual(grouped.byKind.get("visit"), ["vis-1"]);
		assert.deepEqual(grouped.unknownGroups.imaging, ["img-1"]);
		assert.deepEqual(grouped.unknownGroups.inventory, ["inv-1"]);
		assert.deepEqual(grouped.unknownGroups.invoice, ["bill-1"]);
		assert.deepEqual(grouped.unknownGroups.familyGroup, ["fam-1"]);
		assert.deepEqual(grouped.unknownGroups.clinic, ["cl-1", "br-1"]);
		assert.deepEqual(grouped.unknownGroups.other, ["oth-1"]);

		const summary = summaryFrom({
			id: "run-1",
			organizationId: ORG_A_ID,
			bundleId: null,
			syncMode: "initial",
			sourceName: "ident.csv",
			sourceKind: "delimited",
			sourceFingerprint: "fp",
			sourceBytes: 100,
			detectedEncoding: "utf-8",
			encodingConfidence: 1,
			vendorProfile: "ident",
			status: "completed",
			dryRun: false,
			sourceRows: 10,
			stagedRows: 10,
			loadedRows: 9,
			updatedRows: 0,
			duplicateRows: 0,
			quarantinedRows: 1,
			skippedRows: 0,
			mappingJson: null,
			llmCalls: 0,
			llmRejectedSuggestions: 0,
			startedByUserId: null,
			startedAt: new Date("2026-01-10T10:00:00Z"),
			finishedAt: new Date("2026-01-10T10:01:00Z"),
			errorClass: null,
			errorMessage: null,
			phase: null,
			workerId: null,
			heartbeatAt: null,
			queuedAt: null,
			uploadPath: "/tmp/ident.csv",
			uploadFileName: "ident.csv",
			progressTotal: 10,
			progressDone: 10,
			resumeCount: 0,
			sourceMoneyTotalKopecks: null,
			sourceAdvancesKopecks: null,
			sourceDebtsKopecks: null,
			createdAt: new Date("2026-01-10T10:00:00Z"),
			updatedAt: new Date("2026-01-10T10:01:00Z"),
		});
		assert.equal(summary.runId, "run-1");
		assert.equal(summary.startedAt, "2026-01-10T10:00:00.000Z");

		const fullMsg = formatRollbackResultMessage([
			{ entityKind: "patient", deleted: 3, retained: 0, retainedReason: null },
		]);
		assert.ok(fullMsg.includes("удалено 3 записей"));
		const partialMsg = formatRollbackResultMessage([
			{ entityKind: "patient", deleted: 2, retained: 1, retainedReason: "used" },
		]);
		assert.ok(partialMsg.includes("частично"));
		const auditReason = formatRollbackAuditReason("ident.csv", [
			{ entityKind: "patient", deleted: 2, retained: 1, retainedReason: "used" },
		]);
		assert.ok(auditReason.includes("ident.csv") && auditReason.includes("patient удалено 2, сохранено 1"));
	});

	test("appointmentsTransform normalizes statuses without unsafe casts and validates boundaries", () => {
		assert.equal(normalizeAppointmentStatus("in_treatment"), "in_treatment");
		assert.equal(normalizeAppointmentStatus("  Выполнен "), "completed");
		assert.equal(normalizeAppointmentStatus("Отмена клиентом"), "cancelled");
		assert.equal(normalizeAppointmentStatus("Неявка"), "no_show");
		assert.equal(normalizeAppointmentStatus("Подтвердить"), "confirmed");
		assert.equal(normalizeAppointmentStatus("confirmed"), "confirmed");
		assert.equal(normalizeAppointmentStatus("Пришел в холл"), "arrived");
		assert.equal(normalizeAppointmentStatus("В кресле"), "in_treatment");
		assert.equal(normalizeAppointmentStatus("неизвестно"), "planned");
		assert.equal(normalizeAppointmentStatus(null), "planned");

		assert.equal(
			linkKeyOf(makeStagedRow({ values: { externalId: "A-10" }, naturalKey: "nk-1" })),
			"id:A-10",
		);
		assert.equal(
			linkKeyOf(makeStagedRow({ values: {}, naturalKey: "nk-1" })),
			"nk-1",
		);
		assert.equal(
			linkKeyOf(makeStagedRow({ sourceRowNumber: 7, values: {} })),
			"row:appointments:7",
		);

		const indexes = createEmptyLinkGraphIndexes();
		registerPatientInIndexes(indexes, false, {
			id: "pat-uuid-1",
			fullName: "Иванов Пётр",
			externalId: "PAT-1",
		});
		const lookupResolver: AppointmentLookupResolver = {
			resolvePatient: (hint) => matchPatientInIndexes(indexes, hint),
			resolveDoctor: (hint) => matchDoctorInIndexes(indexes, hint),
			resolveClinicId: (ref) => matchClinicIdInIndexes(indexes, ref),
			resolveChairId: (ref, cid) => matchChairIdInIndexes(indexes, ref, cid),
		};

		const outcome: LoadOutcome = {
			created: 0,
			updated: 0,
			duplicates: 0,
			failed: 0,
			issuesByStagingId: new Map(),
		};

		const prepared = prepareAppointmentsRows({
			rows: [
				makeStagedRow({
					stagingId: "stg-missing-pat",
					sourceRowNumber: 2,
					values: { patientRef: "UNKNOWN-PAT", startsAt: "2026-05-01 10:00" },
				}),
				makeStagedRow({
					stagingId: "stg-bad-date",
					sourceRowNumber: 3,
					values: { patientRef: "PAT-1", startsAt: "not-a-date" },
				}),
				makeStagedRow({
					stagingId: "stg-ok",
					sourceRowNumber: 4,
					values: {
						externalId: "APP-OK",
						patientRef: "PAT-1",
						startsAt: "2026-05-01 10:00",
						durationMinutes: 45,
						toothNumber: 99,
						status: "завершен",
					},
				}),
			],
			resolver: lookupResolver,
			timeZone: "UTC",
			nowMs: Date.parse("2026-06-01T00:00:00Z"),
			outcome,
		});

		assert.deepEqual(prepared.unlinkedQuarantineIds, ["stg-missing-pat", "stg-bad-date"]);
		assert.equal(prepared.prepared.length, 1);
		assert.equal(prepared.prepared[0]?.toothNumber, null);
		assert.equal(prepared.prepared[0]?.status, "completed");
		assert.equal(prepared.prepared[0]?.isHistorical, true);
		assert.equal(
			(prepared.prepared[0]?.endsAt.getTime() ?? 0) -
				(prepared.prepared[0]?.startsAt.getTime() ?? 0),
			45 * 60_000,
		);

		const diary = buildVisitDiaryInsert(ORG_A_ID, "vis-1", {
			row: makeStagedRow({ values: {} }),
			sourceEntityId: "id:VIS-1",
			patientId: "pat-uuid-1",
			patientName: "Иванов Пётр",
			appointmentId: null,
			doctorId: "doc-1",
			complaint: "Ноет 36 зуб",
			anamnesis: null,
			objectiveStatus: "Перкуссия положительная",
			diagnosis: "Пульпит",
			icd10Code: "K04.0",
			toothCode: "36",
			treatmentPlanText: "Эндодонтия",
			doctorSummary: "Перенесено из «ident».",
			signedAt: new Date("2026-05-01T10:00:00Z"),
		});
		assert.equal(diary.isLocked, true);
		assert.ok(diary.content?.includes("Жалобы: Ноет 36 зуб"));
		assert.ok(diary.content?.includes("Диагноз: Пульпит"));
	});

	test("linkResolver pure normalization, uniqueness collision guard, and 5-key cascade", () => {
		assert.equal(normalizeLookupText("  Ёжик   КлинИка "), "ежик клиника");
		assert.equal(normalizeSortedWords("Пётр Сергеевич Иванов"), "иванов петр сергеевич");
		assert.equal(normalizeSnilsDigits("112-233-445 95"), "11223344595");
		assert.equal(normalizeSnilsDigits("12345"), "");

		const uniq = new Map<string, string>();
		const amb = new Set<string>();
		addUniqueIndex(uniq, amb, "иванов иван", "p1");
		addUniqueIndex(uniq, amb, "иванов иван", "p2");
		addUniqueIndex(uniq, amb, "иванов иван", "p3");
		assert.equal(uniq.has("иванов иван"), false);
		assert.equal(amb.has("иванов иван"), true);

		const indexes = createEmptyLinkGraphIndexes();
		applyHydratedSnapshotToIndexes(
			indexes,
			{
				linkRows: [
					{
						id: "l1",
						entityKind: "unknown",
						sourceEntityId: "clinic:CL-EXT",
						naturalKey: null,
						targetEntityId: "cl-1",
					},
					{
						id: "l2",
						entityKind: "unknown",
						sourceEntityId: "invoice:INV-1",
						naturalKey: null,
						targetEntityId: "inv-1",
					},
				],
				clinicRows: [{ id: "cl-1", name: "Центр", phone: "+79001110000" }],
				chairRows: [{ id: "ch-1", clinicId: "cl-1", name: "Кресло 1" }],
				userRows: [
					{
						id: "doc-1",
						fullName: "Смирнов Алексей",
						phone: "+79002223344",
						email: "doc@dente.ru",
						snils: "112-233-445 95",
					},
				],
				serviceRows: [
					{ id: "srv-1", code: "A16.07", order804nCode: "A16.07.001", title: "Пломба" },
				],
				familyRows: [],
				patientRows: [
					{
						id: "pat-1",
						fullName: "Козлов Дмитрий",
						phone: "+79005556677",
						birthDate: "1985-03-10",
						administrativeProfile: {
							legacyExternalId: "PAT-EXT-1",
							legacyCardNumber: "CARD-01",
						},
					},
					{
						id: "pat-2",
						fullName: "Однофамилец Тест",
						phone: null,
						birthDate: null,
						administrativeProfile: null,
					},
					{
						id: "pat-3",
						fullName: "Однофамилец Тест",
						phone: null,
						birthDate: null,
						administrativeProfile: null,
					},
				],
				appointmentRows: [],
				visitRows: [],
				planRows: [],
				invoiceRows: [],
				paymentRows: [],
			},
			false,
		);

		assert.equal(matchClinicIdInIndexes(indexes, "CL-EXT"), "cl-1");
		assert.equal(matchClinicIdInIndexes(indexes, null), "cl-1");
		assert.equal(matchChairIdInIndexes(indexes, "кресло 1", "cl-1"), "ch-1");
		assert.equal(matchDoctorInIndexes(indexes, { snils: "11223344595" })?.matchedBy, "snils");
		assert.equal(matchServiceIdInIndexes(indexes, { code804n: "A16.07.001" }), "srv-1");
		assert.equal(matchPatientInIndexes(indexes, { ref: "PAT-EXT-1" })?.matchedBy, "entity_link");
		assert.equal(matchPatientInIndexes(indexes, { cardNumber: "card-01" })?.matchedBy, "card_number");
		assert.equal(matchPatientInIndexes(indexes, { phone: "8 (900) 555-66-77" })?.matchedBy, "phone");
		assert.equal(
			matchPatientInIndexes(indexes, { fullName: "Дмитрий Козлов", birthDate: "1985-03-10" })?.matchedBy,
			"fio_birthdate",
		);
		assert.equal(
			matchPatientInIndexes(indexes, { fullName: "Однофамилец Тест" }),
			null,
		);

		const apptAt = new Date("2026-04-01T09:00:00Z");
		registerAppointmentInIndexes(indexes, {
			id: "app-1",
			patientId: "pat-1",
			startsAt: apptAt,
			externalId: "A-1",
		});
		registerVisitInIndexes(indexes, false, {
			id: "vis-1",
			appointmentId: "app-1",
			externalId: "V-1",
		});
		registerTreatmentPlanInIndexes(indexes, {
			id: "tp-1",
			patientId: "pat-1",
			title: "План А",
		});
		registerInvoiceInIndexes(indexes, {
			id: "inv-2",
			patientId: "pat-1",
			visitId: "vis-1",
		});
		registerPaymentInIndexes(indexes, {
			id: "pay-1",
			clientMutationId: "mut-1",
		});

		assert.equal(matchAppointmentIdInIndexes(indexes, { patientId: "pat-1", startsAt: apptAt }), "app-1");
		assert.equal(matchVisitIdInIndexes(indexes, { appointmentId: "app-1" }), "vis-1");
		assert.equal(matchTreatmentPlanIdInIndexes(indexes, { patientId: "pat-1", title: "план а" }), "tp-1");
		assert.equal(matchInvoiceIdInIndexes(indexes, "INV-1"), "inv-1");
		assert.equal(matchInvoiceIdInIndexes(indexes, { patientId: "pat-1", visitId: "vis-1" }), "inv-2");
		assert.equal(matchPaymentIdInIndexes(indexes, { clientMutationId: "mut-1" }), "pay-1");
	});

	test("fetchKeysetById iterates bounded pages cleanly without duplicates or infinite loops", async () => {
		const pages: Array<Array<{ id: string }>> = [
			[{ id: "0001" }, { id: "0002" }],
			[{ id: "0003" }, { id: "0004" }],
			[{ id: "0005" }],
		];
		const seenCursors: Array<string | null> = [];
		const all = await fetchKeysetById(2, async (lastId, limit) => {
			seenCursors.push(lastId);
			assert.equal(limit, 2);
			const next = pages.shift();
			return next ?? [];
		});
		assert.deepEqual(seenCursors, [null, "0002", "0004"]);
		assert.deepEqual(
			all.map((r) => r.id),
			["0001", "0002", "0003", "0004", "0005"],
		);
	});
});

describe("W23-G PG18 + FORCE RLS + DENTE_STRICT_TENANT_DB_TRAP=1: isolation, keyset hydrate, appointments/visits, rollback", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		for (const [orgId, name] of [
			[ORG_A_ID, "Клиника W23G А"],
			[ORG_B_ID, "Клиника W23G Б"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: orgId, name })
					.onConflictDoNothing();
			});
		}
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("keyset-paginated LinkResolver, appointment/visit loaders, quarantine cursor, and rollback strictly isolate organizationId", async () => {
		const runA = await createWritableRun(ORG_A_ID, "w23g-org-a");
		const runB = await createWritableRun(ORG_B_ID, "w23g-org-b");

		const stageClinicsA = await stageRows({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceTable: "clinics",
			entityKind: "unknown",
			columns: ["id", "name"],
			rows: [["CL-A1", "Филиал А"]],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "unknown",
				values: { externalId: r[0], name: r[1], chairName: "Кабинет 1" },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `cl:${String(tr.values.externalId ?? "")}`,
		});
		await loadClinics({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "w23g-org-a",
			rows: stageClinicsA.rows,
			dryRun: false,
		});

		const stageDoctorsA = await stageRows({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceTable: "doctors",
			entityKind: "doctor",
			columns: ["id", "fio"],
			rows: [["DOC-A1", "Соколов Артём Львович"]],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "doctor",
				values: { externalId: r[0], fullName: r[1] },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `doc:${String(tr.values.externalId ?? "")}`,
		});
		const loadedDoctorsA = await loadDoctors({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "w23g-org-a",
			rows: stageDoctorsA.rows,
			dryRun: false,
		});
		assert.equal(loadedDoctorsA.created, 1);

		const stagePatientsA = await stageRows({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: [
				["PAT-A1", "Алексеев Игорь", "+79110000001"],
				["PAT-A2", "Борисова Анна", "+79110000002"],
				["PAT-A3", "Власов Олег", "+79110000003"],
			],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "patient",
				values: { externalId: r[0], fullName: r[1], phone: r[2] },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `id:${String(tr.values.externalId ?? "")}`,
		});
		const loadedPatientsA = await loadPatients({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "w23g-org-a",
			rows: stagePatientsA.rows,
			dryRun: false,
		});
		assert.equal(loadedPatientsA.created, 3);

		const stagePatientsB = await stageRows({
			runId: runB.id,
			organizationId: ORG_B_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: [["PAT-B1", "Чужой Пациент Б", "+79119999999"]],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "patient",
				values: { externalId: r[0], fullName: r[1], phone: r[2] },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `id:${String(tr.values.externalId ?? "")}`,
		});
		const loadedPatientsB = await loadPatients({
			runId: runB.id,
			organizationId: ORG_B_ID,
			sourceSystem: "ident",
			sourceName: "w23g-org-b",
			rows: stagePatientsB.rows,
			dryRun: false,
		});
		assert.equal(loadedPatientsB.created, 1);

		// Форсируем multi-page keyset-пагинацию (pageSize = 1 при 3 пациентах в ORG_A)
		const resolverA = await MigrationLinkResolver.create(ORG_A_ID, "ident", {
			pageSize: 1,
		});
		const resolverB = await MigrationLinkResolver.create(ORG_B_ID, "ident", {
			pageSize: 1,
		});
		assert.ok(resolverA.resolvePatient({ ref: "PAT-A1" }));
		assert.ok(resolverA.resolvePatient({ ref: "PAT-A2" }));
		assert.ok(resolverA.resolvePatient({ ref: "PAT-A3" }));
		assert.equal(resolverA.resolvePatient({ ref: "PAT-B1" }), null);
		assert.ok(resolverB.resolvePatient({ ref: "PAT-B1" }));
		assert.equal(resolverB.resolvePatient({ ref: "PAT-A1" }), null);

		// Загрузка пересекающихся исторических записей расписания (23P01 overbooking)
		const stageApptsA = await stageRows({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceTable: "appointments",
			entityKind: "appointment",
			columns: ["id", "pat", "startsAt"],
			rows: [
				["APP-A1", "PAT-A1", "2025-10-01 10:00"],
				["APP-A2", "PAT-A2", "2025-10-01 10:15"],
			],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "appointment",
				values: {
					externalId: r[0],
					patientRef: r[1],
					doctorRef: "DOC-A1",
					chairName: "Кабинет 1",
					startsAt: r[2],
					durationMinutes: 30,
					status: "completed",
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `app:${String(tr.values.externalId ?? "")}`,
		});
		const apptOut = await loadAppointments({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "w23g-org-a",
			rows: stageApptsA.rows,
			dryRun: false,
			resolver: resolverA,
		});
		assert.equal(apptOut.created, 2);
		assert.equal(apptOut.failed, 0);

		const apptsDbA = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx.select().from(appointments).where(eq(appointments.organizationId, ORG_A_ID)),
		);
		assert.equal(apptsDbA.length, 2);
		assert.equal(apptsDbA.some((a) => a.isOverbooking), true);

		// Загрузка визита + закрытого дневника + диагноза ЕГИСЗ
		const stageVisitsA = await stageRows({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceTable: "visits",
			entityKind: "visit",
			columns: ["id", "pat", "app"],
			rows: [["VIS-A1", "PAT-A1", "APP-A1"]],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "visit",
				values: {
					externalId: r[0],
					patientRef: r[1],
					appointmentRef: r[2],
					date: "2025-10-01 10:00",
					complaint: "Боль от холодного",
					diagnosis: "Кариес 36",
					icd10Code: "K02.1",
					toothCode: "36",
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `vis:${String(tr.values.externalId ?? "")}`,
		});
		const visitOut = await loadVisits({
			runId: runA.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "w23g-org-a",
			rows: stageVisitsA.rows,
			dryRun: false,
			resolver: resolverA,
		});
		assert.equal(visitOut.created, 1);

		const [diariesA, diagsA] = await withTenantReadCtx(ORG_A_ID, (tx) =>
			Promise.all([
				tx.select().from(visitDiaries).where(eq(visitDiaries.organizationId, ORG_A_ID)),
				tx
					.select()
					.from(egiszMultipleDiagnoses)
					.where(eq(egiszMultipleDiagnoses.organizationId, ORG_A_ID)),
			]),
		);
		assert.equal(diariesA.length, 1);
		assert.equal(diariesA[0]?.isLocked, true);
		assert.equal(diagsA.length, 1);
		assert.equal(diagsA[0]?.mainDiagnosisMkb, "K02.1");

		// Проверка listRuns, listQuarantine + cursor и изоляции ORG_B
		const runsA = await listRuns(ORG_A_ID);
		const runsB = await listRuns(ORG_B_ID);
		assert.ok(runsA.some((r) => r.runId === runA.id));
		assert.equal(runsA.some((r) => r.runId === runB.id), false);
		assert.equal(runsB.some((r) => r.runId === runA.id), false);

		const [q1, q2] = await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			const inserted = await tx
				.insert(migrationQuarantineRecords)
				.values([
					{
						runId: runA.id,
						organizationId: ORG_A_ID,
						stagingRecordId: stagePatientsA.rows[0]?.stagingId ?? null,
						entityKind: "patient",
						reason: "validation_failed",
						blocking: true,
						fieldPath: "phone",
						message: "Q1",
						createdAt: new Date("2026-01-01T00:00:01Z"),
					},
					{
						runId: runA.id,
						organizationId: ORG_A_ID,
						stagingRecordId: stagePatientsA.rows[1]?.stagingId ?? null,
						entityKind: "patient",
						reason: "validation_failed",
						blocking: false,
						fieldPath: "notes",
						message: "Q2",
						createdAt: new Date("2026-01-01T00:00:02Z"),
					},
				])
				.returning();
			return inserted;
		});
		assert.ok(q1 && q2);
		const page1 = await listQuarantine(ORG_A_ID, runA.id, 1);
		assert.equal(page1.length, 1);
		assert.equal(page1[0]?.message, "Q1");
		const cursor = encodeBooleanTimestampIdCursor(
			q1.blocking,
			q1.createdAt,
			q1.id,
		);
		const page2 = await listQuarantine(ORG_A_ID, runA.id, 10, cursor);
		assert.equal(page2.length, 1);
		assert.equal(page2[0]?.message, "Q2");
		assert.deepEqual(await listQuarantine(ORG_B_ID, runA.id, 10), []);

		// Попытка отката чужого прогона отклоняется; свой прогон откатывается чисто
		await assert.rejects(
			() => rollbackRun({ organizationId: ORG_B_ID, runId: runA.id }),
			/Прогон переноса не найден/,
		);
		const rb = await rollbackRun({ organizationId: ORG_A_ID, runId: runA.id });
		assert.equal(rb.status, "rolled_back");

		const [remVisitsA, remApptsA, remPatientsA, remPatientsB] = await Promise.all([
			withTenantReadCtx(ORG_A_ID, (tx) =>
				tx.select().from(visits).where(eq(visits.organizationId, ORG_A_ID)),
			),
			withTenantReadCtx(ORG_A_ID, (tx) =>
				tx.select().from(appointments).where(eq(appointments.organizationId, ORG_A_ID)),
			),
			withTenantReadCtx(ORG_A_ID, (tx) =>
				tx.select().from(patients).where(eq(patients.organizationId, ORG_A_ID)),
			),
			withTenantReadCtx(ORG_B_ID, (tx) =>
				tx.select().from(patients).where(eq(patients.organizationId, ORG_B_ID)),
			),
		]);
		assert.equal(remVisitsA.length, 0);
		assert.equal(remApptsA.length, 0);
		assert.equal(remPatientsA.length, 0);
		assert.equal(remPatientsB.length, 1);
	});
});
