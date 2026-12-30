/**
 * useChairsideErgonomics.ts — React Hook for Chairside Clinical Ergonomics & Hardware.
 *
 * Coordinates:
 * - Ctrl+V clipboard image paste anywhere
 * - Alt+H / Ctrl+Shift+H / Alt+Р patient privacy shield toggle
 * - USB 2D hardware barcode / DataMatrix sniffer
 * - Procedural tactile acoustic earcons
 */

import { useEffect, useState, useCallback, useRef } from "react";
import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../lib/denteRequestHeaders.js";
import { logger } from "../utils/logger.js";
import {
	setupClipboardImagePaste,
	setupHardwareBarcodeSniffer,
	setupPrivacyShieldHotkey,
	syncPatientPrivacyShieldDom,
	togglePatientPrivacyShield,
	isPatientPrivacyShieldActive,
	type PastedImageDetail,
	type ScannedBarcodeDetail,
} from "../lib/chairsideErgonomics";
import { emitClinicEvent, onClinicEvent } from "../lib/clinicEventBus";
import { copyToClinicClipboard } from "../components/ui/CopyableValue";
import { showToast } from "../components/GlobalToast";

export interface UseChairsideErgonomicsReturn {
	readonly lastPastedImage: PastedImageDetail | null;
	readonly isPastedToastOpen: boolean;
	readonly dismissPastedToast: () => void;
	readonly lastScannedBarcode: ScannedBarcodeDetail | null;
	readonly isBarcodeToastOpen: boolean;
	readonly dismissBarcodeToast: () => void;
	readonly isPrivacyShieldActive: boolean;
	readonly isPrivacyToastOpen: boolean;
	readonly dismissPrivacyToast: () => void;
	readonly togglePrivacyShield: (force?: boolean) => void;
	readonly attachPastedImageToVisit: () => void;
	readonly copyPastedImageDataUrl: () => Promise<boolean>;
}

