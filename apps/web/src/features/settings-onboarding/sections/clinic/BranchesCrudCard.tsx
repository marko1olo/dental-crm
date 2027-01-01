import React, { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, MapPin, Pencil, Phone, Plus, ShieldCheck } from "lucide-react";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { z } from "zod";
import { showToast } from "../../../../components/GlobalToast";
import {
	validateKpp,
	validateMedicalLicense,
} from "../../../../components/settings/clinic/legalModules/clinicLegalValidators";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteSelect,
	ResponsiveModalSurface,
} from "../../../../components/ui/index.js";
import { hasAuthenticatedSession } from "../../../../lib/denteRequestHeaders";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicQuery,
} from "../../../../lib/query/index.js";
import { networkBranchesResponseSchema } from "../../../network-hq/networkHqSchemas.js";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	fetchResolvedSettingsMapApi,
	readSettingsErrorMessage,
	saveClinicBranchApi,
	saveSettingsBatchItemsApi,
} from "../../../../services/settingsApi";

const branchItemSchema = z.object({
	id: z.string(),
	organizationId: z.string().optional(),
	name: z.string(),
	address: z.string().nullable().optional(),
	phone: z.string().nullable().optional(),
	timezone: z.string().optional(),
	chairCount: z.number().int().nonnegative().optional(),
});

const branchesListResponseSchema = z.union([
	z.array(branchItemSchema),
	z.object({
		success: z.boolean().optional(),
		data: z.array(branchItemSchema).default([]),
		total: z.number().optional(),
	}),
]);

export type BranchesQueryPayload = z.infer<typeof branchesListResponseSchema>;

export function extractBranchesFromQueryData(
	raw: BranchesQueryPayload | undefined,
): readonly BranchItemDto[] {
	if (!raw) return [];
	if (Array.isArray(raw)) return raw;
	return raw.data ?? [];
}

export type BranchItemDto = z.infer<typeof branchItemSchema>;

interface BranchFormState {
	name: string;
	address: string;
	phone: string;
	timezone: string;
	kpp: string;
	medicalLicenseNumber: string;
}

const DEFAULT_BRANCH_FORM: BranchFormState = {
	name: "",
	address: "",
	phone: "",
	timezone: DEFAULT_CLINIC_TIMEZONE,
	kpp: "",
	medicalLicenseNumber: "",
};

const TIMEZONE_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
	{ value: "Europe/Kaliningrad", label: "Калининград (UTC+2)" },
	{ value: "Europe/Moscow", label: "Москва (UTC+3)" },
	{ value: "Europe/Samara", label: "Самара (UTC+4)" },
	{ value: "Asia/Yekaterinburg", label: "Екатеринбург (UTC+5)" },
	{ value: "Asia/Omsk", label: "Омск (UTC+6)" },
	{ value: "Asia/Novosibirsk", label: "Новосибирск (UTC+7)" },
	{ value: "Asia/Irkutsk", label: "Иркутск (UTC+8)" },
	{ value: "Asia/Vladivostok", label: "Владивосток (UTC+10)" },
];

export function formatBranchTimezoneLabel(timezone: string | null | undefined): string {
	const raw = timezone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	const found = TIMEZONE_OPTIONS.find((opt) => opt.value === raw);
	return found ? found.label : raw;
}

export interface BranchesCrudCardProps {
	readonly organizationId?: string | undefined;
}

function extractResolvedString(resolved: unknown, key: string): string {
	if (typeof resolved !== "object" || resolved === null) return "";
	const entry = Reflect.get(resolved, key);
	if (typeof entry !== "object" || entry === null) return "";
	const value = Reflect.get(entry, "value");
	return typeof value === "string" ? value : "";
}

function extractServerError(payload: unknown, fallback: string): string {
	if (typeof payload !== "object" || payload === null) return fallback;
	const msg = Reflect.get(payload, "message");
	if (typeof msg === "string" && msg.trim()) return msg;
	const err = Reflect.get(payload, "error");
	if (typeof err === "string" && err.trim()) return err;
	return fallback;
}

