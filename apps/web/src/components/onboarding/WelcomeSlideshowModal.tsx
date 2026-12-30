/**
 * apps/web/src/components/onboarding/WelcomeSlideshowModal.tsx
 *
 * Слой 1 Онбординга 2.0 (Wave W81, 08T §2.1): пропускаемое визуальное слайд-шоу первого входа.
 * - 5–6 слайдов по роли на основе РЕАЛЬНЫХ аннотированных WebP-скриншотов (Light/Dark + кликабельные маркеры ① ② ③).
 * - Кнопка «Пропустить — сразу к работе» видна с 1-го слайда (сохраняется в localStorage, НИКОГДА не блокирует вход).
 * - Строго через ResponsiveModalSurface (Modal Depth = 1, 1 Primary CTA, 0 disabled Primary CTA).
 * - Доступно повторно в любой момент через кнопку «Обзор программы» в шапке Базы знаний (? / F1).
 */

import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Check } from "lucide-react";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../lib/safeLocalStorage";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import {
	AnnotatedScreenIllustration,
	type KnowledgeScreenAssetId,
	type KnowledgeScreenCallout,
} from "../help/illustrations/AnnotatedScreenIllustration";
import {
	getKnowledgeArticleById,
	type KnowledgeArticleId,
} from "../help/knowledgeArticlesData";
import { ClinicalHelpHotkeyBadge } from "../help/helpCatalog/ClinicalHelpHotkeyBadge";
import { DenteBadge, DenteButton, ResponsiveModalSurface } from "../ui";
import {
	type CanonicalOnboardingRoleKey,
	resolveOnboardingRoleKey,
} from "./roleOnboardingCatalog";

export const WELCOME_SLIDESHOW_DISMISSED_KEY = "dente_welcome_slideshow_dismissed_v1";

export interface WelcomeSlideshowSlide {
	readonly id: string;
	readonly title: string;
	readonly summary: string;
	readonly screenId: KnowledgeScreenAssetId;
	readonly articleId: KnowledgeArticleId;
	readonly hotkeys: readonly string[];
	readonly callouts: readonly KnowledgeScreenCallout[];
}

function slideFromArticle(
	articleId: KnowledgeArticleId,
	overrides?: {
		readonly id?: string | undefined;
		readonly title?: string | undefined;
		readonly summary?: string | undefined;
		readonly screenId?: KnowledgeScreenAssetId | undefined;
		readonly callouts?: readonly KnowledgeScreenCallout[] | undefined;
	},
): WelcomeSlideshowSlide {
	const article = getKnowledgeArticleById(articleId);
	return {
		id: overrides?.id ?? `slide_${article.id}`,
		title: overrides?.title ?? article.title,
		summary: overrides?.summary ?? article.summary,
		screenId: overrides?.screenId ?? article.illustrationId,
		articleId: article.id,
		hotkeys: article.hotkeys,
		callouts: overrides?.callouts ?? article.callouts,
	};
}

