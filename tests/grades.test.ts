import { expect, it } from "vitest";
import { gradeHints } from "../src/react-app/grades";

it("申告ボタンには復習までの正確な日数を表示する", () => {
  expect(gradeHints(0)).toEqual({
    failed: "解けず ・ 30日後",
    hard: "苦戦 ・ 30日後",
    easy: "余裕 ・ 90日後",
    trivial: "簡単すぎ",
  });
  expect(gradeHints(1)).toMatchObject({
    failed: "解けず ・ 30日後",
    hard: "苦戦 ・ 90日後",
    easy: "余裕 ・ 卒業",
  });
});
