"""Route, validation and PDF smoke tests for the single-file app."""

from app import create_app


def make_client():
    app = create_app({"TESTING": True, "MAX_CONTENT_LENGTH": 300 * 1024})
    return app.test_client()


def sample_payload():
    return {
        "session": {
            "startedAt": "2026-12-01T10:00:00Z",
            "durationSeconds": 733,
            "browser": "Chrome 143",
            "os": "Linux",
            "language": "en-US",
            "screen": "1920x1080",
            "viewport": "1440x900",
        },
        "keyboard": {
            "layout": "FULL",
            "totalKeys": 104,
            "testedCount": 92,
            "presses": 410,
            "lastKey": "Enter",
            "lastCode": "Enter",
            "maxSimultaneous": 4,
            "repeats": 12,
            "testedKeys": ["A", "B", "Enter"],
            "untestedKeys": ["F13"],
        },
        "mouse": {
            "clicks": 27,
            "left": 12,
            "right": 7,
            "middle": 2,
            "side": 6,
            "doubleClicks": 1,
            "scrollUp": 4,
            "scrollDown": 9,
            "distancePx": 12345,
            "movementEvents": 800,
            "testedButtons": ["Left", "Right"],
        },
        "gamepad": {
            "connected": True,
            "controllers": [
                {
                    "name": "Xbox Wireless Controller",
                    "index": 0,
                    "buttons": 17,
                    "axes": 4,
                    "mapping": "standard",
                    "connected": True,
                    "testedButtons": ["A / Cross", "B / Circle"],
                    "untestedButtons": ["X / Square"],
                    "axesValues": [{"label": "Axis 0", "value": 0.123}],
                    "triggers": [{"label": "Left trigger", "percent": 40}],
                    "deadzone": 12,
                }
            ],
        },
        "observations": "Keys feel responsive.",
        "events": [
            {
                "time": "10:00:01",
                "device": "keyboard",
                "type": "Key down",
                "input": "A",
                "detail": "KeyA",
            }
        ],
    }


def test_pages_render():
    client = make_client()
    for path in ["/", "/keyboard", "/mouse", "/gamepad", "/history", "/report", "/about"]:
        response = client.get(path)
        assert response.status_code == 200
        assert response.content_type.startswith("text/html")
        assert b"TechOrigin" in response.data


def test_healthz():
    response = make_client().get("/healthz")
    assert response.status_code == 200
    assert response.get_json() == {"status": "ok", "service": "techorigin-keytest"}


def test_security_headers():
    response = make_client().get("/")
    assert "script-src 'self'" in response.headers["Content-Security-Policy"]
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["X-Content-Type-Options"] == "nosniff"


def test_report_returns_pdf():
    response = make_client().post("/reports/generate", json=sample_payload())
    assert response.status_code == 200
    assert response.content_type == "application/pdf"
    assert response.data.startswith(b"%PDF")
    assert "attachment" in response.headers["Content-Disposition"]
    assert response.headers["Cache-Control"].startswith("no-store")


def test_report_rejects_invalid_payload():
    response = make_client().post(
        "/reports/generate", data="not-json", content_type="application/json"
    )
    assert response.status_code == 400
    assert "error" in response.get_json()


def test_report_rejects_cross_origin():
    response = make_client().post(
        "/reports/generate",
        json=sample_payload(),
        headers={"Origin": "https://evil.example"},
    )
    assert response.status_code == 403


def test_report_payload_is_sanitised():
    payload = sample_payload()
    payload["keyboard"]["testedCount"] = 99_999
    payload["keyboard"]["totalKeys"] = 5
    payload["observations"] = "line one\n\x00line two"
    response = make_client().post("/reports/generate", json=payload)
    assert response.status_code == 200
    assert response.data.startswith(b"%PDF")


def test_404_pages():
    client = make_client()
    page = client.get("/missing")
    assert page.status_code == 404
    assert page.content_type.startswith("text/html")
    api = client.get("/reports/missing")
    assert api.status_code == 404
    assert api.get_json()["error"]
