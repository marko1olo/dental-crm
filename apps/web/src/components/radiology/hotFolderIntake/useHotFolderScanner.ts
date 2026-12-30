import { useCallback, useMemo, useState } from "react";
import { showToast } from "../../GlobalToast";
import { ADULT_FDI_TEETH } from "../radiologyMath";
import {
	INITIAL_HOT_FOLDER_ITEMS,
	type HotFolderItem,
	type HotFolderSource,
	filterFreshItems,
} from "../hotFolderTypes";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { watchDesktopDicomFolder } from "../../../native/desktopBridge";
import { clientLogger } from "../../../services/logging/clientLogger";
import { formatByteLimitExceededRu } from "../dicomLoader/realDicomTypes";
import { MAX_SINGLE_DICOM_FILE_BYTES } from "../dicomLoader/realDicomZipLoader";
import {
	MAX_SINGLE_RVG_FILE_BYTES,
	convertDicomBufferToDataUrl,
	detectRadiologySensorBrand,
	extractTeethFromRadiologyFilename,
	validateRadiologyUploadFile,
} from "../directRvgFileValidation";

export type HotFolderDropFileValidationResult =
	| {
			readonly ok: true;
			readonly format: "dicom" | "tiff" | "image";
			readonly maxBytes: number;
	  }
	| {
			readonly ok: false;
			readonly error: string;
	  };

/** Validates file format, non-empty size, and per-type byte limit before instantiating FileReader. */
export function validateHotFolderDropFile(file: {
	readonly name: string;
	readonly type?: string | undefined;
	readonly size: number;
}): HotFolderDropFileValidationResult {
	const validation = validateRadiologyUploadFile(
		file.type !== undefined ? { name: file.name, type: file.type } : { name: file.name },
	);
	if (!validation.isValid || validation.format === "unsupported") {
		return {
			ok: false,
			error: `Неподдерживаемый формат файла: ${file.name}. Допустимы DICOM (.dcm), TIFF, PNG, JPG, BMP.`,
		};
	}
	if (!Number.isFinite(file.size) || file.size <= 0) {
		return {
			ok: false,
			error: `Файл «${file.name}» пуст. Выберите другой снимок.`,
		};
	}
	const maxBytes =
		validation.format === "dicom" ? MAX_SINGLE_DICOM_FILE_BYTES : MAX_SINGLE_RVG_FILE_BYTES;
	if (file.size > maxBytes) {
		return {
			ok: false,
			error: formatByteLimitExceededRu(file.size, maxBytes, `Файл «${file.name}»`),
		};
	}
	return { ok: true, format: validation.format, maxBytes };
}

/** Reads a dropped hot-folder file with pre-read size checks and bounded DICOM DataURL fallback. */
export function readHotFolderDropFile(
	file: File,
	callbacks: {
		readonly onSuccess: (imageUrl: string) => void;
		readonly onError: (message: string) => void;
	},
): boolean {
	const validation = validateHotFolderDropFile(file);
	if (!validation.ok) {
		callbacks.onError(validation.error);
		return false;
	}

	if (validation.format === "dicom") {
		const reader = new FileReader();
		reader.onload = () => {
			if (reader.result instanceof ArrayBuffer) {
				const decodedUrl = convertDicomBufferToDataUrl(reader.result);
				if (decodedUrl) {
					callbacks.onSuccess(decodedUrl);
					return;
				}
			}
			if (file.size > MAX_SINGLE_RVG_FILE_BYTES) {
				callbacks.onError(
					`${formatByteLimitExceededRu(file.size, MAX_SINGLE_RVG_FILE_BYTES, `Файл «${file.name}»`)} Не удалось показать превью 2D — откройте 3D-просмотрщик КЛКТ.`,
				);
				return;
			}
			const fallbackReader = new FileReader();
			fallbackReader.onload = () => {
				if (typeof fallbackReader.result === "string") {
					callbacks.onSuccess(fallbackReader.result);
				} else {
					callbacks.onError(`Ошибка чтения DICOM файла: ${file.name}`);
				}
			};
			fallbackReader.onerror = () => {
				clientLogger.warn("[useHotFolderScanner] Fallback DataURL FileReader failed", fallbackReader.error, {
					module: "useHotFolderScanner",
					fileName: file.name,
				});
				callbacks.onError(`Ошибка чтения DICOM файла: ${file.name}`);
			};
			fallbackReader.readAsDataURL(file);
		};
		reader.onerror = () => {
			clientLogger.warn("[useHotFolderScanner] DICOM ArrayBuffer FileReader failed", reader.error, {
				module: "useHotFolderScanner",
				fileName: file.name,
			});
			callbacks.onError(`Ошибка чтения DICOM файла: ${file.name}`);
		};
		reader.readAsArrayBuffer(file);
		return true;
	}

	const reader = new FileReader();
	reader.onload = () => {
		if (typeof reader.result === "string") {
			callbacks.onSuccess(reader.result);
		} else {
			callbacks.onError(`Ошибка чтения файла: ${file.name}`);
		}
	};
	reader.onerror = () => {
		clientLogger.warn("[useHotFolderScanner] Image FileReader failed", reader.error, {
			module: "useHotFolderScanner",
			fileName: file.name,
		});
		callbacks.onError(`Ошибка чтения файла: ${file.name}`);
	};
	reader.readAsDataURL(file);
	return true;
}

export interface UseHotFolderScannerProps {
	readonly patientName?: string;
	readonly patientCardNumber?: string;
	readonly onTeethDetected?: (teeth: string[]) => void;
}

