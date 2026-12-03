#!/usr/bin/env python3
"""Convert COMMIT_HISTORY_ANALYSIS.md to PDF with Cyrillic support."""
import re
import sys
from fpdf import FPDF

FONT_DIR = "/usr/share/fonts/truetype/dejavu"


class ReportPDF(FPDF):
    def header(self):
        if self.page_no() == 1:
            return
        self.set_font("DejaVu", "", 7)
        self.set_text_color(120, 120, 120)
        self.cell(0, 6, "marko1olo/dental-crm — полный анализ истории коммитов", align="L")
        self.ln(8)
        self.set_draw_color(200, 200, 200)
        self.line(self.l_margin, self.get_y() - 2, self.w - self.r_margin, self.get_y() - 2)
        self.ln(2)

    def footer(self):
        self.set_y(-12)
        self.set_font("DejaVu", "", 7)
        self.set_text_color(130, 130, 130)
        self.cell(0, 8, f"Стр. {self.page_no()}/{{nb}}", align="C")


def escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")


def md_inline_to_fpdf(text: str) -> str:
    """Convert markdown to fpdf2 markdown dialect:
    fpdf2 supports: **bold**, __italic__, ~~strike~~, --underline--, [text](url)
    It does NOT support `code` spans or single-* italic.
    """
    # Protect code spans, replace with plain content (no backticks)
    code_spans = []

    def _code(m):
        code_spans.append(m.group(1))
        return f"\x00{len(code_spans) - 1}\x00"

    text = re.sub(r"`([^`]+)`", _code, text)

    # Escape only backslash and braces (fpdf specials)
    text = text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")

    # Bold stays ** ** ; strip single-* italic markers (no italic face available)
    text = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"\1", text)

    # Restore code spans as plain escaped text (no backticks — fpdf markdown has no `code`)
    def _restore(m):
        idx = int(m.group(1))
        code = code_spans[idx]
        return code.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")

    text = re.sub(r"\x00(\d+)\x00", _restore, text)

    # Links: keep as plain "text (url)" to avoid underline/color surprises on long urls
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1 (\2)", text)
    return text


def parse_table_row(line: str):
    line = line.strip()
    if line.startswith("|"):
        line = line[1:]
    if line.endswith("|"):
        line = line[:-1]
    return [c.strip() for c in line.split("|")]


def is_sep_row(cells):
    return all(re.fullmatch(r":?-{2,}:?", c.replace(" ", "")) for c in cells if c is not None) and any(
        c is not None for c in cells
    )


