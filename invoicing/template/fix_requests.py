"""Print the Docs API batchUpdate requests that finish the uploaded template.

Usage: python fix_requests.py <saved documents.get JSON>

Google's HTML import leaves the page at Letter size, ignores column widths and
sometimes drops the fonts. These requests set A4 with 42pt margins, fixed column
widths per table, and DM Sans / Manrope on every text run (keeping bold).
"""
import collections, json, sys

doc = json.load(open(sys.argv[1], encoding="utf-8"))
doc = doc.get("content", doc)
body = doc["tabs"][0]["documentTab"]["body"]["content"]

WIDTHS = [  # points, each table sums to 511.2 (A4 minus two 42pt margins)
    [168.7, 153.4, 189.1],       # header: Prosper logo, venue, bill number
    [173.8, 168.7, 168.7],       # details
    [235.2, 92, 92, 92],         # lines with discount
    [419.2, 92],                 # lines without discount
    [153.4, 163.6, 194.2],       # payment band
    [316.9, 194.3],              # footer
]
MANROPE = ("##title##", "##total##", "##pay_heading##")

runs = []


def walk(elements):
    for el in elements:
        if "paragraph" in el:
            for r in el["paragraph"]["elements"]:
                tr = r.get("textRun")
                if tr:
                    runs.append((r["startIndex"], r["endIndex"], tr["content"], tr.get("textStyle", {})))
        if "table" in el:
            for row in el["table"]["tableRows"]:
                for cell in row["tableCells"]:
                    walk(cell["content"])


walk(body)
tables = [el for el in body if "table" in el]
assert len(tables) == len(WIDTHS), f"expected {len(WIDTHS)} tables, found {len(tables)}"

reqs = [{"updateDocumentStyle": {"documentStyle": {
    "pageSize": {"width": {"magnitude": 595.276, "unit": "PT"}, "height": {"magnitude": 841.89, "unit": "PT"}},
    "marginTop": {"magnitude": 36, "unit": "PT"}, "marginBottom": {"magnitude": 36, "unit": "PT"},
    "marginLeft": {"magnitude": 42, "unit": "PT"}, "marginRight": {"magnitude": 42, "unit": "PT"}},
    "fields": "pageSize,marginTop,marginBottom,marginLeft,marginRight"}}]

for t, widths in zip(tables, WIDTHS):
    assert t["table"]["columns"] == len(widths), (t["startIndex"], t["table"]["columns"])
    for i, w in enumerate(widths):
        reqs.append({"updateTableColumnProperties": {
            "tableStartLocation": {"index": t["startIndex"]}, "columnIndices": [i],
            "tableColumnProperties": {"width": {"magnitude": w, "unit": "PT"}, "widthType": "FIXED_WIDTH"},
            "fields": "width,widthType"}})

# Fonts: merge neighbouring runs that get the same family and bold flag.
merged = []
for start, end, text, style in runs:
    family = "Manrope" if any(k in text for k in MANROPE) else "DM Sans"
    bold = bool(style.get("bold")) or family == "Manrope"
    if merged and merged[-1][1] == start and merged[-1][2:] == [family, bold]:
        merged[-1][1] = end
    else:
        merged.append([start, end, family, bold])
for start, end, family, bold in merged:
    reqs.append({"updateTextStyle": {"range": {"startIndex": start, "endIndex": end},
                 "textStyle": {"weightedFontFamily": {"fontFamily": family, "weight": 400}, "bold": bold},
                 "fields": "weightedFontFamily,bold"}})

# The empty paragraph Docs keeps before the first table: make it 1pt tall.
reqs.append({"updateTextStyle": {"range": {"startIndex": 1, "endIndex": 2},
             "textStyle": {"fontSize": {"magnitude": 1, "unit": "PT"}}, "fields": "fontSize"}})

fonts = collections.Counter(s.get("weightedFontFamily", {}).get("fontFamily") for *_, s in runs)
print(json.dumps({"revisionId": doc["revisionId"], "fontsNow": fonts, "tables": [t["startIndex"] for t in tables],
                  "count": len(reqs)}), file=sys.stderr)
print(json.dumps(reqs, separators=(",", ":")))
