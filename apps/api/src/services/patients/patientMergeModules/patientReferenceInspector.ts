import { sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import type { TenantDb } from "../../../db/rls.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

/** Имя таблицы или колонки из каталога. Защита от подстановки в динамический SQL. */
export const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export type PatientReferenceColumn = {
	readonly tableName: string;
	readonly columnName: string;
	readonly hasOrganizationId: boolean;
};

type SchemaColumnRow = {
	table_name?: string | null;
	column_name?: string | null;
	has_organization_id?: boolean | null;
	[key: string]: unknown;
};

/**
 * Все колонки базы данных, ссылающиеся на пациента: и по внешнему ключу, и по имени.
 * Список извлекается динамически из `information_schema` во избежание оставления сирот.
 */
/**
 * Исключаются иммутабельные и подписанные таблицы журнала/документов:
 * - `audit_events` / `clinical_audit_logs`: журнал доступа 152-ФЗ (append-only, без FK на `patients`).
 * - `generated_documents`: подписанные / выданные меддокументы и PDF/PKCS#7-снимки (323-ФЗ).
 * - `sync_change_log`: append-only лог репликации.
 */
const IMMUTABLE_PATIENT_REF_TABLES = [
	"patients",
	"patient_duplicate_decisions",
	"audit_events",
	"clinical_audit_logs",
	"generated_documents",
	"sync_change_log",
] as const;

export async function patientReferenceColumns(
	executor: TenantDb | typeof db = db,
): Promise<PatientReferenceColumn[]> {
	const excludedTables = sql.join(
		IMMUTABLE_PATIENT_REF_TABLES.map((name) => sql`${name}`),
		sql`, `,
	);
	const result = await executor.execute<SchemaColumnRow>(sql`
		with refs as (
			select tc.table_name, kcu.column_name
			from information_schema.table_constraints tc
			join information_schema.key_column_usage kcu
				on kcu.constraint_name = tc.constraint_name
				and kcu.table_schema = tc.table_schema
			join information_schema.constraint_column_usage ccu
				on ccu.constraint_name = tc.constraint_name
				and ccu.table_schema = tc.table_schema
			where tc.constraint_type = 'FOREIGN KEY'
				and tc.table_schema = 'public'
				and ccu.table_name = 'patients'
				and ccu.column_name = 'id'
				and tc.table_name not in (${excludedTables})
			union
			select c.table_name, c.column_name
			from information_schema.columns c
			where c.table_schema = 'public'
				and c.table_name not in (${excludedTables})
				and c.column_name in (
					'patient_id',
					'local_patient_id',
					'head_patient_id',
					'primary_patient_id',
					'referrer_patient_id',
					'referee_patient_id',
					'parent_referrer_patient_id',
					'referred_by_patient_id',
					'source_patient_id',
					'target_patient_id',
					'related_patient_id'
				)
		)
		select
			refs.table_name,
			refs.column_name,
			exists (
				select 1
				from information_schema.columns oc
				where oc.table_schema = 'public'
					and oc.table_name = refs.table_name
					and oc.column_name = 'organization_id'
			) as has_organization_id
		from refs
	`);

	const rawRows: unknown[] = Array.isArray(result)
		? result
		: isPlainRecord(result) && Array.isArray(result.rows)
			? result.rows
			: [];
	const columns: PatientReferenceColumn[] = [];
	for (const row of rawRows) {
		if (!isPlainRecord(row)) continue;
		const tableName = String(row.table_name ?? "");
		const columnName = String(row.column_name ?? "");
		const hasOrganizationId = row.has_organization_id === true;
		// Имена приходят из каталога, но проверка обязательна: значение попадёт в
		// динамический SQL, а не в параметр.
		if (!SAFE_IDENTIFIER.test(tableName) || !SAFE_IDENTIFIER.test(columnName))
			continue;
		columns.push({ tableName, columnName, hasOrganizationId });
	}
	return columns.sort((left, right) =>
		left.tableName.localeCompare(right.tableName) ||
		left.columnName.localeCompare(right.columnName),
	);
}

/**
 * Места, где перенос упёрся бы в уникальность. Список проверен по каталогу PG18;
 * при конфликте побеждает запись основной карточки (для tooth_states и
 * patient_bonus_balances перед удалением выполняется доменное объединение).
 */
export const UNIQUE_CONFLICT_TABLES: readonly {
	table: string;
	column: string;
	scope: readonly string[];
	hasOrganizationId?: boolean;
}[] = [
	{
		table: "patient_communication_consents",
		column: "patient_id",
		scope: ["organization_id", "channel", "scope"],
		hasOrganizationId: true,
	},
	{
		table: "patient_bonus_balances",
		column: "patient_id",
		scope: ["organization_id"],
		hasOrganizationId: true,
	},
	{
		table: "patient_referral_codes",
		column: "patient_id",
		scope: ["organization_id"],
		hasOrganizationId: true,
	},
	{
		table: "patient_referrals",
		column: "referee_patient_id",
		scope: ["organization_id"],
		hasOrganizationId: true,
	},
	{
		table: "tooth_states",
		column: "patient_id",
		scope: ["organization_id", "tooth_number"],
		hasOrganizationId: true,
	},
	{
		table: "corporate_contract_members",
		column: "patient_id",
		scope: ["organization_id", "contract_id"],
		hasOrganizationId: true,
	},
	{
		table: "cross_org_emr_consents",
		column: "patient_id",
		scope: ["organization_id", "target_organization_id"],
		hasOrganizationId: true,
	},
	{
		table: "waitlist_slot_offer_claims",
		column: "patient_id",
		scope: ["organization_id", "offer_id"],
		hasOrganizationId: true,
	},
	{
		table: "patient_relationships",
		column: "patient_id",
		scope: ["organization_id", "related_patient_id"],
		hasOrganizationId: true,
	},
	{
		table: "patient_relationships",
		column: "related_patient_id",
		scope: ["organization_id", "patient_id"],
		hasOrganizationId: true,
	},
];

/** Число затронутых строк из ответа драйвера: форма отличается между вызовами. */
export function rowCount(result: unknown): number {
	if (!result) return 0;
	if (Array.isArray(result)) return result.length;
	if (!isPlainRecord(result)) return 0;
	if (typeof result.rowCount === "number") return result.rowCount;
	if (Array.isArray(result.rows)) return result.rows.length;
	if (typeof result.length === "number") return result.length;
	return 0;
}