def render_pdf(md_path: str, pdf_path: str):
    with open(md_path, encoding="utf-8") as f:
        lines = f.read().split("\n")

    pdf = ReportPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=16)
    pdf.add_font("DejaVu", "", f"{FONT_DIR}/DejaVuSans.ttf")
    pdf.add_font("DejaVu", "B", f"{FONT_DIR}/DejaVuSans-Bold.ttf")
    pdf.add_font("DejaVuMono", "", f"{FONT_DIR}/DejaVuSansMono.ttf")
    pdf.add_font("DejaVuMono", "B", f"{FONT_DIR}/DejaVuSansMono-Bold.ttf")
    pdf.add_page()

    usable = pdf.w - pdf.l_margin - pdf.r_margin  # ~180mm

    def h1(text):
        pdf.ln(3)
        pdf.set_font("DejaVu", "B", 16)
        pdf.set_text_color(20, 40, 80)
        pdf.multi_cell(usable, 8, text)
        pdf.set_draw_color(30, 60, 120)
        pdf.set_line_width(0.5)
        y = pdf.get_y() + 1
        pdf.line(pdf.l_margin, y, pdf.w - pdf.r_margin, y)
        pdf.set_line_width(0.2)
        pdf.ln(4)

    def h2(text):
        pdf.ln(4)
        pdf.set_font("DejaVu", "B", 13)
        pdf.set_text_color(30, 60, 110)
        pdf.multi_cell(usable, 7, text)
        pdf.ln(1.5)

    def h3(text):
        pdf.ln(3)
        pdf.set_font("DejaVu", "B", 11)
        pdf.set_text_color(40, 70, 120)
        pdf.multi_cell(usable, 6, text)
        pdf.ln(1)

    def h4(text):
        pdf.ln(2)
        pdf.set_font("DejaVu", "B", 10)
        pdf.set_text_color(50, 50, 50)
        pdf.multi_cell(usable, 5.5, text)
        pdf.ln(1)

    def body(text, size=8.5):
        pdf.set_font("DejaVu", "", size)
        pdf.set_text_color(25, 25, 25)
        converted = md_inline_to_fpdf(text)
        if not converted.strip():
            pdf.ln(2)
            return
        pdf.multi_cell(usable, 4.6, converted, markdown=True)
        pdf.ln(0.8)

    def code_block(block_lines):
        pdf.ln(1)
        pdf.set_fill_color(245, 246, 248)
        pdf.set_font("DejaVuMono", "", 7)
        pdf.set_text_color(30, 30, 30)
        for bl in block_lines:
            # ensure within margins
            safe = bl.replace("\\", "/").replace("{", "(").replace(")", ")")
            # keep ASCII-ish; still allow cyr via dejavu mono
            safe = bl.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
            pdf.multi_cell(usable, 3.8, safe, fill=True)
        pdf.ln(2)

    def quote_block(block_lines):
        pdf.ln(1)
        pdf.set_font("DejaVu", "", 8)
        pdf.set_text_color(70, 70, 70)
        x0 = pdf.l_margin
        pdf.set_x(x0 + 4)
        for bl in block_lines:
            converted = md_inline_to_fpdf(bl)
            pdf.set_x(x0 + 4)
            pdf.multi_cell(usable - 4, 4.4, converted, markdown=True)
        pdf.ln(1.5)

    def bullet(text, indent=0):
        pdf.set_font("DejaVu", "", 8.5)
        pdf.set_text_color(25, 25, 25)
        marker = "• "
        pdf.set_x(pdf.l_margin + indent)
        converted = md_inline_to_fpdf(text)
        pdf.multi_cell(usable - indent, 4.6, marker + converted, markdown=True)

    def numbered(text, num, indent=0):
        pdf.set_font("DejaVu", "", 8.5)
        pdf.set_text_color(25, 25, 25)
        pdf.set_x(pdf.l_margin + indent)
        converted = md_inline_to_fpdf(text)
        pdf.multi_cell(usable - indent, 4.6, f"{num}. {converted}", markdown=True)

    def render_table(rows):
        """rows: list of cell-lists (header first, sep removed)."""
        if not rows:
            return
        n = len(rows[0])
        # normalize column counts
        norm = []
        for r in rows:
            r = list(r) + [""] * (n - len(r))
            norm.append(r[:n])
        rows = norm

        # estimate widths from rendered string width at 7pt
        pdf.set_font("DejaVu", "", 7)
        max_w = [0.0] * n
        for r in rows:
            for i, c in enumerate(r):
                plain = re.sub(r"\*\*|__|`", "", c)
                w = pdf.get_string_width(plain)
                max_w[i] = max(max_w[i], w)
        # clamp: each col between 14mm and 70% usable; then scale to fit
        widths = [max(16.0, min(usable * 0.55, w + 3)) for w in max_w]
        # ensure at least 14mm
        widths = [max(14.0, w) for w in widths]
        total = sum(widths)
        if total > usable:
            widths = [w * usable / total for w in widths]
            # bump tiny cols
            for i in range(n):
                if widths[i] < 12:
                    widths[i] = 12
            total = sum(widths)
            if total > usable:
                widths = [w * usable / total for w in widths]
        elif total < usable:
            extra = usable - total
            weights = [max(1.0, w) for w in max_w]
            sw = sum(weights) or 1
            widths = [w + extra * wt / sw for w, wt in zip(widths, weights)]

        def draw_row(cells, header=False, fill=False):
            # compute row height via dry_run multi_cell
            pdf.set_font("DejaVu", "B" if header else "", 7)
            line_h = 3.8
            heights = []
            for i, c in enumerate(cells):
                converted = md_inline_to_fpdf(c)
                out = pdf.multi_cell(
                    widths[i] - 2, line_h, converted,
                    markdown=True, dry_run=True, output="LINES",
                )
                heights.append(len(out) * line_h + 1.6)
            h = max(heights) if heights else line_h + 1.6

            # page break
            if pdf.get_y() + h > pdf.h - pdf.b_margin:
                pdf.add_page()
                if header:
                    pass

            y = pdf.get_y()
            x = pdf.l_margin
            if fill or header:
                if header:
                    pdf.set_fill_color(30, 60, 110)
                    pdf.set_text_color(255, 255, 255)
                else:
                    pdf.set_fill_color(248, 249, 251)
                    pdf.set_text_color(20, 20, 20)
            else:
                pdf.set_text_color(20, 20, 20)

            for i, c in enumerate(cells):
                pdf.set_xy(x, y)
                pdf.set_font("DejaVu", "B" if header else "", 7)
                # box
                pdf.rect(x, y, widths[i], h, style="DF" if (fill or header) else "D")
                pdf.set_xy(x + 1, y + 0.8)
                pdf.multi_cell(widths[i] - 2, line_h, md_inline_to_fpdf(c), markdown=True)
                x += widths[i]
            pdf.set_xy(pdf.l_margin, y + h)

        # header
        draw_row(rows[0], header=True)
        # skip separator if present
        start = 1
        if len(rows) > 1 and is_sep_row(rows[1]):
            start = 2
        for idx, r in enumerate(rows[start:]):
            draw_row(r, fill=(idx % 2 == 1))
        pdf.ln(3)

    # ---- main loop ----
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]

        # fenced code
        if line.startswith("```"):
            i += 1
            block = []
            while i < n and not lines[i].startswith("```"):
                block.append(lines[i])
                i += 1
            i += 1  # skip closing fence
            code_block(block)
            continue

        # horizontal rule
        if re.fullmatch(r"-{3,}|\*{3,}|_{3,}", line.strip()):
            pdf.ln(2)
            pdf.set_draw_color(180, 180, 180)
            pdf.line(pdf.l_margin, pdf.get_y(), pdf.w - pdf.r_margin, pdf.get_y())
            pdf.ln(3)
            i += 1
            continue

        # headings
        m = re.match(r"^(#{1,4})\s+(.*)$", line)
        if m:
            level = len(m.group(1))
            text = m.group(2).strip()
            # strip trailing hashes
            text = re.sub(r"\s+#+$", "", text)
            # strip inline markdown for headings (keep plain + bold handled by size)
            plain = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
            plain = re.sub(r"`([^`]+)`", r"\1", plain)
            plain = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", plain)
            {1: h1, 2: h2, 3: h3, 4: h4}.get(level, h4)(plain)
            i += 1
            continue

        # table
        if line.strip().startswith("|") and i + 1 < n and lines[i + 1].strip().startswith("|"):
            rows = []
            while i < n and lines[i].strip().startswith("|"):
                cells = parse_table_row(lines[i])
                rows.append(cells)
                i += 1
            # drop sep rows
            rows = [r for r in rows if not is_sep_row(r)]
            if rows:
                render_table(rows)
            continue

        # blockquote
        if line.startswith(">"):
            block = []
            while i < n and lines[i].startswith(">"):
                block.append(re.sub(r"^>\s?", "", lines[i]))
                i += 1
            quote_block(block)
            continue

        # list items
        m = re.match(r"^(\s*)([-*+]|\d+\.)\s+(.*)$", line)
        if m:
            indent_ws, marker, text = m.group(1), m.group(2), m.group(3)
            indent = min(len(indent_ws) * 1.5, 12)
            # gather continuation lines (indented more, not new item/heading)
            i += 1
            while i < n:
                nxt = lines[i]
                if not nxt.strip():
                    break
                if re.match(r"^\s*([-*+]|\d+\.)\s+", nxt):
                    break
                if nxt.startswith("#") or nxt.startswith("|") or nxt.startswith(">") or nxt.startswith("```"):
                    break
                text += " " + nxt.strip()
                i += 1
            if re.fullmatch(r"\d+\.", marker):
                numbered(text, marker[:-1], indent)
            else:
                bullet(text, indent)
            continue

        # blank
        if not line.strip():
            pdf.ln(1.5)
            i += 1
            continue

        # plain paragraph — gather consecutive plain lines
        para = [line]
        i += 1
        while i < n:
            nxt = lines[i]
            if not nxt.strip():
                break
            if (
                nxt.startswith("#")
                or nxt.startswith("|")
                or nxt.startswith(">")
                or nxt.startswith("```")
                or nxt.startswith("- ")
                or nxt.startswith("* ")
                or re.match(r"^\d+\.\s", nxt)
                or re.fullmatch(r"-{3,}", nxt.strip())
            ):
                break
            para.append(nxt)
            i += 1
        body(" ".join(p.strip() for p in para))

    pdf.output(pdf_path)
    print(f"WROTE {pdf_path}")


if __name__ == "__main__":
    render_pdf(
        sys.argv[1] if len(sys.argv) > 1 else "COMMIT_HISTORY_ANALYSIS.md",
        sys.argv[2] if len(sys.argv) > 2 else "COMMIT_HISTORY_ANALYSIS.pdf",
    )
