import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
	clinicConfigBundleV2Schema,
	configAuditSnapshotSchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	chairs,
	clinicalAuditLogs,
	clinicEncryptedSecrets,
	clinics,
	clinicSettingsV2,
	idempotencyKeys,
	organizations,
	patients,
	settingsAuditLog,
	users,
} from "../../db/schema.js";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { registerAuditRoutes } from "../../routes/audit.js";
import { registerSettingsV2Routes } from "../../routes/settingsV2/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	applySettingsBatchUpdate,
	resolveEffectiveSettings,
} from "../../services/settings/clinicSettingsEngine.js";
import {
	applyConfigBundleInTx,
	ConfigBundleValidationError,
} from "../../services/settings/configBundleService.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "waveS5bS6SettingsConfigBundle";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const CLINIC_A1_ID = fixtureUuid(NS, 11);
const CLINIC_A2_ID = fixtureUuid(NS, 12);
const CLINIC_B1_ID = fixtureUuid(NS, 13);

const OWNER_A_ID = fixtureUuid(NS, 21);
const DOCTOR_A_ID = fixtureUuid(NS, 22);
const ADMIN_A_ID = fixtureUuid(NS, 23);
const OWNER_B_ID = fixtureUuid(NS, 24);

const SESSION_OWNER_A_ID = fixtureUuid(NS, 31);
const SESSION_DOCTOR_A_ID = fixtureUuid(NS, 32);
const SESSION_ADMIN_A_ID = fixtureUuid(NS, 33);
const SESSION_OWNER_B_ID = fixtureUuid(NS, 34);

const CHAIR_A1_ID = fixtureUuid(NS, 41);
const PATIENT_A_ID = fixtureUuid(NS, 51);

const SECRET_TOKEN_PLAINTEXT = "tg-bot-super-secret-value-99887766";
const WEBHOOK_SECRET_PLAINTEXT = "sber-webhook-secret-must-never-leak";
const PASSWORD_HASH_PLAINTEXT = "pbkdf2:salt:super-secret-password-hash";

const exportResponseSchema = z.object({
	ok: z.literal(true),
	bundle: clinicConfigBundleV2Schema,
});

const diffEntrySchema = z.object({
	key: z.string(),
	titleRu: z.string(),
	section: z.string(),
	subsection: z.string(),
	riskLevel: z.enum(["safe", "critical"]),
	currentValue: z.unknown(),
	nextValue: z.unknown(),
});

const previewDiffResponseSchema = z.object({
	ok: z.literal(true),
	targetScope: z.enum(["org", "branch"]),
	targetClinicId: z.string().uuid().nullable(),
	targetBranchName: z.string().nullable(),
	sourceBundle: clinicConfigBundleV2Schema,
	added: z.array(diffEntrySchema),
	changed: z.array(diffEntrySchema),
	unchanged: z.array(
		z.object({
			key: z.string(),
			titleRu: z.string(),
			section: z.string(),
			value: z.unknown(),
		}),
	),
	skippedProtectedKeys: z.array(
		z.object({
			key: z.string(),
			titleRu: z.string(),
			reasonRu: z.string(),
		}),
	),
	requiredSecretKeys: z.array(z.string()),
	roleMatrixChanged: z.boolean(),
});

const applyResponseSchema = z.object({
	ok: z.literal(true),
	batchId: z.string().uuid().nullable(),
	targetScope: z.enum(["org", "branch"]),
	targetClinicId: z.string().uuid().nullable(),
	appliedCount: z.number().int().nonnegative(),
	appliedKeys: z.array(z.string()),
	roleMatrixUpdated: z.boolean(),
	skippedProtectedKeys: z.array(
		z.object({
			key: z.string(),
			titleRu: z.string(),
			reasonRu: z.string(),
		}),
	),
	summaryLineRu: z.string().nullable().optional(),
	auditSnapshot: configAuditSnapshotSchema.nullable().optional(),
});

const auditSnapshotsListSchema = z.object({
	ok: z.literal(true),
	snapshots: z.array(configAuditSnapshotSchema),
});

const auditSnapshotExportSchema = z.object({
	ok: z.literal(true),
	format: z.enum(["json", "markdown"]),
	fileName: z.string(),
	content: z.string().optional(),
	snapshot: configAuditSnapshotSchema,
});

