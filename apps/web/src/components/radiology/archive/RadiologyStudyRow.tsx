import React from "react";
import {
	AlertCircle,
	Archive,
	Box,
	Check,
	CloudDownload,
	Eye,
	Layers,
	Scan,
	Settings,
	Sparkles,
	User,
} from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import type { ColdBackfillQueueItem, ColdStudyStatusDto } from "../../../services/imagingApi";
import { DenteButton } from "../../ui";

export interface RadiologyStudyRowProps {
	readonly study: ImagingStudy;
	readonly coldJob?: ColdBackfillQueueItem | undefined;
	readonly coldStatus?: ColdStudyStatusDto | undefined;
	readonly isHydrating?: boolean | undefined;
	readonly onOpenStudio?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenViewer?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenSensorViewer?: ((study: ImagingStudy) => void) | undefined;
	readonly onControlBinding: (study: ImagingStudy) => void;
	readonly onHydrateStudy?: ((study: ImagingStudy) => void) | undefined;
}

export const RadiologyStudyRow: React.FC<RadiologyStudyRowProps> = ({
	study,
	coldJob,
	coldStatus,
	isHydrating = false,
	onOpenStudio,
	onOpenViewer,
	onOpenSensorViewer,
	onControlBinding,
	onHydrateStudy,
}) => {
	const isCbct = study.kind === "cbct" || (study.sliceCount != null && study.sliceCount > 1);
	const effectiveColdState = coldStatus?.coldState ?? coldJob?.coldState ?? null;
	const showColdBadge =
		effectiveColdState === "archived" ||
		effectiveColdState === "pending_offload" ||
		effectiveColdState === "hydrating" ||
		effectiveColdState === "failed" ||
		effectiveColdState === "quarantined";
	const canRestoreColdOriginal =
		Boolean(onHydrateStudy) &&
		(effectiveColdState === "archived" ||
			effectiveColdState === "failed" ||
			effectiveColdState === "quarantined");

	return (
		<div
			className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] hover:border-[var(--primary)] transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-3 shadow-2xs"
			data-testid={`study-row-${study.id}`}
		>
			{/* Левая колонка: Иконка модальности + Описание */}
			<div className="flex items-start gap-3 min-w-0 flex-1">
				<div
					className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
						isCbct
							? "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]"
							: study.kind === "opg"
								? "bg-[var(--purple-surface)] text-[var(--violet-700)] border-[var(--violet-200)]"
								: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]"
					}`}
				>
					{isCbct ? (
						<Box className="w-5 h-5 text-current shrink-0" aria-hidden="true" />
					) : study.kind === "opg" ? (
						<Scan className="w-5 h-5 text-current shrink-0" aria-hidden="true" />
					) : (
						<Layers className="w-5 h-5 text-current shrink-0" aria-hidden="true" />
					)}
				</div>

				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2 flex-wrap">
						<h4 className="text-xs font-bold text-[var(--ink)] truncate">
							{study.title}
						</h4>
						{study.toothCode && (
							<span className="px-2 py-0.5 rounded-md text-xs font-mono font-bold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]">
								Зуб #{study.toothCode}
							</span>
						)}
					</div>

					<div className="flex items-center gap-3 text-xs text-[var(--muted)] mt-1 flex-wrap">
						<span>
							Дата:{" "}
							<strong className="text-[var(--ink)]">
								{study.capturedAt
									? new Date(study.capturedAt).toLocaleDateString("ru-RU", {
											day: "2-digit",
											month: "2-digit",
											year: "numeric",
											hour: "2-digit",
											minute: "2-digit",
										})
									: study.studyDate || "—"}
							</strong>
						</span>
						<span>Серия: {study.seriesDescription || study.sourceName}</span>
						{study.sliceCount && (
							<span className="font-medium text-[var(--ink-muted)]">
								{study.sliceCount} срез. ({(study.voxelSpacing || "0.2 мм").replace(/mm\b/gi, "мм")})
							</span>
						)}
					</div>

					{/* Блок привязки пациента */}
					<div className="flex items-center gap-2 mt-1.5 flex-wrap">
						<div className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink)]">
							<User className="w-3.5 h-3.5 text-[var(--muted)]" />
							<span>
								Пациент:{" "}
								<strong
									className={
										study.patientFullName ? "text-[var(--ink)]" : "text-[var(--warn-fg)]"
									}
								>
									{study.patientFullName || "Не привязан к базе"}
								</strong>
							</span>
						</div>

						{study.dicomPatientName &&
							study.bindingStatus !== "auto_bound" &&
							study.bindingStatus !== "manual_bound" && (
								<span className="text-xs text-[var(--muted)] font-mono">
									(В снимке: {study.dicomPatientName})
								</span>
							)}

						{/* Бейдж статуса */}
						{study.bindingStatus === "manual_bound" ? (
							<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]">
								<Check className="w-3 h-3 text-current shrink-0" aria-hidden="true" />
								<span>Подтверждено врачом</span>
							</span>
						) : study.bindingStatus === "auto_bound" ? (
							<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]">
								<Sparkles className="w-3 h-3 text-current shrink-0" aria-hidden="true" />
								<span>Привязано по ФИО ({study.bindingConfidence || 95}%)</span>
							</span>
						) : study.bindingStatus === "pending_review" ? (
							<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
								<AlertCircle className="w-3 h-3 text-current shrink-0" aria-hidden="true" />
								<span>Ожидает контроля ({study.bindingConfidence || 75}%)</span>
							</span>
						) : (
							<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]">
								<span>Не привязано</span>
							</span>
						)}

						{study.archivePath && (
							<span
								className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"
								title={`Архив-источник КТ: ${study.archivePath}`}
								data-testid={`badge-archive-${study.id}`}
							>
								<Archive className="w-3 h-3 text-current shrink-0" aria-hidden="true" />
								<span>Архив КТ</span>
							</span>
						)}

						{showColdBadge && (
							<span
								className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold border ${
									effectiveColdState === "failed" || effectiveColdState === "quarantined"
										? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
										: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]"
								}`}
								data-testid={`badge-cold-state-${study.id}`}
							>
								<Archive className="w-3 h-3 text-current shrink-0" aria-hidden="true" />
								<span>
									{effectiveColdState === "archived"
										? "В холодном архиве"
										: effectiveColdState === "pending_offload"
											? "Архивация..."
											: effectiveColdState === "hydrating"
												? "Загрузка оригинала..."
												: "Требует восстановления"}
								</span>
							</span>
						)}
					</div>
				</div>
			</div>

			{/* Правая колонка: Кнопки действий */}
			<div className="flex items-center gap-2 shrink-0 self-end md:self-center flex-wrap">
				{canRestoreColdOriginal && onHydrateStudy && (
					<DenteButton
						variant="secondary"
						size="sm"
						loading={isHydrating}
						onClick={() => onHydrateStudy(study)}
						className="px-3 text-[13px] whitespace-nowrap max-sm:min-h-[44px]"
						data-testid={`btn-hydrate-study-${study.id}`}
						title="Загрузить полный оригинал снимка из холодного архива"
						leftIcon={<CloudDownload className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Восстановить</span>
					</DenteButton>
				)}

				{/* Контроль сопоставления */}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onControlBinding(study)}
					className="px-3 text-[13px] hover:border-[var(--primary)] hover:text-[var(--primary-text)]"
					data-testid={`btn-control-binding-${study.id}`}
					title="Контроль привязки к пациенту / смена / отвязка"
					leftIcon={<Settings className="w-3.5 h-3.5 text-[var(--muted)]" />}
				>
					<span>Контроль</span>
				</DenteButton>

				{/* Запуск 3D Студии */}
				{isCbct && onOpenStudio && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onOpenStudio(study)}
						className="px-3.5 text-[13px] font-semibold"
						data-testid={`btn-open-studio-${study.id}`}
						title="Запустить 3D КЛКТ Студию планирования имплантации"
						leftIcon={<Box className="w-3.5 h-3.5" />}
					>
						<span>3D Студия</span>
					</DenteButton>
				)}

				{/* Запуск в 2D Рентген-просмотрщике */}
				{onOpenSensorViewer && !isCbct && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onOpenSensorViewer(study)}
						className="px-3 text-[13px] max-sm:min-h-[44px]"
						data-testid={`btn-open-sensor-${study.id}`}
						title="Открыть снимок в 2D-просмотрщике с калибровкой и фильтрами"
						leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						<span>Открыть снимок</span>
					</DenteButton>
				)}

				{/* Просмотр снимка (для КТ или при отсутствии 2D-просмотрщика) */}
				{onOpenViewer && (!onOpenSensorViewer || isCbct) && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onOpenViewer(study)}
						className="px-3 text-[13px] hover:border-[var(--primary)]"
						data-testid={`btn-open-viewer-${study.id}`}
						title="Открыть снимок в просмотрщике"
						leftIcon={<Eye className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						<span>Просмотр</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
};
