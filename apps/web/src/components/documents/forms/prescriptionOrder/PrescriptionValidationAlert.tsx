import React from "react";
import { AlertCircle } from "lucide-react";
import type { PrescriptionValidationResult } from "../../prescriptionPrintEngine";

export const PrescriptionValidationAlert: React.FC<{ validation: PrescriptionValidationResult | null }> = ({ validation }) => {
	if (!validation || (validation.isValid && validation.warnings.length === 0)) return null;

	return (
		<div className="my-2 flex flex-col gap-1 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2 text-xs text-[var(--warn-fg)]">
			{validation.errors.map((err, idx) => (
				<div key={idx} className="flex items-center gap-1.5">
					<AlertCircle size={13} className="shrink-0" aria-hidden="true" />
					<span>{err}</span>
				</div>
			))}
			{validation.warnings.map((warn, idx) => (
				<div key={`w-${idx}`} className="flex items-center gap-1.5">
					<AlertCircle size={13} className="shrink-0" aria-hidden="true" />
					<span>{warn}</span>
				</div>
			))}
		</div>
	);
};
