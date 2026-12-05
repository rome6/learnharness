import { NewSession } from "@/components/new-session";
import { getChat, readSettingsRecord } from "@/src/server";
import { serializeSessionRef, slotsConfigured } from "@/src/core";

export const dynamic = "force-dynamic";

/**
 * The draft view behind "+ New session" (owner, 2026-09-13): NO session is
 * created until the first message is sent — the view is a sessionless empty
 * chat; on send it creates the chat (title = that message) and redirects to
 * the real page, whose initialPrompt path delivers the message as turn 1.
 * Static segment beats the dynamic [id] route — "new" is never a chat id.
 *
 * The draft's model control binds the STRONG SLOT (the new-session
 * default); the session the first send creates is stamped from it
 * server-side (per-session models, owner 2026-09-28).
 *
 * ?continue=<chat id> ("Continue in new session", 2026-12-05) prefills the
 * draft with that session attached as a chip; an unknown id prefills
 * nothing. Nothing is created until the learner sends.
 */
export default async function NewSessionPage({
	searchParams,
}: {
	searchParams: Promise<{ mode?: string; continue?: string }>;
}) {
	const { mode, continue: continueFrom } = await searchParams;
	const source = continueFrom ? getChat(continueFrom) : null;
	const initialDraft = source ? `${serializeSessionRef(source.id, source.title)} ` : "";
	return (
		<NewSession
			key={source?.id ?? ""}
			initialConfigured={slotsConfigured(readSettingsRecord()?.models)}
			mode={mode === "practice" ? "practice" : "teach"}
			initialDraft={initialDraft}
		/>
	);
}
