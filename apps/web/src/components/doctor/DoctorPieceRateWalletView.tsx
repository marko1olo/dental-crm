/**
 * DoctorPieceRateWalletView.tsx — Экран сдельной оплаты труда врача.
 */

import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { todayDateKeyInTimeZone, type IdentSalaryModel } from "@dental/shared";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useClinicCapabilities } from "../../hooks/useClinicCapabilities";
import { extractStaffTokenClaims } from "../../lib/denteRequestHeaders";
import { readDenteStaffToken } from "../../lib/safeLocalStorage";
import { DenteButton } from "../ui";
import {
	type DoctorPieceRateWalletViewProps,
	pluralizeRu,
	WalletKpiLedger,
	WalletAdjustmentsSection,
	SpecialtyBreakdownSection,
	ManipulationsTableView,
	ReconciliationModal,
} from "./pieceRateWallet/index.js";
import { useDoctorWalletLogic } from "./pieceRateWallet/useDoctorWalletLogic.js";
import { DoctorWalletHeader } from "./pieceRateWallet/DoctorWalletHeader.js";
import { DoctorWalletFooterActions } from "./pieceRateWallet/DoctorWalletFooterActions.js";
import "./doctorPieceRateWallet.css";

export { pluralizeRu };
export type { DoctorPieceRateWalletViewProps };

const PAYROLL_READ_ALL_ROLES = new Set<string>([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
]);

/**
 * Matches backend `requirePayoutAccess`: roles without `payroll.read` (`scope: "own"`)
 * always query their own staffToken `userId` to prevent `403 PermissionDenied` on stale/foreign IDs.
 */
export function resolveEffectiveWalletDoctorId(params: {
	readonly requestedDoctorId: string;
	readonly staffToken?: string | null | undefined;
}): string {
	const claims = extractStaffTokenClaims(params.staffToken);
	if (claims.role && !PAYROLL_READ_ALL_ROLES.has(claims.role) && claims.userId) {
		return claims.userId;
	}
	return params.requestedDoctorId;
}

export const DoctorPieceRateWalletView: React.FC<
	DoctorPieceRateWalletViewProps
