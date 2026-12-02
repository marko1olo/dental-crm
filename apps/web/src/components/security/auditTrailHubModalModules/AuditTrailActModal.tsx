import React from "react";
import { Printer } from "lucide-react";
import type { AuditTrailEntry, ClinicComplianceMetadata } from "./types";
import { generate152FzAuditActText, DEFAULT_CLINIC_COMPLIANCE } from "../auditTrailEngine";
import { DenteButton, ResponsiveModalSurface } from "../../ui";

export interface AuditTrailActModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly entries: readonly AuditTrailEntry[];
	readonly clinicInfo?: ClinicComplianceMetadata | undefined;
	readonly onPrintAct: () => void;
}

export function AuditTrailActModal({
	isOpen,
	onClose,
	entries,
	clinicInfo = DEFAULT_CLINIC_COMPLIANCE,
	onPrintAct,
}: AuditTrailActModalProps): React.JSX.Element | null {
	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Акт проверки журнала 152-ФЗ / ФСТЭК"
			size="lg"
			testId="audit-trail-act-modal"
			footer={
				<div className="flex items-center justify-end gap-2 w-full">
					<DenteButton variant="ghost" size="md" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={onPrintAct}
						leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
					>
						Печать и экспорт в PDF
					</DenteButton>
				</div>
			}
		>
			<div className="audit-act-preview-container">
				{generate152FzAuditActText(entries, clinicInfo)}
			</div>
		</ResponsiveModalSurface>
	);
}
