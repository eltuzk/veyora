import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { StudyCounts } from "shared";
import { api, errorText } from "../api.js";
import { deckTree } from "../lib/decks.js";
import { href } from "../lib/route.js";

function Counts({ c }: { c: StudyCounts | undefined }) {
  return (
    <span className="counts">
      <span className={`count new ${c?.new ? "" : "zero"}`} title="Mới">
        {c?.new ?? 0}
      </span>
      <span className={`count learn ${c?.learning ? "" : "zero"}`} title="Đang học">
        {c?.learning ?? 0}
      </span>
      <span className={`count review ${c?.review ? "" : "zero"}`} title="Ôn tập">
        {c?.review ?? 0}
      </span>
    </span>
  );
}

export function Decks() {
  const qc = useQueryClient();
  const decks = useQuery({ queryKey: ["decks"], queryFn: api.decks });
  const counts = useQuery({ queryKey: ["counts"], queryFn: api.studyCounts, refetchInterval: 60_000 });
  const [name, setName] = useState("");

  const create = useMutation({
    mutationFn: (n: string) => api.createDeck(n),
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: ["decks"] });
      void qc.invalidateQueries({ queryKey: ["counts"] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteDeck(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["decks"] });
      void qc.invalidateQueries({ queryKey: ["counts"] });
    },
  });

  const rows = deckTree(decks.data ?? []);

  return (
    <main className="page">
      <section className="surface">
        <div className="section-head">
          <h2>Decks</h2>
          {rows.length > 0 && (
            <a className="btn primary" href={href({ name: "study", deckId: undefined })}>
              Ôn tất cả
            </a>
          )}
        </div>

        {decks.isPending && <p className="muted">Đang tải…</p>}
        {decks.isError && <p className="error">{errorText(decks.error)}</p>}
        {decks.isSuccess && rows.length === 0 && <p className="muted">Chưa có deck nào. Tạo deck đầu tiên bên dưới.</p>}

        {rows.length > 0 && (
          <ul className="deck-list">
            <li className="deck-row head">
              <span>Deck</span>
              <span className="counts">
                <span className="count new">Mới</span>
                <span className="count learn">Học</span>
                <span className="count review">Ôn</span>
              </span>
              <span />
            </li>
            {rows.map(({ deck, depth, label }) => (
              <li key={deck.id} className="deck-row" style={{ paddingLeft: `${12 + depth * 20}px` }}>
                <a className="deck-name" href={href({ name: "study", deckId: deck.id })} title={deck.name}>
                  {label}
                </a>
                <Counts c={counts.data?.[deck.id]} />
                <span className="row-actions">
                  <a className="icon-btn" href={href({ name: "add", deckId: deck.id })} title="Thêm từ vào deck này">
                    +
                  </a>
                  <a className="icon-btn" href={href({ name: "browse", deckId: deck.id })} title="Xem note trong deck">
                    ≡
                  </a>
                  <button
                    className="icon-btn"
                    title="Xóa deck (chỉ khi deck trống)"
                    onClick={() => {
                      if (window.confirm(`Xóa deck "${deck.name}"?`)) remove.mutate(deck.id);
                    }}
                  >
                    ×
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {remove.isError && (
          <p className="error">
            {errorText(remove.error).startsWith("deck_not_empty") ? "Deck còn note, không xóa được." : errorText(remove.error)}
          </p>
        )}

        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate(name.trim());
          }}
        >
          <input
            className="well"
            placeholder="Tên deck mới, vd ielts vocab::Cam10-Test2-P1"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn" disabled={create.isPending || name.trim() === ""}>
            Tạo deck
          </button>
        </form>
        {create.isError && (
          <p className="error">
            {errorText(create.error).startsWith("deck_exists") ? "Deck này đã có." : errorText(create.error)}
          </p>
        )}
      </section>
    </main>
  );
}