function bearerHeaders(
	token: string,
	idempotencyKey?: string,
): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

describe("Wave S5-B + S6: Config-as-Code & Branch Clone (PG18 + routeFactories)", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let doctorAToken = "";
	let adminAToken = "";
	let ownerBToken = "";
	let prevEncryptionKey: string | undefined;

	before(async () => {
		prevEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
		process.env.CLINIC_ENCRYPTION_KEY = "s6-config-bundle-test-key-32byte";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		registerSettingsV2Routes(app);
		await registerAuditRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A_ID,
					name: "Сеть клиник Сакура",
					passwordHash: PASSWORD_HASH_PLAINTEXT,
					sberbankWebhookSecret: WEBHOOK_SECRET_PLAINTEXT,
					clinicMode: "network_clinic",
					workspaceFeatureFlags: {
						roleMatrixOverrides: {
							doctor: {
								"clinical.records.write": "full",
							},
						},
					},
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Сеть клиник Сакура",
						passwordHash: PASSWORD_HASH_PLAINTEXT,
						sberbankWebhookSecret: WEBHOOK_SECRET_PLAINTEXT,
						clinicMode: "network_clinic",
						workspaceFeatureFlags: {
							roleMatrixOverrides: {
								doctor: {
									"clinical.records.write": "full",
								},
							},
						},
					},
				});
			await tx.insert(clinics).values([
				{
					id: CLINIC_A1_ID,
					organizationId: ORG_A_ID,
					name: "Филиал Эталон",
					timezone: "Europe/Moscow",
				},
				{
					id: CLINIC_A2_ID,
					organizationId: ORG_A_ID,
					name: "Филиал Новый",
					timezone: "Europe/Moscow",
				},
			]);
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A_ID,
						organizationId: ORG_A_ID,
						email: "owner@s6.local",
						fullName: "Владелец Системы",
						role: "owner",
						isActive: true,
					},
					{
						id: DOCTOR_A_ID,
						organizationId: ORG_A_ID,
						email: "doctor@s6.local",
						fullName: "Врач Терапевт",
						role: "doctor",
						isActive: true,
					},
					{
						id: ADMIN_A_ID,
						organizationId: ORG_A_ID,
						email: "admin@s6.local",
						fullName: "Администратор Клиники",
						role: "admin",
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx.insert(chairs).values({
				id: CHAIR_A1_ID,
				organizationId: ORG_A_ID,
				clinicId: CLINIC_A1_ID,
				name: "Кабинет 1 (Терапия)",
				specializations: "therapist",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_A_ID,
				organizationId: ORG_A_ID,
				fullName: "Секретный Пациент Иванов",
				phone: "+79995554433",
			});

			await upsertClinicSecret({
				organizationId: ORG_A_ID,
				scopeType: "org",
				scopeId: ORG_A_ID,
				secretKey: "integrations.telegram.bot_token",
				providerGroup: "messengers",
				plaintextValue: SECRET_TOKEN_PLAINTEXT,
				actorUserId: OWNER_A_ID,
				tx,
			});

			await applySettingsBatchUpdate({
				organizationId: ORG_A_ID,
				items: [
					{
						scopeType: "branch",
						scopeId: CLINIC_A1_ID,
						key: "schedule.workday.start_time",
						value: "08:00",
					},
					{
						scopeType: "branch",
						scopeId: CLINIC_A1_ID,
						key: "schedule.workday.end_time",
						value: "21:30",
					},
					{
						scopeType: "branch",
						scopeId: CLINIC_A2_ID,
						key: "schedule.workday.start_time",
						value: "10:00",
					},
					{
						scopeType: "org",
						scopeId: ORG_A_ID,
						key: "finance.cashbox.enable_family_wallet",
						value: false,
					},
				],
				changeSource: "ui",
				actorUserId: OWNER_A_ID,
				actorDisplayName: "Владелец Системы",
				tx,
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: "Чужая Клиника Бета",
					clinicMode: "small_clinic",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Чужая Клиника Бета",
						clinicMode: "small_clinic",
					},
				});
			await tx.insert(clinics).values({
				id: CLINIC_B1_ID,
				organizationId: ORG_B_ID,
				name: "Чужой Филиал",
				timezone: "Europe/Moscow",
			});
			await tx
				.insert(users)
				.values({
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					email: "owner-b@s6.local",
					fullName: "Владелец Бета",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const sOwnerA = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: OWNER_A_ID, fullName: "Владелец Системы", role: "owner" },
			sessionId: SESSION_OWNER_A_ID,
		});
		const sDoctorA = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: DOCTOR_A_ID, fullName: "Врач Терапевт", role: "doctor" },
			sessionId: SESSION_DOCTOR_A_ID,
		});
		const sAdminA = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: ADMIN_A_ID, fullName: "Администратор Клиники", role: "admin" },
			sessionId: SESSION_ADMIN_A_ID,
		});
		const sOwnerB = await issueStaffSession({
			organizationId: ORG_B_ID,
			user: { id: OWNER_B_ID, fullName: "Владелец Бета", role: "owner" },
			sessionId: SESSION_OWNER_B_ID,
		});

		ownerAToken = sOwnerA.staffToken;
		doctorAToken = sDoctorA.staffToken;
		adminAToken = sAdminA.staffToken;
		ownerBToken = sOwnerB.staffToken;
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		if (prevEncryptionKey === undefined) {
			delete process.env.CLINIC_ENCRYPTION_KEY;
		} else {
			process.env.CLINIC_ENCRYPTION_KEY = prevEncryptionKey;
		}
	});

	test("1. RBAC 403 для doctor и admin + кросс-тенантная изоляция филиалов", async () => {
		for (const token of [doctorAToken, adminAToken]) {
			const resExport = await app.inject({
				method: "GET",
				url: "/api/settings/v2/config-bundle/export",
				headers: bearerHeaders(token),
			});
			assert.equal(resExport.statusCode, 403);

			const resDiff = await app.inject({
				method: "POST",
				url: "/api/settings/v2/config-bundle/preview-diff",
				headers: bearerHeaders(token),
				payload: { sourceClinicId: CLINIC_A1_ID, targetClinicId: CLINIC_A2_ID },
			});
			assert.equal(resDiff.statusCode, 403);

			const resApply = await app.inject({
				method: "POST",
				url: "/api/settings/v2/config-bundle/apply",
				headers: bearerHeaders(token, crypto.randomUUID()),
				payload: {
					targetClinicId: CLINIC_A2_ID,
					selectedKeys: ["schedule.workday.start_time"],
					bundle: {
						schemaVersion: 2,
						exportedAt: new Date().toISOString(),
						sourceOrganizationName: "X",
						sourceBranchName: null,
						scope: "org",
						settings: { "schedule.workday.start_time": "08:00" },
						requiredSecretKeys: [],
					},
				},
			});
			assert.equal(resApply.statusCode, 403);
		}

		// Чужой филиал из ORG_B недоступен из ORG_A (404)
		const crossExport = await app.inject({
			method: "GET",
			url: `/api/settings/v2/config-bundle/export?clinicId=${CLINIC_B1_ID}`,
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(crossExport.statusCode, 404);

		// И наоборот из ORG_B недоступен филиал ORG_A
		const crossExportReverse = await app.inject({
			method: "GET",
			url: `/api/settings/v2/config-bundle/export?clinicId=${CLINIC_A1_ID}`,
			headers: bearerHeaders(ownerBToken),
		});
		assert.equal(crossExportReverse.statusCode, 404);
	});

	test("2. Экспорт конфигурации не допускает утечки секретов, хэшей паролей и ПДн пациентов", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/settings/v2/config-bundle/export?clinicId=${CLINIC_A1_ID}`,
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(res.statusCode, 200);
		const rawText = res.body;

		assert.equal(rawText.includes(SECRET_TOKEN_PLAINTEXT), false);
		assert.equal(rawText.includes(WEBHOOK_SECRET_PLAINTEXT), false);
		assert.equal(rawText.includes(PASSWORD_HASH_PLAINTEXT), false);
		assert.equal(rawText.includes("Секретный Пациент"), false);
		assert.equal(rawText.includes("+79995554433"), false);

		const parsed = exportResponseSchema.safeParse(res.json());
		assert.equal(parsed.success, true, "Export payload must satisfy strict clinicConfigBundleV2Schema");
		if (!parsed.success) return;

		const { bundle } = parsed.data;
		assert.equal(bundle.scope, "branch");
		assert.equal(bundle.sourceBranchName, "Филиал Эталон");
		assert.equal(bundle.settings["schedule.workday.start_time"], "08:00");
		assert.equal(bundle.settings["schedule.workday.end_time"], "21:30");
		assert.equal("integrations.telegram.bot_token" in bundle.settings, false);
		assert.ok(bundle.requiredSecretKeys.includes("integrations.telegram.bot_token"));
		assert.ok(bundle.chairs?.some((c) => c.name === "Кабинет 1 (Терапия)"));
	});

	test("3. Preview Diff выполняется в READ ONLY без записи в БД и фильтрует защищённые ключи", async () => {
		const auditBefore = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ id: settingsAuditLog.id })
				.from(settingsAuditLog)
				.where(eq(settingsAuditLog.organizationId, ORG_A_ID)),
		);

		// Strict Zod check rejects extra properties
		const badRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/config-bundle/preview-diff",
			headers: bearerHeaders(ownerAToken),
			payload: {
				sourceClinicId: CLINIC_A1_ID,
				targetClinicId: CLINIC_A2_ID,
				unexpectedField: 123,
			},
		});
		assert.equal(badRes.statusCode, 400);

		const diffRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/config-bundle/preview-diff",
			headers: bearerHeaders(ownerAToken),
			payload: {
				sourceClinicId: CLINIC_A1_ID,
				targetClinicId: CLINIC_A2_ID,
			},
		});
		assert.equal(diffRes.statusCode, 200);

		const parsed = previewDiffResponseSchema.safeParse(diffRes.json());
		assert.equal(parsed.success, true);
		if (!parsed.success) return;

		const diff = parsed.data;
		assert.equal(diff.targetScope, "branch");
		assert.equal(diff.targetBranchName, "Филиал Новый");

		const startChanged = diff.changed.find((d) => d.key === "schedule.workday.start_time");
		assert.ok(startChanged);
		assert.equal(startChanged.currentValue, "10:00");
		assert.equal(startChanged.nextValue, "08:00");

		const endAdded = diff.added.find((d) => d.key === "schedule.workday.end_time");
		assert.ok(endAdded);
		assert.equal(endAdded.nextValue, "21:30");

		// Org-only ключ (finance.cashbox.enable_family_wallet) должен быть в skippedProtectedKeys при целевом scope="branch"
		assert.ok(
			diff.skippedProtectedKeys.some((s) => s.key === "finance.cashbox.enable_family_wallet"),
			"Org-only setting must be skipped when diffing against branch",
		);

		const auditAfter = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ id: settingsAuditLog.id })
				.from(settingsAuditLog)
				.where(eq(settingsAuditLog.organizationId, ORG_A_ID)),
		);
		assert.equal(auditAfter.length, auditBefore.length, "preview-diff must not mutate DB");
	});

	test("4. Apply атомарно применяет ключи с Idempotency-Key и одним batch_id, а Rollback полностью откатывает", async () => {
		const exportRes = await app.inject({
			method: "GET",
			url: `/api/settings/v2/config-bundle/export?clinicId=${CLINIC_A1_ID}`,
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(exportRes.statusCode, 200);
		const exported = exportResponseSchema.parse(exportRes.json()).bundle;

		// Подсовываем потенциально опасный секретный ключ в переданный пакет + selectedKeys
		const tamperedBundle = {
			...exported,
			settings: {
				...exported.settings,
				"integrations.telegram.bot_token": "ATTACKER_TOKEN",
			},
		};

		// Без Idempotency-Key -> 400
		const missingKeyRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/config-bundle/apply",
			headers: bearerHeaders(ownerAToken),
			payload: {
				targetClinicId: CLINIC_A2_ID,
				selectedKeys: ["schedule.workday.start_time"],
				bundle: exported,
			},
		});
		assert.equal(missingKeyRes.statusCode, 400);

		const idemKey = crypto.randomUUID();
		const applyPayload = {
			targetClinicId: CLINIC_A2_ID,
			selectedKeys: [
				"schedule.workday.start_time",
				"schedule.workday.end_time",
				"integrations.telegram.bot_token",
			],
			bundle: tamperedBundle,
			reason: "Тест клонирования филиала",
		};

		const applyRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/config-bundle/apply",
			headers: bearerHeaders(ownerAToken, idemKey),
			payload: applyPayload,
		});
		assert.equal(applyRes.statusCode, 200);
		const applied = applyResponseSchema.parse(applyRes.json());
		const appliedBatchId = applied.batchId;
		assert.ok(appliedBatchId);
		assert.equal(applied.appliedCount, 2);
		assert.deepEqual(
			applied.appliedKeys.slice().sort(),
			["schedule.workday.end_time", "schedule.workday.start_time"],
		);
		assert.ok(
			applied.skippedProtectedKeys.some((s) => s.key === "integrations.telegram.bot_token"),
		);

		// Идемпотентный повтор
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/config-bundle/apply",
			headers: bearerHeaders(ownerAToken, idemKey),
			payload: applyPayload,
		});
		assert.equal(replayRes.statusCode, 200);
		const replayed = applyResponseSchema.parse(replayRes.json());
		assert.equal(replayed.batchId, appliedBatchId);

		// Проверяем, что в БД значения обновились и секрет НЕ перезаписан
		const resolvedAfterApply = await resolveEffectiveSettings(ORG_A_ID, {
			branchId: CLINIC_A2_ID,
		});
		assert.equal(resolvedAfterApply["schedule.workday.start_time"]?.value, "08:00");
		assert.equal(resolvedAfterApply["schedule.workday.end_time"]?.value, "21:30");

		const secretsRows = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(clinicEncryptedSecrets)
				.where(eq(clinicEncryptedSecrets.organizationId, ORG_A_ID)),
		);
		assert.equal(secretsRows.length, 1);

		const auditBatchRows = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(settingsAuditLog)
				.where(
					and(
						eq(settingsAuditLog.organizationId, ORG_A_ID),
						eq(settingsAuditLog.batchId, appliedBatchId),
					),
				),
		);
		assert.equal(auditBatchRows.length, 2);
		assert.ok(auditBatchRows.every((r) => r.changeSource === "branch_clone"));

		// Откат пакета через существующий rollback API
		const rollbackRes = await app.inject({
			method: "POST",
			url: `/api/settings/v2/audit/${appliedBatchId}/rollback`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: { reason: "Откат тестового клонирования" },
		});
		assert.equal(rollbackRes.statusCode, 200);

		const resolvedAfterRollback = await resolveEffectiveSettings(ORG_A_ID, {
			branchId: CLINIC_A2_ID,
		});
		assert.equal(resolvedAfterRollback["schedule.workday.start_time"]?.value, "10:00");

		// Проверяем что branch override для end_time был удалён откатом
		const endBranchRows = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_A_ID),
						eq(clinicSettingsV2.scopeType, "branch"),
						eq(clinicSettingsV2.scopeId, CLINIC_A2_ID),
						eq(clinicSettingsV2.settingKey, "schedule.workday.end_time"),
					),
				),
		);
		assert.equal(endBranchRows.length, 0);
	});

	test("5. ConfigAuditSnapshot записывает 1-строчный срез БЫЛО->СТАЛО в PG18 (audit_events + clinical_audit_logs), фильтрует секреты и поддерживает историю/экспорт", async () => {
		const exportRes = await app.inject({
			method: "GET",
			url: `/api/settings/v2/config-bundle/export?clinicId=${CLINIC_A1_ID}`,
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(exportRes.statusCode, 200);
		const exported = exportResponseSchema.parse(exportRes.json()).bundle;

		const applyRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/config-bundle/apply",
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				targetClinicId: CLINIC_A2_ID,
				selectedKeys: [
					"schedule.workday.start_time",
					"schedule.workday.end_time",
					"integrations.telegram.bot_token",
				],
				bundle: {
					...exported,
					settings: {
						...exported.settings,
						"integrations.telegram.bot_token": "SECRET_SHOULD_NOT_APPEAR",
					},
				},
			},
		});
		assert.equal(applyRes.statusCode, 200);
		const applied = applyResponseSchema.parse(applyRes.json());
		assert.ok(applied.batchId);
		assert.ok(applied.summaryLineRu);
		assert.ok(applied.auditSnapshot);

		assert.equal(applied.summaryLineRu.includes("Филиал Новый"), true);
		assert.equal(applied.summaryLineRu.includes("10:00 → 08:00"), true);
		assert.equal(applied.summaryLineRu.includes("21:30"), true);
		assert.equal(applied.summaryLineRu.includes("SECRET_SHOULD_NOT_APPEAR"), false);
		assert.equal(applied.summaryLineRu.includes(SECRET_TOKEN_PLAINTEXT), false);
		assert.equal(applied.summaryLineRu.includes("UUID"), false);
		assert.equal(applied.summaryLineRu.includes("idempotency"), false);

		assert.equal(applied.auditSnapshot.changed.length, 1);
		assert.equal(applied.auditSnapshot.added.length, 1);
		assert.equal(applied.auditSnapshot.skippedProtectedCount, 1);
		assert.equal(applied.auditSnapshot.actorDisplayName, "Владелец Системы");

		// 1. Проверяем запись в audit_events (журнал владельца)
		const auditEventRows = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityType, "config_bundle"),
						eq(auditEvents.entityId, applied.batchId ?? ""),
					),
				),
		);
		assert.equal(auditEventRows.length, 1);
		assert.equal(auditEventRows[0]?.action, "config_bundle.apply");
		assert.equal(auditEventRows[0]?.reason, applied.summaryLineRu);

		// 2. Проверяем запись структурированного диффа в clinical_audit_logs
		const clinicalRows = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(clinicalAuditLogs)
				.where(
					and(
						eq(clinicalAuditLogs.organizationId, ORG_A_ID),
						eq(clinicalAuditLogs.entityType, "config_bundle"),
						eq(clinicalAuditLogs.entityId, applied.batchId ?? ""),
					),
				),
		);
		assert.equal(clinicalRows.length, 1);
		assert.equal(clinicalRows[0]?.action, "CONFIG_BUNDLE_APPLY");

		// 3. Читаем историю снимков и проверяем GET /api/audit/logs
		const listRes = await app.inject({
			method: "GET",
			url: "/api/settings/v2/config-bundle/audit-snapshots?limit=10",
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(listRes.statusCode, 200);
		const listParsed = auditSnapshotsListSchema.parse(listRes.json());
		const foundSnap = listParsed.snapshots.find((s) => s.batchId === applied.batchId);
		assert.ok(foundSnap);
		assert.equal(foundSnap.revertedAt, null);

		const auditLogsRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs?entityType=config_bundle&limit=10",
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(auditLogsRes.statusCode, 200);
		const auditLogsBody = z
			.object({
				logs: z.array(
					z.object({
						action: z.string(),
						reason: z.string().nullable(),
						entityId: z.string(),
						actorName: z.string().nullable(),
					}),
				),
			})
			.parse(auditLogsRes.json());
		assert.ok(
			auditLogsBody.logs.some(
				(l) =>
					l.entityId === applied.batchId &&
					l.action === "config_bundle.apply" &&
					l.reason === applied.summaryLineRu &&
					typeof l.actorName === "string" &&
					l.actorName.trim().length > 0,
			),
		);

		// 4. Экспорт Markdown и JSON без секретов
		const mdExportRes = await app.inject({
			method: "GET",
			url: `/api/settings/v2/config-bundle/audit-snapshots/${applied.batchId}/export?format=markdown`,
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(mdExportRes.statusCode, 200);
		const mdExport = auditSnapshotExportSchema.parse(mdExportRes.json());
		assert.equal(mdExport.format, "markdown");
		assert.ok(mdExport.content?.includes("Отчёт об изменении конфигурации клиники"));
		assert.ok(mdExport.content?.includes("10:00"));
		assert.ok(mdExport.content?.includes("08:00"));
		assert.equal(mdExport.content?.includes("SECRET_SHOULD_NOT_APPEAR"), false);
		assert.equal(mdExport.content?.includes(SECRET_TOKEN_PLAINTEXT), false);

		// 5. RBAC (403 для doctor) и кросс-тенантная изоляция (404 для ORG_B)
		const doctorSnapshotsRes = await app.inject({
			method: "GET",
			url: "/api/settings/v2/config-bundle/audit-snapshots",
			headers: bearerHeaders(doctorAToken),
		});
		assert.equal(doctorSnapshotsRes.statusCode, 403);

		const crossTenantExportRes = await app.inject({
			method: "GET",
			url: `/api/settings/v2/config-bundle/audit-snapshots/${applied.batchId}/export?format=json`,
			headers: bearerHeaders(ownerBToken),
		});
		assert.equal(crossTenantExportRes.statusCode, 404);

		// 6. Откат обновляет revertedAt в истории снимков
		const rollbackRes = await app.inject({
			method: "POST",
			url: `/api/settings/v2/audit/${applied.batchId}/rollback`,
			headers: bearerHeaders(ownerAToken, crypto.randomUUID()),
			payload: { reason: "Проверка статуса отката в истории снимков" },
		});
		assert.equal(rollbackRes.statusCode, 200);

		const listAfterRollbackRes = await app.inject({
			method: "GET",
			url: "/api/settings/v2/config-bundle/audit-snapshots?limit=10",
			headers: bearerHeaders(ownerAToken),
		});
		assert.equal(listAfterRollbackRes.statusCode, 200);
		const snapAfterRollback = auditSnapshotsListSchema
			.parse(listAfterRollbackRes.json())
			.snapshots.find((s) => s.batchId === applied.batchId);
		assert.ok(snapAfterRollback?.revertedAt);
	});

	test("6. Config-bundle apply откатывает TX при невалидной roleMatrixOverrides (HTTP 400, 0 записей в clinic_settings_v2 / settings_audit_log / idempotency_keys)", async () => {
		const auditBefore = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ id: settingsAuditLog.id })
				.from(settingsAuditLog)
				.where(eq(settingsAuditLog.organizationId, ORG_A_ID)),
		);
		const beforeResolved = await resolveEffectiveSettings(ORG_A_ID);
		assert.equal(
			beforeResolved["finance.cashbox.enable_family_wallet"]?.value,
			false,
		);

		const idemKey = crypto.randomUUID();
		const invalidMatrixBundle = {
			schemaVersion: 2 as const,
			exportedAt: new Date().toISOString(),
			sourceOrganizationName: "Источник Ошибки",
			sourceBranchName: null,
			scope: "org" as const,
			settings: {
				"finance.cashbox.enable_family_wallet": true,
			},
			roleMatrixOverrides: {
				doctor: {
					"clinical.records.write": "BOGUS_LEVEL",
				},
			},
			requiredSecretKeys: [],
		};

		const applyRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/config-bundle/apply",
			headers: bearerHeaders(ownerAToken, idemKey),
			payload: {
				targetClinicId: null,
				selectedKeys: ["finance.cashbox.enable_family_wallet"],
				bundle: invalidMatrixBundle,
				applyRoleMatrix: true,
			},
		});
		assert.equal(applyRes.statusCode, 400);
		const errBody = z
			.object({ error: z.string(), message: z.string() })
			.parse(applyRes.json());
		assert.equal(errBody.error, "ConfigBundleValidationError");

		const afterResolved = await resolveEffectiveSettings(ORG_A_ID);
		assert.equal(
			afterResolved["finance.cashbox.enable_family_wallet"]?.value,
			false,
			"Setting #1 must NOT commit when roleMatrixOverrides validation fails",
		);

		const [auditAfter, idemRows] = await withTenantReadCtx(
			ORG_A_ID,
			async (tx) => {
				const aRows = await tx
					.select({ id: settingsAuditLog.id })
					.from(settingsAuditLog)
					.where(eq(settingsAuditLog.organizationId, ORG_A_ID));
				const iRows = await tx
					.select({ id: idempotencyKeys.id })
					.from(idempotencyKeys)
					.where(
						and(
							eq(idempotencyKeys.clinicId, ORG_A_ID),
							eq(idempotencyKeys.key, idemKey),
						),
					);
				return [aRows, iRows] as const;
			},
		);
		assert.equal(auditAfter.length, auditBefore.length);
		assert.equal(idemRows.length, 0);

		// Defense-in-depth: direct service call inside caller TX that catches error must leave 0 writes
		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			let caught: unknown = null;
			try {
				await applyConfigBundleInTx({
					organizationId: ORG_A_ID,
					targetClinicId: null,
					selectedKeys: ["finance.cashbox.enable_family_wallet"],
					bundle: invalidMatrixBundle,
					applyRoleMatrix: true,
					tx,
				});
			} catch (err) {
				caught = err;
			}
			assert.ok(caught instanceof ConfigBundleValidationError);
		});
		const afterDirect = await resolveEffectiveSettings(ORG_A_ID);
		assert.equal(
			afterDirect["finance.cashbox.enable_family_wallet"]?.value,
			false,
		);
	});

	test("7. PUT /api/settings/v2/batch не коммитит запись #1 при ошибке валидации записи #2", async () => {
		const auditBefore = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ id: settingsAuditLog.id })
				.from(settingsAuditLog)
				.where(eq(settingsAuditLog.organizationId, ORG_A_ID)),
		);
		const idemKey = crypto.randomUUID();
		const res = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: bearerHeaders(ownerAToken, idemKey),
			payload: {
				items: [
					{
						scopeType: "org",
						key: "finance.cashbox.enable_family_wallet",
						value: true,
					},
					{
						scopeType: "branch",
						scopeId: crypto.randomUUID(),
						key: "schedule.workday.start_time",
						value: "07:30",
					},
				],
			},
		});
		assert.equal(res.statusCode, 400);
		const errBody = z
			.object({ error: z.string(), message: z.string() })
			.parse(res.json());
		assert.equal(errBody.error, "SettingsValidationError");

		const afterResolved = await resolveEffectiveSettings(ORG_A_ID);
		assert.equal(
			afterResolved["finance.cashbox.enable_family_wallet"]?.value,
			false,
		);

		const [auditAfter, idemRows] = await withTenantReadCtx(
			ORG_A_ID,
			async (tx) => {
				const aRows = await tx
					.select({ id: settingsAuditLog.id })
					.from(settingsAuditLog)
					.where(eq(settingsAuditLog.organizationId, ORG_A_ID));
				const iRows = await tx
					.select({ id: idempotencyKeys.id })
					.from(idempotencyKeys)
					.where(
						and(
							eq(idempotencyKeys.clinicId, ORG_A_ID),
							eq(idempotencyKeys.key, idemKey),
						),
					);
				return [aRows, iRows] as const;
			},
		);
		assert.equal(auditAfter.length, auditBefore.length);
		assert.equal(idemRows.length, 0);
	});

	test("8. defineTenantMutation + onHandlerError откатывает уже выполненный INSERT и подавляет onTenantTxCommit при 400", async () => {
		const probeApp = await createIdempotentTenantTestApp();
		let postCommitCalls = 0;
		const probeKey = `test.rollback.probe.${crypto.randomUUID()}`;

		defineTenantMutation(probeApp, {
			method: "POST",
			path: "/api/settings/v2/test-rollback-probe",
			permission: "system.it_admin",
			authOptions: { requireStaffToken: true },
			idempotency: "required_header",
			onHandlerError: async (err, reply) => {
				if (err instanceof ConfigBundleValidationError) {
					await reply.code(400).send({
						error: "ConfigBundleValidationError",
						message: err.message,
					});
					return true;
				}
				return false;
			},
			handler: async ({ tx, organizationId }) => {
				await tx.insert(clinicSettingsV2).values({
					organizationId,
					scopeType: "org",
					scopeId: organizationId,
					settingKey: probeKey,
					valueJson: { writtenBeforeError: true },
					valueVersion: 1,
				});
				onTenantTxCommit(() => {
					postCommitCalls += 1;
				});
				throw new ConfigBundleValidationError("Simulated failure after write #1");
			},
		});
		await probeApp.ready();

		try {
			const idemKey = crypto.randomUUID();
			const res = await probeApp.inject({
				method: "POST",
				url: "/api/settings/v2/test-rollback-probe",
				headers: bearerHeaders(ownerAToken, idemKey),
				payload: {},
			});
			assert.equal(res.statusCode, 400);
			assert.equal(postCommitCalls, 0);

			const [probeRows, idemRows] = await withTenantReadCtx(
				ORG_A_ID,
				async (tx) => {
					const sRows = await tx
						.select({ id: clinicSettingsV2.id })
						.from(clinicSettingsV2)
						.where(
							and(
								eq(clinicSettingsV2.organizationId, ORG_A_ID),
								eq(clinicSettingsV2.settingKey, probeKey),
							),
						);
					const iRows = await tx
						.select({ id: idempotencyKeys.id })
						.from(idempotencyKeys)
						.where(
							and(
								eq(idempotencyKeys.clinicId, ORG_A_ID),
								eq(idempotencyKeys.key, idemKey),
							),
						);
					return [sRows, iRows] as const;
				},
			);
			assert.equal(probeRows.length, 0, "Write #1 MUST roll back before onHandlerError sends 400");
			assert.equal(idemRows.length, 0, "idempotency_keys row MUST roll back on thrown error");
		} finally {
			await probeApp.close();
		}
	});
});
