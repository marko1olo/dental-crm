import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	appointments,
	chairs,
	clinics,
	doctorCommissions,
	egiszMultipleDiagnoses,
	familyGroups,
	generatedDocuments,
	imagingStudies,
	inventoryItems,
	invoiceItems,
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationReconciliations,
	migrationRuns,
	migrationStagingRecords,
	organizations,
	patientDuplicateMergeQueues,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	toothStateHistory,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../tests/support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../../tests/support/rlsTesterRole.js";
import { resolveDeltaConflict } from "../deltaCutover.js";
import { rollbackRun } from "../engineModules/migrationHistory.js";
import {
	loadAppointments,
	loadClinics,
	loadDoctors,
	loadDocuments,
	loadFamilyGroups,
	loadImagingStudies,
	loadInventoryItems,
	loadInvoices,
	loadPatients,
	loadPayments,
	loadServices,
	loadToothStates,
	loadTreatmentPlans,
	loadVisits,
	MigrationLinkResolver,
	stageRows,
} from "../loader.js";
import { parseKopecksField } from "../loader/valueAccessors.js";
import { reconcileRun } from "../reconcile.js";
import { createRun, updateRun } from "../runStore.js";

const NS = "m3Loaders";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

async function createWritableRun(
	organizationId: string,
	sourceName: string,
	syncMode: "initial" | "delta_cutover" = "initial",
) {
	const created = await createRun({
		organizationId,
		startedByUserId: null,
		sourceName,
		sourceKind: "delimited",
		sourceFingerprint: `${sourceName}-fp`,
		sourceBytes: 128,
		uploadPath: `/tmp/${sourceName}.csv`,
		uploadFileName: `${sourceName}.csv`,
		detectedEncoding: "utf-8",
		encodingConfidence: 1,
		syncMode,
	});
	await updateRun(created.id, organizationId, { dryRun: false });
	return created;
}

/** Собирает минимальный валидный заголовок DICOM Part 10 (DICM + теги пациента и модальности) без пикселей. */
function buildSyntheticDicomBuffer(input: {
	patientName: string;
	patientId: string;
	modality: string;
	studyUid: string;
}): Buffer {
	const parts: Buffer[] = [Buffer.alloc(128, 0), Buffer.from("DICM", "ascii")];
	const pushTag = (group: number, element: number, vr: string, val: string) => {
		const valBuf = Buffer.from(val.length % 2 === 1 ? `${val} ` : val, "utf8");
		const header = Buffer.alloc(8);
		header.writeUInt16LE(group, 0);
		header.writeUInt16LE(element, 2);
		header.write(vr, 4, 2, "ascii");
		header.writeUInt16LE(valBuf.length, 6);
		parts.push(header, valBuf);
	};
	// Transfer syntax Explicit VR Little Endian
	const tsUid = "1.2.840.10008.1.2.1";
	const tsBuf = Buffer.from(`${tsUid}\0`, "ascii");
	const tsMeta = Buffer.alloc(8);
	tsMeta.writeUInt16LE(0x0002, 0);
	tsMeta.writeUInt16LE(0x0010, 2);
	tsMeta.write("UI", 4, 2, "ascii");
	tsMeta.writeUInt16LE(tsBuf.length, 6);
	const tsEntry = Buffer.concat([tsMeta, tsBuf]);
	const grpLenBuf = Buffer.alloc(4);
	grpLenBuf.writeUInt32LE(tsEntry.length, 0);
	const grpLenHdr = Buffer.alloc(8);
	grpLenHdr.writeUInt16LE(0x0002, 0);
	grpLenHdr.writeUInt16LE(0x0000, 2);
	grpLenHdr.write("UL", 4, 2, "ascii");
	grpLenHdr.writeUInt16LE(4, 6);
	parts.push(grpLenHdr, grpLenBuf, tsEntry);

	pushTag(0x0008, 0x0005, "CS", "ISO_IR 192");
	pushTag(0x0008, 0x0020, "DA", "20251001");
	pushTag(0x0008, 0x0060, "CS", input.modality);
	pushTag(0x0010, 0x0010, "PN", input.patientName);
	pushTag(0x0010, 0x0020, "LO", input.patientId);
	pushTag(0x0010, 0x0030, "DA", "19900512");
	pushTag(0x0020, 0x000d, "UI", input.studyUid);
	return Buffer.concat(parts);
}

