"""Small, dependency-free XLSX writer for the SGS standings and match logs."""

from datetime import date
from decimal import Decimal
from io import BytesIO
from math import ceil, isfinite
import re
from unicodedata import east_asian_width
from xml.sax.saxutils import escape, quoteattr
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED


_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PKG = "http://schemas.openxmlformats.org/package/2006"
_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml"
_FORMATS = {"text": 0, "integer": 1, "decimal": 2, "percent": 10, "date": 164}
_BAD_XML = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def _clean(value):
    return _BAD_XML.sub("�", str(value)).replace("\r\n", "\n").replace("\r", "\n")


def _name(raw, used):
    base = re.sub(r"[:\\/?*\[\]\t\n]", " ", _clean(raw)).strip(" '") or "工作表"
    name = base[:31].rstrip(" '")
    i = 1
    while name.casefold() in used or name.casefold() == "history":
        i += 1
        suffix = f" ({i})"
        name = base[:31 - len(suffix)] + suffix
    used.add(name.casefold())
    return name


def _column(n):
    label = ""
    while n:
        n, r = divmod(n - 1, 26)
        label = chr(65 + r) + label
    return label


def _width(value):
    return sum(2 if east_asian_width(c) in ("F", "W") else 1 for c in value)


def _styles():
    def xf(font, fill, fmt, align):
        return (f'<xf numFmtId="{fmt}" fontId="{font}" fillId="{fill}" borderId="0" '
                'xfId="0" applyAlignment="1" applyNumberFormat="1" applyFill="1" applyFont="1">'
                f'<alignment horizontal="{align}" vertical="center" wrapText="1"/></xf>')

    xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
           xf(1, 2, 0, "left"), xf(2, 3, 0, "center")]
    for fill in (0, 4):
        xfs.extend(xf(0, fill, fmt, "left" if kind == "text" else "center")
                   for kind, fmt in _FORMATS.items())
    fills = "".join(f'<fill><patternFill patternType="solid"><fgColor rgb="FF{color}"/>'
                    '<bgColor indexed="64"/></patternFill></fill>'
                    for color in ("10294C", "FFCF37", "EDF3F9"))
    return f"""<styleSheet xmlns="{_MAIN}">
      <numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>
      <fonts count="3">
        <font><name val="PingFang SC"/><sz val="11"/><color rgb="FF10294C"/></font>
        <font><name val="PingFang SC"/><b/><sz val="15"/><color rgb="FFFFFFFF"/></font>
        <font><name val="PingFang SC"/><b/><sz val="11"/><color rgb="FF10294C"/></font>
      </fonts>
      <fills count="5"><fill><patternFill patternType="none"/></fill>
        <fill><patternFill patternType="gray125"/></fill>{fills}</fills>
      <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="{len(xfs)}">{''.join(xfs)}</cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>"""


def _cell(ref, style, value, kind="text"):
    tag = f'<c r="{ref}" s="{style}"'
    if value is None or value == "":
        return tag + "/>"
    if kind == "date" and re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(value)):
        day = date.fromisoformat(str(value))
        # Excel reserves serial 60 for the nonexistent 1900-02-29.
        value = (day - date(1899, 12, 31)).days + int(day >= date(1900, 3, 1))
    if kind != "text" and type(value) in (int, float, Decimal) and isfinite(value):
        return f"{tag}><v>{value}</v></c>"
    # Inline strings prevent even names beginning with '=' from becoming formulas.
    text = _clean(value)
    if len(text.encode("utf-16-le")) > 2 * 32767:
        raise ValueError(f"{ref} 的内容超过 Excel 单元格长度限制")
    return f'{tag} t="inlineStr"><is><t xml:space="preserve">{escape(text)}</t></is></c>'


