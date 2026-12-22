/**
 * copilotStreamEventHandler.ts — Event parser and state dispatcher for Copilot SSE streams.
 *
 * Compliance:
 * - Mandate 8b: Subcomponent <= 250 lines.
 * - Dispatches thinking, tokens, tool results, and HITL confirmations.
 */

import { useCopilotStore } from "../../../store/copilotStore";
import { isPlainRecord } from "../../../utils/typeGuards";
import { executeCopilotToolSideEffects } from "../copilotUiActionExecutor";
import type {
  ConfirmUiMessage,
  CopilotPhase,
  CopilotUiMessage,
  PendingConfirmation,
  ProactiveAlertCardData,
  ReactStepItem,
  ToolUiMessage,
  WhatsAppApprovalCard,
} from "./types";

export interface StreamEventHandlerParams {
  apiBaseUrl: string;
  setPhase: (phase: CopilotPhase) => void;
  setMessages: React.Dispatch<React.SetStateAction<CopilotUiMessage[]>>;
  setPending: (pending: PendingConfirmation | null) => void;
  setProactiveAlerts: React.Dispatch<React.SetStateAction<ProactiveAlertCardData[]>>;
  setWhatsappHitLCards: React.Dispatch<React.SetStateAction<WhatsAppApprovalCard[]>>;
  cacheNames: (toolName: string, result: unknown, args?: Record<string, unknown>) => void;
}

