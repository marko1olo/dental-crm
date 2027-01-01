/**
 * fnOfdWatchdogService.ts — 30-Day FN/OFD Unsent Queue & 24-Hour Shift Watchdog (H3)
 *
 * Strictly advisory telemetry (Mandate 8e): alerts escalate monotonically
 * (`ok` -> `warn_ofd_lag` -> `urgent_ofd_backlog` -> `critical_fn_lock_imminent`)
 * when tag 1097 > 0 or tag 1098 age approaches 30 days, without EVER blocking checkout CTA.
 */

import type { OfdAlertTier } from "@dental/shared";

export interface FnOfdTelemetryInput {
	readonly ofdNotSentCount: number;
	readonly ofdFirstUnsentAt?: string | null | undefined;
	readonly fnValidityEndsAt?: string | null | undefined;
	readonly fnMemoryUsedPercent?: number | null | undefined;
	readonly shiftOpenedAt?: string | null | undefined;
	readonly nowMs?: number | undefined;
}

export interface FnOfdWatchdogEvaluation {
	readonly ofdNotSentCount: number;
	readonly ofdFirstUnsentAt: string | null;
	readonly daysUntilFnOfdBlock: number | null;
	readonly ofdAlertTier: OfdAlertTier;
	readonly fnWarning: string | null;
	readonly shiftExceeded24h: boolean;
	readonly shiftExpiresAt: string | null;
	readonly shiftExpiresInMinutes: number | null;
}

const OFD_FN_LOCK_WINDOW_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;

export function evaluateFnOfdWatchdog(
	input: FnOfdTelemetryInput,
): FnOfdWatchdogEvaluation {
	const nowMs = input.nowMs ?? Date.now();
	const unsentCount = Math.max(0, Math.round(input.ofdNotSentCount));
	const firstUnsentIso =
		input.ofdFirstUnsentAt && input.ofdFirstUnsentAt.trim()
			? input.ofdFirstUnsentAt.trim()
			: null;

	let daysUntilBlock: number | null = null;
	let unsentAgeDays = 0;

	if (unsentCount > 0 && firstUnsentIso) {
		const parsedTs = Date.parse(firstUnsentIso);
		if (!Number.isNaN(parsedTs)) {
			unsentAgeDays = Math.max(0, (nowMs - parsedTs) / MS_PER_DAY);
			daysUntilBlock = Math.max(
				0,
				Math.round((OFD_FN_LOCK_WINDOW_DAYS - unsentAgeDays) * 10) / 10,
			);
		}
	}

	let ofdAlertTier: OfdAlertTier = "ok";
	let fnWarning: string | null = null;

	if (unsentCount > 0) {
		if (unsentAgeDays >= 21 || (daysUntilBlock !== null && daysUntilBlock <= 9)) {
			ofdAlertTier = "critical_fn_lock_imminent";
			fnWarning = `Критично: ${unsentCount} чек(ов) не ушли в ОФД (возраст ${Math.floor(unsentAgeDays)} дн., до блокировки ФН ~${Math.ceil(daysUntilBlock ?? 0)} дн.). Проверьте канал ОФД.`;
		} else if (unsentAgeDays >= 7 || unsentCount >= 20) {
			ofdAlertTier = "urgent_ofd_backlog";
			fnWarning = `Внимание: в ОФД не передано ${unsentCount} чек(ов) (${Math.floor(unsentAgeDays)} дн.).`;
		} else if (unsentAgeDays >= 1 || unsentCount >= 5) {
			ofdAlertTier = "warn_ofd_lag";
			fnWarning = `Задержка обмена с ОФД: не передано ${unsentCount} чек(ов).`;
		}
	}

	if (
		typeof input.fnMemoryUsedPercent === "number" &&
		input.fnMemoryUsedPercent >= 90 &&
		!fnWarning
	) {
		fnWarning = `Память ФН заполнена на ${Math.round(input.fnMemoryUsedPercent)}%. Запланируйте замену ФН.`;
		if (ofdAlertTier === "ok") {
			ofdAlertTier = "urgent_ofd_backlog";
		}
	}

	// Advisory evaluation of FN expiration date (never blocks checkout CTA per Mandate 8e).
	if (input.fnValidityEndsAt && input.fnValidityEndsAt.trim().length > 0) {
		const fnEndTs = Date.parse(input.fnValidityEndsAt.trim());
		if (!Number.isNaN(fnEndTs)) {
			const daysLeft = (fnEndTs - nowMs) / MS_PER_DAY;
			if (daysLeft <= 0) {
				ofdAlertTier = "critical_fn_lock_imminent";
				fnWarning =
					fnWarning ??
					"Срок действия фискального накопителя истёк. Запланируйте замену ФН.";
			} else if (daysLeft <= 7) {
				if (ofdAlertTier === "ok" || ofdAlertTier === "warn_ofd_lag") {
					ofdAlertTier = "urgent_ofd_backlog";
				}
				fnWarning =
					fnWarning ??
					`Срок действия ФН заканчивается через ${Math.ceil(daysLeft)} дн. Запланируйте замену ФН.`;
			} else if (daysLeft <= 30) {
				if (ofdAlertTier === "ok") {
					ofdAlertTier = "warn_ofd_lag";
				}
				fnWarning =
					fnWarning ??
					`Срок действия ФН заканчивается через ${Math.ceil(daysLeft)} дн. Подготовьте замену ФН.`;
			}
		}
	}

	let shiftExceeded24h = false;
	let shiftExpiresAt: string | null = null;
	let shiftExpiresInMinutes: number | null = null;
	if (input.shiftOpenedAt) {
		const openedTs = Date.parse(input.shiftOpenedAt);
		if (!Number.isNaN(openedTs)) {
			const expiryTs = openedTs + 24 * 60 * MS_PER_MINUTE;
			shiftExpiresAt = new Date(expiryTs).toISOString();
			shiftExpiresInMinutes = Math.round((expiryTs - nowMs) / MS_PER_MINUTE);
			shiftExceeded24h = shiftExpiresInMinutes <= 0;
		}
	}

	return {
		ofdNotSentCount: unsentCount,
		ofdFirstUnsentAt: firstUnsentIso,
		daysUntilFnOfdBlock: daysUntilBlock,
		ofdAlertTier,
		fnWarning,
		shiftExceeded24h,
		shiftExpiresAt,
		shiftExpiresInMinutes,
	};
}
