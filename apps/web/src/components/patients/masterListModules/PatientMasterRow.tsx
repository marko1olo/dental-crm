import React, { useMemo } from "react";
import type { Dashboard, Patient } from "@dental/shared";
import { Calendar, ChevronRight, Copy, FileText, MoreHorizontal, UserCheck, Wallet } from "lucide-react";
import { formatPhoneInputForLocale, useClinicLocale } from "../../../i18n";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { CopyableValue, copyToClinicClipboard } from "../../ui/CopyableValue";
import {
	DenteContextMenu,
	type DenteContextMenuItem,
	useContextMenuTrigger,
} from "../../ui/DenteContextMenu";
import { PatientRowContextMenu } from "./PatientRowContextMenu";

interface PatientMasterRowProps {
	readonly patient: Patient;
	readonly isSelected: boolean;
	readonly insight?: Dashboard["patientInsights"][number] | undefined;
	readonly riskDistinguishes: boolean;
	readonly nextActionDistinguishes: boolean;
	readonly patientInsightRiskLabels?: Record<string, string> | undefined;
	readonly money: (amountRub: number) => string;
	readonly isRowMenuOpen: boolean;
	readonly rowMenuRef: React.RefObject<HTMLDivElement | null>;
	readonly onToggleRowMenu: () => void;
	readonly onCloseRowMenu: () => void;
	readonly onSelectPatient: (id: string) => void;
	readonly onOpenVisit: (patient: Patient) => void;
	readonly onBookAppointment: (patient: Patient) => void;
	readonly onOpenPatientCard: (patient: Patient) => void;
}

