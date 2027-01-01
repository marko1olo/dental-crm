import { and, asc, eq, gt, inArray, isNull, lt, ne, or, type SQL } from "drizzle-orm";
import { db, type TenantDb } from "../client.js";
import * as schema from "../schema.js";
import { isBookableClinician } from "../../routes/publicBooking/slotAvailabilityEngine.js";

export type DbClientOrTransaction =
	| TenantDb
	| typeof db
	| Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Пессимистично блокирует строки ресурсов приёма до проверки занятости.
 *
 * Проверка «свободно ли время» и вставка — два разных запроса. Между ними
 * другая транзакция успевает вставить свою запись, и оба вызова видят слот
 * свободным: кресло оказывается занято дважды.
 *
 * Блокируем строки кресла, врача, ассистента и пациента: две транзакции,
 * претендующие на общий ресурс, выстраиваются в очередь, и вторая уже видит
 * запись первой. Порядок блокировок фиксированный — кресло, врач/ассистент,
 * пациент (внутри уровня — по UUID), — иначе встречные вызовы могут
 * заклиниться друг о друга.
 *
 * Режим `FOR NO KEY UPDATE` (а не `FOR UPDATE`) критичен: он по-прежнему
 * взаимоисключает конкурентные `FOR NO KEY UPDATE` / `FOR UPDATE` / `DELETE`,
 * но НЕ конфликтует с `FOR KEY SHARE` проверок внешних ключей (например,
 * `audit_events.actor_user_id -> users.id`), что устраняет AB-BA дедлок 40P01,
 * когда администратор одновременно создаёт две записи с общим ассистентом или
 * пациентом (подтверждено в `scheduleConcurrencyRace.test.ts`).
 */
export async function lockAppointmentResources(
	executor: DbClientOrTransaction,
	organizationId: string,
	resources: {
		chairId?: string | null | undefined;
		chairIds?: (string | null | undefined)[];
		doctorUserId?: string | null | undefined;
		assistantUserId?: string | null | undefined;
		userIds?: (string | null | undefined)[];
		patientId?: string | null | undefined;
		patientIds?: (string | null | undefined)[];
	},
) {
	// Level 1: Кресла (сортировка по UUID исключает deadlock)
	const rawChairIds = [...(resources.chairIds ?? []), resources.chairId];
	const chairIdsToLock = Array.from(
		new Set(
			rawChairIds.filter(
				(id): id is string => typeof id === "string" && id.trim().length > 0,
			),
		),
	).sort();

	if (chairIdsToLock.length > 0) {
		await executor
			.select({ id: schema.chairs.id })
			.from(schema.chairs)
			.where(
				and(
					eq(schema.chairs.organizationId, organizationId),
					inArray(schema.chairs.id, chairIdsToLock),
				),
			)
			.orderBy(schema.chairs.id)
			.for("no key update");
	}

	// Level 2: Сотрудники (врачи + ассистенты, дедуплицированы и отсортированы по UUID)
	const rawUserIds = [
		...(resources.userIds ?? []),
		resources.doctorUserId,
		resources.assistantUserId,
	];
	const userIdsToLock = Array.from(
		new Set(
			rawUserIds.filter(
				(id): id is string => typeof id === "string" && id.trim().length > 0,
			),
		),
	).sort();

	if (userIdsToLock.length > 0) {
		await executor
			.select({ id: schema.users.id })
			.from(schema.users)
			.where(
				and(
					eq(schema.users.organizationId, organizationId),
					inArray(schema.users.id, userIdsToLock),
				),
			)
			.orderBy(schema.users.id)
			.for("no key update");
	}

	// Level 3: Пациенты (сортировка по UUID)
	const rawPatientIds = [...(resources.patientIds ?? []), resources.patientId];
	const patientIdsToLock = Array.from(
		new Set(
			rawPatientIds.filter(
				(id): id is string => typeof id === "string" && id.trim().length > 0,
			),
		),
	).sort();

	if (patientIdsToLock.length > 0) {
		await executor
			.select({ id: schema.patients.id })
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					inArray(schema.patients.id, patientIdsToLock),
				),
			)
			.orderBy(schema.patients.id)
			.for("no key update");
	}
}

