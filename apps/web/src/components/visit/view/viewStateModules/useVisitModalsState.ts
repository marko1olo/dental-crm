/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Visit Modals State Hook
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * Управление состоянием открытия клинических модалок визита:
 * эндо, ЗТЛ, оплата этапов, проверка цен, экстренная помощь, диктовка, гарантия, сплит-визиограф.
 */

import { isValidOdontogramToothNumber, parseStrictInteger } from "@dental/shared";
import React, { useState, useEffect, useCallback } from "react";
import { showToast } from "../../../GlobalToast";
import { useVisitStore } from "../../../../store/visitStore";
import { onClinicEvent } from "../../../../lib/clinicEventBus";

export interface UseVisitModalsStateParams {
	onOpenLabOrderModal?: (() => void) | undefined;
	selectedToothForMenu: { code: string; label?: string; state?: string } | null;
}

export function useVisitModalsState({
	onOpenLabOrderModal,
	selectedToothForMenu,
}: UseVisitModalsStateParams) {
	const [endoModalToothNumber, setEndoModalToothNumber] = useState<number | string | null>(null);
	const [endoModalToothState, setEndoModalToothState] = useState<string>("idle");
	const [labOrderModalToothNumber, setLabOrderModalToothNumber] = useState<number | string | null>(null);
	const [isEndoModalOpen, setIsEndoModalOpen] = useState(false);
	const [isLabOrderModalOpen, setIsLabOrderModalOpen] = useState(false);
	const [isStagePaymentModalOpen, setIsStagePaymentModalOpen] = useState(false);
	const [isPriceValidatorModalOpen, setIsPriceValidatorModalOpen] = useState(false);
	const [isEmergencyModalOpen, setIsEmergencyModalOpen] = useState(false);
	const [isVoiceDictationModalOpen, setIsVoiceDictationModalOpen] = useState(false);
	const [isWarrantyModalOpen, setIsWarrantyModalOpen] = useState(false);
	const [isDoctorShiftModalOpen, setIsDoctorShiftModalOpen] = useState(false);
	const [isInformedConsentModalOpen, setIsInformedConsentModalOpen] = useState(false);
	const [isVisitSummaryModalOpen, setIsVisitSummaryModalOpen] = useState(false);
	const [isPricelistModalOpen, setIsPricelistModalOpen] = useState(false);

	useEffect(() => {
		const unsubConsent = onClinicEvent("visit:open-informed-consent-modal", () => {
			setIsInformedConsentModalOpen(true);
		});
		const unsubPricelist = onClinicEvent("clinical:open-pricelist", (detail) => {
			if (detail && typeof detail === "object") {
				Reflect.set(detail, "handled", true);
			}
			setIsPricelistModalOpen(true);
		});
		return () => {
			unsubConsent();
			unsubPricelist();
		};
	}, []);
	const [isPrescriptionModalOpen, setIsPrescriptionModalOpenState] = useState(false);

	const setIsPrescriptionModalOpen = useCallback((open: boolean) => {
		setIsPrescriptionModalOpenState(open);
	}, []);
	const [isVisiographComparisonModalOpen, setIsVisiographComparisonModalOpen] = useState(false);
	const [isHeaderMoreMenuOpen, setIsHeaderMoreMenuOpen] = useState(false);
	const headerMoreMenuRef = React.useRef<HTMLDivElement | null>(null);

	const handleOpenLabOrder = useCallback((targetTooth?: string | number | (string | number)[] | null | unknown) => {
		if (typeof onOpenLabOrderModal === "function") {
			onOpenLabOrderModal();
		}
		const toothStr = (Array.isArray(targetTooth) && targetTooth.length > 0)
			? targetTooth.join(", ")
			: (targetTooth && (typeof targetTooth === "string" || typeof targetTooth === "number"))
			? String(targetTooth)
			: selectedToothForMenu?.code
			? String(selectedToothForMenu.code)
			: useVisitStore.getState().activeToothNumber
			? String(useVisitStore.getState().activeToothNumber)
			: null;
		if (toothStr) {
			setLabOrderModalToothNumber(toothStr);
		}
		setIsLabOrderModalOpen(true);
	}, [onOpenLabOrderModal, selectedToothForMenu]);

	useEffect(() => {
		const unsubEndo = onClinicEvent("visit:open-endo-modal", (detail) => {
			const rawTooth =
				detail && typeof detail === "object" && "toothNumber" in detail && (typeof detail.toothNumber === "number" || typeof detail.toothNumber === "string")
					? detail.toothNumber
					: selectedToothForMenu?.code ?? useVisitStore.getState().activeToothNumber ?? null;
			const parsedTooth = parseStrictInteger(rawTooth);
			const toothNumber =
				parsedTooth !== null && isValidOdontogramToothNumber(parsedTooth)
					? parsedTooth
					: null;
			if (toothNumber === null) {
				showToast("Выберите зуб на формуле", "warning", 3000);
				return;
			}
			const toothState =
				detail && typeof detail === "object" && "toothState" in detail && typeof detail.toothState === "string"
					? detail.toothState
					: undefined;
			setEndoModalToothNumber(toothNumber);
			if (toothState) setEndoModalToothState(toothState);
			setIsEndoModalOpen(true);
		});
		const unsubWarranty = onClinicEvent("visit:open-warranty-passport", () => {
			setIsWarrantyModalOpen(true);
		});
		return () => {
			unsubEndo();
			unsubWarranty();
		};
	}, [selectedToothForMenu?.code]);

	return {
		endoModalToothNumber, setEndoModalToothNumber,
		endoModalToothState, setEndoModalToothState,
		labOrderModalToothNumber, setLabOrderModalToothNumber,
		isEndoModalOpen, setIsEndoModalOpen,
		isLabOrderModalOpen, setIsLabOrderModalOpen,
		isStagePaymentModalOpen, setIsStagePaymentModalOpen,
		isPriceValidatorModalOpen, setIsPriceValidatorModalOpen,
		isEmergencyModalOpen, setIsEmergencyModalOpen,
		isVoiceDictationModalOpen, setIsVoiceDictationModalOpen,
		isWarrantyModalOpen, setIsWarrantyModalOpen,
		isDoctorShiftModalOpen, setIsDoctorShiftModalOpen,
		isInformedConsentModalOpen, setIsInformedConsentModalOpen,
		isVisitSummaryModalOpen, setIsVisitSummaryModalOpen,
		isPricelistModalOpen, setIsPricelistModalOpen,
		isPrescriptionModalOpen, setIsPrescriptionModalOpen,
		isVisiographComparisonModalOpen, setIsVisiographComparisonModalOpen,
		isHeaderMoreMenuOpen, setIsHeaderMoreMenuOpen,
		headerMoreMenuRef, handleOpenLabOrder,
	};
}
