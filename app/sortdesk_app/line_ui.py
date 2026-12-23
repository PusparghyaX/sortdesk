"""The building blocks of the LINE cards: one look for every card, in the colours of the page's dark theme.

Only the look lives here; what a card says is in line.py. A card is a Flex Message bubble:
https://developers.line.biz/en/docs/messaging-api/flex-message-elements/
"""

from collections.abc import Sequence
from typing import Any

Node = dict[str, Any]

# web/src/app/globals.css, dark theme. Orange is only for the one thing to do next.
CARD, RAISED, GRID, TRACK = "#161615", "#201f1d", "#2b2a28", "#33312e"
INK, MUTE, FAINT = "#f5f4f2", "#b5b3ae", "#8f8d88"
ORANGE, ON_ORANGE = "#ff6a1a", "#160a03"
RED, AMBER, GREEN = "#f2777a", "#d9b25f", "#6dbe9b"
# the same colours, dark enough to sit behind their own text
BEHIND = {RED: "#3a2122", AMBER: "#352c1a", GREEN: "#1c3028", MUTE: "#2b2a28"}
# where parcels are, from the doors to the truck: the further along, the lighter
STEPS = ("#69645b", "#978f82", "#c3bbad", "#f3eee4")

LABEL_MAX = 20  # LINE's limit for a button's label
PAD = "18px"


def text(said: str, size: str = "sm", color: str = INK, **more: Any) -> Node:
    return {"type": "text", "text": said, "size": size, "color": color, **more}


def bold(said: str, size: str = "sm", color: str = INK, **more: Any) -> Node:
    return text(said, size, color, weight="bold", **more)


def row(*contents: Node, **more: Any) -> Node:
    return {"type": "box", "layout": "horizontal", "contents": list(contents), **more}


def column(*contents: Node, **more: Any) -> Node:
    return {"type": "box", "layout": "vertical", "contents": list(contents), **more}


def rule() -> Node:
    return {"type": "separator", "color": GRID}


def pill(said: str, color: str) -> Node:
    """A state in a word or two, as wide as the word."""
    return row(
        bold(said, "xxs", color, flex=0),
        flex=0,
        backgroundColor=BEHIND[color],
        cornerRadius="20px",
        paddingStart="9px",
        paddingEnd="9px",
        paddingTop="3px",
        paddingBottom="3px",
    )


def dot(color: str, size: int = 8) -> Node:
    return column(width=f"{size}px", height=f"{size}px", cornerRadius=f"{size}px", backgroundColor=color, flex=0)


def bar(parts: Sequence[tuple[float, str]], height: int = 6) -> Node:
    """A bar split by `parts` (amount, colour). An amount too small to see still gets a sliver of its own."""
    total = sum(n for n, _ in parts)
    pieces = [column(flex=max(2, round(100 * n / total)), backgroundColor=color) for n, color in parts if n > 0]
    return row(*pieces, height=f"{height}px", cornerRadius=f"{height}px", backgroundColor=TRACK)


def level(share: float, color: str, height: int = 6) -> Node:
    """How much of something is done, 0 to 1."""
    share = min(1.0, max(0.0, share))
    return bar([(share, color), (1 - share, TRACK)], height)


def panel(*contents: Node, **more: Any) -> Node:
    """A raised part of the card, for the numbers that belong together."""
    look = {"backgroundColor": RAISED, "cornerRadius": "12px", "paddingAll": "13px", "spacing": "sm"}
    return column(*contents, **{**look, **more})


def tile(value: str, label: str, color: str = INK, **more: Any) -> Node:
    """One number with its name under it."""
    return column(
        bold(value, "md", color, align="center", adjustMode="shrink-to-fit"),
        text(label, "xxs", FAINT, align="center", wrap=True),
        **{"flex": 1, "backgroundColor": RAISED, "cornerRadius": "12px", "paddingAll": "10px", "spacing": "xs", **more},
    )


def button(action: Node, main: bool = False) -> Node:
    label = action["label"]
    return column(
        bold(label, "sm", ON_ORANGE if main else INK, align="center", adjustMode="shrink-to-fit"),
        action=action,
        flex=len(label) + 6,  # the longer label gets the wider button
        height="44px",
        justifyContent="center",
        cornerRadius="12px",
        backgroundColor=ORANGE if main else GRID,
        paddingStart="8px",
        paddingEnd="8px",
    )


def says(said: str, label: str | None = None) -> Node:
    """An action that sends `said` as if the person had typed it."""
    return {"type": "message", "label": (label or said)[:LABEL_MAX], "text": said}


def head(name: str, at: str, title: str, picture: str | None, under: Sequence[Node] = ()) -> Node:
    """The top of a card: what it is about and when, the answer in one line, and a picture to know it by."""
    words = column(
        text(" · ".join(part for part in (name, at) if part), "xs", FAINT),
        bold(title, "xl", INK, wrap=True, margin="sm"),
        *under,
        flex=6,
        spacing="xs",
        justifyContent="center",
        paddingTop=PAD,
        paddingBottom="14px",
    )
    art = {
        "type": "image",
        "url": picture,
        "size": "full",
        "aspectRatio": "9:7",
        "aspectMode": "fit",
        "gravity": "center",
        "flex": 5,
    }
    return row(
        words,
        *([art] if picture else []),
        paddingStart=PAD,
        paddingEnd="8px" if picture else PAD,
        background={"type": "linearGradient", "angle": "115deg", "startColor": CARD, "endColor": "#2a211b"},
    )


def byline(name: str, at: str, picture: str | None) -> Node:
    """The top of an answer: who says it and when. The answer itself is the headline."""
    face = {"type": "image", "url": picture, "size": "28px", "aspectRatio": "1:1", "aspectMode": "fit", "flex": 0}
    return row(
        *([face] if picture else []),
        bold(name, "sm", INK, flex=1),
        text(at, "xs", FAINT, flex=0),
        spacing="sm",
        alignItems="center",
        paddingAll=PAD,
        paddingBottom="0px",
    )


def bubble(top: Node, body: Sequence[Node], buttons: Sequence[Node]) -> Node:
    parts = [top]
    if body or buttons:
        foot = [row(*buttons, spacing="sm", margin="lg")] if buttons else []
        parts.append(column(*body, *foot, paddingAll=PAD, paddingTop="14px", spacing="md"))
    inside = column(*parts, paddingAll="0px", backgroundColor=CARD)
    return {"type": "bubble", "size": "mega", "body": inside}
