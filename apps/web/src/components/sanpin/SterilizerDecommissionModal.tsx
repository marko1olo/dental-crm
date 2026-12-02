import type { SterilizerEquipment } from "@dental/shared";
import React from "react";
import { DenteButton, DenteInput, ResponsiveModalSurface } from "../ui/index.js";

export interface SterilizerDecommissionModalProps {
	readonly target: SterilizerEquipment | null;
	readonly reason: string;
	readonly setReason: (r: string) => void;
	readonly submitting: boolean;
	readonly onConfirm: () => void;
	readonly onCancel: () => void;
}

export function SterilizerDecommissionModal({
	target,
	reason,
	setReason,
	submitting,
	onConfirm,
	onCancel,
}: SterilizerDecommissionModalProps) {
	if (!target) return null;

	return (
		<ResponsiveModalSurface
			open={Boolean(target)}
			onClose={onCancel}
			title="Списание аппарата с баланса"
			size="sm"
			footer={
				<div className="flex justify-end gap-3 w-full">
					<DenteButton type="button" variant="secondary" onClick={onCancel} disabled={submitting}>
						Отмена
					</DenteButton>
					<DenteButton type="button" variant="destructive" onClick={onConfirm} loading={submitting}>
						{submitting ? "Списание..." : "Подтвердить списание"}
					</DenteButton>
				</div>
			}
		>
			<div className="flex flex-col gap-4">
				<p className="m-0 text-sm text-[var(--ink-muted)] leading-relaxed">
					Подтверждаете списание аппарата <strong>«{target.name}»</strong>? Он будет выведен из эксплуатации и исключён из текущего цикла стерилизации.
				</p>

				<DenteInput
					label="Основание списания (акт дефектации, износ, замена)"
					type="text"
					value={reason}
					onChange={(e) => setReason(e.target.value)}
					placeholder="Акт технической экспертизы и дефектации №"
					autoFocus
				/>
			</div>
		</ResponsiveModalSurface>
	);
}
