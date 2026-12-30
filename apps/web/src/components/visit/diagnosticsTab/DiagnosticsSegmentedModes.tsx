import { Activity, Camera, Image as ImageIcon } from "lucide-react";
import React from "react";
import type { DiagnosticTabMode } from "./types";
import { DenteButton } from "../../ui";

export interface DiagnosticsSegmentedModesProps {
	readonly diagnosticMode: DiagnosticTabMode;
	readonly setDiagnosticMode: (mode: DiagnosticTabMode) => void;
	readonly photoAttachmentsCount: number;
}

export function DiagnosticsSegmentedModes({
	diagnosticMode,
	setDiagnosticMode,
	photoAttachmentsCount,
}: DiagnosticsSegmentedModesProps) {
	return (
		<div
			className="diag-segmented-bar flex items-center shrink-0"
			role="tablist"
			aria-label="Режимы визуальной диагностики"
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={diagnosticMode === "rvg"}
				onClick={() => setDiagnosticMode("rvg")}
				data-testid="tab-diagnostic-mode-rvg"
				className={`diag-segmented-item h-7 min-h-[28px] px-3 font-semibold ${
					diagnosticMode === "rvg"
						? "bg-[var(--paper)] text-[var(--teal-text)] shadow-2xs border border-[var(--line-subtle)]"
						: "bg-transparent border border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
				}`}
				leftIcon={<Camera className="w-3.5 h-3.5 shrink-0" />}
			>
				<span>RVG визиограф</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={diagnosticMode === "photo"}
				onClick={() => setDiagnosticMode("photo")}
				data-testid="tab-diagnostic-mode-photo"
				className={`diag-segmented-item h-7 min-h-[28px] px-3 font-semibold ${
					diagnosticMode === "photo"
						? "bg-[var(--paper)] text-[var(--teal-text)] shadow-2xs border border-[var(--line-subtle)]"
						: "bg-transparent border border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
				}`}
				leftIcon={<ImageIcon className="w-3.5 h-3.5 shrink-0" />}
			>
				<span>Фотопротокол</span>
				{photoAttachmentsCount > 0 ? (
					<span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] leading-none">
						{photoAttachmentsCount}
					</span>
				) : null}
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={diagnosticMode === "cbct"}
				onClick={() => setDiagnosticMode("cbct")}
				data-testid="tab-diagnostic-mode-cbct"
				className={`diag-segmented-item h-7 min-h-[28px] px-3 font-semibold ${
					diagnosticMode === "cbct"
						? "bg-[var(--paper)] text-[var(--teal-text)] shadow-2xs border border-[var(--line-subtle)]"
						: "bg-transparent border border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
				}`}
				leftIcon={<Activity className="w-3.5 h-3.5 shrink-0" />}
			>
				<span>КЛКТ и ОПТГ</span>
			</DenteButton>
		</div>
	);
}
