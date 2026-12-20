import { useState, useEffect, useMemo, useRef } from "react";
import type { PsoCleaningLog } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DEFAULT_DOM_PAGE_SIZE, sliceDomList } from "../../../utils/domVirtualizationHelper";
import type { SanpinAppLogicContext } from "../sanpinConsolidatedExportHelpers";
import { printPsoJournal } from "./psoPrintHelper";

const DEFAULT_PSO_DEMO_LOGS: PsoCleaningLog[] = [
	{
		id: "pso-demo-1",
		organizationId: "org-demo",
		createdAt: new Date().toISOString(),
		testType: "all",
		isSudanNegative: true,
		isBatchApproved: true,
		timestamp: new Date().toISOString(),
		instrumentName: "Терапевтический смотровой набор (лотки, зеркала, зонды, пинцеты)",
		batchItemCount: 50,
		testedSampleCount: 5,
		isAzopyramNegative: true,
		isPhenolphthaleinNegative: true,
		detergentBrand: "Биолот 0.5% + Аламинол 1%",
		operatorName: "Дежурная медсестра ЦСО",
		notes: "Азопирамовая и фенолфталеиновая пробы отрицательны. Норма 100%.",
	},
	{
		id: "pso-demo-2",
		organizationId: "org-demo",
		createdAt: new Date(Date.now() - 3600000 * 3).toISOString(),
		testType: "all",
		isSudanNegative: true,
		isBatchApproved: true,
		timestamp: new Date(Date.now() - 3600000 * 3).toISOString(),
		instrumentName: "Хирургический инструментарий (элеваторы, щипцы, шприцы карпульные)",
		batchItemCount: 30,
		testedSampleCount: 3,
		isAzopyramNegative: true,
		isPhenolphthaleinNegative: true,
		detergentBrand: "Биолот 0.5% + Аламинол 1%",
		operatorName: "Дежурная медсестра ЦСО",
		notes: "Проба на скрытую кровь отрицательна. Допущено к автоклавированию.",
	},
	{
		id: "pso-demo-3",
		organizationId: "org-demo",
		createdAt: new Date(Date.now() - 3600000 * 6).toISOString(),
		testType: "all",
		isSudanNegative: true,
		isBatchApproved: true,
		timestamp: new Date(Date.now() - 3600000 * 6).toISOString(),
		instrumentName: "Ортодонтические наборы и слепочные ложки",
		batchItemCount: 40,
		testedSampleCount: 4,
		isAzopyramNegative: true,
		isPhenolphthaleinNegative: true,
		detergentBrand: "Биолот 0.5% + Аламинол 1%",
		operatorName: "Петрова Е. В. (ЦСО)",
		notes: "Регламентная предстерилизационная очистка. Норма.",
	},
];

