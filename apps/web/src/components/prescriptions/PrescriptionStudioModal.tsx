/**
 * apps/web/src/components/prescriptions/PrescriptionStudioModal.tsx
 *
 * Каноническая рецептурная студия DENTE Dental CRM (SSOT).
 * Мандаты 8e (Автономия врача), 8n (Соло-практика), 8x (Клинический язык), 8y (Пассивные предупреждения), 8am (1 Primary CTA).
 * Apple HIG: Сенсорные зоны >= 44x44px, Natural Thumb Zone, нативный мобильный Bottom Sheet.
 * Целевой размер фасада: 300–350 строк (Sweet Spot Mandate 8b).
 */

import React, { useState, useMemo, useCallback } from "react";
import { AlertTriangle, Clock, FileText, ShieldCheck, Sparkles } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore";
import {
	CANONICAL_DENTAL_DRUGS,
	PATIENT_CARE_RECOMMENDATIONS,
	findDrugById,
	formatSoapPrescriptionText,
	type DentalOutpatientDrug,
	type DentalFastPrescriptionSet,
} from "./prescriptionCatalogData";
import { formatPatientPrescriptionMemo } from "./generator";
import { PrescriptionPrintSheet } from "./PrescriptionPrintSheet";
import {
	PrescriptionQuickSets,
	PrescriptionDrugList,
	PrescriptionFooterActions,
} from "./studio";
import "./prescriptionStudio.css";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export async function copyPrescriptionPatientMemo(params: {
	readonly selectedDrugs: readonly DentalOutpatientDrug[];
	readonly clinicName: string;
	readonly clinicPhone: string;
	readonly patientName: string;
	readonly doctorName: string;
	readonly copyFn?: ((text: string) => Promise<boolean>) | undefined;
}): Promise<{ readonly status: "empty" | "copied" | "failed"; readonly text: string }> {
	const {
		selectedDrugs,
		clinicName,
		clinicPhone,
		patientName,
		doctorName,
		copyFn = copyToClinicClipboard,
	} = params;
	if (selectedDrugs.length === 0) {
		if (typeof window !== "undefined") {
			emitClinicEvent("toast:show", { text: "Выберите хотя бы один препарат", type: "warning" });
		}
		return { status: "empty", text: "" };
	}

	const memoMeds = selectedDrugs.map((d) => ({
		tradeNameRu: d.tradeName,
		activeSubstanceRu: d.activeSubstanceRu,
		dosageRu: d.dosageRu,
		formRu: d.formRu,
		signaRu: d.signaRussian,
	}));

	const text = formatPatientPrescriptionMemo({
		clinicName,
		clinicPhone,
		patientName,
		doctorName,
		medications: memoMeds,
	});

	const ok = await copyFn(text);
	if (ok) {
		emitClinicEvent("toast:show", {
			text: "Схема приёма лекарств скопирована для отправки пациенту в мессенджер",
			type: "success",
		});
		return { status: "copied", text };
	}

	emitClinicEvent("toast:show", {
		text: "Не удалось скопировать схему приёма в буфер обмена",
		type: "warning",
	});
	return { status: "failed", text };
}

export interface PrescriptionStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patient?: {
		readonly id?: string | undefined;
		readonly fullName?: string | undefined;
		readonly name?: string | undefined;
		readonly birthDate?: string | undefined;
		readonly cardNumber?: string | undefined;
		readonly medicalCardNumber?: string | undefined;
		readonly address?: string | undefined;
		readonly snils?: string | undefined;
		readonly omsPolicy?: string | undefined;
		readonly weightKg?: number | undefined;
		readonly allergies?: readonly string[] | string | undefined;
		readonly chronicDiseases?: readonly string[] | string | undefined;
	} | null | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly doctorSpecialty?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly clinicOgrn?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly medicalLicenseNumber?: string | undefined;
	readonly doctorSnils?: string | undefined;
	readonly diary?: {
		readonly diagnosisIcd10?: string | undefined;
		readonly anamnesisVitae?: string | undefined;
		readonly notes?: string | undefined;
	} | undefined;
	readonly allergies?: readonly string[] | string | undefined;
	readonly initialSelectedDrugIds?: readonly string[] | undefined;
	readonly onInsertToDiary?: ((rxText: string) => void) | undefined;
	readonly onPrescriptionCreated?: ((rx: unknown) => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
	readonly onSave?: ((savedRx: unknown) => void) | undefined;
	readonly disablePortal?: boolean | undefined;
}