async function cleanupOrgData(orgId: string): Promise<void> {
	await withFixtureTenant(orgId, async (tx) => {
		await tx
			.delete(migrationReconciliations)
			.where(eq(migrationReconciliations.organizationId, orgId));
		await tx
			.delete(migrationQuarantineRecords)
			.where(eq(migrationQuarantineRecords.organizationId, orgId));
		await tx
			.delete(migrationEntityLinks)
			.where(eq(migrationEntityLinks.organizationId, orgId));
		await tx
			.delete(migrationStagingRecords)
			.where(eq(migrationStagingRecords.organizationId, orgId));
		await tx
			.delete(migrationRuns)
			.where(eq(migrationRuns.organizationId, orgId));
		await tx
			.delete(imagingStudies)
			.where(eq(imagingStudies.organizationId, orgId));
		await tx
			.delete(generatedDocuments)
			.where(eq(generatedDocuments.organizationId, orgId));
		await tx
			.delete(inventoryItems)
			.where(eq(inventoryItems.organizationId, orgId));
		await tx
			.delete(advanceDepositTaggings)
			.where(eq(advanceDepositTaggings.organizationId, orgId));
		await tx.delete(payments).where(eq(payments.organizationId, orgId));
		await tx
			.delete(invoiceItems)
			.where(eq(invoiceItems.organizationId, orgId));
		await tx
			.delete(patientInvoices)
			.where(eq(patientInvoices.organizationId, orgId));
		await tx
			.delete(treatmentItems)
			.where(eq(treatmentItems.organizationId, orgId));
		await tx
			.delete(treatmentPlanItemsNew)
			.where(eq(treatmentPlanItemsNew.organizationId, orgId));
		await tx
			.delete(treatmentPlanStages)
			.where(eq(treatmentPlanStages.organizationId, orgId));
		await tx
			.delete(treatmentPlans)
			.where(eq(treatmentPlans.organizationId, orgId));
		await tx
			.delete(toothStateHistory)
			.where(eq(toothStateHistory.organizationId, orgId));
		await tx.delete(toothStates).where(eq(toothStates.organizationId, orgId));
		await tx
			.delete(visitDiaries)
			.where(eq(visitDiaries.organizationId, orgId));
		await tx
			.delete(egiszMultipleDiagnoses)
			.where(eq(egiszMultipleDiagnoses.organizationId, orgId));
		await tx.delete(visits).where(eq(visits.organizationId, orgId));
		await tx
			.delete(appointments)
			.where(eq(appointments.organizationId, orgId));
		await tx
			.delete(patientDuplicateMergeQueues)
			.where(eq(patientDuplicateMergeQueues.organizationId, orgId));
		await tx.delete(patients).where(eq(patients.organizationId, orgId));
		await tx
			.delete(familyGroups)
			.where(eq(familyGroups.organizationId, orgId));
		await tx
			.delete(serviceCatalogItems)
			.where(eq(serviceCatalogItems.organizationId, orgId));
		await tx
			.delete(doctorCommissions)
			.where(eq(doctorCommissions.organizationId, orgId));
		await tx.delete(chairs).where(eq(chairs.organizationId, orgId));
		await tx.delete(clinics).where(eq(clinics.organizationId, orgId));
		await tx.delete(users).where(eq(users.organizationId, orgId));
	});
}

