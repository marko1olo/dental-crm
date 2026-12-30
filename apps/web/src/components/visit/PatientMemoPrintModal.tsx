import React, { useState, useMemo } from "react";
import {
	Printer,
	Copy,
	Check,
	AlertTriangle,
	Sparkles,
	ShieldAlert,
	HeartPulse,
} from "lucide-react";
import { escapeHtml } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import {
	POST_OP_PATIENT_MEMOS,
	getPostOpPatientMemo,
	generatePatientMemoText,
	renderPatientMemoPrintHtml,
	type PostOpMemoId,
} from "../../lib/clinicalProtocols";
import { showToast } from "../GlobalToast";
import { DenteButton, ResponsiveModalSurface } from "../ui";
import { copyToClinicClipboard } from "../ui/CopyableValue";

export interface PatientMemoPrintModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialMemoId?: PostOpMemoId | string | undefined;
	readonly patient?: {
		readonly fullName?: string | null | undefined;
		readonly birthDate?: string | null | undefined;
		readonly phone?: string | null | undefined;
		readonly cardNumber?: string | null | undefined;
	} | null | undefined;
	readonly doctorName?: string | null | undefined;
	readonly doctorSpecialty?: string | null | undefined;
	readonly clinicName?: string | null | undefined;
	readonly clinicAddress?: string | null | undefined;
	readonly clinicPhone?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | number | undefined;
	readonly toothNumber?: string | number | null | undefined;
	readonly onApplyToSoap?: ((memoText: string) => void) | undefined;
}

