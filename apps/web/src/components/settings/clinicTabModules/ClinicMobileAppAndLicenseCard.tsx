import React, { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, KeyRound, Package, QrCode, ShieldCheck, Smartphone } from "lucide-react";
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
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import { DenteBadge, DenteButton, DenteCheckbox, DenteFileDropzone, DenteInput } from "../../ui/index.js";

const MOBILE_APP_BUILD_ROLES = new Set<string>([
	"owner",
	"system_admin",
	"director",
	"manager",
]);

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
	solo_doctor: "Частный кабинет",
	solo: "Частный кабинет",
	small_clinic: "Стандартная клиника",
	standard_clinic: "Стандартная клиника",
	network_clinic: "Сеть филиалов",
	network_center: "Сеть филиалов",
	enterprise: "Сеть филиалов",
};

function formatLicensePlanTierLabel(rawTier?: string | null): string {
	const key = (rawTier ?? "").trim().toLowerCase();
	if (!key) return "Лицензия активна";
	const mapped = PLAN_TIER_LABELS[key];
	if (mapped) return `Тариф: ${mapped}`;
	if (/^[a-z0-9_]+$/.test(key)) return "Лицензия активна";
	return `Тариф: ${rawTier}`;
}

export interface ClinicMobileAppAndLicenseCardProps {
	readonly roleOverride?: string | undefined;
	readonly clinicModeOverride?: string | undefined;
}

export const ClinicMobileAppAndLicenseCard: React.FC<ClinicMobileAppAndLicenseCardProps> = ({
	roleOverride,
	clinicModeOverride,
} = {}) => {
	const storeRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeProfileMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const selectedRole = roleOverride ?? storeRole;
	const profileMode = clinicModeOverride ?? storeProfileMode;
	const canManageAndroidBuild =
		profileMode === "solo_doctor" || MOBILE_APP_BUILD_ROLES.has(selectedRole);

	const [appConfig, setAppConfig] = useState<ClinicMobileAppSettingsDto | null>(null);
	const [license, setLicense] = useState<ClinicLicenseStatusDto | null>(null);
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
		const [appRes, licRes] = await Promise.allSettled([
			fetchClinicMobileAppSettingsApi(signal ? { signal } : undefined),
			fetchClinicLicenseStatusApi(signal ? { signal } : undefined),
		]);
		if (signal?.aborted) return;

		if (appRes.status === "fulfilled") {
			setAppConfig(appRes.value);
			setAppName(appRes.value.appName);
			setShortName(appRes.value.shortName);
			setClinicSlug(appRes.value.clinicSlug);
			setAndroidPackageId(appRes.value.androidPackageId ?? "");
			setIsEnabled(appRes.value.isEnabled);
		} else {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Не удалось загрузить настройки приложения", appRes.reason, {
				module: "Settings",
			});
		}

		if (licRes.status === "fulfilled") {
			setLicense(licRes.value);
		} else {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Не удалось загрузить статус лицензии", licRes.reason, {
				module: "Settings",
			});
		}
	}, []);

	useEffect(() => {
		if (typeof fetch !== "function") return;
		const controller = new AbortController();
		void loadCardData(controller.signal);
		return () => controller.abort();
	}, [loadCardData]);

	const handleSaveMobileApp = useCallback(async () => {
		if (isSaving) return;
		const trimmedName = appName.trim();
		const trimmedShort = shortName.trim() || trimmedName.slice(0, 16);
		if (!trimmedName) {
			showToast("Укажите название мобильного приложения клиники", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const saved = await updateClinicMobileAppSettingsApi({
				clinicSlug: clinicSlug.trim() || undefined,
				appName: trimmedName,
				shortName: trimmedShort,
				themeColor: appConfig?.themeColor ?? "#0D9488",
				backgroundColor: appConfig?.backgroundColor ?? "#F8FAFC",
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
	}, [isSaving, appName, shortName, clinicSlug, androidPackageId, appConfig, isEnabled]);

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
			showToast("Макет QR-тейбл-тента для ресепшена загружен", "success");
		} catch (err: unknown) {
			clientLogger.warn("[ClinicMobileAppAndLicenseCard] Ошибка загрузки QR-тейбл-тента", err, {
				module: "Settings",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Сначала сохраните настройки мобильного приложения, затем загрузите QR-тейбл-тент",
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
					<Smartphone className="w-4 h-4 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
						Мобильное приложение клиники и лицензия
					</h3>
				</div>
				{license ? (
					<div className="flex flex-wrap items-center gap-2">
						<DenteBadge tone={license.isValid === false ? "warning" : "success"} icon={<ShieldCheck strokeWidth={1.75} />}>
							{formatLicensePlanTierLabel(license.planTier)}
						</DenteBadge>
						{typeof license.maxChairs === "number" ? (
							<DenteBadge tone="neutral">До {license.maxChairs} кресел</DenteBadge>
						) : null}
					</div>
				) : null}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
				<DenteInput
					label="Название приложения"
					value={appName}
					onChange={(e) => setAppName(e.target.value)}
					placeholder="Например: Стоматология Улыбка"
				/>
				<DenteInput
					label="Короткое имя на экране"
					value={shortName}
					onChange={(e) => setShortName(e.target.value)}
					placeholder="Улыбка"
				/>
				<DenteInput
					label="Адрес кабинета пациента"
					value={clinicSlug}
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

				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isLoadingTent}
						leftIcon={<QrCode strokeWidth={1.75} />}
						onClick={() => void handleLoadTableTent()}
						data-testid="clinic-mobile-app-table-tent-btn"
					>
						QR-тейбл-тент
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isSaving}
						onClick={() => void handleSaveMobileApp()}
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
								className="max-w-full whitespace-normal text-left"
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
							<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
							className="text-xs text-[var(--danger)] px-3 py-2 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/20 flex items-center justify-between gap-2"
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
