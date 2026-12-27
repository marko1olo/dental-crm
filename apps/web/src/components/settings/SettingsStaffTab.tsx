import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import {
	dentalSpecialtySchema,
	staffRoleSchema,
	type StaffProfileExtended,
} from "@dental/shared";
import { OverlayLoadingFallback } from "../../app/orchestratorModules/OverlayLoadingFallback";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	fetchStaffExtendedApi,
	type StaffExtendedProfileDto,
} from "../../services/settingsApi";
import { StaffAuthorityPanel } from "./StaffAuthorityPanel";
import { StaffProfileCard } from "./StaffProfileCard";
import { StaffActiveList } from "./staff/StaffActiveList";
import { StaffAddForm } from "./staff/StaffAddForm";
import { useStaffMutations } from "./staff/useStaffMutations";
import { reloadStaffList, type SettingsAccessHeaders } from "./staffMutationRequest";

const LazyDoctorPayrollStudioModal = lazy(() =>
	import("../payroll/DoctorPayrollStudioModal").then((m) => ({
		default: m.DoctorPayrollStudioModal,
	})),
);

interface SettingsStaffTabProps {
	props: {
		dashboard?: {
			clinicSettings?: {
				staff?: StaffProfileExtended[];
				name?: string;
			};
			clinicName?: string;
		};
		loadDashboard?: (() => Promise<unknown>) | undefined;
		auth?: {
			settingsAccessHeaders?: SettingsAccessHeaders;
			user?: {
				role?: string;
			};
		};
		[key: string]: unknown;
	};
}

