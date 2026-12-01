"""TechOrigin KeyTest — a single-file Flask application.

Browser-based keyboard, mouse and controller testing with a local-only
session and an optional, server-generated PDF report.
"""

from __future__ import annotations

import os
import re
from datetime import datetime, timezone
from io import BytesIO
from urllib.parse import urlparse
from xml.sax.saxutils import escape as xml_escape

from flask import (
    Blueprint,
    Flask,
    current_app,
    jsonify,
    render_template,
    request,
    send_file,
)
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    HRFlowable,
    Image as ReportImage,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
LOGO_PATH = os.path.join(BASE_DIR, "static", "images", "techorigin-mark.png")


def static_asset_version() -> str:
    """Cache-busting token so long-lived static caches never serve stale CSS/JS."""
    latest = 0
    total = 0
    for root, _dirs, files in os.walk(os.path.join(BASE_DIR, "static")):
        for name in files:
            try:
                info = os.stat(os.path.join(root, name))
            except OSError:
                continue
            latest = max(latest, int(info.st_mtime))
            total += info.st_size
    return f"{latest}-{total:x}"
MAX_REPORT_BYTES = int(os.environ.get("MAX_REPORT_BYTES", 300 * 1024))
REPORT_MAX_OBSERVATIONS = 2000

CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

# ---------------------------------------------------------------------------
# Report payload validation
# ---------------------------------------------------------------------------


class ReportValidationError(ValueError):
    """Raised when the report payload cannot be safely used."""


def _mapping(value) -> dict:
    return value if isinstance(value, dict) else {}


def _sequence(value, limit: int) -> list:
    return value[:limit] if isinstance(value, list) else []


def clean_text(value, max_length: int = 120, allow_newlines: bool = False) -> str:
    if value is None or isinstance(value, (dict, list, bool)):
        return ""
    text = CONTROL_CHARS.sub("", str(value))
    if not allow_newlines:
        text = " ".join(text.split())
    else:
        text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
    return text[:max_length]


def clamp_int(value, low: int = 0, high: int = 10_000_000, default: int = 0) -> int:
    try:
        number = int(float(value))
    except (TypeError, ValueError):
        return default
    return max(low, min(high, number))


