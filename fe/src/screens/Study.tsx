// Study session (docs/SPEC.md, "Kiểu thẻ và luồng ôn" + "Queue và phiên học").
//
// The server decides the queue and computes every answer; this screen only shows
// the head of the last batch. After an answer it moves on at once, while the review
// is posted and the batch refetched in the background, one request at a time.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Rating } from "scheduler";
import type { CardDto, NoteDto, ReviewRequest, SettingsDto, StudyNextResponse } from "shared";
import { api, ApiError, errorText } from "../api.js";
import { checkAnswer } from "../lib/answer.js";
import type { AnswerCheck, DiffPart } from "../lib/answer.js";
import { href } from "../lib/route.js";
import { answerLabels, toSchedConfig } from "../lib/sched.js";
import { speak, stopSpeaking } from "../lib/speech.js";
import { NoteForm } from "./NoteForm.js";

interface Item {
  card: CardDto;
  note: NoteDto;
}

/** Answer time is capped like Anki's "maximum answer seconds" (default 60 s). */
const MAX_ANSWER_MS = 60_000;
const BATCH = 20;

const RATING_NAMES: Record<Rating, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
const RATING_CLASS: Record<Rating, string> = { 1: "again", 2: "hard", 3: "good", 4: "easy" };
const VERDICT_TEXT: Record<AnswerCheck["verdict"], string> = { correct: "Đúng", close: "Gần đúng", wrong: "Sai" };

const isTyped = (c: CardDto) => c.template === "typing" || c.template === "dictation";

async function postReview(body: ReviewRequest): Promise<void> {
  // Same id on every attempt: the server stores a review id once.
  for (let attempt = 0; ; attempt++) {
    try {
      await api.review(body);
      return;
    } catch (err) {
      const retriable = err instanceof ApiError && (err.status === 0 || err.status >= 500);
      if (!retriable || attempt >= 2) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

function useCountdown(target: Date | null, onDone: () => void): number | null {
  const [left, setLeft] = useState<number | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!target) {
      setLeft(null);
      return;
    }
    const tick = () => {
      const ms = target.getTime() - Date.now();
      setLeft(Math.max(0, ms));
      if (ms <= 0) {
        clearInterval(id);
        done.current();
      }
    };
    const id = setInterval(tick, 1000);
    tick();
    return () => clearInterval(id);
  }, [target]);
  return left;
}

