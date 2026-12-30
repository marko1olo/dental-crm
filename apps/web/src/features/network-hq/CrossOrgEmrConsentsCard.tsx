/**
 * CrossOrgEmrConsentsCard.tsx — Управление межисточниковыми согласиями на доступ к медкарте и связями франшизы.
 * Строго 0px в режиме solo_doctor или при <= 1 филиале. Без технического жаргона в видимых текстах.
 */

import { formatClinicDate, formatShortEntityCode } from "@dental/shared";
import React, { useMemo, useState } from "react";
import { ShieldCheck, ShieldOff, Link2 } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteInput,
	DenteSelect,
	type DenteSelectOption,
} from "../../components/ui/index.js";
import {
	useActiveBranchContext,
	useCreateCrossOrgEmrConsentMutation,
	useCrossOrgEmrConsentsQuery,
	useFranchiseLinksQuery,
	useRevokeCrossOrgEmrConsentMutation,
	useUpsertFranchiseLinkMutation,
} from "./useNetworkHqApi.js";

const SCOPE_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "full_emr", label: "Вся медкарта приёма" },
	{ value: "imaging_only", label: "Только снимки и сканы" },
	{ value: "allergies_and_formula", label: "Аллергии и зубная формула" },
];

const SCOPE_LABELS: Record<string, string> = {
	full_emr: "Вся медкарта приёма",
	imaging_only: "Только снимки и сканы",
	allergies_and_formula: "Аллергии и зубная формула",
};