def clamp_float(value, low: float = -10.0, high: float = 10.0, default: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if number != number:  # NaN
        return default
    return max(low, min(high, number))


def _string_list(value, limit: int = 120, item_length: int = 40) -> list[str]:
    result: list[str] = []
    for item in _sequence(value, limit):
        text = clean_text(item, item_length)
        if text and text not in result:
            result.append(text)
    return result


def _iso_date(value) -> str:
    text = clean_text(value, 40)
    if not text:
        return ""
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat(timespec="seconds")
    except ValueError:
        return text


def normalize_report(payload) -> dict:
    if not isinstance(payload, dict):
        raise ReportValidationError("Report payload must be a JSON object.")

    session = _mapping(payload.get("session"))
    keyboard = _mapping(payload.get("keyboard"))
    mouse = _mapping(payload.get("mouse"))
    gamepad = _mapping(payload.get("gamepad"))

    total_keys = clamp_int(keyboard.get("totalKeys"), 1, 500, 104)
    tested_count = min(clamp_int(keyboard.get("testedCount"), 0, total_keys), total_keys)
    coverage = round((tested_count / total_keys) * 100) if total_keys else 0

    controllers = []
    for raw in _sequence(gamepad.get("controllers"), 4):
        item = _mapping(raw)
        button_count = clamp_int(item.get("buttons"), 0, 64, 0)
        tested_buttons = _string_list(item.get("testedButtons"), 64, 30)
        untested_buttons = _string_list(item.get("untestedButtons"), 64, 30)
        axes = []
        for axis in _sequence(item.get("axesValues"), 16):
            axis_map = _mapping(axis)
            axes.append(
                {
                    "label": clean_text(axis_map.get("label"), 26),
                    "value": clamp_float(axis_map.get("value"), -10, 10),
                }
            )
        triggers = []
        for trigger in _sequence(item.get("triggers"), 4):
            trigger_map = _mapping(trigger)
            triggers.append(
                {
                    "label": clean_text(trigger_map.get("label"), 30),
                    "percent": clamp_int(trigger_map.get("percent"), 0, 100),
                }
            )
        controllers.append(
            {
                "name": clean_text(item.get("name"), 90) or "Unnamed controller",
                "index": clamp_int(item.get("index"), 0, 31),
                "buttons": button_count,
                "axes": clamp_int(item.get("axes"), 0, 16),
                "mapping": clean_text(item.get("mapping"), 30) or "unknown",
                "connected": bool(item.get("connected")),
                "tested_count": len(tested_buttons),
                "coverage": round((len(tested_buttons) / button_count) * 100) if button_count else 0,
                "tested_buttons": tested_buttons,
                "untested_buttons": untested_buttons,
                "axes_values": axes,
                "triggers": triggers,
                "drift_note": clean_text(item.get("driftNote"), 180),
                "range_note": clean_text(item.get("rangeNote"), 180),
                "deadzone": clamp_int(item.get("deadzone"), 0, 50),
            }
        )

    events = []
    for raw in _sequence(payload.get("events"), 20):
        item = _mapping(raw)
        events.append(
            {
                "time": clean_text(item.get("time"), 24),
                "device": clean_text(item.get("device"), 20) or "session",
                "type": clean_text(item.get("type"), 40),
                "input": clean_text(item.get("input"), 50),
                "detail": clean_text(item.get("detail"), 120),
            }
        )

    tested_keys = _string_list(keyboard.get("testedKeys"), 200, 48)
    untested_keys = _string_list(keyboard.get("untestedKeys"), 200, 48)
    tested_buttons = _string_list(mouse.get("testedButtons"), 12, 24)

    return {
        "generated_at": datetime.now(timezone.utc),
        "session": {
            "started_at": _iso_date(session.get("startedAt")),
            "duration_seconds": clamp_int(session.get("durationSeconds"), 0, 2_592_000),
            "browser": clean_text(session.get("browser"), 120) or "Not available",
            "os": clean_text(session.get("os"), 100) or "Not available",
            "language": clean_text(session.get("language"), 30) or "Not available",
            "screen": clean_text(session.get("screen"), 30) or "Not available",
            "viewport": clean_text(session.get("viewport"), 30) or "Not available",
        },
        "keyboard": {
            "layout": clean_text(keyboard.get("layout"), 40) or "Standard",
            "total_keys": total_keys,
            "tested_count": tested_count,
            "untested_count": max(0, total_keys - tested_count),
            "coverage": coverage,
            "presses": clamp_int(keyboard.get("presses"), 0, 1_000_000),
            "last_key": clean_text(keyboard.get("lastKey"), 40),
            "last_code": clean_text(keyboard.get("lastCode"), 40),
            "max_simultaneous": clamp_int(keyboard.get("maxSimultaneous"), 0, 100),
            "repeats": clamp_int(keyboard.get("repeats"), 0, 1_000_000),
            "tested_keys": tested_keys,
            "untested_keys": untested_keys,
        },
        "mouse": {
            "clicks": clamp_int(mouse.get("clicks"), 0, 1_000_000),
            "left": clamp_int(mouse.get("left"), 0, 1_000_000),
            "right": clamp_int(mouse.get("right"), 0, 1_000_000),
            "middle": clamp_int(mouse.get("middle"), 0, 1_000_000),
            "side": clamp_int(mouse.get("side"), 0, 1_000_000),
            "double_clicks": clamp_int(mouse.get("doubleClicks"), 0, 1_000_000),
            "scroll_up": clamp_int(mouse.get("scrollUp"), 0, 1_000_000),
            "scroll_down": clamp_int(mouse.get("scrollDown"), 0, 1_000_000),
            "scroll_left": clamp_int(mouse.get("scrollLeft"), 0, 1_000_000),
            "scroll_right": clamp_int(mouse.get("scrollRight"), 0, 1_000_000),
            "distance_px": clamp_int(mouse.get("distancePx"), 0, 100_000_000),
            "movement_events": clamp_int(mouse.get("movementEvents"), 0, 100_000_000),
            "tested_buttons": tested_buttons,
        },
        "gamepad": {
            "connected": bool(gamepad.get("connected")),
            "controllers": controllers,
        },
        "observations": clean_text(
            payload.get("observations"), REPORT_MAX_OBSERVATIONS, allow_newlines=True
        ),
        "events": events,
    }


# ---------------------------------------------------------------------------
# PDF report generation
# ---------------------------------------------------------------------------

PAGE_WIDTH, PAGE_HEIGHT = A4
NAVY = colors.HexColor("#0B1220")
DEEP = colors.HexColor("#070B14")
INK = colors.HexColor("#172033")
SLATE = colors.HexColor("#5B6B84")
MUTED = colors.HexColor("#8494AC")
LINE = colors.HexColor("#DFE6F0")
PALE = colors.HexColor("#F3F7FC")
CYAN = colors.HexColor("#0E9FB5")
BLUE = colors.HexColor("#2F6FEB")
WHITE = colors.white

BRAND = "TechOrigin KeyTest"
SITE_URL = "keytest.techorigin.online"


def _human_duration(seconds: int) -> str:
    seconds = max(0, int(seconds))
    hours, remainder = divmod(seconds, 3600)
    minutes, secs = divmod(remainder, 60)
    if hours:
        return f"{hours}h {minutes}m {secs}s"
    if minutes:
        return f"{minutes}m {secs}s"
    return f"{secs}s"


def _fmt_date(value) -> str:
    if not value:
        return "Not available"
    if isinstance(value, str):
        return value.replace("T", " ").replace("+00:00", " UTC")
    return value.astimezone(timezone.utc).strftime("%d %b %Y, %H:%M UTC")


class ReportDoc(BaseDocTemplate):
    """A4 document with a soft top rule and page footers."""

    def __init__(self, buffer: BytesIO, **kwargs):
        super().__init__(
            buffer,
            pagesize=A4,
            leftMargin=17 * mm,
            rightMargin=17 * mm,
            topMargin=19 * mm,
            bottomMargin=18 * mm,
            title="TechOrigin KeyTest - Hardware Test Report",
            author="TechOrigin KeyTest",
            subject="Browser-based keyboard, mouse and controller test report",
            creator="TechOrigin KeyTest",
            **kwargs,
        )
        frame = Frame(
            self.leftMargin,
            self.bottomMargin,
            self.width,
            self.height,
            id="body",
            leftPadding=0,
            rightPadding=0,
            topPadding=0,
            bottomPadding=0,
        )
        self.addPageTemplates(
            [PageTemplate(id="report", frames=[frame], onPage=self._decorate)]
        )

    def _decorate(self, canvas, doc):
        canvas.saveState()
        canvas.setTitle("TechOrigin KeyTest - Hardware Test Report")
        canvas.setAuthor("TechOrigin KeyTest")
        width = PAGE_WIDTH
        canvas.setFillColor(DEEP)
        canvas.rect(0, PAGE_HEIGHT - 9 * mm, width, 9 * mm, stroke=0, fill=1)
        canvas.setFillColor(CYAN)
        canvas.rect(0, PAGE_HEIGHT - 9 * mm, 42 * mm, 9 * mm, stroke=0, fill=1)
        canvas.setFillColor(colors.HexColor("#0B1220"))
        canvas.setFont("Helvetica-Bold", 7.4)
        canvas.drawString(17 * mm, PAGE_HEIGHT - 5.9 * mm, "TECHORIGIN  /  KEYTEST")
        canvas.setFillColor(colors.HexColor("#B9C6DB"))
        canvas.setFont("Helvetica", 7.2)
        canvas.drawRightString(
            width - 17 * mm, PAGE_HEIGHT - 5.9 * mm, "HARDWARE DIAGNOSTIC REPORT"
        )
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.6)
        canvas.line(17 * mm, 12.5 * mm, width - 17 * mm, 12.5 * mm)
        canvas.setFillColor(MUTED)
        canvas.setFont("Helvetica", 7.2)
        canvas.drawString(17 * mm, 8.5 * mm, f"{BRAND}  ·  {SITE_URL}")
        canvas.drawCentredString(
            width / 2, 8.5 * mm, "Generated from a local browser test session"
        )
        canvas.drawRightString(width - 17 * mm, 8.5 * mm, f"Page {canvas.getPageNumber()}")
        canvas.restoreState()


