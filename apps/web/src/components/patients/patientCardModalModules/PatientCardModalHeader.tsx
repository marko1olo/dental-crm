/**
 * apps/web/src/components/patients/patientCardModalModules/PatientCardModalHeader.tsx
 * Header toolbar and patient status header for PatientCardModal.
 * Mandate 8b: decomposed modular component <= 200 lines.
 */

import React, { useEffect, useRef, useState } from "react";
import {
	Award, CalendarCheck, Camera, ClipboardList, ExternalLink,
	FileCheck, MoreHorizontal, Plus, Printer, User, X,
} from "lucide-react";
import { formatKopecksHumanRu, rublesToKopecks } from "@dental/shared";
import { formatBirthDate } from "../../../utils/dateUtils";
import { showToast } from "../../GlobalToast";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { DenteButton } from "../../ui";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";
import { formatPhoneDisplay } from "../patientCatalogData";
import type { PatientGeneralInfo } from "../tabs/PatientGeneralInfoTab";
import type { PatientModalMode } from "./patientCardModalTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface PatientCardMoreMenuItemsProps {
	readonly patientData: PatientGeneralInfo;
	readonly isChildPatient: boolean;
	readonly showMobileEmrItem?: boolean | undefined;
	readonly onCloseMenu: () => void;
	readonly onOpenMedicalRecordStudio: () => void;
	readonly onPrintPatientCard: () => void;
	readonly onOpenPhotoModal: () => void;
	readonly onOpenTaxDeductionModal: () => void;
	readonly onOpenDiplomaModal: () => void;
	readonly onClose: () => void;
}

export const PatientCardMoreMenuItems: React.FC<PatientCardMoreMenuItemsProps> = ({
	patientData,
	isChildPatient,
	showMobileEmrItem = false,
	onCloseMenu,
	onOpenMedicalRecordStudio,
	onPrintPatientCard,
	onOpenPhotoModal,
	onOpenTaxDeductionModal,
	onOpenDiplomaModal,
	onClose,
}) => {
	const handleOpenTax = () => {
		if (
			patientData.fullName?.startsWith("UUID_ANON") ||
			patientData.fullName?.toLowerCase().includes("аноним")
		) {
			showToast(
				"Формирование справки для налогового вычета на анонимных пациентов запрещено: укажите паспортные данные пациента.",
				"error",
				5000,
			);
			return;
		}
		onOpenTaxDeductionModal();
	};

	return (
		<div
			role="menu"
			className="absolute right-0 top-full mt-1.5 w-60 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xl z-50 py-1.5 text-sm text-[var(--ink)]"
		>
			{showMobileEmrItem && (
				<DenteButton
					type="button"
					variant="ghost"
					role="menuitem"
					onClick={() => {
						onCloseMenu();
						onOpenMedicalRecordStudio();
					}}
					className="sm:hidden w-full min-h-[44px] px-3.5 justify-start text-left gap-2.5 rounded-none"
					leftIcon={<ClipboardList className="w-4 h-4 shrink-0" />}
				>
					<span>Медкарта приёма</span>
				</DenteButton>
			)}

			<DenteButton
				type="button"
				variant="ghost"
				role="menuitem"
				data-testid="btn-print-patient-card"
				onClick={() => {
					onCloseMenu();
					onPrintPatientCard();
				}}
				className="w-full min-h-[44px] sm:min-h-[36px] px-3.5 justify-start text-left gap-2.5 rounded-none"
				leftIcon={<Printer className="w-4 h-4 shrink-0" />}
			>
				<span>Печать карты</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				role="menuitem"
				data-testid="btn-patient-recalls-hub"
				onClick={() => {
					onCloseMenu();
					emitClinicEvent("patient:open-recalls-hub", { patientId: patientData.id });
				}}
				className="w-full min-h-[44px] sm:min-h-[36px] px-3.5 justify-start text-left gap-2.5 rounded-none"
				leftIcon={<CalendarCheck className="w-4 h-4 shrink-0" />}
			>
				<span>Профосмотры</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				role="menuitem"
				data-testid="btn-patient-photo-protocol"
				onClick={() => {
					onCloseMenu();
					onOpenPhotoModal();
				}}
				className="w-full min-h-[44px] sm:min-h-[36px] px-3.5 justify-start text-left gap-2.5 rounded-none"
				leftIcon={<Camera className="w-4 h-4 shrink-0" />}
			>
				<span>Фотопротокол</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				role="menuitem"
				data-testid="btn-patient-tax-deduction"
				onClick={() => {
					onCloseMenu();
					handleOpenTax();
				}}
				className="w-full min-h-[44px] sm:min-h-[36px] px-3.5 justify-start text-left gap-2.5 rounded-none"
				leftIcon={<FileCheck className="w-4 h-4 shrink-0" />}
			>
				<span>Справка для вычета (13%)</span>
			</DenteButton>

			{isChildPatient && (
				<DenteButton
					type="button"
					variant="ghost"
					role="menuitem"
					data-testid="btn-patient-card-diploma"
					onClick={() => {
						onCloseMenu();
						onOpenDiplomaModal();
					}}
					className="w-full min-h-[44px] sm:min-h-[36px] px-3.5 justify-start text-left gap-2.5 rounded-none"
					leftIcon={<Award className="w-4 h-4 shrink-0" />}
				>
					<span>Диплом за храбрость</span>
				</DenteButton>
			)}

			{patientData.id && (
				<DenteButton
					type="button"
					variant="ghost"
					role="menuitem"
					data-testid="btn-open-patient-workspace"
					onClick={() => {
						onCloseMenu();
						usePatientStore.getState().setSelectedPatientId(patientData.id ?? null);
						useAppStore.getState().setCurrentView("patients");
						onClose();
					}}
					className="w-full min-h-[44px] sm:min-h-[36px] px-3.5 justify-start text-left gap-2.5 rounded-none border-t border-[var(--line-subtle)] mt-1 pt-1"
					leftIcon={<ExternalLink className="w-4 h-4 shrink-0" />}
				>
					<span>Открыть в «Пациентах»</span>
				</DenteButton>
			)}
		</div>
	);
};

