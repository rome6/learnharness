import React, { Fragment } from "react";
import {
	File,
	FileArchive,
	FileAudio,
	FileCode,
	FileImage,
	FileSpreadsheet,
	FileText,
	FileVideo,
	Folder,
	History,
} from "lucide-react";
import { filePathLabel, isDirectoryReference, parseComposerTokens, type SessionRef } from "@/src/core";
import { CitationChip } from "./citation-chip";

function fileIcon(label: string) {
	const extension = label.split(".").at(-1)?.toLowerCase();
	if (/^(png|jpe?g|gif|webp|svg|bmp|tiff?|avif|heic)$/.test(extension ?? "")) return FileImage;
	if (/^(mp3|wav|ogg|flac|m4a|aac)$/.test(extension ?? "")) return FileAudio;
	if (/^(mp4|mov|webm|mkv|avi)$/.test(extension ?? "")) return FileVideo;
	if (/^(zip|gz|tar|bz2|xz|7z|rar)$/.test(extension ?? "")) return FileArchive;
	if (/^(csv|tsv|xlsx?|ods)$/.test(extension ?? "")) return FileSpreadsheet;
	if (/^(js|jsx|ts|tsx|py|rb|rs|go|c|cpp|h|java|json|html|css|sh|yaml|yml)$/.test(extension ?? "")) return FileCode;
	if (/^(pdf|txt|md|mdx|rtf|docx?|odt|tex|epub)$/.test(extension ?? "")) return FileText;
	return File;
}

export interface FilePathChipProps {
	path: string;
	/** Editors can make the chip atomic; transcript renderers can omit this. */
	contentEditable?: false;
	className?: string;
}

/** Pure presentation: no links, open actions, HTML injection or path probing. */
export function FilePathChip({ path, contentEditable, className }: FilePathChipProps) {
	const label = filePathLabel(path);
	const Icon = isDirectoryReference(path) ? Folder : fileIcon(label);
	return (
		<span
			role="img"
			aria-label={path}
			title={path}
			contentEditable={contentEditable}
			className={`inline-flex max-w-full items-center gap-1 rounded border bg-muted/50 px-1.5 py-0.5 align-middle text-sm${className ? ` ${className}` : ""}`}
		>
			<Icon aria-hidden="true" className="size-3.5 shrink-0" />
			<span className="min-w-0 truncate">{label}</span>
		</span>
	);
}

export interface SessionChipProps {
	session: SessionRef;
	/** Editors make the chip atomic; transcript chips link to the session. */
	contentEditable?: false;
	variant: "composer" | "transcript";
}

/** An attached past session (core/session-refs.ts): its title at attach
 *  time. In the transcript it opens that session; in the composer it is
 *  an atomic, inert label. */
export function SessionChip({ session, contentEditable, variant }: SessionChipProps) {
	const className = "inline-flex max-w-[16em] items-center gap-1 rounded border bg-muted/50 px-1.5 py-0.5 align-middle text-sm";
	const body = <>
		<History aria-hidden="true" className="size-3.5 shrink-0" />
		<span className="min-w-0 truncate">{session.title}</span>
	</>;
	if (variant === "transcript") {
		return (
			<a data-testid="session-chip" href={`/chat/${encodeURIComponent(session.chatId)}`} title={`Attached session: ${session.title}`}
				className={`${className} hover:bg-accent`}>{body}</a>
		);
	}
	return (
		<span data-testid="session-chip" role="img" aria-label={`Attached session: ${session.title}`} title={`Attached session: ${session.title}`}
			contentEditable={contentEditable} className={className}>{body}</span>
	);
}

/** Ordinary learner text stays ordinary text; only quoted paths, tutor
 *  citations and attached sessions become chips. */
export function PathText({ text }: { text: string }) {
	return (
		<>
			{parseComposerTokens(text).map((part) => (
				<Fragment key={part.start}>
					{part.kind === "path" ? <FilePathChip path={part.path} />
						: part.kind === "citation" ? <CitationChip citation={part.citation} variant="transcript" />
						: part.kind === "session" ? <SessionChip session={part.session} variant="transcript" />
						: part.text}
				</Fragment>
			))}
		</>
	);
}
