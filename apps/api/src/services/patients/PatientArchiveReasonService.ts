import { formatKopecksToRub, rublesToKopecks } from "@dental/shared";
import { and, asc, eq, gt, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { recordAuditWithMetaInTx } from "../../db/auditQuery.js";
import { inMemoryBlacklist } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { patientAccountBalancesRub } from "../../db/patientsQueryModules/patientBalanceAndDebtsQuery.js";
import {
	appointments,
	autopilotSequences,
	communicationOutbox,
	communicationTasks,
	familyGroups,
	installmentContracts,
	patientArchiveReasons,
	patientArchiveReasonsAndBlacklists,
	patients,
} from "../../db/schema.js";
import {
	type TenantDb,
	onTenantTxCommit,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { enqueuePushSlotDelta } from "../bookingHub/slotLeaseAndBookingService.js";
import { invalidateAppointmentsRemindersBatch } from "../communications/appointmentReminders.js";
import { reverseAbonementUsageOnVisitCancel } from "../loyalty/abonementService.js";
import { scheduleOnAppointmentSlotFreedInTx } from "../revenue/gapFiller/onAppointmentSlotFreed.js";
import { wsBroker } from "../websocketBroker.js";

const archiveLogger = createApiLogger("PatientArchiveReasonService");

const ACTIVE_UPCOMING_APPOINTMENT_STATUSES = [
	"planned",
	"confirmed",
	"arrived",
	"in_treatment",
] as const;

const DECEASED_CANCELLABLE_APPOINTMENT_STATUSES = [
	"planned",
	"confirmed",
	"arrived",
] as const;

const DECEASED_CANCEL_BATCH_SIZE = 200;
const DECEASED_MAX_PER_APPT_EVENTS = 20;

export interface PatientArchivePreconditions {
	readonly activeUpcomingAppointmentsCount: number;
	readonly nextAppointmentAt: string | null;
	readonly accountBalanceKopecks: number;
	readonly unpaidDebtKopecks: number;
	readonly depositKopecks: number;
	readonly familyWalletKopecks: number;
	readonly openInstallmentsCount: number;
	readonly openInstallmentsRemainingKopecks: number;
	readonly hasBlockers: boolean;
}

export class PatientArchivePreconditionError extends Error {
	readonly code = "PatientArchivePreconditionBlocked" as const;
	readonly preconditions: PatientArchivePreconditions;

	constructor(preconditions: PatientArchivePreconditions, message: string) {
		super(message);
		this.name = "PatientArchivePreconditionError";
		this.preconditions = preconditions;
	}
}

export class PatientArchiveNotFoundError extends Error {
	readonly code = "PatientNotFound" as const;

	constructor(message = "Пациент не найден в этой клинике.") {
		super(message);
		this.name = "PatientArchiveNotFoundError";
	}
}

export class PatientArchiveBalanceUnverifiedError extends Error {
	readonly code = "PatientArchiveBalanceUnverified" as const;

	constructor(
		message = "Не удалось проверить баланс пациента — карту не отправили в архив. Проверьте начисления и оплаты в карточке пациента, затем повторите попытку.",
	) {
		super(message);
		this.name = "PatientArchiveBalanceUnverifiedError";
	}
}

function requireSafeKopecks(
	value: bigint | number | null | undefined,
	field: string,
): number {
	const safe = toSafeKopecksNumber(value ?? 0n, Number.NaN);
	if (!Number.isFinite(safe)) {
		throw new RangeError(`Invalid ${field} kopecks value: ${String(value)}`);
	}
	return safe;
}

function formatArchivePreconditionsMessage(preconditions: PatientArchivePreconditions): string {
	const parts: string[] = [];
	if (preconditions.activeUpcomingAppointmentsCount > 0) {
		parts.push(
			preconditions.activeUpcomingAppointmentsCount === 1
				? "1 предстоящая запись"
				: `предстоящих записей: ${preconditions.activeUpcomingAppointmentsCount}`,
		);
	}
	if (preconditions.unpaidDebtKopecks > 0) {
		parts.push(`долг ${formatKopecksToRub(preconditions.unpaidDebtKopecks)}`);
	}
	if (preconditions.depositKopecks > 0) {
		parts.push(`переплата ${formatKopecksToRub(preconditions.depositKopecks)}`);
	}
	if (preconditions.familyWalletKopecks > 0) {
		parts.push(`остаток семейного депозита ${formatKopecksToRub(preconditions.familyWalletKopecks)}`);
	}
	if (preconditions.openInstallmentsCount > 0) {
		parts.push(
			preconditions.openInstallmentsRemainingKopecks > 0
				? `открытая рассрочка (${formatKopecksToRub(preconditions.openInstallmentsRemainingKopecks)})`
				: `открытых рассрочек: ${preconditions.openInstallmentsCount}`,
		);
	}
	return `Карту пока не отправили в архив — найдено: ${parts.join(", ")}. Отмените записи и закройте расчёты или подтвердите архивацию принудительно.`;
}

export interface ArchiveReasonDto {
	id: string;
	organizationId: string;
	code: string;
	name: string;
	description: string | null;
	legalBasis: string;
	isBookingBlocked: boolean;
	requiresDocumentation: boolean;
	isDefault: boolean;
	isActive: boolean;
	createdAt: Date;
	updatedAt: Date;
}

export const DEFAULT_323_FZ_ARCHIVE_REASONS = [
	{
		code: "RELOCATION",
		name: "Смена места жительства / переезд в другой регион",
		description:
			"Пациент переехал на постоянное место жительства в другой субъект РФ или за пределы РФ",
		legalBasis:
			"Федеральный закон от 21.11.2011 № 323-ФЗ, ст. 21 (Выбор гражданином медицинской организации)",
		isBookingBlocked: true,
		requiresDocumentation: false,
		isDefault: true,
	},
	{
		code: "REFUSAL_OF_CARE",
		name: "Отказ пациента от медицинского вмешательства / расторжение договора",
		description:
			"Письменный отказ пациента от продолжения лечения или расторжение договора на оказание платных медицинских услуг",
		legalBasis:
			"Федеральный закон от 21.11.2011 № 323-ФЗ, ст. 20; Гражданский кодекс РФ, ст. 782",
		isBookingBlocked: true,
		requiresDocumentation: true,
		isDefault: true,
	},
	{
		code: "DECEASED",
		name: "Смерть пациента",
		description:
			"Фиксация факта смерти пациента со сдачей медицинской карты приёма в постоянный архив на 25 лет",
		legalBasis:
			"Федеральный закон от 21.11.2011 № 323-ФЗ, ст. 67; Приказ Минздрава России от 15.12.2014 № 834н",
		isBookingBlocked: true,
		requiresDocumentation: true,
		isDefault: true,
	},
	{
		code: "RETENTION_PERIOD_EXPIRED",
		name: "Истечение установленного срока хранения медицинской карты",
		description:
			"Истечение нормативного 25-летнего срока архивного хранения медицинской карты приёма",
		legalBasis:
			"Приказ Минздрава СССР от 04.10.1980 № 1030 / Письмо Минздрава России от 07.12.2015 № 13-2/1538",
		isBookingBlocked: true,
		requiresDocumentation: false,
		isDefault: true,
	},
	{
		code: "NON_COMPLIANCE_TREATMENT",
		name: "Систематическое нарушение режима лечения и срыв приемов",
		description:
			"Неоднократная неявка на назначенные приемы без уведомления, невыполнение предписаний врача, влекущее срыв плана лечения",
		legalBasis:
			"Федеральный закон от 21.11.2011 № 323-ФЗ, ст. 27 (Обязанности граждан в сфере охраны здоровья)",
		isBookingBlocked: true,
		requiresDocumentation: true,
		isDefault: true,
	},
	{
		code: "STAFF_THREAT_CONFLICT",
		name: "Отказ от наблюдения пациента при агрессии и угрозе персоналу",
		description:
			"Отказ лечащего врача от наблюдения и лечения по согласованию с главным врачом клиники при отсутствии угрозы жизни",
		legalBasis:
			"Федеральный закон от 21.11.2011 № 323-ФЗ, ст. 70 ч. 3; ст. 11 ч. 2",
		isBookingBlocked: true,
		requiresDocumentation: true,
		isDefault: true,
	},
	{
		code: "DUPLICATE_CARD_MERGED",
		name: "Дублирующая карта, объединенная с основной",
		description:
			"Карточка объединена в единую мастер-карту пациента при разборе дублей",
		legalBasis:
			"Приказ Минздрава России от 15.12.2014 № 834н (ведение единой медкарты)",
		isBookingBlocked: true,
		requiresDocumentation: false,
		isDefault: true,
	},
	{
		code: "OTHER",
		name: "Иная причина архивации",
		description:
			"Списание в архив по индивидуальному основанию с указанием деталей в комментарии",
		legalBasis: "Федеральный закон от 21.11.2011 № 323-ФЗ",
		isBookingBlocked: false,
		requiresDocumentation: false,
		isDefault: true,
	},
];

export class PatientArchiveReasonService {
	/**
	 * Гарантирует наличие стандартных причин архивации по 323-ФЗ для клиники.
	 */
	static async ensureDefaultReasons(
		organizationId: string,
		passedTx?: TenantDb,
	): Promise<void> {
		const run = async (tx: TenantDb) => {
			const existing = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(patientArchiveReasons)
				.where(eq(patientArchiveReasons.organizationId, organizationId));

			const firstExisting = existing[0];
			if ((firstExisting?.count ?? 0) === 0) {
				const values = DEFAULT_323_FZ_ARCHIVE_REASONS.map((r) => ({
					organizationId,
					code: r.code,
					name: r.name,
					description: r.description,
					legalBasis: r.legalBasis,
					isBookingBlocked: r.isBookingBlocked,
					requiresDocumentation: r.requiresDocumentation,
					isDefault: r.isDefault,
					isActive: true,
				}));

				await tx.insert(patientArchiveReasons).values(values);
			}
		};
		if (passedTx) {
			await run(passedTx);
		} else {
			await withTenantWriteCtx(organizationId, run);
		}
	}

	/**
	 * Чистое read-only чтение причин списания в архив без INSERT (безопасно для READ ONLY TX).
	 * Если в БД для организации ещё нет записей, возвращает нормативный список по 323-ФЗ.
	 */
	static async listReasonsReadOnly(
		organizationId: string,
		tx: TenantDb,
		options?: { includeInactive?: boolean | undefined },
	): Promise<ArchiveReasonDto[]> {
		const whereClause = options?.includeInactive
			? eq(patientArchiveReasons.organizationId, organizationId)
			: and(
					eq(patientArchiveReasons.organizationId, organizationId),
					eq(patientArchiveReasons.isActive, true),
				);

		const rows = await tx
			.select()
			.from(patientArchiveReasons)
			.where(whereClause);

		if (rows.length > 0) {
			return rows.map((r) => ({
				...r,
				createdAt: new Date(r.createdAt),
				updatedAt: new Date(r.updatedAt),
			}));
		}

		const now = new Date();
		return DEFAULT_323_FZ_ARCHIVE_REASONS.map((r) => ({
			id: `default-${r.code}`,
			organizationId,
			code: r.code,
			name: r.name,
			description: r.description,
			legalBasis: r.legalBasis,
			isBookingBlocked: r.isBookingBlocked,
			requiresDocumentation: r.requiresDocumentation,
			isDefault: r.isDefault,
			isActive: true,
			createdAt: now,
			updatedAt: now,
		}));
	}

	/**
	 * Возвращает список причин списания в архив клиники.
	 */
	static async listReasons(
		organizationId: string,
		options?: { includeInactive?: boolean; tx?: TenantDb | undefined },
	): Promise<ArchiveReasonDto[]> {
		const passedTx = options?.tx;
		await this.ensureDefaultReasons(organizationId, passedTx);

		const run = async (tx: TenantDb) => {
			const whereClause = options?.includeInactive
				? eq(patientArchiveReasons.organizationId, organizationId)
				: and(
						eq(patientArchiveReasons.organizationId, organizationId),
						eq(patientArchiveReasons.isActive, true),
					);

			const rows = await tx
				.select()
				.from(patientArchiveReasons)
				.where(whereClause);

			return rows.map((r) => ({
				...r,
				createdAt: new Date(r.createdAt),
				updatedAt: new Date(r.updatedAt),
			}));
		};
		return passedTx ? run(passedTx) : withTenantReadCtx(organizationId, run);
	}

	/**
	 * Получение причины по коду.
	 */
	static async getReasonByCode(
		organizationId: string,
		code: string,
		passedTx?: TenantDb,
	): Promise<ArchiveReasonDto | null> {
		await this.ensureDefaultReasons(organizationId, passedTx);

		const run = async (tx: TenantDb) => {
			const rows = await tx
				.select()
				.from(patientArchiveReasons)
				.where(
					and(
						eq(patientArchiveReasons.organizationId, organizationId),
						eq(patientArchiveReasons.code, code),
					),
				)
				.limit(1);

			const firstRow = rows[0];
			if (!firstRow) return null;
			return {
				...firstRow,
				createdAt: new Date(firstRow.createdAt),
				updatedAt: new Date(firstRow.updatedAt),
			};
		};
		return passedTx ? run(passedTx) : withTenantReadCtx(organizationId, run);
	}

	/**
	 * Добавление пользовательской причины архивации клиникой.
	 */
	static async createCustomReason(
		organizationId: string,
		input: {
			code: string;
			name: string;
			description?: string;
			legalBasis: string;
			isBookingBlocked?: boolean;
			requiresDocumentation?: boolean;
		},
		passedTx?: TenantDb,
	): Promise<ArchiveReasonDto> {
		const run = async (tx: TenantDb) => {
			const [inserted] = await tx
				.insert(patientArchiveReasons)
				.values({
					organizationId,
					code: input.code.trim().toUpperCase(),
					name: input.name.trim(),
					description: input.description?.trim() || null,
					legalBasis: input.legalBasis.trim(),
					isBookingBlocked: input.isBookingBlocked ?? true,
					requiresDocumentation: input.requiresDocumentation ?? false,
					isDefault: false,
					isActive: true,
				})
				.returning();

			if (!inserted) {
				throw new Error("Не удалось создать причину архивации.");
			}

			return {
				id: inserted.id,
				organizationId: inserted.organizationId,
				code: inserted.code,
				name: inserted.name,
				description: inserted.description ?? null,
				legalBasis: inserted.legalBasis,
				isBookingBlocked: inserted.isBookingBlocked,
				requiresDocumentation: inserted.requiresDocumentation,
				isDefault: inserted.isDefault,
				isActive: inserted.isActive,
				createdAt: new Date(inserted.createdAt),
				updatedAt: new Date(inserted.updatedAt),
			};
		};
		return passedTx ? run(passedTx) : withTenantWriteCtx(organizationId, run);
	}

	/**
	 * Проверяет активные будущие записи, долг, переплату и остаток семейного кошелька
	 * перед переводом карты в архив.
	 */
	static async inspectArchivePreconditions(
		organizationId: string,
		patientId: string,
		tx: TenantDb,
		familyGroupId?: string | null,
	): Promise<PatientArchivePreconditions> {
		const now = new Date();
		const upcomingRows = await tx
			.select({
				startsAt: appointments.startsAt,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					eq(appointments.patientId, patientId),
					inArray(appointments.status, [...ACTIVE_UPCOMING_APPOINTMENT_STATUSES]),
					gte(appointments.startsAt, now),
				),
			)
			.orderBy(asc(appointments.startsAt));

		const activeUpcomingAppointmentsCount = upcomingRows.length;
		const nextAppointmentAt = upcomingRows[0]?.startsAt
			? new Date(upcomingRows[0].startsAt).toISOString()
			: null;

		const balances = await patientAccountBalancesRub(organizationId, [patientId], tx);
		const balanceRub = balances.get(patientId);
		if (
			balanceRub === null ||
			balanceRub === undefined ||
			typeof balanceRub !== "number" ||
			!Number.isFinite(balanceRub)
		) {
			throw new PatientArchiveBalanceUnverifiedError();
		}
		const accountBalanceKopecks = rublesToKopecks(balanceRub);
		const unpaidDebtKopecks = accountBalanceKopecks < 0 ? -accountBalanceKopecks : 0;
		const depositKopecks = accountBalanceKopecks > 0 ? accountBalanceKopecks : 0;

		let familyWalletKopecks = 0;
		if (familyGroupId) {
			const [group] = await tx
				.select({
					balanceKopecks: familyGroups.balanceKopecks,
				})
				.from(familyGroups)
				.where(
					and(
						eq(familyGroups.id, familyGroupId),
						eq(familyGroups.organizationId, organizationId),
					),
				)
				.limit(1);
			const groupBalanceKop = group?.balanceKopecks ?? 0n;
			const safeGroupBalanceKop = group
				? requireSafeKopecks(groupBalanceKop, "familyGroups.balanceKopecks")
				: 0;
			if (groupBalanceKop > 0n) {
				const [otherActiveMember] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							eq(patients.familyGroupId, familyGroupId),
							eq(patients.status, "active"),
							isNull(patients.mergedIntoPatientId),
							ne(patients.id, patientId),
						),
					)
					.limit(1);
				if (!otherActiveMember) {
					familyWalletKopecks = safeGroupBalanceKop;
				}
			}
		}

		const installmentRows = await tx
			.select({
				remainingAmountKopecks: installmentContracts.remainingAmountKopecks,
			})
			.from(installmentContracts)
			.where(
				and(
					eq(installmentContracts.organizationId, organizationId),
					eq(installmentContracts.patientId, patientId),
					inArray(installmentContracts.status, ["active", "overdue"]),
				),
			);
		const openInstallmentsCount = installmentRows.length;
		let openInstallmentsRemainingKopBig = 0n;
		for (const row of installmentRows) {
			const rowKop = row.remainingAmountKopecks ?? 0n;
			const rowSafe = requireSafeKopecks(
				rowKop,
				"installmentContracts.remainingAmountKopecks",
			);
			openInstallmentsRemainingKopBig +=
				typeof rowKop === "bigint" ? rowKop : BigInt(rowSafe);
		}
		const openInstallmentsRemainingKopecks = requireSafeKopecks(
			openInstallmentsRemainingKopBig,
			"installmentContracts.remainingAmountKopecks.total",
		);

		const hasBlockers =
			activeUpcomingAppointmentsCount > 0 ||
			unpaidDebtKopecks > 0 ||
			depositKopecks > 0 ||
			familyWalletKopecks > 0 ||
			openInstallmentsCount > 0;

		return {
			activeUpcomingAppointmentsCount,
			nextAppointmentAt,
			accountBalanceKopecks,
			unpaidDebtKopecks,
			depositKopecks,
			familyWalletKopecks,
			openInstallmentsCount,
			openInstallmentsRemainingKopecks,
			hasBlockers,
		};
	}

	private static async closeOpenCommunicationsForPatientInTx(
		tx: TenantDb,
		organizationId: string,
		patientId: string,
		reasonCode: string,
		now: Date,
	): Promise<void> {
		const isDeceased = reasonCode.trim().toUpperCase() === "DECEASED";
		const stopReason = isDeceased ? "patient_deceased" : "patient_blacklisted";
		const humanMessage = isDeceased
			? "Отправка отменена: смерть пациента"
			: "Отправка отменена: пациент внесён в чёрный список";

		await tx
			.update(communicationTasks)
			.set({
				status: "skipped",
				lastEventAt: now,
				lastErrorMessage: humanMessage,
			})
			.where(
				and(
					eq(communicationTasks.organizationId, organizationId),
					eq(communicationTasks.patientId, patientId),
					inArray(communicationTasks.status, ["scheduled", "queued", "needs_call"]),
				),
			);

		await tx
			.update(autopilotSequences)
			.set({
				status: "stopped_manual",
				stopReason,
				nextStepAt: null,
				updatedAt: now,
			})
			.where(
				and(
					eq(autopilotSequences.organizationId, organizationId),
					eq(autopilotSequences.patientId, patientId),
					inArray(autopilotSequences.status, ["active", "paused_ai", "waiting_human", "snoozed"]),
				),
			);

		await tx
			.update(communicationOutbox)
			.set({
				status: "suppressed",
				lockedAt: null,
				lockedBy: null,
				lastErrorClass: stopReason,
				lastErrorMessage: humanMessage,
				updatedAt: now,
			})
			.where(
				and(
					eq(communicationOutbox.organizationId, organizationId),
					eq(communicationOutbox.patientId, patientId),
					eq(communicationOutbox.status, "queued"),
				),
			);
	}

	private static async cancelFutureAppointmentsForDeceasedInTx(
		tx: TenantDb,
		organizationId: string,
		patientId: string,
		actorUserId: string | null | undefined,
		now: Date,
	): Promise<number> {
		const cancelTag = "[Отмена: смерть пациента]";
		let totalCancelled = 0;
		const cancelledPreview: Array<{
			id: string;
			status: string;
			doctorUserId: string | null;
			chairId: string | null;
			startsAt: Date;
			endsAt: Date;
		}> = [];

		while (true) {
			const rowsToCancel = await tx
				.select({
					id: appointments.id,
					status: appointments.status,
					doctorUserId: appointments.doctorUserId,
					chairId: appointments.chairId,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						eq(appointments.patientId, patientId),
						inArray(appointments.status, [...DECEASED_CANCELLABLE_APPOINTMENT_STATUSES]),
						gt(appointments.startsAt, now),
					),
				)
				.orderBy(asc(appointments.id))
				.limit(DECEASED_CANCEL_BATCH_SIZE)
				.for("update");

			if (rowsToCancel.length === 0) {
				break;
			}

			const cancelIds = rowsToCancel.map((row) => row.id);
			await tx
				.update(appointments)
				.set({
					status: "cancelled",
					updatedAt: now,
					comment: sql`CASE WHEN ${appointments.comment} IS NULL OR ${appointments.comment} = '' THEN ${cancelTag} ELSE ${appointments.comment} || ' | ' || ${cancelTag} END`,
				})
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						eq(appointments.patientId, patientId),
						inArray(appointments.id, cancelIds),
					),
				);

			await invalidateAppointmentsRemindersBatch(
				organizationId,
				cancelIds,
				"Приём отменён: смерть пациента",
				tx,
			);

			for (const appt of rowsToCancel) {
				await recordAuditWithMetaInTx(tx, organizationId, {
					entityType: "appointment",
					entityId: appt.id,
					patientId,
					action: "appointment_cancel",
					reason: "patient_deceased",
					actorUserId: actorUserId ?? null,
					meta: {
						oldState: {
							status: appt.status,
							startsAt: appt.startsAt.toISOString(),
							endsAt: appt.endsAt.toISOString(),
						},
						newState: {
							status: "cancelled",
							reasonCode: "DECEASED",
						},
					},
				});

				await reverseAbonementUsageOnVisitCancel(tx, organizationId, {
					appointmentId: appt.id,
					reason: "patient_deceased",
				});

				if (cancelledPreview.length < DECEASED_MAX_PER_APPT_EVENTS) {
					cancelledPreview.push({
						id: appt.id,
						status: appt.status,
						doctorUserId: appt.doctorUserId ?? null,
						chairId: appt.chairId ?? null,
						startsAt: appt.startsAt,
						endsAt: appt.endsAt,
					});
				}
			}

			totalCancelled += rowsToCancel.length;
			if (rowsToCancel.length < DECEASED_CANCEL_BATCH_SIZE) {
				break;
			}
		}

		// Агрегируем пост-коммит оповещения: при >20 отменённых записях не создаём
		// шторм из сотен WS-сообщений и фоновых задач push_slot_delta / gap-filler.
		if (totalCancelled > 0) {
			const isBulkStorm = totalCancelled > DECEASED_MAX_PER_APPT_EVENTS;
			onTenantTxCommit(() => {
				if (isBulkStorm) {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "APPOINTMENT_UPDATED",
						payload: {
							patientId,
							status: "cancelled",
							reason: "patient_deceased",
							source: "patient_archive_deceased_bulk",
							cancelledCount: totalCancelled,
							requiresRefresh: true,
						},
					});
				} else {
					for (const appt of cancelledPreview) {
						wsBroker.broadcastToOrganization(organizationId, {
							type: "APPOINTMENT_UPDATED",
							payload: {
								appointmentId: appt.id,
								patientId,
								status: "cancelled",
								reason: "patient_deceased",
								source: "patient_archive_deceased",
							},
						});
					}
				}

				for (const appt of cancelledPreview) {
					void enqueuePushSlotDelta(organizationId, {
						appointmentId: appt.id,
						doctorUserId: appt.doctorUserId,
						chairId: appt.chairId,
						startsAt: appt.startsAt.toISOString(),
						endsAt: appt.endsAt.toISOString(),
						event: "cancelled",
					}).catch((err: unknown) => {
						archiveLogger.warn(
							{ err: safeLogError(err), organizationId, appointmentId: appt.id },
							"[archivePatient] Не удалось поставить дельту слота при отмене приёма умершего пациента",
						);
					});
				}

				if (isBulkStorm) {
					archiveLogger.warn(
						{ organizationId, patientId, totalCancelled, pushedDeltas: cancelledPreview.length },
						"[archivePatient] Массовая отмена записей DECEASED: WS и push_slot_delta ограничены пакетом",
					);
				}
			});
		}

		// Gap-filler запускаем только для небольших отмен (<=20), чтобы массовая
		// отмена исторических/серийных дублей умершего пациента не забивала pg.Pool.
		if (totalCancelled > 0 && totalCancelled <= DECEASED_MAX_PER_APPT_EVENTS) {
			for (const appt of cancelledPreview) {
				scheduleOnAppointmentSlotFreedInTx({
					organizationId,
					appointmentId: appt.id,
					previousStatus: appt.status,
					nextStatus: "cancelled",
					source: "crm_mutation",
					now,
				});
			}
		}

		return totalCancelled;
	}

	/**
	 * Списание карты пациента в архив с фиксацией правового обоснования по 323-ФЗ
	 * и проверкой будущих записей, долга и депозита.
	 */
	static async archivePatient(
		organizationId: string,
		input: {
			patientId: string;
			reasonCode?: string | undefined;
			archiveReason?: string | undefined;
			notes?: string | undefined;
			isBlacklisted?: boolean | undefined;
			blacklistReason?: string | undefined;
			forceArchive?: boolean | undefined;
			actorUserId?: string | null | undefined;
			tx?: TenantDb | undefined;
		},
	): Promise<{
		success: boolean;
		isBookingBlocked: boolean;
		legalBasis: string;
		reasonName: string;
		preconditions: PatientArchivePreconditions;
		cancelledAppointmentsCount: number;
	}> {
		const run = async (tx: TenantDb) => {
			await this.ensureDefaultReasons(organizationId, tx);

			// 1. Блокируем и проверяем пациента
			const [patient] = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					familyGroupId: patients.familyGroupId,
				})
				.from(patients)
				.where(
					and(
						eq(patients.id, input.patientId),
						eq(patients.organizationId, organizationId),
					),
				)
				.orderBy(asc(patients.id))
				.for("no key update")
				.limit(1);

			if (!patient) {
				throw new PatientArchiveNotFoundError();
			}

			// 1б. Защита от тихой потери денег и предстоящих записей при архивации
			const preconditions = await this.inspectArchivePreconditions(
				organizationId,
				input.patientId,
				tx,
				patient.familyGroupId,
			);
			if (preconditions.hasBlockers && input.forceArchive !== true) {
				throw new PatientArchivePreconditionError(
					preconditions,
					formatArchivePreconditionsMessage(preconditions),
				);
			}

			// 2. Ищем причину по нормализованному коду или fallback
			const normalizedReasonCode = input.reasonCode?.trim().toUpperCase();
			let reason: ArchiveReasonDto | null = null;
			if (normalizedReasonCode) {
				reason = await this.getReasonByCode(organizationId, normalizedReasonCode, tx);
			}

			const reasonCode = reason?.code ?? normalizedReasonCode ?? "OTHER";
			const reasonName =
				reason?.name ?? input.archiveReason ?? "Списание в архив";
			const legalBasis =
				reason?.legalBasis ??
				"Федеральный закон от 21.11.2011 № 323-ФЗ (Архивное хранение медицинской документации)";
			const isBookingBlocked =
				(reason?.isBookingBlocked ?? true) || Boolean(input.isBlacklisted);
			const now = new Date();

			// 3. Обновляем статус пациента
			await tx
				.update(patients)
				.set({ status: "archived", updatedAt: now })
				.where(
					and(
						eq(patients.id, input.patientId),
						eq(patients.organizationId, organizationId),
					),
				);

			// 3б. При фиксации смерти отменяем будущие незавершённые приёмы (с сохранением истории и completed/in_treatment)
			const normalizedCodeUpper = reasonCode.trim().toUpperCase();
			const cancelledAppointmentsCount =
				normalizedCodeUpper === "DECEASED"
					? await this.cancelFutureAppointmentsForDeceasedInTx(
							tx,
							organizationId,
							input.patientId,
							input.actorUserId,
							now,
						)
					: 0;

			// 3в. Для DECEASED или чёрного списка пакетно закрываем открытые задачи звонков,
			// активные/отложенные автоворонки и неотправленные сообщения в очереди.
			if (normalizedCodeUpper === "DECEASED" || input.isBlacklisted) {
				await this.closeOpenCommunicationsForPatientInTx(
					tx,
					organizationId,
					input.patientId,
					normalizedCodeUpper,
					now,
				);
			}

			// 4. Фиксируем запись в журнале архива и черных списков
			await tx.insert(patientArchiveReasonsAndBlacklists).values({
				organizationId,
				patientId: input.patientId,
				patientName: patient.fullName,
				archiveReason: reasonName,
				reasonCode,
				legalBasis,
				isBlacklisted: Boolean(input.isBlacklisted),
				isBookingBlocked,
				warningBadge: input.isBlacklisted
					? "Чёрный список (запрет записи)"
					: isBookingBlocked
						? "Архив (запись заблокирована)"
						: "Архив",
				blacklistReason: input.blacklistReason || input.notes || null,
				archivedBy: input.actorUserId || null,
			});

			// 5. Синхронизируем быстрый кэш строго после COMMIT транзакции
			if (isBookingBlocked) {
				onTenantTxCommit(() => {
					inMemoryBlacklist.add(`${organizationId}:${input.patientId}`);
				});
			}

			return {
				success: true,
				isBookingBlocked,
				legalBasis,
				reasonName,
				preconditions,
				cancelledAppointmentsCount,
			};
		};
		return input.tx ? run(input.tx) : withTenantWriteCtx(organizationId, run);
	}

	/**
	 * Разархивация пациента и восстановление возможности записи.
	 */
	static async unarchivePatient(
		organizationId: string,
		patientId: string,
		passedTx?: TenantDb,
	): Promise<{ success: boolean }> {
		const run = async (tx: TenantDb) => {
			await tx
				.update(patients)
				.set({ status: "active" })
				.where(
					and(
						eq(patients.id, patientId),
						eq(patients.organizationId, organizationId),
					),
				);

			// Снимаем признак блокировки в таблице причин
			await tx
				.update(patientArchiveReasonsAndBlacklists)
				.set({ isBookingBlocked: false, isBlacklisted: false })
				.where(
					and(
						eq(patientArchiveReasonsAndBlacklists.organizationId, organizationId),
						eq(patientArchiveReasonsAndBlacklists.patientId, patientId),
					),
				);

			onTenantTxCommit(() => {
				inMemoryBlacklist.delete(`${organizationId}:${patientId}`);
			});

			return { success: true };
		};
		return passedTx ? run(passedTx) : withTenantWriteCtx(organizationId, run);
	}

	/**
	 * Проверка, заблокирована ли запись пациента (в архиве с запретом записи или в черном списке).
	 */
	static async checkBookingBlock(
		organizationId: string,
		patientId: string,
		passedTx?: TenantDb,
	): Promise<{ isBlocked: boolean; reason?: string; legalBasis?: string }> {
		if (inMemoryBlacklist.has(`${organizationId}:${patientId}`)) {
			return {
				isBlocked: true,
				reason: "Пациент внесён в архив / чёрный список с запретом записи",
				legalBasis: "Федеральный закон от 21.11.2011 № 323-ФЗ",
			};
		}

		const run = async (tx: TenantDb) => {
			// Проверяем статус в patients
			const [patient] = await tx
				.select({ id: patients.id, status: patients.status })
				.from(patients)
				.where(
					and(
						eq(patients.id, patientId),
						eq(patients.organizationId, organizationId),
					),
				)
				.limit(1);

			// Проверяем таблицу блокировок
			const rows = await tx
				.select()
				.from(patientArchiveReasonsAndBlacklists)
				.where(
					and(
						eq(patientArchiveReasonsAndBlacklists.organizationId, organizationId),
						eq(patientArchiveReasonsAndBlacklists.patientId, patientId),
						eq(patientArchiveReasonsAndBlacklists.isBookingBlocked, true),
					),
				)
				.limit(1);

			const blockedRow = rows[0];
			if (blockedRow) {
				onTenantTxCommit(() => {
					inMemoryBlacklist.add(`${organizationId}:${patientId}`);
				});
				return {
					isBlocked: true,
					reason: blockedRow.archiveReason || blockedRow.blacklistReason || "Архив",
					legalBasis:
						blockedRow.legalBasis ||
						"Федеральный закон от 21.11.2011 № 323-ФЗ",
				};
			}

			// Если пациент имеет статус 'archived', но нет отдельной записи блокировки — по закону 323-ФЗ архивная карта также блокирует прием
			if (patient?.status === "archived") {
				onTenantTxCommit(() => {
					inMemoryBlacklist.add(`${organizationId}:${patientId}`);
				});
				return {
					isBlocked: true,
					reason: "Карта пациента находится в архиве",
					legalBasis:
						"Приказ Минздрава России от 15.12.2014 № 834н (архивный статус медицинской карты приёма)",
				};
			}

			return { isBlocked: false };
		};
		return passedTx ? run(passedTx) : withTenantReadCtx(organizationId, run);
	}
}