export function useChairsideErgonomics(): UseChairsideErgonomicsReturn {
	const [lastPastedImage, setLastPastedImage] = useState<PastedImageDetail | null>(null);
	const [isPastedToastOpen, setIsPastedToastOpen] = useState<boolean>(false);

	const [lastScannedBarcode, setLastScannedBarcode] = useState<ScannedBarcodeDetail | null>(null);
	const [isBarcodeToastOpen, setIsBarcodeToastOpen] = useState<boolean>(false);

	const [isPrivacyActive, setIsPrivacyActive] = useState<boolean>(() => isPatientPrivacyShieldActive());
	const [isPrivacyToastOpen, setIsPrivacyToastOpen] = useState<boolean>(false);

	const pasteToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const barcodeToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const privacyToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const dismissPastedToast = useCallback(() => {
		setIsPastedToastOpen(false);
	}, []);

	const dismissBarcodeToast = useCallback(() => {
		setIsBarcodeToastOpen(false);
	}, []);

	const dismissPrivacyToast = useCallback(() => {
		setIsPrivacyToastOpen(false);
	}, []);

	const togglePrivacy = useCallback((force?: boolean) => {
		const next = togglePatientPrivacyShield(force);
		setIsPrivacyActive(next);
		setIsPrivacyToastOpen(true);
		if (privacyToastTimerRef.current) clearTimeout(privacyToastTimerRef.current);
		privacyToastTimerRef.current = setTimeout(() => setIsPrivacyToastOpen(false), 4000);
	}, []);

	// Attach pasted image to active visit
	const attachPastedImageToVisit = useCallback(() => {
		if (!lastPastedImage) return;

		emitClinicEvent("visit:attach-photo", {
					url: lastPastedImage.dataUrl,
					name: lastPastedImage.name,
					size: lastPastedImage.size,
					type: lastPastedImage.type,
					width: lastPastedImage.width,
					height: lastPastedImage.height,
				});

		setIsPastedToastOpen(false);
	}, [lastPastedImage]);

	const copyPastedImageDataUrl = useCallback(async (): Promise<boolean> => {
		if (!lastPastedImage?.dataUrl) return false;
		return copyToClinicClipboard(lastPastedImage.dataUrl);
	}, [lastPastedImage]);

	useEffect(() => {
		if (isPatientPrivacyShieldActive()) {
			syncPatientPrivacyShieldDom(true);
		}

		const handlePastedDetail = (detail: PastedImageDetail) => {
			setLastPastedImage(detail);
			setIsPastedToastOpen(true);
			if (pasteToastTimerRef.current) clearTimeout(pasteToastTimerRef.current);
			pasteToastTimerRef.current = setTimeout(() => {
				setIsPastedToastOpen(false);
			}, 10000);
		};

		const handleScannedDetail = (detail: ScannedBarcodeDetail) => {
			setLastScannedBarcode(detail);
			// Mandate 8e, 8n, 8v: Chairside doctor isolation.
			// DataMatrix medication codes must be 100% invisible to the doctor at chairside.
			// They route automatically in the background to the senior nurse disposal queue without popups.
			if (detail.type === "datamatrix") {
				emitClinicEvent("mdlp:background-disposal-queued", detail);
				return;
			}
			setIsBarcodeToastOpen(true);
			if (barcodeToastTimerRef.current) clearTimeout(barcodeToastTimerRef.current);
			barcodeToastTimerRef.current = setTimeout(() => {
				setIsBarcodeToastOpen(false);
			}, 6000);
		};

		// 1. Setup clipboard paste listener
		const cleanupPaste = setupClipboardImagePaste();

		// 2. Setup hardware barcode sniffer
		const cleanupBarcode = setupHardwareBarcodeSniffer();

		// 3. Setup Privacy Shield hotkey
		const cleanupPrivacyHotkey = setupPrivacyShieldHotkey();

		// Listen to bus events for native & external triggers
		const unsubPaste = onClinicEvent("ui:clipboard-image-pasted", (detail) => {
			if (detail && typeof detail === "object" && "dataUrl" in detail) {
				handlePastedDetail(detail as PastedImageDetail);
			}
		});
		const unsubBarcode = onClinicEvent("desktop:barcode-scanned", (detail) => {
			if (detail && typeof detail === "object" && "raw" in detail) {
				handleScannedDetail(detail as ScannedBarcodeDetail);
			}
		});
		const unsubPrivacy = onClinicEvent("ui:privacy-shield-toggled", (detail) => {
			if (detail && typeof detail === "object" && "active" in detail && typeof detail.active === "boolean") {
				setIsPrivacyActive(detail.active);
				setIsPrivacyToastOpen(true);
				if (detail.active) {
					showToast(
						"Экран пациента включён — суммы скрыты (Alt+H)",
						"info",
						4000,
						{
							label: "Вернуть суммы",
							onAction: () => {
								togglePatientPrivacyShield(false);
							},
						},
					);
				} else {
					showToast("Экран пациента выключен — суммы снова видны", "info", 2500);
				}
				if (privacyToastTimerRef.current) clearTimeout(privacyToastTimerRef.current);
				privacyToastTimerRef.current = setTimeout(() => {
					setIsPrivacyToastOpen(false);
				}, 4000);
			}
		});

		// Mandate 8v: Silent background disposal queueing for MDLP DataMatrix scans
		const unsubMdlp = onClinicEvent("mdlp:background-disposal-queued", (detail) => {
			const rawBarcode =
				detail && typeof detail === "object" && "raw" in detail && typeof detail.raw === "string"
					? detail.raw
					: undefined;
			if (!rawBarcode || !rawBarcode.trim()) return;

			void (async () => {
				try {
					const res = await fetch("/api/mdlp/queue/add", {
						method: "POST",
						headers: denteClinicalMutationHeaders({
							"Content-Type": "application/json",
							"Idempotency-Key": generateUuidV7(),
						}),
						body: JSON.stringify({ rawBarcode: rawBarcode.trim() }),
					});
					if (!res.ok) {
						logger.warn("[Chairside] Background MDLP queueing returned HTTP", res.status);
					}
				} catch (err: unknown) {
					logger.warn("[Chairside] Background MDLP queueing failed:", err);
				}
			})();
		});

		return () => {
			cleanupPaste();
			cleanupBarcode();
			cleanupPrivacyHotkey();
			unsubPaste();
			unsubBarcode();
			unsubPrivacy();
			unsubMdlp();
			if (pasteToastTimerRef.current) clearTimeout(pasteToastTimerRef.current);
			if (barcodeToastTimerRef.current) clearTimeout(barcodeToastTimerRef.current);
			if (privacyToastTimerRef.current) clearTimeout(privacyToastTimerRef.current);
		};
	}, []);

	return {
		lastPastedImage,
		isPastedToastOpen,
		dismissPastedToast,
		lastScannedBarcode,
		isBarcodeToastOpen,
		dismissBarcodeToast,
		isPrivacyShieldActive: isPrivacyActive,
		isPrivacyToastOpen,
		dismissPrivacyToast,
		togglePrivacyShield: togglePrivacy,
		attachPastedImageToVisit,
		copyPastedImageDataUrl,
	};
}
