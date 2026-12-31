import React from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { PackageWriteOffResult } from "./warehousePackageWriteOffEngine.js";

export interface WarehousePackageResultAlertProps {
	readonly lastResult: PackageWriteOffResult | null;
	readonly compact?: boolean | undefined;
}

export const WarehousePackageResultAlert: React.FC<WarehousePackageResultAlertProps> = ({
	lastResult,
	compact = false,
}) => {
	if (!lastResult || compact) return null;

	return (
		<div
			className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 min-w-0 ${
				lastResult.isOverdraft
					? "bg-[var(--warn-bg)] border-[var(--warn-fg)]/45 text-[var(--warn-fg)]"
					: "bg-[var(--ok-bg)] border-[var(--ok-fg)]/40 text-[var(--ok-fg)]"
			}`}
			data-testid="warehouse-writeoff-last-result"
		>
			{lastResult.isOverdraft ? (
				<AlertTriangle size={15} className="text-current shrink-0" />
			) : (
				<CheckCircle2 size={15} className="text-current shrink-0" />
			)}
			<span className="font-semibold truncate min-w-0">{lastResult.toastMessage}</span>
		</div>
	);
};

export default WarehousePackageResultAlert;
