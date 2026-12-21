// DEV15.3.4 workbook writer. Label each campaign at call time.
// Fase 2.1: minimal, dependency-free .xlsx (Office Open XML) writer. Pure (no DOM): runs in the browser and in Node.
// ZIP "stored" (no compression) with CRC-32; inline strings; a few styles; frozen header; auto filter; column widths.
const enc = new TextEncoder();
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

export function zipStore(files, date = new Date()) {
  const dosTime = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xFFFF;
  const dosDate = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xFFFF;
  const parts = [], central = []; let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0)); let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

const esc = (s) => String(s ?? '').replace(/_(?=x[0-9a-f]{4}_)/ig, '_x005F_').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const colName = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
// styles: 0 normal, 1 header (bold, grey fill, border), 2 banner preliminary (bold, amber), 3 banner final (bold, green), 4 bold, 5 wrap
export const STYLE = {
  normal: 0, header: 1, preliminary: 2, final: 3, bold: 4, wrap: 5, corporate: 6, stripe: 7,
  wrapStripe: 8, quantity: 9, quantityStripe: 10, percent: 11, title: 12, subtitle: 13,
  note: 14, heading: 15, label: 16, metric: 17, text: 18, textStripe: 19,
  quantityInteger: 20, quantityIntegerStripe: 21,
};
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="0.##########;[Red]-0.##########;0"/><numFmt numFmtId="165" formatCode="0;[Red]-0;0"/></numFmts>
<fonts count="9"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>
<font><b/><color rgb="FF142438"/><sz val="14"/><name val="Calibri"/></font>
<font><color rgb="FF52606D"/><sz val="10"/><name val="Calibri"/></font>
<font><color rgb="FF142438"/><sz val="10"/><name val="Calibri"/></font>
<font><b/><color rgb="FF142438"/><sz val="10"/><name val="Calibri"/></font>
<font><b/><color rgb="FFFFFFFF"/><sz val="10"/><name val="Calibri"/></font>
<font><b/><color rgb="FF008B8D"/><sz val="10"/><name val="Calibri"/></font></fonts>
<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF7"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFE08A"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFC6EFCE"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF142438"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F4F6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="22"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="0" fontId="2" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFill="1"/>
<xf numFmtId="0" fontId="5" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="164" fontId="5" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center" indent="1"/></xf>
<xf numFmtId="164" fontId="5" fillId="6" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center" indent="1"/></xf>
<xf numFmtId="10" fontId="8" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center" indent="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="0" fontId="7" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="0" fontId="6" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="1" fontId="8" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center" indent="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="165" fontId="5" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center" indent="1"/></xf>
<xf numFmtId="165" fontId="5" fillId="6" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center" indent="1"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

