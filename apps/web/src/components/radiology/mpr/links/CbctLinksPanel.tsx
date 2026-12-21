/**
 * CbctLinksPanel.tsx — Спокойная панель-вкладка «Связи» внутри КЛКТ-студии.
 *
 * 4 понятные зоны без дев-жаргона:
 * 1) Рентгены пациента (2D: RVG / ОПТГ / ТРГ) — открыта по умолчанию
 * 2) 3D-сканы челюстей (STL / PLY / OBJ) — переиспользует CbctV33dStlSubpanel напрямую
 * 3) Сравнение КЛКТ «До / После»
 * 4) Связь с картой и планом лечения
 */

import React, { useEffect, useMemo, useState } from "react";
import {
	Box,
	ChevronDown,
	Columns2,
	FileText,
	GitCompareArrows,
	Image as ImageIcon,
	Loader2,
	RefreshCw,
	Stethoscope,
	Upload,
} from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import { fetchPatientImagingStudiesApi } from "../../../../services/patientsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { useImagingPreviewBlob } from "../../../imaging/useImagingPreviewBlob";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteSegmented,
	DenteSelect,
	DenteSwitch,
} from "../../../ui";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { RegisteredStlMeshOverlay } from "../../stlRegistrationWorkerBridge";
import {
	CbctV33dStlSubpanel,
	type StlRegistrationSummary,
} from "../modules/v33d/CbctV33dStlSubpanel";
import {
	CBCT_LINKS_FDI_OPTIONS,
	CBCT_LINKS_FILTER_OPTIONS,
	classifyPatientStudiesForCbct,
	filterXray2DStudies,
	formatDoseMicroSv,
	formatStudyDateInClinicTz,
	getStudyDoseMicroSv,
	getStudyShortTypeLabel,
	isAbortLikeError,
	normalizeToothFdiToken,
	resolveSyncStaticPreviewUrl,
	type CbctLinksSectionKey,
	type CbctLinksXrayFilter,
} from "./cbctLinksHelpers";

const DEFAULT_OPEN_SECTIONS: readonly CbctLinksSectionKey[] = ["xray2d"];

export interface CbctLinksPanelProps {
	readonly patientId?: string | null | undefined;
	readonly currentStudyId?: string | null | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly activeToothFdi?: string | number | null | undefined;
	/** Если передан массив, автоматический fetch не запускается (удобно при общем сторе/тестах). */
	readonly studies?: readonly ImagingStudy[] | undefined;
	readonly isLoadingOverride?: boolean | undefined;
	readonly errorOverride?: string | null | undefined;
	readonly onOpen2DSideBySide: (study: ImagingStudy) => void;
	readonly onUpload2DStudy?: (() => void) | undefined;
	readonly onLinkStudyTooth?: ((studyId: string, toothFdi: string | null) => void) | undefined;
	readonly resolveThumbnailUrl?: ((study: ImagingStudy) => string | null | undefined) | undefined;
	readonly disableAutoThumbFetch?: boolean | undefined;
	// 3D STL subpanel pass-through (без клонирования логики)
	readonly volume?: CbctVoxelVolume | null | undefined;
	readonly defaultJaw?: "maxilla" | "mandible" | undefined;
	readonly showContoursOnMpr?: boolean | undefined;
	readonly onToggleContoursOnMpr?: (() => void) | undefined;
	readonly onStlRegistered?:
		| ((summary: StlRegistrationSummary, overlay: RegisteredStlMeshOverlay) => void)
		| undefined;
	readonly onSelectStlStudy?: ((study: ImagingStudy) => void) | undefined;
	// Сравнение КЛКТ До / После
	readonly onOpenCompareStudy?: ((otherStudy: ImagingStudy) => void) | undefined;
	readonly onOpenComparisonSplit?: (() => void) | undefined;
	// Сводка карты и плана лечения
	readonly virtualImplantCount?: number | undefined;
	readonly hasNerveTrace?: boolean | undefined;
	readonly measurementsCount?: number | undefined;
	readonly onOpenTreatmentPlan?: (() => void) | undefined;
	readonly onOpenEmrDiary?: (() => void) | undefined;
	// Начальные настройки UI
	readonly initialFilter?: CbctLinksXrayFilter | undefined;
	readonly initialOnlyActiveTooth?: boolean | undefined;
	readonly defaultOpenSections?: readonly CbctLinksSectionKey[] | undefined;
	readonly className?: string | undefined;
}

