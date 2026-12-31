import { sql } from "drizzle-orm";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "./rls.js";

/**
 * Доступ к таблице `clinical_tasks`.
 *
 * БЫЛО: таблица `clinical_tasks` физически существует в базе с самой первой
 * миграции (apps/api/drizzle/0000_freezing_randall_flagg.sql:210), но за всё
 * время в неё не записали ни одной строки — в TypeScript не было ни модели,
 * ни слоя доступа. Единственное место, которое собиралось её заполнять,
 * services/clinical/ClinicalRouter.ts, вместо записи держало комментарий
 * «Mocking db imports» и возвращало задачу вызывающему. Передача пациента
 * между этапами лечения существовала только внутри одного вызова функции:
 * следующий врач не видел её никогда.
 *
 * Параметризованный SQL используется здесь ради `pg_advisory_xact_lock` и
 * атомарной дедупликации `INSERT ... SELECT ... WHERE NOT EXISTS` (миграция
 * `0356_clinical_tasks_columns_and_index_dedup.sql` выровняла `completed_at`
 * и `updated_at` живой БД с Drizzle-схемой `clinicalProtocolsTables.ts`).
 *
 * Раньше здесь стояла ссылка на db/patientServiceLineagesQuery.ts как на второй
 * пример того же приёма. Тот модуль удалён: он читал таблицу
 * patient_service_lineages, в которую никто никогда не писал, и панель над ним
 * не могла заполниться. Разница принципиальная и стоит того, чтобы её назвать:
 * явный SQL оправдан ровно тогда, когда в таблицу есть кому писать. Здесь
 * писатель есть — insertClinicalTaskInDb ниже.
 */

const CLINICAL_TASK_STATUSES = [
	"pending",
	"in_progress",
	"completed",
	"cancelled",
] as const;
export type ClinicalTaskStatus = (typeof CLINICAL_TASK_STATUSES)[number];

/** Статусы, при которых задача считается ещё не отработанной. */
const OPEN_CLINICAL_TASK_STATUSES: readonly ClinicalTaskStatus[] = [
	"pending",
	"in_progress",
];

/**
 * Список открытых статусов для `IN (...)`.
 *
 * Массив в шаблон `sql` подставлять нельзя: drizzle разворачивает JS-массив в
 * перечисление плейсхолдеров `($1, $2)`, и `($1, $2)::clinical_task_status[]`
 * PostgreSQL читает как приведение записи к массиву — ошибка 42846
 * «cannot cast type record to clinical_task_status[]». Поэтому собираем
 * параметры поштучно из той же константы, без второго списка литералов.
 */
const openClinicalTaskStatusList = sql.join(
	OPEN_CLINICAL_TASK_STATUSES.map(
		(status) => sql`${status}::clinical_task_status`,
	),
	sql`, `,
);

export interface ClinicalTaskRecord {
	id: string;
	organizationId: string;
	patientId: string;
	treatmentPlanId: string | null;
	assignedDoctorId: string | null;
	taskType: string;
	status: ClinicalTaskStatus;
	title: string;
	description: string | null;
	dueAt: string | null;
	completedAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface NewClinicalTask {
	patientId: string;
	taskType: string;
	title: string;
	description?: string | null;
	/** Не подставляем сюда ничего «по умолчанию»: неизвестный план лечения — это NULL, а не выдуманный UUID. */
	treatmentPlanId?: string | null;
	assignedDoctorId?: string | null;
	dueAt?: Date | string | null;
	status?: ClinicalTaskStatus;
}

/** Ссылка на строку чужой клиники: вызывающий должен ответить 404, а не 500. */
export class ClinicalTaskOwnershipError extends Error {
	public readonly field: "patientId" | "treatmentPlanId" | "assignedDoctorId";

