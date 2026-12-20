"""Build the bill/receipt template as HTML for Google Drive to convert into a Google Doc.

Usage: python build_template.py <repo root> <output dir>

The Doc this produces holds ##placeholders## that invoicing/Code.gs fills in.
Table order matters to Code.gs: 0 header, 1 details, 2 lines with discount,
3 lines without discount, 4 payment band, 5 footer.

After upload, Google Docs still needs (see invoicing/README.md):
A4 page with 42pt margins, fixed column widths, and fonts re-applied.
"""
import base64, hashlib, io, sys
from pathlib import Path
from PIL import Image, ImageChops

root, out = Path(sys.argv[1]), Path(sys.argv[2])
here = Path(__file__).parent

# Prosper logo: crop the white padding off the site asset.
im = Image.open(root / "dist/assets/prosper-logo.png").convert("RGB")
bbox = ImageChops.difference(im, Image.new("RGB", im.size, (255, 255, 255))).getbbox()
logo = im.crop(bbox)
logo = logo.resize((640, round(640 * logo.height / logo.width)), Image.LANCZOS)
buf = io.BytesIO(); logo.save(buf, "PNG", optimize=True)
p_uri = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
pw, ph = 150, round(150 * logo.height / logo.width)

# EduPen logo: flatten transparency onto white, as exported from Figma.
e = Image.open(here / "edupen-logo.png").convert("RGBA")
flat = Image.new("RGB", e.size, (255, 255, 255)); flat.paste(e, mask=e.getchannel("A"))
flat = flat.resize((420, round(420 * flat.height / flat.width)), Image.LANCZOS)
buf = io.BytesIO(); flat.save(buf, "PNG", optimize=True)
e_uri = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
eh = 20; ew = round(eh * flat.width / flat.height)

INK, MUTED, ACCENT, LINE, SURFACE = "#171332", "#686579", "#650aff", "#e7e2ef", "#f6f3fb"
BODY = f"font-family:'DM Sans',Arial,sans-serif;color:{INK};font-size:10pt;line-height:1.25"
HEAD = f"font-family:'Manrope',Arial,sans-serif;font-weight:700;color:{INK}"
MUT = f"color:{MUTED};font-size:10pt"
VAL = "font-size:12pt;font-weight:600"
TBL = "width:100%;border-collapse:collapse"
NB = "border:0;padding:0"
P = "margin:0;line-height:1.3"


def p(inner, extra=""):
    return f'<p style="{P};{extra}">{inner}</p>'


def mut(text):
    return f'<span style="{MUT}">{text}</span>'


def val(text):
    return f'<span style="{VAL}">{text}</span>'


TH = f"border:0;border-bottom:1px solid {INK};padding:0 0 6pt 0;{MUT};font-weight:400"
TD = f"border:0;border-bottom:1px solid {LINE};padding:9pt 0;font-size:12pt;vertical-align:top"
R = "text-align:right"
PAY = f"border:0;background-color:{SURFACE};padding:4pt 14pt;vertical-align:top"
DET = f"{NB};padding-bottom:16pt;border-bottom:1px solid {LINE};vertical-align:top"
FOOT = f"{NB};padding-top:10pt;border-top:1px solid {LINE};vertical-align:top"
SPACER = '<p style="font-size:2pt;margin:0">&nbsp;</p>'

class_cell = (f'<td style="{TD}">' + p('<span style="font-size:12pt">##class##</span>')
              + p(mut("##class_sub##")) + "</td>")


def num(key):
    return f'<td style="{TD};{R}">' + p(f'<span style="font-size:12pt">##{key}##</span>', R) + "</td>"


def pay_col(n, width):
    return (f'<td style="{PAY};width:{width}">' + p(val(f"##p{n}t##"))
            + "".join(p(mut(f"##p{n}{k}##")) for k in "abc") + "</td>")


html = f"""<html><head><meta charset="utf-8"></head><body style="{BODY}">
<table style="{TBL}"><tr>
<td style="{NB};width:33%;vertical-align:middle">{p(f'<img src="{p_uri}" width="{pw}" height="{ph}" alt="Prosper Academy">')}</td>
<td style="{NB};width:30%;vertical-align:middle;border-left:1px solid {LINE};padding-left:12pt">{p(mut("##venue_label##"))}{p(f'<img src="{e_uri}" width="{ew}" height="{eh}" alt="EduPen">')}</td>
<td style="{NB};width:37%;vertical-align:top">{p(mut("##doc_label## ##number##"), R)}{p(mut("Issued ##issued##"), R)}</td>
</tr></table>
<p style="font-size:22pt;margin:0">&nbsp;</p>
<p style="{HEAD};font-size:26pt;margin:0 0 14pt 0">##title##</p>
<table style="{TBL}"><tr>
<td style="{DET};width:34%">{p(mut("##l1##"))}{p(val("##v1##"))}</td>
<td style="{DET};width:33%">{p(mut("##l2##"))}{p(val("##v2##"))}</td>
<td style="{DET};width:33%">{p(mut("##l3##"))}{p(val("##v3##"))}</td>
</tr></table>
<p style="font-size:8pt;margin:0">&nbsp;</p>
<table style="{TBL}">
<tr><td style="{TH};width:46%">Class</td><td style="{TH};width:18%;{R}">{p(mut("Monthly fee"), R)}</td><td style="{TH};width:18%;{R}">{p(mut("Discount"), R)}</td><td style="{TH};width:18%;{R}">{p(mut("Amount (Tk)"), R)}</td></tr>
<tr>{class_cell}{num("fee")}{num("disc")}{num("amt")}</tr>
</table>
{SPACER}
<table style="{TBL}">
<tr><td style="{TH};width:82%">Class</td><td style="{TH};width:18%;{R}">{p(mut("Amount (Tk)"), R)}</td></tr>
<tr>{class_cell}{num("amt")}</tr>
</table>
<p style="text-align:right;margin:14pt 0 0 0"><span style="{MUT}">##total_label##&nbsp;&nbsp;&nbsp;</span><span style="{HEAD};font-size:26pt">##total##</span></p>
<p style="text-align:right;margin:2pt 0 0 0;{VAL}"><span style="color:{ACCENT}">●</span> ##state##</p>
<p style="font-size:18pt;margin:0">&nbsp;</p>
<table style="{TBL}">
<tr><td colspan="3" style="{PAY};padding-top:14pt;{HEAD};font-size:12pt">##pay_heading##</td></tr>
<tr>{pay_col(1, "30%")}{pay_col(2, "32%")}{pay_col(3, "38%")}</tr>
<tr><td colspan="3" style="{PAY};padding-top:8pt;padding-bottom:14pt">##pay_note##</td></tr>
</table>
<p style="font-size:18pt;margin:0">&nbsp;</p>
<table style="{TBL}"><tr>
<td style="{FOOT};width:62%">{p(mut("##foot1##"))}{p(mut("##foot2##"))}</td>
<td style="{FOOT};width:38%">{p(mut("##foot3##"), R)}{p(mut("##foot4##"), R)}</td>
</tr></table>
</body></html>"""

path = out / "bill-template.html"
path.write_text(html, encoding="utf-8")
print(len(html), hashlib.sha256(path.read_bytes()).hexdigest())
