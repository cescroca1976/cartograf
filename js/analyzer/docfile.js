// Llegeix el text d'un fitxer Word (.docx), OpenDocument (.odt), .txt o .md, tot al navegador.
// Un .docx/.odt és un ZIP: es llegeix el directori central i es descomprimeix amb DecompressionStream.

export async function readTextFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.txt') || name.endsWith('.md')) return (await file.text()).trim();
  if (name.endsWith('.doc')) throw new Error('El format .doc antic no es pot llegir. Obre\'l amb Word i desa\'l com a .docx.');
  if (name.endsWith('.pdf')) throw new Error('Els PDF no es poden llegir directament. Copia\'n el text i enganxa\'l.');
  const buf = new Uint8Array(await file.arrayBuffer());
  const entries = zipEntries(buf);
  if (name.endsWith('.odt')) {
    const xml = await inflateEntry(buf, entries.get('content.xml'));
    return odtText(xml);
  }
  const doc = entries.get('word/document.xml');
  if (!doc) throw new Error('Aquest fitxer no sembla un document de Word (.docx).');
  return docxText(await inflateEntry(buf, doc));
}

function zipEntries(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('El fitxer està malmès o no és un .docx.');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const map = new Map();
  const dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    map.set(dec.decode(b.subarray(p + 46, p + 46 + nlen)), { method, csize, off });
    p += 46 + nlen + xlen + clen;
  }
  return map;
}

async function inflateEntry(b, e) {
  if (!e) throw new Error('No he trobat el text dins del fitxer.');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const start = e.off + 30 + dv.getUint16(e.off + 26, true) + dv.getUint16(e.off + 28, true);
  const data = b.subarray(start, start + e.csize);
  if (e.method === 0) return new TextDecoder().decode(data);
  if (e.method !== 8) throw new Error('Compressió no suportada.');
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return await new Response(stream).text();
}

/**
 * Llegeix un .docx com a document per a narrar: blocs (títols i paràgrafs, sense peus de figura
 * ni sumari) i imatges amb el seu peu i la posició (després de quin bloc apareixen).
 * Retorna { blocks:[{k:'h'|'p', text}], images:[{src, caption, after, name}] }.
 */
export async function readDocument(input, name = 'document.docx', { toURL = (bytes, mime) => URL.createObjectURL(new Blob([bytes], { type: mime })) } = {}) {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input instanceof ArrayBuffer ? input : await input.arrayBuffer());
  const lname = (input.name || name).toLowerCase();
  if (!lname.endsWith('.docx')) {
    const text = input.text ? await readTextFile(input) : new TextDecoder().decode(buf);
    return structure(text.split(/\n+/).map(t => ({ text: t.trim(), imgs: [] })), []);
  }
  const entries = zipEntries(buf);
  const xml = await inflateEntry(buf, entries.get('word/document.xml'));
  const relsXml = entries.get('word/_rels/document.xml.rels') ? await inflateEntry(buf, entries.get('word/_rels/document.xml.rels')) : '';
  const rels = new Map([...relsXml.matchAll(/<Relationship\s[^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/g)].map(m => [m[1], m[2]]));
  const body = xml.slice(Math.max(0, xml.indexOf('<w:body')));
  const paras = body.split('</w:p>').map(p => {
    p = p.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n');
    let t = '';
    for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|(\t)|(\n)/g)) t += m[1] ?? m[2] ?? m[3];
    const style = (p.match(/<w:pStyle w:val="([^"]+)"/) || [])[1] || '';
    const imgs = [...p.matchAll(/r:embed="([^"]+)"/g)].map(m => rels.get(m[1])).filter(Boolean);
    return { text: unescape(t).trim(), style, imgs };
  });
  const media = new Map();
  for (const pr of paras) for (const target of pr.imgs) {
    const path = 'word/' + target.replace(/^\.?\//, '').replace(/^\/word\//, '');
    if (media.has(target) || !entries.get(path)) continue;
    const bytes = await inflateBytes(buf, entries.get(path));
    const ext = path.split('.').pop().toLowerCase();
    const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }[ext];
    if (!mime) continue; // EMF/WMF: el navegador no els pot mostrar
    media.set(target, { src: await toURL(bytes, mime, path.split('/').pop()), name: path.split('/').pop() });
  }
  return structure(paras, media);
}

