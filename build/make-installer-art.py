# Draws the setup wizard's artwork (24-bit BMP, the sizes NSIS expects). Needs Pillow. Run after make-icon.py.
from PIL import Image, ImageDraw, ImageFilter, ImageFont
K = 4
def font(name, size):
    return ImageFont.truetype(f'C:/Windows/Fonts/{name}', size * K)
def photo(w, h, sky, hill, sun):
    im = Image.new('RGBA', (w, h), sky); d = ImageDraw.Draw(im)
    d.ellipse((w * .66, h * .14, w * .84, h * .14 + w * .18), fill=sun)
    d.polygon([(0, h), (0, h * .8), (w * .36, h * .35), (w * .64, h * .72), (w * .78, h * .56), (w, h * .86), (w, h)], fill=hill)
    return im
def polaroid(dst, cx, cy, w, ang, colors, pin):
    w *= K; cx *= K; cy *= K; m = w // 14; ih = w - 2 * m; h = ih + m + w // 5
    layer = Image.new('RGBA', dst.size); card = Image.new('RGBA', (w, h), '#fdfcf8'); card.paste(photo(w - 2 * m, ih, *colors), (m, m))
    layer.paste(card, (cx - w // 2, cy)); layer = layer.rotate(ang, Image.BICUBIC, center=(cx, cy + 5 * K))
    sh = Image.new('RGBA', dst.size, '#0b1c40'); sh.putalpha(layer.getchannel('A').filter(ImageFilter.GaussianBlur(5 * K)).point(lambda v: v // 2))
    dst.alpha_composite(sh, (0, 4 * K)); dst.alpha_composite(layer)
    d = ImageDraw.Draw(dst); r = 5 * K; y = cy + 5 * K
    d.ellipse((cx - r, y - r, cx + r, y + r), fill=pin); d.ellipse((cx - r * .6, y - r * .6, cx, y), fill='#ffffff99')
def save(im, w, h, path):
    im.convert('RGB').resize((w, h), Image.LANCZOS).save(path)

side = Image.new('RGBA', (164 * K, 314 * K), '#1f5fd0'); d = ImageDraw.Draw(side)
for x in range(10, 164, 18):
    for y in range(10, 314, 18): d.ellipse((x * K - 3, y * K - 3, x * K + 3, y * K + 3), fill='#3a74db')
polaroid(side, 58, 24, 84, 7, ('#bfe0ff', '#1a8f57', '#ffe58a'), '#d3352f')
polaroid(side, 104, 118, 88, -6, ('#ffd7a8', '#8a4fc4', '#fff3d6'), '#1a8f57')
d = ImageDraw.Draw(side)
d.text((18 * K, 246 * K), 'Pinboard', font=font('segoeuib.ttf', 25), fill='#ffffff')
save(side, 164, 314, 'build/installerSidebar.bmp'); save(side, 164, 314, 'build/uninstallerSidebar.bmp')

head = Image.new('RGBA', (150 * K, 57 * K), '#ffffff'); icon = Image.open('build/icon.png').resize((42 * K, 42 * K), Image.LANCZOS)
head.alpha_composite(icon, (100 * K, 7 * K)); save(head, 150, 57, 'build/installerHeader.bmp')