// Existing primitive cells remain supported. A cell may also be { value, style };
// its style overrides the row style, including an explicit STYLE.normal (0).
// Layout options are presentation-only: raw strings and numeric values are never rounded.
// sheet: { name, rows: [{ cells: [...], style?, height? }], widths?, headerRow?,
//   grouped?: Set of zero-based column indexes in initially collapsed outlines,
//   merges?: ["A1:F1"], showGridLines?, zoom?, print?: { orientation, fitToWidth,
//   fitToHeight, repeatRows: "$1:$3", area: "$A$1:$F$999" },
//   logo?: { bytes: Uint8Array (JPEG), widthPx, heightPx, row: 0, col: 0 },
//   images?: [same shape as logo, plus name?] — several JPEGs, each anchored at its own cell }
const pics = sh => sh.images?.length ? sh.images : sh.logo ? [{ name: 'Prime Hookah logo', ...sh.logo }] : [];
const maxColumns = sh => Math.max(1, ...sh.rows.map(r => (r.cells || []).length));
const cellRange = /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}:\$?[A-Z]{1,3}\$?[1-9]\d{0,6}$/;
function checkSheetLayout(sh) {
  if(sh.grouped!==undefined && (!(sh.grouped instanceof Set)||!sh.widths||
    sh.grouped.size>=sh.widths.length||[...sh.grouped].some(i=>!Number.isInteger(i)||i<0||i>=sh.widths.length)))
    throw new Error('Grupos de columnas inválidos');
  for (const row of sh.rows) {
    if (row.height !== undefined && (!Number.isFinite(row.height) || row.height <= 0 || row.height > 409.5)) throw new Error('Altura de fila inválida');
  }
  if (sh.zoom !== undefined && (!Number.isInteger(sh.zoom) || sh.zoom < 10 || sh.zoom > 400)) throw new Error('Zoom de hoja inválido');
  if (sh.merges !== undefined && (!Array.isArray(sh.merges) || sh.merges.some(ref => typeof ref !== 'string' || !cellRange.test(ref)))) throw new Error('Rango combinado inválido');
  if (sh.print) {
    const p = sh.print;
    if (p.orientation !== undefined && !['portrait', 'landscape'].includes(p.orientation)) throw new Error('Orientación de impresión inválida');
    for (const key of ['fitToWidth', 'fitToHeight']) if (p[key] !== undefined && (!Number.isInteger(p[key]) || p[key] < 0 || p[key] > 32767)) throw new Error('Escala de impresión inválida');
    if (p.area !== undefined && !cellRange.test(p.area)) throw new Error('Área de impresión inválida');
    if (p.repeatRows !== undefined && !/^\$?[1-9]\d{0,6}:\$?[1-9]\d{0,6}$/.test(p.repeatRows)) throw new Error('Filas de impresión inválidas');
  }
  for (const im of pics(sh)) {
    const { bytes, widthPx, heightPx, row = 0, col = 0 } = im;
    if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) throw new Error('Imagen JPEG inválida');
    if (![widthPx, heightPx].every(v => Number.isFinite(v) && v > 0 && v < 65536) || ![row, col].every(v => Number.isInteger(v) && v >= 0)) throw new Error('Tamaño o posición de imagen inválido');
  }
}
function sheetXml(sh) {
  const rows = sh.rows.map((r, ri) => {
    const cells = (r.cells || []).map((cell, ci) => {
      const descriptor = cell !== null && typeof cell === 'object' && Object.hasOwn(cell, 'value');
      const v = descriptor ? cell.value : cell;
      const style = descriptor && cell.style !== undefined ? cell.style : r.style;
      if (style !== undefined && (!Number.isInteger(style) || style < 0 || style >= 22)) throw new Error('Estilo de celda inválido');
      const ref = colName(ci) + (ri + 1), s = style ? ` s="${style}"` : '';
      if (v === null || v === undefined || v === '') return `<c r="${ref}"${s}/>`;
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    }).join('');
    const height = r.height === undefined ? '' : ` ht="${r.height}" customHeight="1"`;
    return `<row r="${ri + 1}"${height}>${cells}</row>`;
  }).join('');
  const maxCols = maxColumns(sh);
  const h = sh.headerRow;
  const view = `${sh.showGridLines === undefined ? '' : ` showGridLines="${sh.showGridLines ? 1 : 0}"`}${sh.zoom === undefined ? '' : ` zoomScale="${sh.zoom}"`}`;
  const grouped=sh.grouped;
  const first=grouped?.size ? colName(sh.widths.findIndex((_,i)=>!grouped.has(i))) : 'A';
  const pane = `<sheetViews><sheetView workbookViewId="0"${view}>${h !== undefined ? `<pane ySplit="${h + 1}" topLeftCell="${first}${h + 2}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="${first}${h + 2}" sqref="${first}${h + 2}"/>` : ''}</sheetView></sheetViews>`;
  // Place the expansion control on the first column after each hidden run.
  const outline=i=>grouped?.has(i)?' hidden="1" outlineLevel="1"':grouped?.has(i-1)?' collapsed="1"':'';
  const trailing=grouped?.has(maxCols-1)?`<col min="${maxCols+1}" max="${maxCols+1}" collapsed="1"/>`:'';
  const cols = sh.widths ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${outline(i)}/>`).join('')}${trailing}</cols>` : '';
  const filter = h !== undefined && sh.rows.length > h + 1 ? `<autoFilter ref="A${h + 1}:${colName(maxCols - 1)}${sh.rows.length}"/>` : '';
  const merges = sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '';
  const p = sh.print;
  const print = p ? `<pageMargins left="0.35" right="0.35" top="0.45" bottom="0.45" header="0.2" footer="0.2"/><pageSetup paperSize="1" orientation="${p.orientation ?? 'portrait'}" fitToWidth="${p.fitToWidth ?? 1}" fitToHeight="${p.fitToHeight ?? 0}"/><headerFooter><oddFooter>&amp;LPrime Inventory&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${p ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : ''}${pane}<sheetFormatPr defaultRowHeight="15"${grouped?.size?' outlineLevelCol="1"':''}/>${cols}<sheetData>${rows}</sheetData>${filter}${merges}${print}${pics(sh).length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

function definedNames(sheets) {
  const d = sheets.map((s, i) => {
    const name = `'${esc(s.name).replace(/'/g, "''")}'!`;
    const filter = s.headerRow !== undefined && s.rows.length > s.headerRow + 1 ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${name}$A$${s.headerRow + 1}:$${colName(maxColumns(s) - 1)}$${s.rows.length}</definedName>` : '';
    const area = s.print ? `<definedName name="_xlnm.Print_Area" localSheetId="${i}">${name}${s.print.area ?? `$A$1:$${colName(maxColumns(s) - 1)}$${Math.max(1, s.rows.length)}`}</definedName>` : '';
    const repeat = s.print?.repeatRows ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${name}${s.print.repeatRows}</definedName>` : '';
    return filter + area + repeat;
  }).join('');
  return d ? `<definedNames>${d}</definedNames>` : '';
}

