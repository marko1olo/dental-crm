import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AcceptInvite } from "../../components/auth/AcceptInvite";
import { AuthHub } from "../../components/auth/AuthHub";
import { ChairsideQuickSwitchModal } from "../../components/auth/ChairsideQuickSwitchModal";
import { ClinicLogin } from "../../components/auth/ClinicLogin";
import { DemoTourSelector } from "../../components/auth/DemoTourSelector";
import { DoctorPrivacyShield } from "../../components/auth/DoctorPrivacyShield";
import { ForgotPasswordHelpPanel } from "../../components/auth/ForgotPasswordHelpPanel";
import { MustChangePasswordModal } from "../../components/auth/MustChangePasswordModal";
import { ReauthOverlayDialog } from "../../components/auth/ReauthOverlay";
import { Register } from "../../components/auth/Register";
import { StaffPinPad } from "../../components/auth/StaffPinPad";
import { UserLogin } from "../../components/auth/UserLogin";
import { HeaderUserMenu } from "../../components/headerModules/HeaderUserMenu";
import { ClinicControlCenterPopover } from "../../components/headerModules/headerStatus/ClinicControlCenterPopover";
import { ClinicControlPillView } from "../../components/headerModules/headerStatus/ClinicControlPillView";
import type { ClinicSystemStatus } from "../../components/headerModules/headerStatus/headerStatusTypes";
import { MobileTabBar } from "../../components/layout/MobileTabBar";
import { BranchContextSwitcher } from "../../workspaceShellModules/topBarModules/BranchSelector";
import { WorkspaceTopBarActions } from "../../workspaceShellModules/topBarModules/WorkspaceTopBarActions";
import { WorkspaceTopBarCommandHub } from "../../workspaceShellModules/topBarModules/WorkspaceTopBarCommandHub";
import { WorkspaceSidebar } from "../../workspaceShellModules/WorkspaceSidebar";
import { WorkspaceTopbar } from "../../workspaceShellModules/WorkspaceTopBar";
import {
	ClinicLocaleProvider,
	createI18nStore,
	defaultClinicI18nStore,
	getSamplePhoneForCountry,
	loadLocaleDictionary,
	type SupportedUiLocale,
} from "../index";

const CYRILLIC_RE = /[А-Яа-яЁё]/;
const BANNED_UI_COPY_RE = /(?:043\/у|804н|54-ФЗ|Straumann|\bЦСО\b|\b1 клик\b|ККТ АТОЛ|\+7 \(800\) 555-35-35)/i;

const SAMPLE_STATUS_BY_LOCALE: Record<SupportedUiLocale, ClinicSystemStatus> = {
	"ru-RU": {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Клиника онлайн",
		syncLatencyMs: 22,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-26T10:00:00Z"),
		formattedLastSync: "13:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 5,
		isShiftOpen: true,
		shiftNumber: 4,
		shiftDurationSeconds: 7200,
		formattedShiftTime: "02:00",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "Онлайн",
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
	},
	"en-US": {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Clinic online",
		syncLatencyMs: 22,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-26T10:00:00Z"),
		formattedLastSync: "10:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 5,
		isShiftOpen: true,
		shiftNumber: 4,
		shiftDurationSeconds: 7200,
		formattedShiftTime: "02:00",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "Online",
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
	},
	"kk-KZ": {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Клиника желіде",
		syncLatencyMs: 22,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-26T10:00:00Z"),
		formattedLastSync: "15:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 5,
		isShiftOpen: true,
		shiftNumber: 4,
		shiftDurationSeconds: 7200,
		formattedShiftTime: "02:00",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "Желіде",
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
	},
	"uz-Latn-UZ": {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Klinika onlayn",
		syncLatencyMs: 22,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-26T10:00:00Z"),
		formattedLastSync: "15:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 5,
		isShiftOpen: true,
		shiftNumber: 4,
		shiftDurationSeconds: 7200,
		formattedShiftTime: "02:00",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "Onlayn",
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
	},
	"de-DE": {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Praxis online",
		syncLatencyMs: 22,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-26T10:00:00Z"),
		formattedLastSync: "11:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 5,
		isShiftOpen: true,
		shiftNumber: 4,
		shiftDurationSeconds: 7200,
		formattedShiftTime: "02:00",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "Online",
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
	},
	"es-ES": {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Clínica en línea",
		syncLatencyMs: 22,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-26T10:00:00Z"),
		formattedLastSync: "11:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 5,
		isShiftOpen: true,
		shiftNumber: 4,
		shiftDurationSeconds: 7200,
		formattedShiftTime: "02:00",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "En línea",
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
	},
	"ar-AE": {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "العيادة متصلة",
		syncLatencyMs: 22,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-26T10:00:00Z"),
		formattedLastSync: "14:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 5,
		isShiftOpen: true,
		shiftNumber: 4,
		shiftDurationSeconds: 7200,
		formattedShiftTime: "02:00",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "متصل",
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
	},
};

