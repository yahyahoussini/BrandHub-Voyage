#!/usr/bin/env python3
"""Draws the 37 characters a passport's strip can hold (A-Z, 0-9 and the filler "<") from the OCR-B font and writes
them as small grey pictures into apps/web/src/modules/crm/strip-shapes.ts, where the browser compares the letters of
a photographed strip against them (strip-photo.ts).

The result is committed: the application needs neither this script nor the font. Run it again only to change the
size of the pictures.

Needs, on the machine that runs it and nowhere else:
  - Python 3 with Pillow;
  - the font file OCRB.otf (Ubuntu and Debian: package fonts-ocr-b, /usr/share/fonts/opentype/ocr-b/OCRB.otf).

The font's licence, as its package states it: the letter shapes are by Norbert Schwarz (1995, 2010) and "may be
used, changed and distributed freely without limitation"; the rest of the package, by Matthew Skala (2012), is in
the public domain.

Usage: python3 scripts/make-strip-shapes.py [path to OCRB.otf]
"""
import base64
import io
import os
import sys

from PIL import Image, ImageDraw, ImageFont

FONT = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/opentype/ocr-b/OCRB.otf'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'apps', 'web', 'src', 'modules', 'crm', 'strip-shapes.ts')
CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<'
SIZE = 200
COLS, ROWS = 16, 20


def main():
    font = ImageFont.truetype(FONT, SIZE)
    advances = {round(font.getlength(char)) for char in CHARS}
    if len(advances) != 1:
        raise SystemExit('the font is not monospaced over the strip characters: %r' % advances)
    advance = advances.pop()
    boxes = [font.getbbox(char) for char in CHARS]
    top = min(box[1] for box in boxes)
    bottom = max(box[3] for box in boxes)

    lines = []
    for char in CHARS:
        # One cell of a printed line: as wide as the character's advance, as high as the tallest character.
        cell = Image.new('L', (advance, bottom - top), 0)
        ImageDraw.Draw(cell).text((0, -top), char, fill=255, font=font)
        small = cell.resize((COLS, ROWS), Image.BOX)
        lines.append("  '%s': '%s'," % (char, base64.b64encode(small.tobytes()).decode('ascii')))

    text = (
        "// The 37 characters of a passport's strip (ICAO Doc 9303: A-Z, 0-9 and the filler), each as a grey picture of\n"
        "// %d x %d points, one byte per point (0 = paper, 255 = ink), rows from the top, written in base64.\n"
        "// A cell is as wide as the distance from one character to the next and as high as the tallest character.\n"
        "//\n"
        "// WRITTEN BY scripts/make-strip-shapes.py: do not edit by hand. Drawn from the OCR-B font (file OCRB.otf of the\n"
        "// Ubuntu package fonts-ocr-b). Licence of the font, as its package states it: the letter shapes, by Norbert\n"
        "// Schwarz (1995, 2010), \"may be used, changed and distributed freely without limitation\"; the rest of the\n"
        "// package, by Matthew Skala (2012), is in the public domain.\n"
        "\n"
        "export const SHAPE_COLS = %d;\n"
        "export const SHAPE_ROWS = %d;\n"
        "/** Width of a cell divided by its height, on the printed page. */\n"
        "export const SHAPE_ASPECT = %.4f;\n"
        "\n"
        "export const STRIP_SHAPES: Readonly<Record<string, string>> = {\n"
        "%s\n"
        "};\n"
    ) % (COLS, ROWS, COLS, ROWS, advance / (bottom - top), '\n'.join(lines))
    io.open(OUT, 'w', encoding='utf-8', newline='\n').write(text)
    print('written: %s (%d characters, cell %d x %d font units)' % (os.path.normpath(OUT), len(CHARS), advance, bottom - top))


main()
