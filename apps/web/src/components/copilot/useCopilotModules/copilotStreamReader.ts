/**
 * copilotStreamReader.ts — SSE & NDJSON Stream Chunk Reader.
 *
 * Compliance:
 * - Mandate 8b: Subcomponent <= 100 lines.
 * - Robust error, CRLF, JSON guard, and trailing-frame flush on abrupt EOF.
 */

import { clientLogger } from "../../../services/logging/clientLogger";
import { isPlainRecord } from "../../../utils/typeGuards";

const MAX_SSE_BUFFER_BYTES = 2 * 1024 * 1024;
const DEFAULT_SSE_IDLE_TIMEOUT_MS = 90_000;

function dispatchSseFrame(
  rawFrame: string,
  onEvent: (event: string, data: Record<string, unknown>) => void,
): void {
  const frame = rawFrame.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let event = "message";
  const dataLines: string[] = [];

  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }

  if (dataLines.length === 0) return;
  const dataStr = dataLines.join("\n").trim();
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

export interface ReadEventStreamOptions {
  readonly idleTimeoutMs?: number | undefined;
  readonly maxBufferBytes?: number | undefined;
}

function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleTimeoutMs: number,
  signal?: AbortSignal | undefined,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (signal?.aborted) {
    return Promise.resolve({ done: true, value: undefined });
  }
  return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      void reader.cancel().catch((cancelErr: unknown) => {
        clientLogger.debug("[copilotStreamReader] reader.cancel on abort failed:", cancelErr);
      });
      resolve({ done: true, value: undefined });
    };
    let timer: ReturnType<typeof setTimeout> | null =
      idleTimeoutMs > 0
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            void reader.cancel().catch((cancelErr: unknown) => {
              clientLogger.debug("[copilotStreamReader] reader.cancel on idle timeout failed:", cancelErr);
            });
            reject(new Error("Поток ответа ассистента прерван по тайм-ауту ожидания."));
          }, idleTimeoutMs)
        : null;
    signal?.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

export async function readEventStream(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal | undefined,
  options?: ReadEventStreamOptions,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const idleTimeoutMs = options?.idleTimeoutMs ?? DEFAULT_SSE_IDLE_TIMEOUT_MS;
  const maxBufferBytes = options?.maxBufferBytes ?? MAX_SSE_BUFFER_BYTES;
  let buf = "";
  let pendingTrailingCr = false;

  const appendNormalizedChunk = (chunkText: string, flushTrailingCr: boolean): void => {
    const combined = (pendingTrailingCr ? "\r" : "") + chunkText;
    pendingTrailingCr = false;
    let slice = combined;
    if (!flushTrailingCr && slice.endsWith("\r")) {
      pendingTrailingCr = true;
      slice = slice.slice(0, -1);
    }
    buf += slice.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  };

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch((cancelErr: unknown) => {
          clientLogger.debug("[copilotStreamReader] reader.cancel failed:", cancelErr);
        });
        break;
      }
      const { value, done } = await readWithIdleTimeout(reader, idleTimeoutMs, signal);
      if (done) {
        appendNormalizedChunk(decoder.decode(), true);
        break;
      }

      appendNormalizedChunk(decoder.decode(value, { stream: true }), false);
      if (buf.length > maxBufferBytes) {
        await reader.cancel().catch((cancelErr: unknown) => {
          clientLogger.debug("[copilotStreamReader] reader.cancel on overflow failed:", cancelErr);
        });
        throw new Error("Превышен допустимый размер буфера ответа ассистента.");
      }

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
