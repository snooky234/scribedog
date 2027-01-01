import { describe, expect, it } from "vitest";

import { containsAiText, fingerprintAiText, GUARANTEED_MATCH_LENGTH } from "./aiProvenance";

const AI_TEXT =
  "The cache keeps every parsed note in memory until the folder is closed. Entries are replaced " +
  "when the file changes on disk, and the oldest ones are dropped once the limit is reached.";
const OWN_TEXT =
  "Our meeting starts at nine. Please bring the printed agenda and the list of open questions from last week.";

function contains(text: string, aiText = AI_TEXT, previous = ""): boolean {
  return containsAiText(text, new Set(fingerprintAiText(aiText, previous)));
}

describe("aiProvenance", () => {
  it("finds accepted text inside a longer note and leaves other notes alone", () => {
    expect(contains(`# Notes\n\n${OWN_TEXT}\n\n${AI_TEXT}\n`)).toBe(true);
    expect(contains(OWN_TEXT)).toBe(false);
    expect(contains("")).toBe(false);
  });

  it("ignores formatting, case and line breaks", () => {
    const reformatted = AI_TEXT.toUpperCase().replace("PARSED NOTE", "**PARSED\n> NOTE**").replace(/, /g, " - ");

    expect(contains(reformatted)).toBe(true);
  });

  it("finds every unchanged run of the guaranteed length, wherever it was cut from", () => {
    const letters = AI_TEXT.replace(/[^a-z]/gi, "");

    for (let start = 0; start + GUARANTEED_MATCH_LENGTH <= letters.length; start += 1) {
      expect(contains(`12 ${letters.slice(start, start + GUARANTEED_MATCH_LENGTH)} 34`)).toBe(true);
    }
  });

  it("does not claim wording the user had already written", () => {
    expect(fingerprintAiText(OWN_TEXT, `Intro. ${OWN_TEXT}`)).toEqual([]);

    const extended = `${OWN_TEXT} ${AI_TEXT}`;
    expect(contains(OWN_TEXT, extended, OWN_TEXT)).toBe(false);
    expect(contains(extended, extended, OWN_TEXT)).toBe(true);
  });

  it("does not claim a sentence for one corrected word or a reminder set on it", () => {
    const corrected = OWN_TEXT.replace("printed", "updated");
    const reminded = `${OWN_TEXT} <!-- reminder: 2026-10-30 09:00 "Chapter three has to be rewritten first" -->`;

    expect(fingerprintAiText(corrected, OWN_TEXT)).toEqual([]);
    expect(fingerprintAiText(reminded, OWN_TEXT)).toEqual([]);
  });

  it("works for languages without spaces between words", () => {
    const japanese =
      "このアプリはフォルダーを閉じるまで、読み込んだすべてのノートをメモリーに保存します。ファイルが変更されると、新しい内容に置き換えられます。";

    expect(contains(`メモ\n\n${japanese}`, japanese)).toBe(true);
    expect(contains("明日の会議は九時に始まります。資料を印刷して、先週の質問のリストと一緒に持ってきてください。", japanese)).toBe(false);
  });

  it("does not track text too short to recognize", () => {
    expect(fingerprintAiText("A short title")).toEqual([]);
  });

  it("stores hashes, never the text", () => {
    const fingerprints = fingerprintAiText(AI_TEXT);

    expect(fingerprints.length).toBeGreaterThan(5);
    expect(fingerprints.every((entry) => /^[0-9a-z]{1,11}$/.test(entry))).toBe(true);
  });
});
