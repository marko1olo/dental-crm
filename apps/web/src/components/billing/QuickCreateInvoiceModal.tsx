/**
 * apps/web/src/components/billing/QuickCreateInvoiceModal.tsx
 *
 * Fast Invoice Creation Modal with clinical presets.
 */

import React, { useEffect, useState } from "react";
import { Plus, Receipt, X } from "lucide-react";
import { showToast } from "../GlobalToast.js";
import { DenteButton } from "../ui";
import { QuickCreateFormFields } from "./invoices/QuickCreateFormFields.js";
import { QuickCreatePresets } from "./invoices/QuickCreatePresets.js";

export interface QuickCreateInvoiceModalProps {
	isOpen: boolean;
	onClose: () => void;
	patientName?: string | undefined;
	currentDoctorName: string;
	catalogServices?: readonly { code804n?: string; name: string; priceRub: number }[] | undefined;
	onCreateInvoice: (params: {
		patientName: string;
		serviceName: string;
		servicePriceRub: number;
		isWarranty100: boolean;
	}) => void;
}

export const QuickCreateInvoiceModal: React.FC<QuickCreateInvoiceModalProps> = ({
	isOpen,
	onClose,
	patientName,
	currentDoctorName,
	catalogServices,
	onCreateInvoice,
}) => {
	const [newPatientName, setNewPatientName] = useState<string>(patientName || "");
	const [newServiceName, setNewServiceName] = useState<string>("");
	const [newServicePriceRub, setNewServicePriceRub] = useState<number>(5000);
	const [newIsWarranty100, setNewIsWarranty100] = useState<boolean>(false);

	useEffect(() => {
		if (patientName) setNewPatientName(patientName);
	}, [patientName]);

	if (!isOpen) return null;

	const handleSelectPreset = (serviceName: string, priceRub: number, isWarranty: boolean) => {
		setNewServiceName(serviceName);
		setNewServicePriceRub(priceRub);
		setNewIsWarranty100(isWarranty);
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!newPatientName.trim()) {
			showToast("Введите ФИО пациента для создания счета", "warning");
			return;
		}
		onCreateInvoice({
			patientName: newPatientName.trim(),
			serviceName: newServiceName.trim(),
			servicePriceRub: newServicePriceRub,
			isWarranty100: newIsWarranty100,
		});
		setNewPatientName(patientName || "");
		setNewServiceName("");
		setNewServicePriceRub(5000);
		setNewIsWarranty100(false);
	};

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
			role="dialog"
			aria-modal="true"
			aria-labelledby="create-invoice-title"
		>
			<div className="w-full max-w-lg rounded-2xl bg-[var(--paper-strong)] border border-[var(--line)] text-[var(--ink)] shadow-2xl overflow-hidden flex flex-col">
				<div className="p-4 border-b border-[var(--line)] flex items-center justify-between bg-[var(--paper-soft)]">
					<h3 id="create-invoice-title" className="text-base font-bold flex items-center gap-2 m-0">
						<Receipt size={18} className="text-[var(--primary)]" />
						<span>Создать счет</span>
					</h3>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="w-9 px-0 border border-[var(--line)]"
						aria-label="Закрыть окно создания счета"
						leftIcon={<X className="w-4 h-4" />}
					/>
				</div>

				<form onSubmit={handleSubmit} className="p-4 space-y-4">
					<QuickCreatePresets catalogServices={catalogServices} onSelectPreset={handleSelectPreset} />
					<QuickCreateFormFields
						newPatientName={newPatientName}
						setNewPatientName={setNewPatientName}
						newServiceName={newServiceName}
						setNewServiceName={setNewServiceName}
						newServicePriceRub={newServicePriceRub}
						setNewServicePriceRub={setNewServicePriceRub}
						newIsWarranty100={newIsWarranty100}
						currentDoctorName={currentDoctorName}
					/>
					<div className="pt-2 flex items-center justify-end gap-2">
						<DenteButton variant="secondary" size="md" onClick={onClose} clinicalAutonomy>
							Отмена
						</DenteButton>
						<DenteButton
							type="submit"
							variant="primary"
							size="md"
							clinicalAutonomy
							data-testid="btn-new-invoice-submit"
							leftIcon={<Plus className="w-4 h-4" />}
						>
							Создать счет
						</DenteButton>
					</div>
				</form>
			</div>
		</div>
	);
};

export default QuickCreateInvoiceModal;