export function useHotFolderScanner({
	patientName = "",
	patientCardNumber = "",
	onTeethDetected,
}: UseHotFolderScannerProps) {
	const [hotFolderItems, setHotFolderItems] = useState<HotFolderItem[]>(() =>
		isDemoShowcaseMode() ? INITIAL_HOT_FOLDER_ITEMS : [],
	);
	const [activeSourceFilter, setActiveSourceFilter] = useState<HotFolderSource>("all");
	const [selectedItemId, setSelectedItemId] = useState<string>("");
	const [isScanning, setIsScanning] = useState(false);
	const [lastScanTime, setLastScanTime] = useState<string>("только что");
	const [isDragOver, setIsDragOver] = useState(false);

	const activeItem = useMemo(() => {
		return hotFolderItems.find((i) => i.id === selectedItemId) || hotFolderItems[0] || null;
	}, [hotFolderItems, selectedItemId]);

	const handleRescanFolder = async () => {
		setIsScanning(true);
		try {
			const watchRes = await watchDesktopDicomFolder("C:\\DenteDICOM\\Incoming", "hotfolder-intake");
			setIsScanning(false);
			setLastScanTime("только что");
			showToast(
				watchRes?.success
					? "Папка снимков обновлена"
					: "Не удалось подключить папку снимков. Проверьте настольное приложение.",
				watchRes?.success ? "success" : "info",
			);
		} catch (err: unknown) {
			clientLogger.warn("[useHotFolderScanner] Failed to rescan hot folder", err, {
				module: "useHotFolderScanner",
			});
			setIsScanning(false);
			showToast("Не удалось обновить папку снимков. Проверьте подключение и повторите попытку.", "error");
		}
	};

	const handleDropFile = useCallback(
		(file: File) => {
			const validation = validateHotFolderDropFile(file);
			if (!validation.ok) {
				showToast(validation.error, "error");
				return;
			}

			const lowerName = file.name.toLowerCase();
			let modality: "intraoral_rvg" | "optg_panoramic" | "cbct_3d" | "bitewing" = "intraoral_rvg";
			let detectedTeeth: string[] = [];

			if (lowerName.includes("optg") || lowerName.includes("panoramic")) {
				modality = "optg_panoramic";
				detectedTeeth = [
					...ADULT_FDI_TEETH.quadrant1,
					...ADULT_FDI_TEETH.quadrant2,
					...ADULT_FDI_TEETH.quadrant4,
					...ADULT_FDI_TEETH.quadrant3,
				];
			} else if (lowerName.includes("bitewing") || lowerName.includes("bw")) {
				modality = "bitewing";
				detectedTeeth = ["16", "15", "46", "45"];
			}

			const extracted = extractTeethFromRadiologyFilename(file.name);
			if (extracted.length > 0) {
				detectedTeeth = extracted;
				if (extracted.length > 1 && modality !== "optg_panoramic") {
					const hasUpper = extracted.some((t) =>
						["14", "15", "16", "17", "24", "25", "26", "27"].includes(t),
					);
					const hasLower = extracted.some((t) =>
						["44", "45", "46", "47", "34", "35", "36", "37"].includes(t),
					);
					if (hasUpper && hasLower) modality = "bitewing";
				}
			}

			const detectedSensor = detectRadiologySensorBrand(file.name);

			const createAndInsertItem = (imageUrl: string) => {
				const newItem: HotFolderItem = {
					id: `dropped-${Date.now()}`,
					filename: file.name,
					source: "dicom_network",
					sourceLabel: `${detectedSensor} (Загрузка)`,
					folderPath: "Внешний файл / Зона радиовизиографии",
					detectedModality: modality,
					modalityLabel:
						modality === "optg_panoramic"
							? "ОПТГ Панорама"
							: modality === "bitewing"
								? "Bite-wing (Прикусной)"
								: "Прицельный RVG",
					detectedTeeth,
					sizeBytes: file.size,
					sizeFormatted: `${(file.size / (1024 * 1024)).toFixed(1)} МБ`,
					timestampIso: new Date().toISOString(),
					relativeTime: "только что",
					imageUrl,
					status: "new",
					isFresh: true,
					patientMatch: { patientName, cardNumber: patientCardNumber, confidence: 100 },
					metadata: {
						kv: 65,
						ma: 7.0,
						exposureSec: 0.08,
						pixelSpacingMm: 0.035,
						apparatusModel: detectedSensor,
						sensorResolution: "29.2 lp/mm",
					},
				};
				setHotFolderItems((prev) => [newItem, ...prev]);
				setSelectedItemId(newItem.id);
				onTeethDetected?.(detectedTeeth);
				showToast(`Файл ${file.name} загружен и привязан (${detectedSensor})`, "success");
			};

			readHotFolderDropFile(file, {
				onSuccess: createAndInsertItem,
				onError: (msg) => showToast(msg, "error"),
			});
		},
		[patientName, patientCardNumber, onTeethDetected],
	);

	const filteredItems = useMemo(() => {
		if (activeSourceFilter === "fresh_15m") {
			return filterFreshItems(hotFolderItems, 15);
		}
		if (activeSourceFilter === "all") return hotFolderItems;
		return hotFolderItems.filter((i) => i.source === activeSourceFilter);
	}, [hotFolderItems, activeSourceFilter]);

	return {
		hotFolderItems,
		setHotFolderItems,
		activeSourceFilter,
		setActiveSourceFilter,
		selectedItemId,
		setSelectedItemId,
		activeItem,
		isScanning,
		lastScanTime,
		isDragOver,
		setIsDragOver,
		handleRescanFolder,
		handleDropFile,
		filteredItems,
	};
}
