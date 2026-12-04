import { describe, expect, it } from "vitest";
import { csvToNotes, parseCsv } from "../src/csv.js";

describe("parseCsv", () => {
  it("splits on ; with RFC 4180 quotes, CRLF, BOM, blank lines", () => {
    const text = '﻿a;b;c\r\n\r\n"x;y";"say ""hi""";"two\nlines"\nlast;;\n';
    expect(parseCsv(text)).toEqual([
      { line: 1, cells: ["a", "b", "c"] },
      { line: 3, cells: ["x;y", 'say "hi"', "two\nlines"] },
      { line: 5, cells: ["last", "", ""] },
    ]);
  });

  it("keeps a final record without a newline", () => {
    expect(parseCsv("a;b")).toEqual([{ line: 1, cells: ["a", "b"] }]);
  });
});

describe("csvToNotes", () => {
  it("uses the fixed column order without a header", () => {
    const r = csvToNotes("abate;/əˈbeɪt/;giảm bớt;The storm abated.;Cơn bão dịu đi.;subside;abatement (n);Cam10;verb ielts\n");
    expect(r.header).toBe(false);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      {
        line: 1,
        fields: {
          word: "abate",
          ipa: "/əˈbeɪt/",
          meaning: "giảm bớt",
          example: "The storm abated.",
          example_translated: "Cơn bão dịu đi.",
          synonym: "subside",
          word_family: "abatement (n)",
          source: "Cam10",
          tags: ["verb", "ielts"],
        },
      },
    ]);
  });

  it("reads a header in any order and reports unknown columns", () => {
    const r = csvToNotes("Meaning;Word;Example Translated;Notes\ngiảm;abate;dịu đi;x\n");
    expect(r.header).toBe(true);
    expect(r.unknown_columns).toEqual(["Notes"]);
    expect(r.rows[0]!.fields).toMatchObject({ word: "abate", meaning: "giảm", example_translated: "dịu đi" });
    expect(r.rows[0]!.line).toBe(2);
  });

  it("reports bad rows with their line and keeps the good ones", () => {
    const r = csvToNotes(["abate;a", ";no word", "Abate;again", "x;1;2;3;4;5;6;7;8;9", "ok;;;;;;;;;;"].join("\n"));
    expect(r.rows.map((row) => row.fields.word)).toEqual(["abate", "ok"]);
    expect(r.errors).toEqual([
      { line: 2, word: "", error: "missing_word" },
      { line: 3, word: "Abate", error: "duplicate_in_file" },
      { line: 4, word: "x", error: "too_many_columns", message: "10 > 9" },
    ]);
  });

  it("rejects a field that is too long", () => {
    const r = csvToNotes(`${"w".repeat(201)};x`);
    expect(r.errors[0]).toMatchObject({ line: 1, error: "invalid_field" });
  });
});
