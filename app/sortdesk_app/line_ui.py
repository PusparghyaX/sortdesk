"""The building blocks of the LINE cards: a picture of what the card is about, then what it says.

Every card opens with its two figures that matter, the second often a deadline, and every text can be read
at arm's length in a bright building. Red is only for a truck or a
line that is failing now, amber for something to keep an eye on, and orange for the one thing to do next.
Only the look lives here; what a card says is in line.py. A card is a Flex Message bubble:
https://developers.line.biz/en/docs/messaging-api/flex-message-elements/
"""

from collections.abc import Sequence
from typing import Any

Node = dict[str, Any]

# the page's dark theme with lighter greys: every text colour is at least 7:1 on CARD (tests/test_line.py)
CARD, RAISED, GRID, TRACK = "#121211", "#1e1d1b", "#34322f", "#34322f"
INK, MUTE = "#ffffff", "#c4c1ba"
ORANGE, ON_ORANGE = "#ff6a1a", "#160a03"
RED, AMBER, GREEN = "#ff8a8a", "#f2c14e", "#62d6a0"
# where parcels are, from the doors to the truck: the further along, the lighter
STEPS = ("#6f6a61", "#9d9588", "#c9c1b3", "#f6f1e8")

LABEL_MAX = 20  # LINE's limit for a button's label
PAD = "16px"
PICTURE_SHAPE = "30:17"


def text(said: str, size: str = "sm", color: str = INK, **more: Any) -> Node:
    return {"type": "text", "text": said, "size": size, "color": color, **more}


def bold(said: str, size: str = "sm", color: str = INK, **more: Any) -> Node:
    return text(said, size, color, weight="bold", **more)


def small(said: str, color: str = MUTE, **more: Any) -> Node:
    """The smallest text a card uses."""
    return text(said, "xs", color, **{"wrap": True, **more})


def row(*contents: Node, **more: Any) -> Node:
    return {"type": "box", "layout": "horizontal", "contents": list(contents), **more}


def column(*contents: Node, **more: Any) -> Node:
    return {"type": "box", "layout": "vertical", "contents": list(contents), **more}


def rule(**more: Any) -> Node:
    return {"type": "separator", "color": GRID, **more}


def bar(parts: Sequence[tuple[float, str]], height: int = 8) -> Node:
    """A bar split by `parts` (amount, colour). An amount too small to see still gets a sliver of its own."""
    total = sum(n for n, _ in parts)
    pieces = [column(flex=max(1, round(100 * n / total)), backgroundColor=color) for n, color in parts if n > 0]
    return row(*pieces, height=f"{height}px", cornerRadius="2px", backgroundColor=TRACK)


def level(share: float, color: str, height: int = 8) -> Node:
    """How much of something there is, 0 to 1."""
    share = min(1.0, max(0.0, share))
    return bar([(share, color), (1 - share, TRACK)], height)


def marked(color: str, *contents: Node, **more: Any) -> Node:
    """A line of a list with its state as a stripe down the side."""
    stripe = column(width="4px", backgroundColor=color, cornerRadius="2px", flex=0)
    return row(stripe, column(*contents, flex=1, spacing="xs"), spacing="md", **more)


def figure(value: str, label: str, color: str = INK, size: str = "xxl") -> Node:
    """A number that decides something, over what it is."""
    return column(bold(value, size, color, adjustMode="shrink-to-fit"), small(label), flex=1)


def button(action: Node, main: bool = False) -> Node:
    label = action["label"]
    return column(
        bold(label, "md", ON_ORANGE if main else INK, align="center", adjustMode="shrink-to-fit"),
        action=action,
        flex=len(label) + 6,  # the longer label gets the wider button
        height="46px",  # for a thumb in a glove
        justifyContent="center",
        cornerRadius="6px",
        backgroundColor=ORANGE if main else GRID,
        paddingStart="8px",
        paddingEnd="8px",
    )


def says(said: str, label: str | None = None) -> Node:
    """An action that sends `said` as if the person had typed it."""
    return {"type": "message", "label": (label or said)[:LABEL_MAX], "text": said}


def head(name: str, at: str, state: str, figures: Sequence[Node] = (), picture: str | None = None) -> Node:
    """The top of a card: its picture, its state as a dot, what it is about and when, then the figures.

    The pictures fade into CARD at the foot, so the words seem to lie on the same floor.
    """
    dot = column(width="9px", height="9px", cornerRadius="5px", backgroundColor=state, flex=0)
    title = row(
        *([dot] if state != GRID else []),
        bold(name, "md", flex=1),
        text(at, "sm", MUTE, flex=0),
        spacing="md",
        alignItems="center",
    )
    art = {"type": "image", "url": picture, "size": "full", "aspectRatio": PICTURE_SHAPE, "aspectMode": "cover"}
    return column(
        *([art] if picture else []),
        column(
            title,
            *([row(*figures, spacing="lg")] if figures else []),
            spacing="md",
            paddingAll=PAD,
            paddingTop="4px" if picture else "14px",
            paddingBottom="4px",
        ),
    )


def bubble(top: Node, body: Sequence[Node], buttons: Sequence[Node]) -> Node:
    foot = [row(*buttons, spacing="sm", margin="lg")] if buttons else []
    under = column(*body, *foot, paddingAll=PAD, paddingTop="12px", spacing="md")
    return {
        "type": "bubble",
        "size": "mega",
        "body": column(top, under, paddingAll="0px", backgroundColor=CARD),
    }
