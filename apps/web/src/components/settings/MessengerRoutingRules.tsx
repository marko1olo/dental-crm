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
 * ЧТО БЫЛО СЛОМАНО. Обе панели мессенджеров (MaxSettingsPanel,
 * WhatsappSettingsPanel) считали признак изменений только по своим полям ввода —
 * Bot ID, токен, «Активен» — и не смотрели на роутинг. Владелец указывал, кому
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
		<div className="messenger-routing-rules">
			<div className="routing-default-row">
				<label htmlFor="routing-default-user">По умолчанию</label>
				<DenteSelect
					id="routing-default-user"
					value={routing.defaultUserId ?? ""}
					onChange={(val) => setDefaultUser(val || null)}
					ariaLabel="Сотрудник по умолчанию"
					options={[
						{ value: "", label: "— Не назначен —" },
						...staffOptions.map((s) => ({
							value: s.id,
							label: formatStaffLabel(s),
						})),
					]}
				/>
			</div>

			{routing.rules
				.map((rule, i) => ({
					rule,
					i,
					ruleId: `rule-${rule.intent}-${rule.assignToUserId ?? "none"}-${i}`,
				}))
				.map(({ rule, i, ruleId }) => (
					<div key={ruleId} className="routing-rule-row">
						<DenteSelect
							value={rule.intent}
							onChange={(val) => updateRule(i, { intent: val })}
							ariaLabel={`Тип запроса ${i + 1}`}
							options={INTENTS.map((intent) => ({
								value: intent,
								label: INTENT_LABELS[intent] ?? intent,
							}))}
						/>
						<span className="routing-arrow">→</span>
						<DenteSelect
							value={rule.assignToUserId ?? ""}
							onChange={(val) => updateRule(i, { assignToUserId: val || null })}
							ariaLabel={`Назначить сотруднику ${i + 1}`}
							options={[
								{ value: "", label: "— Не назначен —" },
								...staffOptions.map((s) => ({
									value: s.id,
									label: formatStaffLabel(s),
								})),
							]}
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => removeRule(i)}
							className="routing-rule-remove"
							aria-label="Удалить правило"
						>
							<Trash2 size={14} />
						</DenteButton>
					</div>
				))}

			{INTENTS.length > routing.rules.length && (
				<DenteButton type="button" variant="secondary" size="sm" onClick={addRule} className="routing-add-rule" leftIcon={<Plus size={14} />}>
					Добавить правило
				
				</DenteButton>
			)}
		</div>
	);
}
