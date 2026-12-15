import { useState, useEffect, useCallback, useMemo } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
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
	return typeof val === "object" && val !== null;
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

	const fetchSummary = useCallback(async () => {
		try {
			const headers = auth ? auth.denteClinicalReadHeaders() : { "Content-Type": "application/json" };
			const res = await fetch("/api/registers/summary", { headers });
			if (res.ok) {
				const data: unknown = await res.json();
				if (isSanpinRegisterSummary(data)) {
					setSummary(data);
				}
			}
		} catch (err) {
			clientLogger.error("Failed to load SanPiN summary", err);
		}
	}, [auth]);

	useEffect(() => {
		fetchSummary();
	}, [fetchSummary]);

	useEffect(() => {
		const handleHash = () => {
			if (typeof window === "undefined") return;
			const hash = window.location.hash.replace(/^#\/?/, "").toLowerCase();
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
		};
		handleHash();
		window.addEventListener("hashchange", handleHash);
		return () => window.removeEventListener("hashchange", handleHash);
	}, []);

	const handleAutofillShift = async () => {
		try {
			setAutoFilling(true);
			const operatorName = appLogic?.activeDoctor?.fullName || "Медсестра ЦСО / Врач";
			const headNurseName = appLogic?.clinic?.legalEntityName || "Ответственный по СанПиН";
			const todayIso = new Date().toISOString().slice(0, 10);
			const bundle = generateSanpinShiftAutopilotBundle({
				date: todayIso, operatorFullName: operatorName, headNurseFullName: headNurseName,
			});
			const headers = auth && auth.denteClinicalMutationHeaders
				? auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
				: { "Content-Type": "application/json" };
			const res = await fetch("/api/registers/autofill-shift", {
				method: "POST", headers, body: JSON.stringify(bundle),
			});
			if (!res.ok) {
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
			const now = new Date();
			const headers = auth && auth.denteClinicalMutationHeaders
				? auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
				: { "Content-Type": "application/json" };
			const res = await fetch("/api/registers/autofill-month", {
				method: "POST", headers, body: JSON.stringify({
					year: now.getFullYear(), month: now.getMonth() + 1,
					operatorFullName: appLogic?.activeDoctor?.fullName || "Медсестра ЦСО",
					headNurseFullName: appLogic?.clinic?.legalEntityName || "Ответственный",
				}),
			});
			if (!res.ok) {
				showToast("Сервер отклонил авто-заполнение журналов за период", "error");
				return;
			}
			showToast("Журналы за период успешно зафиксированы в базе данных (100% норма)", "success");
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
