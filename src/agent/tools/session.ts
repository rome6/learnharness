import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute } from "../tool-execute.ts";
import { readTextSlice } from "./read.ts";
import type { ChatStore } from "../../core/ports.ts";
import type { ChatRecord } from "../../core/contracts/chat.ts";
import { derivedNodeStatus, derivePlanStatusesLh } from "../../core/contracts/plan.ts";
import type { ProbeAssessment } from "../../core/contracts/probe.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { QUESTION_TOOLS } from "../../core/pending.ts";
import { sessionMarkdown } from "../../core/session-markdown.ts";
import { collectSessionRefs } from "../../core/session-refs.ts";

/**
 * READ_SESSION (2026-12-05): the prober and the teacher open a past session
 * the learner attached to this one (core/session-refs.ts). Learner-owned
 * like the file tools: nothing is injected, and only sessions attached in
 * THIS transcript open — the agent cannot browse the learner's history.
 *
 * Two layers, cheapest first:
 *   - no offset/limit → the overview: kind and dates, the prober's
 *     assessment (probe_done), the plan map with each node's derived
 *     position (visited / current / upcoming), and the transcript's size.
 *   - offset/limit → a page of the session's transcript as markdown (the
 *     same engine as the learner's Markdown export), with read's 2000-line /
 *     50KB ceiling and continuation notices.
 */

export interface SessionToolContext {
	chatId: string;
	chatStore: ChatStore;
}

const readSessionInput = Type.Object({
	sessionId: Type.String({ minLength: 1, description: "The attached session's id (sessionId in <attached_sessions>)" }),
	offset: Type.Optional(Type.Integer({ minimum: 1, description: "Transcript line to start reading from (1-indexed). Omit both offset and limit for the overview." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, description: "Maximum number of transcript lines to read" })),
});

function textBlocks(content: unknown): string[] {
	if (typeof content === "string") return [content];
	if (!Array.isArray(content)) return [];
	return content.flatMap((block) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text" && typeof (block as { text?: unknown }).text === "string" ? [(block as { text: string }).text] : []));
}

/** Learner-authored text in a transcript: typed messages, practice/side
 *  markers, and question answers. Tool output (a file read, a page) can
 *  never attach a session. */
function learnerTexts(messages: readonly LhMessage[]): string[] {
	const texts: string[] = [];
	for (const m of messages) {
		if (m.role === "user") texts.push(...textBlocks(m.content));
		else if (m.role === "custom" && (m.customType === "practice-thinking" || m.customType === "side-question") && typeof m.content === "string") texts.push(m.content);
		else if (m.role === "toolResult" && (QUESTION_TOOLS as readonly string[]).includes(m.toolName)) {
			texts.push(...textBlocks(m.content));
			const details = m.details as { text?: unknown; other?: unknown } | null | undefined;
			if (typeof details?.text === "string") texts.push(details.text);
			if (typeof details?.other === "string") texts.push(details.other);
		}
	}
	return texts;
}

/** Session ids the learner attached in this transcript. */
export function attachedSessionIds(messages: readonly LhMessage[]): Set<string> {
	const ids = new Set<string>();
	for (const text of learnerTexts(messages)) {
		for (const occurrence of collectSessionRefs(text)) ids.add(occurrence.ref.chatId);
	}
	return ids;
}

/** The first concluded probe's assessment (the probe→teach seam's input). */
function probeAssessmentOf(messages: readonly LhMessage[]): ProbeAssessment | null {
	const succeeded = new Set<string>();
	for (const m of messages) {
		if (m.role === "toolResult" && m.toolName === "probe_done" && !m.isError && (m.details as { ok?: unknown } | null | undefined)?.ok !== false) succeeded.add(m.toolCallId);
	}
	for (const m of messages) {
		if (m.role !== "assistant" || m.stopReason === "error" || m.stopReason === "aborted") continue;
		for (const block of m.content) {
			if (block.type !== "toolCall" || block.name !== "probe_done" || !succeeded.has(block.id)) continue;
			const assessment = (block.arguments as { assessment?: unknown } | undefined)?.assessment as ProbeAssessment | undefined;
			if (assessment && Array.isArray(assessment.strands)) return assessment;
		}
	}
	return null;
}

function overview(record: ChatRecord, transcriptLines: number): string {
	const kind = record.kind === "practice" ? "practice" : "teach";
	const lines = [
		`# ${record.title}`,
		`Kind: ${kind} session · started ${record.createdAt} · last active ${record.updatedAt}`,
	];
	const assessment = probeAssessmentOf(record.messages);
	if (assessment) {
		lines.push("", "## The prober's assessment (at that time)");
		if (assessment.summary) lines.push(assessment.summary);
		for (const strand of assessment.strands) lines.push(`- ${strand.strand}: ${strand.assessment}`);
	} else if (kind === "teach") {
		lines.push("", "## The prober's assessment", "The probe never concluded in that session.");
	}
	const tree = record.tree;
	if (tree && tree.nodes.length > 0) {
		const statuses = derivePlanStatusesLh(tree, record.messages);
		lines.push("", "## Plan map (position derived from that session's checks)");
		for (const node of tree.nodes) {
			lines.push(`- [${derivedNodeStatus(statuses, node.id)}] ${node.id}: ${node.title}${node.summary ? ` — ${node.summary}` : ""}`);
		}
		if (tree.edges.length > 0) lines.push("", "Requires edges (from must be understood before to):", ...tree.edges.map((e) => `- ${e.from} --> ${e.to}`));
		lines.push("", "Visited and current mark where the questions went, not what he mastered: check retention before building on it.");
	} else if (kind === "teach") {
		lines.push("", "## Plan map", "That session never reached a plan.");
	}
	lines.push("", "## Transcript", `${transcriptLines} lines of markdown. Read pages with offset/limit only when the overview leaves a question open.`);
	return lines.join("\n");
}

export function sessionTools(ctx: SessionToolContext): Record<string, AgentTool<any>> {
	return {
		read_session: {
			name: "read_session",
			label: "read_session",
			description:
				"Open a past session the learner attached to this one (listed in <attached_sessions>). Only attached sessions open. " +
				"Call it without offset/limit first: the overview gives that session's assessment, its plan map with how far it got, and the transcript's size — usually enough. " +
				"Read transcript pages (offset/limit, up to 2000 lines or 50KB per call) only for what the overview leaves open. " +
				"What he showed there is evidence from that day, not what he holds now: start from it, and check that it stuck instead of re-probing or re-teaching from zero.",
			parameters: readSessionInput,
			execute: serverExecute("read_session", readSessionInput, async ({ sessionId, offset, limit }): Promise<string> => {
				if (sessionId === ctx.chatId) throw new Error("That is the current session — it is already in your context.");
				const current = ctx.chatStore.getChat(ctx.chatId);
				if (!current || !attachedSessionIds(current.messages).has(sessionId)) {
					throw new Error(`Session "${sessionId}" is not attached to this session. Only sessions the learner attached (see <attached_sessions>) can be read.`);
				}
				const record = ctx.chatStore.getChat(sessionId);
				if (!record) throw new Error(`The attached session "${sessionId}" no longer exists (it may have been deleted).`);
				const markdown = sessionMarkdown(record.messages, { title: record.title, anchors: false });
				if (offset === undefined && limit === undefined) return overview(record, markdown.split("\n").length);
				return readTextSlice(markdown, offset, limit);
			}),
		},
	};
}
