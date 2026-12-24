"""RSVP speed reader. Run `python app.py`, then open http://127.0.0.1:8765"""
import argparse
import io
from pathlib import Path

from flask import Flask, jsonify, request
from markitdown import MarkItDown, StreamInfo
from markitdown.converters import (
    DocxConverter, EpubConverter, OutlookMsgConverter, PdfConverter,
    PptxConverter, XlsConverter, XlsxConverter,
)

from cleaner import clean_pdf, to_blocks

# An allowlist, because MarkItDown can also handle audio and archives, which
# make no sense here (and audio transcription would call an online service).
BINARY = {".pdf", ".docx", ".pptx", ".xlsx", ".xls", ".epub", ".msg"}
TEXT = {".html", ".htm", ".md", ".markdown", ".txt", ".csv", ".json", ".xml", ".ipynb"}
MAX_MB = 100

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_MB * 1024 * 1024
app.config["MAX_FORM_MEMORY_SIZE"] = 20 * 1024 * 1024  # pasted text
text_converter = MarkItDown(enable_plugins=False)
# By default a damaged PDF falls through to the plain-text converter and comes
# back as raw bytes. Binary formats get a converter without that fallback.
binary_converter = MarkItDown(enable_builtins=False, enable_plugins=False)
for cls in (DocxConverter, EpubConverter, OutlookMsgConverter, PdfConverter,
            PptxConverter, XlsConverter, XlsxConverter):
    binary_converter.register_converter(cls())


def error(message, status):
    return jsonify(error=message), status


@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.post("/api/convert")
def convert():
    upload = request.files.get("file")
    if upload is None:
        title, markdown = "Pasted text", request.form.get("text", "")
        if not markdown.strip():
            return error("Paste some text first.", 400)
    else:
        name = Path(upload.filename or "")
        title, ext = name.stem, name.suffix.lower()
        if ext not in BINARY | TEXT:
            return error(f"Can't read {ext or 'files without an extension'}. "
                         "Try PDF, Word, PowerPoint, Excel, EPUB, HTML or text.", 415)
        converter = binary_converter if ext in BINARY else text_converter
        try:
            markdown = converter.convert_stream(
                io.BytesIO(upload.read()), stream_info=StreamInfo(extension=ext)
            ).markdown
        except Exception:
            app.logger.exception("Conversion failed")
            return error("Couldn't open that file. It may be damaged or "
                         "password-protected.", 422)
        if ext == ".pdf":
            markdown = clean_pdf(markdown)

    blocks = to_blocks(markdown)
    if not blocks:
        return error("No text found. If this is a scan, run it through OCR first.", 422)
    return jsonify(title=title, blocks=blocks)


@app.errorhandler(413)
def too_large(_):
    return error(f"That's too big. The limit is {MAX_MB} MB per file.", 413)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1",
                        help="use 0.0.0.0 to read from your phone on the same Wi-Fi")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    app.run(host=args.host, port=args.port)
