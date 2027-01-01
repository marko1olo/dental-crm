import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	formatEffectiveMaterialStackHint,
	resolveEffectiveMaterialStack,
} from "@dental/shared";
import { buildSplitAgentSystemPrompt } from "../../ai/harness/systemPromptBuilder.js";
import { pool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { loadAgentChatContextFromDb } from "../../routes/agent/agentChatRoutes.js";
import { registerResolvedAndBatchRoutes } from "../../routes/settingsV2/resolvedAndBatchRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { synthesizeThreeTierPlan } from "../../services/ai/threeTierPlanSynthesizer.js";
import {
	readClinicMaterialStack,
	readClinicMaterialStackLayers,
} from "../../services/settings/clinicMaterialStackService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

describe("ClinicMaterialStack PG18 + Settings v2 + ThreeTierSynthesizer + AI <turn_context>", () => {
	const ORG_EMPTY = randomUUID();
	const ORG_STACK = randomUUID();
	const ORG_FOREIGN = randomUUID();
	const BRANCH_MAIN = randomUUID();
	const BRANCH_FOREIGN = randomUUID();
	const OWNER_STACK = randomUUID();
	const DOCTOR_STACK = randomUUID();
	const DOCTOR_EMPTY = randomUUID();
	const PATIENT_EMPTY = randomUUID();
	const PATIENT_STACK = randomUUID();

	// Custom vendor-neutral catalog titles (no legacy brand names in titles!)
	const EMPTY_IMP_1 = randomUUID();
	const EMPTY_IMP_2 = randomUUID();
	const EMPTY_IMP_3 = randomUUID();
	const EMPTY_CRN_1 = randomUUID();
	const EMPTY_CRN_2 = randomUUID();

	const STACK_IMP_ECO = randomUUID();
	const STACK_IMP_OPT = randomUUID();
	const STACK_IMP_PREM = randomUUID();
	const STACK_CRN_BASE = randomUUID();
	const STACK_CRN_LAB_CUSTOM = randomUUID();
	const STACK_CRN_TOP_UNRELATED = randomUUID();

	let app: FastifyInstance;
	let ownerStackHeaders: Record<string, string>;
	let doctorStackHeaders: Record<string, string>;

	function mutHeaders(): Record<string, string> {
		return {
			...ownerStackHeaders,
			"x-idempotency-key": randomUUID(),
		};
	}

	before(async () => {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);

			await client.query(
				`INSERT INTO organizations (id, name, inn, clinic_mode)
				 VALUES
				   ($1, 'Пустая клиника День 1', '7707001100', 'solo_doctor'),
				   ($2, 'Клиника со стеком', '7707002200', 'small_clinic'),
				   ($3, 'Чужая клиника', '7707003300', 'small_clinic')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_EMPTY, ORG_STACK, ORG_FOREIGN],
			);

			await client.query(
				`INSERT INTO clinics (id, organization_id, name, timezone)
				 VALUES
				   ($1, $3, 'Филиал Центр', 'Europe/Moscow'),
				   ($2, $4, 'Чужой филиал', 'Europe/Moscow')
				 ON CONFLICT (id) DO NOTHING`,
				[BRANCH_MAIN, BRANCH_FOREIGN, ORG_STACK, ORG_FOREIGN],
			);

			await client.query(
				`INSERT INTO users (id, organization_id, email, full_name, role, phone, password_hash, is_active)
				 VALUES
				   ($1, $4, $6, 'Владелец Стек', 'owner', '+79160000101', 'hash_unused', true),
				   ($2, $4, $7, 'Врач Стек', 'doctor', '+79160000102', 'hash_unused', true),
				   ($3, $5, $8, 'Врач Пустая', 'doctor', '+79160000103', 'hash_unused', true)
				 ON CONFLICT (id) DO NOTHING`,
				[
					OWNER_STACK,
					DOCTOR_STACK,
					DOCTOR_EMPTY,
					ORG_STACK,
					ORG_EMPTY,
					`owner_${OWNER_STACK}@test.local`,
					`doc_${DOCTOR_STACK}@test.local`,
					`doc_${DOCTOR_EMPTY}@test.local`,
				],
			);

			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone, status)
				 VALUES
				   ($1, $3, 'Пациент Пустая 1', '+79161110001', 'active'),
				   ($2, $4, 'Пациент Стек 1', '+79161110002', 'active')
				 ON CONFLICT (id) DO NOTHING`,
				[PATIENT_EMPTY, PATIENT_STACK, ORG_EMPTY, ORG_STACK],
			);

			await client.query(
				`INSERT INTO service_catalog_items
				 (id, organization_id, code, title, category, specialty, price_kopecks, base_price_kopecks, duration_minutes, tax_deductible, tax_deduction_code, is_decree_458_expensive, is_active, tier_prices)
				 VALUES
				   ($1, $6, 'EI-1', 'Дентальный имплантат серия А', 'surgery', 'implantologist', 3000000, 3000000, 60, true, '02', true, true, '{"economy":2900000}'::jsonb),
				   ($2, $6, 'EI-2', 'Дентальный имплантат серия Б', 'surgery', 'implantologist', 4500000, 4500000, 60, true, '02', true, true, '{"optimum":4400000}'::jsonb),
				   ($3, $6, 'EI-3', 'Дентальный имплантат серия В', 'surgery', 'implantologist', 6500000, 6500000, 60, true, '02', true, true, '{"premium":6400000}'::jsonb),
				   ($4, $6, 'EC-1', 'Коронка базовая серия 1', 'prosthetics', 'orthopedist', 1800000, 1800000, 45, true, '01', false, true, null),
				   ($5, $6, 'EC-2', 'Коронка усиленная серия 2', 'prosthetics', 'orthopedist', 3200000, 3200000, 45, true, '01', false, true, null)
				 ON CONFLICT (id) DO NOTHING`,
				[EMPTY_IMP_1, EMPTY_IMP_2, EMPTY_IMP_3, EMPTY_CRN_1, EMPTY_CRN_2, ORG_EMPTY],
			);

			await client.query(
				`INSERT INTO service_catalog_items
				 (id, organization_id, code, title, category, specialty, price_kopecks, base_price_kopecks, duration_minutes, tax_deductible, tax_deduction_code, is_decree_458_expensive, is_active)
				 VALUES
				   ($1, $7, 'SI-1', 'Установка имплантата Альфа-Бейз', 'surgery', 'implantologist', 3100000, 3100000, 60, true, '02', true, true),
				   ($2, $7, 'SI-2', 'Установка имплантата Бета-Медиум', 'surgery', 'implantologist', 4300000, 4300000, 60, true, '02', true, true),
				   ($3, $7, 'SI-3', 'Установка имплантата Дельта-Титан', 'surgery', 'implantologist', 5800000, 5800000, 60, true, '02', true, true),
				   ($4, $7, 'SC-1', 'Коронка металлокерамическая стандарт', 'prosthetics', 'orthopedist', 2000000, 2000000, 45, true, '01', false, true),
				   ($5, $7, 'SC-2', 'Коронка из керамики НордЛаб Пресс', 'prosthetics', 'orthopedist', 4100000, 4100000, 45, true, '01', false, true),
				   ($6, $7, 'SC-3', 'Коронка индивидуальная без указанного материала', 'prosthetics', 'orthopedist', 5200000, 5200000, 45, true, '01', false, true)
				 ON CONFLICT (id) DO NOTHING`,
				[
					STACK_IMP_ECO,
					STACK_IMP_OPT,
					STACK_IMP_PREM,
					STACK_CRN_BASE,
					STACK_CRN_LAB_CUSTOM,
					STACK_CRN_TOP_UNRELATED,
					ORG_STACK,
				],
			);

			// Foreign org row with same setting key MUST never leak to ORG_STACK/ORG_EMPTY (including poisoned scope_id)
			await client.query(
				`INSERT INTO clinic_settings_v2 (organization_id, scope_type, scope_id, setting_key, value_json, value_version)
				 VALUES ($1, 'org', $1, $2, $3::jsonb, 1),
				        ($1, 'org', $4, $2, $5::jsonb, 1),
				        ($1, 'branch', $6, $2, $7::jsonb, 1),
				        ($1, 'org', $8, $2, $9::jsonb, 1)
				 ON CONFLICT (organization_id, scope_type, scope_id, setting_key) DO NOTHING`,
				[
					ORG_FOREIGN,
					CLINIC_MATERIAL_STACK_SETTING_KEY,
					JSON.stringify({ implants: { premium: "ЧУЖАЯ_СИСТЕМА_999" } }),
					ORG_STACK,
					JSON.stringify({ implants: { premium: "ОТРАВЛЕННЫЙ_ORG_999" } }),
					BRANCH_MAIN,
					JSON.stringify({ implants: { premium: "ОТРАВЛЕННЫЙ_BRANCH_999" } }),
					ORG_EMPTY,
					JSON.stringify({ implants: { premium: "ОТРАВЛЕННЫЙ_EMPTY_999" } }),
				],
			);

			await client.query("COMMIT");
		} finally {
			client.release();
		}

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_STACK, role: "clinic" }, secret, 3600);
		const ownerToken = signToken(
			{
				organizationId: ORG_STACK,
				userId: OWNER_STACK,
				role: "owner",
				clinicalRole: "owner",
			},
			secret,
			3600,
		);
		ownerStackHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: ownerToken,
			authorization: `Bearer ${ownerToken}`,
		};
		const doctorToken = signToken(
			{
				organizationId: ORG_STACK,
				userId: DOCTOR_STACK,
				role: "doctor",
				clinicalRole: "doctor",
			},
			secret,
			3600,
		);
		doctorStackHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: doctorToken,
			authorization: `Bearer ${doctorToken}`,
		};

		app = Fastify({ logger: false });
		await app.register(idempotencyPlugin);
		registerResolvedAndBatchRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);
			for (const orgId of [ORG_EMPTY, ORG_STACK, ORG_FOREIGN]) {
				await client.query(`DELETE FROM settings_audit_log WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM clinic_settings_v2 WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM doctor_clinical_style_profiles WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM service_catalog_items WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM patients WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM users WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM sync_tombstones WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM clinics WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
			}
			await client.query("COMMIT");
		} finally {
			client.release();
		}
	});

	it("1. Empty {} clinic stack + empty doctor profile stays neutral with zero extra bytes in AI <turn_context>", async () => {
		const layers = await withTenantReadCtx(ORG_EMPTY, (tx) =>
			readClinicMaterialStackLayers(tx, ORG_EMPTY),
		);
		assert.deepEqual(layers, { orgStack: null, branchStack: null });

		const hydrated = await loadAgentChatContextFromDb({
			organizationId: ORG_EMPTY,
			doctorId: DOCTOR_EMPTY,
			sessionId: undefined,
			incomingMessages: [{ role: "user", content: "Составь план" }],
			logger: app.log,
		});
		assert.equal(hydrated.doctorStylePrompt, undefined);

		const plan = await synthesizeThreeTierPlan({
			organizationId: ORG_EMPTY,
			userId: DOCTOR_EMPTY,
			runReadTx: (fn) => withTenantReadCtx(ORG_EMPTY, fn),
			request: {
				patientId: PATIENT_EMPTY,
				voiceSummary: "Имплантация и коронка на зуб 26",
				includeAiCommentary: false,
			},
		});
		assert.equal(plan.doctorStyleApplied, false);
		assert.equal(plan.styleNoteRu, null);
		const [eco, opt, prem] = plan.tiers;
		assert.equal(eco.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("EI-"))?.serviceCatalogItemId, EMPTY_IMP_1);
		assert.equal(opt.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("EI-"))?.serviceCatalogItemId, EMPTY_IMP_2);
		assert.equal(prem.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("EI-"))?.serviceCatalogItemId, EMPTY_IMP_3);
		assert.equal(eco.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("EI-"))?.unitPriceKopecks, 2900000);
		assert.equal(opt.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("EI-"))?.unitPriceKopecks, 4400000);
		assert.equal(prem.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("EI-"))?.unitPriceKopecks, 6400000);
	});

	it("2. Saves and reads ClinicMaterialStack via existing PUT /api/settings/v2/batch & GET /api/settings/v2/resolved with strict Zod + RBAC", async () => {
		const badRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: { ...mutHeaders(), "content-type": "application/json" },
			payload: {
				items: [
					{
						scopeType: "org",
						key: CLINIC_MATERIAL_STACK_SETTING_KEY,
						value: { implants: { premium: "ok", illegalKey: true } },
					},
				],
			},
		});
		assert.equal(badRes.statusCode, 400);

		const doctorForbiddenRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: {
				...doctorStackHeaders,
				"x-idempotency-key": randomUUID(),
				"content-type": "application/json",
			},
			payload: {
				items: [
					{
						scopeType: "org",
						key: CLINIC_MATERIAL_STACK_SETTING_KEY,
						value: { implants: { premium: "Несанкционированно" } },
					},
				],
			},
		});
		assert.equal(doctorForbiddenRes.statusCode, 403);

		const saveOrgRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: { ...mutHeaders(), "content-type": "application/json" },
			payload: {
				items: [
					{
						scopeType: "org",
						key: CLINIC_MATERIAL_STACK_SETTING_KEY,
						value: {
							implants: {
								economy: "Альфа-Бейз",
								optimum: "Бета-Медиум",
								premium: "Дельта-Титан",
							},
							ceramicsLab: "НордЛаб Пресс",
							sutures: "Монофиламент 5-0",
						},
					},
				],
			},
		});
		assert.equal(saveOrgRes.statusCode, 200, saveOrgRes.body);

		const saveBranchRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: { ...mutHeaders(), "content-type": "application/json" },
			payload: {
				items: [
					{
						scopeType: "branch",
						scopeId: BRANCH_MAIN,
						key: CLINIC_MATERIAL_STACK_SETTING_KEY,
						value: {
							implants: {
								premium: "Дельта-Титан",
							},
							boneGraft: "Ксенографт Филиал",
						},
					},
				],
			},
		});
		assert.equal(saveBranchRes.statusCode, 200, saveBranchRes.body);

		const getResolvedRes = await app.inject({
			method: "GET",
			url: `/api/settings/v2/resolved?branchId=${BRANCH_MAIN}&keys=${encodeURIComponent(CLINIC_MATERIAL_STACK_SETTING_KEY)}`,
			headers: ownerStackHeaders,
		});
		assert.equal(getResolvedRes.statusCode, 200, getResolvedRes.body);
		const body = getResolvedRes.json() as {
			ok: boolean;
			resolved: Record<string, { effectiveScope: string; value: { boneGraft?: string } }>;
		};
		assert.equal(body.resolved[CLINIC_MATERIAL_STACK_SETTING_KEY]?.effectiveScope, "branch");
		assert.equal(body.resolved[CLINIC_MATERIAL_STACK_SETTING_KEY]?.value.boneGraft, "Ксенографт Филиал");
	});

	it("3. Picks custom implant & ceramicsLab from ClinicMaterialStack without hardcoded brand regexes, isolates foreign org/branch under FORCE RLS, and locks KV staticPrefix", async () => {
		const plan = await synthesizeThreeTierPlan({
			organizationId: ORG_STACK,
			clinicId: BRANCH_MAIN,
			userId: DOCTOR_STACK,
			runReadTx: (fn) => withTenantReadCtx(ORG_STACK, fn),
			request: {
				patientId: PATIENT_STACK,
				voiceSummary: "Имплантация и коронка на зуб 26",
				includeAiCommentary: false,
			},
		});

		assert.equal(plan.doctorStyleApplied, true);
		assert.ok(plan.styleNoteRu?.includes("Учтён стек материалов клиники:"));
		const [eco, opt, prem] = plan.tiers;
		assert.equal(eco.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("SI-"))?.serviceCatalogItemId, STACK_IMP_ECO);
		assert.equal(opt.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("SI-"))?.serviceCatalogItemId, STACK_IMP_OPT);
		assert.equal(prem.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("SI-"))?.serviceCatalogItemId, STACK_IMP_PREM);
		// STACK_CRN_LAB_CUSTOM ("НордЛаб Пресс") MUST beat higher-priced unrelated STACK_CRN_TOP_UNRELATED in premium!
		assert.equal(prem.stages.flatMap((s) => s.items).find((i) => i.serviceCode.startsWith("SC-"))?.serviceCatalogItemId, STACK_CRN_LAB_CUSTOM);

		// Foreign org & foreign branch MUST NOT leak under PG18 unprivileged FORCE RLS role
		const foreignChecked = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_STACK, selectTables: ["clinic_settings_v2", "clinics"] },
			async (tx) => {
				const roleInfo = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleInfo.rows[0], { rolsuper: false, rolbypassrls: false });
				return readClinicMaterialStackLayers(tx, ORG_STACK, BRANCH_FOREIGN);
			},
		);
		assert.equal(foreignChecked.orgStack?.implants?.premium, "Дельта-Титан");
		assert.equal(foreignChecked.branchStack, null);

		// Direct organizationId isolation check via readClinicMaterialStack (kills org filter mutation)
		const orgStackOnly = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_STACK, selectTables: ["clinic_settings_v2", "clinics"] },
			(tx) => readClinicMaterialStack(tx, ORG_STACK, null),
		);
		assert.equal(orgStackOnly?.implants?.premium, "Дельта-Титан");

		const wrongOrgCheck = await withTenantReadCtx(ORG_STACK, async (tx) => {
			await tx.execute(sql`SELECT set_config('app.superuser_bypass', 'on', true)`);
			return readClinicMaterialStackLayers(tx, ORG_STACK, BRANCH_MAIN);
		});
		assert.equal(
			wrongOrgCheck.orgStack?.implants?.premium,
			"Дельта-Титан",
			"Poisoned ORG_FOREIGN row with scope_id=ORG_STACK must never override ORG_STACK under superuser_bypass",
		);
		assert.equal(
			wrongOrgCheck.branchStack?.implants?.premium,
			"Дельта-Титан",
			"Poisoned ORG_FOREIGN row with scope_id=BRANCH_MAIN must never override BRANCH_MAIN under superuser_bypass",
		);
		assert.equal(wrongOrgCheck.branchStack?.boneGraft, "Ксенографт Филиал");

		const foreignReadUnderBypass = await withTenantReadCtx(ORG_FOREIGN, async (tx) => {
			await tx.execute(sql`SELECT set_config('app.superuser_bypass', 'on', true)`);
			return readClinicMaterialStackLayers(tx, ORG_EMPTY, null);
		});
		assert.deepEqual(
			foreignReadUnderBypass,
			{ orgStack: null, branchStack: null },
			"ORG_EMPTY query must never return poisoned ORG_FOREIGN row with scope_id=ORG_EMPTY even with superuser_bypass",
		);

		// AI <turn_context> carries material stack strictly in dynamicContext while staticPrefix stays byte-locked
		const hydrated = await loadAgentChatContextFromDb({
			organizationId: ORG_STACK,
			clinicId: BRANCH_MAIN,
			doctorId: DOCTOR_STACK,
			sessionId: undefined,
			incomingMessages: [{ role: "user", content: "Составь план" }],
			logger: app.log,
		});
		assert.ok(hydrated.doctorStylePrompt?.includes("Дельта-Титан"));
		assert.ok(hydrated.doctorStylePrompt?.includes("НордЛаб Пресс"));
		assert.ok(hydrated.doctorStylePrompt?.includes("Ксенографт Филиал"));

		const promptWithoutStack = buildSplitAgentSystemPrompt("web_browser", { organizationId: ORG_EMPTY });
		const promptWithStack = buildSplitAgentSystemPrompt(
			"web_browser",
			{ organizationId: ORG_STACK },
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			"agent",
			hydrated.doctorStylePrompt,
		);
		assert.equal(promptWithoutStack.staticPrefix, promptWithStack.staticPrefix);
		assert.equal(promptWithoutStack.dynamicContext.includes("Рабочий стек материалов"), false);
		assert.equal(promptWithStack.dynamicContext.includes("Дельта-Титан"), true);
	});

	it("4. Corrupted JSON in clinic_settings_v2 logs a warning and falls back cleanly to null without breaking synthesizeThreeTierPlan", async () => {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);
			await client.query(
				`INSERT INTO clinic_settings_v2 (organization_id, scope_type, scope_id, setting_key, value_json, value_version)
				 VALUES ($1, 'org', $1, $2, '{"implants":{"unknown":123},"badField":true}'::jsonb, 1)
				 ON CONFLICT (organization_id, scope_type, scope_id, setting_key)
				 DO UPDATE SET value_json = EXCLUDED.value_json`,
				[ORG_EMPTY, CLINIC_MATERIAL_STACK_SETTING_KEY],
			);
			await client.query("COMMIT");
		} finally {
			client.release();
		}

		const layers = await withTenantReadCtx(ORG_EMPTY, (tx) =>
			readClinicMaterialStackLayers(tx, ORG_EMPTY),
		);
		assert.equal(layers.orgStack, null);

		const resolved = resolveEffectiveMaterialStack({
			orgStack: layers.orgStack,
			branchStack: layers.branchStack,
			doctorStyle: null,
		});
		assert.equal(formatEffectiveMaterialStackHint(resolved), "");

		const plan = await synthesizeThreeTierPlan({
			organizationId: ORG_EMPTY,
			userId: DOCTOR_EMPTY,
			runReadTx: (fn) => withTenantReadCtx(ORG_EMPTY, fn),
			request: {
				patientId: PATIENT_EMPTY,
				voiceSummary: "Имплантация зуба 26",
				includeAiCommentary: false,
			},
		});
		assert.equal(plan.ok, true);
		assert.equal(plan.doctorStyleApplied, false);
		assert.equal(plan.tiers[2].stages.flatMap((s) => s.items)[0]?.serviceCatalogItemId, EMPTY_IMP_3);
	});
});
