import { Film, Scan, UploadCloud } from "lucide-react";
import React from "react";
import type { MobileChairsideStudyItem } from "./types.js";
import { DenteButton } from "../../ui";

export const MobileRvgPlaceholder: React.FC<{
	study?: MobileChairsideStudyItem | null | undefined;
	hasFile?: boolean | undefined;
	onPickFiles?: (() => void) | undefined;
}> = ({ study, hasFile, onPickFiles }) => {
	const isEmptyState = !study;

	return (
		<div
			className="mobile-radiology-empty-card w-[min(320px,calc(100vw-32px))] min-h-72 rounded-2xl border-2 border-dashed border-[var(--primary)]/30 bg-[var(--paper-soft)] p-5 flex flex-col items-center justify-center text-center gap-3 select-none"
			data-testid="mobile-rvg-vector-placeholder"
		>
			<div className="relative w-14 h-14 rounded-2xl bg-[var(--primary)]/15 border border-[var(--primary)]/30 flex items-center justify-center text-[var(--primary)]">
				{isEmptyState ? (
					<>
						<Film size={26} aria-hidden="true" />
						<div className="absolute -bottom-1 -right-1 p-0.5 rounded-full bg-[var(--primary)] text-white">
							<Scan size={10} aria-hidden="true" />
						</div>
					</>
				) : (
					<UploadCloud size={28} />
				)}
			</div>
			<div className="text-sm font-bold text-[var(--ink)] leading-snug">
				{isEmptyState ? "У выбранного пациента нет рентгеновских снимков" : (study?.title || "Интраоральный RVG снимок")}
			</div>
			<div className="text-xs text-[var(--muted)]">
				{isEmptyState
					? "Загрузите снимок (DICOM, RVG, ОПТГ) или сделайте снимок с камеры."
					: hasFile
						? "Снимок готов к просмотру"
						: "Файл визиографа не прикреплен к карточке"}
			</div>
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				onClick={onPickFiles}
				className="primary-button mt-2 min-h-[44px] h-11 px-4 rounded-xl text-sm shadow-md"
				data-testid="btn-mobile-attach-xray"
				leftIcon={<UploadCloud size={16} className="w-4 h-4 shrink-0" />}
			>
				<span>Загрузить снимок</span>
			</DenteButton>
		</div>
	);
};