export interface PatientCardModalHeaderActionsProps {
	readonly isCreateMode: boolean;
	readonly mode?: PatientModalMode | undefined;
	readonly patientData: PatientGeneralInfo;
	readonly isChildPatient: boolean;
	readonly hideCloseButton?: boolean | undefined;
	readonly defaultMoreOpen?: boolean | undefined;
	readonly onSetActiveMode: (mode: PatientModalMode) => void;
	readonly onOpenDiplomaModal: () => void;
	readonly onOpenPhotoModal: () => void;
	readonly onOpenTaxDeductionModal: () => void;
	readonly onOpenMedicalRecordStudio: () => void;
	readonly onPrintBlankContract?: (() => void) | undefined;
	readonly onPrintPatientCard: () => void;
	readonly onClose: () => void;
}

export const PatientCardModalHeaderActions: React.FC<PatientCardModalHeaderActionsProps> = React.memo(
	function PatientCardModalHeaderActions({
		isCreateMode,
		mode,
		patientData,
		isChildPatient,
		hideCloseButton = false,
		defaultMoreOpen = false,
		onSetActiveMode,
		onOpenDiplomaModal,
		onOpenPhotoModal,
		onOpenTaxDeductionModal,
		onOpenMedicalRecordStudio,
		onPrintBlankContract,
		onPrintPatientCard,
		onClose,
	}) {
		const [isMoreOpen, setIsMoreOpen] = useState(Boolean(defaultMoreOpen));
		const moreRef = useRef<HTMLDivElement | null>(null);

		useEffect(() => {
			if (!isMoreOpen) return;
			const onDocClick = (e: MouseEvent) => {
				if (moreRef.current && e.target instanceof Node && !moreRef.current.contains(e.target)) {
					setIsMoreOpen(false);
				}
			};
			const onKeyDown = (e: KeyboardEvent) => {
				if (e.key === "Escape") setIsMoreOpen(false);
			};
			document.addEventListener("mousedown", onDocClick);
			document.addEventListener("keydown", onKeyDown);
			return () => {
				document.removeEventListener("mousedown", onDocClick);
				document.removeEventListener("keydown", onKeyDown);
			};
		}, [isMoreOpen]);

		const rawBalanceKopecks =
			typeof patientData.balanceKopecks === "number" && Number.isFinite(patientData.balanceKopecks)
				? Math.trunc(patientData.balanceKopecks)
				: rublesToKopecks(Number(patientData.patientBalanceRub ?? 0));

		return (
			<div className="flex items-center gap-2 shrink-0">
				{!isCreateMode && mode !== "create" && Boolean(patientData.id) && rawBalanceKopecks !== 0 && (
					<span
						data-testid="patient-studio-balance"
						className={`h-6 px-2.5 text-xs font-sans font-semibold tracking-normal text-right tabular-nums whitespace-nowrap rounded-full border inline-flex items-center shrink-0 ${
							rawBalanceKopecks < 0
								? "bg-[var(--danger-soft)] text-[var(--danger-ink)] border-[var(--danger-line)]"
								: "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]"
						}`}
					>
						{formatKopecksHumanRu(rawBalanceKopecks)}
					</span>
				)}

				{!isCreateMode ? (
					<>
						<div className="hidden sm:flex items-center gap-2 shrink-0">
							<CopilotContextActionButton
								variant="secondary"
								size="md"
								label="Ассистент"
								title="Спросить ассистента по карте пациента"
								prompt={
									patientData.id
										? `Подготовь краткую сводку по пациенту ${patientData.fullName?.trim() || "из открытой карты"} (ID: ${patientData.id}): активные планы лечения, ${rawBalanceKopecks !== 0 ? `баланс ${formatKopecksHumanRu(rawBalanceKopecks)}` : "баланс 0 ₽"} и незакрытые этапы.`
										: "Подготовь краткую сводку по пациенту: активные планы, баланс и незакрытые этапы."
								}
								sourceView="patients"
								focusedEntity={{
									kind: "patient",
									id: patientData.id ?? null,
									label: patientData.fullName?.trim() || "Карта пациента",
									summary:
										rawBalanceKopecks !== 0
											? `Баланс: ${formatKopecksHumanRu(rawBalanceKopecks)}`
											: "Баланс: 0 ₽",
								}}
								data-testid="btn-patient-card-ask-copilot"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="btn-patient-open-emr-studio"
								onClick={onOpenMedicalRecordStudio}
								className="h-9 px-3.5 rounded-lg text-sm font-medium gap-2 whitespace-nowrap shrink-0 shadow-xs"
								title="Открыть электронную карту (ЭМК)"
								leftIcon={<ClipboardList className="w-4 h-4 shrink-0" />}
							>
								<span>ЭМК</span>
							</DenteButton>
						</div>

						<div className="relative shrink-0" ref={moreRef}>
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="btn-patient-header-more"
								onClick={() => setIsMoreOpen((prev) => !prev)}
								aria-expanded={isMoreOpen}
								aria-haspopup="menu"
								aria-label="Ещё действия с картой пациента"
								className="h-11 sm:h-9 min-h-[44px] sm:min-h-0 px-2.5 sm:px-3 rounded-xl sm:rounded-lg text-sm font-medium gap-1 sm:gap-1.5 whitespace-nowrap shrink-0"
								title="Дополнительные действия с картой пациента"
								leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0" />}
							>
								<span>Ещё</span>
							</DenteButton>

							{isMoreOpen && (
								<PatientCardMoreMenuItems
									patientData={patientData}
									isChildPatient={isChildPatient}
									showMobileEmrItem
									onCloseMenu={() => setIsMoreOpen(false)}
									onOpenMedicalRecordStudio={onOpenMedicalRecordStudio}
									onPrintPatientCard={onPrintPatientCard}
									onOpenPhotoModal={onOpenPhotoModal}
									onOpenTaxDeductionModal={onOpenTaxDeductionModal}
									onOpenDiplomaModal={onOpenDiplomaModal}
									onClose={onClose}
								/>
							)}
						</div>
					</>
				) : (
					<>
						<DenteButton
							type="button"
							variant="secondary"
							data-testid="patient-creation-print-blank-contract-btn"
							onClick={onPrintBlankContract}
							className="h-11 sm:h-9 min-h-[44px] sm:min-h-0 px-3 sm:px-3.5 rounded-xl sm:rounded-lg text-sm font-medium gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
							title="Распечатать чистый бланк договора"
							aria-label="Распечатать чистый бланк договора"
							leftIcon={<Printer className="w-4 h-4 shrink-0" />}
						>
							<span className="hidden sm:inline">Бланк договора</span>
							<span className="sm:hidden">Договор</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onSetActiveMode("view")}
							className="h-11 sm:h-9 min-h-[44px] sm:min-h-0 px-3.5 rounded-xl sm:rounded-lg text-sm font-medium shrink-0"
						>
							Отмена
						</DenteButton>
					</>
				)}

				{!hideCloseButton && (
					<DenteButton
						type="button"
						variant="secondary"
						data-testid="btn-close-patient-card-modal"
						onClick={onClose}
						className="text-[var(--ink-muted)] hover:text-[var(--ink)] h-11 w-11 sm:h-9 sm:w-9 p-0 rounded-xl sm:rounded-lg shrink-0"
						aria-label="Закрыть окно"
						leftIcon={
							<span data-testid="patient-studio-close-btn" className="inline-flex items-center justify-center">
								<X className="w-4 h-4 shrink-0" />
							</span>
						}
					/>
				)}
			</div>
		);
	},
);

