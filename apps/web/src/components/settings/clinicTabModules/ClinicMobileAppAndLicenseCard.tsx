import React, { useCallback, useEffect, useState } from "react";
import {
	DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
	DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
	HEX_COLOR_REGEX,
	buildSmartMobileShortName,
} from "@dental/shared";
import { ChevronDown, ChevronUp, KeyRound, Package, QrCode, ShieldAlert, ShieldCheck, Smartphone } from "lucide-react";
import {
	fetchClinicLicenseStatusApi,
	fetchClinicMobileAppSettingsApi,
	fetchClinicMobileAppTableTentApi,
	triggerClinicMobileAppBuildApi,
	updateClinicMobileAppSettingsApi,
	uploadClinicMobileAppSigningKeyApi,
	type ClinicLicenseStatusDto,
	type ClinicMobileAppApkBuildResultDto,
	type ClinicMobileAppSettingsDto,
} from "../../../services/settingsApi";
import { extractStaffTokenClaims } from "../../../lib/denteRequestHeaders";
import { readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import { getClinicProfileLabelByMode } from "../../../lib/clinicProfileCatalog";
import { DenteBadge, DenteButton, DenteCheckbox, DenteFileDropzone, DenteInput } from "../../ui/index.js";
import { ClinicOfflineLicenseSection } from "./ClinicOfflineLicenseSection";

// Соответствует backend permission: "settings.read" (whitelabelRoutes.ts:479, permissionMatrix.ts).
// В GRANULAR_STAFF_ROLES есть owner (director/admin — алиасы owner); system_admin — роль backend ROLE_PERMISSIONS.
const MOBILE_APP_READ_ROLES = new Set<string>([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"senior_nurse",
	"system_admin",
]);

export function extractRoleFromStaffToken(
	staffToken: string | null | undefined,
): string | null {
	return extractStaffTokenClaims(staffToken).role;
}

export function resolveEffectiveMobileAppRole(params: {
	readonly staffToken?: string | null | undefined;
	readonly workspaceRole?: string | undefined;
}): string | undefined {
	const tokenRole = extractRoleFromStaffToken(params.staffToken);
	if (tokenRole) return tokenRole;
	const fallback = params.workspaceRole?.trim();
	return fallback ? fallback : undefined;
}

export function canReadMobileAppSettingsRole(
	role: string | undefined,
	profileMode: string | undefined,
): boolean {
	if (profileMode === "solo_doctor") return true;
	if (!role) return false;
	return MOBILE_APP_READ_ROLES.has(role.trim().toLowerCase());
}

// Соответствует backend permission: "settings.write" (whitelabelRoutes.ts:631,653)
// В GRANULAR_STAFF_ROLES есть owner (director/admin — алиасы owner); system_admin — роль backend ROLE_PERMISSIONS.
// manager не имеет settings.write на сервере, поэтому убран, чтобы исключить ложный UI -> 403.
const MOBILE_APP_BUILD_ROLES = new Set<string>([
	"owner",
	"director",
	"admin",
	"system_admin",
]);

// Соответствует backend permission: { anyOf: ["settings.write", "system.it_admin"] } (licensingRoutes.ts:62).
const OFFLINE_LICENSE_MANAGE_ROLES = new Set<string>([
	"owner",
	"director",
	"admin",
	"system_admin",
	"head_doctor",
]);

export function canManageOfflineLicenseRole(
	role: string | undefined,
	profileMode: string | undefined,
): boolean {
	if (profileMode === "solo_doctor") return true;
	if (!role) return false;
	return OFFLINE_LICENSE_MANAGE_ROLES.has(role.trim().toLowerCase());
}

function formatApkBuildStatusLabel(status?: string | null): {
	readonly label: string;
	readonly tone: "neutral" | "info" | "success" | "warning" | "danger";
} {
	switch (status) {
		case "ready":
			return { label: "Сборка готова", tone: "success" };
		case "queued":
			return { label: "В очереди сборки", tone: "info" };
		case "building":
			return { label: "Собирается", tone: "info" };
		case "signing_key_missing":
			return { label: "Нужен ключ подписи", tone: "warning" };
		case "failed":
			return { label: "Ошибка сборки", tone: "danger" };
		default:
			return { label: "Ещё не собиралось", tone: "neutral" };
	}
}

async function encodeFileToBase64(file: File): Promise<string> {
	const buf = await file.arrayBuffer();
	const bytes = new Uint8Array(buf);
	let binary = "";
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
	}
	return btoa(binary);
}