export const BranchesCrudCard: React.FC<BranchesCrudCardProps> = ({
	organizationId,
}) => {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId(organizationId);
	const canFetch = hasAuthenticatedSession();

	const branchesQuery = useClinicQuery({
		queryKey: clinicQueryKeys.network.branches(orgId),
		endpoint: "/api/branches",
		responseSchema: networkBranchesResponseSchema,
		enabled: canFetch,
		staleTime: 30_000,
		errorTitle: "Не удалось загрузить филиалы клиники",
	});

	const branches = useMemo(
		() => extractBranchesFromQueryData(branchesQuery.data),
		[branchesQuery.data],
	);

	const [modalOpen, setModalOpen] = useState(false);
	const [editingBranch, setEditingBranch] = useState<BranchItemDto | null>(null);
	const [form, setForm] = useState<BranchFormState>(DEFAULT_BRANCH_FORM);
	const [isLoadingBranchOverrides, setIsLoadingBranchOverrides] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [partialSaveError, setPartialSaveError] = useState<string | null>(null);

	const resetDraft = () => {
		setModalOpen(false);
		setEditingBranch(null);
		setForm(DEFAULT_BRANCH_FORM);
		setIsLoadingBranchOverrides(false);
		setPartialSaveError(null);
	};

	const openCreateModal = () => {
		setEditingBranch(null);
		setForm(DEFAULT_BRANCH_FORM);
		setPartialSaveError(null);
		setModalOpen(true);
	};

	const openEditModal = async (branch: BranchItemDto) => {
		setEditingBranch(branch);
		setPartialSaveError(null);
		setForm({
			name: branch.name,
			address: branch.address ?? "",
			phone: branch.phone ?? "",
			timezone: branch.timezone ?? DEFAULT_CLINIC_TIMEZONE,
			kpp: "",
			medicalLicenseNumber: "",
		});
		setModalOpen(true);
		setIsLoadingBranchOverrides(true);

		try {
			const resolvedMap = await fetchResolvedSettingsMapApi(
				["clinic.legal.kpp", "clinic.legal.medical_license_number"],
				branch.id,
			);
			setForm((prev) => ({
				...prev,
				kpp: extractResolvedString(resolvedMap, "clinic.legal.kpp"),
				medicalLicenseNumber: extractResolvedString(
					resolvedMap,
					"clinic.legal.medical_license_number",
				),
			}));
		} catch (err) {
			clientLogger.warn("[BranchesCrud] Error loading branch overrides", err, {
				module: "BranchesCrudCard",
			});
		} finally {
			setIsLoadingBranchOverrides(false);
		}
	};

	const kppCheck = validateKpp(form.kpp, false);
	const licenseCheck = form.medicalLicenseNumber.trim()
		? validateMedicalLicense(form.medicalLicenseNumber)
		: { isValid: true };

	const handleSaveBranch = async () => {
		const trimmedName = form.name.trim();
		if (!trimmedName) {
			showToast("Укажите название филиала", "warning");
			return;
		}
		if (form.kpp.trim() && !kppCheck.isValid) {
			showToast(kppCheck.message ?? "Проверьте формат КПП филиала", "warning");
			return;
		}
		if (form.medicalLicenseNumber.trim() && !licenseCheck.isValid) {
			showToast(
				licenseCheck.message ?? "Проверьте номер медицинской лицензии филиала",
				"warning",
			);
			return;
		}

		setIsSaving(true);
		setPartialSaveError(null);
		try {
			const branchBody = {
				name: trimmedName,
				address: form.address.trim() || null,
				phone: form.phone.trim() || null,
				timezone: form.timezone || DEFAULT_CLINIC_TIMEZONE,
			};

			const outer = await saveClinicBranchApi(editingBranch?.id, branchBody);
			const savedId =
				editingBranch?.id ??
				(typeof outer === "object" &&
				outer !== null &&
				typeof Reflect.get(outer, "id") === "string"
					? String(Reflect.get(outer, "id"))
					: null);

			let batchOverridesFailed = false;
			if (savedId) {
				try {
					await saveSettingsBatchItemsApi(
						[
							{
								scopeType: "branch",
								scopeId: savedId,
								key: "clinic.general.branch_name",
								value: trimmedName,
							},
							{
								scopeType: "branch",
								scopeId: savedId,
								key: "localization.timezone",
								value: form.timezone || DEFAULT_CLINIC_TIMEZONE,
							},
							{
								scopeType: "branch",
								scopeId: savedId,
								key: "clinic.legal.kpp",
								value: form.kpp.trim(),
							},
							{
								scopeType: "branch",
								scopeId: savedId,
								key: "clinic.legal.medical_license_number",
								value: form.medicalLicenseNumber.trim(),
							},
						],
						editingBranch ? "branch_update" : "branch_create",
					);
				} catch (batchErr) {
					batchOverridesFailed = true;
					clientLogger.warn(
						"[BranchesCrud] Branch saved, but legal overrides batch failed",
						batchErr,
						{ module: "BranchesCrudCard", branchId: savedId },
					);
					const partialMsg = readSettingsErrorMessage(
						batchErr,
						"Филиал сохранён, но реквизиты (КПП и лицензия) не обновились. Нажмите «Повторить сохранение».",
					);
					setPartialSaveError(partialMsg);
					if (!editingBranch) {
						setEditingBranch({
							id: savedId,
							name: trimmedName,
							address: branchBody.address,
							phone: branchBody.phone,
							timezone: branchBody.timezone,
						});
					}
					showToast(partialMsg, "warning");
				}
			}

			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: clinicQueryKeys.network.branches(orgId),
				}),
				queryClient.invalidateQueries({
					queryKey: clinicQueryKeys.settings.all(orgId),
				}),
			]);

			if (batchOverridesFailed) {
				return;
			}

			showToast(
				editingBranch ? "Филиал и его реквизиты обновлены" : "Филиал добавлен",
				"success",
			);
			resetDraft();
		} catch (err) {
			clientLogger.error("[BranchesCrud] Failed to save branch", err, {
				module: "BranchesCrudCard",
			});
			showToast("Ошибка соединения при сохранении филиала", "error");
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<DenteCard className="p-4 sm:p-5 space-y-4" data-testid="branches-crud-card">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--line)] pb-3.5">
				<div className="flex items-start gap-3 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Building2 className="w-4 h-4 shrink-0" />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-2 flex-wrap">
							<h3 className="m-0 text-base font-semibold text-[var(--ink)]">
								Филиалы и адреса клиники
							</h3>
							<DenteBadge tone="neutral">{branches.length}</DenteBadge>
						</div>
						<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">
							Управление корпусами: адрес, телефон, часовой пояс, отдельный КПП и
							приложение к медицинской лицензии.
						</p>
					</div>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={openCreateModal}
					leftIcon={<Plus className="w-4 h-4 shrink-0" />}
					data-testid="btn-add-branch"
				>
					Добавить филиал
				</DenteButton>
			</div>

			{branchesQuery.isLoading ? (
				<div className="text-xs text-[var(--ink-muted)] py-4">
					Загружаем филиалы
				</div>
			) : branchesQuery.isError ? (
				<DenteEmptyState
					compact
					className="border-0 bg-transparent py-3"
					icon={<Building2 className="w-7 h-7" />}
					title="Не удалось загрузить филиалы"
					description="Проверьте соединение с сервером и попробуйте обновить список."
					actionLabel="Повторить"
					onAction={() => void branchesQuery.refetch()}
				/>
			) : branches.length === 0 ? (
				<DenteEmptyState
					compact
					className="border-0 bg-transparent py-3"
					icon={<Building2 className="w-7 h-7" />}
					title="Филиалы ещё не добавлены"
					description="Добавьте первый филиал или клинику для привязки кресел, отдельного КПП и медицинской лицензии."
					actionLabel="Добавить филиал"
					onAction={openCreateModal}
				/>
			) : (
				<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
					{branches.map((branch) => (
						<div
							key={branch.id}
							className="p-3.5 rounded-xl bg-[var(--paper-soft)] flex flex-col justify-between gap-3"
							data-testid={`branch-card-${branch.id}`}
						>
							<div className="space-y-1.5 min-w-0">
								<div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
									<span className="text-sm font-semibold text-[var(--ink)] break-words min-w-0">
										{branch.name}
									</span>
									{typeof branch.chairCount === "number" && (
										<DenteBadge tone="info">
											Кресел: {branch.chairCount}
										</DenteBadge>
									)}
								</div>
								<div className="flex items-start gap-1.5 text-xs text-[var(--ink-muted)] min-w-0">
									<MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" />
									<span className="break-words min-w-0">
										{branch.address?.trim() || "Адрес не указан"}
									</span>
								</div>
								<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
									<span className="inline-flex items-center gap-1.5 min-w-0 break-words">
										<Phone className="w-3.5 h-3.5 shrink-0" />
										{branch.phone?.trim() ? (
											<span dir="ltr" className="tabular-nums [unicode-bidi:isolate]">
												{branch.phone.trim()}
											</span>
										) : (
											"Телефон не указан"
										)}
									</span>
									<span
										className="shrink-0"
										title={branch.timezone ?? DEFAULT_CLINIC_TIMEZONE}
									>
										{formatBranchTimezoneLabel(branch.timezone)}
									</span>
								</div>
							</div>

							<div className="flex items-center justify-end pt-2 border-t border-[var(--line)]">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void openEditModal(branch)}
									leftIcon={<Pencil className="w-3.5 h-3.5 shrink-0" />}
									data-testid={`btn-edit-branch-${branch.id}`}
								>
									Настроить филиал
								</DenteButton>
							</div>
						</div>
					))}
				</div>
			)}

			<ResponsiveModalSurface
				open={modalOpen}
				onClose={resetDraft}
				size="md"
				testId="branch-crud-modal"
				title={editingBranch ? `Филиал: ${editingBranch.name}` : "Новый филиал клиники"}
				subtitle="Основные контакты и обособленные реквизиты подразделения"
				cancelLabel="Отмена"
				primaryAction={{
					label: isSaving
						? "Сохраняем"
						: partialSaveError
							? "Повторить сохранение"
							: "Сохранить филиал",
					onClick: () => void handleSaveBranch(),
					loading: isSaving,
					variant: "primary",
				}}
			>
				<div className="space-y-4">
					{partialSaveError && (
						<div
							role="alert"
							data-testid="branch-partial-save-error"
							className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-[var(--ink)] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
						>
							<span>{partialSaveError}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void handleSaveBranch()}
								loading={isSaving}
							>
								Повторить
							</DenteButton>
						</div>
					)}
					<DenteInput
						label="Название филиала"
						value={form.name}
						onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
						placeholder="Например, Филиал на Ленина"
						data-testid="input-branch-name"
					/>
					<DenteInput
						label="Фактический адрес"
						value={form.address}
						onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
						placeholder="г. Москва, ул. Ленина, д. 12"
						data-testid="input-branch-address"
					/>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteInput
							label="Телефон регистратуры"
							value={form.phone}
							onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
							placeholder="+7 (495) 000-00-00"
							data-testid="input-branch-phone"
						/>
						<DenteSelect
							label="Часовой пояс"
							testId="select-branch-timezone"
							value={form.timezone}
							onChange={(val) => setForm((p) => ({ ...p, timezone: val }))}
							options={TIMEZONE_OPTIONS}
						/>
					</div>

					<div className="pt-2 border-t border-[var(--line)] space-y-3">
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
							<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							<span>
								Обособленные реквизиты филиала
								{isLoadingBranchOverrides ? " (загружаем)" : ""}
							</span>
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
							<DenteInput
								label="КПП филиала (9 знаков)"
								value={form.kpp}
								onChange={(e) =>
									setForm((p) => ({ ...p, kpp: e.target.value }))
								}
								placeholder="770145001"
								hint={
									form.kpp.trim() && !kppCheck.isValid
										? kppCheck.message
										: "Оставьте пустым, если совпадает с головной клиникой"
								}
								data-testid="input-branch-kpp"
							/>
							<DenteInput
								label="Медицинская лицензия филиала"
								value={form.medicalLicenseNumber}
								onChange={(e) =>
									setForm((p) => ({
										...p,
										medicalLicenseNumber: e.target.value,
									}))
								}
								placeholder="Л041-01137-77/00000000"
								hint={
									form.medicalLicenseNumber.trim() && !licenseCheck.isValid
										? licenseCheck.message
										: "Номер лицензии или приложения по адресу филиала"
								}
								data-testid="input-branch-license"
							/>
						</div>
					</div>
				</div>
			</ResponsiveModalSurface>
		</DenteCard>
	);
};
