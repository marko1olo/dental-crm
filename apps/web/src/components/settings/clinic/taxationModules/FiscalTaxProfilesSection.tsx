import React, { useCallback, useEffect, useState } from "react";
import {
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import type {
	Ffd12VatRate,
	MixedVatTaxSystem,
	UsnVatRegime,
} from "@dental/shared";
import { AlertCircle, Percent, RefreshCw, Save } from "lucide-react";
import {
	fetchFiscalTaxProfilesApi,
	formatTaxSystemHumanLabel,
	formatVatRateHumanLabel,
	saveFiscalTaxProfileApi,
	type ClinicTaxProfileDto,
} from "../../../cashbox/v3F1F2CashboxApi";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { useAppStore } from "../../../../store/appStore";
import { showToast } from "../../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteDateInput,
	DenteSelect,
	type DenteSelectOption,
} from "../../../ui";
import type { CanonicalTaxationSystem } from "./TaxationCardTypes";

const TAX_SYSTEM_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "usn_income", label: "УСН «Доходы»" },
	{ value: "usn_income_expense", label: "УСН «Доходы − расходы»" },
	{ value: "osn", label: "ОСНО" },
	{ value: "patent", label: "Патент" },
	{ value: "eshn", label: "ЕСХН" },
];

const USN_VAT_REGIME_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "exempt", label: "Освобождение от НДС" },
	{ value: "usn_5", label: "УСН с НДС 5%" },
	{ value: "usn_7", label: "УСН с НДС 7%" },
	{ value: "standard_10_22", label: "Общий НДС 22% / 10%" },
	{ value: "standard_10_20", label: "Общий НДС 20% / 10%" },
];

const RETAIL_VAT_RATE_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "vat_none", label: "Без НДС" },
	{ value: "vat_0", label: "НДС 0%" },
	{ value: "vat_5", label: "НДС 5%" },
	{ value: "vat_7", label: "НДС 7%" },
	{ value: "vat_10", label: "НДС 10%" },
	{ value: "vat_20", label: "НДС 20%" },
	{ value: "vat_22", label: "НДС 22%" },
];

function isMixedVatTaxSystem(value: string): value is MixedVatTaxSystem {
	return (
		value === "osn" ||
		value === "usn_income" ||
		value === "usn_income_expense" ||
		value === "eshn" ||
		value === "patent"
	);
}

function isUsnVatRegime(value: string): value is UsnVatRegime {
	return (
		value === "exempt" ||
		value === "usn_5" ||
		value === "usn_7" ||
		value === "standard_10_22" ||
		value === "standard_10_20"
	);
}

function isRetailVatRate(value: string): value is Ffd12VatRate {
	return (
		value === "vat_none" ||
		value === "vat_0" ||
		value === "vat_5" ||
		value === "vat_7" ||
		value === "vat_10" ||
		value === "vat_20" ||
		value === "vat_22"
	);
}

function canonicalToMixedVatTaxSystem(sys?: CanonicalTaxationSystem): MixedVatTaxSystem {
	if (sys === "psn") return "patent";
	if (sys === "usn_income_expense" || sys === "osn" || sys === "usn_income") return sys;
	return "usn_income";
}

export interface FiscalTaxProfilesSectionProps {
	readonly activeTaxation?: CanonicalTaxationSystem | undefined;
}

