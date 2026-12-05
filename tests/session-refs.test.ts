// ATTACHED SESSIONS (2026-12-05) — pinned behaviors:
// 1. The link round-trips (id + label) and malformed links stay plain text.
// 2. Composer tokens: a session link is one atomic token beside paths and text.
// 3. The model sees an inline marker + one <attached_sessions> block; the
//    document form keeps the id; a new session's title uses the label.
// 4. read_session: overview (assessment, plan with derived position, size),
//    transcript pages, and refusal for anything the learner did not attach.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	collectSessionRefs, expandLearnerLinksForModel, learnerLinksToReadableText, parseSessionRefHref,
	serializeSessionRef, sessionRefLabel,
} from "../src/core/session-refs.ts";
import { parseComposerTokens } from "../src/core/composer-tokens.ts";
import { quoteFilePath } from "../src/core/file-paths.ts";
import { titleFromPrompt } from "../src/core/contracts/graph.ts";
import { attachedSessionIds, sessionTools } from "../src/agent/tools/session.ts";
import { createProberTools, createTeacherTools } from "../src/agent/tools.ts";
import type { ChatStore, JobStore } from "../src/core/ports.ts";
import type { ChatRecord } from "../src/core/contracts/chat.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

describe("session refs", () => {
	it("round-trips id and label, escaping link delimiters", () => {
		const link = serializeSessionRef("chat_a)b c", "REDES [TCP] \"capa 4\"\nsegunda");
		const [found] = collectSessionRefs(`mira ${link} ahí`);
		assert.ok(found);
		assert.equal(found.ref.chatId, "chat_a)b c");
		assert.equal(found.ref.title, "REDES TCP capa 4 segunda");
		assert.equal(found.source, link);
	});

	it("caps long labels and never emits an empty one", () => {
		assert.equal(sessionRefLabel("x".repeat(200)).length, 80);
		assert.equal(sessionRefLabel("[]"), "Session");
	});

	it("rejects malformed hrefs", () => {
		assert.equal(parseSessionRefHref("lh-session://v2/abc"), null);
		assert.equal(parseSessionRefHref("lh-session://v1/a/b"), null);
		assert.equal(parseSessionRefHref("lh-session://v1/abc?x=1"), null);
		assert.equal(parseSessionRefHref("https://v1/abc"), null);
		assert.equal(parseSessionRefHref("lh-session://v1/abc"), "abc");
		assert.deepEqual(collectSessionRefs("[t](lh-session://v1/)"), []);
	});

	it("tokenizes as one atomic chip beside paths", () => {
		const link = serializeSessionRef("c1", "REDES");
		const path = quoteFilePath("/home/u/notas.md");
		const text = `sigue ${link} con ${path}`;
		const tokens = parseComposerTokens(text);
		assert.deepEqual(tokens.map((t) => t.kind), ["text", "session", "text", "path"]);
		assert.equal(tokens.map((t) => t.text).join(""), text, "lossless");
	});

	it("expands for the model with an attached_sessions block", () => {
		const link = serializeSessionRef("c1", "REDES");
		const out = expandLearnerLinksForModel(`seguimos ${link} y ${link}`);
		assert.match(out, /^seguimos \[attached-session-1\] y \[attached-session-1\]/);
		assert.match(out, /<attached_sessions>[\s\S]*"sessionId": "c1"[\s\S]*"title": "REDES"[\s\S]*<\/attached_sessions>$/);
		assert.equal(expandLearnerLinksForModel("nada"), "nada");
	});

	it("keeps the id in the document form and the label in titles", () => {
		const link = serializeSessionRef("c1", "REDES");
		assert.equal(learnerLinksToReadableText(`ver ${link}`), "ver [Attached session: REDES (sessionId: c1)]");
		assert.equal(titleFromPrompt(`${link} seguimos con TCP`), "REDES seguimos con TCP");
	});
});

// ─── read_session ────────────────────────────────────────────────────────────

const user = (id: string, text: string): LhMessage => ({ id, role: "user", content: text, timestamp: 1 }) as LhMessage;

