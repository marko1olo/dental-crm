import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import {
	dentalSpecialtySchema,
	staffRoleSchema,
	type StaffProfileExtended,
} from "@dental/shared";
import { OverlayLoadingFallback } from "../../app/orchestratorModules/OverlayLoadingFallback";
import { showToast } from "../GlobalToast";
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

export type StaffListMember = Omit<StaffProfileExtended, "role"> & {
	readonly role: StaffProfileExtended["role"] | "unknown";
	readonly rawRole?: string | undefined;
};

export function isKnownStaffProfile(member: StaffListMember): member is StaffProfileExtended {
	return member.role !== "unknown" && staffRoleSchema.safeParse(member.role).success;
}

export function mergeExtendedStaffList(
	dashboardStaff: readonly StaffProfileExtended[],
	extendedStaff: readonly StaffExtendedProfileDto[] | null,
	onInvalidRole?: (info: { readonly staffId: string; readonly rawRole: string }) => void,
): StaffListMember[] {
	if (!extendedStaff || extendedStaff.length === 0) {
		return dashboardStaff.map((member) => {
			const parsedRole = staffRoleSchema.safeParse(member.role);
			if (parsedRole.success) {
				return member;
			}
			const rawRole = String(member.role ?? "");
			onInvalidRole?.({ staffId: member.id, rawRole });
			return {
				...member,
				role: "unknown",
				rawRole,
				canSignMedicalRecords: false,
				canManageMoney: false,
				canManageImports: false,
			};
		});
	}
	const dashboardById = new Map(dashboardStaff.map((member) => [member.id, member]));
	return extendedStaff.map((ext): StaffListMember => {
		const parsedRole = staffRoleSchema.safeParse(ext.role);
		if (!parsedRole.success) {
			onInvalidRole?.({ staffId: ext.id, rawRole: ext.role });
		}
		const base = dashboardById.get(ext.id);
		if (base) {
			return {
				...base,
				role: parsedRole.success ? parsedRole.data : "unknown",
				...(parsedRole.success ? {} : { rawRole: ext.role }),
				fullName: ext.fullName || base.fullName,
				phone: ext.phone ?? base.phone,
				email: ext.email ?? base.email,
				active: ext.active,
				baseSalaryRub: ext.baseSalaryRub,
				commissionPct: ext.commissionPct,
				canSignMedicalRecords: parsedRole.success ? ext.canSignMedicalRecords : false,
				canManageMoney: parsedRole.success ? ext.canManageMoney : false,
				canManageImports: parsedRole.success ? base.canManageImports : false,
			};
		}
		const parsedSpecialties: StaffProfileExtended["specialties"] = [];
		for (const item of ext.specialties) {
			const res = dentalSpecialtySchema.safeParse(item);
			if (res.success && res.data !== undefined) {
				parsedSpecialties.push(res.data);
			}
		}
		return {
			id: ext.id,
			organizationId: ext.organizationId,
			fullName: ext.fullName,
			role: parsedRole.success ? parsedRole.data : "unknown",
			...(parsedRole.success ? {} : { rawRole: ext.role }),
			specialties: parsedSpecialties,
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
			canSignMedicalRecords: parsedRole.success ? ext.canSignMedicalRecords : false,
			canManageMoney: parsedRole.success ? ext.canManageMoney : false,
			canManageImports: false,
			hasPinCode: ext.hasPinCode,
			hasPassword: ext.hasPassword,
			passwordEntropyBits: 0,
			isSessionActive: ext.isSessionActive,
			createdAt: ext.createdAt,
			updatedAt: ext.updatedAt,
		};
	});
}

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
				for (const row of rows) {
					if (!staffRoleSchema.safeParse(row.role).success) {
						clientLogger.warn(
							"[SettingsStaffTab] Unrecognized staff role from API; failing closed without doctor escalation",
							{ staffId: row.id, rawRole: row.role },
							{ module: "SettingsStaffTab" },
						);
					}
				}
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

	const staff = useMemo<StaffListMember[]>(
		() => mergeExtendedStaffList(dashboardStaff, extendedStaff),
		[dashboardStaff, extendedStaff],
	);

	const handleOpenProfile = useCallback((member: StaffListMember) => {
		if (!isKnownStaffProfile(member)) {
			showToast(
				"Роль сотрудника не распознана — изменение карточки закрыто. Обратитесь к руководителю клиники.",
				"warning",
			);
			return;
		}
		setSelectedStaffForCard(member);
	}, []);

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
					Добавляйте врачей, ассистентов и администраторов. Задайте{" "}
					<span className="whitespace-nowrap">PIN-коды</span> для быстрого входа с общего планшета.
				</p>
			</div>

			<div className="settings-grid">
				<StaffActiveList
					staff={staff}
					clinicDataLoaded={clinicDataLoaded || extendedStaff !== null}
					onOpenPayroll={() => setIsPayrollModalOpen(true)}
					onOpenProfile={handleOpenProfile}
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
					staffList={staff.filter(isKnownStaffProfile)}
					callerRole={auth?.user?.role ?? ""}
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
							.filter((s) => s.role === "doctor" || s.role === "owner")
							.map((s) => ({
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
