// CSV import of notes (docs/SPEC.md, "POST /notes/import": `;`-separated, into one deck).
// Shared so the frontend can preview exactly what the backend will import.
import { z } from "zod";

/** Column order when the file has no header row. */
export const CSV_COLUMNS = [
  "word",
  "ipa",
  "meaning",
  "example",
  "example_translated",
  "synonym",
  "word_family",
  "source",
  "tags",
] as const;
export type CsvColumn = (typeof CSV_COLUMNS)[number];

export const CSV_MAX_CHARS = 2_000_000;
export const CSV_MAX_ROWS = 5000;

export interface CsvRecord {
  /** 1-based line where the record starts. */
  line: number;
  cells: string[];
}

/**
 * Split `;`-separated text into records. Quotes follow RFC 4180: a quoted
 * cell may hold `;`, newlines and `""` for a quote. Accepts LF or CRLF and a
 * leading BOM; skips blank lines. An unterminated quote runs to the end.
 */
export function parseCsv(text: string, sep = ";"): CsvRecord[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  let i = 0;

  const endRecord = () => {
    cells.push(cell);
    if (!(cells.length === 1 && cells[0]!.trim() === "")) out.push({ line: start, cells });
    cells = [];
    cell = "";
  };

  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      i++;
      continue;
    }
    if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (ch === sep) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\r" && src[i + 1] === "\n") {
      // the \n ends the record
    } else if (ch === "\n" || ch === "\r") {
      endRecord();
      line++;
      start = line;
    } else {
      cell += ch;
    }
    i++;
  }
  if (cell !== "" || cells.length > 0) endRecord();
  return out;
}

const HEADER_ALIASES: Record<string, CsvColumn> = Object.fromEntries(
  CSV_COLUMNS.map((c) => [c.replace(/_/g, ""), c] as const),
);

function headerKey(cell: string): string {
  return cell.trim().toLowerCase().replace(/[\s_-]/g, "");
}

function isHeader(cells: string[]): boolean {
  const keys = cells.map(headerKey);
  if (keys[0] === "word") return true;
  return keys.includes("word") && keys.filter((k) => k in HEADER_ALIASES).length >= 2;
}

const ImportFieldsSchema = z.strictObject({
  word: z.string().trim().min(1).max(200),
  ipa: z.string().max(5000),
  meaning: z.string().max(5000),
  example: z.string().max(5000),
  example_translated: z.string().max(5000),
  synonym: z.string().max(5000),
  word_family: z.string().max(5000),
  source: z.string().max(200),
  tags: z.array(z.string().min(1).max(100)).max(50),
});
export type ImportFields = z.infer<typeof ImportFieldsSchema>;

export type CsvRowError = "missing_word" | "too_many_columns" | "invalid_field" | "duplicate_in_file" | "duplicate";

export interface CsvRowProblem {
  line: number;
  /** The row's word, when it has one. */
  word: string;
  error: CsvRowError;
  message?: string;
}

export interface CsvNotes {
  /** The first row named the columns. */
  header: boolean;
  /** Columns in file order (`null` = ignored). */
  columns: (CsvColumn | null)[];
  /** Header cells that match no column; those columns are ignored. */
  unknown_columns: string[];
  rows: { line: number; fields: ImportFields }[];
  errors: CsvRowProblem[];
}

/** Lowercased, trimmed, NFC: how duplicate words are compared. */
export function wordKey(word: string): string {
  return word.trim().normalize("NFC").toLowerCase();
}

/**
 * Read notes from CSV text. The first row is a header naming the columns (any
 * order, `example translated` = `example_translated`) when its first cell is
 * `word`, or when it has a `word` cell and another known column name;
 * otherwise columns follow CSV_COLUMNS. Tags are separated by spaces.
 * Duplicate words inside the file are reported after their first occurrence.
 */
export function csvToNotes(text: string): CsvNotes {
  const records = parseCsv(text);
  const first = records[0];
  const header = first !== undefined && isHeader(first.cells);
  let columns: (CsvColumn | null)[] = [...CSV_COLUMNS];
  const unknown: string[] = [];
  if (header) {
    columns = first.cells.map((cell) => {
      const col = HEADER_ALIASES[headerKey(cell)] ?? null;
      if (col === null && cell.trim() !== "") unknown.push(cell.trim());
      return col;
    });
  }

  const rows: CsvNotes["rows"] = [];
  const errors: CsvRowProblem[] = [];
  const seen = new Set<string>();
  for (const rec of header ? records.slice(1) : records) {
    const raw: Record<string, string> = {};
    columns.forEach((col, idx) => {
      if (col !== null && rec.cells[idx] !== undefined) raw[col] = rec.cells[idx]!;
    });
    const word = (raw.word ?? "").trim();
    // Trailing empty cells (a stray `;`) are not extra columns.
    let width = rec.cells.length;
    while (width > 0 && rec.cells[width - 1]!.trim() === "") width--;
    if (width > columns.length) {
      errors.push({ line: rec.line, word, error: "too_many_columns", message: `${width} > ${columns.length}` });
      continue;
    }
    if (word === "") {
      errors.push({ line: rec.line, word, error: "missing_word" });
      continue;
    }
    const parsed = ImportFieldsSchema.safeParse({
      word,
      ipa: (raw.ipa ?? "").trim(),
      meaning: (raw.meaning ?? "").trim(),
      example: (raw.example ?? "").trim(),
      example_translated: (raw.example_translated ?? "").trim(),
      synonym: (raw.synonym ?? "").trim(),
      word_family: (raw.word_family ?? "").trim(),
      source: (raw.source ?? "").trim(),
      tags: (raw.tags ?? "").split(/\s+/).filter(Boolean),
    });
    if (!parsed.success) {
      const message = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      errors.push({ line: rec.line, word, error: "invalid_field", message });
      continue;
    }
    const key = wordKey(word);
    if (seen.has(key)) {
      errors.push({ line: rec.line, word, error: "duplicate_in_file" });
      continue;
    }
    seen.add(key);
    rows.push({ line: rec.line, fields: parsed.data });
  }
  return { header, columns, unknown_columns: unknown, rows, errors };
}