function imageFiles(sh, n) {
  const list = pics(sh); if (!list.length) return [];
  const anchor = ({ widthPx, heightPx, row = 0, col = 0, name = 'Picture' }, k) => { const cx = Math.round(widthPx * 9525), cy = Math.round(heightPx * 9525);
    return `<xdr:oneCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>19050</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>19050</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${k + 1}" name="${esc(name)}" descr="${esc(name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId${k + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`; };
  return [
    ...list.map((im, k) => ({ name: `xl/media/image${n}_${k + 1}.jpeg`, data: im.bytes })),
    { name: `xl/worksheets/_rels/sheet${n}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${n}.xml"/></Relationships>` },
    { name: `xl/drawings/_rels/drawing${n}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((_, k) => `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${n}_${k + 1}.jpeg"/>`).join('')}</Relationships>` },
    { name: `xl/drawings/drawing${n}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${list.map(anchor).join('')}</xdr:wsDr>` },
  ];
}
export function buildXlsx(sheets, { title = 'Report', creator = 'Prime Inventory 2026', date = new Date() } = {}) {
  const names = sheets.map(s => s.name);
  if (new Set(names).size !== names.length || names.some(n => !n || n.length > 31 || /[\\/?*[\]:]/.test(n))) throw new Error('Nombres de hoja inválidos');
  sheets.forEach(checkSheetLayout);
  const iso = date.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${sheets.some(s => pics(s).length) ? '<Default Extension="jpeg" ContentType="image/jpeg"/>' : ''}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>${pics(s).length ? `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` : ''}`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>${esc(creator)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>` },
    { name: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>${esc(creator)}</Application></Properties>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${definedNames(sheets)}</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES_XML },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
    ...sheets.flatMap((s, i) => imageFiles(s, i + 1)),
  ];
  return zipStore(files, date);
}
