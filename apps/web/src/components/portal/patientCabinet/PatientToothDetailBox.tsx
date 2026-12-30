/**
 * PatientToothDetailBox.tsx — 152-ФЗ безопасная карточка деталей зуба в ЛК пациента.
 * Показывает понятный статус, поверхности, историю выполненных работ,
 * запланированные этапы, снимки и гарантийные сертификаты (исключая внешние работы).
 */

import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import { isValidFdiToothNumber } from "@dental/shared";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import {
	Calendar,
	Camera,
	CheckCircle2,
	ExternalLink,
	Heart,
	RefreshCw,
	ShieldAlert,
	ShieldCheck,
	X,
	Zap,
} from "lucide-react";
import { isDemoShowcaseMode } from "../../../lib/demoMode.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	fetchPortalOdontogramToothApi,
	fetchPortalScanPreviewBlobApi,
	resolvePortalToken,
	type PortalOdontogramToothDetailResponse,
	type PortalOdontogramToothSummaryDto,
} from "../../../services/portalApi.js";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import type { PatientDiagnosticScan } from "./engine/patientCabinetConsentAndDocTypes.js";
import { type PatientToothInfo, getPatientToothStatusColor } from "./patientDentalFormulaEngine.js";

export interface PatientToothDetailBoxProps {
	readonly selectedTooth: PatientToothInfo;
	readonly summaryMeta?: PortalOdontogramToothSummaryDto | undefined;
	readonly portalToken?: string | null | undefined;
	readonly scans?: readonly PatientDiagnosticScan[] | undefined;
	readonly onOpenClinicalScans?: (() => void) | undefined;
	readonly onClose: () => void;
}

function formatDateRu(iso: string | null | undefined): string {
	if (!iso) return "";
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return "";
	return new Intl.DateTimeFormat("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
	}).format(new Date(ms));
}

