#!/usr/bin/env python3
"""Draws the test pictures of apps/web/test/fixtures/strip/: invented identity pages with a passport strip, degraded
the way a scanner or a phone degrades them (tilt, blur, uneven light, grain, few grey levels, a dark table around).
apps/web/test/crm-strip-photo.test.ts reads the strip from them and compares with expected.json.

These are drawings, not photographs: no real passport was used, and the people are invented. The check digits are
computed here, apart from the application's own code.

Needs, on the machine that runs it and nowhere else: Python 3 with Pillow and numpy, the font OCRB.otf (Ubuntu and
Debian: package fonts-ocr-b) and DejaVu Sans. The pictures are committed; run this again only to change them.

Usage: python3 scripts/make-strip-fixtures.py
"""
import json
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OCRB = '/usr/share/fonts/opentype/ocr-b/OCRB.otf'
SANS = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'apps', 'web', 'test', 'fixtures', 'strip')


def value(char):
    if char == '<':
        return 0
    return ord(char) - 48 if char.isdigit() else ord(char) - 55


def digit(text):
    return str(sum(value(char) * (7, 3, 1)[index % 3] for index, char in enumerate(text)) % 10)


def strip(surname, given, number, nationality, birth, sex, expiry, personal='', country='MAR'):
    line1 = ('P<' + country + surname.replace(' ', '<') + '<<' + given.replace(' ', '<')).ljust(44, '<')[:44]
    number = number.ljust(9, '<')
    personal = personal.ljust(14, '<')
    body = number + digit(number) + nationality + birth + digit(birth) + sex + expiry + digit(expiry) + personal + digit(personal)
    whole = digit(body[0:10] + body[13:20] + body[21:43])
    return line1, body + whole


def page(lines, width, pitch, rng, labels=True):
    """A flat identity page, `width` points wide, whose strip characters are `pitch` points apart."""
    height = int(width * 0.70)
    sheet = Image.new('L', (width, height), 232)
    draw = ImageDraw.Draw(sheet)
    if labels:
        small = ImageFont.truetype(SANS, max(9, int(pitch * 0.55)))
        big = ImageFont.truetype(SANS, max(12, int(pitch * 0.9)))
        draw.text((int(width * 0.05), int(height * 0.05)), 'ROYAUME DE NULLE PART  ·  PASSEPORT / PASSPORT', fill=70, font=big)
        left = int(width * 0.36)
        rows = [('Nom / Surname', 'SPECIMEN'), ('Prénoms / Given names', 'PERSONNE INVENTEE'), ('Nationalité / Nationality', 'UTOPIENNE'),
                ('Date de naissance / Date of birth', '01 01 1990'), ('Lieu de naissance / Place of birth', 'VILLE IMAGINAIRE')]
        for index, (label, text) in enumerate(rows):
            top = int(height * (0.16 + index * 0.10))
            draw.text((left, top), label, fill=110, font=small)
            draw.text((left, top + int(pitch * 0.7)), text, fill=45, font=big)
        # Where the holder's photograph is: a grey mottled rectangle.
        box = (int(width * 0.06), int(height * 0.17), int(width * 0.30), int(height * 0.66))
        mottle = rng.normal(150, 35, (box[3] - box[1], box[2] - box[0])).clip(60, 230).astype(np.uint8)
        sheet.paste(Image.fromarray(mottle).filter(ImageFilter.GaussianBlur(6)), box[:2])
    font = ImageFont.truetype(OCRB, 10)
    size = 10 * pitch / font.getlength('A')
    font = ImageFont.truetype(OCRB, size)
    start = (width - 44 * pitch) / 2
    top = height * 0.80
    for index, line in enumerate(lines):
        for position, char in enumerate(line):
            draw.text((start + position * pitch, top + index * pitch * 2.5), char, fill=38, font=font)
    return sheet