	constructor(
		field: "patientId" | "treatmentPlanId" | "assignedDoctorId",
		message: string,
	) {
		super(message);
		this.name = "ClinicalTaskOwnershipError";
		this.field = field;
	}
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
	if (value === null || value === undefined) return null;
	if (value instanceof Date)
		return Number.isNaN(value.getTime()) ? null : value.toISOString();
	const trimmed = value.trim();
	return trimmed === "" ? null : trimmed;
}

function timestampToIso(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	if (value instanceof Date) return value.toISOString();
	return String(value);
}

function parseClinicalTaskStatus(value: unknown): ClinicalTaskStatus {
	switch (String(value)) {
		case "pending":
			return "pending";
		case "in_progress":
			return "in_progress";
		case "completed":
			return "completed";
		case "cancelled":
			return "cancelled";
		default:
			throw new Error(`Неизвестный статус клинической задачи: ${String(value)}`);
	}
}

function mapClinicalTaskRow(rawRow: unknown): ClinicalTaskRecord {
	if (!isPlainRecord(rawRow)) {
		throw new Error("Некорректный формат строки clinical_tasks из БД.");
	}
	return {
		id: String(rawRow.id),
		organizationId: String(rawRow.organization_id),
		patientId: String(rawRow.patient_id),
		treatmentPlanId:
			rawRow.treatment_plan_id === null || rawRow.treatment_plan_id === undefined
				? null
				: String(rawRow.treatment_plan_id),
		assignedDoctorId:
			rawRow.assigned_doctor_id === null || rawRow.assigned_doctor_id === undefined
				? null
				: String(rawRow.assigned_doctor_id),
		taskType: String(rawRow.task_type),
		status: parseClinicalTaskStatus(rawRow.status),
		title: String(rawRow.title),
		description:
			rawRow.description === null || rawRow.description === undefined
				? null
				: String(rawRow.description),
		dueAt: timestampToIso(rawRow.due_at),
		completedAt: timestampToIso(rawRow.completed_at),
		createdAt: timestampToIso(rawRow.created_at) ?? "",
		updatedAt: timestampToIso(rawRow.updated_at) ?? "",
	};
}

/**
 * Внешние ключи таблицы проверяют только существование строки, но не её
 * принадлежность организации. Без этой проверки клиника А смогла бы завести
 * задачу на пациента клиники Б, подставив чужой UUID: организация в строке
 * была бы своя, пациент — чужой, а FK молча пропустил бы такую запись.
 */
async function assertBelongsToOrganization(
	table: "patients" | "treatment_plans" | "users",
	field: "patientId" | "treatmentPlanId" | "assignedDoctorId",
	id: string,
	organizationId: string,
	humanName: string,
	txDb: TenantDb,
): Promise<void> {
	const tableRef =
		table === "patients"
			? sql`patients`
			: table === "treatment_plans"
				? sql`treatment_plans`
				: sql`users`;
	const found = await txDb.execute(
		sql`SELECT 1 FROM ${tableRef} WHERE id = ${id}::uuid AND organization_id = ${organizationId}::uuid LIMIT 1`,
	);
	if ((found.rows ?? []).length === 0) {
		throw new ClinicalTaskOwnershipError(
			field,
			`${humanName} не найден в этой клинике.`,
		);
	}
}

/**
 * Записывает клиническую задачу и возвращает сохранённую строку.
 *
 * Повторная отправка того же завершения этапа не плодит дубли: если у пациента
 * уже висит незакрытая задача с тем же типом, заголовком и текстом, возвращается
 * она же. Транзакционная защита обеспечивается `withTenantWriteCtx` + `pg_advisory_xact_lock`.
 */
export async function insertClinicalTaskInDb(
	organizationId: string,
	input: NewClinicalTask,
	tx?: TenantDb,
): Promise<ClinicalTaskRecord> {
	const runWrite = async (executor: TenantDb): Promise<ClinicalTaskRecord> => {
		await executor.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', 'clinical_task', ${organizationId}::text, ${input.patientId}::text, ${input.taskType}::text, ${input.title}::text)))`,
		);

		await assertBelongsToOrganization(
			"patients",
			"patientId",
			input.patientId,
			organizationId,
			"Пациент",
			executor,
		);
		if (input.treatmentPlanId) {
			await assertBelongsToOrganization(
				"treatment_plans",
				"treatmentPlanId",
				input.treatmentPlanId,
				organizationId,
				"План лечения",
				executor,
			);
		}
		if (input.assignedDoctorId) {
			await assertBelongsToOrganization(
				"users",
				"assignedDoctorId",
				input.assignedDoctorId,
				organizationId,
				"Врач",
				executor,
			);
		}

		const description = input.description ?? null;
		const treatmentPlanId = input.treatmentPlanId ?? null;
		const assignedDoctorId = input.assignedDoctorId ?? null;
		const dueAt = toIsoOrNull(input.dueAt);
		const status: ClinicalTaskStatus = input.status ?? "pending";
		const completedAtExpr =
			status === "completed" ? sql`statement_timestamp()` : sql`NULL`;

		const inserted = await executor.execute(sql`
    INSERT INTO clinical_tasks (
      organization_id, patient_id, treatment_plan_id, assigned_doctor_id,
      task_type, status, title, description, due_at, completed_at, updated_at
    )
    SELECT
      ${organizationId}::uuid, ${input.patientId}::uuid, ${treatmentPlanId}::uuid, ${assignedDoctorId}::uuid,
      ${input.taskType}::text, ${status}::clinical_task_status, ${input.title}::text,
      ${description}::text, ${dueAt}::timestamptz, ${completedAtExpr}, statement_timestamp()
    WHERE NOT EXISTS (
      SELECT 1 FROM clinical_tasks existing
      WHERE existing.organization_id = ${organizationId}::uuid
        AND existing.patient_id = ${input.patientId}::uuid
        AND existing.task_type = ${input.taskType}::text
        AND existing.title = ${input.title}::text
        AND existing.description IS NOT DISTINCT FROM ${description}::text
        AND existing.status IN (${openClinicalTaskStatusList})
    )
    RETURNING *
  `);

		const insertedRow = (inserted.rows ?? [])[0];
		if (insertedRow !== undefined) return mapClinicalTaskRow(insertedRow);

		const existing = await executor.execute(sql`
    SELECT * FROM clinical_tasks
    WHERE organization_id = ${organizationId}::uuid
      AND patient_id = ${input.patientId}::uuid
      AND task_type = ${input.taskType}::text
      AND title = ${input.title}::text
      AND description IS NOT DISTINCT FROM ${description}::text
      AND status IN (${openClinicalTaskStatusList})
    ORDER BY created_at ASC
    LIMIT 1
  `);
		const existingRow = (existing.rows ?? [])[0];
		if (existingRow === undefined) {
			throw new Error(
				"Клиническая задача не записана и не найдена повторно — вставка была отменена условием защиты от дублей, но открытой задачи в базе нет.",
			);
		}
		return mapClinicalTaskRow(existingRow);
	};

