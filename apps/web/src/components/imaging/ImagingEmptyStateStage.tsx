/**
 * ImagingEmptyStateStage.tsx — Заглушка пустого экрана лучевой диагностики
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Film, Scan } from "lucide-react";
import { useImagingStageDrop } from "./stage/useImagingStageDrop.js";
import { ImagingStageButtons } from "./stage/ImagingStageButtons.js";

import type { ImagingStudy } from "./types.js";

export interface ImagingEmptyStatePatient {
	id?: string | number | undefined;
	name?: string | undefined;
	fullName?: string | undefined;
	cardNumber?: string | undefined;
	medicalCardNumber?: string | undefined;
	[key: string]: unknown;
}

export interface ImagingEmptyStateAppointment {
	id?: string | number | undefined;
	doctorName?: string | null | undefined;
	patientName?: string | undefined;
	date?: string | undefined;
	[key: string]: unknown;
}

export interface ImagingEmptyStateStageProps {
	activePatient?: ImagingEmptyStatePatient | null | undefined;
	activeAppointment?: ImagingEmptyStateAppointment | null | undefined;
	onPickFiles: () => void;
	onPickFolder?: (() => void) | undefined;
	onCaptureCamera?: (() => void) | undefined;
	onOpenRvgCapture?: (() => void) | undefined;
	onStudyUploaded?: ((study: ImagingStudy) => void) | undefined;
}

export function ImagingEmptyStateStage({
	activePatient, activeAppointment, onPickFiles,
	onPickFolder, onCaptureCamera, onOpenRvgCapture, onStudyUploaded,
}: ImagingEmptyStateStageProps) {
	const { isDragging, setIsDragging, isUploading, uploadStatus, handleDrop } = useImagingStageDrop({
		activePatient, activeAppointment, onStudyUploaded,
	});
	const patientName = activePatient?.fullName ?? activePatient?.name ?? null;

	return (
		<div
			className={`imaging-empty-state-stage w-full h-full min-h-[520px] flex-1 flex flex-col items-center justify-center px-6 py-12 sm:px-12 rounded-2xl border transition-colors select-none ${
				isDragging
					? "border-[var(--primary)] bg-[var(--primary-soft)] shadow-md"
					: "border-dashed border-[var(--line)] bg-[var(--paper)] hover:border-[var(--primary)]/50"
			}`}
			data-testid="imaging-empty-state-stage"
			onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setIsDragging(true); }}
			onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setIsDragging(false); }}
			onDrop={handleDrop}
			style={{ minHeight: "520px" }}
		>
			<div className="flex flex-col items-center max-w-xl text-center gap-4">
				<div className="relative flex items-center justify-center w-16 h-16 rounded-2xl bg-[var(--teal-surface)] text-[var(--primary-text)]">
					<Film className="w-8 h-8 text-[var(--primary-text)]" aria-hidden="true" />
					<div className="absolute -bottom-1 -right-1 p-1 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] shadow-xs">
						<Scan size={12} aria-hidden="true" />
					</div>
				</div>

				<div className="space-y-1.5">
					<h3 className="text-lg font-bold text-[var(--ink)] tracking-tight">
						{patientName ? "У пациента пока нет снимков" : "Пациент не выбран"}
					</h3>
					<p className="text-sm text-[var(--ink-muted)] leading-relaxed max-w-md">
						{patientName
							? `В карте пациента «${patientName}» ещё нет исследований. Перетащите файл сюда или нажмите «Загрузить снимок».`
							: "Выберите пациента в картотеке или загрузите снимок с компьютера — файлы прикрепятся к выбранной карте."}
					</p>
				</div>

				{isUploading ? (
					<div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--paper-soft)]">
						<div className="w-4 h-4 border-2 border-[var(--primary)] border-t-transparent rounded-full animate-spin" />
						<span className="text-xs font-semibold text-[var(--ink)]">{uploadStatus}</span>
					</div>
				) : (
					<ImagingStageButtons
						onPickFiles={onPickFiles}
						onPickFolder={onPickFolder}
						onOpenRvgCapture={onOpenRvgCapture}
						onCaptureCamera={onCaptureCamera}
					/>
				)}

				<span className="text-xs text-[var(--ink-muted)] pt-1">
					Подойдут рентген, КЛКТ-архивы (DICOM, ZIP) и фотографии.
				</span>
			</div>
		</div>
	);
}
