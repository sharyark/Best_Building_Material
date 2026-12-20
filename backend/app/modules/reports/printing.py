"""The printed look shared by every challan, bill and voucher: the shop's Urdu header (name, place, tagline,
phone numbers, a small truck), right-to-left Urdu labels a customer can read, and plain amounts (4,350).

Fonts ship with the app (Noto Nastaliq Urdu for the name, Noto Naskh Arabic for text; SIL OFL, see fonts/OFL.txt),
so the print looks the same on the client's Windows PC as here.
"""

import base64
import html
from decimal import Decimal
from pathlib import Path

from app.core.config import get_settings

FONTS = Path(__file__).parent / "fonts"
BLUE = "#2e3a9e"  # the shop's bill-book blue
SAND = "#d9a441"

UNIT_UR = {
    "trolley": "ٹرالی", "bag": "بوری", "piece": "عدد", "cft": "مکعب فٹ", "ton": "ٹن", "brass": "براس",
    "dumper": "ڈمپر", "loader": "لوڈر", "bucket": "لوڈر", "hour": "گھنٹے", "day": "دن", "trip": "ٹرپ",
}  # fmt: skip
MODE_UR = {"cash": "نقد", "bank": "بینک", "cheque": "چیک", "online": "آن لائن"}


def fonts_css() -> str:
    def face(family: str, file: str, weight: str) -> str:
        return (
            f"@font-face {{ font-family: '{family}'; src: url('{(FONTS / file).as_uri()}'); font-weight: {weight}; }}"
        )

    return (
        face("BBM Nastaliq", "NotoNastaliqUrdu-Bold.ttf", "normal")
        + face("BBM Naskh", "NotoNaskhArabic-Regular.ttf", "normal")
        + face("BBM Naskh", "NotoNaskhArabic-Bold.ttf", "bold")
    )


def truck_svg(color: str = BLUE, load: str = SAND, wheel: str = "#222") -> str:
    """A small tipper truck carrying sand, as a data URI for <img>."""
    svg = (
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 60'>"
        f"<path d='M8 24 Q20 9 36 15 Q50 5 66 20 L66 24 Z' fill='{load}' stroke='{color}' stroke-width='1.2'/>"
        f"<path d='M4 24 H70 L66 40 H8 Z' fill='{color}'/>"
        f"<path d='M74 18 H96 L110 32 V42 H74 Z' fill='{color}'/>"
        "<path d='M81 22 H94 L103 31 H81 Z' fill='#fff'/>"
        f"<rect x='3' y='40' width='109' height='4' rx='2' fill='{color}'/>"
        + "".join(
            f"<circle cx='{x}' cy='48' r='8' fill='{wheel}'/><circle cx='{x}' cy='48' r='3' fill='#fff'/>"
            for x in (22, 42, 92)
        )
        + "</svg>"
    )
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()


def n(value) -> str:
    """Numbers, dates and document numbers keep their left-to-right order inside the Urdu text."""
    return f"<span class='ltr'>{html.escape(str(value))}</span>"


def amt(value) -> str:
    """4,350 for whole rupees, 4,350.50 otherwise: what a customer expects to read."""
    v = Decimal(str(value or 0))
    text = f"{v:,.0f}" if v == v.to_integral_value() else f"{v:,.2f}"
    return n(text)


def qty(value) -> str:
    v = Decimal(str(value or 0)).normalize()
    return n(f"{v:f}")


def unit_ur(unit: str | None) -> str:
    return UNIT_UR.get(unit or "", unit or "")


def material_ur(material) -> str:
    return html.escape(material.name_ur or material.name)


def watermark_html() -> str:
    """The truck, large and faint behind the page (repeated on every page): decoration that never hides text."""
    return f"<img class='wm' src='{truck_svg()}'>"


WATERMARK_CSS = (
    ".wm { position: fixed; top: 50%%; left: 50%%; width: %smm; margin-left: -%smm; margin-top: -%smm;"
    " opacity: 0.07; z-index: -1; }"
)