const PLAN_TIER_LABELS: Readonly<Record<string, string>> = {
	solo_doctor: getClinicProfileLabelByMode("solo_doctor"),
	solo: getClinicProfileLabelByMode("solo"),
	small_clinic: getClinicProfileLabelByMode("small_clinic"),
	standard_clinic: getClinicProfileLabelByMode("standard_clinic"),
	network: getClinicProfileLabelByMode("network"),
	network_clinic: getClinicProfileLabelByMode("network_clinic"),
	network_center: getClinicProfileLabelByMode("network_center"),
	enterprise: getClinicProfileLabelByMode("enterprise"),
};

export interface ResolvedLicenseBadgeState {
	readonly tone: "neutral" | "info" | "success" | "warning" | "danger";
	readonly label: string;
	readonly isAlert: boolean;
}

export function resolveLicenseBadgeState(
	license: ClinicLicenseStatusDto,
): ResolvedLicenseBadgeState {
	const planLabel = formatLicensePlanTierLabel(license.planTier);
	if (license.status === "expired_soft_warning") {
		return { tone: "danger", label: `${planLabel} · Истекла`, isAlert: true };
	}
	if (license.status === "grace_period") {
		return { tone: "warning", label: `${planLabel} · Льготный период`, isAlert: true };
	}
	if (license.status === "trial") {
		return { tone: "info", label: `${planLabel} · Пробный период`, isAlert: false };
	}
	// status === "active": никогда не показываем зелёный success при signatureValid === false
	if (!license.signatureValid) {
		return license.licenseId !== null
			? { tone: "warning", label: `${planLabel} · Требует проверки`, isAlert: true }
			: { tone: "neutral", label: `${planLabel} · Без подписи`, isAlert: false };
	}
	return {
		tone: "success",
		label: license.isOfflineVerified ? `${planLabel} · Офлайн-сертификат` : planLabel,
		isAlert: false,
	};
}

function formatLicensePlanTierLabel(rawTier?: string | null): string {
	const key = (rawTier ?? "").trim().toLowerCase();
	if (!key) return "Тариф не указан";
	const mapped = PLAN_TIER_LABELS[key];
	if (mapped) return `Тариф: ${mapped}`;
	if (/^[a-z0-9_]+$/.test(key)) return "Тариф не указан";
	return `Тариф: ${rawTier}`;
}

export { buildSmartMobileShortName };

export function resolveMobileAppBrandColors(
	config: Pick<ClinicMobileAppSettingsDto, "themeColor" | "backgroundColor"> | null | undefined,
): { readonly themeColor: string; readonly backgroundColor: string } {
	const rawTheme = config?.themeColor?.trim() ?? "";
	const rawBg = config?.backgroundColor?.trim() ?? "";
	return {
		themeColor: HEX_COLOR_REGEX.test(rawTheme)
			? rawTheme
			: DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
		backgroundColor: HEX_COLOR_REGEX.test(rawBg)
			? rawBg
			: DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
	};
}

export interface ClinicMobileAppSaveGuardResult {
	readonly allowed: boolean;
	readonly warningMessage?: string | undefined;
}

export function canPersistMobileAppDraft(params: {
	readonly appConfig: ClinicMobileAppSettingsDto | null;
	readonly mobileAppLoadError: string | null;
}): ClinicMobileAppSaveGuardResult {
	if (params.mobileAppLoadError || !params.appConfig) {
		return {
			allowed: false,
			warningMessage:
				"Сначала загрузите текущие настройки приложения, чтобы не перезаписать их пустыми полями.",
		};
	}
	return { allowed: true };
}

export interface ClinicMobileAppAndLicenseCardProps {
	readonly roleOverride?: string | undefined;
	readonly clinicModeOverride?: string | undefined;
	readonly initialLicense?: ClinicLicenseStatusDto | null | undefined;
	readonly initialLicenseError?: string | null | undefined;
	readonly initialMobileAppError?: string | null | undefined;
	readonly defaultCertSectionOpen?: boolean | undefined;
}