export interface CrossOrgEmrConsentsCardProps {
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly showFranchiseLinks?: boolean | undefined;
	readonly forceVisible?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export function CrossOrgEmrConsentsCard({
	patientId,
	patientName,
	showFranchiseLinks = false,
	forceVisible = false,
	clinicTimezone,
}: CrossOrgEmrConsentsCardProps) {
	const { isSoloDoctor, isMultiBranch, effectiveTimezone } = useActiveBranchContext();
	const resolvedTimeZone = clinicTimezone?.trim() || effectiveTimezone;
	const [targetOrgId, setTargetOrgId] = useState("");
	const [scope, setScope] = useState("full_emr");
	const [royaltyPct, setRoyaltyPct] = useState("5");
	const [allowEmrWithConsent, setAllowEmrWithConsent] = useState(true);
	const [formError, setFormError] = useState<string | null>(null);

	const visible = forceVisible || (!isSoloDoctor && isMultiBranch);
	const linksQuery = useFranchiseLinksQuery(visible);
	const consentsQuery = useCrossOrgEmrConsentsQuery(patientId, visible);
	const upsertLinkMutation = useUpsertFranchiseLinkMutation();
	const createConsentMutation = useCreateCrossOrgEmrConsentMutation();
	const revokeConsentMutation = useRevokeCrossOrgEmrConsentMutation();

	const activeLinks = linksQuery.data?.items ?? [];
	const orgOptions: DenteSelectOption[] = useMemo(
		() =>
			activeLinks.map((link) => ({
				value: link.franchiseeOrganizationId,
				label: `Партнёр (${formatShortEntityCode(link.franchiseeOrganizationId, 8)}) · роялти ${(link.royaltyRateBps * 1e-2).toFixed(1)}%`,
			})),
		[activeLinks],
	);

	if (!visible) {
		return null;
	}

	const handleSaveFranchiseLink = async (event: React.FormEvent) => {
		event.preventDefault();
		setFormError(null);
		const trimmed = targetOrgId.trim();
		if (!trimmed) {
			setFormError("Укажите идентификатор клиники-партнёра");
			return;
		}
		const pctNum = Number(royaltyPct.replace(",", "."));
		const royaltyRateBps = Number.isFinite(pctNum)
			? Math.max(0, Math.min(10000, Math.round(pctNum * 100)))
			: 0;
		await upsertLinkMutation.mutateAsync({
			franchiseeOrganizationId: trimmed,
			royaltyRateBps,
			allowCrossOrgEmrWithConsent: allowEmrWithConsent,
			status: "active",
		});
		setTargetOrgId("");
	};

	const handleGrantConsent = async (event: React.FormEvent) => {
		event.preventDefault();
		setFormError(null);
		if (!patientId) {
			setFormError("Выберите пациента для выдачи согласия");
			return;
		}
		const target = targetOrgId.trim() || activeLinks[0]?.franchiseeOrganizationId || "";
		if (!target) {
			setFormError("Выберите клинику-партнёра сети");
			return;
		}
		await createConsentMutation.mutateAsync({
			targetOrganizationId: target,
			patientId,
			scope,
		});
	};

	const consents = consentsQuery.data?.items ?? [];

	return (
		<DenteCard className="p-4 space-y-4" data-testid="cross-org-emr-consents-card">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<div>
						<h3 className="text-sm font-semibold text-[var(--ink)]">
							{patientName
								? `Доступ к медкарте в партнёрских клиниках: ${patientName}`
								: "Межклинический обмен медкартами и франшиза"}
						</h3>
						<p className="text-xs text-[var(--ink-muted)]">
							Передача медицинской карты в другую клинику сети выполняется только с согласия пациента
						</p>
					</div>
				</div>
				<DenteBadge tone="neutral">Защищённый обмен</DenteBadge>
			</div>

			{formError && (
				<div className="px-3 py-2 rounded-lg text-xs bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger)]/20">
					{formError}
				</div>
			)}

			{showFranchiseLinks && (
				<form
					onSubmit={(e) => void handleSaveFranchiseLink(e)}
					className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3"
				>
					<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
						<Link2 className="w-4 h-4 text-[var(--primary-text)]" />
						<span>Подключить клинику-франчайзи</span>
					</div>
					<div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
						<DenteInput
							label="Код клиники-партнёра"
							placeholder="Вставьте код организации"
							value={targetOrgId}
							onChange={(e) => setTargetOrgId(e.target.value)}
						/>
						<DenteInput
							label="Роялти (%)"
							type="number"
							min="0"
							max="100"
							step="0.5"
							value={royaltyPct}
							onChange={(e) => setRoyaltyPct(e.target.value)}
						/>
						<div className="flex items-center justify-between gap-2">
							<DenteCheckbox
								label="Обмен медкартами"
								checked={allowEmrWithConsent}
								onChange={(e) => setAllowEmrWithConsent(e.target.checked)}
								className="min-h-[36px]"
							/>
							<DenteButton
								type="submit"
								variant="secondary"
								size="sm"
								loading={upsertLinkMutation.isPending}
							>
								Сохранить связь
							</DenteButton>
						</div>
					</div>
				</form>
			)}

			{patientId && (
				<form
					onSubmit={(e) => void handleGrantConsent(e)}
					className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end"
				>
					{orgOptions.length > 0 ? (
						<DenteSelect
							label="Клиника-партнёр"
							options={orgOptions}
							value={targetOrgId || orgOptions[0]?.value || ""}
							onChange={setTargetOrgId}
							placeholder="Выберите партнёра"
						/>
					) : (
						<DenteInput
							label="Код клиники-партнёра"
							placeholder="Укажите код организации"
							value={targetOrgId}
							onChange={(e) => setTargetOrgId(e.target.value)}
						/>
					)}
					<DenteSelect
						label="Объём доступа"
						options={SCOPE_OPTIONS}
						value={scope}
						onChange={setScope}
					/>
					<DenteButton
						type="submit"
						variant="secondary"
						size="md"
						loading={createConsentMutation.isPending}
						leftIcon={<ShieldCheck className="w-4 h-4" />}
					>
						Оформить согласие
					</DenteButton>
				</form>
			)}

			{consentsQuery.isError && (
				<div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
					<span>{consentsQuery.error?.message || "Не удалось загрузить согласия"}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void consentsQuery.refetch()}
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{consents.length > 0 && (
				<div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-xl overflow-hidden">
					{consents.map((consent) => {
						const isActive = consent.status === "active" && !consent.revokedAt;
						return (
							<div
								key={consent.id}
								className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-[var(--paper)]"
							>
								<div className="min-w-0 space-y-0.5">
									<div className="flex items-center gap-2">
										<span className="text-xs font-semibold text-[var(--ink)]">
											{SCOPE_LABELS[consent.scope] ?? consent.scope}
										</span>
										<DenteBadge tone={isActive ? "success" : "neutral"}>
											{isActive ? "Действует" : "Отозвано"}
										</DenteBadge>
									</div>
									<div className="text-xs text-[var(--ink-muted)]">
										Выдано: {formatClinicDate(consent.grantedAt, { timeZone: resolvedTimeZone })}
									</div>
								</div>
								{isActive && (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										loading={revokeConsentMutation.isPending}
										leftIcon={<ShieldOff className="w-3.5 h-3.5" />}
										onClick={() =>
											void revokeConsentMutation.mutateAsync({
												id: consent.id,
												patientId: consent.patientId,
											})
										}
									>
										Отозвать
									</DenteButton>
								)}
							</div>
						);
					})}
				</div>
			)}
		</DenteCard>
	);
}