export function PatientMemoPrintModal({
	isOpen,
	onClose,
	initialMemoId = "surgery_extraction",
	patient,
	doctorName,
	doctorSpecialty = "",
	clinicName,
	clinicAddress,
	clinicPhone,
	clinicTimezone,
	referenceDate,
	toothNumber,
	onApplyToSoap,
}: PatientMemoPrintModalProps) {
	const [selectedMemoId, setSelectedMemoId] = useState<PostOpMemoId>(
		(initialMemoId as PostOpMemoId) || "surgery_extraction",
	);
	const [isCopied, setIsCopied] = useState<boolean>(false);

	const activeMemo = useMemo(() => {
		return (
			getPostOpPatientMemo(selectedMemoId) ||
			getPostOpPatientMemo("surgery_extraction") ||
			POST_OP_PATIENT_MEMOS[0]
		);
	}, [selectedMemoId]);

	const resolvedClinicName = clinicName?.trim() || "";
	const resolvedClinicAddress = clinicAddress?.trim() || "";
	const resolvedClinicPhone = clinicPhone?.trim() || "";
	const resolvedTz = useEffectiveClinicTimezone(clinicTimezone);
	const formattedVisitDate = useMemo(
		() => formatInClinicTz(referenceDate ?? new Date(), resolvedTz, "DD.MM.YYYY"),
		[referenceDate, resolvedTz],
	);

	const memoRenderOptions = useMemo(() => {
		return {
			patientFullName: patient?.fullName?.trim() || "",
			patientBirthDate: patient?.birthDate || undefined,
			doctorFullName: doctorName?.trim() || "",
			doctorSpecialty: doctorSpecialty || "",
			clinicName: resolvedClinicName,
			...(resolvedClinicAddress ? { clinicAddress: resolvedClinicAddress } : {}),
			...(resolvedClinicPhone ? { clinicPhone: resolvedClinicPhone } : {}),
			clinicTimezone: resolvedTz,
			toothNumber: toothNumber || undefined,
			visitDate: formattedVisitDate,
		};
	}, [
		patient,
		doctorName,
		doctorSpecialty,
		resolvedClinicName,
		resolvedClinicAddress,
		resolvedClinicPhone,
		resolvedTz,
		toothNumber,
		formattedVisitDate,
	]);

	const fullText = useMemo(() => {
		return generatePatientMemoText(selectedMemoId, memoRenderOptions);
	}, [selectedMemoId, memoRenderOptions]);

	const htmlSheet = useMemo(() => {
		return renderPatientMemoPrintHtml(selectedMemoId, memoRenderOptions);
	}, [selectedMemoId, memoRenderOptions]);

	const handleCopy = () => {
		void copyToClinicClipboard(fullText).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать текст памятки в буфер обмена", "error", 3500);
				return;
			}
			setIsCopied(true);
			showToast("Текст памятки скопирован в буфер для отправки пациенту", "success", 3500);
			setTimeout(() => setIsCopied(false), 2000);
		});
	};

	const handlePrint = () => {
		const printFrame = document.createElement("iframe");
		printFrame.style.position = "fixed";
		printFrame.style.right = "0";
		printFrame.style.bottom = "0";
		printFrame.style.width = "0";
		printFrame.style.height = "0";
		printFrame.style.border = "0";
		document.body.appendChild(printFrame);

		const doc = printFrame.contentWindow?.document;
		if (doc) {
			doc.open();
			doc.write(`
				<!DOCTYPE html>
				<html>
				<head>
					<meta charset="utf-8">
					<title>${escapeHtml(activeMemo.title)}</title>
					<style>
						@page { size: A4 portrait; margin: 12mm 15mm; }
						body { margin: 0; padding: 0; background: #fff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
						* { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
					</style>
				</head>
				<body>
					${htmlSheet}
					<script>
						window.onload = function() {
							window.print();
							setTimeout(function() {
								window.frameElement.parentNode.removeChild(window.frameElement);
							}, 500);
						};
					</script>
				</body>
				</html>
			`);
			doc.close();
		} else {
			window.print();
		}
	};

	const handleApplySoap = () => {
		if (onApplyToSoap) {
			const snippet = `Выдана «${activeMemo.title}». Пациент проинструктирован по послеоперационному режиму и правилам ухода.`;
			onApplyToSoap(snippet);
			showToast(`Памятка «${activeMemo.shortTitle}» внесена в протокол приёма`, "success", 3000);
		}
		onClose();
	};

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			size="lg"
			testId="patient-memo-print-modal"
			title="Послеоперационные памятки пациенту (печать А4/А5)"
			mobileTitle="Памятки пациенту"
			subtitle="Официальные клинические рекомендации по уходу, режиму и обезболиванию после приёма"
			footer={
				<div className="w-full flex items-center justify-between gap-2.5 flex-wrap">
					<div className="flex items-center gap-2 flex-wrap">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={handleCopy}
							className="max-md:min-h-[44px]"
							data-testid="btn-copy-memo-text"
							title="Скопировать текст памятки для отправки в WhatsApp / Telegram"
							leftIcon={isCopied ? <Check className="w-4 h-4 shrink-0 text-[var(--ok-fg)]" /> : <Copy className="w-4 h-4 shrink-0" />}
						>
							<span>{isCopied ? "Скопировано!" : "Скопировать текст"}</span>
						</DenteButton>

						{onApplyToSoap && (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={handleApplySoap}
								className="max-md:min-h-[44px] border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--primary-text)]"
								data-testid="btn-apply-memo-soap"
								leftIcon={<Sparkles className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
							>
								<span>В дневник приёма</span>
							</DenteButton>
						)}
					</div>

					<DenteButton
						type="button"
						variant="primary"
						onClick={handlePrint}
						className="max-md:min-h-[44px]"
						data-testid="btn-print-active-memo"
						leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					>
						<span>Распечатать памятку (А4 / А5)</span>
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-4">
				{/* 3 Memo Selector Tabs */}
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
					{POST_OP_PATIENT_MEMOS.map((memo) => {
						const isSelected = selectedMemoId === memo.id;
						const MemoIcon =
							memo.category === "surgery"
								? ShieldAlert
								: memo.category === "endodontics"
								? HeartPulse
								: Sparkles;
						return (
							<DenteButton
								key={memo.id}
								type="button"
								variant="secondary"
								multiline
								onClick={() => setSelectedMemoId(memo.id)}
								className={`p-3 rounded-xl text-left items-start justify-start gap-2.5 ${
									isSelected
										? "bg-[var(--teal-surface)] border-[var(--teal-border)] text-[var(--ink)] shadow-xs ring-1 ring-[var(--teal-ring)]"
										: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:border-[var(--teal-border)]"
								}`}
								data-testid={`btn-memo-tab-${memo.id}`}
							>
								<span className="flex items-start gap-2.5 w-full min-w-0">
									<span className="p-1.5 rounded-lg bg-[var(--paper)] text-[var(--teal-text)] border border-[var(--line)] shrink-0 mt-0.5 inline-flex">
										<MemoIcon className="w-4 h-4 shrink-0" />
									</span>
									<span className="min-w-0 flex-1 font-normal block">
										<span className="block text-xs sm:text-sm font-extrabold leading-snug break-words whitespace-normal">
											{memo.shortTitle}
										</span>
										<span className="block text-[11px] opacity-80 leading-snug mt-0.5 break-words whitespace-normal">
											{memo.summary}
										</span>
									</span>
								</span>
							</DenteButton>
						);
					})}
				</div>

				{/* Live Memo Preview Box (Theme-adaptive preview + white print output) */}
				<div className="flex-1 overflow-y-auto min-h-[280px] max-h-[440px] p-2 pb-8 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]">
					<div
						className="p-5 sm:p-6 pb-8 rounded-xl border border-[var(--line)] print:border-slate-300 bg-[var(--paper-strong)] print:bg-white text-[var(--ink)] print:text-slate-900 text-xs shadow-xl leading-relaxed flex flex-col gap-3.5"
					>
						{/* Form Official Header */}
						<div className="border-b-2 border-[var(--line)] print:border-slate-900 pb-2 text-[10px] text-[var(--ink-muted)] print:text-slate-700 flex justify-between items-start gap-4">
							{(resolvedClinicName || resolvedClinicAddress || resolvedClinicPhone) ? (
								<div>
									{resolvedClinicName && (
										<div
											className="font-extrabold text-[12px] text-[var(--ink)] print:text-slate-950 tracking-normal leading-tight"
											style={{ wordBreak: "normal", overflowWrap: "break-word", hyphens: "none" }}
										>
											{resolvedClinicName}
										</div>
									)}
									{(resolvedClinicAddress || resolvedClinicPhone) && (
										<div className={`text-[10px] text-[var(--ink-muted)] print:text-slate-600 font-medium ${resolvedClinicName ? "mt-0.5" : ""}`}>
											{[resolvedClinicAddress, resolvedClinicPhone].filter(Boolean).join(" · ")}
										</div>
									)}
								</div>
							) : null}
							<div className={`${(resolvedClinicName || resolvedClinicAddress || resolvedClinicPhone) ? "text-right" : ""} text-[10px] text-[var(--ink-muted)] print:text-slate-600 shrink-0 font-medium`}>
								{toothNumber ? `Зуб ${toothNumber}` : "Область вмешательства"} · {formattedVisitDate}
							</div>
						</div>

						{/* Memo Title */}
						<div className="flex items-center gap-2 border-b border-[var(--line)] print:border-slate-200 pb-2">
							<div className="p-1.5 rounded-lg bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-border)] shrink-0">
								{activeMemo.category === "surgery" ? (
									<ShieldAlert className="w-4 h-4" />
								) : activeMemo.category === "endodontics" ? (
									<HeartPulse className="w-4 h-4" />
								) : (
									<Sparkles className="w-4 h-4" />
								)}
							</div>
							<strong className="text-sm font-extrabold text-[var(--ink)] print:text-slate-950">
								{activeMemo.title}
							</strong>
						</div>

						<div className="space-y-2">
							<div className="text-[11px] font-bold text-[var(--ink-2)] print:text-slate-700">
								Обязательные правила и рекомендации:
							</div>
							<div className="space-y-1.5">
								{(activeMemo?.keyRules ?? []).map((rule, idx) => (
									<div
										key={idx}
										className="p-2.5 rounded-lg border border-[var(--line)] print:border-slate-200 bg-[var(--paper-soft)] print:bg-slate-50 text-xs text-[var(--ink)] print:text-slate-900 leading-relaxed flex items-start gap-2"
									>
										<span className="font-mono font-bold text-[var(--primary-text)] print:text-[#0f766e] shrink-0">
											{idx + 1}.
										</span>
										<span>{rule}</span>
									</div>
								))}
							</div>
						</div>

						<div className="p-3 rounded-xl bg-rose-500/10 print:bg-rose-50 border border-rose-500/30 print:border-rose-200 space-y-1.5 text-[var(--ink)] print:text-slate-900">
							<div className="text-xs font-extrabold text-rose-600 dark:text-rose-300 print:text-rose-900 flex items-center gap-1.5">
								<AlertTriangle size={15} className="text-rose-500 print:text-rose-600" />
								<span>
									{resolvedClinicPhone
										? `Срочно связаться с клиникой (${resolvedClinicPhone}) при:`
										: "Срочно связаться с клиникой при:"}
								</span>
							</div>
							<ul className="m-0 pl-4 text-xs text-rose-700 dark:text-rose-200 print:text-rose-900 space-y-1 font-medium">
								{(activeMemo?.urgentTriggers ?? []).map((t, idx) => (
									<li key={idx}>• {t}</li>
								))}
							</ul>
						</div>
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
}
