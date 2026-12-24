// Turns a file into [{heading, text}] blocks, entirely on this device.
'use strict';
class ReadError extends Error {}

const clean = s => s.replace(/[\u00ad\u200b\0]/g, '').replace(/\s+/g, ' ').trim();
const shortUrls = s => s.replace(/https?:\/\/(?:www\.)?([^\s\/<>)\]]+)[^\s<>)\]]*/g, '$1');

function collect() {
  const blocks = [];
  return { blocks, add(text, heading = false) {
    text = clean(shortUrls(text));
    if (/[\p{L}\p{N}]/u.test(text)) blocks.push({ heading, text });
  } };
}

// ---------- Markdown and plain text ----------
function inline(t) {
  return t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/\[\^[^\]]+\]:?/g, '')
    .replace(/<\/?[a-zA-Z][^<>]*>/g, ' ')
    .replace(/(^|[^\p{L}\p{N}_*])(\*{1,3})(\S(?:.*?\S)?)\2(?![\p{L}\p{N}_*])/gu, '$1$3')
    .replace(/(^|[^\p{L}\p{N}_])(_{1,3})([^\s_](?:.*?[^\s_])?)\2(?![\p{L}\p{N}_])/gu, '$1$3')
    .replace(/~~(.+?)~~/g, '$1').replace(/`+([^`]+)`+/g, '$1')
    .replace(/\\([\\`*_{}\[\]()#+\-.!|~>])/g, '$1');
}