export const acquireHierarchyLocks = lockAppointmentResources;

/**
 * Ищет приём, который пересекается по времени с кандидатом по любому из
 * ресурсов (кресло, врач, ассистент, пациент), и бросает ошибку с указанием
 * конкретного виновника.
 */
export async function assertNoResourceOverlap(
	executor: DbClientOrTransaction,
	organizationId: string,
	candidate: {
		startsAt: Date;
		endsAt: Date;
		chairId?: string | null | undefined;
		doctorUserId?: string | null | undefined;
		assistantUserId?: string | null | undefined;
		patientId?: string | null | undefined;
		excludeAppointmentId?: string | undefined;
	},
) {
	const conditions: SQL[] = [
		eq(schema.appointments.organizationId, organizationId),
		ne(schema.appointments.status, "cancelled"),
		ne(schema.appointments.status, "no_show"),
		lt(schema.appointments.startsAt, candidate.endsAt),
		gt(schema.appointments.endsAt, candidate.startsAt),
	];
	if (candidate.excludeAppointmentId) {
		conditions.push(ne(schema.appointments.id, candidate.excludeAppointmentId));
	}

	const matchConditions: SQL[] = [];
	if (candidate.chairId)
		matchConditions.push(eq(schema.appointments.chairId, candidate.chairId));
	if (candidate.doctorUserId)
		matchConditions.push(
			eq(schema.appointments.doctorUserId, candidate.doctorUserId),
		);
	if (candidate.assistantUserId)
		matchConditions.push(
			eq(schema.appointments.assistantUserId, candidate.assistantUserId),
		);
	if (candidate.patientId)
		matchConditions.push(
			eq(schema.appointments.patientId, candidate.patientId),
		);
	if (matchConditions.length === 0) return;

	const overlapping = await executor
		.select()
		.from(schema.appointments)
		.where(and(...conditions, or(...matchConditions)))
		.limit(1);

	const ov = overlapping[0];
	if (!ov) return;

	// Порядок сообщений — от самого понятного администратору: пациент важнее
	// врача, врач важнее ассистента, ассистент важнее кресла.
	if (candidate.patientId && ov.patientId === candidate.patientId) {
		throw new Error("У пациента уже есть запись в это время");
	}
	if (candidate.doctorUserId && ov.doctorUserId === candidate.doctorUserId) {
		throw new Error("У врача уже есть запись в это время");
	}
	if (
		candidate.assistantUserId &&
		ov.assistantUserId === candidate.assistantUserId
	) {
		throw new Error("У ассистента уже есть запись в это время");
	}
	throw new Error("Кресло уже занято другой записью в это время");
}

export interface ResourceBelongCheckOptions {
	readonly checkActiveDoctor?: boolean | undefined;
	readonly checkBookableDoctor?: boolean | undefined;
	readonly checkActiveAssistant?: boolean | undefined;
	readonly checkActiveChair?: boolean | undefined;
}

/**
 * ПАЦИЕНТ, ВРАЧ, АССИСТЕНТ И КРЕСЛО ОБЯЗАНЫ ПРИНАДЛЕЖАТЬ ЭТОЙ КЛИНИКЕ.
 * При создании и смене ресурса проверяются isActive = true и клиническая роль врача.
 */