def _styles() -> dict[str, ParagraphStyle]:
    return {
        "brand": ParagraphStyle(
            "brand", fontName="Helvetica-Bold", fontSize=8, leading=11, textColor=CYAN,
            spaceAfter=2,
        ),
        "title": ParagraphStyle(
            "title", fontName="Helvetica-Bold", fontSize=25, leading=28, textColor=INK,
            spaceAfter=4,
        ),
        "subtitle": ParagraphStyle(
            "subtitle", fontName="Helvetica", fontSize=9, leading=13, textColor=SLATE,
        ),
        "meta_label": ParagraphStyle(
            "meta_label", fontName="Helvetica-Bold", fontSize=6.6, leading=9,
            textColor=MUTED, alignment=TA_RIGHT,
        ),
        "meta_value": ParagraphStyle(
            "meta_value", fontName="Helvetica-Bold", fontSize=8.7, leading=12,
            textColor=INK, alignment=TA_RIGHT,
        ),
        "section": ParagraphStyle(
            "section", fontName="Helvetica-Bold", fontSize=11.5, leading=14,
            textColor=INK, spaceBefore=0, spaceAfter=0,
        ),
        "section_num": ParagraphStyle(
            "section_num", fontName="Helvetica-Bold", fontSize=7.2, leading=10, textColor=CYAN,
        ),
        "body": ParagraphStyle(
            "body", fontName="Helvetica", fontSize=8.5, leading=12.2, textColor=INK,
        ),
        "small": ParagraphStyle(
            "small", fontName="Helvetica", fontSize=7.3, leading=10.4, textColor=SLATE,
        ),
        "label": ParagraphStyle(
            "label", fontName="Helvetica-Bold", fontSize=6.5, leading=9, textColor=MUTED,
        ),
        "value": ParagraphStyle(
            "value", fontName="Helvetica-Bold", fontSize=10.5, leading=13, textColor=INK,
        ),
        "quote": ParagraphStyle(
            "quote", fontName="Helvetica", fontSize=8.5, leading=12.5, textColor=INK,
        ),
        "note": ParagraphStyle(
            "note", fontName="Helvetica", fontSize=7.7, leading=11, textColor=SLATE,
        ),
        "table_head": ParagraphStyle(
            "table_head", fontName="Helvetica-Bold", fontSize=6.6, leading=9, textColor=WHITE,
        ),
        "table_cell": ParagraphStyle(
            "table_cell", fontName="Helvetica", fontSize=7.6, leading=10.2, textColor=INK,
        ),
        "table_bold": ParagraphStyle(
            "table_bold", fontName="Helvetica-Bold", fontSize=7.6, leading=10.2, textColor=INK,
        ),
    }


