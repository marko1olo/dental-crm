import {
	type AppointmentStatus,
	appointmentStatusSchema,
} from "@dental/shared";

/**
 * Матрица допустимых переходов статуса приёма (канон клиники).
 *
 * Досье R16, P0: до этой матрицы PATCH /api/appointments/:id/status принимал
 * ЛЮБОЙ переход (completed → planned, cancelled → in_treatment) молча, а
 * неизвестный статус записи превращался в "planned" (parseAppointmentStatus).
 *
 * Канон: planned → confirmed → arrived → in_treatment → completed,
 * ответвления cancelled / no_show — с любого «живого» этапа.
 * Back-переход (возврат на более ранний этап или «разархивация»
 * completed/cancelled/no_show) разрешён ТОЛЬКО с явным непустым reason —
 * маршрут записывает его в журнал аудита (recordAuditEventInDb).
 *
 * Это КОД, а не DDL: pg-enum и миграции не тронуты (досье R16: без
 * drizzle-миграций). Легитимные сценарии сохранены: перенос запланированного
 * на другой день не меняет статус (noop), отмена плана — forward.
 */

/** Прямые переходы жизненного цикла: разрешены без условий. */
const FORWARD_TRANSITIONS: Readonly<
	Record<AppointmentStatus, readonly AppointmentStatus[]>
> = {
	planned: ["confirmed", "arrived", "in_treatment", "cancelled", "no_show"],
	confirmed: ["arrived", "in_treatment", "cancelled", "no_show"],
	arrived: ["in_treatment", "cancelled", "no_show"],
	in_treatment: ["completed", "cancelled", "no_show"],
	completed: [],
	cancelled: [],
	no_show: [],
};

/**
 * Back-переходы: возврат на более ранний этап жизненного цикла. Разрешены
 * только с явным reason (аудит пишется маршрутом обновления автоматически).
 */
const BACKWARD_TRANSITIONS: Readonly<
	Record<AppointmentStatus, readonly AppointmentStatus[]>
> = {
	planned: [],
	confirmed: ["planned"],
	arrived: ["planned", "confirmed"],
	in_treatment: ["planned", "confirmed", "arrived"],
	completed: ["planned", "confirmed", "arrived", "in_treatment", "cancelled"],
	cancelled: ["planned", "confirmed", "arrived", "in_treatment"],
	no_show: ["planned", "confirmed", "arrived", "in_treatment", "cancelled"],
};

export type AppointmentStatusTransitionClass =
	"noop" | "forward" | "backward" | "forbidden" | "unknown";

export function isKnownAppointmentStatus(
	raw: string,
): raw is AppointmentStatus {
	return appointmentStatusSchema.safeParse(raw).success;
}

/**
 * Классификация перехода. "unknown" — статус (from или to) не входит в
 * канонический enum: такой переход не «запрещён», он НЕВЫРАЗИМ и должен
 * отдавать честный 4xx, а не молчаливый planned.
 */
export function classifyAppointmentStatusTransition(
	from: string,
	to: string,
): AppointmentStatusTransitionClass {
	if (!isKnownAppointmentStatus(from) || !isKnownAppointmentStatus(to)) {
		return "unknown";
	}
	if (from === to) return "noop";
	if (FORWARD_TRANSITIONS[from].includes(to)) return "forward";
	if (BACKWARD_TRANSITIONS[from].includes(to)) return "backward";
	return "forbidden";
}

/** Русские названия статусов приёма для сообщений об ошибках (без сырых англ. enum). */
const APPOINTMENT_STATUS_LABELS_RU: Readonly<Record<AppointmentStatus, string>> = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "В холле",
	in_treatment: "На приёме",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Неявка",
};

function formatAppointmentStatusRu(status: string): string {
	return isKnownAppointmentStatus(status)
		? APPOINTMENT_STATUS_LABELS_RU[status]
		: status;
}

/** Причина отказа маршруту в человекочитаемом виде (для 409/400). */
export function appointmentStatusTransitionMessage(
	from: string,
	to: string,
	classification: Exclude<AppointmentStatusTransitionClass, "noop" | "forward">,
): string {
	const fromLabel = formatAppointmentStatusRu(from);
	const toLabel = formatAppointmentStatusRu(to);
	if (classification === "unknown") {
		return `Неизвестный статус приёма: «${toLabel}» не входит в перечень статусов расписания. Приём не изменён.`;
	}
	if (classification === "forbidden") {
		const allowed = isKnownAppointmentStatus(from)
			? FORWARD_TRANSITIONS[from]
					.map((status) => APPOINTMENT_STATUS_LABELS_RU[status])
					.join(", ") || "нет"
			: "нет";
		return `Переход статуса приёма «${fromLabel}» → «${toLabel}» запрещён регламентом клиники. Допустимые переходы из «${fromLabel}»: ${allowed}.`;
	}
	return `Переход статуса приёма «${fromLabel}» → «${toLabel}» — возврат на более ранний этап. Укажите причину: она будет записана в журнал аудита.`;
}

/** Отказ перехода: маршрут отдаёт 409 (forbidden/backward без reason) или 400 (unknown). */
export class AppointmentStatusTransitionError extends Error {
	readonly from: string;
	readonly to: string;
	readonly classification: Exclude<
		AppointmentStatusTransitionClass,
		"noop" | "forward"
	>;
	readonly reasonRequired: boolean;

	constructor(
		from: string,
		to: string,
		classification: Exclude<
			AppointmentStatusTransitionClass,
			"noop" | "forward"
		>,
	) {
		super(appointmentStatusTransitionMessage(from, to, classification));
		this.name = "AppointmentStatusTransitionError";
		this.from = from;
		this.to = to;
		this.classification = classification;
		this.reasonRequired = classification === "backward";
	}
}

/** Неизвестный статус записи (БД/вход): честный отказ, а не молчаливый planned. */
export class InvalidAppointmentStatusError extends Error {
	readonly rawStatus: string;

	constructor(rawStatus: string) {
		super(
			`Неизвестный статус приёма: «${rawStatus}» не входит в перечень статусов расписания (planned, confirmed, arrived, in_treatment, completed, cancelled, no_show).`,
		);
		this.name = "InvalidAppointmentStatusError";
		this.rawStatus = rawStatus;
	}
}

/**
 * Гард маршрута: проверить переход и требуемый reason.
 * Бросает AppointmentStatusTransitionError при отказе; unknown-статусы
 * отклоняет через InvalidAppointmentStatusError (честный 4xx).
 */
export function assertAppointmentStatusTransition(
	from: string,
	to: string,
	reason: string | null | undefined,
): void {
	const classification = classifyAppointmentStatusTransition(from, to);
	if (classification === "noop" || classification === "forward") return;
	if (classification === "unknown") {
		throw new InvalidAppointmentStatusError(
			isKnownAppointmentStatus(from) ? to : from,
		);
	}
	if (classification === "backward") {
		const trimmedReason = typeof reason === "string" ? reason.trim() : "";
		if (trimmedReason.length > 0) return;
	}
	throw new AppointmentStatusTransitionError(from, to, classification);
}