def _sheet(title, columns, rows):
    if not 1 <= len(columns) <= 16384:
        raise ValueError("Excel 列数超出范围")
    widths, names, heads, cols, styles = [], [], [], [], []
    for i, (label, width, kind) in enumerate(columns, 1):
        label = _clean(label)
        width = min(255, max(float(width), _width(label) + 5, 15 if kind == "date" else 9))
        widths.append(width)
        names.append(_column(i))
        styles.append(3 + list(_FORMATS).index(kind))
        cols.append(f'<col min="{i}" max="{i}" width="{width}" customWidth="1"/>')
        heads.append(_cell(names[-1] + "2", 2, label))
    last = names[-1]
    height = min(408, max(36, 27 * ceil(1.6 * _width(title) / sum(widths))))
    data = [f'<row r="1" ht="{height}" customHeight="1">{_cell("A1", 1, title)}</row>',
            f'<row r="2" ht="27" customHeight="1">{"".join(heads)}</row>']
    for n, row in enumerate(rows, 3):
        if n > 1048576 or len(row) != len(columns):
            raise ValueError(f"Excel 第 {n} 行超出范围或与列定义不符")
        cells, lines = [], 1
        for i, value in enumerate(row):
            style = styles[i] + (n - 3) % 2 * len(_FORMATS)
            kind = columns[i][2]
            cells.append(_cell(names[i] + str(n), style, value, kind))
            if kind == "text" and value:
                lines = max(lines, sum(max(1, ceil(_width(s) / (widths[i] - 2)))
                                       for s in _clean(value).split("\n")))
        height = min(408, 6 + 18 * lines)
        data.append(f'<row r="{n}" ht="{height}" customHeight="1">{"".join(cells)}</row>')
    merge = f'<mergeCells count="1"><mergeCell ref="A1:{last}1"/></mergeCells>' if last != "A" else ""
    return f"""<worksheet xmlns="{_MAIN}">
      <sheetPr><tabColor rgb="FF10294C"/><pageSetUpPr fitToPage="1"/></sheetPr>
      <dimension ref="A1:{last}{len(data)}"/>
      <sheetViews><sheetView showGridLines="0" workbookViewId="0">
        <pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/>
        <selection pane="bottomLeft" activeCell="A3" sqref="A3"/>
      </sheetView></sheetViews>
      <cols>{''.join(cols)}</cols><sheetData>{''.join(data)}</sheetData>
      <autoFilter ref="A2:{last}{len(data)}"/>{merge}
      <pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
      <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
    </worksheet>"""


def make_book(title, sheets):
    """Return an Excel file. Each sheet supplies name, columns (label, width, kind) and rows."""
    if not sheets:
        raise ValueError("至少需要一张工作表")
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        def write(path, xml):
            archive.writestr(ZipInfo(path), xml.encode("utf-8"), compress_type=ZIP_DEFLATED)

        def rel(key, kind, target):
            return f'<Relationship Id="r{key}" Type="{_REL}/{kind}" Target="{target}"/>'

        def relationships(items):
            return f'<Relationships xmlns="{_PKG}/relationships">{items}</Relationships>'

        def override(path, kind):
            return f'<Override PartName="/xl/{path}" ContentType="{_MIME}.{kind}+xml"/>'

        used, refs = set(), []
        links = [rel(0, "styles", "styles.xml")]
        types = [override("workbook.xml", "sheet.main"), override("styles.xml", "styles")]
        for i, sheet in enumerate(sheets, 1):
            name = _name(sheet["name"], used)
            path = f"worksheets/sheet{i}.xml"
            refs.append(f'<sheet name={quoteattr(name)} sheetId="{i}" r:id="r{i}"/>')
            links.append(rel(i, "worksheet", path))
            types.append(override(path, "worksheet"))
            write("xl/" + path, _sheet(f"  SGS   /   {_clean(sheet.get('title', title))}   ·   {name}",
                                       sheet["columns"], sheet["rows"]))
        write("_rels/.rels", relationships(rel(1, "officeDocument", "xl/workbook.xml")))
        write("xl/workbook.xml", f'<workbook xmlns="{_MAIN}" xmlns:r="{_REL}">'
              '<bookViews><workbookView activeTab="0"/></bookViews>'
              f'<sheets>{"".join(refs)}</sheets></workbook>')
        write("xl/_rels/workbook.xml.rels", relationships("".join(links)))
        write("xl/styles.xml", _styles())
        write("[Content_Types].xml", f'<Types xmlns="{_PKG}/content-types">'
              '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
              '<Default Extension="xml" ContentType="application/xml"/>'
              f'{"".join(types)}</Types>')
    return stream.getvalue()
