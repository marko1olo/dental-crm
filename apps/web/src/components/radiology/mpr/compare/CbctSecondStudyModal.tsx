/**
 * CbctSecondStudyModal.tsx — Модалка выбора второй КТ для сравнения «До / После».
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 / 0.4.12 (`Вторая КТ для сравнения`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 *
 * Инварианты:
 * - `ResponsiveModalSurface` (`Depth=1`, `max-h-[88dvh]`, ровно 1 `[X]`, `resetDraft()` на любом закрытии).
 * - Реальная загрузка папки DICOM, ZIP-архива или 3D-файлов (.nii/.nrrd/.mhd/.mha) с `AbortController`.
 * - Честный список «Другие КТ этого пациента» с предупреждением «Эта же КТ» при дубликате серии.
 * - 0 тихих `catch`, 0 выдуманных заглушек, 0 многоточий и тех-жаргона.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, FolderOpen, RotateCcw, UploadCloud } from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	buildVolumeFromDicomFiles,
	buildVolumeFromDicomZip,
} from "../../dicomLoader/realDicomZipLoader";
import {
	hasAlternateCbctVolumeFile,
	loadAlternateCbctVolumeFromFiles,
} from "../cbctAltVolumeLoader";
import {
	describeImagingIoErrorRu,
	describeInsufficientSlicesRu,
} from "../cbctHumanErrorMessages";
import { Nifti1IoError } from "../cbctNiftiIo";
import { VolumeMetaNrrdError } from "../cbctMetaNrrdIo";
import {
	classifyPatientStudiesForCbct,
	formatStudyDateInClinicTz,
	isAbortLikeError,
} from "../links/cbctLinksHelpers";
import { fetchPatientImagingStudiesApi } from "../../../../services/patientsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteFileDropzone,
	DenteHiddenFileInput,
	DenteProgressBar,
	ResponsiveModalSurface,
} from "../../../ui";
import type { CompareStudyMetaOverride } from "./cbctCompareEngine";

export interface SelectedSecondStudyPayload {
	readonly volume: CbctVoxelVolume;
	readonly meta: CompareStudyMetaOverride;
	readonly labelRu: string;
}

export interface CbctSecondStudyModalProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly patientId?: string | null | undefined;
	readonly currentStudyId?: string | null | undefined;
	readonly currentSeriesUid?: string | null | undefined;
	readonly clinicTimezone?: string | undefined;
	/** Готовый список исследований пациента (отключает автозапрос при передаче). */
	readonly patientStudies?: readonly ImagingStudy[] | undefined;
	/** Вызывается при выборе существующей КТ из карты пациента (родитель загружает DICOMweb/файл). */
	readonly onSelectPatientStudy?: ((study: ImagingStudy) => Promise<void> | void) | undefined;
	/** Вызывается при успешном чтении второй КТ с диска, папки или архива. */
	readonly onVolumeLoaded: (payload: SelectedSecondStudyPayload) => void;
}

export function extractStudySeriesUid(study: ImagingStudy): string | null {
	const rec: object = study;
	for (const key of ["seriesInstanceUid", "seriesUid", "dicomSeriesUid"] as const) {
		if (key in rec) {
			const desc = Object.getOwnPropertyDescriptor(rec, key);
			if (desc && typeof desc.value === "string" && desc.value.trim().length > 0) {
				return desc.value.trim();
			}
		}
	}
	return null;
}

/**
 * Определяет, совпадает ли кандидат КТ с текущей открытой серией (по studyId или seriesUid).
 */
export function isDuplicateCbctStudy(params: {
	readonly currentStudyId?: string | null | undefined;
	readonly currentSeriesUid?: string | null | undefined;
	readonly candidateId?: string | null | undefined;
	readonly candidateSeriesUid?: string | null | undefined;
}): boolean {
	const curId = params.currentStudyId?.trim() ?? "";
	const candId = params.candidateId?.trim() ?? "";
	if (curId.length > 0 && candId.length > 0 && curId === candId) {
		return true;
	}
	const curUid = params.currentSeriesUid?.trim() ?? "";
	const candUid = params.candidateSeriesUid?.trim() ?? "";
	if (curUid.length > 0 && candUid.length > 0 && curUid === candUid) {
		return true;
	}
	return false;
}

function extractStudyTitle(study: ImagingStudy): string {
	const raw = typeof study.title === "string" ? study.title.trim() : "";
	if (raw.length > 0) return raw;
	return "Исследование КЛКТ";
}

