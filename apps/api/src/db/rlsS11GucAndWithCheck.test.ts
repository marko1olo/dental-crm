import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import {
	withTenantReadCtx,
	withTenantWriteCtx,
	withSuperuserBypass,
	type TenantDb,
} from "./rls.js";
import { organizations, users, patients, visits, imagingStudies } from "./schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../tests/support/fixtureOrganizations.js";

/**
 * S11-01 / S11-03 — периметр RLS: чужой GUC и байпас внутри WITH CHECK.
 *
 * S11-01. Шесть политик (`clinic_hardware_devices`, `medflex_doctor_mappings`,
 * `medflex_integrations`, `medflex_webhook_logs`, `radiology_ai_findings`,
 * `radiology_ai_reports`) сверяют tenant только с
 * `app.current_organization_id` — GUC, который `withTenantReadCtx` /
 * `withTenantWriteCtx` никогда не выставляют (они ставят
 * `app.current_tenant`). Канонические 41+ политика читают
 * `COALESCE(current_organization_id, current_tenant)`. Результат до фикса:
 * чтение молча возвращает пустой набор, запись отвергается 42501 — при
 * полностью корректном тенант-контексте.
 *
 * S11-03. Восемь политик (`dente_telegram_account_configs`,
 * `idempotency_keys` (AS RESTRICTIVE), `procedure_material_rules`,
 * `system_background_jobs`, `doctor_clinical_style_profiles`,
 * `radiology_ai_feedback`, `ai_action_undo_ledger`, `visit_ambient_evidence`)
 * держат `current_setting('app.superuser_bypass', true) = 'on'` внутри WITH
 * CHECK. Инвариант .agents/DATABASE.md: байпас легален только в USING
 * (чтение); WITH CHECK не имеет escape — запись обязана оставаться внутри
 * тенанта. До фикса withSuperuserBypass позволял записать чужую тенантную
 * строку (152-ФЗ).
 *
 * Роль `dental` в CI — NOSUPERUSER NOBYPASSRLS и владелец таблиц при FORCE
 * RLS, поэтому проверки ниже идут через настоящие политики, а не мимо них.
 */

const S11_GUC_FALLBACK_TABLES = [
	"clinic_hardware_devices",
	"medflex_doctor_mappings",
	"medflex_integrations",
	"medflex_webhook_logs",
	"radiology_ai_findings",
	"radiology_ai_reports",
] as const;

const S11_WITHCHECK_BYPASS_TABLES = [
	"dente_telegram_account_configs",
	"idempotency_keys",
	"procedure_material_rules",
	"system_background_jobs",
	"doctor_clinical_style_profiles",
	"radiology_ai_feedback",
	"ai_action_undo_ledger",
	"visit_ambient_evidence",
] as const;

const orgA = fixtureUuid("rlsS11Guc", 1);
const orgB = fixtureUuid("rlsS11Guc", 2);
const doctorA = fixtureUuid("rlsS11Guc", 3);
const patientA = fixtureUuid("rlsS11Guc", 4);
const visitA = fixtureUuid("rlsS11Guc", 5);
const studyA = fixtureUuid("rlsS11Guc", 6);
const doctorB = fixtureUuid("rlsS11Guc", 7);
const patientB = fixtureUuid("rlsS11Guc", 8);
const visitB = fixtureUuid("rlsS11Guc", 9);
const studyB = fixtureUuid("rlsS11Guc", 10);

function pgErrorCode(err: unknown): string {
	// Drizzle заворачивает ошибку pg в DrizzleQueryError: код лежит в chain cause.
	let current: unknown = err;
	for (let depth = 0; depth < 6; depth += 1) {
		if (current === null || typeof current !== "object") return "";
		const code = Reflect.get(current, "code");
		if (typeof code === "string" && code !== "") return code;
		current = Reflect.get(current, "cause");
	}
	return "";
}

/**
 * Сеет по одной строке orgA в каждой из шести таблиц S11-01. Сев идёт под
 * `app.current_organization_id` — единственный GUC, который до фикса читают
 * эти политики, — поэтому сев одинаково валиден до и после фикса, и тест
 * измеряет именно чтение при каноническом контексте (`app.current_tenant`).
 */