export function createStreamEventHandler(params: StreamEventHandlerParams) {
  const {
    apiBaseUrl,
    setPhase,
    setMessages,
    setPending,
    setProactiveAlerts,
    setWhatsappHitLCards,
    cacheNames,
  } = params;

  const completedToolKeys = new Set<string>();
  const startedToolKeys = new Set<string>();

  return (event: string, data: Record<string, unknown>) => {
    if (event === "thought" || event === "reasoning") {
      setPhase("thinking");
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.kind === "thinking" && last.streaming) {
          return [
            ...prev.slice(0, -1),
            { ...last, text: last.text + String(data.text || "") },
          ];
        }
        return [
          ...prev,
          {
            kind: "thinking",
            text: String(data.text || ""),
            streaming: true,
          },
        ];
      });
    } else if (event === "token" || event === "delta") {
      setPhase("writing");
      setMessages((prev) => {
        // Mark any streaming thinking blocks as finished
        const finalizedPrev = prev.map((m) =>
          m.kind === "thinking" && m.streaming ? { ...m, streaming: false } : m,
        );
        const last = finalizedPrev[finalizedPrev.length - 1];
        if (last && last.kind === "text" && last.role === "assistant" && last.streaming) {
          return [
            ...finalizedPrev.slice(0, -1),
            { ...last, text: last.text + String(data.text || "") },
          ];
        }
        return [
          ...finalizedPrev,
          {
            kind: "text",
            role: "assistant",
            text: String(data.text || ""),
            streaming: true,
          },
        ];
      });
    } else if (event === "tool_call" || event === "tool_start" || event === "tool_call_started") {
      setPhase("working");
      setMessages((prev) =>
        prev.map((m) =>
          m.kind === "thinking" && m.streaming ? { ...m, streaming: false } : m,
        ),
      );
      const toolName = String(data.name || data.tool || "tool");
      const rawCallId = data.callId ?? data.call_id;
      const callId = rawCallId ? String(rawCallId) : `${toolName}-${Date.now()}`;
      const dedupeKey = rawCallId ? String(rawCallId) : toolName;
      if (event === "tool_call_started" && startedToolKeys.has(dedupeKey)) {
        return;
      }
      if (event === "tool_start" && startedToolKeys.has(toolName)) {
        setMessages((prev) =>
          prev.map((m) => (m.kind === "tool" && m.status === "running" && m.name === toolName && m.callId !== callId ? { ...m, callId } : m)),
        );
        return;
      }
      startedToolKeys.add(dedupeKey);
      const toolArgs: Record<string, unknown> = isPlainRecord(data.args)
        ? data.args
        : isPlainRecord(data.arguments)
          ? data.arguments
          : {};
      const toolMsg: ToolUiMessage = {
        kind: "tool",
        callId,
        name: toolName,
        status: "running",
        args: toolArgs,
      };
      setMessages((prev) => [...prev, toolMsg]);

      // Telemetry log in SSOT store
      const category = toolName.includes("file") || toolName.includes("workstation") || toolName.includes("dropzone")
        ? "workstation"
        : toolName.includes("invoice") || toolName.includes("price")
        ? "financial"
        : "clinical";
      useCopilotStore.getState().addToolLog({
        toolName,
        category,
        status: "running",
        args: toolArgs,
        resultSummary: "Выполняется...",
      });
    } else if (event === "tool_result" || event === "tool_end" || event === "tool_call_finished") {
      const rawCallId = data.callId ?? data.call_id;
      const toolName = String(data.name || data.tool || "");
      const callId = rawCallId ? String(rawCallId) : "";
      const res = data.result;
      const resRec = isPlainRecord(res) ? res : null;
      const isOk = Boolean(data.ok !== false && data.status !== "failed" && resRec?.success !== false);
      const toolArgs: Record<string, unknown> = isPlainRecord(data.args)
        ? data.args
        : isPlainRecord(data.arguments)
          ? data.arguments
          : {};

      // Server emits pair: tool_call_finished -> tool_end; deduplicate side effects & store logs.
      const dedupeSignature = `${callId || toolName}:${JSON.stringify(res ?? null).slice(0, 120)}`;
      const fallbackToolSig = `${toolName}:${JSON.stringify(res ?? null).slice(0, 120)}`;
      const alreadyFinalized =
        completedToolKeys.has(dedupeSignature) ||
        (event === "tool_end" && completedToolKeys.has(fallbackToolSig));
      completedToolKeys.add(dedupeSignature);
      completedToolKeys.add(fallbackToolSig);

      setMessages((prev) => {
        let matched = false;
        const updated = prev.map((m) => {
          if (m.kind === "tool" && m.status === "running" && ((callId && m.callId === callId) || (!callId && toolName && m.name === toolName))) {
            matched = true;
            return {
              ...m,
              status: isOk ? "done" as const : "failed" as const,
              result: res,
            };
          }
          return m;
        });
        if (!matched && toolName) {
          return prev.map((m) => {
            if (!matched && m.kind === "tool" && m.status === "running" && m.name === toolName) {
              matched = true;
              return {
                ...m,
                status: isOk ? "done" as const : "failed" as const,
                result: res,
              };
            }
            return m;
          });
        }
        return updated;
      });

      if (alreadyFinalized) {
        return;
      }

      // Log completion in store
      const category = toolName.includes("file") || toolName.includes("workstation") || toolName.includes("dropzone")
        ? "workstation"
        : toolName.includes("invoice") || toolName.includes("price") || toolName.includes("billing")
        ? "financial"
        : "clinical";
      useCopilotStore.getState().addToolLog({
        toolName: toolName || "tool",
        category,
        status: isOk ? "success" : "rejected",
        args: toolArgs,
        resultSummary: isOk ? (typeof res === "string" ? res : "Успешно выполнено") : "Ошибка выполнения",
      });

      // Active diff synchronization for workstation & clinical state mutations
      if (isOk) {
        if (toolName.includes("replace_file") || toolName.includes("edit_file")) {
          useCopilotStore.getState().setActiveDiff({
            id: `diff-${Date.now()}`,
            title: "Правка файла на ПК",
            targetEntity: String(toolArgs.path || toolArgs.filePath || "Файл на ПК"),
            beforeText: String(toolArgs.target || ""),
            afterText: String(toolArgs.replacement || ""),
            applied: true,
          });
        } else if (toolName.includes("write_clinical_file") || toolName.includes("write_file")) {
          useCopilotStore.getState().setActiveDiff({
            id: `diff-${Date.now()}`,
            title: "Запись файла на ПК",
            targetEntity: String(toolArgs.path || toolArgs.filePath || "Файл на ПК"),
            beforeText: "Файл отсутствует или перезаписывается",
            afterText: typeof toolArgs.content === "string" ? toolArgs.content : JSON.stringify(toolArgs.content, null, 2),
            applied: true,
          });
        }
      }

      if (isOk && toolName) {
        cacheNames(toolName, res, toolArgs);
        executeCopilotToolSideEffects({
          toolName,
          args: toolArgs,
          result: res,
          ok: isOk,
        });
      }
    } else if (
      event === "confirmation_required" ||
      event === "tool_confirmation_required"
    ) {
      const cToolName = String(data.name || "action");
      const cArgs: Record<string, unknown> = isPlainRecord(data.args)
        ? data.args
        : isPlainRecord(data.arguments)
          ? data.arguments
          : {};
      const cMsg: ConfirmUiMessage = {
        kind: "confirmation",
        callId: String(data.callId || data.call_id || Date.now()),
        name: cToolName,
        args: cArgs,
      };
      setMessages((prev) => [...prev, cMsg]);
      setPending({ callId: cMsg.callId, name: cMsg.name, args: cMsg.args });

      // Generate active diff card ahead of confirmation
      if (cToolName.includes("replace_file") || cToolName.includes("edit_file")) {
        useCopilotStore.getState().setActiveDiff({
          id: `diff-${Date.now()}`,
          title: "Правка файла на ПК",
          targetEntity: String(cArgs.path || cArgs.filePath || "Файл на ПК"),
          beforeText: String(cArgs.target || ""),
          afterText: String(cArgs.replacement || ""),
          applied: false,
        });
      } else if (cToolName.includes("write_clinical_file") || cToolName.includes("write_file")) {
        useCopilotStore.getState().setActiveDiff({
          id: `diff-${Date.now()}`,
          title: "Запись файла на ПК",
          targetEntity: String(cArgs.path || cArgs.filePath || "Файл на ПК"),
          beforeText: "Файл отсутствует или перезаписывается",
          afterText: typeof cArgs.content === "string" ? cArgs.content : JSON.stringify(cArgs.content, null, 2),
          applied: false,
        });
      }
    } else if (event === "react_steps" || event === "react_pipeline") {
      const steps = (data.steps as ReactStepItem[]) || [];
      const title = typeof data.title === "string" ? data.title : undefined;
      const isComplete = typeof data.isComplete === "boolean" ? data.isComplete : false;
      const currentStepIndex =
        typeof data.currentStepIndex === "number" ? data.currentStepIndex : undefined;
      const totalDurationMs =
        typeof data.totalDurationMs === "number" ? data.totalDurationMs : undefined;

      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.kind === "react_steps") {
          return [
            ...prev.slice(0, -1),
            {
              ...last,
              steps,
              title: title || last.title,
              isComplete,
              currentStepIndex,
              totalDurationMs,
            },
          ];
        }
        return [
          ...prev,
          {
            kind: "react_steps",
            title,
            steps,
            isComplete,
            currentStepIndex,
            totalDurationMs,
          },
        ];
      });
    } else if (event === "proactive_alert") {
      const raw: Record<string, unknown> = isPlainRecord(data.data) ? data.data : data;
      if (typeof raw.id === "string") {
        const alertData: ProactiveAlertCardData = {
          id: raw.id,
          urgency: (raw.urgency as ProactiveAlertCardData["urgency"]) || "routine",
          title: String(raw.title || "Оповещение"),
          subtitle: typeof raw.subtitle === "string" ? raw.subtitle : undefined,
          description: String(raw.description || ""),
          timestamp: String(raw.timestamp || new Date().toISOString()),
          patientId: typeof raw.patientId === "string" ? raw.patientId : null,
          patientName: typeof raw.patientName === "string" ? raw.patientName : null,
          patientPhone: typeof raw.patientPhone === "string" ? raw.patientPhone : null,
          category: (raw.category as ProactiveAlertCardData["category"]) || "clinical_alert",
          actions: Array.isArray(raw.actions) ? (raw.actions as ProactiveAlertCardData["actions"]) : [],
          data: isPlainRecord(raw.data) ? raw.data : undefined,
        };
        setProactiveAlerts((prev) => {
          if (prev.some((a) => a.id === alertData.id)) return prev;
          return [alertData, ...prev];
        });
        const hitl = alertData.data?.approvalCard as WhatsAppApprovalCard | undefined;
        if (hitl?.approvalId) {
          setWhatsappHitLCards((prev) => {
            if (prev.some((c) => c.approvalId === hitl.approvalId)) return prev;
            return [hitl, ...prev];
          });
        }
      }
    } else if (event === "proactive_alert_resolved") {
      const cardId = String(data.id || "");
      setWhatsappHitLCards((prev) =>
        prev.map((c) =>
          c.approvalId === cardId
            ? {
                ...c,
                status: data.status === "approved" ? "approved" : "rejected",
              }
            : c,
        ),
      );
      setProactiveAlerts((prev) =>
        prev.filter(
          (a) =>
            a.id !== `alert_hitl_${cardId}` && a.data?.approvalId !== cardId,
        ),
      );
    } else if (event === "proactive_alert_dismissed") {
      const alertId = String(data.alertId || "");
      setProactiveAlerts((prev) => prev.filter((a) => a.id !== alertId));
    } else if (event === "done" || event === "finish") {
      if (
        typeof data.undoBatchId === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          data.undoBatchId,
        )
      ) {
        useCopilotStore.getState().registerUndoBatch({
          undoBatchId: data.undoBatchId,
          summaryRu:
            typeof data.actionSummaryRu === "string" && data.actionSummaryRu.trim()
              ? data.actionSummaryRu.trim()
              : "Изменения ассистента в приёме",
        });
      }
      setPhase(null);
      setMessages((prev) =>
        prev.map((m) =>
          (m.kind === "text" || m.kind === "thinking") && m.streaming ? { ...m, streaming: false } : m,
        ),
      );
    } else if (event === "budget_exceeded") {
      setPhase(null);
      setMessages((prev) => [
        ...prev.map((m) => ((m.kind === "text" || m.kind === "thinking") && m.streaming ? { ...m, streaming: false } : m)),
        {
          kind: "text",
          role: "assistant",
          text: "Превышен месячный лимит токенов Copilot для клиники.",
          streaming: false,
        },
      ]);
    } else if (event === "error") {
      setPhase(null);
      setMessages((prev) => [
        ...prev.map((m) => ((m.kind === "text" || m.kind === "thinking") && m.streaming ? { ...m, streaming: false } : m)),
        {
          kind: "text",
          role: "assistant",
          text: `Ошибка: ${String(data.detail || data.message || "Помощник не ответил — повторите запрос.")}`,
          streaming: false,
        },
      ]);
    }
  };
}