const ROLE_SLIDE_DECKS: Readonly<Record<CanonicalOnboardingRoleKey, readonly WelcomeSlideshowSlide[]>> = {
	solo_doctor: [
		slideFromArticle("quick_start", {
			title: "Рабочая панель частного кабинета",
			summary: "Слева только ваши разделы без чужих вкладок, сверху поиск Ctrl+K и сводка приёмов на день.",
		}),
		slideFromArticle("schedule"),
		slideFromArticle("medical_record"),
		slideFromArticle("odontogram_plans"),
		slideFromArticle("imaging_cbct"),
		slideFromArticle("cashbox", {
			summary: "Принимайте оплату наличными, картой, СБП или депозитом без ИНН физлица и печатайте справку на вычет 13%.",
		}),
	],
	doctor: [
		slideFromArticle("schedule", {
			title: "Ваша смена и очередь пациентов",
			summary: "Отслеживайте прибытие пациентов, начинайте приём клавишей Space и сразу открывайте медкарту.",
		}),
		slideFromArticle("medical_record"),
		slideFromArticle("odontogram_plans"),
		slideFromArticle("imaging_cbct"),
		slideFromArticle("dental_lab"),
	],
	admin: [
		slideFromArticle("quick_start", {
			title: "Стойка администратора и быстрый поиск",
			summary: "Находите карту пациента по фамилии или телефону через Ctrl+K и открывайте нужный раздел за секунду.",
		}),
		slideFromArticle("schedule"),
		slideFromArticle("cashbox"),
		slideFromArticle("dental_lab", {
			title: "Контроль примерок и документов",
			summary: "Отслеживайте готовность работ из лаборатории к дате визита и печатайте договоры с согласиями.",
		}),
		slideFromArticle("ai_copilot"),
	],
	assistant: [
		slideFromArticle("schedule", {
			title: "Расписание кресла на смену",
			summary: "Видите порядок процедур врача заранее, чтобы подготовить инструменты и расходники к каждому визиту.",
		}),
		slideFromArticle("warehouse_sanpin", {
			id: "slide_sanpin_cycle",
			title: "Пакетный журнал автоклавирования",
			summary: "После проверки сухости пакетов и индикатора отмечайте всю партию инструментов одной записью.",
			screenId: "sanpin_cycle",
			callouts: [
				{ number: 1, xPct: 34, yPct: 55, label: "Выбор программы и автоклава", hint: "134°C · Стандартная (2.1 бар, 5 мин) или 121°C · Бережная (1.15 бар, 20 мин)" },
				{ number: 2, xPct: 36, yPct: 20.5, label: "Пакетная запись цикла", hint: "Одна запись на всю партию пакетов без поштучного сканирования" },
				{ number: 3, xPct: 69, yPct: 89.5, label: "Запуск цикла и печать", hint: "Зафиксируйте смену цвета индикатора и распечатайте этикетки пачкой" },
			],
		}),
		slideFromArticle("warehouse_sanpin", {
			id: "slide_warehouse_supply",
			title: "Остатки склада и приход по накладной",
			summary: "Материалы списываются тихо по техкарте. Минусовой остаток не останавливает приём — внесите приход в конце смены.",
		}),
		slideFromArticle("imaging_cbct", {
			title: "Разбор очереди непривязанных снимков",
			summary: "Спорные фамилии попадают в отдельную очередь без дублей карт — сверьте дату рождения и привяжите за секунду.",
		}),
		slideFromArticle("quick_start"),
	],
	accountant: [
		slideFromArticle("cashbox", {
			title: "Кассовые смены и сверка оплат",
			summary: "Проверяйте смены по наличным, карте, СБП и депозиту, а также расхождения на конец дня.",
		}),
		slideFromArticle("cashbox", {
			id: "slide_accountant_refunds",
			title: "Возвраты и налоговый вычет 13%",
			summary: "Возврат на карту не задевает наличные в ящике, а суммы для справки подтягиваются из оплаченных счетов.",
		}),
		slideFromArticle("analytics_payroll", {
			title: "Выручка, возвраты и отчёты за период",
			summary: "Сверяйте показатели клиники и выгружайте таблицы для учёта без ручной перебивки сумм.",
		}),
		slideFromArticle("analytics_payroll", {
			id: "slide_accountant_payroll",
			title: "Зарплатная ведомость врачей",
			summary: "Учитываются ставки, вычеты лаборатории, авансы и перенос остатка по каждому врачу.",
		}),
		slideFromArticle("warehouse_sanpin", {
			title: "Накладные и остатки материалов",
			summary: "Сверяйте приходы, списания по техкартам и акты расхождений перед закрытием месяца.",
		}),
	],
	curator: [
		slideFromArticle("odontogram_plans", {
			id: "slide_curator_pipeline",
			title: "Воронка и согласование планов",
			summary: "Ведите пациентов по этапам от первой консультации до согласованного плана и фиксируйте следующий шаг.",
		}),
		slideFromArticle("odontogram_plans", {
			id: "slide_curator_tiers",
			title: "Сравнение трёх вариантов сметы",
			summary: "Показывайте пациенту Эконом, Оптимум и Премиум со сроками и этапами, чтобы выбор был понятным.",
		}),
		slideFromArticle("schedule", {
			id: "slide_curator_schedule",
			title: "Координация записей и этапов",
			summary: "Подбирайте удобные окна между этапами лечения и отмечайте подтверждение визитов заранее.",
		}),
		slideFromArticle("quick_start", {
			id: "slide_curator_comms",
			title: "Переписка, памятки и обращения",
			summary: "Отправляйте сметы и напоминания, а заявки с сайта и звонков сразу переводите в расписание.",
		}),
		slideFromArticle("ai_copilot", {
			id: "slide_curator_helper",
			title: "Поиск пациентов и помощник",
			summary: "Находите нужную карту через Ctrl+K и собирайте сводки по планам сопровождения с помощником.",
		}),
	],
	call_center_operator: [
		slideFromArticle("quick_start", {
			id: "slide_call_center_shift",
			title: "Экран смены и поиск Ctrl+K",
			summary: "Находите карту пациента по телефону или фамилии за секунду и видите список обращений на сегодня.",
		}),
		slideFromArticle("quick_start", {
			id: "slide_call_center_leads",
			title: "Приём заявок с сайта и звонков",
			summary: "Фиксируйте повод обращения и статус звонка, чтобы переводить каждую заявку в запись без потерь.",
		}),
		slideFromArticle("schedule", {
			id: "slide_call_center_schedule",
			title: "Запись, перенос и подтверждение",
			summary: "Подбирайте свободные окна по расписанию врачей, переносите визиты и отмечайте подтверждение прихода.",
		}),
		slideFromArticle("quick_start", {
			id: "slide_call_center_comms",
			title: "Сообщения и напоминания пациентам",
			summary: "Ведите переписку в одном окне рядом с карточкой пациента и отправляйте напоминания о визите.",
		}),
		slideFromArticle("ai_copilot", {
			id: "slide_call_center_helper",
			title: "Помощник для быстрых сводок",
			summary: "Спрашивайте у помощника свободные окна и краткую историю записей по выбранной карте пациента.",
		}),
	],
	marketer: [
		slideFromArticle("schedule", {
			title: "Входящие обращения и запись",
			summary: "Следите, сколько заявок с сайта, звонков и мессенджеров доходит до реальной записи в расписание.",
		}),
		slideFromArticle("quick_start", {
			title: "Быстрый переход к воронкам и кампаниям",
			summary: "Переключайтесь между обращениями, акциями и перепиской из меню роли или через поиск Ctrl+K.",
		}),
		slideFromArticle("quick_start", {
			id: "slide_marketer_recalls",
			title: "Повторные приглашения и отзывы",
			summary: "Приглашайте пациентов на профилактический осмотр и собирайте отзывы при активном согласии.",
		}),
		slideFromArticle("analytics_payroll", {
			title: "Аналитика каналов привлечения",
			summary: "Сравнивайте доходимость и возвратность пациентов по каждому рекламному источнику.",
		}),
		slideFromArticle("ai_copilot", {
			title: "Помощник для быстрых сводок",
			summary: "Запрашивайте разбор обращений и каналов текстом или голосом прямо из текущего раздела.",
		}),
	],
	dental_technician: [
		slideFromArticle("dental_lab", {
			title: "Входящие наряды от врачей",
			summary: "Смотрите номера зубов, конструкцию, материал, оттенок по шкале VITA и срок примерки в одной карточке.",
		}),
		slideFromArticle("dental_lab", {
			id: "slide_lab_stages",
			title: "Смена этапов изготовления",
			summary: "Переводите заказ по этапам от моделирования до примерки — клиника видит статус сразу.",
		}),
		slideFromArticle("dental_lab", {
			id: "slide_lab_files",
			title: "Фотографии и 3D-сканы к заказу",
			summary: "Прикрепляйте фото готовой работы и файлы сканирования до отправки в клинику.",
		}),
		slideFromArticle("dental_lab", {
			id: "slide_lab_rework",
			title: "Комментарии и коррекции",
			summary: "Вся переписка по оттенку и посадке хранится внутри наряда и не теряется в мессенджерах.",
		}),
		slideFromArticle("quick_start", {
			title: "Сдача работы и быстрый поиск",
			summary: "Отмечайте готовность работы для администратора и находите нужный наряд через Ctrl+K.",
		}),
	],
	owner: [
		slideFromArticle("quick_start"),
		slideFromArticle("analytics_payroll"),
		slideFromArticle("cashbox"),
		slideFromArticle("warehouse_sanpin"),
		slideFromArticle("lan_backup"),
		slideFromArticle("ai_copilot"),
	],
};

