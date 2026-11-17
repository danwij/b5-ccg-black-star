"""Extract original pixels from the AnlaShok scans and build review sheets."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps
import hashlib
import json
import math

REPO = Path(__file__).resolve().parents[3]
SOURCE = REPO / 'tools/import/out/ccgtrader-source'
OUTPUT = REPO / 'card_artwork/anlashok'
REVIEW = OUTPUT / '_review'


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    REVIEW.mkdir(parents=True, exist_ok=True)
    receipts = sorted((SOURCE / 'images/2193-bb5-ccg-anlashok').glob('*.json'))
    assert len(receipts) == 134
    records = []
    for receipt in receipts:
        card = json.loads(receipt.read_text(encoding='utf-8'))
        original = SOURCE / card['file']
        assert sha256(original) == card['sha256'], original
        # All originals are 790 x 1110. Crop inside the image frame;
        # characters, fleets and locations need extra clearance for ability tabs.
        left = 145 if card['type'] in {'Character', 'Fleet', 'Location'} else 116
        box = (left, 145, 735, 550)
        target = OUTPUT / (original.stem + '.png')
        with Image.open(original) as scan:
            assert scan.size == (790, 1110)
            art = scan.convert('RGB').crop(box)
            art.save(target, format='PNG')
        # Verify that PNG encoding preserves every extracted pixel.
        with Image.open(target) as saved:
            assert saved.size == art.size
            assert saved.convert('RGB').tobytes() == art.tobytes()
        records.append({
            'cardId': card['cardId'], 'name': card['name'], 'type': card['type'],
            'reference': card['reference'], 'file': target.name,
            'width': art.width, 'height': art.height,
            'sourceImage': original.relative_to(REPO).as_posix(),
            'sourceUrl': card['cardPage'], 'sourceSha256': card['sha256'],
            'cropBox': list(box), 'sha256': sha256(target),
        })
    assert len({r['cardId'] for r in records}) == 134
    assert len(list(OUTPUT.glob('*.png'))) == 134
    (REVIEW / 'manifest.json').write_text(json.dumps({
        'set': 'AnlaShok', 'count': len(records),
        'method': 'Rectangular crops of original scan pixels, lossless PNG output; no resizing, retouching or generative fill.',
        'embeddedLettering': 'Preserved at user request.',
        'cards': records,
    }, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    try:
        font = ImageFont.truetype('C:/Windows/Fonts/arial.ttf', 17)
    except OSError:
        font = ImageFont.load_default()
    # Four numbered sheets with legible titles; the root folder holds only crops.
    for page in range(math.ceil(len(records) / 36)):
        batch = records[page*36:(page+1)*36]
        cols, cell_w, cell_h = 6, 300, 252
        sheet = Image.new('RGB', (cols*cell_w, math.ceil(len(batch)/cols)*cell_h+54), '#171a22')
        draw = ImageDraw.Draw(sheet)
        draw.text((16, 16), f'AnlaShok artwork — {page*36+1}–{page*36+len(batch)} / 134', font=font, fill='white')
        for j, card in enumerate(batch):
            x, y = (j % cols)*cell_w+10, (j // cols)*cell_h+54
            with Image.open(OUTPUT / card['file']) as art:
                thumb = ImageOps.contain(art, (280, 198), Image.Resampling.LANCZOS)
                sheet.paste(thumb, (x+(280-thumb.width)//2, y+(198-thumb.height)//2))
            title = card['name'].replace('\u00a0', ' ').strip()
            while draw.textlength(title, font=font) > 280:
                title = title[:-2] + '…'
            draw.text((x, y+202), title, font=font, fill='white')
            draw.text((x, y+224), f"{card['cardId']}  |  {card['reference']}", font=font, fill='#a8b1c7')
        sheet.save(REVIEW / f'contact-sheet-{page+1:02d}.jpg', quality=92)
    (REVIEW/'README.txt').write_text(
        'AnlaShok artwork review\n\n'
        '134 separate PNG artwork files are in the parent folder. Filenames include the CCGTrader ID and card name.\n'
        'Contact sheets show every output in filename order.\n'
        'Card borders, titles, type/rules/flavor text and ability tabs are excluded.\n'
        'Lettering and logos within the pictures are preserved, as requested.\n'
        'A narrow interior margin excludes frame edges; cards with stat tabs use a slightly tighter left crop.\n'
        'Artwork is not resized or reconstructed. Source scans are unchanged.\n'
        'manifest.json records source checksums, exact crop coordinates, dimensions and output checksums.\n',
        encoding='utf-8')
    print(json.dumps({'images': len(records), 'folder': str(OUTPUT), 'contactSheets': 4,
                      'sourceChecksumsVerified': True, 'outputPixelsVerified': True}))


if __name__ == '__main__':
    main()