def _section_header(number: str, title: str, styles: dict) -> list:
    table = Table(
        [
            [
                Paragraph(number, styles["section_num"]),
                Paragraph(xml_escape(title), styles["section"]),
            ]
        ],
        colWidths=[11 * mm, None],
    )
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
            ]
        )
    )
    return [
        Spacer(1, 5.5 * mm),
        table,
        Spacer(1, 1.3 * mm),
        HRFlowable(width="100%", thickness=0.9, color=CYAN, spaceBefore=0, spaceAfter=3.4 * mm),
    ]


def _summary_table(report: dict, styles: dict) -> Table:
    keyboard = report["keyboard"]
    mouse = report["mouse"]
    controllers = report["gamepad"]["controllers"]
    controller_value = f"{len(controllers)} detected" if controllers else "Not connected"
    cells = [
        (
            "KEYBOARD COVERAGE",
            f"{keyboard['coverage']}%",
            f"{keyboard['tested_count']} of {keyboard['total_keys']} keys",
        ),
        ("MOUSE INPUTS", str(mouse["clicks"]), f"{mouse['double_clicks']} double-clicks"),
        ("CONTROLLERS", controller_value, f"{len(controllers)} device(s) inspected"),
        ("SESSION", _human_duration(report["session"]["duration_seconds"]), "Browser session duration"),
    ]
    data = []
    for label, value, sub in cells:
        data.append(
            [
                Paragraph(xml_escape(label), styles["label"]),
                Paragraph(xml_escape(value), styles["value"]),
                Paragraph(xml_escape(sub), styles["small"]),
            ]
        )
    table = Table(
        [[item[0] for item in data], [item[1] for item in data], [item[2] for item in data]],
        colWidths=[(PAGE_WIDTH - 34 * mm) / 4] * 4,
        rowHeights=[8 * mm, 9 * mm, 8 * mm],
    )
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), PALE),
                ("BOX", (0, 0), (-1, -1), 0.7, LINE),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E8EEF6")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ]
        )
    )
    return table


