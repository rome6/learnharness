import { collectCitations, type TutorCitation } from "./citations.ts";
import { parseFilePaths } from "./file-paths.ts";
import { collectSessionRefs, type SessionRef } from "./session-refs.ts";

/** A lossless projection of learner text into the composer's atomic tokens:
 *  quoted file paths, tutor citations and attached sessions. A link wins
 *  over anything that looks like a path inside it. */
export type ComposerToken =
	| { kind: "text"; text: string; start: number; end: number }
	| { kind: "path"; text: string; path: string; start: number; end: number }
	| { kind: "citation"; text: string; citation: TutorCitation; start: number; end: number }
	| { kind: "session"; text: string; session: SessionRef; start: number; end: number };

type LinkToken = Extract<ComposerToken, { kind: "citation" | "session" }>;

export function parseComposerTokens(text: string): ComposerToken[] {
	const tokens: ComposerToken[] = [];
	let cursor = 0;
	const gap = (end: number) => {
		if (end <= cursor) return;
		for (const part of parseFilePaths(text.slice(cursor, end))) {
			tokens.push({ ...part, start: part.start + cursor, end: part.end + cursor });
		}
	};
	const links: LinkToken[] = [
		...collectCitations(text).map((o): LinkToken => ({ kind: "citation", text: o.source, citation: o.citation, start: o.start, end: o.end })),
		...collectSessionRefs(text).map((o): LinkToken => ({ kind: "session", text: o.source, session: o.ref, start: o.start, end: o.end })),
	].sort((a, b) => a.start - b.start);
	for (const link of links) {
		if (link.start < cursor) continue; // the two link grammars never overlap; stay lossless if they ever do
		gap(link.start);
		tokens.push(link);
		cursor = link.end;
	}
	gap(text.length);
	return tokens;
}
