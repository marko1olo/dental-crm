import { useState } from "react";
import {
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { operatorReadableErrorDetailFromUnknown } from "../../../AppHelpers";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import { HttpResponseError, getErrorStatus } from "../../../lib/apiResponseHandler";
import { useAppStore } from "../../../store/appStore";
import { actionFailureToast, requestFailureCause } from "../../../lib/panelStateText";
import { showToast } from "../../GlobalToast";
import { failNotice, type Notice } from "../deliveryReportNotice.js";
import { type CampaignCriteria, type CampaignItem, type CampaignPanelProps, readJson } from "./types.js";
import { useCampaignDataLoader } from "./useCampaignDataLoader.js";
import { useCampaignExecution } from "./useCampaignExecution.js";

export function computeCampaignMonthsCutoffIso(
	months: number,
	clinicTimezone?: string | null,
	referenceDate?: Date | string,
): string {
	const tz = resolveClinicTimeZone(clinicTimezone);
	const rawNow = referenceDate !== undefined ? new Date(referenceDate) : new Date();
	const safeNow = Number.isNaN(rawNow.getTime()) ? new Date() : rawNow;
	const parts = getClinicWallClockParts(safeNow, tz);
	const totalMonths = parts.year * 12 + (parts.month - 1) - months;
	const targetYear = Math.floor(totalMonths / 12);
	const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
	const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
	const targetDay = Math.min(parts.day, maxDay);
	const targetYmd = `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
	return getClinicDayBoundsUtc(targetYmd, tz).startUtc.toISOString();
}

export function useCampaignPanel(initialProps: CampaignPanelProps = {}) {
	const commQueries = useAppLogicContext();
	const clinicTimezone = resolveClinicTimeZone(
		useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone),
	);
	const [notice, setNotice] = useState<Notice | null>(null);
	const [busy, setBusy] = useState(false);

	const [title, setTitle] = useState("");
	const [templateId, setTemplateId] = useState("");
	const [scope, setScope] = useState<"service" | "marketing">("service");
	const [monthsSinceVisit, setMonthsSinceVisit] = useState("6");
	const [excludeBooked, setExcludeBooked] = useState(true);

	const data = useCampaignDataLoader(commQueries, initialProps);
	const exec = useCampaignExecution(commQueries, data.campaigns, data.load, setNotice, setBusy);

	function buildCriteria(): CampaignCriteria {
		const criteria: CampaignCriteria = { status: "active" };
		const months = Number.parseInt(monthsSinceVisit, 10);
		if (Number.isFinite(months) && months > 0) {
			criteria.lastVisitBefore = computeCampaignMonthsCutoffIso(months, clinicTimezone);
		}
		if (excludeBooked) criteria.hasFutureAppointment = false;
		return criteria;
	}

	async function createCampaign() {
		let campaignTitle = title.trim();
		if (!campaignTitle) {
			campaignTitle = `Сервисная рассылка ${formatInClinicTz(new Date(), clinicTimezone, "DD.MM.YYYY")}`;
			setTitle(campaignTitle);
		}
		let selectedTemplateId = templateId;
		if (!selectedTemplateId) {
			const firstTemplate = data.templates[0];
			if (firstTemplate) {
				selectedTemplateId = firstTemplate.id;
				setTemplateId(selectedTemplateId);
			} else {
				showToast("Сначала создайте шаблон сообщения", "info");
				return;
			}
		}
		setBusy(true);
		setNotice(null);
		try {
			const response = await commQueries.createCampaign({
				title: campaignTitle, templateId: selectedTemplateId, scope, criteria: buildCriteria(),
			});
			const resData = await readJson<{ campaign: CampaignItem }>(response);
			setNotice({ kind: "done", text: "Рассылка создана. Проверьте предпросмотр перед запуском." });
			setTitle("");
			await data.load();
			await exec.openPreview(resData.campaign.id);
		} catch (error) {
			const status = getErrorStatus(error);
			const isFallbackMessage = error instanceof HttpResponseError && error.code === "NO_SERVER_MESSAGE";
			const serverDetail = isFallbackMessage ? null : operatorReadableErrorDetailFromUnknown(error);
			const cleanDetail = serverDetail && !/^Сервер ответил \d{3}$/.test(serverDetail) ? serverDetail : null;
			const failedAction = "Рассылка не создана — никому ничего не отправлено";
			showToast(
				cleanDetail
					? `${failedAction}: ${cleanDetail}`
					: actionFailureToast(failedAction, status),
				"error",
			);
			setNotice(
				failNotice(
					new Error(cleanDetail ?? `${requestFailureCause(status)}.`),
					"Рассылка не создана, никому ничего не отправлено. Заполненное ниже не пропало — исправьте и нажмите ещё раз.",
				),
			);
		} finally {
			setBusy(false);
		}
	}

	return {
		campaigns: data.campaigns, templates: data.templates, loadError: data.loadError,
		notice, busy, title, setTitle, templateId, setTemplateId,
		scope, setScope, monthsSinceVisit, setMonthsSinceVisit,
		excludeBooked, setExcludeBooked,
		previewFor: exec.previewFor, preview: exec.preview, previewError: exec.previewError,
		progressFor: exec.progressFor, progress: exec.progress,
		progressError: exec.progressError, progressLoading: exec.progressLoading,
		variables: data.variables, load: data.load, createCampaign,
		openPreview: exec.openPreview, loadProgress: exec.loadProgress,
		closeProgress: exec.closeProgress, closePreview: exec.closePreview,
		campaignAction: exec.campaignAction,
	};
}

export type UseCampaignPanelReturn = ReturnType<typeof useCampaignPanel>;