def _data_table(rows: list[tuple[str, str]], styles: dict, widths=None) -> Table:
    table_rows = [
        [Paragraph(xml_escape(k), styles["label"]), Paragraph(xml_escape(v), styles["body"])]
        for k, v in rows
    ]
    table = Table(table_rows, colWidths=widths or [43 * mm, None])
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LINEBELOW", (0, 0), (-1, -2), 0.45, colors.HexColor("#E9EFF7")),
                ("BACKGROUND", (0, 0), (-1, -1), WHITE),
                ("BOX", (0, 0), (-1, -1), 0.6, LINE),
            ]
        )
    )
    return table


def _list_text(items: list[str], empty: str) -> str:
    return "  ·  ".join(items) if items else empty


def _controller_block(index: int, controller: dict, styles: dict) -> list:
    flow = []
    flow.append(
        Paragraph(
            xml_escape(f"Controller {index} · {controller['name']}"),
            ParagraphStyle(
                "ctrl", fontName="Helvetica-Bold", fontSize=9, leading=12, textColor=BLUE,
                spaceBefore=3 * mm, spaceAfter=2.2 * mm,
            ),
        )
    )
    rows = [
        ("Index", str(controller["index"])),
        (
            "Connection",
            "Connected during test" if controller["connected"] else "Not connected at report time",
        ),
        ("Mapping", controller["mapping"]),
        ("Buttons / axes", f"{controller['buttons']} buttons · {controller['axes']} axes"),
        ("Button coverage", f"{controller['coverage']}% ({controller['tested_count']} detected)"),
        (
            "Detected buttons",
            _list_text(controller["tested_buttons"], "No buttons detected during the test."),
        ),
        (
            "Not detected",
            _list_text(controller["untested_buttons"], "All available buttons were detected."),
        ),
    ]
    if controller["axes_values"]:
        rows.append(
            (
                "Axis readings",
                "  ·  ".join(
                    f"{a['label']}: {a['value']:+.3f}" for a in controller["axes_values"]
                ),
            )
        )
    if controller["triggers"]:
        rows.append(
            (
                "Trigger readings",
                "  ·  ".join(f"{t['label']}: {t['percent']}%" for t in controller["triggers"]),
            )
        )
    rows.append(("Deadzone overlay", f"{controller['deadzone']}% visual reference"))
    if controller["range_note"]:
        rows.append(("Range observation", controller["range_note"]))
    if controller["drift_note"]:
        rows.append(("Neutral position observation", controller["drift_note"]))
    flow.append(_data_table(rows, styles))
    return flow


