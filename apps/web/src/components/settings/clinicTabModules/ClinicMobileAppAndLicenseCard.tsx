import React, { useCallback, useEffect, useState } from "react";
import { QrCode, ShieldCheck, Smartphone } from "lucide-react";
import {
	fetchClinicLicenseStatusApi,
	fetchClinicMobileAppSettingsApi,
	fetchClinicMobileAppTableTentApi,
	updateClinicMobileAppSettingsApi,
	type ClinicLicenseStatusDto,
	type ClinicMobileAppSettingsDto,
} from "../../../services/settingsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteBadge, DenteButton, DenteCheckbox, DenteInput } from "../../ui/index.js";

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

export const ClinicMobileAppAndLicenseCard: React.FC = () => {
	const [appConfig, setAppConfig] = useState<ClinicMobileAppSettingsDto | null>(null);
	const [license, setLicense] = useState<ClinicLicenseStatusDto | null>(null);
	const [tableTent, setTableTent] = useState<Record<string, unknown> | null>(null);
	const [appName, setAppName] = useState("");
	const [shortName, setShortName] = useState("");
	const [clinicSlug, setClinicSlug] = useState("");
	const [isEnabled, setIsEnabled] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [isLoadingTent, setIsLoadingTent] = useState(false);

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
				isEnabled,
			});
			setAppConfig(saved);
			setClinicSlug(saved.clinicSlug);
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
	}, [isSaving, appName, shortName, clinicSlug, appConfig, isEnabled]);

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
		</div>
	);
};

export default ClinicMobileAppAndLicenseCard;
