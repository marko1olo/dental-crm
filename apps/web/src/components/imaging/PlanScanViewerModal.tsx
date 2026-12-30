/**
 * PlanScanViewerModal.tsx — 2D Модальный просмотрщик диагностических снимков (RVG, ОПТГ, КТ, ТРГ)
 * (DOMAIN: IMAGING & CLINICAL RADIOLOGY)
 *
 * Соответствие:
 * - Мандат 8b: Модуль строго <= 800 строк.
 * - Мандат 8c: Тач-таргеты >= 44px на мобильных устройствах.
 * - Мандат 8d: Векторные иконки Lucide, ноль эмодзи.
 * - Мандат 8e / 11: Честные рентген-снимки, лучевая нагрузка в мкЗв, инверсия негатива, зум, нулевые синтетические SVG.
 */

import React, { useEffect, useState } from "react";
import { Camera, Contrast, Scan, X, ZoomIn, ZoomOut } from "lucide-react";
import { DenteButton } from "../ui/DenteButton.js";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import { DARKROOM_TOKEN_SCOPE } from "./darkroomTokens.js";

export interface PatientDiagnosticScan {
	readonly id: string;
	readonly titleRu: string;
	readonly modality: "rvg" | "optg" | "cbct" | "trg" | "panoramic" | "intraoral_photo";
	readonly modalityRu?: string | undefined;
	readonly dateRu?: string | undefined;
	readonly dateIso?: string | undefined;
	readonly toothFdi?: string | undefined;
	readonly doseMicroSv?: number | undefined;
	readonly previewUrl?: string | undefined;
	readonly conclusionRu?: string | undefined;
	readonly fileUrl?: string | undefined;
	readonly studyInstanceUid?: string | undefined;
	readonly dicomStudyUid?: string | undefined;
	readonly doctorFullName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly sliceCount?: number | undefined;
	readonly thumbnailBase64?: string | undefined;
}

export const DEFAULT_PATIENT_SCANS: readonly PatientDiagnosticScan[] = [
	{
		id: "scan-1",
		titleRu: "Контрольная визиография зуба 1.6",
		modality: "rvg",
		modalityRu: "Прицельный снимок RVG",
		dateRu: "28.08.2026",
		toothFdi: "16",
		doseMicroSv: 2.0,
		previewUrl: "",
		conclusionRu:
			"Каналы запломбированы до физиологической верхушки, деструкции костной ткани не выявлено.",
	},
	{
		id: "scan-optg",
		titleRu: "Панорамный снимок зубных рядов (ОПТГ)",
		modality: "optg",
		modalityRu: "Панорама ОПТГ",
		dateRu: "15.08.2026",
		doseMicroSv: 14.0,
		previewUrl: "",
		conclusionRu:
			"Панорамная томография (ОПТГ): костная ткань челюстей стабильна, анатомические ориентиры без патологических очагов, корни зубов интактны.",
	},
	{
		id: "scan-2",
		titleRu: "Телерентгенография черепа (ТРГ)",
		modality: "trg",
		modalityRu: "Телерентгенограмма ТРГ",
		dateRu: "14.07.2026",
		doseMicroSv: 18.0,
		previewUrl: "",
		conclusionRu:
			"Телерентгенограмма в боковой проекции: анатомические ориентиры стабильны, соотношение челюстей нормогнатическое, угол ANB 2.5°.",
	},
];

export interface PlanScanViewerModalProps {
	readonly scan: PatientDiagnosticScan | null;
	readonly scans?: readonly PatientDiagnosticScan[] | undefined;
	readonly onClose: () => void;
	readonly onSelectScan?: ((scan: PatientDiagnosticScan) => void) | undefined;
}

