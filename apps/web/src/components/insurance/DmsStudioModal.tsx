/**
 * DmsStudioModal.tsx — Canonical Master Studio for Russian DMS Insurance, Guarantee Letters & Split Billing.
 *
 * Mandates:
 * - 8e (Doctor & Staff Autonomy: buttons NEVER disabled, instant defaults)
 * - 8n (Solo-Doctor & Small Clinic 1-3 chairs sovereignty: zero bureaucracy)
 * - 8am (Exactly ONE Primary CTA button var(--primary) per visible context)
 * - 8ze / Apple HIG (Touch targets >= 44x44px, native Bottom Sheet on mobile, 0px horizontal scroll)
 * - 8x / 8ap (Human Russian clinical language, zero raw law numbers)
 * - 8b (Healthy sweet spot: modular subcomponents under components/insurance/studio/)
 * - 8be (Zero any / as any, strict types)
 */

import React from "react";
import {
	AlertTriangle,
	Building2,
	Check,
	Clock,
	FileSpreadsheet,
	Split,
	Zap,
} from "lucide-react";
import {
	type DmsBillableItem,
	type PatientPaymentMethod,
	formatKopecksToRub,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { useAppStore } from "../../store/appStore.js";
import { isDemoShowcaseMode } from "../../lib/demoMode.js";
import {
	DmsSplitBillingTab,
	DmsGuaranteeLettersTab,
	DmsRegistryExportTab,
	useDmsStudioState,
} from "./studio/index.js";
import { DenteBadge, DenteButton, DenteSegmented, ResponsiveModalSurface } from "../ui";

export interface DmsStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose?: (() => void) | undefined;
	readonly patient?: {
		id: string;
		fullName: string;
		birthDate?: string | undefined;
		policyNumber?: string | undefined;
		cardNumber?: string | undefined;
	} | undefined;
	readonly initialTab?: ("split" | "policies" | "registry") | undefined;
	readonly billItems?: readonly DmsBillableItem[] | undefined;
	readonly onApplySplitToCashbox?: ((splitData: {
		totalDueRub: number;
		dmsRub: number;
		patientRub: number;
		patientMethod: PatientPaymentMethod;
		patientCashRub?: number | undefined;
		patientCardRub?: number | undefined;
		letterId?: string | undefined;
		letterNumber?: string | undefined;
		insurerName?: string | undefined;
	}) => void) | undefined;
}

const formatDisplayRub = (rub: number): string => formatKopecksToRub(rublesToKopecks(rub));

