import { useCallback, useEffect, useState } from "react";
import {
	formatDateKeyInTimeZone,
	type ManagerialPnlReport,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { fetchManagerialPnl } from "../../../lib/managerialPnlApi";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";

export type ManagerialPnlPeriodPreset =
	| "current_month"
	| "prev_month"
	| "quarter"
	| "year";

export interface UseManagerialPnlOptions {
	readonly initialPreset?: ManagerialPnlPeriodPreset | undefined;
	readonly enabled?: boolean | undefined;
}

export interface UseManagerialPnlResult {
	readonly report: ManagerialPnlReport | null;
	readonly loading: boolean;
	readonly error: string | null;
	readonly periodPreset: ManagerialPnlPeriodPreset;
	readonly setPeriodPreset: (preset: ManagerialPnlPeriodPreset) => void;
	readonly reload: () => Promise<void>;
	readonly dates: { from: string; to: string };
}

function formatCalendarMonthRange(year: number, monthIndex0: number): { from: string; to: string } {
	const normalized = new Date(Date.UTC(year, monthIndex0, 1));
	const y = normalized.getUTCFullYear();
	const m = normalized.getUTCMonth() + 1;
	const mm = String(m).padStart(2, "0");
	const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return {
		from: `${y}-${mm}-01`,
		to: `${y}-${mm}-${String(lastDay).padStart(2, "0")}`,
	};
}

export function getDatesForPnlPreset(
	preset: ManagerialPnlPeriodPreset,
	referenceDate: Date = new Date(),
	clinicTimezone?: string | null,
): { from: string; to: string } {
	const storeState = useAppStore.getState();
	const resolvedTz = resolveValidIanaTimeZone(
		clinicTimezone ??
			storeState.clinicProfileDraft?.timezone ??
			storeState.dashboard?.clinicSettings?.profile?.timezone,
		"Europe/Moscow",
	);
	const refYmd = formatDateKeyInTimeZone(referenceDate, resolvedTz);
	const y = Number(refYmd.slice(0, 4));
	const m = Number(refYmd.slice(5, 7)) - 1;

	if (preset === "current_month") {
		return formatCalendarMonthRange(y, m);
	}
	if (preset === "prev_month") {
		return formatCalendarMonthRange(y, m - 1);
	}
	if (preset === "quarter") {
		const quarterStartMonth = Math.floor(m / 3) * 3;
		const start = formatCalendarMonthRange(y, quarterStartMonth);
		const end = formatCalendarMonthRange(y, quarterStartMonth + 2);
		return { from: start.from, to: end.to };
	}
	// "year"
	return {
		from: `${y}-01-01`,
		to: `${y}-12-31`,
	};
}

export function useManagerialPnl(
	options: UseManagerialPnlOptions = {},
): UseManagerialPnlResult {
	const { initialPreset = "current_month", enabled = true } = options;
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);

	const [report, setReport] = useState<ManagerialPnlReport | null>(null);
	const [loading, setLoading] = useState<boolean>(false);
	const [error, setError] = useState<string | null>(null);
	const [periodPreset, setPeriodPreset] =
		useState<ManagerialPnlPeriodPreset>(initialPreset);

	const dates = getDatesForPnlPreset(periodPreset, new Date(), clinicTimezone);

	const reload = useCallback(async () => {
		try {
			setLoading(true);
			setError(null);
			const headers = denteClinicalReadHeaders();
			const activeDates = getDatesForPnlPreset(periodPreset, new Date(), clinicTimezone);
			const res = await fetchManagerialPnl(headers, activeDates);
			setReport(res.data || null);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			setError(msg);
			showToast(`Ошибка отчета P&L: ${msg}`, "error");
		} finally {
			setLoading(false);
		}
	}, [clinicTimezone, periodPreset]);

	useEffect(() => {
		if (enabled) {
			void reload();
		}
	}, [enabled, periodPreset, reload]);

	return {
		report,
		loading,
		error,
		periodPreset,
		setPeriodPreset,
		reload,
		dates,
	};
}