def degrade(sheet, rng, tilt=0.0, blur=0.0, light=0.0, grain=0.0, table=0, levels=16, margin=0.0):
    width, height = sheet.size
    if table:
        pad = int(width * margin)
        ground = Image.new('L', (width + 2 * pad, height + 2 * pad), table)
        ground.paste(sheet, (pad, pad))
        sheet = ground
    if tilt:
        sheet = sheet.rotate(tilt, resample=Image.BICUBIC, fillcolor=table or 232)
    if blur:
        sheet = sheet.filter(ImageFilter.GaussianBlur(blur))
    pixels = np.asarray(sheet).astype(np.float64)
    if light:
        # Brighter in one corner than in the opposite one, as under a lamp.
        ys, xs = np.mgrid[0:pixels.shape[0], 0:pixels.shape[1]]
        pixels *= 1 - light * (xs / pixels.shape[1] * 0.6 + ys / pixels.shape[0] * 0.4)
    if grain:
        pixels += rng.normal(0, grain, pixels.shape)
    step = 256 / levels
    pixels = (np.floor(pixels.clip(0, 255) / step) * step + step / 2).clip(0, 255)
    return Image.fromarray(pixels.astype(np.uint8))


def main():
    os.makedirs(OUT, exist_ok=True)
    rng = np.random.default_rng(20261214)
    expected = {}

    def save(name, image, lines, keep=0.55):
        # The lower part of the picture is kept: the strip, with some of the page's ordinary text above it.
        image = image.crop((0, int(image.size[1] * (1 - keep)), image.size[0], image.size[1]))
        image.save(os.path.join(OUT, name), optimize=True)
        expected[name] = None if lines is None else {'line1': lines[0], 'line2': lines[1], 'width': image.size[0], 'height': image.size[1]}

    # 1. A flat scan, sharp, straight.
    lines = strip('BENNANI', 'IMANE', 'XK4581207', 'MAR', '900215', 'F', '310430', 'BK506178')
    save('scan-flat.png', degrade(page(lines, 1000, 20.0, rng), rng, grain=2.0), lines)

    # 2. A phone held over a table: tilted, a little soft, lit from one side, grainy.
    lines = strip('EL IDRISSI', 'KARIM MOHAMED', 'TB7730461', 'MAR', '880603', 'M', '290917', 'EE412907')
    save('phone-table.png', degrade(page(lines, 1100, 21.5, rng), rng, tilt=2.6, blur=0.9, light=0.35, grain=5.0, table=58, margin=0.07), lines)

    # 3. A small picture leaning the other way, with the characters that look alike (O and 0, B and 8, S and 5, I and 1).
    lines = strip('OUBOSSI', 'SOLOMON ISIDORE', 'OB0158S50', 'MAR', '011108', 'M', '350101', 'BO80151S')
    save('small-lookalikes.png', degrade(page(lines, 760, 14.6, rng), rng, tilt=-1.7, blur=0.6, light=0.2, grain=3.5), lines)

    # 4. Only the bottom of the page, as when the agent frames the strip alone, no optional number.
    lines = strip('TAZI', 'YASSINE', 'LM2093385', 'MAR', '760229', 'M', '270812')
    whole = degrade(page(lines, 1200, 24.0, rng, labels=False), rng, tilt=0.8, blur=1.1, light=0.25, grain=4.0)
    save('strip-only.png', whole, lines, keep=0.32)

    # 5. A page of ordinary text without any strip: nothing must be read from it.
    blank = page(('', ''), 900, 18.0, rng)
    save('no-strip.png', degrade(blank, rng, tilt=1.0, blur=0.7, grain=4.0), None)

    with open(os.path.join(OUT, 'expected.json'), 'w', encoding='utf-8', newline='\n') as handle:
        json.dump(expected, handle, indent=2, sort_keys=True)
        handle.write('\n')
    for name in sorted(expected):
        print('%-22s %7d bytes' % (name, os.path.getsize(os.path.join(OUT, name))))


if __name__ == '__main__':
    main()
