import { Suspense } from "react";
import { InvoicesView } from "../billing/InvoicesView.js";
import { ResponsiveModalSurface } from "../ui";

export interface FinanceInvoicesModalProps {
	isOpen: boolean;
	onClose: () => void;
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
}

export function FinanceInvoicesModal({
	isOpen,
	onClose,
	patientId,
	patientName,
}: FinanceInvoicesModalProps) {
	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Счета и акты выполненных работ"
			{...(patientName ? { subtitle: `Пациент: ${patientName}` } : {})}
			size="studio"
			testId="modal-finance-invoices"
		>
			<Suspense
				fallback={
					<div className="p-8 text-center text-xs text-[var(--ink-muted)]">
						Загрузка счетов и актов...
					</div>
				}
			>
				<InvoicesView
					currentDoctorName="Врач-стоматолог"
					{...(patientId ? { patientId } : {})}
					{...(patientName ? { patientName } : {})}
				/>
			</Suspense>
		</ResponsiveModalSurface>
	);
}
