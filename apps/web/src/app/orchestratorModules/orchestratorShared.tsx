import React from "react";
import { UserCheck, Users } from "lucide-react";
import type { ClinicMode, Dashboard } from "@dental/shared";
import type { ToothData, ToothState } from "../../components/odontogram/ToothChart.js";
import type { ImagingStudy } from "../../components/imaging/types.js";
import { normalizeToothState } from "../../components/treatment-plans/tierStages/toothStateHelpers.js";
import { resolveExportStudy } from "../modalOrchestratorHelpers.js";
import {
	DenteButton,
	ResponsiveModalSurface,
} from "../../components/ui/index.js";
import { navigateClinicHash } from "../../router/hashRouteBus.js";
import type { BridgedAppSession } from "../../store/appSessionBridgeStore.js";
import { useAppStore } from "../../store/appStore.js";
import type {
	LoyaltyModalContext,
	OpenModalOptions,
	OrchestratedModalSurface,
} from "../../store/modalOrchestratorStore.js";

export const PATIENT_BOUND_STUDIOS = new Set<OrchestratedModalSurface["kind"]>([
	"emr_record",
	"odontogram_fullscreen",
	"perio",
	"endo",
	"surgery",
	"orthopedics",
	"orthodontics",
	"hygiene",
	"warranty",
	"prescriptions",
	"loyalty",
]);

export interface ModalOrchestratorRenderContext {
	readonly effectiveSurface: OrchestratedModalSurface;
	readonly remountKey: string;
	readonly resolvedPatientId: string | undefined;
	readonly resolvedPatient: NonNullable<Dashboard["patients"]>[number] | undefined;
	readonly resolvedPatientName: string | undefined;
	readonly doctorName: string;
	readonly clinicName: string;
	readonly activeToothNumber: number | null;
	readonly resolvedToothNum: number;
	readonly reactiveToothData: ToothData;
	readonly exportStudy: ImagingStudy | undefined;
	readonly dashboard: Dashboard | null;
	readonly backStackCount: number;
	readonly loyaltyPayload: LoyaltyModalContext | null;
	readonly bridgedStaffUserId: string | null;
	readonly bridgedStaffRole: string | undefined;
	readonly bridgedClinicMode: ClinicMode | undefined;
	readonly bridgedStaffFullName: string | undefined;
	readonly handleClose: () => void;
	readonly openSurface: (surface: OrchestratedModalSurface, options?: OpenModalOptions) => void;
}

export interface ResolveOrchestratorMetadataInput {
	readonly effectiveSurface: OrchestratedModalSurface;
	readonly selectedPatientId: string | null;
	readonly appActivePatientId: string | null;
	readonly dashboard: Dashboard | null;
	readonly patientCoreFullName: string | undefined;
	readonly remotePatient?: { readonly id: string; readonly fullName?: string | null | undefined } | null | undefined;
	readonly bridgedDoctorFullName: string | undefined;
	readonly activeDoctorName: string | null | undefined;
	readonly brandingClinicName: string | undefined;
	readonly selectedImagingStudyId: string | null;
	readonly activeToothNumber: number | null;
}

export function resolveOrchestratorMetadata(input: ResolveOrchestratorMetadataInput) {
	const surfacePatientId =
		"patientId" in input.effectiveSurface && typeof input.effectiveSurface.patientId === "string"
			? input.effectiveSurface.patientId
			: undefined;
	const resolvedPatientId =
		surfacePatientId ||
		input.selectedPatientId ||
		input.appActivePatientId ||
		input.dashboard?.activeVisit?.patientId ||
		undefined;
	const resolvedPatient = resolvedPatientId
		? input.dashboard?.patients?.find((p) => p.id === resolvedPatientId)
		: undefined;
	const matchingRemotePatientName =
		resolvedPatientId &&
		input.remotePatient &&
		input.remotePatient.id === resolvedPatientId &&
		typeof input.remotePatient.fullName === "string"
			? input.remotePatient.fullName.trim() || undefined
			: undefined;
	const resolvedPatientName =
		("patientName" in input.effectiveSurface && typeof input.effectiveSurface.patientName === "string"
			? input.effectiveSurface.patientName
			: undefined) ||
		resolvedPatient?.fullName ||
		matchingRemotePatientName ||
		input.patientCoreFullName?.trim() ||
		undefined;
	const doctorName =
		input.bridgedDoctorFullName?.trim() || input.activeDoctorName?.trim() || "";
	const clinicName =
		input.dashboard?.clinicSettings?.profile?.clinicName ||
		input.brandingClinicName ||
		"Клиника ДЕНТЕ";
	const exportStudy = resolveExportStudy({
		allStudies: input.dashboard?.imagingStudies ?? [],
		selectedImagingStudyId: input.selectedImagingStudyId,
		resolvedPatientId,
		activeToothNumber: input.activeToothNumber,
	});
	return { resolvedPatientId, resolvedPatient, resolvedPatientName, doctorName, clinicName, exportStudy };
}

