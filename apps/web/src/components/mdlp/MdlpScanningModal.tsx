import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
	calculateChestnyZnakSummary,
	calculatePercentDiscountKopecks,
	type ChestnyZnakScannedItem,
	createChestnyZnakScannedItem,
	generateMdlpSchema444Payload,
	generateMdlpSchema531Payload,
	generateMdlpSchema701Payload,
	generateUuidV7,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	Check,
	Copy,
	Download,
	FileCode2,
	PackageCheck,
	RefreshCw,
	Scan,
	ShieldCheck,
	Syringe,
	Trash2,
} from "lucide-react";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import { useAppStore } from "../../store/appStore.js";
import { logger } from "../../utils/logger.js";
import { showToast } from "../GlobalToast.js";
import { copyToClinicClipboard } from "../ui/CopyableValue.js";
import {
	DenteButton,
	DenteDateInput,
	DenteInput,
	DenteSegmented,
	ResponsiveModalSurface,
} from "../ui/index.js";
import {
	fetchMdlpInStockItems,
	fetchMdlpStatus,
	submitMdlpBarcodeScan,
	submitMdlpBatchDisposalRawApi,
} from "./mdlpApiClient.js";
import { MdlpScannedItemsTable } from "./MdlpScannedItemsTable.js";
import "./mdlpScanning.css";

export type MdlpScanMode =
	| "warehouse_acceptance"
	| "care_dispense"
	| "spoilage_disposal"
	| "acceptance_701"
	| "disposal_531"
	| "disposal_444";

export type CrptServerStatus = "online" | "degraded" | "offline";

export interface MdlpScanningModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialMode?: MdlpScanMode | undefined;
	readonly subjectId?: string | undefined;
	readonly shipperId?: string | undefined;
	readonly patientId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly clinicName?: string | undefined;
}

function normalizeMode(mode: MdlpScanMode): "warehouse_acceptance" | "care_dispense" | "spoilage_disposal" {
	if (mode === "warehouse_acceptance" || mode === "acceptance_701") return "warehouse_acceptance";
	if (mode === "spoilage_disposal" || mode === "disposal_444") return "spoilage_disposal";
	return "care_dispense";
}

/**
 * MdlpScanningModal — Спокойная бэк-офисная форма учёта и пакетного выбытия маркированных препаратов.
 * Работает только в режиме клиники/сети (`0px` в `solo_doctor`, Мандат 8n).
 */