export function getWelcomeSlidesForRole(
	role: string | null | undefined,
	clinicMode?: string | null | undefined,
): readonly WelcomeSlideshowSlide[] {
	const key = resolveOnboardingRoleKey(role, clinicMode);
	return ROLE_SLIDE_DECKS[key];
}

export function isWelcomeSlideshowDismissed(): boolean {
	return safeLocalStorageGetItem(WELCOME_SLIDESHOW_DISMISSED_KEY) === "true";
}

export function markWelcomeSlideshowDismissed(): void {
	safeLocalStorageSetItem(WELCOME_SLIDESHOW_DISMISSED_KEY, "true");
}

export function resetWelcomeSlideshowDismissal(): void {
	safeLocalStorageSetItem(WELCOME_SLIDESHOW_DISMISSED_KEY, "false");
}

export interface WelcomeSlideshowModalProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly role: string | null | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly onOpenArticle?: ((articleId: KnowledgeArticleId) => void) | undefined;
}

export const WelcomeSlideshowModal: React.FC<WelcomeSlideshowModalProps> = React.memo(({
	open,
	onClose,
	role,
	clinicMode,
	onOpenArticle,
}) => {
	const roleKey = resolveOnboardingRoleKey(role, clinicMode);
	const slides = useMemo(() => getWelcomeSlidesForRole(role, clinicMode), [role, clinicMode]);
	const [currentIndex, setCurrentIndex] = useState(0);
	const [activePin, setActivePin] = useState<number | null>(1);

	useEffect(() => {
		if (!open) return;
		setCurrentIndex(0);
		setActivePin(1);
	}, [open, roleKey]);

	useEffect(() => {
		setActivePin(1);
	}, [currentIndex]);

	useEffect(() => {
		if (!open) return;
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "ArrowRight") {
				setCurrentIndex((prev) => Math.min(slides.length - 1, prev + 1));
			} else if (event.key === "ArrowLeft") {
				setCurrentIndex((prev) => Math.max(0, prev - 1));
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => {
			window.removeEventListener("keydown", handleKeyDown);
		};
	}, [open, slides.length]);

	const activeSlide = slides[currentIndex] ?? slides[0];
	if (!activeSlide) {
		return null;
	}

	const isFirst = currentIndex === 0;
	const isLast = currentIndex === slides.length - 1;

	const handleSkipOrFinish = () => {
		markWelcomeSlideshowDismissed();
		onClose();
	};

	const handleOpenFullArticle = () => {
		markWelcomeSlideshowDismissed();
		onClose();
		if (onOpenArticle) {
			onOpenArticle(activeSlide.articleId);
			return;
		}
		useModalOrchestratorStore.getState().openStudio({
			kind: "knowledge_base",
			initialTab: activeSlide.articleId,
		});
	};

	const footer = (
		<div className="flex w-full flex-wrap items-center justify-between gap-2">
			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					onClick={handleSkipOrFinish}
					data-testid="welcome-slideshow-skip-btn"
				>
					Пропустить — сразу к работе
				</DenteButton>
			</div>

			<div className="flex items-center gap-2 max-sm:w-full max-sm:justify-end">
				{!isFirst ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
						onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
						data-testid="welcome-slideshow-prev-btn"
					>
						Назад
					</DenteButton>
				) : null}

				{isLast ? (
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						leftIcon={<Check className="w-4 h-4 shrink-0" />}
						onClick={handleSkipOrFinish}
						data-testid="welcome-slideshow-finish-btn"
					>
						Начать работу
					</DenteButton>
				) : (
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
						onClick={() => setCurrentIndex((prev) => Math.min(slides.length - 1, prev + 1))}
						data-testid="welcome-slideshow-next-btn"
					>
						Далее
					</DenteButton>
				)}
			</div>
		</div>
	);

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={handleSkipOrFinish}
			title={`Обзор программы · ${activeSlide.title}`}
			mobileTitle={activeSlide.title}
			subtitle={`Слайд ${currentIndex + 1} из ${slides.length} — нажимайте на цифры на экране`}
			size="xl"
			mobilePresentation="fullscreen-sheet"
			testId="welcome-slideshow-modal"
			headerActions={
				<DenteBadge tone="accent" className="whitespace-nowrap shrink-0">
					{currentIndex + 1} / {slides.length}
				</DenteBadge>
			}
			footer={footer}
		>
			<div className="space-y-4" data-testid={`welcome-slide-${activeSlide.id}`}>
				{/* Полоса индикаторов слайдов */}
				<div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Слайды обзора">
					{slides.map((slide, index) => {
						const isSelected = index === currentIndex;
						return (
							<DenteButton
								key={slide.id}
								type="button"
								role="tab"
								aria-selected={isSelected}
								aria-label={`Слайд ${index + 1}: ${slide.title}`}
								variant={isSelected ? "secondary" : "ghost"}
								size="sm"
								data-testid={`welcome-slide-dot-${index}`}
								onClick={() => setCurrentIndex(index)}
								className={
									isSelected
										? "border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold"
										: "text-[var(--ink-muted)]"
								}
							>
								{index + 1}
							</DenteButton>
						);
					})}
				</div>

				{/* Реальный аннотированный WebP-скриншот: компактная ширина на ПК (640px) чтобы весь слайд + подпись + 3 карточки помещались без обрезки футером */}
				<div className="w-full max-w-[640px] mx-auto">
					<AnnotatedScreenIllustration
						screenId={activeSlide.screenId}
						fallbackIllustrationId={activeSlide.articleId}
						alt={`Слайд ${currentIndex + 1}: ${activeSlide.title}`}
						callouts={activeSlide.callouts}
						activeStepNumber={activePin}
						onSelectStep={setActivePin}
						enableZoom={false}
						hideActiveCaption
					/>
				</div>

				{/* Описание и кликабельные маркеры */}
				<div className="space-y-2.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<p className="m-0 text-sm text-[var(--ink)] leading-relaxed flex-1 min-w-0">
							{activeSlide.summary}
						</p>
						{activeSlide.hotkeys.length > 0 ? (
							<div className="flex items-center gap-1 shrink-0 flex-wrap">
								{activeSlide.hotkeys.map((key) => (
									<ClinicalHelpHotkeyBadge key={key} hotkey={key} />
								))}
							</div>
						) : null}
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
						{activeSlide.callouts.map((callout) => {
							const isActive = activePin === callout.number;
							return (
								<DenteButton
									key={callout.number}
									type="button"
									variant={isActive ? "secondary" : "ghost"}
									size="sm"
									multiline
									fullWidth
									onClick={() => setActivePin(callout.number)}
									data-testid={`welcome-slide-callout-${callout.number}`}
									className={[
										"justify-start p-2.5 text-left border",
										isActive
											? "border-[var(--teal-border)] bg-[var(--teal-surface)]"
											: "border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--line-strong)]",
									].join(" ")}
								>
									<span className="flex items-start gap-2 w-full">
										<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] inline-flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5">
											{callout.number}
										</span>
										<span className="min-w-0 space-y-0.5">
											<span className="block text-xs font-semibold text-[var(--ink)] leading-snug">
												{callout.label}
											</span>
											{callout.hint ? (
												<span className="block text-[11px] text-[var(--ink-muted)] leading-snug">
													{callout.hint}
												</span>
											) : null}
										</span>
									</span>
								</DenteButton>
							);
						})}
					</div>

					<div className="pt-1">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0" />}
							onClick={handleOpenFullArticle}
							className="text-[var(--primary-text)]"
							data-testid="welcome-slideshow-open-article-btn"
						>
							Открыть подробный разбор в Базе знаний
						</DenteButton>
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
});

WelcomeSlideshowModal.displayName = "WelcomeSlideshowModal";
