/**
 * DicomClippingRoiPanel.tsx — Портальная панель обрезки области интереса 3D-объёма КЛКТ.
 * Mandate 8d/8am: createPortal, токены var(--paper-*), без #0b1120/#1e293b/#334155,
 * без ALL CAPS и zIndex: 10002, 1 Primary CTA, быстрые клинические пресеты.
 */

import React from "react";
import { createPortal } from "react-dom";
import { Check, Scissors, X } from "lucide-react";
import { DenteButton } from "../../ui";
import type { ClippingPresetKey, DicomClippingRoiPanelProps } from "./types.js";
import { DicomClippingControls } from "./DicomClippingControls.js";

const CLIPPING_PRESETS: ReadonlyArray<{ readonly key: ClippingPresetKey; readonly label: string }> = [
	{ key: "full_jaw", label: "Вся челюсть" },
	{ key: "tooth_segment", label: "Сегмент зуба" },
	{ key: "remove_antagonist", label: "Убрать противоположную челюсть" },
];

export const DicomClippingRoiPanel: React.FC<DicomClippingRoiPanelProps> = ({
	panelRef,
	clippingPlane,
	onChangeClippingPlane,
	clippingRef,
	onChangeClippingRef,
	clippingDir,
	onChangeClippingDir,
	isClippingApplied,
	onToggleClipping,
	onClose,
	activePreset,
	onApplyPreset,
}) => {
	const panelNode = (
		<div
			ref={panelRef}
			id="dicom-clipping-dock"
			data-testid="dicom-clipping-roi-panel"
			role="dialog"
			aria-label="Обрезка области интереса"
			className="fixed top-14 left-6 sm:left-36 z-40 w-[290px] max-w-[calc(100vw-24px)] rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] shadow-xl p-3 text-xs text-[var(--ink)] space-y-3"
		>
			<div className="flex items-center justify-between border-b border-[var(--line)] pb-2">
				<span className="font-semibold text-sm text-[var(--ink)]">
					Обрезка области интереса
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть панель обрезки"
					className="w-7 h-7 px-0"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>

			{onApplyPreset && (
				<div className="space-y-1.5">
					<span className="block text-[11px] font-medium text-[var(--ink-muted)]">
						Клинические пресеты
					</span>
					<div className="flex flex-wrap gap-1.5">
						{CLIPPING_PRESETS.map((preset) => (
							<DenteButton
								key={preset.key}
								type="button"
								variant={activePreset === preset.key ? "secondary" : "ghost"}
								size="sm"
								onClick={() => onApplyPreset(preset.key)}
								className={
									activePreset === preset.key
										? "border-[var(--primary)] text-[var(--primary-text)]"
										: ""
								}
							>
								{preset.label}
							</DenteButton>
						))}
					</div>
				</div>
			)}

			<DicomClippingControls
				clippingPlane={clippingPlane}
				onChangeClippingPlane={onChangeClippingPlane}
				clippingRef={clippingRef}
				onChangeClippingRef={onChangeClippingRef}
				clippingDir={clippingDir}
				onChangeClippingDir={onChangeClippingDir}
			/>

			<DenteButton
				type="button"
				variant={isClippingApplied ? "secondary" : "primary"}
				size="sm"
				onClick={onToggleClipping}
				className="w-full"
				leftIcon={
					isClippingApplied ? (
						<Check className="w-4 h-4 shrink-0" />
					) : (
						<Scissors className="w-4 h-4 shrink-0" />
					)
				}
			>
				{isClippingApplied ? "Сбросить обрезку" : "Применить обрезку"}
			</DenteButton>
		</div>
	);

	if (typeof document !== "undefined" && document.body) {
		return createPortal(panelNode, document.body);
	}
	return panelNode;
};
