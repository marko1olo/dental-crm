/**
 * DENTE POCKET CLINIC — Кабинет пациента в Telegram WebApp (Фасад <= 120 строк).
 */
import React, { memo } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import "./telegramMiniApp.css";
import {
	CabinetBottomNav,
	CabinetHeader,
	CabinetTaxSheet,
	type PatientAppointment,
	type PatientImagingScan,
	type TelegramCabinetTab,
	type TelegramPatientPortalCabinetProps,
	useTelegramPortalCabinet,
} from "./cabinet";
import { CabinetTabContent } from "./cabinet/CabinetTabContent";

export type { PatientAppointment, PatientImagingScan, TelegramCabinetTab, TelegramPatientPortalCabinetProps };

export const TelegramPatientPortalCabinet: React.FC<TelegramPatientPortalCabinetProps> = memo((props) => {
	const c = useTelegramPortalCabinet(props);

	return (
		<div className="tg-app-container tg-cabinet-root">
			<CabinetHeader
				bonusBalance={c.bonusBalance}
				familyMembers={c.familyMembers}
				activeFamilyMemberId={c.activeFamilyMemberId}
				onSelectFamilyMember={(id) => { c.setActiveFamilyMemberId(id); c.triggerHaptic("light"); }}
				onOpenFinance={() => { c.setActiveTab("finance"); c.triggerHaptic("light"); }}
			/>

			{c.sessionLoadError && (
				<div
					className="mx-4 mt-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-2.5 flex items-center justify-between gap-2.5"
					role="alert"
					data-testid="tg-cabinet-session-error"
				>
					<div className="flex items-center gap-2 text-xs text-[var(--ink)] min-w-0">
						<AlertTriangle className="w-4 h-4 text-[var(--danger)] shrink-0" />
						<span className="truncate">{c.sessionLoadError}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={c.retryLoadSession}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						data-testid="tg-cabinet-retry-btn"
					>
						Повторить
					</DenteButton>
				</div>
			)}

			<CabinetTabContent c={c} />

			<CabinetTaxSheet
				isOpen={c.isTaxSheetOpen}
				onClose={() => c.setIsTaxSheetOpen(false)}
				taxYear={c.taxYear}
				onChangeTaxYear={c.setTaxYear}
				payerType={c.payerType}
				onChangePayerType={c.setPayerType}
				payerFullName={c.payerFullName}
				onChangePayerFullName={c.setPayerFullName}
				payerInn={c.payerInn}
				onChangePayerInn={c.setPayerInn}
				payerPassport={c.payerPassport}
				onChangePayerPassport={c.setPayerPassport}
				serviceCode={c.serviceCode}
				onChangeServiceCode={c.setServiceCode}
				isTaxCertGenerated={c.isTaxCertGenerated}
				onGenerateCert={() => c.setIsTaxCertGenerated(true)}
				onResetCert={() => c.setIsTaxCertGenerated(false)}
				calculatedDeduction={c.calculatedDeduction}
				totalYearExpense={c.totalYearExpense}
				taxCopiedNotice={c.taxCopiedNotice}
				clinicName={c.clinicName}
				clinicInn={c.clinicInn}
				clinicKpp={c.clinicKpp}
				clinicLicense={c.clinicLicense}
				certificateNumber={c.certificateNumber}
				issueDate={c.issueDate}
				clinicTimezone={c.clinicTimezone}
				onDownloadTaxCert={c.handleDownloadTaxCert}
				onTriggerHaptic={c.triggerHaptic}
			/>

			<CabinetBottomNav
				activeTab={c.activeTab}
				onSelectTab={(t) => { c.setActiveTab(t); c.triggerHaptic("light"); }}
				toothComplaintsCount={c.toothComplaints?.length ?? 0}
			/>
		</div>
	);
});

TelegramPatientPortalCabinet.displayName = "TelegramPatientPortalCabinet";
