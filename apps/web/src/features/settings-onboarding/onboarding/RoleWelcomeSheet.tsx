import React from "react";
import { CheckCircle2, Play, Sparkles } from "lucide-react";
import { staffRoleLabels } from "../../../workspaceUiLabels";
import { startDoctorTour } from "../../../components/workspace/DoctorClinicalTrainingTour";
import { resolveQuestTrackForRole } from "../../../components/workspace/trainingTourModules/questCatalogTracks";
import type { QuestTrackId } from "../../../components/workspace/trainingTourModules/trainingTourTypes";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../../components/GlobalToast";
import { DenteBadge, DenteButton, DenteCard, ResponsiveModalSurface } from "../../../components/ui";
import {
	usePatchOnboardingProgressMutation,
	useTrainingSandboxMutations,
} from "./useOnboardingV2Queries";

export interface RoleWelcomeProfile {
	readonly roleId: string;
	readonly title: string;
	readonly homeLabel: string;
	readonly actions: readonly string[];
	readonly supportsSandbox: boolean;
	readonly trackId: QuestTrackId;
}

const ROLE_WELCOME_PROFILES: Readonly<Record<string, RoleWelcomeProfile>> = {
	owner: {
		roleId: "owner",
		title: staffRoleLabels.owner,
		homeLabel: "Сводка клиники и расписание",
		actions: [
			"Проверить профиль клиники, филиалы и прайс-лист",
			"Настроить приём оплат, кассу и процентные ставки",
			"Включить автоматическое резервное копирование",
		],
		supportsSandbox: true,
		trackId: "owner",
	},
	head_doctor: {
		roleId: "head_doctor",
		title: staffRoleLabels.head_doctor,
		homeLabel: "Расписание и клинический контроль",
		actions: [
			"Проверить зубную формулу и шаблоны дневника приёма",
			"Открыть контроль планов лечения и качества медкарт",
			"Настроить клинические комплексы и прайс для врачей",
		],
		supportsSandbox: true,
		trackId: "head_doctor",
	},
	chief_doctor: {
		roleId: "chief_doctor",
		title: staffRoleLabels.head_doctor,
		homeLabel: "Расписание и клинический контроль",
		actions: [
			"Проверить зубную формулу и шаблоны дневника приёма",
			"Открыть контроль планов лечения и качества медкарт",
			"Настроить клинические комплексы и прайс для врачей",
		],
		supportsSandbox: true,
		trackId: "head_doctor",
	},
	senior_admin: {
		roleId: "senior_admin",
		title: staffRoleLabels.senior_admin,
		homeLabel: "Расписание и стойка администратора",
		actions: [
			"Записать пациента через быстрый поиск за 5 секунд",
			"Принять оплату (нал, карта, СБП или депозит) и закрыть смену",
			"Управлять листом ожидания и графиком кабинетов",
		],
		supportsSandbox: true,
		trackId: "senior_admin",
	},
	admin: {
		roleId: "admin",
		title: staffRoleLabels.admin,
		homeLabel: "Расписание и стойка администратора",
		actions: [
			"Записать пациента через быстрый поиск за 5 секунд",
			"Принять оплату и распечатать договор или справку",
			"Управлять листом ожидания и подтверждениями визитов",
		],
		supportsSandbox: true,
		trackId: "senior_admin",
	},
	manager: {
		roleId: "manager",
		title: staffRoleLabels.manager,
		homeLabel: "Операционная сводка и расписание",
		actions: [
			"Контролировать загрузку кресел и расписание смен",
			"Сверять кассу, оплаты и начисления врачей",
			"Проверять исполнение планов лечения и остатки склада",
		],
		supportsSandbox: true,
		trackId: "senior_admin",
	},
	administrator: {
		roleId: "administrator",
		title: staffRoleLabels.administrator,
		homeLabel: "Расписание стойки",
		actions: [
			"Найти пациента по ФИО или телефону через Ctrl+K",
			"Забронировать визит и распечатать договор",
			"Провести оплату в кассе и отметить статус приёма",
		],
		supportsSandbox: true,
		trackId: "reception_admin",
	},
	registrar: {
		roleId: "registrar",
		title: staffRoleLabels.registrar,
		homeLabel: "Расписание стойки",
		actions: [
			"Найти пациента по ФИО или телефону за секунду",
			"Забронировать слот и оформить первичный договор",
			"Принять базовую оплату и подтвердить визит",
		],
		supportsSandbox: true,
		trackId: "reception_admin",
	},
	doctor: {
		roleId: "doctor",
		title: staffRoleLabels.doctor,
		homeLabel: "Мои приёмы сегодня",
		actions: [
			"Выбирать зубы в дуге FDI и фиксировать норму одним действием",
			"Заполнять дневник голосом или готовыми протоколами",
			"Сформировать смету, план лечения и отправить в кассу",
		],
		supportsSandbox: true,
		trackId: "doctor",
	},
	assistant: {
		roleId: "assistant",
		title: staffRoleLabels.assistant,
		homeLabel: "Расписание моего кабинета",
		actions: [
			"Видеть поток пациентов своего кабинета",
			"Быстро прикреплять снимки и фото к визиту",
			"Закрывать журналы стерилизации пакетом в конце смены",
		],
		supportsSandbox: true,
		trackId: "assistant",
	},
	senior_nurse: {
		roleId: "senior_nurse",
		title: staffRoleLabels.senior_nurse,
		homeLabel: "Склад и журналы стерилизации",
		actions: [
			"Принимать накладные и следить за остатками материалов",
			"Вести журнал автоклавирования пакетно без лишней рутины",
			"Контролировать заказы и готовность работ в лаборатории",
		],
		supportsSandbox: false,
		trackId: "senior_nurse",
	},
	accountant: {
		roleId: "accountant",
		title: staffRoleLabels.accountant,
		homeLabel: "Финансы и кассовые смены",
		actions: [
			"Проверять кассовые смены, терминалы и возвраты",
			"Рассчитывать начисления врачей с учётом лаборатории и авансов",
			"Выгружать реестры в 1С, ДМС и справки НДФЛ",
		],
		supportsSandbox: false,
		trackId: "accountant",
	},
	curator: {
		roleId: "curator",
		title: staffRoleLabels.curator,
		homeLabel: "Воронка планов лечения",
		actions: [
			"Презентовать пациенту 3 варианта плана (Эконом, Оптимум, Премиум)",
			"Согласовывать этапы и рассрочку платежей",
			"Вести задачи сопровождения и повторных касаний",
		],
		supportsSandbox: true,
		trackId: "curator",
	},
	marketer: {
		roleId: "marketer",
		title: "Маркетолог",
		homeLabel: "Лиды и маркетинг",
		actions: [
			"Анализировать источники обращений и запись по каналам",
			"Настраивать рассылки, возвратные визиты и сбор отзывов",
			"Следить за конверсией рекламы без доступа к врачебной тайне",
		],
		supportsSandbox: false,
		trackId: "marketer",
	},
	lab_technician: {
		roleId: "lab_technician",
		title: "Зубной техник",
		homeLabel: "Наряды зуботехнической лаборатории",
		actions: [
			"Принимать входящие наряды-заказы с расцветкой и примерочными фото",
			"Отмечать этапы изготовления и прикреплять файлы",
			"Передавать готовые работы в клинику",
		],
		supportsSandbox: false,
		trackId: "lab_technician",
	},
	dental_technician: {
		roleId: "dental_technician",
		title: "Зубной техник",
		homeLabel: "Наряды зуботехнической лаборатории",
		actions: [
			"Принимать входящие наряды-заказы с расцветкой и примерочными фото",
			"Отмечать этапы изготовления и прикреплять файлы",
			"Передавать готовые работы в клинику",
		],
		supportsSandbox: false,
		trackId: "lab_technician",
	},
	call_center_operator: {
		roleId: "call_center_operator",
		title: "Оператор колл-центра",
		homeLabel: "Обращения и запись на приём",
		actions: [
			"Принимать входящие обращения и записывать пациентов в расписание",
			"Подтверждать предстоящие визиты и вести переписку",
			"Передавать сложные клинические вопросы куратору без доступа к медкартам",
		],
		supportsSandbox: false,
		trackId: "reception_admin",
	},
	system_admin: {
		roleId: "system_admin",
		title: "Системный администратор",
		homeLabel: "Оборудование, рабочие места и бэкапы",
		actions: [
			"Управлять паспортами ПК, ККТ, принтерами и визиографами",
			"Хранить ключи интеграций в шифрованном сейфе и тестировать связь",
			"Контролировать резервные копии и здоровье очередей",
		],
		supportsSandbox: false,
		trackId: "system_admin",
	},
};

