/**
 * apps/web/src/components/sanpin/journalModules/useSanPinJournalLogic.ts
 *
 * Мастер-хук журнала автоклавирования и стерилизации (СанПиН 3.3686-21).
 * Объединяет выборку циклов, пакетные действия и печать/экспорт.
 * Мандат 8b: строго <= 120 строк.
 */

import { useState, useMemo } from "react";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { useAppStore } from "../../../store/appStore";
import { loadSavedClinicAutoclaves } from "../sanpinCatalogData";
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

	const devices = useMemo(() => {
		try {
			return loadSavedClinicAutoclaves(organizationId);
		} catch (err) {
			clientLogger.warn("Ошибка загрузки списка автоклавов СанПиН", err, {
				module: "useSanPinJournalLogic",
			});
			return [];
		}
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
