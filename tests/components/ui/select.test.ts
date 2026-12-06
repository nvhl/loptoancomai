import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Select,
  extractNodeText,
  extractSelectOptions,
  resolveSelectedLabel,
} from "@/components/ui/Select";

describe("Select UI component", () => {
  it("extracts nested text and collapses whitespace cleanly", () => {
    const node = React.createElement(
      React.Fragment,
      null,
      "Học kỳ I",
      " › ",
      "Chương 1: Ứng dụng đạo hàm",
      false,
      null,
      " (Chưa xuất bản)"
    );
    expect(extractNodeText(node)).toBe(
      "Học kỳ I › Chương 1: Ứng dụng đạo hàm (Chưa xuất bản)"
    );
  });

  it("extracts options from fragments, conditionals, and optgroups", () => {
    const children = [
      React.createElement("option", { key: "all", value: "" }, "Tất cả đề trong khóa"),
      React.createElement(
        "optgroup",
        { key: "terms", label: "Theo Học kỳ" },
        React.createElement("option", { key: "t1", value: "term:1" }, "Học kỳ I — Giải tích 12"),
        React.createElement("option", { key: "t2", value: "term:2", disabled: true }, "Học kỳ II")
      ),
      React.createElement(
        React.Fragment,
        { key: "frag" },
        React.createElement("option", { key: "implicit" }, "Giá trị mặc định")
      ),
    ];

    const options = extractSelectOptions(children);
    expect(options).toEqual([
      { value: "", label: "Tất cả đề trong khóa", disabled: false },
      { value: "term:1", label: "Học kỳ I — Giải tích 12", disabled: false },
      { value: "term:2", label: "Học kỳ II", disabled: true },
      { value: "Giá trị mặc định", label: "Giá trị mặc định", disabled: false },
    ]);
  });

  it("resolves exact match, falls back to first enabled option, and handles empty lists", () => {
    const options = [
      { value: "disabled-first", label: "Không khả dụng", disabled: true },
      { value: "c1", label: "Toán 12 Ôn thi THPT 2026", disabled: false },
      { value: "c2", label: "Toán 11 Nền tảng", disabled: false },
    ];

    expect(resolveSelectedLabel(options, "c2")).toBe("Toán 11 Nền tảng");
    expect(resolveSelectedLabel(options, "disabled-first")).toBe("Không khả dụng");
    expect(resolveSelectedLabel(options, "missing-id")).toBe(
      "Toán 12 Ôn thi THPT 2026"
    );
    expect(resolveSelectedLabel(options, undefined, "c2")).toBe(
      "Toán 11 Nền tảng"
    );
    expect(resolveSelectedLabel([], "")).toBe("");
  });

  it("renders SSR markup with truncated display label, single chevron, title tooltip, and native select overlay", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          id: "makeup-lesson-select",
          value: "lesson-1",
          onChange: () => undefined,
          className: "mt-1.5 min-h-[44px] w-full rounded-lg border bg-white px-3 py-2 text-sm",
        },
        React.createElement("option", { value: "" }, "-- Không gắn bài học bù --"),
        React.createElement(
          "option",
          { value: "lesson-1" },
          "Học kỳ I — Giải tích 12 › Chương 1: Ứng dụng đạo hàm › Bài 1: Tính đơn điệu"
        )
      )
    );

    expect(html).toContain('data-select-shell=""');
    expect(html).toContain('class="block min-w-0 flex-1 truncate text-left forced-colors:hidden"');
    expect(html).toContain(
      "Học kỳ I — Giải tích 12 › Chương 1: Ứng dụng đạo hàm › Bài 1: Tính đơn điệu"
    );
    expect(html).toContain('id="makeup-lesson-select"');
    expect(html).toContain('class="wdh-select-overlay"');
    expect(html).toContain(
      'title="Học kỳ I — Giải tích 12 › Chương 1: Ứng dụng đạo hàm › Bài 1: Tính đơn điệu"'
    );
    // Single SVG chevron icon rendered inside the shell
    expect((html.match(/<svg\b/g) ?? []).length).toBe(1);
  });

  it("renders disabled shell state cleanly without losing native disabled attribute", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          id: "exam-lesson",
          value: "",
          disabled: true,
          onChange: () => undefined,
          className: "w-full min-h-[44px] rounded-lg border bg-white px-3 py-2 text-sm",
        },
        React.createElement("option", { value: "" }, "Chọn khóa học trước để gắn bài học")
      )
    );

    expect(html).toContain('data-disabled="true"');
    expect(html).toContain("cursor-not-allowed");
    expect(html).toContain('disabled=""');
  });

  it("propagates disabled from optgroup and honors option label attribute per HTML spec", () => {
    const children = [
      React.createElement(
        "optgroup",
        { key: "g1", label: "Nhóm đã đóng", disabled: true },
        React.createElement("option", { key: "o1", value: "closed-1" }, "Ca đã đóng")
      ),
      React.createElement(
        "option",
        { key: "o2", value: "open-1", label: "Nhãn rút gọn" },
        "Nội dung fallback dài hơn"
      ),
    ];

    const options = extractSelectOptions(children);
    expect(options).toEqual([
      { value: "closed-1", label: "Ca đã đóng", disabled: true },
      { value: "open-1", label: "Nhãn rút gọn", disabled: false },
    ]);
    // Fallback skips disabled optgroup option and chooses first enabled option
    expect(resolveSelectedLabel(options, undefined)).toBe("Nhãn rút gọn");
  });

  it("applies style and hidden props to the visible shell instead of the transparent native overlay", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          id: "styled-select",
          value: "a",
          onChange: () => undefined,
          style: { width: "220px" },
          hidden: true,
        },
        React.createElement("option", { value: "a" }, "Option A")
      )
    );

    expect(html).toMatch(/<div[^>]*data-select-shell=""[^>]*style="width:220px"[^>]*hidden=""/);
    expect(html).not.toMatch(/<select[^>]*style=/);
    expect(html).not.toMatch(/<select[^>]*hidden=/);
  });
});
