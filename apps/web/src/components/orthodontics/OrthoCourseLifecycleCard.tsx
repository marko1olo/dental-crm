import React, { useCallback, useEffect, useState } from "react";
import { formatKopecksToRub, rublesToKopecks } from "@dental/shared";
import { Calculator, CheckCircle2, FilePlus2, ShieldAlert } from "lucide-react";
import { fetchPatientOrthoCourses } from "../../features/medlegal/medlegalApi.js";

type OrthoCourseItem = Awaited<ReturnType<typeof fetchPatientOrthoCourses>>[number];

interface ParsedOrthoMilestone {
	readonly id: string;
	readonly title: string;
	readonly status: string;
}

function readCourseMilestones(course: unknown): ParsedOrthoMilestone[] {
	if (!isPlainRecord(course) || !Array.isArray(course.milestones)) return [];
	const out: ParsedOrthoMilestone[] = [];
	for (const raw of course.milestones) {
		if (!isPlainRecord(raw) || typeof raw.id !== "string") continue;
		out.push({
			id: raw.id,
			title: typeof raw.title === "string" ? raw.title : "Этап курса",
			status: typeof raw.status === "string" ? raw.status : "pending",
		});
	}
	return out;
}

function readCourseLabel(course: OrthoCourseItem): string {
	const rawUnknown: unknown = course;
	const rawType =
		isPlainRecord(rawUnknown) && typeof rawUnknown.courseType === "string"
			? rawUnknown.courseType
			: "Ортодонтический курс";
	const status = course.status ?? "active";
	return `${rawType} · ${status}`;
}
import { isPlainRecord } from "../../lib/apiResponseHandler.js";
import {
	completeOrthoMilestoneApi,
	createOrthoCourseApi,
	executeOrthoZozppTerminationApi,
	previewOrthoZozppTerminationApi,
} from "../../services/orthodonticsApi.js";
import { showToast } from "../GlobalToast.js";
import { DenteBadge, DenteButton, DenteInput, DenteSelect } from "../ui";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OrthoCourseLifecycleCardProps {
	readonly patientId?: string | undefined;
	readonly plannedMonths: number;
}

