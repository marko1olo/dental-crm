/**
 * DicomAutoDetectStatusBadge.tsx — Бейдж статуса фонового автодетекта томографа КЛКТ
 * Mandate 8b: строго <= 120 строк.
 */

import React, { useState } from "react";
import { FolderSearch } from "lucide-react";
import { DenteButton } from "../ui/DenteButton.js";
import { DicomImportManagerModal } from "./DicomImportManagerModal.js";
import { useDicomDaemonStatus, type DicomDaemonStatusPayload } from "./autodetect/useDicomDaemonStatus.js";

export type { DicomDaemonStatusPayload };

export interface DicomAutoDetectStatusBadgeProps {
	className?: string;
	onStudyBound?: () => void;
}

export const DicomAutoDetectStatusBadge: React.FC<DicomAutoDetectStatusBadgeProps> = ({
	className = "",
	onStudyBound,
}) => {
	const { status, pendingCount, error, fetchStatus } = useDicomDaemonStatus();
	const [isModalOpen, setIsModalOpen] = useState(false);

	const hasPending = pendingCount > 0;
	const isDaemonActive = status?.isRunning ?? false;

	return (
		<>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsModalOpen(true)}
				className={`rounded-full px-2.5 gap-2 ${className}`}
				style={{
					background: hasPending ? "var(--warn-bg)" : "var(--paper)",
					borderColor: hasPending ? "var(--warn-fg)" : "var(--line)",
					color: hasPending ? "var(--warn-fg)" : "var(--ink)",
				}}
				title={
					error
						? `Служба автопоиска КТ: ${error}. Нажмите, чтобы открыть очередь и повторить.`
						: isDaemonActive
							? `Автопоиск снимков КТ включён (папок: ${status?.activeRoots.length ?? 0}). Нажмите, чтобы открыть очередь.`
							: "Фоновый поиск снимков с томографа. Нажмите для настройки."
				}
			>
				<span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
					<span
						className="inline-flex rounded-full h-2 w-2"
						style={{ background: isDaemonActive ? (hasPending ? "var(--warn-fg)" : "var(--primary-text)") : "var(--muted)" }}
					/>
				</span>

				<FolderSearch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
				<span className="font-semibold tracking-tight">КТ-томограф</span>

				{hasPending ? (
					<span
						className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-xs font-bold border"
						style={{
							background: "var(--paper)",
							borderColor: "var(--warn-fg)",
							color: "var(--warn-fg)",
						}}
					>
						{pendingCount}
					</span>
				) : (
					<span className="text-xs text-[var(--muted)]">{isDaemonActive ? "активен" : "остановлен"}</span>
				)}
			</DenteButton>

			{isModalOpen && (
				<DicomImportManagerModal
					isOpen={isModalOpen}
					onClose={() => {
						setIsModalOpen(false);
						void fetchStatus();
					}}
					onStudyBound={() => {
						void fetchStatus();
						onStudyBound?.();
					}}
				/>
			)}
		</>
	);
};
