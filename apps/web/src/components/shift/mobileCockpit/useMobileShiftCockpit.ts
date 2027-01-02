import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "../../../i18n";
import type { MobileShiftCockpitProps } from "./types";
import { useMobileShiftConsumables } from "./useMobileShiftConsumables";
import { useMobileShiftCashOperations } from "./useMobileShiftCashOperations";

export function useMobileShiftCockpit(props: MobileShiftCockpitProps) {
	const { t } = useTranslation("nav");
	const {
		isShiftOpen,
		shiftOpenedAtIso,
		appointments = [],
		shiftNumber,
		cashInDrawerRub = null,
	} = props;

	const [elapsedTimeDisplay, setElapsedTimeDisplay] = useState<string>(() =>
		isShiftOpen ? t("nav.shiftMobileShiftOpenFallback") : t("nav.shiftMobileShiftClosedFallback"),
	);

	useEffect(() => {
		const calculateElapsed = () => {
			if (!isShiftOpen) {
				setElapsedTimeDisplay(t("nav.shiftMobileShiftClosedFallback"));
				return;
			}
			if (!shiftOpenedAtIso) {
				setElapsedTimeDisplay(t("nav.shiftMobileShiftOpenFallback"));
				return;
			}
			const startTime = new Date(shiftOpenedAtIso).getTime();
			if (Number.isNaN(startTime)) {
				setElapsedTimeDisplay(t("nav.shiftMobileShiftOpenFallback"));
				return;
			}
			const diffSeconds = Math.max(0, Math.floor((Date.now() - startTime) / 1000));
			const hours = Math.floor(diffSeconds / 3600);
			const minutes = Math.floor((diffSeconds % 3600) / 60);
			setElapsedTimeDisplay(
				t("nav.shiftMobileElapsedFmt", {
					hours: String(hours).padStart(2, "0"),
					minutes: String(minutes).padStart(2, "0"),
				}),
			);
		};

		calculateElapsed();
		const interval = setInterval(calculateElapsed, 15000);
		return () => clearInterval(interval);
	}, [isShiftOpen, shiftOpenedAtIso, t]);

	const { consumables, handleAdjustConsumable } = useMobileShiftConsumables();

	const [isCashInSheetOpen, setIsCashInSheetOpen] = useState(false);
	const [isCashOutSheetOpen, setIsCashOutSheetOpen] = useState(false);
	const [isConsumablesSheetOpen, setIsConsumablesSheetOpen] = useState(false);

	const cashOps = useMobileShiftCashOperations({
		cashInDrawerRub,
		shiftNumber,
		setIsCashInSheetOpen,
		setIsCashOutSheetOpen,
	});

	const [activePatientFilter, setActivePatientFilter] = useState<"all" | "in_chair" | "waiting" | "payment">("all");

	const filteredAppointments = useMemo(() => {
		if (activePatientFilter === "all") return appointments;
		if (activePatientFilter === "payment") {
			return appointments.filter((apt) => apt.statusKey === "payment" || apt.statusKey === "completed");
		}
		return appointments.filter((apt) => apt.statusKey === activePatientFilter);
	}, [appointments, activePatientFilter]);

	return {
		elapsedTimeDisplay,
		consumables,
		handleAdjustConsumable,
		isCashInSheetOpen,
		setIsCashInSheetOpen,
		isCashOutSheetOpen,
		setIsCashOutSheetOpen,
		isConsumablesSheetOpen,
		setIsConsumablesSheetOpen,
		cashInAmount: cashOps.cashInAmount,
		setCashInAmount: cashOps.setCashInAmount,
		cashInReason: cashOps.cashInReason,
		setCashInReason: cashOps.setCashInReason,
		isSubmittingCashIn: cashOps.isSubmittingCashIn,
		cashOutMode: cashOps.cashOutMode,
		setCashOutMode: cashOps.setCashOutMode,
		keepFloatAmount: cashOps.keepFloatAmount,
		setKeepFloatAmount: cashOps.setKeepFloatAmount,
		isSubmittingCashOut: cashOps.isSubmittingCashOut,
		activePatientFilter,
		setActivePatientFilter,
		filteredAppointments,
		handleConfirmCashIn: cashOps.handleConfirmCashIn,
		handleConfirmCashOutAndZReport: cashOps.handleConfirmCashOutAndZReport,
	};
}