function extractStudyDateRaw(study: ImagingStudy): string | null {
	const raw = study.studyDate || study.capturedAt || null;
	return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

function formatReadableLoadError(err: unknown): string {
	if (err instanceof Nifti1IoError || err instanceof VolumeMetaNrrdError) {
		return err.message;
	}
	const desc = describeImagingIoErrorRu(err);
	return `${desc.titleRu} ${desc.hintRu}`.trim();
}

export const CbctSecondStudyModal: React.FC<CbctSecondStudyModalProps> = ({
	open,
	onClose,
	patientId,
	currentStudyId,
	currentSeriesUid,
	clinicTimezone,
	patientStudies,
	onSelectPatientStudy,
	onVolumeLoaded,
}) => {
	const folderInputRef = useRef<HTMLInputElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const loadAbortRef = useRef<AbortController | null>(null);
	const studiesAbortRef = useRef<AbortController | null>(null);
	const isMountedRef = useRef(true);

	const [loadingStatus, setLoadingStatus] = useState<string | null>(null);
	const [loadingProgress, setLoadingProgress] = useState(0);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [lastFailedFiles, setLastFailedFiles] = useState<File[] | null>(null);
	const [pendingDuplicateStudy, setPendingDuplicateStudy] = useState<ImagingStudy | null>(null);
	const [pendingDuplicateVolume, setPendingDuplicateVolume] = useState<SelectedSecondStudyPayload | null>(null);

	const [fetchedStudies, setFetchedStudies] = useState<readonly ImagingStudy[] | null>(null);
	const [studiesLoading, setStudiesLoading] = useState(false);
	const [studiesError, setStudiesError] = useState<string | null>(null);

	const resetDraft = useCallback(() => {
		loadAbortRef.current?.abort("modal_closed");
		loadAbortRef.current = null;
		studiesAbortRef.current?.abort("modal_closed");
		studiesAbortRef.current = null;
		setLoadingStatus(null);
		setLoadingProgress(0);
		setLoadError(null);
		setLastFailedFiles(null);
		setPendingDuplicateStudy(null);
		setPendingDuplicateVolume(null);
		setStudiesError(null);
		if (folderInputRef.current) folderInputRef.current.value = "";
		if (fileInputRef.current) fileInputRef.current.value = "";
	}, []);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
			loadAbortRef.current?.abort("unmount");
			studiesAbortRef.current?.abort("unmount");
		};
	}, []);

	const loadPatientStudiesFromApi = useCallback(async () => {
		if (!patientId || patientStudies !== undefined) return;
		studiesAbortRef.current?.abort("reload");
		const ctrl = new AbortController();
		studiesAbortRef.current = ctrl;
		setStudiesLoading(true);
		setStudiesError(null);
		try {
			const list = await fetchPatientImagingStudiesApi(patientId, { signal: ctrl.signal });
			if (ctrl.signal.aborted || !isMountedRef.current) return;
			setFetchedStudies(list);
			setStudiesLoading(false);
		} catch (err: unknown) {
			if (ctrl.signal.aborted || isAbortLikeError(err) || !isMountedRef.current) return;
			clientLogger.warn("[CbctSecondStudyModal] Failed to load patient imaging studies", err, {
				module: "CbctSecondStudyModal",
			});
			setStudiesLoading(false);
			setStudiesError("Не удалось загрузить список КТ пациента из карты. Попробуйте снова или выберите файлы с диска.");
		}
	}, [patientId, patientStudies]);

	useEffect(() => {
		if (!open) {
			resetDraft();
			return;
		}
		if (patientStudies === undefined && patientId) {
			void loadPatientStudiesFromApi();
		}
	}, [open, patientId, patientStudies, loadPatientStudiesFromApi, resetDraft]);

	const cbctStudies = useMemo(() => {
		const source = patientStudies ?? fetchedStudies ?? [];
		// Pass undefined as currentStudyId so we keep the current study visible with an honest "Эта же КТ" badge.
		return classifyPatientStudiesForCbct(source, undefined).otherCbct;
	}, [patientStudies, fetchedStudies]);

	const finalizeVolume = useCallback(
		(payload: SelectedSecondStudyPayload) => {
			const isDup = isDuplicateCbctStudy({
				currentSeriesUid,
				candidateSeriesUid: payload.meta.seriesUid ?? payload.volume.id,
			});
			if (isDup) {
				setPendingDuplicateVolume(payload);
				setLoadingStatus(null);
				setLoadingProgress(0);
				return;
			}
			resetDraft();
			onVolumeLoaded(payload);
			onClose();
		},
		[currentSeriesUid, onClose, onVolumeLoaded, resetDraft],
	);

	const handleProcessFiles = useCallback(
		async (incoming: File[] | FileList | null | undefined) => {
			if (!incoming) return;
			const fileArray = Array.from(incoming);
			if (fileArray.length === 0) return;

			loadAbortRef.current?.abort("superseded");
			const ctrl = new AbortController();
			loadAbortRef.current = ctrl;
			setLoadError(null);
			setLastFailedFiles(fileArray);
			setPendingDuplicateStudy(null);
			setPendingDuplicateVolume(null);

			try {
				const zipFile = fileArray.find((f) => f.name.toLowerCase().endsWith(".zip"));
				if (zipFile) {
					setLoadingStatus("Читаем архив второй КТ");
					setLoadingProgress(10);
					const buf = await zipFile.arrayBuffer();
					if (ctrl.signal.aborted || !isMountedRef.current) return;
					const volume = await buildVolumeFromDicomZip(buf, {
						signal: ctrl.signal,
						onProgress: (pct, msg) => {
							if (ctrl.signal.aborted || !isMountedRef.current) return;
							setLoadingProgress(pct);
							setLoadingStatus(msg);
						},
					});
					if (ctrl.signal.aborted || !isMountedRef.current) return;
					finalizeVolume({
						volume,
						meta: {
							patientName: volume.patientName ?? null,
							seriesUid: volume.id,
						},
						labelRu: zipFile.name,
					});
					return;
				}

				if (hasAlternateCbctVolumeFile(fileArray)) {
					setLoadingStatus("Читаем 3D-файл второй КТ");
					setLoadingProgress(20);
					const alt = await loadAlternateCbctVolumeFromFiles(fileArray, {
						id: `cbct-compare-after-${Date.now()}`,
						signal: ctrl.signal,
					});
					if (!alt.handled) {
						const desc = describeInsufficientSlicesRu(0, 2);
						setLoadingStatus(null);
						setLoadingProgress(0);
						setLoadError(`${desc.titleRu} ${desc.hintRu}`.trim());
						return;
					}
					if (ctrl.signal.aborted || !isMountedRef.current) return;
					finalizeVolume({
						volume: alt.volume,
						meta: {
							patientName: alt.volume.patientName ?? null,
							seriesUid: alt.volume.id,
						},
						labelRu: fileArray[0]?.name ?? alt.formatLabel,
					});
					return;
				}

				const dcmFiles = fileArray.filter((f) => {
					const lower = f.name.toLowerCase();
					return lower.endsWith(".dcm") || lower.endsWith(".dicom") || !lower.includes(".");
				});
				if (dcmFiles.length === 0) {
					const desc = describeInsufficientSlicesRu(0, 2);
					setLoadingStatus(null);
					setLoadingProgress(0);
					setLoadError(`${desc.titleRu} ${desc.hintRu}`.trim());
					return;
				}

				setLoadingStatus(`Читаем срезы второй КТ: 0 из ${dcmFiles.length}`);
				setLoadingProgress(10);
				const volume = await buildVolumeFromDicomFiles(dcmFiles, {
					signal: ctrl.signal,
					onProgress: (pct, msg) => {
						if (ctrl.signal.aborted || !isMountedRef.current) return;
						setLoadingProgress(pct);
						setLoadingStatus(msg);
					},
				});
				if (ctrl.signal.aborted || !isMountedRef.current) return;
				finalizeVolume({
					volume,
					meta: {
						patientName: volume.patientName ?? null,
						seriesUid: volume.id,
					},
					labelRu: dcmFiles.length === 1 ? (dcmFiles[0]?.name ?? "КТ") : `Папка КТ (${dcmFiles.length} файлов)`,
				});
			} catch (err: unknown) {
				if (ctrl.signal.aborted || isAbortLikeError(err) || !isMountedRef.current) return;
				clientLogger.warn("[CbctSecondStudyModal] Second CBCT load failed", err, {
					module: "CbctSecondStudyModal",
				});
				setLoadingStatus(null);
				setLoadingProgress(0);
				setLoadError(formatReadableLoadError(err));
			}
		},
		[finalizeVolume],
	);

	const handleSelectPatientStudyClick = useCallback(
		async (study: ImagingStudy, forceDuplicate = false) => {
			const isDup = isDuplicateCbctStudy({
				currentStudyId,
				currentSeriesUid,
				candidateId: study.id,
				candidateSeriesUid: extractStudySeriesUid(study),
			});
			if (isDup && !forceDuplicate) {
				setPendingDuplicateStudy(study);
				return;
			}
			if (!onSelectPatientStudy) {
				setLoadError("Открытие сохранённой серии из карты здесь не подключено. Выберите папку или файл с диска.");
				return;
			}
			setLoadError(null);
			setPendingDuplicateStudy(null);
			setLoadingStatus("Открываем вторую КТ из карты");
			setLoadingProgress(30);
			try {
				await onSelectPatientStudy(study);
				if (!isMountedRef.current) return;
				resetDraft();
				onClose();
			} catch (err: unknown) {
				if (!isMountedRef.current) return;
				clientLogger.warn("[CbctSecondStudyModal] Failed to open patient CBCT study", err, {
					module: "CbctSecondStudyModal",
				});
				setLoadingStatus(null);
				setLoadingProgress(0);
				setLoadError(formatReadableLoadError(err));
			}
		},
		[currentSeriesUid, currentStudyId, onClose, onSelectPatientStudy, resetDraft],
	);

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={handleClose}
			title="Вторая КТ для сравнения"
			size="md"
			testId="cbct-second-study-modal"
			footer={
				<DenteButton
					type="button"
					variant="secondary"
					onClick={handleClose}
					data-testid="cbct-second-study-cancel-btn"
				>
					Отмена
				</DenteButton>
			}
		>
			<div className="space-y-4 min-w-0">
				<p className="m-0 text-sm leading-relaxed text-[var(--ink-2)]">
					Нужна вторая КТ этого же пациента. Открытая сейчас КТ первая, «до». Загруженная вторая, «после».
				</p>

				<DenteHiddenFileInput
					ref={folderInputRef}
					directory
					multiple
					testId="cbct-second-study-folder-input"
					onChange={(e) => {
						void handleProcessFiles(e.target.files);
					}}
				/>
				<DenteHiddenFileInput
					ref={fileInputRef}
					accept=".zip,.dcm,.dicom,.nii,.nii.gz,.nrrd,.mhd,.mha,.raw"
					multiple
					testId="cbct-second-study-file-input"
					onChange={(e) => {
						void handleProcessFiles(e.target.files);
					}}
				/>

				{loadingStatus ? (
					<div
						data-testid="cbct-second-study-loading"
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 space-y-3"
					>
						<DenteProgressBar
							valuePct={loadingProgress}
							label={loadingStatus}
							showValue
							testId="cbct-second-study-progress"
						/>
						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									loadAbortRef.current?.abort("user_cancelled");
									setLoadingStatus(null);
									setLoadingProgress(0);
								}}
								data-testid="cbct-second-study-abort-btn"
							>
								Остановить
							</DenteButton>
						</div>
					</div>
				) : (
					<div className="space-y-2.5">
						<DenteFileDropzone
							accept=".zip,.dcm,.dicom,.nii,.nii.gz,.nrrd,.mhd,.mha,.raw"
							multiple
							title="Перетащите вторую КТ сюда"
							description="Папку КТ, ZIP или файлы с диска или флешки."
							selectLabel="Файл"
							selectVariant="secondary"
							testId="cbct-second-study-dropzone"
							onFilesSelected={(files) => {
								void handleProcessFiles(files);
							}}
							onReject={(reason) => setLoadError(reason)}
						/>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								leftIcon={<FolderOpen />}
								onClick={() => folderInputRef.current?.click()}
								data-testid="cbct-second-study-pick-folder-btn"
							>
								Папка КТ
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								leftIcon={<UploadCloud />}
								onClick={() => fileInputRef.current?.click()}
								data-testid="cbct-second-study-pick-file-btn"
							>
								Файл
							</DenteButton>
						</div>
					</div>
				)}

				{loadError && (
					<div
						role="alert"
						data-testid="cbct-second-study-error"
						className="rounded-xl border border-[var(--bad-line,var(--bad-fg))]/40 bg-[var(--bad-bg)]/40 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[var(--ink)]"
					>
						<AlertCircle className="w-4 h-4 text-[var(--bad-fg)] shrink-0 mt-0.5" />
						<div className="min-w-0 flex-1 space-y-2">
							<p className="m-0 break-words">{loadError}</p>
							{lastFailedFiles && lastFailedFiles.length > 0 && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									leftIcon={<RotateCcw />}
									onClick={() => {
										void handleProcessFiles(lastFailedFiles);
									}}
									data-testid="cbct-second-study-retry-btn"
								>
									Повторить
								</DenteButton>
							)}
						</div>
					</div>
				)}

				{(pendingDuplicateStudy || pendingDuplicateVolume) && (
					<div
						role="alert"
						data-testid="cbct-second-study-duplicate-warning"
						className="rounded-xl border border-[var(--warn-fg)]/40 bg-[var(--warn-bg)]/50 px-3.5 py-3 space-y-2 text-xs text-[var(--ink)]"
					>
						<p className="m-0 font-medium">
							Эта же КТ уже открыта как первая («до»). Выберите другую дату съёмки или подтвердите сравнение с тем же файлом.
						</p>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									setPendingDuplicateStudy(null);
									setPendingDuplicateVolume(null);
								}}
								data-testid="cbct-second-study-dup-cancel-btn"
							>
								Выбрать другую
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								leftIcon={<Check />}
								onClick={() => {
									if (pendingDuplicateStudy) {
										void handleSelectPatientStudyClick(pendingDuplicateStudy, true);
									} else if (pendingDuplicateVolume) {
										const confirmed = pendingDuplicateVolume;
										resetDraft();
										onVolumeLoaded(confirmed);
										onClose();
									}
								}}
								data-testid="cbct-second-study-dup-confirm-btn"
							>
								Сравнить всё равно
							</DenteButton>
						</div>
					</div>
				)}

				<section className="space-y-2 pt-1 border-t border-[var(--line)]">
					<h3 className="m-0 text-xs font-semibold text-[var(--ink)]">
						Другие КТ этого пациента
					</h3>

					{studiesLoading ? (
						<p className="m-0 text-xs text-[var(--ink-muted)] py-2">
							Загружаем исследования пациента из карты
						</p>
					) : studiesError ? (
						<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2.5 flex items-center justify-between gap-2 text-xs text-[var(--ink-2)]">
							<span className="min-w-0 break-words">{studiesError}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									void loadPatientStudiesFromApi();
								}}
							>
								Повторить
							</DenteButton>
						</div>
					) : cbctStudies.length === 0 ? (
						<DenteEmptyState
							compact
							variant="plain"
							testId="cbct-second-study-patient-empty"
							title="Других КТ этого пациента в карте пока нет"
							description="Загрузите папку КТ, ZIP или файлы с диска или флешки выше."
						/>
					) : (
						<ul
							data-testid="cbct-second-study-patient-list"
							className="m-0 p-0 list-none divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden"
						>
							{cbctStudies.map((study) => {
								const dateLabel =
									formatStudyDateInClinicTz(study, clinicTimezone, "DD.MM.YYYY") ??
									extractStudyDateRaw(study) ??
									"Дата не указана";
								const title = extractStudyTitle(study);
								const isDup = isDuplicateCbctStudy({
									currentStudyId,
									currentSeriesUid,
									candidateId: study.id,
									candidateSeriesUid: extractStudySeriesUid(study),
								});
								return (
									<li
										key={study.id}
										data-testid={`cbct-second-study-row-${study.id}`}
										className="flex items-center justify-between gap-3 px-3 py-2.5 min-w-0"
									>
										<div className="min-w-0 flex-1 space-y-0.5">
											<div className="flex flex-wrap items-center gap-1.5">
												<span className="text-xs font-semibold text-[var(--ink)] font-sans tabular-nums">
													{dateLabel}
												</span>
												{isDup && (
													<DenteBadge tone="warning" data-testid={`cbct-second-study-dup-badge-${study.id}`}>
														Эта же КТ
													</DenteBadge>
												)}
											</div>
											<p className="m-0 text-xs text-[var(--ink-muted)] truncate">
												{title}
											</p>
										</div>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => {
												void handleSelectPatientStudyClick(study, false);
											}}
											data-testid={`cbct-second-study-open-btn-${study.id}`}
											className="shrink-0"
										>
											Открыть
										</DenteButton>
									</li>
								);
							})}
						</ul>
					)}
				</section>
			</div>
		</ResponsiveModalSurface>
	);
};
