import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
	type ChestnyZnakScannedItem,
	calculateChestnyZnakSummary,
	createChestnyZnakScannedItem,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast";
import { useAppStore } from "../../../store/appStore.js";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine.js";
import { submitMdlpBarcodeScan } from "../mdlpScanningPresets.js";
import {
	type MdlpScanMode,
	type MdlpScanningModalProps,
	isAcceptanceMode,
	isSpoilageMode,
} from "./types.js";
import { useMdlpXmlExport } from "./useMdlpXmlExport.js";
import { useMdlpDisposalActions } from "./useMdlpDisposalActions.js";
import { useMdlpHidScanner } from "./useMdlpHidScanner.js";

function buildDefaultDocNum(mode: MdlpScanMode, isDemo: boolean): string {
	if (!isDemo) return "";
	return isAcceptanceMode(mode)
		? "УПД-2026-0891"
		: isSpoilageMode(mode)
			? "АКТ-СПИСАНИЕ-0042"
			: "АКТ-ВЫБЫТИЕ-0042";
}

export function useMdlpModalState(props: MdlpScanningModalProps) {
	const isDemo = isDemoShowcaseMode();
	const {
		isOpen, initialMode = "warehouse_acceptance",
		subjectId = isDemo ? "00000000123456" : "",
		shipperId = isDemo ? "00000000654321" : "",
		patientId = null, visitId = null, doctorId = null, onDeferredDisposal,
	} = props;

	const scannerInputId = useId();
	const [mode, setMode] = useState<MdlpScanMode>(initialMode);
	const [barcodeInput, setBarcodeInput] = useState("");
	const storeTz = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const clinicTz =
		typeof storeTz === "string" && isValidIanaTimeZone(storeTz.trim())
			? storeTz.trim()
			: DEFAULT_CLINIC_TIMEZONE;
	const [docNum, setDocNum] = useState(() => buildDefaultDocNum(initialMode, isDemo));
	const [docDate, setDocDate] = useState(() => getClinicTodayYmd(clinicTz));
	const [scannedItems, setScannedItems] = useState<readonly ChestnyZnakScannedItem[]>([]);
	const inputRef = useRef<HTMLInputElement>(null);

	const xml = useMdlpXmlExport(
		mode, docNum, docDate, subjectId, shipperId,
		patientId, visitId, doctorId, scannedItems,
	);
	const actions = useMdlpDisposalActions(
		isOpen, mode, docNum, docDate, patientId, visitId, doctorId,
		scannedItems, setScannedItems, onDeferredDisposal,
	);

	useMdlpHidScanner({
		isOpen, inputRef, setBarcodeInput, setScannedItems,
		resetXml: () => { xml.setGeneratedXml(null); xml.setXmlDocType(null); },
		playBeep: actions.playBeep,
	});

	useEffect(() => {
		if (isOpen) inputRef.current?.focus();
	}, [isOpen, mode]);

	const handleModeSwitch = (newMode: MdlpScanMode) => {
		setMode(newMode);
		setDocNum(buildDefaultDocNum(newMode, isDemoShowcaseMode()));
		xml.setGeneratedXml(null);
		xml.setXmlDocType(null);
	};

	const handleScanSubmit = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		const raw = barcodeInput.trim();
		if (!raw) {
			showToast("Поднесите 2D-сканер или выберите медикамент из аварийной выдачи", "info");
			inputRef.current?.focus();
			return;
		}
		const newItem = createChestnyZnakScannedItem(raw);
		setBarcodeInput("");
		xml.setGeneratedXml(null);
		if (newItem.status === "invalid_format" || newItem.status === "invalid_checksum") {
			actions.playBeep(false);
			showToast(`Ошибка маркировки: ${newItem.statusReason}`, "error");
			inputRef.current?.focus();
			return;
		}
		try {
			const scanRes = await submitMdlpBarcodeScan(raw, true);
			if (!scanRes.success) {
				actions.playBeep(false);
				showToast(scanRes.error || "Код маркировки отклонён сервером", "error");
				inputRef.current?.focus();
				return;
			}
			setScannedItems((prev) => [newItem, ...prev]);
			const isVerified = newItem.status === "verified";
			actions.playBeep(isVerified);
			if (isVerified) showToast(`Отсканировано: ${newItem.tradeName}`, "success");
			else showToast(`Внимание: ${newItem.statusReason}`, "warning");
		} catch (err: unknown) {
			actions.playBeep(false);
			showToast(
				err instanceof Error ? err.message : "Сбой при отправке скана в журнал МДЛП",
				"error",
			);
		} finally {
			inputRef.current?.focus();
		}
	};

	const handleRemoveItem = (id: string) => {
		setScannedItems((prev) => prev.filter((it) => it.id !== id));
		xml.setGeneratedXml(null);
	};

	const handleClearAll = () => {
		setScannedItems([]);
		xml.setGeneratedXml(null);
		xml.setXmlDocType(null);
		showToast("Список сканирования очищен", "info");
	};

	const summary = useMemo(() => calculateChestnyZnakSummary(scannedItems), [scannedItems]);

	return {
		scannerInputId, mode, barcodeInput, setBarcodeInput, docNum, setDocNum,
		docDate, setDocDate, scannedItems, generatedXml: xml.generatedXml,
		xmlDocType: xml.xmlDocType, isCopied: xml.isCopied, crptStatus: actions.crptStatus,
		offlineQueue: actions.offlineQueue, showOfflineDrawer: actions.showOfflineDrawer,
		setShowOfflineDrawer: actions.setShowOfflineDrawer,
		showEmergencyScannerBypass: actions.showEmergencyScannerBypass,
		setShowEmergencyScannerBypass: actions.setShowEmergencyScannerBypass,
		inputRef, summary, handleModeSwitch,
		handleDeferredDisposal: actions.handleDeferredDisposal,
		handleQuickShiftCarpulesDisposal: actions.handleQuickShiftCarpulesDisposal,
		handleEmergencyDispense: actions.handleEmergencyDispense,
		handleSyncOfflineQueue: actions.handleSyncOfflineQueue,
		handleRemoveOfflinePackage: actions.handleRemoveOfflinePackage,
		handleClearOfflineQueue: actions.handleClearOfflineQueue,
		handleConfirmDisposal: actions.handleConfirmDisposal,
		handleScanSubmit, handleRemoveItem, handleClearAll,
		handleGenerateXml: xml.handleGenerateXml,
		handleCopyXml: xml.handleCopyXml,
		handleDownloadXml: xml.handleDownloadXml,
	};
}
