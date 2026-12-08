import React, { useEffect, useRef, useState } from "react";
import type { Patient } from "@dental/shared";
import { ChevronDown, FileText, Printer } from "lucide-react";
import type { FastPrintDocType } from "../../../documents/FastClinicalPrintEngine";
import { DenteButton } from "../../../ui";
import { PatientDocumentsBlanksMenu } from "./PatientDocumentsBlanksMenu";

interface PatientDocumentsHeaderProps {
	patient: Patient;
	onPrintOutpatientCard?: (() => void) | undefined;
	onOpenFastPrint: (docType: FastPrintDocType) => void;
	onOpenTaxCert?: ((tab?: "form" | "checks" | "family" | "xml" | "registry") => void) | undefined;
}

export const PatientDocumentsHeader: React.FC<PatientDocumentsHeaderProps> = ({
	patient, onPrintOutpatientCard, onOpenFastPrint, onOpenTaxCert,
}) => {
	const [isBlanksMenuOpen, setIsBlanksMenuOpen] = useState(false);
	const blanksMenuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!isBlanksMenuOpen) return;
		const handleClickOutside = (e: MouseEvent) => {
			if (blanksMenuRef.current && e.target instanceof Node && !blanksMenuRef.current.contains(e.target)) {
				setIsBlanksMenuOpen(false);
			}
		};
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setIsBlanksMenuOpen(false);
		};
		document.addEventListener("mousedown", handleClickOutside);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("mousedown", handleClickOutside);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isBlanksMenuOpen]);

	return (
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
			<div className="min-w-0">
				<h3 className="text-sm font-bold text-[var(--ink)] tracking-tight m-0 flex items-center gap-2">
					<FileText className="w-4 h-4 text-[var(--teal,#0d9488)] shrink-0" aria-hidden="true" />
					<span className="truncate">Официальная документация пациента</span>
				</h3>
				<p className="text-xs text-[var(--muted)] m-0 mt-0.5 truncate hidden sm:block">
					Медицинские карты, договоры на оказание услуг, согласия на лечение и справки.
				</p>
			</div>

			<div className="flex flex-wrap items-center gap-2 max-w-full min-w-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onOpenFastPrint("medical_card")}
					className="px-3 text-xs font-semibold gap-1.5 shadow-2xs shrink-0"
					data-testid="btn-fast-vector-print-hub"
					title="Мгновенная печать карты, акта и сметы"
					leftIcon={<Printer size={13} className="shrink-0" />}
				>
					<span>
						<span className="sm:hidden">Печать карты</span>
						<span className="hidden sm:inline">Печать карты и смет</span>
					</span>
				</DenteButton>

				<div className="relative" ref={blanksMenuRef}>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsBlanksMenuOpen((prev) => !prev)}
						aria-expanded={isBlanksMenuOpen}
						className={`px-2.5 text-xs font-semibold gap-1.5 shadow-2xs hover:border-[var(--teal,#0d9488)] shrink-0 ${
							isBlanksMenuOpen ? "border-[var(--teal,#0d9488)] bg-[var(--paper-soft)]" : ""
						}`}
						data-testid="btn-print-blanks-menu"
						title="Печать чистых медицинских бланков и выписок"
						leftIcon={<FileText size={13} className="text-[var(--teal,#0d9488)] shrink-0" />}
						rightIcon={<ChevronDown size={12} className={`text-[var(--muted)] transition-transform duration-150 ${isBlanksMenuOpen ? "rotate-180" : ""}`} />}
					>
						<span>
							<span className="sm:hidden">Бланки</span>
							<span className="hidden sm:inline">Печать бланков</span>
						</span>
					</DenteButton>

					{isBlanksMenuOpen && (
						<PatientDocumentsBlanksMenu
							patient={patient}
							onClose={() => setIsBlanksMenuOpen(false)}
							onPrintOutpatientCard={onPrintOutpatientCard}
							onOpenFastPrint={onOpenFastPrint}
							onOpenTaxCert={onOpenTaxCert}
						/>
					)}
				</div>
			</div>
		</div>
	);
};
