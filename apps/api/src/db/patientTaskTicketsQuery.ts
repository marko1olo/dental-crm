/**
 * Задачи (поручения) по одной карте пациента.
 *
 * ЗАЧЕМ ЭТОТ МОДУЛЬ. Экран карточки пациента полностью готов и честен:
 * apps/web/src/components/patients/PatientTaskTicketsWidget.tsx разводит
 * загрузку, отказ чтения и пустоту, сбрасывает начатое поручение при переходе на
 * другого пациента и прямо предупреждает об этом, а при отказе записи обещает,
 * что набранный текст остался в форме. Сервера под ним не было: живая проверка
 * сети (scratch/probe-failed-requests.mjs) видела 404 на
 * GET /api/patients/:id/tickets. Администратор нажимал «Создать задачу» и не
 * имел ни одного способа поручить перезвонить пациенту.
 *
 * ГРАНИЦЫ. Все четыре функции принимают orgId и фильтруют по нему в SQL, а не
 * после выборки: поручение называет пациента по имени и по поводу обращения.
 * Ошибки базы НЕ гасятся: пустой список вместо отказа читается администратором
 * как «поручений нет», и несделанный звонок больному человеку выглядит как
 * законченный день.
 */
import { and, desc, eq } from "drizzle-orm";
import type { ClinicalTaskStatus } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "./rls.js";
import * as schema from "./schema.js";

/** Ровно те состояния, которыми пользуются экран и бэкенд (SSOT: ClinicalTaskStatus). */
export type PatientTaskTicketStatus = ClinicalTaskStatus;

export type PatientTaskTicket = {
	id: string;
	patientId: string;
	assignedToId: string | null;
	title: string;
	description: string | null;
	status: PatientTaskTicketStatus;
	priority: string;
	createdAt: string;
};

/**
 * Приведение строки базы к тому виду, который читает экран.
 *
 * Дату отдаём строкой ISO: экран делает `new Date(ticket.createdAt)`, и объект
 * Date после JSON.stringify всё равно стал бы строкой — но тогда тип ответа
 * зависел бы от способа сериализации, а не от контракта.
 */
function parseTicketStatus(value: string): PatientTaskTicketStatus {
	switch (value) {
		case "pending":
		case "in_progress":
		case "completed":
		case "cancelled":
			return value;
		default:
			return "pending";
	}
}

function toTicket(
	row: typeof schema.patientTaskTickets.$inferSelect,
): PatientTaskTicket {
	return {
		id: row.id,
		patientId: row.patientId,
		assignedToId: row.assignedToId ?? null,
		title: row.title,
		description: row.description ?? null,
		/*
		 * База ограничена CHECK-ом на два значения, но приведение всё равно делаем
		 * явным. Экран считает задачу «в работе» строгим сравнением со 'pending':
		 * если ограничение однажды снимут, третье значение выглядело бы на экране
		 * ВЫПОЛНЕННОЙ задачей — то есть поручение молча исчезло бы из работы.
		 */
		status: parseTicketStatus(row.status),
		priority: row.priority,
		createdAt: row.createdAt.toISOString(),
	};
}

/** Список по карте, свежие сверху — в этом порядке его читает администратор. */
export async function getPatientTaskTicketsFromDb(
	orgId: string,
	patientId: string,
	txDb?: TenantDb | undefined,
): Promise<PatientTaskTicket[]> {
	const run = async (tx: TenantDb) => {
		const rows = await tx
			.select()
			.from(schema.patientTaskTickets)
			.where(
				and(
					eq(schema.patientTaskTickets.organizationId, orgId),
					eq(schema.patientTaskTickets.patientId, patientId),
				),
			)
			.orderBy(desc(schema.patientTaskTickets.createdAt));
		return rows.map(toTicket);
	};
	return txDb ? await run(txDb) : await withTenantReadCtx(orgId, run);
}

export class PatientTaskAssigneeNotFoundError extends Error {
	public readonly statusCode = 400;
	constructor(message = "Выбранный ответственный сотрудник не найден в этой клинике.") {
		super(message);
		this.name = "PatientTaskAssigneeNotFoundError";
	}
}

export async function createPatientTaskTicketInDb(
	orgId: string,
	patientId: string,
	input: {
		title: string;
		description: string | null;
		assignedToId: string | null;
		priority: string;
	},
	txDb?: TenantDb | undefined,
): Promise<PatientTaskTicket> {
	const run = async (tx: TenantDb) => {
		// Ownership assert: patient must belong to caller org (route also checks; helper is shared).
		const [ownedPatient] = await tx
			.select({ id: schema.patients.id })
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, orgId),
					eq(schema.patients.id, patientId),
				),
			)
			.limit(1);
		if (!ownedPatient) {
			throw new Error(
				"patient_task_tickets: patient does not belong to organization",
			);
		}
		if (input.assignedToId) {
			const [ownedStaff] = await tx
				.select({ id: schema.users.id })
				.from(schema.users)
				.where(
					and(
						eq(schema.users.organizationId, orgId),
						eq(schema.users.id, input.assignedToId),
					),
				)
				.limit(1);
			if (!ownedStaff) {
				throw new PatientTaskAssigneeNotFoundError(
					"Выбранный ответственный сотрудник не найден в этой клинике.",
				);
			}
		}
		const [row] = await tx
			.insert(schema.patientTaskTickets)
			.values({
				organizationId: orgId,
				patientId,
				assignedToId: input.assignedToId,
				title: input.title,
				description: input.description,
				priority: input.priority,
				status: "pending",
			})
			.returning();
		/*
		 * Пустой ответ на вставку означает, что запись не создана. Приводить его к
		 * типу через `!` нельзя: маршрут ответил бы 201, экран закрыл бы форму и
		 * очистил поля, а поручение не существовало бы. Экран обещает человеку
		 * «Введённый текст остался в форме» именно по коду отказа.
		 */
		if (!row) {
			throw new Error(
				"patient_task_tickets: вставка не вернула созданную строку",
			);
		}
		return toTicket(row);
	};
	return txDb ? await run(txDb) : await withTenantWriteCtx(orgId, run);
}

