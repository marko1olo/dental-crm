import { Check, Lock, ShieldCheck, Sparkles } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";
import { CANONICAL_ROLE_PROFILES, ROLE_DISPLAY_NAMES } from "./roleMatrixConstants";
import type { MatrixRoleId } from "./roleMatrixTypes";

interface RoleSummaryHeroCardProps {
	readonly role: MatrixRoleId;
	readonly onApplyDoctorPreset?: () => void;
	readonly onResetToStandard?: () => void;
}

const ROLE_BARRIERS: Record<
	string,
	{
		readonly testId: string;
		readonly title: string;
		readonly items: ReadonlyArray<readonly [string, string]>;
	}
> = {
	doctor: {
		testId: "doctor-security-barriers",
		title: "Принципы автономии и безопасности для роли «Врач-стоматолог»:",
		items: [
			["Защита базы:", "Врач видит карты своих пациентов, контакты при необходимости маскируются."],
			["Финансовая изоляция:", "Личный заработок открыт; прибыль клиники и зарплаты коллег скрыты."],
			["Автономия врача:", "Свобода дневников приёма, назначения услуг и скидки до 100%."],
			["Прейскурант услуг:", "Просмотр цен открыт, изменение базового прайса доступно владельцу."],
		],
	},
	owner: {
		testId: "owner-security-barriers",
		title: "Полный суверенитет и финансовый контроль клиники:",
		items: [
			["Прибыль и маржинальность:", "Выручка по креслам, чистая прибыль и отчёты клиники."],
			["Управление ставками:", "Настройка правил оплаты труда врачей, ассистентов и техников."],
			["Безопасность базы:", "Управление резервными копиями и параметрами доступа персонала."],
		],
	},
	registrar: {
		testId: "registrar-security-barriers",
		title: "Ограничения регистратуры и администратора:",
		items: [
			["Касса и чеки:", "Приём оплат, оформление чеков, ведение расписания."],
			["Изоляция зарплат и прибыли:", "Финансовые ведомости врачей и отчёты о прибыли скрыты."],
			["Клиническая карта:", "Регистратор не меняет диагнозы и лечебные протоколы врача."],
		],
	},
	assistant: {
		testId: "assistant-security-barriers",
		title: "Зона ответственности ассистента и сестринской службы:",
		items: [
			["Стерилизация и склад:", "Журналы автоклавирования и списание расходников по приёму."],
			["Финансы и подпись:", "Подписание медкарты и просмотр финансовой аналитики закрыты."],
		],
	},
};

export const RoleSummaryHeroCard: React.FC<RoleSummaryHeroCardProps> = ({
	role,
	onApplyDoctorPreset,
}) => {
	const canonical = CANONICAL_ROLE_PROFILES.find((c) => c.id === role);
	const roleTitle = ROLE_DISPLAY_NAMES[role] || role;
	const barrierKey =
		role === "head_doctor"
			? "owner"
			: role === "senior_nurse"
				? "assistant"
				: role === "senior_admin"
					? "registrar"
					: role;
	const barriers = ROLE_BARRIERS[barrierKey];

	return (
		<div className="flex flex-col gap-2.5 min-w-0" data-testid="role-summary-hero-card">
			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<ShieldCheck size={18} />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-2 flex-wrap">
							<span className="font-semibold text-xs sm:text-sm text-[var(--ink)]">
								{roleTitle}
							</span>
							{canonical && (
								<span className="text-xs px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold">
									{canonical.badge}
								</span>
							)}
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0 leading-normal whitespace-normal">
							{canonical?.summary ??
								"Гибкая настройка разрешений по клиническим и административным модулям."}
						</p>
					</div>
				</div>

				{role === "doctor" && onApplyDoctorPreset && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onApplyDoctorPreset}
						data-testid="apply-doctor-autonomy-preset-btn"
						leftIcon={<Sparkles size={14} />}
					>
						<span>Автономия врача</span>
					</DenteButton>
				)}
			</div>

			{barriers && (
				<div
					className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2"
					data-testid={barriers.testId}
				>
					<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
						<Lock className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
						<span>{barriers.title}</span>
					</div>
					<div className="grid grid-cols-1 md:grid-cols-2 gap-2">
						{barriers.items.map(([head, body]) => (
							<div
								key={head}
								className="flex items-start gap-1.5 text-xs text-[var(--ink-muted)] leading-snug"
							>
								<Check className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0 mt-0.5" />
								<span>
									<strong className="text-[var(--ink)] font-medium">{head}</strong>{" "}
									{body}
								</span>
							</div>
						))}
					</div>
				</div>
			)}
		</div>
	);
};