export function usePsoRegisterLogic(appLogic?: SanpinAppLogicContext | null) {
	const [logs, setLogs] = useState<PsoCleaningLog[]>(() => isDemoShowcaseMode() ? DEFAULT_PSO_DEMO_LOGS : []);
	const [loading, setLoading] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [testFilter, setTestFilter] = useState<string>("all");
	const [stampedRows, setStampedRows] = useState<Record<string, boolean>>({});
	const [submitting, setSubmitting] = useState(false);
	const [displayLimit] = useState(DEFAULT_DOM_PAGE_SIZE);

	const nurseName = useMemo(() => appLogic?.activeDoctor?.fullName || appLogic?.activeDoctor?.name || "Медсестра ЦСО", [appLogic]);

	const fetchLogs = async () => {
		try {
			setLoading(true);
			let res: Response | null = null;
			try {
				res = await fetch("/api/sanpin/sterilization/pso-tests", { headers: getDenteAuthHeaders() });
			} catch (err) {
				clientLogger.warn("[usePsoRegisterLogic] Primary PSO tests fetch error", { error: String(err) });
			}
			if (!res || !res.ok) {
				try {
					res = await fetch("/api/registers/pso", { headers: getDenteAuthHeaders() });
				} catch (err) {
					clientLogger.warn("[usePsoRegisterLogic] Fallback PSO tests fetch error", { error: String(err) });
				}
			}
			if (res && res.ok) {
				const data = unwrapApiEnvelope(await res.json());
				const rows = Array.isArray(data)
					? data.filter((item): item is PsoCleaningLog => isPlainRecord(item))
					: [];
				setLogs(rows.length > 0 ? rows : (isDemoShowcaseMode() ? DEFAULT_PSO_DEMO_LOGS : []));
			} else {
				if (res) {
					clientLogger.warn("[usePsoRegisterLogic] PSO tests request returned non-OK status", { status: res.status });
				}
				if (!isDemoShowcaseMode()) {
					showToast("Не удалось загрузить данные журнала очистки — повторите попытку", "error");
				}
				setLogs(isDemoShowcaseMode() ? DEFAULT_PSO_DEMO_LOGS : []);
			}
		} catch (err) {
			clientLogger.warn("[usePsoRegisterLogic] fetchLogs failed", { error: String(err) });
			if (!isDemoShowcaseMode()) {
				showToast("Не удалось загрузить данные журнала очистки — повторите попытку", "error");
			}
			setLogs(isDemoShowcaseMode() ? DEFAULT_PSO_DEMO_LOGS : []);
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => { fetchLogs(); }, []);

	const inFlightRef = useRef(false);

	const handleQuickMarkBatchNorm = async () => {
		if (inFlightRef.current || submitting) return;
		inFlightRef.current = true;
		try {
			setSubmitting(true);
			const payload = {
				batchItemCount: 50, testedSampleCount: 5, isAzopyramNegative: true, isPhenolphthaleinNegative: true,
				detergentBrand: "Биолот 0.5% + Аламинол 1%",
				notes: `Азопирамовая и фенолфталеиновая пробы — норма (скрытой крови и щелочи нет). Партия 50 шт. допущена к автоклавированию. [ЭЦП: ${nurseName}]`,
			};

			const idempotencyKey = crypto.randomUUID();
			let res: Response | null = null;
			try {
				res = await fetch("/api/sanpin/sterilization/pso/quick-norm", {
					method: "POST", headers: getDenteAuthHeaders({ "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }), body: JSON.stringify(payload),
				});
			} catch (err) {
				clientLogger.warn("[usePsoRegisterLogic] Primary PSO quick-norm error", { error: String(err) });
			}

			if (!res || !res.ok) {
				try {
					res = await fetch("/api/registers/pso/quick-norm", {
						method: "POST", headers: getDenteAuthHeaders({ "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }), body: JSON.stringify(payload),
					});
				} catch (err) {
					clientLogger.warn("[usePsoRegisterLogic] Fallback PSO quick-norm error", { error: String(err) });
				}
			}

			if (res && res.ok) {
				showToast("Контроль очистки зафиксирован: азопирам и фенолфталеин отрицательно (100% норма)!", "success");
				await fetchLogs();
			} else if (isDemoShowcaseMode()) {
				showToast("Отметка нормы очистки (скрытая кровь и щелочь отсутствуют)", "success");
			} else {
				showToast("Ошибка при фиксации контроля очистки на сервере", "error");
			}
		} catch (err) {
			clientLogger.warn("[usePsoRegisterLogic] handleQuickMarkBatchNorm failed", { error: String(err) });
			showToast("Сетевая ошибка при отметке партии", "error");
		} finally {
			inFlightRef.current = false;
			setSubmitting(false);
		}
	};

	const handlePrintJournal = () => printPsoJournal(logs, nurseName, appLogic, stampedRows);

	const filteredLogs = useMemo(() => {
		return logs.filter((log) => {
			const q = searchQuery.toLowerCase();
			const matchSearch = !searchQuery || log.instrumentName?.toLowerCase().includes(q) || log.operatorName?.toLowerCase().includes(q) || log.detergentBrand?.toLowerCase().includes(q);
			const matchTest = testFilter === "all" || (testFilter === "approved" && log.isBatchApproved) || (testFilter === "rejected" && !log.isBatchApproved);
			return matchSearch && matchTest;
		});
	}, [logs, searchQuery, testFilter]);

	const logsSlice = useMemo(() => {
		const res = sliceDomList(filteredLogs, displayLimit, 0);
		return Array.isArray(res) ? res : res.visibleItems;
	}, [filteredLogs, displayLimit]);

	const handleStampVerification = (logId: string) => {
		setStampedRows((prev) => ({ ...prev, [logId]: true }));
		showToast("Электронный штамп ответственного успешно применен", "success");
	};

	return {
		logs, filteredLogs, logsSlice, loading, nurseName, searchQuery, setSearchQuery,
		testFilter, setTestFilter, submitting, handleQuickMarkBatchNorm, handlePrintJournal,
		stampedRows, setStampedRows, handleStampVerification,
	};
}
