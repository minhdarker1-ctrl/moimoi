import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { MasteryMap, QuizQuestion, QuizTopic } from "../types/quiz.ts";
import {
  computeChapterBreakdown,
  computeMasteryStats,
  getReviewIntervalMs,
  selectSmartQuestions,
  shouldLockOptionOrder,
  shuffleQuestionOptionsSafe,
  updateMasteryRecord,
} from "./smartQuizUtils.ts";

function makeQuestion(overrides: Partial<QuizQuestion> = {}): QuizQuestion {
  const options = overrides.options ?? ["Phương án 1", "Phương án 2", "Phương án 3", "Phương án 4"];
  const correctIndex = overrides.correctIndex ?? 1;
  return {
    id: 1,
    chapterId: "cstm2_ch1",
    chapterTitle: "Chương 1: Truyền Động Đai (Lý Thuyết)",
    question: "Câu hỏi mẫu?",
    options,
    correctIndex,
    correctAnswer: options[correctIndex] ?? "",
    correctAnswerLetter: String.fromCharCode(65 + correctIndex),
    explanation: "Giải thích mẫu",
    ...overrides,
  };
}

test("shouldLockOptionOrder khóa xáo trộn với phương án phụ thuộc thứ tự hoặc ký hiệu A/B/C/D", () => {
  assert.equal(
    shouldLockOptionOrder(makeQuestion({ options: ["Đai dẹt", "Đai thang", "Cả A và B đều đúng", "Đai tròn"] })),
    true
  );
  assert.equal(
    shouldLockOptionOrder(makeQuestion({ options: ["Tăng ma sát", "Giảm lực căng", "Tất cả đều đúng", "Không có ý đúng"] })),
    true
  );
  assert.equal(
    shouldLockOptionOrder(makeQuestion({ options: ["A", "B", "C", "D"] })),
    true
  );
  assert.equal(
    shouldLockOptionOrder(makeQuestion({ lockOptionOrder: true })),
    true
  );
  assert.equal(
    shouldLockOptionOrder(makeQuestion({ options: ["120°", "150°", "90°", "180°"] })),
    false
  );
});

test("shuffleQuestionOptionsSafe giữ nguyên correctIndex chính xác ngay cả khi có chuỗi phương án trùng nhau", () => {
  const locked = makeQuestion({
    options: ["Ý 1", "Ý 2", "Cả hai ý trên", "Không ý nào"],
    correctIndex: 2,
  });
  const lockedOut = shuffleQuestionOptionsSafe(locked);
  assert.deepEqual(lockedOut.options, locked.options);
  assert.equal(lockedOut.correctIndex, 2);
  assert.equal(lockedOut.correctAnswerLetter, "C");

  const dupQuestion = makeQuestion({
    options: ["Trùng", "Khác 1", "Trùng", "Khác 2"],
    correctIndex: 2,
  });
  for (let i = 0; i < 20; i++) {
    const shuffled = shuffleQuestionOptionsSafe(dupQuestion);
    assert.equal(shuffled.options[shuffled.correctIndex], "Trùng");
    assert.equal(shuffled.correctAnswerLetter, String.fromCharCode(65 + shuffled.correctIndex));
    assert.equal(shuffled.options.length, 4);
  }
});

test("updateMasteryRecord cập nhật SRS interval và computeMasteryStats tính đúng mastered/learning/unseen", () => {
  const t0 = 1_700_000_000_000;
  const r1 = updateMasteryRecord(undefined, true, t0);
  assert.equal(r1.correctCount, 1);
  assert.equal(r1.correctStreak, 1);
  assert.equal(getReviewIntervalMs(r1), 12 * 3600 * 1000);

  const r2 = updateMasteryRecord(r1, true, t0 + 1000);
  assert.equal(r2.correctStreak, 2);
  assert.equal(getReviewIntervalMs(r2), 36 * 3600 * 1000);

  const rWrong = updateMasteryRecord(r2, false, t0 + 2000);
  assert.equal(rWrong.correctStreak, 0);
  assert.equal(rWrong.wrongCount, 1);
  assert.equal(getReviewIntervalMs(rWrong), 10 * 60 * 1000);

  const pool = [
    makeQuestion({ id: 1 }),
    makeQuestion({ id: 2 }),
    makeQuestion({ id: 3 }),
  ];
  const map: MasteryMap = {
    1: r2, // mastered (streak >= 2, accuracy 1.0)
    2: rWrong, // learning (streak 0)
  };
  const stats = computeMasteryStats(pool, map, t0 + 15 * 60 * 1000);
  assert.equal(stats.total, 3);
  assert.equal(stats.mastered, 1);
  assert.equal(stats.learning, 1);
  assert.equal(stats.unseen, 1);
  assert.equal(stats.dueForReview, 1);
});