interface StudyThumbnailProps {
	readonly study: ImagingStudy;
	readonly resolveThumbnailUrl?: ((study: ImagingStudy) => string | null | undefined) | undefined;
	readonly disableAutoFetch: boolean;
}

const StudyThumbnail: React.FC<StudyThumbnailProps> = ({
	study,
	resolveThumbnailUrl,
	disableAutoFetch,
}) => {
	const [imgError, setImgError] = useState(false);

	const customUrl = resolveThumbnailUrl ? resolveThumbnailUrl(study) : undefined;
	const syncUrl =
		typeof customUrl === "string" && customUrl.trim().length > 0
			? customUrl.trim()
			: resolveSyncStaticPreviewUrl(study);

	const shouldFetch = !syncUrl && !disableAutoFetch && !imgError;

	const { effectivePreviewUrl, previewLoadError } = useImagingPreviewBlob({
		selectedImagingStudy: shouldFetch ? study : null,
	});

	const src = syncUrl ?? effectivePreviewUrl;

	useEffect(() => {
		setImgError(false);
	}, [study.id, customUrl]);

	if (!src || imgError || previewLoadError) {
		return (
			<div
				className="w-12 h-12 rounded-lg border border-[var(--line)] bg-[var(--paper)] flex items-center justify-center text-[var(--ink-muted)] shrink-0"
				aria-hidden="true"
				data-testid={`cbct-links-thumb-fallback-${study.id}`}
			>
				<ImageIcon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
			</div>
		);
	}

	return (
		<img
			src={src}
			alt={study.title || "Миниатюра снимка"}
			loading="lazy"
			decoding="async"
			onError={() => setImgError(true)}
			data-testid={`cbct-links-thumb-${study.id}`}
			className="w-12 h-12 rounded-lg border border-[var(--line)] bg-black object-cover shrink-0"
		/>
	);
};

