import React from "react";
import { Camera, CheckCircle2, Trash2 } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { ToothShadeGuide } from "../../icons/DentalIcons";

interface DentalLabPhotoReferenceProps {
	readonly selectedShade: string;
	readonly shadePhotoUrl?: string | null | undefined;
	readonly onShadePhotoChange?: ((url: string | null) => void) | undefined;
}

export function DentalLabPhotoReference({
	selectedShade,
	shadePhotoUrl,
	onShadePhotoChange,
}: DentalLabPhotoReferenceProps) {
	return (
		<div
			className="pt-2 border-t border-[var(--line)] space-y-2"
			data-testid="shade-picker-photo-section"
		>
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-1.5">
					<Camera
						size={14}
						className="text-[var(--primary)] shrink-0"
					/>
					<span className="text-xs font-bold text-[var(--ink)]">
						Фотография расцветки с зубом:
					</span>
				</div>
				{shadePhotoUrl && (
					<span className="text-[11px] font-bold text-[var(--primary)] inline-flex items-center gap-1">
						<CheckCircle2 size={12} />
						<span>Фото эталона прикреплено</span>
					</span>
				)}
			</div>

			{shadePhotoUrl ? (
				<div className="flex items-center gap-3 p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)]">
					<div className="w-14 h-14 rounded-md overflow-hidden border border-[var(--line)] bg-[var(--paper-soft)] shrink-0 flex items-center justify-center relative">
						<img src={shadePhotoUrl} alt="Эталон VITA" className="w-full h-full object-cover z-10" onError={(e) => { (e.currentTarget as HTMLElement).style.display = "none"; }} />
						<ToothShadeGuide size={22} className="text-[var(--primary)]/60 absolute pointer-events-none" />
					</div>
					<div className="flex-1 min-w-0">
						<div className="text-xs font-bold text-[var(--ink)] truncate">{shadePhotoUrl.split("/").pop()}</div>
						<div className="text-[10px] text-[var(--ink-muted)]">Эталон: VITA {selectedShade}</div>
						{onShadePhotoChange && (
							<DenteButton
								type="button"
								variant="destructive-ghost"
								size="sm"
								onClick={() => onShadePhotoChange(null)}
								className="mt-1 h-7 px-2 text-[11px]"
								data-testid="remove-shade-picker-photo-btn"
								leftIcon={<Trash2 className="w-3 h-3" />}
							>
								Удалить
							</DenteButton>
						)}
					</div>
				</div>
			) : (
				<div className="flex items-center justify-between gap-2 p-2 rounded-lg border border-dashed border-[var(--line)] bg-[var(--paper-soft)]/40">
					<span className="text-[11px] text-[var(--ink-muted)] truncate">Снимок расцветки VITA {selectedShade} у зуба</span>
					<div className="flex items-center gap-1.5 shrink-0">
						<label className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-bold text-xs flex items-center gap-1 shadow-2xs transition cursor-pointer">
							<Camera size={12} />
							<span>Фото</span>
							<input
								type="file" accept="image/jpeg,image/png,image/webp" className="hidden" data-testid="shade-selector-file-input"
								onChange={(e) => {
									const file = e.target.files?.[0];
									if (!file) return;
									const reader = new FileReader();
									reader.onload = (ev) => { if (typeof ev.target?.result === "string") onShadePhotoChange?.(ev.target.result); };
									reader.readAsDataURL(file);
								}}
							/>
						</label>
						{onShadePhotoChange && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onShadePhotoChange(`photos/vita_${selectedShade.toLowerCase()}_shade_reference.jpg`)}
								data-testid="shade-selector-sample-photo-btn"
							>
								Образец
							</DenteButton>
						)}
					</div>
				</div>
			)}
		</div>
	);
}
