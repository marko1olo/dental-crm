import React, { useCallback, useEffect, useState } from "react";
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
import { DenteButton, DenteCard, DenteInput } from "../../../../components/ui/index.js";
import { generateUuidV7 } from "../../../../components/warranty/warrantyIdUtils";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	getDenteAuthHeaders,
	hasAuthenticatedSession,
} from "../../../../lib/denteRequestHeaders";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../../../../lib/query/index.js";
import { clientLogger } from "../../../../services/logging/clientLogger";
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

const ALL_CLINICAL_KEYS_QUERY = Object.values(CLINICAL_V2_KEYS).join(",");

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
				const res = await fetch(
					`/api/settings/v2/resolved?keys=${encodeURIComponent(ALL_CLINICAL_KEYS_QUERY)}`,
					{
						headers: getDenteAuthHeaders(),
						signal: controller.signal,
					},
				);
				if (!res.ok) {
					clientLogger.warn(
						`[ClinicalAutonomy] Resolved fetch failed (${res.status})`,
						{ status: res.status },
						{ module: "ClinicalAutonomySection" },
					);
					return;
				}
				const raw: unknown = await res.json();
				const payload = unwrapApiEnvelope(raw);
				const resolvedMap =
					typeof payload === "object" && payload !== null
						? Reflect.get(payload, "resolved")
						: null;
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
				const res = await fetch("/api/settings/v2/batch", {
					method: "PUT",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						items,
						changeSource: "ui",
						reason,
					}),
				});

				let parsed: unknown = null;
				try {
					parsed = await res.json();
				} catch (parseErr) {
					clientLogger.warn("[ClinicalAutonomy] Failed to parse batch response", parseErr, {
						module: "ClinicalAutonomySection",
					});
				}
				const unwrapped = unwrapApiEnvelope(parsed);

				if (!res.ok) {
					const msg =
						typeof unwrapped === "object" &&
						unwrapped !== null &&
						typeof Reflect.get(unwrapped, "message") === "string"
							? String(Reflect.get(unwrapped, "message"))
							: `Не удалось сохранить клинические настройки (${res.status})`;
					showToast(msg, "error");
					return;
				}

				await queryClient.invalidateQueries({
					queryKey: clinicQueryKeys.settings.all(orgId),
				});
				showToast("Клинические настройки сохранены", "success");
			} catch (err) {
				clientLogger.error("[ClinicalAutonomy] Save batch failed", err, {
					module: "ClinicalAutonomySection",
				});
				showToast("Ошибка соединения при сохранении клинических настроек", "error");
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
						variant="primary"
						size="md"
						clinicalAutonomy={true}
						loading={isSaving}
						onClick={() => void saveToDatabase(settings)}
						leftIcon={<Save className="w-4 h-4 shrink-0" />}
						className="max-md:w-full"
						data-testid="btn-save-clinical-autonomy"
					>
						{isSaving ? "Сохранение..." : "Сохранить"}
					</DenteButton>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
					{(
						[
							{
								id: "solo",
								title: "Соло-врач / Частный кабинет",
								desc: "Физиологическая норма сразу, скидки до 100%, без лишнего интеркома.",
							},
							{
								id: "standard",
								title: "Клиника 1–3 кресла",
								desc: "Автосписание по техкарте, фоновый запас склада и вызов ассистента.",
							},
							{
								id: "network",
								title: "Многопрофильный центр",
								desc: "Расширенные эндодонтические и хирургические протоколы с резервом склада.",
							},
						] as const
					).map((preset) => (
						<button
							key={preset.id}
							type="button"
							onClick={() => handleApplyPreset(preset.id)}
							data-testid={`clinical-preset-${preset.id}`}
							className="min-h-[44px] p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--line-strong)] text-left flex flex-col items-start justify-start gap-1 cursor-pointer transition-colors"
						>
							<span className="text-xs font-semibold text-[var(--ink)] leading-snug">
								{preset.title}
							</span>
							<span className="text-xs font-normal text-[var(--ink-muted)] leading-snug">
								{preset.desc}
							</span>
						</button>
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
						<label
							key={flag.key}
							className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] cursor-pointer select-none"
						>
							<input
								type="checkbox"
								checked={Boolean(settings[flag.key])}
								onChange={() => toggleBoolean(flag.key)}
								className="mt-0.5 h-4 w-4 rounded border-[var(--line)] text-[var(--primary)]"
							/>
							<span className="space-y-0.5">
								<span className="block font-semibold text-[var(--ink)]">
									{flag.title}
								</span>
								<span className="block text-[11px] text-[var(--ink-muted)]">
									{flag.hint}
								</span>
							</span>
						</label>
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
								<button
									key={tpl.key}
									type="button"
									onClick={() =>
										updateSettings({ informedConsentTemplate: tpl.key })
									}
									className={`min-h-[44px] p-3 rounded-xl border text-left flex flex-col items-start justify-start gap-1 cursor-pointer transition-colors ${
										active
											? "border-[var(--primary)] bg-[var(--primary-soft)]/45"
											: "border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--line-strong)]"
									}`}
								>
									<span className="text-xs font-semibold text-[var(--ink)] leading-snug">
										{tpl.title}
									</span>
									<span className="text-xs font-normal text-[var(--ink-muted)] leading-snug">
										{tpl.desc}
									</span>
								</button>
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
						<label
							key={flag.key}
							className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] cursor-pointer select-none"
						>
							<input
								type="checkbox"
								checked={Boolean(settings[flag.key])}
								onChange={() => toggleBoolean(flag.key)}
								className="mt-0.5 h-4 w-4 rounded border-[var(--line)] text-[var(--primary)]"
							/>
							<span className="space-y-0.5">
								<span className="block font-semibold text-[var(--ink)]">
									{flag.title}
								</span>
								<span className="block text-[11px] text-[var(--ink-muted)]">
									{flag.hint}
								</span>
							</span>
						</label>
					))}
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteInput
						label="Порог уведомления по карпулам анестетика (шт)"
						type="number"
						min={0}
						value={String(settings.criticalStockThresholdCartridges)}
						onChange={(e) =>
							updateSettings({
								criticalStockThresholdCartridges: Math.max(
									0,
									Number(e.target.value) || 0,
								),
							})
						}
					/>
					<DenteInput
						label="Порог уведомления по перчаткам (уп)"
						type="number"
						min={0}
						value={String(settings.criticalStockThresholdGloves)}
						onChange={(e) =>
							updateSettings({
								criticalStockThresholdGloves: Math.max(
									0,
									Number(e.target.value) || 0,
								),
							})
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
								>
									<Trash2 className="w-3.5 h-3.5 shrink-0" />
								</DenteButton>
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
					<label className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] cursor-pointer select-none">
						<input
							type="checkbox"
							checked={settings.intercomEnabled}
							onChange={() => toggleBoolean("intercomEnabled")}
							className="mt-0.5 h-4 w-4 rounded border-[var(--line)] text-[var(--primary)]"
						/>
						<span className="space-y-0.5">
							<span className="block font-semibold text-[var(--ink)]">
								Быстрый вызов ассистента и администратора
							</span>
							<span className="block text-[11px] text-[var(--ink-muted)]">
								Отображает быстрые кнопки вызова между кабинетами ({settings.intercomRooms.join(", ")}).
							</span>
						</span>
					</label>

					<label className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] cursor-pointer select-none">
						<input
							type="checkbox"
							checked={settings.simplifiedCashierWithoutInn}
							onChange={() => toggleBoolean("simplifiedCashierWithoutInn")}
							className="mt-0.5 h-4 w-4 rounded border-[var(--line)] text-[var(--primary)]"
						/>
						<span className="space-y-0.5">
							<span className="block font-semibold text-[var(--ink)]">
								Упрощённая касса без обязательного ИНН пациента
							</span>
							<span className="block text-[11px] text-[var(--ink-muted)]">
								Для быстрого расчёта физических лиц на месте.
							</span>
						</span>
					</label>

					<label className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] cursor-pointer select-none">
						<input
							type="checkbox"
							checked={settings.enableFamilyWalletSharedBalance}
							onChange={() => toggleBoolean("enableFamilyWalletSharedBalance")}
							className="mt-0.5 h-4 w-4 rounded border-[var(--line)] text-[var(--primary)]"
						/>
						<span className="space-y-0.5">
							<span className="block font-semibold text-[var(--ink)]">
								Единый семейный авансовый счёт
							</span>
							<span className="block text-[11px] text-[var(--ink-muted)]">
								Позволяет списывать депозит семьи при оплате приёма.
							</span>
						</span>
					</label>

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
						<input
							type="range"
							min={0}
							max={100}
							step={5}
							value={settings.soundVolume}
							onChange={(e) =>
								updateSettings({ soundVolume: Number(e.target.value) })
							}
							className="w-full accent-[var(--primary)]"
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
						<input
							type="range"
							min={0}
							max={100}
							step={5}
							value={settings.maxDoctorDiscountPercent}
							onChange={(e) =>
								updateSettings({
									maxDoctorDiscountPercent: Number(e.target.value),
								})
							}
							className="w-full accent-[var(--primary)]"
							data-testid="range-max-doctor-discount"
						/>
					</div>

					<label className="block p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5 text-xs font-semibold text-[var(--ink)]">
						<span className="inline-flex items-center gap-1.5">
							<CreditCard className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							Режим кассовой печати по умолчанию
						</span>
						<select
							value={settings.defaultFiscalizationMode}
							onChange={(e) => {
								const v = e.target.value;
								const nextMode: ClinicalFiscalizationMode =
									v === "cloud_cashier" || v === "training_receipts"
										? v
										: "lan_kkt";
								updateSettings({ defaultFiscalizationMode: nextMode });
							}}
							className="w-full h-9 max-md:h-11 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm font-normal text-[var(--ink)]"
						>
							<option value="lan_kkt">Локальная касса в клинике</option>
							<option value="cloud_cashier">Облачная касса</option>
							<option value="training_receipts">Обучающий режим без печати</option>
						</select>
					</label>
				</div>
			</DenteCard>
		</section>
	);
};
