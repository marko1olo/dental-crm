import { MAX_SINGLE_RECORD_CHARS } from "./structuredTypes.js";

export class StreamingJsonObjectArrayExtractor {
	private mode: "detect_root" | "root_array" | "object_search" | "in_record_array" | "done" =
		"detect_root";
	private inString = false;
	private escaped = false;
	private currentString = "";
	private readingKey = false;
	private lastKey: string | null = null;
	private expectValueForKey = false;
	private keyStack: Array<string | null> = [];
	private objectDepth = 0;
	private skipArrayDepth = 0;
	private awaitFirstArrayItem = false;
	private recordStartOffset: number | null = null;
	private recordBraceDepth = 0;
	private arrayPath = "";
	private buffer = "";

	get detectedRecordPath(): string {
		return this.arrayPath;
	}

	push(chunk: string, isEof: boolean): string[] {
		this.buffer += chunk;
		const extracted: string[] = [];
		let consumeUntil = 0;

		for (let i = 0; i < this.buffer.length; i += 1) {
			if (this.mode === "done") break;
			const ch = this.buffer[i] ?? "";

			if (this.mode === "in_record_array") {
				if (this.inString) {
					if (this.escaped) {
						this.escaped = false;
					} else if (ch === "\\") {
						this.escaped = true;
					} else if (ch === '"') {
						this.inString = false;
					}
					continue;
				}
				if (ch === '"') {
					this.inString = true;
					continue;
				}
				if (this.recordStartOffset === null) {
					if (/\s|,/.test(ch)) {
						consumeUntil = i + 1;
						continue;
					}
					if (ch === "{") {
						this.recordStartOffset = i;
						this.recordBraceDepth = 1;
						continue;
					}
					if (ch === "]") {
						this.mode = "done";
						consumeUntil = i + 1;
						break;
					}
					consumeUntil = i + 1;
					continue;
				}

				if (ch === "{") {
					this.recordBraceDepth += 1;
				} else if (ch === "}") {
					this.recordBraceDepth -= 1;
					if (this.recordBraceDepth === 0) {
						extracted.push(this.buffer.slice(this.recordStartOffset, i + 1));
						this.recordStartOffset = null;
						consumeUntil = i + 1;
					}
				}
				continue;
			}

			if (this.inString) {
				if (this.escaped) {
					this.escaped = false;
					if (this.readingKey) this.currentString += ch;
				} else if (ch === "\\") {
					this.escaped = true;
					if (this.readingKey) this.currentString += ch;
				} else if (ch === '"') {
					this.inString = false;
					if (this.readingKey) {
						this.lastKey = this.currentString;
						this.readingKey = false;
					}
				} else if (this.readingKey) {
					this.currentString += ch;
				}
				continue;
			}

			if (/\s/.test(ch)) {
				consumeUntil = i + 1;
				continue;
			}

			if (this.mode === "detect_root") {
				if (ch === "[") {
					this.mode = "in_record_array";
					this.arrayPath = "";
					consumeUntil = i + 1;
					continue;
				}
				if (ch === "{") {
					this.mode = "object_search";
					this.objectDepth = 1;
					this.keyStack.push(null);
					consumeUntil = i + 1;
					continue;
				}
			}

			if (this.skipArrayDepth > 0) {
				if (ch === '"') {
					this.inString = true;
					this.readingKey = false;
				} else if (ch === "[") {
					this.skipArrayDepth += 1;
				} else if (ch === "]") {
					this.skipArrayDepth -= 1;
				}
				consumeUntil = i + 1;
				continue;
			}

			if (this.awaitFirstArrayItem) {
				if (ch === "{") {
					this.awaitFirstArrayItem = false;
					this.mode = "in_record_array";
					this.arrayPath = this.keyStack
						.filter((k): k is string => Boolean(k))
						.join(".");
					this.recordStartOffset = i;
					this.recordBraceDepth = 1;
					continue;
				}
				if (ch === "]") {
					this.awaitFirstArrayItem = false;
					this.keyStack.pop();
					this.expectValueForKey = false;
					consumeUntil = i + 1;
					continue;
				}
				this.awaitFirstArrayItem = false;
				this.skipArrayDepth = 1;
				this.keyStack.pop();
				this.expectValueForKey = false;
				if (ch === '"') {
					this.inString = true;
					this.readingKey = false;
				} else if (ch === "[") {
					this.skipArrayDepth = 2;
				}
				consumeUntil = i + 1;
				continue;
			}

			if (ch === '"') {
				this.inString = true;
				this.readingKey = !this.expectValueForKey;
				this.currentString = "";
				continue;
			}

			if (ch === ":") {
				this.expectValueForKey = true;
				consumeUntil = i + 1;
				continue;
			}

			if (ch === "[") {
				if (this.expectValueForKey && this.lastKey !== null) {
					this.keyStack.push(this.lastKey);
					this.lastKey = null;
					this.expectValueForKey = false;
					this.awaitFirstArrayItem = true;
				} else {
					this.skipArrayDepth = 1;
				}
				consumeUntil = i + 1;
				continue;
			}

			if (ch === "{") {
				this.objectDepth += 1;
				this.keyStack.push(this.expectValueForKey ? this.lastKey : null);
				this.lastKey = null;
				this.expectValueForKey = false;
				consumeUntil = i + 1;
				continue;
			}

			if (ch === "}") {
				if (this.objectDepth > 0) this.objectDepth -= 1;
				if (this.keyStack.length > 0) this.keyStack.pop();
				this.expectValueForKey = false;
				this.lastKey = null;
				consumeUntil = i + 1;
				continue;
			}

			if (ch === ",") {
				this.expectValueForKey = false;
				this.lastKey = null;
				consumeUntil = i + 1;
				continue;
			}

			consumeUntil = i + 1;
		}

		if (this.recordStartOffset !== null) {
			this.buffer = this.buffer.slice(this.recordStartOffset);
			this.recordStartOffset = 0;
			if (this.buffer.length > MAX_SINGLE_RECORD_CHARS) {
				throw new Error("Отдельная запись JSON превышает безопасный предел 4 МБ.");
			}
		} else if (consumeUntil > 0) {
			this.buffer = this.buffer.slice(consumeUntil);
		}

		if (isEof) {
			this.buffer = "";
		}

		return extracted;
	}
}
