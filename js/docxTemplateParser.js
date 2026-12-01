/* ============================================================================
 * Podium Plans & Manuals — Pure-Browser .docx Template & Word Comment Parser
 * Uses native Web DecompressionStream('deflate-raw') — zero external CDN deps.
 * Extracts:
 *   1. word/document.xml -> structured sections, headings, bullets, and tables
 *   2. word/comments.xml -> reviewer margin comments (author, date, text)
 * ============================================================================ */
(function () {
  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("Browser does not support DecompressionStream.");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const reader = ds.readable.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }

  async function unzipEntries(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    // Locate End of Central Directory (0x06054b50)
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("Invalid .docx ZIP archive.");

    const cdCount = view.getUint16(eocd + 10, true);
    const cdOffset = view.getUint32(eocd + 16, true);
    const entries = {};
    let ptr = cdOffset;
    const decoder = new TextDecoder("utf-8");

    for (let idx = 0; idx < cdCount; idx++) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHdrOffset = view.getUint32(ptr + 42, true);
      const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (name === "word/document.xml" || name === "word/comments.xml") {
        const lNameLen = view.getUint16(localHdrOffset + 26, true);
        const lExtraLen = view.getUint16(localHdrOffset + 28, true);
        const dataStart = localHdrOffset + 30 + lNameLen + lExtraLen;
        const slice = bytes.subarray(dataStart, dataStart + compSize);
        if (method === 0) {
          entries[name] = decoder.decode(slice);
        } else if (method === 8) {
          const inflated = await inflateRaw(slice);
          entries[name] = decoder.decode(inflated);
        }
      }
    }
    return entries;
  }

  function parseDocumentXml(xmlStr, fallbackTitle) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlStr, "application/xml");
    const body = doc.getElementsByTagName("w:body")[0] || doc.documentElement;
    let title = "";
    let intro = "";
    const sections = [];
    let curSec = null;

    const getText = (node) => {
      const ts = node.getElementsByTagName("w:t");
      let s = "";
      for (let i = 0; i < ts.length; i++) s += ts[i].textContent || "";
      return s.trim();
    };

    const children = body ? Array.from(body.childNodes) : [];
    for (const el of children) {
      if (!el.tagName) continue;
      const local = el.tagName.replace(/^.*:/, "");
      if (local === "p") {
        const txt = getText(el);
        if (!txt) continue;
        const pStyleEl = el.getElementsByTagName("w:pStyle")[0];
        const styleVal = pStyleEl ? pStyleEl.getAttribute("w:val") || "" : "";
        if ((styleVal === "Heading1" || styleVal === "Title") && !title) {
          title = txt;
        } else if (styleVal === "Heading2" || /^\d+\.\s+[A-Z]/.test(txt)) {
          curSec = { heading: txt, blocks: [] };
          sections.push(curSec);
        } else if (styleVal === "Heading3") {
          if (!curSec) {
            curSec = { heading: "1. Overview", blocks: [] };
            sections.push(curSec);
          }
          curSec.blocks.push({ type: "subheading", text: txt });
        } else {
          if (!curSec) {
            intro = intro ? `${intro}\n${txt}` : txt;
          } else {
            curSec.blocks.push({
              type: styleVal.includes("List") ? "bullet" : "p",
              text: txt,
            });
          }
        }
      } else if (local === "tbl") {
        const trs = Array.from(el.getElementsByTagName("w:tr"));
        const rows = [];
        for (const tr of trs) {
          const tcs = Array.from(tr.childNodes).filter((n) => n.tagName && n.tagName.endsWith("tc"));
          const cells = tcs.map((tc) => getText(tc));
          if (cells.some(Boolean)) rows.push(cells);
        }
        if (rows.length > 0) {
          if (!curSec) {
            curSec = { heading: "Document Control", blocks: [] };
            sections.push(curSec);
          }
          curSec.blocks.push({
            type: "table",
            headers: rows[0],
            rows: rows.slice(1),
          });
        }
      }
    }

    if (sections.length === 0 && intro) {
      sections.push({
        heading: "1. Plan Content",
        blocks: intro.split("\n").map((line) => ({ type: "p", text: line })),
      });
      intro = "";
    }

    return {
      title: title || fallbackTitle || "Uploaded Sponsor Plan Template",
      intro,
      sections,
    };
  }

  function parseCommentsXml(xmlStr) {
    if (!xmlStr) return [];
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlStr, "application/xml");
    const nodes = Array.from(doc.getElementsByTagName("w:comment"));
    return nodes
      .map((c, idx) => {
        const author = c.getAttribute("w:author") || "Reviewer";
        const date = (c.getAttribute("w:date") || "").slice(0, 10) || new Date().toISOString().slice(0, 10);
        const ts = c.getElementsByTagName("w:t");
        let text = "";
        for (let i = 0; i < ts.length; i++) text += ts[i].textContent || "";
        return {
          id: `cmt_docx_${idx + 1}_${Date.now().toString(36)}`,
          author,
          role: "Document Reviewer (.docx)",
          date,
          section: "Imported Word Margin Comment",
          comment: text.trim(),
          status: "open",
          resolution: "",
        };
      })
      .filter((x) => Boolean(x.comment));
  }

  async function parseDocxFile(file) {
    const buf = await file.arrayBuffer();
    const entries = await unzipEntries(buf);
    if (!entries["word/document.xml"]) {
      throw new Error("Could not locate word/document.xml inside .docx file.");
    }
    const baseName = file.name.replace(/\.docx$/i, "").replace(/\s*Template$/i, "").trim();
    const parsedDoc = parseDocumentXml(entries["word/document.xml"], baseName);
    const comments = parseCommentsXml(entries["word/comments.xml"]);
    return {
      ...parsedDoc,
      comments,
      fileName: file.name,
    };
  }

  window.PPM_DOCX = {
    parseDocxFile,
  };
})();
