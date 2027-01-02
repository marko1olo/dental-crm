import React from "react";
import { type Dashboard, staffRoleSchema } from "@dental/shared";
import { activeStaffUiLocaleState } from "../../i18n/activeLocaleState.js";
import { lazyWithRetry } from "../../lib/lazyWithRetry.js";
import { resolveClinicMode } from "../../lib/clinicCapabilities.js";
import {
	createOfflineFallbackDashboard,
	getCachedClinicDashboard,
	getCachedClinicProfile,
} from "../../services/offline/offlineStorage.js";
import { useAppStore } from "../../store/appStore.js";
import { useSettingsStore } from "../../store/settingsStore.js";
import { ResponsiveModalSurface } from "../../components/ui/ResponsiveModalSurface";
import { buildDoctorPayrollDetailProps } from "../modalOrchestratorHelpers.js";
import { specialtyLabels } from "../../workspaceUiLabels.js";
import type { ModalOrchestratorRenderContext } from "./orchestratorShared.js";

const CashRegisterStudioModal = lazyWithRetry(() =>
	import("../../components/cashbox/CashRegisterStudioModal.js").then((m) => ({
		default: m.CashRegisterStudioModal,
	})),
);
const QuickBookingDrawer = lazyWithRetry(() =>
	import("../../components/schedule/QuickBookingDrawer.js").then((m) => ({
		default: m.QuickBookingDrawer,
	})),
);
const CashShiftClosingModal = lazyWithRetry(() =>
	import("../../components/shift/CashShiftClosingModal.js").then((m) => ({
		default: m.CashShiftClosingModal,
	})),
);
const ShiftStudioModal = lazyWithRetry(() =>
	import("../../components/shift/ShiftStudioModal.js").then((m) => ({
		default: m.ShiftStudioModal,
	})),
);
const DoctorMobileShiftModal = lazyWithRetry(() =>
	import("../../components/doctor-portal/DoctorMobileShiftModal.js").then((m) => ({
		default: m.DoctorMobileShiftModal,
	})),
);
const PatientRecallsHubModal = lazyWithRetry(() =>
	import("../../components/recalls/PatientRecallsHubModal.js").then((m) => ({
		default: m.PatientRecallsHubModal,
	})),
);
const WaitlistMatchesBlock = lazyWithRetry(() =>
	import("../../components/schedule/waitlist/WaitlistMatchesBlock.js").then((m) => ({
		default: m.WaitlistMatchesBlock,
	})),
);
const TomorrowRemindersModal = lazyWithRetry(() =>
	import("../../components/schedule/TomorrowRemindersModal.js").then((m) => ({
		default: m.TomorrowRemindersModal,
	})),
);
const DoctorPayrollStudioModal = lazyWithRetry(() =>
	import("../../components/payroll/DoctorPayrollStudioModal.js").then((m) => ({
		default: m.DoctorPayrollStudioModal,
	})),
);
const PublicBookingWidget = lazyWithRetry(() =>
	import("../../components/booking/PublicBookingWidget.js").then((m) => ({
		default: m.PublicBookingWidget,
	})),
);
const DoctorWalletOverlayModal = lazyWithRetry(() =>
	import("../../components/finance/doctorPayoutWallet/DoctorWalletOverlayModal").then((m) => ({
		default: m.DoctorWalletOverlayModal,
	})),
);

