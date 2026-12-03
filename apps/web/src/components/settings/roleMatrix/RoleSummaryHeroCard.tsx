/**
 * apps/web/src/components/settings/roleMatrix/RoleSummaryHeroCard.tsx
 *
 * Profile card & security barriers (Mandates 8b, 8e, 8n, 8x).
 * Strictly <= 120 lines ceiling.
 */

import type { GranularStaffRole } from "@dental/shared";
import { Check, Lock, Shield, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";
import { CANONICAL_ROLE_PROFILES, ROLE_DISPLAY_NAMES } from "./roleMatrixConstants";

interface RoleSummaryHeroCardProps {
	readonly role: GranularStaffRole;
	readonly onApplyDoctorPreset?: () => void;
	readonly onResetToStandard?: () => void;
}

const ROLE_BARRIERS: Record<string, { testId: string; title: string; color: string; items: [string, string][] }> = {
	doctor: {
		testId: "doctor-security-barriers", title: "Принципы автономии и безопасности для роли «Врач-стоматолог»:", color: "text-[var(--teal)]",
		items: [
			["Защита базы:", "Врач видит карты своих пациентов, телефоны маскируются."],
			["Финансовая изоляция:", "Личная сделка открыта; P&L и чужие зарплаты закрыты."],
			["Автономия врача:", "Свобода дневников ЭМК, назначения услуг и скидки до 100%."],
			["Прайс-лист услуг:", "Базовые расценки открыты, смена цен — за владельцем."],
		],
	},
	owner: {
		testId: "owner-security-barriers", title: "Полномочия роли «Главврач / Владелец»:", color: "text-[var(--primary)]",
		items: [
			["P&L и прибыль:", "Выручка по креслам, чистая прибыль и маржинальность."],
			["Управление ФОТ:", "Процентные ставки врачей, оклады и удержания за ЗТЛ."],
			["Безопасность базы:", "Аудит обращений к ПДн и экспорт клиентской базы."],
			["Клинический аудит:", "Утверждение стандартов лечения без блокировки врача."],
		],
	},
	assistant: {
		testId: "assistant-security-barriers", title: "Барьеры безопасности для роли «Ассистент врача»:", color: "text-[var(--primary)]",
		items: [
			["Маскирование телефонов:", "Номера телефонов пациентов скрыты в реестрах от утечек."],
			["Запрет подписи ЭМК:", "Подписание клинических протоколов за врача заблокировано."],
			["Расходники и автоклавы:", "Списание материалов на приёме и журналы стерилизации."],
		],
	},
	registrar: {
		testId: "admin-security-barriers", title: "Барьеры безопасности для роли «Администратор»:", color: "text-[var(--primary)]",
		items: [
			["Касса и чеки:", "Приём оплат, пробитие чеков, оформление расписания."],
			["Изоляция зарплат и P&L:", "Финансовые ведомости врачей и прибыль скрыты."],
			["Запрет правки ЭМК:", "Регистратор не имеет доступа к клиническим диагнозам."],
		],
	},
};

export const RoleSummaryHeroCard: React.FC<RoleSummaryHeroCardProps> = ({ role, onApplyDoctorPreset }) => {
	const canonical = CANONICAL_ROLE_PROFILES.find((c) => c.id === role);
	const roleTitle = ROLE_DISPLAY_NAMES[role] || role;
	const barrierKey = role === "head_doctor" ? "owner" : role === "senior_nurse" ? "assistant" : role === "senior_admin" ? "registrar" : role;
	const barriers = ROLE_BARRIERS[barrierKey];

	return (
		<div className="flex flex-col gap-2.5 min-w-0" data-testid="role-summary-hero-card">
			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-8 h-8 rounded-lg bg-[var(--teal-soft)] text-[var(--teal-dark)] flex items-center justify-center shrink-0">
						<ShieldCheck size={18} />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-2 flex-wrap">
							<span className="font-bold text-xs sm:text-sm text-[var(--ink)]">{roleTitle}</span>
							{canonical && (
								<span className="text-xs px-2 py-0.5 rounded-full bg-[var(--teal-soft)] text-[var(--teal-dark)] font-semibold">
									{canonical.badge}
								</span>
							)}
						</div>
						<p className="text-xs text-[var(--muted)] m-0 leading-normal whitespace-normal">{canonical?.summary}</p>
					</div>
				</div>

				{role === "doctor" && onApplyDoctorPreset && (
					<DenteButton
						type="button" variant="secondary" onClick={onApplyDoctorPreset}
						className="min-h-[44px] h-11 sm:min-h-[36px] sm:h-9 rounded-xl sm:rounded-lg text-xs touch-manipulation shrink-0 whitespace-nowrap [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1.5"
						title="Применить клинический пресет: скидки до 100%, ЭМК без блокировок"
						leftIcon={<Sparkles className="w-4 h-4 shrink-0 text-[var(--primary)]" />}
					>
						<span>Автономия врача (100% скидки)</span>
					</DenteButton>
				)}
			</div>

			{barriers && (
				<div className="hidden sm:flex p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs flex-col gap-2" data-testid={barriers.testId}>
					<div className="font-bold text-xs text-[var(--ink)] flex items-center gap-1.5">
						<ShieldCheck size={15} className={barriers.color} />
						<span>{barriers.title}</span>
					</div>
					<div className={`grid grid-cols-1 sm:grid-cols-2 ${barriers.items.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"} gap-2 text-xs`}>
						{barriers.items.map(([hdr, desc]) => (
							<div key={hdr} className="p-2 rounded-lg bg-[var(--paper)]">
								<strong className="block text-[var(--ink)]">{hdr}</strong>
								<span className="text-[var(--muted)]">{desc}</span>
							</div>
						))}
					</div>
				</div>
			)}
		</div>
	);
};