export const PrescriptionStudioModal: React.FC<PrescriptionStudioModalProps> = ({
	isOpen,
	onClose,
	patient,
	patientName: propPatientName,
	doctorName: propDoctorName,
	doctorSpecialty: propDoctorSpecialty,
	clinicName: propClinicName,
	clinicAddress: propClinicAddress,
	clinicPhone: propClinicPhone,
	clinicOgrn: propClinicOgrn,
	clinicTimezone,
	diary,
	allergies: propAllergies,
	initialSelectedDrugIds,
	onInsertToDiary,
	onPrint,
	onSave,
	disablePortal = false,
}) => {
	const brandingClinicName = useDocumentBrandingStore((s) => s.clinicName);
	const brandingClinicAddress = useDocumentBrandingStore((s) => s.clinicAddress);
	const brandingClinicPhone = useDocumentBrandingStore((s) => s.clinicPhone);
	const brandingClinicOgrn = useDocumentBrandingStore((s) => s.clinicOgrn);

	const clinicName = (propClinicName ?? brandingClinicName ?? "").trim();
	const clinicAddress = (propClinicAddress ?? brandingClinicAddress ?? "").trim();
	const clinicPhone = (propClinicPhone ?? brandingClinicPhone ?? "").trim();
	const rawOgrn = (propClinicOgrn ?? brandingClinicOgrn ?? "").trim();
	const clinicOgrn = rawOgrn
		? (/^огрн/i.test(rawOgrn) ? rawOgrn : `ОГРН ${rawOgrn}`)
		: "";
	const rawDoctorName = (propDoctorName ?? "").trim();
	const doctorName = /^лечащий врач$/i.test(rawDoctorName) ? "" : rawDoctorName;
	const doctorSpecialty = (propDoctorSpecialty ?? "").trim();

	const patientName = (patient?.fullName || patient?.name || propPatientName || "").trim();
	const patientCard = (patient?.medicalCardNumber || patient?.cardNumber || "").trim();
	const patientBirthDate = (patient?.birthDate || "").trim();

	const rawAllergies = patient?.allergies || propAllergies || [];
	const allergiesList: string[] = useMemo(() => {
		if (Array.isArray(rawAllergies)) return rawAllergies.map(String);
		if (typeof rawAllergies === "string") return rawAllergies.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
		return [];
	}, [rawAllergies]);

	const allergiesString = allergiesList.join(", ");
	const hasPenicillinAllergy = useMemo(() => /пенициллин|амокси|ампицилл/i.test(allergiesString), [allergiesString]);
	const hasNsaidAllergy = useMemo(() => /нпвс|нпвп|аспирин|кеторол|ибупрофен|нимесулид/i.test(allergiesString), [allergiesString]);

	const [selectedDrugIds, setSelectedDrugIds] = useState<string[]>(() => {
		if (initialSelectedDrugIds !== undefined) return [...initialSelectedDrugIds];
		return ["nimesulide_100", "chlorhexidine_005"];
	});

	const [activeCategory, setActiveCategory] = useState<string>("all");
	const [formType, setFormType] = useState<"standard" | "special">("standard");
	const [mobileTab, setMobileTab] = useState<"catalog" | "preview">("catalog");
	const [searchQuery, setSearchQuery] = useState<string>("");
	const [isMemoCopied, setIsMemoCopied] = useState<boolean>(false);
	const [isSoapCopied, setIsSoapCopied] = useState<boolean>(false);

	const selectedDrugs = useMemo(() => {
		return selectedDrugIds.map((id) => findDrugById(id)).filter((d): d is DentalOutpatientDrug => Boolean(d));
	}, [selectedDrugIds]);

	const handleToggleDrug = useCallback((drugId: string) => {
		setSelectedDrugIds((prev) => (prev.includes(drugId) ? prev.filter((id) => id !== drugId) : [...prev, drugId]));
	}, []);

	const handleSelectFastSet = useCallback((set: DentalFastPrescriptionSet) => setSelectedDrugIds([...set.drugIds]), []);
	const handleRemoveDrug = useCallback((drugId: string) => setSelectedDrugIds((prev) => prev.filter((id) => id !== drugId)), []);
	const handleClearDrugs = useCallback(() => setSelectedDrugIds([]), []);

	const filteredDrugs = useMemo(() => {
		return CANONICAL_DENTAL_DRUGS.filter((d) => {
			const matchesCategory = activeCategory === "all" || d.category === activeCategory;
			const query = searchQuery.trim().toLowerCase();
			if (!query) return matchesCategory;
			return (
				matchesCategory &&
				(d.tradeName.toLowerCase().includes(query) ||
					(d.activeSubstanceRu?.toLowerCase().includes(query) ?? false) ||
					(d.memoInstruction?.toLowerCase().includes(query) ?? false))
			);
		});
	}, [activeCategory, searchQuery]);

	const handleCopyPatientMemo = useCallback(() => {
		void copyPrescriptionPatientMemo({
			selectedDrugs,
			clinicName,
			clinicPhone,
			patientName,
			doctorName,
		}).then((res) => {
			if (res.status === "copied") {
				setIsMemoCopied(true);
				setTimeout(() => setIsMemoCopied(false), 2500);
			}
		});
	}, [clinicName, clinicPhone, patientName, doctorName, selectedDrugs]);

	const handleCopySoap = useCallback(() => {
		const text = formatSoapPrescriptionText(selectedDrugs);
		if (onInsertToDiary) onInsertToDiary(text);
		void copyToClinicClipboard(text).then((ok) => {
			if (ok) {
				setIsSoapCopied(true);
				setTimeout(() => setIsSoapCopied(false), 2500);
			} else {
				emitClinicEvent("toast:show", {
					text: "Не удалось скопировать назначение в буфер обмена",
					type: "warning",
				});
			}
		});
	}, [selectedDrugs, onInsertToDiary]);

	const handlePrint = useCallback(() => {
		if (onPrint) onPrint();
		else if (typeof window !== "undefined") window.print();
	}, [onPrint]);

	const handleClose = useCallback(() => {
		setSearchQuery("");
		setActiveCategory("all");
		setMobileTab("catalog");
		setIsMemoCopied(false);
		setIsSoapCopied(false);
		onClose();
	}, [onClose]);

	const handleIssueAndSubmit = useCallback(() => {
		const rxPayload = { patientName, doctorName, clinicName, formType, drugs: selectedDrugs, issuedAt: new Date().toISOString() };
		if (onSave) onSave(rxPayload);
		if (onInsertToDiary) onInsertToDiary(formatSoapPrescriptionText(selectedDrugs));
		handleClose();
	}, [patientName, doctorName, clinicName, formType, selectedDrugs, onSave, onInsertToDiary, handleClose]);

	if (!isOpen) return null;

	const modalSubtitle = [
		patientName,
		patientCard,
		doctorName,
		diary?.diagnosisIcd10,
		formType === "special" ? "Срок действия: 15 дней" : "Срок действия: 60 дней",
	]
		.filter(Boolean)
		.join(" • ");

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Рецептурный бланк"
			mobileTitle="Рецепт"
			subtitle={modalSubtitle}
			size="studio"
			mobilePresentation="fullscreen-sheet"
			initialFocus="surface"
			testId="prescription-modal"
			disablePortal={disablePortal}
			footer={
				<PrescriptionFooterActions
					onPrint={handlePrint}
					onCopyPatientMemo={handleCopyPatientMemo}
					isMemoCopied={isMemoCopied}
					onCopySoap={handleCopySoap}
					isSoapCopied={isSoapCopied}
					onCancel={handleClose}
					onIssueAndSubmit={handleIssueAndSubmit}
				/>
			}
		>
			<div
				className="rx-studio-inner flex flex-col min-h-0"
				data-testid="prescription-print-modal"
				data-modal="prescription-modal"
				id="prescription-modal"
			>
				{/* Desktop Form Type Segmented Control (hidden on mobile to avoid double tab stack; shown inside A5 preview tab on mobile) */}
				<div className="hidden md:flex items-center justify-between gap-2 pb-1 shrink-0 flex-wrap">
					<div
						className="rx-form-switcher p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]"
						role="tablist"
						aria-label="Тип бланка"
					>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={formType === "standard"}
							onClick={() => setFormType("standard")}
							className={`rx-form-switch-btn h-8 rounded-lg ${formType === "standard" ? "active" : ""}`}
						>
							Стандартный рецепт
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={formType === "special"}
							onClick={() => setFormType("special")}
							className={`rx-form-switch-btn h-8 rounded-lg ${formType === "special" ? "active" : ""}`}
						>
							Специальный бланк
						</DenteButton>
					</div>
				</div>

				{/* Passive Warning Strip: Allergy Notice (Mandates 8y & 8e) */}
				{(hasPenicillinAllergy || hasNsaidAllergy || allergiesList.length > 0) && (
					<div data-testid="prescription-allergy-modal-banner" className="rx-allergy-strip">
						<div className="rx-allergy-strip-content">
							<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0" aria-hidden="true" />
							{hasPenicillinAllergy && (
								<span data-testid="allergy-conflict-penicillin">Внимание: у пациента аллергия на пенициллины в анамнезе.</span>
							)}
							{hasNsaidAllergy && (
								<span data-testid="allergy-conflict-nsaid">Внимание: у пациента аллергия на НПВС/аспирин в анамнезе.</span>
							)}
							{!hasPenicillinAllergy && !hasNsaidAllergy && allergiesList.length > 0 && (
								<span>Аллергоанамнез: {allergiesString}</span>
							)}
						</div>
						<span className="rx-allergy-badge-autonomy">Автономия врача (Печать доступна)</span>
					</div>
				)}

				{/* Single Canonical Mobile Segmented Tab Bar */}
				<div className="rx-mobile-tabs">
					<div
						className="rx-mobile-tabs-grid p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]"
						role="tablist"
						aria-label="Раздел рецептурной студии"
					>
						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							role="tab"
							aria-selected={mobileTab === "catalog"}
							onClick={() => setMobileTab("catalog")}
							leftIcon={<Sparkles className="w-4 h-4" />}
							className={`rx-mobile-tab-btn max-md:min-h-[44px] [&>span]:overflow-visible ${mobileTab === "catalog" ? "active" : ""}`}
						>
							Каталог ({selectedDrugs.length})
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							role="tab"
							aria-selected={mobileTab === "preview"}
							onClick={() => setMobileTab("preview")}
							leftIcon={<FileText className="w-4 h-4" />}
							className={`rx-mobile-tab-btn max-md:min-h-[44px] [&>span]:overflow-visible ${mobileTab === "preview" ? "active" : ""}`}
						>
							Бланк А5
						</DenteButton>
					</div>
				</div>

				{/* Two-Column Studio Workbench */}
				<div className="rx-workbench-grid">
					{/* Left: Fast Presets + Catalog + Active Rp Items */}
					<div className={`rx-workbench-left ${mobileTab === "preview" ? "hidden-mobile" : ""}`}>
						<PrescriptionQuickSets
							onSelectFastSet={handleSelectFastSet}
							hasPenicillinAllergy={hasPenicillinAllergy}
							hasNsaidAllergy={hasNsaidAllergy}
						/>

						<PrescriptionDrugList
							searchQuery={searchQuery}
							onSearchChange={setSearchQuery}
							activeCategory={activeCategory}
							onSelectCategory={setActiveCategory}
							filteredDrugs={filteredDrugs}
							selectedDrugIds={selectedDrugIds}
							onToggleDrug={handleToggleDrug}
							selectedDrugs={selectedDrugs}
							onRemoveDrug={handleRemoveDrug}
							onClearDrugs={handleClearDrugs}
							hasPenicillinAllergy={hasPenicillinAllergy}
							hasNsaidAllergy={hasNsaidAllergy}
						/>
					</div>

					{/* Right: Patient Care Memo + A5 Sheet Preview */}
					<div className={`rx-workbench-right ${mobileTab === "catalog" ? "hidden-mobile" : ""}`}>
						{/* Mobile-only Form Type Segmented inside Preview tab (no double tab stack on first screen) */}
						<div className="md:hidden">
							<div
								className="rx-form-switcher w-full grid grid-cols-2 p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]"
								role="tablist"
								aria-label="Тип бланка"
							>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									role="tab"
									aria-selected={formType === "standard"}
									onClick={() => setFormType("standard")}
									className={`rx-form-switch-btn max-md:min-h-[44px] ${formType === "standard" ? "active" : ""}`}
								>
									Стандартный
								</DenteButton>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									role="tab"
									aria-selected={formType === "special"}
									onClick={() => setFormType("special")}
									className={`rx-form-switch-btn max-md:min-h-[44px] ${formType === "special" ? "active" : ""}`}
								>
									Специальный
								</DenteButton>
							</div>
						</div>

						<div className="rx-care-card" data-testid="patient-prescription-memo-card">
							<div className="rx-care-title">
								<Clock className="w-4 h-4 text-[var(--primary)] shrink-0" />
								<span>Рекомендации пациенту по уходу</span>
							</div>
							<ul className="rx-care-list">
								{PATIENT_CARE_RECOMMENDATIONS.map((rec, idx) => (
									<li key={idx}>{rec}</li>
								))}
							</ul>
						</div>

						<div className="flex-1 min-h-0">
							<div className="flex items-center justify-between mb-2 gap-2">
								<span className="text-xs font-semibold text-[var(--rx-ink-muted)]">
									Предпросмотр бланка А5
								</span>
								<span className="text-xs text-[var(--rx-ink-muted)] inline-flex items-center gap-1.5">
									<ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
									<span>Электронный рецепт</span>
								</span>
							</div>
							<PrescriptionPrintSheet
								formType={formType}
								isSpecial={formType === "special"}
								clinicName={clinicName}
								clinicAddress={clinicAddress}
								clinicPhone={clinicPhone}
								clinicOgrn={clinicOgrn}
								clinicTimezone={clinicTimezone}
								patientName={patientName}
								patientBirthDate={patientBirthDate}
								medicalCardNumber={patientCard}
								doctorName={doctorName}
								doctorSpecialty={doctorSpecialty}
								items={selectedDrugs}
								isMemoMode={false}
							/>
						</div>
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export {
	PrescriptionStudioModal as PrescriptionModal,
	PrescriptionStudioModal as PrescriptionWorkspaceModal,
	PrescriptionStudioModal as PrescriptionCockpitModal,
	PrescriptionStudioModal as PrescriptionPrintModal,
};
export type { PrescriptionStudioModalProps as PrescriptionModalProps };
export default PrescriptionStudioModal;
