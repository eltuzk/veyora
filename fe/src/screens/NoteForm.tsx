// Add / edit a note (docs/SPEC.md, "Các màn hình MVP"). The backend generates its cards.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { NoteDto, NoteWithCardsDto } from "shared";
import { api, errorText } from "../api.js";
import { deckTree } from "../lib/decks.js";
import { href } from "../lib/route.js";

type Fields = Pick<
  NoteDto,
  "word" | "ipa" | "meaning" | "example" | "example_translated" | "synonym" | "word_family" | "source"
> & { tags: string; deck_id: string };

const EMPTY: Omit<Fields, "deck_id"> = {
  word: "",
  ipa: "",
  meaning: "",
  example: "",
  example_translated: "",
  synonym: "",
  word_family: "",
  source: "",
  tags: "",
};

const LABELS: { key: keyof Omit<Fields, "deck_id">; label: string; multiline?: boolean; hint?: string }[] = [
  { key: "word", label: "Word" },
  { key: "ipa", label: "IPA" },
  { key: "meaning", label: "Meaning", multiline: true },
  { key: "example", label: "Example", multiline: true },
  { key: "example_translated", label: "Example (dịch)", multiline: true },
  { key: "synonym", label: "Synonym", hint: "có dữ liệu → sinh thẻ synonym" },
  { key: "word_family", label: "Word family", multiline: true, hint: "có dữ liệu → sinh thẻ word family" },
  { key: "source", label: "Source", hint: "vd Cam10-Test2-P1" },
  { key: "tags", label: "Tags", hint: "cách nhau bằng dấu cách" },
];

function fromNote(n: NoteDto): Fields {
  return {
    deck_id: n.deck_id,
    word: n.word,
    ipa: n.ipa,
    meaning: n.meaning,
    example: n.example,
    example_translated: n.example_translated,
    synonym: n.synonym,
    word_family: n.word_family,
    source: n.source,
    tags: n.tags.join(" "),
  };
}

function toBody(f: Fields) {
  return { ...f, word: f.word.trim(), tags: f.tags.split(/\s+/).filter(Boolean) };
}

interface Props {
  /** Edit this note; omit to add new notes. */
  note?: NoteDto;
  initialDeckId?: string | undefined;
  onSaved?: (saved: NoteWithCardsDto) => void;
  onCancel?: () => void;
}

export function NoteForm({ note, initialDeckId, onSaved, onCancel }: Props) {
  const qc = useQueryClient();
  const decks = useQuery({ queryKey: ["decks"], queryFn: api.decks });
  const [fields, setFields] = useState<Fields>(() =>
    note ? fromNote(note) : { ...EMPTY, deck_id: initialDeckId ?? "" },
  );
  const [added, setAdded] = useState<string | null>(null);

  // Default to the first deck once they load.
  const deckId = fields.deck_id || decks.data?.[0]?.id || "";

  const save = useMutation({
    mutationFn: (f: Fields) => (note ? api.updateNote(note.id, toBody(f)) : api.createNote(toBody(f))),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ["counts"] });
      void qc.invalidateQueries({ queryKey: ["notes"] });
      if (note) {
        onSaved?.(saved);
        return;
      }
      setAdded(`Đã thêm "${saved.note.word}" (${saved.cards.length} thẻ).`);
      // Keep deck, source and tags for the next word of the same passage.
      setFields((f) => ({ ...EMPTY, deck_id: f.deck_id || deckId, source: f.source, tags: f.tags }));
      document.getElementById("field-word")?.focus();
    },
  });

  const set = (key: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setAdded(null);
    setFields((f) => ({ ...f, [key]: e.target.value }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (fields.word.trim() === "" || deckId === "") return;
    save.mutate({ ...fields, deck_id: deckId });
  };

  const noDecks = decks.isSuccess && decks.data.length === 0;

  return (
    <main className={note ? "" : "page"}>
      <form
        className="surface note-form"
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e);
          if (e.key === "Escape" && onCancel) onCancel();
        }}
      >
        <div className="section-head">
          <h2>{note ? "Sửa note" : "Thêm từ"}</h2>
          <span className="muted small">
            ⌘/Ctrl + Enter để lưu
            {!note && (
              <>
                {" · "}
                <a className="link" href={href({ name: "import", deckId: deckId || undefined })}>
                  Import CSV
                </a>
              </>
            )}
          </span>
        </div>
        {noDecks && <p className="error">Chưa có deck. Tạo deck ở trang Decks trước.</p>}

        <label className="field">
          <span>Deck</span>
          <select className="well" value={deckId} onChange={set("deck_id")}>
            {deckTree(decks.data ?? []).map(({ deck, depth, label }) => (
              <option key={deck.id} value={deck.id}>
                {"  ".repeat(depth) + label}
              </option>
            ))}
          </select>
        </label>

        {LABELS.map(({ key, label, multiline, hint }) => (
          <label className="field" key={key}>
            <span>
              {label}
              {hint && <em className="muted small"> · {hint}</em>}
            </span>
            {multiline ? (
              <textarea className="well" rows={2} value={fields[key]} onChange={set(key)} />
            ) : (
              <input
                id={`field-${key}`}
                className="well"
                value={fields[key]}
                onChange={set(key)}
                autoFocus={key === "word"}
                autoComplete="off"
                spellCheck={key === "word" || key === "synonym"}
              />
            )}
          </label>
        ))}

        {save.isError && <p className="error">{errorText(save.error)}</p>}
        {added && <p className="ok">{added}</p>}

        <div className="form-actions">
          {onCancel && (
            <button type="button" className="btn" onClick={onCancel}>
              Hủy
            </button>
          )}
          <button className="btn primary" disabled={save.isPending || fields.word.trim() === "" || deckId === ""}>
            {save.isPending ? "Đang lưu…" : note ? "Lưu" : "Thêm"}
          </button>
        </div>
      </form>
    </main>
  );
}