/**
 * Смена состояния поручения.
 *
 * Возвращает null, если строки с таким id в ЭТОЙ клинике нет — маршрут обязан
 * ответить 404, а не «успешно». Экран переставляет галочку оптимистично, до
 * ответа сервера, и возвращает прежнее значение только по отказу: тихий успех
 * оставил бы на экране отметку о выполнении, которой в базе нет, и задача
 * «перезвонить» считалась бы закрытой без звонка.
 */
export async function setPatientTaskTicketStatusInDb(
	orgId: string,
	patientId: string,
	ticketId: string,
	status: PatientTaskTicketStatus,
	txDb?: TenantDb | undefined,
): Promise<PatientTaskTicket | null> {
	const run = async (tx: TenantDb) => {
		const [row] = await tx
			.update(schema.patientTaskTickets)
			.set({ status, updatedAt: new Date() })
			.where(
				and(
					eq(schema.patientTaskTickets.organizationId, orgId),
					eq(schema.patientTaskTickets.patientId, patientId),
					eq(schema.patientTaskTickets.id, ticketId),
				),
			)
			.returning();
		return row ? toTicket(row) : null;
	};
	return txDb ? await run(txDb) : await withTenantWriteCtx(orgId, run);
}

/**
 * Удаление поручения.
 *
 * false означает «такой записи в этой клинике нет». Экран спрашивает
 * подтверждение и по успеху убирает строку из списка, поэтому ответ «удалено»,
 * ничего не удаливший, вернул бы задачу при следующем открытии карты — и человек
 * решил бы, что программа его обманула. Он был бы прав.
 */
export async function deletePatientTaskTicketFromDb(
	orgId: string,
	patientId: string,
	ticketId: string,
	txDb?: TenantDb | undefined,
): Promise<boolean> {
	const run = async (tx: TenantDb) => {
		const rows = await tx
			.delete(schema.patientTaskTickets)
			.where(
				and(
					eq(schema.patientTaskTickets.organizationId, orgId),
					eq(schema.patientTaskTickets.patientId, patientId),
					eq(schema.patientTaskTickets.id, ticketId),
				),
			)
			.returning({ id: schema.patientTaskTickets.id });
		return rows.length > 0;
	};
	return txDb ? await run(txDb) : await withTenantWriteCtx(orgId, run);
}

/**
 * Выборка задач CRM по всей организации с фильтрами (Мандаты 8e, 8k).
 */
export async function getAllTaskTicketsFromDb(
	orgId: string,
	filters?: {
		patientId?: string;
		status?: PatientTaskTicketStatus;
		assignedToId?: string;
	},
	txDb?: TenantDb | undefined,
): Promise<PatientTaskTicket[]> {
	const conditions = [eq(schema.patientTaskTickets.organizationId, orgId)];
	if (filters?.patientId) {
		conditions.push(eq(schema.patientTaskTickets.patientId, filters.patientId));
	}
	if (filters?.status) {
		conditions.push(eq(schema.patientTaskTickets.status, filters.status));
	}
	if (filters?.assignedToId) {
		conditions.push(
			eq(schema.patientTaskTickets.assignedToId, filters.assignedToId),
		);
	}
	const run = async (tx: TenantDb) => {
		const rows = await tx
			.select()
			.from(schema.patientTaskTickets)
			.where(and(...conditions))
			.orderBy(desc(schema.patientTaskTickets.createdAt));
		return rows.map(toTicket);
	};
	return txDb ? await run(txDb) : await withTenantReadCtx(orgId, run);
}

/**
 * Смена состояния поручения по ID.
 */
export async function setTaskTicketStatusByIdInDb(
	orgId: string,
	ticketId: string,
	status: PatientTaskTicketStatus,
	txDb?: TenantDb | undefined,
): Promise<PatientTaskTicket | null> {
	const run = async (tx: TenantDb) => {
		const [row] = await tx
			.update(schema.patientTaskTickets)
			.set({ status, updatedAt: new Date() })
			.where(
				and(
					eq(schema.patientTaskTickets.organizationId, orgId),
					eq(schema.patientTaskTickets.id, ticketId),
				),
			)
			.returning();
		return row ? toTicket(row) : null;
	};
	return txDb ? await run(txDb) : await withTenantWriteCtx(orgId, run);
}

/**
 * Удаление поручения по ID.
 */
export async function deleteTaskTicketByIdInDb(
	orgId: string,
	ticketId: string,
	txDb?: TenantDb | undefined,
): Promise<boolean> {
	const run = async (tx: TenantDb) => {
		const rows = await tx
			.delete(schema.patientTaskTickets)
			.where(
				and(
					eq(schema.patientTaskTickets.organizationId, orgId),
					eq(schema.patientTaskTickets.id, ticketId),
				),
			)
			.returning({ id: schema.patientTaskTickets.id });
		return rows.length > 0;
	};
	return txDb ? await run(txDb) : await withTenantWriteCtx(orgId, run);
}

