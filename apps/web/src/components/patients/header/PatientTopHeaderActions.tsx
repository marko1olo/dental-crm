import React from "react";
import { MessageSquare, MoreHorizontal, Plus, Stethoscope } from "lucide-react";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import type { Patient } from "@dental/shared";
import { DenteButton } from "../../ui";
import { PatientTopHeaderMenu } from "./PatientTopHeaderMenu";
import type { PatientHeaderRecord } from "../headerModules/patientHeaderTypes";

export interface PatientTopHeaderActionsProps {
	readonly phone: string;
	readonly fullName: string;
	readonly onBookAppointment: () => void;
	readonly onOpenVisit: () => void;
	readonly onSavePatientCore: () => void;
	readonly onOpenPatientCardModal: () => void;
	readonly onOpenLoyaltyModal: () => void;
	readonly onExecuteSomaticNorm: () => void;
	readonly isDirty: boolean;
	readonly saveState: string;
	readonly selectedPatient: PatientHeaderRecord | Patient | null | undefined;
	readonly savePillNode?: React.ReactNode;
	readonly showWhatsappAction?: boolean | undefined;
}

export function PatientTopHeaderActions({
	phone,
	fullName,
	onBookAppointment,
	onOpenVisit,
	onSavePatientCore,
	onOpenPatientCardModal,
	onOpenLoyaltyModal,
	onExecuteSomaticNorm,
	isDirty,
	saveState,
	selectedPatient,
	savePillNode,
	showWhatsappAction = true,
}: PatientTopHeaderActionsProps) {
	void isDirty;
	void saveState;

	const handleWhatsApp = () => {
		if (phone) {
			openWhatsAppChat(phone, `Здравствуйте, ${fullName}! Вас приветствует стоматологическая клиника.`);
		}
	};

	return (
		<div className="flex items-center gap-1.5 flex-wrap max-w-full">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onBookAppointment}
				className="min-h-[44px] md:min-h-[32px] md:h-8 px-2.5 text-xs font-semibold gap-1.5 shrink-0"
				title="Записать пациента в расписание приёма"
				data-testid="patient-card-book-appointment-btn"
				leftIcon={<Plus size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span>Записать</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onOpenVisit}
				className="min-h-[44px] md:min-h-[32px] md:h-8 px-2.5 font-semibold text-xs gap-1.5 shrink-0"
				title="Начать амбулаторный приём пациента"
				data-testid="patient-card-open-visit-btn"
				leftIcon={<Stethoscope size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span>Начать приём</span>
			</DenteButton>

			{showWhatsappAction && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleWhatsApp}
					className="min-h-[44px] md:min-h-[32px] md:h-8 px-2.5 font-semibold text-xs gap-1.5 hover:border-[var(--teal)] shrink-0"
					title="Открыть чат WhatsApp с пациентом"
					data-testid="patient-card-whatsapp-btn"
					leftIcon={<MessageSquare size={13} className="text-[var(--ok-fg)] shrink-0" />}
				>
					<span>WhatsApp</span>
				</DenteButton>
			)}

			<PatientTopHeaderMenu
				selectedPatient={selectedPatient}
				onClose={() => {}}
				onSave={onSavePatientCore}
				onOpenCard={onOpenPatientCardModal}
				onOpenLoyalty={onOpenLoyaltyModal}
				onSomaticNorm={onExecuteSomaticNorm}
				trigger={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="min-h-[44px] min-w-[44px] md:min-h-[32px] md:min-w-0 md:h-8 md:w-8 p-0 hover:border-[var(--teal)] shrink-0"
						title="Дополнительные действия"
						aria-label="Дополнительные действия"
						data-testid="header-actions-menu-btn"
						leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0" />}
					/>
				}
			/>

			{savePillNode}
		</div>
	);
}
