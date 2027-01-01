import React, { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
	Bell,
	ClipboardCheck,
	CreditCard,
	FileCheck,
	Package,
	Plus,
	Save,
	Trash2,
	Volume2,
} from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteInput,
	DenteSelect,
	DenteSlider,
} from "../../../../components/ui/index.js";
import { generateUuidV7 } from "../../../../components/warranty/warrantyIdUtils";
import { hasAuthenticatedSession } from "../../../../lib/denteRequestHeaders";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../../../../lib/query/index.js";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { CLINIC_PROFILE_ARCHETYPES } from "../../../../lib/clinicProfileCatalog";
import { parseStrictFiniteNumber } from "../../../../utils/strictNumberParsing";
import {
	fetchResolvedSettingsMapApi,
	readSettingsErrorMessage,
	saveSettingsBatchItemsApi,
} from "../../../../services/settingsApi";
import {
	CLINICAL_V2_KEYS,
	DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
	INFORMED_CONSENT_TEMPLATES,
	applyClinicalScalePreset,
	hydrateClinicalSettingsFromResolved,
	mapClinicalSettingsToBatchItems,
	type ClinicalAutonomySettings,
	type ClinicalFiscalizationMode,
	type ClinicalPresetId,
} from "./clinicalSettingsPresets";

export interface ClinicalAutonomySectionProps {
	readonly organizationId?: string | undefined;
}

const NON_NEGATIVE_INT_ERROR = "Укажите целое число от 0, например 5 или 10.";

const NonNegativeIntDraftInput: React.FC<{
	readonly label: string;
	readonly value: number;
	readonly onValidChange: (next: number) => void;
}> = ({ label, value, onValidChange }) => {
	const [raw, setRaw] = useState<string>(() => (Number.isFinite(value) ? String(value) : ""));
	const [lastSynced, setLastSynced] = useState<number>(value);
	const [error, setError] = useState<string | null>(null);
	const lastCommittedRef = useRef<number>(value);

	if (value !== lastSynced) {
		setLastSynced(value);
		if (value !== lastCommittedRef.current) {
			lastCommittedRef.current = value;
			setRaw(Number.isFinite(value) ? String(value) : "");
			setError(null);
		}
	}

	const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const nextRaw = e.target.value;
		setRaw(nextRaw);
		if (nextRaw.trim() === "") {
			setError(null);
			lastCommittedRef.current = 0;
			onValidChange(0);
			return;
		}
		const parsed = parseStrictFiniteNumber(nextRaw);
		if (parsed === null || !Number.isInteger(parsed) || parsed < 0) {
			setError(NON_NEGATIVE_INT_ERROR);
			return;
		}
		setError(null);
		lastCommittedRef.current = parsed;
		onValidChange(parsed);
	};

	return (
		<DenteInput
			label={label}
			type="text"
			inputMode="numeric"
			value={raw}
			onChange={handleChange}
			error={error ?? undefined}
		/>
	);
};

