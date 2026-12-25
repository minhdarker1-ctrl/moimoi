"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  QuizQuestion,
  QuizMode,
  QuizResult,
  MasteryMap,
} from "@/types/quiz";
import {
  QUIZ_COURSES,
  ALL_QUIZ_TOPICS,
  CSTM2_CHEATSHEET,
} from "@/data/cstm2QuizBank";
import { TTSSettings, TTSSpeed, TTSStatus } from "@/types/tts";
import { quizTTS, DEFAULT_TTS_SETTINGS } from "@/lib/ttsClient";
import {
  computeChapterBreakdown,
  computeMasteryStats,
  selectSmartQuestions,
  shuffleQuestionOptionsSafe,
  updateMasteryRecord,
} from "@/lib/smartQuizUtils";
import QuizImageViewer from "./QuizImageViewer";
import QuizLeaderboardModal from "./QuizLeaderboardModal";
import { LeaderboardSubmitPayload } from "@/types/leaderboard";

let sharedAudioCtx: AudioContext | null = null;

// Helper audio synthesizer (Zero external asset dependencies)
function playSound(type: "correct" | "wrong" | "finish" | "click") {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof window.AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new AudioCtx();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    if (type === "click") {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(480, ctx.currentTime);
      gain.gain.setValueAtTime(0.04, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.06);
    } else if (type === "correct") {
      const now = ctx.currentTime;
      // Pleasant double bell chime
      [523.25, 659.25, 783.99].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + idx * 0.07);
        gain.gain.setValueAtTime(0.08, now + idx * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.3);
      });
    } else if (type === "wrong") {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.linearRampToValueAtTime(160, now + 0.18);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    } else if (type === "finish") {
      const now = ctx.currentTime;
      [440, 554.37, 659.25, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.1);
        gain.gain.setValueAtTime(0.1, now + idx * 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.1 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.1);
        osc.stop(now + idx * 0.1 + 0.36);
      });
    }
  } catch {
    // Audio context not allowed or failed silently
  }
}

function getCourseStorageKeys(courseId: "cstm2" | "cnkl") {
  if (courseId === "cnkl") {
    return {
      bookmarks: "minsr_quiz_bookmarks",
      mistakes: "minsr_quiz_mistakes",
      mastery: "minsr_quiz_cnkl_mastery",
    };
  }
  return {
    bookmarks: "minsr_quiz_cstm2_bookmarks",
    mistakes: "minsr_quiz_cstm2_mistakes",
    mastery: "minsr_quiz_cstm2_mastery",
  };
}