export const DmsStudioModal: React.FC<DmsStudioModalProps> = ({
	isOpen,
	onClose = () => {},
	patient: propPatient,
	initialTab = "split",
	billItems,
	onApplySplitToCashbox,
}) => {
	const isDemo = isDemoShowcaseMode();
	const patient = propPatient || (isDemo ? { id: "", fullName: "Соколова Анна Викторовна", birthDate: "15.04.1990", policyNumber: "СГЗ-2026-998811" } : { id: "", fullName: "Пациент", birthDate: "", policyNumber: "" });

	const {
		activeTab,
		setActiveTab,
		selectedInsurerId,
		setSelectedInsurerId,
		franchisePercent,
		setFranchisePercent,
		paymentMethod,
		setPaymentMethod,
		mixedCashRubInput,
		setMixedCashRubInput,
		isSplitApproved,
		availableInsurers,
		selectedLetter,
		newLetterNumber,
		setNewLetterNumber,
		newLetterLimitRub,
		setNewLetterLimitRub,
		effectiveBillItems,
		totalBillRub,
		totalDmsCoveredRub,
		totalPatientCoPayRub,
		lineItems,
		letterRemainingLimitRub,
		patientDueRub,
		mixedCardRub,
		registryRecords,
		handleAddLetter,
		handleExportCsv,
		handlePrintAct,
		handleApplySplit,
		handleVerifyServerSplit,
		isVerifyingSplit,
		serverSplitSummary,
		currentInsurerTitle,
		todayYmd,
		triggerReload,
	} = useDmsStudioState({
		isOpen,
		onClose,
		patient,
		initialTab,
		billItems,
		onApplySplitToCashbox,
	});

	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const todayIso = todayDateKeyInTimeZone(resolveValidIanaTimeZone(clinicTimezone, "Europe/Moscow"));
	const letterValidUntil = selectedLetter?.validUntil || selectedLetter?.validTo;
	const isLetterExpired = Boolean(letterValidUntil && letterValidUntil < todayIso);
	const isLetterExhausted =
		selectedLetter?.status === "exhausted" ||
		(Boolean(selectedLetter) &&
			letterRemainingLimitRub !== null &&
			letterRemainingLimitRub <= 0);
	const isLetterCancelled = selectedLetter?.status === "cancelled";

	let badgeTone: "success" | "warning" | "danger" | "neutral" = "success";
	let badgeIcon = <Zap className="w-3.5 h-3.5" strokeWidth={1.75} />;
	let badgeText = "Активен";

	if (isLetterCancelled) {
		badgeTone = "neutral";
		badgeIcon = <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />;
		badgeText = "Отозван";
	} else if (isLetterExhausted) {
		badgeTone = "warning";
		badgeIcon = <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />;
		badgeText = "Исчерпан";
	} else if (isLetterExpired) {
		badgeTone = "danger";
		badgeIcon = <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />;
		badgeText = "Истёк";
	}

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={`ДМС: ${patient.fullName}`}
			subtitle={[
				patient.birthDate ? `Дата рождения: ${patient.birthDate}` : "",
				patient.policyNumber?.trim() ? `Полис: ${patient.policyNumber.trim()}` : "",
			].filter(Boolean).join(" • ")}
			size="xl"
			testId="dms-studio-modal"
			footer={
				<div className="flex flex-wrap items-center justify-between gap-3 w-full">
					<div className="dente-money text-xs text-[var(--ink-muted)] font-sans tabular-nums">
						Итого к сплиту: <strong className="text-[var(--ink)]">{formatDisplayRub(totalBillRub)}</strong> (Страховая: {formatDisplayRub(totalDmsCoveredRub)} • Пациент: {formatDisplayRub(totalPatientCoPayRub)})
					</div>
					<DenteButton
						variant="primary"
						size="md"
						onClick={handleApplySplit}
						className="max-md:w-full"
						leftIcon={<Check className="w-4 h-4" strokeWidth={1.75} />}
					>
						{isSplitApproved ? "Сплит утвержден в кассе" : "Утвердить ДМС-сплит"}
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-4">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<DenteSegmented<"split" | "policies" | "registry">
						ariaLabel="Разделы ДМС"
						value={activeTab}
						onChange={setActiveTab}
						options={[
							{
								value: "split",
								label: "Сплит оплаты",
								shortLabel: "Сплит",
								icon: <Split className="w-4 h-4" strokeWidth={1.75} />,
							},
							{
								value: "policies",
								label: "Гарантийное письмо",
								shortLabel: "Гарантии",
								icon: <Building2 className="w-4 h-4" strokeWidth={1.75} />,
							},
							{
								value: "registry",
								label: "Реестр счетов",
								shortLabel: "Реестр",
								icon: <FileSpreadsheet className="w-4 h-4" strokeWidth={1.75} />,
							},
						]}
					/>
					<DenteBadge tone={badgeTone} icon={badgeIcon}>
						{badgeText}
					</DenteBadge>
				</div>

				<div>
					{activeTab === "split" && (
						<DmsSplitBillingTab
							availableInsurers={availableInsurers}
							selectedInsurerId={selectedInsurerId}
							onSelectInsurerId={setSelectedInsurerId}
							letterRemainingLimitRub={letterRemainingLimitRub}
							franchisePercent={franchisePercent}
							onSelectFranchisePercent={setFranchisePercent}
							effectiveBillItems={effectiveBillItems}
							lineItems={lineItems}
							totalDmsCoveredRub={totalDmsCoveredRub}
							totalPatientCoPayRub={totalPatientCoPayRub}
							paymentMethod={paymentMethod}
							onSelectPaymentMethod={setPaymentMethod}
							mixedCashRubInput={mixedCashRubInput}
							onChangeMixedCashRubInput={setMixedCashRubInput}
							mixedCardRub={mixedCardRub}
							patientDueRub={patientDueRub}
							selectedInsurerTitle={selectedLetter?.insurerName || selectedLetter?.companyName || "страховой компании"}
							formatDisplayRub={formatDisplayRub}
							onVerifyServerSplit={() => void handleVerifyServerSplit()}
							isVerifyingSplit={isVerifyingSplit}
							serverSplitSummary={serverSplitSummary}
						/>
					)}

					{activeTab === "policies" && (
						<DmsGuaranteeLettersTab
							availableInsurers={availableInsurers}
							selectedInsurerId={selectedInsurerId}
							onSelectInsurerId={setSelectedInsurerId}
							newLetterNumber={newLetterNumber}
							onChangeNewLetterNumber={setNewLetterNumber}
							newLetterLimitRub={newLetterLimitRub}
							onChangeNewLetterLimitRub={setNewLetterLimitRub}
							onAddLetter={handleAddLetter}
							patientId={patient.id}
							patientFullName={patient.fullName}
							patientPolicyNumber={patient.policyNumber}
							selectedInsurerTitle={currentInsurerTitle}
							selectedLetter={selectedLetter}
							onLetterMutated={triggerReload}
						/>
					)}

					{activeTab === "registry" && (
						<DmsRegistryExportTab
							registryRecords={registryRecords}
							onExportCsv={handleExportCsv}
							onPrintAct={handlePrintAct}
							formatDisplayRub={formatDisplayRub}
							insurerKey={selectedInsurerId}
							insurerName={selectedLetter?.insurerName || selectedLetter?.companyName || currentInsurerTitle}
							todayYmd={todayYmd}
						/>
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

DmsStudioModal.displayName = "DmsStudioModal";
export default DmsStudioModal;
