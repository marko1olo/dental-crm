/**
 * CbctDataPanel.tsx — Спокойная панель «Данные» КЛКТ-студии (паспорт, импорт/экспорт, память, привязка к пациенту).
 *
 * Переиспользует:
 * - `CbctSeriesTechnicalInfo` / `CbctSessionSidecarV1` из `research/oraxis_ct_reference/oraxisCleanRoomContracts.ts` (type-only)
 * - `DEFAULT_CLINIC_TIMEZONE`, `formatInClinicTz`, `isValidIanaTimeZone` из `@dental/shared/time/clinicTime`
 * - `DenteBadge`, `DenteButton` из `../../../ui`
 *
 * Без выдуманных чисел и без дев-жаргона. Экспортируется для монтирования в `CbctRightSidebar.tsx` (Пакет B).
 */

import React from "react";
import {
	Box,
	Camera,
	ChevronDown,
	Download,
	FileArchive,
	FileText,
	FolderOpen,
	Trash2,
	Upload,
	UserCheck,
	UserPlus,
} from "lucide-react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type {
	CbctSeriesTechnicalInfo,
	CbctSessionSidecarV1,
} from "../../../../../../../research/oraxis_ct_reference/oraxisCleanRoomContracts";
import {
	formatCbctClippedVoxelWarningRu,
	type CbctVoxelVolume,
} from "../../cbctMprMath";
import { resolveCbctVolumeBitDepth } from "../cbctFovAwareness";
import { DenteBadge, DenteButton } from "../../../ui";

export interface CbctDataPanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly technicalInfo?: CbctSeriesTechnicalInfo | null | undefined;
	readonly sessionSidecar?: Pick<CbctSessionSidecarV1, "savedAtIso" | "schemaVersion"> | null | undefined;
	readonly studyDateIso?: string | Date | number | null | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly patientId?: string | null | undefined;
	readonly patientFullName?: string | null | undefined;
	readonly onImportFolder?: (() => void) | undefined;
	readonly onImportZip?: (() => void) | undefined;
	readonly onImportVolumeFile?: (() => void) | undefined;
	readonly onExportSnapshot?: (() => void) | undefined;
	readonly onExportProtocolA4?: (() => void) | undefined;
	readonly onExportBoneMesh?: (() => void) | undefined;
	readonly onExportNifti?: (() => void) | undefined;
	readonly onClearCache?: (() => void) | undefined;
	readonly onOpenPatientBind?: (() => void) | undefined;
	readonly className?: string | undefined;
}

function fmtRuDecimal(value: number, digits: number): string {
	if (!Number.isFinite(value)) return "—";
	return value.toFixed(digits).replace(".", ",");
}

export function estimateCbctBufferSizeMb(volume: CbctVoxelVolume | null | undefined): number {
	if (!volume || volume.isDisposed) return 0;
	const { width, height, depth } = volume.dimensions;
	if (
		!Number.isFinite(width) ||
		!Number.isFinite(height) ||
		!Number.isFinite(depth) ||
		width <= 0 ||
		height <= 0 ||
		depth <= 0
	) {
		return 0;
	}
	return (width * height * depth * 2) / 1048576;
}

function resolveClinicTz(tz: string | undefined): string {
	if (tz && isValidIanaTimeZone(tz)) return tz;
	return DEFAULT_CLINIC_TIMEZONE;
}

function formatStudyDateInTz(
	studyDateIso: string | Date | number | null | undefined,
	clinicTimezone: string | undefined,
): string | null {
	if (studyDateIso === null || studyDateIso === undefined || studyDateIso === "") return null;
	const date = studyDateIso instanceof Date ? studyDateIso : new Date(studyDateIso);
	if (Number.isNaN(date.getTime())) return null;
	return formatInClinicTz(date, resolveClinicTz(clinicTimezone), "DD.MM.YYYY HH:mm");
}

function isLikelyUncalibratedScale(volume: CbctVoxelVolume): boolean {
	if (volume.isCalibrated === false) return true;
	return volume.minHU >= 0 && volume.maxHU > 0 && volume.maxHU <= 4095;
}