export function resolveRoleWelcomeProfile(
	role: string | null | undefined,
	clinicMode?: string | null,
): RoleWelcomeProfile {
	const normalized = role?.trim().toLowerCase() || "doctor";
	if (normalized === "doctor" && clinicMode === "solo_doctor") {
		return {
			roleId: "solo_doctor",
			title: "Соло-врач",
			homeLabel: "Мои приёмы и расписание",
			actions: [
				"Быстрая запись и приём без обязательных ассистентов",
				"Зубная формула с нормой по умолчанию и голосовой дневник",
				"Экспресс-касса со смешанной оплатой без лишних полей",
			],
			supportsSandbox: true,
			trackId: "solo_doctor",
		};
	}
	const found = ROLE_WELCOME_PROFILES[normalized];
	if (found) return found;
	return {
		roleId: normalized,
		title: "Сотрудник клиники",
		homeLabel: "Рабочая область DENTE",
		actions: [
			"Изучить основные разделы вашей роли за 60 секунд",
			"Освоить быстрые клавиши и поиск через Ctrl+K",
			"Приступить к работе без лишних переключений",
		],
		supportsSandbox: false,
		trackId: resolveQuestTrackForRole(normalized, clinicMode),
	};
}

export interface RoleWelcomeSheetProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly role: string | null | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly staffName?: string | null | undefined;
	readonly onStartedTour?: ((trackId: QuestTrackId) => void) | undefined;
}

