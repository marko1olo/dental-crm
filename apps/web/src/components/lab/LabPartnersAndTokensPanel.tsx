/**
 * LabPartnersAndTokensPanel.tsx — Управление лабораториями-партнёрами и токенами портала техника.
 */

import React, { useState } from "react";
import { Copy, KeyRound, Plus, Shield, ShieldOff } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteSkeleton,
	copyToClinicClipboard,
} from "../ui/index.js";
import { showToast } from "../GlobalToast.js";
import { useAppStore } from "../../store/appStore.js";
import { formatRuDate } from "./orderEngine/labDateUtils.js";
import {
	useCreateLabPartnerMutation,
	useCreateLabPartnerTokenMutation,
	useLabPartnerTokensQuery,
	useLabPartnersQuery,
	useRevokeLabPartnerTokenMutation,
	useUpdateLabPartnerMutation,
} from "./exchange/useLabExchangeApi.js";

export function formatLabPartnerTokenLabel(
	clinicTimezone?: string | null,
	referenceDate: Date | string = new Date(),
): string {
	return `Ключ портала от ${formatRuDate(referenceDate, clinicTimezone)}`;
}

export function formatLabPartnerContactLine(
	contactName?: string | null,
	contactPhone?: string | null,
): string {
	return [contactName?.trim(), contactPhone?.trim()].filter(Boolean).join(" · ") || "—";
}

