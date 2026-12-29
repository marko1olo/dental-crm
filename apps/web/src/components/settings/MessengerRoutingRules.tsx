import React from "react";
import { Plus, Trash2 } from "lucide-react";
import { DenteButton, DenteSelect } from "../ui";

interface RoutingRule {
	intent: string;
	assignToUserId: string | null;
}

interface StaffRouting {
	defaultUserId: string | null;
	rules: RoutingRule[];
}

interface StaffOption {
	id: string;
	fullName: string;
	role?: string | undefined;
}

function formatStaffLabel(s: StaffOption): string {
	if (!s.role) return s.fullName;
	const roleLabel =
		s.role === "doctor"
			? "Врач"
			: s.role === "admin"
				? "Администратор"
				: s.role === "nurse"
					? "Ассистент"
					: s.role === "director"
						? "Руководитель"
						: s.role;
	return `${s.fullName} (${roleLabel})`;
}

interface Props {
	routing: StaffRouting;
	onChange: (routing: StaffRouting) => void;
	staffOptions: StaffOption[];
}

const INTENT_LABELS: Record<string, string> = {
	appointment_booking: "Запись на приём",
	appointment_status: "Статус записи",
	document_request: "Запрос документов",
	payment_question: "Вопрос об оплате",
	recall_request: "Заявка на консультацию",
	general_question: "Общий вопрос",
};

const INTENTS = Object.keys(INTENT_LABELS);

/**
 * Роутинг изменён по сравнению с тем, что сохранено в клинике.
 *
 * ЧТО БЫЛО СЛОМАНО. Панель настроек MAX считала признак изменений только по
 * своим полям ввода — Bot ID, токен, «Активен» — и не смотрела на роутинг. Владелец указывал, кому
 * направлять входящие сообщения пациентов, а кнопка «Сохранить» оставалась
 * выключенной: заполнил, а сохранить нечем. Правило уходило вместе с закрытой
 * вкладкой, и входящие продолжали идти в никуда.
 *
 * Сравнение живёт здесь, рядом с формой роутинга: это она знает свою форму
 * данных, а не панели. Сравниваем по полям, а не через JSON.stringify: порядок
 * ключей в правиле зависит от того, кто его собрал (нормализатор ответа сервера
 * или spread при правке), и на разном порядке одинаковый роутинг считался бы
 * изменённым — кнопка «Сохранить» горела бы всегда.
 */
export function messengerRoutingChanged(
	draft: StaffRouting,
	saved: StaffRouting | null | undefined,
): boolean {
	const savedRouting: StaffRouting = saved ?? {
		defaultUserId: null,
		rules: [],
	};
	if ((draft.defaultUserId ?? null) !== (savedRouting.defaultUserId ?? null))
		return true;
	if (draft.rules.length !== savedRouting.rules.length) return true;
	return draft.rules.some((rule, index) => {
		const savedRule = savedRouting.rules[index];
		return (
			!savedRule ||
			rule.intent !== savedRule.intent ||
			(rule.assignToUserId ?? null) !== (savedRule.assignToUserId ?? null)
		);
	});
}

export function MessengerRoutingRules({
	routing,
	onChange,
	staffOptions,
}: Props) {
	const setDefaultUser = (userId: string | null) => {
		onChange({ ...routing, defaultUserId: userId || null });
	};

	const addRule = () => {
		const usedIntents = routing.rules.map((r) => r.intent);
		const nextIntent = INTENTS.find((i) => !usedIntents.includes(i));
		if (!nextIntent) return;
		onChange({
			...routing,
			rules: [...routing.rules, { intent: nextIntent, assignToUserId: null }],
		});
	};

	const updateRule = (index: number, patch: Partial<RoutingRule>) => {
		const rules = routing.rules.map((r, i) =>
			i === index ? { ...r, ...patch } : r,
		);
		onChange({ ...routing, rules });
	};

	const removeRule = (index: number) => {
		onChange({
			...routing,
			rules: routing.rules.filter((_, i) => i !== index),
		});
	};

	return (
		<div className="messenger-routing-rules flex flex-col gap-2.5 min-w-0">
			<div className="routing-default-row flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 min-w-0">
				<label
					htmlFor="routing-default-user"
					className="text-xs font-medium text-[var(--ink-muted)] sm:w-32 shrink-0"
				>
					По умолчанию
				</label>
				<div className="flex-1 min-w-0 w-full">
					<DenteSelect
						id="routing-default-user"
						value={routing.defaultUserId ?? ""}
						onChange={(val) => setDefaultUser(val || null)}
						ariaLabel="Сотрудник по умолчанию"
						options={[
							{ value: "", label: "Сотрудник не выбран" },
							...staffOptions.map((s) => ({
								value: s.id,
								label: formatStaffLabel(s),
							})),
						]}
					/>
				</div>
			</div>

			{routing.rules
				.map((rule, i) => ({
					rule,
					i,
					ruleId: `rule-${rule.intent}-${rule.assignToUserId ?? "none"}-${i}`,
				}))
				.map(({ rule, i, ruleId }) => (
					<div
						key={ruleId}
						className="routing-rule-row flex flex-col sm:flex-row sm:items-center gap-2 min-w-0 max-sm:pb-2.5 max-sm:border-b max-sm:border-[var(--line)]"
					>
						<div className="flex-1 min-w-0 w-full">
							<DenteSelect
								value={rule.intent}
								onChange={(val) => updateRule(i, { intent: val })}
								ariaLabel={`Тип запроса ${i + 1}`}
								options={INTENTS.map((intent) => ({
									value: intent,
									label: INTENT_LABELS[intent] ?? intent,
								}))}
							/>
						</div>
						<span className="routing-arrow hidden sm:inline text-xs text-[var(--ink-muted)] shrink-0" aria-hidden="true">
							→
						</span>
						<div className="flex items-center gap-2 flex-1 min-w-0 w-full">
							<div className="flex-1 min-w-0">
								<DenteSelect
									value={rule.assignToUserId ?? ""}
									onChange={(val) => updateRule(i, { assignToUserId: val || null })}
									ariaLabel={`Назначить сотруднику ${i + 1}`}
									options={[
										{ value: "", label: "Сотрудник не выбран" },
										...staffOptions.map((s) => ({
											value: s.id,
											label: formatStaffLabel(s),
										})),
									]}
								/>
							</div>
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								onClick={() => removeRule(i)}
								className="routing-rule-remove max-sm:min-h-[44px] max-sm:min-w-[44px] shrink-0"
								aria-label="Удалить правило"
								leftIcon={<Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
							/>
						</div>
					</div>
				))}

			{INTENTS.length > routing.rules.length && (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={addRule}
					className="routing-add-rule self-start max-sm:w-full max-sm:min-h-[44px]"
					leftIcon={<Plus className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					Добавить правило
				</DenteButton>
			)}
		</div>
	);
}