function stripNonTextHtml(html: string): string {
	return html
		.replace(/<svg[\s\S]*?<\/svg>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

async function createLoadedStore(locale: SupportedUiLocale) {
	const [ruDict, targetDict] = await Promise.all([
		loadLocaleDictionary("ru-RU"),
		loadLocaleDictionary(locale),
	]);
	const countryByLocale: Record<SupportedUiLocale, "RU" | "US" | "KZ" | "UZ" | "DE" | "ES" | "AE"> = {
		"ru-RU": "RU",
		"en-US": "US",
		"kk-KZ": "KZ",
		"uz-Latn-UZ": "UZ",
		"de-DE": "DE",
		"es-ES": "ES",
		"ar-AE": "AE",
	};
	const currencyByLocale: Record<SupportedUiLocale, "RUB" | "USD" | "KZT" | "UZS" | "EUR" | "AED"> = {
		"ru-RU": "RUB",
		"en-US": "USD",
		"kk-KZ": "KZT",
		"uz-Latn-UZ": "UZS",
		"de-DE": "EUR",
		"es-ES": "EUR",
		"ar-AE": "AED",
	};
	return createI18nStore({
		staffUiLocale: locale,
		clinicDefaultLocale: locale,
		patientPreferredLocale: locale,
		countryCode: countryByLocale[locale],
		currencyCode: currencyByLocale[locale],
		initialDictionaries: {
			"ru-RU": ruDict,
			[locale]: targetDict,
		},
	});
}

afterEach(() => {
	defaultClinicI18nStore.resetToDefaults();
});

describe("ROT-060 / I2-A1: Shell + Nav + Auth live 7-locale rendering, RTL & multiline safety", () => {
	it("1. Shell + Sidebar + TopBar + MobileTabBar + Control Center switch cleanly across all 7 locales with 0 raw Cyrillic in non-Cyrillic locales", async () => {
		const locales: readonly SupportedUiLocale[] = ["ru-RU", "en-US", "kk-KZ", "uz-Latn-UZ", "de-DE", "es-ES", "ar-AE"];
		const expectedTokens: Record<SupportedUiLocale, readonly string[]> = {
			"ru-RU": ["Расписание", "Пациенты", "Касса", "Поиск или команда", "Пульт клиники", "Все филиалы (HQ)"],
			"en-US": ["Schedule", "Patients", "Cashbox", "Search or command", "Control center", "All branches (HQ)"],
			"kk-KZ": ["Кесте", "Пациенттер", "Касса", "Іздеу немесе пәрмен", "Клиника пульті", "Барлық филиалдар (HQ)"],
			"uz-Latn-UZ": ["Jadval", "Bemorlar", "Kassa", "Qidiruv yoki buyruq", "Klinika pulti", "Barcha filiallar (HQ)"],
			"de-DE": ["Terminplan", "Patienten", "Kasse", "Suche oder Befehl", "Praxispult", "Alle Standorte (HQ)"],
			"es-ES": ["Agenda", "Pacientes", "Caja", "Buscar o comando", "Centro de control", "Todas las sedes (HQ)"],
			"ar-AE": ["جدول المواعيد", "المرضى", "الصندوق", "بحث أو أمر", "مركز التحكم", "جميع الفروع (HQ)"],
		};

		try {
			for (const locale of locales) {
				const store = await createLoadedStore(locale);
				const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
				const dir = store.getSnapshot().direction;
				const status = SAMPLE_STATUS_BY_LOCALE[locale];
				const html = renderToStaticMarkup(
					<div dir={dir} data-locale={locale}>
						<ClinicLocaleProvider store={store} syncDocumentDir={false}>
							<QueryClientProvider client={qc}>
								<WorkspaceSidebar
									currentView="schedule"
									role="owner"
									collapsed={false}
									onToggleCollapsed={() => {}}
									onLockSession={() => {}}
									onOpenTabletHandoff={() => {}}
								/>
								<WorkspaceTopbar
									clinicName="DENTE Clinic"
									todayIso="2026-12-26"
									selectedWorkspaceRole="doctor"
									roleFocusOrder={["doctor", "owner"]}
									staffRoleLabels={{} as Record<never, string>}
									onRoleChange={() => {}}
									onGoToDictation={() => {}}
									onGoToSchedule={() => {}}
									onReopenOnboarding={() => {}}
									showDoctorVisitShortcut={true}
									showAdministrationTopActions={true}
									onLockSession={() => {}}
									currentView="patients"
								/>
								<WorkspaceTopBarCommandHub />
								<WorkspaceTopBarActions
									effectiveView="patients"
									selectedWorkspaceRole="doctor"
									showDoctorVisitShortcut={true}
									showAdministrationTopActions={true}
									onOpenLanQr={() => {}}
									onLockSession={() => {}}
								/>
								<BranchContextSwitcher
									clinicModeOverride="network_clinic"
									roleOverride="owner"
									activeClinicIdOverride="all"
									branchesOverride={[
										{ id: "b1", name: "Branch North", address: "Main St 1", chairCount: 4 },
										{ id: "b2", name: "Branch South", address: "Park Ave 9", chairCount: 3 },
									]}
								/>
								<ClinicControlPillView isOpen={false} status={status} onToggleOpen={() => {}} />
								<ClinicControlCenterPopover
									isOpen={true}
									status={status}
									onClose={() => {}}
									onLockSession={() => {}}
									popoverRef={{ current: null }}
								/>
								<HeaderUserMenu
									user={{ name: "Dr. Clinic", role: "Dentist", specialty: "General" }}
									onLockSession={() => {}}
									onLogout={() => {}}
								/>
								<MobileTabBar
									currentView="schedule"
									role="owner"
									onSelectView={() => {}}
								/>
							</QueryClientProvider>
						</ClinicLocaleProvider>
					</div>,
				);
				qc.clear();

				for (const token of expectedTokens[locale]) {
					assert.ok(html.includes(token), `[${locale}] Expected shell HTML to include "${token}"`);
				}
				assert.equal(BANNED_UI_COPY_RE.test(html), false, `[${locale}] Banned UI copy leaked in shell`);

				if (locale === "ar-AE") {
					assert.ok(html.includes('dir="rtl"'), "ar-AE root must declare dir=rtl");
					assert.ok(html.includes("border-e"), "WorkspaceSidebar must use logical border-e for RTL");
				}
				if (locale === "en-US" || locale === "uz-Latn-UZ" || locale === "de-DE" || locale === "es-ES" || locale === "ar-AE") {
					const visibleText = stripNonTextHtml(html);
					assert.equal(
						CYRILLIC_RE.test(visibleText),
						false,
						`[${locale}] Raw Cyrillic leaked in shell visible text: ${visibleText.match(/[А-Яа-яЁё][^ ]*/g)?.slice(0, 8)}`,
					);
					assert.equal(html.includes("₽"), false, `[${locale}] Hardcoded ₽ leaked in shell`);
				}
			}
		} finally {
			defaultClinicI18nStore.resetToDefaults();
		}
	});

	it("2. Auth suite (AuthHub, Login, ClinicLogin, Register, DemoTour, StaffPinPad, QuickSwitch, PrivacyShield, Reauth, MustChange, Recovery, AcceptInvite) switches cleanly across all 7 locales with LTR immunity on PIN/phone/email/BIP-39", async () => {
		const locales: readonly SupportedUiLocale[] = ["ru-RU", "en-US", "kk-KZ", "uz-Latn-UZ", "de-DE", "es-ES", "ar-AE"];
		const expectedAuthTokens: Record<SupportedUiLocale, readonly string[]> = {
			"ru-RU": ["Войти в клинику", "Частная практика", "Смена врача у кресла", "Сессия истекла", "Задайте свой личный пароль", "Восстановление доступа", "Активировать профиль"],
			"en-US": ["Sign in", "Solo practice", "Chairside staff switch", "Session expired", "Set your personal password", "Account recovery", "Activate profile"],
			"kk-KZ": ["Жүйеге кіру", "Жеке практика", "Креслода дәрігерді ауыстыру", "Сеанс мерзімі бітті", "Жеке құпиясөзіңізді орнатыңыз", "Қолжетімділікті қалпына келтіру", "Профильді іске қосу"],
			"uz-Latn-UZ": ["Tizimga kirish", "Yakka amaliyot", "Kresloda shifokorni almashtirish", "Sessiya muddati tugadi", "Shaxsiy parolingizni oʻrnating", "Kirishni tiklash", "Profilni faollashtirish"],
			"de-DE": ["Anmelden", "Einzelpraxis", "Behandlerwechsel am Stuhl", "Sitzung abgelaufen", "Persönliches Passwort festlegen", "Zugang wiederherstellen", "Profil aktivieren"],
			"es-ES": ["Iniciar sesión", "Consulta individual", "Cambio de doctor en sillón", "Sesión caducada", "Defina su contraseña personal", "Recuperación de acceso", "Activar perfil"],
			"ar-AE": ["تسجيل الدخول", "عيادة فردية", "تبديل الطبيب عند الكرسي", "انتهت الجلسة", "تعيين كلمة المرور الشخصية", "استعادة الوصول", "تفعيل الملف"],
		};

		try {
			for (const locale of locales) {
				const store = await createLoadedStore(locale);
				const dir = store.getSnapshot().direction;
				const staffList = [{ id: "doc-1", fullName: "Dr. Alex", role: "doctor", active: true }];

				const html = renderToStaticMarkup(
					<div dir={dir} data-locale={locale}>
						<ClinicLocaleProvider store={store} syncDocumentDir={false}>
							<AuthHub onSuccess={() => {}} />
							<UserLogin onSuccess={() => {}} onSwitchToRegister={() => {}} onSwitchToClinicMode={() => {}} onSwitchToDemoTour={() => {}} />
							<ClinicLogin onLoginSuccess={() => {}} onSwitchToUserLogin={() => {}} onSwitchToDemoTour={() => {}} />
							<Register onSuccess={() => {}} onSwitchToLogin={() => {}} onSwitchToDemoTour={() => {}} />
							<DemoTourSelector onSuccess={() => {}} onBackToLogin={() => {}} />
							<StaffPinPad
								staffMembers={staffList}
								staffListLoading={false}
								staffListStatus={200}
								onUnlockSuccess={() => {}}
								onClinicLogout={() => {}}
								onRetryStaffList={() => {}}
							/>
							<ChairsideQuickSwitchModal isOpen={true} onClose={() => {}} />
							<DoctorPrivacyShield
								isOpen={true}
								doctor={{ id: "doc-1", fullName: "Dr. Alex", role: "doctor" }}
								onUnlock={() => {}}
								onFullLock={() => {}}
							/>
							<ReauthOverlayDialog
								isOpen={true}
								activeUser={{ id: "doc-1", fullName: "Dr. Alex", role: "doctor" }}
								method="pin"
								onMethodChange={() => {}}
								pinCode=""
								onPinCodeChange={() => {}}
								email=""
								onEmailChange={() => {}}
								password=""
								onPasswordChange={() => {}}
								showPassword={false}
								onToggleShowPassword={() => {}}
								loading={false}
								error={null}
								onSubmit={() => {}}
								onCancel={() => {}}
							/>
							<MustChangePasswordModal isOpen={true} userFullName="Dr. Alex" onCompleted={() => {}} />
							<ForgotPasswordHelpPanel mode="user" initialTab="owner_bip39" onBack={() => {}} />
							<AcceptInvite
								token="tok-123"
								onSuccess={() => {}}
								onCancel={() => {}}
								initialPreview={{
									status: "valid",
									clinicName: "DENTE Clinic",
									role: "doctor",
									email: "dr@clinic.example",
									expiresAt: "2027-01-01T00:00:00Z",
									message: null,
								}}
							/>
						</ClinicLocaleProvider>
					</div>,
				);

				for (const token of expectedAuthTokens[locale]) {
					assert.ok(html.includes(token), `[${locale}] Expected auth HTML to include "${token}"`);
				}
				assert.equal(BANNED_UI_COPY_RE.test(html), false, `[${locale}] Banned UI copy/brand leaked in auth`);

				if (locale === "ar-AE") {
					assert.ok(html.includes('dir="rtl"'), "ar-AE auth wrapper must be RTL");
					assert.ok(
						html.includes('dir="ltr" class="auth-pin-grid"'),
						"StaffPinPad numeric keypad MUST keep dir=ltr in ar-AE RTL",
					);
					assert.ok(
						html.includes('id="universal-login-identity"') && html.includes('dir="ltr"'),
						"Login identity input MUST keep dir=ltr in ar-AE RTL",
					);
					assert.ok(
						html.includes('data-testid="recovery-bip39-phrase"') && html.includes('dir="ltr"'),
						"BIP-39 12-word recovery textarea MUST keep dir=ltr in ar-AE RTL",
					);
					assert.ok(
						html.includes('data-testid="reauth-overlay-pin-input"'),
						"Reauth PIN input rendered cleanly in ar-AE RTL",
					);
				}

				if (locale === "en-US" || locale === "uz-Latn-UZ" || locale === "de-DE" || locale === "es-ES" || locale === "ar-AE") {
					const visibleText = stripNonTextHtml(html);
					assert.equal(
						CYRILLIC_RE.test(visibleText),
						false,
						`[${locale}] Raw Cyrillic leaked in auth visible text: ${visibleText.match(/[А-Яа-яЁё][^ ]*/g)?.slice(0, 8)}`,
					);
					assert.equal(html.includes("₽"), false, `[${locale}] Hardcoded ₽ leaked in DemoTourSelector`);
					assert.equal(html.includes("+7"), false, `[${locale}] Hardcoded +7 leaked in ${locale} auth`);
				}
			}
		} finally {
			defaultClinicI18nStore.resetToDefaults();
		}
	});

	it("3. ROT-062 regression guard: all 4 auth multi-line card DenteButtons render with multiline (whitespace-normal) so 390x844 never collapses them to 44px", () => {
		const html = renderToStaticMarkup(
			<div>
				<Register onSuccess={() => {}} onSwitchToLogin={() => {}} />
				<DemoTourSelector onSuccess={() => {}} onBackToLogin={() => {}} />
				<StaffPinPad
					staffMembers={[{ id: "doc-1", fullName: "Dr. Alex", role: "doctor", active: true }]}
					staffListLoading={false}
					staffListStatus={200}
					onUnlockSuccess={() => {}}
					onClinicLogout={() => {}}
					onRetryStaffList={() => {}}
				/>
			</div>,
		);

		const scaleBtns = html.match(/<button[^>]*auth-scale-btn[^>]*>/g) ?? [];
		assert.equal(scaleBtns.length, 2, "Expected 2 RegisterScaleSelector card buttons");
		for (const tag of scaleBtns) {
			assert.ok(tag.includes("whitespace-normal"), `RegisterScaleSelector button missing multiline: ${tag}`);
		}

		const demoCards = html.match(/<button[^>]*auth-demo-role-card[^>]*>/g) ?? [];
		assert.ok(demoCards.length >= 9, "Expected >=9 DemoTourSelector role cards");
		for (const tag of demoCards) {
			assert.ok(tag.includes("whitespace-normal"), `DemoTourSelector card missing multiline: ${tag}`);
		}

		const staffCards = html.match(/<button[^>]*auth-staff-card[^>]*>/g) ?? [];
		assert.ok(staffCards.length >= 1, "Expected >=1 StaffPinPad card");
		for (const tag of staffCards) {
			assert.ok(tag.includes("whitespace-normal"), `StaffPinPadCard missing multiline: ${tag}`);
		}
	});

	it("4. Country-aware phone placeholders switch cleanly without hardcoding +7 on US/DE/AE while preserving RU +7", () => {
		assert.ok(getSamplePhoneForCountry("RU").startsWith("+7"));
		assert.ok(getSamplePhoneForCountry("KZ").startsWith("+7"));
		assert.ok(getSamplePhoneForCountry("US").startsWith("+1"));
		assert.ok(getSamplePhoneForCountry("DE").startsWith("+49"));
		assert.ok(getSamplePhoneForCountry("ES").startsWith("+34"));
		assert.ok(getSamplePhoneForCountry("AE").startsWith("+971"));
		assert.ok(getSamplePhoneForCountry("UZ").startsWith("+998"));
	});
});