export const LabPartnersAndTokensPanel: React.FC = () => {
	const clinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const partnersQuery = useLabPartnersQuery(undefined, true);
	const createPartnerMutation = useCreateLabPartnerMutation();
	const updatePartnerMutation = useUpdateLabPartnerMutation();
	const createTokenMutation = useCreateLabPartnerTokenMutation();
	const revokeTokenMutation = useRevokeLabPartnerTokenMutation();

	const [name, setName] = useState("");
	const [phone, setPhone] = useState("");
	const [contactPerson, setContactPerson] = useState("");
	const [anonymizePatientFio, setAnonymizePatientFio] = useState(true);
	const [selectedPartnerId, setSelectedPartnerId] = useState<string | null>(null);
	const [issuedRawToken, setIssuedRawToken] = useState<string | null>(null);
	const [formError, setFormError] = useState<string | null>(null);

	const partners = partnersQuery.data?.partners ?? [];
	const activePartnerId = selectedPartnerId || partners[0]?.id || null;
	const tokensQuery = useLabPartnerTokensQuery(activePartnerId, Boolean(activePartnerId));

	const handleCreatePartner = async (event: React.FormEvent) => {
		event.preventDefault();
		setFormError(null);
		if (!name.trim()) {
			setFormError("Укажите название зуботехнической лаборатории");
			return;
		}
		try {
			await createPartnerMutation.mutateAsync({
				name: name.trim(),
				...(phone.trim() ? { contactPhone: phone.trim() } : {}),
				...(contactPerson.trim() ? { contactName: contactPerson.trim() } : {}),
				anonymizePatientFio,
			});
			setName("");
			setPhone("");
			setContactPerson("");
		} catch (err: unknown) {
			setFormError(err instanceof Error ? err.message : "Ошибка добавления лаборатории");
		}
	};

	const handleIssueToken = async (partnerId: string) => {
		setFormError(null);
		setIssuedRawToken(null);
		try {
			const res = await createTokenMutation.mutateAsync({
				partnerId,
				label: formatLabPartnerTokenLabel(clinicTimezone),
				scopes: ["orders:read", "orders:write", "cad:read", "cad:write"],
				expiresInDays: 180,
			});
			if (res.status === "synced") {
				setIssuedRawToken(res.data.rawToken);
			}
		} catch (err: unknown) {
			setFormError(err instanceof Error ? err.message : "Не удалось выпустить ключ доступа");
		}
	};

	return (
		<div className="space-y-4" data-testid="lab-partners-tokens-panel">
			<DenteCard className="p-4 space-y-3">
				<div className="flex items-center gap-2">
					<Shield className="w-4 h-4 text-[var(--primary-text)]" />
					<h3 className="text-sm font-semibold text-[var(--ink)]">
						Подключить зуботехническую лабораторию
					</h3>
				</div>

				{formError && (
					<div className="p-2.5 rounded-lg bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
						{formError}
					</div>
				)}

				<form
					onSubmit={(e) => void handleCreatePartner(e)}
					className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
				>
					<DenteInput
						label="Название лаборатории"
						placeholder="Например, Лаборатория Дент"
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
					<DenteInput
						label="Контактный телефон"
						placeholder="+7 999 000-00-00"
						value={phone}
						onChange={(e) => setPhone(e.target.value)}
					/>
					<DenteInput
						label="Контактное лицо лаборатории"
						placeholder="Имя контактного лица"
						value={contactPerson}
						onChange={(e) => setContactPerson(e.target.value)}
					/>
					<div className="flex items-center justify-between gap-2">
						<DenteCheckbox
							checked={anonymizePatientFio}
							onCheckedChange={setAnonymizePatientFio}
							label="Скрывать ФИО"
						/>
						<DenteButton
							type="submit"
							variant="secondary"
							size="sm"
							loading={createPartnerMutation.isPending}
							className="border-[var(--primary)] text-[var(--primary-text)]"
							leftIcon={<Plus className="w-3.5 h-3.5" />}
						>
							Добавить
						</DenteButton>
					</div>
				</form>
			</DenteCard>

			<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
				<DenteCard className="p-4 space-y-3">
					<h3 className="text-sm font-semibold text-[var(--ink)]">
						Лаборатории-партнёры ({partners.length})
					</h3>
					{partnersQuery.isLoading ? (
						<DenteSkeleton variant="card" />
					) : partners.length === 0 ? (
						<DenteEmptyState
							title="Партнёры пока не добавлены"
							description="Добавьте внешнюю лабораторию для обмена 3D-сканами и сверки актов"
						/>
					) : (
						<div className="space-y-2">
							{partners.map((partner) => {
								const selected = partner.id === activePartnerId;
								return (
									<div
										key={partner.id}
										className={`p-3 rounded-xl border transition-colors ${
											selected
												? "border-[var(--primary)] bg-[var(--paper-soft)]"
												: "border-[var(--line)] bg-[var(--paper)]"
										}`}
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="min-w-0">
												<div className="text-sm font-semibold text-[var(--ink)] truncate">
													{partner.name}
												</div>
												<div className="text-xs text-[var(--ink-muted)]">
													{formatLabPartnerContactLine(partner.contactName, partner.contactPhone)}
												</div>
											</div>

											<div className="flex items-center gap-1.5">
												<DenteBadge
													tone={partner.anonymizePatientFio ? "success" : "neutral"}
												>
													{partner.anonymizePatientFio ? "ФИО скрыто" : "Обычный обмен"}
												</DenteBadge>
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													onClick={() =>
														void updatePartnerMutation.mutateAsync({
															partnerId: partner.id,
															anonymizePatientFio: !partner.anonymizePatientFio,
														})
													}
												>
													{partner.anonymizePatientFio ? "Раскрыть" : "Скрыть ФИО"}
												</DenteButton>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													onClick={() => setSelectedPartnerId(partner.id)}
												>
													Ключи
												</DenteButton>
											</div>
										</div>
									</div>
								);
							})}
						</div>
					)}
				</DenteCard>

				<DenteCard className="p-4 space-y-3">
					<div className="flex items-center justify-between gap-2">
						<h3 className="text-sm font-semibold text-[var(--ink)]">
							Ключи доступа в портал лаборатории
						</h3>
						{activePartnerId && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={createTokenMutation.isPending}
								leftIcon={<KeyRound className="w-3.5 h-3.5" />}
								onClick={() => void handleIssueToken(activePartnerId)}
							>
								Выпустить ключ
							</DenteButton>
						)}
					</div>

					{issuedRawToken && (
						<div className="p-3 rounded-xl bg-[var(--success-soft)] border border-[var(--success)]/30 space-y-1.5">
							<div className="text-xs font-semibold text-[var(--ink)]">
								Новый ключ доступа (сохраните и передайте технику — повторно не показывается):
							</div>
							<div className="flex items-center gap-2">
								<code className="text-xs font-mono bg-[var(--paper)] px-2 py-1 rounded border border-[var(--line)] flex-1 truncate">
									{issuedRawToken}
								</code>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									leftIcon={<Copy className="w-3.5 h-3.5" />}
									onClick={() => {
										void copyToClinicClipboard(issuedRawToken).then((ok) => {
											if (ok) {
												showToast("Ключ доступа скопирован в буфер обмена", "success");
											} else {
												showToast("Не удалось скопировать ключ доступа", "warning");
											}
										});
									}}
								>
									Копировать
								</DenteButton>
							</div>
						</div>
					)}

					{tokensQuery.isLoading ? (
						<DenteSkeleton variant="card" />
					) : (tokensQuery.data?.tokens ?? []).length === 0 ? (
						<DenteEmptyState
							title="Ключи доступа не выпущены"
							description="Выпустите ключ для выбранной лаборатории, чтобы она могла принимать заказы и сканы"
						/>
					) : (
						<div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-xl overflow-hidden">
							{(tokensQuery.data?.tokens ?? []).map((tok) => {
								const revoked = Boolean(tok.revokedAt);
								return (
									<div
										key={tok.id}
										className="flex items-center justify-between gap-2 px-3 py-2 bg-[var(--paper)]"
									>
										<div className="min-w-0">
											<div className="text-xs font-semibold text-[var(--ink)] truncate">
												{tok.label}
											</div>
											<div className="text-xs text-[var(--ink-muted)]">
												Права: {tok.scopes?.join(", ") || tok.scope || "портал ЗТЛ"} {tok.tokenPrefix ? `· ${tok.tokenPrefix}...` : ""}
											</div>
										</div>
										{revoked ? (
											<DenteBadge tone="neutral">Отозван</DenteBadge>
										) : (
											activePartnerId && (
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													loading={revokeTokenMutation.isPending}
													leftIcon={<ShieldOff className="w-3.5 h-3.5" />}
													onClick={() =>
														void revokeTokenMutation.mutateAsync({
															tokenId: tok.id,
															partnerId: activePartnerId,
														})
													}
												>
													Отозвать
												</DenteButton>
											)
										)}
									</div>
								);
							})}
						</div>
					)}
				</DenteCard>
			</div>
		</div>
	);
};
