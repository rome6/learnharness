/**
 * ATTACHED SESSIONS (2026-12-05): the learner hands a past session to the
 * current one as context. Same shape as tutor citations (core/citations.ts):
 * an ordinary markdown link inside the learner's plain text, so drafts, the
 * clipboard and the saved record carry it with no separate store.
 *
 *   [REDES · TCP](lh-session://v1/<encoded chat id>)
 *
 * The label is the session's title at attach time (display only — the id is
 * the identity). Nothing is injected: the agent sees the reference and reads
 * the session on its own terms with read_session (src/agent/tools/session.ts),
 * which only opens sessions attached this way in the current transcript.
 */

import { citationsToReadableText, expandCitationsForModel } from "./citations.ts";

const SCHEME = "lh-session:";
const MAX_ID_LENGTH = 512;
const MAX_TITLE_LENGTH = 80;
const FALLBACK_TITLE = "Session";
// Labels never contain brackets, backslashes, quotes or line breaks
// (sessionRefLabel strips them), so one bracket pair delimits them exactly.
const LINK = /\[([^\[\]\\"\r\n]{1,120})\]\((lh-session:\/\/v1\/[^\s)]{1,1600})\)/g;

export interface SessionRef {
	version: 1;
	chatId: string;
	/** The title the learner saw when attaching it (label only). */
	title: string;
}

export interface SessionRefOccurrence {
	ref: SessionRef;
	/** The exact link text in the source string. */
	source: string;
	start: number;
	end: number;
}

/** A title made safe for the link label: one line, no delimiters, capped. */
export function sessionRefLabel(title: string): string {
	const clean = title.replace(/[\[\]\\"]/g, " ").replace(/\s+/g, " ").trim();
	const capped = clean.length > MAX_TITLE_LENGTH ? `${clean.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…` : clean;
	return capped || FALLBACK_TITLE;
}

/** encodeURIComponent leaves !'()* alone; escape them so ")" can never end the link. */
function encodePart(value: string): string {
	return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function serializeSessionRef(chatId: string, title: string): string {
	if (chatId.length === 0 || chatId.length > MAX_ID_LENGTH) throw new TypeError("Expected a session id");
	return `[${sessionRefLabel(title)}](lh-session://v1/${encodePart(chatId)})`;
}

/** Strict: anything unexpected returns null and the link stays ordinary text. */
export function parseSessionRefHref(href: string): string | null {
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		return null;
	}
	if (url.protocol !== SCHEME || url.host !== "v1" || url.username || url.password || url.port || url.hash || url.search) return null;
	const parts = url.pathname.split("/").slice(1);
	if (parts.length !== 1) return null;
	let chatId: string;
	try {
		chatId = decodeURIComponent(parts[0]!);
	} catch {
		return null;
	}
	return chatId.length > 0 && chatId.length <= MAX_ID_LENGTH ? chatId : null;
}

export function collectSessionRefs(text: string): SessionRefOccurrence[] {
	const found: SessionRefOccurrence[] = [];
	for (const match of text.matchAll(LINK)) {
		const chatId = parseSessionRefHref(match[2]!);
		if (chatId) found.push({ ref: { version: 1, chatId, title: match[1]! }, source: match[0], start: match.index!, end: match.index! + match[0].length });
	}
	return found;
}

// ─── what the models and documents see ──────────────────────────────────────

const DESCRIPTION =
	"The learner attached these past sessions as context for this one. Each title is only a label. When the read_session tool is available, open a session with it by passing its sessionId. Each id identifies its inline reference above.";

/** Keep titles from closing the block they sit in. */
function escapeJson(json: string): string {
	return json.replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

/** The wire form: [attached-session-N] markers inline, one delimited JSON block after. */
export function expandSessionRefsForModel(text: string): string {
	const found = collectSessionRefs(text);
	if (found.length === 0) return text;
	const ids = new Map<string, string>();
	const entries: Array<{ id: string; sessionId: string; title: string }> = [];
	let out = "";
	let cursor = 0;
	for (const occurrence of found) {
		let id = ids.get(occurrence.ref.chatId);
		if (!id) {
			id = `attached-session-${ids.size + 1}`;
			ids.set(occurrence.ref.chatId, id);
			entries.push({ id, sessionId: occurrence.ref.chatId, title: occurrence.ref.title });
		}
		out += `${text.slice(cursor, occurrence.start)}[${id}]`;
		cursor = occurrence.end;
	}
	out += text.slice(cursor);
	return `${out}\n\n<attached_sessions>\n${DESCRIPTION}\n${escapeJson(JSON.stringify(entries, null, 2))}\n</attached_sessions>`;
}

/** The document form (compaction summary input, session markdown). The id
 *  stays so a compacted transcript can still open the session. */
export function sessionRefsToReadableText(text: string): string {
	let out = "";
	let cursor = 0;
	for (const occurrence of collectSessionRefs(text)) {
		out += `${text.slice(cursor, occurrence.start)}[Attached session: ${occurrence.ref.title} (sessionId: ${occurrence.ref.chatId})]`;
		cursor = occurrence.end;
	}
	return out + text.slice(cursor);
}

/** The title form (a new session's name from its first message): the label. */
export function sessionRefsToTitleText(text: string): string {
	let out = "";
	let cursor = 0;
	for (const occurrence of collectSessionRefs(text)) {
		out += text.slice(cursor, occurrence.start) + occurrence.ref.title;
		cursor = occurrence.end;
	}
	return out + text.slice(cursor);
}

// ─── both learner link kinds at once ────────────────────────────────────────

/** Learner links (tutor citations, attached sessions) in their wire form. */
export function expandLearnerLinksForModel(text: string): string {
	return expandSessionRefsForModel(expandCitationsForModel(text));
}

/** Learner links (tutor citations, attached sessions) in their document form. */
export function learnerLinksToReadableText(text: string): string {
	return sessionRefsToReadableText(citationsToReadableText(text));
}
