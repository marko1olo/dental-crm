import { Activity, CreditCard, HeartPulse, RefreshCw, RotateCw } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
} from "../../../../components/ui";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	changeTelegramBillingPlanApi,
	evaluateTelegramPostOpSurveyApi,
	fetchTelegramBillingPlansApi,
	fetchTelegramBillingUsageApi,
	fetchTelegramSupervisorBotHealthApi,
	fetchTelegramSupervisorStatusApi,
	reloadTelegramSupervisorBotApi,
} from "../../../../services/telegramApi";

interface BillingPlanOption {
	readonly id: string;
	readonly label: string;
}

function extractPlanOptions(plans: readonly Record<string, unknown>[]): BillingPlanOption[] {
	const result: BillingPlanOption[] = [];
	for (const p of plans) {
		const id = typeof p.id === "string" && p.id.trim() ? p.id.trim() : "";
		if (!id) continue;
		const nameRu =
			typeof p.nameRu === "string" && p.nameRu.trim()
				? p.nameRu.trim()
				: typeof p.name === "string" && p.name.trim()
					? p.name.trim()
					: id;
		const limit =
			typeof p.monthlyMessagesLimit === "number"
				? ` · до ${p.monthlyMessagesLimit.toLocaleString("ru-RU")} сообщ.`
				: "";
		result.push({ id, label: `${nameRu}${limit}` });
	}
	return result;
}

