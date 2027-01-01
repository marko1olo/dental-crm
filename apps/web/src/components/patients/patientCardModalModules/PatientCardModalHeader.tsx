/**
 * apps/web/src/components/patients/patientCardModalModules/PatientCardModalHeader.tsx
 * Header toolbar and patient status header for PatientCardModal.
 * Mandate 8b: decomposed modular component <= 200 lines.
 */

import React, { useEffect, useState } from "react";
import {
	Award, CalendarCheck, Camera, ChevronDown, ClipboardList, ExternalLink,
	FileCheck, MoreHorizontal, Plus, Printer, User, X,
} from "lucide-react";
import { formatKopecksHumanRu } from "@dental/shared";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import { formatBirthDate } from "../../../utils/dateUtils";
import { showToast } from "../../GlobalToast";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { DenteButton, DenteDropdownMenu, type DenteDropdownMenuItem } from "../../ui";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";
import { formatPhoneDisplay } from "../patientCatalogData";
import type { PatientGeneralInfo } from "../tabs/PatientGeneralInfoTab";
import type { PatientModalMode } from "./patientCardModalTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

interface PatientCardMoreMenuBuilderParams {
	readonly patientData: PatientGeneralInfo;
	readonly isChildPatient: boolean;
	readonly showMobileEmrItem: boolean;
	readonly onOpenMedicalRecordStudio: () => void;
	readonly onPrintPatientCard: () => void;
	readonly onOpenPhotoModal: () => void;
	readonly onOpenTaxDeductionModal: () => void;
	readonly onOpenDiplomaModal: () => void;
	readonly onClose: () => void;
}

function handleOpenTaxDeductionGuarded(
	patientData: PatientGeneralInfo,
	onOpenTaxDeductionModal: () => void,
): void {
	if (
		patientData.fullName?.startsWith("UUID_ANON") ||
		patientData.fullName?.toLowerCase().includes("аноним")
	) {
		showToast(
			"Справку для налогового вычета нельзя оформить на анонимного пациента — сначала укажите паспортные данные.",
			"error",
			5000,
		);
		return;
	}
	onOpenTaxDeductionModal();
}

export function buildPatientCardMoreMenuItems({
	patientData,
	isChildPatient,
	showMobileEmrItem,
	onOpenMedicalRecordStudio,
	onPrintPatientCard,
	onOpenPhotoModal,
	onOpenTaxDeductionModal,
	onOpenDiplomaModal,
	onClose,
}: PatientCardMoreMenuBuilderParams): DenteDropdownMenuItem[] {
	const items: DenteDropdownMenuItem[] = [];

	if (showMobileEmrItem) {
		items.push({
			id: "medical-record",
			label: "Медкарта приёма",
			icon: <ClipboardList className="w-4 h-4 shrink-0" />,
			onSelect: onOpenMedicalRecordStudio,
		});
	}

	items.push(
		{
			id: "print-card",
			label: "Печать карты",
			testId: "btn-print-patient-card",
			icon: <Printer className="w-4 h-4 shrink-0" />,
			onSelect: onPrintPatientCard,
		},
		{
			id: "recalls-hub",
			label: "Профосмотры",
			testId: "btn-patient-recalls-hub",
			icon: <CalendarCheck className="w-4 h-4 shrink-0" />,
			onSelect: () => emitClinicEvent("patient:open-recalls-hub", { patientId: patientData.id }),
		},
		{
			id: "photo-protocol",
			label: "Фотопротокол",
			testId: "btn-patient-photo-protocol",
			icon: <Camera className="w-4 h-4 shrink-0" />,
			onSelect: onOpenPhotoModal,
		},
		{
			id: "tax-deduction",
			label: "Справка для вычета (13%)",
			testId: "btn-patient-tax-deduction",
			icon: <FileCheck className="w-4 h-4 shrink-0" />,
			onSelect: () => handleOpenTaxDeductionGuarded(patientData, onOpenTaxDeductionModal),
		},
	);

	if (isChildPatient) {
		items.push({
			id: "bravery-diploma",
			label: "Диплом за храбрость",
			testId: "btn-patient-card-diploma",
			icon: <Award className="w-4 h-4 shrink-0" />,
			onSelect: onOpenDiplomaModal,
		});
	}

	if (patientData.id) {
		items.push({
			id: "open-patient-workspace",
			label: "Открыть в «Пациентах»",
			testId: "btn-open-patient-workspace",
			dividerBefore: true,
			icon: <ExternalLink className="w-4 h-4 shrink-0" />,
			onSelect: () => {
				usePatientStore.getState().setSelectedPatientId(patientData.id ?? null);
				useAppStore.getState().setCurrentView("patients");
				onClose();
			},
		});
	}

	return items;
}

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
	const items = buildPatientCardMoreMenuItems({
		patientData,
		isChildPatient,
		showMobileEmrItem,
		onOpenMedicalRecordStudio,
		onPrintPatientCard,
		onOpenPhotoModal,
		onOpenTaxDeductionModal,
		onOpenDiplomaModal,
		onClose,
	});

	return (
		<div
			role="menu"
			className="w-60 rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] shadow-xl py-1.5 text-sm text-[var(--ink)]"
		>
			{items.map((item) => (
				<React.Fragment key={item.id}>
					{item.dividerBefore ? (
						<div role="separator" className="my-1 border-t border-[var(--line-subtle)]" />
					) : null}
					<DenteButton
						type="button"
						variant="ghost"
						role="menuitem"
						data-testid={item.testId}
						onClick={() => {
							onCloseMenu();
							item.onSelect();
						}}
						className={`${item.id === "medical-record" ? "sm:hidden " : ""}w-full min-h-[44px] md:min-h-[36px] px-3.5 justify-start text-left gap-2.5 rounded-none`}
						leftIcon={item.icon}
					>
						<span>{item.label}</span>
					</DenteButton>
				</React.Fragment>
			))}
		</div>
	);
};