def header_html(*, compact: bool = False) -> str:
    s = get_settings()
    tagline = f"<div class='tagline'>{html.escape(s.print_tagline_ur)}</div>" if s.print_tagline_ur else ""
    phones = f"<div class='phones'>{n(s.print_phones)}</div>" if s.print_phones else ""
    return (
        f"<div class='hdr'><div class='brand'><div class='name'>{html.escape(s.print_name_ur)}</div></div>"
        f"<div class='place'>{html.escape(s.print_place_ur)}</div>{tagline}{phones}</div>"
    )


# A5 / A4 documents, the layout of the shop's bill book.
PAGE_CSS = """
@page { size: %(size)s; margin: 9mm 10mm 10mm; }
html { direction: rtl; }
body { font-family: 'BBM Naskh', 'DejaVu Sans', Arial, sans-serif; font-size: %(font)spt; color: #1b1b1b; margin: 0; }
.ltr { direction: ltr; unicode-bidi: embed; font-family: 'DejaVu Sans', Arial, sans-serif; }
.hdr { text-align: center; }
.brand { display: flex; justify-content: center; align-items: center; gap: 10px; }
.name { font-family: 'BBM Nastaliq'; color: %(blue)s; font-size: %(name)spt; line-height: 1.6; }
.logo { width: %(logo)smm; }
.place { font-family: 'BBM Nastaliq'; color: %(blue)s; font-size: 0.95em; margin-top: 6px; }
.tagline { border: 1px solid %(blue)s; border-radius: 6px; padding: 4px 10px; margin: 8px 0 6px; font-size: 0.9em; line-height: 1.7; }
.phones { display: inline-block; background: %(blue)s; color: #fff; border-radius: 14px; padding: 2px 16px; font-weight: bold; font-size: 1.05em; }
.info { display: flex; justify-content: space-between; margin: 12px 0 4px; line-height: 1.9; }
.info b { color: %(blue)s; } .info strong { color: #111; }
.more { color: #555; font-size: 0.9em; border-bottom: 1.5px solid %(blue)s; padding-bottom: 4px; margin-bottom: 4px; }
table.items { width: 100%%; border-collapse: collapse; }
table.items th { color: %(blue)s; text-align: right; padding: 5px 4px; border-bottom: 1.5px solid %(blue)s; }
table.items td { padding: %(pad)s 4px; border-bottom: 1px solid #e2e2ea; vertical-align: top; line-height: %(lh)s; }
table.items thead { display: table-header-group; }
table.items .c { text-align: center; } table.items .l { text-align: left; white-space: nowrap; }
table.items .sum td { border-bottom: 0; padding: 3px 4px; }
table.items .sum td.lbl { text-align: left; }
table.items .big td { color: %(blue)s; font-weight: bold; font-size: 1.25em; padding-top: 8px; }
table.items .due td { font-weight: bold; border-top: 1.5px solid %(blue)s; }
.hint { color: #777; font-size: 0.82em; }
.note { margin-top: 8px; color: #444; }
.stamp { color: #b00020; border: 2px solid #b00020; border-radius: 6px; text-align: center; font-weight: bold; padding: 3px; margin: 8px 0; }
.order { color: #8a5a00; border: 1px dashed #8a5a00; border-radius: 6px; text-align: center; padding: 3px; margin: 8px 0; }
.foot { display: flex; justify-content: space-between; margin-top: 34px; break-inside: avoid; }
.foot .thanks { color: %(blue)s; font-weight: bold; }
"""
# page, body pt, name pt, logo mm, row padding, row line height (a long bill packs its rows tighter)
SIZES = {"a5": ("A5", 10, 26, 18, "5px", "1.5"), "a4": ("A4", 9.5, 32, 22, "2px", "1.3")}


def page_pdf(body: str, *, size: str = "a5") -> bytes:
    page, font, name, logo, pad, lh = SIZES[size]
    css = fonts_css() + PAGE_CSS % {
        "size": page, "font": font, "name": name, "logo": logo, "blue": BLUE, "pad": pad, "lh": lh,
    }  # fmt: skip
    css += WATERMARK_CSS % (logo * 6, logo * 3, logo * 1.5)
    doc = (
        f"<html dir='rtl' lang='ur'><head><meta charset='utf-8'><style>{css}</style></head><body>"
        f"{watermark_html()}{header_html()}{body}"
        "<div class='foot'><span>دستخط: ____________</span><span class='thanks'>شکریہ</span></div></body></html>"
    )
    # Imported here so the API still starts where WeasyPrint's native libs are missing (e.g. Windows without GTK).
    from weasyprint import HTML

    return HTML(string=doc).write_pdf()


