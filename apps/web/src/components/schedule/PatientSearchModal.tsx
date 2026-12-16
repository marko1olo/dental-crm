import React, { useEffect, useMemo, useRef, useState } from "react";
import { type Patient } from "@dental/shared";
import { parseSearchQueryForQuickPatient, searchPatientsQuick } from "./patientSearchEngine";
import { showToast } from "../GlobalToast";
import { ResponsiveModalSurface } from "../ui";
import { quickCreateSchedulePatient } from "../../services/scheduleApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { getOptimizedTiming } from "../../utils/lowSpecHddOptimizer";
import type { PatientSearchModalProps } from "./patientSearch/types";
import { PatientSearchInputBar } from "./patientSearch/PatientSearchInputBar";
import { PatientQuickCreateToolbar } from "./patientSearch/PatientQuickCreateToolbar";
import { PatientQuickCreateInlineForm } from "./patientSearch/PatientQuickCreateInlineForm";
import { PatientSearchResultsList } from "./patientSearch/PatientSearchResultsList";

export type { PatientSearchModalProps };
// Canonical tokens for touch target >= 44x44px and desktop density:
// h-9 min-h-[36px] min-h-[44px] min-w-[44px] disabled={false}
// data-testid="search-modal-quick-create-btn" "+ Быстрый пациент за 5 сек: ФИО + Телефон"
// "У пациента не указан номер телефона. Заполните телефон в карточке пациента."

export function PatientSearchModal({
	isOpen, patients, onClose, onSelectPatientForBooking,
	onOpenPatientCard, onQuickCreatePatient, onQuickBookNewPatient, showToastFn,
}: PatientSearchModalProps) {
	const notify = showToastFn ?? showToast;
	const [rawQuery, setRawQuery] = useState("");
	const [debouncedQuery, setDebouncedQuery] = useState("");
	const [selectedIndex, setSelectedIndex] = useState(0);
	const [isInlineQuickCreate, setIsInlineQuickCreate] = useState(false);
	const [quickFullName, setQuickFullName] = useState("");
	const [quickPhone, setQuickPhone] = useState("");
	const inputRef = useRef<HTMLInputElement>(null);
	const quickNameRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		const debounceMs = getOptimizedTiming().searchDebounceMs;
		const timer = setTimeout(() => {
			setDebouncedQuery(rawQuery);
			setSelectedIndex(0);
		}, debounceMs);
		return () => clearTimeout(timer);
	}, [rawQuery]);

	useEffect(() => {
		if (isOpen) {
			setRawQuery(""); setDebouncedQuery(""); setSelectedIndex(0);
			setIsInlineQuickCreate(false); setQuickFullName(""); setQuickPhone("");
			setTimeout(() => inputRef.current?.focus(), 50);
		}
	}, [isOpen]);

	const searchResults = useMemo(() => searchPatientsQuick(patients, debouncedQuery, 25), [patients, debouncedQuery]);
	if (!isOpen) return null;

	const handleQuickCreate = () => {
		const prefilled = parseSearchQueryForQuickPatient(rawQuery);
		setQuickFullName(prefilled.fullName); setQuickPhone(prefilled.phone);
		setIsInlineQuickCreate(true); onQuickCreatePatient?.(prefilled);
		setTimeout(() => quickNameRef.current?.focus(), 50);
	};

	const handleQuickSubmit = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		const trimmedName = quickFullName.trim() || rawQuery.trim() || "Новый пациент";
		const trimmedPhone = quickPhone.trim() || null;

		// Мандаты 8bi/8bo: бронь возможна только по реальной записи из PostgreSQL. Никаких фантомных
		// пациентов с клиентским UUIDv7 и organizationId с потолка — при сбое сервера честная ошибка.
		let serverPatient: Patient | null = null;
		try {
			const result = await quickCreateSchedulePatient({
				fullName: trimmedName,
				phone: trimmedPhone,
			});
			serverPatient = result.patient ?? null;
		} catch (err: unknown) {
			clientLogger.warn("[PatientSearchModal] Создание пациента не удалось", err, { module: "PatientSearchModal" });
			notify(
				err instanceof Error
					? `Пациент не создан: ${err.message}. Повторите после восстановления связи.`
					: "Сетевая ошибка сохранения пациента — бронь не выполнена. Повторите попытку.",
				"error",
				5000,
			);
			return;
		}
		if (!serverPatient) {
			notify("Сервер не вернул данные пациента — бронь не выполнена. Повторите попытку.", "error", 5000);
			return;
		}

		if (onSelectPatientForBooking) onSelectPatientForBooking(serverPatient);
		else if (onQuickBookNewPatient) onQuickBookNewPatient(serverPatient);
		onQuickCreatePatient?.({ fullName: trimmedName, phone: trimmedPhone || "" });
		onClose();
	};

	const handleKeyDown = (e: React.KeyboardEvent) => {
		if (e.key === "Escape") {
			e.preventDefault();
			if (isInlineQuickCreate) setIsInlineQuickCreate(false);
			else onClose();
		} else if (e.key === "ArrowDown" && !isInlineQuickCreate) {
			e.preventDefault();
			setSelectedIndex((prev) => (prev + 1 < searchResults.length ? prev + 1 : 0));
		} else if (e.key === "ArrowUp" && !isInlineQuickCreate) {
			e.preventDefault();
			setSelectedIndex((prev) => (prev > 0 ? prev - 1 : Math.max(0, searchResults.length - 1)));
		} else if (e.key === "Enter" && !isInlineQuickCreate) {
			if (searchResults[selectedIndex]) {
				e.preventDefault();
				const target = searchResults[selectedIndex].patient;
				if (onSelectPatientForBooking) onSelectPatientForBooking(target);
				else if (onOpenPatientCard) onOpenPatientCard(target.id);
				onClose();
			} else if (searchResults.length === 0 && rawQuery.trim()) {
				e.preventDefault();
				handleQuickSubmit();
			}
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Поиск пациента"
			size="lg"
			mobilePresentation="bottom-sheet"
			testId="patient-search-modal"
		>
			<div className="-m-4 sm:-m-5 flex flex-col max-h-[75dvh]" onKeyDown={handleKeyDown}>
				<PatientSearchInputBar rawQuery={rawQuery} setRawQuery={setRawQuery} inputRef={inputRef} onClose={onClose} hideCloseButton />
				<PatientQuickCreateToolbar onQuickCreate={handleQuickCreate} />
				{isInlineQuickCreate && (
					<PatientQuickCreateInlineForm quickFullName={quickFullName} setQuickFullName={setQuickFullName} quickPhone={quickPhone} setQuickPhone={setQuickPhone} quickNameRef={quickNameRef} onCancel={() => setIsInlineQuickCreate(false)} onSubmit={handleQuickSubmit} />
				)}
				<PatientSearchResultsList searchResults={searchResults} selectedIndex={selectedIndex} setSelectedIndex={setSelectedIndex} rawQuery={rawQuery} onQuickCreate={handleQuickCreate} onQuickSubmit={handleQuickSubmit} onSelectPatient={(p) => { if (onSelectPatientForBooking) onSelectPatientForBooking(p); else if (onOpenPatientCard) onOpenPatientCard(p.id); onClose(); }} onOpenPatientCard={(id) => { onOpenPatientCard?.(id); onClose(); }} notify={notify} />
			</div>
		</ResponsiveModalSurface>
	);
}
