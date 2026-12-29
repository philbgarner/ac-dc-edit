/** NPC talks: the open line as the host sees it, and answering a choice. Pure. */
import type { DialogueFlow, DialogueLine } from "../model/dialogue";
import { leadsTo, splitPages } from "../model/dialogue";
import { fillDialogueText } from "../model/dialogueText";
import type { TokenOp, TokenValue } from "./tokens";

/** How a talk opened: a click, interact while facing the NPC, walking into it, or a choice or continueTalk going on to another line ("jump"). */
export type TalkVia = "click" | "interact" | "bump" | "jump";
/** Why a talk closed: the host (endTalk), a choice ending it, a level change or rebuild, restart, death, a checkpoint restore. */
export type TalkEndReason = "host" | "choice" | "level" | "restart" | "death" | "checkpoint";
export interface TalkChoiceView { index: number; label: string }
/** The open line as the "talk" event carries it (without levelId/turn). */
export interface TalkView {
  npcId: string;
  name: string;
  lineId: string;
  /** The line's pages (at least one: "…" for a line with no text). */
  pages: string[];
  choices: TalkChoiceView[];
  /** The recording of the line, for the host to play: its name, for Game.soundUrl(). Absent when it has none. */
  voice?: string;
  /** Another line follows this one, which has no choices: after its last page call continueTalk(), not endTalk(). */
  continues: boolean;
  /** Where the NPC stands. */
  x: number;
  z: number;
  via: TalkVia;
}
export interface TalkChoiceResult {
  choice: { index: number; label: string; token: { key: string; op: TokenOp; value: TokenValue | null } | null; goto: string | null };
}

/** The line as it is said now: the quest tokens in its text and choices are filled in, before the text is split into pages. */
export function talkView(
  npc: { id: string; name: string; x: number; z: number }, line: DialogueLine, via: TalkVia, getToken: (key: string) => TokenValue | undefined, continues = false,
): TalkView {
  const pages = splitPages(fillDialogueText(line.pages, getToken));
  return {
    npcId: npc.id, name: npc.name, lineId: line.id,
    pages: pages.length ? pages : ["…"],
    choices: line.choices.map((c, index) => ({ index, label: fillDialogueText(c.label, getToken).trim() || "…" })),
    ...(line.voice ? { voice: line.voice } : {}),
    continues, x: npc.x, z: npc.z, via,
  };
}

/** The line that follows `line` without a choice, through any branches (its condition and `once` are ignored); null when it has choices, or the talk ends with it. */
export function nextLine(flow: Pick<DialogueFlow, "lines" | "branches">, line: DialogueLine, getToken: (key: string) => TokenValue | undefined): DialogueLine | null {
  return line.choices.length === 0 ? leadsTo(flow, line.next, getToken) : null;
}

/** Choice `index` of `line`: what it does. null for a bad index. The line to show next is `leadsTo` its goto, once its token change is made: a branch may ask for that token. */
export function answerChoice(line: DialogueLine, index: number): TalkChoiceResult | null {
  if (!Number.isInteger(index) || index < 0 || index >= line.choices.length) return null;
  const c = line.choices[index];
  return {
    choice: { index, label: c.label, token: c.token ? { ...c.token } : null, goto: c.goto },
  };
}