# Thermal rolls: one narrow column, black only, the page cut to the content.
THERMAL = {"80mm": (80, 9.5, 17, 13, 4), "58mm": (58, 8, 13, 10, 3)}  # width, body pt, name pt, logo mm, margin
THERMAL_CSS = """
@page { size: %(w)smm %(h)s; margin: 3mm %(m)smm 8mm %(m)smm; }
html { direction: rtl; }
body { font-family: 'BBM Naskh', 'DejaVu Sans', Arial, sans-serif; font-size: %(f)spt; color: #000; margin: 0; line-height: 1.45; }
.ltr { direction: ltr; unicode-bidi: embed; font-family: 'DejaVu Sans', Arial, sans-serif; }
.hdr { text-align: center; }
.brand { text-align: center; }
.name { font-family: 'BBM Nastaliq'; font-size: %(name)spt; line-height: 1.55; }
.logo { width: %(logo)smm; display: block; margin: 0 auto 2px; }
.place { font-family: 'BBM Nastaliq'; font-size: 0.9em; margin-top: 4px; }
.tagline { border: 1px solid #000; border-radius: 4px; padding: 2px 4px; margin: 4px 0; font-size: 0.78em; line-height: 1.5; }
.phones { font-weight: bold; border: 1.5px solid #000; border-radius: 8px; display: inline-block; padding: 0 6px; font-size: 0.9em; }
.title { text-align: center; font-weight: bold; margin-top: 4px; }
hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
table { width: 100%%; border-collapse: collapse; } td { padding: 1px 0; vertical-align: top; }
.k { width: 36%%; } .l { text-align: left; white-space: nowrap; }
.item { font-weight: bold; } .calc td { padding-bottom: 3px; }
.doc td { font-size: 0.85em; border-top: 1px dotted #000; padding-top: 3px; }
.hint { font-size: 0.8em; }
.total td { font-size: 1.25em; font-weight: bold; padding-top: 3px; }
.stamp { font-weight: bold; text-align: center; border: 2px solid #000; padding: 3px; margin: 4px 0; }
.foot { margin-top: 16px; text-align: center; } .foot .sign { border-top: 1px solid #000; padding-top: 2px; }
"""


def thermal_pdf(paper: str, title: str, body: str) -> bytes:
    return thermal_document(paper, title, body).write_pdf()


def thermal_document(paper: str, title: str, body: str):
    """One narrow receipt. Rendered twice: once on a very tall page to measure, then cut to the content."""
    from weasyprint import HTML

    width, font, name, logo, margin = THERMAL[paper]
    content = f"{header_html(compact=True)}<div class='title'>{title}</div><hr>{body}"
    content += "<div class='foot'><div class='sign'>دستخط</div><div>شکریہ</div></div>"

    def render(height: str):
        css = fonts_css() + THERMAL_CSS % {"w": width, "h": height, "m": margin, "f": font, "name": name, "logo": logo}
        return HTML(
            string=f"<html dir='rtl' lang='ur'><head><meta charset='utf-8'><style>{css}</style></head>"
            f"<body>{content}</body></html>"
        )

    # A long bill or khata can outgrow the measuring page: grow it until everything fits on one.
    tall_mm = 2000
    tall = render(f"{tall_mm}mm").render()
    while len(tall.pages) > 1:
        tall_mm *= 4
        tall = render(f"{tall_mm}mm").render()
    content_px = tall.pages[0]._page_box.children[0].margin_height()
    # CSS px are 1/96 inch; add the 3mm top + 8mm bottom page margins (bottom leaves room for the cutter).
    height_mm = content_px * 25.4 / 96 + 11 + 1
    return render(f"{height_mm:.1f}mm").render()