def build_report_pdf(report: dict) -> bytes:
    """Render a normalised report dictionary into PDF bytes."""
    styles = _styles()
    buffer = BytesIO()
    doc = ReportDoc(buffer)
    story: list = []

    # Cover / identity
    brand_cell = Paragraph("TECHORIGIN", styles["brand"])
    if os.path.isfile(LOGO_PATH):
        brand_row = Table(
            [
                [
                    ReportImage(LOGO_PATH, width=9 * mm, height=9 * mm),
                    Paragraph("TECHORIGIN", styles["brand"]),
                ]
            ],
            colWidths=[11 * mm, None],
        )
        brand_row.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            )
        )
        brand_cell = brand_row

    meta = Table(
        [
            [
                brand_cell,
                Paragraph("REPORT GENERATED", styles["meta_label"]),
            ],
            [
                Paragraph("KeyTest", styles["title"]),
                Paragraph(xml_escape(_fmt_date(report["generated_at"])), styles["meta_value"]),
            ],
            [
                Paragraph(
                    "Keyboard, mouse and controller diagnostic summary",
                    styles["subtitle"],
                ),
                Paragraph(
                    xml_escape(f"{SITE_URL}  ·  local test session"), styles["meta_label"]
                ),
            ],
        ],
        colWidths=[(PAGE_WIDTH - 34 * mm) * 0.6, (PAGE_WIDTH - 34 * mm) * 0.4],
    )
    meta.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
            ]
        )
    )
    story.append(meta)
    story.append(Spacer(1, 4 * mm))
    story.append(HRFlowable(width="100%", thickness=1.2, color=DEEP, spaceAfter=4 * mm))
    story.append(_summary_table(report, styles))
    story.append(Spacer(1, 3 * mm))
    story.append(
        Paragraph(
            "This report reflects inputs observed by the browser during this session. "
            "A missing input means it was not detected during this test, not that the hardware is defective.",
            styles["note"],
        )
    )

    # Session
    session = report["session"]
    story += _section_header("01", "Session & environment", styles)
    story.append(
        _data_table(
            [
                ("Session started", _fmt_date(session["started_at"])),
                ("Session duration", _human_duration(session["duration_seconds"])),
                ("Browser", session["browser"]),
                ("Operating system", session["os"]),
                ("Language", session["language"]),
                ("Screen / viewport", f"{session['screen']} / {session['viewport']}"),
            ],
            styles,
        )
    )

    # Keyboard
    keyboard = report["keyboard"]
    story += _section_header("02", "Keyboard test", styles)
    story.append(
        _data_table(
            [
                ("Layout tested", keyboard["layout"]),
                (
                    "Keys tested",
                    f"{keyboard['tested_count']} of {keyboard['total_keys']} "
                    f"({keyboard['coverage']}%)",
                ),
                ("Keys not detected", str(keyboard["untested_count"])),
                ("Key presses observed", str(keyboard["presses"])),
                (
                    "Last detected key",
                    f"{keyboard['last_key']}  ({keyboard['last_code']})"
                    if keyboard["last_code"]
                    else "None",
                ),
                ("Max simultaneous keys", str(keyboard["max_simultaneous"])),
                ("Repeated key events", str(keyboard["repeats"])),
            ],
            styles,
        )
    )
    story.append(Spacer(1, 2.5 * mm))
    story.append(
        _data_table(
            [
                (
                    "Detected keys",
                    _list_text(keyboard["tested_keys"], "No keys detected during the test."),
                ),
                (
                    "Not detected / not tested",
                    _list_text(keyboard["untested_keys"], "No untested keys were reported."),
                ),
            ],
            styles,
        )
    )

    # Mouse
    mouse = report["mouse"]
    story += _section_header("03", "Mouse test", styles)
    story.append(
        _data_table(
            [
                ("Total clicks", str(mouse["clicks"])),
                ("Left / right / middle", f"{mouse['left']} / {mouse['right']} / {mouse['middle']}"),
                ("Side-button clicks", str(mouse["side"])),
                ("Double-clicks", str(mouse["double_clicks"])),
                (
                    "Scroll activity",
                    f"Up {mouse['scroll_up']} · Down {mouse['scroll_down']} · "
                    f"Left {mouse['scroll_left']} · Right {mouse['scroll_right']}",
                ),
                ("Movement events", str(mouse["movement_events"])),
                (
                    "Movement distance",
                    f"{mouse['distance_px']:,} px  "
                    f"(approx. {mouse['distance_px'] * 2.54 / 96:.1f} cm at 96 DPI)",
                ),
                (
                    "Detected buttons",
                    _list_text(mouse["tested_buttons"], "No mouse buttons detected during the test."),
                ),
            ],
            styles,
        )
    )

    # Controllers
    gamepad = report["gamepad"]
    story += _section_header("04", "Controller / joystick test", styles)
    if gamepad["controllers"]:
        story.append(
            Paragraph(
                "Controller mappings differ by device. Button names below use the labels reported "
                "by the browser or a standard-mapping approximation; verify against your "
                "controller layout.",
                styles["note"],
            )
        )
        for idx, controller in enumerate(gamepad["controllers"], start=1):
            story += _controller_block(idx, controller, styles)
    else:
        story.append(
            Paragraph(
                "No controller was detected by the Gamepad API during this session. Some browsers "
                "require a button to be pressed after connecting a controller before it becomes "
                "visible.",
                styles["note"],
            )
        )

    # Observations
    story += _section_header("05", "User observations", styles)
    observations = report["observations"]
    if observations:
        box = Table(
            [[Paragraph(xml_escape(observations).replace("\n", "<br/>"), styles["quote"])]],
            colWidths=[PAGE_WIDTH - 34 * mm],
        )
        box.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), PALE),
                    ("BOX", (0, 0), (-1, -1), 0.6, LINE),
                    ("LEFTPADDING", (0, 0), (-1, -1), 9),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                    ("TOPPADDING", (0, 0), (-1, -1), 8),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                ]
            )
        )
        story.append(box)
    else:
        story.append(
            Paragraph("No additional observations were provided by the tester.", styles["body"])
        )

    # Recent events
    if report["events"]:
        story += _section_header("06", "Recent activity", styles)
        event_rows = [
            [
                Paragraph("TIME", styles["table_head"]),
                Paragraph("DEVICE", styles["table_head"]),
                Paragraph("EVENT", styles["table_head"]),
                Paragraph("INPUT", styles["table_head"]),
                Paragraph("DETAIL", styles["table_head"]),
            ]
        ]
        for event in report["events"]:
            event_rows.append(
                [
                    Paragraph(xml_escape(event["time"]), styles["table_cell"]),
                    Paragraph(xml_escape(event["device"].title()), styles["table_cell"]),
                    Paragraph(xml_escape(event["type"]), styles["table_cell"]),
                    Paragraph(xml_escape(event["input"]), styles["table_bold"]),
                    Paragraph(xml_escape(event["detail"]), styles["table_cell"]),
                ]
            )
        events_table = Table(
            event_rows,
            colWidths=[19 * mm, 19 * mm, 34 * mm, 34 * mm, None],
            repeatRows=1,
        )
        events_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), DEEP),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#E6ECF5")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [WHITE, PALE]),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(events_table)

    # Limitations
    story += _section_header("07", "Interpretation & limitations", styles)
    limitations = [
        "A result of “not detected” only means no matching browser event was observed during "
        "this test session.",
        "Browser and operating-system shortcuts can consume keys before a page receives them. "
        "Fn-layer keys, media keys, hardware macros and some vendor buttons may be invisible to "
        "web applications.",
        "The Gamepad API requires browsers to expose a controller, and some browsers wait for a "
        "button press before surfacing a newly connected device. Mappings vary by controller and "
        "browser.",
        "Analog stick drift observations are indicative only. Browser polling, deadzones, "
        "calibration and firmware can all affect readings. Small variations near center can be "
        "normal.",
        "Mouse movement distance is estimated from pointer coordinates and is not a physical "
        "measurement. The 96 DPI conversion is an approximation.",
        "This tool does not replace manufacturer diagnostics or professional hardware service. "
        "Retest in a second browser before drawing conclusions.",
    ]
    for item in limitations:
        story.append(
            Paragraph(
                xml_escape(item),
                ParagraphStyle(
                    "lim", fontName="Helvetica", fontSize=7.7, leading=11, textColor=INK,
                    leftIndent=10, bulletIndent=0, spaceAfter=2.2,
                ),
                bulletText="•",
            )
        )
    story.append(Spacer(1, 4 * mm))
    story.append(
        Paragraph(
            f"Generated by {BRAND} at {_fmt_date(report['generated_at'])}. "
            "No account, database or analytics were used. Testing data exists only in the browser "
            "session unless this report was downloaded.",
            styles["small"],
        )
    )

    doc.build(story)
    return buffer.getvalue()


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

