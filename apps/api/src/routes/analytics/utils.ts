/**
 * Pure Utility Functions for Analytics Module (Layer 1)
 * Preserves 100% verbatim logic from legacy analytics.ts
 */

/**
 * Извлекает метку времени создания (Unix epoch ms) из UUIDv7.
 * В UUIDv7 первые 48 бит (12 hex-символов) содержат миллисекунды от Unix Epoch.
 */
export function extractCreatedAtFromUuidV7(id: string | null | undefined): Date | null {
	if (!id || typeof id !== "string") return null;
	const clean = id.replace(/-/g, "");
	if (clean.length < 13) return null;
	// Проверяем версию UUID (13-й hex-символ должен быть '7')
	if (clean[12] !== "7") return null;

	const hexTime = clean.slice(0, 12);
	const ms = parseInt(hexTime, 16);
	if (isNaN(ms) || ms < 1577836800000 || ms > 2524608000000) {
		return null;
	}
	return new Date(ms);
}

/**
 * Алгоритм 15-минутного окна конверсии повторной записи (Врач vs Администратор):
 * \Delta t = \text{created\_at} - \text{completed\_at}.
 * Если повторная запись создана в течение 15 минут после завершения визита (\Delta t \le 15 мин),
 * конверсия атрибутируется Врачу (запись создана у кресла).
 * Если \Delta t > 15 мин или визит не предшествовал записи, конверсия атрибутируется Администратору/Ресепшену.
 */
export function calculateRebookingDeltaMinutes(
	createdAt: Date | string,
	completedAt: Date | string,
	isSoloDoctor = false,
): {
	deltaMinutes: number;
	creditedRole: "doctor" | "administrator";
	attributionReason: "chairside_rebooking_under_15m" | "frontdesk_rebooking_over_15m";
} {
	const created = typeof createdAt === "string" ? new Date(createdAt) : createdAt;
	const completed = typeof completedAt === "string" ? new Date(completedAt) : completedAt;
	const diffMs = created.getTime() - completed.getTime();
	const deltaMinutes = Math.floor(diffMs / 60000);

	// В соло-режиме (1–2 кресла, субаренда, solo doctor) нет администратора на ресепшене (Мандат 8n).
	// Все 100% повторных записей атрибутируются врачу у кресла.
	if (isSoloDoctor) {
		return {
			deltaMinutes: Math.max(0, deltaMinutes),
			creditedRole: "doctor",
			attributionReason: "chairside_rebooking_under_15m",
		};
	}

	if (deltaMinutes <= 15) {
		return {
			deltaMinutes: Math.max(0, deltaMinutes),
			creditedRole: "doctor",
			attributionReason: "chairside_rebooking_under_15m",
		};
	}

	return {
		deltaMinutes,
		creditedRole: "administrator",
		attributionReason: "frontdesk_rebooking_over_15m",
	};
}

/**
 * [F7] Жадное сопоставление визит → ближайший последующий приём.
 *
 * Выделено из rebookingRoutes.ts, чтобы известные сценарии покрыть
 * юнит-тестом (семантика 1:1 при выносе O(V×A) скана в O(V+A) бакеты).
 * Алгоритм точно прежний:
 *  - кандидат исключается, если это тот же приём, что породил визит,
 *    или он уже занят другим визитом (processedApptIds);
 *  - окно: deltaMs >= -30 минут (запись у кресла возможна прямо во время приёма);
 *  - победитель: минимальная дельта, при равенстве — первый в порядке пула;
 *  - визиты обрабатываются в порядке массива.
 */
export interface RebookingVisitInput {
	visitId: string;
	patientId: string | null;
	appointmentId: string | null;
	signedAt: Date | null;
	updatedAt: Date | null;
	appointmentEndsAt: Date | null;
	createdAt: Date;
}

export interface RebookingCandidateInput {
	id: string;
	patientId: string | null;
	createdAt: Date | null;
	startsAt: Date;
}

export interface RebookingMatch<V, A> {
	visit: V;
	candidate: A;
	deltaMs: number;
}

/** Окно кандидата: запись у кресла бывает прямо во время приёма. */
export const REBOOKING_CANDIDATE_WINDOW_BEFORE_MS = 30 * 60 * 1000;

export function matchRebookingCandidates<
	V extends RebookingVisitInput,
	A extends RebookingCandidateInput,
>(
	completedVisits: readonly V[],
	appointmentsPool: readonly A[],
): Array<RebookingMatch<V, A>> {
	const poolByPatient = new Map<string, A[]>();
	for (const appt of appointmentsPool) {
		if (!appt.patientId) continue;
		const bucket = poolByPatient.get(appt.patientId);
		if (bucket) {
			bucket.push(appt);
		} else {
			poolByPatient.set(appt.patientId, [appt]);
		}
	}

	const matches: Array<RebookingMatch<V, A>> = [];
	const processedApptIds = new Set<string>();

	for (const visit of completedVisits) {
		const completedAt =
			visit.signedAt ?? visit.updatedAt ?? visit.appointmentEndsAt ?? visit.createdAt;

		const patientAppts = (
			visit.patientId ? (poolByPatient.get(visit.patientId) ?? []) : []
		).filter((a) => a.id !== visit.appointmentId && !processedApptIds.has(a.id));

		let candidateAppt: A | null = null;
		let minDeltaMs = Number.POSITIVE_INFINITY;

		for (const appt of patientAppts) {
			const apptCreatedAt = appt.createdAt ?? appt.startsAt;
			const deltaMs = apptCreatedAt.getTime() - completedAt.getTime();

			if (deltaMs >= -REBOOKING_CANDIDATE_WINDOW_BEFORE_MS && deltaMs < minDeltaMs) {
				minDeltaMs = deltaMs;
				candidateAppt = appt;
			}
		}

		if (candidateAppt) {
			processedApptIds.add(candidateAppt.id);
			matches.push({ visit, candidate: candidateAppt, deltaMs: minDeltaMs });
		}
	}

	return matches;
}

/**
 * [F7] Обязательный период отчёта конверсии повторной записи.
 *
 * Без явного диапазона старый код сканировал всю историю организации
 * (startDate оставался undefined). Теперь: дефолт — последние 12 месяцев
 * до endDate, жёсткий потолок — 3 года (более старые диапазоны
 * подрезаются к потолку). Чистая функция — покрыта юнит-тестом.
 */
export function applyRebookingPeriodBounds(
	startDate: Date | undefined,
	endDate: Date,
): { startDate: Date; endDate: Date } {
	const DEFAULT_PERIOD_MS = 365 * 24 * 60 * 60 * 1000;
	const MAX_PERIOD_MS = 3 * DEFAULT_PERIOD_MS;
	let boundedStart = startDate ?? new Date(endDate.getTime() - DEFAULT_PERIOD_MS);
	const oldestAllowed = new Date(endDate.getTime() - MAX_PERIOD_MS);
	if (boundedStart.getTime() < oldestAllowed.getTime()) {
		boundedStart = oldestAllowed;
	}
	return { startDate: boundedStart, endDate };
}

export function formatDoctorSpecialty(specialties: unknown): string {
	if (!specialties) return "Стоматолог общей практики";
	if (Array.isArray(specialties)) {
		const str = specialties
			.filter((s) => typeof s === "string" && s.trim())
			.join(", ");
		return str || "Стоматолог общей практики";
	}
	if (typeof specialties === "string" && specialties.trim()) {
		return specialties.trim();
	}
	return "Стоматолог общей практики";
}
