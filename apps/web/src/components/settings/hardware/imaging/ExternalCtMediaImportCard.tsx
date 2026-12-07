import React, { useEffect, useState } from "react";
import {
	AlertTriangle,
	CheckCircle2,
	FolderSearch,
	HardDriveUpload,
	ShieldCheck,
} from "lucide-react";
import type {
	ExternalCtImportResult,
	ExternalCtScanResult,
} from "@dental/shared";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
} from "../../../ui/index.js";
import {
	fetchClinicPatientsForCtBind,
	importExternalCtSeries,
	scanExternalCtDirectory,
	type ExternalCtImportError,
	type PatientSelectOption,
} from "./dicomAndCtApi";

export const ExternalCtMediaImportCard: React.FC = () => {
	const [rootPath, setRootPath] = useState("E:\\");
	const [patients, setPatients] = useState<readonly PatientSelectOption[]>([]);
	const [selectedPatientId, setSelectedPatientId] = useState("");
	const [selectedSeriesUid, setSelectedSeriesUid] = useState("");
	const [confirmMismatch, setConfirmMismatch] = useState(false);

	const [isScanning, setIsScanning] = useState(false);
	const [isImporting, setIsImporting] = useState(false);
	const [scanResult, setScanResult] = useState<ExternalCtScanResult | null>(null);
	const [importResult, setImportResult] = useState<ExternalCtImportResult | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	useEffect(() => {
		let mounted = true;
		void fetchClinicPatientsForCtBind()
			.then((list) => {
				if (mounted) setPatients(list);
			})
			.catch((err: unknown) => {
				clientLogger.warn("[ExternalCtMediaImportCard] Patients preload failed", err, {
					module: "HardwareImaging",
				});
			});
		return () => {
			mounted = false;
		};
	}, []);

	const handleScanMedia = async () => {
		if (!rootPath.trim()) {
			showToast("Укажите букву диска или папку на носителе", "info");
			return;
		}
		setIsScanning(true);
		setErrorMessage(null);
		setImportResult(null);
		setConfirmMismatch(false);
		try {
			const res = await scanExternalCtDirectory({
				rootPath,
				...(selectedPatientId ? { patientId: selectedPatientId } : {}),
			});
			setScanResult(res);
			const firstSeries = res.detectedSeries[0];
			if (firstSeries) {
				setSelectedSeriesUid(firstSeries.seriesInstanceUid);
			} else {
				setSelectedSeriesUid("");
			}
			const firstCandidate = res.candidatePatients[0];
			if (!selectedPatientId && firstCandidate) {
				setSelectedPatientId(firstCandidate.patientId);
			}
			showToast(
				res.detectedSeries.length > 0
					? `Найдено серий томографии: ${res.detectedSeries.length}`
					: "Подходящие серии снимков на носителе не найдены",
				res.detectedSeries.length > 0 ? "success" : "info",
			);
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить внешний носитель КТ";
			clientLogger.warn("[ExternalCtMediaImportCard] Scan failed", err, {
				module: "HardwareImaging",
			});
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsScanning(false);
		}
	};

	const handleImportSeries = async (forceConfirm = confirmMismatch) => {
		if (!scanResult || scanResult.detectedSeries.length === 0) {
			showToast("Сначала выполните проверку носителя", "info");
			return;
		}
		setIsImporting(true);
		setErrorMessage(null);
		try {
			const result = await importExternalCtSeries({
				rootPath: scanResult.rootPath,
				...(selectedSeriesUid ? { seriesInstanceUid: selectedSeriesUid } : {}),
				...(selectedPatientId ? { patientId: selectedPatientId } : {}),
				...(forceConfirm ? { confirmMismatch: true } : {}),
			});
			setImportResult(result);
			showToast(
				`Исследование перенесено в карту: ${result.importedInstancesCount} срезов`,
				"success",
			);
		} catch (err: unknown) {
			const importErr = err as ExternalCtImportError;
			if (importErr.statusCode === 409) {
				setConfirmMismatch(true);
				if (importErr.candidates && importErr.candidates.length > 0 && scanResult) {
					setScanResult({
						...scanResult,
						patientMismatchWarning: importErr.message,
						candidatePatients: importErr.candidates,
					});
				}
			}
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось перенести исследование в карту пациента";
			clientLogger.warn("[ExternalCtMediaImportCard] Import failed", err, {
				module: "HardwareImaging",
			});
			setErrorMessage(msg);
			showToast(msg, importErr.statusCode === 409 ? "warning" : "error");
		} finally {
			setIsImporting(false);
		}
	};

	const patientOptions = [
		{ value: "", label: "Определить автоматически или во входящие" },
		...(scanResult?.candidatePatients ?? []).map((c) => ({
			value: c.patientId,
			label: `${c.fullName}${c.birthDate ? ` (${c.birthDate})` : ""} — ${c.matchReason}`,
		})),
		...patients
			.filter(
				(p) =>
					!(scanResult?.candidatePatients ?? []).some(
						(c) => c.patientId === p.id,
					),
			)
			.map((p) => ({
				value: p.id,
				label: `${p.fullName}${p.birthDate ? ` (${p.birthDate})` : ""}`,
			})),
	];

	return (
		<DenteCard
			title="Безопасный импорт КТ"
			data-testid="external-ct-media-import-card"
		>
			<div className="space-y-2">
				<div className="p-2 rounded-xl bg-[var(--paper-soft)] flex flex-col gap-1 text-xs text-[var(--ink-muted)]">
					<div>
						<DenteBadge tone="success" icon={<ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />}>
							Без запуска внешних программ с носителя
						</DenteBadge>
					</div>
					<div className="leading-snug">
						Читаем только файлы снимков — сторонние программы и скрипты пропускаются.
					</div>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 md:gap-3 items-end">
					<div className="md:col-span-2">
						<DenteInput
							label="Диск или папка с исследованием КТ"
							value={rootPath}
							onChange={(e) => setRootPath(e.target.value)}
							placeholder="E:\ или C:\Patients\CT"
							data-testid="external-ct-root-path-input"
						/>
					</div>
					<DenteButton
						type="button"
						variant={scanResult?.detectedSeries.length ? "secondary" : "primary"}
						size="md"
						loading={isScanning}
						onClick={() => void handleScanMedia()}
						leftIcon={<FolderSearch className="w-4 h-4 shrink-0" aria-hidden="true" />}
						className="w-full max-md:min-h-[44px]"
						data-testid="btn-scan-external-ct"
					>
						<span>{isScanning ? "Поиск снимков..." : "Проверить носитель"}</span>
					</DenteButton>
				</div>

				{errorMessage ? (
					<DenteStatusBanner
						tone="warning"
						message="Требуется внимание при переносе КТ"
						detail={errorMessage}
					/>
				) : null}

				{scanResult ? (
					<div
						className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-3"
						data-testid="external-ct-scan-result"
					>
						<div className="flex items-center justify-between flex-wrap gap-2 text-xs">
							<div className="flex items-center gap-2 flex-wrap">
								<DenteBadge tone={scanResult.hasDicomDir ? "success" : "neutral"}>
									{scanResult.hasDicomDir
										? "Найден индекс исследований (DICOMDIR)"
										: "Сканирование каталогов"}
								</DenteBadge>
								<DenteBadge tone="neutral">
									Найдено серий: {scanResult.detectedSeries.length}
								</DenteBadge>
								{scanResult.skippedExecutableFilesCount > 0 ? (
									<DenteBadge tone="warning">
										Пропущено внешних программ: {scanResult.skippedExecutableFilesCount}
									</DenteBadge>
								) : null}
							</div>
						</div>

						{scanResult.patientMismatchWarning ? (
							<div className="p-2.5 rounded-lg bg-[var(--warn-bg)] border border-[var(--warn-fg)]/30 text-xs text-[var(--warn-fg)] flex items-start gap-2">
								<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
								<span>{scanResult.patientMismatchWarning}</span>
							</div>
						) : null}

						{scanResult.detectedSeries.length > 0 ? (
							<>
								<div className="space-y-2">
									{scanResult.detectedSeries.map((series) => {
										const isSelected =
											selectedSeriesUid === series.seriesInstanceUid;
										return (
											<DenteCard
												key={series.seriesInstanceUid}
												as="div"
												interactive
												padding="sm"
												role="button"
												tabIndex={0}
												aria-pressed={isSelected}
												onClick={() =>
													setSelectedSeriesUid(series.seriesInstanceUid)
												}
												onKeyDown={(e) => {
													if (e.key === "Enter" || e.key === " ") {
														e.preventDefault();
														setSelectedSeriesUid(series.seriesInstanceUid);
													}
												}}
												className={`w-full cursor-pointer min-h-[44px] ${
													isSelected
														? "border-[var(--primary)] bg-[var(--primary-soft)]"
														: ""
												}`}
											>
												<div className="flex items-center justify-between gap-2 flex-wrap">
													<span className="text-xs font-semibold text-[var(--ink)]">
														{series.seriesDescription || `Серия ${series.modality}`}
													</span>
													<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
														{series.modality} · {series.fileCount} срезов
														{series.voxelSpacing ? ` · ${series.voxelSpacing} мм` : ""}
													</span>
												</div>
												<div className="text-xs text-[var(--ink-muted)] mt-1">
													Пациент в снимке: {series.dicomPatientName || "Не указан"}
													{series.dicomBirthDate ? ` (${series.dicomBirthDate})` : ""}
													{series.studyDate ? ` · Дата съёмки: ${series.studyDate}` : ""}
												</div>
											</DenteCard>
										);
									})}
								</div>

								<div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
									<DenteSelect
										label="Карта пациента для переноса"
										value={selectedPatientId}
										onChange={(val) => {
											setSelectedPatientId(val);
											setConfirmMismatch(false);
										}}
										options={patientOptions}
										testId="external-ct-patient-select"
									/>

									<DenteButton
										type="button"
										variant="primary"
										size="md"
										loading={isImporting}
										onClick={() => void handleImportSeries(confirmMismatch)}
										leftIcon={
											<HardDriveUpload className="w-4 h-4 shrink-0" aria-hidden="true" />
										}
										className="w-full max-md:min-h-[44px]"
										data-testid="btn-import-external-ct"
									>
										<span>
											{isImporting
												? "Перенос исследования..."
												: "Перенести исследование пациенту"}
										</span>
									</DenteButton>
								</div>

								{scanResult.patientMismatchWarning ? (
									<label className="inline-flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer min-h-[36px] max-md:min-h-[44px]">
										<input
											type="checkbox"
											checked={confirmMismatch}
											onChange={(e) => setConfirmMismatch(e.target.checked)}
											className="w-4 h-4 accent-[var(--primary)] rounded"
										/>
										<span>
											Подтверждаю перенос исследования в выбранную карту пациента
										</span>
									</label>
								) : null}
							</>
						) : null}
					</div>
				) : null}

				{importResult ? (
					<div
						className="p-3 rounded-xl bg-[var(--success-soft)] border border-[var(--success-line)] text-xs text-[var(--success-ink)] flex items-center gap-2"
						data-testid="external-ct-import-success"
					>
						<CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span>
							Исследование успешно перенесено ({importResult.importedInstancesCount} срезов, превью подготовлено). Внешние программы с носителя не запускались.
						</span>
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