main_bp = Blueprint("main", __name__)
reports_bp = Blueprint("reports", __name__, url_prefix="/reports")


@main_bp.get("/")
def index():
    return render_template("index.html", page="dashboard")


@main_bp.get("/keyboard")
def keyboard():
    return render_template("keyboard.html", page="keyboard")


@main_bp.get("/mouse")
def mouse():
    return render_template("mouse.html", page="mouse")


@main_bp.get("/gamepad")
def gamepad():
    return render_template("gamepad.html", page="gamepad")


@main_bp.get("/history")
def history():
    return render_template("history.html", page="history")


@main_bp.get("/report")
def report():
    return render_template("report.html", page="report")


@main_bp.get("/about")
def about():
    return render_template("about.html", page="about")


@main_bp.get("/healthz")
def health():
    return jsonify(status="ok", service="techorigin-keytest")


@reports_bp.post("/generate")
def generate_report():
    content_length = request.content_length or 0
    if content_length > current_app.config["MAX_CONTENT_LENGTH"]:
        return jsonify(error="Report payload is too large."), 413

    origin = request.headers.get("Origin")
    if origin and urlparse(origin).netloc != request.host:
        return jsonify(error="Cross-origin report requests are not allowed."), 403

    payload = request.get_json(silent=True)
    if payload is None:
        return jsonify(error="Expected a valid JSON report payload."), 400

    try:
        report_data = normalize_report(payload)
    except ReportValidationError as exc:
        return jsonify(error=str(exc)), 400

    try:
        pdf = build_report_pdf(report_data)
    except Exception:
        current_app.logger.exception("PDF report generation failed")
        return jsonify(error="The PDF could not be generated. Please try again."), 500

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    response = send_file(
        BytesIO(pdf),
        mimetype="application/pdf",
        as_attachment=True,
        download_name=f"techorigin-keytest-report-{stamp}.pdf",
        max_age=0,
    )
    response.headers["Cache-Control"] = "no-store, max-age=0"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