export const TelegramSupervisorAndBillingCard: React.FC = () => {
	const [isOpen, setIsOpen] = useState(false);

	// Supervisor state
	const [supervisorSummary, setSupervisorSummary] = useState<string | null>(null);
	const [supervisorBotId, setSupervisorBotId] = useState("default");
	const [supervisorHealthText, setSupervisorHealthText] = useState<string | null>(null);
	const [supervisorLoading, setSupervisorLoading] = useState(false);
	const [supervisorError, setSupervisorError] = useState<string | null>(null);

	// Billing state
	const [planOptions, setPlanOptions] = useState<readonly BillingPlanOption[]>([]);
	const [selectedPlanId, setSelectedPlanId] = useState("free");
	const [usageSummary, setUsageSummary] = useState<string | null>(null);
	const [billingLoading, setBillingLoading] = useState(false);
	const [changingPlan, setChangingPlan] = useState(false);
	const [billingError, setBillingError] = useState<string | null>(null);

	// Post-op survey evaluation state
	const [surveyDay, setSurveyDay] = useState<1 | 3>(1);
	const [painScore, setPainScore] = useState<number>(2);
	const [hasFever, setHasFever] = useState(false);
	const [hasHeavyBleeding, setHasHeavyBleeding] = useState(false);
	const [hasSevereSwelling, setHasSevereSwelling] = useState(false);
	const [surveyLoading, setSurveyLoading] = useState(false);
	const [surveyResultText, setSurveyResultText] = useState<string | null>(null);

	const loadSupervisorAndBilling = useCallback(async (signal?: AbortSignal) => {
		setSupervisorLoading(true);
		setBillingLoading(true);
		setSupervisorError(null);
		setBillingError(null);

		const reqOpts = signal ? { signal } : undefined;

		const [supRes, plansRes, usageRes] = await Promise.allSettled([
			fetchTelegramSupervisorStatusApi(reqOpts),
			fetchTelegramBillingPlansApi(reqOpts),
			fetchTelegramBillingUsageApi(undefined, reqOpts),
		]);

		if (signal?.aborted) return;

		if (supRes.status === "fulfilled") {
			const s = supRes.value;
			const tenantCount =
				typeof s.tenantBotsCount === "number"
					? s.tenantBotsCount
					: typeof s.activeBots === "number"
						? s.activeBots
						: 0;
			const totalCount = typeof s.totalBots === "number" ? s.totalBots : tenantCount;
			setSupervisorSummary(`Активных ботов клиники: ${tenantCount} (всего в службе: ${totalCount})`);
		} else {
			clientLogger.warn("[TelegramSupervisorAndBillingCard] Supervisor status failed", supRes.reason);
			setSupervisorError(
				supRes.reason instanceof Error
					? supRes.reason.message
					: "Не удалось загрузить состояние службы ботов.",
			);
		}

		if (plansRes.status === "fulfilled") {
			const opts = extractPlanOptions(plansRes.value.plans);
			setPlanOptions(opts);
			if (plansRes.value.defaultPlanId) {
				setSelectedPlanId((prev) => prev || plansRes.value.defaultPlanId);
			}
		} else {
			clientLogger.warn("[TelegramSupervisorAndBillingCard] Billing plans failed", plansRes.reason);
			setBillingError(
				plansRes.reason instanceof Error
					? plansRes.reason.message
					: "Не удалось загрузить тарифы Telegram-бота.",
			);
		}

		if (usageRes.status === "fulfilled") {
			const u = usageRes.value;
			const currentPlan =
				typeof u.planId === "string" && u.planId.trim() ? u.planId.trim() : null;
			if (currentPlan) setSelectedPlanId(currentPlan);
			const sent =
				typeof u.messagesSentThisMonth === "number"
					? u.messagesSentThisMonth
					: typeof u.usedMessages === "number"
						? u.usedMessages
						: null;
			const limit =
				typeof u.monthlyLimit === "number"
					? u.monthlyLimit
					: typeof u.limit === "number"
						? u.limit
						: null;
			if (sent !== null && limit !== null) {
				setUsageSummary(`Отправлено за месяц: ${sent.toLocaleString("ru-RU")} из ${limit.toLocaleString("ru-RU")}`);
			} else if (currentPlan) {
				setUsageSummary(`Текущий тариф: ${currentPlan}`);
			}
		} else {
			clientLogger.warn("[TelegramSupervisorAndBillingCard] Billing usage failed", usageRes.reason);
			setBillingError((prev) =>
				prev ??
				(usageRes.reason instanceof Error
					? usageRes.reason.message
					: "Не удалось загрузить расход квоты сообщений."),
			);
		}

		setSupervisorLoading(false);
		setBillingLoading(false);
	}, []);

	useEffect(() => {
		if (!isOpen) return;
		const controller = new AbortController();
		void loadSupervisorAndBilling(controller.signal);
		return () => controller.abort();
	}, [isOpen, loadSupervisorAndBilling]);

	const handleCheckBotHealth = async () => {
		const targetId = supervisorBotId.trim();
		if (!targetId) {
			showToast("Укажите идентификатор бота для проверки", "warning");
			return;
		}
		setSupervisorLoading(true);
		setSupervisorError(null);
		try {
			const health = await fetchTelegramSupervisorBotHealthApi(targetId);
			const healthy = health.healthy === true || health.ok === true;
			const detail =
				typeof health.status === "string"
					? health.status
					: healthy
						? "бот отвечает штатно"
						: "требуется проверка подключения";
			setSupervisorHealthText(`Бот «${targetId}»: ${detail}`);
			showToast("Проверка состояния бота выполнена", "success");
		} catch (err: unknown) {
			clientLogger.warn("[TelegramSupervisorAndBillingCard] Bot health check failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить состояние указанного бота.";
			setSupervisorError(msg);
			showToast(msg, "error");
		} finally {
			setSupervisorLoading(false);
		}
	};

	const handleReloadBot = async () => {
		const targetId = supervisorBotId.trim();
		if (!targetId) {
			showToast("Укажите идентификатор бота для перезапуска", "warning");
			return;
		}
		setSupervisorLoading(true);
		setSupervisorError(null);
		try {
			const bot = await reloadTelegramSupervisorBotApi(targetId);
			const nextStatus = typeof bot.status === "string" ? bot.status : "запущен";
			setSupervisorHealthText(`Бот «${targetId}» перезапущен · статус: ${nextStatus}`);
			showToast("Бот перезапущен", "success");
		} catch (err: unknown) {
			clientLogger.warn("[TelegramSupervisorAndBillingCard] Bot reload failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось перезапустить бота. Проверьте идентификатор и повторите.";
			setSupervisorError(msg);
			showToast(msg, "error");
		} finally {
			setSupervisorLoading(false);
		}
	};

	const handleChangePlan = async () => {
		const targetPlan = selectedPlanId.trim();
		if (!targetPlan) {
			showToast("Выберите тарифный план", "warning");
			return;
		}
		setChangingPlan(true);
		setBillingError(null);
		try {
			const res = await changeTelegramBillingPlanApi({ planId: targetPlan });
			showToast(res.message || "Тариф Telegram-бота обновлён", "success");
			await loadSupervisorAndBilling();
		} catch (err: unknown) {
			clientLogger.warn("[TelegramSupervisorAndBillingCard] Change billing plan failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сменить тариф Telegram-бота. Повторите попытку.";
			setBillingError(msg);
			showToast(msg, "error");
		} finally {
			setChangingPlan(false);
		}
	};

	const handleEvaluateSurvey = async () => {
		setSurveyLoading(true);
		try {
			const res = await evaluateTelegramPostOpSurveyApi({
				day: surveyDay,
				painScore,
				hasFever,
				hasHeavyBleeding,
				hasSevereSwelling,
			});
			const evalObj = res.evaluation;
			const severity =
				typeof evalObj.severity === "string"
					? evalObj.severity
					: evalObj.requiresUrgentCallback === true
						? "срочно"
						: "норма";
			const recommendation =
				typeof evalObj.recommendationRu === "string"
					? evalObj.recommendationRu
					: typeof evalObj.messageRu === "string"
						? evalObj.messageRu
						: typeof evalObj.summary === "string"
							? evalObj.summary
							: "Оценка анкеты выполнена.";
			setSurveyResultText(`Уровень реакции: ${severity}. ${recommendation}`);
		} catch (err: unknown) {
			clientLogger.warn("[TelegramSupervisorAndBillingCard] Post-op survey eval failed", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось проверить правила анкеты самочувствия.",
				"error",
			);
		} finally {
			setSurveyLoading(false);
		}
	};

	const effectivePlanOptions =
		planOptions.length > 0
			? planOptions
			: [
					{ id: "free", label: "Базовый" },
					{ id: "pro", label: "Профессиональный" },
					{ id: "enterprise", label: "Сетевой" },
				];

	return (
		<DenteCard padding="md">
			<details
				open={isOpen}
				onToggle={(e) => setIsOpen(e.currentTarget.open)}
				data-testid="telegram-supervisor-billing-section"
			>
				<summary className="cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
					<span className="inline-flex items-center gap-2">
						<Activity className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>Служба ботов, квота сообщений и контроль после операции</span>
					</span>
					<DenteBadge tone="neutral">Дополнительно</DenteBadge>
				</summary>

				<div className="mt-3 space-y-4">
					{/* 1. Supervisor monitoring & reload */}
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">
								Состояние службы Telegram-ботов
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={supervisorLoading}
								onClick={() => void loadSupervisorAndBilling()}
								data-testid="telegram-supervisor-refresh-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Обновить сводку</span>
							</DenteButton>
						</div>

						{supervisorSummary ? (
							<p className="text-xs text-[var(--ink-muted)] m-0">{supervisorSummary}</p>
						) : null}

						{supervisorError ? (
							<DenteStatusBanner
								tone="warning"
								message={supervisorError}
								actionLabel="Повторить"
								onAction={() => void loadSupervisorAndBilling()}
							/>
						) : null}

						<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
							<div className="flex-1 min-w-0">
								<DenteInput
									label="Идентификатор бота"
									placeholder="default"
									value={supervisorBotId}
									onChange={(e) => setSupervisorBotId(e.target.value)}
									data-testid="telegram-supervisor-bot-id-input"
									className="max-sm:min-h-[44px]"
								/>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={supervisorLoading}
								onClick={() => void handleCheckBotHealth()}
								data-testid="telegram-supervisor-health-btn"
								className="max-sm:min-h-[44px]"
							>
								<span>Проверить бота</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={supervisorLoading}
								onClick={() => void handleReloadBot()}
								data-testid="telegram-supervisor-reload-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<RotateCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Перезапустить бота</span>
							</DenteButton>
						</div>

						{supervisorHealthText ? (
							<p className="text-xs font-medium text-[var(--ink)] m-0" data-testid="telegram-supervisor-health-output">
								{supervisorHealthText}
							</p>
						) : null}
					</div>

					{/* 2. Billing plans & usage */}
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5">
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
							<CreditCard className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<span>Тариф и квота сообщений Telegram</span>
						</div>

						{usageSummary ? (
							<p className="text-xs text-[var(--ink-muted)] m-0" data-testid="telegram-billing-usage-summary">
								{usageSummary}
							</p>
						) : null}

						{billingError ? (
							<DenteStatusBanner
								tone="warning"
								message={billingError}
								actionLabel="Повторить"
								onAction={() => void loadSupervisorAndBilling()}
							/>
						) : null}

						<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
							<div className="flex-1 min-w-0">
								<DenteSelect
									label="Тарифный план"
									ariaLabel="Выберите тарифный план Telegram"
									value={selectedPlanId}
									onChange={setSelectedPlanId}
									options={effectivePlanOptions.map((o) => ({
										value: o.id,
										label: o.label,
									}))}
								/>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={changingPlan || billingLoading}
								onClick={() => void handleChangePlan()}
								data-testid="telegram-billing-change-plan-btn"
								className="max-sm:min-h-[44px]"
							>
								<span>Применить тариф</span>
							</DenteButton>
						</div>
					</div>

					{/* 3. Post-op survey rules check */}
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5">
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
							<HeartPulse className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<span>Проверка правил анкеты самочувствия после операции</span>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Проверьте, при каких ответах пациента на 1-й или 3-й день бот отправит врачу срочный сигнал.
						</p>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<DenteSelect
								label="День после операции"
								ariaLabel="День после операции"
								value={String(surveyDay)}
								onChange={(v) => setSurveyDay(v === "3" ? 3 : 1)}
								options={[
									{ value: "1", label: "1-й день после операции" },
									{ value: "3", label: "3-й день после операции" },
								]}
							/>
							<DenteSelect
								label="Уровень боли (от 1 до 5)"
								ariaLabel="Уровень боли пациента"
								value={String(painScore)}
								onChange={(v) => {
									const parsed = Number.parseInt(v, 10);
									if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5) {
										setPainScore(parsed);
									}
								}}
								options={[
									{ value: "1", label: "1 — боли нет" },
									{ value: "2", label: "2 — слабая боль" },
									{ value: "3", label: "3 — умеренная боль" },
									{ value: "4", label: "4 — сильная боль" },
									{ value: "5", label: "5 — острая боль" },
								]}
							/>
						</div>
						<div className="flex flex-wrap gap-2">
							{[
								{ key: "fever", label: "Температура выше 38 °C", active: hasFever, toggle: () => setHasFever((v) => !v) },
								{ key: "bleeding", label: "Сильное кровотечение", active: hasHeavyBleeding, toggle: () => setHasHeavyBleeding((v) => !v) },
								{ key: "swelling", label: "Выраженный отёк", active: hasSevereSwelling, toggle: () => setHasSevereSwelling((v) => !v) },
							].map((flag) => (
								<DenteButton
									key={flag.key}
									type="button"
									variant="secondary"
									size="sm"
									onClick={flag.toggle}
									className={
										flag.active
											? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper))]"
											: ""
									}
								>
									<span>{flag.label}</span>
								</DenteButton>
							))}
						</div>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={surveyLoading}
								onClick={() => void handleEvaluateSurvey()}
								data-testid="telegram-eval-postop-survey-btn"
								className="max-sm:min-h-[44px]"
							>
								<span>Проверить реакцию бота</span>
							</DenteButton>
							{surveyResultText ? (
								<span className="text-xs font-medium text-[var(--ink)]" data-testid="telegram-postop-survey-result">
									{surveyResultText}
								</span>
							) : null}
						</div>
					</div>
				</div>
			</details>
		</DenteCard>
	);
};
