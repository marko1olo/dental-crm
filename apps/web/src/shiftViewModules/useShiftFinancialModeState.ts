import { useState } from "react";
import { clientLogger } from "../services/logging/clientLogger";
import { buildOrgScopedStorageKey } from "../lib/orgScope";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../lib/safeLocalStorage";
import type { ShiftFinancialMode } from "./shiftViewTypes";

export function resolveShiftFinancialModeStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey("dente_shift_financial_mode", explicitOrgId);
}

export function useShiftFinancialModeState() {
	const [shiftFinancialMode, setShiftFinancialMode] = useState<ShiftFinancialMode>(() => {
		try {
			const s = safeLocalStorageGetItem(resolveShiftFinancialModeStorageKey());
			if (s === "piece_rate" || s === "standard") return "piece_rate";
			if (s === "chair_rental") return "chair_rental";
		} catch (err) {
			clientLogger.warn("[useShiftFinancialModeState] Failed to read shift financial mode", err);
		}
		return "piece_rate";
	});
	const [chairRentalNetIncomeRub, setChairRentalNetIncomeRub] = useState<number>(0);
	const [chairRentalRentExpenseRub, setChairRentalRentExpenseRub] = useState<number>(0);
	const [chairRentalActTrigger, setChairRentalActTrigger] = useState<number>(0);

	const handleChangeFinancialMode = (mode: ShiftFinancialMode) => {
		const targetMode = mode === "standard" ? "piece_rate" : mode;
		setShiftFinancialMode(targetMode);
		try {
			safeLocalStorageSetItem(resolveShiftFinancialModeStorageKey(), targetMode);
		} catch (err) {
			clientLogger.warn("[useShiftFinancialModeState] Failed to persist shift financial mode", err);
		}
	};

	return {
		shiftFinancialMode,
		setShiftFinancialMode,
		chairRentalNetIncomeRub,
		setChairRentalNetIncomeRub,
		chairRentalRentExpenseRub,
		setChairRentalRentExpenseRub,
		chairRentalActTrigger,
		setChairRentalActTrigger,
		handleChangeFinancialMode,
	};
}