function formatClock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function Study({ deckId, settings }: { deckId: string | undefined; settings: SettingsDto }) {
  const qc = useQueryClient();
  const cfg = useMemo(() => toSchedConfig(settings), [settings]);
  const voice = settings.tts_voice;

  const [items, setItems] = useState<Item[]>([]);
  const [counts, setCounts] = useState<StudyNextResponse["counts"] | null>(null);
  const [nextLearningDue, setNextLearningDue] = useState<Date | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [phase, setPhase] = useState<"front" | "back">("front");
  const [typed, setTyped] = useState("");
  const [check, setCheck] = useState<AnswerCheck | null>(null);
  const [shownAt, setShownAt] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  /** Answers posted this session, newest last, to find the note again on undo. */
  const history = useRef<{ logId: string; note: NoteDto }[]>([]);
  /** Bumped by every local change to the queue; an older fetch must not overwrite it. */
  const seq = useRef(0);
  /** Server calls run one after another, in the order they were made. */
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  const current = items[0];

  const load = useCallback(async () => {
    const at = seq.current;
    try {
      const res = await api.studyNext(deckId, BATCH);
      if (at !== seq.current) return;
      setCounts(res.counts);
      setNextLearningDue(res.next_learning_due ? new Date(res.next_learning_due) : null);
      setItems((prev) => {
        const shown = prev[0];
        if (!shown) return res.cards;
        // Keep the card on screen where it is; take the rest from the server.
        const fresh = res.cards.find((x) => x.card.id === shown.card.id) ?? shown;
        return [fresh, ...res.cards.filter((x) => x.card.id !== shown.card.id)];
      });
    } catch (err) {
      if (at === seq.current) setError(errorText(err));
    } finally {
      if (at === seq.current) setLoading(false);
    }
  }, [deckId]);

  /** Queue a server call, then refetch the batch. */
  const enqueue = useCallback(
    (work: () => Promise<unknown>) => {
      const run = chain.current.then(work).then(
        () => undefined,
        (err: unknown) => setError(errorText(err)),
      );
      chain.current = run.then(() => {
        void qc.invalidateQueries({ queryKey: ["counts"] });
        return load();
      });
      return run;
    },
    [load, qc],
  );

  useEffect(() => {
    void load();
    return stopSpeaking;
  }, [load]);

  const countdown = useCountdown(items.length === 0 ? nextLearningDue : null, () => void load());

  // A new card on screen: reset the face and the answer timer.
  const currentId = current?.card.id;
  useEffect(() => {
    setPhase("front");
    setTyped("");
    setCheck(null);
    setShownAt(Date.now());
  }, [currentId]);

  // Dictation plays the word on its own (Longman audio comes later; browser TTS for now).
  useEffect(() => {
    if (current && current.card.template === "dictation" && phase === "front") speak(current.note.word, voice);
  }, [currentId, phase]);

  const flip = () => {
    if (!current || phase !== "front") return;
    if (isTyped(current.card)) setCheck(checkAnswer(typed, current.note.word));
    setPhase("back");
  };

  const answer = (rating: Rating) => {
    if (!current || phase !== "back") return;
    const body: ReviewRequest = {
      id: crypto.randomUUID(),
      cardId: current.card.id,
      rating,
      reviewedAt: new Date().toISOString(),
      durationMs: Math.min(Math.max(Date.now() - shownAt, 0), MAX_ANSWER_MS),
      ...(isTyped(current.card) ? { typedAnswer: typed.slice(0, 1000) } : {}),
    };
    seq.current++;
    stopSpeaking();
    setError(null);
    history.current.push({ logId: body.id, note: current.note });
    setItems((prev) => prev.slice(1));
    if (items.length <= 1) setLoading(true);
    void enqueue(() =>
      postReview(body).catch((err: unknown) => {
        history.current = history.current.filter((h) => h.logId !== body.id);
        throw err;
      }),
    );
  };

  const undo = () => {
    if (busy) return;
    setBusy(true);
    seq.current++;
    setError(null);
    void enqueue(async () => {
      const res = await api.undo();
      const i = history.current.findIndex((h) => h.logId === res.log_id);
      const note = i >= 0 ? history.current[i]!.note : (await api.note(res.card.note_id)).note;
      if (i >= 0) history.current.splice(i, 1);
      seq.current++;
      setItems((prev) => [{ card: res.card, note }, ...prev.filter((x) => x.card.id !== res.card.id)]);
    }).finally(() => setBusy(false));
  };

  const suspend = () => {
    if (!current) return;
    const id = current.card.id;
    seq.current++;
    setError(null);
    setItems((prev) => prev.slice(1));
    if (items.length <= 1) setLoading(true);
    void enqueue(() => api.suspend(id));
  };

  const replay = () => {
    if (!current) return;
    // On the typing card's front the word is the answer.
    if (current.card.template === "typing" && phase === "front") return;
    speak(current.note.word, voice);
  };

  // Keyboard: Space/Enter flip, 1–4 rate, R audio, Z undo, E edit, S suspend.
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e: KeyboardEvent) => {
    if (editing || e.metaKey || e.ctrlKey || e.altKey) return;
    const inField = e.target instanceof HTMLElement && e.target.matches("input, textarea, select");
    if (inField) {
      // The answer box submits on Enter by itself; Esc leaves it so the other keys work.
      if (e.key === "Escape") (e.target as HTMLElement).blur();
      return;
    }
    const k = e.key.toLowerCase();
    if ((k === " " || k === "enter") && phase === "front") {
      e.preventDefault();
      flip();
    } else if (phase === "back" && ["1", "2", "3", "4"].includes(k)) {
      e.preventDefault();
      answer(Number(k) as Rating);
    } else if (["r", "z", "e", "s"].includes(k)) {
      // Otherwise the key also lands in the editor's autofocused Word field.
      e.preventDefault();
      if (k === "r") replay();
      else if (k === "z") undo();
      else if (k === "e" && current) setEditing(true);
      else if (k === "s") suspend();
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const labels = useMemo(
    () => (current && phase === "back" ? answerLabels(current.card, new Date(), cfg) : null),
    [currentId, phase, cfg],
  );

  return (
    <main className="page study">
      <div className="study-head">
        <a className="link" href={href({ name: "decks" })}>
          ← Decks
        </a>
        {counts && (
          <span className="counts big">
            <span className={`count new ${current?.card.queue_state === "new" ? "active" : ""}`}>{counts.new}</span>
            <span
              className={`count learn ${current && ["learning", "relearning"].includes(current.card.queue_state) ? "active" : ""}`}
            >
              {counts.learning}
            </span>
            <span className={`count review ${current?.card.queue_state === "review" ? "active" : ""}`}>
              {counts.review}
            </span>
          </span>
        )}
        <span className="study-tools">
          <button className="icon-btn" onClick={undo} disabled={busy} title="Undo (Z)">
            ↶
          </button>
          <button className="icon-btn" onClick={() => setEditing(true)} disabled={!current} title="Sửa note (E)">
            ✎
          </button>
          <button className="icon-btn" onClick={suspend} disabled={!current} title="Suspend (S)">
            ⏸
          </button>
        </span>
      </div>

      {error && (
        <p className="error banner" role="alert">
          {error}
        </p>
      )}

      {!current && loading && <section className="surface card-face muted center">Đang tải…</section>}

      {!current && !loading && (
        <section className="surface card-face center">
          {countdown !== null ? (
            <>
              <p className="muted">Hết thẻ đến hạn. Thẻ learning tiếp theo sau</p>
              <p className="countdown">{formatClock(countdown)}</p>
            </>
          ) : (
            <>
              <h2>Xong phần hôm nay</h2>
              <p className="muted">Không còn thẻ nào đến hạn trong deck này.</p>
              <a className="btn" href={href({ name: "decks" })}>
                Về Decks
              </a>
            </>
          )}
        </section>
      )}

      {current && (
        <>
          <CardView
            item={current}
            phase={phase}
            typed={typed}
            setTyped={setTyped}
            check={check}
            onSubmit={flip}
            onSpeak={(text) => speak(text, voice)}
            onReplay={replay}
          />
          <div className="answer-bar">
            {phase === "front" ? (
              <button className="btn primary wide" onClick={flip}>
                {isTyped(current.card) ? "Kiểm tra (Enter)" : "Hiện đáp án (Space)"}
              </button>
            ) : (
              ([1, 2, 3, 4] as const).map((r) => (
                <button
                  key={r}
                  className={`btn rate ${RATING_CLASS[r]} ${check?.suggested === r ? "suggested" : ""}`}
                  onClick={() => answer(r)}
                >
                  <span className="rate-ivl">{labels?.[r]}</span>
                  <span className="rate-name">
                    {RATING_NAMES[r]} <kbd>{r}</kbd>
                  </span>
                </button>
              ))
            )}
          </div>
          {current.card.leeched && <p className="muted small center">Thẻ này là leech (quên ≥ {settings.leech_threshold} lần).</p>}
        </>
      )}

      {editing && current && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setEditing(false)}>
          <NoteForm
            note={current.note}
            onCancel={() => setEditing(false)}
            onSaved={(saved) => {
              setItems((prev) => prev.map((x) => (x.note.id === saved.note.id ? { ...x, note: saved.note } : x)));
              setEditing(false);
            }}
          />
        </div>
      )}
    </main>
  );
}