function fromMarkdown(md) {
  const { blocks, add } = collect();
  let para = [], fence = '';
  const flush = () => { if (para.length) add(inline(para.join(' '))); para = []; };
  for (const line of md.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n|\f/)) {
    let s = line.trim(), m;
    if (fence) { if (s.startsWith(fence)) { fence = ''; add(para.join(' ')); para = []; } else if (s) para.push(s); continue; }
    s = s.replace(/^(?:>\s?)+/, '');
    if ((m = s.match(/^(```+|~~~+)/))) { flush(); fence = m[1]; }
    else if (!s) flush();
    else if ((m = s.match(/^#{1,6}\s+(.+?)\s*#*$/))) { flush(); add(inline(m[1]), true); }
    else if (/^=+$/.test(s) && para.length === 1) add(inline(para.pop()), true);
    else if (/^(?:[-*_=]\s*){3,}$/.test(s)) flush();
    else if (/^\|.+\|$/.test(s)) {
      flush();
      add(s.slice(1, -1).split('|').map(c => inline(c.trim())).filter(c => c && !/^:?-+:?$/.test(c)).join(', '));
    } else if ((m = s.match(/^(?:[-*+•▪◦●]|\d{1,3}[.)])\s+(.*)/))) { flush(); para.push(/^\d/.test(s) ? s : m[1]); }
    else para.push(s);
  }
  flush();
  return blocks;
}

function fromCsv(text) {
  const { blocks, add } = collect(), sep = text.split('\n', 1)[0].includes('\t') ? '\t' : ',';
  let row = [], cell = '', quoted = false;
  const endRow = () => { row.push(cell); add(row.map(clean).filter(Boolean).join(', ')); row = []; cell = ''; };
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (quoted) { if (c !== '"') cell += c; else if (text[k + 1] === '"') { cell += '"'; k++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') endRow();
    else cell += c;
  }
  endRow();
  return blocks;
}

// ---------- HTML (also used for EPUB chapters) ----------
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'head', 'nav', 'button', 'select', 'iframe', 'rt', 'rp']);
const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer',
  'header', 'hr', 'li', 'main', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'thead', 'tr', 'ul']);

function fromDom(root) {
  const { blocks, add } = collect();
  let text = '', heading = false;
  const flush = () => { add(text, heading); text = ''; };
  (function walk(node) {
    for (const n of node.childNodes) {
      if (n.nodeType === 3 || n.nodeType === 4) { text += n.data; continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase();
      if (SKIP.has(tag) || n.hasAttribute('hidden')) continue;
      if (/^h[1-6]$/.test(tag)) { flush(); heading = true; walk(n); flush(); heading = false; }
      else if (BLOCK.has(tag)) { flush(); walk(n); flush(); }
      else if (tag === 'br') text += ' ';
      else { walk(n); if ((tag === 'td' || tag === 'th') && n.nextElementSibling && n.textContent.trim()) text = text.trimEnd() + ', '; }
    }
  })(root);
  flush();
  return blocks;
}
const fromHtml = s => fromDom(new DOMParser().parseFromString(s, 'text/html').body);

// ---------- Zip-based formats ----------
const byName = (node, name) => [...node.getElementsByTagNameNS('*', name)];
const attr = (el, name) => { for (const a of el?.attributes || []) if (a.localName === name) return a.value; return ''; };
async function xml(zip, path) {
  const f = zip.file(path);
  if (!f) return null;
  const doc = new DOMParser().parseFromString(await f.async('string'), 'application/xml');
  return doc.getElementsByTagName('parsererror').length ? null : doc;
}
function resolve(base, href) {
  try { href = decodeURIComponent(href); } catch {}
  const out = href.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const p of href.split('#')[0].split('/')) if (p === '..') out.pop(); else if (p && p !== '.') out.push(p);
  return out.join('/');
}
async function rels(zip, path) {
  const doc = await xml(zip, path.replace(/([^\/]+)$/, '_rels/$1.rels'));
  return new Map(doc ? byName(doc, 'Relationship').map(r => [attr(r, 'Id'), resolve(path, attr(r, 'Target'))]) : []);
}
// Text of one Office paragraph, without text boxes nested inside it.
function paraText(p) {
  let out = '';
  (function walk(node) {
    for (const n of node.children) {
      if (n.localName === 't') out += n.textContent;
      else if (n.localName === 'tab' || n.localName === 'br') out += ' ';
      else if (n.localName !== 'p' && n.localName !== 'Fallback' && n.localName !== 'pPr') walk(n);
    }
  })(p);
  return out;
}

async function fromDocx(zip) {
  const doc = await xml(zip, 'word/document.xml');
  if (!doc) throw new ReadError();
  const { blocks, add } = collect();
  // Built-in heading styles keep an English name even when the id is translated.
  const headings = new Set(), styles = await xml(zip, 'word/styles.xml');
  if (styles) for (const s of byName(styles, 'style'))
    if (/^(heading \d|title)$/i.test(attr(byName(s, 'name')[0], 'val'))) headings.add(attr(s, 'styleId'));
  (function walk(node) {
    for (const n of node.children) {
      if (n.localName === 'Fallback') continue;
      if (n.localName === 'tr') { add(byName(n, 'tc').map(c => clean(byName(c, 'p').map(paraText).join(' '))).filter(Boolean).join(', ')); continue; }
      if (n.localName === 'p') add(paraText(n), headings.has(attr(byName(n, 'pStyle')[0], 'val')));
      walk(n);
    }
  })(doc.documentElement);
  return blocks;
}

async function fromPptx(zip) {
  const main = 'ppt/presentation.xml', doc = await xml(zip, main);
  if (!doc) throw new ReadError();
  const { blocks, add } = collect(), map = await rels(zip, main);
  let n = 0;
  for (const id of byName(doc, 'sldId')) {
    n++;
    const slide = await xml(zip, map.get(id.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')) || '');
    if (!slide) continue;
    const shapes = byName(slide, 'sp').map(sp => ({ sp, title: /title$/i.test(attr(byName(sp, 'ph')[0], 'type')) && !/sub/i.test(attr(byName(sp, 'ph')[0], 'type')) }));
    const title = shapes.find(s => s.title), name = title ? clean(byName(title.sp, 'p').map(paraText).join(' ')) : '';
    add(name || `Slide ${n}`, true);
    for (const s of shapes) if (s !== title && !/^(sldNum|dt|ftr)$/.test(attr(byName(s.sp, 'ph')[0], 'type')))
      byName(s.sp, 'p').forEach(p => add(paraText(p)));
    byName(slide, 'tr').forEach(r => add(byName(r, 'tc').map(c => clean(byName(c, 'p').map(paraText).join(' '))).filter(Boolean).join(', ')));
  }
  return blocks;
}

async function fromXlsx(zip) {
  const main = 'xl/workbook.xml', doc = await xml(zip, main);
  if (!doc) throw new ReadError();
  const { blocks, add } = collect(), map = await rels(zip, main);
  const ss = await xml(zip, 'xl/sharedStrings.xml');
  const text = si => byName(si, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  const shared = ss ? byName(ss, 'si').map(text) : [];
  for (const s of byName(doc, 'sheet')) {
    const sheet = await xml(zip, map.get(s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')) || '');
    if (!sheet) continue;
    const rows = byName(sheet, 'row').map(r => byName(r, 'c').map(c => {
      const type = attr(c, 't'), v = byName(c, 'v')[0]?.textContent ?? '';
      return type === 's' ? shared[+v] || '' : type === 'inlineStr' ? text(c) : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v;
    }).map(clean).filter(Boolean).join(', ')).filter(Boolean);
    if (rows.length) { add(attr(s, 'name'), true); rows.forEach(r => add(r)); }
  }
  return blocks;
}

async function fromEpub(zip) {
  if (zip.file('META-INF/rights.xml') || zip.file('META-INF/license.lcpl')) throw new ReadError('That book is copy-protected, so it can’t be opened here.');
  const opfPath = attr(byName(await xml(zip, 'META-INF/container.xml') || document, 'rootfile')[0], 'full-path');
  const opf = opfPath && await xml(zip, opfPath);
  if (!opf) throw new ReadError();
  const items = new Map(byName(opf, 'item').map(i => [attr(i, 'id'), i])), blocks = [];
  for (const ref of byName(opf, 'itemref')) {
    const item = items.get(attr(ref, 'idref'));
    if (!item || /\bnav\b/.test(attr(item, 'properties'))) continue;
    const f = zip.file(resolve(opfPath, attr(item, 'href')));
    if (!f) continue;
    // Parsed as HTML, a self-closed <title/> or <script/> would swallow the chapter.
    const s = (await f.async('string')).replace(/<(title|script|style|a|p|div|span)\b([^>]*)\/>/gi, '<$1$2></$1>');
    for (const b of fromHtml(s)) blocks.push(b);
  }
  return blocks;
}

// ---------- PDF ----------
let pdfjs;
async function fromPdf(data, progress) {
  if (!pdfjs) {
    pdfjs = await import('./lib/pdf.js');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('lib/pdf.worker.js', document.baseURI).href;
  }
  const task = pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  try {
    const pdf = await task.promise, pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      if (n % 5 === 1) progress(`Reading page ${n} of ${pdf.numPages}`);
      const page = await pdf.getPage(n);
      pages.push(pageLines((await page.getTextContent()).items));
      page.cleanup();
    }
    return pdfBlocks(pages);
  } catch (e) {
    if (e?.name === 'PasswordException') throw new ReadError('That PDF is password-protected. Save an unlocked copy and try again.');
    throw e;
  } finally { task.destroy(); }
}

function pageLines(items) {
  const lines = [];
  let line = null;
  for (const it of items) {
    if (!it.str) { if (it.hasEOL) line = null; continue; }
    const [a, b, , , x, y] = it.transform, size = Math.hypot(a, b);
    if (Math.abs(b) > Math.abs(a) || !size) continue;         // sideways text, such as arXiv stamps
    const gap = line && x - line.end;
    const same = line && Math.abs(y - line.y) < Math.max(size, line.size) * .6 && gap > -size;
    if (!same) {
      if (!it.str.trim()) continue;
      lines.push(line = { text: '', x, y, size: 0, end: x, n: 0 });
    } else if (gap > size * .2 && !/\s$/.test(line.text) && !/^\s/.test(it.str)) line.text += ' ';
    line.text += it.str;
    line.end = x + it.width;
    if (it.str.trim().length > line.n) { line.n = it.str.trim().length; line.size = size; }
    if (it.hasEOL) line = null;
  }
  for (const l of lines) l.text = clean(l.text.replace(/[\ufb00-\ufb06]/g, c => c.normalize('NFKC')));
  return lines.filter(l => l.text);
}

const PAGE_NO = /^[-–—]?\s*(?:page\s+)?\d{1,4}(?:\s+of\s+\d+)?\s*[-–—]?$/i;
const NAMED = /^(?:\d{1,2}\.?\s+)?(?:abstract|introduction|background|methods?|methodology|results|discussion|conclusions?|references|bibliography|acknowledge?ments|preface|foreword|prologue|epilogue|(?:chapter|part|appendix)\s+(?:\d+|[ivxlc]+|[a-z]|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*[:.–—-]\s*\S.*)?)$/i;

// Numbers are compared relative to the page, so "7 | Press" and "8 | Press"
// match as a running footer.
function edgeKey(text, page) {
  const m = text.match(/^(\d{1,4})\b(.*)$/) || text.match(/^(.*?)\b(\d{1,4})$/);
  if (!m) return text;
  const first = /^\d/.test(text), num = first ? m[1] : m[2], rest = first ? m[2] : m[1];
  return rest.trim() + '\u0001' + (num - page);
}

function pdfBlocks(pages) {
  // 1. Drop running headers, footers and page numbers, only at page edges.
  const counts = new Map(), edges = pages.map((lines, n) => {
    const s = [...lines].sort((p, q) => q.y - p.y);
    const set = [...new Set([...s.slice(0, 2), ...s.slice(-2)])].map(l => ({ l, key: edgeKey(l.text, n) }));
    set.forEach(e => counts.set(e.key, (counts.get(e.key) || 0) + 1));
    return { set, top: s[0], bottom: s[s.length - 1] };
  });
  pages = pages.map((lines, n) => {
    const { set, top, bottom } = edges[n];
    const drop = new Set(set.filter(e => (pages.length > 2 && counts.get(e.key) > 2)
      || ((e.l === top || e.l === bottom) && PAGE_NO.test(e.l.text))).map(e => e.l));
    return lines.filter(l => !drop.has(l));
  });

  // 2. The most common size is body text; clearly larger short lines are headings.
  const sizes = new Map();
  for (const l of pages.flat()) { const k = Math.round(l.size * 2) / 2; sizes.set(k, (sizes.get(k) || 0) + l.text.length); }
  const body = [...sizes].sort((p, q) => q[1] - p[1])[0]?.[0] || 10;
  const hyphenated = new Set(pages.flat().flatMap(l => l.text.toLowerCase().match(/[\p{L}\p{N}]+-[\p{L}\p{N}]+/gu) || []));

  // 3. Join lines into paragraphs.
  const { blocks, add } = collect();
  let text = '', head = false, prev = null, headSize = 0;
  const flush = () => { add(text, head); text = ''; };
  const ended = () => /[.!?:]["'”’)\]]*$/.test(text);
  for (const lines of pages) {
    // Typical line spacing on this page, for spotting paragraph gaps.
    const gaps = lines.slice(1).map((l, k) => lines[k].y - l.y).filter(g => g > 0 && g < body * 3).sort((p, q) => p - q);
    const step = gaps[gaps.length >> 1] || body * 1.2;
    lines.forEach((l, k) => {
      const isHead = l.text.length < 120 && /\p{L}/u.test(l.text) &&
        (l.size > body * 1.15 || (NAMED.test(l.text) && (!text || head || ended())));
      const bullet = /^(?:[•▪◦●‣]|\d{1,2}[.)]\s|[-–]\s)/.test(l.text);
      let brk = !prev || isHead !== head || bullet;
      if (!brk && k === 0) brk = head || (ended() || !/^\p{Ll}/u.test(l.text));      // new page
      else if (!brk) {
        const gap = prev.y - l.y;
        if (isHead) brk = Math.abs(l.size - headSize) > 1 || gap > l.size * 2 || gap < 0;
        else if (gap < -body) brk = ended() || !/^\p{Ll}/u.test(l.text);            // next column
        else brk = gap > step * 1.35 || (gap > 0 && ended() && l.x - prev.x > body * .8 && l.x - prev.x < body * 4);
      }
      if (brk) { flush(); head = isHead; headSize = l.size; }
      const t = l.text.replace(/^[•▪◦●‣]\s*/, '');
      const m = text.match(/([\p{L}]+)-$/u), next = t.match(/^\p{Ll}[\p{L}\p{N}]*/u);
      if (m && next) text = (hyphenated.has(`${m[1]}-${next[0]}`.toLowerCase()) ? text : text.slice(0, -1)) + t;
      else text += (text ? ' ' : '') + t;
      prev = l;
    });
  }
  flush();
  return blocks;
}

// ---------- entry point ----------
const ZIPPED = { docx: fromDocx, pptx: fromPptx, xlsx: fromXlsx, epub: fromEpub };
const OLD = { doc: 'Word', ppt: 'PowerPoint', xls: 'Excel', pages: 'Pages', key: 'Keynote', numbers: 'Numbers' };

async function convertFile(file, progress) {
  const ext = (file.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  let blocks;
  if (OLD[ext]) throw new ReadError(`Can’t read .${ext} files. Export it from ${OLD[ext]} as a PDF first.`);
  if (file.size > 150e6) throw new ReadError('That file is over 150 MB, which is too big for a phone.');
  try {
    if (ext === 'pdf') blocks = await fromPdf(new Uint8Array(await file.arrayBuffer()), progress);
    else if (ZIPPED[ext]) blocks = await ZIPPED[ext](await JSZip.loadAsync(await file.arrayBuffer()));
    else if (/^(html?|xhtml)$/.test(ext)) blocks = fromHtml(await file.text());
    else if (/^(csv|tsv)$/.test(ext)) blocks = fromCsv(await file.text());
    else if (/^(txt|md|markdown|text)$/.test(ext)) blocks = fromMarkdown(await file.text());
    else throw new ReadError(`Can’t read ${ext ? '.' + ext : 'that kind of'} files. Try PDF, Word, PowerPoint, Excel, EPUB, HTML or text.`);
  } catch (e) {
    if (e instanceof ReadError && e.message) throw e;
    console.warn(e);
    throw new ReadError('Couldn’t open that file. It may be damaged or password-protected.');
  }
  if (!blocks.length) throw new ReadError('No text found. If this is a scan, run it through OCR first.');
  return { title: file.name.replace(/\.[^.]+$/, ''), blocks };
}