async function seedGucFallbackProbeRows(tx: TenantDb, orgId: string): Promise<void> {
	// Устанавливаем «чужой» GUC только для сева: транзакция уже под
	// current_tenant = orgId, добавка нужна именно старой форме политики.
	await tx.execute(
		sql`SELECT set_config('app.current_organization_id', ${orgId}, true)`,
	);
	await tx.execute(sql`
		INSERT INTO "clinic_hardware_devices" ("organization_id", "preset_id", "name", "vendor", "category")
		VALUES (${orgId}::uuid, 'rls-s11-probe', 'Rls S11 Probe Device', 'probe', 'probe')
	`);
	await tx.execute(sql`
		INSERT INTO "medflex_doctor_mappings" ("organization_id", "staff_id", "external_doctor_id")
		VALUES (${orgId}::uuid, ${doctorA}::uuid, 'rls-s11-external-doctor')
	`);
	await tx.execute(sql`
		INSERT INTO "medflex_integrations" ("organization_id", "clinic_external_id")
		VALUES (${orgId}::uuid, 'rls-s11-clinic')
	`);
	await tx.execute(sql`
		INSERT INTO "medflex_webhook_logs" ("organization_id", "event_type", "delivery_id")
		VALUES (${orgId}::uuid, 'rls-s11-event', 'rls-s11-delivery')
	`);
	await tx.execute(sql`
		INSERT INTO "radiology_ai_findings" ("organization_id")
		VALUES (${orgId}::uuid)
	`);
	await tx.execute(sql`
		INSERT INTO "radiology_ai_reports" ("organization_id", "patient_id", "report_url")
		VALUES (${orgId}::uuid, ${patientA}::uuid, 'rls-s11-report')
	`);
}

/**
 * Минимальная запись от чужого тенанта (orgB) из контекста orgA при
 * включённом байпасе. Требуемое поведение — 42501 от WITH CHECK.
 * Значения подобраны так, что ДО фикса запись проходила бы все ограничения
 * схемы (FK-цели существуют), то есть дефект был бы тихим успехом.
 */
const CROSS_TENANT_PROBE_INSERTS: Record<(typeof S11_WITHCHECK_BYPASS_TABLES)[number], string> = {
	dente_telegram_account_configs:
		"INSERT INTO \"dente_telegram_account_configs\" (\"organization_id\", \"phone\") VALUES (%B, '+79990000000')",
	idempotency_keys:
		"INSERT INTO \"idempotency_keys\" (\"clinic_id\", \"key\") VALUES (%B, 'rls-s11-probe')",
	procedure_material_rules:
		"INSERT INTO \"procedure_material_rules\" (\"organization_id\") VALUES (%B)",
	system_background_jobs:
		"INSERT INTO \"system_background_jobs\" (\"organization_id\", \"queue_name\", \"task_name\") VALUES (%B, 'rls-s11', 'rls-s11')",
	doctor_clinical_style_profiles:
		"INSERT INTO \"doctor_clinical_style_profiles\" (\"organization_id\", \"doctor_id\") VALUES (%B, %DOC)",
	radiology_ai_feedback:
		"INSERT INTO \"radiology_ai_feedback\" (\"organization_id\", \"imaging_study_id\", \"doctor_id\", \"original_class\", \"original_confidence\", \"clinician_verdict\") VALUES (%B, %STUDY, %DOC, 'probe', 0.5, 'probe')",
	ai_action_undo_ledger:
		"INSERT INTO \"ai_action_undo_ledger\" (\"organization_id\", \"undo_batch_id\", \"doctor_id\", \"tool_name\", \"action_summary_ru\", \"entity_type\", \"entity_id\", \"after_snapshot_json\", \"expected_after_hash\") VALUES (%B, %STUDY, %DOC, 'probe', 'probe', 'probe', 'probe', '{}'::jsonb, 'probe')",
	visit_ambient_evidence:
		"INSERT INTO \"visit_ambient_evidence\" (\"organization_id\", \"visit_id\", \"diary_field\", \"transcript_chunk_id\", \"quote_text\", \"start_ms\", \"end_ms\") VALUES (%B, %VISIT, 'probe', 'probe', 'probe', 0, 0)",
};