function formatLocalTodayIso(): string {
	return new Intl.DateTimeFormat("en-CA", {
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date());
}

export function resolveTomorrowRemindersDashboard(
	ctx: Pick<
		ModalOrchestratorRenderContext,
		| "dashboard"
		| "bridgedClinicMode"
		| "clinicName"
		| "bridgedStaffUserId"
		| "bridgedStaffFullName"
		| "bridgedStaffRole"
	>,
): Dashboard {
	if (ctx.dashboard) return ctx.dashboard;
	const cached = getCachedClinicDashboard();
	if (cached) return cached;
	const cachedProfile = getCachedClinicProfile();
	const baseProfile =
		cachedProfile && typeof cachedProfile === "object" ? cachedProfile : {};
	const resolvedMode =
		ctx.bridgedClinicMode ??
		resolveClinicMode(Reflect.get(baseProfile, "mode")) ??
		useSettingsStore.getState().clinicMode ??
		undefined;
	const fallbackProfile = {
		...baseProfile,
		...(ctx.clinicName ? { clinicName: ctx.clinicName } : {}),
		...(resolvedMode ? { mode: resolvedMode } : {}),
	};
	const parsedRole = staffRoleSchema.safeParse(ctx.bridgedStaffRole);
	const activeStaffUser =
		ctx.bridgedStaffUserId && ctx.bridgedStaffFullName && parsedRole.success
			? {
					id: ctx.bridgedStaffUserId,
					fullName: ctx.bridgedStaffFullName,
					role: parsedRole.data,
				}
			: undefined;
	return createOfflineFallbackDashboard(fallbackProfile, {
		withDemoData: false,
		...(activeStaffUser ? { activeStaffUser } : {}),
	});
}

export function renderFinanceAndScheduleSurface(
	ctx: ModalOrchestratorRenderContext,
): React.ReactNode {
	const {
		effectiveSurface,
		remountKey,
		resolvedPatientId,
		resolvedPatientName,
		doctorName,
		clinicName,
		dashboard,
		handleClose,
		openSurface,
	} = ctx;

	switch (effectiveSurface.kind) {
		case "cashbox":
			return (
				<CashRegisterStudioModal
					key={`${remountKey}:${effectiveSurface.invoiceId ?? "noinv"}`}
					isOpen={true}
					onClose={handleClose}
					mode={effectiveSurface.mode ?? "studio"}
					initialTab={effectiveSurface.mode === "shift" ? "drawer" : "checkout"}
					totalDueKopecks={effectiveSurface.amountKopecks}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					invoiceId={effectiveSurface.invoiceId}
					doctorFullName={effectiveSurface.doctorName ?? doctorName}
					serviceTitle={effectiveSurface.serviceTitle}
					onSuccess={handleClose}
				/>
			);
		case "quick_booking":
			return (
				<QuickBookingDrawer
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					dashboard={dashboard}
					setDashboard={useAppStore.getState().setDashboard}
					initialSlot={{
						startsAt: effectiveSurface.slotIso ?? new Date().toISOString(),
						durationMinutes: 30,
						...(effectiveSurface.chairId ? { chairId: effectiveSurface.chairId } : {}),
						...(effectiveSurface.doctorId ? { doctorUserId: effectiveSurface.doctorId } : {}),
						...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
						...(resolvedPatientName ? { patientName: resolvedPatientName } : {}),
						...(effectiveSurface.emergency ? { isCitoEmergency: true } : {}),
					}}
				/>
			);
		case "shift_close":
			return (
				<CashShiftClosingModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					cashierFullName={doctorName}
					clinicLegalName={clinicName}
					onShiftClosed={handleClose}
				/>
			);
		case "shift_studio":
			return (
				<ShiftStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialTab={effectiveSurface.mode === "journal" ? "journal" : "current"}
				/>
			);
		case "doctor_mobile_shift": {
			const activeStaff = dashboard?.clinicSettings?.staff;
			const matchedDoctor =
				(effectiveSurface.doctorId
					? activeStaff?.find((member) => member.id === effectiveSurface.doctorId)
					: undefined) ??
				(ctx.bridgedStaffUserId
					? activeStaff?.find((member) => member.id === ctx.bridgedStaffUserId)
					: undefined) ??
				activeStaff?.find(
					(member) =>
						member.active !== false &&
						(member.role === "doctor" || member.role === "head_doctor" || member.role === "owner"),
				);
			const resolvedDoctorId = effectiveSurface.doctorId || matchedDoctor?.id || undefined;
			const primarySpecialty = matchedDoctor?.specialties?.[0];
			const specialtyLabel =
				primarySpecialty && primarySpecialty !== "universal"
					? specialtyLabels[primarySpecialty]
					: undefined;
			const resolvedDoctorSpecialty = specialtyLabel
				? specialtyLabel.charAt(0).toUpperCase() + specialtyLabel.slice(1)
				: undefined;
			return (
				<DoctorMobileShiftModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialDoctorId={resolvedDoctorId}
					initialDoctorName={doctorName}
					initialDoctorSpecialty={resolvedDoctorSpecialty}
					initialShiftDateIso={dashboard?.todayIso || formatLocalTodayIso()}
					rawAppointments={dashboard?.appointments}
					patients={dashboard?.patients}
					chairs={dashboard?.clinicSettings?.chairs}
				/>
			);
		}
		case "recalls":
			return (
				<PatientRecallsHubModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					clinicName={clinicName}
					onBookAppointment={(candidate) => {
						openSurface(
							{
								kind: "quick_booking",
								patientId: candidate.patientId,
								...(candidate.attendingDoctorId
									? { doctorId: candidate.attendingDoctorId }
									: {}),
								...(candidate.dueDate ? { slotIso: `${candidate.dueDate}T10:00:00` } : {}),
							},
							{ pushBack: { kind: "recalls" } },
						);
					}}
				/>
			);
		case "waitlist_matches":
			return (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title="Лист ожидания и свободные окна"
					size="xl"
					testId="waitlist-matches-modal"
				>
					<WaitlistMatchesBlock />
				</ResponsiveModalSurface>
			);
		case "tomorrow_reminders":
			return (
				<TomorrowRemindersModal
					key={remountKey}
					dashboard={resolveTomorrowRemindersDashboard(ctx)}
					isOpen={true}
					onClose={handleClose}
				/>
			);
		case "doctor_payroll":
			return (
				<DoctorPayrollStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					clinicName={clinicName}
				/>
			);
		case "doctor_payroll_detail": {
			const payrollDetail = buildDoctorPayrollDetailProps(effectiveSurface.detail);
			return (
				<DoctorPayrollStudioModal
					key={`${remountKey}:${payrollDetail.initialDoctorId || "detail"}`}
					isOpen={true}
					onClose={handleClose}
					clinicName={clinicName}
					initialDoctorId={payrollDetail.initialDoctorId}
					doctorsList={payrollDetail.doctorsList}
					orders={payrollDetail.orders}
				/>
			);
		}
		case "public_booking":
			return (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title="Онлайн-запись"
					size="xl"
					testId="public-booking-modal"
				>
					<PublicBookingWidget
						compact={false}
						countryCode={activeStaffUiLocaleState.countryCode}
					/>
				</ResponsiveModalSurface>
			);
		case "doctor_wallet":
			return <DoctorWalletOverlayModal key={remountKey} isOpen={true} onClose={handleClose} />;
		default:
			return null;
	}
}