	return tx ? runWrite(tx) : withTenantWriteCtx(organizationId, runWrite);
}

/** Читает задачи организации; при указанном пациенте — только его. */
export async function getClinicalTasksFromDb(
	organizationId: string,
	patientId?: string,
	tx?: TenantDb,
): Promise<ClinicalTaskRecord[]> {
	const runQuery = (executor: TenantDb) => {
		// Явные колонки вместо `SELECT *`: маппер mapClinicalTaskRow читает ровно
		// этот набор, а звёздочка тянет будущие тяжёлые столбцы (jsonb-payload и
		// т.п.) в каждый листинг. LIMIT — храповик против неограниченной выборки
		// (канон: бан SELECT * без LIMIT).
		const columns = sql`
			id, organization_id, patient_id, treatment_plan_id, assigned_doctor_id,
			task_type, status, title, description, due_at, completed_at, created_at, updated_at
		`;
		const query = patientId
			? sql`SELECT ${columns} FROM clinical_tasks WHERE organization_id = ${organizationId}::uuid AND patient_id = ${patientId}::uuid ORDER BY created_at DESC LIMIT 500`
			: sql`SELECT ${columns} FROM clinical_tasks WHERE organization_id = ${organizationId}::uuid ORDER BY created_at DESC LIMIT 500`;
		return executor.execute(query);
	};
	const res = tx ? await runQuery(tx) : await withTenantReadCtx(organizationId, runQuery);
	return (res.rows ?? []).map((row: unknown) => mapClinicalTaskRow(row));
}

/**
 * Смена состояния клинической задачи (Мандаты 8e, 8k — завершение без бюрократии).
 * При переходе в `completed` проставляет `completed_at` (сохраняя исходную метку при повторе),
 * при возврате в любой другой статус сбрасывает `completed_at` в NULL и всегда обновляет `updated_at`.
 */
export async function setClinicalTaskStatusInDb(
	organizationId: string,
	taskId: string,
	status: ClinicalTaskStatus,
	tx?: TenantDb,
): Promise<ClinicalTaskRecord | null> {
	const runUpdate = async (executor: TenantDb) => {
		const query = sql`
		UPDATE clinical_tasks
		SET status = ${status}::clinical_task_status,
		    updated_at = statement_timestamp(),
		    completed_at = CASE
		      WHEN ${status}::clinical_task_status = 'completed'::clinical_task_status
		        THEN COALESCE(completed_at, statement_timestamp())
		      ELSE NULL
		    END
		WHERE organization_id = ${organizationId}::uuid
		  AND id = ${taskId}::uuid
		RETURNING *
	`;
		return executor.execute(query);
	};
	const res = tx ? await runUpdate(tx) : await withTenantWriteCtx(organizationId, runUpdate);
	const row = (res.rows ?? [])[0];
	return row !== undefined ? mapClinicalTaskRow(row) : null;
}

/**
 * Удаляет клиническую задачу в пределах организации (с проверкой FORCE RLS).
 * Возвращает false, если задача не найдена или принадлежит другой клинике.
 */
export async function deleteClinicalTaskFromDb(
	organizationId: string,
	taskId: string,
	tx?: TenantDb,
): Promise<boolean> {
	const runDelete = async (executor: TenantDb) => {
		const query = sql`
			DELETE FROM clinical_tasks
			WHERE organization_id = ${organizationId}::uuid
			  AND id = ${taskId}::uuid
			RETURNING id
		`;
		return executor.execute(query);
	};
	const res = tx ? await runDelete(tx) : await withTenantWriteCtx(organizationId, runDelete);
	return (res.rows ?? []).length > 0;
}