describe("RLS S11: чужой GUC в USING и байпас в WITH CHECK", () => {
	before(async () => {
		await purgeFixtureOrganizations([orgA, orgB]);

		await withFixtureTenant(orgA, async (tx) => {
			await tx.insert(organizations).values({ id: orgA, name: "S11 Клиника А" });
			await tx.insert(users).values({
				id: doctorA,
				organizationId: orgA,
				fullName: "S11 Врач А",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: patientA,
				organizationId: orgA,
				fullName: "S11 Пациент А",
			});
			await tx.insert(visits).values({
				id: visitA,
				organizationId: orgA,
				patientId: patientA,
			});
			await tx.insert(imagingStudies).values({
				id: studyA,
				organizationId: orgA,
				capturedAt: new Date(),
				title: "S11 снимок А",
				kind: "photo",
				sourceKind: "manual_upload",
				sourceName: "rls-s11-probe",
			});
			await seedGucFallbackProbeRows(tx, orgA);
		});

		await withFixtureTenant(orgB, async (tx) => {
			await tx.insert(organizations).values({ id: orgB, name: "S11 Клиника Б" });
			await tx.insert(users).values({
				id: doctorB,
				organizationId: orgB,
				fullName: "S11 Врач Б",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: patientB,
				organizationId: orgB,
				fullName: "S11 Пациент Б",
			});
			await tx.insert(visits).values({
				id: visitB,
				organizationId: orgB,
				patientId: patientB,
			});
			await tx.insert(imagingStudies).values({
				id: studyB,
				organizationId: orgB,
				capturedAt: new Date(),
				title: "S11 снимок Б",
				kind: "photo",
				sourceKind: "manual_upload",
				sourceName: "rls-s11-probe",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([orgA, orgB]);
	});

	test("S11-01: withTenantReadCtx читает все шесть таблиц (до фикса — молча [])", async () => {
		for (const table of S11_GUC_FALLBACK_TABLES) {
			const visible = await withTenantReadCtx(orgA, (tx) =>
				tx.execute(sql`SELECT count(*)::int AS n FROM "${sql.raw(table)}"`),
			);
			const n = Number((visible.rows[0] as { n: number } | undefined)?.n ?? -1);
			assert.ok(
				n >= 1,
				`withTenantReadCtx не видит строку orgA в ${table}: получено ${n}. ` +
					`Политика сверяет tenant только с app.current_organization_id, ` +
					`который тенант-контекст не выставляет (S11-01).`,
			);
		}
	});

	test("S11-01: withTenantWriteCtx пишет во все шесть таблиц (до фикса — 42501)", async () => {
		const writeProbes: Record<(typeof S11_GUC_FALLBACK_TABLES)[number], ReturnType<typeof sql>> = {
			clinic_hardware_devices: sql`INSERT INTO "clinic_hardware_devices" ("organization_id", "preset_id", "name", "vendor", "category") VALUES (${orgA}::uuid, 'rls-s11-probe-2', 'probe', 'probe', 'probe') RETURNING "organization_id"::text AS org_id`,
			medflex_doctor_mappings: sql`INSERT INTO "medflex_doctor_mappings" ("organization_id", "staff_id", "external_doctor_id") VALUES (${orgA}::uuid, ${doctorA}::uuid, 'rls-s11-doctor-2') RETURNING "organization_id"::text AS org_id`,
			medflex_integrations: sql`INSERT INTO "medflex_integrations" ("organization_id", "clinic_external_id") VALUES (${orgA}::uuid, 'rls-s11-clinic-2') RETURNING "organization_id"::text AS org_id`,
			medflex_webhook_logs: sql`INSERT INTO "medflex_webhook_logs" ("organization_id", "event_type", "delivery_id") VALUES (${orgA}::uuid, 'rls-s11-event-2', 'rls-s11-delivery-2') RETURNING "organization_id"::text AS org_id`,
			radiology_ai_findings: sql`INSERT INTO "radiology_ai_findings" ("organization_id") VALUES (${orgA}::uuid) RETURNING "organization_id"::text AS org_id`,
			radiology_ai_reports: sql`INSERT INTO "radiology_ai_reports" ("organization_id", "patient_id", "report_url") VALUES (${orgA}::uuid, ${patientA}::uuid, 'rls-s11-report-2') RETURNING "organization_id"::text AS org_id`,
		};
		for (const [table, statement] of Object.entries(writeProbes)) {
			const res = await withTenantWriteCtx(orgA, (tx) => tx.execute(statement));
			assert.equal(
				res.rows.length,
				1,
				`withTenantWriteCtx обязан вернуть 1 вставленную строку для ${table} (S11-01)`,
			);
			const insertedOrgId = Reflect.get(res.rows[0] ?? {}, "org_id");
			assert.equal(
				insertedOrgId,
				orgA,
				`вставленная строка в ${table} обязана принадлежать orgA`,
			);
			const crossVisible = await withTenantReadCtx(orgB, (tx) =>
				tx.execute(sql`SELECT count(*)::int AS n FROM "${sql.raw(table)}"`),
			);
			const crossCount = Number(Reflect.get(crossVisible.rows[0] ?? {}, "n") ?? -1);
			assert.equal(
				crossCount,
				0,
				`orgB не должен видеть строки orgA в ${table} (получено ${crossCount})`,
			);
		}
	});

	test("S11-03: системный джоб с байпасом НЕ пишет чужие тенантные строки в 8 таблиц", async () => {
		// Результаты собираем по всем восьми и assert'им после цикла: падение
		// посреди цикла отменяло бы оставшиеся таблицы и прятало полную картину.
		const outcomes = new Map<string, string>();
		for (const table of S11_WITHCHECK_BYPASS_TABLES) {
			const template = CROSS_TENANT_PROBE_INSERTS[table];
			const stmt = template
				.replaceAll("%B", `'${orgB}'`)
				.replaceAll("%DOC", `'${doctorB}'`)
				.replaceAll("%VISIT", `'${visitB}'`)
				.replaceAll("%STUDY", `'${studyB}'`);
			try {
				await withTenantWriteCtx(orgA, (tx) =>
					withSuperuserBypass((bypassTx) =>
						bypassTx.execute(sql.raw(stmt)),
					),
				);
				outcomes.set(table, "PASSED");
			} catch (err) {
				outcomes.set(table, pgErrorCode(err) || "UNKNOWN");
			}
		}
		for (const table of S11_WITHCHECK_BYPASS_TABLES) {
			assert.equal(
				outcomes.get(table),
				"42501",
				`Запись чужой тенантной строки в ${table} под withSuperuserBypass ` +
					`должна быть отвергнута WITH CHECK (42501), получено: ${outcomes.get(table)}. ` +
					`Байпас легален только в USING — WITH CHECK не имеет escape (S11-03). ` +
					`PASSED означает: чужая строка записана (152-ФЗ).`,
			);
		}
	});

	test("S11-03: байпас ЧТЕНИЯ сохранён — withSuperuserBypass читает чужой тенант", async () => {
		// Инвариант DATABASE.md: USING сохраняет escape, WITH CHECK — нет.
		// Строка orgB (visit_ambient_evidence не сеялась в orgB, но пациенты
		// orgB существуют) видна из-под байпаса без тенант-контекста.
		const seen = await withSuperuserBypass((tx) =>
			tx.execute(sql`SELECT count(*)::int AS n FROM "patients" WHERE "id" = ${patientB}::uuid`),
		);
		const n = Number((seen.rows[0] as { n: number } | undefined)?.n ?? 0);
		assert.equal(
			n,
			1,
			"withSuperuserBypass обязан читать через границы тенантов (escape в USING) — строка orgB не видна.",
		);
	});

	test("миграции на свежей БД ставят канонические политики S11 (pg_policies)", () => {
		// CI применяет миграции к пустой базе перед тестами — проверка формы
		// pg_policies здесь фиксирует результат применения именно свежих файлов.
		return withSuperuserBypass(async (tx) => {
			const fallback = await tx.execute(
				sql`SELECT tablename, qual FROM pg_policies WHERE tablename = ANY(${sql.raw(
					`ARRAY[${S11_GUC_FALLBACK_TABLES.map((t) => `'${t}'`).join(",")}]`,
				)}) AND policyname = 'tenant_isolation'`,
			);
			assert.equal(fallback.rows.length, S11_GUC_FALLBACK_TABLES.length);
			for (const row of fallback.rows as unknown as Array<{ tablename: string; qual: string }>) {
				assert.match(
					row.qual,
					/current_organization_id/,
					`${row.tablename}: USING обязан читать app.current_organization_id`,
				);
				assert.match(
					row.qual,
					/current_tenant/,
					`${row.tablename}: USING обязан иметь фолбэк на app.current_tenant (COALESCE-канон, S11-01)`,
				);
			}

			const bypass = await tx.execute(
				sql`SELECT tablename, qual, with_check FROM pg_policies WHERE tablename = ANY(${sql.raw(
					`ARRAY[${S11_WITHCHECK_BYPASS_TABLES.map((t) => `'${t}'`).join(",")}]`,
				)})`,
			);
			assert.equal(bypass.rows.length, S11_WITHCHECK_BYPASS_TABLES.length);
			for (const row of bypass.rows as unknown as Array<{
				tablename: string;
				qual: string;
				with_check: string | null;
			}>) {
				assert.match(
					row.qual,
					/superuser_bypass/,
					`${row.tablename}: байпас чтения в USING обязан сохраниться`,
				);
				assert.doesNotMatch(
					row.with_check ?? "",
					/superuser_bypass/,
					`${row.tablename}: WITH CHECK не имеет escape — байпас внутри WITH CHECK запрещён (S11-03)`,
				);
			}
		});
	});
});
