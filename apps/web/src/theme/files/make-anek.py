"""Makes anek-deva.woff2 and anek-latin.woff2 from the files Google Fonts serves.

    python3 make-anek.py <deva.woff2> <latin.woff2>

Needs fontTools, brotli and HarfBuzz's hb-shape. README.md says what is kept.
"""

import itertools
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from fontTools import subset
from fontTools.designspaceLib import AxisDescriptor, DesignSpaceDocument, SourceDescriptor
from fontTools.ttLib import TTFont
from fontTools.varLib import build, instancer

HERE = Path(__file__).parent
# The site writes in nothing lighter than regular and nothing heavier than bold.
LIGHTEST, HEAVIEST = 400, 700
JOINERS = {0x200C, 0x200D}
DEVANAGARI = set(range(0x900, 0x980)) | JOINERS | {0x25CC}
LATIN = set(range(0x20, 0x7F)) | {0xA0, 0xB7, 0xD7, 0x2013, 0x2018, 0x2019, 0x201C, 0x201D, 0x2026}

# Without "rvrn", which swaps a sign's shape at one weight and not at another.
LATIN_FEATURES = ["ccmp", "kern", "liga", "locl", "mark", "tnum"]

VIRAMA, NUKTA = "\u094d", "\u093c"
LETTERS = [chr(code) for code in range(0x915, 0x93A)]
CONSONANTS = LETTERS + [letter + NUKTA for letter in "कखगजडढफ"]
VOWELS = [chr(code) for code in range(0x904, 0x915)]
SIGNS = ["", *(chr(code) for code in range(0x93E, 0x94D))]
MARKS = ["", "\u0902", "\u0901", "\u0903"]


def clusters():
    """Every syllable Hindi can write with up to three consonants in a row."""
    yield from (chr(code) for code in range(0x900, 0x980))
    yield from map("".join, itertools.product(CONSONANTS, SIGNS, MARKS))
    yield from map("".join, itertools.product(VOWELS, MARKS))
    for letter in CONSONANTS:
        yield from (letter + VIRAMA + chr(joiner) for joiner in JOINERS)
        yield from (f"र{VIRAMA}{letter}{sign}{mark}" for sign in SIGNS for mark in MARKS)
    for pair in itertools.product(CONSONANTS, repeat=2):
        joined = VIRAMA.join(pair)
        yield from (joined + sign + mark for sign in SIGNS for mark in ("", "\u0902"))
        yield from (f"र{VIRAMA}{joined}{sign}" for sign in SIGNS)
        yield from (joined + VIRAMA + last + sign for last in "रयव" for sign in SIGNS)
    yield from map(VIRAMA.join, itertools.product(LETTERS, repeat=3))


def drawn_by(font: Path) -> set[int]:
    """The glyphs HarfBuzz, and so a browser, uses to write all of them."""
    command = ["hb-shape", "--no-glyph-names", "--no-clusters", "--no-positions"]
    command += ["--script=deva", "--language=hi", str(font)]
    text = "\n".join(clusters())
    lines = subprocess.run(command, input=text, capture_output=True, text=True, check=True).stdout
    return {int(glyph) for glyph in re.findall(r"\d+", lines)}


def one_weight(source: str, weight: int, letters: set[int], features: list[str], folder: Path) -> Path:
    """The font at one weight, with every glyph `letters` can lead to."""
    font = instancer.instantiateVariableFont(TTFont(source), {"wght": weight}, optimize=False)
    keep_only(font, letters, None, features)
    font.flavor = None
    path = folder / f"{Path(source).stem}-{weight}.ttf"
    font.save(path)
    return path


def keep_only(font: TTFont, letters: set[int], glyphs: set[int] | None, features: list[str]) -> None:
    options = subset.Options(hinting=False, layout_features=features, notdef_outline=True)
    options.name_IDs = [0, 1, 2, 13, 14]
    options.layout_closure = glyphs is None
    order = font.getGlyphOrder()
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=letters, glyphs=[order[glyph] for glyph in glyphs or ()])
    subsetter.subset(font)


def make(source: str, letters: set[int], out: Path, features: list[str], shaped: bool) -> None:
    with tempfile.TemporaryDirectory() as name:
        folder = Path(name)
        design = DesignSpaceDocument()
        axis = AxisDescriptor(tag="wght", name="Weight")
        axis.minimum = axis.default = LIGHTEST
        axis.maximum = HEAVIEST
        design.addAxis(axis)
        paths = {
            weight: one_weight(source, weight, letters, features, folder)
            for weight in (LIGHTEST, HEAVIEST)
        }
        for weight, path in paths.items():
            design.addSource(SourceDescriptor(font=TTFont(path), location={"Weight": weight}))
        design.findDefault()
        font = build(design)[0]
        if shaped:
            keep_only(font, letters, drawn_by(paths[LIGHTEST]), features)
        font["post"].formatType = 3.0
        font.flavor = "woff2"
        font.save(out)
    print(out.name, out.stat().st_size)


if __name__ == "__main__":
    make(sys.argv[1], DEVANAGARI, HERE / "anek-deva.woff2", ["*"], shaped=True)
    make(sys.argv[2], LATIN, HERE / "anek-latin.woff2", LATIN_FEATURES, shaped=False)
