# Draws the app icon: a pinned polaroid, tilted. Needs Pillow. Run from the project folder.
from PIL import Image, ImageDraw, ImageFilter
S = 1024
bg = Image.new('RGBA', (S, S)); ImageDraw.Draw(bg).rounded_rectangle((40, 40, S - 40, S - 40), 200, fill='#1f5fd0')
card = Image.new('RGBA', (S, S)); d = ImageDraw.Draw(card)
d.rounded_rectangle((262, 190, 762, 800), 18, fill='#fdfcf8')
photo = Image.new('RGBA', (420, 420), '#bfe0ff'); p = ImageDraw.Draw(photo)
p.ellipse((280, 50, 360, 130), fill='#ffe58a')
p.polygon([(0, 420), (0, 350), (150, 150), (270, 310), (330, 240), (420, 360), (420, 420)], fill='#1a8f57')
card.paste(photo, (302, 230))
card = card.rotate(8, Image.BICUBIC, center=(512, 495))
sh = Image.new('RGBA', (S, S), '#0b1c40'); sh.putalpha(card.getchannel('A').filter(ImageFilter.GaussianBlur(22)).point(lambda v: v // 2))
bg.alpha_composite(sh, (0, 24))
bg.alpha_composite(card)
d = ImageDraw.Draw(bg); d.ellipse((411, 148, 531, 268), fill='#d3352f'); d.ellipse((437, 170, 475, 208), fill='#f3a5a1')
bg.resize((512, 512), Image.LANCZOS).save('build/icon.png')
bg.resize((256, 256), Image.LANCZOS).save('build/icon.ico', sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