test("selectSmartQuestions ưu tiên câu sai -> đến hạn ôn -> câu chưa làm -> câu đã thuộc", () => {
  const now = 1_700_000_000_000;
  const pool = [
    makeQuestion({ id: 1 }), // mastered & not due
    makeQuestion({ id: 2 }), // unseen
    makeQuestion({ id: 3 }), // due (streak 2, interval 36h, lastSeenAt 40h ago)
    makeQuestion({ id: 4 }), // weak / mistake
  ];
  const masteryMap: MasteryMap = {
    1: { correctStreak: 3, correctCount: 3, wrongCount: 0, lastSeenAt: now - 1000 },
    3: { correctStreak: 2, correctCount: 2, wrongCount: 0, lastSeenAt: now - 40 * 3600 * 1000 },
    4: { correctStreak: 0, correctCount: 0, wrongCount: 1, lastSeenAt: now - 5000 },
  };

  const selected = selectSmartQuestions(pool, masteryMap, [4], 4, now);
  assert.deepEqual(
    selected.map((q) => q.id),
    [4, 3, 2, 1]
  );
});

test("computeChapterBreakdown gom nhóm theo chương và xếp chương yếu nhất lên đầu", () => {
  const topics: QuizTopic[] = [
    { id: "cstm2_ch1", title: "Chương 1", desc: "", icon: "", badge: "", count: 2 },
    { id: "cstm2_ch2", title: "Chương 2", desc: "", icon: "", badge: "", count: 1 },
  ];
  const qs = [
    makeQuestion({ id: 1, chapterId: "cstm2_ch1", correctIndex: 0 }),
    makeQuestion({ id: 2, chapterId: "cstm2_ch1", correctIndex: 0 }),
    makeQuestion({ id: 3, chapterId: "cstm2_ch2", correctIndex: 1 }),
  ];
  const answers = { 1: 0, 2: 0, 3: 0 };
  const breakdown = computeChapterBreakdown(qs, answers, topics);
  assert.equal(breakdown[0].chapterId, "cstm2_ch2");
  assert.equal(breakdown[0].accuracy, 0);
  assert.equal(breakdown[1].chapterId, "cstm2_ch1");
  assert.equal(breakdown[1].accuracy, 100);
});

test("Ngân hàng CSTM2 EPU 2025 có đủ 258 câu hỏi và tất cả ảnh SVG/PNG đều tồn tại trong public/", () => {
  const bankPath = path.resolve(process.cwd(), "src/data/cstm2QuizBank.ts");
  const content = fs.readFileSync(bankPath, "utf8");

  const qMatches = [...content.matchAll(/\bq\(\s*(\d+)\s*,/g)].map((m) => Number(m[1]));
  assert.equal(qMatches.length, 258, `Kỳ vọng 258 câu hỏi trong cstm2QuizBank.ts, thực tế ${qMatches.length}`);
  assert.equal(new Set(qMatches).size, 258, "ID các câu hỏi trong cstm2QuizBank.ts không được trùng nhau");

  const imgRegex = /imageUrl:\s*"(\/quiz\/cstm2\/[^"]+)"/g;
  const referencedImages = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(content)) !== null) {
    referencedImages.add(match[1]);
  }
  assert.ok(referencedImages.size >= 26, `Phải tham chiếu tối thiểu 26 file ảnh/SVG minh họa, thực tế ${referencedImages.size}`);

  for (const relUrl of referencedImages) {
    const filePath = path.resolve(process.cwd(), "public", relUrl.replace(/^\//, ""));
    assert.ok(fs.existsSync(filePath), `Thiếu file minh họa: ${relUrl}`);
    if (relUrl.endsWith(".svg")) {
      const svgBody = fs.readFileSync(filePath, "utf8");
      assert.ok(svgBody.includes("<svg"), `File ${relUrl} không phải SVG hợp lệ`);
    } else if (relUrl.endsWith(".png")) {
      const buf = fs.readFileSync(filePath);
      assert.ok(buf.length > 1000 && buf[0] === 0x89 && buf[1] === 0x50, `File ${relUrl} không phải PNG hợp lệ`);
    }
  }
});
