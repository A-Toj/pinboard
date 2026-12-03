// Built-in stock photos. They are painted from a few numbers when chosen, so the
// whole library costs a couple of kilobytes instead of shipping image files.
(function (PB) {
  'use strict';

  // Seeded random numbers, so each scene looks the same every time
  const rnd = s => () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6d2b79f5 | 0), ((s ^ (s >>> 13)) >>> 0) / 4294967296);

  // sky: gradient stops top to bottom. sun: [x, y, radius, color] as fractions of the width/height.
  // layers: [baseline, height, roughness, color], back to front. stars: how many.
  const SCENES = [
    { name: 'Sunset ridge', ar: 1, seed: 7, sky: ['#27406b', '#e58f6a', '#ffd9a0'], sun: [0.64, 0.5, 0.06, '#fff1cf'],
      layers: [[0.72, 0.3, 2.2, '#7a5a78'], [0.84, 0.26, 3, '#4c3c5e'], [1, 0.24, 3.6, '#241f38']] },
    { name: 'The coast', ar: 1.4, seed: 21, sky: ['#4aa3d8', '#a9dcf0', '#e9f7f5'], sun: [0.22, 0.22, 0.05, '#fffbe3'],
      layers: [[0.66, 0.2, 2, '#6fb0a8'], [0.8, 0.12, 2.6, '#2f8a86'], [0.98, 0.12, 1.6, '#e7cf9b']] },
    { name: 'Night hike', ar: 0.78, seed: 33, sky: ['#0d1630', '#24406a', '#5c8a9c'], sun: [0.7, 0.2, 0.045, '#f3f0e2'], stars: 60,
      layers: [[0.7, 0.34, 2, '#2c5566'], [0.84, 0.28, 3, '#173946'], [1, 0.24, 4, '#0b1f29']] },
    { name: 'Pink dusk', ar: 1.08, seed: 52, sky: ['#f2b8c6', '#f7d9c4', '#fdf2df'], sun: [0.35, 0.36, 0.07, '#fffdf2'],
      layers: [[0.7, 0.26, 1.8, '#c98fa5'], [0.84, 0.22, 2.6, '#8f5f7f'], [1, 0.2, 3.2, '#4b3550']] },
    { name: 'Desert dunes', ar: 1.4, seed: 64, sky: ['#f6a96b', '#f9cf9a', '#fde8c8'], sun: [0.75, 0.3, 0.07, '#fff3d6'],
      layers: [[0.74, 0.12, 1.2, '#e0a36a'], [0.86, 0.14, 1.5, '#c98448'], [1, 0.14, 1.9, '#a5652f']] },
    { name: 'Pine lake', ar: 1.2, seed: 75, sky: ['#9cc7e0', '#cfe6ee', '#eef6f2'], sun: [0.18, 0.2, 0.05, '#ffffff'],
      layers: [[0.62, 0.26, 4.5, '#5f8f7a'], [0.76, 0.24, 6, '#2f6150'], [1, 0.16, 1.2, '#7fb3c4']] },
    { name: 'Snow peaks', ar: 1, seed: 88, sky: ['#5b8fc7', '#a9c9e8', '#e6f0f8'], sun: [0.8, 0.18, 0.04, '#ffffff'],
      layers: [[0.62, 0.42, 1.7, '#eef3f8'], [0.82, 0.3, 2.4, '#9fb3c8'], [1, 0.2, 3, '#4d6177']] },
    { name: 'Autumn hills', ar: 1.3, seed: 97, sky: ['#7fa6c9', '#e8c8a0', '#f7e6c8'], sun: [0.5, 0.42, 0.06, '#fff1d2'],
      layers: [[0.7, 0.2, 1.6, '#d08a4a'], [0.84, 0.2, 2.2, '#a85a30'], [1, 0.18, 2.8, '#6b3a24']] },
  ];

  function paint(scene, width) {
    const w = Math.round(width), h = Math.round(width / scene.ar), r = rnd(scene.seed);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, h * 0.8);
    scene.sky.forEach((s, i) => sky.addColorStop(i / (scene.sky.length - 1), s));
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    for (let i = 0; i < (scene.stars || 0); i++) {
      g.globalAlpha = 0.3 + r() * 0.6; g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(r() * w, r() * h * 0.55, (0.4 + r()) * w / 700, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
    const [sx, sy, sr, sc] = scene.sun;
    const glow = g.createRadialGradient(sx * w, sy * h, 0, sx * w, sy * h, sr * w * 4);
    glow.addColorStop(0, sc + 'aa'); glow.addColorStop(1, sc + '00');
    g.fillStyle = glow; g.fillRect(0, 0, w, h);
    g.fillStyle = sc; g.beginPath(); g.arc(sx * w, sy * h, sr * w, 0, 7); g.fill();
    for (const [base, amp, f, col] of scene.layers) {
      const p = [r() * 9, r() * 9, r() * 9];
      g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
      for (let x = 0; x <= w; x += Math.max(1, w / 300)) {
        const t = x / w * f;
        g.lineTo(x, h * (base - amp * (Math.abs(Math.sin(t * 2.1 + p[0])) * 0.6 + Math.abs(Math.sin(t * 4.7 + p[1])) * 0.28 + Math.sin(t * 11 + p[2]) * 0.07)));
      }
      g.lineTo(w, h); g.fill();
    }
    // a little film grain so it reads as a photo, not a flat illustration
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 3; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(img, 0, 0);
    return c;
  }

  PB.library = SCENES.map(s => ({ name: s.name, ar: s.ar, paint: width => paint(s, width) }));
})(window.PB);
