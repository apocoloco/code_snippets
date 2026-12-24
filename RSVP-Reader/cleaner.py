"""Turn MarkItDown output into clean blocks of readable prose."""
import html
import re
from collections import Counter

LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st"}

PDF_HEADING = re.compile(
    r"(?:(?:chapter|part|appendix)\s+(?:\d+|[ivxlc]+|[a-z]|one|two|three|four|five|six|"
    r"seven|eight|nine|ten)\b(?:$|\s*[:.\-–—]\s*\S.*|\s+(?-i:[A-Z]).*)"
    r"|(?:\d{1,2}\.?\s+)?(?:abstract|introduction|background|methods?|methodology|results|"
    r"discussion|conclusions?|references|bibliography|acknowledge?ments|preface|"
    r"foreword|prologue|epilogue))", re.I)

PAGE_NUMBER = re.compile(r"[-–—]?\s*(?:page\s+)?\d{1,4}(?:\s+of\s+\d+)?\s*[-–—]?", re.I)


def _edge_key(line, page):
    """Identify a header/footer. A page number is stored relative to the page, so
    '7 | My Book' and '8 | My Book' match but 'Chapter 1' / 'Chapter 2' don't
    unless they really advance once per page."""
    m = re.fullmatch(r"(\d{1,4})\b(.*)|(.*?)\b(\d{1,4})", line)
    if not m:
        return line, None
    number = int(m[1] or m[4])
    return (m[2] or m[3] or "").strip(), number - page


def _strip_running_heads(text):
    pages = [p.split("\n") for p in text.split("\f")]
    if len(pages) < 3:
        return pages
    edges = []
    for n, lines in enumerate(pages):
        filled = [i for i, line in enumerate(lines) if line.strip()]
        edges += [(n, i, _edge_key(lines[i].strip(), n))
                  for i in sorted(set(filled[:2] + filled[-2:]))]
    counts = Counter(key for _, _, key in edges)
    for n, i, key in edges:
        if counts[key] >= 3:
            pages[n][i] = ""
    return pages


def clean_pdf(text):
    """Remove page furniture and undo line-break hyphenation."""
    for old, new in LIGATURES.items():
        text = text.replace(old, new)
    text = re.sub(r"\(cid:\d+\)", "", text.replace("\r\n", "\n"))

    out = ""
    for lines in _strip_running_heads(text):
        # A bare number is only a page number at the very top or bottom of a page;
        # anywhere else it could be real data, such as a table cell.
        filled = [k for k, line in enumerate(lines) if line.strip()]
        for k in {filled[0], filled[-1]} if filled else ():
            if PAGE_NUMBER.fullmatch(lines[k].strip()):
                lines[k] = ""
        page = "\n".join(lines).strip()
        if not page:
            continue
        # A sentence that runs over the page break is still one paragraph.
        runs_on = out and not re.search(r"[.!?:][\"'”’)\]]*$", out) and page[0].islower()
        out += ("\n" if runs_on else "\n\n") + page if out else page

    # "atten-\ntion" -> "attention", but keep "well-\nknown" if the document
    # spells it "well-known" elsewhere.
    hyphenated = set(re.findall(r"\w+-\w+", out.lower()))

    def rejoin(m):
        keep = f"{m[1]}-{m[2]}".lower() in hyphenated
        return m[1] + ("-" if keep else "") + m[2]
    out = re.sub(r"\b([^\W\d_]+)[-\u00ad]\n\s*([a-zß-ÿ]\w*)", rejoin, out)

    # PDFs carry no heading markup, so recover the obvious ones for navigation.
    lines, result = out.split("\n"), []
    for i, line in enumerate(lines):
        s, prev = line.strip(), lines[i - 1].strip() if i else ""
        if len(s) <= 70 and PDF_HEADING.fullmatch(s) and not re.search(r"[.,;]$", s) \
                and (not prev or prev[-1] in ".!?:\"”"):
            line = f"\n# {s}\n"
        result.append(line)
    return "\n".join(result)


def _inline(text):
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", text)                    # images
    text = re.sub(r"\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)", r"\1", text)  # links
    text = re.sub(r"\[\^[^\]]+\]:?", "", text)                           # footnote marks
    text = re.sub(r"</?[a-zA-Z][^<>]*>", " ", text)                      # inline HTML
    text = re.sub(r"https?://(?:www\.)?([^\s/<>)\]]+)[^\s<>)\]]*", r"\1", text)
    text = re.sub(r"(?<![\w*])(\*{1,3})(?=\S)(.+?)(?<=\S)\1(?![\w*])", r"\2", text)
    text = re.sub(r"(?<!\w)(_{1,3})(?=[^\s_])(.+?)(?<=[^\s_])\1(?!\w)", r"\2", text)
    text = re.sub(r"~~(.+?)~~", r"\1", text)
    text = re.sub(r"`+([^`]+)`+", r"\1", text)
    text = re.sub(r"\\([\\`*_{}\[\]()#+\-.!|~>])", r"\1", text)
    text = html.unescape(text).replace("\u00ad", "").replace("\u200b", "")
    return " ".join(text.split())


def to_blocks(markdown):
    """Return [{"heading": bool, "text": str}, ...] with the Markdown syntax gone."""
    markdown = markdown.replace("\r\n", "\n").replace("\f", "\n\n")
    markdown = re.sub(r"<!--\s*Slide number:\s*(\d+)\s*-->", r"\n\n# Slide \1\n\n", markdown)
    markdown = re.sub(r"<!--.*?-->", "", markdown, flags=re.S)

    blocks, para = [], []

    def add(text, heading=False):
        text = _inline(text)
        if re.search(r"\w", text):
            blocks.append({"heading": heading, "text": text})

    def flush():
        if para:
            add(" ".join(para))
            para.clear()

    fence = None
    for line in markdown.split("\n"):
        s = line.strip()
        if fence:
            if s.startswith(fence):
                fence = None
                flush()
            elif s:
                para.append(s)
            continue
        s = re.sub(r"^(?:>\s?)+", "", s)
        if m := re.match(r"(```+|~~~+)", s):
            flush()
            fence = m[1]
        elif not s:
            flush()
        elif m := re.match(r"#{1,6}\s+(.+?)\s*#*$", s):
            flush()
            add(m[1], heading=True)
        elif re.fullmatch(r"=+", s) and len(para) == 1:
            add(para.pop(), heading=True)
        elif re.fullmatch(r"(?:[-*_=]\s*){3,}", s):
            flush()
        elif s.startswith("|") and s.endswith("|") and len(s) > 1:
            flush()
            cells = [c.strip() for c in re.split(r"(?<!\\)\|", s[1:-1])]
            cells = [c for c in cells if c and c != "NaN" and not re.fullmatch(r":?-+:?", c)
                     and not re.fullmatch(r"Unnamed: \d+", c)]
            add(", ".join(cells))
        elif m := re.match(r"(?:[-*+•▪◦●]|\d{1,3}[.)])\s+(.*)", s):
            flush()
            para.append(m[1] if not s[0].isdigit() else s)
        else:
            para.append(s)
    flush()
    return blocks
