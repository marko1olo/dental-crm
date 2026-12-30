import React from "react";
import { Box, Camera, CheckCircle2, Loader2 } from "lucide-react";
import { DenteButton, DenteFileDropzone, DenteInput, ResponsiveModalSurface } from "../ui/index.js";
import { is3DScanUrl } from "./attachScanModules/labScanUrlUtils";
import { useLabAttachScanState } from "./attachScanModules/useLabAttachScanState";
import { formatLabOrderCode } from "./ordersView/constants";
import type { DentalLabOrderData } from "./labMath";

export { is3DScanUrl };

export interface LabAttachHeaderProps {
	readonly order: DentalLabOrderData;
	readonly onClose: () => void;
}

export function LabAttachHeader({
	order,
}: LabAttachHeaderProps) {
	const labOrderCode = formatLabOrderCode(order, { prefix: "#", length: 8, emptyLabel: "" });
	return (
		<div className="flex items-center gap-2.5 min-w-0 mb-3">
			<div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border bg-[var(--teal-surface)] border-[var(--teal-border)] text-[var(--primary-text)]">
				<Box className="w-4 h-4" />
			</div>
			<div className="min-w-0">
				<p className="text-[11px] text-[var(--ink-muted)] m-0 truncate">
					{labOrderCode ? `Наряд ${labOrderCode}` : "Наряд"} ·{" "}
					{order.patientName?.trim() || "—"} (зуб {order.toothFdi || "—"})
				</p>
			</div>
		</div>
	);
}

export interface LabAttachFooterProps {
	readonly onClose: () => void;
	readonly isSubmitting: boolean;
	readonly canSubmit: boolean;
}

export function LabAttachFooter({
	onClose,
	isSubmitting,
}: LabAttachFooterProps) {
	return (
		<div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--line)]">
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				onClick={onClose}
				aria-busy={isSubmitting}
			>
				Отмена
			</DenteButton>
			<DenteButton
				type="submit"
				variant="primary"
				size="md"
				aria-busy={isSubmitting}
				data-testid="lab-attach-scan-submit-btn"
				leftIcon={
					isSubmitting ? (
						<Loader2 className="w-3.5 h-3.5 animate-spin" />
					) : (
						<CheckCircle2 className="w-3.5 h-3.5" />
					)
				}
			>
				Сохранить файл
			</DenteButton>
		</div>
	);
}

export interface LabAttachPathInputProps {
	readonly inputRef: React.RefObject<HTMLInputElement | null>;
	readonly filePath: string;
	readonly setFilePath: (p: string) => void;
	readonly fileSizeInfo: string | null;
	readonly isSubmitting: boolean;
	readonly onFilesSelected: (files: File[]) => void;
}

export function LabAttachPathInput({
	inputRef,
	filePath,
	setFilePath,
	fileSizeInfo,
	isSubmitting,
	onFilesSelected,
}: LabAttachPathInputProps) {
	return (
		<div className="space-y-3">
			<div className="space-y-1.5">
				<div className="flex items-center justify-between text-xs font-semibold text-[var(--ink)]">
					<label htmlFor="lab-attach-path-input">Путь к файлу скана или URL:</label>
					{fileSizeInfo && (
						<span className="text-[11px] font-mono text-[var(--primary-text)] font-bold">
							Размер: {fileSizeInfo}
						</span>
					)}
				</div>
				<DenteInput
					id="lab-attach-path-input"
					ref={inputRef}
					type="text"
					value={filePath}
					onChange={(e) => setFilePath(e.target.value)}
					placeholder="https://... или выберите файл ниже"
					className="font-mono"
					data-testid="lab-attach-scan-path-input"
				/>
			</div>
			<DenteFileDropzone
				accept=".stl,.ply,.obj,.3mf,image/*"
				disabled={isSubmitting}
				label="Перетащите файл 3D-скана или фото прикуса"
				selectLabel="Выбрать файл"
				onFilesSelected={onFilesSelected}
			/>
		</div>
	);
}

export interface LabAttachScanPresetsProps {
	readonly attachType: "stl" | "ply" | "photo";
	readonly setAttachType: (t: "stl" | "ply" | "photo") => void;
	readonly filePath?: string;
	readonly setFilePath?: (p: string) => void;
	readonly patientTag?: string;
	readonly toothTag?: string | number;
	readonly onPresetSelect?: () => void;
}

export function LabAttachScanPresets({
	attachType,
	setAttachType,
}: LabAttachScanPresetsProps) {
	return (
		<div className="space-y-3.5">
			<div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setAttachType("stl")}
					className={`flex-1 ${
						attachType === "stl"
							? "bg-[var(--paper)] text-[var(--primary-text)] shadow-2xs border border-[var(--line)] font-bold"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
					}`}
					leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					STL 3D-скан
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setAttachType("ply")}
					className={`flex-1 ${
						attachType === "ply"
							? "bg-[var(--paper)] text-[var(--primary-text)] shadow-2xs border border-[var(--line)] font-bold"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
					}`}
					leftIcon={<Box className="w-3.5 h-3.5 text-purple-500" />}
				>
					PLY (Цветной 3D)
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setAttachType("photo")}
					className={`flex-1 ${
						attachType === "photo"
							? "bg-[var(--paper)] text-[var(--primary-text)] shadow-2xs border border-[var(--line)] font-bold"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
					}`}
					leftIcon={<Camera className="w-3.5 h-3.5 text-sky-500" />}
				>
					Фото прикуса
				</DenteButton>
			</div>
		</div>
	);
}

export interface LabAttachScanModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly order: DentalLabOrderData | null;
	readonly initialType?: "stl" | "ply" | "photo";
	readonly onSave: (url: string) => Promise<void>;
}

export function LabAttachScanModal({
	isOpen,
	onClose,
	order,
	initialType = "stl",
	onSave,
}: LabAttachScanModalProps) {
	const state = useLabAttachScanState(isOpen, order, initialType, onSave);

	if (!isOpen || !order) return null;

	const patientTag = order.patientName
		? order.patientName.replace(/\s+/g, "_")
		: "patient";
	const toothTag = order.toothFdi || "arch";
	const labOrderCode = formatLabOrderCode(order, { prefix: "#", length: 8, emptyLabel: "" });

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Прикрепление 3D-скана и фото (ЗТЛ)"
			subtitle={`${labOrderCode ? `Наряд ${labOrderCode}` : "Наряд"} · ${order.patientName?.trim() || "—"} (зуб ${order.toothFdi || "—"})`}
			size="md"
			testId="lab-attach-scan-modal"
		>
			<form onSubmit={state.handleSubmit} className="flex flex-col gap-3.5 m-0">
				<LabAttachScanPresets
					attachType={state.attachType}
					setAttachType={state.setAttachType}
					filePath={state.filePath}
					setFilePath={state.setFilePath}
					patientTag={patientTag}
					toothTag={toothTag}
					onPresetSelect={() => state.inputRef.current?.focus()}
				/>
				<LabAttachPathInput
					inputRef={state.inputRef}
					filePath={state.filePath}
					setFilePath={state.setFilePath}
					fileSizeInfo={state.fileSizeInfo}
					isSubmitting={state.isSubmitting}
					onFilesSelected={(files) => void state.handleFilesSelected(files)}
				/>
				<LabAttachFooter
					onClose={onClose}
					isSubmitting={state.isSubmitting}
					canSubmit={Boolean(state.filePath.trim())}
				/>
			</form>
		</ResponsiveModalSurface>
	);
}
