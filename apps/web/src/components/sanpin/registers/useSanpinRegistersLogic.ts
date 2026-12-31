import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
	getClinicTodayYmd,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { subscribeClinicHashRoute } from "../../../router/hashRouteBus";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import type { SanpinRegisterTab } from "../sanpinNavigationConfig";
import type {
	FetchSanpinContext,
	SanpinAppLogicContext,
	SanpinAuthContext,
	SanpinRegisterSummary,
} from "../sanpinConsolidatedExportHelpers";

function isSanpinRegisterSummary(val: unknown): val is SanpinRegisterSummary {
	return isPlainRecord(val);
}

export function useSanpinRegistersLogic(
	auth: SanpinAuthContext | null | undefined,
	appLogic: SanpinAppLogicContext | null | undefined,
	initialTab: SanpinRegisterTab = "autoclave",
) {
	const [activeTab, setActiveTab] = useState<SanpinRegisterTab>(initialTab);
	const [showExpandedKpi, setShowExpandedKpi] = useState<boolean>(false);
	const [summary, setSummary] = useState<SanpinRegisterSummary | null>(null);
	const [isRetroactiveBatchModalOpen, setIsRetroactiveBatchModalOpen] = useState(false);
	const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
	const [autoFilling, setAutoFilling] = useState(false);
	const [autofillPeriod, setAutofillPeriod] = useState<"day" | "week" | "month">("month");
	const [refreshCounter, setRefreshCounter] = useState(0);
	const clinicTimezoneRaw = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const clinicTimezone = resolveClinicTimeZone(clinicTimezoneRaw);
	const orgId = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? "");
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const authRef = useRef(auth);
	authRef.current = auth;
	const summaryAbortRef = useRef<AbortController | null>(null);

	const fetchSummary = useCallback(async () => {
		summaryAbortRef.current?.abort();
		const controller = new AbortController();
		summaryAbortRef.current = controller;
		try {
			const currentAuth = authRef.current;
			const headers = currentAuth
				? currentAuth.denteClinicalReadHeaders()
				: { "Content-Type": "application/json" };
			const res = await fetch("/api/registers/summary", {
				headers,
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			if (res.ok) {
				const data: unknown = unwrapApiEnvelope(await res.json());
				if (controller.signal.aborted) return;
				if (isSanpinRegisterSummary(data)) {
					setSummary(data);
				} else {
					clientLogger.warn("Unexpected non-object SanPiN summary payload");
				}
			} else {
				clientLogger.warn("Failed to load SanPiN summary", { status: res.status });
				showToast("Не удалось загрузить сводку журналов — повторите попытку", "error");
			}
		} catch (err) {
			if (
				controller.signal.aborted ||
				(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
			) {
				return;
			}
			clientLogger.error("Failed to load SanPiN summary", err);
			showToast("Не удалось загрузить сводку журналов — повторите попытку", "error");
		} finally {
			if (summaryAbortRef.current === controller) {
				summaryAbortRef.current = null;
			}
		}
	}, [orgId, staffToken, clinicToken]);

	useEffect(() => {
		void fetchSummary();
		return () => {
			summaryAbortRef.current?.abort();
		};
	}, [fetchSummary]);

	useEffect(() => {
		return subscribeClinicHashRoute(
			(snap) => {
				const hash = snap.hash.replace(/^#\/?/, "").toLowerCase();
				const parts = hash.split(/[/?]/);
				const sub = parts[1] || (parts[0] !== "sanpin" && parts[0] !== "sterilization" ? parts[0] : "");
				const tabMap: Record<string, SanpinRegisterTab> = {
					autoclave: "autoclave",
					sterilizers: "sterilizers",
					fleet: "sterilizers",
					equipment: "sterilizers",
				};
				const targetTab = sub ? tabMap[sub] : undefined;
				if (targetTab) setActiveTab(targetTab);
			},
			{ immediate: true },
		);
	}, []);

	const handleAutofillShift = async () => {
		try {
			setAutoFilling(true);
			const todayIso = getClinicTodayYmd(clinicTimezone);
			const currentAuth = authRef.current;
			const headers = currentAuth && currentAuth.denteClinicalMutationHeaders
				? currentAuth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
				: { "Content-Type": "application/json" };
			const res = await fetch("/api/registers/autofill-shift", {
				method: "POST", headers, body: JSON.stringify({ date: todayIso, shiftDate: todayIso }),
			});
			if (!res.ok) {
				clientLogger.warn("Failed to autofill shift registers", { status: res.status });
				showToast("Сервер отклонил авто-заполнение смены", "error");
				return;
			}

			showToast("Черновик смены автоклавирования сохранён — укажите фактические параметры циклов", "success");
			fetchSummary();
			setRefreshCounter((p) => p + 1);
		} catch (err) {
			clientLogger.error("Failed to autofill shift registers:", err);
			showToast("Ошибка при авто-заполнении смены", "error");
		} finally {
			setAutoFilling(false);
		}
	};

	const handleAutofillByPeriod = async (period: "day" | "week" | "month") => {
		if (period === "day") return handleAutofillShift();
		try {
			setAutoFilling(true);
			const { year, month } = getClinicWallClockParts(new Date(), clinicTimezone);
			const currentAuth = authRef.current;
			const headers = currentAuth && currentAuth.denteClinicalMutationHeaders
				? currentAuth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
				: { "Content-Type": "application/json" };
			const res = await fetch("/api/registers/autofill-month", {
				method: "POST", headers, body: JSON.stringify({
					year, month,
					operatorFullName: (appLogic?.activeDoctor?.fullName || appLogic?.activeDoctor?.name || "").trim(),
					headNurseFullName: (appLogic?.clinic?.legalEntityName || "").trim(),
				}),
			});
			if (!res.ok) {
				clientLogger.warn("Failed to autofill period registers", { status: res.status });
				showToast("Сервер отклонил авто-заполнение журналов за период", "error");
				return;
			}
			showToast("Черновики журналов за период сохранены — проверьте параметры и подтвердите в журнале", "success");
			setRefreshCounter((p) => p + 1);
			fetchSummary();
		} catch (err) {
			clientLogger.error("Failed to autofill period registers:", err);
			showToast("Ошибка при авто-заполнении журналов", "error");
		} finally {
			setAutoFilling(false);
		}
	};

	const exportContext: FetchSanpinContext = useMemo(() => ({ auth, appLogic }), [auth, appLogic]);

	return {
		activeTab, setActiveTab, showExpandedKpi, setShowExpandedKpi, summary,
		isRetroactiveBatchModalOpen, setIsRetroactiveBatchModalOpen, isExportMenuOpen, setIsExportMenuOpen,
		autoFilling, autofillPeriod, setAutofillPeriod, refreshCounter, fetchSummary,
		handleAutofillShift, handleAutofillByPeriod, exportContext,
	};
}