export interface PatientCardModalHeaderProps {
	readonly isCreateMode: boolean;
	readonly mode?: PatientModalMode | undefined;
	readonly patientData: PatientGeneralInfo;
	readonly isChildPatient: boolean;
	readonly isAnySubModalOpen: boolean;
	readonly defaultMoreOpen?: boolean | undefined;
	readonly onSetActiveMode: (mode: PatientModalMode) => void;
	readonly onOpenDiplomaModal: () => void;
	readonly onOpenPhotoModal: () => void;
	readonly onOpenTaxDeductionModal: () => void;
	readonly onOpenMedicalRecordStudio: () => void;
	readonly onPrintBlankContract?: (() => void) | undefined;
	readonly onPrintPatientCard: () => void;
	readonly onClose: () => void;
}

export const PatientCardModalHeader: React.FC<PatientCardModalHeaderProps> = React.memo(
	function PatientCardModalHeader({
		isCreateMode,
		mode,
		patientData,
		isChildPatient,
		isAnySubModalOpen,
		defaultMoreOpen = false,
		onSetActiveMode,
		onOpenDiplomaModal,
		onOpenPhotoModal,
		onOpenTaxDeductionModal,
		onOpenMedicalRecordStudio,
		onPrintBlankContract,
		onPrintPatientCard,
		onClose,
	}) {
		const [isMoreOpen, setIsMoreOpen] = useState(Boolean(defaultMoreOpen));
		const moreRef = useRef<HTMLDivElement | null>(null);

		useEffect(() => {
			if (!isMoreOpen) return;
			const onDocClick = (e: MouseEvent) => {
				if (moreRef.current && e.target instanceof Node && !moreRef.current.contains(e.target)) {
					setIsMoreOpen(false);
				}
			};
			const onKeyDown = (e: KeyboardEvent) => {
				if (e.key === "Escape") setIsMoreOpen(false);
			};
			document.addEventListener("mousedown", onDocClick);
			document.addEventListener("keydown", onKeyDown);
			return () => {
				document.removeEventListener("mousedown", onDocClick);
				document.removeEventListener("keydown", onKeyDown);
			};
		}, [isMoreOpen]);

		const rawBalanceKopecks =
			typeof patientData.balanceKopecks === "number" && Number.isFinite(patientData.balanceKopecks)
				? Math.trunc(patientData.balanceKopecks)
				: rublesToKopecks(Number(patientData.patientBalanceRub ?? 0));

		return (
			<div
				data-testid="patient-card-modal-header"
				className={`flex flex-wrap sm:flex-nowrap items-center justify-between px-4 sm:px-5 min-h-[48px] py-2 sm:py-1.5 border-b border-[var(--line)] bg-[var(--paper)] gap-2 sm:gap-2.5 min-w-0 shrink-0 print:hidden ${
					isAnySubModalOpen ? "max-sm:hidden" : ""
				}`}
			>
				<div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1 order-1">
					<div className="w-8 h-8 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] flex items-center justify-center shrink-0">
						<User className="w-4 h-4 shrink-0" />
					</div>
					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
							<h2
								id="patient-card-modal-title"
								data-testid="patient-card-modal-title"
								className="text-base font-semibold tracking-tight text-[var(--ink)] m-0 leading-tight truncate min-w-0"
								title={
									isCreateMode
										? "Первичная регистрация пациента"
										: patientData.fullName || "Медицинская карта пациента"
								}
							>
								<span data-testid="patient-studio-title">
									{isCreateMode
										? "Первичная регистрация пациента"
										: patientData.fullName || "Медицинская карта пациента"}
								</span>
							</h2>
							{!isCreateMode && mode !== "create" && Boolean(patientData.id) && rawBalanceKopecks !== 0 && (
								<span
									data-testid="patient-studio-balance"
									className={`h-6 px-2.5 text-xs font-sans font-semibold tracking-normal text-right tabular-nums whitespace-nowrap rounded-full border inline-flex items-center shrink-0 ${
										rawBalanceKopecks < 0
											? "bg-[var(--danger-soft)] text-[var(--danger-ink)] border-[var(--danger-line)]"
											: "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]"
									}`}
								>
									{formatKopecksHumanRu(rawBalanceKopecks)}
								</span>
							)}
						</div>
						<div className="text-xs text-[var(--ink-muted)] m-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-tight truncate">
							{isCreateMode ? (
								<span>Быстрое оформление пациента без лишних полей</span>
							) : (
								<>
									{patientData.phone ? (
										<span className="font-mono font-medium text-[var(--ink)] whitespace-nowrap">
											Тел: {formatPhoneDisplay(patientData.phone)}
										</span>
									) : (
										<span>Паспортная карточка и клинический статус</span>
									)}
									{patientData.birthDate && <span className="whitespace-nowrap">• {formatBirthDate(patientData.birthDate)}</span>}
									{(patientData.medicalCardNumber || patientData.cardNumber) && (
										<span className="whitespace-nowrap">
											• Карта: №{patientData.medicalCardNumber || patientData.cardNumber}
										</span>
									)}
								</>
							)}
						</div>
					</div>
				</div>

				{/* Единая кнопка закрытия в DOM: на mobile справа в 1-й строке (order-2), на desktop в правом краю (sm:order-3) */}
				<DenteButton
					type="button"
					variant="secondary"
					data-testid="btn-close-patient-card-modal"
					onClick={onClose}
					className="order-2 sm:order-3 text-[var(--ink-muted)] hover:text-[var(--ink)] h-11 w-11 sm:h-9 sm:w-9 p-0 rounded-xl sm:rounded-lg shrink-0"
					aria-label="Закрыть окно"
					leftIcon={
						<span data-testid="patient-studio-close-btn" className="inline-flex items-center justify-center">
							<X className="w-4 h-4 shrink-0" />
						</span>
					}
				/>

				{/* Шапка действий: Secondary переходы + меню «... Ещё» (единственная Primary CTA — «Сохранить» в футере) */}
				<div className="order-3 sm:order-2 flex items-center gap-2 shrink-0 w-full sm:w-auto">
					{!isCreateMode ? (
						<>
							<CopilotContextActionButton
								variant="secondary"
								size="md"
								label="Ассистент"
								iconOnlyOnMobile
								title="Спросить ассистента по карте пациента"
								prompt={
									patientData.id
										? `Подготовь краткую сводку по пациенту ${patientData.fullName?.trim() || "из открытой карты"} (ID: ${patientData.id}): активные планы лечения, ${rawBalanceKopecks !== 0 ? `баланс ${formatKopecksHumanRu(rawBalanceKopecks)}` : "баланс 0 ₽"} и незакрытые этапы.`
										: "Подготовь краткую сводку по пациенту: активные планы, баланс и незакрытые этапы."
								}
								sourceView="patients"
								focusedEntity={{
									kind: "patient",
									id: patientData.id ?? null,
									label: patientData.fullName?.trim() || "Карта пациента",
									summary:
										rawBalanceKopecks !== 0
											? `Баланс: ${formatKopecksHumanRu(rawBalanceKopecks)}`
											: "Баланс: 0 ₽",
								}}
								data-testid="btn-patient-card-ask-copilot"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="btn-patient-open-emr-studio"
								onClick={onOpenMedicalRecordStudio}
								className="h-11 sm:h-9 min-h-[44px] sm:min-h-0 px-3 sm:px-3.5 rounded-xl sm:rounded-lg text-sm font-medium gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 shadow-xs"
								title="Открыть электронную карту (ЭМК)"
								leftIcon={<ClipboardList className="w-4 h-4 shrink-0" />}
							>
								<span>ЭМК</span>
							</DenteButton>

							<DenteButton
								type="button"
								variant="secondary"
								data-testid="patient-studio-new-btn"
								onClick={() => onSetActiveMode("create")}
								className="h-11 sm:h-9 min-h-[44px] sm:min-h-0 px-3 sm:px-3.5 rounded-xl sm:rounded-lg text-sm font-medium gap-1.5 sm:gap-2 whitespace-nowrap max-sm:flex-1 sm:flex-none shrink-0"
								title="Регистрация нового пациента"
								leftIcon={<Plus className="w-4 h-4 shrink-0" />}
							>
								<span>Новый пациент</span>
							</DenteButton>

							<div className="relative shrink-0" ref={moreRef}>
								<DenteButton
									type="button"
									variant="secondary"
									data-testid="btn-patient-header-more"
									onClick={() => setIsMoreOpen((prev) => !prev)}
									aria-expanded={isMoreOpen}
									aria-haspopup="menu"
									aria-label="Ещё действия с картой пациента"
									className="h-11 sm:h-9 min-h-[44px] sm:min-h-0 px-2.5 sm:px-3 rounded-xl sm:rounded-lg text-sm font-medium gap-1 sm:gap-1.5 whitespace-nowrap shrink-0"
									title="Дополнительные действия с картой пациента"
									leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0" />}
								>
									<span>Ещё</span>
								</DenteButton>

								{isMoreOpen && (
									<PatientCardMoreMenuItems
										patientData={patientData}
										isChildPatient={isChildPatient}
										onCloseMenu={() => setIsMoreOpen(false)}
										onOpenMedicalRecordStudio={onOpenMedicalRecordStudio}
										onPrintPatientCard={onPrintPatientCard}
										onOpenPhotoModal={onOpenPhotoModal}
										onOpenTaxDeductionModal={onOpenTaxDeductionModal}
										onOpenDiplomaModal={onOpenDiplomaModal}
										onClose={onClose}
									/>
								)}
							</div>
						</>
					) : (
						<>
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="patient-creation-print-blank-contract-btn"
								onClick={onPrintBlankContract}
								className="h-11 sm:h-9 min-h-[44px] sm:min-h-0 px-3 sm:px-3.5 rounded-xl sm:rounded-lg text-sm font-medium gap-1.5 sm:gap-2 whitespace-nowrap max-sm:flex-1 sm:flex-none shrink-0"
								title="Распечатать чистый бланк договора"
								aria-label="Распечатать чистый бланк договора"
								leftIcon={<Printer className="w-4 h-4 shrink-0" />}
							>
								<span>Бланк договора</span>
							</DenteButton>

							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => onSetActiveMode("view")}
								className="h-11 sm:h-9 min-h-[44px] sm:min-h-0 px-3.5 rounded-xl sm:rounded-lg text-sm font-medium shrink-0"
							>
								Отмена
							</DenteButton>
						</>
					)}
				</div>
			</div>
		);
	},
);