export const PatientMasterRow: React.FC<PatientMasterRowProps> = ({
	patient, isSelected, insight, riskDistinguishes, nextActionDistinguishes,
	patientInsightRiskLabels, money, isRowMenuOpen, rowMenuRef,
	onToggleRowMenu, onCloseRowMenu, onSelectPatient, onOpenVisit, onBookAppointment, onOpenPatientCard,
}) => {
	const { countryCode } = useClinicLocale();
	const contextMenu = useContextMenuTrigger();

	const contextItems = useMemo((): DenteContextMenuItem[] => {
		const list: DenteContextMenuItem[] = [
			{
				id: "visit",
				label: "В карту (Приём)",
				icon: <FileText />,
				onSelect: () => {
					onSelectPatient(patient.id);
					onOpenVisit(patient);
				},
			},
			{
				id: "book",
				label: "Записать на приём",
				icon: <Calendar />,
				onSelect: () => {
					onSelectPatient(patient.id);
					onBookAppointment(patient);
				},
			},
			{
				id: "card",
				label: "Паспортная карточка",
				icon: <UserCheck />,
				onSelect: () => {
					onSelectPatient(patient.id);
					onOpenPatientCard(patient);
				},
			},
			{
				id: "cashbox",
				label: "Касса и оплата",
				icon: <Wallet />,
				onSelect: () => {
					onSelectPatient(patient.id);
					useAppStore.getState().setCurrentView("finance");
					showToast(`Касса: расчёт ${patient.fullName}`, "info");
				},
			},
		];
		if (patient.phone) {
			const phoneRaw = patient.phone;
			list.push({
				id: "copy-phone",
				label: "Скопировать телефон",
				icon: <Copy />,
				dividerBefore: true,
				onSelect: () => {
					void copyToClinicClipboard(phoneRaw).then((ok) => {
						if (ok) showToast(`Телефон скопирован: ${formatPhoneInputForLocale(phoneRaw, countryCode)}`, "success");
					});
				},
			});
		}
		return list;
	}, [patient, countryCode, onSelectPatient, onOpenVisit, onBookAppointment, onOpenPatientCard]);

	return (
	<article
		className={`patient-row ${insight && riskDistinguishes ? `risk-${insight.riskLevel}` : ""} ${isSelected ? "selected" : ""}`}
		key={patient.id}
		data-patient-id={patient.id}
		data-testid={`patient-row-${patient.id}`}
		style={{ contentVisibility: "auto", containIntrinsicSize: "1px 64px", contain: "content" }}
		tabIndex={0}
		role="button"
		aria-label={`Карточка пациента: ${patient.fullName}`}
		{...contextMenu.triggerProps}
		onClick={() => onSelectPatient(patient.id)}
		onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelectPatient(patient.id); } }}
	>
		<div className="min-w-0 flex-1">
			<h3 className="break-words line-clamp-2 leading-tight font-semibold text-sm" title={patient.fullName}>{patient.fullName}</h3>
			{patient.phone ? (
				<CopyableValue
					value={formatPhoneInputForLocale(patient.phone, countryCode)}
					copyText={patient.phone}
					label="Телефон пациента"
					className="text-xs font-mono tabular-nums text-[var(--muted)]"
					testId={`patient-phone-copy-${patient.id}`}
				/>
			) : (
				<p className="text-xs text-[var(--muted)]">Телефон не указан</p>
			)}
			{patient.notes && patient.notes.length <= 42 && (
				<p className="break-words text-xs text-[var(--muted)] opacity-75 mt-0.5" title={patient.notes}>{patient.notes}</p>
			)}
			{(insight && (riskDistinguishes || nextActionDistinguishes || insight.balanceDueRub || patient.status === "archived")) || patient.status === "archived" || patient.balanceRub > 0 ? (
				<div className="patient-row-meta">
					{patient.status === "archived" && (
						<span className="patient-risk-label" style={{ backgroundColor: "var(--bad-bg)", color: "var(--bad-fg)", borderColor: "color-mix(in srgb, var(--bad-fg) 30%, transparent)" }}>
							В архиве
						</span>
					)}
					{riskDistinguishes && patientInsightRiskLabels && patientInsightRiskLabels[insight?.riskLevel || ""] && (
						<span className="patient-risk-label" title={patientInsightRiskLabels[insight?.riskLevel || ""]}>{patientInsightRiskLabels[insight?.riskLevel || ""]}</span>
					)}
					{nextActionDistinguishes && insight?.nextBestAction && (
						<strong className="patient-next-action break-words" title={insight.nextBestAction}>
							{insight.nextBestAction}
						</strong>
					)}
					{insight?.balanceDueRub ? (
						<span className="patient-row-chip patient-row-chip--debt dente-money font-sans tabular-nums shrink-0" data-testid={`patient-row-debt-${patient.id}`} title="Баланс с учётом плана лечения">
							Долг {money(insight.balanceDueRub)}
						</span>
					) : patient.balanceRub > 0 ? (
						<span
							className="patient-row-chip dente-money font-sans tabular-nums shrink-0"
							style={{ backgroundColor: "var(--ok-bg)", color: "var(--ok-fg)" }}
							data-testid={`patient-row-advance-${patient.id}`}
						>
							Аванс +{money(patient.balanceRub)}
						</span>
					) : null}
				</div>
			) : null}
		</div>
		<div className="patient-row-actions flex items-center gap-1.5 shrink-0 pl-1" onClick={(e) => e.stopPropagation()}>
			<div className="relative inline-flex items-center" ref={isRowMenuOpen ? rowMenuRef : null}>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="patient-row-more-btn w-8 h-8 min-w-[32px] min-h-[32px] p-0 bg-[var(--paper-soft)] hover:border-[var(--teal)] shrink-0"
					title="Действия с пациентом (В карту, Запись, Карточка, Касса)"
					aria-label={`Меню действий для ${patient.fullName}`}
					aria-expanded={isRowMenuOpen}
					data-testid={`patient-row-more-btn-${patient.id}`}
					onClick={(e) => { e.stopPropagation(); onSelectPatient(patient.id); onToggleRowMenu(); }}
					leftIcon={<MoreHorizontal className="w-4 h-4 text-[var(--ink)] shrink-0" />}
				/>
				{isRowMenuOpen && (
					<PatientRowContextMenu
						patient={patient}
						onClose={onCloseRowMenu}
						onSelectPatient={onSelectPatient}
						onOpenVisit={onOpenVisit}
						onBookAppointment={onBookAppointment}
						onOpenPatientCard={onOpenPatientCard}
					/>
				)}
			</div>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="patient-row-chevron-btn w-8 h-8 min-w-[32px] min-h-[32px] p-0 bg-[var(--paper-soft)] hover:bg-[var(--teal-soft)] hover:border-[var(--teal)] text-[var(--muted)] hover:text-[var(--primary-text)] shrink-0"
				title={`Открыть карточку: ${patient.fullName}`}
				aria-label={`Открыть карточку: ${patient.fullName}`}
				data-testid={`patient-row-open-btn-${patient.id}`}
				onClick={(e) => { e.stopPropagation(); onSelectPatient(patient.id); }}
				leftIcon={<ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />}
			/>
		</div>
		<DenteContextMenu
			open={contextMenu.isOpen}
			anchorPoint={contextMenu.anchorPoint}
			onClose={contextMenu.close}
			title={patient.fullName}
			items={contextItems}
			testId={`patient-context-menu-${patient.id}`}
		/>
	</article>
	);
};