export const ClinicalAutonomySection: React.FC<ClinicalAutonomySectionProps> = ({
	organizationId,
}) => {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId(organizationId);

	const [settings, setSettings] = useState<ClinicalAutonomySettings>(
		DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
	);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const [newPackageItemName, setNewPackageItemName] = useState<string>("");
	const [newPackageItemUnit, setNewPackageItemUnit] = useState<string>("шт");

	useEffect(() => {
		if (!hasAuthenticatedSession() || typeof fetch === "undefined") return;
		const controller = new AbortController();
		setIsLoading(true);

		const loadFromServer = async () => {
			try {
				const resolvedMap = await fetchResolvedSettingsMapApi(
					Object.values(CLINICAL_V2_KEYS),
					undefined,
					undefined,
					{ signal: controller.signal },
				);
				setSettings(hydrateClinicalSettingsFromResolved(resolvedMap));
			} catch (err) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[ClinicalAutonomy] Error hydrating clinical settings", err, {
					module: "ClinicalAutonomySection",
				});
			} finally {
				setIsLoading(false);
			}
		};

		void loadFromServer();
		return () => controller.abort();
	}, []);

	const updateSettings = useCallback(
		(partial: Partial<ClinicalAutonomySettings>) => {
			setSettings((prev) => ({ ...prev, ...partial }));
		},
		[],
	);

	const toggleBoolean = useCallback(
		(key: keyof ClinicalAutonomySettings) => {
			setSettings((prev) => {
				const curr = prev[key];
				if (typeof curr !== "boolean") return prev;
				return { ...prev, [key]: !curr };
			});
		},
		[],
	);

	const saveToDatabase = useCallback(
		async (nextSettings: ClinicalAutonomySettings, reason = "clinical_autonomy_ui") => {
			setIsSaving(true);
			try {
				const items = mapClinicalSettingsToBatchItems(nextSettings, "org");
				await saveSettingsBatchItemsApi(items, reason);
				await queryClient.invalidateQueries({
					queryKey: clinicQueryKeys.settings.all(orgId),
				});
				showToast("Клинические настройки сохранены", "success");
			} catch (err) {
				clientLogger.error("[ClinicalAutonomy] Save batch failed", err, {
					module: "ClinicalAutonomySection",
				});
				showToast(
					readSettingsErrorMessage(
						err,
						"Не удалось сохранить клинические настройки",
					),
					"error",
				);
			} finally {
				setIsSaving(false);
			}
		},
		[orgId, queryClient],
	);

	const handleApplyPreset = (presetId: ClinicalPresetId) => {
		const presetSettings = applyClinicalScalePreset(presetId);
		setSettings(presetSettings);
		void saveToDatabase(presetSettings, `clinical_preset_${presetId}`);
	};

	const handleAddPackageItem = () => {
		const trimmed = newPackageItemName.trim();
		if (!trimmed) {
			showToast("Введите наименование расходного материала", "warning");
			return;
		}
		const item = {
			id: generateUuidV7(),
			name: trimmed,
			quantity: 1,
			unit: newPackageItemUnit.trim() || "шт",
		};
		updateSettings({
			anestheticPackageItems: [...settings.anestheticPackageItems, item],
		});
		setNewPackageItemName("");
	};

	const handleRemovePackageItem = (id: string) => {
		updateSettings({
			anestheticPackageItems: settings.anestheticPackageItems.filter(
				(item) => item.id !== id,
			),
		});
	};

	return (
		<section
			className="space-y-5"
			data-testid="clinical-autonomy-section"
			aria-label="Автономия врача и правила приёма"
		>
			<DenteCard className="p-4 sm:p-5 space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--line)] pb-3.5">
					<div className="min-w-0">
						<h3 className="m-0 text-base font-semibold text-[var(--ink)]">
							Клиническая автономия, техкарты и работа кресла
						</h3>
						<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)] whitespace-normal">
							Настройки хранятся в базе клиники и применяются ко всем рабочим местам.
							{isLoading ? " Обновление данных" : ""}
						</p>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						clinicalAutonomy={true}
						loading={isSaving}
						onClick={() => void saveToDatabase(settings)}
						leftIcon={<Save className="w-4 h-4 shrink-0" />}
						className="max-md:w-full"
						data-testid="btn-save-clinical-autonomy"
					>
						{isSaving ? "Сохраняем" : "Сохранить"}
					</DenteButton>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
					{(
						[
							{
								id: "solo",
								title: CLINIC_PROFILE_ARCHETYPES.solo_doctor.title,
								desc: "Физиологическая норма сразу, скидки до 100%, без лишнего интеркома.",
							},
							{
								id: "standard",
								title: CLINIC_PROFILE_ARCHETYPES.standard_clinic.title,
								desc: "Автосписание по техкарте, фоновый запас склада и вызов ассистента.",
							},
							{
								id: "network",
								title: CLINIC_PROFILE_ARCHETYPES.network_center.title,
								desc: "Расширенные эндодонтические и хирургические протоколы с резервом склада.",
							},
						] as const
					).map((preset) => (
						<DenteButton
							key={preset.id}
							type="button"
							variant="secondary"
							multiline={true}
							onClick={() => handleApplyPreset(preset.id)}
							data-testid={`clinical-preset-${preset.id}`}
							className="h-auto min-h-[44px] w-full p-3 rounded-xl bg-[var(--paper-soft)] flex-col items-start justify-start gap-1 text-left"
						>
							<span className="block text-xs font-semibold text-[var(--ink)] leading-snug">
								{preset.title}
							</span>
							<span className="block mt-1 text-xs font-normal text-[var(--ink-muted)] leading-snug">
								{preset.desc}
							</span>
						</DenteButton>
					))}
				</div>
			</DenteCard>

			<DenteCard className="p-4 sm:p-5 space-y-4">
				<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
					<ClipboardCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span>Протоколы приёма, согласия и архив снимков</span>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
					{(
						[
							{
								key: "autofillSoapNormalByDefault",
								title: "Подставлять физиологическую норму сразу",
								hint: "Убирает ручной ввод для типовых здоровых показателей.",
							},
							{
								key: "requireThermalTests",
								title: "Подсказывать термопробу при эндодонтии",
								hint: "Не блокирует сохранение карты, служит подсказкой врачу.",
							},
							{
								key: "requirePercussionData",
								title: "Подсказывать оценку перкуссии при боли",
								hint: "Мягкий ориентир для протокола осмотра.",
							},
							{
								key: "requireProbingDepth",
								title: "Замер глубины карманов при пародонтите",
								hint: "Отображает поля пародонтограммы в активном шаблоне.",
							},
						] as const
					).map((flag) => (
						<div
							key={flag.key}
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
						>
							<DenteCheckbox
								checked={Boolean(settings[flag.key])}
								onCheckedChange={() => toggleBoolean(flag.key)}
								label={flag.title}
								description={flag.hint}
							/>
						</div>
					))}
				</div>

				<div className="space-y-2 pt-1">
					<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
						<FileCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<span>Шаблон информированного согласия по умолчанию</span>
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
						{INFORMED_CONSENT_TEMPLATES.map((tpl) => {
							const active = settings.informedConsentTemplate === tpl.key;
							return (
								<DenteButton
									key={tpl.key}
									type="button"
									variant="secondary"
									multiline={true}
									onClick={() =>
										updateSettings({ informedConsentTemplate: tpl.key })
									}
									className={`h-auto min-h-[44px] w-full p-3 rounded-xl text-left flex-col items-start justify-start gap-1 ${
										active
											? "border-[var(--primary)] bg-[var(--primary-soft)]/45"
											: "bg-[var(--paper-soft)]"
									}`}
								>
									<span className="block text-xs font-semibold text-[var(--ink)] leading-snug">
										{tpl.title}
									</span>
									<span className="block mt-1 text-xs font-normal text-[var(--ink-muted)] leading-snug">
										{tpl.desc}
									</span>
								</DenteButton>
							);
						})}
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--line)]">
					<DenteInput
						label="Срок хранения рентген-снимков (лет)"
						type="number"
						min={1}
						max={25}
						value={String(settings.xrayRetentionPeriodYears)}
						onChange={(e) =>
							updateSettings({
								xrayRetentionPeriodYears: Math.max(1, Number(e.target.value) || 5),
							})
						}
					/>
					<DenteInput
						label="Сжатие архивных снимков старше (лет)"
						type="number"
						min={1}
						max={15}
						value={String(settings.autoCompressDicomAfterYears)}
						onChange={(e) =>
							updateSettings({
								autoCompressDicomAfterYears: Math.max(1, Number(e.target.value) || 2),
							})
						}
					/>
				</div>
			</DenteCard>

			<DenteCard className="p-4 sm:p-5 space-y-4">
				<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
					<Package className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span>Тихий склад и расходники по техкарте</span>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
					{(
						[
							{
								key: "autoDeductAnestheticsPackage",
								title: "Списывать комплект материалов по техкарте визита",
								hint: "Работает тихо в фоне после закрытия приёма.",
							},
							{
								key: "autoDeductSutureMaterials",
								title: "Списывать шовный материал при хирургии",
								hint: "Учитывается при проведении хирургических манипуляций.",
							},
							{
								key: "autoDraftSupplierOrderOnLowStock",
								title: "Формировать черновик заказа при снижении остатка",
								hint: "Подготавливает список закупки без остановки работы кресла.",
							},
							{
								key: "allowSoftNegativeStock",
								title: "Не блокировать приём при нулевом остатке на складе",
								hint: "Врач продолжает приём, остаток выравнивается при приёмке накладной.",
							},
						] as const
					).map((flag) => (
						<div
							key={flag.key}
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
						>
							<DenteCheckbox
								checked={Boolean(settings[flag.key])}
								onCheckedChange={() => toggleBoolean(flag.key)}
								label={flag.title}
								description={flag.hint}
							/>
						</div>
					))}
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<NonNegativeIntDraftInput
						label="Порог уведомления по карпулам анестетика (шт)"
						value={settings.criticalStockThresholdCartridges}
						onValidChange={(next) =>
							updateSettings({ criticalStockThresholdCartridges: next })
						}
					/>
					<NonNegativeIntDraftInput
						label="Порог уведомления по перчаткам (уп)"
						value={settings.criticalStockThresholdGloves}
						onValidChange={(next) =>
							updateSettings({ criticalStockThresholdGloves: next })
						}
					/>
				</div>

				<div className="space-y-2 pt-2 border-t border-[var(--line)]">
					<div className="text-xs font-semibold text-[var(--ink)]">
						Состав стандартного комплекта списания
					</div>
					<div className="space-y-1.5">
						{settings.anestheticPackageItems.map((item) => (
							<div
								key={item.id}
								className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-xs"
							>
								<span className="text-[var(--ink)] font-medium">
									{item.name} — {item.quantity} {item.unit}
								</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => handleRemovePackageItem(item.id)}
									aria-label={`Удалить ${item.name}`}
									leftIcon={<Trash2 className="w-4 h-4 shrink-0 text-current" />}
								/>
							</div>
						))}
					</div>
					<div className="flex flex-col sm:flex-row gap-2 pt-1">
						<DenteInput
							value={newPackageItemName}
							onChange={(e) => setNewPackageItemName(e.target.value)}
							placeholder="Новый материал в техкарту..."
						/>
						<DenteInput
							value={newPackageItemUnit}
							onChange={(e) => setNewPackageItemUnit(e.target.value)}
							placeholder="шт"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={handleAddPackageItem}
							leftIcon={<Plus className="w-4 h-4 shrink-0" />}
						>
							Добавить
						</DenteButton>
					</div>
				</div>
			</DenteCard>

			<DenteCard className="p-4 sm:p-5 space-y-4">
				<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
					<Bell className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span>Интерком кабинетов и быстрые права у кресла</span>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
						<DenteCheckbox
							checked={settings.intercomEnabled}
							onCheckedChange={() => toggleBoolean("intercomEnabled")}
							label="Быстрый вызов ассистента и администратора"
							description={`Отображает быстрые кнопки вызова между кабинетами (${settings.intercomRooms.join(", ")}).`}
						/>
					</div>

					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
						<DenteCheckbox
							checked={settings.simplifiedCashierWithoutInn}
							onCheckedChange={() => toggleBoolean("simplifiedCashierWithoutInn")}
							label="Упрощённая касса без обязательного ИНН пациента"
							description="Для быстрого расчёта физических лиц на месте."
						/>
					</div>

					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
						<DenteCheckbox
							checked={settings.enableFamilyWalletSharedBalance}
							onCheckedChange={() => toggleBoolean("enableFamilyWalletSharedBalance")}
							label="Единый семейный авансовый счёт"
							description="Позволяет списывать депозит семьи при оплате приёма."
						/>
					</div>

					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2">
						<div className="flex items-center justify-between">
							<span className="font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
								<Volume2 className="w-3.5 h-3.5 text-[var(--primary-text)]" />
								Громкость сигналов вызова
							</span>
							<span className="font-mono font-semibold text-[var(--primary-text)]">
								{settings.soundVolume}%
							</span>
						</div>
						<DenteSlider
							min={0}
							max={100}
							step={5}
							value={settings.soundVolume}
							showValueBadge={false}
							ariaLabel="Громкость сигналов вызова"
							onChange={(val) => updateSettings({ soundVolume: val })}
						/>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--line)]">
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2">
						<div className="flex items-center justify-between text-xs">
							<span className="font-semibold text-[var(--ink)]">
								Предел скидки врача без согласования
							</span>
							<span className="font-mono font-semibold text-[var(--primary-text)]">
								{settings.maxDoctorDiscountPercent}%
							</span>
						</div>
						<DenteSlider
							min={0}
							max={100}
							step={5}
							value={settings.maxDoctorDiscountPercent}
							showValueBadge={false}
							ariaLabel="Предел скидки врача без согласования"
							testId="range-max-doctor-discount"
							onChange={(val) =>
								updateSettings({ maxDoctorDiscountPercent: val })
							}
						/>
					</div>

					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5 text-xs font-semibold text-[var(--ink)]">
						<span className="inline-flex items-center gap-1.5">
							<CreditCard className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							Режим кассовой печати по умолчанию
						</span>
						<DenteSelect
							ariaLabel="Режим кассовой печати по умолчанию"
							value={settings.defaultFiscalizationMode}
							onChange={(v) => {
								const nextMode: ClinicalFiscalizationMode =
									v === "cloud_cashier" || v === "training_receipts"
										? v
										: "lan_kkt";
								updateSettings({ defaultFiscalizationMode: nextMode });
							}}
							options={[
								{ value: "lan_kkt", label: "Локальная касса в клинике" },
								{ value: "cloud_cashier", label: "Облачная касса" },
								{
									value: "training_receipts",
									label: "Обучающий режим без печати",
								},
							]}
						/>
					</div>
				</div>
			</DenteCard>
		</section>
	);
};
