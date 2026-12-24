import io

import pytest

from app import app
from cleaner import clean_pdf, to_blocks


@pytest.fixture
def client():
    return app.test_client()


def texts(md):
    return [b["text"] for b in to_blocks(md)]


def test_markdown_syntax_is_removed():
    md = ("# Title\n\nSome **bold** and _soft_ [link](http://a.b/c_(d)) ![x](y.png).\n"
          "wrapped line\n\n- one\n- two\n\n| a | b |\n| --- | --- |\n| 1 | NaN |\n")
    blocks = to_blocks(md)
    assert blocks[0] == {"heading": True, "text": "Title"}
    assert texts(md)[1:] == ["Some bold and soft link . wrapped line", "one", "two", "a, b", "1"]


def test_plain_text_symbols_survive():
    assert texts("Set snake_case_name to 2*3*4 & x < y") == ["Set snake_case_name to 2*3*4 & x < y"]


def test_urls_become_domains():
    assert texts("See https://www.nature.com/a/b?c=1 now") == ["See nature.com now"]


def test_pdf_running_heads_and_page_numbers():
    pdf = "\f".join(f"My Book\nPage body {w} goes on\nand on.\n\n{n} | Press\n"
                    for n, w in enumerate(["one", "two", "three", "four"], 7))
    out = clean_pdf(pdf)
    assert "My Book" not in out and "Press" not in out
    assert "Page body three goes on" in out


def test_pdf_table_numbers_are_kept():
    assert texts(clean_pdf("Speed\n\n300\n\n600\n\nDone.\n\n4")) == ["Speed", "300", "600", "Done."]


def test_pdf_sentence_crosses_page():
    out = clean_pdf("H\nthe quick brown\n\n1\n\fH\nfox jumps.\n\n2\n\fH\nThe end.\n\n3\n")
    assert texts(out) == ["the quick brown fox jumps.", "The end."]


def test_pdf_hyphenation():
    out = clean_pdf("Pay atten-\ntion to a well-\nknown and well-known idea.")
    assert texts(out) == ["Pay attention to a well-known and well-known idea."]


def test_pdf_headings():
    blocks = to_blocks(clean_pdf("Chapter 1: Focus\nText here.\nChapter 2 shows that\nit works."))
    assert [b["heading"] for b in blocks] == [True, False]


def upload(client, name, data):
    return client.post("/api/convert", data={"file": (io.BytesIO(data), name)})


def test_upload_and_paste(client):
    r = upload(client, "note.txt", b"Hello there.\n\nSecond.")
    assert r.status_code == 200 and r.json["title"] == "note" and len(r.json["blocks"]) == 2
    assert client.post("/api/convert", data={"text": "Hi you"}).json["blocks"][0]["text"] == "Hi you"


@pytest.mark.parametrize("name,data,status", [
    ("a.mp3", b"x", 415), ("a.pdf", b"%PDF-1.4 broken", 422),
    ("a.docx", b"junk", 422), ("a.txt", b"  ", 422)])
def test_bad_files_explain_themselves(client, name, data, status):
    r = upload(client, name, data)
    assert r.status_code == status and r.json["error"]


def test_empty_paste(client):
    assert client.post("/api/convert", data={"text": " "}).status_code == 400