export const RoleWelcomeSheet: React.FC<RoleWelcomeSheetProps> = ({
	open,
	onClose,
	role,
	clinicMode,
	staffName,
	onStartedTour,
}) => {
	const profile = resolveRoleWelcomeProfile(role, clinicMode);
	const patchProgress = usePatchOnboardingProgressMutation();
	const { activateMutation: activateSandbox } = useTrainingSandboxMutations();

	const handleAlreadyFamiliar = async () => {
		try {
			await patchProgress.mutateAsync({
				status: "completed",
			});
		} catch (err: unknown) {
			clientLogger.warn("[RoleWelcomeSheet] Failed to mark welcome dismissed", err);
		}
		onClose();
	};

	const handleStartTourAndSandbox = async () => {
		try {
			if (profile.supportsSandbox) {
				await activateSandbox.mutateAsync();
			}
			await patchProgress.mutateAsync({
				status: "in_progress",
			});
		} catch (err: unknown) {
			clientLogger.warn("[RoleWelcomeSheet] Failed to activate sandbox/progress", err);
			showToast("Запускаем интерактивный тур без учебной карточки", "info");
		}
		startDoctorTour(profile.trackId);
		onStartedTour?.(profile.trackId);
		onClose();
	};

	const footer = (
		<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 w-full">
			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => void handleAlreadyFamiliar()}
				disabled={activateSandbox.isPending}
				className="max-sm:w-full"
				data-testid="role-welcome-familiar-btn"
			>
				Я уже знаком с DENTE
			</DenteButton>
			<DenteButton
				variant="primary"
				size="md"
				loading={activateSandbox.isPending}
				onClick={() => void handleStartTourAndSandbox()}
				leftIcon={<Play className="w-4 h-4 shrink-0" />}
				className="max-sm:w-full"
				data-testid="role-welcome-start-tour-btn"
			>
				{profile.supportsSandbox ? "Пройти на учебной карточке" : "Пройти тур (60 сек)"}
			</DenteButton>
		</div>
	);

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={() => void handleAlreadyFamiliar()}
			title={staffName ? `Добро пожаловать, ${staffName}` : `Добро пожаловать · ${profile.title}`}
			subtitle={`Стартовый экран: ${profile.homeLabel}`}
			size="md"
			testId="role-welcome-sheet"
			headerActions={<DenteBadge tone="accent">{profile.title}</DenteBadge>}
			footer={footer}
		>
			<div className="space-y-3" data-testid="role-welcome-body">
				<DenteCard
					padding="md"
					title="3 главных действия вашей роли"
					subtitle="Короткий интерактивный гид покажет ключевые кнопки прямо в интерфейсе"
				>
					<ul className="m-0 p-0 list-none space-y-2.5">
						{profile.actions.map((action, idx) => (
							<li key={action} className="flex items-start gap-2.5 text-sm text-[var(--ink)]">
								<CheckCircle2 className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" />
								<span>
									<strong className="font-semibold">{idx + 1}.</strong> {action}
								</span>
							</li>
						))}
					</ul>
				</DenteCard>

				{profile.supportsSandbox ? (
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[var(--ink-2)]">
						<Sparkles className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" />
						<span>
							Учебная карточка создаёт пробного пациента отдельно от кассы, зарплаты и отчётов. Её можно удалить в любой момент.
						</span>
					</div>
				) : null}
			</div>
		</ResponsiveModalSurface>
	);
};
