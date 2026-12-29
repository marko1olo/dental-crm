import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	generateUuidV7,
} from "@dental/shared";
import {
	appointments,
	chairs,
	clinicSettingsV2,
	clinics,
	organizations,
	patients,
	users,
	visits,
} from "../../db/schema.js";
import { registerBatchDeductionRoutes } from "../../routes/inventory/writeOffModules/writeOffBatchDeduction.js";
import { registerVisitConsumablesRoutes } from "../../routes/visits/visitConsumablesRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { resolveVisitBranchClinicId } from "../../services/treatmentConsumables/surgeryWriteoffService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE_NS = `visitBranchStack_${Date.now().toString(36)}`;
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const BRANCH_A_ID = fixtureUuid(FIXTURE_NS, 11);
const FOREIGN_BRANCH_ID = fixtureUuid(FIXTURE_NS, 12);
const CHAIR_A_ID = fixtureUuid(FIXTURE_NS, 21);
const USER_ID = fixtureUuid(FIXTURE_NS, 31);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 41);
const APPT_BRANCH_ID = fixtureUuid(FIXTURE_NS, 51);
const VISIT_BRANCH_ID = fixtureUuid(FIXTURE_NS, 61);
const VISIT_NO_APPT_ID = fixtureUuid(FIXTURE_NS, 62);
const SESSION_ID = randomUUID();

interface DeductionItemJson {
	itemName?: unknown;
	name?: unknown;
}

function extractDeductedItemNames(body: unknown): string[] {
	if (!body || typeof body !== "object") return [];
	const maybeDeducted = Reflect.get(body, "deductedItems");
	const maybeItems = Reflect.get(body, "items");
	const list = Array.isArray(maybeDeducted)
		? maybeDeducted
		: Array.isArray(maybeItems)
			? maybeItems
			: [];
	return list
		.filter((entry): entry is DeductionItemJson => Boolean(entry && typeof entry === "object"))
		.map((entry) =>
			typeof entry.itemName === "string"
				? entry.itemName
				: typeof entry.name === "string"
					? entry.name
					: "",
		)
		.filter(Boolean);
}