export default function QuizMaster() {
  const [mounted, setMounted] = useState(false);

  // Course & storage states
  const [courseId, setCourseId] = useState<"cstm2" | "cnkl">("cstm2");
  const [bookmarks, setBookmarks] = useState<number[]>([]);
  const [mistakes, setMistakes] = useState<number[]>([]);
  const [masteryMap, setMasteryMap] = useState<MasteryMap>({});
  const [soundEnabled, setSoundEnabled] = useState(true);

  // Config lobby states
  const [selectedTopic, setSelectedTopic] = useState<string>("cstm2_all");
  const [isMixMode, setIsMixMode] = useState<boolean>(false);
  const [mixedTopics, setMixedTopics] = useState<string[]>([]);
  const [mode, setMode] = useState<QuizMode>("smart");
  const [questionCount, setQuestionCount] = useState<number>(20);
  const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(true);
  const [shuffleOptions, setShuffleOptions] = useState<boolean>(false);

  // Hints & Formula Lookup modal states
  const [revealedHints, setRevealedHints] = useState<Record<number, boolean>>({});
  const [showLookupModal, setShowLookupModal] = useState<boolean>(false);
  const [lookupTab, setLookupTab] = useState<"formulas" | "search">("formulas");
  const [lookupQuery, setLookupQuery] = useState<string>("");

  // Playing states
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isFinished, setIsFinished] = useState<boolean>(false);
  const [activeQuestionList, setActiveQuestionList] = useState<QuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [userAnswers, setUserAnswers] = useState<Record<number, number>>({});
  const [revealedQuestions, setRevealedQuestions] = useState<Record<number, boolean>>({});

  // Exam timer states
  const [examSecondsLeft, setExamSecondsLeft] = useState<number>(20 * 60);
  const [examTotalSeconds, setExamTotalSeconds] = useState<number>(20 * 60);

  // Flashcard states
  const [isCardFlipped, setIsCardFlipped] = useState<boolean>(false);

  // Review mode filter on results screen
  const [reviewFilter, setReviewFilter] = useState<"all" | "wrong" | "correct">("all");
  const [showMatrixModal, setShowMatrixModal] = useState<boolean>(false);

  // TTS Google Tiếng Việt States & Timers
  const [ttsSettings, setTtsSettings] = useState<TTSSettings>(DEFAULT_TTS_SETTINGS);
  const [ttsStatus, setTtsStatus] = useState<TTSStatus>("idle");
  const [showTtsModal, setShowTtsModal] = useState<boolean>(false);
  const [ttsToast, setTtsToast] = useState<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ttsNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearFeedbackTimer = useCallback(() => {
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
  }, []);

  // Leaderboard (Bảng Vàng) States
  const [userName, setUserName] = useState<string>("");
  const [showLeaderboardModal, setShowLeaderboardModal] = useState<boolean>(false);
  const [isSubmittingScore, setIsSubmittingScore] = useState<boolean>(false);
  const [submittedRank, setSubmittedRank] = useState<number | null>(null);
  const [submissionMessage, setSubmissionMessage] = useState<string | null>(null);
  const [quizStartTime, setQuizStartTime] = useState<number>(0);
  const [quizEndTime, setQuizEndTime] = useState<number>(0);

  // Load from localStorage
  useEffect(() => {
    setMounted(true);
    try {
      const savedCourse = localStorage.getItem("minsr_quiz_active_course");
      const activeCId: "cstm2" | "cnkl" = savedCourse === "cnkl" ? "cnkl" : "cstm2";
      const keys = getCourseStorageKeys(activeCId);
      const bm = JSON.parse(localStorage.getItem(keys.bookmarks) || "[]");
      const mis = JSON.parse(localStorage.getItem(keys.mistakes) || "[]");
      const mas = JSON.parse(localStorage.getItem(keys.mastery) || "{}");
      const snd = localStorage.getItem("minsr_quiz_sound") !== "false";
      const savedTts = localStorage.getItem("minsr_quiz_tts_settings");
      const savedName = localStorage.getItem("minsr_quiz_user_name") || "";

      setCourseId(activeCId);
      setSelectedTopic(activeCId === "cstm2" ? "cstm2_all" : "all");
      setBookmarks(Array.isArray(bm) ? bm : []);
      setMistakes(Array.isArray(mis) ? mis : []);
      setMasteryMap(mas && typeof mas === "object" ? mas : {});
      setSoundEnabled(snd);
      if (savedName) {
        setUserName(savedName);
      }
      if (savedTts) {
        const parsed = JSON.parse(savedTts);
        setTtsSettings({ ...DEFAULT_TTS_SETTINGS, ...parsed, voice: "google-vi" });
      }
    } catch {}
  }, []);

  // Subscribe to TTS status changes
  useEffect(() => {
    const unsub = quizTTS.subscribeStatus((st) => setTtsStatus(st));
    const handleNotice = (e: Event) => {
      const detail = (e as CustomEvent<{ message: string }>).detail;
      if (detail?.message) {
        setTtsToast(detail.message);
        if (ttsNoticeTimerRef.current) clearTimeout(ttsNoticeTimerRef.current);
        ttsNoticeTimerRef.current = setTimeout(() => setTtsToast(null), 6000);
      }
    };
    window.addEventListener("minsr_tts_notice", handleNotice);

    return () => {
      unsub();
      clearFeedbackTimer();
      if (ttsNoticeTimerRef.current) {
        clearTimeout(ttsNoticeTimerRef.current);
        ttsNoticeTimerRef.current = null;
      }
      quizTTS.stop();
      window.removeEventListener("minsr_tts_notice", handleNotice);
    };
  }, [clearFeedbackTimer]);

  const updateTtsSettings = (partial: Partial<TTSSettings>) => {
    setTtsSettings((prev) => {
      const next = { ...prev, ...partial };
      try {
        localStorage.setItem("minsr_quiz_tts_settings", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Save changes per active course
  const saveBookmarks = (newBm: number[]) => {
    setBookmarks(newBm);
    try {
      const keys = getCourseStorageKeys(courseId);
      localStorage.setItem(keys.bookmarks, JSON.stringify(newBm));
    } catch {}
  };

  const saveMistakes = (newMis: number[]) => {
    setMistakes(newMis);
    try {
      const keys = getCourseStorageKeys(courseId);
      localStorage.setItem(keys.mistakes, JSON.stringify(newMis));
    } catch {}
  };

  const recordAnswerMastery = useCallback(
    (qId: number, isCorrect: boolean) => {
      setMasteryMap((prev) => {
        const next: MasteryMap = {
          ...prev,
          [qId]: updateMasteryRecord(prev[qId], isCorrect),
        };
        try {
          const keys = getCourseStorageKeys(courseId);
          localStorage.setItem(keys.mastery, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [courseId]
  );

  const switchCourse = (nextCourseId: "cstm2" | "cnkl") => {
    if (nextCourseId === courseId) return;
    if (soundEnabled) playSound("click");
    setCourseId(nextCourseId);
    setSelectedTopic(nextCourseId === "cstm2" ? "cstm2_all" : "all");
    setIsMixMode(false);
    setMixedTopics([]);
    try {
      localStorage.setItem("minsr_quiz_active_course", nextCourseId);
      const keys = getCourseStorageKeys(nextCourseId);
      const bm = JSON.parse(localStorage.getItem(keys.bookmarks) || "[]");
      const mis = JSON.parse(localStorage.getItem(keys.mistakes) || "[]");
      const mas = JSON.parse(localStorage.getItem(keys.mastery) || "{}");
      setBookmarks(Array.isArray(bm) ? bm : []);
      setMistakes(Array.isArray(mis) ? mis : []);
      setMasteryMap(mas && typeof mas === "object" ? mas : {});
    } catch {
      setBookmarks([]);
      setMistakes([]);
      setMasteryMap({});
    }
  };

  const handleSaveUserName = (name: string) => {
    setUserName(name);
    try {
      localStorage.setItem("minsr_quiz_user_name", name);
    } catch {}
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      localStorage.setItem("minsr_quiz_sound", String(next));
    } catch {}
    if (next) playSound("click");
  };

  const toggleBookmark = (qId: number) => {
    if (soundEnabled) playSound("click");
    if (bookmarks.includes(qId)) {
      saveBookmarks(bookmarks.filter((id) => id !== qId));
    } else {
      saveBookmarks([...bookmarks, qId]);
    }
  };

  const activeCourse = useMemo(
    () => QUIZ_COURSES.find((c) => c.id === courseId) || QUIZ_COURSES[0],
    [courseId]
  );

  const masteryStats = useMemo(
    () => computeMasteryStats(activeCourse.questions, masteryMap),
    [activeCourse.questions, masteryMap]
  );

  const getQuestionsForTopic = useCallback(
    (topicId: string) => {
      const courseQs = activeCourse.questions;
      if (topicId === "bookmarks") {
        return courseQs.filter((q) => bookmarks.includes(q.id));
      }
      if (topicId === "mistakes") {
        return courseQs.filter((q) => mistakes.includes(q.id));
      }
      if (topicId === "all" || topicId === "cstm2_all") {
        return courseQs;
      }
      if (topicId === "cstm2_visual") {
        return courseQs.filter((q) => Boolean(q.imageUrl));
      }
      if (topicId === "cstm2_calc") {
        return courseQs.filter(
          (q) =>
            Boolean(q.isCalculation) ||
            q.chapterId === "cstm2_ch1_bt" ||
            q.chapterId === "cstm2_ch2_bt" ||
            q.chapterId === "cstm2_ch3_bt" ||
            q.chapterId === "cstm2_ch4_bt" ||
            q.chapterId === "cstm2_ch5_bt"
        );
      }
      return courseQs.filter((q) => q.chapterId === topicId);
    },
    [activeCourse.questions, bookmarks, mistakes]
  );

  // Filter available questions based on single topic or multi-chapter mix
  const availableQuestions = useMemo(() => {
    if (!isMixMode) {
      return getQuestionsForTopic(selectedTopic);
    }
    const dedup = new Map<number, QuizQuestion>();
    for (const tid of mixedTopics) {
      for (const q of getQuestionsForTopic(tid)) {
        if (!dedup.has(q.id)) dedup.set(q.id, q);
      }
    }
    return Array.from(dedup.values());
  }, [isMixMode, mixedTopics, selectedTopic, getQuestionsForTopic]);

  const effectiveQuestionCount =
    availableQuestions.length === 0
      ? 0
      : Math.min(Math.max(1, questionCount), availableQuestions.length);

  // Per-topic mastery & weakness snapshot for spotting weak chapters
  const topicHealthMap = useMemo(() => {
    const map: Record<
      string,
      { total: number; answered: number; accuracyPct: number; mistakeCount: number; mastered: number; isWeak: boolean }
    > = {};
    const mistakeSet = new Set(mistakes);
    for (const topic of activeCourse.topics) {
      const qs = getQuestionsForTopic(topic.id);
      let correctSum = 0;
      let wrongSum = 0;
      let mastered = 0;
      let answered = 0;
      let mistakeCount = 0;
      for (const q of qs) {
        if (mistakeSet.has(q.id)) mistakeCount++;
        const rec = masteryMap[q.id];
        if (rec) {
          const attempts = rec.correctCount + rec.wrongCount;
          if (attempts > 0) {
            answered++;
            correctSum += rec.correctCount;
            wrongSum += rec.wrongCount;
            if (rec.correctStreak >= 2) mastered++;
          }
        }
      }
      const totalAttempts = correctSum + wrongSum;
      const accuracyPct = totalAttempts > 0 ? Math.round((correctSum / totalAttempts) * 100) : 0;
      const isWeak = mistakeCount > 0 || (answered > 0 && accuracyPct < 75);
      map[topic.id] = { total: qs.length, answered, accuracyPct, mistakeCount, mastered, isWeak };
    }
    return map;
  }, [activeCourse.topics, getQuestionsForTopic, masteryMap, mistakes]);

  const individualChapterIds = useMemo(
    () =>
      activeCourse.topics
        .map((t) => t.id)
        .filter((id) => id !== "all" && id !== "cstm2_all" && id !== "cstm2_visual" && id !== "cstm2_calc"),
    [activeCourse.topics]
  );

  const toggleMixMode = () => {
    if (soundEnabled) playSound("click");
    setIsMixMode((prev) => {
      const next = !prev;
      if (next && mixedTopics.length === 0) {
        if (selectedTopic !== "all" && selectedTopic !== "cstm2_all") {
          setMixedTopics([selectedTopic]);
        }
      }
      return next;
    });
  };

  const toggleMixedTopic = (topicId: string) => {
    if (soundEnabled) playSound("click");
    setMixedTopics((prev) =>
      prev.includes(topicId) ? prev.filter((id) => id !== topicId) : [...prev, topicId]
    );
  };

  const handleSelectWeakChapters = () => {
    if (soundEnabled) playSound("click");
    const weakIds = individualChapterIds.filter((id) => topicHealthMap[id]?.isWeak);
    if (weakIds.length > 0) {
      setMixedTopics(weakIds);
      return;
    }
    const unseenIds = individualChapterIds.filter(
      (id) => (topicHealthMap[id]?.mastered || 0) < (topicHealthMap[id]?.total || 0)
    );
    setMixedTopics(unseenIds.length > 0 ? unseenIds : individualChapterIds);
  };

  // Start Quiz
  const startQuiz = useCallback(
    (customQuestions?: QuizQuestion[], overrideMode?: QuizMode) => {
      const effectiveMode = overrideMode || mode;
      let pool = customQuestions ? [...customQuestions] : [...availableQuestions];
      if (pool.length === 0) return;

      const desiredCount =
        questionCount > 0 && questionCount < pool.length
          ? questionCount
          : pool.length;

      if (effectiveMode === "smart" && !customQuestions) {
        pool = selectSmartQuestions(pool, masteryMap, mistakes, desiredCount);
      } else {
        if (shuffleQuestions) {
          for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [pool[i], pool[j]] = [pool[j], pool[i]];
          }
        }
        if (desiredCount < pool.length) {
          pool = pool.slice(0, desiredCount);
        }
      }

      // Safely shuffle options while locking diagram/coupled choices
      if (shuffleOptions) {
        pool = pool.map((q) => shuffleQuestionOptionsSafe(q));
      }

      clearFeedbackTimer();
      quizTTS.stop();
      setActiveQuestionList(pool);
      setCurrentIndex(0);
      setUserAnswers({});
      setRevealedQuestions({});
      setRevealedHints({});
      setIsCardFlipped(false);
      setIsPlaying(true);
      setIsFinished(false);
      setQuizStartTime(Date.now());
      setQuizEndTime(0);
      setSubmittedRank(null);
      setSubmissionMessage(null);

      if (effectiveMode === "exam") {
        const timeNeeded = Math.max(pool.length * 60, 5 * 60); // 1 min/question or min 5 mins
        setExamTotalSeconds(timeNeeded);
        setExamSecondsLeft(timeNeeded);
      }

      if (soundEnabled) playSound("click");
    },
    [
      availableQuestions,
      masteryMap,
      mistakes,
      shuffleQuestions,
      shuffleOptions,
      questionCount,
      mode,
      soundEnabled,
      clearFeedbackTimer,
    ]
  );

  const finishQuizRef = useRef<() => void>(() => {});

  // Timer countdown for Exam Mode (stable interval independent of remaining seconds)
  useEffect(() => {
    if (!isPlaying || isFinished || mode !== "exam") return;
    const timer = setInterval(() => {
      setExamSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setTimeout(() => finishQuizRef.current(), 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isPlaying, isFinished, mode]);

  // Current Question
  const currentQ = activeQuestionList[currentIndex];

  // TTS Play / Stop Triggers
  const togglePlayCurrentQuestion = useCallback(() => {
    if (!currentQ) return;
    clearFeedbackTimer();
    if (ttsStatus === "playing" || ttsStatus === "loading") {
      quizTTS.stop();
    } else {
      quizTTS.speakQuestion(currentQ, ttsSettings.scope, ttsSettings);
    }
  }, [currentQ, ttsStatus, ttsSettings, clearFeedbackTimer]);

  const playExplanationAudio = useCallback(() => {
    if (!currentQ || !currentQ.explanation) return;
    clearFeedbackTimer();
    if (ttsStatus === "playing" || ttsStatus === "loading") {
      quizTTS.stop();
    } else {
      quizTTS.speakExplanation(currentQ.explanation, ttsSettings);
    }
  }, [currentQ, ttsStatus, ttsSettings, clearFeedbackTimer]);

  const handleTestTtsVoice = () => {
    clearFeedbackTimer();
    if (ttsStatus === "playing" || ttsStatus === "loading") {
      quizTTS.stop();
      return;
    }
    quizTTS.speakText(
      "Xin chào, đây là giọng đọc Tiếng Việt của chị Google trên hệ thống trắc nghiệm MinSr.",
      ttsSettings
    );
  };

  // Auto-read question on navigation (if enabled)
  useEffect(() => {
    clearFeedbackTimer();
    if (!isPlaying || isFinished || !currentQ) {
      quizTTS.stop();
      return;
    }

    if (ttsSettings.autoReadQuestion) {
      quizTTS.speakQuestion(currentQ, ttsSettings.scope, ttsSettings);
    } else {
      quizTTS.stop();
    }

    return () => {
      clearFeedbackTimer();
      quizTTS.stop();
    };
  }, [currentIndex, isPlaying, isFinished, ttsSettings.autoReadQuestion, ttsSettings.scope, ttsSettings.speed, clearFeedbackTimer]);

  // Toggle Hint Helper
  const toggleCurrentHint = useCallback(() => {
    if (!currentQ?.hint) return;
    if (soundEnabled) playSound("click");
    setRevealedHints((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }));
  }, [currentQ, soundEnabled]);

  // Select Option Handler
  const handleSelectOption = (optIndex: number) => {
    if (!currentQ || isFinished) return;
    if (optIndex < 0 || optIndex >= currentQ.options.length) return;

    if (mode === "practice" || mode === "smart") {
      // In practice/smart mode, lock once chosen
      if (revealedQuestions[currentQ.id]) return;

      setUserAnswers((prev) => ({ ...prev, [currentQ.id]: optIndex }));
      setRevealedQuestions((prev) => ({ ...prev, [currentQ.id]: true }));

      const isCorrect = optIndex === currentQ.correctIndex;
      recordAnswerMastery(currentQ.id, isCorrect);
      if (isCorrect) {
        if (soundEnabled) playSound("correct");
        // Remove from mistakes if previously wrong
        if (mistakes.includes(currentQ.id)) {
          saveMistakes(mistakes.filter((id) => id !== currentQ.id));
        }
      } else {
        if (soundEnabled) playSound("wrong");
        // Add to mistakes notebook
        if (!mistakes.includes(currentQ.id)) {
          saveMistakes([...mistakes, currentQ.id]);
        }
      }

      // Auto-read feedback & explanation after short chime delay so sounds never overlap
      if (ttsSettings.autoReadExplanation) {
        clearFeedbackTimer();
        quizTTS.stop();
        const qSnapshot = currentQ;
        const sSnapshot = ttsSettings;
        const delayMs = soundEnabled ? 260 : 0;
        feedbackTimerRef.current = setTimeout(() => {
          feedbackTimerRef.current = null;
          quizTTS.speakFeedback(isCorrect, optIndex, qSnapshot, sSnapshot);
        }, delayMs);
      }
    } else if (mode === "exam") {
      // In exam mode, can freely change answers until submit
      if (soundEnabled) playSound("click");
      setUserAnswers((prev) => ({ ...prev, [currentQ.id]: optIndex }));
    }
  };

  // Next / Prev controls
  const handleNext = () => {
    clearFeedbackTimer();
    if (currentIndex < activeQuestionList.length - 1) {
      if (soundEnabled) playSound("click");
      setCurrentIndex((prev) => prev + 1);
      setIsCardFlipped(false);
    } else if (mode === "practice" || mode === "smart") {
      finishQuiz();
    }
  };

  const handlePrev = () => {
    clearFeedbackTimer();
    if (currentIndex > 0) {
      if (soundEnabled) playSound("click");
      setCurrentIndex((prev) => prev - 1);
      setIsCardFlipped(false);
    }
  };

  const kbHandlersRef = useRef({
    handleSelectOption,
    handleNext,
    handlePrev,
    togglePlayCurrentQuestion,
    playExplanationAudio,
    toggleCurrentHint,
  });
  kbHandlersRef.current = {
    handleSelectOption,
    handleNext,
    handlePrev,
    togglePlayCurrentQuestion,
    playExplanationAudio,
    toggleCurrentHint,
  };

  // Keyboard Shortcuts Handler
  useEffect(() => {
    if (!isPlaying || isFinished) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if user is inside an input or editable field
      const targetTag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (targetTag === "input" || targetTag === "textarea") return;

      const key = e.key.toLowerCase();

      // Number keys 1, 2, 3, 4
      if (["1", "2", "3", "4"].includes(key)) {
        e.preventDefault();
        const optIdx = parseInt(key, 10) - 1;
        if (mode === "practice" || mode === "smart" || mode === "exam") {
          kbHandlersRef.current.handleSelectOption(optIdx);
        }
        return;
      }

      // Letter keys A, B, C, D
      if (["a", "b", "c", "d"].includes(key)) {
        e.preventDefault();
        const map: Record<string, number> = { a: 0, b: 1, c: 2, d: 3 };
        if (mode === "practice" || mode === "smart" || mode === "exam") {
          kbHandlersRef.current.handleSelectOption(map[key]);
        }
        return;
      }

      // Key H: Toggle hint
      if (key === "h") {
        e.preventDefault();
        kbHandlersRef.current.toggleCurrentHint();
        return;
      }

      // Key R: Toggle TTS read/stop question
      if (key === "r") {
        e.preventDefault();
        kbHandlersRef.current.togglePlayCurrentQuestion();
        return;
      }

      // Key E: Play explanation
      if (key === "e") {
        e.preventDefault();
        kbHandlersRef.current.playExplanationAudio();
        return;
      }

      // Navigation: Right Arrow / Left Arrow / Space (flashcard)
      if (e.key === "ArrowRight") {
        e.preventDefault();
        kbHandlersRef.current.handleNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        kbHandlersRef.current.handlePrev();
      } else if (e.key === " " && mode === "flashcard") {
        e.preventDefault();
        setIsCardFlipped((prev) => !prev);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isPlaying, isFinished, mode]);

  // Finish Quiz Handler
  const finishQuiz = () => {
    clearFeedbackTimer();
    quizTTS.stop();
    setQuizEndTime(Date.now());
    setIsFinished(true);
    setIsPlaying(false);
    if (soundEnabled) playSound("finish");

    // Process all exam answers, save mistakes & batch mastery
    if (mode === "exam") {
      const newMistakes = [...mistakes];
      setMasteryMap((prev) => {
        const next: MasteryMap = { ...prev };
        activeQuestionList.forEach((q) => {
          const selected = userAnswers[q.id];
          if (selected === undefined) return;
          const isOk = selected === q.correctIndex;
          next[q.id] = updateMasteryRecord(next[q.id], isOk);
          if (!isOk && !newMistakes.includes(q.id)) {
            newMistakes.push(q.id);
          }
        });
        try {
          const keys = getCourseStorageKeys(courseId);
          localStorage.setItem(keys.mastery, JSON.stringify(next));
        } catch {}
        return next;
      });
      saveMistakes(newMistakes);
    }
  };

  finishQuizRef.current = finishQuiz;

  // Exit back to lobby
  const exitToLobby = () => {
    clearFeedbackTimer();
    quizTTS.stop();
    if (soundEnabled) playSound("click");
    setIsPlaying(false);
    setIsFinished(false);
  };

  // Result statistics
  const results: QuizResult = useMemo(() => {
    let correct = 0;
    let wrong = 0;
    const wrongIds: number[] = [];

    activeQuestionList.forEach((q) => {
      const selected = userAnswers[q.id];
      if (selected === q.correctIndex) {
        correct++;
      } else {
        wrong++;
        wrongIds.push(q.id);
      }
    });

    const total = activeQuestionList.length || 1;
    const pct = Math.round((correct / total) * 100);
    const effectiveEndTime = quizEndTime > 0 ? quizEndTime : Date.now();
    const rawElapsed = quizStartTime > 0 ? Math.floor((effectiveEndTime - quizStartTime) / 1000) : 0;
    const spent = mode === "exam" ? Math.max(1, examTotalSeconds - examSecondsLeft) : Math.max(1, rawElapsed);

    return {
      totalQuestions: activeQuestionList.length,
      correctCount: correct,
      wrongCount: wrong,
      scorePercentage: pct,
      timeSpentSeconds: spent,
      wrongQuestionIds: wrongIds,
      completedAt: new Date().toLocaleTimeString("vi-VN"),
    };
  }, [activeQuestionList, userAnswers, mode, examTotalSeconds, examSecondsLeft, quizStartTime, quizEndTime]);

  // Submit score to Leaderboard
  const handleSubmitLeaderboard = async () => {
    const trimmedName = userName.trim();
    if (!trimmedName || trimmedName.length < 2) {
      alert("Vui lòng nhập tên của bạn (từ 2 đến 30 ký tự) để ghi danh Bảng Vàng!");
      return;
    }
    handleSaveUserName(trimmedName);
    setIsSubmittingScore(true);
    setSubmissionMessage(null);

    const payload: LeaderboardSubmitPayload = {
      userName: trimmedName,
      mode: mode === "exam" ? "exam" : mode === "smart" ? "smart" : "practice",
      scorePercentage: results.scorePercentage,
      totalQuestions: results.totalQuestions,
      correctCount: results.correctCount,
      timeSpentSeconds: Math.max(1, results.timeSpentSeconds),
      topicId: isMixMode ? "mix" : selectedTopic,
      topicTitle: isMixMode
        ? `Mix ${mixedTopics.length} chương (${availableQuestions.length} câu)`
        : ALL_QUIZ_TOPICS.find((t) => t.id === selectedTopic)?.title ||
          (selectedTopic === "cstm2_all"
            ? `CSTM2: Toàn Bộ ${activeCourse.questions.length} Câu`
            : selectedTopic === "all"
            ? "CNKL: Toàn Bộ 335 Câu"
            : selectedTopic),
    };

    try {
      const res = await fetch("/api/quiz/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (data.success && data.entry) {
        setSubmittedRank(data.entry.rank || 1);
        setSubmissionMessage(`🎉 Chúc mừng! Bạn đã ghi danh thành công ở Hạng #${data.entry.rank || 1} trên Bảng Vàng!`);
      } else {
        throw new Error(data.error || "Ghi danh thất bại");
      }
    } catch (err) {
      console.warn("Leaderboard submit error:", err);
      // Fallback to local storage
      try {
        const localKey = "minsr_quiz_local_leaderboard";
        const existing = JSON.parse(localStorage.getItem(localKey) || "[]");
        existing.push({
          ...payload,
          id: "local_" + Date.now(),
          createdAt: new Date().toISOString(),
        });
        localStorage.setItem(localKey, JSON.stringify(existing));
      } catch {}
      setSubmittedRank(1);
      setSubmissionMessage("Đã lưu kết quả thành tích vào máy của bạn!");
    } finally {
      setIsSubmittingScore(false);
    }
  };

  // Format seconds to MM:SS
  const formatTime = (secs: number) => {
    const m = Math.floor(Math.max(secs, 0) / 60);
    const s = Math.max(secs, 0) % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  // Reusable Google TTS Audio Settings Modal
  const renderTtsModal = () => {
    if (!showTtsModal) return null;
    return (
      <div className="quiz-tts-modal-overlay" onClick={() => setShowTtsModal(false)}>
        <div className="quiz-tts-modal" onClick={(e) => e.stopPropagation()}>
          <div className="quiz-tts-modal-header">
            <div className="quiz-tts-modal-title">
              <i className="fa-solid fa-sliders" />
              <span>Cài Đặt Giọng Đọc (Google Tiếng Việt)</span>
            </div>
            <button
              type="button"
              className="quiz-tts-modal-close"
              onClick={() => setShowTtsModal(false)}
              title="Đóng bảng cài đặt"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>

          <div className="quiz-tts-modal-body">
            {/* Voice Info */}
            <div className="quiz-tts-field-group">
              <div className="quiz-tts-field-label">
                <span>Giọng đọc mặc định</span>
                <span className="quiz-tts-field-hint">Chuẩn Tiếng Việt · Ổn định</span>
              </div>
              <div className="quiz-tts-voice-grid" style={{ gridTemplateColumns: "1fr" }}>
                <div className="quiz-tts-voice-card selected" style={{ cursor: "default" }}>
                  <span className="voice-icon">👩</span>
                  <div className="quiz-tts-voice-info">
                    <span className="quiz-tts-voice-name">Chị Google (Tiếng Việt)</span>
                    <span className="quiz-tts-voice-desc">Tự nhiên, rõ chữ, không bị đọc nhầm ngôn ngữ</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Speed selection */}
            <div className="quiz-tts-field-group">
              <div className="quiz-tts-field-label">
                <span>Tốc độ đọc</span>
                <span className="quiz-tts-field-hint">Hiện tại: {ttsSettings.speed}</span>
              </div>
              <div className="quiz-tts-speed-chips">
                {(["0.8x", "1.0x", "1.25x", "1.5x"] as TTSSpeed[]).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    className={`quiz-tts-speed-btn ${ttsSettings.speed === spd ? "selected" : ""}`}
                    onClick={() => updateTtsSettings({ speed: spd })}
                  >
                    {spd === "1.0x" ? "1.0x (Chuẩn)" : spd}
                  </button>
                ))}
              </div>
            </div>

            {/* Scope selection */}
            <div className="quiz-tts-field-group">
              <div className="quiz-tts-field-label">
                <span>Phạm vi đọc khi phát câu hỏi</span>
              </div>
              <div className="quiz-tts-scope-options">
                <button
                  type="button"
                  className={`quiz-tts-scope-item ${ttsSettings.scope === "question_and_options" ? "selected" : ""}`}
                  onClick={() => updateTtsSettings({ scope: "question_and_options" })}
                >
                  <i className={ttsSettings.scope === "question_and_options" ? "fa-solid fa-circle-dot" : "fa-regular fa-circle"} />
                  <span>Đọc câu hỏi + 4 phương án A, B, C, D</span>
                </button>

                <button
                  type="button"
                  className={`quiz-tts-scope-item ${ttsSettings.scope === "question_only" ? "selected" : ""}`}
                  onClick={() => updateTtsSettings({ scope: "question_only" })}
                >
                  <i className={ttsSettings.scope === "question_only" ? "fa-solid fa-circle-dot" : "fa-regular fa-circle"} />
                  <span>Chỉ đọc câu hỏi (không đọc phương án)</span>
                </button>
              </div>
            </div>

            {/* Automation Toggles */}
            <div className="quiz-tts-field-group">
              <div className="quiz-tts-field-label">
                <span>Tự động hóa phát âm (Rảnh tay)</span>
              </div>

              <div className="quiz-tts-switch-row">
                <div className="quiz-tts-switch-info">
                  <span className="quiz-tts-switch-title">Tự động đọc câu hỏi mới</span>
                  <span className="quiz-tts-switch-sub">Tự phát giọng đọc ngay khi chuyển sang câu tiếp</span>
                </div>
                <label className="quiz-toggle-switch">
                  <input
                    type="checkbox"
                    checked={ttsSettings.autoReadQuestion}
                    onChange={(e) => updateTtsSettings({ autoReadQuestion: e.target.checked })}
                  />
                  <span className="quiz-toggle-slider" />
                </label>
              </div>

              <div className="quiz-tts-switch-row">
                <div className="quiz-tts-switch-info">
                  <span className="quiz-tts-switch-title">Đọc đáp án đúng & giải thích</span>
                  <span className="quiz-tts-switch-sub">Tự đọc kết quả và phần giải thích sau khi chọn phương án</span>
                </div>
                <label className="quiz-toggle-switch">
                  <input
                    type="checkbox"
                    checked={ttsSettings.autoReadExplanation}
                    onChange={(e) => updateTtsSettings({ autoReadExplanation: e.target.checked })}
                  />
                  <span className="quiz-toggle-slider" />
                </label>
              </div>
            </div>
          </div>

          <div className="quiz-tts-modal-footer">
            <button
              type="button"
              className="quiz-tts-test-btn"
              onClick={() => handleTestTtsVoice()}
              title="Nghe thử giọng đọc mẫu"
            >
              <i className={ttsStatus === "playing" ? "fa-solid fa-stop" : "fa-solid fa-play"} />
              <span>
                {ttsStatus === "playing" ? "Dừng phát" : "Nghe thử: Chị Google"}
              </span>
            </button>

            <button
              type="button"
              className="quiz-tts-done-btn"
              onClick={() => setShowTtsModal(false)}
            >
              Hoàn tất
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderTtsToast = () => {
    if (!ttsToast) return null;
    return (
      <div className="quiz-tts-floating-toast">
        <i className="fa-solid fa-triangle-exclamation" />
        <span>{ttsToast}</span>
        <button
          type="button"
          className="quiz-tts-toast-close"
          onClick={() => setTtsToast(null)}
          title="Đóng thông báo"
        >
          ✕
        </button>
      </div>
    );
  };

  // Formula Cheatsheet & Quick Bank Search Modal
  const renderLookupModal = () => {
    if (!showLookupModal) return null;
    const normQuery = lookupQuery.trim().toLowerCase();
    const searchMatches =
      normQuery.length >= 2
        ? activeCourse.questions
            .filter(
              (q) =>
                q.question.toLowerCase().includes(normQuery) ||
                q.options.some((o) => o.toLowerCase().includes(normQuery)) ||
                (q.explanation || "").toLowerCase().includes(normQuery)
            )
            .slice(0, 30)
        : [];
    const cheatGroups =
      courseId === "cstm2"
        ? activeCourse.cheatSheet || CSTM2_CHEATSHEET
        : activeCourse.cheatSheet || [];

    return (
      <div className="quiz-tts-modal-overlay" onClick={() => setShowLookupModal(false)}>
        <div
          className="quiz-tts-modal quiz-lookup-modal"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="quiz-tts-modal-header">
            <div className="quiz-tts-modal-title">
              <i className="fa-solid fa-magnifying-glass-chart" />
              <span>Tra Cứu Nhanh &amp; Sổ Tay Công Thức ({activeCourse.shortTitle})</span>
            </div>
            <button
              type="button"
              className="quiz-tts-modal-close"
              onClick={() => setShowLookupModal(false)}
              title="Đóng cửa sổ tra cứu"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>

          <div className="quiz-lookup-tabs">
            <button
              type="button"
              className={`quiz-lookup-tab ${lookupTab === "formulas" ? "active" : ""}`}
              onClick={() => setLookupTab("formulas")}
            >
              <i className="fa-solid fa-square-root-variable" /> Sổ tay công thức &amp; Bảng tra
            </button>
            <button
              type="button"
              className={`quiz-lookup-tab ${lookupTab === "search" ? "active" : ""}`}
              onClick={() => setLookupTab("search")}
            >
              <i className="fa-solid fa-magnifying-glass" /> Tìm trong {activeCourse.questions.length} câu
            </button>
          </div>

          <div className="quiz-tts-modal-body quiz-lookup-body">
            {lookupTab === "formulas" ? (
              cheatGroups.length > 0 ? (
                <div className="quiz-cheat-groups">
                  {cheatGroups.map((grp) => (
                    <div key={grp.id} className="quiz-cheat-card">
                      <div className="quiz-cheat-card-head">
                        <i className={grp.icon} />
                        <strong>{grp.title}</strong>
                      </div>
                      <div className="quiz-cheat-items">
                        {grp.items.map((item, idx) => (
                          <div key={idx} className="quiz-cheat-row">
                            <span className="quiz-cheat-label">{item.label}</span>
                            <code className="quiz-cheat-formula">{item.formula}</code>
                            {item.note && <span className="quiz-cheat-note">{item.note}</span>}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="quiz-lookup-empty">
                  <i className="fa-solid fa-circle-info" />
                  <p>Môn học này chưa có bảng tóm tắt công thức riêng. Hãy chuyển sang tab Tìm kiếm để tra nhanh toàn bộ câu hỏi &amp; đáp án.</p>
                </div>
              )
            ) : (
              <div className="quiz-search-pane">
                <div className="quiz-search-input-wrap">
                  <i className="fa-solid fa-magnifying-glass" />
                  <input
                    type="text"
                    placeholder="Nhập từ khóa (VD: góc ôm, Zmin, lực căng, P0, xích ống con lăn...)"
                    value={lookupQuery}
                    onChange={(e) => setLookupQuery(e.target.value)}
                    autoFocus
                  />
                  {lookupQuery && (
                    <button
                      type="button"
                      className="quiz-search-clear"
                      onClick={() => setLookupQuery("")}
                    >
                      ✕
                    </button>
                  )}
                </div>

                {normQuery.length < 2 ? (
                  <div className="quiz-lookup-empty">
                    <i className="fa-regular fa-keyboard" />
                    <p>Gõ ít nhất 2 ký tự để tìm tức thì trong đề, phương án và giải thích.</p>
                  </div>
                ) : searchMatches.length === 0 ? (
                  <div className="quiz-lookup-empty">
                    <i className="fa-regular fa-face-meh" />
                    <p>Không tìm thấy câu hỏi nào khớp với &ldquo;{lookupQuery}&rdquo;.</p>
                  </div>
                ) : (
                  <div className="quiz-search-results">
                    <div className="quiz-search-count">
                      Hiển thị {searchMatches.length} kết quả khớp nhất:
                    </div>
                    {searchMatches.map((q) => (
                      <div key={q.id} className="quiz-search-hit">
                        <div className="quiz-search-hit-meta">
                          <span>Câu #{q.id}</span>
                          <span>{q.chapterTitle}</span>
                        </div>
                        <p className="quiz-search-hit-q">{q.question}</p>
                        <div className="quiz-search-hit-ans">
                          <i className="fa-solid fa-check text-green" />
                          <span>
                            <strong>{q.correctAnswerLetter}.</strong> {q.correctAnswer}
                          </span>
                        </div>
                        {q.explanation && (
                          <p className="quiz-search-hit-exp">{q.explanation}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  if (!mounted) {
    return (
      <div className="cyber-quiz-loading">
        <i className="fa-solid fa-spinner fa-spin" />
        <p>Đang khởi tạo MinSr Quiz Master...</p>
      </div>
    );
  }

  // ========================================================
  // RENDER 1: RESULT SCREEN (BẢNG TỔNG KẾT & PHÂN TÍCH)
  // ========================================================
  if (isFinished) {
    const isPass = results.scorePercentage >= 70;
    const grade =
      results.scorePercentage >= 90
        ? { title: "XUẤT SẮC!", color: "#10b981", badge: "🏆 THÀNH THẠO" }
        : results.scorePercentage >= 80
        ? { title: "GIỎI!", color: "#38bdf8", badge: "🥇 VỮNG VÀNG" }
        : results.scorePercentage >= 65
        ? { title: "KHÁ!", color: "#f59e0b", badge: "🥈 ĐẠT YÊU CẦU" }
        : { title: "CẦN CỐ GẮNG!", color: "#f43f5e", badge: "⚠️ CẦN ÔN LẠI" };

    const chapterBreakdown = computeChapterBreakdown(
      activeQuestionList,
      userAnswers,
      ALL_QUIZ_TOPICS
    );
    const filteredReviewQuestions = activeQuestionList.filter((q) => {
      const isCorrect = userAnswers[q.id] === q.correctIndex;
      if (reviewFilter === "wrong") return !isCorrect;
      if (reviewFilter === "correct") return isCorrect;
      return true;
    });

    return (
      <div className="cyber-quiz-container">
        {/* Result Header Card */}
        <div className="cyber-result-header-card">
          <div className="cyber-result-top-badge" style={{ borderColor: grade.color, color: grade.color }}>
            {grade.badge}
          </div>
          <h2 className="cyber-result-title" style={{ color: grade.color }}>
            {grade.title}
          </h2>
          <div className="cyber-result-score-circle" style={{ borderColor: grade.color }}>
            <span className="cyber-result-pct">{results.scorePercentage}%</span>
            <span className="cyber-result-ratio">
              {results.correctCount} / {results.totalQuestions} Câu
            </span>
          </div>

          <div className="cyber-result-metrics-row">
            <div className="cyber-metric-card green">
              <i className="fa-solid fa-circle-check" />
              <strong>{results.correctCount}</strong>
              <span>Đúng</span>
            </div>
            <div className="cyber-metric-card red">
              <i className="fa-solid fa-circle-xmark" />
              <strong>{results.wrongCount}</strong>
              <span>Sai</span>
            </div>
            <div className="cyber-metric-card blue">
              <i className="fa-solid fa-clock" />
              <strong>{formatTime(results.timeSpentSeconds)}</strong>
              <span>Thời gian</span>
            </div>
          </div>

          {/* Chapter Accuracy Breakdown */}
          {chapterBreakdown.length > 0 && (
            <div className="quiz-chapter-breakdown">
              <div className="quiz-cb-header">
                <i className="fa-solid fa-chart-simple text-blue" />
                <span>Phân tích theo chương (từ yếu đến vững)</span>
              </div>
              <div className="quiz-cb-list">
                {chapterBreakdown.map((ch) => (
                  <div key={ch.chapterId} className="quiz-cb-row">
                    <div className="quiz-cb-row-top">
                      <span className="quiz-cb-title">{ch.chapterTitle}</span>
                      <span
                        className={`quiz-cb-stat ${
                          ch.accuracy < 60 ? "weak" : ch.accuracy < 80 ? "mid" : "good"
                        }`}
                      >
                        {ch.correct}/{ch.total} ({ch.accuracy}%)
                      </span>
                    </div>
                    <div className="quiz-cb-track">
                      <div
                        className={`quiz-cb-fill ${
                          ch.accuracy < 60 ? "weak" : ch.accuracy < 80 ? "mid" : "good"
                        }`}
                        style={{ width: `${ch.accuracy}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action buttons */}
          <div className="cyber-result-actions-row">
            <button
              type="button"
              className="cyber-quiz-btn primary"
              onClick={() => startQuiz()}
            >
              <i className="fa-solid fa-rotate-right" /> Làm Lại Đề Này
            </button>

            {results.wrongQuestionIds.length > 0 && (
              <button
                type="button"
                className="cyber-quiz-btn danger"
                onClick={() => {
                  const wrongPool = activeQuestionList.filter((q) =>
                    results.wrongQuestionIds.includes(q.id)
                  );
                  setMode("smart");
                  startQuiz(wrongPool, "smart");
                }}
              >
                <i className="fa-solid fa-brain" /> Ôn Thông Minh {results.wrongQuestionIds.length} Câu Yếu
              </button>
            )}

            <button
              type="button"
              className="cyber-quiz-btn secondary"
              onClick={exitToLobby}
            >
              <i className="fa-solid fa-house" /> Về Bảng Điều Khiển
            </button>
          </div>

          {/* Leaderboard Ghi Danh Card */}
          <div className="quiz-result-lb-card">
            <div className="quiz-result-lb-head">
              <div className="quiz-result-lb-icon">
                <i className="fa-solid fa-trophy" />
              </div>
              <div className="quiz-result-lb-info">
                <h4>Vinh Danh Bảng Vàng</h4>
                <p>
                  Ghi nhận thành tích <strong>{results.scorePercentage}%</strong> ({formatTime(results.timeSpentSeconds)}) của bạn vào bảng xếp hạng toàn khóa.
                </p>
              </div>
            </div>

            {submittedRank !== null ? (
              <div className="quiz-result-lb-success">
                <i className="fa-solid fa-circle-check text-green" />
                <span>{submissionMessage}</span>
                <button
                  type="button"
                  className="quiz-lb-view-btn"
                  onClick={() => setShowLeaderboardModal(true)}
                >
                  <i className="fa-solid fa-eye" /> Mở Bảng Vàng
                </button>
              </div>
            ) : (
              <div className="quiz-result-lb-form">
                <div className="quiz-result-lb-input-wrap">
                  <i className="fa-solid fa-user" />
                  <input
                    type="text"
                    placeholder="Nhập tên của bạn (VD: Minh Cơ Khí)..."
                    value={userName}
                    maxLength={30}
                    onChange={(e) => handleSaveUserName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSubmitLeaderboard();
                      }
                    }}
                  />
                </div>
                <button
                  type="button"
                  className="quiz-result-lb-submit-btn"
                  onClick={handleSubmitLeaderboard}
                  disabled={isSubmittingScore || !userName.trim()}
                >
                  {isSubmittingScore ? (
                    <>
                      <i className="fa-solid fa-circle-notch fa-spin" />
                      <span>Đang ghi...</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-crown" />
                      <span>Ghi Danh 🏆</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className="quiz-result-lb-open-btn"
                  onClick={() => setShowLeaderboardModal(true)}
                  title="Xem Bảng Vàng hiện tại"
                >
                  <i className="fa-solid fa-list-ol" /> Bảng Vàng
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Detailed Question Review List */}
        <div className="cyber-review-section">
          <div className="cyber-review-header">
            <h3>
              <i className="fa-solid fa-list-check" /> Chi Tiết Từng Câu Hỏi
            </h3>
            <div className="cyber-review-filters">
              <button
                type="button"
                className={`cyber-rf-btn ${reviewFilter === "all" ? "active" : ""}`}
                onClick={() => setReviewFilter("all")}
              >
                Tất cả ({activeQuestionList.length})
              </button>
              <button
                type="button"
                className={`cyber-rf-btn wrong ${reviewFilter === "wrong" ? "active" : ""}`}
                onClick={() => setReviewFilter("wrong")}
              >
                Câu sai ({results.wrongCount})
              </button>
              <button
                type="button"
                className={`cyber-rf-btn correct ${reviewFilter === "correct" ? "active" : ""}`}
                onClick={() => setReviewFilter("correct")}
              >
                Câu đúng ({results.correctCount})
              </button>
            </div>
          </div>

          <div className="cyber-review-list">
            {filteredReviewQuestions.map((q, idx) => {
              const selectedOpt = userAnswers[q.id];
              const isCorrect = selectedOpt === q.correctIndex;
              const isStarred = bookmarks.includes(q.id);

              return (
                <div
                  key={q.id}
                  className={`cyber-review-card ${isCorrect ? "correct" : "wrong"}`}
                >
                  <div className="cyber-rc-head">
                    <span className="cyber-rc-num">
                      #{idx + 1} · {q.chapterTitle}
                    </span>
                    <div className="cyber-rc-status-wrap">
                      <span className={`cyber-rc-badge ${isCorrect ? "correct" : "wrong"}`}>
                        {isCorrect ? "✓ ĐÚNG" : "✗ SAI"}
                      </span>
                      <button
                        type="button"
                        className={`cyber-star-btn ${isStarred ? "active" : ""}`}
                        onClick={() => toggleBookmark(q.id)}
                        title={isStarred ? "Bỏ gắn sao" : "Gắn sao câu hỏi"}
                      >
                        <i className={isStarred ? "fa-solid fa-star" : "fa-regular fa-star"} />
                      </button>
                    </div>
                  </div>

                  <p className="cyber-rc-question">{q.question}</p>

                  {q.imageUrl && (
                    <QuizImageViewer
                      imageUrl={q.imageUrl}
                      imageAlt={q.imageAlt}
                      imageCaption={q.imageCaption}
                      compact
                    />
                  )}

                  <div className="cyber-rc-options">
                    {q.options.map((optText, oIdx) => {
                      const isUserChoice = selectedOpt === oIdx;
                      const isRightChoice = oIdx === q.correctIndex;
                      let optClass = "cyber-rc-opt";
                      if (isRightChoice) optClass += " is-correct";
                      if (isUserChoice && !isRightChoice) optClass += " is-wrong";

                      return (
                        <div key={oIdx} className={optClass}>
                          <span className="cyber-opt-letter">{String.fromCharCode(65 + oIdx)}</span>
                          <span className="cyber-opt-text">{optText}</span>
                          {isRightChoice && <span className="cyber-opt-tag correct">Đáp án đúng</span>}
                          {isUserChoice && !isRightChoice && <span className="cyber-opt-tag wrong">Bạn chọn</span>}
                        </div>
                      );
                    })}
                  </div>

                  {q.explanation && (
                    <div className="cyber-rc-explanation">
                      <div className="cyber-exp-title">
                        <i className="fa-solid fa-lightbulb" /> Giải thích chi tiết:
                      </div>
                      <p>{q.explanation}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Quiz Leaderboard Modal */}
        <QuizLeaderboardModal
          isOpen={showLeaderboardModal}
          onClose={() => setShowLeaderboardModal(false)}
          currentUserName={userName}
          defaultMode={mode === "exam" ? "exam" : mode === "smart" ? "smart" : "practice"}
          courseId={courseId}
        />

        {/* Lookup & Formula Cheatsheet + Edge-TTS Audio Settings Modal */}
        {renderLookupModal()}
        {renderTtsModal()}
        {renderTtsToast()}
      </div>
    );
  }

  // ========================================================
  // RENDER 2: PLAYING SCREEN (LUYỆN TẬP / THI THỬ / FLASHCARD)
  // ========================================================
  if (isPlaying && currentQ) {
    const isAnswered = userAnswers[currentQ.id] !== undefined;
    const selectedOption = userAnswers[currentQ.id];
    const isCorrect = isAnswered && selectedOption === currentQ.correctIndex;
    const isStarred = bookmarks.includes(currentQ.id);
    const progressPct = Math.round(((currentIndex + 1) / activeQuestionList.length) * 100);

    return (
      <div className="quiz-container">
        {/* Sleek Integrated Top Bar */}
        <div className="quiz-top-bar">
          <button
            type="button"
            className="quiz-back-btn"
            onClick={exitToLobby}
            title="Thoát về trang chọn đề"
          >
            <i className="fa-solid fa-chevron-left" />
            <span>Thoát</span>
          </button>

          <div className="quiz-top-center">
            <span className="quiz-mode-tag">
              {mode === "smart" && "🧠 Thông minh"}
              {mode === "practice" && "Luyện tập"}
              {mode === "exam" && "Thi thử"}
              {mode === "flashcard" && "Flashcard"}
            </span>
            <span className="quiz-chapter-tag">{currentQ.chapterTitle}</span>
            <span className="quiz-counter-pill">
              Câu {currentIndex + 1} / {activeQuestionList.length}
            </span>
          </div>

          <div className="quiz-top-tools">
            {mode === "exam" && (
              <div className={`quiz-timer-chip ${examSecondsLeft < 180 ? "urgent" : ""}`}>
                <i className="fa-solid fa-stopwatch" />
                <span>{formatTime(examSecondsLeft)}</span>
              </div>
            )}

            {/* Formula Lookup & Search Trigger */}
            <button
              type="button"
              className={`quiz-tool-btn ${showLookupModal ? "active" : ""}`}
              onClick={() => setShowLookupModal(true)}
              title="Tra cứu công thức & tìm kiếm câu hỏi"
              aria-label="Tra cứu công thức"
            >
              <i className="fa-solid fa-square-root-variable" />
            </button>

            {/* Leaderboard Trophy Trigger */}
            <button
              type="button"
              className="quiz-tool-btn trophy"
              onClick={() => setShowLeaderboardModal(true)}
              title="Xem Bảng Vàng xếp hạng"
              aria-label="Xem Bảng Vàng"
            >
              <i className="fa-solid fa-trophy text-gold" />
            </button>

            {/* TTS Audio Speak/Stop */}
            <button
              type="button"
              className={`quiz-tool-btn ${ttsStatus === "playing" ? "active tts-active" : ""}`}
              onClick={togglePlayCurrentQuestion}
              title={ttsStatus === "playing" ? "Dừng đọc (Phím R)" : "Đọc câu hỏi bằng Google TTS (Phím R)"}
              aria-label="Đọc câu hỏi"
            >
              {ttsStatus === "loading" ? (
                <i className="fa-solid fa-circle-notch fa-spin text-blue" />
              ) : ttsStatus === "playing" ? (
                <i className="fa-solid fa-stop text-blue" />
              ) : (
                <i className="fa-solid fa-volume-high" />
              )}
            </button>

            {/* TTS Settings Modal Trigger */}
            <button
              type="button"
              className={`quiz-tool-btn ${showTtsModal ? "active" : ""}`}
              onClick={() => setShowTtsModal(true)}
              title="Cài đặt giọng đọc Google Tiếng Việt"
              aria-label="Cài đặt giọng đọc"
            >
              <i className="fa-solid fa-sliders" />
            </button>

            <button
              type="button"
              className={`quiz-tool-btn ${soundEnabled ? "active" : ""}`}
              onClick={toggleSound}
              title={soundEnabled ? "Tắt âm thanh" : "Bật âm thanh"}
              aria-label="Bật tắt âm thanh"
            >
              <i className={soundEnabled ? "fa-solid fa-volume-high" : "fa-solid fa-volume-xmark"} />
            </button>

            <button
              type="button"
              className={`quiz-tool-btn star ${isStarred ? "starred" : ""}`}
              onClick={() => toggleBookmark(currentQ.id)}
              title={isStarred ? "Bỏ gắn sao câu này" : "Gắn sao câu hỏi này"}
              aria-label="Gắn sao câu hỏi"
            >
              <i className={isStarred ? "fa-solid fa-star" : "fa-regular fa-star"} />
            </button>
          </div>
        </div>

        {/* 3px Integrated Progress Line */}
        <div className="quiz-progress-line" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
          <div className="quiz-progress-line-fill" style={{ width: `${progressPct}%` }} />
        </div>

        {/* SUB-VIEW A: FLASHCARD 3D MODE */}
        {mode === "flashcard" ? (
          <div className="cyber-flashcard-wrap">
            <div
              className={`cyber-flashcard-card ${isCardFlipped ? "flipped" : ""}`}
              onClick={() => setIsCardFlipped(!isCardFlipped)}
              role="button"
              tabIndex={0}
            >
              {/* Mặt trước: Câu hỏi */}
              <div className="cyber-fc-side cyber-fc-front">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                  <span className="cyber-fc-badge">MẶT TRƯỚC · CÂU HỎI #{currentIndex + 1}</span>
                  <button
                    type="button"
                    className={`quiz-tts-play-btn ${ttsStatus === "playing" ? "playing" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePlayCurrentQuestion();
                    }}
                    title="Đọc câu hỏi (Phím R)"
                  >
                    <i className={ttsStatus === "playing" ? "fa-solid fa-stop" : "fa-solid fa-volume-high"} />
                    <span>{ttsStatus === "playing" ? "Dừng" : "Đọc đề"}</span>
                  </button>
                </div>
                <p className="cyber-fc-question">{currentQ.question}</p>
                {currentQ.imageUrl && (
                  <QuizImageViewer
                    imageUrl={currentQ.imageUrl}
                    imageAlt={currentQ.imageAlt}
                    imageCaption={currentQ.imageCaption}
                    compact
                  />
                )}
                <div className="cyber-fc-options-preview">
                  {currentQ.options.map((opt, idx) => (
                    <div key={idx} className="cyber-fc-opt-item">
                      <strong>{String.fromCharCode(65 + idx)}.</strong> {opt}
                    </div>
                  ))}
                </div>
                <div className="cyber-fc-flip-prompt">
                  <i className="fa-solid fa-rotate" /> Chạm hoặc nhấp chuột để lật đáp án
                </div>
              </div>

              {/* Mặt sau: Đáp án & Giải thích */}
              <div className="cyber-fc-side cyber-fc-back">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                  <span className="cyber-fc-badge correct">MẶT SAU · ĐÁP ÁN ĐÚNG</span>
                  <button
                    type="button"
                    className={`quiz-tts-play-btn ${ttsStatus === "playing" ? "playing" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      playExplanationAudio();
                    }}
                    title="Đọc giải thích & ghi nhớ (Phím E)"
                  >
                    <i className={ttsStatus === "playing" ? "fa-solid fa-stop" : "fa-solid fa-volume-high"} />
                    <span>{ttsStatus === "playing" ? "Dừng" : "Nghe giải thích"}</span>
                  </button>
                </div>
                <div className="cyber-fc-correct-box">
                  <span className="cyber-fc-ans-letter">{currentQ.correctAnswerLetter}</span>
                  <p className="cyber-fc-ans-text">{currentQ.correctAnswer}</p>
                </div>
                {currentQ.explanation && (
                  <div className="cyber-fc-explanation-box">
                    <strong><i className="fa-solid fa-lightbulb" /> Ghi nhớ cốt lõi:</strong>
                    <p>{currentQ.explanation}</p>
                  </div>
                )}
                <div className="cyber-fc-flip-prompt">
                  <i className="fa-solid fa-rotate" /> Chạm để lật lại câu hỏi
                </div>
              </div>
            </div>

            {/* Flashcard navigation controls */}
            <div className="cyber-fc-nav-controls">
              <button
                type="button"
                className="quiz-btn secondary"
                onClick={handlePrev}
                disabled={currentIndex === 0}
              >
                <i className="fa-solid fa-chevron-left" /> Câu trước
              </button>

              <button
                type="button"
                className="quiz-btn danger"
                onClick={() => {
                  recordAnswerMastery(currentQ.id, false);
                  if (!mistakes.includes(currentQ.id)) {
                    saveMistakes([...mistakes, currentQ.id]);
                  }
                  handleNext();
                }}
              >
                <i className="fa-solid fa-xmark" /> Chưa nhớ
              </button>

              <button
                type="button"
                className="quiz-btn success"
                onClick={() => {
                  recordAnswerMastery(currentQ.id, true);
                  if (mistakes.includes(currentQ.id)) {
                    saveMistakes(mistakes.filter((id) => id !== currentQ.id));
                  }
                  handleNext();
                }}
              >
                <i className="fa-solid fa-check" /> Đã thuộc
              </button>

              <button
                type="button"
                className="quiz-btn primary"
                onClick={handleNext}
                disabled={currentIndex === activeQuestionList.length - 1}
              >
                Câu sau <i className="fa-solid fa-chevron-right" />
              </button>
            </div>
          </div>
        ) : (
          /* SUB-VIEW B: PRACTICE & EXAM 4-OPTION MODE */
          <div className="quiz-card">
            {/* Question Text */}
            <div className="quiz-question-box">
              <div className="quiz-question-header-row">
                <h2 className="quiz-question-title">{currentQ.question}</h2>
                <div className="quiz-question-audio-actions">
                  {currentQ.hint && (
                    <button
                      type="button"
                      className={`quiz-hint-btn ${revealedHints[currentQ.id] ? "active" : ""}`}
                      onClick={toggleCurrentHint}
                      title="Xem gợi ý / công thức (Phím H)"
                    >
                      <i className="fa-solid fa-lightbulb" />
                      <span>Gợi ý</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`quiz-tts-play-btn ${ttsStatus === "playing" ? "playing" : ttsStatus === "loading" ? "loading" : ""}`}
                    onClick={togglePlayCurrentQuestion}
                    title={ttsStatus === "playing" ? "Dừng đọc (Phím R)" : "Đọc đề bằng Google TTS (Phím R)"}
                  >
                    {ttsStatus === "loading" ? (
                      <>
                        <i className="fa-solid fa-circle-notch fa-spin" />
                        <span>Đang tải...</span>
                      </>
                    ) : ttsStatus === "playing" ? (
                      <>
                        <span className="quiz-tts-wave">
                          <span /><span /><span />
                        </span>
                        <span>Dừng</span>
                      </>
                    ) : (
                      <>
                        <i className="fa-solid fa-volume-high" />
                        <span>Đọc đề</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {currentQ.imageUrl && (
                <QuizImageViewer
                  imageUrl={currentQ.imageUrl}
                  imageAlt={currentQ.imageAlt}
                  imageCaption={currentQ.imageCaption}
                />
              )}

              {currentQ.hint && revealedHints[currentQ.id] && (
                <div className="quiz-hint-callout">
                  <i className="fa-solid fa-wand-magic-sparkles" />
                  <span><strong>Gợi ý nhanh:</strong> {currentQ.hint}</span>
                </div>
              )}
            </div>

            {/* 4 Streamlined Options */}
            <div className="quiz-options-list">
              {currentQ.options.map((optText, idx) => {
                const isSelected = selectedOption === idx;
                const isRight = idx === currentQ.correctIndex;
                const isImmediateFeedback = mode === "practice" || mode === "smart";
                let optStyle = "quiz-opt-btn";

                if (isImmediateFeedback && isAnswered) {
                  if (isRight) {
                    optStyle += " is-correct";
                  } else if (isSelected && !isRight) {
                    optStyle += " is-wrong";
                  } else {
                    optStyle += " is-dimmed";
                  }
                } else if (mode === "exam" && isSelected) {
                  optStyle += " is-selected";
                }

                return (
                  <button
                    key={idx}
                    type="button"
                    className={optStyle}
                    onClick={() => handleSelectOption(idx)}
                    disabled={isImmediateFeedback && isAnswered}
                  >
                    <span className="quiz-opt-letter">{String.fromCharCode(65 + idx)}</span>
                    <span className="quiz-opt-text">{optText}</span>
                    <div className="quiz-opt-status-icon">
                      {isImmediateFeedback && isAnswered && isRight && (
                        <i className="fa-solid fa-check text-green" title="Đáp án đúng" />
                      )}
                      {isImmediateFeedback && isAnswered && isSelected && !isRight && (
                        <i className="fa-solid fa-xmark text-red" title="Bạn đã chọn" />
                      )}
                      {mode === "exam" && isSelected && (
                        <i className="fa-solid fa-check text-blue" title="Đã chọn" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Practice / Smart Mode: Compact Docstring Explanation Callout */}
            {(mode === "practice" || mode === "smart") && isAnswered && (
              <div className={`quiz-explanation-callout ${isCorrect ? "correct" : "wrong"}`}>
                <div className="quiz-exp-header">
                  <i className={isCorrect ? "fa-solid fa-circle-check text-green" : "fa-solid fa-circle-exclamation text-red"} />
                  <span className="quiz-exp-status-text">
                    {isCorrect ? "Chính xác!" : "Chưa chính xác!"}
                  </span>
                  <span className="quiz-exp-correct-target">
                    Đáp án: <strong>{currentQ.correctAnswerLetter}. {currentQ.correctAnswer}</strong>
                  </span>
                  {currentQ.explanation && (
                    <button
                      type="button"
                      className={`quiz-exp-tts-btn ${ttsStatus === "playing" ? "active" : ""}`}
                      onClick={playExplanationAudio}
                      title="Nghe giọng đọc giải thích (Phím E)"
                    >
                      <i className={ttsStatus === "playing" ? "fa-solid fa-stop" : "fa-solid fa-volume-high"} />
                      <span>{ttsStatus === "playing" ? "Dừng" : "Nghe giải thích"}</span>
                    </button>
                  )}
                </div>
                {currentQ.explanation && (
                  <p className="quiz-exp-text">
                    <i className="fa-solid fa-lightbulb" /> {currentQ.explanation}
                  </p>
                )}
              </div>
            )}

            {/* Bottom Nav Controls (Always visible, non-jumping) */}
            <div className="quiz-bottom-controls">
              <button
                type="button"
                className="quiz-btn secondary"
                onClick={handlePrev}
                disabled={currentIndex === 0}
              >
                <i className="fa-solid fa-chevron-left" /> Câu trước
              </button>

              <div className="quiz-bottom-center">
                {mode === "exam" && (
                  <button
                    type="button"
                    className="quiz-btn ghost"
                    onClick={() => setShowMatrixModal(!showMatrixModal)}
                  >
                    <i className="fa-solid fa-list-ol" /> Danh sách ({Object.keys(userAnswers).length}/{activeQuestionList.length})
                  </button>
                )}
              </div>

              <div className="quiz-bottom-right">
                {mode === "exam" && (
                  <button
                    type="button"
                    className="quiz-btn danger"
                    onClick={finishQuiz}
                  >
                    <i className="fa-solid fa-flag-checkered" /> Nộp bài
                  </button>
                )}

                {currentIndex < activeQuestionList.length - 1 ? (
                  <button
                    type="button"
                    className="quiz-btn primary"
                    onClick={handleNext}
                  >
                    Câu tiếp <i className="fa-solid fa-chevron-right" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="quiz-btn success"
                    onClick={finishQuiz}
                  >
                    <i className="fa-solid fa-check-double" /> Xem kết quả
                  </button>
                )}
              </div>
            </div>

            {/* Subtle Keyboard Hint */}
            <div className="quiz-keyboard-hint">
              <span>Phím tắt: <strong>1-4</strong> / <strong>A-D</strong> chọn đáp án · <strong>H</strong> xem gợi ý · <strong>R</strong> đọc/dừng · <strong>E</strong> nghe giải thích · <strong>←</strong> <strong>→</strong> chuyển câu</span>
            </div>

            {/* Exam Mode Question Matrix Popover / Modal */}
            {mode === "exam" && showMatrixModal && (
              <div className="quiz-matrix-dropdown">
                <div className="quiz-matrix-header">
                  <span>Bảng câu hỏi ({Object.keys(userAnswers).length}/{activeQuestionList.length} đã làm)</span>
                  <button
                    type="button"
                    className="quiz-matrix-close-btn"
                    onClick={() => setShowMatrixModal(false)}
                  >
                    ✕ Đóng
                  </button>
                </div>
                <div className="quiz-matrix-grid">
                  {activeQuestionList.map((q, idx) => {
                    const answered = userAnswers[q.id] !== undefined;
                    const isCur = idx === currentIndex;
                    let mClass = "quiz-matrix-cell";
                    if (isCur) mClass += " current";
                    if (answered) mClass += " answered";
                    if (bookmarks.includes(q.id)) mClass += " starred";

                    return (
                      <button
                        key={q.id}
                        type="button"
                        className={mClass}
                        onClick={() => {
                          setCurrentIndex(idx);
                          setShowMatrixModal(false);
                        }}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Quiz Leaderboard Modal */}
        <QuizLeaderboardModal
          isOpen={showLeaderboardModal}
          onClose={() => setShowLeaderboardModal(false)}
          currentUserName={userName}
          defaultMode={mode === "exam" ? "exam" : mode === "smart" ? "smart" : "practice"}
          courseId={courseId}
        />

        {/* Lookup Modal & Edge-TTS Audio Settings Modal & Floating Toast */}
        {renderLookupModal()}
        {renderTtsModal()}
        {renderTtsToast()}
      </div>
    );
  }

  // ========================================================
  // RENDER 3: LOBBY / CONFIGURATION SCREEN (BẢNG ĐIỀU KHIỂN)
  // ========================================================
  return (
    <div className="quiz-container">
      <div className="quiz-dashboard">
        {/* Course Switcher Bar */}
        <div className="quiz-course-switcher" role="tablist" aria-label="Chọn học phần trắc nghiệm">
          {QUIZ_COURSES.map((course) => {
            const isActive = course.id === courseId;
            return (
              <button
                key={course.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`quiz-course-card ${isActive ? "active" : ""}`}
                onClick={() => switchCourse(course.id)}
              >
                <div className="quiz-course-icon">
                  <i className={course.icon} />
                </div>
                <div className="quiz-course-meta">
                  <div className="quiz-course-title-row">
                    <strong>{course.title}</strong>
                    <span className="quiz-course-badge">{course.badge}</span>
                  </div>
                  <span className="quiz-course-sub">{course.subtitle}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Header Bar */}
        <div className="quiz-dashboard-header">
          <div className="quiz-dh-title-wrap">
            <h1 className="quiz-dh-title">{activeCourse.title}</h1>
            <p className="quiz-dh-subtitle">{activeCourse.subtitle}</p>
          </div>
          <div className="quiz-dh-chips">
            <button
              type="button"
              className="quiz-lb-trigger-btn"
              onClick={() => setShowLookupModal(true)}
              title="Tra cứu nhanh công thức & câu hỏi"
            >
              <i className="fa-solid fa-square-root-variable text-blue" />
              <span>Công thức &amp; Tra cứu</span>
            </button>
            <button
              type="button"
              className="quiz-lb-trigger-btn"
              onClick={() => setShowLeaderboardModal(true)}
              title="Xem Bảng Vàng vinh danh"
            >
              <i className="fa-solid fa-trophy text-gold" />
              <span>Bảng Vàng 🏆</span>
            </button>
            <div className="quiz-chip">
              <i className="fa-solid fa-database text-blue" />
              <span><strong>{activeCourse.questions.length}</strong> câu hỏi</span>
            </div>
            <div className="quiz-chip">
              <i className="fa-solid fa-star text-gold" />
              <span><strong>{bookmarks.length}</strong> đã lưu ⭐</span>
            </div>
            <div className="quiz-chip">
              <i className="fa-solid fa-triangle-exclamation text-red" />
              <span><strong>{mistakes.length}</strong> câu sai</span>
            </div>
          </div>
        </div>

        {/* Mastery Progress Bar */}
        <div className="quiz-mastery-bar-card">
          <div className="quiz-mastery-top">
            <div className="quiz-mastery-title">
              <i className="fa-solid fa-brain text-blue" />
              <span>Tiến độ thành thạo học phần ({masteryStats.mastered}/{masteryStats.total} thuộc lòng · {masteryStats.masteryPercent}%)</span>
            </div>
            <div className="quiz-mastery-badges">
              <span className="quiz-m-pill mastered">✓ Thuộc: {masteryStats.mastered}</span>
              <span className="quiz-m-pill learning">⚡ Đang ôn: {masteryStats.learning}</span>
              <span className="quiz-m-pill unseen">○ Chưa làm: {masteryStats.unseen}</span>
              {masteryStats.dueForReview > 0 && (
                <span className="quiz-m-pill due">⏰ Đến hạn: {masteryStats.dueForReview}</span>
              )}
            </div>
          </div>
          <div className="quiz-mastery-track">
            <div
              className="quiz-mastery-fill-mastered"
              style={{ width: `${masteryStats.masteryPercent}%` }}
            />
            <div
              className="quiz-mastery-fill-learning"
              style={{
                width: `${
                  masteryStats.total > 0
                    ? Math.min(100 - masteryStats.masteryPercent, Math.round((masteryStats.learning / masteryStats.total) * 100))
                    : 0
                }%`,
              }}
            />
          </div>
        </div>

        {/* Main 2-Column Split */}
        <div className="quiz-dashboard-body">
          {/* Left Column: Topics / Chapters */}
          <div className="quiz-db-column left">
            <div className="quiz-section-header-row">
              <div className="quiz-section-label">
                <i className="fa-solid fa-book-bookmark text-blue" /> 1. Chọn nội dung ôn tập
              </div>
              <button
                type="button"
                className={`quiz-mix-toggle-btn ${isMixMode ? "active" : ""}`}
                onClick={toggleMixMode}
                title="Chọn nhiều chương yếu để trộn chung 1 đề"
              >
                <i className="fa-solid fa-shuffle" />
                <span>{isMixMode ? `Mix (${mixedTopics.length})` : "Mix chương"}</span>
              </button>
            </div>

            {isMixMode && (
              <div className="quiz-mix-toolbar">
                <div className="quiz-mix-stats">
                  <i className="fa-solid fa-layer-group text-blue" />
                  <span>
                    Đã chọn <strong>{mixedTopics.length}</strong> mục ·{" "}
                    <strong>{availableQuestions.length}</strong> câu
                  </span>
                </div>
                <div className="quiz-mix-actions">
                  <button
                    type="button"
                    className="quiz-mix-action-btn weak"
                    onClick={handleSelectWeakChapters}
                    title="Tự chọn các chương từng sai hoặc điểm dưới 75%"
                  >
                    <i className="fa-solid fa-crosshairs" /> Chương yếu
                  </button>
                  <button
                    type="button"
                    className="quiz-mix-action-btn"
                    onClick={() => {
                      if (soundEnabled) playSound("click");
                      setMixedTopics(individualChapterIds);
                    }}
                  >
                    Tất cả
                  </button>
                  <button
                    type="button"
                    className="quiz-mix-action-btn"
                    onClick={() => {
                      if (soundEnabled) playSound("click");
                      setMixedTopics([]);
                    }}
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>
            )}

            <div className="quiz-topics-list">
              {activeCourse.topics
                .filter((t) => !(isMixMode && (t.id === "all" || t.id === "cstm2_all")))
                .map((topic) => {
                  const isSelected = isMixMode
                    ? mixedTopics.includes(topic.id)
                    : selectedTopic === topic.id;
                  const health = topicHealthMap[topic.id];
                  const showHealthPill =
                    topic.id !== "all" &&
                    topic.id !== "cstm2_all" &&
                    health &&
                    (health.mistakeCount > 0 || health.answered > 0);
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      className={`quiz-topic-item ${isSelected ? "selected" : ""} ${
                        isMixMode ? "mix-item" : ""
                      }`}
                      onClick={() => {
                        if (isMixMode) {
                          toggleMixedTopic(topic.id);
                        } else {
                          if (soundEnabled) playSound("click");
                          setSelectedTopic(topic.id);
                        }
                      }}
                    >
                      <div className="quiz-topic-left">
                        {isMixMode && (
                          <i
                            className={`quiz-topic-checkbox fa-solid ${
                              isSelected ? "fa-square-check checked" : "fa-square"
                            }`}
                          />
                        )}
                        <i className={`${topic.icon} quiz-topic-icon`} />
                        <div className="quiz-topic-texts">
                          <strong>{topic.title}</strong>
                          <span>{topic.desc}</span>
                        </div>
                      </div>
                      <div className="quiz-topic-right">
                        {showHealthPill && (
                          <span
                            className={`quiz-topic-health ${
                              health.isWeak
                                ? "weak"
                                : health.accuracyPct >= 85
                                ? "good"
                                : "mid"
                            }`}
                          >
                            {health.mistakeCount > 0
                              ? `${health.mistakeCount} sai`
                              : `${health.accuracyPct}%`}
                          </span>
                        )}
                        <span className="quiz-topic-count">{topic.badge}</span>
                      </div>
                    </button>
                  );
                })}

              {/* Special Notebooks */}
              {bookmarks.length > 0 && (
                <button
                  type="button"
                  className={`quiz-topic-item special gold ${
                    (isMixMode ? mixedTopics.includes("bookmarks") : selectedTopic === "bookmarks")
                      ? "selected"
                      : ""
                  } ${isMixMode ? "mix-item" : ""}`}
                  onClick={() => {
                    if (isMixMode) {
                      toggleMixedTopic("bookmarks");
                    } else {
                      if (soundEnabled) playSound("click");
                      setSelectedTopic("bookmarks");
                    }
                  }}
                >
                  <div className="quiz-topic-left">
                    {isMixMode && (
                      <i
                        className={`quiz-topic-checkbox fa-solid ${
                          mixedTopics.includes("bookmarks") ? "fa-square-check checked" : "fa-square"
                        }`}
                      />
                    )}
                    <i className="fa-solid fa-star quiz-topic-icon text-gold" />
                    <div className="quiz-topic-texts">
                      <strong>Câu hỏi đã gắn sao ⭐</strong>
                      <span>Ôn lại các câu hỏi khó bạn đã lưu</span>
                    </div>
                  </div>
                  <span className="quiz-topic-count gold">{bookmarks.length} câu</span>
                </button>
              )}

              {mistakes.length > 0 && (
                <button
                  type="button"
                  className={`quiz-topic-item special red ${
                    (isMixMode ? mixedTopics.includes("mistakes") : selectedTopic === "mistakes")
                      ? "selected"
                      : ""
                  } ${isMixMode ? "mix-item" : ""}`}
                  onClick={() => {
                    if (isMixMode) {
                      toggleMixedTopic("mistakes");
                    } else {
                      if (soundEnabled) playSound("click");
                      setSelectedTopic("mistakes");
                    }
                  }}
                >
                  <div className="quiz-topic-left">
                    {isMixMode && (
                      <i
                        className={`quiz-topic-checkbox fa-solid ${
                          mixedTopics.includes("mistakes") ? "fa-square-check checked" : "fa-square"
                        }`}
                      />
                    )}
                    <i className="fa-solid fa-bolt quiz-topic-icon text-red" />
                    <div className="quiz-topic-texts">
                      <strong>Sổ tay câu sai</strong>
                      <span>Luyện lại toàn bộ các câu từng làm sai</span>
                    </div>
                  </div>
                  <span className="quiz-topic-count red">{mistakes.length} câu</span>
                </button>
              )}
            </div>
          </div>

          {/* Right Column: Settings & Start */}
          <div className="quiz-db-column right">
            <div className="quiz-section-label">
              <i className="fa-solid fa-sliders text-blue" /> 2. Cấu hình &amp; Bắt đầu
            </div>

            {/* User Display Name Input for Leaderboard */}
            <div className="quiz-control-group quiz-username-group">
              <label className="quiz-control-label">
                <i className="fa-solid fa-user-tag text-blue" /> Tên thí sinh (ghi danh Bảng Vàng):
              </label>
              <div className="quiz-username-input-wrap">
                <input
                  type="text"
                  className="quiz-username-input"
                  placeholder="Nhập tên của bạn (VD: Minh Cơ Khí)..."
                  value={userName}
                  maxLength={30}
                  onChange={(e) => handleSaveUserName(e.target.value)}
                />
                {userName.trim() ? (
                  <span className="quiz-username-badge success">
                    <i className="fa-solid fa-check" /> Đã lưu
                  </span>
                ) : (
                  <span className="quiz-username-badge hint">
                    Tự động lưu
                  </span>
                )}
              </div>
            </div>

            {/* Mode Segmented Switcher */}
            <div className="quiz-control-group">
              <label className="quiz-control-label">Chế độ ôn:</label>
              <div className="quiz-segmented-control four-cols">
                <button
                  type="button"
                  className={`quiz-seg-btn ${mode === "smart" ? "active" : ""}`}
                  onClick={() => {
                    if (soundEnabled) playSound("click");
                    setMode("smart");
                  }}
                >
                  <i className="fa-solid fa-brain" /> Thông minh
                </button>
                <button
                  type="button"
                  className={`quiz-seg-btn ${mode === "practice" ? "active" : ""}`}
                  onClick={() => {
                    if (soundEnabled) playSound("click");
                    setMode("practice");
                  }}
                >
                  <i className="fa-solid fa-bullseye" /> Luyện tập
                </button>
                <button
                  type="button"
                  className={`quiz-seg-btn ${mode === "exam" ? "active" : ""}`}
                  onClick={() => {
                    if (soundEnabled) playSound("click");
                    setMode("exam");
                  }}
                >
                  <i className="fa-solid fa-clock" /> Thi thử
                </button>
                <button
                  type="button"
                  className={`quiz-seg-btn ${mode === "flashcard" ? "active" : ""}`}
                  onClick={() => {
                    if (soundEnabled) playSound("click");
                    setMode("flashcard");
                  }}
                >
                  <i className="fa-solid fa-clone" /> Flashcard
                </button>
              </div>
              <p className="quiz-mode-description">
                {mode === "smart" && "🧠 Thuật toán SRS ưu tiên câu từng sai, câu đến hạn ôn và câu chưa làm; có gợi ý & giải thích tức thì."}
                {mode === "practice" && "✓ Biết đáp án ngay sau khi chọn, có giải thích cốt lõi từng câu, không tính giờ."}
                {mode === "exam" && "✓ Bấm giờ đếm ngược, tự do đổi đáp án, nộp bài tính điểm xếp loại như thi thật."}
                {mode === "flashcard" && "✓ Lật thẻ 2 mặt ghi nhớ nhanh kiến thức, tự đánh giá mức độ ghi nhớ."}
              </p>
            </div>

            {/* Number of questions — interactive range slider */}
            <div className="quiz-control-group">
              <div className="quiz-count-header">
                <label className="quiz-control-label" htmlFor="quiz-count-slider">
                  Số lượng câu:
                </label>
                <div className="quiz-count-readout">
                  <strong>{effectiveQuestionCount}</strong>
                  <span>/ {availableQuestions.length} câu</span>
                  {availableQuestions.length > 0 &&
                    effectiveQuestionCount === availableQuestions.length && (
                      <em className="quiz-count-all-tag">TẤT CẢ</em>
                    )}
                </div>
              </div>

              <div className="quiz-count-slider-wrap">
                <input
                  id="quiz-count-slider"
                  type="range"
                  className="quiz-count-slider"
                  min={1}
                  max={Math.max(1, availableQuestions.length)}
                  step={1}
                  value={Math.max(1, effectiveQuestionCount)}
                  disabled={availableQuestions.length === 0}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                  style={
                    {
                      "--slider-pct": `${
                        availableQuestions.length <= 1
                          ? availableQuestions.length === 1
                            ? 100
                            : 0
                          : Math.round(
                              ((effectiveQuestionCount - 1) / (availableQuestions.length - 1)) * 100
                            )
                      }%`,
                    } as React.CSSProperties
                  }
                  aria-label="Kéo chọn số lượng câu hỏi"
                />
              </div>

              <div className="quiz-count-scale">
                <button
                  type="button"
                  className="quiz-count-jump-btn"
                  disabled={availableQuestions.length === 0}
                  onClick={() => setQuestionCount(1)}
                >
                  1 câu
                </button>

                <div className="quiz-count-stepper">
                  <button
                    type="button"
                    disabled={availableQuestions.length === 0 || effectiveQuestionCount <= 1}
                    onClick={() => setQuestionCount(Math.max(1, effectiveQuestionCount - 1))}
                    aria-label="Giảm 1 câu"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, availableQuestions.length)}
                    value={effectiveQuestionCount || ""}
                    disabled={availableQuestions.length === 0}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (!Number.isNaN(val)) {
                        setQuestionCount(Math.min(Math.max(1, val), availableQuestions.length));
                      }
                    }}
                    aria-label="Nhập số câu hỏi"
                  />
                  <button
                    type="button"
                    disabled={
                      availableQuestions.length === 0 ||
                      effectiveQuestionCount >= availableQuestions.length
                    }
                    onClick={() =>
                      setQuestionCount(
                        Math.min(availableQuestions.length, effectiveQuestionCount + 1)
                      )
                    }
                    aria-label="Tăng 1 câu"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  className="quiz-count-jump-btn"
                  disabled={availableQuestions.length === 0}
                  onClick={() => setQuestionCount(availableQuestions.length)}
                >
                  Tất cả ({availableQuestions.length})
                </button>
              </div>
            </div>

            {/* Toggles */}
            <div className="quiz-control-group">
              <label className="quiz-control-label">Tùy chọn:</label>
              <div className="quiz-toggles-row">
                <label className="quiz-toggle-item">
                  <input
                    type="checkbox"
                    checked={shuffleQuestions}
                    onChange={(e) => setShuffleQuestions(e.target.checked)}
                  />
                  <span>Xáo trộn câu</span>
                </label>
                <label className="quiz-toggle-item">
                  <input
                    type="checkbox"
                    checked={shuffleOptions}
                    onChange={(e) => setShuffleOptions(e.target.checked)}
                  />
                  <span>Xáo trộn đáp án</span>
                </label>
                <label className="quiz-toggle-item">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={toggleSound}
                  />
                  <span>Âm thanh</span>
                </label>
                <button
                  type="button"
                  className="quiz-tool-btn"
                  onClick={() => setShowTtsModal(true)}
                  title="Cài đặt giọng đọc Google Tiếng Việt"
                  style={{ width: "auto", padding: "4px 10px", fontSize: "12px", gap: "6px" }}
                >
                  <i className="fa-solid fa-volume-high text-blue" />
                  <span>Giọng đọc AI</span>
                </button>
              </div>
            </div>

            {/* Launch CTA */}
            <button
              type="button"
              className="quiz-launch-btn"
              onClick={() => startQuiz()}
              disabled={availableQuestions.length === 0}
            >
              <span>
                {availableQuestions.length === 0
                  ? isMixMode
                    ? "Chọn ít nhất 1 chương để bắt đầu"
                    : "Chưa có câu hỏi trong mục này"
                  : isMixMode
                  ? `Bắt đầu Mix ${mixedTopics.length} chương (${effectiveQuestionCount} câu)`
                  : `Bắt đầu ôn tập (${effectiveQuestionCount} câu)`}
              </span>
              <i className="fa-solid fa-arrow-right" />
            </button>
          </div>
        </div>
      </div>

      {/* Lookup Modal & Edge-TTS Audio Settings Modal */}
      {renderLookupModal()}
      {renderTtsModal()}
      {renderTtsToast()}

      {/* Quiz Leaderboard Modal */}
      <QuizLeaderboardModal
        isOpen={showLeaderboardModal}
        onClose={() => setShowLeaderboardModal(false)}
        currentUserName={userName}
        defaultMode={mode === "exam" ? "exam" : mode === "smart" ? "smart" : "practice"}
        courseId={courseId}
      />
    </div>
  );
}
