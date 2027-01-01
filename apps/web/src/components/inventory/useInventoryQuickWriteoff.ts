import { useRef, useState } from "react";
import { logger } from "../../utils/logger.js";
import { showToast } from "../GlobalToast.js";
import {
	apiQuickWriteoffCarpules,
	apiQuickWriteoffStandardKit,
	apiQuickWriteoffSterilizationKit,
} from "./quickWriteoff/quickWriteoffApiClient.js";
import { useBundleWriteoffHandlers } from "./quickWriteoff/useBundleWriteoffHandlers.js";

export interface UseInventoryQuickWriteoffParams {
	readonly organizationId: string;
	readonly getHeaders: (extra?: Record<string, string>) => Record<string, string>;
	readonly fetchItems: () => Promise<void>;
}

export function useInventoryQuickWriteoff({
	organizationId,
	getHeaders,
	fetchItems,
}: UseInventoryQuickWriteoffParams) {
	const ctx = { organizationId, getHeaders };
	const isWritingOffStandardKitRef = useRef(false);
	const [isWritingOffStandardKit, setIsWritingOffStandardKit] = useState(false);
	const isWritingOffCarpulesRef = useRef(false);
	const [isWritingOffCarpules, setIsWritingOffCarpules] = useState(false);
	const isWritingOffSterilizationKitRef = useRef(false);
	const [isWritingOffSterilizationKit, setIsWritingOffSterilizationKit] = useState(false);

	const {
		handleQuickWriteoffShiftBundle,
		isWritingOffShiftBundle,
		handleQuickWriteoffVisitBundle,
		isWritingOffVisitBundle,
	} = useBundleWriteoffHandlers(ctx, fetchItems);

	const handleQuickWriteoffStandardKit = async (options?: {
		visitId?: string; cabinetId?: string; chairId?: string; notes?: string;
	}) => {
		if (isWritingOffStandardKitRef.current) return;
		isWritingOffStandardKitRef.current = true;
		setIsWritingOffStandardKit(true);
		try {
			const res = await apiQuickWriteoffStandardKit(ctx, options);
			if (res.ok) {
				const data = await res.json();
				const hasWarn = (Array.isArray(data.warnings) && data.warnings.length > 0) || data.isOverdraft;
				showToast(hasWarn ? "Базовый набор списали в минус — стоит заказать материалы" : "Базовый набор списали: средства защиты и расходники", hasWarn ? "warning" : "success");
				fetchItems();
			} else showToast("Не удалось списать базовый набор — остатки не изменились, попробуйте ещё раз", "error");
		} catch (e) { logger.error(e); showToast("Нет связи с сервером — базовый набор не списался. Проверьте интернет и повторите.", "error"); }
		finally { isWritingOffStandardKitRef.current = false; setIsWritingOffStandardKit(false); }
	};

	const handleQuickWriteoffCarpules = async (options?: {
		carpulesCount?: number; drugName?: string; visitId?: string; cabinetId?: string;
		chairId?: string; disposalReason?: "used_in_procedure" | "partial_dose" | "broken_capsule" | "expired";
		isBroken?: boolean; isPartial?: boolean; disinfectionMethod?: string; notes?: string;
	}) => {
		if (isWritingOffCarpulesRef.current) return;
		isWritingOffCarpulesRef.current = true;
		setIsWritingOffCarpules(true);
		try {
			const res = await apiQuickWriteoffCarpules(ctx, options);
			if (res.ok) {
				const data = await res.json();
				const hasWarn = (Array.isArray(data.warnings) && data.warnings.length > 0) || data.isOverdraft;
				showToast(
					hasWarn
						? "Карпулы списаны в минус — стоит заказать материалы"
						: options?.carpulesCount !== undefined
							? `Карпулы (${options.carpulesCount} шт.) списаны`
							: "Карпулы списаны",
					hasWarn ? "warning" : "success",
				);
				fetchItems();
			} else showToast("Не удалось списать карпулы — остатки не изменились, попробуйте ещё раз", "error");
		} catch (e) { logger.error(e); showToast("Нет связи с сервером — карпулы не списались. Проверьте интернет и повторите.", "error"); }
		finally { isWritingOffCarpulesRef.current = false; setIsWritingOffCarpules(false); }
	};

	const handleQuickWriteoffAnestheticCarpule = async (options?: {
		carpulesCount?: number; drugName?: string; visitId?: string; cabinetId?: string; chairId?: string; notes?: string;
	}) => handleQuickWriteoffCarpules({
		drugName: "Анестетик (карпульный)",
		...options,
		notes: options?.notes ?? "Списание анестетика по протоколу приёма",
	});

	const handleQuickWriteoffSterilizationKit = async (options?: {
		visitId?: string; cabinetId?: string; chairId?: string; notes?: string;
	}) => {
		if (isWritingOffSterilizationKitRef.current) return;
		isWritingOffSterilizationKitRef.current = true;
		setIsWritingOffSterilizationKit(true);
		try {
			const res = await apiQuickWriteoffSterilizationKit(ctx, options);
			if (res.ok) {
				const data = await res.json();
				const hasWarn = data.isOverdraft || (Array.isArray(data.warnings) && data.warnings.length > 0);
				showToast(hasWarn ? "Набор стерилизации списали в минус — стоит заказать материалы" : "Набор стерилизации списали", hasWarn ? "warning" : "success");
				fetchItems();
			} else showToast("Не удалось списать набор стерилизации — остатки не изменились, попробуйте ещё раз", "error");
		} catch (e) { logger.error(e); showToast("Нет связи с сервером — набор стерилизации не списался. Проверьте интернет и повторите.", "error"); }
		finally { isWritingOffSterilizationKitRef.current = false; setIsWritingOffSterilizationKit(false); }
	};

	return {
		handleQuickWriteoffStandardKit, isWritingOffStandardKit, handleQuickWriteoffCarpules,
		isWritingOffCarpules, handleQuickWriteoffAnestheticCarpule, handleQuickWriteoffSterilizationKit,
		isWritingOffSterilizationKit, handleQuickWriteoffShiftBundle, isWritingOffShiftBundle,
		handleQuickWriteoffVisitBundle, isWritingOffVisitBundle,
	};
}