interface PatientCardMoreMenuControlProps {
	readonly patientData: PatientGeneralInfo;
	readonly isChildPatient: boolean;
	readonly showMobileEmrItem?: boolean | undefined;
	readonly defaultMoreOpen: boolean;
	readonly onOpenMedicalRecordStudio: () => void;
	readonly onPrintPatientCard: () => void;
	readonly onOpenPhotoModal: () => void;
	readonly onOpenTaxDeductionModal: () => void;
	readonly onOpenDiplomaModal: () => void;
	readonly onClose: () => void;
}

const PatientCardMoreMenuControl: React.FC<PatientCardMoreMenuControlProps> = ({
	patientData,
	isChildPatient,
	showMobileEmrItem = false,
	defaultMoreOpen,
	onOpenMedicalRecordStudio,
	onPrintPatientCard,
	onOpenPhotoModal,
	onOpenTaxDeductionModal,
	onOpenDiplomaModal,
	onClose,
}) => {
	const [isMoreOpen, setIsMoreOpen] = useState(Boolean(defaultMoreOpen));
	const [isNarrowMobile, setIsNarrowMobile] = useState(() =>
		typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia("(max-width: 639.98px)").matches
			: true,
	);

	useEffect(() => {
		if (!showMobileEmrItem || typeof window === "undefined" || typeof window.matchMedia !== "function") {
			return;
		}
		const mql = window.matchMedia("(max-width: 639.98px)");
		const syncMatch = () => setIsNarrowMobile(mql.matches);
		syncMatch();
		mql.addEventListener("change", syncMatch);
		return () => mql.removeEventListener("change", syncMatch);
	}, [showMobileEmrItem]);

	const triggerButton = (
		<DenteButton
			type="button"
			variant="secondary"
			data-testid="btn-patient-header-more"
			aria-expanded={isMoreOpen}
			aria-haspopup="menu"
			aria-label="Ещё действия с картой пациента"
			className="h-11 md:h-9 min-h-[44px] md:min-h-0 max-sm:w-11 max-sm:min-w-[44px] max-sm:px-0 max-sm:gap-0 px-2.5 md:px-3 rounded-xl md:rounded-lg text-sm font-medium gap-1 sm:gap-1.5 whitespace-nowrap shrink-0"
			title="Дополнительные действия с картой пациента"
			rightIcon={<ChevronDown className="hidden sm:inline w-4 h-4 shrink-0" />}
		>
			<MoreHorizontal className="sm:hidden w-4 h-4 shrink-0" aria-hidden="true" />
			<span className="hidden sm:inline">Ещё</span>
		</DenteButton>
	);

	if (typeof document === "undefined") {
		return (
			<div className="relative shrink-0">
				{triggerButton}
				{isMoreOpen && (
					<PatientCardMoreMenuItems
						patientData={patientData}
						isChildPatient={isChildPatient}
						showMobileEmrItem={showMobileEmrItem}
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
		);
	}

	const items = buildPatientCardMoreMenuItems({
		patientData,
		isChildPatient,
		showMobileEmrItem: showMobileEmrItem && isNarrowMobile,
		onOpenMedicalRecordStudio,
		onPrintPatientCard,
		onOpenPhotoModal,
		onOpenTaxDeductionModal,
		onOpenDiplomaModal,
		onClose,
	});

	return (
		<DenteDropdownMenu
			align="end"
			title="Действия с картой"
			open={isMoreOpen}
			onOpenChange={setIsMoreOpen}
			testId="patient-card-header-more-menu"
			className="w-60"
			trigger={triggerButton}
			items={items}
		/>
	);
};

/**
 * Parses patient balance into integer kopecks without silent `Number(...)` NaN corruption.
 * Returns `null` when balance is absent or malformed so UI never displays `NaN ₽`.
 */
export function resolveHeaderBalanceKopecks(patientData: PatientGeneralInfo): number | null {
	if (typeof patientData.balanceKopecks === "number" && Number.isFinite(patientData.balanceKopecks)) {
		return Math.trunc(patientData.balanceKopecks);
	}
	return parseStrictRublesToKopecks(patientData.patientBalanceRub);
}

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
		const rawBalanceKopecks = resolveHeaderBalanceKopecks(patientData);
		const balanceSummaryText =
			rawBalanceKopecks !== null && rawBalanceKopecks !== 0
				? `баланс ${formatKopecksHumanRu(rawBalanceKopecks)}`
				: rawBalanceKopecks === 0
					? "баланс 0 ₽"
					: "баланс не указан";

		return (
			<div className="flex items-center gap-2 max-sm:pl-2 shrink-0">
				{!isCreateMode && mode !== "create" && Boolean(patientData.id) && rawBalanceKopecks !== null && rawBalanceKopecks !== 0 && (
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
										? `Подготовь краткую сводку по пациенту ${patientData.fullName?.trim() || "из открытой карты"} (ID: ${patientData.id}): активные планы лечения, ${balanceSummaryText} и незакрытые этапы.`
										: "Подготовь краткую сводку по пациенту: активные планы, баланс и незакрытые этапы."
								}
								sourceView="patients"
								focusedEntity={{
									kind: "patient",
									id: patientData.id ?? null,
									label: patientData.fullName?.trim() || "Карта пациента",
									summary:
										rawBalanceKopecks !== null && rawBalanceKopecks !== 0
											? `Баланс: ${formatKopecksHumanRu(rawBalanceKopecks)}`
											: rawBalanceKopecks === 0
												? "Баланс: 0 ₽"
												: "Баланс: не указан",
								}}
								data-testid="btn-patient-card-ask-copilot"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="btn-patient-open-emr-studio"
								onClick={onOpenMedicalRecordStudio}
								className="h-9 px-3.5 rounded-lg text-sm font-medium gap-2 whitespace-nowrap shrink-0 shadow-xs"
								title="Открыть медкарту приёма"
								leftIcon={<ClipboardList className="w-4 h-4 shrink-0" />}
							>
								<span>Медкарта</span>
							</DenteButton>
						</div>

						<PatientCardMoreMenuControl
							patientData={patientData}
							isChildPatient={isChildPatient}
							showMobileEmrItem
							defaultMoreOpen={defaultMoreOpen}
							onOpenMedicalRecordStudio={onOpenMedicalRecordStudio}
							onPrintPatientCard={onPrintPatientCard}
							onOpenPhotoModal={onOpenPhotoModal}
							onOpenTaxDeductionModal={onOpenTaxDeductionModal}
							onOpenDiplomaModal={onOpenDiplomaModal}
							onClose={onClose}
						/>
					</>
				) : (
					<>
						<DenteButton
							type="button"
							variant="secondary"
							data-testid="patient-creation-print-blank-contract-btn"
							onClick={onPrintBlankContract}
							className="h-11 md:h-9 min-h-[44px] md:min-h-0 px-3 md:px-3.5 rounded-xl md:rounded-lg text-sm font-medium gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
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
							className="h-11 md:h-9 min-h-[44px] md:min-h-0 px-3.5 rounded-xl md:rounded-lg text-sm font-medium shrink-0"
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
						className="text-[var(--ink-muted)] hover:text-[var(--ink)] h-11 w-11 md:h-9 md:w-9 p-0 rounded-xl md:rounded-lg shrink-0"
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
		const rawBalanceKopecks = resolveHeaderBalanceKopecks(patientData);
		const balanceSummaryText =
			rawBalanceKopecks !== null && rawBalanceKopecks !== 0
				? `баланс ${formatKopecksHumanRu(rawBalanceKopecks)}`
				: rawBalanceKopecks === 0
					? "баланс 0 ₽"
					: "баланс не указан";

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
							{!isCreateMode && mode !== "create" && Boolean(patientData.id) && rawBalanceKopecks !== null && rawBalanceKopecks !== 0 && (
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
					className="order-2 sm:order-3 text-[var(--ink-muted)] hover:text-[var(--ink)] h-11 w-11 md:h-9 md:w-9 p-0 rounded-xl md:rounded-lg shrink-0"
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
										? `Подготовь краткую сводку по пациенту ${patientData.fullName?.trim() || "из открытой карты"} (ID: ${patientData.id}): активные планы лечения, ${balanceSummaryText} и незакрытые этапы.`
										: "Подготовь краткую сводку по пациенту: активные планы, баланс и незакрытые этапы."
								}
								sourceView="patients"
								focusedEntity={{
									kind: "patient",
									id: patientData.id ?? null,
									label: patientData.fullName?.trim() || "Карта пациента",
									summary:
										rawBalanceKopecks !== null && rawBalanceKopecks !== 0
											? `Баланс: ${formatKopecksHumanRu(rawBalanceKopecks)}`
											: rawBalanceKopecks === 0
												? "Баланс: 0 ₽"
												: "Баланс: не указан",
								}}
								data-testid="btn-patient-card-ask-copilot"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="btn-patient-open-emr-studio"
								onClick={onOpenMedicalRecordStudio}
								className="h-11 md:h-9 min-h-[44px] md:min-h-0 px-3 md:px-3.5 rounded-xl md:rounded-lg text-sm font-medium gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 shadow-xs"
								title="Открыть медкарту приёма"
								leftIcon={<ClipboardList className="w-4 h-4 shrink-0" />}
							>
								<span>Медкарта</span>
							</DenteButton>

							<DenteButton
								type="button"
								variant="secondary"
								data-testid="patient-studio-new-btn"
								onClick={() => onSetActiveMode("create")}
								className="h-11 md:h-9 min-h-[44px] md:min-h-0 px-3 md:px-3.5 rounded-xl md:rounded-lg text-sm font-medium gap-1.5 sm:gap-2 whitespace-nowrap max-sm:flex-1 sm:flex-none shrink-0"
								title="Регистрация нового пациента"
								leftIcon={<Plus className="w-4 h-4 shrink-0" />}
							>
								<span>Новый пациент</span>
							</DenteButton>

							<PatientCardMoreMenuControl
								patientData={patientData}
								isChildPatient={isChildPatient}
								defaultMoreOpen={defaultMoreOpen}
								onOpenMedicalRecordStudio={onOpenMedicalRecordStudio}
								onPrintPatientCard={onPrintPatientCard}
								onOpenPhotoModal={onOpenPhotoModal}
								onOpenTaxDeductionModal={onOpenTaxDeductionModal}
								onOpenDiplomaModal={onOpenDiplomaModal}
								onClose={onClose}
							/>
						</>
					) : (
						<>
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="patient-creation-print-blank-contract-btn"
								onClick={onPrintBlankContract}
								className="h-11 md:h-9 min-h-[44px] md:min-h-0 px-3 md:px-3.5 rounded-xl md:rounded-lg text-sm font-medium gap-1.5 sm:gap-2 whitespace-nowrap max-sm:flex-1 sm:flex-none shrink-0"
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
								className="h-11 md:h-9 min-h-[44px] md:min-h-0 px-3.5 rounded-xl md:rounded-lg text-sm font-medium shrink-0"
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