export const CbctDataPanel: React.FC<CbctDataPanelProps> = ({
	volume,
	technicalInfo,
	sessionSidecar,
	studyDateIso,
	clinicTimezone,
	patientId,
	patientFullName,
	onImportFolder,
	onImportZip,
	onImportVolumeFile,
	onExportSnapshot,
	onExportProtocolA4,
	onExportBoneMesh,
	onExportNifti,
	onClearCache,
	onOpenPatientBind,
	className = "",
}) => {
	const hasVolume = Boolean(volume && !volume.isDisposed);
	const bufferMb = estimateCbctBufferSizeMb(volume);
	const isHeavyMemory = bufferMb >= 250;
	const formattedDate = formatStudyDateInTz(studyDateIso, clinicTimezone);
	const isUncalibrated = Boolean(volume && hasVolume && isLikelyUncalibratedScale(volume));
	const clippedWarning =
		volume && hasVolume && !volume.isProgressivePreview
			? formatCbctClippedVoxelWarningRu(volume)
			: null;
	const bitDepth = volume && hasVolume ? resolveCbctVolumeBitDepth(volume) : null;
	const isBound = Boolean(patientId);

	const hasAnyImport = Boolean(onImportFolder || onImportZip || onImportVolumeFile);
	const hasAnyExport = Boolean(onExportSnapshot || onExportProtocolA4 || onExportBoneMesh || onExportNifti);

	return (
		<div
			className={`flex flex-col gap-3 text-xs text-[var(--ink)] ${className}`}
			data-testid="cbct-data-panel"
		>
			{/* 1. Паспорт исследования */}
			<section className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col gap-2">
				<div className="flex items-center justify-between gap-2">
					<h4 className="m-0 text-xs font-semibold text-[var(--ink)]">Паспорт КЛКТ</h4>
					{isUncalibrated && (
						<span data-testid="cbct-data-uncalibrated-badge">
							<DenteBadge tone="warning">Некалиброванная шкала</DenteBadge>
						</span>
					)}
				</div>

				{!hasVolume || !volume ? (
					<div
						className="text-xs text-[var(--ink-muted)] rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2"
						data-testid="cbct-data-panel-empty"
					>
						Исследование ещё не загружено. Выберите папку DICOM, ZIP-архив или готовый объём ниже.
					</div>
				) : (
					<dl className="m-0 grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px]">
						<dt className="text-[var(--ink-muted)]">Поле обзора</dt>
						<dd className="m-0 text-right font-mono tabular-nums text-[var(--ink)]" data-testid="cbct-data-fov">
							{`${fmtRuDecimal(volume.physicalSizeMm.x, 1)}×${fmtRuDecimal(volume.physicalSizeMm.y, 1)}×${fmtRuDecimal(volume.physicalSizeMm.z, 1)} мм`}
						</dd>

						<dt className="text-[var(--ink-muted)]">Шаг вокселя</dt>
						<dd className="m-0 text-right font-mono tabular-nums text-[var(--ink)]" data-testid="cbct-data-voxel">
							{`${fmtRuDecimal(volume.spacingMm.x, 2)}×${fmtRuDecimal(volume.spacingMm.y, 2)}×${fmtRuDecimal(volume.spacingMm.z, 2)} мм`}
						</dd>

						<dt className="text-[var(--ink-muted)]">Матрица</dt>
						<dd className="m-0 text-right font-mono tabular-nums text-[var(--ink)]" data-testid="cbct-data-matrix">
							{`${Math.round(volume.dimensions.width)}×${Math.round(volume.dimensions.height)}×${Math.round(volume.dimensions.depth)}`}
						</dd>

						<dt className="text-[var(--ink-muted)]">Плотность</dt>
						<dd className="m-0 text-right font-mono tabular-nums text-[var(--ink)]" data-testid="cbct-data-hu-range">
							{`${Math.round(volume.minHU)}…${Math.round(volume.maxHU)} HU`}
						</dd>

						<dt className="text-[var(--ink-muted)]">Битность</dt>
						<dd className="m-0 text-right font-mono tabular-nums text-[var(--ink)]" data-testid="cbct-data-bit-depth">
							{bitDepth !== null ? `${bitDepth} бит` : "Не указана"}
						</dd>

						<dt className="text-[var(--ink-muted)]">Дата</dt>
						<dd className="m-0 text-right font-mono tabular-nums text-[var(--ink)]" data-testid="cbct-data-date">
							{formattedDate ?? "Не указана"}
						</dd>

						{technicalInfo?.deviceModel && (
							<>
								<dt className="text-[var(--ink-muted)]">Аппарат</dt>
								<dd className="m-0 text-right text-[var(--ink)] truncate" title={technicalInfo.deviceModel}>
									{technicalInfo.deviceModel}
								</dd>
							</>
						)}

						{technicalInfo && (
							<>
								<dt className="text-[var(--ink-muted)]">Срезы</dt>
								<dd className="m-0 text-right font-mono tabular-nums text-[var(--ink)]">
									{technicalInfo.skippedCount > 0
										? `${technicalInfo.fileCount} (пропущено ${technicalInfo.skippedCount})`
										: String(technicalInfo.fileCount)}
								</dd>
							</>
						)}
					</dl>
				)}

				{isUncalibrated && (
					<p
						className="m-0 text-[11px] leading-snug text-[var(--warn-fg,#b45309)] border-t border-[var(--line)] pt-2"
						data-testid="cbct-data-uncalibrated-warning"
					>
						Шкала плотности не приведена к Хаунсфилду (диапазон 0…4095). Ориентируйтесь на контраст тканей.
					</p>
				)}

				{clippedWarning && (
					<p
						className="m-0 text-[11px] leading-snug text-[var(--warn-fg,#b45309)] border-t border-[var(--line)] pt-2"
						data-testid="cbct-data-clipped-warning"
					>
						<span className="font-medium block">{clippedWarning.labelRu}</span>
						<span className="text-[var(--ink-muted)]">{clippedWarning.detailRu}</span>
					</p>
				)}

				{technicalInfo && technicalInfo.warnings.length > 0 && (
					<ul className="m-0 pl-4 text-[11px] text-[var(--warn-fg,#b45309)] space-y-0.5">
						{technicalInfo.warnings.map((w, idx) => (
							<li key={idx}>{w}</li>
						))}
					</ul>
				)}

				{sessionSidecar && (
					<p className="m-0 text-[11px] text-[var(--ink-muted)] border-t border-[var(--line)] pt-1.5">
						Состояние студии сохранено:{" "}
						<span className="font-mono tabular-nums text-[var(--ink)]">
							{formatStudyDateInTz(sessionSidecar.savedAtIso, clinicTimezone) ?? "—"}
						</span>
					</p>
				)}
			</section>

			{/* 2. Привязка к пациенту */}
			<section className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col gap-2">
				<div className="flex items-center justify-between gap-2">
					<h4 className="m-0 text-xs font-semibold text-[var(--ink)]">Пациент</h4>
					<span data-testid="cbct-data-patient-status">
						<DenteBadge tone={isBound ? "success" : "warning"}>
							{isBound ? "Привязан" : "Не привязан"}
						</DenteBadge>
					</span>
				</div>
				<p className="m-0 text-xs text-[var(--ink-2)] truncate">
					{isBound
						? (patientFullName || "Карта пациента выбрана")
						: "Исследование пока не привязано к карте пациента."}
				</p>
				{onOpenPatientBind && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenPatientBind}
						data-testid="cbct-data-bind-patient-btn"
						className="w-full justify-center"
						leftIcon={isBound ? <UserCheck className="w-4 h-4 shrink-0" /> : <UserPlus className="w-4 h-4 shrink-0" />}
					>
						{isBound ? "Сменить пациента" : "Привязать к пациенту"}
					</DenteButton>
				)}
			</section>

			{/* 3. Импорт */}
			{hasAnyImport && (
				<section className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col gap-2">
					<h4 className="m-0 text-xs font-semibold text-[var(--ink)]">Загрузка исследования</h4>
					<div className="flex flex-col gap-1.5">
						{onImportFolder && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onImportFolder}
								data-testid="cbct-data-import-folder-btn"
								className="w-full justify-start"
								leftIcon={<FolderOpen className="w-4 h-4 shrink-0" />}
							>
								Папка DICOM
							</DenteButton>
						)}
						{onImportZip && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onImportZip}
								data-testid="cbct-data-import-zip-btn"
								className="w-full justify-start"
								leftIcon={<FileArchive className="w-4 h-4 shrink-0" />}
							>
								ZIP-архив
							</DenteButton>
						)}
						{onImportVolumeFile && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onImportVolumeFile}
								data-testid="cbct-data-import-volume-btn"
								className="w-full justify-start"
								leftIcon={<Upload className="w-4 h-4 shrink-0" />}
							>
								NIfTI / NRRD / MHD
							</DenteButton>
						)}
					</div>
				</section>
			)}

			{/* 4. Экспорт */}
			{hasAnyExport && (
				<section className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col gap-2">
					<h4 className="m-0 text-xs font-semibold text-[var(--ink)]">Сохранить и передать</h4>
					<div className="grid grid-cols-1 gap-1.5">
						{onExportSnapshot && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onExportSnapshot}
								data-testid="cbct-data-export-snapshot-btn"
								className="w-full justify-start"
								leftIcon={<Camera className="w-4 h-4 shrink-0" />}
							>
								Снимок экрана
							</DenteButton>
						)}
						{onExportProtocolA4 && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onExportProtocolA4}
								data-testid="cbct-data-export-protocol-btn"
								className="w-full justify-start"
								leftIcon={<FileText className="w-4 h-4 shrink-0" />}
							>
								Протокол А4
							</DenteButton>
						)}
						{onExportBoneMesh && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onExportBoneMesh}
								data-testid="cbct-data-export-bone-btn"
								className="w-full justify-start"
								leftIcon={<Box className="w-4 h-4 shrink-0" />}
							>
								3D-модель кости
							</DenteButton>
						)}
						{onExportNifti && (
							<details className="group rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden" data-testid="cbct-data-export-more">
								<summary className="flex items-center justify-between px-2.5 py-2 max-md:min-h-[44px] cursor-pointer select-none text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] list-none">
									<span>Дополнительно</span>
									<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
								</summary>
								<div className="p-2 pt-1 border-t border-[var(--line)]">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={onExportNifti}
										data-testid="cbct-data-export-nifti-btn"
										className="w-full justify-start"
										leftIcon={<Download className="w-4 h-4 shrink-0" />}
									>
										Объём NIfTI
									</DenteButton>
								</div>
							</details>
						)}
					</div>
				</section>
			)}

			{/* 5. Объём в памяти */}
			<section className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col gap-2">
				<div className="flex items-center justify-between gap-2">
					<h4 className="m-0 text-xs font-semibold text-[var(--ink)]">Объём в памяти</h4>
					<DenteBadge tone={isHeavyMemory ? "warning" : "neutral"}>
						<span className="font-mono tabular-nums" data-testid="cbct-data-memory-mb">
							{`${fmtRuDecimal(bufferMb, 1)} МБ`}
						</span>
					</DenteBadge>
				</div>
				<p className="m-0 text-[11px] text-[var(--ink-muted)] leading-snug">
					{isHeavyMemory
						? "Крупный снимок занимает много памяти. После работы очистите кэш, чтобы ускорить браузер."
						: "Оценка памяти под текущий объём исследования."}
				</p>
				{onClearCache && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onClearCache}
						data-testid="cbct-data-clear-cache-btn"
						className="w-full justify-center"
						leftIcon={<Trash2 className="w-4 h-4 shrink-0" />}
					>
						Очистить кэш КЛКТ
					</DenteButton>
				)}
			</section>
		</div>
	);
};
