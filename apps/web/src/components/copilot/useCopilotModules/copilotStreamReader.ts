/**
 * copilotStreamReader.ts — SSE & NDJSON Stream Chunk Reader.
 *
 * Compliance:
 * - Mandate 8b: Subcomponent <= 100 lines.
 * - Robust error, CRLF, JSON guard, and trailing-frame flush on abrupt EOF.
 */

import { clientLogger } from "../../../services/logging/clientLogger";
import { isPlainRecord } from "../../../utils/typeGuards";

function dispatchSseFrame(
  rawFrame: string,
  onEvent: (event: string, data: Record<string, unknown>) => void,
): void {
  const frame = rawFrame.replace(/\r\n/g, "\n");
  let event = "message";
  let dataStr = "";

  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataStr += line.slice(5).trim();
    }
  }

  if (!dataStr) return;
  try {
    const parsed: unknown = JSON.parse(dataStr);
    if (isPlainRecord(parsed)) {
      onEvent(event, parsed);
    } else {
      onEvent(event, { text: dataStr });
    }
  } catch (err) {
    clientLogger.debug("[copilotStreamReader] Non-JSON SSE frame forwarded as text:", err);
    onEvent(event, { text: dataStr });
  }
}

export async function readEventStream(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal | undefined,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";

  try {
    while (true) {
      if (signal?.aborted) {
        break;
      }
      const { value, done } = await reader.read();
      if (done) {
        buf += decoder.decode();
        break;
      }

      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let idx = buf.indexOf("\n\n");
      while (idx >= 0) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        dispatchSseFrame(frame, onEvent);
        idx = buf.indexOf("\n\n");
      }
    }

    if (!signal?.aborted && buf.trim().length > 0) {
      for (const trailing of buf.split("\n\n")) {
        if (trailing.trim().length > 0) {
          dispatchSseFrame(trailing, onEvent);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