export async function assertAppointmentResourcesBelongToOrganization(
	executor: DbClientOrTransaction,
	organizationId: string,
	input: {
		patientId?: string | null | undefined;
		doctorUserId?: string | null | undefined;
		assistantUserId?: string | null | undefined;
		chairId?: string | null | undefined;
	},
	options?: ResourceBelongCheckOptions,
): Promise<void> {
	const checkActiveDoctor = options?.checkActiveDoctor ?? true;
	const checkBookableDoctor = options?.checkBookableDoctor ?? true;
	const checkActiveAssistant = options?.checkActiveAssistant ?? true;
	const checkActiveChair = options?.checkActiveChair ?? true;

	if (input.patientId) {
		const [patient] = await executor
			.select({ id: schema.patients.id })
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.id, input.patientId),
					eq(schema.patients.organizationId, organizationId),
				),
			)
			.limit(1);
		if (!patient) {
			throw new Error(
				"Пациент не относится к вашей клинике, приём не записан. Обновите список пациентов и выберите карту из своей клиники.",
			);
		}
	}

	if (input.doctorUserId) {
		const [doctor] = await executor
			.select({
				id: schema.users.id,
				isActive: schema.users.isActive,
				role: schema.users.role,
				specialties: schema.users.specialties,
				isMedicalWorker: schema.users.isMedicalWorker,
			})
			.from(schema.users)
			.where(
				and(
					eq(schema.users.id, input.doctorUserId),
					eq(schema.users.organizationId, organizationId),
				),
			)
			.limit(1);
		if (!doctor) {
			throw new Error(
				"Врач не относится к вашей клинике, приём не записан. Обновите список сотрудников и выберите врача своей клиники.",
			);
		}
		if (checkActiveDoctor && !doctor.isActive) {
			throw new Error(
				"Выбранный врач не активен в системе, приём не записан. Выберите активного врача.",
			);
		}
		if (checkBookableDoctor) {
			let clinicMode: string | null = null;
			if (doctor.role === "owner") {
				const [orgRow] = await executor
					.select({ clinicMode: schema.organizations.clinicMode })
					.from(schema.organizations)
					.where(eq(schema.organizations.id, organizationId))
					.limit(1);
				clinicMode = orgRow?.clinicMode ?? null;
			}
			const isPracticingOwner =
				doctor.role === "owner" && doctor.isMedicalWorker === true;
			if (
				doctor.isMedicalWorker === false ||
				(!isPracticingOwner &&
					!isBookableClinician(doctor.role, clinicMode, doctor.specialties))
			) {
				throw new Error(
					"Выбранный сотрудник не является практикующим врачом, приём не записан. Выберите врача.",
				);
			}
		}
	}

	if (input.assistantUserId) {
		const [assistant] = await executor
			.select({
				id: schema.users.id,
				isActive: schema.users.isActive,
			})
			.from(schema.users)
			.where(
				and(
					eq(schema.users.id, input.assistantUserId),
					eq(schema.users.organizationId, organizationId),
				),
			)
			.limit(1);
		if (!assistant) {
			throw new Error(
				"Ассистент не относится к вашей клинике, приём не записан. Обновите список сотрудников и выберите ассистента своей клиники.",
			);
		}
		if (checkActiveAssistant && !assistant.isActive) {
			throw new Error(
				"Выбранный ассистент не активен в системе, приём не записан. Выберите активного ассистента.",
			);
		}
	}

	if (input.chairId) {
		const [chair] = await executor
			.select({
				id: schema.chairs.id,
				isActive: schema.chairs.isActive,
			})
			.from(schema.chairs)
			.where(
				and(
					eq(schema.chairs.id, input.chairId),
					eq(schema.chairs.organizationId, organizationId),
				),
			)
			.limit(1);
		if (!chair) {
			throw new Error(
				"Кресло не относится к вашей клинике, приём не записан. Обновите список кресел и выберите кресло своей клиники.",
			);
		}
		if (checkActiveChair && !chair.isActive) {
			throw new Error(
				"Выбранное кресло не активно в системе, приём не записан. Выберите активное кресло.",
			);
		}
	}
}

/**
 * Единая проверка и атомарное погашение токена удержания слота (CORE-7).
 * Проверяет владельца, пересечение интервала времени и совпадение ресурсов.
 */