// ---------- card faces ----------

function Text({ children, className = "" }: { children: string; className?: string }) {
  return children.trim() === "" ? null : <div className={`text ${className}`}>{children}</div>;
}

function SpeakButton({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button className="icon-btn speak" onClick={onClick} title={title} aria-label={title}>
      🔊
    </button>
  );
}

function BasicBack({ note, onSpeak }: { note: NoteDto; onSpeak: (text: string) => void }) {
  return (
    <>
      <Text className="ipa">{note.ipa}</Text>
      <Text className="meaning">{note.meaning}</Text>
      {note.example.trim() !== "" && (
        <div className="example">
          <Text>{note.example}</Text>
          <SpeakButton onClick={() => onSpeak(note.example)} title="Đọc câu ví dụ" />
        </div>
      )}
      <Text className="muted">{note.example_translated}</Text>
    </>
  );
}

function AnswerDiff({ check, typed }: { check: AnswerCheck; typed: string }) {
  const typedRow = (p: DiffPart, i: number) =>
    p.kind === "same" ? (
      <span key={i} className="ch ok">
        {p.typed}
      </span>
    ) : p.kind === "missing" ? (
      <span key={i} className="ch gap">
        -
      </span>
    ) : (
      <span key={i} className="ch bad">
        {p.typed}
      </span>
    );
  const expectedRow = (p: DiffPart, i: number) =>
    p.kind === "extra" ? null : (
      <span key={i} className={`ch ${p.kind === "same" ? "ok" : "fix"}`}>
        {p.expected}
      </span>
    );
  return (
    <div className={`answer-check ${check.verdict}`}>
      <span className="verdict">{VERDICT_TEXT[check.verdict]}</span>
      {check.verdict !== "correct" && (
        <div className="diff">
          <div>
            <span className="muted small">Bạn gõ</span>
            <code>{typed.trim() === "" ? <span className="muted">(bỏ trống)</span> : check.diff.map(typedRow)}</code>
          </div>
          <div>
            <span className="muted small">Đáp án</span>
            <code>{check.diff.map(expectedRow)}</code>
          </div>
        </div>
      )}
    </div>
  );
}

