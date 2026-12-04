// Import notes from `;`-separated CSV into one deck (docs/SPEC.md, "POST /notes/import").
// The server does a dry run as you edit, so the preview shows exactly what Import will do.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { CSV_COLUMNS, CSV_MAX_CHARS, csvToNotes } from "shared";
import type { CsvRowError, NoteImportResponse } from "shared";
import { api, errorText } from "../api.js";
import { deckTree } from "../lib/decks.js";
import { href } from "../lib/route.js";

const ERROR_TEXT: Record<CsvRowError, string> = {
  missing_word: "thiếu Word",
  too_many_columns: "thừa cột",
  invalid_field: "field không hợp lệ",
  duplicate_in_file: "trùng từ ở dòng trước",
  duplicate: "từ đã có trong deck",
};

const PREVIEW_ROWS = 8;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function Import({ initialDeckId }: { initialDeckId: string | undefined }) {
  const qc = useQueryClient();
  const decks = useQuery({ queryKey: ["decks"], queryFn: api.decks });
  const [deckChoice, setDeckChoice] = useState(initialDeckId ?? "");
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [done, setDone] = useState<NoteImportResponse | null>(null);

  const deckId = deckChoice || decks.data?.[0]?.id || "";
  const local = useMemo(() => (csv.trim() === "" ? null : csvToNotes(csv)), [csv]);
  const debouncedCsv = useDebounced(csv, 400);
  const tooBig = csv.length > CSV_MAX_CHARS;

  const dry = useQuery({
    queryKey: ["import-dry-run", deckId, allowDuplicates, debouncedCsv],
    queryFn: () => api.importNotes({ deck_id: deckId, csv: debouncedCsv, allow_duplicates: allowDuplicates, dry_run: true }),
    enabled: deckId !== "" && debouncedCsv.trim() !== "" && !tooBig,
    staleTime: Infinity,
    gcTime: 0,
  });

  const run = useMutation({
    mutationFn: () => api.importNotes({ deck_id: deckId, csv, allow_duplicates: allowDuplicates }),
    onSuccess: (res) => {
      setDone(res);
      setCsv("");
      setFileName(null);
      void qc.invalidateQueries({ queryKey: ["counts"] });
      void qc.invalidateQueries({ queryKey: ["notes"] });
    },
  });

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setDone(null);
    setFileName(file.name);
    setCsv(await file.text());
  };

  const preview = dry.data && debouncedCsv === csv ? dry.data : null;
  const deckName = decks.data?.find((d) => d.id === deckId)?.name;

  return (
    <main className="page">
      <section className="surface">
        <div className="section-head">
          <h2>Import CSV</h2>
          <a className="link small" href={href({ name: "add", deckId: deckId || undefined })}>
            Thêm từng từ
          </a>
        </div>

        <details className="help">
          <summary className="muted small">Định dạng file</summary>
          <p className="small">
            Dấu phân cách <code>;</code>, mã hóa UTF-8. Ô có <code>;</code> hoặc xuống dòng thì bọc trong <code>"…"</code>.
            Dòng đầu là header nếu có cột <code>word</code>; khi đó các cột đặt theo thứ tự nào cũng được. Không có header
            thì cột theo thứ tự:
          </p>
          <code className="mono small block">{CSV_COLUMNS.join(";")}</code>
          <p className="small">Tags cách nhau bằng dấu cách. Chỉ Word là bắt buộc.</p>
        </details>

        <label className="field">
          <span>Vào deck</span>
          <select className="well" value={deckId} onChange={(e) => setDeckChoice(e.target.value)}>
            {deckTree(decks.data ?? []).map(({ deck, depth, label }) => (
              <option key={deck.id} value={deck.id}>
                {"  ".repeat(depth) + label}
              </option>
            ))}
          </select>
        </label>
        {decks.isSuccess && decks.data.length === 0 && <p className="error">Chưa có deck. Tạo deck ở trang Decks trước.</p>}

        <div className="field">
          <span>File hoặc dán nội dung</span>
          <div className="inline-form">
            <label className="btn">
              Chọn file…
              <input
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                hidden
                onChange={(e) => {
                  void readFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {fileName && <span className="muted small file-name">{fileName}</span>}
          </div>
          <textarea
            className="well mono"
            rows={8}
            placeholder={"word;ipa;meaning\nabate;/əˈbeɪt/;giảm bớt"}
            value={csv}
            spellCheck={false}
            onChange={(e) => {
              setDone(null);
              setFileName(null);
              setCsv(e.target.value);
            }}
          />
        </div>

        <label className="check">
          <input type="checkbox" checked={allowDuplicates} onChange={(e) => setAllowDuplicates(e.target.checked)} />
          <span>Vẫn import từ đã có trong deck</span>
        </label>

        {tooBig && <p className="error">File quá lớn (tối đa {CSV_MAX_CHARS.toLocaleString()} ký tự).</p>}

        {local && local.rows.length > 0 && (
          <div className="preview">
            <table className="table">
              <thead>
                <tr>
                  <th>Dòng</th>
                  <th>Word</th>
                  <th>IPA</th>
                  <th>Meaning</th>
                  <th>Synonym</th>
                  <th>Tags</th>
                </tr>
              </thead>
              <tbody>
                {local.rows.slice(0, PREVIEW_ROWS).map(({ line, fields }) => (
                  <tr key={line}>
                    <td className="muted">{line}</td>
                    <td className="strong">{fields.word}</td>
                    <td className="muted">{fields.ipa}</td>
                    <td className="clip">{fields.meaning}</td>
                    <td className="clip">{fields.synonym}</td>
                    <td className="muted">{fields.tags.join(" ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {local.rows.length > PREVIEW_ROWS && (
              <p className="muted small">… và {local.rows.length - PREVIEW_ROWS} dòng nữa.</p>
            )}
          </div>
        )}

        {local && (
          <ImportSummary
            result={preview}
            pending={dry.isFetching || debouncedCsv !== csv}
            fallbackUnknown={local.unknown_columns}
          />
        )}
        {dry.isError && <p className="error">{errorText(dry.error)}</p>}
        {run.isError && <p className="error">{errorText(run.error)}</p>}

        {done && (
          <div className="banner">
            <p className="ok">
              Đã import {done.imported} note ({done.cards} thẻ) vào <strong>{deckName}</strong>.
            </p>
            <RowErrors errors={done.errors} />
            <p className="small">
              <a href={href({ name: "browse", deckId })}>Xem trong Browse</a> ·{" "}
              <a href={href({ name: "study", deckId })}>Ôn deck này</a>
            </p>
          </div>
        )}

        <div className="form-actions">
          <button
            className="btn primary"
            disabled={!preview || preview.imported === 0 || run.isPending || deckId === "" || tooBig}
            onClick={() => run.mutate()}
          >
            {run.isPending ? "Đang import…" : preview ? `Import ${preview.imported} note` : "Import"}
          </button>
        </div>
      </section>
    </main>
  );
}

function ImportSummary({
  result,
  pending,
  fallbackUnknown,
}: {
  result: NoteImportResponse | null;
  pending: boolean;
  fallbackUnknown: string[];
}) {
  const unknown = result?.unknown_columns ?? fallbackUnknown;
  return (
    <div className="import-summary">
      {unknown.length > 0 && (
        <p className="small">
          Bỏ qua cột không nhận ra: <code>{unknown.join(", ")}</code>
        </p>
      )}
      {result ? (
        <>
          <p>
            Sẽ thêm <strong>{result.imported}</strong> note, <strong>{result.cards}</strong> thẻ
            {result.header ? " (dòng đầu là header)" : ""}.
            {result.errors.length > 0 && <> Bỏ qua {result.errors.length} dòng:</>}
          </p>
          <RowErrors errors={result.errors} />
        </>
      ) : (
        pending && <p className="muted small">Đang kiểm tra…</p>
      )}
    </div>
  );
}

function RowErrors({ errors }: { errors: NoteImportResponse["errors"] }) {
  if (errors.length === 0) return null;
  return (
    <ul className="row-errors small">
      {errors.slice(0, 50).map((e) => (
        <li key={`${e.line}-${e.error}`}>
          <span className="muted">Dòng {e.line}</span> {e.word && <strong>{e.word}</strong>} — {ERROR_TEXT[e.error]}
          {e.message && <span className="muted"> ({e.message})</span>}
        </li>
      ))}
      {errors.length > 50 && <li className="muted">… và {errors.length - 50} dòng nữa.</li>}
    </ul>
  );
}
