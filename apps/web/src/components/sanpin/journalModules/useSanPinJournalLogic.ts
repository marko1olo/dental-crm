/**
 * apps/web/src/components/sanpin/journalModules/useSanPinJournalLogic.ts
 *
 * Мастер-хук журнала автоклавирования и стерилизации (СанПиН 3.3686-21).
 * Объединяет выборку циклов, пакетные действия и печать/экспорт.
 * Мандат 8b: строго <= 120 строк.
 */

import { useState, useMemo, useEffect } from "react";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { useAppStore } from "../../../store/appStore";
import { fetchSterilizerEquipmentsApi } from "../sterilizerEquipment/sterilizerEquipmentFormApi";
import type { ClinicAutoclaveDeviceLike } from "../autoclaveMonthlyJournalPrint.js";
import type { SanPinJournalPeriod } from "./sanpinJournalTypes";
import { useSanPinCyclesFetch } from "./useSanPinCyclesFetch";
import { useSanPinBatchActions } from "./useSanPinBatchActions";
import { useSanPinPrintExport } from "./useSanPinPrintExport";

export interface UseSanPinJournalLogicParams {
	readonly initialFilterAutoclave?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export function useSanPinJournalLogic({
	initialFilterAutoclave = "all",
	clinicTimezone,
}: UseSanPinJournalLogicParams = {}) {
	const [period, setPeriod] = useState<SanPinJournalPeriod>("day");
	const [selectedAutoclave, setSelectedAutoclave] = useState<string>(initialFilterAutoclave);
	const [searchQuery, setSearchQuery] = useState("");
	const organizationId = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? null);
	const [devices, setDevices] = useState<ClinicAutoclaveDeviceLike[]>([]);

	useEffect(() => {
		const controller = new AbortController();
		void (async () => {
			try {
				const list = await fetchSterilizerEquipmentsApi({ signal: controller.signal });
				if (controller.signal.aborted) return;
				const mapped: ClinicAutoclaveDeviceLike[] = list
					.filter((eq) => eq.status !== "decommissioned")
					.map((eq) => ({
						id: eq.id,
						code: eq.inventoryNumber?.trim() || eq.name,
						brandModelRu: eq.brandModel?.trim() || eq.name,
						serialNumber: eq.serialNumber ?? "",
						chamberVolumeLiters: eq.chamberVolumeLiters,
					}));
				setDevices(mapped);
			} catch (err: unknown) {
				if (controller.signal.aborted) return;
				clientLogger.warn("Ошибка загрузки автоклавов с сервера", err, {
					module: "useSanPinJournalLogic",
				});
				setDevices([]);
			}
		})();
		return () => controller.abort();
	}, [organizationId]);

	const { cycles, setCycles, isLoading, loadError, fetchCyclesFromDb } = useSanPinCyclesFetch(period, clinicTimezone);

	const filteredCycles = useMemo(() => {
		return cycles.filter((cyc) => {
			if (selectedAutoclave !== "all" && cyc.autoclaveCode !== selectedAutoclave) {
				return false;
			}
			if (searchQuery.trim()) {
				const query = searchQuery.toLowerCase();
				const matchQuery =
					cyc.pouchCodes.some((code) => code.toLowerCase().includes(query)) ||
					cyc.itemsSummary.toLowerCase().includes(query) ||
					cyc.operatorName.toLowerCase().includes(query) ||
					cyc.autoclaveCode.toLowerCase().includes(query);
				if (!matchQuery) return false;
			}
			return true;
		});
	}, [cycles, selectedAutoclave, searchQuery]);

	const { isAutofilling, handleAutofillNorms, handleQuickBatchNorm } = useSanPinBatchActions(
		devices,
		selectedAutoclave,
		period,
		fetchCyclesFromDb,
		setCycles,
		clinicTimezone,
	);

	const { handlePrintSterilizationLog, handleExportCsv } = useSanPinPrintExport(
		selectedAutoclave,
		devices,
		filteredCycles,
		clinicTimezone,
	);

	return {
		period,
		setPeriod,
		selectedAutoclave,
		setSelectedAutoclave,
		searchQuery,
		setSearchQuery,
		isAutofilling,
		isLoading,
		loadError,
		devices,
		filteredCycles,
		fetchCyclesFromDb,
		handleAutofillNorms,
		handleQuickBatchNorm,
		handlePrintSterilizationLog,
		handleExportCsv,
	};
}
