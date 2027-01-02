import React, { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { validateRussianInn } from "../../../../packages/shared/src/finance/tax/validators";
import { CheckCircle2, Handshake, Lock } from "../components/Icons";
import {
	LEGAL_OPERATOR_CONFIG,
	hasPublishedLegalRequisites,
} from "../data/legalDocuments";
import { formatWebsiteRubles } from "../lib/money";
import {
	PARTNER_CODE_REGEX,
	type PartnerDashboardSnapshot,
	type PartnerRecordSnapshot,
	buildPartnerRegisterPayload,
	clearSavedPartnerAccess,
	fetchPartnerDashboard,
	formatPartnerPayoutStatusRu,
	formatReferredClinicsRu,
	normalizePartnerCode,
	readSavedPartnerAccess,
	registerPartnerAccount,
	savePartnerAccess,
} from "../lib/partnerClient";

export const PartnerRegisterFormSchema = z.object({
	partnerName: z
		.string()
		.trim()
		.min(2, "Укажите название компании или ФИО ИП (от 2 символов)")
		.max(160, "Название не должно превышать 160 символов"),
	partnerInn: z
		.string()
		.trim()
		.regex(/^\d{10}(\d{2})?$/, "Укажите ИНН организации (10 цифр) или ИП (12 цифр)")
		.refine(
			(val) => validateRussianInn(val).isValid,
			"Проверьте цифры ИНН — контрольное число не сходится",
		),
	partnerCode: z
		.string()
		.trim()
		.transform((v) => v.toUpperCase())
		.refine(
			(v) => PARTNER_CODE_REGEX.test(v),
			"Код партнёра: от 3 до 32 символов (латиница, цифры, «-» и «_»)",
		),
});

interface RegisteredPartnerState {
	readonly partner: PartnerRecordSnapshot;
	readonly partnerAccessToken: string;
}

type DashboardState =
	| { readonly kind: "idle" }
	| { readonly kind: "loading" }
	| { readonly kind: "loaded"; readonly data: PartnerDashboardSnapshot }
	| { readonly kind: "error"; readonly message: string; readonly retryable: boolean };

function formatCommissionPercent(bps: number): string {
	const pct = bps / 100;
	return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1).replace(".", ",")}%`;
}

export const PartnerCabinetIsland: React.FC = () => {
	const [partnerName, setPartnerName] = useState<string>("");
	const [partnerInn, setPartnerInn] = useState<string>("");
	const [partnerCode, setPartnerCode] = useState<string>("");
	const [isRegistering, setIsRegistering] = useState<boolean>(false);
	const [registerError, setRegisterError] = useState<string | null>(null);
	const [registered, setRegistered] = useState<RegisteredPartnerState | null>(null);
	const [copyFeedback, setCopyFeedback] = useState<"idle" | "copied" | "error">("idle");

	const [lookupCode, setLookupCode] = useState<string>("");
	const [lookupKey, setLookupKey] = useState<string>("");
	const [hasSavedSession, setHasSavedSession] = useState<boolean>(false);
	const [dashboardState, setDashboardState] = useState<DashboardState>({ kind: "idle" });

	const registerInFlightRef = useRef<boolean>(false);
	const lookupInFlightRef = useRef<boolean>(false);

	useEffect(() => {
		const saved = readSavedPartnerAccess();
		if (!saved) return;
		setLookupCode(saved.partnerCode);
		setLookupKey(saved.partnerAccessToken);
		setHasSavedSession(true);
	}, []);

	const clearRegisterFeedback = () => {
		setRegisterError(null);
		setRegistered(null);
		setCopyFeedback("idle");
	};

	const handleCopyAccessKey = async () => {
		if (!registered?.partnerAccessToken) return;
		try {
			if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(registered.partnerAccessToken);
				setCopyFeedback("copied");
				return;
			}
		} catch (copyErr: unknown) {
			console.warn("[PartnerCabinet] Clipboard write failed; falling back to input selection", copyErr);
			// Fallback below marks field selected so the user can copy manually.
		}
		const el = typeof document !== "undefined"
			? document.querySelector<HTMLInputElement>('[data-testid="partner-issued-access-key"]')
			: null;
		if (el) {
			el.focus();
			el.select();
		}
		setCopyFeedback("error");
	};

	const executeRegister = async () => {
		if (registerInFlightRef.current) return;
		setRegisterError(null);
		setRegistered(null);

		if (!hasPublishedLegalRequisites(LEGAL_OPERATOR_CONFIG)) {
			setRegisterError(
				"Регистрация партнёров откроется после публикации реквизитов оператора. Пока изучите условия программы ниже.",
			);
			return;
		}

		const parsed = PartnerRegisterFormSchema.safeParse({
			partnerName,
			partnerInn,
			partnerCode,
		});
		if (!parsed.success) {
			setRegisterError(parsed.error.issues[0]?.message ?? "Проверьте заполнение формы");
			return;
		}

		registerInFlightRef.current = true;
		setIsRegistering(true);
		try {
			const payload = buildPartnerRegisterPayload(parsed.data);
			const res = await registerPartnerAccount({ payload });
			if (!res.ok) {
				setRegisterError(res.message);
				return;
			}
			const saved = savePartnerAccess({
				partnerCode: res.partner.partnerCode,
				partnerAccessToken: res.partnerAccessToken,
			});
			setLookupCode(res.partner.partnerCode);
			setLookupKey(res.partnerAccessToken);
			setHasSavedSession(saved);
			setDashboardState({ kind: "idle" });
			setRegistered({
				partner: res.partner,
				partnerAccessToken: res.partnerAccessToken,
			});
		} finally {
			registerInFlightRef.current = false;
			setIsRegistering(false);
		}
	};

	const executeLookup = async () => {
		if (lookupInFlightRef.current) return;
		lookupInFlightRef.current = true;
		setDashboardState({ kind: "loading" });
		try {
			const res = await fetchPartnerDashboard({
				partnerCode: lookupCode,
				partnerAccessToken: lookupKey,
			});
			if (!res.ok) {
				setDashboardState({
					kind: "error",
					message: res.message,
					retryable: res.retryable,
				});
				return;
			}
			const saved = savePartnerAccess({
				partnerCode: res.dashboard.partner.partnerCode,
				partnerAccessToken: lookupKey,
			});
			setHasSavedSession(saved);
			setDashboardState({ kind: "loaded", data: res.dashboard });
		} finally {
			lookupInFlightRef.current = false;
		}
	};

	const handleClearSavedSession = () => {
		clearSavedPartnerAccess();
		setLookupCode("");
		setLookupKey("");
		setHasSavedSession(false);
		setDashboardState({ kind: "idle" });
	};

	const handleRegisterSubmit = (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		void executeRegister();
	};

	const handleLookupSubmit = (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		void executeLookup();
	};

	return (
		<section
			className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
			data-testid="partner-cabinet-island"
		>
			<form
				onSubmit={handleRegisterSubmit}
				noValidate
				className="lg:col-span-7 dente-card p-5 sm:p-7 flex flex-col gap-5"
				data-testid="partner-register-form"
			>
				<div className="space-y-1">
					<div className="flex items-center gap-2">
						<Handshake className="w-5 h-5 text-[var(--accent-text)] shrink-0" />
						<h2 className="text-xl font-bold text-[var(--ink)]">
							Выпустить код партнёра
						</h2>
					</div>
					<p className="text-sm text-[var(--ink-2)]">
						Ставка 20% начисляется с каждого оплаченного периода клиники. После регистрации вы сразу получите код для расчёта и ключ доступа к статистике.
					</p>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<label className="flex flex-col gap-1.5 text-sm sm:col-span-2">
						<span className="font-medium text-[var(--ink-2)]">Название компании или ФИО ИП</span>
						<input
							type="text"
							maxLength={160}
							value={partnerName}
							onChange={(e) => {
								setPartnerName(e.target.value);
								clearRegisterFeedback();
							}}
							placeholder="ООО или ИП, например: Медтехника Север"
							className="dente-input"
							data-testid="partner-name-input"
						/>
					</label>

					<label className="flex flex-col gap-1.5 text-sm">
						<span className="font-medium text-[var(--ink-2)]">ИНН (ООО или ИП РФ)</span>
						<input
							type="text"
							inputMode="numeric"
							maxLength={12}
							value={partnerInn}
							onChange={(e) => {
								setPartnerInn(e.target.value.replace(/\D/g, ""));
								clearRegisterFeedback();
							}}
							placeholder="10 или 12 цифр"
							className="dente-input"
							data-testid="partner-inn-input"
						/>
					</label>

					<label className="flex flex-col gap-1.5 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Код партнёра</span>
						<input
							type="text"
							maxLength={32}
							value={partnerCode}
							onChange={(e) => {
								setPartnerCode(normalizePartnerCode(e.target.value));
								clearRegisterFeedback();
							}}
							placeholder="Например: PARTNER-01"
							className="dente-input"
							data-testid="partner-code-input"
						/>
					</label>
				</div>

				<p className="text-xs text-[var(--ink-muted)] leading-relaxed">
					Латиница, цифры, дефис или подчёркивание — от 3 до 32 символов. Сейчас регистрация открыта для юрлиц и ИП в РФ; контакты и реквизиты для выплат согласуем отдельно при первой заявке на вывод.
				</p>

				{registerError && (
					<div
						role="alert"
						data-testid="partner-register-error"
						className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-3 text-xs text-[var(--danger-fg)] flex flex-col gap-2"
					>
						<span>{registerError}</span>
						<button
							type="button"
							onClick={() => void executeRegister()}
							disabled={isRegistering}
							className="dente-btn-secondary dente-btn-sm px-3 text-xs w-fit"
						>
							Повторить
						</button>
					</div>
				)}

				{registered && (
					<div
						className="rounded-xl border border-[var(--success-border)] bg-[var(--success-soft)] px-3.5 py-3 text-xs text-[var(--success-fg)] flex flex-col gap-2.5"
						data-testid="partner-register-success"
					>
						<div className="flex items-start gap-2">
							<CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
							<div className="space-y-1">
								<div className="font-semibold">
									Код {registered.partner.partnerCode} зарегистрирован (ставка {formatCommissionPercent(registered.partner.commissionBps)})
								</div>
								<div>
									Сохраните ключ доступа ниже — после закрытия этой вкладки он больше не покажется.
								</div>
							</div>
						</div>
						<label className="flex flex-col gap-1">
							<span className="font-medium text-[var(--ink)]">Ключ доступа к кабинету партнёра</span>
							<div className="flex flex-col sm:flex-row gap-2">
								<input
									type="text"
									readOnly
									value={registered.partnerAccessToken}
									onFocus={(e) => e.currentTarget.select()}
									className="dente-input font-mono text-xs flex-1 min-w-0"
									data-testid="partner-issued-access-key"
								/>
								<button
									type="button"
									onClick={() => void handleCopyAccessKey()}
									className="dente-btn-secondary shrink-0"
									data-testid="partner-copy-access-key-btn"
								>
									{copyFeedback === "copied"
										? "Ключ скопирован"
										: copyFeedback === "error"
											? "Выделено — скопируйте"
											: "Скопировать ключ"}
								</button>
							</div>
						</label>
					</div>
				)}

				{!hasPublishedLegalRequisites(LEGAL_OPERATOR_CONFIG) && (
					<div
						role="status"
						data-testid="partner-prelaunch-notice"
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-2.5 text-xs text-[var(--ink-2)] leading-snug"
					>
						Реквизиты оператора ещё не опубликованы: условия программы доступны, а регистрация партнёров откроется перед запуском приёма платежей.
					</div>
				)}

				<div className="flex flex-wrap items-center gap-3">
					<button
						type="submit"
						aria-busy={isRegistering}
						disabled={isRegistering}
						className="dente-btn-primary w-full sm:w-auto"
						data-testid="partner-register-submit"
					>
						<Handshake className="w-4 h-4" />
						<span>{isRegistering ? "Регистрируем код" : "Зарегистрировать партнёра"}</span>
					</button>
				</div>
			</form>

			<form
				onSubmit={handleLookupSubmit}
				noValidate
				className="lg:col-span-5 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-5 flex flex-col gap-4"
				data-testid="partner-status-form"
			>
				<div className="flex items-start justify-between gap-2">
					<div className="space-y-1">
						<div className="flex items-center gap-2">
							<Lock className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
							<h2 className="text-base font-bold text-[var(--ink)]">
								Проверить кабинет
							</h2>
						</div>
						<p className="text-xs text-[var(--ink-2)] leading-relaxed">
							Для защиты начислений нужен код партнёра и ключ доступа из регистрации.
						</p>
					</div>
					{hasSavedSession && (
						<button
							type="button"
							onClick={handleClearSavedSession}
							className="dente-btn-ghost dente-btn-xs px-2 text-[11px]"
							data-testid="partner-clear-saved-btn"
						>
							Убрать
						</button>
					)}
				</div>

				<label className="flex flex-col gap-1 text-xs">
					<span className="font-medium text-[var(--ink-2)]">Код партнёра</span>
					<input
						type="text"
						maxLength={32}
						value={lookupCode}
						onChange={(e) => setLookupCode(normalizePartnerCode(e.target.value))}
						placeholder="Например: PARTNER-01"
						className="dente-input"
						data-testid="partner-lookup-code"
					/>
				</label>

				<label className="flex flex-col gap-1 text-xs">
					<span className="font-medium text-[var(--ink-2)]">Ключ доступа</span>
					<input
						type="password"
						autoComplete="off"
						maxLength={512}
						value={lookupKey}
						onChange={(e) => setLookupKey(e.target.value)}
						placeholder="Вставьте сохранённый ключ"
						className="dente-input"
						data-testid="partner-lookup-key"
					/>
				</label>

				<button
					type="submit"
					disabled={dashboardState.kind === "loading"}
					className="dente-btn-secondary w-full"
					data-testid="partner-status-submit"
				>
					{dashboardState.kind === "loading" ? "Проверяем кабинет" : "Проверить начисления"}
				</button>

				{dashboardState.kind === "error" && (
					<div
						role="alert"
						data-testid="partner-status-error"
						className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2.5 text-xs text-[var(--danger-fg)] flex flex-col gap-2"
					>
						<span>{dashboardState.message}</span>
						{dashboardState.retryable && (
							<button
								type="button"
								onClick={() => void executeLookup()}
								className="dente-btn-secondary dente-btn-sm px-3 text-xs w-fit"
							>
								Повторить
							</button>
						)}
					</div>
				)}

				{dashboardState.kind === "loaded" && (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-3 text-xs"
						data-testid="partner-status-result"
					>
						<div className="flex items-start justify-between gap-2 border-b border-[var(--line)] pb-2">
							<div>
								<div className="font-semibold text-[var(--ink)]">
									{dashboardState.data.partner.partnerName}
								</div>
								<div className="text-[var(--ink-muted)]">
									{dashboardState.data.partner.partnerCode} · {formatReferredClinicsRu(dashboardState.data.partner.referredTenantsCount)}
								</div>
							</div>
							<span className="dente-badge shrink-0">
								{formatCommissionPercent(dashboardState.data.partner.commissionBps)}
							</span>
						</div>

						<div className="space-y-1.5">
							<div className="flex items-baseline justify-between gap-2">
								<span className="text-[var(--ink-2)]">Начислено всего</span>
								<span className="dente-money font-semibold text-[var(--ink)]">
									{formatWebsiteRubles(dashboardState.data.partner.totalAccruedKopecks)}
								</span>
							</div>
							<div className="flex items-baseline justify-between gap-2">
								<span className="text-[var(--ink-2)]">Выплачено</span>
								<span className="dente-money font-semibold text-[var(--ink)]">
									{formatWebsiteRubles(dashboardState.data.partner.totalPaidKopecks)}
								</span>
							</div>
							<div className="flex items-baseline justify-between gap-2 pt-1.5 border-t border-[var(--line)]">
								<span className="font-semibold text-[var(--ink)]">Доступно к выводу</span>
								<span className="dente-money text-sm font-bold text-[var(--accent-text)]">
									{formatWebsiteRubles(dashboardState.data.availableBalanceKopecks)}
								</span>
							</div>
						</div>

						{dashboardState.data.payouts.length === 0 ? (
							<p className="text-[var(--ink-muted)] leading-snug pt-1">
								Заявок на выплату пока нет. Первые начисления появятся после оплаты тарифа клиникой с вашим кодом.
							</p>
						) : (
							<ul className="space-y-1.5 pt-1 border-t border-[var(--line)]">
								{dashboardState.data.payouts.slice(0, 5).map((p) => (
									<li key={p.id} className="flex items-center justify-between gap-2">
										<span className="text-[var(--ink-2)]">
											{formatPartnerPayoutStatusRu(p.status)} · {p.accountMasked}
										</span>
										<span className="dente-money font-medium text-[var(--ink)]">
											{formatWebsiteRubles(p.amountKopecks)}
										</span>
									</li>
								))}
							</ul>
						)}
					</div>
				)}
			</form>
		</section>
	);
};

export default PartnerCabinetIsland;