const CAPTION_RE = /^(?:[•·\-–]\s*)?(?:Làmina|Lámina|Figura|Fig\.|Imatge|Imagen|Il·lustració|Ilustración|Figure|Plate|Illustration|Image|Mapa|Taula|Tabla|Table)\s+[\dIVXLCDM]+[.:)]?/i;
const TOC_RE = /^(sumari|índex|index|contents|table of contents|taula de continguts|índice|estructura de l'obra|relació de làmines.*|list of figures)$/i;

function structure(paras, media) {
  const blocks = [], images = [];
  // sumari: línies curtes que es repeteixen més endavant al document
  const texts = paras.map(p => p.text);
  const later = (i) => {
    const t = texts[i], keys = [t.slice(0, 50)];
    const m = t.match(/^[^.]{1,15}\.\s+(.{15,})/) || t.match(/^[\d.]+\s+(.{15,})/);
    if (m) keys.push(m[1].slice(0, 40));
    for (let j = i + 1; j < texts.length; j++) if (texts[j] && keys.some(k => k.length >= 15 && texts[j].startsWith(k))) return true;
    return false;
  };
  let lastImg = null, lastImgAt = -9;
  paras.forEach((p, i) => {
    for (const target of p.imgs) {
      const m = media.get?.(target);
      if (m) { lastImg = { ...m, caption: '', after: blocks.length - 1 }; lastImgAt = i; images.push(lastImg); }
    }
    const t = p.text;
    if (!t) return;
    if (CAPTION_RE.test(t)) { if (lastImg && !lastImg.caption && i - lastImgAt <= 2) lastImg.caption = t.replace(/^[•·\-–]\s*/, ''); return; }
    if (/^toc|^index|^índex/i.test(p.style || '')) return;
    if (TOC_RE.test(t)) return;
    if (t.length < 200 && later(i)) return;
    const heading = /^(heading|títol|titulo|title|ttol)/i.test(p.style || '') || (t.length < 170 && !/[.!»"]$/.test(t));
    blocks.push({ k: heading ? 'h' : 'p', text: heading ? t.replace(/^\s*(?:\d{1,2}(?:\.\d{1,2})*\.|\d{1,2}\.\d{1,2})\s+(?=[\p{L}«"¿¡(])/u, '') : t });
  });
  // «CAPÍTOL III» + «El Regne Franc…» → un sol títol
  for (let i = blocks.length - 2; i >= 0; i--) {
    if (blocks[i].k === 'h' && blocks[i + 1].k === 'h' && blocks[i].text.length < 25) {
      blocks[i].text = blocks[i].text.replace(/[.:]?$/, '. ') + blocks[i + 1].text;
      blocks.splice(i + 1, 1);
      for (const im of images) if (im.after > i) im.after--;
    }
  }
  return { blocks, images };
}

async function inflateBytes(b, e) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const start = e.off + 30 + dv.getUint16(e.off + 26, true) + dv.getUint16(e.off + 28, true);
  const data = b.subarray(start, start + e.csize);
  if (e.method === 0) return data;
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');

function docxText(xml) {
  const body = xml.slice(Math.max(0, xml.indexOf('<w:body')));
  return body.split('</w:p>').map(p => {
    p = p.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n');
    let t = '';
    for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|(\t)|(\n)/g)) t += m[1] ?? m[2] ?? m[3];
    return unescape(t).trim();
  }).filter(Boolean).join('\n');
}

function odtText(xml) {
  return xml.split(/<\/text:(?:p|h)>/).map(p => unescape(p.replace(/<text:tab\/>/g, '\t').replace(/<text:s(?:\s[^>]*)?\/>/g, ' ').replace(/<[^>]+>/g, '')).trim()).filter(Boolean).join('\n');
}
