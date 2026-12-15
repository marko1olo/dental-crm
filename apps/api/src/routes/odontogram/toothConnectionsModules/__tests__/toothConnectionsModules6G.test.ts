import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { withTenantReadCtx } from "../../../../db/rls.js";
import { createApiLogger } from "../../../../observability/logger.js";
import {
	organizations,
	patients,
	toothStates,
	users,
	visitDiaries,
	visits,
} from "../../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../../tests/support/fixtureOrganizations.js";
import {
	extractExternalWorkFlag,
	fetchToothConnectionsAndTimeline,
	formatPlanStatusRu,
	formatProcedureStatusRu,
	formatToothStateLabel,
	formatToothStateTransition,
	isToothReferenced,
	resolvePlanItemServiceTitle,
} from "../../toothConnectionsBuilder.js";
import { fetchToothStateAndDiariesInTx } from "../toothConnectionsClinicalRepo.js";
import {
	formatLabMaterialRu,
	formatLabStatusRu,
	formatLabWorkTypeRu,
	formatModalityRu,
	resolveWarrantyItemToothMatch,
} from "../toothConnectionsMediaLabFormatters.pure.js";

const FIXTURE = "toothConnectionsModules6G";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const PATIENT_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const VISIT_ID = fixtureUuid(FIXTURE, 4);
const DIARY_ID = fixtureUuid(FIXTURE, 5);

describe("toothConnectionsModules 6G: pure formatters & PG18 repo under STRICT_TENANT_DB_TRAP", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Tooth Connections Modules 6G Clinic",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Доктор Ветров Павел",
				email: "vetrov.tc6g@dente.local",
				role: "doctor",
				passwordHash: "synthetic-hash-6g",
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Ковалёв Сергей Иванович",
				phone: "+79000001122",
			});
			await tx.insert(toothStates).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				toothNumber: 26,
				state: "caries+pulpitis",
				surfaces: ["O", "M"],
				notes: JSON.stringify({
					canals: [{ canalName: "Небный", workingLengthMm: 21 }],
					isExternalWork: false,
				}),
			});
			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "signed",
			});
			await tx.insert(visitDiaries).values({
				id: DIARY_ID,
				organizationId: ORG_ID,
				visitId: VISIT_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				diagnosisTooth: "25-27",
				diagnosisIcd10: "K04.0",
				treatmentDescription: "Эндодонтическая обработка",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("isToothReferenced matches single, comma-separated, and FDI ranges without false positives", () => {
		assert.equal(isToothReferenced("16", 16), true);
		assert.equal(isToothReferenced("15, 16, 17", 16), true);
		assert.equal(isToothReferenced("14–18", 16), true);
		assert.equal(isToothReferenced("зуб 26", 26), true);
		assert.equal(isToothReferenced("116", 16), false);
		assert.equal(isToothReferenced("16-18", 26), false);
		assert.equal(isToothReferenced("", 16), false);
		assert.equal(isToothReferenced(null, 16), false);
	});

	test("tooth state, procedure, plan, and lab Russian formatters produce clean clinical labels", () => {
		assert.equal(formatToothStateLabel("caries+pulpitis"), "кариес + пульпит");
		assert.equal(
			formatToothStateTransition("caries", "filled", "композит"),
			"Статус зуба: кариес → пломба / пролечен (композит)",
		);
		assert.equal(formatProcedureStatusRu("completed"), "Выполнена");
		assert.equal(formatProcedureStatusRu(null), "Запланирована");
		assert.equal(formatPlanStatusRu("approved"), "Утверждён");
		assert.equal(formatLabMaterialRu("zirconia"), "Диоксид циркония");
		assert.equal(formatLabWorkTypeRu("zirconia_crown"), "Коронка");
		assert.equal(formatLabStatusRu("unknown_status"), "В работе");
		assert.equal(formatModalityRu("cbct", null), "3D КТ (КЛКТ)");
		assert.equal(formatModalityRu("optg", null), "Панорамный снимок ОПТГ");
	});

	test("resolvePlanItemServiceTitle suppresses opaque machine IDs and falls back cleanly", () => {
		assert.equal(
			resolvePlanItemServiceTitle({
				itemName: "srv_abcdef123456",
				catalogTitle: "Восстановление культи зуба",
				priceId: null,
			}),
			"Восстановление культи зуба",
		);
		assert.equal(
			resolvePlanItemServiceTitle({
				itemName: "11111111-1111-4111-8111-111111111111",
				catalogTitle: null,
				priceId: "code-1::Профгигиена полости рта",
			}),
			"Профгигиена полости рта",
		);
		assert.equal(
			resolvePlanItemServiceTitle({
				itemName: null,
				catalogTitle: null,
				priceId: "11111111-1111-4111-8111-111111111111",
			}),
			"Услуга по плану лечения",
		);
	});

	test("extractExternalWorkFlag and resolveWarrantyItemToothMatch handle valid & malformed inputs", () => {
		assert.equal(extractExternalWorkFlag({ isExternalWork: true }, null), true);
		assert.equal(
			extractExternalWorkFlag(null, JSON.stringify({ externalWork: true })),
			true,
		);
		assert.equal(extractExternalWorkFlag(null, "{broken json"), false);
		assert.equal(
			resolveWarrantyItemToothMatch([{ toothNumber: 26 }, { toothFdi: "14-16" }], 15),
			true,
		);
		assert.equal(resolveWarrantyItemToothMatch([{ toothNumber: 36 }], 26), false);
		assert.equal(resolveWarrantyItemToothMatch("not-array", 26), false);
	});

	test("PG18 repo & facade execute strictly inside TenantDb TX under DENTE_STRICT_TENANT_DB_TRAP=1", async () => {
		const testLogger = createApiLogger("toothConnectionsModules6G");
		const repoRes = await withTenantReadCtx(ORG_ID, (tx) =>
			fetchToothStateAndDiariesInTx(tx, ORG_ID, PATIENT_ID, 26, 50, testLogger),
		);
		assert.equal(repoRes.currentStateRu, "кариес + пульпит");
		assert.deepEqual(repoRes.currentSurfaces, ["O", "M"]);
		assert.equal(repoRes.connectedDiaries.length, 1);
		assert.equal(repoRes.connectedDiaries[0]?.diagnosisIcd10, "K04.0");

		const facadeRes = await fetchToothConnectionsAndTimeline(ORG_ID, PATIENT_ID, 26);
		assert.equal(facadeRes.toothNumber, 26);
		assert.equal(facadeRes.summary.visitsCount, 1);
		assert.ok(
			facadeRes.events.some(
				(e) => e.type === "state_change" && e.description.includes("Небный: 21 мм"),
			),
		);
	});
});