export const MdlpScanningModal: React.FC<MdlpScanningModalProps> = ({
	isOpen,
	onClose,
	initialMode = "care_dispense",
	subjectId = "",
	shipperId = "",
	patientId = null,
	visitId = null,
	doctorId = null,
}) => {
	const scannerInputId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const disposalIdempotencyKeyRef = useRef<string | null>(null);

	const storeTz = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const clinicTz =
		typeof storeTz === "string" && isValidIanaTimeZone(storeTz.trim())
			? storeTz.trim()
			: DEFAULT_CLINIC_TIMEZONE;

	const [mode, setMode] = useState<"warehouse_acceptance" | "care_dispense" | "spoilage_disposal">(() =>
		normalizeMode(initialMode),
	);
	const [barcodeInput, setBarcodeInput] = useState("");
	const [docNum, setDocNum] = useState("");
	const [docDate, setDocDate] = useState(() => getClinicTodayYmd(clinicTz));
	const [scannedItems, setScannedItems] = useState<readonly ChestnyZnakScannedItem[]>([]);
	const [generatedXml, setGeneratedXml] = useState<string | null>(null);
	const [xmlDocType, setXmlDocType] = useState<string | null>(null);
	const [isCopied, setIsCopied] = useState(false);
	const [isLoadingStock, setIsLoadingStock] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [crptStatus, setCrptStatus] = useState<CrptServerStatus>("offline");
	const [crptMessage, setCrptMessage] = useState("Проверка связи со шлюзом маркировки");

	const resetDraft = useCallback(() => {
		setBarcodeInput("");
		setDocNum("");
		setDocDate(getClinicTodayYmd(clinicTz));
		setScannedItems([]);
		setGeneratedXml(null);
		setXmlDocType(null);
		setIsCopied(false);
		disposalIdempotencyKeyRef.current = null;
	}, [clinicTz]);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [onClose, resetDraft]);

	useEffect(() => {
		if (!isOpen) return;
		const controller = new AbortController();
		fetchMdlpStatus(controller.signal)
			.then((info) => {
				setCrptStatus(info.status);
				setCrptMessage(info.message);
			})
			.catch((err: unknown) => {
				if (err instanceof DOMException && err.name === "AbortError") return;
				logger.warn("[MdlpScanningModal] fetchMdlpStatus failed:", err);
				setCrptStatus("offline");
				setCrptMessage("Не удалось проверить связь с системой маркировки");
			});
		return () => controller.abort();
	}, [isOpen]);

	useEffect(() => {
		disposalIdempotencyKeyRef.current = null;
	}, [scannedItems]);

	const summary = useMemo(() => calculateChestnyZnakSummary(scannedItems), [scannedItems]);

	const handleScanSubmit = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		const raw = barcodeInput.trim();
		if (!raw) {
			showToast("Вставьте код DataMatrix или отсканируйте упаковку", "info");
			inputRef.current?.focus();
			return;
		}
		const newItem = createChestnyZnakScannedItem(raw);
		setBarcodeInput("");
		setGeneratedXml(null);
		if (newItem.status === "invalid_format" || newItem.status === "invalid_checksum") {
			showToast(`Код не распознан: ${newItem.statusReason}`, "error");
			inputRef.current?.focus();
			return;
		}
		const scanRes = await submitMdlpBarcodeScan(raw, true);
		if (!scanRes.success) {
			showToast(scanRes.error || "Сервер отклонил код маркировки", "error");
			inputRef.current?.focus();
			return;
		}
		setScannedItems((prev) => [newItem, ...prev]);
		showToast(`Добавлена упаковка: ${newItem.tradeName}`, "success");
		inputRef.current?.focus();
	};

	const handleLoadInStock = async () => {
		setIsLoadingStock(true);
		try {
			const realItems = await fetchMdlpInStockItems(20);
			if (realItems.length === 0) {
				showToast("На складе нет зарегистрированных кодов маркировки. Добавьте код DataMatrix вручную.", "info");
				return;
			}
			setScannedItems((prev) => {
				const existing = new Set(prev.map((it) => it.sgtin));
				const fresh = realItems.filter((it) => !existing.has(it.sgtin));
				return [...fresh, ...prev];
			});
			setGeneratedXml(null);
			showToast(`Загружено со склада: ${realItems.length}`, "success");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось загрузить препараты со склада",
				"error",
			);
		} finally {
			setIsLoadingStock(false);
		}
	};

	const handleGenerateXml = () => {
		if (scannedItems.length === 0) {
			showToast("Добавьте хотя бы одну упаковку для выгрузки XML", "warning");
			return;
		}
		const mapped = scannedItems.map((it) => ({
			sgtin: it.sgtin || it.rawBarcode,
			gtin: it.gtin,
			serialNumber: it.serialNumber,
			costRub: it.costRub,
			vatValueRub: it.costRub
				? kopecksToRubles(calculatePercentDiscountKopecks(rublesToKopecks(it.costRub), it.vatRate))
				: 0,
		}));
		try {
			if (mode === "warehouse_acceptance") {
				const doc = generateMdlpSchema701Payload({
					subjectId,
					shipperId,
					docNum,
					docDate,
					receivingType: 1,
					items: mapped,
				});
				setGeneratedXml(doc.xmlContent);
				setXmlDocType("701");
			} else if (mode === "spoilage_disposal") {
				const doc = generateMdlpSchema444Payload({
					subjectId,
					docNum,
					docDate,
					patientId,
					cardNumber: "Медицинская карта приёма",
					visitId,
					doctorId,
					items: mapped,
				});
				setGeneratedXml(doc.xmlContent);
				setXmlDocType("444");
			} else {
				const doc = generateMdlpSchema531Payload({
					subjectId,
					docNum,
					docDate,
					withdrawalType: 13,
					patientId,
					visitId,
					doctorId,
					items: mapped,
				});
				setGeneratedXml(doc.xmlContent);
				setXmlDocType("531");
			}
			showToast("Документ XML сформирован", "success");
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось сформировать XML", "error");
		}
	};

	const handleCopyXml = async () => {
		if (!generatedXml) return;
		const ok = await copyToClinicClipboard(generatedXml);
		if (ok) {
			setIsCopied(true);
			showToast("XML скопирован в буфер обмена", "success");
		} else {
			showToast("Не удалось скопировать XML", "error");
		}
	};

	const handleDownloadXml = () => {
		if (!generatedXml) return;
		const safeNum = (docNum || docDate).replace(/[^a-zA-Z0-9_-]/g, "_");
		const filename = `mdlp_${xmlDocType || "doc"}_${safeNum}.xml`;
		const blob = new Blob([generatedXml], { type: "application/xml;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
		showToast(`Файл ${filename} сохранён`, "success");
	};

	const handleConfirmDisposal = async () => {
		if (scannedItems.length === 0) {
			showToast("Добавьте коды маркировки для вывода из оборота", "warning");
			return;
		}
		setIsSubmitting(true);
		const idempotencyKey = disposalIdempotencyKeyRef.current ?? generateUuidV7();
		disposalIdempotencyKeyRef.current = idempotencyKey;
		try {
			const res = await submitMdlpBatchDisposalRawApi(
				{
					docNum: docNum || undefined,
					docDate,
					patientId: patientId ?? undefined,
					visitId: visitId ?? undefined,
					doctorId: doctorId ?? undefined,
					reason:
						mode === "spoilage_disposal"
							? "Списание по сроку годности или браку"
							: "Списание при оказании медпомощи",
					items: scannedItems.map((it) => ({
						rawBarcode: it.rawBarcode,
						sgtin: it.sgtin,
						costRub: it.costRub,
					})),
				},
				{ idempotencyKey },
			);
			if (!res.ok) {
				let serverMessage = `Не удалось вывести позиции из оборота (${res.status})`;
				try {
					const rawErr: unknown = await res.json();
					const unwrapped = unwrapApiEnvelope(rawErr);
					const errObj = isPlainRecord(unwrapped)
						? unwrapped
						: isPlainRecord(rawErr)
							? rawErr
							: null;
					if (errObj && typeof errObj.message === "string" && errObj.message.trim()) {
						serverMessage = errObj.message;
					}
				} catch (parseErr: unknown) {
					logger.warn("[MdlpScanningModal] Failed to parse batch-disposal error response", parseErr);
				}
				showToast(serverMessage, "error");
				return;
			}
			const count = scannedItems.length;
			disposalIdempotencyKeyRef.current = null;
			setScannedItems([]);
			setGeneratedXml(null);
			showToast(`Выведено из оборота: ${count}`, "success");
		} catch (err: unknown) {
			logger.warn("[MdlpScanningModal] batch disposal failed:", err);
			showToast(
				"Нет связи с сервером — список остался в окне, повторите отправку позже",
				"error",
			);
		} finally {
			setIsSubmitting(false);
		}
	};

	if (!isOpen) return null;

	const statusDotClass =
		crptStatus === "online"
			? "bg-[var(--ok-fg,var(--success-ink))]"
			: crptStatus === "degraded"
				? "bg-[var(--warn-fg,var(--warning-ink))]"
				: "bg-[var(--ink-muted)]";

	const statusLabel =
		crptStatus === "online"
			? "Шлюз доступен"
			: crptStatus === "degraded"
				? "Шлюз не подтверждён"
				: "Автономный режим";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Маркировка препаратов"
			subtitle="Пакетный учёт кодов DataMatrix и выгрузка XML для бэк-офиса"
			size="xl"
			mobilePresentation="fullscreen-sheet"
			testId="mdlp-scanning-modal-container"
			footer={
				<div className="flex flex-wrap items-center justify-between gap-2 w-full">
					<div className="flex items-center gap-2 flex-wrap">
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							onClick={() => {
								setScannedItems([]);
								setGeneratedXml(null);
							}}
							data-testid="mdlp-clear-all-btn"
							leftIcon={<Trash2 className="w-4 h-4" />}
						>
							Очистить
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handleGenerateXml}
							data-testid="mdlp-generate-xml-btn"
							leftIcon={<FileCode2 className="w-4 h-4" />}
						>
							Сформировать XML
						</DenteButton>
					</div>
					<div className="flex items-center gap-2 ml-auto">
						<DenteButton variant="ghost" size="md" onClick={handleClose}>
							Отмена
						</DenteButton>
						<DenteButton
							variant="primary"
							size="md"
							clinicalAutonomy
							loading={isSubmitting}
							onClick={() => {
								void handleConfirmDisposal();
							}}
							data-testid="mdlp-confirm-disposal-primary-cta"
							leftIcon={<PackageCheck className="w-4 h-4" />}
						>
							Вывести из оборота
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="space-y-4">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<DenteSegmented<"warehouse_acceptance" | "care_dispense" | "spoilage_disposal">
						size="sm"
						ariaLabel="Операция с маркировкой"
						value={mode}
						onChange={(next) => {
							setMode(next);
							setGeneratedXml(null);
						}}
						options={[
							{
								value: "warehouse_acceptance",
								label: "Приёмка на склад",
								shortLabel: "Приёмка",
								icon: <PackageCheck className="w-3.5 h-3.5" />,
								testId: "mdlp-tab-acceptance",
							},
							{
								value: "care_dispense",
								label: "Списание в работу",
								shortLabel: "Лечение",
								icon: <ShieldCheck className="w-3.5 h-3.5" />,
								testId: "mdlp-tab-disposal",
							},
							{
								value: "spoilage_disposal",
								label: "Брак и срок годности",
								shortLabel: "Брак и срок",
								icon: <Syringe className="w-3.5 h-3.5" />,
								testId: "mdlp-tab-disposal-444",
							},
						]}
					/>

					<div
						className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)]"
						title={crptMessage}
						data-testid="mdlp-crpt-status-strip"
					>
						<span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
						<span>{statusLabel}</span>
					</div>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto] gap-2 items-end">
					<form onSubmit={handleScanSubmit} className="flex items-center gap-2 min-w-0">
						<label htmlFor={scannerInputId} className="sr-only">
							Код DataMatrix с упаковки
						</label>
						<DenteInput
							id={scannerInputId}
							ref={inputRef}
							type="text"
							value={barcodeInput}
							onChange={(e) => setBarcodeInput(e.target.value)}
							placeholder="Вставьте или отсканируйте код DataMatrix"
							containerClassName="flex-1 min-w-0"
							data-testid="mdlp-scanner-input"
							autoComplete="off"
							spellCheck={false}
						/>
						<DenteButton
							type="submit"
							variant="secondary"
							size="md"
							clinicalAutonomy
							data-testid="mdlp-scan-submit-btn"
							leftIcon={<Scan className="w-4 h-4" />}
						>
							Добавить
						</DenteButton>
					</form>

					<DenteButton
						variant="secondary"
						size="md"
						loading={isLoadingStock}
						onClick={() => {
							void handleLoadInStock();
						}}
						data-testid="mdlp-load-in-stock-btn"
						leftIcon={<RefreshCw className="w-4 h-4" />}
					>
						Загрузить со склада
					</DenteButton>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
					<DenteInput
						label="Номер документа"
						type="text"
						value={docNum}
						onChange={(e) => setDocNum(e.target.value)}
						placeholder="Например, АКТ-2026-01"
						data-testid="mdlp-doc-num-input"
					/>
					<DenteDateInput
						label="Дата документа"
						mode="date"
						value={docDate}
						onChange={setDocDate}
						data-testid="mdlp-doc-date-input"
					/>
					<div
						className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-muted)]"
						data-testid="mdlp-metrics-summary"
					>
						<span>
							Упаковок: <strong className="font-mono text-[var(--ink)]">{summary.totalCount}</strong>
						</span>
						<span>
							Проверено: <strong className="font-mono text-[var(--ink)]">{summary.verifiedCount}</strong>
						</span>
					</div>
				</div>

				<MdlpScannedItemsTable
					scannedItems={scannedItems}
					onRemoveItem={(id) => {
						setScannedItems((prev) => prev.filter((it) => it.id !== id));
						setGeneratedXml(null);
					}}
				/>

				{generatedXml && (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
						data-testid="mdlp-xml-preview-box"
					>
						<div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--paper-soft)]">
							<span className="text-xs font-semibold text-[var(--ink)]">
								XML-документ (схема {xmlDocType}) · {scannedItems.length} поз.
							</span>
							<div className="flex items-center gap-2">
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => {
										void handleCopyXml();
									}}
									data-testid="copy-mdlp-xml-btn"
									leftIcon={isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
								>
									{isCopied ? "Скопировано" : "Копировать"}
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={handleDownloadXml}
									data-testid="download-mdlp-xml-btn"
									leftIcon={<Download className="w-3.5 h-3.5" />}
								>
									Скачать XML
								</DenteButton>
							</div>
						</div>
						<pre className="mdlp-xml-code">{generatedXml}</pre>
					</div>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};