export const PatientToothDetailBox: React.FC<PatientToothDetailBoxProps> = memo(({
	selectedTooth,
	summaryMeta,
	portalToken,
	scans: fallbackScans,
	onOpenClinicalScans,
	onClose,
}) => {
	const color = getPatientToothStatusColor(selectedTooth.status);
	const parsedToothNum = parseStrictFiniteNumber(selectedTooth.fdiCode);
	const toothNum = parsedToothNum !== null && isValidFdiToothNumber(parsedToothNum) ? parsedToothNum : null;
	const effectiveToken = useMemo(() => resolvePortalToken(portalToken), [portalToken]);

	const [detail, setDetail] = useState<PortalOdontogramToothDetailResponse | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [reloadTick, setReloadTick] = useState(0);
	const [showAllWorks, setShowAllWorks] = useState(false);
	const [activeScanPreview, setActiveScanPreview] = useState<{
		readonly title: string;
		readonly url: string;
		readonly isObjectUrl: boolean;
	} | null>(null);

	useEffect(() => {
		setShowAllWorks(false);
		setActiveScanPreview((prev) => {
			if (prev?.isObjectUrl) URL.revokeObjectURL(prev.url);
			return null;
		});
	}, [selectedTooth.fdiCode]);

	useEffect(() => {
		return () => {
			setActiveScanPreview((prev) => {
				if (prev?.isObjectUrl) URL.revokeObjectURL(prev.url);
				return null;
			});
		};
	}, []);

	useEffect(() => {
		if (!effectiveToken || toothNum === null || isDemoShowcaseMode()) {
			setDetail(null);
			setLoadError(null);
			setIsLoading(false);
			return;
		}
		const controller = new AbortController();
		setIsLoading(true);
		setLoadError(null);
		void fetchPortalOdontogramToothApi(toothNum, effectiveToken, controller.signal)
			.then((res) => {
				if (!controller.signal.aborted) {
					setDetail(res);
					setIsLoading(false);
				}
			})
			.catch((err: unknown) => {
				if (err instanceof DOMException && err.name === "AbortError") {
					return;
				}
				clientLogger.warn("[PatientToothDetailBox] Failed to fetch tooth detail:", err);
				if (!controller.signal.aborted) {
					setLoadError(
						err instanceof Error && err.message
							? err.message
							: "Не удалось загрузить историю зуба",
					);
					setIsLoading(false);
				}
			});
		return () => controller.abort();
	}, [toothNum, effectiveToken, reloadTick]);

	const handleOpenScan = useCallback(
		async (title: string, scanId?: string, viewUrl?: string) => {
			if (scanId && effectiveToken && (!viewUrl || viewUrl.startsWith("/api/portal/"))) {
				try {
					const blob = await fetchPortalScanPreviewBlobApi(scanId, "view", effectiveToken);
					const objectUrl = URL.createObjectURL(blob);
					setActiveScanPreview((prev) => {
						if (prev?.isObjectUrl) URL.revokeObjectURL(prev.url);
						return { title, url: objectUrl, isObjectUrl: true };
					});
					return;
				} catch (err: unknown) {
					clientLogger.warn("[PatientToothDetailBox] Failed to load portal scan preview:", err);
				}
			}
			if (viewUrl && (viewUrl.startsWith("data:") || viewUrl.startsWith("http"))) {
				setActiveScanPreview((prev) => {
					if (prev?.isObjectUrl) URL.revokeObjectURL(prev.url);
					return { title, url: viewUrl, isObjectUrl: false };
				});
				return;
			}
			onOpenClinicalScans?.();
		},
		[effectiveToken, onOpenClinicalScans],
	);

	const isExternalWork = detail?.isExternalWork ?? summaryMeta?.isExternalWork ?? false;
	const statusLabel = detail?.statusLabelRu ?? selectedTooth.clinicalStateRu;
	const surfacesRu = detail?.surfacesRu ?? summaryMeta?.surfacesRu ?? [];
	const performedWorks = detail?.performedWorks ?? [];
	const plannedStages = detail?.plannedStages ?? [];
	const warranties = detail?.warranties ?? [];

	const toothScans = useMemo(() => {
		if (detail?.scans) return detail.scans;
		if (!fallbackScans || toothNum === null) return [];
		return fallbackScans
			.filter((s) => {
				const raw = s.toothFdi ?? "";
				return new RegExp(`(?:^|[^0-9])${toothNum}(?:[^0-9]|$)`).test(raw);
			})
			.map((s) => ({
				id: s.id,
				title: s.titleRu,
				modalityRu: s.modalityRu,
				capturedAtIso: s.dateIso || "",
				viewUrl: s.previewUrl || "",
				downloadUrl: s.previewUrl || "",
				patientSummary: s.conclusionRu || null,
			}));
	}, [detail?.scans, fallbackScans, toothNum]);

	return (
		<div
			data-testid={`selected-tooth-details-${selectedTooth.fdiCode}`}
			className="pc-card selected-tooth-popup p-4 rounded-xl bg-[var(--paper,var(--pc-surface))] border border-[var(--line,var(--pc-border))] flex flex-col gap-3 shadow-sm"
		>
			<div className="flex items-start justify-between gap-2">
				<div className="min-w-0 space-y-1">
					<div className="flex items-center gap-2 flex-wrap">
						<strong className="text-sm sm:text-base text-[var(--ink,var(--pc-text-main))]">
							{selectedTooth.humanNameRu}
						</strong>
						<span
							className="px-2 py-0.5 rounded-full text-xs font-semibold border"
							style={{
								backgroundColor: color.light,
								color: color.border,
								borderColor: color.border,
							}}
						>
							{color.badgeText}
						</span>
						{isExternalWork && (
							<DenteBadge tone="info">Работа другого врача</DenteBadge>
						)}
					</div>
					<div className="text-xs sm:text-sm text-[var(--ink,var(--pc-text-main))]">
						<strong>Статус зуба:</strong> {statusLabel}
					</div>
					{surfacesRu.length > 0 && (
						<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
							<span className="text-xs text-[var(--ink-muted,var(--pc-text-muted))]">Поверхности:</span>
							{surfacesRu.map((surface) => (
								<DenteBadge key={surface} tone="neutral">
									{surface}
								</DenteBadge>
							))}
						</div>
					)}
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть информацию о зубе"
					data-testid="close-tooth-details-btn"
					className="w-8 h-8 min-h-0 !px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] shrink-0"
					leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
				/>
			</div>

			{isLoading && (
				<div className="text-xs text-[var(--ink-muted,var(--pc-text-muted))] py-1">
					Загружаем историю лечения и снимки зуба
				</div>
			)}

			{loadError && (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 flex items-center justify-between gap-2 text-xs">
					<span className="text-[var(--ink-muted)]">{loadError}</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setReloadTick((t) => t + 1)}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{/* Запланированные этапы */}
			<div className="rounded-lg border border-[var(--line,var(--pc-border))] bg-[var(--paper-soft,var(--pc-surface))] p-3 space-y-1.5 text-xs">
				<div className="flex items-center gap-1.5 font-semibold text-[var(--primary-text)]">
					<Zap className="w-3.5 h-3.5 shrink-0" />
					<span>План и назначения по зубу</span>
				</div>
				{plannedStages.length > 0 ? (
					<ul className="m-0 pl-4 space-y-1 text-[var(--ink,var(--pc-text-main))]">
						{plannedStages.map((stage) => (
							<li key={stage.id}>
								<strong>{stage.serviceTitle}</strong> — {stage.statusRu}
								{stage.doctorName ? ` (${stage.doctorName})` : ""}
							</li>
						))}
					</ul>
				) : (
					<div className="text-[var(--ink,var(--pc-text-main))] leading-relaxed">
						{selectedTooth.plannedStageTitleRu ||
							(selectedTooth.status === "healthy"
								? "Контрольный осмотр и поддержание профессиональной гигиены (патологий не выявлено)."
								: "Плановый лечебный этап по согласованному плану.")}
					</div>
				)}
			</div>

			{/* История выполненных работ по зубу */}
			{(performedWorks.length > 0 || selectedTooth.procedureDescriptionRu) && (
				<div
					className="rounded-lg border border-[var(--line,var(--pc-border))] bg-[var(--paper-soft,var(--pc-surface))] p-3 space-y-1.5 text-xs"
					data-testid={`portal-tooth-history-${selectedTooth.fdiCode}`}
				>
					<div className="flex items-center gap-1.5 font-semibold text-[var(--ok-fg)]">
						<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
						<span>История выполненного лечения</span>
					</div>
					{performedWorks.length > 0 ? (
						<>
							<ul className="m-0 p-0 list-none space-y-1.5">
								{(showAllWorks ? performedWorks : performedWorks.slice(0, 3)).map((work) => (
									<li
										key={work.id}
										className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-subtle,var(--line))] last:border-0 pb-1 last:pb-0"
									>
										<span className="text-[var(--ink)] font-medium">
											{work.title}
										</span>
										<span className="text-[var(--ink-muted)] inline-flex items-center gap-1">
											{work.performedAtIso ? (
												<>
													<Calendar className="w-3 h-3" />
													<span>{formatDateRu(work.performedAtIso)} · </span>
												</>
											) : null}
											<span>{work.doctorName}</span>
										</span>
									</li>
								))}
							</ul>
							{performedWorks.length > 3 && (
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => setShowAllWorks((v) => !v)}
									className="!h-7 !px-2 text-xs"
								>
									{showAllWorks
										? "Свернуть историю"
										: `Показать ещё (${performedWorks.length - 3})`}
								</DenteButton>
							)}
						</>
					) : (
						<div className="text-[var(--ink)]">{selectedTooth.procedureDescriptionRu}</div>
					)}
				</div>
			)}

			{/* Снимки по зубу */}
			{toothScans.length > 0 && (
				<div
					className="rounded-lg border border-[var(--line,var(--pc-border))] bg-[var(--paper-soft,var(--pc-surface))] p-3 space-y-2 text-xs"
					data-testid={`portal-tooth-scans-${selectedTooth.fdiCode}`}
				>
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
							<Camera className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							<span>Снимки зуба ({toothScans.length})</span>
						</div>
						{onOpenClinicalScans && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={onOpenClinicalScans}
								className="!h-7 !px-2 text-xs"
							>
								Все снимки
							</DenteButton>
						)}
					</div>
					<div className="space-y-1.5">
						{toothScans.map((scan) => (
							<div
								key={scan.id}
								className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)]"
							>
								<div className="min-w-0">
									<div className="font-medium text-[var(--ink)] truncate">{scan.title}</div>
									<div className="text-[var(--ink-muted)]">
										{scan.modalityRu}
										{scan.capturedAtIso ? ` · ${formatDateRu(scan.capturedAtIso) || scan.capturedAtIso}` : ""}
									</div>
									{scan.patientSummary && (
										<div className="text-[var(--ink-muted)] mt-0.5 line-clamp-2">
											{scan.patientSummary}
										</div>
									)}
								</div>
								{(scan.viewUrl || onOpenClinicalScans) && (
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => void handleOpenScan(scan.title, scan.id, scan.viewUrl)}
										leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
										className="shrink-0"
									>
										Открыть
									</DenteButton>
								)}
							</div>
						))}
					</div>
					{activeScanPreview && (
						<div className="rounded-lg border border-[var(--line)] bg-[#0b1220] p-2 space-y-1.5">
							<div className="flex items-center justify-between text-xs text-[var(--palette-graphite-100)]">
								<span className="truncate font-medium">{activeScanPreview.title}</span>
								<DenteButton
									variant="ghost"
									size="sm"
									aria-label="Закрыть просмотр снимка"
									onClick={() => {
										if (activeScanPreview.isObjectUrl) URL.revokeObjectURL(activeScanPreview.url);
										setActiveScanPreview(null);
									}}
									className="min-w-[28px] h-7 !px-1.5 text-[var(--palette-graphite-200)]"
									leftIcon={<X className="w-3.5 h-3.5 shrink-0 text-current" />}
								/>
							</div>
							<img
								src={activeScanPreview.url}
								alt={activeScanPreview.title}
								className="w-full max-h-[220px] object-contain rounded"
							/>
						</div>
					)}
				</div>
			)}

			{/* Гарантии */}
			{isExternalWork ? (
				<div className="text-xs text-[var(--ink-muted)] flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2">
					<ShieldAlert className="w-4 h-4 shrink-0 text-[var(--info-fg,var(--primary))]" />
					<span>
						{detail?.warrantyNoticeRu ||
							"Работа выполнена вне клиники — гарантия клиники не распространяется."}
					</span>
				</div>
			) : warranties.length > 0 ? (
				<div
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1.5 text-xs"
					data-testid={`portal-tooth-warranties-${selectedTooth.fdiCode}`}
				>
					<div className="flex items-center gap-1.5 font-semibold text-[var(--ok-fg,#059669)]">
						<ShieldCheck className="w-4 h-4 shrink-0" />
						<span>Гарантийные обязательства</span>
					</div>
					{warranties.map((w) => (
						<div key={w.certificateNumber} className="flex flex-wrap items-center justify-between gap-2 text-[var(--ink)]">
							<span>
								Сертификат <strong>{w.certificateNumber}</strong> · {w.statusRu}
							</span>
							<span className="text-[var(--ink-muted)]">
								до {formatDateRu(w.expiresAtIso)}
							</span>
						</div>
					))}
				</div>
			) : (selectedTooth.warrantyActive || summaryMeta?.hasActiveWarranty) ? (
				<div className="text-xs text-[var(--ok-fg,var(--pc-success,#059669))] flex items-center gap-1.5">
					<ShieldCheck className="w-4 h-4 shrink-0" />
					<span>
						Действует официальный гарантийный сертификат качества клиники
						{summaryMeta?.warrantyExpiresAtIso ? ` (до ${formatDateRu(summaryMeta.warrantyExpiresAtIso)})` : ""}
					</span>
				</div>
			) : null}

			<div className="bg-[var(--primary-soft)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs text-[var(--ink-muted,var(--pc-text-muted))] flex items-center gap-2">
				<Heart className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
				<span>
					Все манипуляции выполняются под современной местной анестезией с мягкой гелевой премедикацией места укола.{" "}
					<strong>Никакой боли.</strong>
				</span>
			</div>
		</div>
	);
});

PatientToothDetailBox.displayName = "PatientToothDetailBox";