interface CardViewProps {
  item: Item;
  phase: "front" | "back";
  typed: string;
  setTyped: (s: string) => void;
  check: AnswerCheck | null;
  onSubmit: () => void;
  onSpeak: (text: string) => void;
  onReplay: () => void;
}

function CardView({ item, phase, typed, setTyped, check, onSubmit, onSpeak, onReplay }: CardViewProps) {
  const { card, note } = item;
  const back = phase === "back";

  const word = (
    <div className="word-line">
      <span className="word">{note.word}</span>
      <SpeakButton onClick={onReplay} title="Phát âm (R)" />
    </div>
  );

  const answerBox = (
    <form
      className="answer-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <input
        className="well answer-input"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        disabled={back}
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder="Gõ từ rồi Enter"
      />
    </form>
  );

  let front: React.ReactNode;
  let answer: React.ReactNode;
  switch (card.template) {
    case "basic":
      front = word;
      answer = <BasicBack note={note} onSpeak={onSpeak} />;
      break;
    case "synonym":
      front = (
        <>
          <div className="word-line">
            <span className="word">{note.word}</span>
          </div>
          <p className="prompt">synonym?</p>
        </>
      );
      answer = (
        <>
          <Text className="meaning strong">{note.synonym}</Text>
          <Text className="muted">{note.meaning}</Text>
        </>
      );
      break;
    case "word_family":
      front = (
        <>
          <div className="word-line">
            <span className="word">{note.word}</span>
          </div>
          <Text className="example">{note.example}</Text>
          <p className="prompt">các dạng từ?</p>
        </>
      );
      answer = <Text className="meaning">{note.word_family}</Text>;
      break;
    case "typing":
      front = (
        <>
          <Text className="meaning strong">{note.meaning}</Text>
          <Text className="ipa">{note.ipa}</Text>
          {answerBox}
        </>
      );
      answer = (
        <>
          {check && <AnswerDiff check={check} typed={typed} />}
          {word}
          <BasicBack note={note} onSpeak={onSpeak} />
        </>
      );
      break;
    case "dictation":
      front = (
        <>
          <button className="btn listen" onClick={onReplay} title="Nghe lại (R)">
            🔊 Nghe lại
          </button>
          {answerBox}
        </>
      );
      answer = (
        <>
          {check && <AnswerDiff check={check} typed={typed} />}
          {word}
          <BasicBack note={note} onSpeak={onSpeak} />
        </>
      );
      break;
  }

  // Typed cards replace the front by the comparison; the others keep it above the answer.
  return (
    <section className={`surface card-face template-${card.template}`}>
      <span className="template-tag">{card.template.replace("_", " ")}</span>
      {back && isTyped(card) ? null : front}
      {back && (
        <>
          {!isTyped(card) && <hr />}
          {answer}
        </>
      )}
    </section>
  );
}
