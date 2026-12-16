import type {
  MasteryMap,
  QuestionMasteryRecord,
  QuizQuestion,
  QuizTopic,
} from "../types/quiz.ts";

const OPTION_ORDER_LOCK_REGEX =
  /(cả\s*(hai|2|ba|3|bốn|4)?\s*(đều|a|b|c|phương án|đáp án|ý|câu|trường hợp|trên))|(tất cả\s*(đều|các)?\s*(đúng|sai|trên|phương án|đáp án|ý))|(đều\s+(đúng|sai)\b)|(không có\s*(phương án|đáp án|ý)\s*nào)|(a\s*và\s*b|b\s*và\s*c|a\s*và\s*c|a,\s*b,\s*c)|((hình|phương án|đáp án)\s*[abcd]\b)/i;

const SINGLE_LETTER_OPTION_REGEX = /^([A-D]|Hình\s*[a-d]|[0-9]+\s*(và|,)\s*[0-9]+)$/i;

/**
 * Determine whether option order must be preserved for a question
 * (e.g., "Cả A và B", "Tất cả đều đúng", diagram letter options A/B/C/D, or explicit lock).
 */
export function shouldLockOptionOrder(question: QuizQuestion): boolean {
  if (question.lockOptionOrder) return true;
  if (!question.options || question.options.length <= 1) return true;

  return question.options.some((opt) => {
    const trimmed = opt.trim();
    return OPTION_ORDER_LOCK_REGEX.test(trimmed) || SINGLE_LETTER_OPTION_REGEX.test(trimmed);
  });
}

/**
 * Fisher-Yates shuffle on option indices so duplicate strings never mis-map correctIndex,
 * while automatically keeping order intact for coupled/lettered options.
 */
