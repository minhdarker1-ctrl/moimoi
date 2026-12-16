export interface QuizOption {
  id: string; // "A", "B", "C", "D"
  text: string;
}

export interface QuizQuestion {
  id: number;
  chapterId: string;
  chapterTitle: string;
  question: string;
  options: string[];
  correctIndex: number; // 0, 1, 2, 3
  correctAnswer: string;
  correctAnswerLetter: string; // "A", "B", "C", "D"
  explanation?: string;
  hint?: string;
  difficulty?: "easy" | "medium" | "hard";
  imageUrl?: string;
  imageAlt?: string;
  imageCaption?: string;
  isCalculation?: boolean;
  lockOptionOrder?: boolean;
}

export interface QuizTopic {
  id: string;
  title: string;
  desc: string;
  icon: string;
  badge: string;
  count: number;
}

export type QuizMode = "smart" | "practice" | "exam" | "mistakes" | "flashcard";

export interface QuestionMasteryRecord {
  correctStreak: number;
  correctCount: number;
  wrongCount: number;
  lastSeenAt: number;
}

export type MasteryMap = Record<number, QuestionMasteryRecord>;

export interface FormulaCheatItem {
  label: string;
  formula: string;
  note?: string;
}

export interface FormulaCheatGroup {
  id: string;
  title: string;
  icon: string;
  items: FormulaCheatItem[];
}

export interface QuizCourse {
  id: "cstm2" | "cnkl";
  title: string;
  shortTitle: string;
  subtitle: string;
  badge: string;
  icon: string;
  topics: QuizTopic[];
  questions: QuizQuestion[];
  cheatSheet?: FormulaCheatGroup[];
}

export interface QuizResult {
  totalQuestions: number;
  correctCount: number;
  wrongCount: number;
  scorePercentage: number;
  timeSpentSeconds: number;
  wrongQuestionIds: number[];
  completedAt: string;
}

export interface UserAnswerRecord {
  questionId: number;
  selectedOptionIndex: number | null;
  isCorrect: boolean;
  timeSpentMs?: number;
}
