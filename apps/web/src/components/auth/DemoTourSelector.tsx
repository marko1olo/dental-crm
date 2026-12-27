import {
	Activity,
	ArrowRight,
	Crown,
	FileSpreadsheet,
	Sparkles,
	Stethoscope,
	Users,
	Wrench,
	Zap,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import { DenteButton } from "../ui/DenteButton";
import { type StaffRole } from "@dental/shared";
import { seedDemoTourApi } from "../../services/authApi";
import type { AppView } from "../../utils/routeUtils";
import {
	DEMO_SHOWCASE_ORG_ID,
	DEMO_DOCTOR_1_ID,
	DEMO_DOCTOR_ORTHOPEDIST_ID,
	DEMO_DOCTOR_2_ID,
	DEMO_DOCTOR_SURGEON_ID,
	DEMO_OWNER_ID,
	DEMO_ADMIN_ID,
	enableDemoShowcaseMode,
} from "../../lib/demoMode";
import { cacheActiveStaffUser } from "../../services/offline/offlineStorage";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { syncAuthTokensFromStorage } from "../../lib/apiAuthFetch";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import { getSamplePhoneForCountry, useClinicLocale, type I18nKey } from "../../i18n";

export interface DemoRoleOption {
	id: string;
	title: string;
	subtitle: string;
	badge: string;
	doctorName: string;
	role: StaffRole;
	icon: React.ComponentType<{ size?: number; className?: string }>;
	highlights: string[];
	avatarInitials: string;
	colorTheme: string;
	targetView: AppView;
	targetPatientId?: string;
	staffId?: string;
}

export const DEMO_ROLES: DemoRoleOption[] = [
	{
		id: "therapist",
		title: "Therapist",
		subtitle: "Caries 16, filling 24, pulpitis 36",
		badge: "Restorative care",
		doctorName: "Д-р Соколов А. В.",
		role: "doctor",
		icon: Stethoscope,
		highlights: [
			"Interactive dental chart: caries 16, filling 24, pulpitis 36",
			"Visit chart with anesthesia and restoration notes",
			"Automatic treatment estimate calculation",
		],
		avatarInitials: "СА",
		colorTheme: "teal",
		targetView: "patients",
		targetPatientId: "01a00000-0000-0000-0000-000000000001",
		staffId: DEMO_DOCTOR_1_ID,
	},
	{
		id: "orthopedist",
		title: "Prosthodontist",
		subtitle: "Crowns and lab orders",
		badge: "Lab & CAD/CAM",
		doctorName: "Д-р Орлов А. В.",
		role: "doctor",
		icon: Crown,
		highlights: [
			"Lab order: zirconia crown on tooth 11, VITA A2",
			"Track 7 stages from impression to framework try-in",
			"STL 3D scan and lab cost tracking",
		],
		avatarInitials: "ОА",
		colorTheme: "teal",
		targetView: "patients",
		targetPatientId: "01a00000-0000-0000-0000-000000000002",
		staffId: DEMO_DOCTOR_ORTHOPEDIST_ID,
	},
	{
		id: "orthodontist",
		title: "Orthodontist",
		subtitle: "Bite chart and aligners",
		badge: "Aesthetics & bite",
		doctorName: "Д-р Морозова Е. И.",
		role: "doctor",
		icon: Sparkles,
		highlights: [
			"Bite chart: distal occlusion, incisor crowding 12-22",
			"Aligner stages: tray 12 of 30, attachments 14, 13, 23, 24",
			"Occlusion photo protocol, IPR and class II elastics",
		],
		avatarInitials: "МЕ",
		colorTheme: "teal",
		targetView: "patients",
		targetPatientId: "01a00000-0000-0000-0000-000000000003",
		staffId: DEMO_DOCTOR_2_ID,
	},
	{
		id: "surgeon",
		title: "Implant Surgeon",
		subtitle: "Implants and surgery",
		badge: "Surgery & guides",
		doctorName: "Д-р Громов К. Д.",
		role: "doctor",
		icon: Activity,
		highlights: [
			"Implant plan: fixture, diameter and placement torque",
			"Anesthesia protocol and healing abutment step",
			"Informed consent and post-op care sheet",
		],
		avatarInitials: "ГК",
		colorTheme: "teal",
		targetView: "patients",
		targetPatientId: "01a00000-0000-0000-0000-000000000004",
		staffId: DEMO_DOCTOR_SURGEON_ID,
	},
	{
		id: "owner",
		title: "Chief Doctor / Owner",
		subtitle: "Clinic operations and analytics",
		badge: "Finance & metrics",
		doctorName: "Д-р Воронов М. С.",
		role: "owner",
		icon: Wrench,
		highlights: [
			"Monthly revenue and 3-chair utilization tracking",
			"Average check and first-visit conversion rate",
			"Role-based doctor payroll calculation",
		],
		avatarInitials: "ВМ",
		colorTheme: "teal",
		targetView: "analytics",
		staffId: DEMO_OWNER_ID,
	},
	{
		id: "admin",
		title: "Senior Administrator",
		subtitle: "Front desk, schedule and billing",
		badge: "Front desk & billing",
		doctorName: "Смирнова А. П.",
		role: "administrator",
		icon: FileSpreadsheet,
		highlights: [
			"Multi-chair schedule grid with multi-slot blocks",
			"Fast checkout without queues",
			"Patient reminders in WhatsApp and Telegram",
		],
		avatarInitials: "СП",
		colorTheme: "teal",
		targetView: "schedule",
		staffId: DEMO_ADMIN_ID,
	},
	{
		id: "accountant",
		title: "Accountant",
		subtitle: "Cashbox, receipts and payroll",
		badge: "Accounting & reports",
		doctorName: "Волкова Н. И.",
		role: "accountant",
		icon: FileSpreadsheet,
		highlights: [
			"Export receipts and statements to accounting",
			"Debt, advance and cash-shift close control",
			"Doctor and assistant payroll statements",
		],
		avatarInitials: "ВН",
		colorTheme: "teal",
		targetView: "finance",
	},
	{
		id: "senior_nurse",
		title: "Head Nurse",
		subtitle: "Inventory, sterilization and lab",
		badge: "Inventory & sterilization",
		doctorName: "Кузнецова О. В.",
		role: "senior_nurse",
		icon: Activity,
		highlights: [
			"Stock balance and BOM write-off tracking",
			"Sterilization and autoclave traceability logs",
			"Lab order acceptance and tracking",
		],
		avatarInitials: "КО",
		colorTheme: "teal",
		targetView: "inventory",
	},
	{
		id: "curator",
		title: "Treatment Coordinator",
		subtitle: "Plan pipeline and follow-up",
		badge: "Patient care",
		doctorName: "Романова Д. С.",
		role: "curator",
		icon: Users,
		highlights: [
			"Treatment plan pipeline from consult to completion",
			"Lead follow-up and deferred patients tracking",
			"Attendance and estimate communication control",
		],
		avatarInitials: "РД",
		colorTheme: "teal",
		targetView: "leads",
	},
];

const DEMO_ROLE_COPY_KEYS: Readonly<Record<string, {
	readonly titleKey: I18nKey;
	readonly subtitleKey: I18nKey;
	readonly badgeKey: I18nKey;
	readonly doctorNameKey: I18nKey;
	readonly h1Key: I18nKey;
	readonly h2Key: I18nKey;
	readonly h3Key: I18nKey;
}>> = {
	therapist: {
		titleKey: "auth.demoRoleTherapistTitle",
		subtitleKey: "auth.demoRoleTherapistSubtitle",
		badgeKey: "auth.demoRoleTherapistBadge",
		doctorNameKey: "auth.demoRoleTherapistDoctorName",
		h1Key: "auth.demoRoleTherapistH1",
		h2Key: "auth.demoRoleTherapistH2",
		h3Key: "auth.demoRoleTherapistH3",
	},
	orthopedist: {
		titleKey: "auth.demoRoleOrthopedistTitle",
		subtitleKey: "auth.demoRoleOrthopedistSubtitle",
		badgeKey: "auth.demoRoleOrthopedistBadge",
		doctorNameKey: "auth.demoRoleOrthopedistDoctorName",
		h1Key: "auth.demoRoleOrthopedistH1",
		h2Key: "auth.demoRoleOrthopedistH2",
		h3Key: "auth.demoRoleOrthopedistH3",
	},
	orthodontist: {
		titleKey: "auth.demoRoleOrthodontistTitle",
		subtitleKey: "auth.demoRoleOrthodontistSubtitle",
		badgeKey: "auth.demoRoleOrthodontistBadge",
		doctorNameKey: "auth.demoRoleOrthodontistDoctorName",
		h1Key: "auth.demoRoleOrthodontistH1",
		h2Key: "auth.demoRoleOrthodontistH2",
		h3Key: "auth.demoRoleOrthodontistH3",
	},
	surgeon: {
		titleKey: "auth.demoRoleSurgeonTitle",
		subtitleKey: "auth.demoRoleSurgeonSubtitle",
		badgeKey: "auth.demoRoleSurgeonBadge",
		doctorNameKey: "auth.demoRoleSurgeonDoctorName",
		h1Key: "auth.demoRoleSurgeonH1",
		h2Key: "auth.demoRoleSurgeonH2",
		h3Key: "auth.demoRoleSurgeonH3",
	},
	owner: {
		titleKey: "auth.demoRoleOwnerTitle",
		subtitleKey: "auth.demoRoleOwnerSubtitle",
		badgeKey: "auth.demoRoleOwnerBadge",
		doctorNameKey: "auth.demoRoleOwnerDoctorName",
		h1Key: "auth.demoRoleOwnerH1",
		h2Key: "auth.demoRoleOwnerH2",
		h3Key: "auth.demoRoleOwnerH3",
	},
	admin: {
		titleKey: "auth.demoRoleAdminTitle",
		subtitleKey: "auth.demoRoleAdminSubtitle",
		badgeKey: "auth.demoRoleAdminBadge",
		doctorNameKey: "auth.demoRoleAdminDoctorName",
		h1Key: "auth.demoRoleAdminH1",
		h2Key: "auth.demoRoleAdminH2",
		h3Key: "auth.demoRoleAdminH3",
	},
	accountant: {
		titleKey: "auth.demoRoleAccountantTitle",
		subtitleKey: "auth.demoRoleAccountantSubtitle",
		badgeKey: "auth.demoRoleAccountantBadge",
		doctorNameKey: "auth.demoRoleAccountantDoctorName",
		h1Key: "auth.demoRoleAccountantH1",
		h2Key: "auth.demoRoleAccountantH2",
		h3Key: "auth.demoRoleAccountantH3",
	},
	senior_nurse: {
		titleKey: "auth.demoRoleSeniorNurseTitle",
		subtitleKey: "auth.demoRoleSeniorNurseSubtitle",
		badgeKey: "auth.demoRoleSeniorNurseBadge",
		doctorNameKey: "auth.demoRoleSeniorNurseDoctorName",
		h1Key: "auth.demoRoleSeniorNurseH1",
		h2Key: "auth.demoRoleSeniorNurseH2",
		h3Key: "auth.demoRoleSeniorNurseH3",
	},
	curator: {
		titleKey: "auth.demoRoleCuratorTitle",
		subtitleKey: "auth.demoRoleCuratorSubtitle",
		badgeKey: "auth.demoRoleCuratorBadge",
		doctorNameKey: "auth.demoRoleCuratorDoctorName",
		h1Key: "auth.demoRoleCuratorH1",
		h2Key: "auth.demoRoleCuratorH2",
		h3Key: "auth.demoRoleCuratorH3",
	},
};

import type { StaffUser } from "./staffPinPad/staffPinPadTypes";

interface DemoTourSelectorProps {
	onSuccess: (
		clinicProfile: { id: string; organizationId: string; name: string; email: string; phone: string },
		userProfile: StaffUser,
	) => void;
	onBackToLogin: () => void;
}

export function DemoTourSelector({
	onSuccess,
	onBackToLogin,
}: DemoTourSelectorProps) {
	const { t, formatMoney, countryCode } = useClinicLocale();
	const [selectedRole, setSelectedRole] = useState<string>("therapist");
	const [loading, setLoading] = useState(false);

	const localizedRoles: DemoRoleOption[] = DEMO_ROLES.map((baseRole) => {
		const keys = DEMO_ROLE_COPY_KEYS[baseRole.id];
		if (!keys) return baseRole;
		const h1 =
			baseRole.id === "owner"
				? t(keys.h1Key, { amount: formatMoney(245000000) })
				: t(keys.h1Key);
		const h2 =
			baseRole.id === "owner"
				? t(keys.h2Key, { avgTicket: formatMoney(620000) })
				: t(keys.h2Key);
		const h3 =
			baseRole.id === "therapist"
				? t(keys.h3Key, { amount: formatMoney(860000) })
				: t(keys.h3Key);
		return {
			...baseRole,
			title: t(keys.titleKey),
			subtitle: t(keys.subtitleKey),
			badge: t(keys.badgeKey),
			doctorName: t(keys.doctorNameKey),
			highlights: [h1, h2, h3],
		};
	});

	const handleLaunchRole = async (roleOption: DemoRoleOption) => {
		setLoading(true);
		try {
			enableDemoShowcaseMode();

			const clinicProfile = {
				id: DEMO_SHOWCASE_ORG_ID,
				organizationId: DEMO_SHOWCASE_ORG_ID,
				name: t("auth.demoClinicTitle"),
				email: "demo@dente.ru",
				phone: getSamplePhoneForCountry(countryCode),
			};

			const userProfile = {
				id: roleOption.staffId || `demo-${roleOption.id}-user`,
				fullName: roleOption.doctorName,
				role: roleOption.role,
				email: `${roleOption.id}@dente-demo.ru`,
				organizationId: DEMO_SHOWCASE_ORG_ID,
				specialization: roleOption.title,
			};

			safeLocalStorageSetItem(
				DENTE_CLINIC_TOKEN_KEY,
				`demo-showcase-token-${roleOption.id}`,
			);
			safeLocalStorageSetItem(
				DENTE_STAFF_TOKEN_KEY,
				`demo-showcase-staff-token-${roleOption.id}`,
			);
			syncAuthTokensFromStorage();

			// Честный засев PostgreSQL 18 через Fastify API перед переходом в витрину
			try {
				const seedRes = await seedDemoTourApi({
					clinicToken: `demo-showcase-token-${roleOption.id}`,
					staffToken: `demo-showcase-staff-token-${roleOption.id}`,
				});
				if (!seedRes.ok) {
					clientLogger.warn(
						"[DEMO_TOUR_API_SEED_WARN] Серверный засев вернул ошибку",
						{ status: seedRes.status },
						{ module: "DemoTourSelector" },
					);
				}
			} catch (seedErr) {
				clientLogger.warn(
					"[DEMO_TOUR_API_SEED_WARN] Серверный засев недоступен, продолжение в локальном режиме",
					seedErr,
					{ module: "DemoTourSelector" },
				);
			}

			cacheActiveStaffUser(userProfile);

			// Мгновенная синхронизация активной роли, навигации и карточки в Zustand
			useAppStore.getState().setSelectedWorkspaceRole(roleOption.role);
			useAppStore.getState().setCurrentView(roleOption.targetView);
			if (roleOption.targetPatientId) {
				usePatientStore.getState().setSelectedPatientId(roleOption.targetPatientId);
			}

			navigateClinicHash({
				view: roleOption.targetView,
				...(roleOption.targetPatientId ? { patientId: roleOption.targetPatientId } : {}),
				demo: "1",
			});

			showToast(
				t("auth.demoToastActivated", {
					doctor: roleOption.doctorName,
					role: roleOption.title,
				}),
				"success",
			);

			onSuccess(clinicProfile, userProfile);
		} finally {
			setLoading(false);
		}
	};

	const activeRole = localizedRoles.find((r) => r.id === selectedRole) ?? localizedRoles[0];

	return (
		<div className="auth-demo-tour-container animate-fade-in-up">
			<div className="auth-demo-tour-header">
				<div className="auth-demo-tour-badge">
					<Zap size={14} /> {t("auth.demoNoRegBadge")}
				</div>
				<h3 className="auth-demo-tour-title">
					{t("auth.demoChooseTitle")}
				</h3>
				<p className="auth-demo-tour-subtitle">
					{t("auth.demoChooseSubtitle")}
				</p>
			</div>

			<div className="auth-demo-roles-grid">
				{localizedRoles.map((r) => {
					const Icon = r.icon;
					const isSelected = selectedRole === r.id;

					return (
						<DenteButton
							key={r.id}
							variant="secondary"
							size="md"
							multiline
							onClick={() => setSelectedRole(r.id)}
							onDoubleClick={() => handleLaunchRole(r)}
							className={`auth-demo-role-card h-auto flex-col items-stretch text-start ${isSelected ? "selected border-[var(--primary)] bg-[var(--primary-soft)]" : ""} auth-demo-role-card--${r.colorTheme}`}
						>
							<div className="auth-demo-role-top">
								<div className="auth-demo-role-avatar">
									<Icon size={20} />
								</div>
								<div className="auth-demo-role-meta">
									<div className="auth-demo-role-badge-pill">{r.badge}</div>
									<h4 className="auth-demo-role-name">{r.title}</h4>
									<div className="auth-demo-role-doctor">{r.doctorName}</div>
								</div>
							</div>

							<ul className="auth-demo-role-highlights">
								{r.highlights.map((h) => (
									<li key={h} className="auth-demo-role-highlight-item">
										<span className="auth-demo-role-bullet">✓</span>
										<span>{h}</span>
									</li>
								))}
							</ul>

							<div className="auth-demo-role-footer">
								<span className="auth-demo-role-cta">
									{isSelected ? t("auth.demoSelectedCta") : t("auth.demoSelectCta")}
								</span>
								<ArrowRight size={14} />
							</div>
						</DenteButton>
					);
				})}
			</div>

			<div className="auth-demo-tour-actions">
				<DenteButton
					variant="primary"
					size="lg"
					fullWidth
					loading={loading}
					onClick={() => {
						if (loading) return;
						if (activeRole) handleLaunchRole(activeRole);
					}}
					className="auth-submit-btn auth-submit-btn--glow"
					leftIcon={!loading ? <Zap size={18} /> : undefined}
					rightIcon={!loading ? <ArrowRight size={18} /> : undefined}
				>
					{t("auth.demoEnterAsBtn", { role: activeRole?.title || t("common.doctorFallback") })}
				</DenteButton>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onBackToLogin}
					className="auth-link-btn auth-link-btn--muted"
				>
					{t("auth.demoBackToLogin")}
				</DenteButton>
			</div>
		</div>
	);
}
