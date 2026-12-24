import type { DesktopNativeApi } from "../../../native/desktop/types";
import { isPlainRecord } from "../../../utils/typeGuards";
import type { AgentTurnSummary, CopilotLiveStep } from "../copilotToolHumanLabels";

export interface TextUiMessage {
	id?: string | undefined;
	kind: "text";
	role: "user" | "assistant";
	text: string;
	timestamp?: string | undefined;
	streaming?: boolean | undefined;
	toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }> | undefined;
	executedSteps?: ReadonlyArray<CopilotLiveStep> | undefined;
	turnSummary?: AgentTurnSummary | undefined;
}

export interface ToolUiMessage {
	kind: "tool";
	callId: string;
	name: string;
	status: "running" | "done" | "failed" | "error" | "confirmation_required";
	args?: Record<string, unknown> | undefined;
	result?: unknown;
	durationMs?: number | undefined;
	error?: string | undefined;
	domain?: string | undefined;
	action?: string | undefined;
	summaryRu?: string | undefined;
	ok?: boolean | undefined;
}

export interface ConfirmUiMessage {
	kind: "confirmation";
	callId: string;
	name: string;
	args: Record<string, unknown>;
	resolved?: ("confirm" | "reject") | undefined;
}

export interface ThinkingUiMessage {
	kind: "thinking";
	text: string;
	streaming?: boolean | undefined;
	durationMs?: number | undefined;
}

export interface ReactStepItem {
	id: string;
	stepNumber: number;
	title: string;
	status: "pending" | "running" | "done" | "failed";
	detail?: string | undefined;
	icon?: string | undefined;
}

export interface ReactStepsUiMessage {
	kind: "react_steps";
	title?: string | undefined;
	steps: ReactStepItem[];
	currentStepIndex?: number | undefined;
	isComplete?: boolean | undefined;
	totalDurationMs?: number | undefined;
}

export type CopilotUiMessage =
	| TextUiMessage
	| ToolUiMessage
	| ConfirmUiMessage
	| ThinkingUiMessage
	| ReactStepsUiMessage;

export interface PendingConfirmation {
	callId: string;
	name: string;
	toolName?: string | undefined;
	args: Record<string, unknown>;
}

export type CopilotPhase = "thinking" | "working" | "writing" | null;

export type ConfirmHandler = (
	callId: string,
	action: "confirm" | "reject",
	modifiedArgs?: Record<string, unknown> | undefined,
	reason?: string | undefined,
) => void;

export interface CopilotActionProposal {
	id: string;
	toolName: string;
	description: string;
	payload: Record<string, unknown>;
}

export interface DesktopHostWindow extends Window {
	denteDesktopNative?: DesktopNativeApi | undefined;
	electron?: unknown;
	isElectron?: unknown;
	__TAURI__?: unknown;
	__TAURI_INTERNALS__?: unknown;
	denteDesktop?: unknown;
	denteNative?: unknown;
}

export function parseActionProposal(val: unknown): CopilotActionProposal | undefined {
	if (isPlainRecord(val) && "id" in val && "toolName" in val) {
		return {
			id: String(val.id),
			toolName: String(val.toolName),
			description: typeof val.description === "string" ? val.description : "",
			payload: isPlainRecord(val.payload) ? val.payload : {},
		};
	}
	return undefined;
}

export function parseJsonResponse(raw: unknown): { ok?: boolean | undefined; error?: string | undefined } {
	if (isPlainRecord(raw)) {
		const r = raw;
		const res: { ok?: boolean | undefined; error?: string | undefined } = {};
		if (typeof r.ok === "boolean") res.ok = r.ok;
		if (typeof r.error === "string" && typeof r.message === "string" && r.error === "ConfirmationRequired") {
			res.error = r.message;
		} else if (typeof r.error === "string") {
			res.error = r.error;
		} else if (typeof r.message === "string") {
			res.error = r.message;
		}
		return res;
	}
	return {};
}