export const OrthoCourseLifecycleCard: React.FC<OrthoCourseLifecycleCardProps> = ({
	patientId,
	plannedMonths,
}) => {
	const [courses, setCourses] = useState<readonly OrthoCourseItem[]>([]);
	const [selectedCourseId, setSelectedCourseId] = useState<string>("");
	const [coursePriceRub, setCoursePriceRub] = useState<string>("");
	const [terminationReason, setTerminationReason] = useState<string>(
		"Досрочное расторжение по заявлению пациента",
	);
	const [terminationPreview, setTerminationPreview] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const hasUuidPatient = Boolean(patientId && UUID_REGEX.test(patientId));

	const loadCourses = useCallback(async () => {
		if (!hasUuidPatient || !patientId) {
			setCourses([]);
			return;
		}
		try {
			const list = await fetchPatientOrthoCourses(patientId);
			setCourses(list);
			if (!selectedCourseId && list[0]?.id) {
				setSelectedCourseId(list[0].id);
			}
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось загрузить ортодонтические курсы пациента",
				"warning",
			);
		}
	}, [hasUuidPatient, patientId, selectedCourseId]);

	useEffect(() => {
		void loadCourses();
	}, [loadCourses]);

	const activeCourse =
		courses.find((c) => c.id === selectedCourseId) ?? courses[0] ?? null;

	const runStep = async (key: string, fn: () => Promise<void>) => {
		setBusy(key);
		try {
			await fn();
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить операцию по ортодонтическому курсу",
				"error",
			);
		} finally {
			setBusy(null);
		}
	};

	const handleCreateCourse = () => {
		if (!hasUuidPatient || !patientId) {
			showToast("Откройте карту пациента из базы, чтобы создать курс лечения", "warning");
			return;
		}
		const rub = Number(coursePriceRub.replace(/\s+/g, "").replace(",", "."));
		if (!Number.isFinite(rub) || rub <= 0) {
			showToast("Укажите стоимость ортодонтического курса больше нуля", "warning");
			return;
		}
		const totalKop = rublesToKopecks(rub);
		const steps = Math.max(1, Math.min(200, Math.round(plannedMonths || 18)));
		void runStep("create", async () => {
			await createOrthoCourseApi({
				patientId,
				courseType: "self_ligating_braces",
				paymentModel: "milestone_based",
				totalCoursePriceKopecks: totalKop,
				plannedStepsCount: steps,
				milestones: [
					{
						milestoneNo: 1,
						title: "Диагностика и установка системы",
						milestoneKind: "installation",
						milestonePriceKopecks: Math.round(totalKop * 0.4),
					},
					{
						milestoneNo: 2,
						title: "Плановые активации и ретенция",
						milestoneKind: "activation",
						milestonePriceKopecks: totalKop - Math.round(totalKop * 0.4),
					},
				],
			});
			showToast("Ортодонтический курс создан и привязан к карте пациента", "success");
			await loadCourses();
		});
	};

	const handleCompleteNextMilestone = () => {
		if (!activeCourse) {
			showToast("Сначала выберите или создайте ортодонтический курс", "warning");
			return;
		}
		const pending = readCourseMilestones(activeCourse).find((m) => m.status === "pending");
		if (!pending) {
			showToast("Все этапы выбранного курса уже отмечены выполненными", "info");
			return;
		}
		void runStep("complete", async () => {
			await completeOrthoMilestoneApi(activeCourse.id, pending.id, {
				issueFiscalAdvanceOffsetReceipt: false,
			});
			showToast(`Этап «${pending.title}» завершён`, "success");
			await loadCourses();
		});
	};

	const handlePreviewTermination = () => {
		if (!activeCourse) {
			showToast("Выберите ортодонтический курс для расчёта возврата", "warning");
			return;
		}
		void runStep("preview", async () => {
			const res = await previewOrthoZozppTerminationApi(activeCourse.id, {
				reason: terminationReason.trim() || undefined,
				includeLabActsFrom0318: true,
			});
			const calc = isPlainRecord(res.calculation) ? res.calculation : res;
			const refundKop =
				typeof calc.refundableToPatientKopecks === "number"
					? calc.refundableToPatientKopecks
					: typeof calc.refundAmountKopecks === "number"
						? calc.refundAmountKopecks
						: 0;
			const incurredKop =
				typeof calc.incurredExpensesKopecks === "number"
					? calc.incurredExpensesKopecks
					: 0;
			setTerminationPreview(
				`Фактические расходы: ${formatKopecksToRub(incurredKop)} · К возврату пациенту: ${formatKopecksToRub(refundKop)}`,
			);
			showToast("Предварительный расчёт расторжения выполнен", "success");
		});
	};

	const handleExecuteTermination = () => {
		if (!activeCourse) {
			showToast("Выберите ортодонтический курс для расторжения", "warning");
			return;
		}
		const reason = terminationReason.trim();
		if (reason.length < 3) {
			showToast("Укажите основание расторжения (минимум 3 символа)", "warning");
			return;
		}
		void runStep("execute", async () => {
			await executeOrthoZozppTerminationApi(activeCourse.id, {
				reason,
				includeLabActsFrom0318: true,
				refundMethod: "advance_deposit",
			});
			showToast("Курс расторгнут, перерасчёт зафиксирован в карте", "info");
			setTerminationPreview(null);
			await loadCourses();
		});
	};

	return (
		<details
			className="ortho-card space-y-3"
			data-testid="ortho-course-lifecycle-card"
		>
			<summary className="cursor-pointer select-none flex items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
				<span>Ортодонтический курс: этапы и расчёт при расторжении</span>
				<DenteBadge tone="neutral">Курсов: {courses.length}</DenteBadge>
			</summary>

			<div className="pt-3 border-t border-[var(--line)] space-y-3">
				{!hasUuidPatient ? (
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Откройте ортодонтическую студию из карты сохранённого пациента, чтобы вести этапы курса и перерасчёт при досрочном завершении.
					</p>
				) : (
					<>
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
							<DenteSelect
								label="Активный курс"
								value={activeCourse?.id ?? ""}
								onChange={setSelectedCourseId}
								options={
									courses.length > 0
										? courses.map((c) => ({
												value: c.id,
												label: readCourseLabel(c),
											}))
										: [{ value: "", label: "Курсов пока нет" }]
								}
								testId="select-ortho-course"
							/>
							<DenteInput
								label="Стоимость нового курса, ₽"
								type="number"
								min={1}
								placeholder="Укажите сумму в рублях"
								value={coursePriceRub}
								onChange={(e) => setCoursePriceRub(e.target.value)}
							/>
							<div className="flex flex-wrap gap-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									leftIcon={<FilePlus2 className="w-3.5 h-3.5" />}
									onClick={handleCreateCourse}
									disabled={busy !== null}
									clinicalAutonomy
									data-testid="btn-ortho-create-course"
								>
									Создать курс
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
									onClick={handleCompleteNextMilestone}
									disabled={busy !== null}
									clinicalAutonomy
									data-testid="btn-ortho-complete-milestone"
								>
									Закрыть этап
								</DenteButton>
							</div>
						</div>

						{activeCourse && (
							<div className="pt-2 border-t border-[var(--line-subtle,var(--line))] space-y-2.5">
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
									<DenteInput
										label="Основание досрочного расторжения"
										value={terminationReason}
										onChange={(e) => setTerminationReason(e.target.value)}
									/>
									<div className="flex flex-wrap gap-2">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											leftIcon={<Calculator className="w-3.5 h-3.5" />}
											onClick={handlePreviewTermination}
											disabled={busy !== null}
											clinicalAutonomy
											data-testid="btn-ortho-zozpp-preview"
										>
											Рассчитать возврат
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											leftIcon={<ShieldAlert className="w-3.5 h-3.5" />}
											onClick={handleExecuteTermination}
											disabled={busy !== null}
											clinicalAutonomy
											data-testid="btn-ortho-zozpp-execute"
										>
											Расторгнуть курс
										</DenteButton>
									</div>
								</div>

								{terminationPreview && (
									<div
										className="px-3 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-mono tabular-nums text-[var(--ink)]"
										data-testid="ortho-zozpp-preview-result"
									>
										{terminationPreview}
									</div>
								)}
							</div>
						)}
					</>
				)}
			</div>
		</details>
	);
};