# ---------------------------------------------------------------------------
# Application factory
# ---------------------------------------------------------------------------


def create_app(test_config: dict | None = None) -> Flask:
    app = Flask(
        __name__,
        template_folder=os.path.join(BASE_DIR, "templates"),
        static_folder=os.path.join(BASE_DIR, "static"),
    )
    app.config.update(
        SECRET_KEY=os.environ.get("SECRET_KEY", "dev-only-change-this-key"),
        MAX_CONTENT_LENGTH=MAX_REPORT_BYTES,
        REPORT_MAX_OBSERVATIONS=REPORT_MAX_OBSERVATIONS,
        JSON_SORT_KEYS=False,
        TEMPLATES_AUTO_RELOAD=False,
        SEND_FILE_MAX_AGE_DEFAULT=60 * 60 * 24 * 30,
        PREFERRED_URL_SCHEME="https",
    )
    if test_config:
        app.config.update(test_config)

    app.jinja_env.globals["asset_version"] = static_asset_version()

    app.register_blueprint(main_bp)
    app.register_blueprint(reports_bp)

    @app.after_request
    def set_security_headers(response):
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; "
            "font-src 'self'; "
            "connect-src 'self'; "
            "object-src 'none'; "
            "base-uri 'self'; "
            "form-action 'self'; "
            "frame-ancestors 'none'",
        )
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy",
            "gamepad=(self), camera=(), microphone=(), geolocation=(), payment=()",
        )
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        return response

    @app.errorhandler(404)
    def not_found(error):
        if request.path.startswith("/reports/"):
            return jsonify(error="Report endpoint not found."), 404
        return render_template("errors/404.html", page="404"), 404

    @app.errorhandler(413)
    def payload_too_large(error):
        return jsonify(error="Report payload is too large. Please reduce the report data."), 413

    @app.errorhandler(500)
    def server_error(error):
        if request.path.startswith("/reports/"):
            return jsonify(error="The report could not be generated. Please try again."), 500
        return render_template("errors/500.html", page="500"), 500

    return app


app = create_app()


if __name__ == "__main__":
    app.run(
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "5000")),
        debug=os.environ.get("FLASK_DEBUG") == "1",
    )