export function shuffleQuestionOptionsSafe(question: QuizQuestion): QuizQuestion {
  const options = [...question.options];
  if (shouldLockOptionOrder(question)) {
    const idx = Math.max(0, Math.min(question.correctIndex, options.length - 1));
    return {
      ...question,
      options,
      correctIndex: idx,
      correctAnswer: options[idx] ?? question.correctAnswer,
      correctAnswerLetter: String.fromCharCode(65 + idx),
    };
  }

  const indices = options.map((_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const shuffledOptions = indices.map((origIdx) => options[origIdx]);
  const newCorrectIndex = Math.max(0, indices.indexOf(question.correctIndex));

  return {
    ...question,
    options: shuffledOptions,
    correctIndex: newCorrectIndex,
    correctAnswer: shuffledOptions[newCorrectIndex] ?? question.correctAnswer,
    correctAnswerLetter: String.fromCharCode(65 + newCorrectIndex),
  };
}

/**
 * Compute SRS review interval in ms from a QuestionMasteryRecord.
 */
export function getReviewIntervalMs(rec: QuestionMasteryRecord): number {
  if (rec.correctStreak <= 0) {
    return 10 * 60 * 1000; // 10 minutes
  }
  if (rec.correctStreak === 1) {
    return 12 * 60 * 60 * 1000; // 12 hours
  }
  if (rec.correctStreak === 2) {
    return 36 * 60 * 60 * 1000; // 36 hours
  }
  const rawHours = 48 * Math.pow(2.0, rec.correctStreak - 2);
  const cappedHours = Math.min(30 * 24, rawHours);
  return Math.round(cappedHours * 60 * 60 * 1000);
}

export function isDueForReview(rec: QuestionMasteryRecord, nowMs: number = Date.now()): boolean {
  return rec.lastSeenAt + getReviewIntervalMs(rec) <= nowMs;
}

/**
 * Update mastery record after answering a question.
 */
export function updateMasteryRecord(
  prev: QuestionMasteryRecord | undefined,
  isCorrect: boolean,
  nowMs: number = Date.now()
): QuestionMasteryRecord {
  const correctCount = (prev?.correctCount ?? 0) + (isCorrect ? 1 : 0);
  const wrongCount = (prev?.wrongCount ?? 0) + (isCorrect ? 0 : 1);
  const correctStreak = isCorrect ? (prev?.correctStreak ?? 0) + 1 : 0;

  return {
    correctStreak,
    correctCount,
    wrongCount,
    lastSeenAt: nowMs,
  };
}

export interface MasteryStats {
  total: number;
  unseen: number;
  learning: number;
  mastered: number;
  dueForReview: number;
  masteryPercent: number;
  progressPercent: number;
}

/**
 * Aggregate mastery state across a question pool.
 */
export function computeMasteryStats(
  questions: QuizQuestion[],
  masteryMap: MasteryMap,
  nowMs: number = Date.now()
): MasteryStats {
  const total = questions.length;
  let unseen = 0;
  let learning = 0;
  let mastered = 0;
  let dueForReview = 0;

  for (const q of questions) {
    const rec = masteryMap[q.id];
    const attempts = rec ? rec.correctCount + rec.wrongCount : 0;
    if (!rec || attempts === 0) {
      unseen++;
      continue;
    }

    const accuracy = rec.correctCount / attempts;
    if (rec.correctStreak >= 2 && accuracy >= 0.75) {
      mastered++;
    } else {
      learning++;
    }

    if (isDueForReview(rec, nowMs)) {
      dueForReview++;
    }
  }

  const masteryPercent = total > 0 ? Math.round((mastered / total) * 100) : 0;
  const progressPercent = total > 0 ? Math.round(((mastered + learning * 0.4) / total) * 100) : 0;

  return {
    total,
    unseen,
    learning,
    mastered,
    dueForReview,
    masteryPercent,
    progressPercent,
  };
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Select questions for Smart Adaptive mode:
 * Priority 1: Weak / mistakes / correctStreak === 0 after being attempted
 * Priority 2: Due for SRS review
 * Priority 3: Unseen questions
 * Priority 4: Recently mastered (lowest streak first)
 */
export function selectSmartQuestions(
  pool: QuizQuestion[],
  masteryMap: MasteryMap,
  mistakes: number[],
  limit: number,
  nowMs: number = Date.now()
): QuizQuestion[] {
  if (pool.length === 0 || limit <= 0) return [];

  const mistakeSet = new Set(mistakes);
  const tier1Weak: QuizQuestion[] = [];
  const tier2Due: QuizQuestion[] = [];
  const tier3Unseen: QuizQuestion[] = [];
  const tier4Review: Array<{ q: QuizQuestion; streak: number; lastSeenAt: number }> = [];

  for (const q of pool) {
    const rec = masteryMap[q.id];
    const attempts = rec ? rec.correctCount + rec.wrongCount : 0;
    const isWeak = mistakeSet.has(q.id) || (rec !== undefined && attempts > 0 && rec.correctStreak === 0);

    if (isWeak) {
      tier1Weak.push(q);
    } else if (!rec || attempts === 0) {
      tier3Unseen.push(q);
    } else if (isDueForReview(rec, nowMs)) {
      tier2Due.push(q);
    } else {
      tier4Review.push({ q, streak: rec.correctStreak, lastSeenAt: rec.lastSeenAt });
    }
  }

  tier4Review.sort((a, b) => a.streak - b.streak || a.lastSeenAt - b.lastSeenAt);

  const ordered = [
    ...shuffleArray(tier1Weak),
    ...shuffleArray(tier2Due),
    ...shuffleArray(tier3Unseen),
    ...tier4Review.map((item) => item.q),
  ];

  return ordered.slice(0, Math.min(limit, ordered.length));
}

export interface ChapterBreakdownItem {
  chapterId: string;
  chapterTitle: string;
  total: number;
  correct: number;
  wrong: number;
  accuracy: number;
}

/**
 * Group completed session questions by chapterId and sort weakest first.
 */
export function computeChapterBreakdown(
  questions: QuizQuestion[],
  userAnswers: Record<number, number>,
  topics: QuizTopic[]
): ChapterBreakdownItem[] {
  const topicMap = new Map<string, string>();
  for (const t of topics) {
    topicMap.set(t.id, t.title);
  }

  const buckets = new Map<string, { title: string; total: number; correct: number; wrong: number }>();

  for (const q of questions) {
    const key = q.chapterId || "other";
    const fallbackTitle = q.chapterTitle || topicMap.get(key) || key;
    const bucket = buckets.get(key) ?? {
      title: topicMap.get(key) || fallbackTitle,
      total: 0,
      correct: 0,
      wrong: 0,
    };
    bucket.total++;
    if (userAnswers[q.id] === q.correctIndex) {
      bucket.correct++;
    } else {
      bucket.wrong++;
    }
    buckets.set(key, bucket);
  }

  const items: ChapterBreakdownItem[] = [];
  for (const [chapterId, stats] of buckets.entries()) {
    items.push({
      chapterId,
      chapterTitle: stats.title,
      total: stats.total,
      correct: stats.correct,
      wrong: stats.wrong,
      accuracy: stats.total > 0 ? Math.round((stats.correct / stats.total) * 100) : 0,
    });
  }

  return items.sort((a, b) => a.accuracy - b.accuracy || b.wrong - a.wrong);
}
