"""The menu under the LINE chat (LINE calls it a rich menu): one picture with five areas to tap.

The app sets it when it starts, because the token it needs is only on the server. A menu that is
already there under the same name is kept, so a restart changes nothing. The picture is line_menu.jpg;
the areas below are its tiles. https://developers.line.biz/en/docs/messaging-api/using-rich-menus/
"""

import hashlib
import json
import logging
import os
from pathlib import Path
from typing import Any

import httpx

from .line import ASKS

log = logging.getLogger(__name__)

PICTURE = Path(__file__).with_name("line_menu.jpg")
WIDTH, HEIGHT = 2500, 1686
OURS = "sortdesk-"  # the start of every name this file gives a menu
TIMEOUT_S = 20


def menu(board_url: str) -> dict[str, Any]:
    """The menu as LINE stores it. Its name changes when the picture or an area does."""
    third, half = WIDTH // 3, HEIGHT // 2
    ask = ASKS["th"]

    def says(text: str) -> dict[str, str]:
        return {"type": "message", "label": text, "text": text}

    tiles = [
        (0, 0, 2 * third, says(ask["risk"])),
        (2 * third, 0, WIDTH - 2 * third, says(ask["moves"])),
        (0, half, third, says(ask["queue"])),
        (third, half, third, says(ask["shift"])),
        (2 * third, half, WIDTH - 2 * third, {"type": "uri", "label": "เปิดบอร์ด", "uri": board_url}),
    ]
    body: dict[str, Any] = {
        "size": {"width": WIDTH, "height": HEIGHT},
        "selected": True,
        "chatBarText": "เมนู",
        "areas": [
            {"bounds": {"x": x, "y": y, "width": w, "height": HEIGHT - half if y else half}, "action": action}
            for x, y, w, action in tiles
        ],
    }
    version = hashlib.sha256(json.dumps(body, sort_keys=True).encode() + PICTURE.read_bytes()).hexdigest()[:12]
    return {"name": f"{OURS}{version}", **body}


def ensure(token: str, board_url: str) -> bool:
    """Make this menu the one every friend sees. True when it was changed."""
    api = (os.environ.get("LINE_API_URL") or "https://api.line.me").rstrip("/")
    data = (os.environ.get("LINE_API_URL") or "https://api-data.line.me").rstrip("/")
    wanted = menu(board_url)
    with httpx.Client(headers={"Authorization": f"Bearer {token}"}, timeout=TIMEOUT_S) as http:

        def call(method: str, url: str, **more: Any) -> httpx.Response:
            return http.request(method, url, **more).raise_for_status()

        there = call("GET", f"{api}/v2/bot/richmenu/list").json()["richmenus"]
        shown = http.get(f"{api}/v2/bot/user/all/richmenu")  # 404 when there is none
        shown_id = shown.json().get("richMenuId") if shown.is_success else None
        same = next((m["richMenuId"] for m in there if m["name"] == wanted["name"]), None)
        if same and same == shown_id:
            return False
        # a menu under this name that is not shown may have been left without its picture, so make it again
        made = call("POST", f"{api}/v2/bot/richmenu", json=wanted).json()["richMenuId"]
        picture = {"content": PICTURE.read_bytes(), "headers": {"Content-Type": "image/jpeg"}}
        call("POST", f"{data}/v2/bot/richmenu/{made}/content", **picture)
        call("POST", f"{api}/v2/bot/user/all/richmenu/{made}")
        for old in there:
            if old["name"].startswith(OURS):
                call("DELETE", f"{api}/v2/bot/richmenu/{old['richMenuId']}")
    return True


def ensure_quietly(token: str, board_url: str) -> None:
    """For a background thread at start-up: the chat works without a menu, so a failure is only logged."""
    try:
        if ensure(token, board_url):
            log.warning("set a new LINE menu")
    except httpx.HTTPStatusError as exc:  # LINE says which field it refused, never the token
        log.warning("LINE refused the menu: %s %s", exc.response.status_code, exc.response.text[:500])
    except (httpx.HTTPError, OSError, KeyError, ValueError) as exc:
        log.warning("could not set the LINE menu: %s", type(exc).__name__)
