# RSVP Reader

Speed-read any document one word at a time. Files are converted locally with
[MarkItDown](https://github.com/microsoft/markitdown); nothing leaves your computer.

```bash
cd RSVP-Reader
python3 -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt                      # needs Python 3.10+
python app.py                                        # open http://127.0.0.1:8765
```

On your phone: run `python app.py --host 0.0.0.0` and open `http://<computer-ip>:8765`
on the same Wi-Fi. Anyone on that network can reach it, so only do this at home.

**Reads:** PDF, Word, PowerPoint, Excel, EPUB, HTML, Markdown, text, CSV, JSON, XML,
Jupyter, Outlook `.msg`, or pasted text. Scanned PDFs need OCR first.

| Key | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Back / forward a sentence |
| ↑ / ↓ | Speed ±25 WPM |

Tests: `pip install pytest && pytest`
