import { Archive } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput } from "../../ui/index.js";

export interface SterilizerDecommissionConfirmBoxProps {
	readonly showDecommissionConfirm: boolean;
	readonly setShowDecommissionConfirm: (show: boolean) => void;
	readonly decommissionReason: string;
	readonly setDecommissionReason: (r: string) => void;
	readonly submitting: boolean;
	readonly onQuickDecommission: (reason?: string) => void;
}

export function SterilizerDecommissionConfirmBox({
	showDecommissionConfirm,
	setShowDecommissionConfirm,
	decommissionReason,
	setDecommissionReason,
	submitting,
	onQuickDecommission,
}: SterilizerDecommissionConfirmBoxProps) {
	if (!showDecommissionConfirm) {
		return (
			<DenteButton
				type="button"
				variant="destructive-ghost"
				size="sm"
				loading={submitting}
				onClick={() => setShowDecommissionConfirm(true)}
				leftIcon={<Archive strokeWidth={1.75} />}
			>
				Списать с баланса клиники
			</DenteButton>
		);
	}

	return (
		<div className="flex flex-col gap-2 p-2.5 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-fg)]/25 w-full">
			<DenteInput
				id="sterilizer-decommission-reason"
				label="Основание списания (дефектация, износ, замена)"
				type="text"
				value={decommissionReason}
				onChange={(e) => setDecommissionReason(e.target.value)}
				placeholder="Акт технической экспертизы и дефектации № "
			/>
			<div className="flex gap-2">
				<DenteButton
					type="button"
					variant="destructive"
					size="sm"
					loading={submitting}
					onClick={() => void onQuickDecommission(decommissionReason)}
				>
					Подтвердить списание
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={submitting}
					onClick={() => setShowDecommissionConfirm(false)}
				>
					Отмена
				</DenteButton>
			</div>
		</div>
	);
}