export async function consumeOrVerifySlotLeaseTx(
	executor: DbClientOrTransaction,
	organizationId: string,
	params: {
		leaseToken?: string | null | undefined;
		callerUserId?: string | null | undefined;
		chairId?: string | null | undefined;
		doctorUserId?: string | null | undefined;
		startsAt: Date;
		endsAt: Date;
		allowBypass: boolean;
	},
): Promise<void> {
	const {
		leaseToken,
		callerUserId,
		chairId,
		doctorUserId,
		startsAt,
		endsAt,
		allowBypass,
	} = params;

	if (leaseToken) {
		const [lease] = await executor
			.select()
			.from(schema.scheduleSlotLeases)
			.where(
				and(
					eq(schema.scheduleSlotLeases.organizationId, organizationId),
					eq(schema.scheduleSlotLeases.leaseToken, leaseToken),
				),
			)
			.orderBy(asc(schema.scheduleSlotLeases.id))
			.limit(1)
			.for("update");

		if (!lease || lease.expiresAt.getTime() <= Date.now()) {
			if (!allowBypass) {
				throw new Error(
					"Срок резервирования слота истек или токен удержания недействителен",
				);
			}
			return;
		}

		const ownerMismatch = Boolean(
			callerUserId &&
				lease.holderUserId &&
				lease.holderUserId !== callerUserId,
		);
		if (ownerMismatch) {
			if (!allowBypass) {
				throw new Error(
					"Слот временно удерживается другим пользователем — чужой токен резервирования",
				);
			}
			return;
		}

		const timeOverlaps =
			lease.startsAt.getTime() < endsAt.getTime() &&
			lease.endsAt.getTime() > startsAt.getTime();
		const chairMatches = !lease.chairId || lease.chairId === (chairId ?? null);
		const doctorMatches =
			!lease.doctorUserId || lease.doctorUserId === (doctorUserId ?? null);

		if (!timeOverlaps || !chairMatches || !doctorMatches) {
			if (!allowBypass) {
				throw new Error(
					"Срок резервирования слота не соответствует выбранному времени или ресурсу",
				);
			}
			return;
		}

		await executor
			.delete(schema.scheduleSlotLeases)
			.where(
				and(
					eq(schema.scheduleSlotLeases.id, lease.id),
					eq(schema.scheduleSlotLeases.organizationId, organizationId),
				),
			);
		return;
	}

	if (allowBypass) {
		return;
	}

	const leaseResourceConditions: SQL[] = [];
	if (doctorUserId) {
		leaseResourceConditions.push(
			eq(schema.scheduleSlotLeases.doctorUserId, doctorUserId),
		);
	}
	if (chairId) {
		leaseResourceConditions.push(eq(schema.scheduleSlotLeases.chairId, chairId));
	}
	if (leaseResourceConditions.length === 0) {
		return;
	}
	const resourceFilter = or(...leaseResourceConditions);
	if (!resourceFilter) {
		return;
	}

	const whereConditions: SQL[] = [
		eq(schema.scheduleSlotLeases.organizationId, organizationId),
		gt(schema.scheduleSlotLeases.expiresAt, new Date()),
		lt(schema.scheduleSlotLeases.startsAt, endsAt),
		gt(schema.scheduleSlotLeases.endsAt, startsAt),
		resourceFilter,
	];
	// Не блокируем пользователя его же собственным удержанием (анти self-lock для быстрого пути / ИИ).
	if (callerUserId) {
		const foreignOwnerFilter = or(
			isNull(schema.scheduleSlotLeases.holderUserId),
			ne(schema.scheduleSlotLeases.holderUserId, callerUserId),
		);
		if (foreignOwnerFilter) {
			whereConditions.push(foreignOwnerFilter);
		}
	}

	const [activeLease] = await executor
		.select({ id: schema.scheduleSlotLeases.id })
		.from(schema.scheduleSlotLeases)
		.where(and(...whereConditions))
		.limit(1);

	if (activeLease) {
		throw new Error("Слот временно удерживается другим пользователем");
	}
}