function pastSession(): ChatRecord {
	return {
		id: "past",
		title: "REDES · capa de transporte",
		createdAt: "2026-11-01T10:00:00.000Z",
		updatedAt: "2026-11-02T10:00:00.000Z",
		messages: [
			user("u1", "quiero aprender TCP"),
			{
				id: "a1", role: "assistant", stopReason: "toolUse", timestamp: 2,
				content: [{ type: "toolCall", id: "pd", name: "probe_done", arguments: { assessment: { summary: "Sabe UDP.", strands: [{ strand: "puertos", assessment: "sólido" }] } } }],
			},
			{ id: "r1", role: "toolResult", toolCallId: "pd", toolName: "probe_done", content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: 3 },
			{
				id: "a2", role: "assistant", stopReason: "toolUse", timestamp: 4,
				content: [
					{ type: "text", text: "Empecemos por el handshake." },
					{ type: "toolCall", id: "q1", name: "quiz", arguments: { nodeId: "handshake", type: "check", question: "¿SYN?" } },
				],
			},
		] as unknown as LhMessage[],
		tree: {
			nodes: [{ id: "handshake", title: "Three-way handshake" }, { id: "ventana", title: "Ventana deslizante", summary: "control de flujo" }],
			edges: [{ from: "handshake", to: "ventana" }],
			version: 1,
		},
	} as ChatRecord;
}

function stores(currentMessages: LhMessage[]): ChatStore {
	const records = new Map<string, ChatRecord>([
		["past", pastSession()],
		["current", { id: "current", title: "now", createdAt: "", updatedAt: "", messages: currentMessages } as ChatRecord],
		["other", { ...pastSession(), id: "other" }],
	]);
	return { getChat: (id: string) => records.get(id) ?? null } as unknown as ChatStore;
}

async function run(messages: LhMessage[], input: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
	const tool = sessionTools({ chatId: "current", chatStore: stores(messages) }).read_session!;
	try {
		const result = await tool.execute("call", input as never);
		const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("");
		return { text, isError: false };
	} catch (err) {
		return { text: String((err as Error).message ?? err), isError: true };
	}
}

describe("read_session", () => {
	const attached = [user("c1", `seguimos ${serializeSessionRef("past", "REDES · capa de transporte")}`)];

	it("finds sessions attached in learner text and answers only", () => {
		const fromOutput = { id: "t", role: "toolResult", toolCallId: "x", toolName: "read", content: [{ type: "text", text: serializeSessionRef("other", "o") }], isError: false, timestamp: 1 } as unknown as LhMessage;
		assert.deepEqual([...attachedSessionIds([...attached, fromOutput])], ["past"]);
	});

	it("gives the overview without offset/limit", async () => {
		const { text, isError } = await run(attached, { sessionId: "past" });
		assert.equal(isError, false, text);
		assert.match(text, /# REDES · capa de transporte/);
		assert.match(text, /Kind: teach session/);
		assert.match(text, /Sabe UDP\./);
		assert.match(text, /- puertos: sólido/);
		assert.match(text, /- \[current\] handshake: Three-way handshake/);
		assert.match(text, /- \[upcoming\] ventana: Ventana deslizante — control de flujo/);
		assert.match(text, /- handshake --> ventana/);
		assert.match(text, /\d+ lines of markdown/);
	});

	it("pages the transcript with offset/limit", async () => {
		const { text, isError } = await run(attached, { sessionId: "past", offset: 1, limit: 3 });
		assert.equal(isError, false, text);
		assert.match(text, /^# REDES · capa de transporte/);
		assert.match(text, /Use offset=4 to continue/);
	});

	it("refuses sessions that were not attached, the current one, and deleted ones", async () => {
		assert.match((await run(attached, { sessionId: "other" })).text, /not attached/);
		assert.match((await run(attached, { sessionId: "current" })).text, /current session/);
		const gone = [user("c1", serializeSessionRef("deleted", "x"))];
		assert.match((await run(gone, { sessionId: "deleted" })).text, /no longer exists/);
	});

	it("is registered on the prober and the teacher", () => {
		const jobStore = {} as JobStore;
		const chatStore = stores([]);
		const prober = createProberTools({ chatId: "current", chatStore, deliver: () => {}, jobStore, spawn: () => {} });
		const teacher = createTeacherTools({ chatId: "current", chatStore, jobStore, spawn: () => {} } as never);
		assert.ok(prober.read_session);
		assert.ok(teacher.read_session);
	});
});
