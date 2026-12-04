// Browse: search and filter notes, see their cards, edit, suspend, delete (docs/SPEC.md, "Các màn hình MVP").
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { CARD_FILTERS } from "shared";
import type { CardDto, CardFilter, DeckDto, NoteWithCardsDto, Template } from "shared";
import { ApiError, api, errorText } from "../api.js";
import { deckTree } from "../lib/decks.js";
import { href } from "../lib/route.js";
import { formatSpan } from "../lib/sched.js";
import { NoteForm } from "./NoteForm.js";

const PAGE = 50;

const FILTER_LABELS: Record<CardFilter, string> = {
  new: "Có thẻ mới",
  learning: "Có thẻ đang học",
  review: "Có thẻ ôn tập",
  suspended: "Có thẻ bị suspend",
  leech: "Có thẻ leech",
};

const TEMPLATE_SHORT: Record<Template, string> = {
  basic: "Basic",
  synonym: "Syn",
  word_family: "Fam",
  typing: "Typing",
  dictation: "Dict",
};

const STATE_LABEL: Record<CardDto["queue_state"], string> = {
  new: "Mới",
  learning: "Đang học",
  review: "Ôn tập",
  relearning: "Học lại",
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** "in 3d", "overdue 2d", "now" relative to `now`. */
export function dueText(card: CardDto, now: number): string {
  if (card.queue_state === "new") return `#${card.new_position + 1}`;
  const secs = (Date.parse(card.due) - now) / 1000;
  if (Math.abs(secs) < 60) return "bây giờ";
  return secs > 0 ? `sau ${formatSpan(secs)}` : `trễ ${formatSpan(-secs)}`;
}

function cardClass(card: CardDto): string {
  if (card.suspended) return "suspended";
  if (card.queue_state === "relearning") return "learning";
  return card.queue_state;
}

export function Browse({ initialDeckId }: { initialDeckId: string | undefined }) {
  const decks = useQuery({ queryKey: ["decks"], queryFn: api.decks });
  const [deck, setDeck] = useState(initialDeckId ?? "");
  const [text, setText] = useState("");
  const [tag, setTag] = useState("");
  const [card, setCard] = useState<CardFilter | "">("");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<NoteWithCardsDto | null>(null);
  const q = useDebounced(text.trim(), 300);
  const tagQ = useDebounced(tag.trim(), 300);

  const filters = { deck: deck || undefined, q: q || undefined, tag: tagQ || undefined, card: card || undefined };
  const list = useInfiniteQuery({
    queryKey: ["notes", filters],
    queryFn: ({ pageParam }) => api.notes({ ...filters, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const deckNames = new Map((decks.data ?? []).map((d: DeckDto) => [d.id, d.name]));
  const now = Date.now();

  return (
    <main className="page wide">
      <section className="surface">
        <div className="section-head">
          <h2>Browse</h2>
          <span className="muted small">{list.isSuccess ? `${total} note` : ""}</span>
        </div>

        <div className="filters">
          <input
            className="well"
            type="search"
            placeholder="Tìm trong word, meaning, synonym, source"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus
          />
          <select className="well" value={deck} onChange={(e) => setDeck(e.target.value)}>
            <option value="">Mọi deck</option>
            {deckTree(decks.data ?? []).map(({ deck: d, depth, label }) => (
              <option key={d.id} value={d.id}>
                {"  ".repeat(depth) + label}
              </option>
            ))}
          </select>
          <select className="well" value={card} onChange={(e) => setCard(e.target.value as CardFilter | "")}>
            <option value="">Mọi thẻ</option>
            {CARD_FILTERS.map((f) => (
              <option key={f} value={f}>
                {FILTER_LABELS[f]}
              </option>
            ))}
          </select>
          <input className="well" placeholder="Tag" value={tag} onChange={(e) => setTag(e.target.value)} />
        </div>

        {list.isPending && <p className="muted">Đang tải…</p>}
        {list.isError && <p className="error">{errorText(list.error)}</p>}
        {list.isSuccess && items.length === 0 && <p className="muted">Không có note nào khớp.</p>}

        <ul className="note-list">
          {items.map((n) => (
            <li key={n.note.id} className={`note-row ${open === n.note.id ? "open" : ""}`}>
              <button className="note-summary" onClick={() => setOpen(open === n.note.id ? null : n.note.id)}>
                <span className="note-word">{n.note.word}</span>
                <span className="note-meaning muted">{n.note.meaning.split("\n")[0]}</span>
                <span className="chips">
                  {n.cards.map((c) => (
                    <span key={c.id} className={`chip ${cardClass(c)}`} title={`${c.template}: ${STATE_LABEL[c.queue_state]}`}>
                      {TEMPLATE_SHORT[c.template]}
                    </span>
                  ))}
                </span>
                <span className="note-deck muted small">{deckNames.get(n.note.deck_id)?.split("::").pop()}</span>
              </button>
              {open === n.note.id && (
                <NoteDetail
                  item={n}
                  deckName={deckNames.get(n.note.deck_id) ?? ""}
                  now={now}
                  onEdit={() => setEditing(n)}
                  onDeleted={() => setOpen(null)}
                />
              )}
            </li>
          ))}
        </ul>

        {list.hasNextPage && (
          <div className="center">
            <button className="btn" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
              {list.isFetchingNextPage ? "Đang tải…" : `Tải thêm (${total - items.length})`}
            </button>
          </div>
        )}
      </section>

      {editing && <EditModal item={editing} onClose={() => setEditing(null)} />}
    </main>
  );
}

function NoteDetail({
  item,
  deckName,
  now,
  onEdit,
  onDeleted,
}: {
  item: NoteWithCardsDto;
  deckName: string;
  now: number;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["notes"] });
    void qc.invalidateQueries({ queryKey: ["counts"] });
  };
  const toggle = useMutation({
    mutationFn: (c: CardDto) => (c.suspended ? api.unsuspend(c.id) : api.suspend(c.id)),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteNote(item.note.id),
    onSuccess: () => {
      onDeleted();
      refresh();
    },
  });
  const { note } = item;

  return (
    <div className="note-detail">
      <dl className="note-fields">
        <dt>Deck</dt>
        <dd>{deckName}</dd>
        {note.ipa && (
          <>
            <dt>IPA</dt>
            <dd className="ipa">{note.ipa}</dd>
          </>
        )}
        {note.meaning && (
          <>
            <dt>Meaning</dt>
            <dd className="text">{note.meaning}</dd>
          </>
        )}
        {note.example && (
          <>
            <dt>Example</dt>
            <dd className="text">
              <em>{note.example}</em>
              {note.example_translated && <div className="muted">{note.example_translated}</div>}
            </dd>
          </>
        )}
        {note.synonym && (
          <>
            <dt>Synonym</dt>
            <dd>{note.synonym}</dd>
          </>
        )}
        {note.word_family && (
          <>
            <dt>Word family</dt>
            <dd className="text">{note.word_family}</dd>
          </>
        )}
        {(note.source || note.tags.length > 0) && (
          <>
            <dt>Source · tags</dt>
            <dd>
              {note.source}
              {note.tags.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>

      <table className="table cards-table">
        <thead>
          <tr>
            <th>Thẻ</th>
            <th>Trạng thái</th>
            <th>Đến hạn</th>
            <th>Interval</th>
            <th>Ôn / quên</th>
            <th>S · D</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {item.cards.map((c) => (
            <tr key={c.id} className={c.suspended ? "dim" : ""}>
              <td>{c.template}</td>
              <td>
                <span className={`chip ${cardClass(c)}`}>{c.suspended ? "Suspend" : STATE_LABEL[c.queue_state]}</span>
                {c.leeched && <span className="chip leech">Leech</span>}
              </td>
              <td>{dueText(c, now)}</td>
              <td>{c.queue_state === "review" || c.queue_state === "relearning" ? `${c.scheduled_days}d` : "—"}</td>
              <td>
                {c.reps} / {c.lapses}
              </td>
              <td className="muted">
                {c.stability === null ? "—" : `${c.stability.toFixed(1)} · ${c.difficulty?.toFixed(1)}`}
              </td>
              <td>
                <button className="btn small-btn" onClick={() => toggle.mutate(c)} disabled={toggle.isPending}>
                  {c.suspended ? "Bỏ suspend" : "Suspend"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {toggle.isError && <p className="error small">{errorText(toggle.error)}</p>}

      <div className="form-actions">
        <a className="link small" href={href({ name: "study", deckId: note.deck_id })}>
          Ôn deck này
        </a>
        <button
          className="btn"
          onClick={() => {
            if (window.confirm(`Xóa note "${note.word}" và các thẻ của nó?`)) remove.mutate();
          }}
          disabled={remove.isPending}
        >
          Xóa
        </button>
        <button className="btn primary" onClick={onEdit}>
          Sửa
        </button>
      </div>
      {remove.isError && (
        <p className="error small">
          {remove.error instanceof ApiError && remove.error.code === "note_has_reviews"
            ? "Note đã có lịch sử ôn nên không xóa được. Suspend các thẻ thay vì xóa."
            : errorText(remove.error)}
        </p>
      )}
    </div>
  );
}

function EditModal({ item, onClose }: { item: NoteWithCardsDto; onClose: () => void }) {
  const qc = useQueryClient();
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <NoteForm
        note={item.note}
        onCancel={onClose}
        onSaved={() => {
          void qc.invalidateQueries({ queryKey: ["notes"] });
          onClose();
        }}
      />
    </div>
  );
}