export interface BuildOrchestratorContextInput {
	readonly effectiveSurface: OrchestratedModalSurface;
	readonly resolvedPatientId: string | undefined;
	readonly resolvedPatient: NonNullable<Dashboard["patients"]>[number] | undefined;
	readonly resolvedPatientName: string | undefined;
	readonly doctorName: string;
	readonly clinicName: string;
	readonly activeToothNumber: number | null;
	readonly visitToothRecord:
		| { readonly state: string; readonly surfaces?: ToothData["surfaces"] | undefined }
		| undefined;
	readonly exportStudy: ImagingStudy | undefined;
	readonly dashboard: Dashboard | null;
	readonly backStackCount: number;
	readonly loyaltyPayload: LoyaltyModalContext | null;
	readonly bridgedSession: BridgedAppSession | null;
	readonly draftResetNonce: number;
	readonly handleClose: () => void;
	readonly openSurface: (surface: OrchestratedModalSurface, options?: OpenModalOptions) => void;
}

export function buildModalOrchestratorContext(
	input: BuildOrchestratorContextInput,
): ModalOrchestratorRenderContext {
	const resolvedToothNum =
		(input.effectiveSurface.kind === "tooth_context" ? input.effectiveSurface.toothNumber : undefined) ??
		input.activeToothNumber ??
		11;
	const toothState: ToothState = input.visitToothRecord
		? normalizeToothState(input.visitToothRecord.state)
		: "Healthy";
	const reactiveToothData: ToothData = {
		toothNumber: resolvedToothNum,
		state: toothState,
		surfaces: input.visitToothRecord?.surfaces ?? [],
	};
	return {
		effectiveSurface: input.effectiveSurface,
		remountKey: `${input.effectiveSurface.kind}:${input.resolvedPatientId ?? "none"}:${input.draftResetNonce}`,
		resolvedPatientId: input.resolvedPatientId,
		resolvedPatient: input.resolvedPatient,
		resolvedPatientName: input.resolvedPatientName,
		doctorName: input.doctorName,
		clinicName: input.clinicName,
		activeToothNumber: input.activeToothNumber,
		resolvedToothNum,
		reactiveToothData,
		exportStudy: input.exportStudy,
		dashboard: input.dashboard,
		backStackCount: input.backStackCount,
		loyaltyPayload: input.loyaltyPayload,
		bridgedStaffUserId: input.bridgedSession?.sessionAuth?.activeStaffUser?.id ?? null,
		bridgedStaffRole: input.bridgedSession?.sessionAuth?.activeStaffUser?.role,
		bridgedClinicMode:
			input.bridgedSession?.appLogic?.dashboard?.clinicSettings?.profile?.mode ??
			input.dashboard?.clinicSettings?.profile?.mode,
		bridgedStaffFullName: input.bridgedSession?.sessionAuth?.activeStaffUser?.fullName,
		handleClose: input.handleClose,
		openSurface: input.openSurface,
	};
}

export const OverlayLoadingFallback: React.FC = () => (
	<div
		className="pointer-events-none fixed top-0 left-1/2 -translate-x-1/2 z-[var(--z-modal-overlay,110)] pt-2"
		data-testid="orchestrator-loading-fallback"
		role="status"
		aria-live="polite"
	>
		<div className="px-4 py-1.5 rounded-full bg-[var(--paper)]/95 border border-[var(--line)] text-xs font-medium text-[var(--ink)] shadow-md flex items-center gap-2">
			<span
				aria-hidden="true"
				className="inline-block w-3.5 h-3.5 rounded-full border-2 border-[var(--primary)] border-t-transparent animate-spin shrink-0"
			/>
			<span>Открытие модуля…</span>
		</div>
	</div>
);

export interface HonestPatientPickerProps {
	readonly onClose: () => void;
	readonly onSelectPatient: (patientId: string) => void;
}

const EMPTY_PATIENTS: NonNullable<Dashboard["patients"]> = [];

export const HonestStudioPatientPicker: React.FC<HonestPatientPickerProps> = ({
	onClose,
	onSelectPatient,
}) => {
	const patients = useAppStore((s) => s.dashboard?.patients) ?? EMPTY_PATIENTS;
	return (
		<ResponsiveModalSurface
			open={true}
			onClose={onClose}
			title="Выберите пациента"
			size="sm"
			footer={
				<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 w-full">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onClose}
						className="w-full sm:w-auto"
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={() => {
							onClose();
							navigateClinicHash({ view: "patients", preserveParams: true });
						}}
						className="w-full sm:w-auto"
					>
						Открыть пациентов
					</DenteButton>
				</div>
			}
			testId="orchestrator-patient-picker"
		>
			{patients.length === 0 ? (
				<div className="py-6 flex flex-col items-center text-center gap-2.5">
					<Users className="w-10 h-10 text-[var(--ink-muted)]" />
					<p className="text-sm text-[var(--ink-muted)] m-0">
						Выберите пациента в картотеке или расписании для работы с клинической студией.
					</p>
				</div>
			) : (
				<div className="space-y-2 max-h-64 overflow-y-auto">
					{patients.slice(0, 8).map((p) => (
						<DenteButton
							key={p.id}
							variant="secondary"
							fullWidth
							onClick={() => onSelectPatient(p.id)}
							className="justify-between text-left"
							rightIcon={<UserCheck className="w-4 h-4 shrink-0 text-[var(--primary)]" />}
						>
							<span className="truncate">{p.fullName}</span>
						</DenteButton>
					))}
				</div>
			)}
		</ResponsiveModalSurface>
	);
};
