/**
 * apps/web/src/components/billing/QuickCreateInvoiceModal.tsx
 *
 * Fast Invoice Creation Modal with clinical presets.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { showToast } from "../GlobalToast.js";
import { DenteButton, ResponsiveModalSurface } from "../ui";
import { QuickCreateFormFields } from "./invoices/QuickCreateFormFields.js";
import { QuickCreatePresets, type QuickCreateCatalogService } from "./invoices/QuickCreatePresets.js";

export type { QuickCreateCatalogService };

export interface QuickCreateInvoiceModalProps {
	isOpen: boolean;
	onClose: () => void;
	patientName?: string | undefined;
	currentDoctorName: string;
	catalogServices?: readonly QuickCreateCatalogService[] | undefined;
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
	const [newServicePriceRub, setNewServicePriceRub] = useState<number | null>(null);
	const [newIsWarranty100, setNewIsWarranty100] = useState<boolean>(false);
	const prevOpenRef = useRef<boolean>(isOpen);
	const prevPatientNameRef = useRef<string | undefined>(patientName);

	const resetDraft = useCallback(() => {
		setNewPatientName(patientName || "");
		setNewServiceName("");
		setNewServicePriceRub(null);
		setNewIsWarranty100(false);
	}, [patientName]);

	const handleSafeClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	useEffect(() => {
		if (prevOpenRef.current && !isOpen) {
			resetDraft();
		}
		prevOpenRef.current = isOpen;
	}, [isOpen, resetDraft]);

	useEffect(() => {
		if (prevPatientNameRef.current !== patientName) {
			prevPatientNameRef.current = patientName;
			resetDraft();
		}
	}, [patientName, resetDraft]);

	const handleSelectPreset = (serviceName: string, priceRub: number, isWarranty: boolean) => {
		setNewServiceName(serviceName);
		setNewServicePriceRub(priceRub);
		setNewIsWarranty100(isWarranty);
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!newPatientName.trim()) {
			showToast("Введите ФИО пациента для создания счёта", "warning");
			return;
		}
		if (!newIsWarranty100 && (newServicePriceRub === null || !Number.isFinite(newServicePriceRub) || newServicePriceRub < 0)) {
			showToast("Укажите сумму к оплате", "warning");
			return;
		}
		onCreateInvoice({
			patientName: newPatientName.trim(),
			serviceName: newServiceName.trim(),
			servicePriceRub: newIsWarranty100 ? 0 : (newServicePriceRub ?? 0),
			isWarranty100: newIsWarranty100,
		});
		resetDraft();
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleSafeClose}
			title="Создать счёт"
			size="md"
			closeOnBackdrop={false}
		>
			<form onSubmit={handleSubmit} className="space-y-4">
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
						<DenteButton variant="secondary" size="md" onClick={handleSafeClose} clinicalAutonomy>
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
							Создать счёт
						</DenteButton>
					</div>
			</form>
		</ResponsiveModalSurface>
	);
};

export default QuickCreateInvoiceModal;
