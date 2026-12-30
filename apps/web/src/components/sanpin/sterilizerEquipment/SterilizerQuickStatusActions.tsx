import type { SterilizerEquipmentStatus } from "@dental/shared";
import { CheckCircle2, RotateCcw, Wrench } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";
import { SterilizerDecommissionConfirmBox } from "./SterilizerDecommissionConfirmBox.js";

export interface SterilizerQuickStatusActionsProps {
	readonly status: SterilizerEquipmentStatus;
	readonly submitting: boolean;
	readonly onQuickMaintenance: () => void;
	readonly onQuickReturnToService: () => void;
	readonly onQuickDecommission: (reason?: string) => void;
	readonly decommissionReason: string;
	readonly setDecommissionReason: (r: string) => void;
	readonly showDecommissionConfirm: boolean;
	readonly setShowDecommissionConfirm: (show: boolean) => void;
}

export function SterilizerQuickStatusActions({
	status,
	submitting,
	onQuickMaintenance,
	onQuickReturnToService,
	onQuickDecommission,
	decommissionReason,
	setDecommissionReason,
	showDecommissionConfirm,
	setShowDecommissionConfirm,
}: SterilizerQuickStatusActionsProps) {
	return (
		<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-2">
			<span className="text-xs font-semibold text-[var(--ink-muted)]">
				Быстрые действия технического статуса:
			</span>
			<div className="flex flex-wrap gap-2">
				{status === "active" && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={submitting}
						onClick={onQuickMaintenance}
						leftIcon={<Wrench className="text-[var(--warn-fg)]" strokeWidth={1.75} />}
					>
						Вывести на техобслуживание (ТО)
					</DenteButton>
				)}

				{status === "in_maintenance" && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={submitting}
						onClick={onQuickReturnToService}
						leftIcon={<CheckCircle2 className="text-[var(--ok-fg)]" strokeWidth={1.75} />}
					>
						Вернуть в строй (ТО завершено)
					</DenteButton>
				)}

				{status !== "decommissioned" && (
					<SterilizerDecommissionConfirmBox
						showDecommissionConfirm={showDecommissionConfirm}
						setShowDecommissionConfirm={setShowDecommissionConfirm}
						decommissionReason={decommissionReason}
						setDecommissionReason={setDecommissionReason}
						submitting={submitting}
						onQuickDecommission={onQuickDecommission}
					/>
				)}

				{status === "decommissioned" && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={submitting}
						onClick={onQuickReturnToService}
						leftIcon={<RotateCcw className="text-[var(--primary-text)]" strokeWidth={1.75} />}
					>
						Восстановить аппарат в строй
					</DenteButton>
				)}
			</div>
		</div>
	);
}