export const ClinicMobileAppAndLicenseCard: React.FC<ClinicMobileAppAndLicenseCardProps> = ({
	roleOverride,
	clinicModeOverride,
	initialLicense = null,
	initialLicenseError = null,
	initialMobileAppError = null,
	defaultCertSectionOpen = false,
} = {}) => {
	const storeRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeProfileMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const effectiveRole =
		roleOverride ??
		resolveEffectiveMobileAppRole({
			staffToken: readDenteStaffToken(),
			workspaceRole: storeRole,
		});
	const profileMode = clinicModeOverride ?? storeProfileMode;
	const canReadMobileApp = canReadMobileAppSettingsRole(effectiveRole, profileMode);
	const canManageAndroidBuild =
		profileMode === "solo_doctor" ||
		(effectiveRole !== undefined && MOBILE_APP_BUILD_ROLES.has(effectiveRole.trim().toLowerCase()));
	const canManageOfflineLicense = canManageOfflineLicenseRole(effectiveRole, profileMode);

	const [appConfig, setAppConfig] = useState<ClinicMobileAppSettingsDto | null>(null);
	const [mobileAppLoadError, setMobileAppLoadError] = useState<string | null>(initialMobileAppError);
	const [isReloadingMobileApp, setIsReloadingMobileApp] = useState(false);
	const [license, setLicense] = useState<ClinicLicenseStatusDto | null>(initialLicense);
	const [licenseLoadError, setLicenseLoadError] = useState<string | null>(initialLicenseError);
	const [isReloadingLicense, setIsReloadingLicense] = useState(false);
	const [tableTent, setTableTent] = useState<Record<string, unknown> | null>(null);
	const [appName, setAppName] = useState("");
	const [shortName, setShortName] = useState("");
	const [clinicSlug, setClinicSlug] = useState("");
	const [androidPackageId, setAndroidPackageId] = useState("");
	const [isEnabled, setIsEnabled] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [isLoadingTent, setIsLoadingTent] = useState(false);

	const [isAndroidSectionOpen, setIsAndroidSectionOpen] = useState(false);
	const [signingKeyFileBase64, setSigningKeyFileBase64] = useState("");
	const [signingKeyFiles, setSigningKeyFiles] = useState<File[]>([]);
	const [signingKeyAlias, setSigningKeyAlias] = useState("");
	const [signingKeyPassword, setSigningKeyPassword] = useState("");
	const [isUploadingKey, setIsUploadingKey] = useState(false);
	const [isBuildingApp, setIsBuildingApp] = useState(false);
	const [androidActionError, setAndroidActionError] = useState<string | null>(null);
	const [lastBuildResult, setLastBuildResult] = useState<ClinicMobileAppApkBuildResultDto | null>(null);

	const loadCardData = useCallback(async (signal?: AbortSignal) => {
		const appPromise = canReadMobileApp
			? fetchClinicMobileAppSettingsApi(signal ? { signal } : undefined)
			: Promise.resolve(null);
		const [appRes, licRes] = await Promise.allSettled([
			appPromise,
			fetchClinicLicenseStatusApi(signal ? { signal } : undefined),
		]);
		if (signal?.aborted) return;

		if (canReadMobileApp) {
			if (appRes.status === "fulfilled" && appRes.value) {
				setAppConfig(appRes.value);
				setMobileAppLoadError(null);
				setAppName(appRes.value.appName);
				setShortName(buildSmartMobileShortName(appRes.value.appName, appRes.value.shortName));
				setClinicSlug(appRes.value.clinicSlug);
				setAndroidPackageId(appRes.value.androidPackageId ?? "");
				setIsEnabled(appRes.value.isEnabled);
			} else if (appRes.status === "rejected") {
				const isAbort = appRes.reason instanceof Error && appRes.reason.name === "AbortError";
				if (!isAbort) {
					clientLogger.warn("[ClinicMobileAppAndLicenseCard] Не удалось загрузить настройки приложения", appRes.reason, {
						module: "Settings",
					});
					const message =
						appRes.reason instanceof Error && appRes.reason.message.trim()
							? appRes.reason.message.trim()
							: "Не удалось загрузить настройки мобильного приложения клиники.";
					setMobileAppLoadError(message);
				}
			}
		}

		if (licRes.status === "fulfilled") {
			setLicense(licRes.value);
			setLicenseLoadError(null);
		} else {
			const isAbort = licRes.reason instanceof Error && licRes.reason.name === "AbortError";
			if (!isAbort) {
				clientLogger.warn("[ClinicMobileAppAndLicenseCard] Не удалось загрузить статус лицензии", licRes.reason, {
					module: "Settings",
				});
				const message =
					licRes.reason instanceof Error && licRes.reason.message.trim()
						? licRes.reason.message.trim()
						: "Не удалось загрузить статус лицензии клиники.";
				setLicenseLoadError(message);
			}
		}
	}, [canReadMobileApp]);

	const handleReloadMobileApp = useCallback(async () => {
		if (isReloadingMobileApp || !canReadMobileApp) return;
		setIsReloadingMobileApp(true);
		setMobileAppLoadError(null);
		try {
			const refreshed = await fetchClinicMobileAppSettingsApi();
			setAppConfig(refreshed);
			setAppName(refreshed.appName);
			setShortName(buildSmartMobileShortName(refreshed.appName, refreshed.shortName));
			setClinicSlug(refreshed.clinicSlug);
			setAndroidPackageId(refreshed.androidPackageId ?? "");
			setIsEnabled(refreshed.isEnabled);
		} catch (err: unknown) {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Ошибка повторной загрузки настроек приложения", err, {
				module: "Settings",
			});
			setMobileAppLoadError(
				err instanceof Error && err.message.trim()
					? err.message.trim()
					: "Не удалось загрузить настройки мобильного приложения клиники.",
			);
		} finally {
			setIsReloadingMobileApp(false);
		}
	}, [isReloadingMobileApp, canReadMobileApp]);

	const handleReloadLicense = useCallback(async () => {
		if (isReloadingLicense) return;
		setIsReloadingLicense(true);
		setLicenseLoadError(null);
		try {
			const refreshed = await fetchClinicLicenseStatusApi();
			setLicense(refreshed);
		} catch (err: unknown) {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Ошибка повторной загрузки лицензии", err, {
				module: "Settings",
			});
			setLicenseLoadError(
				err instanceof Error && err.message.trim()
					? err.message.trim()
					: "Не удалось загрузить статус лицензии клиники.",
			);
		} finally {
			setIsReloadingLicense(false);
		}
	}, [isReloadingLicense]);

	useEffect(() => {
		if (typeof fetch !== "function") return;
		const controller = new AbortController();
		void loadCardData(controller.signal);
		return () => controller.abort();
	}, [loadCardData]);

	const handleSaveMobileApp = useCallback(async () => {
		if (isSaving) return;
		const saveGuard = canPersistMobileAppDraft({ appConfig, mobileAppLoadError });
		if (!saveGuard.allowed) {
			showToast(
				saveGuard.warningMessage ??
					"Сначала загрузите текущие настройки приложения, чтобы не перезаписать их пустыми полями.",
				"warning",
			);
			return;
		}
		const trimmedName = appName.trim();
		const trimmedShort = buildSmartMobileShortName(trimmedName, shortName);
		if (!trimmedName) {
			showToast("Укажите название мобильного приложения клиники", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const brandColors = resolveMobileAppBrandColors(appConfig);
			const saved = await updateClinicMobileAppSettingsApi({
				clinicSlug: clinicSlug.trim() || undefined,
				appName: trimmedName,
				shortName: trimmedShort,
				themeColor: brandColors.themeColor,
				backgroundColor: brandColors.backgroundColor,
				androidPackageId: androidPackageId.trim() || null,
				isEnabled,
			});
			setAppConfig(saved);
			setClinicSlug(saved.clinicSlug);
			setAndroidPackageId(saved.androidPackageId ?? "");
			showToast("Настройки мобильного приложения сохранены", "success");
		} catch (err: unknown) {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Ошибка сохранения мобильного приложения", err, {
				module: "Settings",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить настройки мобильного приложения",
				"error",
			);
		} finally {
			setIsSaving(false);
		}
	}, [isSaving, mobileAppLoadError, appName, shortName, clinicSlug, androidPackageId, appConfig, isEnabled]);

	const handleSelectSigningKeyFiles = useCallback(async (files: File[]) => {
		const file = files[0];
		if (!file) return;
		setAndroidActionError(null);
		if (file.size < 64 || file.size > 256 * 1024) {
			setAndroidActionError("Файл ключа подписи должен быть размером от 64 байт до 256 КБ.");
			return;
		}
		try {
			const base64 = await encodeFileToBase64(file);
			setSigningKeyFileBase64(base64);
			setSigningKeyFiles([file]);
		} catch (err: unknown) {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Ошибка чтения файла ключа подписи", err, {
				module: "Settings",
			});
			setAndroidActionError("Не удалось прочитать выбранный файл ключа. Выберите файл повторно.");
		}
	}, []);

	const handleUploadSigningKey = useCallback(async () => {
		if (isUploadingKey) return;
		setAndroidActionError(null);
		if (!signingKeyFileBase64) {
			setAndroidActionError("Выберите файл ключа подписи приложения.");
			return;
		}
		if (!signingKeyAlias.trim()) {
			setAndroidActionError("Укажите имя ключа подписи.");
			return;
		}
		if (signingKeyPassword.length < 4) {
			setAndroidActionError("Пароль ключа должен быть не короче 4 символов.");
			return;
		}
		setIsUploadingKey(true);
		try {
			await uploadClinicMobileAppSigningKeyApi({
				keystoreBase64: signingKeyFileBase64,
				keyAlias: signingKeyAlias.trim(),
				keyPassword: signingKeyPassword,
			});
			setAppConfig((prev) => (prev ? { ...prev, hasSigningKeystore: true } : prev));
			setSigningKeyFileBase64("");
			setSigningKeyFiles([]);
			setSigningKeyPassword("");
			showToast("Ключ подписи приложения сохранён", "success");
		} catch (err: unknown) {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Ошибка загрузки ключа подписи", {
				module: "Settings",
				reason: err instanceof Error ? err.message : "unknown",
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить ключ подписи приложения. Проверьте файл и повторите попытку.";
			setAndroidActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsUploadingKey(false);
		}
	}, [isUploadingKey, signingKeyFileBase64, signingKeyAlias, signingKeyPassword]);

	const handleBuildAndroidApp = useCallback(async () => {
		if (isBuildingApp) return;
		setAndroidActionError(null);
		setIsBuildingApp(true);
		try {
			const result = await triggerClinicMobileAppBuildApi({
				androidPackageId: androidPackageId.trim() || undefined,
			});
			setLastBuildResult(result);
			setAppConfig((prev) =>
				prev
					? {
							...prev,
							apkBuildStatus: result.status,
							androidPackageId: result.androidPackageId ?? prev.androidPackageId,
						}
					: prev,
			);
			if (result.status === "signing_key_missing" || result.status === "failed") {
				const msg =
					result.errorMessage ||
					"Сначала загрузите ключ подписи приложения, затем запустите сборку.";
				setAndroidActionError(msg);
				showToast(msg, "warning");
			} else {
				showToast("Сборка мобильного приложения для Android поставлена в очередь", "success");
			}
		} catch (err: unknown) {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Ошибка запуска сборки приложения", err, {
				module: "Settings",
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось запустить сборку мобильного приложения. Повторите попытку.";
			setAndroidActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsBuildingApp(false);
		}
	}, [isBuildingApp, androidPackageId]);

	const handleLoadTableTent = useCallback(async () => {
		if (isLoadingTent) return;
		setIsLoadingTent(true);
		try {
			const payload = await fetchClinicMobileAppTableTentApi();
			setTableTent(payload);
			showToast("Макет QR-карточки для стойки загружен", "success");
		} catch (err: unknown) {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Ошибка загрузки QR-карточки для стойки", err, {
				module: "Settings",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Сначала сохраните настройки мобильного приложения, затем загрузите QR-карточку для стойки",
				"warning",
			);
		} finally {
			setIsLoadingTent(false);
		}
	}, [isLoadingTent]);

	const tentUrl =
		tableTent && typeof tableTent.installUrl === "string"
			? tableTent.installUrl
			: tableTent && typeof tableTent.url === "string"
				? tableTent.url
				: null;

	return (
		<div
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4 flex flex-col gap-4"
			data-testid="clinic-mobile-app-license-card"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-2">
					<Smartphone className="w-4 h-4 text-[var(--primary-text)] shrink-0" strokeWidth={1.75} />
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
						{canReadMobileApp ? "Мобильное приложение клиники и лицензия" : "Лицензия клиники"}
					</h3>
				</div>
				{license ? (() => {
					const badgeState = resolveLicenseBadgeState(license);
					const BadgeIcon = badgeState.isAlert ? ShieldAlert : ShieldCheck;
					return (
						<div className="flex flex-wrap items-center gap-2">
							<span data-testid="clinic-license-status-badge" className="inline-flex">
								<DenteBadge
									tone={badgeState.tone}
									icon={<BadgeIcon strokeWidth={1.75} />}
								>
									{badgeState.label}
								</DenteBadge>
							</span>
							{license.status === "active" && typeof license.daysRemaining === "number" && license.daysRemaining > 0 ? (
								<DenteBadge tone="neutral">Осталось {license.daysRemaining} дн.</DenteBadge>
							) : null}
							{license.status === "grace_period" && typeof license.graceDaysRemaining === "number" && license.graceDaysRemaining > 0 ? (
								<DenteBadge tone="warning">Льготный период: {license.graceDaysRemaining} дн.</DenteBadge>
							) : null}
							{typeof license.maxChairs === "number" ? (
								<DenteBadge tone="neutral">До {license.maxChairs} кресел</DenteBadge>
							) : null}
						</div>
					);
				})() : null}
			</div>

			{licenseLoadError ? (
				<div
					className="text-xs text-[var(--bad-fg)] px-3 py-2 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-fg)]/20 flex flex-wrap items-center justify-between gap-2"
					role="alert"
					data-testid="clinic-license-load-error"
				>
					<span className="flex-1 min-w-0">{licenseLoadError}</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={isReloadingLicense}
						onClick={() => void handleReloadLicense()}
						data-testid="clinic-license-load-retry-btn"
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{license?.softBannerRequired && license.bannerMessageRu ? (
				<div
					className={
						license.status === "expired_soft_warning"
							? "text-xs text-[var(--bad-fg)] px-3 py-2 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-fg)]/20"
							: "text-xs text-[var(--warn-fg)] px-3 py-2 rounded-lg bg-[var(--warn-bg)] border border-[var(--warn-fg)]/25"
					}
					role="status"
					data-testid="clinic-license-soft-banner"
				>
					{license.bannerMessageRu}
				</div>
			) : null}

			{canReadMobileApp && mobileAppLoadError ? (
				<div
					className="text-xs text-[var(--bad-fg)] px-3 py-2 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-fg)]/20 flex flex-wrap items-center justify-between gap-2"
					role="alert"
					data-testid="clinic-mobile-app-load-error"
				>
					<span className="flex-1 min-w-0">
						{mobileAppLoadError} Сохранение отключено до успешной загрузки, чтобы не перезаписать настройки пустыми полями.
					</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={isReloadingMobileApp}
						onClick={() => void handleReloadMobileApp()}
						data-testid="clinic-mobile-app-load-retry-btn"
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{canReadMobileApp ? (
				<>
					<div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1.15fr)_minmax(0,1fr)] gap-3 min-w-0">
						<DenteInput
							label="Название приложения"
							value={appName}
							containerClassName="min-w-0 w-full"
							onChange={(e) => setAppName(e.target.value)}
							placeholder="Например: Стоматология Улыбка"
						/>
						<DenteInput
							label="Короткое имя на экране"
							value={shortName}
							containerClassName="min-w-0 w-full"
							onChange={(e) => setShortName(e.target.value)}
							placeholder="Улыбка"
						/>
						<DenteInput
							label="Адрес кабинета пациента"
							value={clinicSlug}
							containerClassName="min-w-0 w-full"
							onChange={(e) => setClinicSlug(e.target.value)}
							placeholder="ulybka-clinic"
						/>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-3">
						<DenteCheckbox
							checked={isEnabled}
							onCheckedChange={setIsEnabled}
							label="Включить мобильный кабинет для пациентов клиники"
						/>

						<div className="flex flex-wrap items-center gap-2 max-md:w-full">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isLoadingTent}
								leftIcon={<QrCode strokeWidth={1.75} />}
								onClick={() => void handleLoadTableTent()}
								className="max-md:w-full"
								data-testid="clinic-mobile-app-table-tent-btn"
							>
								QR-карточка для стойки
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isSaving}
								onClick={() => void handleSaveMobileApp()}
								className="max-md:w-full"
								data-testid="clinic-mobile-app-save-btn"
							>
								Сохранить приложение
							</DenteButton>
						</div>
					</div>

					{tentUrl ? (
						<div className="text-xs text-[var(--ink-muted)] px-3 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] break-all">
							Ссылка для установки на ресепшене: <strong className="text-[var(--ink)]">{tentUrl}</strong>
						</div>
					) : null}
				</>
			) : null}

			{canManageOfflineLicense ? (
				<ClinicOfflineLicenseSection
					defaultOpen={defaultCertSectionOpen}
					onActivated={(updated) => {
						setLicense(updated);
						setLicenseLoadError(null);
					}}
				/>
			) : null}

			{canManageAndroidBuild ? (
				<div
					className="pt-3 border-t border-[var(--line)] space-y-3"
					data-testid="clinic-mobile-app-android-section"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								multiline
								className="max-w-full text-left"
								leftIcon={<Package className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
								rightIcon={
									isAndroidSectionOpen ? (
										<ChevronUp className="w-4 h-4 shrink-0" strokeWidth={1.75} />
									) : (
										<ChevronDown className="w-4 h-4 shrink-0" strokeWidth={1.75} />
									)
								}
								onClick={() => setIsAndroidSectionOpen((v) => !v)}
								data-testid="clinic-mobile-app-android-toggle-btn"
							>
								Сборка Android
							</DenteButton>
							<DenteBadge tone={formatApkBuildStatusLabel(appConfig?.apkBuildStatus).tone}>
								{formatApkBuildStatusLabel(appConfig?.apkBuildStatus).label}
							</DenteBadge>
							{appConfig?.hasSigningKeystore ? (
								<DenteBadge tone="success" icon={<KeyRound className="w-3 h-3" strokeWidth={1.75} />}>
									Ключ подписи загружен
								</DenteBadge>
							) : null}
						</div>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isBuildingApp}
							onClick={() => void handleBuildAndroidApp()}
							data-testid="clinic-mobile-app-build-android-btn"
						>
							Собрать приложение для Android
						</DenteButton>
					</div>

					{isAndroidSectionOpen ? (
						<div
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3"
							data-testid="clinic-mobile-app-android-form"
						>
							<div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
								<DenteInput
									label="Идентификатор пакета Android"
									value={androidPackageId}
									onChange={(e) => setAndroidPackageId(e.target.value)}
									placeholder="ru.clinic.patient"
									data-testid="clinic-mobile-app-package-input"
								/>
								<DenteInput
									label="Имя ключа подписи"
									value={signingKeyAlias}
									onChange={(e) => setSigningKeyAlias(e.target.value)}
									placeholder="clinic-release"
									data-testid="clinic-mobile-app-key-alias-input"
								/>
								<DenteInput
									label="Пароль ключа подписи"
									type="password"
									autoComplete="new-password"
									value={signingKeyPassword}
									onChange={(e) => setSigningKeyPassword(e.target.value)}
									placeholder="От 4 символов"
									data-testid="clinic-mobile-app-key-password-input"
								/>
							</div>

							<div className="space-y-3">
								<DenteFileDropzone
									compact
									multiple={false}
									accept=".p12,.pfx,.jks,.keystore"
									maxBytes={256 * 1024}
									files={signingKeyFiles}
									onFilesSelected={(files) => void handleSelectSigningKeyFiles(files)}
									onRemoveFile={() => {
										setSigningKeyFiles([]);
										setSigningKeyFileBase64("");
									}}
									onReject={(reason) => setAndroidActionError(reason)}
									label="Файл ключа подписи приложения"
									title="Перетащите файл ключа или выберите на компьютере"
									hint="Форматы P12, PFX или JKS, размер до 256 КБ"
									selectLabel="Выбрать файл ключа"
									showImagePreviews={false}
									testId="clinic-mobile-app-key-dropzone"
								/>

								<div className="flex justify-end">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={isUploadingKey}
										leftIcon={<KeyRound className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
										onClick={() => void handleUploadSigningKey()}
										data-testid="clinic-mobile-app-upload-key-btn"
									>
										Сохранить ключ подписи
									</DenteButton>
								</div>
							</div>
						</div>
					) : null}

					{androidActionError ? (
						<div
							className="text-xs text-[var(--bad-fg)] px-3 py-2 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-fg)]/20 flex items-center justify-between gap-2"
							data-testid="clinic-mobile-app-android-error"
						>
							<span>{androidActionError}</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => void handleBuildAndroidApp()}
							>
								Повторить
							</DenteButton>
						</div>
					) : null}

					{lastBuildResult && lastBuildResult.status === "queued" ? (
						<div
							className="text-xs text-[var(--ink-muted)] px-3 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]"
							data-testid="clinic-mobile-app-build-status-note"
						>
							Сборка для пакета <strong className="text-[var(--ink)]">{lastBuildResult.androidPackageId}</strong> поставлена в очередь.
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
};

export default ClinicMobileAppAndLicenseCard;