> = ({
	doctorId = "",
	doctorName = "",
	doctorSpecialty = "",
	shiftDateIso = todayDateKeyInTimeZone(),
	clinicTimezone,
	embeddedInModal = false,
	footerHost = null,
	reconcileBridgeRef,
	onReconciliationOpenChange,
	onReconciliationStateChange,
	onClose,
	onPrintPayslip,
}) => {
	const { isSoloDoctor } = useClinicCapabilities();
	const effectiveDoctorId = resolveEffectiveWalletDoctorId({
		requestedDoctorId: doctorId,
		staffToken: readDenteStaffToken(),
	});
	const logic = useDoctorWalletLogic(
		effectiveDoctorId,
		shiftDateIso,
		onPrintPayslip,
		clinicTimezone,
	);

	if (reconcileBridgeRef) {
		reconcileBridgeRef.current = {
			close: () => logic.setIsReconciliationModalOpen(false),
			confirm: () => void logic.handleConfirmReconciliation(),
		};
	}

	useEffect(() => {
		onReconciliationOpenChange?.(logic.isReconciliationModalOpen);
		onReconciliationStateChange?.({
			isOpen: logic.isReconciliationModalOpen,
			selectedDate: logic.selectedDate,
			data: logic.data,
		});
	}, [
		logic.isReconciliationModalOpen,
		logic.selectedDate,
		logic.data,
		onReconciliationOpenChange,
		onReconciliationStateChange,
	]);

	if (!effectiveDoctorId) {
		return (
			<div
				className="doctor-piece-rate-container"
				data-testid="doctor-piece-rate-wallet-view"
				role="region"
				aria-label="Сдельная оплата труда врача"
			>
				{!embeddedInModal ? (
					<div className="dpr-mobile-drag-handle-bar" aria-hidden="true">
						<span className="dpr-mobile-drag-pill" />
					</div>
				) : null}
				<DoctorWalletHeader
					doctorName={doctorName}
					doctorSpecialty={doctorSpecialty}
					selectedDate={shiftDateIso}
					activePeriodFilter="today"
					isLoading={false}
					isSoloDoctor={isSoloDoctor}
					embeddedInModal={embeddedInModal}
					onClose={onClose}
					onSelectToday={() => {}}
					onSelectYesterday={() => {}}
					onDateChange={() => {}}
					onRefresh={() => {}}
				/>
				<div className="p-12 text-center text-[var(--ink-muted)]">
					<AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-50" />
					<div className="font-semibold text-sm">Врач не выбран</div>
					<div className="text-xs opacity-80 mt-1">
						Выберите врача для просмотра расчётного листа выработки
					</div>
				</div>
			</div>
		);
	}

	return (
		<div
			className="doctor-piece-rate-container"
			data-testid="doctor-piece-rate-wallet-view"
			role="region"
			aria-label="Сдельная оплата труда врача"
		>
			{!embeddedInModal ? (
				<div className="dpr-mobile-drag-handle-bar" aria-hidden="true">
					<span className="dpr-mobile-drag-pill" />
				</div>
			) : null}

			{!(embeddedInModal && logic.isReconciliationModalOpen) ? (
				<DoctorWalletHeader
					doctorName={logic.data?.doctorName || doctorName}
					doctorSpecialty={logic.data?.doctorSpecialty || doctorSpecialty}
					selectedDate={logic.selectedDate}
					activePeriodFilter={logic.activePeriodFilter}
					isLoading={logic.isLoading}
					isSoloDoctor={isSoloDoctor}
					embeddedInModal={embeddedInModal}
					identSalaryModel={logic.identSalaryModel}
					onIdentSalaryModelChange={(m: IdentSalaryModel) =>
						logic.setIdentSalaryModel(m)
					}
					onClose={onClose}
					onSelectToday={logic.handleSelectToday}
					onSelectYesterday={logic.handleSelectYesterday}
					onDateChange={(d) => {
						logic.setSelectedDate(d);
						logic.setActivePeriodFilter("custom");
					}}
					onRefresh={() => void logic.fetchEarnings(logic.selectedDate)}
				/>
			) : null}

			{logic.isLoading && !logic.data ? (
				<div className="p-12 text-center text-[var(--ink-muted)]">
					<RefreshCw className="w-8 h-8 mx-auto mb-3 animate-spin text-[var(--primary-text)]" />
					<div className="font-semibold text-sm">
						Сверяем выполненные услуги и лабораторные наряды
					</div>
				</div>
			) : null}

			{logic.error && !logic.data ? (
				<div className="p-8 text-center text-[var(--bad-fg)]">
					<AlertCircle className="w-8 h-8 mx-auto mb-2" />
					<div className="font-semibold text-sm mb-1">
						Ошибка загрузки начислений
					</div>
					<div className="text-xs opacity-80 mb-4">{logic.error}</div>
					<DenteButton
						variant="primary"
						size="md"
						onClick={() => void logic.fetchEarnings(logic.selectedDate)}
						clinicalAutonomy
						className="mx-auto"
					>
						Повторить попытку
					</DenteButton>
				</div>
			) : null}

			{logic.data ? (
				<>
					<WalletKpiLedger
						data={logic.data}
						isReconciledConfirmed={logic.isReconciledConfirmed}
						isSoloDoctor={isSoloDoctor}
					/>
					<WalletAdjustmentsSection
						data={logic.data}
						isSoloDoctor={isSoloDoctor}
					/>
					<SpecialtyBreakdownSection
						specialtyBreakdown={logic.data.specialtyBreakdown}
						isSoloDoctor={isSoloDoctor}
					/>
					<ManipulationsTableView
						appointments={logic.data.appointments}
						clinicTimezone={logic.clinicTimezone}
						isSoloDoctor={isSoloDoctor}
					/>
					{footerHost && typeof document !== "undefined" ? (
						createPortal(
							<DoctorWalletFooterActions
								isSoloDoctor={isSoloDoctor}
								inModalFooter={true}
								onReconcile={() => logic.setIsReconciliationModalOpen(true)}
								onPrintSlip={logic.handlePrintSlip}
								onClose={onClose}
							/>,
							footerHost,
						)
					) : (
						<DoctorWalletFooterActions
							isSoloDoctor={isSoloDoctor}
							onReconcile={() => logic.setIsReconciliationModalOpen(true)}
							onPrintSlip={logic.handlePrintSlip}
							onClose={onClose}
						/>
					)}
				</>
			) : null}

			{!isSoloDoctor && !embeddedInModal ? (
				<ReconciliationModal
					isOpen={logic.isReconciliationModalOpen}
					selectedDate={logic.selectedDate}
					data={logic.data}
					embeddedInModal={false}
					onClose={() => logic.setIsReconciliationModalOpen(false)}
					onConfirm={() => void logic.handleConfirmReconciliation()}
				/>
			) : null}
		</div>
	);
};

export default DoctorPieceRateWalletView;