describe("Multi-branch clinic_material_stack forwarding in surgery write-offs (PG18)", () => {
	let app: FastifyInstance;
	let headers: Record<string, string>;

	before(async () => {
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Сеть Тест Филиальный Стек",
				inn: "7701001122",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: BRANCH_A_ID,
				organizationId: ORG_ID,
				name: "Филиал А",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_A_ID,
				organizationId: ORG_ID,
				clinicId: BRANCH_A_ID,
				name: "Кресло 1 Филиал А",
			});
			await tx.insert(users).values({
				id: USER_ID,
				organizationId: ORG_ID,
				fullName: "Хирург Тест Филиал",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
				currentSessionId: SESSION_ID,
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Филиального Стека",
				phone: "+79990001234",
			});
			await tx.insert(appointments).values({
				id: APPT_BRANCH_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorUserId: USER_ID,
				chairId: CHAIR_A_ID,
				status: "in_treatment",
				startsAt: new Date("2026-12-29T09:00:00.000Z"),
				endsAt: new Date("2026-12-29T10:00:00.000Z"),
			});
			await tx.insert(visits).values([
				{
					id: VISIT_BRANCH_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					appointmentId: APPT_BRANCH_ID,
					status: "draft",
				},
				{
					id: VISIT_NO_APPT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					appointmentId: null,
					status: "draft",
				},
			]);
			await tx.insert(clinicSettingsV2).values([
				{
					organizationId: ORG_ID,
					scopeType: "org",
					scopeId: ORG_ID,
					settingKey: CLINIC_MATERIAL_STACK_SETTING_KEY,
					valueJson: { sutures: "Полиглактин 4-0" },
					valueVersion: 1,
				},
				{
					organizationId: ORG_ID,
					scopeType: "branch",
					scopeId: BRANCH_A_ID,
					settingKey: CLINIC_MATERIAL_STACK_SETTING_KEY,
					valueJson: { sutures: "Полипропилен 6-0" },
					valueVersion: 1,
				},
			]);
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: FOREIGN_ORG_ID,
				name: "Чужая Клиника",
				inn: "7709991122",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: FOREIGN_BRANCH_ID,
				organizationId: FOREIGN_ORG_ID,
				name: "Чужой Филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(clinicSettingsV2).values({
				organizationId: FOREIGN_ORG_ID,
				scopeType: "branch",
				scopeId: FOREIGN_BRANCH_ID,
				settingKey: CLINIC_MATERIAL_STACK_SETTING_KEY,
				valueJson: { sutures: "ПГА 4-0" },
				valueVersion: 1,
			});
		});

		invalidateStaffSessionCache(USER_ID, ORG_ID);
		const secret = authTokenSecret();
		headers = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, secret),
			[STAFF_TOKEN_HEADER]: signToken(
				{
					userId: USER_ID,
					organizationId: ORG_ID,
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					sessionId: SESSION_ID,
				},
				secret,
			),
			"content-type": "application/json",
		};

		app = await createIdempotentTenantTestApp();
		registerVisitConsumablesRoutes(app);
		await registerBatchDeductionRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(USER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
	});

	test("resolveVisitBranchClinicId returns chair branch clinicId strictly within organization", async () => {
		const branchId = await withFixtureTenant(ORG_ID, (tx) =>
			resolveVisitBranchClinicId(tx, ORG_ID, VISIT_BRANCH_ID),
		);
		assert.equal(branchId, BRANCH_A_ID);

		const noApptBranch = await withFixtureTenant(ORG_ID, (tx) =>
			resolveVisitBranchClinicId(tx, ORG_ID, VISIT_NO_APPT_ID),
		);
		assert.equal(noApptBranch, null);

		const foreignLookup = await withFixtureTenant(ORG_ID, (tx) =>
			resolveVisitBranchClinicId(tx, FOREIGN_ORG_ID, VISIT_BRANCH_ID),
		);
		assert.equal(foreignLookup, null);
	});

	test("POST /api/visits/:visitId/consumables (surgery) applies branch stack from visit chair, falling back to org stack when unlinked", async () => {
		const branchRes = await app.inject({
			method: "POST",
			url: `/api/visits/${VISIT_BRANCH_ID}/consumables`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { bundleType: "surgery" },
		});
		assert.equal(branchRes.statusCode, 200, branchRes.body);
		const branchNames = extractDeductedItemNames(branchRes.json());
		assert.ok(
			branchNames.some((n) => n.toLowerCase().includes("полипропилен 6-0")),
			`Expected branch suture полипропилен 6-0, got: ${JSON.stringify(branchNames)}`,
		);

		const orgFallbackRes = await app.inject({
			method: "POST",
			url: `/api/visits/${VISIT_NO_APPT_ID}/consumables`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { bundleType: "surgery" },
		});
		assert.equal(orgFallbackRes.statusCode, 200, orgFallbackRes.body);
		const orgNames = extractDeductedItemNames(orgFallbackRes.json());
		assert.ok(
			orgNames.some((n) => n.toLowerCase().includes("полиглактин 4-0")),
			`Expected org fallback suture полиглактин 4-0, got: ${JSON.stringify(orgNames)}`,
		);
	});

	test("POST /quick-writeoff-surgery resolves branch via visitId, allows own clinicId, falls back to org without ids, and ignores foreign clinicId", async () => {
		const byVisitRes = await app.inject({
			method: "POST",
			url: "/quick-writeoff-surgery",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { visitId: VISIT_BRANCH_ID, category: "extraction" },
		});
		assert.equal(byVisitRes.statusCode, 200, byVisitRes.body);
		const byVisitNames = extractDeductedItemNames(byVisitRes.json());
		assert.ok(
			byVisitNames.some((n) => n.toLowerCase().includes("полипропилен 6-0")),
			`Expected branch suture полипропилен 6-0 via visitId, got: ${JSON.stringify(byVisitNames)}`,
		);

		const byOwnClinicRes = await app.inject({
			method: "POST",
			url: "/quick-writeoff-surgery",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { clinicId: BRANCH_A_ID, category: "extraction" },
		});
		assert.equal(byOwnClinicRes.statusCode, 200, byOwnClinicRes.body);
		const byOwnClinicNames = extractDeductedItemNames(byOwnClinicRes.json());
		assert.ok(
			byOwnClinicNames.some((n) => n.toLowerCase().includes("полипропилен 6-0")),
			`Expected branch suture полипропилен 6-0 via own clinicId, got: ${JSON.stringify(byOwnClinicNames)}`,
		);

		const foreignClinicRes = await app.inject({
			method: "POST",
			url: "/quick-writeoff-surgery",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { clinicId: FOREIGN_BRANCH_ID, category: "extraction" },
		});
		assert.equal(foreignClinicRes.statusCode, 200, foreignClinicRes.body);
		const foreignNames = extractDeductedItemNames(foreignClinicRes.json());
		assert.equal(
			foreignNames.some((n) => n.toLowerCase().includes("пга 4-0")),
			false,
			"Foreign branch stack must NEVER leak",
		);
		assert.ok(
			foreignNames.some((n) => n.toLowerCase().includes("полиглактин 4-0")),
			`Expected org fallback suture полиглактин 4-0 when foreign clinicId ignored, got: ${JSON.stringify(foreignNames)}`,
		);
	});
});
