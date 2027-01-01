import { escapeHtml } from "@dental/shared";
import {
	AlertCircle,
	Check,
	Copy,
	KeyRound,
	LogOut,
	Printer,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { hasAuthenticatedSession } from "../../../lib/denteRequestHeaders";
import {
	fetchClinicSecurityPolicyApi,
	generateOwnerRecoveryKeyApi,
	revokeAllClinicSessionsApi,
	updateClinicSecurityPolicyApi,
	type ClinicSecurityPolicyDto,
	type ClinicSecurityPolicyResponseDto,
	type OwnerRecoveryKeyGenerateResult,
} from "../../../services/authApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { buildSwissPrintHtml, printHtmlViaDenteEngine } from "../../print/DentePrintEngine";
import { copyToClinicClipboard, DenteBadge, DenteButton, DenteCheckbox, DenteSegmented } from "../../ui";
import { formatSessionTimestampInClinicTz } from "../profile/ProfileSessionsSection";

export const AUTO_LOCK_OPTIONS = [
	{ value: 0, label: "Выкл." },
	{ value: 5, label: "5 мин" },
	{ value: 15, label: "15 мин" },
	{ value: 30, label: "30 мин" },
] as const;

export const SESSION_TTL_OPTIONS = [
	{ value: 12, label: "12 ч" },
	{ value: 168, label: "7 дн." },
	{ value: 720, label: "30 дн." },
] as const;

export const MAX_DEVICE_OPTIONS = [
	{ value: 1, label: "1" },
	{ value: 2, label: "2" },
	{ value: 3, label: "3" },
	{ value: 5, label: "5" },
] as const;

/**
 * Формирует защищённый A4 HTML листа восстановления владельца (12 слов).
 * Без `text-transform: uppercase`, с `break-inside: avoid` и обязательным `escapeHtml`.
 */
export function buildOwnerRecoverySheetPrintHtml(
	sheet: OwnerRecoveryKeyGenerateResult,
	clinicTimezone?: string | null,
): string {
	const issuedLabel = formatSessionTimestampInClinicTz(
		sheet.generatedAt,
		clinicTimezone,
	);
	const wordsGridHtml = sheet.words
		.map(
			(word, index) =>
				`<div class="recovery-word-cell">` +
				`<span class="recovery-word-idx">${index + 1}.</span>` +
				`<span class="recovery-word-val">${escapeHtml(word)}</span>` +
				`</div>`,
		)
		.join("");

	const bodyHtml = `
		<header class="dente-print-header">
			<div class="dente-print-header-brand">
				<div>
					<div class="dente-print-clinic-name">${escapeHtml(sheet.clinicName)}</div>
					<div class="dente-print-subtitle" style="margin:0;">Аварийный лист восстановления владельца</div>
				</div>
			</div>
			<div class="dente-print-requisites">
				<div>Выпущен: ${escapeHtml(issuedLabel)}</div>
				<div>Хранить в сейфе или личной папке руководителя</div>
			</div>
		</header>

		<h1 class="dente-print-title">Лист восстановления доступа владельца</h1>
		<p class="dente-print-subtitle">
			Если вы забудете личный пароль владельца, введите эти 12 слов строго по порядку на экране входа в разделе «Забыли пароль?».
		</p>

		<section class="recovery-sheet-box">
			<div class="recovery-words-grid">
				${wordsGridHtml}
			</div>
		</section>

		<div class="recovery-sheet-note">
			<p style="margin:0 0 2mm 0;"><strong>Важные правила хранения:</strong></p>
			<ul style="margin:0;padding-left:5mm;line-height:1.5;">
				<li>Храните лист в бумажном виде в закрытом сейфе. Не фотографируйте его и не пересылайте в мессенджерах.</li>
				<li>Слова действуют один раз: после успешного сброса пароля сразу выпустите новый лист.</li>
				<li>Выпуск нового листа автоматически отменяет предыдущий.</li>
			</ul>
		</div>
	`;

	return buildSwissPrintHtml({
		title: `Лист восстановления владельца — ${sheet.clinicName}`,
		bodyHtml,
		extraCss: `
			.recovery-sheet-box {
				border: 1pt solid #111827;
				border-radius: 3mm;
				padding: 5mm;
				margin: 4mm 0;
				break-inside: avoid;
				page-break-inside: avoid;
			}
			.recovery-words-grid {
				display: grid;
				grid-template-columns: repeat(3, minmax(0, 1fr));
				gap: 3mm;
				break-inside: avoid;
				page-break-inside: avoid;
			}
			.recovery-word-cell {
				border: 0.75pt solid #cbd5e1;
				border-radius: 2mm;
				padding: 2.5mm 3mm;
				display: flex;
				align-items: baseline;
				gap: 2mm;
				background: #f8fafc;
				break-inside: avoid;
				page-break-inside: avoid;
			}
			.recovery-word-idx {
				font-size: 8.5pt;
				color: #4b5563;
				min-width: 5mm;
				font-variant-numeric: tabular-nums;
			}
			.recovery-word-val {
				font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
				font-size: 11pt;
				font-weight: 600;
				color: #111827;
			}
			.recovery-sheet-note {
				margin-top: 5mm;
				padding: 3.5mm 4mm;
				border: 0.75pt solid #d1d5db;
				background: #f9fafb;
				font-size: 8.5pt;
				color: #111827;
				break-inside: avoid;
				page-break-inside: avoid;
			}
		`,
	});
}

export interface ClinicSecurityPolicyCardProps {
	readonly clinicTimezone?: string | null | undefined;
	readonly initialSnapshot?: ClinicSecurityPolicyResponseDto | null | undefined;
	readonly initialGeneratedSheet?: OwnerRecoveryKeyGenerateResult | null | undefined;
	readonly skipInitialFetch?: boolean | undefined;
}

export const ClinicSecurityPolicyCard: React.FC<ClinicSecurityPolicyCardProps> = ({
	clinicTimezone,
	initialSnapshot = null,
	initialGeneratedSheet = null,
	skipInitialFetch = false,
}) => {
	const [snapshot, setSnapshot] = useState<ClinicSecurityPolicyResponseDto | null>(
		initialSnapshot,
	);
	const [loading, setLoading] = useState(!initialSnapshot && !skipInitialFetch);
	const [error, setError] = useState<string | null>(null);
	const [savingKey, setSavingKey] = useState<string | null>(null);

	const [generatedSheet, setGeneratedSheet] =
		useState<OwnerRecoveryKeyGenerateResult | null>(initialGeneratedSheet);
	const [generatingKey, setGeneratingKey] = useState(false);
	const [sheetCopied, setSheetCopied] = useState(false);
	const [sheetSavedConfirmed, setSheetSavedConfirmed] = useState(false);

	const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
	const [revokingAll, setRevokingAll] = useState(false);

	const loadPolicy = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const data = await fetchClinicSecurityPolicyApi();
			setSnapshot(data);
		} catch (err: unknown) {
			clientLogger.warn("[ClinicSecurityPolicyCard] Failed to load policy", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: "Не удалось загрузить настройки безопасности клиники";
			setError(msg);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (skipInitialFetch || !hasAuthenticatedSession()) return;
		void loadPolicy();
	}, [skipInitialFetch, loadPolicy]);

	const handleUpdatePolicy = async (
		patchKey: keyof ClinicSecurityPolicyDto,
		patch: Partial<ClinicSecurityPolicyDto>,
	) => {
		setSavingKey(patchKey);
		setError(null);
		try {
			const updated = await updateClinicSecurityPolicyApi(patch);
			setSnapshot(updated);
			showToast("Политика безопасности обновлена", "success");
		} catch (err: unknown) {
			clientLogger.warn("[ClinicSecurityPolicyCard] Failed to update policy", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: "Не удалось сохранить настройки безопасности";
			showToast(msg, "error");
			setError(msg);
		} finally {
			setSavingKey(null);
		}
	};

	const handleGenerateRecoverySheet = async () => {
		setGeneratingKey(true);
		setError(null);
		try {
			const sheet = await generateOwnerRecoveryKeyApi();
			setGeneratedSheet(sheet);
			setSheetCopied(false);
			setSheetSavedConfirmed(false);
			setSnapshot((prev) =>
				prev
					? {
							...prev,
							hasOwnerRecoveryKey: true,
							ownerRecoveryKeyGeneratedAt: sheet.generatedAt,
						}
					: prev,
			);
			showToast(
				"Создан новый лист восстановления. Распечатайте и уберите его в сейф.",
				"success",
			);
		} catch (err: unknown) {
			clientLogger.warn("[ClinicSecurityPolicyCard] Failed to generate recovery sheet", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: "Не удалось создать лист восстановления владельца";
			showToast(msg, "error");
			setError(msg);
		} finally {
			setGeneratingKey(false);
		}
	};

	const handlePrintRecoverySheet = () => {
		if (!generatedSheet) return;
		const html = buildOwnerRecoverySheetPrintHtml(generatedSheet, clinicTimezone);
		printHtmlViaDenteEngine(html, {
			title: `Лист восстановления владельца — ${generatedSheet.clinicName}`,
		});
	};

	const handleCopyRecoverySheet = async () => {
		if (!generatedSheet) return;
		const numbered = generatedSheet.words
			.map((word, idx) => `${idx + 1}. ${word}`)
			.join("\n");
		const ok = await copyToClinicClipboard(numbered);
		if (ok) {
			setSheetCopied(true);
			showToast("12 слов скопированы — сохраните их в надёжном месте", "success");
		} else {
			showToast("Не удалось скопировать автоматически — перепишите слова с экрана", "warning");
		}
	};

	const handleRevokeAllClinicSessions = async () => {
		setRevokingAll(true);
		setError(null);
		try {
			const result = await revokeAllClinicSessionsApi({ keepCurrent: true });
			setConfirmRevokeAll(false);
			showToast(result.message, "success");
		} catch (err: unknown) {
			clientLogger.warn("[ClinicSecurityPolicyCard] Failed to revoke clinic sessions", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: "Не удалось завершить входы сотрудников";
			showToast(msg, "error");
			setError(msg);
		} finally {
			setRevokingAll(false);
		}
	};

	const policy = snapshot?.policy ?? null;
	const isOwner = snapshot?.isOwner === true;
	const isSoloDoctor = snapshot?.clinicMode === "solo_doctor";
	const keyIssuedLabel = snapshot?.ownerRecoveryKeyGeneratedAt
		? formatSessionTimestampInClinicTz(
				snapshot.ownerRecoveryKeyGeneratedAt,
				clinicTimezone,
			)
		: null;

	return (
		<section
			className="scroll-mt-24 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-4 space-y-3 min-w-0"
			aria-label="Политика безопасности клиники"
			data-testid="clinic-security-policy-card"
		>
			<div className="flex items-start justify-between gap-2.5 flex-nowrap">
				<div className="flex items-center gap-2.5 min-w-0">
					<span className="w-9 h-9 rounded-xl bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<ShieldCheck className="w-5 h-5 shrink-0" aria-hidden="true" />
					</span>
					<div className="min-w-0">
						<h3 className="m-0 text-sm sm:text-base font-semibold text-[var(--ink)]">
							Безопасность входов и устройств
						</h3>
						<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">
							{isSoloDoctor
								? "Личный кабинет: автоблокировка по умолчанию выключена, её можно включить в любой момент."
								: "Общие правила для всех рабочих мест и мобильных устройств клиники."}
						</p>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={loading}
					aria-label="Обновить"
					onClick={() => void loadPolicy()}
					leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
					className="max-md:min-h-[44px] max-md:h-11 max-sm:min-w-[44px] max-sm:px-2.5 shrink-0"
				>
					<span className="hidden sm:inline">Обновить</span>
				</DenteButton>
			</div>

			{error ? (
				<div
					role="alert"
					className="rounded-xl border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
					data-testid="clinic-security-policy-error"
				>
					<span className="inline-flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span className="break-words">{error}</span>
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadPolicy()}
						className="max-md:min-h-[44px] max-md:h-11"
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{loading && !policy ? (
				<div className="rounded-xl bg-[var(--paper-soft)] px-4 py-4 text-xs text-[var(--ink-muted)]">
					Загрузка параметров безопасности
				</div>
			) : null}

			{policy ? (
				<div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
					<div className="rounded-xl bg-[var(--paper-soft)] p-2.5 sm:p-3 space-y-1.5 min-w-0">
						<div>
							<div className="text-xs font-semibold text-[var(--ink)]">
								Автоблокировка экрана
							</div>
							<p className="m-0 mt-0.5 text-[11px] text-[var(--ink-muted)]">
								Закроет карту при бездействии, ввод сохранится
							</p>
						</div>
						<DenteSegmented
							ariaLabel="Автоблокировка экрана"
							fullWidth
							size="sm"
							className="border-0 bg-[var(--surface-l2)]"
							value={String(policy.autoLockMinutes)}
							onChange={(val) => {
								if (savingKey !== null) return;
								const matched = AUTO_LOCK_OPTIONS.find((opt) => String(opt.value) === val);
								if (!matched) return;
								void handleUpdatePolicy("autoLockMinutes", { autoLockMinutes: matched.value });
							}}
							options={AUTO_LOCK_OPTIONS.map((opt) => ({
								value: String(opt.value),
								label: opt.label,
							}))}
						/>
					</div>

					<div className="rounded-xl bg-[var(--paper-soft)] p-2.5 sm:p-3 space-y-1.5 min-w-0">
						<div>
							<div className="text-xs font-semibold text-[var(--ink)]">
								Срок действия входа
							</div>
							<p className="m-0 mt-0.5 text-[11px] text-[var(--ink-muted)]">
								Как долго можно работать без повторного ввода пароля
							</p>
						</div>
						<DenteSegmented
							ariaLabel="Срок действия входа"
							fullWidth
							size="sm"
							className="border-0 bg-[var(--surface-l2)]"
							value={String(policy.sessionTtlHours)}
							onChange={(val) => {
								if (savingKey !== null) return;
								const matched = SESSION_TTL_OPTIONS.find((opt) => String(opt.value) === val);
								if (!matched) return;
								void handleUpdatePolicy("sessionTtlHours", { sessionTtlHours: matched.value });
							}}
							options={SESSION_TTL_OPTIONS.map((opt) => ({
								value: String(opt.value),
								label: opt.label,
							}))}
						/>
					</div>

					<div className="rounded-xl bg-[var(--paper-soft)] p-2.5 sm:p-3 space-y-1.5 min-w-0">
						<div>
							<div className="text-xs font-semibold text-[var(--ink)]">
								Сеансов на сотрудника
							</div>
							<p className="m-0 mt-0.5 text-[11px] text-[var(--ink-muted)]">
								Когда лимит превышен, самый старый вход закроется сам
							</p>
						</div>
						<DenteSegmented
							ariaLabel="Максимум одновременных устройств"
							fullWidth
							size="sm"
							className="border-0 bg-[var(--surface-l2)]"
							value={String(policy.maxConcurrentDevices)}
							onChange={(val) => {
								if (savingKey !== null) return;
								const matched = MAX_DEVICE_OPTIONS.find((opt) => String(opt.value) === val);
								if (!matched) return;
								void handleUpdatePolicy("maxConcurrentDevices", {
									maxConcurrentDevices: matched.value,
								});
							}}
							options={MAX_DEVICE_OPTIONS.map((opt) => ({
								value: String(opt.value),
								label: opt.label,
							}))}
						/>
					</div>
				</div>
			) : null}

			{snapshot ? (
				<div className="pt-3 border-t border-[var(--line-subtle)] space-y-2.5">
					<div className="flex flex-wrap items-start justify-between gap-3">
						<div className="flex items-start gap-2.5 min-w-0">
							<KeyRound
								className="w-4 h-4 shrink-0 text-[var(--primary-text)] mt-0.5"
								aria-hidden="true"
							/>
							<div className="min-w-0">
								<div className="flex flex-wrap items-center gap-2">
									<span className="text-xs font-semibold text-[var(--ink)]">
										Аварийный лист восстановления владельца
									</span>
									<DenteBadge
										tone={snapshot.hasOwnerRecoveryKey ? "success" : "warning"}
										dot
										className="border-0 font-semibold"
									>
										{snapshot.hasOwnerRecoveryKey ? "Выпущен" : "Не выпущен"}
									</DenteBadge>
								</div>
								<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)] leading-snug">
									{snapshot.hasOwnerRecoveryKey && keyIssuedLabel
										? `Последний выпуск: ${keyIssuedLabel}. При выпуске нового листа прежний сразу перестанет работать.`
										: "12 слов на случай потери пароля владельца. Покажем один раз — распечатайте и уберите в сейф."}
								</p>
							</div>
						</div>

						{isOwner ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={generatingKey}
								onClick={() => void handleGenerateRecoverySheet()}
								leftIcon={<KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />}
								className="max-md:min-h-[44px] max-md:h-11 max-md:w-full shrink-0"
								data-testid="btn-generate-owner-recovery-key"
							>
								{snapshot.hasOwnerRecoveryKey
									? "Создать новый лист"
									: "Создать лист восстановления"}
							</DenteButton>
						) : (
							<span className="text-xs text-[var(--ink-muted)]">
								Выпуск доступен только владельцу клиники
							</span>
						)}
					</div>

					{generatedSheet ? (
						<div
							className="rounded-xl bg-[var(--paper-soft)] p-3.5 sm:p-4 space-y-3"
							data-testid="owner-recovery-sheet-panel"
						>
							<p className="m-0 text-xs text-[var(--ink)] leading-snug">
								<strong>Сохраните эти 12 слов сейчас.</strong> После закрытия окна мы не сможем показать их снова. Прежний лист уже не действует.
							</p>

							<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
								{generatedSheet.words.map((word, idx) => (
									<div
										key={`${idx}-${word}`}
										className="rounded-lg border border-[var(--line-subtle)] bg-[var(--paper)] px-2.5 py-2 flex items-baseline gap-1.5 text-xs"
									>
										<span className="text-[var(--ink-muted)] font-mono tabular-nums min-w-[18px]">
											{idx + 1}.
										</span>
										<span className="font-mono font-semibold text-[var(--ink)] break-all">
											{word}
										</span>
									</div>
								))}
							</div>

							<div className="flex flex-wrap items-center gap-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={handlePrintRecoverySheet}
									leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
									className="max-md:min-h-[44px] max-md:h-11 max-sm:w-full"
									data-testid="btn-print-owner-recovery-sheet"
								>
									Распечатать лист
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void handleCopyRecoverySheet()}
									leftIcon={
										sheetCopied ? (
											<Check className="w-4 h-4 shrink-0" aria-hidden="true" />
										) : (
											<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
										)
									}
									className="max-md:min-h-[44px] max-md:h-11 max-sm:w-full"
									data-testid="btn-copy-owner-recovery-sheet"
								>
									{sheetCopied ? "Скопировано" : "Скопировать слова"}
								</DenteButton>
							</div>

							<div className="pt-2 border-t border-[var(--line-subtle)] flex flex-wrap items-center justify-between gap-3">
								<DenteCheckbox
									checked={sheetSavedConfirmed}
									onCheckedChange={setSheetSavedConfirmed}
									label="Я сохранил(а) лист в надёжном месте"
									data-testid="checkbox-owner-recovery-saved"
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									disabled={!sheetSavedConfirmed}
									onClick={() => {
										setGeneratedSheet(null);
										setSheetSavedConfirmed(false);
										setSheetCopied(false);
									}}
									className="max-md:min-h-[44px] max-md:h-11"
									data-testid="btn-hide-owner-recovery-sheet"
								>
									Скрыть слова
								</DenteButton>
							</div>
						</div>
					) : null}

					{isOwner ? (
						<div className="pt-2.5 border-t border-[var(--line-subtle)] flex flex-wrap items-center justify-between gap-3">
							<div className="min-w-0">
								<div className="text-xs font-semibold text-[var(--ink)]">
									Завершить другие сеансы входа
								</div>
								<p className="m-0 mt-0.5 text-[11px] text-[var(--ink-muted)]">
									Сбросит вход на всех остальных устройствах клиники. На этом устройстве вы останетесь в системе. Кассовые смены не закроются.
								</p>
							</div>

							{confirmRevokeAll ? (
								<div className="flex flex-wrap items-center gap-2">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										disabled={revokingAll}
										onClick={() => setConfirmRevokeAll(false)}
										className="max-md:min-h-[44px] max-md:h-11"
									>
										Отмена
									</DenteButton>
									<DenteButton
										type="button"
										variant="destructive"
										size="sm"
										loading={revokingAll}
										onClick={() => void handleRevokeAllClinicSessions()}
										leftIcon={<LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />}
										className="max-md:min-h-[44px] max-md:h-11"
										data-testid="btn-confirm-revoke-all-clinic-sessions"
									>
										Завершить другие сеансы
									</DenteButton>
								</div>
							) : (
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									multiline={true}
									onClick={() => setConfirmRevokeAll(true)}
									leftIcon={<LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />}
									className="max-md:min-h-[44px] max-md:h-auto max-md:py-2 max-sm:w-full shrink-0"
									data-testid="btn-revoke-all-clinic-sessions"
								>
									Завершить другие сеансы
								</DenteButton>
							)}
						</div>
					) : null}
				</div>
			) : null}
		</section>
	);
};
