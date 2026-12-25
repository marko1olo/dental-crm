import { useState, useEffect, useCallback, useMemo } from "react";
import {
	getClinicTodayYmd,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { subscribeClinicHashRoute } from "../../../router/hashRouteBus";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import type { SanpinRegisterTab } from "../sanpinNavigationConfig";
import { generateSanpinShiftAutopilotBundle } from "@dental/shared";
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
	const [isKraftModalOpen, setIsKraftModalOpen] = useState(false);
	const [isJournal257ModalOpen, setIsJournal257ModalOpen] = useState(false);
	const [isRetroactiveBatchModalOpen, setIsRetroactiveBatchModalOpen] = useState(false);
	const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
	const [autoFilling, setAutoFilling] = useState(false);
	const [autofillPeriod, setAutofillPeriod] = useState<"day" | "week" | "month">("month");
	const [refreshCounter, setRefreshCounter] = useState(0);
	const clinicTimezoneRaw = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const clinicTimezone = resolveClinicTimeZone(clinicTimezoneRaw);

	const fetchSummary = useCallback(async () => {
		try {
			const headers = auth ? auth.denteClinicalReadHeaders() : { "Content-Type": "application/json" };
			const res = await fetch("/api/registers/summary", { headers });
			if (res.ok) {
				const data: unknown = unwrapApiEnvelope(await res.json());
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
			clientLogger.error("Failed to load SanPiN summary", err);
			showToast("Не удалось загрузить сводку журналов — повторите попытку", "error");
		}
	}, [auth]);

	useEffect(() => {
		fetchSummary();
	}, [fetchSummary]);

	useEffect(() => {
		return subscribeClinicHashRoute(
			(snap) => {
				const hash = snap.hash.replace(/^#\/?/, "").toLowerCase();
				const parts = hash.split(/[/?]/);
				const sub = parts[1] || (parts[0] !== "sanpin" && parts[0] !== "sterilization" ? parts[0] : "");
				const tabMap: Record<string, SanpinRegisterTab> = {
					autoclave: "autoclave", kraft: "autoclave", "kraft-packets": "autoclave",
					pso: "pso", cleaning: "pso", azopyram: "pso",
					disinfection: "disinfection", "uv-cleaning": "disinfection", uv: "disinfection",
					waste: "waste", "medical-waste": "waste",
					sterilizers: "sterilizers", fleet: "sterilizers", equipment: "sterilizers",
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
			const operatorName = (appLogic?.activeDoctor?.fullName || appLogic?.activeDoctor?.name || "").trim();
			const headNurseName = (appLogic?.clinic?.legalEntityName || "").trim();
			const todayIso = getClinicTodayYmd(clinicTimezone);
			const bundle = generateSanpinShiftAutopilotBundle({
				date: todayIso,
				operatorFullName: operatorName,
				headNurseFullName: headNurseName,
			});
			const headers = auth && auth.denteClinicalMutationHeaders
				? auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
				: { "Content-Type": "application/json" };
			const res = await fetch("/api/registers/autofill-shift", {
				method: "POST", headers, body: JSON.stringify(bundle),
			});
			if (!res.ok) {
				clientLogger.warn("Failed to autofill shift registers", { status: res.status });
				showToast("Сервер отклонил авто-заполнение смены", "error");
				return;
			}

			showToast(`Смена заполнена: автоклавы ${bundle.summary.totalSterilizationCycles} цикла, очистка ${bundle.summary.totalPsoSamplesTested} проб (100% норма).`, "success");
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
			const headers = auth && auth.denteClinicalMutationHeaders
				? auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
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
			showToast("Журналы за период зафиксированы в базе данных (100% норма)", "success");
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
		isKraftModalOpen, setIsKraftModalOpen,
		isSterilizationLogModalOpen: isJournal257ModalOpen, setIsSterilizationLogModalOpen: setIsJournal257ModalOpen,
		isJournal257ModalOpen, setIsJournal257ModalOpen,
		isRetroactiveBatchModalOpen, setIsRetroactiveBatchModalOpen, isExportMenuOpen, setIsExportMenuOpen,
		autoFilling, autofillPeriod, setAutofillPeriod, refreshCounter, fetchSummary,
		handleAutofillShift, handleAutofillByPeriod, exportContext,
	};
}