export const FiscalTaxProfilesSection: React.FC<FiscalTaxProfilesSectionProps> = ({
	activeTaxation,
}) => {
	const clinicTimezone = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedTimezone = resolveClinicTimeZone(clinicTimezone);
	const defaultEffectiveFrom = getClinicTodayYmd(resolvedTimezone);

	const [profiles, setProfiles] = useState<readonly ClinicTaxProfileDto[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [hasLoadedProfiles, setHasLoadedProfiles] = useState(false);
	const [userPickedTaxSystem, setUserPickedTaxSystem] = useState(false);

	const [taxSystem, setTaxSystem] = useState<MixedVatTaxSystem>(() =>
		canonicalToMixedVatTaxSystem(activeTaxation),
	);
	const [usnVatRegime, setUsnVatRegime] = useState<UsnVatRegime>("exempt");
	const [medicalVatExempt, setMedicalVatExempt] = useState<boolean>(true);
	const [retailDefaultVatRate, setRetailDefaultVatRate] =
		useState<Ffd12VatRate>("vat_none");
	const [effectiveFrom, setEffectiveFrom] = useState<string>(defaultEffectiveFrom);
	const [effectiveTo, setEffectiveTo] = useState<string>("");

	const [isSaving, setIsSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);

	useEffect(() => {
		if (activeTaxation && !userPickedTaxSystem && (!hasLoadedProfiles || profiles.length === 0)) {
			setTaxSystem(canonicalToMixedVatTaxSystem(activeTaxation));
		}
	}, [activeTaxation, userPickedTaxSystem, hasLoadedProfiles, profiles.length]);

	const loadProfiles = useCallback(async (signal?: AbortSignal) => {
		setIsLoading(true);
		setLoadError(null);
		try {
			const rows = await fetchFiscalTaxProfilesApi({ signal });
			if (signal?.aborted) return;
			setProfiles(rows);
			setHasLoadedProfiles(true);
			const latest = rows[0];
			if (latest) {
				setTaxSystem(latest.taxSystem);
				setUsnVatRegime(latest.usnVatRegime);
				setMedicalVatExempt(latest.medicalVatExempt);
				setRetailDefaultVatRate(latest.retailDefaultVatRate);
				setEffectiveFrom(latest.effectiveFrom);
				setEffectiveTo(latest.effectiveTo ?? "");
			} else if (activeTaxation) {
				setTaxSystem(canonicalToMixedVatTaxSystem(activeTaxation));
			}
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[FiscalTaxProfilesSection] Failed to load tax profiles", err);
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить профили НДС. Повторите попытку.",
			);
		} finally {
			if (!signal?.aborted) {
				setIsLoading(false);
			}
		}
	}, [activeTaxation]);

	useEffect(() => {
		const controller = new AbortController();
		void loadProfiles(controller.signal);
		return () => controller.abort();
	}, [loadProfiles]);

	const handleSaveProfile = async () => {
		const trimmedFrom = effectiveFrom.trim();
		const trimmedTo = effectiveTo.trim();
		if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedFrom)) {
			setSaveError("Укажите дату начала действия профиля.");
			return;
		}
		if (trimmedTo && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedTo)) {
			setSaveError("Укажите дату окончания действия профиля.");
			return;
		}
		if (trimmedTo && trimmedTo < trimmedFrom) {
			setSaveError("Дата окончания не может быть раньше даты начала действия профиля.");
			return;
		}

		setIsSaving(true);
		setSaveError(null);
		try {
			const saved = await saveFiscalTaxProfileApi({
				taxSystem,
				usnVatRegime,
				medicalVatExempt,
				retailDefaultVatRate,
				effectiveFrom: trimmedFrom,
				effectiveTo: trimmedTo ? trimmedTo : null,
			});
			setProfiles((prev) => {
				const filtered = prev.filter((item) => item.id !== saved.id);
				return [saved, ...filtered];
			});
			showToast("Профиль НДС для чеков сохранён", "success");
		} catch (err: unknown) {
			clientLogger.warn("[FiscalTaxProfilesSection] Failed to save tax profile", err);
			const msg =
				err instanceof HttpResponseError && err.code === "INVALID_TAX_PROFILE_WINDOW"
					? err.message || "Период действия профиля НДС задан некорректно или пересекается с существующим."
					: err instanceof Error
						? err.message
						: "Не удалось сохранить профиль НДС. Повторите попытку.";
			setSaveError(msg);
			showToast(msg, "error");
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<section
			data-testid="fiscal-tax-profiles-section"
			className="border-t border-[var(--line)] pt-4 flex flex-col gap-3"
			aria-label="Профиль НДС для чеков"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					<Percent className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
					<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
						Профиль НДС для чеков (медуслуги и розница)
					</h4>
					{!isLoading && !loadError && hasLoadedProfiles ? (
						profiles.length === 0 ? (
							<span data-testid="tax-profile-draft-badge">
								<DenteBadge tone="warning">Черновик — не сохранён</DenteBadge>
							</span>
						) : (
							<span data-testid="tax-profile-saved-badge">
								<DenteBadge tone="success">Сохранён</DenteBadge>
							</span>
						)
					) : null}
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
					onClick={() => void loadProfiles()}
					data-testid="btn-refresh-tax-profiles"
				>
					Обновить
				</DenteButton>
			</div>

			<p className="text-xs text-[var(--ink-muted)] m-0">
				СНО выше задаёт базовый режим кассы; этот профиль уточняет ставки НДС на 2025–2026 годы отдельно для медуслуг и розничных товаров.
			</p>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
				<DenteSelect
					label="Система налогообложения"
					value={taxSystem}
					onChange={(val) => {
						if (isMixedVatTaxSystem(val)) {
							setUserPickedTaxSystem(true);
							setTaxSystem(val);
							setSaveError(null);
						}
					}}
					options={TAX_SYSTEM_OPTIONS}
					testId="select-tax-profile-system"
				/>

				<DenteSelect
					label="Режим НДС клиники"
					value={usnVatRegime}
					onChange={(val) => {
						if (isUsnVatRegime(val)) {
							setUsnVatRegime(val);
							setSaveError(null);
						}
					}}
					options={USN_VAT_REGIME_OPTIONS}
					testId="select-tax-profile-vat-regime"
				/>

				<DenteSelect
					label="Ставка НДС для розницы"
					value={retailDefaultVatRate}
					onChange={(val) => {
						if (isRetailVatRate(val)) {
							setRetailDefaultVatRate(val);
							setSaveError(null);
						}
					}}
					options={RETAIL_VAT_RATE_OPTIONS}
					testId="select-tax-profile-retail-vat"
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteDateInput
					label="Действует с"
					value={effectiveFrom}
					clinicTimezone={resolvedTimezone}
					onChange={(next) => {
						setEffectiveFrom(next);
						setSaveError(null);
					}}
					data-testid="input-tax-profile-effective-from"
				/>

				<DenteDateInput
					label="По дату (необязательно)"
					value={effectiveTo}
					clinicTimezone={resolvedTimezone}
					onChange={(next) => {
						setEffectiveTo(next);
						setSaveError(null);
					}}
					data-testid="input-tax-profile-effective-to"
				/>
			</div>

			<DenteCheckbox
				checked={medicalVatExempt}
				onCheckedChange={(checked) => {
					setMedicalVatExempt(checked);
					setSaveError(null);
				}}
				label="Применять освобождение от НДС для медицинских услуг"
				description="Для стоматологических процедур в чеке будет указано «Без НДС», даже если по розничным товарам клиника платит НДС."
				data-testid="checkbox-tax-profile-medical-exempt"
			/>

			{saveError && (
				<div
					role="alert"
					data-testid="tax-profile-save-error"
					className="flex items-start gap-2 rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]"
				>
					<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
					<span>{saveError}</span>
				</div>
			)}

			<div className="flex justify-end">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={isSaving}
					leftIcon={<Save className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
					onClick={() => void handleSaveProfile()}
					data-testid="btn-save-tax-profile"
					className="max-sm:w-full max-sm:min-h-[44px]"
				>
					Сохранить профиль НДС
				</DenteButton>
			</div>

			{isLoading ? (
				<div className="text-xs text-[var(--ink-muted)]">Загружаем сохранённые профили НДС</div>
			) : loadError ? (
				<div
					role="alert"
					data-testid="tax-profiles-load-error"
					className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 space-y-2"
				>
					<p className="text-xs text-[var(--bad-fg)] m-0">{loadError}</p>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadProfiles()}
						data-testid="btn-retry-tax-profiles"
					>
						Повторить
					</DenteButton>
				</div>
			) : profiles.length === 0 ? (
				<div
					data-testid="tax-profiles-empty"
					className="rounded-lg border border-dashed border-[var(--line)] bg-[var(--paper)] px-3 py-2.5 text-xs text-[var(--ink-muted)]"
				>
					Значения выше — черновик на основе выбранной СНО. Проверьте даты и нажмите «Сохранить профиль НДС», чтобы записать их в кассу.
				</div>
			) : (
				<div
					data-testid="tax-profiles-list"
					className="divide-y divide-[var(--line)] rounded-lg border border-[var(--line)] bg-[var(--paper)]"
				>
					{profiles.map((profile) => (
						<div
							key={profile.id}
							data-testid={`tax-profile-row-${profile.id}`}
							className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
						>
							<div className="min-w-0 space-y-0.5">
								<div className="text-xs font-semibold text-[var(--ink)]">
									{formatTaxSystemHumanLabel(profile.taxSystem, profile.usnVatRegime)}
								</div>
								<div className="text-xs text-[var(--ink-muted)]">
									С {profile.effectiveFrom}
									{profile.effectiveTo ? ` по ${profile.effectiveTo}` : " · бессрочно"} · Розница:{" "}
									{formatVatRateHumanLabel(profile.retailDefaultVatRate)}
								</div>
							</div>
							<div className="shrink-0">
								<DenteBadge tone={profile.medicalVatExempt ? "success" : "neutral"}>
									{profile.medicalVatExempt ? "Медуслуги без НДС" : "Медуслуги с НДС"}
								</DenteBadge>
							</div>
						</div>
					))}
				</div>
			)}
		</section>
	);
};