export function SettingsStaffTab({ props }: SettingsStaffTabProps) {
	const { dashboard, loadDashboard, auth } = props;
	const dashboardStaff = dashboard?.clinicSettings?.staff || [];
	const accessHeaders = auth?.settingsAccessHeaders as SettingsAccessHeaders | undefined;
	const clinicDataLoaded = Boolean(dashboard?.clinicSettings);

	const [isPayrollModalOpen, setIsPayrollModalOpen] = useState(false);
	const [selectedStaffForCard, setSelectedStaffForCard] = useState<StaffProfileExtended | null>(null);
	const [extendedStaff, setExtendedStaff] = useState<StaffExtendedProfileDto[] | null>(null);

	const refreshExtendedStaff = useCallback(async (signal?: AbortSignal) => {
		try {
			const rows = await fetchStaffExtendedApi(signal ? { signal } : undefined);
			if (!signal?.aborted) {
				setExtendedStaff(rows);
			}
		} catch (err: unknown) {
			if (signal?.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			clientLogger.warn("[SettingsStaffTab] Failed to fetch extended staff list", err, {
				module: "SettingsStaffTab",
			});
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		void refreshExtendedStaff(controller.signal);
		return () => controller.abort();
	}, [refreshExtendedStaff]);

	const reloadAllStaff = useCallback(async () => {
		await Promise.all([
			reloadStaffList(loadDashboard),
			refreshExtendedStaff(),
		]);
	}, [loadDashboard, refreshExtendedStaff]);

	const staff = useMemo<StaffProfileExtended[]>(() => {
		if (!extendedStaff || extendedStaff.length === 0) {
			return dashboardStaff;
		}
		const dashboardById = new Map(dashboardStaff.map((member) => [member.id, member]));
		const merged: StaffProfileExtended[] = extendedStaff.map((ext) => {
			const base = dashboardById.get(ext.id);
			if (base) {
				return {
					...base,
					fullName: ext.fullName || base.fullName,
					phone: ext.phone ?? base.phone,
					email: ext.email ?? base.email,
					active: ext.active,
					baseSalaryRub: ext.baseSalaryRub,
					commissionPct: ext.commissionPct,
					canSignMedicalRecords: ext.canSignMedicalRecords,
					canManageMoney: ext.canManageMoney,
				};
			}
			const parsedRole = staffRoleSchema.safeParse(ext.role);
			const parsedSpecialties: StaffProfileExtended["specialties"] = [];
			for (const item of ext.specialties) {
				const res = dentalSpecialtySchema.safeParse(item);
				if (res.success && res.data !== undefined) {
					parsedSpecialties.push(res.data);
				}
			}
			const fallbackMember: StaffProfileExtended = {
				id: ext.id,
				organizationId: ext.organizationId,
				fullName: ext.fullName,
				role: parsedRole.success ? parsedRole.data : "doctor",
				specialties: parsedSpecialties.length > 0 ? parsedSpecialties : ["general"],
				phone: ext.phone ?? null,
				email: ext.email ?? null,
				active: ext.active,
				color: "#3b82f6",
				assignedBranches: [],
				assignedCabinetRooms: [],
				assignedChairIds: [],
				priceCategory: "standard",
				baseSalaryRub: ext.baseSalaryRub,
				baseSalaryKopecks: Number(ext.baseSalaryKopecks),
				commissionPct: ext.commissionPct,
				materialCostDeductionPct: 0,
				labCostDeductionPct: 0,
				canSignMedicalRecords: ext.canSignMedicalRecords,
				canManageMoney: ext.canManageMoney,
				canManageImports: false,
				hasPinCode: ext.hasPinCode,
				hasPassword: ext.hasPassword,
				passwordEntropyBits: 0,
				isSessionActive: ext.isSessionActive,
				createdAt: ext.createdAt,
				updatedAt: ext.updatedAt,
			};
			return fallbackMember;
		});
		return merged;
	}, [dashboardStaff, extendedStaff]);

	const { loading, updatePhone, updateCredential, deleteStaffMember } = useStaffMutations(
		accessHeaders,
		reloadAllStaff,
	);

	return (
		<section
			className="staff-management-studio bg-[var(--paper-card)] animate-fade-in w-full min-w-0"
			aria-label="Управление персоналом"
			data-testid="settings-staff-tab"
		>
			<div className="flex flex-col gap-1 mb-4">
				<h3 className="text-lg font-bold text-[var(--ink)] m-0">Управление персоналом</h3>
				<p className="text-xs text-[var(--muted)] m-0">
					Добавляйте врачей, ассистентов и администраторов. Устанавливайте PIN-коды для доступа к планшету.
				</p>
			</div>

			<div className="settings-grid">
				<StaffActiveList
					staff={staff}
					clinicDataLoaded={clinicDataLoaded || extendedStaff !== null}
					onOpenPayroll={() => setIsPayrollModalOpen(true)}
					onOpenProfile={(member) => setSelectedStaffForCard(member)}
					onUpdatePhone={updatePhone}
					onUpdateCredential={updateCredential}
					onDeleteStaff={deleteStaffMember}
					loading={loading}
				/>
				<StaffAddForm accessHeaders={accessHeaders} loadDashboard={reloadAllStaff} />
				<StaffAuthorityPanel />
			</div>

			{selectedStaffForCard && (
				<StaffProfileCard
					staffMember={selectedStaffForCard}
					staffList={staff}
					callerRole={auth?.user?.role || "doctor"}
					isOpen={Boolean(selectedStaffForCard)}
					onClose={() => setSelectedStaffForCard(null)}
					onSaved={async () => {
						await reloadAllStaff();
						setSelectedStaffForCard(null);
					}}
					onSecuritySaved={() => {
						void reloadAllStaff();
					}}
				/>
			)}

			{isPayrollModalOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие ведомости зарплаты…" />}>
					<LazyDoctorPayrollStudioModal
						isOpen={isPayrollModalOpen}
						onClose={() => setIsPayrollModalOpen(false)}
						clinicName={dashboard?.clinicSettings?.name || dashboard?.clinicName}
						doctorsList={staff
							.filter((s: StaffProfileExtended) => s.role === "doctor" || s.role === "owner")
							.map((s: StaffProfileExtended) => ({
								id: s.id,
								name: s.fullName || (s as { name?: string }).name || "",
								specialtyId: (s as { specialties?: string[] }).specialties?.[0] || "general_dentist",
							}))}
					/>
				</Suspense>
			)}
		</section>
	);
}