describe("Wave M3 — 14 Topological Loaders, Savepoints, Reconcile v2, Delta Cutover & Reverse Rollback (PG18)", () => {
	let tmpDir = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		tmpDir = await mkdtemp(path.join(tmpdir(), "dente-m3-test-"));
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		await cleanupOrgData(ORG_A_ID);
		await cleanupOrgData(ORG_B_ID);

		for (const [orgId, name] of [
			[ORG_A_ID, "Клиника M3 А"],
			[ORG_B_ID, "Клиника M3 Б"],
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
		await cleanupOrgData(ORG_A_ID);
		await cleanupOrgData(ORG_B_ID);
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		if (tmpDir) {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});

	test("1) Полная топология 10..110 + 5-ключевой LinkResolver + 23P01 Overbooking + 8-инвариантная Сверка копеек + FORCE RLS", async () => {
		const dicomPath = path.join(tmpDir, "petrov-cbct.dcm");
		await writeFile(
			dicomPath,
			buildSyntheticDicomBuffer({
				patientName: "Petrov^Ivan^Sergeevich",
				patientId: "PAT-100",
				modality: "CT",
				studyUid: "1.2.840.9999.1.100",
			}),
		);

		const run = await createWritableRun(ORG_A_ID, "ident_full_bundle");

		const resolver = await MigrationLinkResolver.create(ORG_A_ID, "ident");

		const stageSimple = async (
			entityKind:
				| "unknown"
				| "doctor"
				| "service"
				| "patient"
				| "appointment"
				| "visit"
				| "tooth_state"
				| "treatment_plan"
				| "payment"
				| "document",
			sourceTable: string,
			columns: string[],
			rows: string[][],
			valuesList: Array<{
				values: Record<string, unknown>;
				naturalKey: string | null;
			}>,
		) => {
			let idx = 0;
			return stageRows({
				runId: run.id,
				organizationId: ORG_A_ID,
				sourceTable,
				entityKind,
				columns,
				rows,
				firstRowNumber: 2,
				transform: () => {
					const item = valuesList[idx] ?? { values: {}, naturalKey: null };
					idx += 1;
					return {
						entityKind,
						values: item.values,
						lineage: [],
						issues: [],
						confidence: 1,
					};
				},
				naturalKeyOf: (tr) => {
					const ext = tr.values.externalId;
					return typeof ext === "string" && ext ? `ext:${ext}` : null;
				},
			});
		};

		// [10] Клиника + кресло
		const clinicStage = await stageSimple(
			"unknown",
			"clinics",
			["id", "name", "chair"],
			[["CL-1", "Филиал Север", "Кабинет 1"]],
			[
				{
					values: {
						externalId: "CL-1",
						name: "Филиал Север",
						chairName: "Кабинет 1",
						timezone: "Europe/Samara",
					},
					naturalKey: "clinic:CL-1",
				},
			],
		);
		const clinicOutcome = await loadClinics({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: clinicStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(clinicOutcome.created, 1);

		// [20] Врач + комиссия
		const docStage = await stageSimple(
			"doctor",
			"doctors",
			["id", "fio", "snils"],
			[["DOC-1", "Соколов Алексей Викторович", "112-233-445 95"]],
			[
				{
					values: {
						externalId: "DOC-1",
						fullName: "Соколов Алексей Викторович",
						snils: "112-233-445 95",
						specialty: "терапевт",
						commissionPercent: 30,
					},
					naturalKey: "doc:DOC-1",
				},
			],
		);
		const docOutcome = await loadDoctors({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: docStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(docOutcome.created, 1);

		// [30] Услуга (*Kopecks)
		const srvStage = await stageSimple(
			"service",
			"services",
			["id", "title", "price_kop"],
			[["SRV-1", "Лечение среднего кариеса пломбой", "450050"]],
			[
				{
					values: {
						externalId: "SRV-1",
						name: "Лечение среднего кариеса пломбой",
						code: "TER-01",
						priceKopecks: 450050,
						category: "терапия",
					},
					naturalKey: "srv:TER-01",
				},
			],
		);
		const srvOutcome = await loadServices({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: srvStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(srvOutcome.created, 1);

		// [35] Семейная группа
		const fgStage = await stageSimple(
			"unknown",
			"family_groups",
			["id", "name"],
			[["FG-1", "Семья Петровых"]],
			[
				{
					values: {
						externalId: "FG-1",
						name: "Семья Петровых",
						balanceKopecks: 100000,
					},
					naturalKey: "fg:FG-1",
				},
			],
		);
		const fgOutcome = await loadFamilyGroups({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: fgStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(fgOutcome.created, 1);

		// [40] Пациент
		const patStage = await stageSimple(
			"patient",
			"patients",
			["id", "fio", "phone", "dob", "card"],
			[["PAT-100", "Петров Иван Сергеевич", "+79001112233", "1990-05-12", "CARD-777"]],
			[
				{
					values: {
						externalId: "PAT-100",
						fullName: "Петров Иван Сергеевич",
						phone: "+79001112233",
						birthDate: "1990-05-12",
						cardNumber: "CARD-777",
						familyGroupRef: "FG-1",
						clinicRef: "CL-1",
						discountPercent: 10,
					},
					naturalKey: "pat:PAT-100",
				},
			],
		);
		const patOutcome = await loadPatients({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: patStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(patOutcome.created, 1);

		// Проверка 5-ключевого каскада LinkResolver (D-03)
		const freshResolver = await MigrationLinkResolver.create(ORG_A_ID, "ident");
		assert.equal(
			freshResolver.resolvePatient({ ref: "PAT-100" })?.matchedBy,
			"entity_link",
		);
		assert.equal(
			freshResolver.resolvePatient({ ref: "CARD-777" })?.matchedBy,
			"card_number",
		);
		assert.equal(
			freshResolver.resolvePatient({ phone: "8 (900) 111-22-33" })?.matchedBy,
			"phone",
		);
		assert.equal(
			freshResolver.resolvePatient({
				fullName: "Иван Петров Сергеевич",
				birthDate: "1990-05-12",
			})?.matchedBy,
			"fio_birthdate",
		);
		assert.equal(
			freshResolver.resolvePatient({ fullName: "Петров Иван Сергеевич" })
				?.matchedBy,
			"unique_fio",
		);

		// [50] Записи расписания с пересечением -> 23P01 overbooking retry для исторической записи!
		const apptStage = await stageSimple(
			"appointment",
			"appointments",
			["id", "patient", "start", "end"],
			[
				["APP-1", "PAT-100", "2025-10-01 10:00", "2025-10-01 10:30"],
				["APP-2", "CARD-777", "2025-10-01 10:15", "2025-10-01 10:45"],
			],
			[
				{
					values: {
						externalId: "APP-1",
						patientRef: "PAT-100",
						doctorRef: "DOC-1",
						chairName: "Кабинет 1",
						startsAt: "2025-10-01 10:00",
						endsAt: "2025-10-01 10:30",
						status: "completed",
					},
					naturalKey: "app:1",
				},
				{
					values: {
						externalId: "APP-2",
						patientRef: "CARD-777",
						doctorRef: "DOC-1",
						chairName: "Кабинет 1",
						startsAt: "2025-10-01 10:15",
						endsAt: "2025-10-01 10:45",
						status: "completed",
					},
					naturalKey: "app:2",
				},
			],
		);
		const apptOutcome = await loadAppointments({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: apptStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(apptOutcome.created, 2);
		assert.equal(apptOutcome.failed, 0);

		const apptsInDb = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(appointments)
				.where(eq(appointments.organizationId, ORG_A_ID)),
		);
		assert.equal(apptsInDb.length, 2);
		assert.equal(apptsInDb.some((a) => a.isOverbooking), true);

		// [60] Визит + закрытый дневник (isLocked=true) + ЕГИСЗ диагноз
		const visitStage = await stageSimple(
			"visit",
			"visits",
			["id", "patient", "app"],
			[["VIS-1", "PAT-100", "APP-1"]],
			[
				{
					values: {
						externalId: "VIS-1",
						patientRef: "PAT-100",
						appointmentRef: "APP-1",
						doctorRef: "DOC-1",
						date: "2025-10-01 10:00",
						complaint: "Боль на холодное",
						diagnosis: "Кариес дентина 36",
						icd10Code: "K02.1",
						toothCode: "36",
					},
					naturalKey: "vis:1",
				},
			],
		);
		const visitOutcome = await loadVisits({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: visitStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(visitOutcome.created, 1);

		const diariesInDb = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(visitDiaries)
				.where(eq(visitDiaries.organizationId, ORG_A_ID)),
		);
		assert.equal(diariesInDb.length, 1);
		assert.equal(diariesInDb[0]?.isLocked, true);
		assert.equal(diariesInDb[0]?.diagnosisIcd10, "K02.1");

		// [70] Зубная формула (2 хронологические записи на зуб 36 -> 2 в history, 1 последняя в tooth_states)
		const teethStage = await stageSimple(
			"tooth_state",
			"tooth_states",
			["id", "patient", "tooth", "state", "date"],
			[
				["TS-1", "PAT-100", "36", "caries", "2025-05-01"],
				["TS-2", "PAT-100", "36", "filling", "2025-10-01"],
			],
			[
				{
					values: {
						externalId: "TS-1",
						patientRef: "PAT-100",
						toothCode: "36",
						state: "кариес",
						recordedAt: "2025-05-01",
						doctorRef: "DOC-1",
					},
					naturalKey: "ts:1",
				},
				{
					values: {
						externalId: "TS-2",
						patientRef: "PAT-100",
						toothCode: "36",
						state: "пломба",
						recordedAt: "2025-10-01",
						visitRef: "VIS-1",
						doctorRef: "DOC-1",
					},
					naturalKey: "ts:2",
				},
			],
		);
		const teethOutcome = await loadToothStates({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: teethStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(teethOutcome.created, 2);

		const [tsLatest, tsHist] = await withTenantReadCtx(ORG_A_ID, async (tx) =>
			Promise.all([
				tx
					.select()
					.from(toothStates)
					.where(eq(toothStates.organizationId, ORG_A_ID)),
				tx
					.select()
					.from(toothStateHistory)
					.where(eq(toothStateHistory.organizationId, ORG_A_ID)),
			]),
		);
		assert.equal(tsLatest.length, 1);
		assert.equal(tsLatest[0]?.state, "filling");
		assert.equal(tsHist.length, 2);

		// [80] План лечения
		const planStage = await stageSimple(
			"treatment_plan",
			"treatment_plans",
			["id", "patient", "title", "total_kop"],
			[["TP-1", "PAT-100", "Терапия 36 зуба", "450050"]],
			[
				{
					values: {
						externalId: "TP-1",
						patientRef: "PAT-100",
						doctorRef: "DOC-1",
						title: "Терапия 36 зуба",
						diagnosisIcd10: "K02.1",
						status: "Active",
						totalPriceKopecks: 450050,
						serviceRef: "SRV-1",
						toothCode: "36",
					},
					naturalKey: "tp:1",
				},
			],
		);
		const planOutcome = await loadTreatmentPlans({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: planStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(planOutcome.created, 1);

		// [90] Счёт (*Kopecks)
		const invStage = await stageSimple(
			"unknown",
			"patient_invoices",
			["id", "patient", "total_kop"],
			[["INV-1", "PAT-100", "450050"]],
			[
				{
					values: {
						externalId: "INV-1",
						patientRef: "PAT-100",
						visitRef: "VIS-1",
						treatmentPlanRef: "TP-1",
						totalPriceKopecks: 450050,
						status: "paid",
						issuedAt: "2025-10-01",
						serviceCode: "TER-01",
						serviceName: "Лечение среднего кариеса пломбой",
					},
					naturalKey: "inv:1",
				},
			],
		);
		const invOutcome = await loadInvoices({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: invStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(invOutcome.created, 1);

		// [100] Платежи + возврат + аванс + долг (строго *Kopecks BIGINT)
		const payStage = await stageSimple(
			"payment",
			"payments",
			["id", "patient", "amount_kop", "date", "kind"],
			[
				["PAY-1", "PAT-100", "450050", "2025-10-01", "payment"],
				["PAY-2", "PAT-100", "-50000", "2025-10-02", "refund"],
				["PAY-3", "PAT-100", "100000", "2025-10-03", "opening_advance"],
				["PAY-4", "PAT-100", "25000", "2025-10-04", "opening_debt"],
			],
			[
				{
					values: {
						externalId: "PAY-1",
						patientRef: "PAT-100",
						visitRef: "VIS-1",
						invoiceRef: "INV-1",
						amountKopecks: 450050,
						signedAmountKopecks: 450050,
						method: "card",
						paidAt: "2025-10-01",
					},
					naturalKey: "pay:1",
				},
				{
					values: {
						externalId: "PAY-2",
						patientRef: "PAT-100",
						amountKopecks: 50000,
						signedAmountKopecks: -50000,
						paymentKind: "refund",
						status: "refunded",
						method: "card",
						paidAt: "2025-10-02",
					},
					naturalKey: "pay:2",
				},
				{
					values: {
						externalId: "PAY-3",
						patientRef: "PAT-100",
						amountKopecks: 100000,
						signedAmountKopecks: 100000,
						paymentKind: "opening_advance",
						method: "cash",
						paidAt: "2025-10-03",
					},
					naturalKey: "pay:3",
				},
				{
					values: {
						externalId: "PAY-4",
						patientRef: "PAT-100",
						amountKopecks: 25000,
						signedAmountKopecks: 25000,
						paymentKind: "opening_debt",
						paidAt: "2025-10-04",
					},
					naturalKey: "pay:4",
				},
			],
		);
		const payOutcome = await loadPayments({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "ident",
			rows: payStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(payOutcome.created, 4);

		// [110] Склад + Документы + DICOM снимок (потоковый SHA-256)
		const stockStage = await stageSimple(
			"unknown",
			"inventory_items",
			["id", "name", "qty"],
			[["STK-1", "Перчатки нитриловые", "100"]],
			[
				{
					values: {
						externalId: "STK-1",
						name: "Перчатки нитриловые",
						quantity: 100,
						priceKopecks: 75000,
					},
					naturalKey: "stk:1",
				},
			],
		);
		const documStage = await stageSimple(
			"document",
			"patient_documents",
			["id", "patient", "title", "kind"],
			[["DOCM-1", "PAT-100", "ИДС Терапия", "идс"]],
			[
				{
					values: {
						externalId: "DOCM-1",
						patientRef: "PAT-100",
						visitRef: "VIS-1",
						title: "ИДС Терапия",
						kind: "идс",
						issuedAt: "2025-10-01",
					},
					naturalKey: "docm:1",
				},
			],
		);
		const imgStage = await stageSimple(
			"unknown",
			"imaging_studies",
			["id", "path"],
			[["IMG-1", dicomPath]],
			[
				{
					values: {
						externalId: "IMG-1",
						storagePath: dicomPath,
						visitRef: "VIS-1",
						doctorRef: "DOC-1",
					},
					naturalKey: "img:1",
				},
			],
		);
		const [stkOut, documOut, imgOut] = await Promise.all([
			loadInventoryItems({
				runId: run.id,
				organizationId: ORG_A_ID,
				sourceSystem: "ident",
				sourceName: "ident",
				rows: stockStage.rows,
				dryRun: false,
				resolver,
			}),
			loadDocuments({
				runId: run.id,
				organizationId: ORG_A_ID,
				sourceSystem: "ident",
				sourceName: "ident",
				rows: documStage.rows,
				dryRun: false,
				resolver,
			}),
			loadImagingStudies({
				runId: run.id,
				organizationId: ORG_A_ID,
				sourceSystem: "ident",
				sourceName: "ident",
				rows: imgStage.rows,
				dryRun: false,
				resolver,
			}),
		]);
		assert.equal(stkOut.created, 1);
		assert.equal(documOut.created, 1);
		assert.equal(imgOut.created, 1);

		const studiesInDb = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(imagingStudies)
				.where(eq(imagingStudies.organizationId, ORG_A_ID)),
		);
		assert.equal(studiesInDb.length, 1);
		assert.equal(studiesInDb[0]?.bindingStatus, "matched");
		assert.match(studiesInDb[0]?.aiSummary ?? "", /^sha256=[a-f0-9]{64}$/);

		// Сверка v2 (все 8 инвариантов на живой PG18)
		const totalStagedRows =
			clinicStage.rows.length +
			docStage.rows.length +
			srvStage.rows.length +
			fgStage.rows.length +
			patStage.rows.length +
			apptStage.rows.length +
			visitStage.rows.length +
			teethStage.rows.length +
			planStage.rows.length +
			invStage.rows.length +
			payStage.rows.length +
			stockStage.rows.length +
			documStage.rows.length +
			imgStage.rows.length;

		// Нетто платежей (без начального долга): 450050 - 50000 + 100000 = 500050
		const report = await reconcileRun({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceRowsParsed: totalStagedRows,
			sourceMoneyTotalKopecks: 500050,
			dryRun: false,
		});

		assert.equal(report.balanced, true, JSON.stringify(report.checks));
		assert.equal(report.actualDbPaymentsSumKopecks, "500050");
		assert.equal(report.sourceRefundsKopecks, "50000");
		assert.equal(report.loadedAdvancesKopecks, "100000");
		assert.equal(report.loadedDebtsKopecks, "25000");
		assert.equal(report.discoveredStudiesCount, 1);
		assert.equal(report.linkedStudiesCount, 1);
		assert.equal(report.unassignedStudiesCount, 0);

		// Проверка FORCE RLS: Организация B под tx-локальной ролью без обхода RLS не видит записей Организации А
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: ["patients"] },
			async (tx) => {
				const foreignPatients = await tx.select().from(patients);
				assert.equal(foreignPatients.length, 0);
			},
		);
	});

	test("2) Оптимистический батч + Savepoint (`sp`) fallback при битой строке посередине партии", async () => {
		const run = await createWritableRun(ORG_A_ID, "batch_poison_test");

		// 3 строки, где строка 2 намеренно нарушает CHECK `appointments_check` (starts_at >= ends_at переданы напрямую или несуществующий patientId через сломанный FK?)
		// Подадим валидные услуги, но у строки #2 зададим пустой/дублирующий сбой на уровне БД: очень длинный code -> нет, text без лимита.
		// Надёжный PG CHECK: appointments с future overlap на одно кресло для `status = 'planned'`!
		// Строка 1 (2027-06-01 10:00..10:30 planned), Строка 2 (2027-06-01 10:15..10:45 planned — НЕ историческая -> 23P01 НЕ ретраится!), Строка 3 (2027-06-01 11:00..11:30 planned).
		const rowsStage = await stageRows({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceTable: "appointments",
			entityKind: "appointment",
			columns: ["id", "patient", "start", "end"],
			rows: [
				["FUT-1", "PAT-100", "2027-06-01 10:00", "2027-06-01 10:30"],
				["FUT-2", "PAT-100", "2027-06-01 10:15", "2027-06-01 10:45"],
				["FUT-3", "PAT-100", "2027-06-01 11:00", "2027-06-01 11:30"],
			],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "appointment",
				values: {
					externalId: r[0],
					patientRef: r[1],
					doctorRef: "DOC-1",
					chairName: "Кабинет 1",
					startsAt: r[2],
					endsAt: r[3],
					status: "planned",
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: () => null,
		});

		const outcome = await loadAppointments({
			runId: run.id,
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceName: "batch_poison_test",
			rows: rowsStage.rows,
			dryRun: false,
		});

		// Оптимистичный батч упал на FUT-2 (23P01 future overlap) -> откат sp -> построчный fallback сохранил FUT-1 и FUT-3, а FUT-2 в карантин!
		assert.equal(outcome.created, 2);
		assert.equal(outcome.failed, 1);

		const stagedCheck = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({
					sourceRowNumber: migrationStagingRecords.sourceRowNumber,
					status: migrationStagingRecords.status,
				})
				.from(migrationStagingRecords)
				.where(eq(migrationStagingRecords.runId, run.id)),
		);
		const byRow = new Map(
			stagedCheck.map((s) => [s.sourceRowNumber, s.status]),
		);
		assert.equal(byRow.get(2), "loaded");
		assert.equal(byRow.get(3), "quarantined");
		assert.equal(byRow.get(4), "loaded");
	});

	test("3) 3-way Delta Cutover: unchanged skip, safe source-only update, delta_conflict без перезатирания DENTE", async () => {
		const initialRun = await createWritableRun(ORG_B_ID, "delta_init");

		const initStage = await stageRows({
			runId: initialRun.id,
			organizationId: ORG_B_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: [
				["P-SAME", "Абрамов Антон", "+79110000001"],
				["P-SRC-UPD", "Борисов Борис", "+79110000002"],
				["P-CONFLICT", "Волков Виктор", "+79110000003"],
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

		const initOut = await loadPatients({
			runId: initialRun.id,
			organizationId: ORG_B_ID,
			sourceSystem: "stomx",
			sourceName: "delta_init",
			rows: initStage.rows,
			dryRun: false,
		});
		assert.equal(initOut.created, 3);

		// Врач в DENTE правит вручную пациента P-CONFLICT и сдвигает updatedAt > lastSyncedAt
		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx
				.update(patients)
				.set({
					fullName: "Волков Виктор (Ручная правка в DENTE)",
					updatedAt: new Date(Date.now() + 10_000),
				})
				.where(
					and(
						eq(patients.organizationId, ORG_B_ID),
						eq(patients.fullName, "Волков Виктор"),
					),
				);
			// И убеждаемся, что для P-SRC-UPD target.updated_at <= link.last_synced_at
			await tx
				.update(migrationEntityLinks)
				.set({ lastSyncedAt: new Date(Date.now() + 5_000) })
				.where(
					and(
						eq(migrationEntityLinks.organizationId, ORG_B_ID),
						eq(migrationEntityLinks.sourceEntityId, "id:P-SRC-UPD"),
					),
				);
		});

		const deltaRun = await createWritableRun(
			ORG_B_ID,
			"delta_weekend",
			"delta_cutover",
		);

		const deltaStage = await stageRows({
			runId: deltaRun.id,
			organizationId: ORG_B_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: [
				["P-SAME", "Абрамов Антон", "+79110000001"],
				["P-SRC-UPD", "Борисов Борис (Обновлено в StomX)", "+79110000002"],
				["P-CONFLICT", "Волков Виктор (Изменено в StomX)", "+79110000003"],
				["P-NEW", "Громов Глеб", "+79110000004"],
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

		const deltaOut = await loadPatients({
			runId: deltaRun.id,
			organizationId: ORG_B_ID,
			sourceSystem: "stomx",
			sourceName: "delta_weekend",
			rows: deltaStage.rows,
			dryRun: false,
			syncMode: "delta_cutover",
		});

		assert.equal(deltaOut.duplicates, 1); // P-SAME skipped/unchanged
		assert.equal(deltaOut.updated, 1); // P-SRC-UPD safe update
		assert.equal(deltaOut.created, 1); // P-NEW insert
		assert.equal(deltaOut.failed, 1); // P-CONFLICT -> quarantine

		const [srcUpdRow, conflictRow, qRows] = await withTenantReadCtx(
			ORG_B_ID,
			async (tx) => {
				const allPats = await tx
					.select()
					.from(patients)
					.where(eq(patients.organizationId, ORG_B_ID));
				const qs = await tx
					.select()
					.from(migrationQuarantineRecords)
					.where(
						and(
							eq(migrationQuarantineRecords.organizationId, ORG_B_ID),
							eq(migrationQuarantineRecords.runId, deltaRun.id),
							eq(migrationQuarantineRecords.fieldPath, "delta_conflict"),
						),
					);
				return [
					allPats.find((p) => p.phone === "+79110000002"),
					allPats.find((p) => p.phone === "+79110000003"),
					qs,
				] as const;
			},
		);

		assert.equal(srcUpdRow?.fullName, "Борисов Борис (Обновлено в StomX)");
		// Ручная правка DENTE не затёрта!
		assert.equal(
			conflictRow?.fullName,
			"Волков Виктор (Ручная правка в DENTE)",
		);
		assert.equal(qRows.length, 1);
		assert.equal(qRows[0]?.resolution, "open");

		// Закрываем конфликт решением "keep_dente"
		const firstConflict = qRows[0];
		assert.ok(firstConflict);
		const res = await resolveDeltaConflict({
			organizationId: ORG_B_ID,
			runId: deltaRun.id,
			quarantineId: firstConflict.id,
			resolution: "keep_dente",
			sourceSystem: "stomx",
			entityKind: "patient",
			sourceEntityId: "id:P-CONFLICT",
		});
		assert.equal(res.resolved, true);
	});

	test("4) Обратный откат 110 -> 10 сохраняет пост-миграционного пациента (retainedPatientsCount = 1)", async () => {
		const rbRun = await createWritableRun(ORG_B_ID, "rollback_run");

		const stage = await stageRows({
			runId: rbRun.id,
			organizationId: ORG_B_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: [
				["RB-DEL", "Удаляемый Пациент", "+79220000001"],
				["RB-KEEP", "Пациент С Постмиграционной Записью", "+79220000002"],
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

		const loaded = await loadPatients({
			runId: rbRun.id,
			organizationId: ORG_B_ID,
			sourceSystem: "dentalpro",
			sourceName: "rollback_run",
			rows: stage.rows,
			dryRun: false,
		});
		assert.equal(loaded.created, 2);

		// Создаём приём в новой системе уже ПОСЛЕ переноса для RB-KEEP
		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			const [keepPatient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_B_ID),
						eq(patients.phone, "+79220000002"),
					),
				);
			assert.ok(keepPatient);
			await tx.insert(appointments).values({
				organizationId: ORG_B_ID,
				patientId: keepPatient.id,
				status: "planned",
				startsAt: new Date("2027-08-10T09:00:00Z"),
				endsAt: new Date("2027-08-10T09:30:00Z"),
			});
		});

		const rbResult = await rollbackRun({
			organizationId: ORG_B_ID,
			runId: rbRun.id,
		});

		assert.equal(rbResult.status, "rolled_back");
		assert.equal(rbResult.retainedPatientsCount, 1);

		const remaining = await withTenantReadCtx(ORG_B_ID, (tx) =>
			tx
				.select({ phone: patients.phone })
				.from(patients)
				.where(eq(patients.organizationId, ORG_B_ID)),
		);
		const phones = new Set(remaining.map((p) => p.phone));
		assert.equal(phones.has("+79220000001"), false);
		assert.equal(phones.has("+79220000002"), true);
	});

	test("5) parseKopecksField конвертирует рубли в копейки строго через rublesToKopecks без IEEE-754 дрейфа", () => {
		assert.equal(parseKopecksField({ priceRub: 19.99 }, "priceKopecks", "priceRub"), 1999);
		assert.equal(parseKopecksField({ priceRub: 0.14 }, "priceKopecks", "priceRub"), 14);
		assert.equal(parseKopecksField({ priceRub: 1234.56 }, "priceKopecks", "priceRub"), 123456);
		assert.equal(
			parseKopecksField({ priceKopecks: 5000, priceRub: 19.99 }, "priceKopecks", "priceRub"),
			5000,
		);
		assert.equal(parseKopecksField({}, "priceKopecks", "priceRub"), null);
	});
});
