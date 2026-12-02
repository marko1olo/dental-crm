/**
 * DENTE CRM — Schedule & Patient Booking Quick Guide
 *
 * Authority: .agents/THE_HAMMER_MASTER_PROMPT.md & Mandates 8e, 8n, 8x
 *
 * 1-Page Clinical Cheat Sheet:
 * - 5-Second 1-Click Booking without forced assistant
 * - Chair shift schedule & free window search
 * - Patient visit statuses: planned, confirmed, arrived, in_treatment, completed
 * - Essential speed keys (Space / Enter, F5, Ctrl+K)
 * - Interactive game tour integration
 */

import React, { useState } from "react";
import {
	Calendar,
	CheckCircle2,
	Clock,
	Gamepad2,
	HelpCircle,
	MousePointer,
	Plus,
	Search,
	Sparkles,
	User,
	UserPlus,
	Zap,
} from "lucide-react";
import type { ClinicalGuideProps } from "./index";
import { startDoctorTour } from "../workspace/DoctorClinicalTrainingTour";
import { DenteButton } from "../ui/DenteButton";

export const ScheduleGuide: React.FC<ClinicalGuideProps> = ({ onLaunchTour }) => {
	const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
	const [activeBookingDemo, setActiveBookingDemo] = useState(false);

	const handleLaunchTour = () => {
		if (onLaunchTour) {
			onLaunchTour("solo_doctor");
		} else {
			startDoctorTour("solo_doctor");
		}
	};

	return (
		<div className="space-y-4 text-xs text-[var(--ink)]">
			{/* Header summary banner */}
			<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex items-start gap-2.5">
				<div className="p-1.5 rounded-md bg-teal-500/10 text-teal-600 dark:text-teal-400 shrink-0">
					<Calendar size={18} />
				</div>
				<div className="flex-1 min-w-0">
					<div className="font-semibold text-sm text-[var(--ink)] flex items-center justify-between gap-2">
						<span>Расписание и приём пациентов</span>
						<span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-teal-500/15 text-teal-700 dark:text-teal-300">
							Запись за 5 секунд
						</span>
					</div>
					<div className="text-[var(--muted)] text-[11px] mt-1 leading-relaxed">
						Главный рабочий экран клиники для управления визитами, сменами врачей и занятостью кресел.
						Позволяет забронировать время за 5 секунд, найти свободное окно и отслеживать приём в реальном времени.
					</div>
				</div>
			</div>

			{/* НАГЛЯДНАЯ СХЕМА ИНТЕРФЕЙСА (Visual Component Proof) */}
			<div className="p-3.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-3">
				<div className="flex items-center justify-between gap-2">
					<div className="font-semibold text-xs text-[var(--ink)] flex items-center gap-1.5">
						<MousePointer size={14} className="text-teal-500" />
						<span>Интерактивная карта экрана «Расписание»</span>
					</div>
					<span className="text-[10px] text-teal-600 dark:text-teal-400 font-medium bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/20">
						Кликните в свободную ячейку
					</span>
				</div>

				{/* Visual Mockup Window */}
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden shadow-xs">
					{/* Mockup Toolbar */}
					<div className="px-3 py-2 border-b border-[var(--line)] bg-[var(--paper)] flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<span className="text-xs font-bold text-[var(--ink)]">Сетка дня: Сегодня</span>
							<span className="text-[10px] px-2 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)]">
								2 кресла · 5 приёмов
							</span>
						</div>
						<div className="flex items-center gap-2">
							<div className="relative flex items-center">
								<DenteButton
									variant="primary"
									size="sm"
									onClick={() => setActiveBookingDemo(true)}
									leftIcon={<Plus className="w-3.5 h-3.5" />}
									title="Быстрая запись за 5 секунд"
								>
									Запись (N)
								</DenteButton>
							</div>
						</div>
					</div>

					{/* Mockup Grid */}
					<div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-[280px]">
						{/* Column 1: Chair 1 */}
						<div className="space-y-2">
							<div className="text-[11px] font-semibold text-[var(--ink)] pb-1 border-b border-[var(--line)] flex items-center justify-between">
								<span>Кресло 1: Терапия (Д-р Барабаш)</span>
								<span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">● В сети</span>
							</div>

							{/* Appointment 1 */}
							<div className="p-2 rounded border border-emerald-500/30 bg-emerald-500/10 space-y-1">
								<div className="flex items-center justify-between text-[11px]">
									<span className="font-bold text-emerald-800 dark:text-emerald-200">09:00 – 10:30</span>
									<span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
										✓ Завершён
									</span>
								</div>
								<div className="text-[11px] font-semibold text-[var(--ink)]">Барабаш С.В. · Зуб 2.6</div>
								<div className="text-[10px] text-[var(--muted)]">Пульпит, пломбирование каналов · Оплачено 12 500 ₽</div>
							</div>

							{/* Appointment 2 */}
							<div className="p-2 rounded border border-amber-500/40 bg-amber-500/10 space-y-1 relative ring-1 ring-amber-500/30">
								<div className="flex items-center justify-between text-[11px]">
									<span className="font-bold text-amber-800 dark:text-amber-200">10:30 – 12:00</span>
									<span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 animate-pulse">
										● В кресле
									</span>
								</div>
								<div className="text-[11px] font-semibold text-[var(--ink)]">Смирнова Е.А. · Зуб 1.5</div>
								<div className="text-[10px] text-[var(--muted)]">Лечение кариеса, световая пломба</div>
								<div className="pt-0.5 flex items-center gap-1.5 text-[10px] text-amber-700 dark:text-amber-400 font-medium">
									<Clock size={11} />
									<span>Идёт приём: осталось 25 мин (Space: завершить)</span>
								</div>
							</div>

							{/* Free Slot */}
							<DenteButton
								variant="secondary"
								size="md"
								fullWidth
								onClick={() => {
									setSelectedSlot("12:00");
									setActiveBookingDemo(true);
								}}
								className={`!h-auto !p-2.5 !border-dashed flex-col !items-start !justify-start text-left !gap-0.5 ${
									selectedSlot === "12:00"
										? "!border-[var(--primary)] !bg-[var(--primary-soft)]"
										: "hover:!border-[var(--primary)]/60"
								}`}
							>
								<div className="w-full flex items-center justify-between text-[11px]">
									<span className="font-bold text-[var(--primary)]">+ 12:00 – 13:00 (60 мин)</span>
									<span className="text-[10px] text-[var(--muted)]">Свободное окно</span>
								</div>
								<div className="text-[10px] text-[var(--muted)] font-normal">Кликните для записи пациента за 5 секунд</div>
							</DenteButton>
						</div>

						{/* Column 2: Chair 2 */}
						<div className="space-y-2">
							<div className="text-[11px] font-semibold text-[var(--ink)] pb-1 border-b border-[var(--line)] flex items-center justify-between">
								<span>Кресло 2: Хирургия (Д-р Иванов)</span>
								<span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">● В сети</span>
							</div>

							{/* Free Slot */}
							<DenteButton
								variant="secondary"
								size="md"
								fullWidth
								onClick={() => {
									setSelectedSlot("09:00");
									setActiveBookingDemo(true);
								}}
								className={`!h-auto !p-2.5 !border-dashed flex-col !items-start !justify-start text-left !gap-0.5 ${
									selectedSlot === "09:00"
										? "!border-[var(--primary)] !bg-[var(--primary-soft)]"
										: "hover:!border-[var(--primary)]/60"
								}`}
							>
								<div className="w-full flex items-center justify-between text-[11px]">
									<span className="font-bold text-[var(--primary)]">+ 09:00 – 10:30 (90 мин)</span>
									<span className="text-[10px] text-[var(--muted)]">Свободное окно</span>
								</div>
								<div className="text-[10px] text-[var(--muted)] font-normal">Резерв под хирургию / имплантацию</div>
							</DenteButton>

							{/* Appointment 3 */}
							<div className="p-2 rounded border border-blue-500/30 bg-blue-500/10 space-y-1">
								<div className="flex items-center justify-between text-[11px]">
									<span className="font-bold text-blue-800 dark:text-blue-200">10:30 – 11:30</span>
									<span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-700 dark:text-blue-300">
										Ожидает приёма
									</span>
								</div>
								<div className="text-[11px] font-semibold text-[var(--ink)]">Кузнецов Д.И. · Зуб 3.8</div>
								<div className="text-[10px] text-[var(--muted)]">Сложное удаление ретинированного зуба</div>
							</div>

							{/* Appointment 4 */}
							<div className="p-2 rounded border border-[var(--line)] bg-[var(--paper)] space-y-1">
								<div className="flex items-center justify-between text-[11px]">
									<span className="font-bold text-[var(--ink)]">11:30 – 13:00</span>
									<span className="text-[10px] text-[var(--muted)]">Плановая запись</span>
								</div>
								<div className="text-[11px] font-semibold text-[var(--ink)]">Попова А.Н. · Консультация</div>
								<div className="text-[10px] text-[var(--muted)]">Первичный осмотр и составление плана</div>
							</div>
						</div>
					</div>

					{/* Simulated 5-Second Booking Feedback Popup */}
					{activeBookingDemo && (
						<div className="p-2.5 bg-teal-500/15 border-t border-teal-500/30 flex items-center justify-between gap-2 text-[11px] text-teal-800 dark:text-teal-200 animate-in fade-in duration-150">
							<div className="flex items-center gap-2">
								<CheckCircle2 size={15} className="text-teal-600 dark:text-teal-400 shrink-0" />
								<span>
									<strong>Окно забронировано за 5 секунд!</strong> Пациент: Новиков И.В. · Время: {selectedSlot || "12:00"} · Ассистент не требуется.
								</span>
							</div>
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => setActiveBookingDemo(false)}
							>
								Скрыть
							</DenteButton>
						</div>
					)}
				</div>

				{/* Visual Legend / Badges */}
				<div className="flex flex-wrap items-center gap-2 text-[10px] text-[var(--muted)] pt-1">
					<span className="font-semibold text-[var(--ink)]">Цветовые маркеры:</span>
					<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
						● Жёлтый — в кресле прямо сейчас
					</span>
					<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
						✓ Зеленый — приём успешно закрыт
					</span>
					<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300">
						○ Синий — пациент ожидает на ресепшене
					</span>
				</div>
			</div>

			{/* 1. Зачем нужен этот раздел */}
			<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-1.5">
				<div className="font-semibold text-xs text-[var(--ink)] flex items-center gap-1.5">
					<Sparkles size={14} className="text-teal-500" />
					<span>Зачем нужен этот раздел</span>
				</div>
				<p className="text-[var(--muted)] text-[11px] leading-relaxed">
					Раздел организует непрерывный поток пациентов без очередей и простоев кабинетов.
					Врач и администратор видят текущую смену, историю визитов и статус каждого пациента у кресла.
				</p>
			</div>

			{/* 2. Пошаговая инструкция */}
			<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2.5">
				<div className="font-semibold text-xs text-[var(--ink)] flex items-center justify-between">
					<span>Пошаговая инструкция для врача и администратора</span>
					<span className="text-[10px] text-[var(--muted)]">3 простых шага</span>
				</div>
				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
					<div className="p-2.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]/50 space-y-1.5">
						<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)] text-[11px]">
							<span className="w-5 h-5 rounded-full bg-teal-500/20 text-teal-600 dark:text-teal-400 flex items-center justify-center text-[10px] font-bold shrink-0">
								1
							</span>
							<span>Выбор свободного окна</span>
						</div>
						<p className="text-[var(--muted)] text-[11px] leading-relaxed">
							Кликните в свободную ячейку сетки кресла или нажмите кнопку <strong>«+ Запись»</strong> в шапке.
						</p>
					</div>

					<div className="p-2.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]/50 space-y-1.5">
						<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)] text-[11px]">
							<span className="w-5 h-5 rounded-full bg-teal-500/20 text-teal-600 dark:text-teal-400 flex items-center justify-center text-[10px] font-bold shrink-0">
								2
							</span>
							<span>Выбор пациента</span>
						</div>
						<p className="text-[var(--muted)] text-[11px] leading-relaxed">
							Введите первые буквы фамилии или номер телефона. Новый пациент создается моментально без заполнения 50 полей.
						</p>
					</div>

					<div className="p-2.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]/50 space-y-1.5">
						<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)] text-[11px]">
							<span className="w-5 h-5 rounded-full bg-teal-500/20 text-teal-600 dark:text-teal-400 flex items-center justify-center text-[10px] font-bold shrink-0">
								3
							</span>
							<span>Старт приёма</span>
						</div>
						<p className="text-[var(--muted)] text-[11px] leading-relaxed">
							Когда пациент пришел, статус переводится в «В кресле». Нажмите клавишу <strong>Space</strong> для входа в приём.
						</p>
					</div>
				</div>
			</div>

			{/* 3. Горячие клавиши */}
			<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2">
				<div className="font-semibold text-xs text-[var(--ink)] flex items-center justify-between">
					<span>Горячие клавиши (Hotkeys)</span>
					<span className="text-[10px] text-[var(--muted)]">Работа без мыши</span>
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
					<div className="flex items-center justify-between p-2 rounded bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)]">Быстрый старт и финиш приёма:</span>
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] rounded border border-[var(--line)] font-mono font-bold text-teal-600 dark:text-teal-400">
							Space / Enter
						</kbd>
					</div>
					<div className="flex items-center justify-between p-2 rounded bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)]">Поиск пациента и команд:</span>
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] rounded border border-[var(--line)] font-mono font-bold text-teal-600 dark:text-teal-400">
							Ctrl + K
						</kbd>
					</div>
					<div className="flex items-center justify-between p-2 rounded bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)]">Обновить расписание:</span>
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] rounded border border-[var(--line)] font-mono font-bold text-teal-600 dark:text-teal-400">
							F5
						</kbd>
					</div>
					<div className="flex items-center justify-between p-2 rounded bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)]">Быстрый переход в кассу:</span>
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] rounded border border-[var(--line)] font-mono font-bold text-teal-600 dark:text-teal-400">
							F9
						</kbd>
					</div>
				</div>
			</div>

			{/* 4. Частые вопросы и ошибки */}
			<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2">
				<div className="font-semibold text-xs text-[var(--ink)] flex items-center gap-1.5">
					<HelpCircle size={14} className="text-amber-500" />
					<span>Частые вопросы и как избежать затыков</span>
				</div>
				<ul className="text-[11px] text-[var(--muted)] space-y-1.5">
					<li className="flex items-start gap-1.5">
						<strong className="text-[var(--ink)] shrink-0">• Обязателен ли ассистент?</strong>
						<span>Нет! Запись создается мгновенно без обязательного выбора ассистента.</span>
					</li>
					<li className="flex items-start gap-1.5">
						<strong className="text-[var(--ink)] shrink-0">• Как перенести запись?</strong>
						<span>Просто перетащите карточку приёма мышью на другое время или другой кабинет.</span>
					</li>
					<li className="flex items-start gap-1.5">
						<strong className="text-[var(--ink)] shrink-0">• Что если пациент опоздал?</strong>
						<span>Длительность визита можно растянуть или сжать за нижний край карточки прямо на сетке расписания.</span>
					</li>
				</ul>
			</div>

			{/* 5. Интерактивная кнопка обучения */}
			<div className="p-3 rounded-lg bg-[var(--primary-soft)] border border-[var(--primary)]/25 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
				<div className="space-y-0.5">
					<div className="font-semibold text-xs text-[var(--primary)] flex items-center gap-1.5">
						<Gamepad2 size={16} className="text-[var(--primary)]" />
						<span>Интерактивный тренажёр: Быстрая запись</span>
					</div>
					<p className="text-[11px] text-[var(--muted)]">
						Запустите пошаговое обучение с подсветкой кнопок и подсказками прямо на живом экране.
					</p>
				</div>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={handleLaunchTour}
					leftIcon={<Zap className="w-4 h-4 text-[var(--primary)]" />}
				>
					Запустить обучение
				</DenteButton>
			</div>
		</div>
	);
};