export const CbctLinksPanel: React.FC<CbctLinksPanelProps> = ({
	patientId,
	currentStudyId,
	clinicTimezone,
	activeToothFdi,
	studies: studiesProp,
	isLoadingOverride,
	errorOverride,
	onOpen2DSideBySide,
	onUpload2DStudy,
	onLinkStudyTooth,
	resolveThumbnailUrl,
	disableAutoThumbFetch = false,
	volume = null,
	defaultJaw = "mandible",
	showContoursOnMpr = false,
	onToggleContoursOnMpr,
	onStlRegistered,
	onSelectStlStudy,
	onOpenCompareStudy,
	onOpenComparisonSplit,
	virtualImplantCount = 0,
	hasNerveTrace = false,
	measurementsCount = 0,
	onOpenTreatmentPlan,
	onOpenEmrDiary,
	initialFilter = "all",
	initialOnlyActiveTooth = false,
	defaultOpenSections = DEFAULT_OPEN_SECTIONS,
	className = "",
}) => {
	const [fetchedStudies, setFetchedStudies] = useState<ImagingStudy[]>([]);
	const [isFetching, setIsFetching] = useState(false);
	const [fetchError, setFetchError] = useState<string | null>(null);
	const [retryNonce, setRetryNonce] = useState(0);

	const [xrayFilter, setXrayFilter] = useState<CbctLinksXrayFilter>(initialFilter);
	const [onlyActiveTooth, setOnlyActiveTooth] = useState(initialOnlyActiveTooth);

	const normalizedActiveTooth = normalizeToothFdiToken(activeToothFdi);
	const trimmedPatientId = typeof patientId === "string" ? patientId.trim() : "";
	const hasProvidedStudies = studiesProp !== undefined;

	useEffect(() => {
		if (hasProvidedStudies) {
			setIsFetching(false);
			setFetchError(null);
			return;
		}
		if (!trimmedPatientId) {
			setFetchedStudies([]);
			setIsFetching(false);
			setFetchError(null);
			return;
		}

		const controller = new AbortController();
		let didTimeout = false;
		const timeoutId = setTimeout(() => {
			didTimeout = true;
			controller.abort();
		}, 8000);
		setIsFetching(true);
		setFetchError(null);

		fetchPatientImagingStudiesApi(trimmedPatientId, { signal: controller.signal })
			.then((items) => {
				if (controller.signal.aborted) return;
				setFetchedStudies(items);
				setIsFetching(false);
			})
			.catch((err: unknown) => {
				if (didTimeout) {
					clientLogger.warn("Превышено время ожидания загрузки снимков для панели связей КЛКТ", err, {
						module: "CbctLinksPanel",
					});
					setFetchError(
						"Архив снимков не ответил вовремя. Текущее исследование КЛКТ открыто без изменений. Нажмите «Повторить».",
					);
					setIsFetching(false);
					return;
				}
				if (controller.signal.aborted || isAbortLikeError(err)) return;
				clientLogger.warn("Не удалось загрузить снимки пациента для панели связей КЛКТ", err, {
					module: "CbctLinksPanel",
				});
				setFetchError(
					"Не удалось загрузить снимки пациента — нет связи с архивом. Текущее исследование КЛКТ открыто без изменений.",
				);
				setIsFetching(false);
			})
			.finally(() => {
				clearTimeout(timeoutId);
			});

		return () => {
			clearTimeout(timeoutId);
			controller.abort();
		};
	}, [trimmedPatientId, hasProvidedStudies, retryNonce]);

	const sourceStudies = studiesProp ?? fetchedStudies;
	const isLoading = isLoadingOverride ?? isFetching;
	const effectiveError = errorOverride ?? fetchError;

	const classified = useMemo(
		() => classifyPatientStudiesForCbct(sourceStudies, currentStudyId),
		[sourceStudies, currentStudyId],
	);

	const filteredXray2d = useMemo(
		() => filterXray2DStudies(classified.xray2d, xrayFilter, onlyActiveTooth, normalizedActiveTooth),
		[classified.xray2d, xrayFilter, onlyActiveTooth, normalizedActiveTooth],
	);

	const openSet = useMemo(() => new Set<CbctLinksSectionKey>(defaultOpenSections), [defaultOpenSections]);

	const filterOptions = useMemo(
		() =>
			CBCT_LINKS_FILTER_OPTIONS.map((opt) => ({
				value: opt.value,
				label: opt.label,
				testId: opt.testId,
			})),
		[],
	);

	const isUnbound = !trimmedPatientId && !hasProvidedStudies;

	return (
		<div
			className={`flex flex-col gap-3 text-xs text-[var(--ink)] ${className}`}
			data-testid="cbct-links-panel"
		>
			{/* 1. Рентгены пациента (2D: RVG / ОПТГ / ТРГ) — открыта по умолчанию */}
			<details
				open={openSet.has("xray2d")}
				className="group rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden"
				data-testid="cbct-links-section-xray2d"
			>
				<summary className="list-none cursor-pointer flex items-center justify-between gap-2 px-3 py-2.5 max-md:min-h-[44px] select-none hover:bg-[var(--paper)]/60 transition-colors">
					<span className="flex items-center gap-2 min-w-0">
						<ImageIcon className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" strokeWidth={1.75} aria-hidden="true" />
						<span className="text-xs font-semibold text-[var(--ink)] truncate">
							Рентгены пациента
						</span>
					</span>
					<span className="flex items-center gap-1.5 shrink-0">
						<DenteBadge tone="neutral">
							<span className="font-mono tabular-nums">{classified.xray2d.length}</span>
						</DenteBadge>
						<ChevronDown
							className="w-4 h-4 text-[var(--ink-muted)] transition-transform duration-150 group-open:rotate-180"
							strokeWidth={1.75}
							aria-hidden="true"
						/>
					</span>
				</summary>

				<div className="px-3 pb-3 pt-1 flex flex-col gap-2.5 border-t border-[var(--line)]/70">
					<DenteSegmented<CbctLinksXrayFilter>
						size="sm"
						fullWidth
						ariaLabel="Фильтр типа 2D-снимков"
						value={xrayFilter}
						onChange={setXrayFilter}
						options={filterOptions}
					/>

					{normalizedActiveTooth ? (
						<DenteSwitch
							size="sm"
							checked={onlyActiveTooth}
							onCheckedChange={setOnlyActiveTooth}
							label={`Только зуб #${normalizedActiveTooth}`}
							testId="cbct-links-only-tooth-switch"
						/>
					) : null}

					{isUnbound ? (
						<DenteEmptyState
							compact
							variant="plain"
							illustration="imaging"
							title="Пациент не привязан"
							description="Исследование не привязано к карте пациента. Привяжите пациента в разделе «Данные», чтобы увидеть его 2D-снимки и сравнения."
							testId="cbct-links-no-patient"
						/>
					) : isLoading ? (
						<div
							className="flex items-center justify-center gap-2 py-5 text-xs text-[var(--ink-muted)]"
							data-testid="cbct-links-loading"
						>
							<Loader2 className="w-4 h-4 animate-spin shrink-0" strokeWidth={1.75} aria-hidden="true" />
							<span>Загружаем снимки пациента</span>
						</div>
					) : effectiveError ? (
						<div
							className="flex flex-col gap-2 rounded-lg border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad-fg)]"
							data-testid="cbct-links-error"
						>
							<p className="m-0 leading-relaxed">{effectiveError}</p>
							<div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setRetryNonce((n) => n + 1)}
									data-testid="cbct-links-retry-btn"
									leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									Повторить
								</DenteButton>
							</div>
						</div>
					) : classified.xray2d.length === 0 ? (
						<DenteEmptyState
							compact
							variant="plain"
							illustration="imaging"
							title="У пациента пока нет прикреплённых 2D-снимков"
							description="Прикрепите прицельный RVG, ОПТГ или ТРГ, чтобы открывать их сбоку от срезов КЛКТ."
							actionLabel={onUpload2DStudy ? "Загрузить снимок" : undefined}
							onAction={onUpload2DStudy}
							actionIcon={onUpload2DStudy ? <Upload className="w-4 h-4 shrink-0" aria-hidden="true" /> : undefined}
							testId="cbct-links-empty-2d"
						/>
					) : filteredXray2d.length === 0 ? (
						<DenteEmptyState
							compact
							variant="plain"
							illustration="imaging"
							title="По фильтру снимков нет"
							description="Переключите фильтр на «Все» или отключите отбор по зубу."
							actionLabel="Сбросить фильтры"
							onAction={() => {
								setXrayFilter("all");
								setOnlyActiveTooth(false);
							}}
							testId="cbct-links-empty-filtered"
						/>
					) : (
						<ul className="m-0 p-0 list-none flex flex-col gap-2" data-testid="cbct-links-xray-list">
							{filteredXray2d.map((study) => {
								const typeLabel = getStudyShortTypeLabel(study);
								const dateLabel = formatStudyDateInClinicTz(study, clinicTimezone, "DD.MM.YYYY");
								const doseMicroSv = getStudyDoseMicroSv(study);
								const toothToken = normalizeToothFdiToken(study.toothCode);

								return (
									<li
										key={study.id}
										className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2 flex flex-col gap-2"
										data-testid={`cbct-links-study-card-${study.id}`}
									>
										<div className="flex items-start gap-2.5 min-w-0">
											<StudyThumbnail
												study={study}
												resolveThumbnailUrl={resolveThumbnailUrl}
												disableAutoFetch={disableAutoThumbFetch}
											/>
											<div className="min-w-0 flex-1 flex flex-col gap-1">
												<div className="flex items-center gap-1.5 flex-wrap">
													<DenteBadge tone="info">{typeLabel}</DenteBadge>
													{toothToken ? (
														<DenteBadge tone="accent">{`#${toothToken}`}</DenteBadge>
													) : null}
												</div>
												<div
													className="text-xs font-medium text-[var(--ink)] truncate"
													title={study.title}
												>
													{study.title || "Рентгенограмма"}
												</div>
												<div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-[var(--ink-muted)] flex-wrap">
													<span>{dateLabel ?? "Без даты"}</span>
													{doseMicroSv !== null ? (
														<span>{formatDoseMicroSv(doseMicroSv)}</span>
													) : null}
												</div>
											</div>
										</div>

										<div className="flex items-center justify-between gap-2 flex-wrap">
											{onLinkStudyTooth ? (
												<div className="min-w-[112px] flex-1 max-w-[140px]">
													<DenteSelect
														options={CBCT_LINKS_FDI_OPTIONS}
														value={toothToken ?? ""}
														onChange={(nextVal) =>
															onLinkStudyTooth(study.id, nextVal ? nextVal : null)
														}
														ariaLabel={`Привязать зуб для снимка ${study.title}`}
														placeholder="Зуб"
														testId={`cbct-links-tooth-select-${study.id}`}
													/>
												</div>
											) : (
												<span />
											)}
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => onOpen2DSideBySide(study)}
												data-testid={`cbct-links-open-2d-btn-${study.id}`}
												leftIcon={<Columns2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
											>
												Открыть сбоку
											</DenteButton>
										</div>
									</li>
								);
							})}
						</ul>
					)}

					{onUpload2DStudy && classified.xray2d.length > 0 ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							fullWidth
							onClick={onUpload2DStudy}
							data-testid="cbct-links-upload-2d-btn"
							leftIcon={<Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							Загрузить снимок
						</DenteButton>
					) : null}
				</div>
			</details>

			{/* 2. 3D-сканы челюстей (STL / PLY / OBJ) — переиспользование CbctV33dStlSubpanel */}
			<details
				open={openSet.has("stl")}
				className="group rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden"
				data-testid="cbct-links-section-stl"
			>
				<summary className="list-none cursor-pointer flex items-center justify-between gap-2 px-3 py-2.5 max-md:min-h-[44px] select-none hover:bg-[var(--paper)]/60 transition-colors">
					<span className="flex items-center gap-2 min-w-0">
						<Box className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" strokeWidth={1.75} aria-hidden="true" />
						<span className="text-xs font-semibold text-[var(--ink)] truncate">
							3D-сканы челюстей
						</span>
					</span>
					<span className="flex items-center gap-1.5 shrink-0">
						<DenteBadge tone="neutral">
							<span className="font-mono tabular-nums">{classified.stl3d.length}</span>
						</DenteBadge>
						<ChevronDown
							className="w-4 h-4 text-[var(--ink-muted)] transition-transform duration-150 group-open:rotate-180"
							strokeWidth={1.75}
							aria-hidden="true"
						/>
					</span>
				</summary>

				<div className="px-3 pb-3 pt-2.5 flex flex-col gap-2.5 border-t border-[var(--line)]/70">
					{classified.stl3d.length > 0 ? (
						<ul className="m-0 p-0 list-none flex flex-col gap-1.5" data-testid="cbct-links-stl-list">
							{classified.stl3d.map((scan) => {
								const dateLabel = formatStudyDateInClinicTz(scan, clinicTimezone, "DD.MM.YYYY");
								return (
									<li
										key={scan.id}
										className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2 flex items-center justify-between gap-2"
									>
										<div className="min-w-0">
											<div className="flex items-center gap-1.5">
												<DenteBadge tone="neutral">{getStudyShortTypeLabel(scan)}</DenteBadge>
												<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)]">
													{dateLabel ?? "Без даты"}
												</span>
											</div>
											<div className="text-xs text-[var(--ink)] truncate mt-0.5" title={scan.title}>
												{scan.title || "3D-скан челюсти"}
											</div>
										</div>
										{onSelectStlStudy ? (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => onSelectStlStudy(scan)}
												data-testid={`cbct-links-select-stl-btn-${scan.id}`}
											>
												Выбрать
											</DenteButton>
										) : null}
									</li>
								);
							})}
						</ul>
					) : null}

					<CbctV33dStlSubpanel
						volume={volume}
						studyId={currentStudyId ?? undefined}
						patientId={patientId ?? undefined}
						defaultJaw={defaultJaw}
						showContoursOnMpr={showContoursOnMpr}
						onToggleContoursOnMpr={onToggleContoursOnMpr ?? (() => {})}
						onRegistered={onStlRegistered ?? (() => {})}
					/>
				</div>
			</details>

			{/* 3. Сравнение КЛКТ «До / После» */}
			<details
				open={openSet.has("compare")}
				className="group rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden"
				data-testid="cbct-links-section-compare"
			>
				<summary className="list-none cursor-pointer flex items-center justify-between gap-2 px-3 py-2.5 max-md:min-h-[44px] select-none hover:bg-[var(--paper)]/60 transition-colors">
					<span className="flex items-center gap-2 min-w-0">
						<GitCompareArrows
							className="w-4 h-4 shrink-0 text-[var(--ink-muted)]"
							strokeWidth={1.75}
							aria-hidden="true"
						/>
						<span className="text-xs font-semibold text-[var(--ink)] truncate">
							Сравнение КЛКТ «До / После»
						</span>
					</span>
					<span className="flex items-center gap-1.5 shrink-0">
						<DenteBadge tone="neutral">
							<span className="font-mono tabular-nums">{classified.otherCbct.length}</span>
						</DenteBadge>
						<ChevronDown
							className="w-4 h-4 text-[var(--ink-muted)] transition-transform duration-150 group-open:rotate-180"
							strokeWidth={1.75}
							aria-hidden="true"
						/>
					</span>
				</summary>

				<div className="px-3 pb-3 pt-2.5 flex flex-col gap-2 border-t border-[var(--line)]/70">
					{classified.otherCbct.length === 0 ? (
						<p
							className="m-0 text-xs leading-relaxed text-[var(--ink-muted)]"
							data-testid="cbct-links-compare-empty"
						>
							Других КЛКТ этого пациента пока нет. Когда появится повторное исследование, его можно будет сравнить здесь.
						</p>
					) : (
						<ul className="m-0 p-0 list-none flex flex-col gap-1.5" data-testid="cbct-links-compare-list">
							{classified.otherCbct.map((other) => {
								const dateLabel = formatStudyDateInClinicTz(other, clinicTimezone, "DD.MM.YYYY");
								return (
									<li
										key={other.id}
										className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2 flex items-center justify-between gap-2"
										data-testid={`cbct-links-compare-card-${other.id}`}
									>
										<div className="min-w-0">
											<div className="text-xs font-medium text-[var(--ink)] truncate" title={other.title}>
												{other.title || "Исследование КЛКТ"}
											</div>
											<div className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)]">
												{dateLabel ?? "Без даты"}
												{typeof other.sliceCount === "number" && other.sliceCount > 0
													? ` · ${other.sliceCount} ср.`
													: ""}
											</div>
										</div>
										{onOpenCompareStudy ? (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => onOpenCompareStudy(other)}
												data-testid={`cbct-links-compare-btn-${other.id}`}
											>
												Сравнить
											</DenteButton>
										) : null}
									</li>
								);
							})}
						</ul>
					)}

					{onOpenComparisonSplit ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							fullWidth
							onClick={onOpenComparisonSplit}
							data-testid="cbct-links-open-split-btn"
							leftIcon={<GitCompareArrows className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							Открыть сравнение
						</DenteButton>
					) : null}
				</div>
			</details>

			{/* 4. Связь с картой и планом лечения */}
			<details
				open={openSet.has("card")}
				className="group rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden"
				data-testid="cbct-links-section-card"
			>
				<summary className="list-none cursor-pointer flex items-center justify-between gap-2 px-3 py-2.5 max-md:min-h-[44px] select-none hover:bg-[var(--paper)]/60 transition-colors">
					<span className="flex items-center gap-2 min-w-0">
						<Stethoscope
							className="w-4 h-4 shrink-0 text-[var(--ink-muted)]"
							strokeWidth={1.75}
							aria-hidden="true"
						/>
						<span className="text-xs font-semibold text-[var(--ink)] truncate">
							Карта и план лечения
						</span>
					</span>
					<ChevronDown
						className="w-4 h-4 text-[var(--ink-muted)] transition-transform duration-150 group-open:rotate-180 shrink-0"
						strokeWidth={1.75}
						aria-hidden="true"
					/>
				</summary>

				<div className="px-3 pb-3 pt-2.5 flex flex-col gap-2.5 border-t border-[var(--line)]/70">
					<dl className="m-0 grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px]">
						<dt className="text-[var(--ink-muted)]">Виртуальные импланты</dt>
						<dd
							className="m-0 text-right font-mono tabular-nums text-[var(--ink)]"
							data-testid="cbct-links-summary-implants"
						>
							{String(Math.max(0, Math.round(virtualImplantCount)))}
						</dd>

						<dt className="text-[var(--ink-muted)]">Трассировка нерва</dt>
						<dd
							className="m-0 text-right text-[var(--ink)]"
							data-testid="cbct-links-summary-nerve"
						>
							<DenteBadge tone={hasNerveTrace ? "success" : "neutral"}>
								{hasNerveTrace ? "Выполнена" : "Нет"}
							</DenteBadge>
						</dd>

						<dt className="text-[var(--ink-muted)]">Замеры</dt>
						<dd
							className="m-0 text-right font-mono tabular-nums text-[var(--ink)]"
							data-testid="cbct-links-summary-measurements"
						>
							{String(Math.max(0, Math.round(measurementsCount)))}
						</dd>
					</dl>

					{onOpenTreatmentPlan || onOpenEmrDiary ? (
						<div className="grid grid-cols-1 gap-1.5">
							{onOpenTreatmentPlan ? (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									fullWidth
									onClick={onOpenTreatmentPlan}
									data-testid="cbct-links-open-plan-btn"
									leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									В план лечения
								</DenteButton>
							) : null}
							{onOpenEmrDiary ? (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									fullWidth
									onClick={onOpenEmrDiary}
									data-testid="cbct-links-open-emr-btn"
									leftIcon={<Stethoscope className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									В дневник приёма
								</DenteButton>
							) : null}
						</div>
					) : null}
				</div>
			</details>
		</div>
	);
};

export default CbctLinksPanel;