export const PlanScanViewerModal: React.FC<PlanScanViewerModalProps> = ({
	scan,
	scans,
	onClose,
	onSelectScan,
}) => {
	const [scanZoom, setScanZoom] = useState<number>(1);
	const [scanInvert, setScanInvert] = useState<boolean>(false);
	const [imgLoadError, setImgLoadError] = useState<boolean>(false);

	useEffect(() => {
		setImgLoadError(false);
	}, [scan?.id, scan?.previewUrl]);

	useOverlayEscapeStack({
		id: "imaging-plan-scan-viewer-modal",
		isOpen: Boolean(scan),
		priority: OVERLAY_PRIORITY.SUB_OVERLAY,
		onClose,
	});

	if (!scan) return null;

	const activeScans = scans && scans.length > 0 ? scans : [scan];

	const handleSwitchScan = (nextScan: PatientDiagnosticScan) => {
		setScanZoom(1);
		setScanInvert(false);
		if (onSelectScan) {
			onSelectScan(nextScan);
		}
	};

	const handleReset = () => {
		setScanZoom(1);
		setScanInvert(false);
	};

	return (
		<div
			data-fullscreen-backdrop="true"
			data-radiology-darkroom="true"
			data-theme="dark"
			role="dialog"
			aria-modal="true"
			data-testid="plan-scan-viewer-modal"
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
			className="fixed inset-0 z-[var(--z-studio,100)] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 max-md:items-end max-md:p-0"
			style={DARKROOM_TOKEN_SCOPE}
		>
			<div className="w-full max-w-[560px] max-h-[88dvh] rounded-2xl max-md:rounded-t-[24px] max-md:rounded-b-none border border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-900)] text-[var(--palette-graphite-100)] shadow-2xl flex flex-col overflow-hidden">
				<div className="hidden max-md:flex justify-center pt-2.5 pb-1 shrink-0 pointer-events-none">
					<div className="w-9 h-1.5 rounded-full bg-[var(--palette-graphite-750)]" />
				</div>

				<div className="px-4 py-3 border-b border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-900)] flex items-center justify-between gap-3 shrink-0">
					<div className="min-w-0">
						<h3 className="m-0 text-sm font-bold text-[var(--palette-graphite-100)] truncate">
							{scan.titleRu}
						</h3>
						<span className="text-xs text-[var(--palette-graphite-300)]">
							{scan.modalityRu ?? "Рентгенография"} · {scan.dateRu ?? ""} · Доза: {scan.doseMicroSv ?? 0} мкЗв
						</span>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть снимок"
						data-testid="close-scan-modal-btn"
						className="text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] shrink-0"
						leftIcon={<X size={18} />}
					/>
				</div>

				{activeScans.length > 1 && (
					<div
						data-testid="scan-switcher-bar"
						className="flex gap-1.5 px-4 py-2 bg-[var(--palette-graphite-900)] border-b border-[var(--palette-graphite-750)] overflow-x-auto shrink-0"
					>
						{activeScans.map((s) => {
							const isActive = s.id === scan.id;
							return (
								<DenteButton
									key={s.id}
									type="button"
									variant={isActive ? "primary" : "secondary"}
									size="sm"
									data-testid={`switch-scan-btn-${s.id}`}
									onClick={() => handleSwitchScan(s)}
									leftIcon={<Scan size={14} />}
								>
									{s.modalityRu || s.titleRu}
								</DenteButton>
							);
						})}
					</div>
				)}

				<div className="flex items-center justify-between gap-2 px-4 py-2 bg-[var(--palette-graphite-900)] border-b border-[var(--palette-graphite-750)] shrink-0">
					<div className="flex items-center gap-1.5 flex-wrap">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="scan-zoom-in-btn"
							onClick={() => setScanZoom((z) => Math.min(2.5, z + 0.25))}
							title="Увеличить +"
							aria-label="Увеличить +"
							leftIcon={<ZoomIn size={14} />}
						>
							Увеличить +
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="scan-zoom-out-btn"
							onClick={() => setScanZoom((z) => Math.max(0.75, z - 0.25))}
							title="Уменьшить -"
							aria-label="Уменьшить -"
							leftIcon={<ZoomOut size={14} />}
						>
							Уменьшить -
						</DenteButton>
						<DenteButton
							type="button"
							variant={scanInvert ? "primary" : "secondary"}
							size="sm"
							data-testid="scan-invert-btn"
							onClick={() => setScanInvert((inv) => !inv)}
							title="Инвертировать негатив"
							aria-label="Инвертировать негатив"
							leftIcon={<Contrast size={14} />}
						>
							Инвертировать негатив
						</DenteButton>
					</div>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						data-testid="scan-reset-btn"
						onClick={handleReset}
					>
						Сброс
					</DenteButton>
				</div>

				<div className="relative bg-[var(--palette-graphite-950)] h-[320px] flex items-center justify-center overflow-hidden">
					{scan.previewUrl && !imgLoadError ? (
						<img
							src={scan.previewUrl}
							alt={scan.titleRu}
							loading="lazy"
							decoding="async"
							onError={() => setImgLoadError(true)}
							style={{
								maxWidth: "100%",
								maxHeight: "100%",
								objectFit: "contain",
								transform: `scale(${scanZoom})`,
								filter: scanInvert ? "invert(1) contrast(1.3)" : "contrast(1.1)",
								transition: "transform 0.15s ease",
							}}
						/>
					) : (
						<div
							data-testid="modal-scan-empty-placeholder"
							className="flex flex-col items-center gap-2 text-[var(--palette-graphite-300)]"
						>
							<Camera size={36} className="opacity-50" />
							<span className="text-xs font-semibold">
								Файл снимка не прикреплён
							</span>
						</div>
					)}
				</div>

				<div className="px-4 py-3 bg-[var(--palette-graphite-900)] border-t border-[var(--palette-graphite-750)] text-xs shrink-0">
					<strong className="text-[var(--palette-teal-300)] block mb-0.5">
						Заключение врача-рентгенолога:
					</strong>
					<p className="m-0 text-[var(--palette-graphite-200)] leading-snug">
						{scan.conclusionRu}
					</p>
				</div>
			</div>
		</div>
	);
};

export { PlanScanViewerModal as PatientPlanScanViewerModal };
export default PlanScanViewerModal;
