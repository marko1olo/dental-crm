import { Suspense } from "react";
import { InvoicesView } from "../billing/InvoicesView.js";
import { ResponsiveModalSurface } from "../ui";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";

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
	// Хук до раннего возврата (бан условных хуков, 8bh).
	const appLogic = useOptionalAppLogicContext();
	if (!isOpen) return null;
	// Мандат 8bi: на счетах/актах печатается реальное ФИО врача из активной сессии, а не «Врач-стоматолог» с потолка.
	const activeDoctorFullName = appLogic?.activeDoctor?.fullName?.trim() || "Не указано";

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
					currentDoctorName={activeDoctorFullName}
					{...(patientId ? { patientId } : {})}
					{...(patientName ? { patientName } : {})}
				/>
			</Suspense>
		</ResponsiveModalSurface>
	);
}
